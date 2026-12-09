import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const hash = text => createHash('sha256').update(text).digest('hex');
export function validateRegistry(rows) {
  if (!Array.isArray(rows)) throw Error('Invalid registry');
  const seen = new Set();
  for (const r of rows) {
    if (!r || typeof r.marker !== 'string' || !r.marker || seen.has(r.marker) ||
      !Number.isInteger(r.level) || r.level < 1 || r.level > 3 ||
      typeof r.lesson !== 'string' || !r.lesson.trim() || r.lesson.length > 160 ||
      !Number.isSafeInteger(r.startSeconds) || r.startSeconds < 0 ||
      typeof r.text !== 'string' || r.text.length < 25 || r.text.length > 2500 ||
      typeof r.published !== 'boolean' || !Array.isArray(r.locations) ||
      r.locations.some(x => typeof x !== 'string')) throw Error('Invalid registry record');
    seen.add(r.marker);
  }
  return rows;
}
export function snapshot(rows) {
  const data = JSON.stringify(validateRegistry(rows));
  return {version:1,createdAt:new Date().toISOString(),sha256:hash(data),data};
}
export function recoveryCandidates(bundle) {
  if (bundle?.version !== 1 || typeof bundle.data !== 'string' || hash(bundle.data) !== bundle.sha256) throw Error('Invalid backup integrity');
  return validateRegistry(JSON.parse(bundle.data)).map(({marker,lesson,level,startSeconds,text,published})=>({
    originalMarker:marker,lesson,level,startSeconds,text,previouslyPublished:published,approved:false
  }));
}
async function main() {
  const [command,input,output]=process.argv.slice(2);
  if (!input || !output || !['backup','recover'].includes(command)) throw Error('Use backup registry.json backup.json | recover backup.json review.json');
  const data=JSON.parse(await readFile(input,'utf8'));
  const result=command==='backup'?snapshot(data):recoveryCandidates(data);
  await writeFile(output,JSON.stringify(result,null,2),{flag:'wx',mode:0o600});
  console.log('Completed. Live registry and vector index unchanged.');
}
if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) await main();
