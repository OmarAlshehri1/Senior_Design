// Dashboard progress responses captured on 2026-12-02 by running the
// get_dashboard_work_progress migration against the EXPO database inside a
// rolled-back transaction (nothing was saved). User ids are replaced with local
// ids; names, counts and team boundaries are exactly what the function returned.
const cases = (values = {}) => ({ total: 0, open: 0, investigating: 0, escalated: 0, resolved: 0, resolution_requested: 0, closed: 0, overdue: 0, ...values });
const member = (id, name, role, assigned, reviewed, open_cases = 0, closed_cases = 0, overdue_cases = 0) =>
  ({ user_id: `local-${id}`, name, role, assigned, reviewed, remaining: assigned - reviewed, open_cases, closed_cases, overdue_cases });

export const WORK_PROGRESS = ({
  admin: { scope: 'ORGANIZATION', team: null, alerts: { unassigned: 3544, in_review: 63, reviewed: 1, assigned: 64 },
    cases: cases({ total: 9, open: 2, investigating: 2, escalated: 2, resolution_requested: 1, closed: 2 }), members: [] },
  khalid: { scope: 'TEAM', team: { id: 'local-team-procurement', name: 'Procurement Audit' }, alerts: { unassigned: null, in_review: 20, reviewed: 0, assigned: 20 },
    cases: cases({ total: 4, open: 1, escalated: 1, resolution_requested: 1, closed: 1 }),
    members: [member('faisal', 'Faisal Alotaibi', 'AUDITOR', 7, 0, 1), member('saad', 'Saad Alghamdi', 'AUDITOR', 5, 0, 1), member('nawaf', 'Nawaf Alzahrani', 'AUDITOR', 4, 0, 1),
      member('khalid', 'Khalid Alqahtani', 'SUPERVISOR', 2, 0), member('turki', 'Turki Alsubaie', 'AUDITOR', 2, 0, 0, 1)] },
  reem: { scope: 'TEAM', team: { id: 'local-team-treasury', name: 'Treasury & Disbursements' }, alerts: { unassigned: null, in_review: 6, reviewed: 0, assigned: 6 },
    cases: cases(), members: [member('lama', 'Lama Alharthi', 'AUDITOR', 3, 0), member('nasser', 'Nasser Albalawi', 'AUDITOR', 2, 0), member('reem', 'Reem Alzahrani', 'SUPERVISOR', 1, 0)] },
  sultan: { scope: 'TEAM', team: { id: 'local-team-vendor', name: 'Vendor Compliance' }, alerts: { unassigned: null, in_review: 14, reviewed: 0, assigned: 14 },
    cases: cases({ total: 1, escalated: 1 }),
    members: [member('rakan', 'Rakan Almutairi', 'AUDITOR', 6, 0, 1), member('hamad', 'Hamad Aldosari', 'AUDITOR', 4, 0), member('ziyad', 'Ziyad Alrashidi', 'AUDITOR', 3, 0), member('sultan', 'Sultan Almutairi', 'SUPERVISOR', 1, 0)] },
  faisal: { scope: 'OWN', team: null, alerts: { unassigned: null, in_review: 7, reviewed: 0, assigned: 7 }, cases: cases({ total: 1, open: 1 }), members: [] },
  turki: { scope: 'OWN', team: null, alerts: { unassigned: null, in_review: 2, reviewed: 0, assigned: 2 }, cases: cases({ total: 1, closed: 1 }), members: [] },
  saad: { scope: 'OWN', team: null, alerts: { unassigned: null, in_review: 5, reviewed: 0, assigned: 5 }, cases: cases({ total: 1, escalated: 1 }), members: [] },
});

// EXPECTED responses after the manual demonstration-layer apply (batch
// EXPO-2026-12-DEMO): genuine values above plus the planned demonstration rows
// (1,148 = 1,174 target - 26 genuine). Computed from the plan, not captured.
const withDemo = (value, alerts, members) => ({ ...value, alerts, members: members ?? value.members });
Object.assign(WORK_PROGRESS, {
  admin_demo: withDemo({ ...WORK_PROGRESS.admin, cases: cases({ total: 29, open: 7, investigating: 9, escalated: 4, resolution_requested: 3, closed: 6 }) },
    { unassigned: 2337, in_review: 93, reviewed: 1174, assigned: 1267, demo_in_review: 0, demo_reviewed: 1148 }),
  khalid_demo: withDemo({ ...WORK_PROGRESS.khalid, cases: cases({ total: 8, open: 2, investigating: 1, escalated: 1, resolution_requested: 2, closed: 2 }) },
    { unassigned: null, in_review: 27, reviewed: 400, assigned: 427, demo_in_review: 0, demo_reviewed: 392 },
    [{ ...member('faisal', 'Faisal Alotaibi', 'AUDITOR', 107, 98, 2, 1), demo_reviewed: 96 }, { ...member('saad', 'Saad Alghamdi', 'AUDITOR', 79, 72, 2), demo_reviewed: 71 },
      { ...member('nawaf', 'Nawaf Alzahrani', 'AUDITOR', 92, 86, 1), demo_reviewed: 84 }, { ...member('khalid', 'Khalid Alqahtani', 'SUPERVISOR', 41, 38), demo_reviewed: 38 },
      { ...member('turki', 'Turki Alsubaie', 'AUDITOR', 108, 106, 1, 1), demo_reviewed: 103 }]),
  faisal_demo: withDemo({ ...WORK_PROGRESS.faisal, cases: cases({ total: 3, open: 1, investigating: 1, closed: 1 }) },
    { unassigned: null, in_review: 9, reviewed: 98, assigned: 107, demo_in_review: 0, demo_reviewed: 96 }),
});

const DEFAULTS = Object.freeze({ ADMIN: 'admin', SUPERVISOR: 'khalid', AUDITOR: 'faisal' });
export function workProgressFor(role, who) {
  const value = WORK_PROGRESS[who] ?? WORK_PROGRESS[DEFAULTS[role]];
  if (!value) throw Object.assign(new Error('Forbidden'), { status: 403 });
  return JSON.parse(JSON.stringify(value));
}
