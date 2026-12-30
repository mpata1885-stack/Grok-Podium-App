import assert from 'node:assert/strict';
import {
  JASON_SCHEDULE_HOURS,
  JASON_SCHEDULE_WEEKDAY_COUNT,
  formatJasonScheduleDayHeader,
  formatJasonScheduleHourLabel,
  formatJasonScheduleWeekTitle,
  getJasonScheduleMonday,
  getJasonScheduleWeekdays,
  isJasonScheduleToday,
  shiftJasonScheduleWeek,
} from './jasonSchedule.ts';

const wednesday = new Date(2026, 11, 30);
const monday = getJasonScheduleMonday(wednesday);
const weekdays = getJasonScheduleWeekdays(monday);

assert.equal(monday, '2026-12-28');
assert.equal(JASON_SCHEDULE_WEEKDAY_COUNT, 5);
assert.deepEqual(weekdays, ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
assert.equal(weekdays.includes('2026-12-27'), false);
assert.equal(weekdays.includes('2027-01-02'), false);
assert.equal(formatJasonScheduleWeekTitle(monday), 'Dec 28, 2026 – Jan 1, 2027');
assert.deepEqual(weekdays.map(formatJasonScheduleDayHeader), [
  'Mon 12/28',
  'Tue 12/29',
  'Wed 12/30',
  'Thu 12/31',
  'Fri 01/01',
]);
assert.equal(shiftJasonScheduleWeek(monday, -1), '2026-12-21');
assert.equal(shiftJasonScheduleWeek(monday, 1), '2027-01-04');
assert.equal(getJasonScheduleMonday(new Date(2026, 11, 27)), '2026-12-21');
assert.equal(getJasonScheduleMonday(new Date(2027, 0, 2)), '2026-12-28');
assert.equal(isJasonScheduleToday('2026-12-30', wednesday), true);
assert.equal(isJasonScheduleToday('2026-12-29', wednesday), false);
assert.equal(JASON_SCHEDULE_HOURS.length, 24);
assert.equal(JASON_SCHEDULE_HOURS[0], 0);
assert.equal(JASON_SCHEDULE_HOURS[23], 23);
assert.equal(formatJasonScheduleHourLabel(0), '12am');
assert.equal(formatJasonScheduleHourLabel(7), '7am');
assert.equal(formatJasonScheduleHourLabel(12), '12pm');
assert.equal(formatJasonScheduleHourLabel(23), '11pm');

console.log('jasonSchedule tests passed');
