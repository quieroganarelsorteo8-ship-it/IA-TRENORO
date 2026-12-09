"""Import the original TradeFlow ZIP without uploading its content or secrets."""
from pathlib import Path
from zipfile import ZipFile
import hashlib, json, re, shutil, sys, tempfile

root = Path(__file__).resolve().parent
if len(sys.argv) != 2:
    raise SystemExit("Usage: python3 import_tradeflow.py /path/to/original.zip")
archive = Path(sys.argv[1])
expected = "fbe9fade0721882f6d5ac37a191a510d2c76b047c01bac76f66efe6dc7af8ee1"
if hashlib.sha256(archive.read_bytes()).hexdigest() != expected:
    raise SystemExit("ZIP differs from the audited original; review it before importing.")
dest = root / "app"
if dest.exists():
    raise SystemExit("app/ already exists; refusing to overwrite.")
allowed = ["App.tsx", "index.tsx", "index.html", "package.json", "types.ts", "tsconfig.json", "vite.config.ts", ".gitignore", "metadata.json",
           "components/LandingPage.tsx", "components/Dashboard.tsx", "components/AuthFlow.tsx", "components/TermsOfService.tsx", "components/PrivacyPolicy.tsx"]

def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError("Expected exactly one source match: " + old[:80])
    return text.replace(old, new, 1)

with tempfile.TemporaryDirectory(dir=root) as td:
    app = Path(td) / "app"
    app.mkdir()
    with ZipFile(archive) as z:
        for name in allowed:
            p = app / name
            p.parent.mkdir(parents=True, exist_ok=True)
            p.write_bytes(z.read(name))
    (app / "services").mkdir()
    shutil.copyfile(root / "frontend" / "tutorService.ts", app / "services" / "tutorService.ts")
    package = json.loads((app / "package.json").read_text())
    package["name"] = "trenoro-academy"
    package["dependencies"].pop("@google/genai", None)
    (app / "package.json").write_text(json.dumps(package, indent=2) + "\n")
    p = app / "components/Dashboard.tsx"
    s = p.read_text()
    s = replace_once(s, "import { askTradingAssistant, generateMarketScenario } from '../services/geminiService';", "import { askTradingAssistant } from '../services/tutorService';")
    start, end = s.index("// --- Trading Simulator Component ---"), s.index("// --- FAQ & Contact Sections ---")
    s = s[:start] + s[end:]
    s = replace_once(s, "'roadmap' | 'grid' | 'ai' | 'simulator'", "'roadmap' | 'grid' | 'ai'")
    s, n = re.subn(r"^.*<button onClick=\{\(\) => setActiveTab\('simulator'\)\}.*\n", "", s, flags=re.M)
    if n != 1: raise ValueError("Simulator tab not found")
    s = replace_once(s, "      {activeTab === 'simulator' && <TradingSimulator />}\n", "")
    start, end = s.index("const ContactSection ="), s.index("// --- MAIN DASHBOARD COMPONENT ---")
    s = s[:start] + '''const ContactSection = () => (
      <div className="glass-card p-8 rounded-xl max-w-xl mx-auto">
        <h2 className="text-xl font-bold text-white mb-4">Soporte TRENORO</h2>
        <p className="text-slate-300 mb-4">Para inconvenientes técnicos, facturación o acceso a tu mentoría, escribinos por correo.</p>
        <a className="text-cyan-400 underline break-all" href="mailto:trenorosoporte@gmail.com">trenorosoporte@gmail.com</a>
      </div>
    );

''' + s[end:]
    s = s.replace("Tu camino a la rentabilidad garantizada", "Tu camino de aprendizaje en trading")
    s = s.replace("TradeFlow AI Assistant", "TRENORO AI").replace("TradeFlow AI", "TRENORO AI")
    s = s.replace("Trade<span className=\"text-cyan-400\">Flow</span>", "TRENORO")
    s = s.replace("rounded-lg text-sm \x24{msg.role", "rounded-lg text-sm whitespace-pre-wrap \x24{msg.role")
    p.write_text(s)
    # Keep the existing auth screens only for explicitly enabled local demo mode.
    p = app / "components/AuthFlow.tsx"
    s = p.read_text()
    for name in ("handleRegisterSubmit", "handleLoginSubmit", "handlePaymentSubmit"):
        old = "const " + name + " = (e: React.FormEvent) => {\n    e.preventDefault();"
        new = old + "\n    if (import.meta.env.VITE_ACADEMY_DEMO !== 'true') { alert('El acceso real todavía no está conectado. Soporte: trenorosoporte@gmail.com'); return; }"
        s = replace_once(s, old, new)
    p.write_text(s)
    p = app / "index.html"
    s = p.read_text()
    s = re.sub(r'<script type="importmap">.*?</script>', '', s, flags=re.S)
    s = s.replace('<link rel="stylesheet" href="/index.css">', '')
    p.write_text(s)
    for p in [app / "index.html", app / "components/LandingPage.tsx", app / "components/TermsOfService.tsx", app / "components/PrivacyPolicy.tsx"]:
        s = p.read_text().replace("Trade<span className=\"text-cyan-400\">Flow</span>", "TRENORO").replace("TradeFlow", "TRENORO").replace("TRADEFLOW", "TRENORO").replace("privacidad@tradeflow.com", "trenorosoporte@gmail.com")
        p.write_text(s)
    (app / "vite-env.d.ts").write_text('/// <reference types="vite/client" />\n')
    (app / ".env.example").write_text("VITE_ACADEMY_API_URL=http://localhost:8080\nVITE_ACADEMY_DEMO=false\n")
    (app / "README.md").write_text("TRENORO Academy frontend. npm install; npm run dev. Demo is local only, real login and payments still require integration. Never put API credentials in VITE variables.\n")
    shutil.move(str(app), str(dest))
print("Imported:", dest)
