import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader, Panel, Badge } from '../components/ui/Layout.jsx';
import useAuthorization from '../auth/useAuthorization.js';
import Forbidden from './Forbidden.jsx';
import { modelMetadataService } from '../services/modelMetadataService.js';
import { RETAIL_EVIDENCE as retail, PAYMENTS_EVIDENCE as payments, percent, exampleRisk } from '../model/modelEvidence.js';
import '../styles/model.css';
import CompanyLearning from '../model/CompanyLearning.jsx';
import { useWorkspace } from '../workspace/WorkspaceProvider.jsx';

const count = (value) => value.toLocaleString('en-US');
// The real model lifecycle. Stages 1–6 are completed offline under review;
// only stage 7 runs in the application. Nothing here is a simulated job.
const pipeline = [
  ['Historical Transactions', 'Labeled history selected for development', 'offline'],
  ['Feature Preparation', 'Financial and context signals; labels kept out of features', 'offline'],
  ['Offline Training', 'Isolation Forest fitted by the training script', 'offline'],
  ['Validation', 'Threshold chosen on the validation split', 'offline'],
  ['Testing', 'Held-out evaluation before approval', 'offline'],
  ['Approved Model', 'Artifact versioned and hash-verified at load', 'offline'],
  ['Live Inference', 'Scores new transactions; 40% of combined risk', 'live'],
];

export function RuntimeModelCard({ metadata, loading, retry }) {
  const ready = metadata?.status === 'READY';
  const isPayments = metadata?.version === payments.version;
  return <section className="model-runtime" aria-labelledby="runtime-model-title" aria-busy={loading || undefined}>
    <p className="model-kicker" id="runtime-model-title">Current application model</p>
    <div role="status"><Badge tone={ready ? 'low' : 'neutral'}>{loading ? 'Checking runtime model…' : ready ? 'Ready for inference' : metadata?.status ? 'Not confirmed ready for inference' : 'Runtime model status unavailable'}</Badge></div>
    <dl className="model-facts"><div><dt>Runtime version</dt><dd>{metadata?.version || 'Unavailable'}</dd></div><div><dt>Application use</dt><dd>Inference only</dd></div></dl>
    <p>Readiness describes the loaded model’s ability to score transactions. It is not a training event.</p>
    {metadata?.version === retail.model_version && <p>The reported version matches the retail evidence. This endpoint does not provide an artifact hash to verify identical provenance.</p>}
    {metadata?.version && !isPayments && metadata.version !== retail.model_version && <p>This version has no evaluation evidence presented on this page.</p>}
    {metadata?.interpretation && <p className="model-runtime-interpretation">{metadata.interpretation}</p>}
    {!loading && (!metadata?.status || !metadata?.version) && <button className="btn btn-secondary" onClick={retry} type="button">Refresh model status</button>}
    {isPayments && <div className="model-payments" aria-label="Payments model evidence">
      <h3>Payments · separate model evidence</h3>
      <dl className="model-facts"><div><dt>Fit</dt><dd>{count(payments.fit)}</dd></div><div><dt>Validation</dt><dd>{count(payments.validation)}</dd></div><div><dt>Threshold</dt><dd>{payments.threshold}</dd></div><div><dt>Validation candidates</dt><dd>{count(payments.candidates)}</dd></div></dl>
      <p>Uses amount and exact source-name frequency/deviation features, without calendar features. The private artifact is hash-verified by the backend loader; this endpoint does not publish its hash.</p>
      <p>No independently verified fraud labels are published. The retail detection and false positive rates below do not evaluate this Payments model.</p>
      <p className="model-source">Evidence: Payments primary dataset release.</p>
    </div>}
  </section>;
}

export function ModelExample() {
  // Live transactions belong to connected data.
  const { selectConnected } = useWorkspace();
  const [rules, setRules] = useState(80);
  const [ai, setAi] = useState(70);
  const result = exampleRisk(rules, ai);
  return <Panel id="model-example-title" title="How the model contributes to risk" description="Example calculation · educational values, calculated locally. This does not run inference.">
    <div className="model-example">
      <div className="model-example-inputs">
        <label htmlFor="example-rule">Accounting rules score <strong>{rules}</strong><input id="example-rule" type="range" min="0" max="100" value={rules} onChange={(event) => setRules(Number(event.target.value))} /></label>
        <label htmlFor="example-ai">AI score <strong>{ai}</strong><input id="example-ai" type="range" min="0" max="100" value={ai} onChange={(event) => setAi(Number(event.target.value))} /></label>
        <p>Use the sliders or arrow keys to explore the weighting.</p>
      </div>
      <div className="model-example-result" aria-live="polite" aria-atomic="true"><p className="model-kicker">Example calculation</p><p>{rules} × 60% + {ai} × 40%</p><output htmlFor="example-rule example-ai">{result.score}</output><Badge tone={result.level.toLowerCase()}> {result.level} </Badge><p>Combined Risk · requires review</p></div>
    </div>
    <Link className="btn btn-primary model-live-link" to="/" state={{ openLiveTransaction: true }} onClick={() => selectConnected()}>Run a live transaction</Link>
  </Panel>;
}

export function TechnicalEvidence({ metadata = null, loading = false, retry = () => {} }) {
  return <div className="page model-page">

    <div className="model-hero">
      <section className="model-identity" aria-labelledby="retail-model-title"><p className="model-kicker">Repository evaluation evidence · Retail</p><h2 id="retail-model-title">Isolation Forest</h2><p className="model-lead">A second perspective on financial risk.</p><p>Learn patterns in historical transactions, rank unusual behavior, and combine that signal with explainable accounting controls.</p><dl className="model-facts"><div><dt>Evidence version</dt><dd>{retail.model_version}</dd></div><div><dt>Model type</dt><dd>Unsupervised anomaly detection</dd></div><div><dt>Training method</dt><dd>Offline controlled training</dd></div></dl></section>
      <RuntimeModelCard metadata={metadata} loading={loading} retry={retry} />
    </div>
    <Panel id="model-pipeline-title" title="Model lifecycle: from history to live inference" description="Training, validation and testing happen offline under review. The application only runs the approved model for inference.">
      <ol className="model-pipeline">{pipeline.map(([title, detail, stage], index) => <li key={title} className={`is-${stage}`}><span className="model-node-number" aria-hidden="true">{String(index + 1).padStart(2, '0')}</span><h3>{title}</h3><p>{detail}</p>
        <span className={`model-stage-status is-${stage}`}>{stage === 'live' ? (metadata?.status === 'READY' ? 'Running now' : loading ? 'Checking…' : 'Not confirmed') : 'Completed offline'}</span></li>)}</ol>
      <p className="model-note">Uploaded company data does not automatically retrain the model. An unusual pattern is a reason to review, not proof of fraud.</p>
      <details className="model-governance"><summary>Why retraining is not a button in the application</summary>
        <p>The live model is a versioned artifact whose SHA-256 hash is pinned to the sealed dataset it scored; the backend refuses to load any other file. Retraining inside the web server would block request handling, could replace the model without review, and would leave already-scored transactions inconsistent with new ones. A new model therefore goes through the same offline training, validation and testing shown above, and is promoted only by an explicit, reviewed release.</p>
      </details>
    </Panel>
    <div className="model-evidence-grid">
      <Panel id="model-split-title" title="A deliberate development split" description="Retail evidence · 10,000 labeled transactions">
        <div className="model-split-bar" aria-hidden="true"><span style={{ flex: 70 }} /><span style={{ flex: 15 }} /><span style={{ flex: 15 }} /></div>
        <dl className="model-split-legend">{[['Training', retail.training_count, '70%', 'Used to fit model behavior.'], ['Validation', retail.validation_count, '15%', 'Used to choose settings and threshold.'], ['Test', retail.test_count, '15%', 'Held-out evaluation.']].map(([label, value, share, detail]) => <div key={label}><dt>{label} <span>{share}</span></dt><dd><strong>{count(value)}</strong><p>{detail}</p></dd></div>)}</dl>
        <p className="model-note">Excluded: {retail.excluded_without_label} unlabeled transaction.</p>
      </Panel>
      <Panel id="model-performance-title" title="Measured on labeled retail data" description="Detection Rate: known anomalous transactions detected in the evaluation set.">
        <div className="model-performance">{[['Validation', 'validation'], ['Test', 'test']].map(([label, key]) => <section key={key} aria-label={`${label} performance`}><h3>{label}</h3><dl><div><dt>Detection Rate</dt><dd>{percent(retail[`${key}_detection_rate`])}</dd></div><div><dt>False Positive Rate</dt><dd>{percent(retail[`${key}_false_positive_rate`])}</dd></div></dl><div className="model-detection-track" aria-hidden="true"><span style={{ width: percent(retail[`${key}_detection_rate`]) }} /></div></section>)}</div>
        <p className="model-note">False Positive Rate: normal transactions incorrectly flagged as anomalous.</p>
      </Panel>
    </div>
    <Panel id="model-threshold-title" title="When does a pattern become anomalous?" description="Retail evaluation threshold · 90.6 on a 0–100 percentile score">
      <div className="model-threshold" aria-hidden="true"><div className="model-threshold-track"><span style={{ left: '90.6%' }} /></div><div className="model-threshold-scale"><span>0 · Less unusual</span><strong>90.6 → 100</strong></div></div>
      <p>The model negates Isolation Forest sample scores and ranks them against training reference severities. A rounded percentile score <strong>at or above 90.6</strong> is anomalous. Higher scores indicate more unusual behavior; they are not fraud probabilities.</p>
    </Panel>
    <Panel id="model-complement-title" title="Two signals. One review priority.">
      <div className="model-complement"><section><p className="model-kicker">60% · Accounting rules</p><h3>Known control violations</h3><p>Explainable, policy-based checks for established accounting controls.</p></section><span className="model-plus" aria-hidden="true">+</span><section><p className="model-kicker">40% · Isolation Forest</p><h3>Unusual transaction patterns</h3><p>Data-driven signals can surface behavior beyond a fixed rule.</p></section><span className="model-plus" aria-hidden="true">=</span><section><p className="model-kicker">Combined Risk</p><h3>Prioritized investigation</h3><p>People assess the evidence and decide what requires follow-up.</p></section></div>
    </Panel>
    <ModelExample />
    <details className="model-technical"><summary>Explore features &amp; technical evidence</summary><div className="model-technical-body"><h2>What the retail model learns from</h2><ul><li>Log amount and amount relative to approval limit.</li><li>Hour and weekday encoded as cyclical signals.</li><li>Category, currency and approver role.</li><li>Whether creator and approver are the same actor; identities are not features.</li><li>Duplicate-payment history count.</li><li>Historical transaction count and total amount in the invoice-splitting window.</li><li>Authoritative vendor registration and active status.</li><li>Availability indicators for missing values and context.</li></ul><p>Labels are used for splitting and evaluation, not as model inputs. These retail features do not describe the separate Payments model.</p><dl className="model-facts"><div><dt>Evidence version</dt><dd>{retail.model_version}</dd></div><div><dt>Evaluation threshold</dt><dd>{retail.threshold}</dd></div><div><dt>Metrics source</dt><dd>Retail Isolation Forest v1 metrics</dd></div><div><dt>Training implementation</dt><dd>Offline anomaly model training script</dd></div></dl><p>Evaluation evidence is a repository snapshot, not a live training report. No authoritative training timestamp is published.</p></div></details>
  </div>;
}

export function ModelEvidence({ metadata = null, loading = false, retry = () => {} }) {
  const { selectConnected } = useWorkspace();
  const ready = metadata?.status === 'READY';
  const knownModel = metadata?.version === retail.model_version || metadata?.version === payments.version;
  return <div className="page model-page model-simple-page">
    <PageHeader title="AI Model" />
    <section className="model-active-strip" aria-label="Active model">
      <div><p className="model-kicker">Active model</p><h2>{knownModel ? 'Isolation Forest' : metadata?.version ? 'Anomaly detection model' : 'Model status unavailable'}</h2><p>Detects unusual transaction patterns using historical behavior.</p></div>
      <div role="status"><Badge tone={ready ? 'low' : 'neutral'}>{loading ? 'Checking model…' : ready ? 'Ready' : metadata?.status ? 'Not ready' : 'Status unavailable'}</Badge>{!loading && !metadata?.status && <button type="button" className="btn btn-secondary" onClick={retry}>Refresh model status</button>}</div>
    </section>
    <CompanyLearning />
    <section className="model-weighting" aria-label="Risk contribution"><div><span>Accounting Rules</span><strong>60%</strong></div><span aria-hidden="true">+</span><div><span>AI Pattern Score</span><strong>40%</strong></div><span aria-hidden="true">=</span><div><span>Final Risk</span><strong>Human review</strong></div></section>
    <div className="model-primary-action"><Link className="btn btn-primary" to="/" state={{openLiveTransaction:true}} onClick={()=>selectConnected()}>Run live transaction</Link></div>
    <details className="model-technical model-all-details"><summary>View technical details</summary><TechnicalEvidence metadata={metadata} loading={loading} retry={retry} /></details>
  </div>;
}

function ModelContent() {
  const [metadata, setMetadata] = useState(null);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setMetadata(null); setLoading(true);
    modelMetadataService.get({ signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted) setMetadata(value);
    }).catch(() => { if (!controller.signal.aborted) setMetadata(null); }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [revision]);
  return <ModelEvidence metadata={metadata} loading={loading} retry={() => setRevision((value) => value + 1)} />;
}
export default function AIModel() {
  const { effectiveRole } = useAuthorization();
  return ['ADMIN', 'SUPERVISOR'].includes(effectiveRole) ? <ModelContent /> : <Forbidden />;
}
