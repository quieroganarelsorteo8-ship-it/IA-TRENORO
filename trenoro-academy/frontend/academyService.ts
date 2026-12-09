// Native clients must persist session tokens in Keychain, never localStorage.
// Web clients can keep the token in memory until a secure cookie/BFF is implemented.
const bases = {
 auth: (import.meta.env.VITE_ACADEMY_AUTH_URL || '').replace(/\/$/, ''),
 academy: (import.meta.env.VITE_ACADEMY_EDUCATION_URL || '').replace(/\/$/, '')
};
export type Account = {userId:string; academyPlan:'basic'|'pro'|'elite'|null; active:boolean};
export type Lesson = {id:string;module:string;title:string;level:1|2|3;duration:number;position:number;resumeSeconds:number;completed:boolean};
export class AcademyError extends Error {
 constructor(public status:number,message:string){super(message);}
}
async function request<T>(service:keyof typeof bases,path:string,method='GET',body?:unknown,token?:string):Promise<T>{
 const res=await fetch(bases[service]+path,{method,credentials:'omit',cache:'no-store',
 headers:{...(body!==undefined?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},
 ...(body!==undefined?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(15000)});
 const data=await res.json();
 if(!res.ok)throw new AcademyError(res.status,typeof data.error==='string'?data.error:'No se pudo completar la operación.');
 return data as T;
}
const auth='/api/academy/auth/';
export const academyClient={
 register:(email:string,password:string)=>request('auth',auth+'register','POST',{email,password}),
 verify:(token:string)=>request('auth',auth+'verify','POST',{token}),
 resend:(email:string)=>request('auth',auth+'resend','POST',{email}),
 login:(email:string,password:string)=>request<{accessToken:string;account:Account}>('auth',auth+'login','POST',{email,password}),
 me:(token:string)=>request<Account>('auth',auth+'me','GET',undefined,token),
 logout:(token:string)=>request('auth',auth+'logout','POST',{},token),
 resetRequest:(email:string)=>request('auth',auth+'reset-request','POST',{email}),
 reset:(token:string,password:string)=>request('auth',auth+'reset','POST',{token,password}),
 catalog:(token:string)=>request<{lessons:Lesson[]}>('academy','/api/academy/catalog','GET',undefined,token),
 progress:(token:string,id:string,seconds:number)=>request<{resumeSeconds:number;completed:boolean}>('academy','/api/academy/lessons/'+encodeURIComponent(id)+'/progress','POST',{seconds},token),
 // Native media player must send Authorization on all range requests.
 // Do not place the token in the URL. Plain HTML video tags cannot use these headers.
 videoRequest:(token:string,id:string)=>({url:bases.academy+'/api/academy/lessons/'+encodeURIComponent(id)+'/video',headers:{Authorization:'Bearer '+token}})
};
