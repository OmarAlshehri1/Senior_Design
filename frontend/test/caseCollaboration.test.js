// EXPO: case collaborators, persisted case discussion, payload-free live signal.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { parseRealtimeMessage } from '../src/services/realtimeService.js';
import { adaptCase, adaptCaseBundle, adaptCaseParticipants } from '../src/adapters/caseAdapter.js';
import { createCasesService } from '../src/services/casesService.js';
import { normalizeCaseActivity } from '../src/cases/caseModel.js';

let vite, CaseDiscussion, CasePeople;
before(async () => {
  vite = await createServer({ configFile: false, root: fileURLToPath(new URL('..', import.meta.url)), plugins: [react()], appType: 'custom', server: { middlewareMode: true, hmr: false, ws: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  ({ default: CaseDiscussion } = await vite.ssrLoadModule('/src/components/CaseDiscussion.jsx'));
  ({ default: CasePeople } = await vite.ssrLoadModule('/src/components/CasePeople.jsx'));
});
after(async () => { await vite?.close(); });

const people = {
  can_manage: true,
  assignee: { id: 'u-omar', name: 'Omar Alharbi', role: 'AUDITOR' },
  supervisor: { id: 'u-khalid', name: 'Khalid Alqahtani', role: 'SUPERVISOR' },
  collaborators: [{ id: 'p1', user_id: 'u-saad', name: 'Saad Alghamdi', role: 'AUDITOR', added_at: '2026-11-29T09:00:00Z', added_by_name: 'Khalid Alqahtani' }],
  candidates: [{ id: 'u-turki', name: 'Turki Alsubaie' }],
};

test('the case live signal is payload-free and distinct from alert invalidation', () => {
  assert.deepEqual(parseRealtimeMessage('{"type":"cases.changed","case_id":"x","message":"secret"}'), { type: 'cases.changed' });
  assert.deepEqual(parseRealtimeMessage({ type: 'alerts.changed', occurred_at: null }), { type: 'alerts.changed', occurredAt: null });
  assert.equal(parseRealtimeMessage('{"type":"case.comment","message":"x"}'), null);
});

test('participants adapt from the server shape and stay null for older servers', () => {
  const adapted = adaptCaseParticipants(people);
  assert.equal(adapted.canManage, true);
  assert.equal(adapted.assignee.name, 'Omar Alharbi');
  assert.deepEqual(adapted.collaborators.map((item) => [item.id, item.name, item.addedByName]), [['u-saad', 'Saad Alghamdi', 'Khalid Alqahtani']]);
  assert.deepEqual(adapted.candidates, [{ id: 'u-turki', name: 'Turki Alsubaie' }]);
  assert.equal(adaptCaseParticipants(null), null);
  assert.equal(adaptCaseBundle({ case: { id: 'c', status: 'OPEN', priority: 'LOW' } }).participants, null);
  assert.equal(adaptCaseBundle({ case: { id: 'c', status: 'OPEN', priority: 'LOW' }, participants: people }).participants.collaborators.length, 1);
});

test('case list rows carry the viewer relation and collaborator count', () => {
  const row = adaptCase({ id: 'c', status: 'INVESTIGATING', priority: 'HIGH', viewer_is_collaborator: true, collaborator_count: 2 });
  assert.equal(row.viewerIsCollaborator, true);assert.equal(row.collaboratorCount, 2);
  assert.equal(adaptCase({ id: 'c', status: 'OPEN', priority: 'LOW' }).viewerIsCollaborator, false);
});

test('collaborator changes use the scoped participant endpoints', async () => {
  const calls = [];
  const client = { post: async (...args) => calls.push(['post', ...args]), delete: async (...args) => calls.push(['delete', ...args]) };
  const service = createCasesService(client);
  await service.addCaseParticipant('case 1', 'u-1');await service.removeCaseParticipant('case 1', 'u-1');
  assert.deepEqual(calls.map((call) => call.slice(0, 3)), [['post', '/cases/case%201/participants', { user_id: 'u-1' }], ['delete', '/cases/case%201/participants/u-1', {}]]);
});

test('collaborator activity is shown by name', () => {
  const [event] = normalizeCaseActivity([{ id: 1, type: 'CASE_PARTICIPANT_ADDED', actorName: 'Khalid Alqahtani', details: { collaborator: 'Saad Alghamdi' } }]);
  assert.equal(event.details, 'collaborator: Saad Alghamdi');
});

test('discussion shows sender, role and time, marks own messages, and offers a composer only when allowed', () => {
  const comments = [
    { id: 1, authorId: 'u-khalid', authorName: 'Khalid Alqahtani', authorRole: 'SUPERVISOR', message: 'Can you confirm the second approver?', createdAt: '2026-11-29T09:00:00Z' },
    { id: 2, authorId: 'u-omar', authorName: 'Omar Alharbi', authorRole: 'AUDITOR', message: 'No second approval is attached.', createdAt: '2026-11-29T10:00:00Z' },
  ];
  const html = renderToStaticMarkup(createElement(CaseDiscussion, { comments, canComment: true, currentUserId: 'u-omar', live: true, threadKey: 'c1' }));
  assert.match(html, /Khalid Alqahtani/);assert.match(html, /Supervisor/);assert.match(html, /<time/);
  assert.match(html, />KA</);assert.match(html, /case-message is-own/);assert.match(html, /\(you\)/);
  assert.match(html, /Send message/);assert.match(html, /New messages appear automatically/);
  const readOnly = renderToStaticMarkup(createElement(CaseDiscussion, { comments, canComment: false }));
  assert.doesNotMatch(readOnly, /Send message/);assert.doesNotMatch(readOnly, /is-own/);
});

test('people panel lists assignee, collaborators and supervisor; only managers get controls', () => {
  const managed = renderToStaticMarkup(createElement(CasePeople, { participants: adaptCaseParticipants(people) }));
  for (const text of ['Omar Alharbi', 'Assignee', 'Saad Alghamdi', 'added by Khalid Alqahtani', 'Team Supervisor', 'Turki Alsubaie', 'Add to case', 'Remove Saad Alghamdi from this case'])
    assert.ok(managed.includes(text), text);
  const viewer = renderToStaticMarkup(createElement(CasePeople, { participants: adaptCaseParticipants({ ...people, can_manage: false, candidates: [] }) }));
  assert.ok(viewer.includes('Saad Alghamdi'));
  assert.doesNotMatch(viewer, /Add to case|Remove /);
  assert.equal(renderToStaticMarkup(createElement(CasePeople, { participants: null })), '');
});
