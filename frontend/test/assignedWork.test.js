import {after,before,test} from 'node:test';
import assert from 'node:assert/strict';
import {createElement as h} from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router-dom';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import {fileURLToPath} from 'node:url';
import {identityScopeKey} from '../src/auth/identityScope.js';
import {loadTransactionDetail} from '../src/services/transactionDetailLoader.js';
import {getNavigationState} from '../src/auth/navigationConfig.js';
import {resolvePreviewRouteAccess} from '../src/auth/routeAccess.js';
import {createApiClient} from '../src/services/apiClient.js';
import {createAuditRulesService} from '../src/services/auditRulesService.js';
import {createAuthService} from '../src/auth/authService.js';
import {saveAuthSession,clearAuthSession,readAuthSession} from '../src/auth/authSession.js';

let vite,Auth,Context;
before(async()=>{
 vite=await createServer({configFile:false,root:fileURLToPath(new URL('..',import.meta.url)),plugins:[react()],appType:'custom',server:{middlewareMode:true,hmr:false,ws:false,watch:null},optimizeDeps:{noDiscovery:true,include:[]}});
 Auth=(await vite.ssrLoadModule('/src/auth/authorizationStore.js')).default;
 Context=(await vite.ssrLoadModule('/src/context/contextStore.js')).default;
});
after(async()=>{await vite?.close();});
const render=(Component,props={},role='AUDITOR',state={})=>renderToStaticMarkup(h(MemoryRouter,null,h(Auth.Provider,{value:{effectiveRole:role,can:()=>false,user:{id:role}}},h(Context.Provider,{value:state},h(Component,props)))));
const pageState={transactions:[],transactionsTotal:0,transactionsLoading:false,transactionsPage:1,transactionsPageSize:10,transactionsSortBy:'newest',transactionFilterOptions:{status:'success',value:{categories:[],risk_levels:[],rule_statuses:[],sorts:['newest']}},setTransactionsPage(){},setTransactionsSearch(){}};

test('Auditor copy and empty state describe assigned work; managers retain ordinary wording',async()=>{
 const Transactions=(await vite.ssrLoadModule('/src/pages/Transactions.jsx')).default;
 const auditor=render(Transactions,{},'AUDITOR',pageState);
 assert.match(auditor,/Transactions linked to your assigned audit work/);assert.match(auditor,/No assigned transactions/);assert.match(auditor,/when related audit work is assigned to you/);assert.doesNotMatch(auditor,/No transactions yet/);
 for(const role of ['ADMIN','SUPERVISOR']) {const html=render(Transactions,{},role,pageState);assert.match(html,/Find a payment and review its audit result/);assert.match(html,/No transactions yet/);assert.doesNotMatch(html,/No assigned transactions/);}
});
test('server-provided rows and totals are used without checking alert or case grants in React',async()=>{
 const Transactions=(await vite.ssrLoadModule('/src/pages/Transactions.jsx')).default;
 const state={...pageState,transactions:[{id:'SERVER-ONLY-1',vendor:'Backend vendor'},{id:'SERVER-ONLY-2'},{id:'SERVER-ONLY-3'}],transactionsTotal:3};
 const html=render(Transactions,{},'AUDITOR',state);
 assert.match(html,/Showing 1–3 of 3 transactions/);for(const row of state.transactions) assert.ok(html.includes(row.id));
 assert.equal((html.match(/role="link"/g)||[]).length,3);
});
test('Auditor detail always fetches even if a cached current-page row exists; 404 returns null detail',async()=>{
 let calls=0;const cached={id:'work',vendor:'Stale administrator vendor'};
 const service={getById:async()=>{calls++;return {id:'work',vendor:'Authoritative vendor'};}};
 const result=await loadTransactionDetail({id:'work',currentTransaction:cached,authoritative:true,service});
 assert.equal(calls,1);assert.equal(result.transaction.vendor,'Authoritative vendor');
 const denied=await loadTransactionDetail({id:'work',currentTransaction:cached,authoritative:true,service:{getById:async()=>{throw {status:404};}}});
 assert.equal(denied.status,'not-found');assert.equal(denied.transaction,null);assert.equal(denied.error,null);
});
test('identity cache keys change for a different user, role, preview, or logout, not a token refresh',()=>{
 const base={mode:'AUTHENTICATED',user:{id:'a',role:'ADMIN'},effectiveRole:'ADMIN'};
 assert.notEqual(identityScopeKey(base),identityScopeKey({...base,user:{id:'b'}}));
 assert.notEqual(identityScopeKey(base),identityScopeKey({...base,effectiveRole:'AUDITOR'}));
 assert.notEqual(identityScopeKey(base),identityScopeKey({mode:'ROLE_PREVIEW',effectiveRole:'ADMIN'}));
 assert.notEqual(identityScopeKey(base),identityScopeKey({mode:'UNCONNECTED'}));
 assert.equal(identityScopeKey(base),identityScopeKey({...base,user:{...base.user,access_token:'rotated'}}));
});
test('Dashboard and vendor metrics use subtle assigned-work language only for Auditor',async()=>{
 const Cards=(await vite.ssrLoadModule('/src/components/SummaryCards.jsx')).default;
 const {VendorsTable}=await vite.ssrLoadModule('/src/pages/Vendors.jsx');
 const {VendorProfileContent}=await vite.ssrLoadModule('/src/pages/VendorProfile.jsx');
 assert.match(render(Cards,{assigned:true,summary:{totalTransactions:0}}),/Assigned transactions/);
 assert.match(render(Cards,{summary:{totalTransactions:0}}),/>Transactions<\/dt>/);
 assert.doesNotMatch(render(Cards,{summary:{totalTransactions:0}}),/Assigned transactions|In the current dataset/);
 assert.match(render(VendorsTable,{assigned:true,vendors:[]}),/Assigned activity/);
 const profile=render(VendorProfileContent,{assigned:true,bundle:{vendor:{id:'v',name:'Registry Vendor'},transactions:[]},can:()=>false});
 assert.match(profile,/No assigned transactions for this vendor/);assert.match(profile,/Registry information remains available/);
});
test('Analytics navigation is absent for Auditor; manager routes remain allowed and manual access is denied',async()=>{
 for(const role of ['ADMIN','SUPERVISOR','AUDITOR']) {
  const links=getNavigationState(role).flatMap(group=>group.links);
  assert.equal(links.some(link=>link.to==='/analytics'),role!=='AUDITOR');
  assert.equal(resolvePreviewRouteAccess('/analytics',role),role==='AUDITOR'?'FORBIDDEN':'ALLOWED');
 }
 const Analytics=(await vite.ssrLoadModule('/src/components/AuditAnalytics.jsx')).default;
 assert.match(render(Analytics),/Access Denied/);assert.doesNotMatch(render(Analytics),/Audit Coverage &amp; Risk Trends/);
});
const response=(value,status=200)=>({status,ok:status<400,json:async()=>value});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
test('an old 401 response cannot clear or retry against a new login',async()=>{
 const pending=deferred();let session={access_token:'old',refresh_token:'old-r'};let calls=0,cleared=0;
 const client=createApiClient({baseUrl:'http://local.test',getToken:()=>session.access_token,getSession:()=>session,clearSession:()=>{cleared++;},fetchImpl:async()=>{calls++;return pending.promise;}});
 const request=client.get('/transactions');session={access_token:'new',refresh_token:'new-r'};pending.resolve(response({},401));
 await assert.rejects(request);assert.equal(calls,1);assert.equal(cleared,0);assert.equal(session.access_token,'new');
});
test('an old in-flight token refresh cannot overwrite a new login',async()=>{
 const pending=deferred();let session={access_token:'old',refresh_token:'old-r'};let started=false,cleared=0;
 const client=createApiClient({baseUrl:'http://local.test',getToken:()=>session.access_token,getSession:()=>session,saveSession:value=>{session=value;},clearSession:()=>{cleared++;},fetchImpl:async url=>{if(url.endsWith('/auth/refresh')) {started=true;return pending.promise;}return response({},401);}});
 const request=client.get('/transactions');while(!started) await new Promise(r=>setImmediate(r));
 session={access_token:'new',refresh_token:'new-r'};pending.resolve(response({access_token:'old-rotated',refresh_token:'old-rotated-r'}));
 await assert.rejects(request);assert.equal(session.access_token,'new');assert.equal(cleared,0);
});
test('stale startup profile restoration does not replace a different logged-in identity',async()=>{
 const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const pending=deferred();saveAuthSession({access_token:'old',refresh_token:'old-r',user:{id:'old',role:'ADMIN'}},storage);
 const service=createAuthService({storage,client:{get:async()=>pending.promise}});const restoration=service.restoreSession();
 saveAuthSession({access_token:'new',refresh_token:'new-r',user:{id:'new',role:'AUDITOR'}},storage);pending.resolve({id:'old',role:'ADMIN'});
 assert.equal(await restoration,null);assert.equal(readAuthSession(storage).user.id,'new');clearAuthSession(storage);
});

test('concurrent refreshes are isolated by session owner',async()=>{
 const oldRefresh=deferred(),newRefresh=deferred(),started=[];
 let session={access_token:'old',refresh_token:'old-r'},cleared=0;
 const client=createApiClient({baseUrl:'http://local.test',getToken:()=>session.access_token,getSession:()=>session,saveSession:value=>{session=value;},clearSession:()=>{cleared++;},fetchImpl:async(url,options)=>{
  if(url.endsWith('/auth/refresh')) {const token=JSON.parse(options.body).refresh_token;started.push(token);return token==='old-r'?oldRefresh.promise:newRefresh.promise;}
  return options.headers.Authorization==='Bearer new-rotated'?response({items:[]}):response({},401);
 }});
 const oldRequest=client.get('/transactions');while(started.length<1)await new Promise(r=>setImmediate(r));
 session={access_token:'new',refresh_token:'new-r'};
 const newRequest=client.get('/transactions');while(started.length<2)await new Promise(r=>setImmediate(r));
 oldRefresh.resolve(response({access_token:'old-rotated',refresh_token:'old-rotated-r'}));await assert.rejects(oldRequest);
 newRefresh.resolve(response({access_token:'new-rotated',refresh_token:'new-rotated-r'}));assert.deepEqual(await newRequest,{items:[]});
 assert.equal(session.access_token,'new-rotated');assert.equal(cleared,0);
});

test('a pending sign-out cannot clear a newly logged-in identity',async()=>{
 const values=new Map(),storage={getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value),removeItem:key=>values.delete(key)};
 const pending=deferred();saveAuthSession({access_token:'old',refresh_token:'old-r',user:{id:'old',role:'ADMIN'}},storage);
 const service=createAuthService({storage,client:{post:async()=>pending.promise}});const signout=service.signOut();
 saveAuthSession({access_token:'new',refresh_token:'new-r',user:{id:'new',role:'AUDITOR'}},storage);pending.resolve(null);await signout;
 assert.equal(readAuthSession(storage).user.id,'new');clearAuthSession(storage);
});


test('the static Audit Rule catalog survives scoped view resets without sharing mutable state',async()=>{
 let calls=0;
 const service=createAuditRulesService({get:async()=>{calls++;return {items:[{key:'ghost_vendors',enabled:true}]};}});
 const first=await service.list();const second=await service.list();
 assert.equal(calls,1);assert.deepEqual(first,second);assert.notEqual(first,second);
 let attempts=0;
 const recoverable=createAuditRulesService({get:async()=>{if(++attempts===1)throw new Error('offline');return {items:[]};}});
 await assert.rejects(recoverable.list());assert.deepEqual(await recoverable.list(),[]);assert.equal(attempts,2);
});
