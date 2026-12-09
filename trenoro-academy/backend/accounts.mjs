// Public account API, separate from private entitlement verification.
import {createServer} from 'node:http';
import {createHash} from 'node:crypto';
const keyOf=s=>createHash('sha256').update(s).digest('hex');
const bearer=req=>/^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.headers.authorization||'')?.[1];
export function createMailer(env=process.env,fetcher=fetch){
 if(!env.RESEND_API_KEY||!env.ACADEMY_EMAIL_FROM)throw Error('Email delivery not configured');
 return async({email,kind,token})=>{
  const response=await fetcher('https://api.resend.com/emails',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(10000),
   headers:{Authorization:'Bearer '+env.RESEND_API_KEY,'Content-Type':'application/json'},
   body:JSON.stringify({from:env.ACADEMY_EMAIL_FROM,to:[email],subject:kind==='verify'?'Verificá tu cuenta TRENORO':'Recuperá tu cuenta TRENORO',text:'Ingresá este código en TRENORO Academy: '+token+'\nVence en una hora. Si no solicitaste esta operación, ignorá este mensaje.'})
  });
  if(!response.ok)throw Error('Email unavailable');
 };
}
async function body(req){
 if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw Error('Invalid format');
 const chunks=[];let n=0;
 for await(const c of req){n+=c.length;if(n>4096)throw Error('Body too large');chunks.push(c);}
 const b=JSON.parse(Buffer.concat(chunks).toString('utf8'));
 if(!b||typeof b!=='object'||Array.isArray(b))throw Error('Invalid body');
 return b;
}
export function makeAccountServer(store,{env=process.env,deliver}={}){
 // Fail closed: do not start a public registration service without mail delivery.
 deliver??=createMailer(env);
 const rates=new Map();let active=0;
 const allow=(id,max)=>{
  const now=Date.now();
  for(const [k,v] of rates)if(v.until<=now)rates.delete(k);
  if(rates.size>=10000&&!rates.has(id))return false;
  const entry=rates.get(id)||{count:0,until:now+600000};
  if(entry.count>=max)return false;
  entry.count++;rates.set(id,entry);return true;
 };
 const server=createServer(async(req,res)=>{
  const send=(status,data)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(data));};
  const origin=req.headers.origin;
  if(origin&&origin!==env.ACADEMY_ORIGIN)return send(403,{error:'Origen no autorizado'});
  if(origin){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type');res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');}
  const path=req.url;
  const routes=['register','verify','resend','login','logout','reset-request','reset','me'].map(x=>'/api/academy/auth/'+x);
  if(!routes.includes(path))return send(404,{});
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  const raw=bearer(req);
  if(path.endsWith('/me')&&req.method==='GET'){const a=store.account(raw);return send(a?200:401,a||{});}
  if(req.method!=='POST')return send(405,{});
  if(active>=8||!allow('ip:'+req.socket.remoteAddress,60)){res.setHeader('Retry-After','60');return send(429,{error:'Demasiados intentos'});}
  active++;
  try{
   const b=await body(req);
   const email=typeof b.email==='string'?b.email.trim().toLowerCase():'';
   if(email&&!allow('email:'+keyOf(email),10))return send(429,{error:'Demasiados intentos'});
   const generic={message:'Si corresponde, recibirás un correo con las instrucciones.'};
   switch(path.split('/').pop()){
    case 'register': {
     if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||typeof b.password!=='string'||b.password.length<12||Buffer.byteLength(b.password)>256)return send(400,{error:'Datos inválidos'});
     const u=await store.register(email,b.password);
     if(u)await deliver({email:u.email,kind:'verify',token:u.verificationToken});
     return send(202,generic);
    }
    case 'resend': {
     const u=store.verificationRequest(email);
     if(u)await deliver({email:u.email,kind:'verify',token:u.verificationToken});
     return send(202,generic);
    }
    case 'verify':return send(store.verify(b.token)?200:400,{message:'Verificación procesada'});
    case 'login': {
     const t=await store.login(email,b.password);
     return t?send(200,{accessToken:t,account:store.account(t)}):send(401,{error:'Credenciales inválidas o correo no verificado'});
    }
    case 'logout':store.logout(raw);return send(200,{ok:true});
    case 'reset-request': {
     const u=store.resetRequest(email);
     if(u)await deliver({email:u.email,kind:'reset',token:u.resetToken});
     return send(202,generic);
    }
    case 'reset':return send(await store.reset(b.token,b.password)?200:400,{message:'Solicitud procesada'});
   }
  }catch{return send(503,{error:'No se pudo completar la operación. Intentá nuevamente.'});}
  finally{active--;}
 });
 server.requestTimeout=15000;server.headersTimeout=10000;
 return server;
}
