import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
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

const GRID_COLUMNS = '3.5rem repeat(5, minmax(0, 1fr))';
const GRID_ROWS = `auto auto repeat(${JASON_SCHEDULE_HOURS.length}, minmax(0, 1fr))`;

export const JasonsScheduleView: React.FC = () => {
  const [weekMonday, setWeekMonday] = useState(() => getJasonScheduleMonday());
  const weekdays = useMemo(() => getJasonScheduleWeekdays(weekMonday), [weekMonday]);
  const weekTitle = formatJasonScheduleWeekTitle(weekMonday);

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
        </div>

        <h2 className="absolute inset-x-0 text-center text-sm sm:text-base font-bold text-slate-800 pointer-events-none px-28 truncate">
          {weekTitle}
        </h2>
      </div>

      <div
        className="grid flex-1 min-h-0 bg-white"
        style={{ gridTemplateColumns: GRID_COLUMNS, gridTemplateRows: GRID_ROWS }}
      >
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
          return (
            <div
              key={`all-day-${dateStr}`}
              className={`min-h-[2.25rem] border-r border-b border-slate-200 ${
                isToday ? 'bg-[#FEF9E7]' : 'bg-white'
              }`}
            />
          );
        })}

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
    </div>
  );
};
