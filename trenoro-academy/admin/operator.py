"""Private operator commands. No public administrative HTTP endpoints."""
import json
import os
import re
import subprocess
from pathlib import Path
from datetime import datetime, timezone

ROOT=Path(__file__).resolve().parents[1]
ALLOWED={"identity":{"list":0,"grant":3,"revoke":1},"academy":{"list":0,"save":1,"publish":2}}

def operator(service, command, *args):
    if service not in ALLOWED or ALLOWED[service].get(command)!=len(args):
        raise ValueError("Operación administrativa no permitida")
    args=list(map(str,args))
    if service=="identity" and command!="list":
        if not re.fullmatch(r"[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}",args[0]):
            raise ValueError("Identificador de estudiante inválido")
        if command=="grant":
            if args[1] not in ("basic","pro","elite"):
                raise ValueError("Membresía inválida")
            expiry=datetime.fromisoformat(args[2].replace("Z","+00:00"))
            if expiry.tzinfo is None or expiry<=datetime.now(timezone.utc):
                raise ValueError("Indicar vencimiento futuro con zona horaria")
    if service=="academy" and command=="publish":
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]{0,79}",args[0]) or args[1] not in ("true","false"):
            raise ValueError("Publicación inválida")
    # Explicit mode avoids accidentally opening a different database from the running service.
    mode=os.environ.get("TRENORO_OPERATOR_MODE")
    if mode=="docker":
        cmd=["docker","compose","-f",str(ROOT/"compose.staging.yml"),"exec","-T",service,"node","backend/"+service+".mjs",command]
        if service=="academy" and command=="save":
            # Send the JSON by stdin to a fixed, private CLI handler; no shell or copied temp files.
            raw=Path(args[0]).read_text(encoding="utf-8")
            if len(raw.encode("utf-8"))>8192:raise ValueError("Metadatos demasiado extensos")
            cmd+=["-"]
            result=subprocess.run(cmd,cwd=ROOT,input=raw,text=True,capture_output=True,timeout=60)
        else:
            result=subprocess.run(cmd+args,cwd=ROOT,text=True,capture_output=True,timeout=60)
    elif mode=="local":
        dbvar="IDENTITY_DB" if service=="identity" else "ACADEMY_DB"
        if not os.environ.get(dbvar):
            raise ValueError("Configurá explícitamente la base de datos local "+dbvar)
        result=subprocess.run(["node",str(ROOT/"backend"/(service+".mjs")),command,*args],cwd=ROOT,text=True,capture_output=True,timeout=60)
    else:
        raise ValueError("Configurá TRENORO_OPERATOR_MODE=local o docker antes de administrar")
    if result.returncode:
        raise RuntimeError("Operación administrativa rechazada. Revisá el servicio y los datos.")
    return result.stdout
