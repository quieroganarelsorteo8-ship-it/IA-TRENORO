"""Pure review state functions. No UI or network dependencies."""
import json
import os
import tempfile
import unicodedata
from pathlib import Path

def validate_decisions(rows, decisions):
    if not isinstance(decisions, list) or len(rows) != len(decisions):
        raise ValueError("Revisión incompleta")
    for d in decisions:
        if not isinstance(d, dict) or d.get("state") not in ("pending","approved","rejected") or not isinstance(d.get("text"),str):
            raise ValueError("Revisión inválida")
    return decisions

def load_review(folder, rows):
    path = Path(folder)/"review.json"
    if not path.exists():
        return [{"state":"pending","text":r["text"]} for r in rows]
    saved = json.loads(path.read_text(encoding="utf-8"))
    if saved.get("draft") != rows:
        raise ValueError("La revisión guardada no coincide con el borrador")
    return validate_decisions(rows,saved.get("decisions"))

def write_json(path,data):
    path=Path(path)
    fd,name=tempfile.mkstemp(dir=path.parent,prefix=".review-")
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as f:
            json.dump(data,f,ensure_ascii=False,indent=2)
            f.flush()
            os.fsync(f.fileno())
        os.replace(name,path)
    finally:
        if os.path.exists(name): os.unlink(name)

def save_review(folder,rows,decisions):
    validate_decisions(rows,decisions)
    write_json(Path(folder)/"review.json",{"draft":rows,"decisions":decisions})

def edit_decision(decision,text):
    if text != decision["text"]:
        decision.update(text=text,state="pending")

def approved_payload(rows,decisions):
    validate_decisions(rows,decisions)
    result=[]
    for row,d in zip(rows,decisions):
        if d["state"] == "pending":
            raise ValueError("Revisá cada fragmento antes de publicar")
        if d["state"] == "rejected":
            continue
        text=" ".join(unicodedata.normalize("NFKC",d["text"]).split())
        if not 25 <= len(text) <= 2500:
            raise ValueError("Cada fragmento aprobado debe contener entre 25 y 2500 caracteres")
        result.append({**row,"text":text,"approved":True})
    if not result:
        raise ValueError("No hay fragmentos aprobados")
    return result
