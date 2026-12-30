import { JASON_SCHEDULE_END_HOUR, JASON_SCHEDULE_START_HOUR } from './jasonSchedule.ts';

export interface JasonScheduleEvent {
  id: string;
  start: string;
  end: string;
  customerName: string;
  phone: string;
  address: string;
  jobType: string;
  title: string;
  jobNumber: string;
  status: string;
  notes: string;
  jobUid: string;
  visitUid: string;
  podiumUrl: string;
}

export interface JasonScheduleResponse {
  ok: boolean;
  connected: boolean;
  jasonUserUid: string;
  jasonName: string;
  matchSource: string;
  technicianFields: string[];
  endpointsUsed: string[];
  syncedAt: string;
  error: string | null;
  events: JasonScheduleEvent[];
}

export interface JasonScheduleEventLayout {
  allDay: boolean;
  topPct: number;
  heightPct: number;
}

const VISIBLE_START_MINUTES = JASON_SCHEDULE_START_HOUR * 60;
const VISIBLE_END_MINUTES = (JASON_SCHEDULE_END_HOUR + 1) * 60;
const VISIBLE_SPAN_MINUTES = VISIBLE_END_MINUTES - VISIBLE_START_MINUTES;

export function jasonScheduleEventDay(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatJasonScheduleEventTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
}

export function layoutJasonScheduleEvent(startIso: string, endIso: string): JasonScheduleEventLayout {
  const start = new Date(startIso);
  const end = new Date(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return { allDay: true, topPct: 0, heightPct: 0 };
  }
  const startMinutes = start.getHours() * 60 + start.getMinutes();
  const endMinutes = Math.max(startMinutes + 15, end.getHours() * 60 + end.getMinutes());
  if (endMinutes <= VISIBLE_START_MINUTES || startMinutes >= VISIBLE_END_MINUTES) {
    return { allDay: true, topPct: 0, heightPct: 0 };
  }
  const clampedStart = Math.max(startMinutes, VISIBLE_START_MINUTES);
  const clampedEnd = Math.min(endMinutes, VISIBLE_END_MINUTES);
  return {
    allDay: false,
    topPct: ((clampedStart - VISIBLE_START_MINUTES) / VISIBLE_SPAN_MINUTES) * 100,
    heightPct: Math.max(4, ((clampedEnd - clampedStart) / VISIBLE_SPAN_MINUTES) * 100),
  };
}
