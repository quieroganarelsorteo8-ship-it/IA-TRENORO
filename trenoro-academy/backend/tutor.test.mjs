import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveLevel, workspaces, approvedResults, answerFromSources, queryTutor, REFUSAL, makeServer, approvedExcerpt } from './tutor.mjs';

const entry = (level, marker) => ({ marker, level, published: true, lesson: 'Lesson ' + level, startSeconds: 42, text: 'Texto aprobado de la lección número ' + level + ' con suficiente longitud.' });
const registry = [entry(1,'basic-doc'), entry(2,'pro-doc'), entry(3,'elite-doc'), {...entry(1,'revoked'),published:false}];
const row = (e, score=0.9) => ({ metadata: { title: e.marker }, text: e.text, score });
const env = { ANYTHINGLLM_URL: 'http://private', ANYTHINGLLM_API_KEY: 'test', RAG_SCORE_THRESHOLD: '0.65' };
const account = academyPlan => ({ userId: 'u1', active: true, academyPlan });
test('unknown, expired and missing plans fail closed', () => {
  for (const a of [null, {}, {...account('elite'),active:false}, account('admin'), account('__proto__'), {...account('basic'),userId:''}]) assert.equal(resolveLevel(a),0);
});
test('three workspaces must be unique', () => {
  assert.deepEqual(workspaces({}),['trenoro-starter','trenoro-pro','trenoro-institutional']);
  assert.throws(()=>workspaces({WORKSPACE_PRO:'trenoro-starter'}));
});
test('server routes all tiers independently and blocks misindexed material', async () => {
  for (const [plan,level] of [['basic',1],['pro',2],['elite',3]]) {
    let called;
    const fetcher = async (url, request) => {
      called = url;
      assert.deepEqual(Object.keys(JSON.parse(request.body)).sort(),['query','scoreThreshold','topN']);
      return { ok:true, json:async()=>({results:[row(registry[2]),row(registry[1]),row(registry[0])]}) };
    };
    const result = await queryTutor('Explica la lección',account(plan),{env,fetcher,loadRegistry:async()=>registry});
    assert.equal(called,'http://private/api/v1/workspace/'+workspaces(env)[level-1]+'/vector-search');
    assert.equal(result.status,200);
    for (const e of registry.filter(e=>e.level>level)) assert.ok(!result.body.answer.includes(e.text));
    assert.ok(result.body.sources.length>0);
  }
});
test('advanced-only question for starter refuses even if advanced hit returned',async()=>{
  const result=await queryTutor('Reglas avanzadas',account('basic'),{env,loadRegistry:async()=>registry,fetcher:async()=>({ok:true,json:async()=>({results:[row(registry[2])]})})});
  assert.equal(result.body.answer,REFUSAL);
  assert.deepEqual(result.body.sources,[]);
});
test('unapproved, revoked, low score and modified text are refused',()=>{
  const results=[row(registry[3]),row(registry[0],0.1),{...row(registry[0]),text:'Contenido inventado no aprobado con suficiente longitud'},row(entry(1,'unknown'))];
  assert.deepEqual(approvedResults(results,registry,3,0.65),[]);
  assert.equal(answerFromSources([]).answer,REFUSAL);
});
test('no upstream request for unauthorized users',async()=>{
  const result=await queryTutor('Pregunta',account('other'),{env,fetcher:async()=>{throw new Error('must not call')},loadRegistry:async()=>{throw new Error('must not read')}});
  assert.equal(result.status,403);
});
test('untrusted HTTP origin and unauthenticated calls rejected',async()=>{
  const server=makeServer({ACADEMY_ORIGIN:'https://academy.example'});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try {
    const url='http://127.0.0.1:'+server.address().port+'/api/academy/ai/chat';
    const headers={'Content-Type':'application/json'};
    const body=JSON.stringify({question:'hola',plan:'elite'});
    assert.equal((await fetch(url,{method:'POST',headers:{...headers,Origin:'https://attacker.example'},body})).status,403);
    assert.equal((await fetch(url,{method:'POST',headers,body})).status,401);
  } finally { await new Promise(resolve=>server.close(resolve)); }
});

test('AnythingLLM metadata headers never reach users, even when prefixed by embedder',()=>{
  const record = registry[0];
  const raw = 'passage: <document_metadata>\nsourceDocument: '+record.marker+'\npublished: today\n</document_metadata>\n\n'+record.text;
  assert.equal(approvedExcerpt(raw,record.text),record.text);
  const found = approvedResults([{...row(record),text:raw}],registry,1,0.65);
  assert.equal(found[0].text,record.text);
  assert.equal(approvedExcerpt(raw+' EXTRA',record.text),'');
});
