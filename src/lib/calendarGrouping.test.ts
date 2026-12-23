import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCalendarMonthCells,
  extractCalendarDateKey,
  formatCalendarDateBr,
  groupItemsByCalendarDate,
  pickInitialCalendarDate,
} from './calendarGrouping';

test('extractCalendarDateKey and formatCalendarDateBr parse ISO timestamps and YYYY-MM-DD cleanly', () => {
  assert.equal(extractCalendarDateKey('2026-12-21T21:25:00.000Z'), '2026-12-21');
  assert.equal(extractCalendarDateKey('2026-12-06'), '2026-12-06');
  assert.equal(extractCalendarDateKey(null), null);
  assert.equal(extractCalendarDateKey(''), null);
  assert.equal(formatCalendarDateBr('2026-12-21'), '21/12/2026');
});

test('groupItemsByCalendarDate buckets dated items and isolates undated items without dropping them', () => {
  const items = [
    { id: '1', due: '2026-12-21T10:00:00Z' },
    { id: '2', due: '2026-12-21' },
    { id: '3', due: '2026-12-25' },
    { id: '4', due: null },
  ];
  const { byDate, undated } = groupItemsByCalendarDate(items, (i) => i.due);
  assert.equal(byDate['2026-12-21'].length, 2);
  assert.equal(byDate['2026-12-25'].length, 1);
  assert.equal(undated.length, 1);
  assert.equal(undated[0].id, '4');
});

test('buildCalendarMonthCells and pickInitialCalendarDate align calendar days and default selection', () => {
  const cells = buildCalendarMonthCells(2026, 11); // December 2026 starts on Tuesday (2 blanks)
  assert.equal(cells[0], null);
  assert.equal(cells[1], null);
  assert.deepEqual(cells[2], { iso: '2026-12-01', day: 1 });
  assert.deepEqual(cells[cells.length - 1], { iso: '2026-12-31', day: 31 });

  const pickedToday = pickInitialCalendarDate({ '2026-12-21': ['a'], '2026-12-25': ['b'] }, '2026-12-21', 2026, 11);
  assert.equal(pickedToday, '2026-12-21');

  const pickedUpcoming = pickInitialCalendarDate({ '2026-12-10': ['a'], '2026-12-25': ['b'] }, '2026-12-21', 2026, 11);
  assert.equal(pickedUpcoming, '2026-12-25');
});
