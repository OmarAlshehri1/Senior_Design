import test from 'node:test';
import assert from 'node:assert/strict';
import { createApiClient } from '../src/services/apiClient.js';
import { followCompanyImport } from '../src/services/companyImportProgress.js';
const response=(body,status=200)=>({status,ok:status<400,json:async()=>body});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

test('late old-token401 replays once after same-user refresh without another rotation',async()=>{
 let session={access_token:'old',refresh_token:'r1',user:{id:'admin',role:'ADMIN'}},cleared=0;
 const late=deferred(),calls=[];
 const client=createApiClient({baseUrl:'http://test',getToken:()=>session?.access_token,getSession:()=>session,saveSession:s=>{session=s;},clearSession:()=>{cleared++;},fetchImpl:async(url,options)=>{
  calls.push({url,token:options.headers.Authorization});
  if(url.endsWith('/slow')&&options.headers.Authorization==='Bearer old')return late.promise;
  if(url.endsWith('/auth/refresh'))return response({...session,access_token:'fresh',refresh_token:'r2'});
  return options.headers.Authorization==='Bearer old'?response({},401):response({ok:true});
 }});
 const old=client.get('/slow');await client.get('/fast');late.resolve(response({},401));assert.deepEqual(await old,{ok:true});
 assert.equal(calls.filter(x=>x.url.endsWith('/auth/refresh')).length,1);assert.equal(cleared,0);
 assert.equal(calls.filter(x=>x.url.endsWith('/slow')).length,2);
});

test('old-user401 never replays under a different user, even with matching role',async()=>{
 let session={access_token:'old',refresh_token:'r1',user:{id:'admin1',role:'ADMIN'}};const late=deferred();let calls=0;
 const client=createApiClient({baseUrl:'http://test',getToken:()=>session.access_token,getSession:()=>session,clearSession:()=>assert.fail('Must not clear new identity'),fetchImpl:()=>{calls++;return late.promise;}});
 const old=client.get('/imports');session={access_token:'new',refresh_token:'r2',user:{id:'admin2',role:'ADMIN'}};late.resolve(response({},401));await assert.rejects(old);assert.equal(calls,1);
});

for(const status of [429,503,null])test(`temporary refresh failure ${status} keeps credentials and surfaces recovery error`,async()=>{
 let session={access_token:'old',refresh_token:'r1'};let cleared=0;
 const client=createApiClient({baseUrl:'http://test',getToken:()=>session.access_token,getSession:()=>session,clearSession:()=>{cleared++;},fetchImpl:async url=>{
  if(!url.endsWith('/auth/refresh'))return response({},401);
  if(status===null)throw new TypeError('offline');
  return response({detail:'AUTH_UNAVAILABLE'},status);
 }});
 await assert.rejects(client.get('/imports'),e=>e.status===status);assert.equal(cleared,0);assert.equal(session.refresh_token,'r1');
});

test('definitively invalid refresh clears only its owning session',async()=>{
 let session={access_token:'old',refresh_token:'bad'};let cleared=0;
 const client=createApiClient({baseUrl:'http://test',getToken:()=>session?.access_token,getSession:()=>session,clearSession:()=>{cleared++;session=null;},fetchImpl:async()=>response({detail:'SESSION_EXPIRED'},401)});
 await assert.rejects(client.get('/imports'),e=>e.status===401);assert.equal(cleared,1);
});

test('concurrent expired import polls share one refresh and keep the existing batch',async()=>{
 let session={access_token:'old',refresh_token:'r1'};const gate=deferred();let rotations=0;const paths=[];
 const client=createApiClient({baseUrl:'http://test',getToken:()=>session.access_token,getSession:()=>session,saveSession:s=>{session=s;},fetchImpl:async(url,options)=>{
  paths.push(url);
  if(url.endsWith('/auth/refresh')){rotations++;await gate.promise;return response({access_token:'fresh',refresh_token:'r2'});}
  return options.headers.Authorization==='Bearer old'?response({},401):response({confirmed:true,pending:0,completed:9477});
 }});
 const p1=client.get('/company-imports/existing/progress'),p2=client.get('/company-imports/existing/progress');await new Promise(r=>setImmediate(r));gate.resolve();await Promise.all([p1,p2]);assert.equal(rotations,1);assert.equal(paths.some(p=>p.includes('/confirm')||p.includes('/uploads')),false);
});

test('import observer retains real counts through a transient outage and resumes same batch with GET only',async()=>{
 const values=[{confirmed:true,total:9477,completed:4581,pending:4896},Object.assign(new Error('offline'),{status:503}),{confirmed:true,total:9477,completed:9477,pending:0}];const seen=[],connection=[],calls=[];
 const result=await followCompanyImport({client:{get:async(path,options)=>{calls.push({path,options});const value=values.shift();if(value instanceof Error)throw value;return value;}},batchId:'existing',sourceId:'source',onProgress:v=>seen.push(v.completed),onConnection:v=>connection.push(v),wait:async()=>{}});
 assert.deepEqual(seen,[4581,9477]);assert.deepEqual(connection,[true,false,true]);assert.equal(result.completed,9477);assert.ok(calls.every(c=>c.path==='/company-imports/existing/progress'&&c.options.query.source_id==='source'));
});
for(const status of [401,403,404])test(`observer stops on ${status}, allowing sign-in/authorization recovery without restarting jobs`,async()=>{
 let calls=0;await assert.rejects(followCompanyImport({client:{get:async()=>{calls++;throw Object.assign(new Error('denied'),{status});}},batchId:'existing',sourceId:'source',wait:()=>assert.fail('No repeated denied polling')}));assert.equal(calls,1);
});
test('leaving import view cancels observation without issuing job cancellation',async()=>{
 const controller=new AbortController();let calls=0;
 await assert.rejects(followCompanyImport({client:{get:async()=>{calls++;controller.abort();return {confirmed:true,pending:1};}},batchId:'existing',sourceId:'source',signal:controller.signal}),e=>e.name==='AbortError');assert.equal(calls,1);
});
