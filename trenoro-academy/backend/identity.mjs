import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { createServer } from 'node:http';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeAccountServer } from './accounts.mjs';
const derive=promisify(scrypt);
const digest=s=>createHash('sha256').update(s).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
const emailKey=s=>typeof s==='string'?s.trim().toLowerCase():'';
const plans=['basic','pro','elite'];
export function openIdentity(path, clock=()=>Date.now()){
 if(path!==':memory:')mkdirSync(dirname(path),{recursive:true,mode:0o700});
 const db=new DatabaseSync(path);
 db.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,email TEXT UNIQUE NOT NULL,salt TEXT NOT NULL,password TEXT NOT NULL,verified INTEGER NOT NULL DEFAULT 0); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES users(id),expires INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS entitlements(uid TEXT PRIMARY KEY REFERENCES users(id),plan TEXT NOT NULL,expires INTEGER NOT NULL,active INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS challenges(hash TEXT PRIMARY KEY,uid TEXT NOT NULL REFERENCES users(id),kind TEXT NOT NULL,expires INTEGER NOT NULL);');
 const passwordOK=p=>typeof p==='string'&&p.length>=12&&Buffer.byteLength(p)<=256;
 const validEmail=e=>e.length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const value=fn();db.exec('COMMIT');return value;}catch(e){db.exec('ROLLBACK');throw e;}};
 function challenge(uid,kind){
  const raw=token();db.prepare('DELETE FROM challenges WHERE uid=? AND kind=?').run(uid,kind);
  db.prepare('INSERT INTO challenges VALUES(?,?,?,?)').run(digest(raw),uid,kind,clock()+3600000);return raw;
 }
 return {
  async register(email,password){
   email=emailKey(email);if(!validEmail(email)||!passwordOK(password))throw Error('Invalid credentials');
   const salt=randomBytes(16).toString('hex'),hash=(await derive(password,salt,64)).toString('hex'),uid=randomUUID();
   return tx(()=>{
    if(db.prepare('SELECT id FROM users WHERE email=?').get(email))return null;
    db.prepare('INSERT INTO users(id,email,salt,password) VALUES(?,?,?,?)').run(uid,email,salt,hash);
    return {uid,email,verificationToken:challenge(uid,'verify')};
   });
  },
  verificationRequest(email){const u=db.prepare('SELECT id,email FROM users WHERE email=? AND verified=0').get(emailKey(email));return u?tx(()=>({email:u.email,verificationToken:challenge(u.id,'verify')})):null;},
  verify(raw){
   if(typeof raw!=='string'||raw.length!==43)return false;
   return tx(()=>{const c=db.prepare("SELECT uid FROM challenges WHERE hash=? AND kind='verify' AND expires>?").get(digest(raw),clock());if(!c)return false;
    db.prepare('UPDATE users SET verified=1 WHERE id=?').run(c.uid);db.prepare('DELETE FROM challenges WHERE hash=?').run(digest(raw));return true;});
  },
  async login(email,password){
   if(!passwordOK(password))return null;
   const u=db.prepare('SELECT * FROM users WHERE email=?').get(emailKey(email));
   const actual=await derive(password,u?.salt||'00000000000000000000000000000000',64);
   const expected=Buffer.from(u?.password||'00'.repeat(64),'hex');
   if(!timingSafeEqual(actual,expected)||!u?.verified)return null;
   const raw=token();return tx(()=>{
    const current=db.prepare('SELECT password,verified FROM users WHERE id=?').get(u.id);
    if(!current?.verified||current.password!==u.password)return null;
    db.prepare('DELETE FROM sessions WHERE expires<=?').run(clock());
    db.prepare('INSERT INTO sessions VALUES(?,?,?)').run(digest(raw),u.id,clock()+86400000);
    return raw;
   });
  },
  account(raw){
   if(typeof raw!=='string'||raw.length!==43)return null;
   const u=db.prepare('SELECT u.id,u.verified,e.plan,e.active,e.expires AS entitlementExpiry FROM sessions s JOIN users u ON u.id=s.uid LEFT JOIN entitlements e ON e.uid=u.id WHERE s.hash=? AND s.expires>?').get(digest(raw),clock());
   if(!u?.verified)return null;
   return {userId:u.id,academyPlan:plans.includes(u.plan)?u.plan:null,active:u.active===1&&u.entitlementExpiry>clock()&&plans.includes(u.plan)};
  },
  logout(raw){if(typeof raw==='string')db.prepare('DELETE FROM sessions WHERE hash=?').run(digest(raw));},
  resetRequest(email){const u=db.prepare('SELECT id,email FROM users WHERE email=? AND verified=1').get(emailKey(email));return u?tx(()=>({email:u.email,resetToken:challenge(u.id,'reset')})):null;},
  async reset(raw,password){
   if(typeof raw!=='string'||raw.length!==43||!passwordOK(password))return false;
   const salt=randomBytes(16).toString('hex'),hash=(await derive(password,salt,64)).toString('hex');
   return tx(()=>{const c=db.prepare("SELECT uid FROM challenges WHERE hash=? AND kind='reset' AND expires>?").get(digest(raw),clock());if(!c)return false;
    db.prepare('UPDATE users SET salt=?,password=? WHERE id=?').run(salt,hash,c.uid);
    db.prepare('DELETE FROM sessions WHERE uid=?').run(c.uid);db.prepare("DELETE FROM challenges WHERE uid=? AND kind='reset'").run(c.uid);return true;});
  },
  grant(uid,plan,expires){
   if(!plans.includes(plan)||!Number.isSafeInteger(expires)||expires<=clock())throw Error('Invalid entitlement');
   db.prepare('INSERT INTO entitlements VALUES(?,?,?,1) ON CONFLICT(uid) DO UPDATE SET plan=excluded.plan,expires=excluded.expires,active=1').run(uid,plan,expires);
  },
  revoke(uid){db.prepare('UPDATE entitlements SET active=0 WHERE uid=?').run(uid);},
  listUsers(){return db.prepare('SELECT u.id,u.email,u.verified,e.plan,e.expires,e.active FROM users u LEFT JOIN entitlements e ON e.uid=u.id ORDER BY u.email').all();},
  close(){db.close();}
 };
}
const bearer=req=>/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
export function makeIdentityServer(store,env=process.env){
 const key=env.MEMBERSHIP_SERVICE_KEY;
 if(typeof key!=='string'||key.length<32)throw Error('Service key must have at least 32 characters');
 return createServer((req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));};
  if(req.method!=='POST'||req.url!=='/verify')return send(404,{});
  const supplied=req.headers['x-trenoro-service-key'];
  if(typeof supplied!=='string'||!timingSafeEqual(Buffer.from(digest(supplied),'hex'),Buffer.from(digest(key),'hex')))return send(403,{});
  try{const account=store.account(bearer(req));return account?send(200,account):send(401,{});}catch{return send(503,{});}
 });
}
async function main(){
 const [command,...args]=process.argv.slice(2);
 const store=openIdentity(process.env.IDENTITY_DB||'/identity/identity.sqlite');
 if(command==='serve'){
  const accounts=process.env.ACCOUNTS_ENABLED==='true'?makeAccountServer(store):null;
  makeIdentityServer(store).listen(Number(process.env.IDENTITY_PORT||8081),process.env.IDENTITY_HOST||'127.0.0.1');
  if(accounts)accounts.listen(Number(process.env.ACCOUNTS_PORT||8082),process.env.IDENTITY_HOST||'127.0.0.1');
  return;
 }
 try{
  // Private operator CLI only. Never expose grants or verification tokens to students.
  if(command==='grant')store.grant(args[0],args[1],Date.parse(args[2]));
  else if(command==='revoke')store.revoke(args[0]);
  else if(command==='list')console.log(JSON.stringify(store.listUsers(),null,2));
  else throw Error('Use serve | list | grant USER_ID PLAN ISO_EXPIRY | revoke USER_ID');
 }finally{store.close();}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href)await main();
