import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { makeServer, workspaces } from './tutor.mjs';
import { randomBytes } from 'node:crypto';

// Deliberately fictional material. Never import this into the production index.
const fixtures = [
 {marker:'lab-basic',level:1,lesson:'Laboratorio básico',startSeconds:12,text:'El concepto ficticio ALFA se representa mediante un círculo azul en el ejercicio de prueba.',published:true},
 {marker:'lab-pro',level:2,lesson:'Laboratorio intermedio',startSeconds:34,text:'El concepto ficticio BETA se representa mediante un cuadrado verde en el ejercicio de prueba.',published:true},
 {marker:'lab-elite',level:3,lesson:'Laboratorio avanzado',startSeconds:56,text:'El concepto ficticio GAMMA se representa mediante un triángulo violeta en el ejercicio de prueba.',published:true}
];
const topics = ['ALFA','BETA','GAMMA'];
const plans = ['basic','pro','elite'];
const json = (res,status,body) => {res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(body));};
const listen = server => new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',()=>resolve('http://127.0.0.1:'+server.address().port));});
const close = server => new Promise(resolve=>server.close(resolve));
export async function startLab() {
 const dir=await mkdtemp(join(tmpdir(),'trenoro-lab-'));
 const registry=join(dir,'knowledge.json');
 await writeFile(registry,JSON.stringify(fixtures),{mode:0o600});
 const secret=randomBytes(24).toString('hex');
 const tokens=Object.fromEntries(plans.map(p=>[p,randomBytes(24).toString('hex')]));
 const env={USAGE_DB:join(dir,'usage.sqlite'),KNOWLEDGE_REGISTRY:registry,ANYTHINGLLM_API_KEY:secret,MEMBERSHIP_SERVICE_KEY:secret,RAG_SCORE_THRESHOLD:'0.65'};
 const spaces=workspaces(env);
 const upstream=createServer(async(req,res)=>{
   if(req.method!=='POST') return json(res,405,{});
   if(req.url==='/verify'){
     if(req.headers['x-trenoro-service-key']!==secret)return json(res,403,{});
     const plan=plans.find(p=>req.headers.authorization==='Bearer '+tokens[p]);
     return plan?json(res,200,{userId:'lab-'+plan,academyPlan:plan,active:true}):json(res,401,{});
   }
   if(req.headers.authorization!=='Bearer '+secret)return json(res,403,{});
   const i=spaces.findIndex(s=>req.url==='/api/v1/workspace/'+s+'/vector-search');
   if(i<0)return json(res,404,{});
   try{
     let raw=''; for await(const chunk of req){raw+=chunk;if(raw.length>8192)return json(res,413,{});}
     const {query}=JSON.parse(raw);
     const matches=fixtures.filter((f,j)=>new RegExp('\\b'+topics[j]+'\\b','i').test(query));
     // Intentionally return all matching levels: tests the independent gateway authorization.
     return json(res,200,{results:matches.map(f=>({metadata:{title:f.marker},text:f.text,score:0.98}))});
   }catch{return json(res,400,{});}
 });
 let gateway;
 try{
   const url=await listen(upstream);
   env.ANYTHINGLLM_URL=url;env.MEMBERSHIP_VERIFY_URL=url+'/verify';
   gateway=makeServer(env);
   const gatewayUrl=await listen(gateway);
   return {url:gatewayUrl,tokens,close:async()=>{await close(gateway);await close(upstream);await rm(dir,{recursive:true,force:true});}};
 }catch(e){if(gateway?.listening)await close(gateway);if(upstream.listening)await close(upstream);await rm(dir,{recursive:true,force:true});throw e;}
}
