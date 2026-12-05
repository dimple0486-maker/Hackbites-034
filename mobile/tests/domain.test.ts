import type { ShiftOut } from '@/api/types';
import { effectiveShift, isPlanOpen, type QueuedShiftEvent } from '@/domain/shifts';
import { applyAction, availableActions, effectiveStatus, groupOf, isOverdue } from '@/domain/workOrders';

describe('work-order rules (client copy of the server rules)', () => {
  it('follows the lifecycle', () => {
    expect(applyAction('ASSIGNED', 'acknowledge')).toBe('ACKNOWLEDGED');
    expect(applyAction('ACKNOWLEDGED', 'start')).toBe('IN_PROGRESS');
    expect(applyAction('IN_PROGRESS', 'hold')).toBe('ON_HOLD');
    expect(applyAction('ON_HOLD', 'resume')).toBe('IN_PROGRESS');
    expect(applyAction('IN_PROGRESS', 'submit')).toBe('SUBMITTED_FOR_REVIEW');
    expect(applyAction('REJECTED', 'start')).toBe('IN_PROGRESS');
    expect(applyAction('IN_PROGRESS', 'note')).toBe('IN_PROGRESS');
  });

  it('offers nothing once work is in review or closed', () => {
    expect(applyAction('SUBMITTED_FOR_REVIEW', 'start')).toBeNull();
    for (const s of ['SUBMITTED_FOR_REVIEW', 'APPROVED', 'COMPLETED', 'CANCELLED'] as const) {
      expect(availableActions(s)).toEqual([]);
    }
    expect(availableActions('ASSIGNED')).toEqual(['acknowledge', 'start', 'note']);
  });

  it('shows actions saved offline on top of the server status, in order', () => {
    expect(effectiveStatus('ASSIGNED', [{ action: 'acknowledge' }, { action: 'start' }])).toBe('IN_PROGRESS');
    // An action that is no longer valid does not change what is shown.
    expect(effectiveStatus('CANCELLED', [{ action: 'start' }])).toBe('CANCELLED');
  });

  it('groups and due dates', () => {
    expect(groupOf('REJECTED')).toBe('open');
    expect(groupOf('SUBMITTED_FOR_REVIEW')).toBe('review');
    expect(groupOf('APPROVED')).toBe('closed');
    const now = Date.parse('2026-12-05T12:00:00Z');
    expect(isOverdue('2026-12-05T11:00:00Z', 'IN_PROGRESS', now)).toBe(true);
    expect(isOverdue('2026-12-05T11:00:00Z', 'COMPLETED', now)).toBe(false);
    expect(isOverdue(null, 'IN_PROGRESS', now)).toBe(false);
  });
});

const serverShift = (status: ShiftOut['status']): ShiftOut => ({
  id: 'sh1',
  status,
  site: { id: 's1', code: 'S1', name: 'Site one', timezone: 'Asia/Kolkata' },
  shift_assignment_id: null,
  check_in_at: '2026-12-05T08:00:00Z',
  check_out_at: null,
  events: [],
});

const q = (type: QueuedShiftEvent['type'], shiftId = 'local1'): QueuedShiftEvent => ({
  type,
  shiftId,
  siteId: 's1',
  recordedAt: '2026-12-05T09:00:00Z',
});

describe('effective shift', () => {
  it('uses the server shift when nothing is queued', () => {
    expect(effectiveShift(serverShift('ACTIVE'), [])).toMatchObject({ id: 'sh1', status: 'ACTIVE', unconfirmed: false });
    expect(effectiveShift(serverShift('ENDED'), [])).toBeNull();
    expect(effectiveShift(null, [])).toBeNull();
  });

  it('shows an offline check-in as unconfirmed, using the device time', () => {
    const s = effectiveShift(null, [q('SHIFT_CHECK_IN')], () => 'Site one');
    expect(s).toEqual({
      id: 'local1',
      status: 'ACTIVE',
      siteId: 's1',
      siteName: 'Site one',
      checkInAt: '2026-12-05T09:00:00Z',
      unconfirmed: true,
    });
  });

  it('applies queued breaks and check-out to the right shift', () => {
    expect(effectiveShift(serverShift('ACTIVE'), [q('SHIFT_BREAK_STARTED', 'sh1')])?.status).toBe('ON_BREAK');
    expect(effectiveShift(serverShift('ACTIVE'), [q('SHIFT_CHECK_OUT', 'sh1')])).toBeNull();
    // Events for some other shift are ignored.
    expect(effectiveShift(serverShift('ACTIVE'), [q('SHIFT_CHECK_OUT', 'other')])?.status).toBe('ACTIVE');
    // A queued check-in already confirmed by the server is not applied twice.
    expect(effectiveShift(serverShift('ON_BREAK'), [q('SHIFT_CHECK_IN', 'sh1')])?.status).toBe('ON_BREAK');
  });

  it('opens planned shifts from an hour before the start until the end', () => {
    const now = Date.parse('2026-12-05T08:00:00Z');
    expect(isPlanOpen('2026-12-05T08:30:00Z', '2026-12-05T16:00:00Z', now)).toBe(true);
    expect(isPlanOpen('2026-12-05T09:30:00Z', '2026-12-05T16:00:00Z', now)).toBe(false);
    expect(isPlanOpen('2026-12-04T20:00:00Z', '2026-12-05T07:00:00Z', now)).toBe(false);
  });
});
