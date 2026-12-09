"""Private, offline backup of drafts. Restore only to a new directory."""
import argparse
import hashlib
import json
import os
import re
import shutil
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

MAX_BYTES = 2 * 1024**3
MAX_FILES = 20000
ALLOWED = re.compile(r"(?:[a-f0-9]{64}/(?:manifest|draft|review)\.json|[a-f0-9]{64}/frames/[0-9]{6}\.jpg)")

def backup(source, destination):
    source, destination = Path(source), Path(destination)
    if not source.is_dir() or destination.exists():
        raise ValueError("Source must exist; destination must be new")
    files = []
    total = 0
    for p in sorted(source.rglob("*")):
        if p.is_symlink():
            raise ValueError("Symlinks are not permitted")
        if not p.is_file():
            continue
        name = p.relative_to(source).as_posix()
        if not ALLOWED.fullmatch(name):
            continue
        total += p.stat().st_size
        files.append((name,p))
        if total > MAX_BYTES or len(files) > MAX_FILES:
            raise ValueError("Backup size limit exceeded")
    if not files:
        raise ValueError("No draft files found")
    fd, tmp = tempfile.mkstemp(dir=destination.parent,prefix=".backup-")
    os.close(fd)
    try:
        entries = {}
        with ZipFile(tmp,"w",compression=ZIP_DEFLATED) as z:
            for name,p in files:
                data=p.read_bytes()
                total += len(data)-p.stat().st_size
                if total > MAX_BYTES:
                    raise ValueError("Backup size limit exceeded")
                entries[name]=hashlib.sha256(data).hexdigest()
                z.writestr(name,data)
            z.writestr("backup.json",json.dumps({"version":1,"files":entries}))
        with open(tmp,"rb") as f:
            os.fsync(f.fileno())
        # Exclusive publication: never overwrite an existing backup.
        with open(destination,"xb") as out:
            try:
                with open(tmp,"rb") as inp: shutil.copyfileobj(inp,out)
                out.flush();os.fsync(out.fileno())
            except BaseException:
                out.close();destination.unlink(missing_ok=True);raise
    finally:
        Path(tmp).unlink(missing_ok=True)

def restore(archive,destination):
    destination=Path(destination)
    if destination.exists():
        raise ValueError("Restore destination must be new")
    work=Path(tempfile.mkdtemp(dir=destination.parent,prefix=".restore-"))
    try:
        with ZipFile(archive) as z:
            infos=z.infolist()
            names=[i.filename for i in infos]
            if len(names)!=len(set(names)) or len(names)>MAX_FILES+1 or sum(i.file_size for i in infos)>MAX_BYTES+4*1024**2:
                raise ValueError("Invalid archive")
            if "backup.json" not in names or z.getinfo("backup.json").file_size>4*1024**2:
                raise ValueError("Invalid manifest")
            manifest=json.loads(z.read("backup.json"))
            entries=manifest["files"]
            if manifest["version"]!=1 or not isinstance(entries,dict) or not entries or set(names)!=set(entries)|{"backup.json"}:
                raise ValueError("Invalid manifest")
            for name,expected in entries.items():
                if not ALLOWED.fullmatch(name) or not isinstance(expected,str) or not re.fullmatch("[a-f0-9]{64}",expected):
                    raise ValueError("Invalid archive path or digest")
                path=work/name
                path.parent.mkdir(parents=True,exist_ok=True)
                h=hashlib.sha256()
                with z.open(name) as src, path.open("xb") as out:
                    for chunk in iter(lambda:src.read(1024*1024),b""):
                        h.update(chunk);out.write(chunk)
                if h.hexdigest()!=expected:
                    raise ValueError("Integrity check failed")
        destination.mkdir(mode=0o700)
        try:
            for item in work.iterdir(): item.rename(destination/item.name)
        except BaseException:
            shutil.rmtree(destination);raise
    finally:
        shutil.rmtree(work,ignore_errors=True)

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("command",choices=["backup","restore"])
    p.add_argument("source",type=Path);p.add_argument("destination",type=Path)
    a=p.parse_args()
    (backup if a.command=="backup" else restore)(a.source,a.destination)
    print("Completed. No knowledge was published.")
