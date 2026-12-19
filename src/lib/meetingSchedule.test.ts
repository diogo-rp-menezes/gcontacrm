import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canUserManageMeeting,
  evaluateMeetingAvailability,
  toLocalDateTimeInputValue,
} from './meetingSchedule';

test('canUserManageMeeting allows only office staff (admin and employee) and blocks client_user', () => {
  assert.equal(canUserManageMeeting('admin'), true);
  assert.equal(canUserManageMeeting('employee'), true);
  assert.equal(canUserManageMeeting('client_user'), false);
  assert.equal(canUserManageMeeting(null), false);
});

test('evaluateMeetingAvailability returns unscheduled when no meeting exists or date is invalid', () => {
  const none = evaluateMeetingAvailability(null, new Date('2026-12-05T14:00:00.000Z'));
  assert.equal(none.status, 'unscheduled');
  assert.equal(none.isActive, false);

  const invalid = evaluateMeetingAvailability(
    { starts_at: 'not-a-date', duration_min: 30 },
    new Date('2026-12-05T14:00:00.000Z'),
  );
  assert.equal(invalid.status, 'unscheduled');
  assert.equal(invalid.isActive, false);
});

test('evaluateMeetingAvailability enforces exact scheduled time window (upcoming -> active -> ended)', () => {
  const meeting = {
    starts_at: '2026-12-05T14:00:00.000Z',
    duration_min: 30,
  };

  // 1 second before start -> upcoming (inactive)
  const before = evaluateMeetingAvailability(meeting, new Date('2026-12-05T13:59:59.000Z'));
  assert.equal(before.status, 'upcoming');
  assert.equal(before.isActive, false);

  // Exact start time -> active
  const atStart = evaluateMeetingAvailability(meeting, new Date('2026-12-05T14:00:00.000Z'));
  assert.equal(atStart.status, 'active');
  assert.equal(atStart.isActive, true);

  // Middle of meeting -> active
  const during = evaluateMeetingAvailability(meeting, new Date('2026-12-05T14:15:00.000Z'));
  assert.equal(during.status, 'active');
  assert.equal(during.isActive, true);

  // Exact end time -> active
  const atEnd = evaluateMeetingAvailability(meeting, new Date('2026-12-05T14:30:00.000Z'));
  assert.equal(atEnd.status, 'active');
  assert.equal(atEnd.isActive, true);

  // 1 second after end -> ended (inactive)
  const after = evaluateMeetingAvailability(meeting, new Date('2026-12-05T14:30:01.000Z'));
  assert.equal(after.status, 'ended');
  assert.equal(after.isActive, false);
});

test('toLocalDateTimeInputValue formats local datetime-local string cleanly', () => {
  const sample = new Date(2026, 11, 5, 9, 7, 0);
  assert.equal(toLocalDateTimeInputValue(sample), '2026-12-05T09:07');
});
