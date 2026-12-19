import React, { useRef } from 'react';
import { Calendar, X } from 'lucide-react';
import { formatShortDate } from '../utils/scheduling';

interface DeadlineDatePickerButtonProps {
  id: string;
  value: string;
  onChange: (nextDate: string) => void;
  disabled?: boolean;
}

export const DeadlineDatePickerButton: React.FC<DeadlineDatePickerButtonProps> = ({
  id,
  value,
  onChange,
  disabled = false,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  const handleOpenCalendar = () => {
    const el = inputRef.current;
    if (!el || disabled) return;
    try {
      if (typeof el.showPicker === 'function') {
        el.showPicker();
        return;
      }
    } catch {
      // Fallback when browser blocks showPicker in nested context
    }
    el.focus();
    el.click();
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className={`inline-flex items-stretch rounded-md border overflow-hidden transition-colors ${
          value
            ? 'border-blue-400 bg-blue-50/40'
            : 'border-slate-300 bg-white'
        }`}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={handleOpenCalendar}
          aria-label="Open calendar to pick needed-by date"
          className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-r transition-colors cursor-pointer disabled:opacity-50 ${
            value
              ? 'bg-blue-700 hover:bg-blue-800 text-white border-blue-700'
              : 'bg-slate-100 hover:bg-slate-200/80 text-slate-800 border-slate-300'
          }`}
        >
          <Calendar className="w-3.5 h-3.5 shrink-0" />
          <span>{value ? 'Change Date' : 'Pick Calendar Date'}</span>
        </button>

        <input
          ref={inputRef}
          id={id}
          type="date"
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="px-2.5 py-1.5 text-xs font-mono tabular-nums bg-white text-slate-900 focus:outline-none focus:bg-blue-50/30 min-w-[138px]"
        />

        {value && !disabled && (
          <button
            type="button"
            onClick={() => onChange('')}
            title="Clear deadline date"
            aria-label="Clear deadline date"
            className="px-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 border-l border-slate-200 transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {value && (
        <span className="text-xs font-semibold text-blue-800">
          Done by {formatShortDate(value)}
        </span>
      )}
    </div>
  );
};
