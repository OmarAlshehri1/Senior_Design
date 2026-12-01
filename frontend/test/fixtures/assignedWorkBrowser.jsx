import React from 'react';
import {createRoot} from 'react-dom/client';
import {BrowserRouter} from 'react-router-dom';
import App from '../../src/App.jsx';
import {saveAuthSession,clearAuthSession} from '../../src/auth/authSession.js';
import {apiClient,realtimeService} from './assignedWorkApi.js';
import '../../src/styles/tokens.css';
import '../../src/styles/base.css';
import '../../src/styles/components.css';
import '../../src/styles/shell.css';
import '../../src/styles/pages.css';
const f=window.fixture={identity:{id:'admin',role:'ADMIN',name:'Local administrator'},assigned:true,calls:[],holds:[],holdDetails:false,holdLists:false,holdVendors:false,analyticsDenied:false};
f.change=(role,id=role)=>{f.identity={id,role,name:`Local ${role}`};saveAuthSession({access_token:`local-${id}`,refresh_token:`local-r-${id}`,user:f.identity});};
f.logout=()=>clearAuthSession();
f.emit=()=>realtimeService.emit({type:'alerts.changed'});
const tx=(identity,id='work-1')=>({id,timestamp:'2026-11-30T10:00:00Z',vendor_name:identity.role==='ADMIN'?'ADMIN_PRIVATE_MARKER':identity.role==='SUPERVISOR'?'SUPERVISOR_MARKER':`ASSIGNED_${identity.id}`,amount:31,currency:'SAR',category:identity.role==='ADMIN'?'ADMIN_CATEGORY':'Assigned category',data_quality_status:'PARTIAL',missing_fields:['approval_limit'],rule_status:'NOT_EVALUATED',rule_score:null,ai_score:null,risk_score:null,risk_level:null,rule_results:[]});
const rows=identity=>identity.role==='AUDITOR'?(f.assigned?[tx(identity),tx(identity,'work-2'),tx(identity,'work-3')]:[]):[tx(identity)];
const vendor={id:'v-1',vendorId:'v-1',name:'Registry Supplier',monitoringStatus:'NORMAL',transactionCount:0};
apiClient.get=async(path,options)=>{
 const who={...f.identity};f.calls.push({path,who,query:options?.query});
 let value;
 if(path==='/auth/me')return who;
 if(path.endsWith('/capabilities'))return {enabled:false};
 if(path==='/transactions/filter-options')return {categories:who.role==='ADMIN'?['ADMIN_CATEGORY']:rows(who).length?['Assigned category']:[],risk_levels:[],rule_statuses:[],sorts:['newest','oldest']};
 if(path==='/transactions')value={items:rows(who),total:rows(who).length,page:1,page_size:options?.query?.page_size||10};
 else if(path.startsWith('/transactions/')) {
  if(who.role==='AUDITOR'&&!f.assigned)throw Object.assign(new Error('Transaction not found.'),{status:404});
  value=tx(who,path.split('/').pop());
  if(f.holdDetails)await new Promise(resolve=>f.holds.push(()=>resolve()));
 }
 else if(path==='/dashboard/amount-bands'){if(who.role==='AUDITOR')throw Object.assign(new Error('Forbidden'),{status:403});return { currency: 'USD', excluded_other_currency: 0, bands: [{ lower: 0, upper: 1000, transactions: 30, total_amount: 12000, low: 28, medium: 2, high: 0, unscored: 0 }, { lower: 1000, upper: null, transactions: 12, total_amount: 90000, low: 6, medium: 4, high: 2, unscored: 0 }] };}
 else if(path==='/dashboard/summary')return {total_transactions:rows(who).length,transactions_evaluated:0,high_risk_transactions:0,medium_risk_transactions:0,low_risk_transactions:0,active_alerts:0,average_risk_score:0};
 else if(path==='/dashboard/categories')return {total_transactions:rows(who).length,items:rows(who).length?[{category:who.role==='ADMIN'?'ADMIN_CATEGORY':'Assigned category',transactions:rows(who).length,high_risk_transactions:0}]:[]};
 else if(path==='/alerts/filter-options')return {supported:false};
 else if(path==='/alerts'||path==='/cases')return {items:[],total:0};
 else if(path==='/notifications')return {items:[],unread_count:0};
 else if(path.startsWith('/reviews/'))return {items:[],total:0};
 else if(path==='/system/dataset')return {enabled:false};
 else if(path==='/vendors/filter-options')return {search:true};
 else if(path==='/vendors')return {items:[{...vendor,averageRiskScore:null,riskLevel:null}],total:1};
 else if(path.startsWith('/vendors/')) {
  value={vendor,transactions:rows(who).map(t=>({...t,id:who.role==='SUPERVISOR'?'SUPERVISOR_MARKER':t.id,vendor_name:t.vendor_name,alerts:[],cases:[]})),risk_history:[],history:[],requests:[]};
  if(f.holdVendors)await new Promise(resolve=>f.holds.push(()=>resolve()));
 }
 else if(path==='/analytics') {
  if(who.role==='AUDITOR'||f.analyticsDenied)throw Object.assign(new Error('Forbidden'),{status:403});
  return {coverage:{total_transactions:1},risk_trends:[],rule_violation_trends:[]};
 }
 if(value) {
  if(path==='/transactions'&&f.holdLists)await new Promise(resolve=>f.holds.push(()=>resolve()));
  return value;
 }
 throw new Error(`Unexpected local fixture path ${path}`);
};
apiClient.post=async()=>{throw new Error('Writes are disabled in this local fixture');};
f.change('ADMIN','admin');
window.fetch=()=>Promise.reject(new Error('Network disabled in local fixture'));
createRoot(document.getElementById('root')).render(<BrowserRouter><App/></BrowserRouter>);
