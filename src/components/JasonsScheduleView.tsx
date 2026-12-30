import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from 'lucide-react';
import {
  JASON_SCHEDULE_HOURS,
  formatJasonScheduleDayHeader,
  formatJasonScheduleHourLabel,
  formatJasonScheduleWeekTitle,
  getJasonScheduleMonday,
  getJasonScheduleWeekdays,
  isJasonScheduleToday,
  shiftJasonScheduleWeek,
} from '../utils/jasonSchedule';
import {
  formatJasonScheduleEventTime,
  jasonScheduleEventDay,
  layoutJasonScheduleEvent,
  type JasonScheduleEvent,
  type JasonScheduleResponse,
} from '../utils/jasonScheduleEvents';

const GRID_COLUMNS = '3.5rem repeat(5, minmax(0, 1fr))';
async function fetchJasonSchedule(start: string, end: string, refresh = false): Promise<JasonScheduleResponse> {
  const params = new URLSearchParams({ start, end });
  if (refresh) params.set('refresh', '1');
  const res = await fetch(`/api/jasons-schedule?${params.toString()}`, { credentials: 'include' });
  const payload = (await res.json().catch(() => ({}))) as JasonScheduleResponse & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

async function refreshJasonSchedule(): Promise<JasonScheduleResponse> {
  const res = await fetch('/api/jasons-schedule/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  const payload = (await res.json().catch(() => ({}))) as JasonScheduleResponse & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

export const JasonsScheduleView: React.FC = () => {
  const [weekMonday, setWeekMonday] = useState(() => getJasonScheduleMonday());
  const weekdays = useMemo(() => getJasonScheduleWeekdays(weekMonday), [weekMonday]);
  const weekTitle = formatJasonScheduleWeekTitle(weekMonday);
  const [events, setEvents] = useState<JasonScheduleEvent[]>([]);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<JasonScheduleEvent | null>(null);

  const weekStart = `${weekdays[0]}T00:00:00`;
  const weekEnd = `${weekdays[weekdays.length - 1]}T23:59:59`;

  const loadSchedule = useCallback(
    async (refresh = false) => {
      setLoading(true);
      try {
        const payload = refresh ? await refreshJasonSchedule() : await fetchJasonSchedule(weekStart, weekEnd, true);
        setEvents(payload.events || []);
        setStatusError(payload.error || (!payload.ok && payload.events.length === 0 ? 'Unable to load Jason schedule.' : null));
        if (payload.ok && payload.events.length === 0) setStatusError(null);
      } catch (err) {
        setEvents([]);
        setStatusError(err instanceof Error ? err.message : 'Unable to load Jason schedule.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [weekEnd, weekStart]
  );

  useEffect(() => {
    void loadSchedule(false);
  }, [loadSchedule]);

  const eventsByDay = useMemo(() => {
    const grouped = new Map<string, JasonScheduleEvent[]>();
    for (const day of weekdays) grouped.set(day, []);
    for (const event of events) {
      const day = jasonScheduleEventDay(event.start);
      if (!grouped.has(day)) continue;
      grouped.get(day)?.push(event);
    }
    return grouped;
  }, [events, weekdays]);

  return (
    <div className="bg-white border border-blue-200/80 rounded-lg overflow-hidden flex flex-col flex-1 min-h-0 h-full">
      <div className="relative flex items-center justify-between gap-3 px-3 sm:px-4 py-3 border-b border-slate-200 shrink-0">
        <div className="flex items-center gap-1.5 z-10">
          <div className="inline-flex rounded-md overflow-hidden border border-slate-300">
            <button
              type="button"
              onClick={() => setWeekMonday((current) => shiftJasonScheduleWeek(current, -1))}
              aria-label="Previous week"
              className="inline-flex items-center justify-center w-8 h-8 text-slate-700 bg-white hover:bg-slate-50 border-r border-slate-300 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setWeekMonday((current) => shiftJasonScheduleWeek(current, 1))}
              aria-label="Next week"
              className="inline-flex items-center justify-center w-8 h-8 text-slate-700 bg-white hover:bg-slate-50 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => setWeekMonday(getJasonScheduleMonday())}
            className="px-2.5 h-8 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
          >
            today
          </button>
          <button
            type="button"
            onClick={() => {
              setRefreshing(true);
              void loadSchedule(true);
            }}
            className="inline-flex items-center gap-1.5 px-2.5 h-8 text-xs font-semibold text-slate-700 bg-white hover:bg-slate-50 border border-slate-300 rounded-md cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <h2 className="absolute inset-x-0 text-center text-sm sm:text-base font-bold text-slate-800 pointer-events-none px-36 truncate">
          {weekTitle}
        </h2>
      </div>

      {statusError ? (
        <div role="alert" className="px-3 sm:px-4 py-2 text-xs text-red-800 bg-red-50 border-b border-red-200">
          {statusError}
        </div>
      ) : null}
      {!statusError && !loading && events.length === 0 ? (
        <div className="px-3 sm:px-4 py-2 text-xs text-slate-600 bg-slate-50 border-b border-slate-200">
          No Podium appointments for Jason in this synced range.
        </div>
      ) : null}

      <div className="grid shrink-0 bg-white" style={{ gridTemplateColumns: GRID_COLUMNS }}>
        <div className="border-r border-b border-slate-200" />
        {weekdays.map((dateStr) => {
          const isToday = isJasonScheduleToday(dateStr);
          return (
            <div
              key={dateStr}
              className={`px-1 py-2 text-center text-xs sm:text-sm font-semibold border-r border-b border-slate-200 ${
                isToday ? 'bg-[#FEF9E7] text-slate-900' : 'text-slate-700'
              }`}
            >
              {formatJasonScheduleDayHeader(dateStr)}
            </div>
          );
        })}

        <div className="border-r border-b border-slate-200 px-1 py-2 text-[10px] sm:text-[11px] text-slate-500 text-right">
          all-day
        </div>
        {weekdays.map((dateStr) => {
          const isToday = isJasonScheduleToday(dateStr);
          const allDayEvents = (eventsByDay.get(dateStr) || []).filter(
            (event) => layoutJasonScheduleEvent(event.start, event.end).allDay
          );
          return (
            <div
              key={`all-day-${dateStr}`}
              className={`min-h-[2.25rem] border-r border-b border-slate-200 px-0.5 py-0.5 space-y-0.5 ${
                isToday ? 'bg-[#FEF9E7]' : 'bg-white'
              }`}
            >
              {allDayEvents.map((event) => (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => setSelected(event)}
                  className="w-full text-left px-1 py-0.5 rounded-sm bg-emerald-600 text-white leading-tight cursor-pointer overflow-hidden"
                >
                  <span className="text-[16px] font-bold break-words">{event.customerName}</span>
                  {event.address ? <span className="text-[10px] font-normal"> · {event.address}</span> : null}
                </button>
              ))}
            </div>
          );
        })}
      </div>

      <div className="relative flex-1 min-h-0">
        <div
          className="grid h-full bg-white"
          style={{ gridTemplateColumns: GRID_COLUMNS, gridTemplateRows: `repeat(${JASON_SCHEDULE_HOURS.length}, minmax(0, 1fr))` }}
        >
          {JASON_SCHEDULE_HOURS.map((hour) => (
            <React.Fragment key={`hour-${hour}`}>
              <div className="relative border-r border-b border-slate-200 bg-white">
                <span className="absolute top-0.5 right-1.5 text-[10px] sm:text-[11px] text-slate-500 tabular-nums">
                  {formatJasonScheduleHourLabel(hour)}
                </span>
              </div>
              {weekdays.map((dateStr) => {
                const isToday = isJasonScheduleToday(dateStr);
                return (
                  <div
                    key={`${dateStr}-${hour}`}
                    className={`relative border-r border-b border-slate-200 ${
                      isToday ? 'bg-[#FEF9E7]' : 'bg-white'
                    }`}
                  >
                    <div className="absolute inset-x-0 top-1/2 border-t border-slate-100" />
                  </div>
                );
              })}
            </React.Fragment>
          ))}
        </div>

        <div className="pointer-events-none absolute inset-0 grid" style={{ gridTemplateColumns: GRID_COLUMNS }}>
          <div />
          {weekdays.map((dateStr) => (
            <div key={`events-${dateStr}`} className="relative pointer-events-none">
              {(eventsByDay.get(dateStr) || []).map((event) => {
                const layout = layoutJasonScheduleEvent(event.start, event.end);
                if (layout.allDay) return null;
                return (
                  <button
                    key={event.id}
                    type="button"
                    onClick={() => setSelected(event)}
                    className="pointer-events-auto absolute left-0.5 right-0.5 overflow-hidden rounded-sm bg-emerald-600 text-white text-left px-1 py-0.5 shadow-xs cursor-pointer"
                    style={{ top: `${layout.topPct}%`, height: `${layout.heightPct}%` }}
                  >
                    <div className="text-[14px] font-semibold leading-none break-words">
                      {formatJasonScheduleEventTime(event.start)} – {formatJasonScheduleEventTime(event.end)}
                    </div>
                    <div className="text-[16px] font-bold leading-tight break-words">{event.customerName}</div>
                    {event.phone ? <div className="text-[10px] leading-tight truncate opacity-90">{event.phone}</div> : null}
                    {event.address ? <div className="text-[10px] leading-tight truncate opacity-90">{event.address}</div> : null}
                    <div className="text-[10px] leading-tight truncate opacity-90">{event.jobType || event.title}</div>
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {selected ? (
        <div className="fixed inset-0 z-40" onClick={() => setSelected(null)}>
          <div
            role="dialog"
            aria-label="Appointment details"
            className="absolute right-4 bottom-4 sm:right-8 sm:bottom-8 w-[min(22rem,calc(100vw-2rem))] bg-white border border-slate-200 rounded-lg shadow-lg p-4 space-y-2"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="text-[18px] font-bold text-slate-900 leading-tight">{selected.customerName}</div>
            {selected.phone ? <div className="text-xs text-slate-700">{selected.phone}</div> : null}
            <div className="text-xs text-slate-600">
              <span className="text-[15px] font-semibold text-slate-800">
                {formatJasonScheduleEventTime(selected.start)} – {formatJasonScheduleEventTime(selected.end)}
              </span>
              {selected.jobType || selected.title ? ` · ${selected.jobType || selected.title}` : ''}
            </div>
            {selected.address ? <div className="text-xs text-slate-700">{selected.address}</div> : null}
            {selected.notes ? <div className="text-xs text-slate-600 whitespace-pre-wrap">{selected.notes}</div> : null}
            {selected.jobNumber ? <div className="text-xs text-slate-500">Job {selected.jobNumber}</div> : null}
            {selected.podiumUrl ? (
              <a
                href={selected.podiumUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-900"
              >
                Open in Podium
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
};
