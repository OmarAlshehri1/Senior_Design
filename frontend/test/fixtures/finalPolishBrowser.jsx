// Local-only authenticated UI review. The application never reaches a remote API.
import './phaseNineBrowser.jsx';
import { apiClient } from './notificationsApi.js';
const f = window.fixture;
f.uiHolds = new Set(); f.uiReleases = []; f.uiErrors = new Set(); f.uiEmpty = new Set(); f.unexpected = [];
const original = apiClient.get;
const page = items => ({items,total:items.length,page:1,page_size:25});
const date = '2026-11-30T09:40:00Z';
const ruleNames = ['Segregation of Duties','Approval Limits','Duplicate Payments','Invoice Splitting','Ghost Vendors'];
const keys = ['segregation_of_duties','approval_limits','duplicate_payment','invoice_splitting','ghost_vendors'];
const tx = {id:'TX-0001',vendor_name:'Northwind Office Supply and Maintenance Company',vendor_id:'V-A',amount:1250.5,currency:'SAR',category:'Office Supplies',timestamp:date,
  created_by:'employee-1',approved_by:'manager-2',approver_role:'Manager',approval_limit:1000,invoice_number:'INV-2026-001',
  rule_status:'REVIEW',rule_score:80,ai_score:70,risk_score:76,risk_level:'HIGH',data_quality_status:'COMPLETE',missing_fields:[],
  explanation:'Approval limit exceeded; unusual pattern requires review.',rule_results:keys.map((rule_key,i)=>({rule_key,status:i===1?'FAILED':'PASSED',detail:i===1?'Amount exceeds the approval limit.':'Control passed.'}))};
const record = {id:'local-row',record_id:'HIST-0001',source_id:'acme-upload-2026',vendor_name:tx.vendor_name,amount:1250.5,currency:'SAR',category:'Office Supplies',source_date:'2026-11-28',transaction_timestamp:date,received_at:date,evaluated_at:date,processing_status:'COMPLETED',rule_score:80,ai_score:70,risk_score:76,risk_level:'HIGH',coverage:{evaluated:5,total:5},invoice_number:'INV-2026-001',time_basis:'SOURCE_DATE',rules:tx.rule_results};
const user={id:'ali',name:'Ali Auditor',email:'ali@example.test',role:'AUDITOR',accountStatus:'ACTIVE',lastLoginAt:date,failedSignInAttempts:0,createdAt:date};
const auditCase={id:'case-1',case_reference:'CASE-000001',title:'Approval limit investigation',description:'Review the invoice and approval evidence.',status:'INVESTIGATING',priority:'HIGH',assigned_to:'ali',assigned_to_name:'Ali Auditor',created_by:'sup',created_by_name:'Sara Supervisor',created_at:date,updated_at:date,transaction_id:'TX-0001',source_type:'ALERT',source_id:'AL-900',sla_status:'ON_TRACK',sla_due_at:'2026-12-03T10:00:00Z'};
apiClient.get=async(path,options={})=>{
  if(f.uiHolds.has(path))await new Promise(resolve=>f.uiReleases.push(resolve));
  if(f.uiErrors.has(path))throw Object.assign(new Error('Local review service unavailable.'),{status:503});
  if(f.uiEmpty.has(path))return page([]);
  let value;
  if(path==='/company-imports/capabilities')value={enabled:true,max_rows:50000,max_bytes:10485760};
  else if(path==='/company-imports/sources')value={items:[{id:'acme-upload-2026',active:true}]};
  else if(path==='/company-imports/history')value={profiles:[],items:[]};
  else if(path==='/audit-rules')value={items:keys.map((key,i)=>({id:`RULE-${i+1}`,key,name:ruleNames[i],description:`${ruleNames[i]} checks transaction evidence against the approved accounting control. Missing inputs remain not evaluated.`,required_fields:['amount','vendor_id'],enabled:true,version:'1.0.0'}))};
  else if(path==='/transactions/TX-0001')value=tx;
  else if(path==='/alerts/AL-900/assignment')value={assignment:null,history:[],eligible_users:[user]};
  else if(path.startsWith('/reviews/'))value=page([{id:'review-1',action:'NOTE_ADDED',actor_name:'Sara Supervisor',timestamp:date,note:'Invoice requested.',resource_type:'TRANSACTION',resource_id:tx.id}]);
  else if(path==='/feed-review/transactions')value=page([record,{...record,id:'missing-ai',record_id:'HIST-0002',ai_score:null,risk_score:null,risk_level:null,processing_status:'BLOCKED',coverage:{evaluated:3,total:5}}]);
  else if(path.startsWith('/feed-review/transactions/'))value=record;
  else if(path.startsWith('/feed-review/exceptions/') && !path.endsWith('teams'))value={...record,review:{status:'OPEN',version:0}};
  else if(path==='/cases')value=page([auditCase]);
  else if(path==='/cases/case-1')value={case:auditCase,activity:[{id:'ca-1',action:'CASE_ASSIGNED',actor_name:'Sara Supervisor',created_at:date}],comments:[],evidence:[],eligible_users:[user],assignment_history:[{id:'assign-1',actor_name:'Sara Supervisor',assignee_name:'Ali Auditor',created_at:date}]};
  else if(path==='/users')value=page([user]);
  else if(path==='/users/ali')value=user;
  else if(path==='/access-requests'||path==='/account-unlock-requests')value=page([]);
  else if(path==='/settings')value={organization_name:'Al Noor Retail',updated_at:date};
  else if(path==='/audit-events')value={...page([{id:'event-1',action:'CASE_ASSIGNED',resource_type:'CASE',resource_id:'case-1',actor_name:'Sara Supervisor',outcome:'SUCCESS',timestamp:date,metadata:{assignee:'Ali Auditor'}}]),scope:'ORGANIZATION'};
  else if(path==='/vendors/V-A')value={vendor:{id:'V-A',name:tx.vendor_name,monitoringStatus:'NORMAL',riskLevel:'HIGH',averageRiskScore:76,transactionCount:12,totalTransactionValue:32500,activeAlerts:1,openCases:1,ruleViolations:2},transactions:[{id:tx.id,vendor_name:tx.vendor_name,amount:1250.5,currency:'SAR',risk_level:'HIGH',risk_score:76,timestamp:date,alerts:[],cases:[]}],history:[],risk_history:[{date:'2026-11-30',averageRiskScore:76}],requests:[]};
  else if(path==='/reports/business')value=page([]);
  else if(path==='/reports')value=page([]);
  else if(path==='/reports/schedule')value={enabled:false};
  if(value!==undefined){f.calls.push({method:'GET',path,query:options.query,who:f.who});return value;}
  try{return await original(path,options);}catch(error){if(error.message.startsWith('Unexpected'))f.unexpected.push(path);throw error;}
};
