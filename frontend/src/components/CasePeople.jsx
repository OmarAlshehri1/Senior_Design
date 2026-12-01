import { useState } from 'react';
import { Panel } from './ui/Layout.jsx';
import { initials } from './CaseDiscussion.jsx';

// Who works on this case. Server-scoped: collaborators are same-team Auditors
// added by the team Supervisor or an Admin; candidates are listed only for them.
export default function CasePeople({ participants, busy = false, onAdd, onRemove }) {
  const [selected, setSelected] = useState('');
  if (!participants) return null;
  const { assignee, supervisor, collaborators, candidates, canManage } = participants;
  const rows = [
    assignee && { key: `a-${assignee.id}`, person: assignee, label: 'Assignee · leads the investigation' },
    ...collaborators.map((item) => ({ key: `c-${item.id}`, person: item, label: `Collaborator${item.addedByName ? ` · added by ${item.addedByName}` : ''}`, removable: true })),
    supervisor && { key: `s-${supervisor.id}`, person: supervisor, label: 'Team Supervisor · reviews and approves' },
  ].filter(Boolean);
  const choice = candidates.some((item) => item.id === selected) ? selected : '';
  return <Panel id="case-people-heading" title="People on this case" description="Everyone listed can read the case, follow the discussion and see its evidence.">
    <ul className="case-people">{rows.map(({ key, person, label, removable }) => <li key={key}>
      <span className="activity-avatar" aria-hidden="true">{initials(person.name)}</span>
      <div className="case-people-copy"><strong>{person.name ?? 'Team member'}</strong><span>{label}</span></div>
      {removable && canManage && <button type="button" className="btn btn-ghost btn-sm" disabled={busy}
        aria-label={`Remove ${person.name ?? 'collaborator'} from this case`} onClick={() => onRemove?.(person.id)}>Remove</button>}
    </li>)}</ul>
    {canManage && (candidates.length > 0
      ? <form className="case-people-add" onSubmit={(event) => { event.preventDefault(); if (choice) onAdd?.(choice).then((ok) => ok !== false && setSelected('')); }}>
        <label className="field"><span className="field-label">Add a collaborator from your team</span>
          <select value={choice} disabled={busy} onChange={(event) => setSelected(event.target.value)}>
            <option value="">Select an Auditor</option>
            {candidates.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select></label>
        <button className="btn btn-secondary btn-sm" disabled={busy || !choice}>Add to case</button>
      </form>
      : <p className="field-hint">Every Auditor in this team is already on the case.</p>)}
  </Panel>;
}
