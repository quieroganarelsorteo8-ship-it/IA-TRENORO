import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createUsage } from './usage.mjs';
import { selectEvidence } from './generation.mjs';

test('daily quota persists across restart and resets at UTC midnight',()=>{
 const dir=mkdtempSync(join(tmpdir(),'trenoro-quota-'));
 let now=new Date('2026-12-09T12:00:00Z');
 const env={USAGE_DB:join(dir,'usage.sqlite'),DAILY_QUERY_LIMIT:'2'};
 let u=createUsage(env,{clock:()=>now});
 try{
  assert.equal(u.admit('student'),true);assert.equal(u.admit('student'),true);u.close();
  u=createUsage(env,{clock:()=>now});assert.equal(u.admit('student'),false);assert.equal(u.admit('other'),true);
  now=new Date('2026-12-10T00:00:00Z');assert.equal(u.admit('student'),true);
 }finally{u.close();rmSync(dir,{recursive:true,force:true});}
});
test('monthly reservation is persistent and serialized across connections',()=>{
 const dir=mkdtempSync(join(tmpdir(),'trenoro-budget-'));
 let now=new Date('2026-12-09T12:00:00Z');
 const env={USAGE_DB:join(dir,'usage.sqlite'),MONTHLY_BUDGET_MICROUSD:'100'};
 const a=createUsage(env,{clock:()=>now}),b=createUsage(env,{clock:()=>now});
 try{
  assert.equal(a.reserve(70),true);assert.equal(b.reserve(31),false);assert.equal(b.reserve(30),true);
  assert.equal(a.summary().reserved,100);
  now=new Date('2027-01-01T00:00:00Z');assert.equal(a.reserve(100),true);
 }finally{a.close();b.close();rmSync(dir,{recursive:true,force:true});}
});
const sources=[{text:'Fragmento ficticio básico autorizado.'},{text:'Otro fragmento ficticio autorizado.'}];
const env={AI_GENERATION_MODE:'openai-rank',OPENAI_API_KEY:'fixture',OPENAI_MODEL:'fixture',AI_REQUEST_RESERVE_MICROUSD:'10'};
test('zero budget and disabled mode never contact the provider',async()=>{
 let calls=0;const fetcher=async()=>{calls++;throw Error('unexpected');};
 const usage=createUsage({USAGE_DB:':memory:'});
 try{
  assert.deepEqual((await selectEvidence('Pregunta',sources,{env,usage,fetcher})).sources,sources);
  assert.equal((await selectEvidence('Pregunta',sources,{env:{},usage,fetcher})).mode,'free');
  assert.equal(calls,0);
 }finally{usage.close();}
});
test('paid provider selects only authorized IDs; invalid output falls back without refund',async()=>{
 const usage=createUsage({USAGE_DB:':memory:',MONTHLY_BUDGET_MICROUSD:'20'});
 const respond=text=>async()=>({ok:true,json:async()=>({output:[{type:'message',content:[{type:'output_text',text}]}]})});
 try{
  assert.deepEqual((await selectEvidence('Pregunta',sources,{env,usage,fetcher:respond('[1]')})).sources,[sources[1]]);
  assert.deepEqual((await selectEvidence('Pregunta',sources,{env,usage,fetcher:respond('[99]')})).sources,sources);
  assert.equal(usage.summary().reserved,20);
  assert.equal((await selectEvidence('Pregunta',sources,{env,usage,fetcher:respond('[0]')})).mode,'free');
 }finally{usage.close();}
});
test('statistics persist without question or answer text',()=>{
 const usage=createUsage({USAGE_DB:':memory:'});
 try{usage.admit('student');usage.record('answers');usage.record('errors','paid');const m=usage.summary();assert.equal(m.calls,1);assert.equal(m.answers,1);assert.equal(m.errors,1);assert.equal(m.free,1);assert.equal(m.paid,1);}finally{usage.close();}
});
