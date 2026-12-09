import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { REFUSAL, workspaces } from './tutor.mjs';

const exec = promisify(execFile);
const segment = (level, lesson) => ({level,lesson,startSeconds:0,text:'Material ficticio autorizado de la clase '+lesson+' para probar el laboratorio.',approved:true});
async function fixture(fn) {
  const dir=await mkdtemp(join(tmpdir(),'trenoro-publish-'));
  const file=join(dir,'knowledge.json'), input=join(dir,'input.json');
  const spaces=workspaces({}), docs=new Map(), indexes=new Map(spaces.map(s=>[s,new Set()]));
  const control={failAdd:null,failDelete:null,deleteCalls:[],uploads:0};
  const server=createServer(async(req,res)=>{
    const send=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
    try {
      assert.equal(req.headers.authorization,'Bearer fixture');
      if(req.url==='/api/v1/workspaces')return send(200,{workspaces:spaces.map(slug=>({slug}))});
      const chunks=[];for await(const chunk of req)chunks.push(chunk);
      const raw=Buffer.concat(chunks);
      if(req.url==='/api/v1/document/upload'){
        const form=await new Response(raw,{headers:{'Content-Type':req.headers['content-type']}}).formData();
        const {title}=JSON.parse(form.get('metadata'));
        const location='custom-documents/'+title+'.json';
        docs.set(location,{title,text:await form.get('file').text()});control.uploads++;
        return send(200,{success:true,documents:[{title,location}]});
      }
      const match=req.url.match(/^\/api\/v1\/workspace\/([^/]+)\/(update-embeddings|vector-search)$/);
      if(!match||!indexes.has(match[1]))return send(404,{});
      const [,slug,action]=match, body=JSON.parse(raw), index=indexes.get(slug);
      if(action==='update-embeddings'){
        if(body.adds.length && control.failAdd===slug)return send(500,{});
        if(body.deletes.length){control.deleteCalls.push(slug);if(control.failDelete===slug)return send(500,{});}
        for(const id of body.adds)index.add(id);
        for(const id of body.deletes)index.delete(id);
        return send(200,{workspace:{slug}});
      }
      return send(200,{results:[...index].map(id=>docs.get(id)).filter(d=>d.text.includes(body.query)||body.query==='material').map(d=>({text:d.text,metadata:{title:d.title},score:.98}))});
    }catch{return send(500,{});}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const env={...process.env,KNOWLEDGE_REGISTRY:file,ANYTHINGLLM_URL:'http://127.0.0.1:'+server.address().port,ANYTHINGLLM_API_KEY:'fixture',WORKSPACE_STARTER:spaces[0],WORKSPACE_PRO:spaces[1],WORKSPACE_ELITE:spaces[2],RAG_SCORE_THRESHOLD:'0.65'};
  const run=async(...args)=>(await exec(process.execPath,[new URL('./knowledge.mjs',import.meta.url).pathname,...args],{env,timeout:20000})).stdout;
  const publish=async(rows)=>{await writeFile(input,JSON.stringify(rows));return run('publish',input);};
  const registry=async()=>JSON.parse(await readFile(file,'utf8'));
  try{await run('bootstrap');await fn({run,publish,registry,indexes,spaces,control});}
  finally{await new Promise(resolve=>server.close(resolve));await rm(dir,{recursive:true,force:true});}
}

test('complete batch, cumulative indexing, duplicate retry and private query',async()=>fixture(async({run,publish,registry,indexes,spaces,control})=>{
  const rows=[segment(1,'ALFA'),segment(2,'BETA'),segment(3,'GAMMA')];
  await publish(rows);
  assert.equal((await registry()).length,3);
  assert.deepEqual(spaces.map(s=>indexes.get(s).size),[1,2,3]);
  await publish(rows);assert.equal(control.uploads,3);
  assert.equal(JSON.parse(await run('list')).length,3);
  for(const [i,plan] of ['basic','pro','elite'].entries()){
    for(const [j,lesson] of ['ALFA','BETA','GAMMA'].entries()){
      const result=JSON.parse(await run('query',plan,lesson));
      assert.equal(result.status,200);
      if(j<=i)assert.match(result.body.answer,new RegExp(lesson));else assert.equal(result.body.answer,REFUSAL);
    }
  }
}));
test('mid-batch failure rolls back new visibility and preserves prior publication',async()=>fixture(async({publish,registry,indexes,spaces,control})=>{
  await publish([segment(1,'ORIGINAL')]);const before=await registry();
  control.failAdd=spaces[2];
  await assert.rejects(publish([segment(1,'NUEVO'),segment(3,'FALLA')]));
  assert.deepEqual(await registry(),before);
  assert.deepEqual(spaces.map(s=>indexes.get(s).size),[1,1,1]);
}));
test('revocation denies access even if one workspace deletion fails',async()=>fixture(async({run,publish,registry,spaces,control})=>{
  await publish([segment(1,'ALFA')]);const marker=(await registry())[0].marker;
  control.failDelete=spaces[0];
  await assert.rejects(run('revoke',marker));
  assert.equal((await registry())[0].published,false);
  assert.deepEqual(control.deleteCalls,spaces);
  assert.equal(JSON.parse(await run('query','basic','ALFA')).body.answer,REFUSAL);
  control.failDelete=null;await run('revoke',marker);
}));
