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
from review import load_review, save_review, edit_decision, approved_payload, write_json
from backup import backup, restore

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

def publisher(command, *args):
    backend = ROOT / "backend"
    env = os.environ.copy()
    cli = ["usage-report.mjs"] if command == "usage" else ["knowledge.mjs",command,*map(str,args)]
    result = subprocess.run(["node","--env-file-if-exists=.env",*cli],
                            cwd=backend,env=env,capture_output=True,text=True,timeout=3600)
    if result.returncode:
        raise RuntimeError("La operación no se completó. Revisá la configuración, el registro de publicaciones y el estado de limpieza antes de reintentar.")
    return result.stdout

class Console:
    def __init__(self, root):
        self.root=root; root.title("TRENORO AI — Administración local")
        root.geometry("900x720")
        root.protocol("WM_DELETE_WINDOW",self.close)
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
        ttk.Button(bar,text="Laboratorio",command=self.lab).pack(side="left",padx=6)
        ttk.Button(bar,text="Publicaciones",command=self.publications).pack(side="left")
        ttk.Button(bar,text="Consumo",command=self.usage_report).pack(side="left",padx=6)
        bar=ttk.Frame(frame);bar.pack(fill="x",pady=6)
        for title,fn in [("Respaldar borradores",self.backup_drafts),("Recuperar borradores",self.restore_drafts),("Respaldar registro",lambda:self.registry_copy("backup")),("Recuperar registro",lambda:self.registry_copy("recover"))]:
            ttk.Button(bar,text=title,command=fn).pack(side="left",padx=3)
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
        if self.busy or (self.rows and not self.save_review()):return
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
        if self.busy or (self.rows and not self.save_review()):return
        folder=filedialog.askdirectory()
        if folder:
            try:self.load(Path(folder))
            except Exception as e:self.fail(str(e))
    def load(self,folder):
        manifest,rows=load_draft(folder)
        decisions=load_review(folder,rows)
        self.manifest,self.rows,self.decisions=manifest,rows,decisions
        self.folder=folder;self.index=0
        self.status.set("Borrador listo para revisión");self.show()
    def show(self):
        if not self.rows:return
        r=self.rows[self.index];d=self.decisions[self.index]
        self.info.set(f"{self.index+1}/{len(self.rows)} · {r['lesson']} · nivel {r['level']} · {r['startSeconds']}–{r['endSeconds']} s · {d['state']}")
        self.editor.delete("1.0","end");self.editor.insert("1.0",d["text"])
    def capture(self):
        d=self.decisions[self.index];text=self.editor.get("1.0","end-1c")
        edit_decision(d,text)
    def move(self,n):
        if self.busy or not self.rows:return
        if not self.save_review():return
        self.index=max(0,min(len(self.rows)-1,self.index+n));self.show()
    def mark(self,state):
        if self.busy or not self.rows:return
        self.capture();self.decisions[self.index]["state"]=state;self.save_review();self.show()
    def save_review(self):
        if self.busy or not self.rows:return
        try:
            self.capture()
            save_review(self.folder,self.rows,self.decisions)
            self.status.set("Revisión guardada localmente")
            return True
        except Exception as e:self.fail(str(e));return False
    def close(self):
        if self.busy:
            messagebox.showwarning("TRENORO","Esperá a que termine la operación antes de cerrar.")
            return
        if self.rows and not self.save_review():return
        self.root.destroy()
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
            if not self.save_review():return
            if not messagebox.askyesno("Confirmar",f"Publicar {len(data)} fragmentos de nivel {self.manifest['level']} en los espacios autorizados?"):return
            def task():
                with tempfile.TemporaryDirectory() as tmp:
                    path=Path(tmp)/"approved.json";write_json(path,data)
                    return publisher("publish",path)
            self.job(task,lambda _:self.status.set("Publicación completada; verificá las consultas en el tutor"))
        except Exception as e:self.fail(str(e))
    def lab(self):
        if self.busy:return
        from tkinter.simpledialog import askstring
        question=askstring("Laboratorio privado","Pregunta de prueba (material publicado)")
        if not question:return
        plan=askstring("Membresía","basic / pro / elite",initialvalue="basic")
        if plan not in ("basic","pro","elite"):return
        self.job(lambda:publisher("query",plan,question),lambda result:self.show_result("Resultado del tutor",result))
    def usage_report(self):
        if self.busy:return
        self.job(lambda:publisher("usage"),lambda result:self.show_result("Consumo mensual (UTC)",result))
    def publications(self):
        if self.busy:return
        self.job(lambda:publisher("list"),lambda result:self.show_result("Registro de publicaciones",result))
    def show_result(self,title,result):
        from tkinter import Toplevel
        window=Toplevel(self.root);window.title(title);window.geometry("720x480")
        text=Text(window,wrap="word");text.pack(fill="both",expand=True)
        text.insert("1.0",result);text.configure(state="disabled")
    def backup_drafts(self):
        if self.busy or (self.rows and not self.save_review()):return
        source=Path.home()/".trenoro-private"/"drafts"
        output=filedialog.asksaveasfilename(defaultextension=".zip",filetypes=[("ZIP privado","*.zip")])
        if output and messagebox.askyesno("Copia privada","La copia no está cifrada. Guardala en almacenamiento privado cifrado. Continuar?"):
            self.job(lambda:backup(source,Path(output)),lambda _:self.status.set("Copia creada sin sobrescribir archivos"))
    def restore_drafts(self):
        if self.busy or (self.rows and not self.save_review()):return
        archive=filedialog.askopenfilename(filetypes=[("ZIP privado","*.zip")])
        if not archive:return
        parent=filedialog.askdirectory(title="Elegí la carpeta que contendrá la recuperación")
        if not parent:return
        from uuid import uuid4
        target=Path(parent)/("trenoro-recuperacion-"+uuid4().hex)
        self.job(lambda:restore(archive,target),lambda _:messagebox.showinfo("Recuperación aislada",str(target)+"\nAbrí el borrador recuperado para revisarlo. No se publicó contenido."))
    def registry_copy(self,command):
        if self.busy:return
        source=filedialog.askopenfilename(title="Elegí el registro privado o su copia",filetypes=[("JSON","*.json")])
        if not source:return
        output=filedialog.asksaveasfilename(defaultextension=".json",filetypes=[("JSON privado","*.json")])
        if not output:return
        if not messagebox.askyesno("Confirmar","Operación sobre archivos privados. No modifica el registro activo. La salida no está cifrada. Continuar?"):return
        def task():
            result=subprocess.run(["node",str(ROOT/"backend"/"registry-backup.mjs"),command,source,output],capture_output=True,text=True,timeout=120)
            if result.returncode:raise RuntimeError("No se completó la operación; verificá el archivo y que la salida no exista.")
        self.job(task,lambda _:self.status.set("Archivo privado creado; recuperación requiere aprobación"))
    def revoke(self):
        if self.busy:return
        from tkinter.simpledialog import askstring
        marker=askstring("Retirar fragmento","Identificador exacto del fragmento publicado")
        if marker and messagebox.askyesno("Confirmar","Retirar este fragmento de todas las membresías?"):
            self.job(lambda:publisher("revoke",marker),lambda _:self.status.set("Fragmento retirado"))

if __name__=="__main__":
    root=Tk();Console(root);root.mainloop()
