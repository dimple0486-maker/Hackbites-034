import type { ChecklistItem, InspectionDetailOut } from '@/api/types';
import type { OutboxRow } from '@/database/repositories';
import { defectProblems } from '@/domain/defects';
import {
  answeredCount,
  effectiveInspectionStatus,
  mergeAnswers,
  problemsBeforeSubmit,
  toResponses,
} from '@/domain/inspections';
import { buildInspectionView } from '@/hooks/useQuality';

jest.mock('@/database/repositories', () => ({}));
jest.mock('@/api/operations', () => ({}));
jest.mock('@/hooks/useWorkerProfile', () => ({}));

const items: ChecklistItem[] = [
  { key: 'a', text: 'Guard in place', guidance: null, note_required_if_non_compliant: true, allow_not_applicable: true },
  { key: 'b', text: 'No leaks', guidance: null, note_required_if_non_compliant: true, allow_not_applicable: false },
  { key: 'c', text: 'Label', guidance: null, note_required_if_non_compliant: false, allow_not_applicable: true },
];

describe('inspection answers', () => {
  it('never treats an item as answered by default', () => {
    expect(problemsBeforeSubmit(items, {}).map((p) => p.key)).toEqual(['a', 'b', 'c']);
    expect(answeredCount(items, {})).toBe(0);
  });

  it('applies the same submission rules as the server', () => {
    const p = problemsBeforeSubmit(items, {
      a: { value: 'NON_COMPLIANT', note: '  ', file_ids: [] },
      b: { value: 'NOT_APPLICABLE', note: null, file_ids: [] },
      c: { value: 'NON_COMPLIANT', note: null, file_ids: [] },
    });
    expect(p).toEqual([
      { key: 'a', message: 'Describe what was found' },
      { key: 'b', message: '“Not applicable” is not allowed for this item' },
    ]);
  });

  it('layers later saves over earlier ones but never drops attached photos', () => {
    const merged = mergeAnswers(
      [{ item_key: 'a', value: 'COMPLIANT', note: null, file_ids: ['p1'] }],
      { a: { value: 'NON_COMPLIANT', note: 'Cracked', file_ids: ['p2'] } },
    );
    expect(merged.a).toEqual({ value: 'NON_COMPLIANT', note: 'Cracked', file_ids: ['p1', 'p2'] });
    expect(toResponses({ a: { value: null, note: '  ', file_ids: [] } })).toEqual([
      { item_key: 'a', value: null, note: null, file_ids: [] },
    ]);
  });

  it('shows queued saves and submissions on top of the server status', () => {
    expect(effectiveInspectionStatus('ASSIGNED', ['INSPECTION_SAVED'])).toBe('IN_PROGRESS');
    expect(effectiveInspectionStatus('RETURNED', ['INSPECTION_COMPLETED'])).toBe('SUBMITTED');
    expect(effectiveInspectionStatus(null, ['INSPECTION_STARTED'])).toBe('IN_PROGRESS');
    // Cancelled on the server: queued work does not make it look open again.
    expect(effectiveInspectionStatus('CANCELLED', ['INSPECTION_SAVED'])).toBe('CANCELLED');
  });
});

function outboxRow(id: string, event_type: OutboxRow['event_type'], payload: unknown, status: OutboxRow['sync_status'] = 'PENDING'): OutboxRow {
  return {
    id, worker_id: 'u1', site_id: 's1', entity_id: 'ins1', event_type, payload: JSON.stringify(payload),
    device_recorded_at: '2026-12-05T08:00:00Z', created_at: '2026-12-05T08:00:00Z', sync_status: status,
    retry_count: 0, last_retry_at: null, error_details: status === 'FAILED' ? 'Refused' : null, server_acknowledged_at: null,
  };
}

const serverDetail = {
  id: 'ins1', number: 'INS-000004', status: 'ASSIGNED', version: 3,
  template: { id: 't', code: 'PUMP', name: 'Pump check', description: null, status: 'ACTIVE',
    current: { id: 'v1', version: 2, items, created_at: 'x' } },
  site: { id: 's1', code: 'S1', name: 'Site one', timezone: 'UTC' }, zone: null, work_order_id: null,
  inspector: { id: 'u1', employee_id: 'W1', full_name: 'W' }, assigned_by: null, reviewer: null,
  instructions: null, due_at: null, started_at: null, submitted_at: null, reviewed_at: null,
  created_at: 'x', updated_at: 'x', answered_count: 1, item_count: 3, latest_review: null,
  responses: [{ item_key: 'a', value: 'COMPLIANT', note: null, answered_at: 'x', file_ids: [] }],
  events: [], defects: [],
} as unknown as InspectionDetailOut;

describe('inspection view', () => {
  it('combines server answers, queued saves and unsaved edits, and labels each source', () => {
    const rows = [
      outboxRow('e1', 'INSPECTION_SAVED', { responses: [{ item_key: 'b', value: 'COMPLIANT', note: null, file_ids: [] }] }),
      outboxRow('e0', 'INSPECTION_SAVED', { responses: [{ item_key: 'c', value: 'COMPLIANT', note: null, file_ids: [] }] }, 'FAILED'),
    ];
    const v = buildInspectionView('ins1', { kind: 'server', data: serverDetail, fetchedAt: 't', fromCache: true }, rows,
      { c: { value: 'NOT_APPLICABLE', note: null, file_ids: [] } });
    expect(v.status).toBe('IN_PROGRESS');
    expect(v.serverVersion).toBe(3);
    expect(v.savedAnswers.a?.value).toBe('COMPLIANT');
    expect(v.savedAnswers.b?.value).toBe('COMPLIANT');
    expect(v.savedAnswers.c).toBeUndefined(); // the refused save is not counted as saved
    expect(v.answers.c?.value).toBe('NOT_APPLICABLE');
    expect(v.hasDraft).toBe(true);
    expect(v.problems.map((r) => r.id)).toEqual(['e0']);
    expect(v.source).toBe('saved-copy');
  });

  it('shows an inspection started offline from what the device kept', () => {
    const v = buildInspectionView('ins1', {
      kind: 'device', createdAt: 't',
      data: { template: serverDetail.template, site: { id: 's1', code: 'S1', name: 'Site one' }, zone: null, workOrderId: null },
    }, [outboxRow('ins1', 'INSPECTION_STARTED', {})], null);
    expect(v).toMatchObject({ number: null, status: 'IN_PROGRESS', serverVersion: 1, source: 'device', templateVersion: 2 });
    expect(v.items).toHaveLength(3);
  });
});

describe('defect report form', () => {
  it('requires the essentials and nothing is chosen for the worker', () => {
    expect(Object.keys(defectProblems({ siteId: null, categoryId: null, severityId: null, title: ' ', description: '' })))
      .toEqual(['siteId', 'categoryId', 'severityId', 'title', 'description']);
    expect(defectProblems({ siteId: 's', categoryId: 'c', severityId: 'v', title: 'Leak', description: 'Oil' })).toEqual({});
  });
});
