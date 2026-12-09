"""Offline video preparation. Drafts are never published automatically."""
import argparse
import hashlib
import json
import math
import shutil
import subprocess
import tempfile
from pathlib import Path

def run(args):
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=1800).stdout

def digest(path):
    with path.open("rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def draft_segments(items, lesson, level):
    if not isinstance(lesson, str) or not 1 <= len(lesson.strip()) <= 160 or type(level) is not int or level not in (1, 2, 3):
        raise ValueError("Invalid lesson or level")
    if not isinstance(items, list):
        raise ValueError("Transcript must be a list of segments")
    drafts = []
    previous_start = previous_end = 0.0
    start = None
    end = 0
    parts = []
    def flush():
        nonlocal start, parts
        text = " ".join(parts)
        if text:
            drafts.append(dict(lesson=lesson.strip(), level=level, startSeconds=math.floor(start),
                               endSeconds=math.ceil(end), text=text, approved=False))
        start, parts = None, []
    for item in items:
        if not isinstance(item, dict) or not isinstance(item.get("text"), str):
            raise ValueError("Invalid transcript segment")
        a, b = float(item["start"]), float(item["end"])
        text = " ".join(item["text"].split())
        if not math.isfinite(a) or not math.isfinite(b) or a < 0 or b < a or a < previous_start or b < previous_end:
            raise ValueError("Invalid or out-of-order timestamps")
        previous_start, previous_end = a, b
        if not text:
            continue
        if len(text) > 2500:
            raise ValueError("Transcript segment exceeds publisher limit; split during review")
        if parts and (len(" ".join(parts)) + len(text) + 1 > 1200 or b - start > 60):
            flush()
        if start is None:
            start = a
        parts.append(text)
        end = b
    flush()
    if not drafts:
        raise ValueError("No transcribed speech; review the source video")
    return drafts

def transcribe(audio, model):
    from faster_whisper import WhisperModel
    engine = WhisperModel(str(model), device="cpu", compute_type="int8", local_files_only=True)
    segments, _ = engine.transcribe(str(audio), language="es", vad_filter=True,
                                    condition_on_previous_text=False)
    return [dict(start=s.start, end=s.end, text=s.text) for s in segments]

def prepare(video, output, lesson, level, model=None, transcript=None, frame_interval=15):
    video, output = Path(video).resolve(), Path(output).resolve()
    if not video.is_file() or output.exists() or not 5 <= frame_interval <= 120:
        raise ValueError("Invalid input, output already exists, or invalid frame interval")
    if (model is None) == (transcript is None):
        raise ValueError("Choose exactly one local Whisper model or existing transcript")
    if model is not None and not Path(model).is_dir():
        raise ValueError("Whisper model must be an existing local directory")
    if not isinstance(lesson, str) or not 1 <= len(lesson.strip()) <= 160 or type(level) is not int or level not in (1, 2, 3):
        raise ValueError("Invalid lesson or level")
    probe = json.loads(run(["ffprobe","-v","error","-protocol_whitelist","file,pipe","-show_streams","-show_format","-of","json",str(video)]))
    duration = float(probe["format"]["duration"])
    types = {s["codec_type"] for s in probe["streams"]}
    if not math.isfinite(duration) or not 0 < duration <= 14400 or not {"audio","video"} <= types:
        raise ValueError("Video must have audio and video and be at most four hours")
    output.parent.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix=".trenoro-draft-", dir=output.parent))
    try:
        audio = work / "audio.wav"
        run(["ffmpeg","-nostdin","-v","error","-protocol_whitelist","file,pipe","-i",str(video),"-map","0:a:0","-vn","-ac","1","-ar","16000","-c:a","pcm_s16le",str(audio)])
        frames = work / "frames"
        frames.mkdir()
        # Sample actual frames near the indicated times; these are review aids, not interpreted facts.
        timestamps = list(range(0, math.ceil(duration), frame_interval))
        for stamp in timestamps:
            run(["ffmpeg","-nostdin","-v","error","-protocol_whitelist","file,pipe","-ss",str(stamp),"-i",str(video),"-map","0:v:0","-frames:v","1","-vf","scale=960:-2","-q:v","3",str(frames / f"{stamp:06d}.jpg")])
        items = json.loads(Path(transcript).read_text(encoding="utf-8")) if transcript else transcribe(audio, model)
        drafts = draft_segments(items, lesson, level)
        if any(float(item["end"]) > duration + 0.25 for item in items):
            raise ValueError("Transcript timestamp exceeds media duration")
        (work / "draft.json").write_text(json.dumps(drafts, ensure_ascii=False, indent=2), encoding="utf-8")
        manifest = dict(sourceSha256=digest(video), durationSeconds=duration,
                        lesson=lesson.strip(), level=level, status="review_required",
                        transcriptSource="provided" if transcript else "local_whisper",
                        frameSeconds=[s for s in timestamps if (frames / f"{s:06d}.jpg").is_file()],
                        segmentCount=len(drafts))
        (work / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        audio.unlink()
        work.rename(output)
        return manifest
    except BaseException:
        shutil.rmtree(work, ignore_errors=True)
        raise

def main():
    p = argparse.ArgumentParser()
    p.add_argument("video", type=Path)
    p.add_argument("output", type=Path)
    p.add_argument("--lesson", required=True)
    p.add_argument("--level", required=True, type=int, choices=(1,2,3))
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--model", type=Path)
    group.add_argument("--transcript", type=Path)
    p.add_argument("--frame-interval", type=int, default=15)
    a = p.parse_args()
    print(json.dumps(prepare(a.video, a.output, a.lesson, a.level, a.model, a.transcript, a.frame_interval), ensure_ascii=False))

if __name__ == "__main__":
    main()
