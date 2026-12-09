import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createUsage } from './usage.mjs';
import { selectEvidence } from './generation.mjs';

export const PLANS = Object.freeze({ basic: 1, pro: 2, elite: 3 });
export const SUPPORT = 'trenorosoporte@gmail.com';
export const REFUSAL = 'No encuentro información suficiente en el material de tu mentoría. Puedo ayudarte con los contenidos que tenés disponibles.';
export function workspaces(env = process.env) {
  const names = [env.WORKSPACE_STARTER || 'trenoro-starter', env.WORKSPACE_PRO || 'trenoro-pro', env.WORKSPACE_ELITE || 'trenoro-institutional'];
  if (new Set(names).size !== 3 || names.some(s => !/^[a-z0-9-]+$/.test(s))) throw new Error('Invalid workspace configuration');
  return names;
}
export const normalize = text => text.normalize('NFKC').replace(/\s+/gu, ' ').trim();
export function resolveLevel(account) {
  return account && account.active === true && typeof account.userId === 'string' && account.userId.length > 0 && Object.hasOwn(PLANS, account.academyPlan) ? PLANS[account.academyPlan] : 0;
}
// AnythingLLM's TextSplitter prepends a document_metadata header to each chunk.
export function approvedExcerpt(raw, approvedText) {
  if (typeof raw !== 'string' || typeof approvedText !== 'string') return '';
  const canonical = normalize(approvedText);
  const candidates = [normalize(raw)];
  const start = raw.indexOf('<document_metadata>');
  const end = raw.indexOf('</document_metadata>');
  if (start >= 0 && start <= 160 && end > start && end - start <= 2048) {
    candidates.push(normalize(raw.slice(end + '</document_metadata>'.length)));
  }
  return candidates.find(text => text.length >= 25 && canonical.includes(text)) || '';
}
export function approvedResults(results, registry, level, threshold) {
  if (!Array.isArray(results) || !Array.isArray(registry)) return [];
  const approved = new Map(registry.filter(d => d.published === true && Number.isInteger(d.level) && d.level >= 1 && d.level <= level).map(d => [d.marker, d]));
  const seen = new Set(), output = [];
  for (const row of results) {
    const record = approved.get(row?.metadata?.title);
    if (!record || seen.has(record.marker) || typeof row.text !== 'string' || !Number.isFinite(row.score) || row.score < threshold) continue;
    const text = approvedExcerpt(row.text, record.text);
    if (!text) continue;
    seen.add(record.marker);
    output.push({ text, lesson: record.lesson, startSeconds: record.startSeconds });
    if (output.length === 2) break;
  }
  return output;
}
export function answerFromSources(sources) {
  if (!sources.length) return { answer: REFUSAL, sources: [] };
  return { answer: sources.map(s => s.text).join('\n\n'), sources: sources.map(({ lesson, startSeconds }) => ({ lesson, startSeconds })) };
}
export async function api(path, body, env = process.env, fetcher = fetch) {
  if (!env.ANYTHINGLLM_URL || !env.ANYTHINGLLM_API_KEY) throw new Error('Missing private RAG settings');
  const response = await fetcher(env.ANYTHINGLLM_URL.replace(/\/$/, '') + '/api/v1' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: 'Bearer ' + env.ANYTHINGLLM_API_KEY, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(60000)
  });
  if (!response.ok) throw new Error('RAG service unavailable');
  return response.json();
}
export async function authenticate(req, env = process.env, fetcher = fetch) {
  const authorization = req.headers.authorization;
  const cookie = req.headers.cookie;
  if ((!authorization && !cookie) || !env.MEMBERSHIP_VERIFY_URL || !env.MEMBERSHIP_SERVICE_KEY) return null;
  const response = await fetcher(env.MEMBERSHIP_VERIFY_URL, {
    method: 'POST', headers: { 'X-TRENORO-Service-Key': env.MEMBERSHIP_SERVICE_KEY, ...(authorization ? { authorization } : {}), ...(cookie ? { cookie } : {}) },
    redirect: 'error', signal: AbortSignal.timeout(8000)
  });
  if (response.status === 401 || response.status === 403) return null;
  if (!response.ok) throw new Error('Membership service unavailable');
  return response.json();
}
export async function queryTutor(question, account, { env = process.env, fetcher = fetch, loadRegistry = async () => JSON.parse(await readFile(env.KNOWLEDGE_REGISTRY || '/data/knowledge.json', 'utf8')), usage = null } = {}) {
  const level = resolveLevel(account);
  if (!level) return { status: 403, body: { answer: 'Necesitás una mentoría activa. Soporte: ' + SUPPORT, sources: [] } };
  if (typeof question !== 'string' || question.trim().length < 3 || question.length > 1500) return { status: 400, body: { answer: 'Escribí una pregunta de entre 3 y 1500 caracteres.', sources: [] } };
  const threshold = Number(env.RAG_SCORE_THRESHOLD || '0.65');
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 1) throw new Error('Invalid RAG threshold');
  const registry = await loadRegistry();
  if (!Array.isArray(registry)) throw new Error('Invalid knowledge registry');
  const workspace = workspaces(env)[level - 1];
  const data = await api('/workspace/' + workspace + '/vector-search', { query: question.trim(), topN: 6, scoreThreshold: threshold }, env, fetcher);
  const sources = approvedResults(data.results, registry, level, threshold);
  const selected = await selectEvidence(question, sources, {env, usage});
  return { status: 200, body: answerFromSources(selected.sources), mode: selected.mode };
}
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}
async function readBody(req) {
  let size = 0, chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 8192) throw new Error('Invalid request body');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function createConcurrencyGate(globalLimit=16,userLimit=2) {
  if (![globalLimit,userLimit].every(n=>Number.isSafeInteger(n)&&n>=1&&n<=1000)||userLimit>globalLimit) throw Error('Invalid concurrency limits');
  let active=0;
  const users=new Map();
  return {
    acquire(id) {
      const count=users.get(id)||0;
      if(active>=globalLimit||count>=userLimit)return null;
      active++;users.set(id,count+1);
      let released=false;
      return ()=>{if(released)return;released=true;active--;const remaining=users.get(id)-1;if(remaining)users.set(id,remaining);else users.delete(id);};
    }
  };
}
export function makeServer(env = process.env) {
  const gate=createConcurrencyGate(Number(env.MAX_CONCURRENT_QUERIES??16),Number(env.MAX_USER_CONCURRENT_QUERIES??2));
  const rate = new Map();
  let usage;
  const server = createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && origin !== env.ACADEMY_ORIGIN) return send(res, 403, { answer: 'Origen no autorizado.', sources: [] });
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    }
    if (req.method === 'OPTIONS' && req.url === '/api/academy/ai/chat') { res.writeHead(204); return res.end(); }
    if (req.method === 'GET' && req.url === '/healthz') return send(res, 200, { ok: true });
    if (req.method !== 'POST' || req.url !== '/api/academy/ai/chat') return send(res, 404, { answer: 'Ruta no disponible.', sources: [] });
    if (!req.headers.authorization && (!origin || !req.headers.cookie)) return send(res, 401, { answer: 'Iniciá sesión con una cuenta verificada. Soporte: ' + SUPPORT, sources: [] });
    if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return send(res, 415, { answer: 'Formato no admitido.', sources: [] });
    try {
      const account = await authenticate(req, env);
      if (!resolveLevel(account)) return send(res, 403, { answer: 'Necesitás una mentoría activa. Soporte: ' + SUPPORT, sources: [] });
      const now = Date.now();
      for (const [key, item] of rate) if (item.until <= now) rate.delete(key);
      const limit = rate.get(account.userId) || { count: 0, until: now + 60000 };
      if (++limit.count > 12) return send(res, 429, { answer: 'Demasiadas consultas. Intentá en un minuto.', sources: [] });
      rate.set(account.userId, limit);
      let body;
      try { body = await readBody(req); } catch { return send(res, 400, { answer: 'Consulta inválida.', sources: [] }); }
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => k !== 'question')) return send(res, 400, { answer: 'Solo se admiten preguntas de texto.', sources: [] });
      if (typeof body.question !== 'string' || body.question.trim().length < 3 || body.question.length > 1500) return send(res,400,{answer:'Escribí una pregunta de entre 3 y 1500 caracteres.',sources:[]});
      const release=gate.acquire(account.userId);
      if(!release){res.setHeader('Retry-After','5');return send(res,429,{answer:'El tutor está ocupado. Intentá nuevamente en unos segundos.',sources:[]});}
      try {
      usage ??= createUsage(env);
      if (!usage.admit(account.userId)) return send(res,429,{answer:'Alcanzaste el límite diario de consultas. Volvé mañana (00:00 UTC).',sources:[]});
      try {
        const result = await queryTutor(body.question, account, { env, usage });
        usage.record(result.body.sources.length ? 'answers' : 'refusals', result.mode || 'free');
        return send(res, result.status, result.body);
      } catch (error) { usage.record('errors'); throw error; }
      } finally { release(); }
    } catch { return send(res, 503, { answer: 'El tutor no está disponible. Contactá a ' + SUPPORT + '.', sources: [] }); }
  });
  server.on('close',()=>usage?.close());
  return server;
}
if (process.argv[1] && import.meta.url === new URL('file://' + process.argv[1]).href) {
  makeServer().listen(Number(process.env.PORT || 8080), '0.0.0.0');
}
