# Run locally from the trenoro-academy directory; no API keys required.
import subprocess
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
commands = [
    (root / "backend", ["node", "--test", "tutor.test.mjs", "lab.test.mjs", "knowledge.test.mjs", "usage.test.mjs", "evaluation.test.mjs", "registry-backup.test.mjs", "concurrency.test.mjs", "identity.test.mjs", "accounts.test.mjs", "academy.test.mjs"]),
    (root / "media", [sys.executable, "-m", "unittest", "-v", "test_prepare_video"]),
    (root / "admin", [sys.executable, "-m", "unittest", "-v", "test_review", "test_backup"]),
]
if __name__ == "__main__":
    import shutil
    if not all(shutil.which(tool) for tool in ("node", "ffmpeg", "ffprobe")):
        sys.exit("Required: Node 22, FFmpeg and FFprobe. No tests skipped intentionally.")
    failed = []
    for cwd, command in commands:
        print(f"\n=== {cwd.name} ===", flush=True)
        result = subprocess.run(command, cwd=cwd, timeout=300)
        if result.returncode:
            failed.append(cwd.name)
    if failed:
        sys.exit("FAILED: " + ", ".join(failed))
    print("All test suites completed successfully.")
