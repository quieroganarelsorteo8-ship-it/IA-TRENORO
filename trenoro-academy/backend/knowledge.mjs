import { readFile, writeFile, mkdir, rename, rmdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { api, workspaces, normalize, approvedExcerpt, queryTutor } from './tutor.mjs';
const env = process.env;
const file = env.KNOWLEDGE_REGISTRY || '/data/knowledge.json';
const spaces = workspaces(env);
async function load() {
  try { const data = JSON.parse(await readFile(file, 'utf8')); if (!Array.isArray(data)) throw new Error('Invalid registry'); return data; }
  catch (e) { if (e.code === 'ENOENT') return []; throw e; }
}
async function save(data) {
  const temporary = file + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
  await rename(temporary, file);
}
async function bootstrap() {
  const existing = await api('/workspaces');
  if (!Array.isArray(existing.workspaces)) throw new Error('Invalid workspace list');
  for (const slug of spaces) {
    if (existing.workspaces.some(w => w.slug === slug)) continue;
    const created = await api('/workspace/new', { name: slug, chatMode: 'query', openAiHistory: 0, openAiTemp: 0, queryRefusalResponse: 'No hay material autorizado suficiente.' });
    if (created.workspace?.slug !== slug) throw new Error('Unexpected workspace slug; configure WORKSPACE_* to match the created slug before retrying: ' + created.workspace?.slug);
  }
  await save(await load());
}
function validateSegment(segment) {
  if (!segment || typeof segment.lesson !== 'string' || !segment.lesson.trim() || segment.lesson.length > 160 ||
      !Number.isInteger(segment.level) || segment.level < 1 || segment.level > 3 ||
      !Number.isInteger(segment.startSeconds) || segment.startSeconds < 0 ||
      typeof segment.text !== 'string' || normalize(segment.text).length < 25 || normalize(segment.text).length > 2500 ||
      segment.approved !== true) throw new Error('Each segment needs lesson, level 1-3, startSeconds, text (25-2500 chars), approved:true');
}
async function publish(segment, registry, staged) {
  validateSegment(segment);
  const text = normalize(segment.text);
  if (registry.some(r => r.published && r.level === segment.level && r.lesson === segment.lesson && r.startSeconds === segment.startSeconds && r.text === text)) return;
  const marker = 'trenoro-' + randomUUID() + '-l' + segment.level;
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/plain' }), marker + '.txt');
  form.append('metadata', JSON.stringify({ title: marker, docAuthor: 'TRENORO', description: 'Material educativo aprobado', docSource: 'trenoro-approved' }));
  // Do not publish the registry until the upload and indexing for every authorized workspace succeed.
  const response = await fetch(env.ANYTHINGLLM_URL.replace(/\/$/, '') + '/api/v1/document/upload', {
    method: 'POST', headers: { Authorization: 'Bearer ' + env.ANYTHINGLLM_API_KEY },
    body: form, redirect: 'error', signal: AbortSignal.timeout(120000)
  });
  if (!response.ok) throw new Error('Upload failed');
  const data = await response.json();
  if (data.success !== true || !Array.isArray(data.documents) || !data.documents.length ||
      data.documents.some(d => typeof d.location !== 'string' || d.title !== marker)) throw new Error('Upload metadata not confirmed; no content published');
  const locations = data.documents.map(d => d.location);
  const targets = spaces.slice(segment.level - 1);
  const attempted = [];
  try {
    for (const slug of targets) {
      attempted.push(slug);
      const result = await api('/workspace/' + slug + '/update-embeddings', { adds: locations, deletes: [] });
      if (!result.workspace || result.message) throw new Error('Embedding update failed');
      // Verify that the approved document is actually retrievable and retains its marker.
      const probe = await api('/workspace/' + slug + '/vector-search', { query: text, topN: 10, scoreThreshold: 0 });
      if (!probe.results?.some(r => r.metadata?.title === marker && approvedExcerpt(r.text, text))) throw new Error('Embedding verification failed for ' + slug);
    }
    registry.push({ marker, lesson: segment.lesson.trim(), level: segment.level, startSeconds: segment.startSeconds, text, published: true, locations });
    staged.push({ locations, targets });
  } catch (error) {
    for (const slug of attempted) { try { await api('/workspace/' + slug + '/update-embeddings', { adds: [], deletes: locations }); } catch {} }
    throw error;
  }
  console.log('Published approved segment:', marker, 'level', segment.level);
}
async function revoke(marker, registry) {
  const record = registry.find(r => r.marker === marker);
  if (!record) throw new Error('Unknown marker');
  record.published = false;
  await save(registry); // deny access before deleting any vectors
  const failures = [];
  for (const slug of spaces) {
    try { const result = await api('/workspace/' + slug + '/update-embeddings', { adds: [], deletes: record.locations }); if (!result.workspace || result.message) throw Error('Deletion failed'); }
    catch { failures.push(slug); }
  }
  if (failures.length) throw Error('Access revoked; vector cleanup pending in: ' + failures.join(', '));
}
await mkdir(dirname(file), { recursive: true, mode: 0o700 });
const lock = file + '.lock';
await mkdir(lock, { mode: 0o700 });
try {
  const [command, arg, question] = process.argv.slice(2);
  if (command === 'bootstrap') await bootstrap();
  else if (command === 'publish') {
    const segments = JSON.parse(await readFile(arg, 'utf8'));
    if (!Array.isArray(segments) || !segments.length) throw new Error('Provide an array of approved segments');
    segments.forEach(validateSegment);
    const registry = await load();
    const staged = [];
    try {
      for (const segment of segments) await publish(segment, registry, staged);
      await save(registry); // commit visibility for the whole batch at once
    } catch (error) {
      for (const item of staged) for (const slug of item.targets) {
        try { await api('/workspace/' + slug + '/update-embeddings', { adds: [], deletes: item.locations }); } catch {}
      }
      throw error;
    }
  } else if (command === 'revoke') await revoke(arg, await load());
  else if (command === 'list') {
    console.log(JSON.stringify((await load()).map(({marker,lesson,level,startSeconds,published})=>({marker,lesson,level,startSeconds,published})),null,2));
  } else if (command === 'query') {
    if (!['basic','pro','elite'].includes(arg)) throw Error('Invalid test membership');
    // Only available through this private administrator CLI; never expose as a student endpoint.
    const result=await queryTutor(question,{userId:'local-admin-lab',academyPlan:arg,active:true},{env,loadRegistry:load});
    console.log(JSON.stringify(result,null,2));
  } else throw new Error('Use bootstrap | publish /path/segments.json | revoke marker | list | query plan question');
} finally { await rmdir(lock); }
