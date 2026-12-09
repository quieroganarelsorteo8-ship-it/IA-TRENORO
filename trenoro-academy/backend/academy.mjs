import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, realpathSync, statSync, createReadStream } from 'node:fs';
import { dirname, resolve, relative, isAbsolute } from 'node:path';
import { createServer } from 'node:http';
import { pipeline } from 'node:stream/promises';
import { pathToFileURL } from 'node:url';
import { authenticate, resolveLevel } from './tutor.mjs';
const validId=s=>typeof s==='string'&&/^[a-z0-9][a-z0-9-]{0,79}$/.test(s);
export function openAcademy(path){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS lessons(id TEXT PRIMARY KEY,module TEXT NOT NULL,title TEXT NOT NULL,level INTEGER NOT NULL,duration INTEGER NOT NULL,position INTEGER NOT NULL,video TEXT NOT NULL,published INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS progress(uid TEXT NOT NULL,lesson TEXT NOT NULL REFERENCES lessons(id),seconds INTEGER NOT NULL,updated INTEGER NOT NULL,PRIMARY KEY(uid,lesson));');
 const visible=(id,level)=>db.prepare('SELECT * FROM lessons WHERE id=? AND published=1 AND level<=?').get(id,level);
 return {
  saveLesson(l){
   if(!validId(l.id)||typeof l.module!=='string'||!l.module.trim()||l.module.length>160||typeof l.title!=='string'||!l.title.trim()||l.title.length>160||![1,2,3].includes(l.level)||!Number.isSafeInteger(l.duration)||l.duration<1||l.duration>14400||!Number.isSafeInteger(l.position)||l.position<0||typeof l.video!=='string'||!/^([a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.mp4$/.test(l.video))throw Error('Invalid lesson');
   db.prepare('INSERT INTO lessons VALUES(?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET module=excluded.module,title=excluded.title,level=excluded.level,duration=excluded.duration,position=excluded.position,video=excluded.video,published=0').run(l.id,l.module,l.title,l.level,l.duration,l.position,l.video);
  },
  publish(id,flag){if(!validId(id)||typeof flag!=='boolean')throw Error('Invalid lesson');if(!db.prepare('UPDATE lessons SET published=? WHERE id=?').run(flag?1:0,id).changes)throw Error('Unknown lesson');},
  catalog(uid,level){return db.prepare('SELECT l.id,l.module,l.title,l.level,l.duration,l.position,MIN(l.duration,COALESCE(p.seconds,0)) AS resumeSeconds FROM lessons l LEFT JOIN progress p ON p.lesson=l.id AND p.uid=? WHERE l.published=1 AND l.level<=? ORDER BY l.module,l.position,l.id').all(uid,level).map(l=>({...l,completed:l.resumeSeconds>=Math.ceil(l.duration*.95)}));},
  listLessons(){return db.prepare('SELECT * FROM lessons ORDER BY module,position,id').all();},
  lesson:visible,
  progress(uid,level,id,seconds){
   const l=visible(id,level);if(!l)return null;
   if(!Number.isSafeInteger(seconds)||seconds<0||seconds>l.duration)throw Error('Invalid position');
   db.prepare('INSERT INTO progress VALUES(?,?,?,?) ON CONFLICT(uid,lesson) DO UPDATE SET seconds=excluded.seconds,updated=excluded.updated').run(uid,id,seconds,Date.now());
   return {resumeSeconds:seconds,completed:seconds>=Math.ceil(l.duration*.95)};
  },
  close(){db.close();}
 };
}
export function mediaPath(root,name){
 const base=realpathSync(root),file=realpathSync(resolve(base,name)),rel=relative(base,file);
 if(!rel||rel==='..'||rel.startsWith('../')||rel.startsWith('..\\')||isAbsolute(rel)||!statSync(file).isFile())throw Error('Invalid media');
 return file;
}
export function parseRange(value,size){
 if(value===undefined)return {start:0,end:size-1,partial:false};
 const m=/^bytes=(\d*)-(\d*)$/.exec(value);if(!m||(!m[1]&&!m[2]))return null;
 let start,end;
 if(!m[1]){const n=Number(m[2]);if(!Number.isSafeInteger(n)||n<1)return null;start=Math.max(0,size-n);end=size-1;}
 else{start=Number(m[1]);end=m[2]?Math.min(Number(m[2]),size-1):size-1;}
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start)return null;
 return {start,end,partial:true};
}
export function makeAcademyServer(store,{env=process.env,verify=req=>authenticate(req,env)}={}){
 const server=createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  const origin=req.headers.origin;
  if(origin&&origin!==env.ACADEMY_ORIGIN)return send(403,{});
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, Range');res.setHeader('Access-Control-Allow-Methods','GET, POST, HEAD, OPTIONS');res.setHeader('Access-Control-Expose-Headers','Content-Range, Accept-Ranges, Content-Length');}
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  try{
   if(!req.headers.authorization)return send(401,{});
   const account=await verify(req),level=resolveLevel(account);if(!level)return send(403,{});
   if(req.url==='/api/academy/catalog'&&req.method==='GET')return send(200,{lessons:store.catalog(account.userId,level)});
   const match=/^\/api\/academy\/lessons\/([a-z0-9-]{1,80})\/(progress|video)$/.exec(req.url);
   if(!match)return send(404,{});
   const [,id,action]=match;
   if(!store.lesson(id,level))return send(404,{});
   if(action==='progress'&&req.method==='POST'){
    let bytes=0;const chunks=[];for await(const c of req){bytes+=c.length;if(bytes>1024)return send(413,{});chunks.push(c);}
    try{const b=JSON.parse(Buffer.concat(chunks));return send(200,store.progress(account.userId,level,id,b.seconds));}catch{return send(400,{});}
   }
   if(action==='video'&&['GET','HEAD'].includes(req.method)){
    let file;try{file=mediaPath(env.ACADEMY_MEDIA_ROOT||'/media',store.lesson(id,level).video);}catch{return send(404,{});}
    const size=statSync(file).size,range=parseRange(req.headers.range,size);
    if(!range||size===0){res.writeHead(416,{'Content-Range':'bytes */'+size});return res.end();}
    const {start,end,partial}=range;
    res.writeHead(partial?206:200,{'Content-Type':'video/mp4','Content-Length':end-start+1,'Accept-Ranges':'bytes','Cache-Control':'private, no-store',...(partial?{'Content-Range':'bytes '+start+'-'+end+'/'+size}:{})});
    if(req.method==='HEAD')return res.end();
    await pipeline(createReadStream(file,{start,end}),res);return;
   }
   return send(405,{});
  }catch{if(!res.headersSent)send(503,{});else res.destroy();}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;return server;
}
async function main(){
 const [command,arg,flag]=process.argv.slice(2),store=openAcademy(process.env.ACADEMY_DB||'/data/academy.sqlite');
 if(command==='serve'){makeAcademyServer(store).listen(Number(process.env.ACADEMY_PORT||8083),process.env.ACADEMY_HOST||'127.0.0.1');return;}
 try{
  if(command==='save'){const {readFile}=await import('node:fs/promises');store.saveLesson(JSON.parse(await readFile(arg,'utf8')));}
  else if(command==='publish'&&['true','false'].includes(flag)){
   if(flag==='true'){const lesson=store.listLessons().find(l=>l.id===arg);if(!lesson)throw Error('Unknown lesson');const file=mediaPath(process.env.ACADEMY_MEDIA_ROOT||'/media',lesson.video);if(!statSync(file).size)throw Error('Empty media');}
   store.publish(arg,flag==='true');
  }
  else if(command==='list')console.log(JSON.stringify(store.listLessons(),null,2));
  else throw Error('Use serve | list | save lesson.json | publish ID true/false');
 }finally{store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
