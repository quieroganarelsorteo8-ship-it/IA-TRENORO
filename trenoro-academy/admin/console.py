"""Private desktop knowledge console. Run locally, never as a public web service."""
import json
import math
import unicodedata
import os
import subprocess
import sys
import tempfile
import threading
from pathlib import Path
from tkinter import Tk, StringVar, BooleanVar, Text, filedialog, messagebox, ttk

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "media"))
from prepare_video import prepare, digest

def load_draft(folder):
    folder = Path(folder)
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    rows = json.loads((folder / "draft.json").read_text(encoding="utf-8"))
    if not isinstance(rows,list) or not rows or manifest.get("segmentCount") != len(rows):
        raise ValueError("Borrador inválido")
    if type(manifest.get("level")) is not int or manifest["level"] not in (1,2,3):
        raise ValueError("Nivel inválido")
    for r in rows:
        if r["level"] != manifest["level"] or r["lesson"] != manifest["lesson"] or r.get("approved") is not False:
            raise ValueError("Metadatos o estado de revisión inválidos")
        if type(r["startSeconds"]) is not int or type(r["endSeconds"]) is not int or not 0 <= r["startSeconds"] <= r["endSeconds"] <= math.ceil(manifest["durationSeconds"]):
            raise ValueError("Marcas de tiempo inválidas")
    return manifest, rows

def approved_payload(rows, decisions):
    if len(rows) != len(decisions):
        raise ValueError("Revisión incompleta")
    result = []
    for row, decision in zip(rows, decisions):
        if decision["state"] not in ("approved","rejected"):
            raise ValueError("Revisá cada fragmento antes de publicar")
        if decision["state"] == "rejected":
            continue
        text = " ".join(unicodedata.normalize("NFKC", decision["text"]).split())
        if not 25 <= len(text) <= 2500:
            raise ValueError("Cada fragmento aprobado debe contener entre 25 y 2500 caracteres")
        result.append({**row, "text":text, "approved":True})
    if not result:
        raise ValueError("No hay fragmentos aprobados")
    return result

def write_json(path, data):
    path = Path(path)
    fd, name = tempfile.mkstemp(dir=path.parent, prefix=".review-")
    try:
        with os.fdopen(fd,"w",encoding="utf-8") as f:
            json.dump(data,f,ensure_ascii=False,indent=2)
        os.replace(name,path)
    finally:
        if os.path.exists(name): os.unlink(name)

def publisher(command, *args):
    backend = ROOT / "backend"
    env = os.environ.copy()
    env.setdefault("KNOWLEDGE_REGISTRY", str(Path.home()/".trenoro-private"/"knowledge.json"))
    result = subprocess.run(["node","--env-file-if-exists=.env","knowledge.mjs",command,*map(str,args)],
                            cwd=backend,env=env,capture_output=True,text=True,timeout=3600)
    if result.returncode:
        raise RuntimeError("La operación no se completó. Puede haber publicación parcial; revisá el registro antes de reintentar.")
    return result.stdout

class Console:
    def __init__(self, root):
        self.root=root; root.title("TRENORO AI — Administración local")
        root.geometry("900x720")
        self.folder=None; self.rows=[]; self.decisions=[]; self.index=0; self.busy=False
        self.video=StringVar(); self.lesson=StringVar(); self.level=StringVar(value="1")
        self.model=StringVar(); self.transcript=StringVar(); self.status=StringVar(value="Sin borrador")
        frame=ttk.Frame(root,padding=16); frame.pack(fill="both",expand=True)
        def field(label,var,select=None):
            line=ttk.Frame(frame); line.pack(fill="x",pady=3)
            ttk.Label(line,text=label,width=24).pack(side="left")
            ttk.Entry(line,textvariable=var).pack(side="left",fill="x",expand=True)
            if select: ttk.Button(line,text="Elegir",command=lambda:var.set(select() or var.get())).pack(side="left")
        field("Video",self.video,lambda:filedialog.askopenfilename(filetypes=[("Video","*.mp4 *.mov *.mkv *.webm")]))
        field("Título de clase",self.lesson)
        line=ttk.Frame(frame);line.pack(fill="x")
        ttk.Label(line,text="Nivel mínimo",width=24).pack(side="left")
        ttk.Combobox(line,textvariable=self.level,values=["1","2","3"],state="readonly",width=5).pack(side="left")
        ttk.Label(line,text="1 Starter · 2 Pro · 3 Institutional").pack(side="left",padx=8)
        field("Modelo Whisper local",self.model,filedialog.askdirectory)
        field("O transcripción JSON",self.transcript,lambda:filedialog.askopenfilename(filetypes=[("JSON","*.json")]))
        bar=ttk.Frame(frame);bar.pack(fill="x",pady=8)
        for title,fn in [("Procesar video",self.process),("Abrir borrador",self.open_draft),("Preparar espacios",lambda:self.job(lambda:publisher("bootstrap"),lambda _:self.status.set("Espacios preparados")))]:
            ttk.Button(bar,text=title,command=fn).pack(side="left",padx=3)
        ttk.Label(frame,textvariable=self.status,wraplength=840).pack(anchor="w")
        self.info=StringVar(value="Sin fragmentos")
        ttk.Label(frame,textvariable=self.info).pack(anchor="w",pady=6)
        self.editor=Text(frame,height=12,wrap="word");self.editor.pack(fill="both",expand=True)
        bar=ttk.Frame(frame);bar.pack(fill="x",pady=8)
        for title,fn in [("Anterior",lambda:self.move(-1)),("Siguiente",lambda:self.move(1)),("Aprobar texto",lambda:self.mark("approved")),("Rechazar",lambda:self.mark("rejected")),("Ver fotogramas",self.frames),("Guardar revisión",self.save_review)]:
            ttk.Button(bar,text=title,command=fn).pack(side="left",padx=3)
        bar=ttk.Frame(frame);bar.pack(fill="x")
        ttk.Button(bar,text="Exportar aprobados",command=self.export).pack(side="left")
        ttk.Button(bar,text="Publicar en AnythingLLM",command=self.publish).pack(side="left",padx=6)
        ttk.Button(bar,text="Retirar fragmento",command=self.revoke).pack(side="left")
        ttk.Label(frame,text="Local y privado. No subir borradores ni credenciales a GitHub.").pack(anchor="w",pady=8)
    def job(self,fn,done):
        if self.busy:return
        self.busy=True;self.status.set("Procesando…")
        def worker():
            try:
                result=fn()
                self.root.after(0,lambda:self.finish(done,result))
            except Exception as e:
                msg=str(e)
                self.root.after(0,lambda:self.fail(msg))
        threading.Thread(target=worker,daemon=True).start()
    def finish(self,done,result):
        self.busy=False
        try: done(result)
        except Exception as e:self.fail(str(e))
    def fail(self,msg):
        self.busy=False;self.status.set("Operación no completada")
        messagebox.showerror("TRENORO",msg)
    def process(self):
        if self.busy:return
        try:
            video=Path(self.video.get()); lesson=self.lesson.get(); level=int(self.level.get())
            model=self.model.get() or None; transcript=self.transcript.get() or None
            if bool(model)==bool(transcript):raise ValueError("Elegí un modelo local o una transcripción, no ambos")
            if not video.is_file():raise ValueError("Elegí un video válido")
            base=Path.home()/".trenoro-private"/"drafts";base.mkdir(parents=True,exist_ok=True)
            target=base/digest(video)
            if target.exists():raise ValueError("Este video ya tiene borrador; abrilo para revisarlo")
            self.job(lambda:prepare(video,target,lesson,level,model,transcript),lambda _:self.load(target))
        except Exception as e:self.fail(str(e))
    def open_draft(self):
        if self.busy:return
        folder=filedialog.askdirectory()
        if folder:
            try:self.load(Path(folder))
            except Exception as e:self.fail(str(e))
    def load(self,folder):
        self.manifest,self.rows=load_draft(folder); self.folder=folder;self.index=0
        self.decisions=[{"state":"pending","text":r["text"]} for r in self.rows]
        review = folder / "review.json"
        if review.exists():
            saved = json.loads(review.read_text(encoding="utf-8"))
            if saved.get("draft") != self.rows or len(saved.get("decisions", [])) != len(self.rows):
                raise ValueError("La revisión guardada no coincide con el borrador")
            if any(not isinstance(d,dict) or d.get("state") not in ("pending","approved","rejected") or not isinstance(d.get("text"),str) for d in saved["decisions"]):
                raise ValueError("Revisión guardada inválida")
            self.decisions=saved["decisions"]
        self.status.set("Borrador listo para revisión");self.show()
    def show(self):
        if not self.rows:return
        r=self.rows[self.index];d=self.decisions[self.index]
        self.info.set(f"{self.index+1}/{len(self.rows)} · {r['lesson']} · nivel {r['level']} · {r['startSeconds']}–{r['endSeconds']} s · {d['state']}")
        self.editor.delete("1.0","end");self.editor.insert("1.0",d["text"])
    def capture(self):
        d=self.decisions[self.index];text=self.editor.get("1.0","end-1c")
        if text!=d["text"]:d.update(text=text,state="pending")
    def move(self,n):
        if self.busy or not self.rows:return
        self.capture();self.save_review();self.index=max(0,min(len(self.rows)-1,self.index+n));self.show()
    def mark(self,state):
        if self.busy or not self.rows:return
        self.capture();self.decisions[self.index]["state"]=state;self.save_review();self.show()
    def save_review(self):
        if self.busy or not self.rows:return
        try:
            self.capture()
            write_json(self.folder/"review.json",{"draft":self.rows,"decisions":self.decisions})
            self.status.set("Revisión guardada localmente")
        except Exception as e:self.fail(str(e))
    def frames(self):
        if not self.folder:return
        folder=self.folder/"frames"
        if sys.platform=="win32":os.startfile(folder)
        elif sys.platform=="darwin":subprocess.Popen(["open",str(folder)])
        else:subprocess.Popen(["xdg-open",str(folder)])
    def payload(self):
        if not self.rows:raise ValueError("Abrí un borrador primero")
        self.capture();return approved_payload(self.rows,self.decisions)
    def export(self):
        if self.busy:return
        try:
            data=self.payload()
            path=filedialog.asksaveasfilename(defaultextension=".json",filetypes=[("JSON","*.json")])
            if path:write_json(path,data);self.status.set("Fragmentos aprobados exportados")
        except Exception as e:self.fail(str(e))
    def publish(self):
        if self.busy:return
        try:
            data=self.payload()
            self.save_review()
            if not messagebox.askyesno("Confirmar",f"Publicar {len(data)} fragmentos de nivel {self.manifest['level']} en los espacios autorizados?"):return
            def task():
                with tempfile.TemporaryDirectory() as tmp:
                    path=Path(tmp)/"approved.json";write_json(path,data)
                    return publisher("publish",path)
            self.job(task,lambda _:self.status.set("Publicación completada; verificá las consultas en el tutor"))
        except Exception as e:self.fail(str(e))
    def revoke(self):
        if self.busy:return
        from tkinter.simpledialog import askstring
        marker=askstring("Retirar fragmento","Identificador exacto del fragmento publicado")
        if marker and messagebox.askyesno("Confirmar","Retirar este fragmento de todas las membresías?"):
            self.job(lambda:publisher("revoke",marker),lambda _:self.status.set("Fragmento retirado"))

if __name__=="__main__":
    root=Tk();Console(root);root.mainloop()
