import { addDays, getDateRange, getMondayOfWeek, parseDateString, toDateString } from './scheduling.ts';

export const JASON_SCHEDULE_WEEKDAY_COUNT = 5;
export const JASON_SCHEDULE_START_HOUR = 7;
export const JASON_SCHEDULE_END_HOUR = 18;
export const JASON_SCHEDULE_HOURS = Array.from(
  { length: JASON_SCHEDULE_END_HOUR - JASON_SCHEDULE_START_HOUR + 1 },
  (_, index) => JASON_SCHEDULE_START_HOUR + index
);

export function getJasonScheduleMonday(date: Date = new Date()): string {
  return getMondayOfWeek(toDateString(date));
}

export function getJasonScheduleWeekdays(mondayStr: string): string[] {
  return getDateRange(mondayStr, JASON_SCHEDULE_WEEKDAY_COUNT);
}

export function shiftJasonScheduleWeek(mondayStr: string, weekOffset: number): string {
  return addDays(mondayStr, weekOffset * 7);
}

export function formatJasonScheduleWeekTitle(mondayStr: string): string {
  const weekdays = getJasonScheduleWeekdays(mondayStr);
  const start = parseDateString(weekdays[0]);
  const end = parseDateString(weekdays[weekdays.length - 1]);
  const format = (date: Date) =>
    date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return `${format(start)} – ${format(end)}`;
}

export function formatJasonScheduleDayHeader(dateStr: string): string {
  const date = parseDateString(dateStr);
  const weekday = date.toLocaleDateString('en-US', { weekday: 'short' });
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${weekday} ${month}/${day}`;
}

export function formatJasonScheduleHourLabel(hour: number): string {
  if (hour === 0) return '12am';
  if (hour < 12) return `${hour}am`;
  if (hour === 12) return '12pm';
  return `${hour - 12}pm`;
}

export function isJasonScheduleToday(dateStr: string, today: Date = new Date()): boolean {
  return dateStr === toDateString(today);
}
