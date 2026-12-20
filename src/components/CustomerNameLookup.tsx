import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, User, X } from 'lucide-react';
import {
  CustomerDirectoryEntry,
  searchCustomerDirectory,
} from '../utils/customerDirectory';

interface CustomerNameLookupProps {
  directory: CustomerDirectoryEntry[];
  value: string;
  onChange: (value: string) => void;
  onSelect: (entry: CustomerDirectoryEntry) => void;
  placeholder?: string;
  id?: string;
}

export const CustomerNameLookup: React.FC<CustomerNameLookupProps> = ({
  directory,
  value,
  onChange,
  onSelect,
  placeholder = 'Type a customer name to pull address, phone, email, Podium, and estimates...',
  id = 'customer-name-lookup',
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const matches = useMemo(
    () => searchCustomerDirectory(directory, value, 10),
    [directory, value]
  );
  const showDropdown = open && value.trim().length > 0;

  return (
    <div ref={containerRef} className="relative flex-1 min-w-[220px]">
      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        id={id}
        type="text"
        value={value}
        autoComplete="off"
        placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(e) => {
          onChange(e.target.value);
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
          if (e.key === 'Enter' && matches[0]) {
            e.preventDefault();
            onSelect(matches[0]);
            setOpen(false);
          }
        }}
        className="w-full pl-8 pr-8 py-1.5 text-xs border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 bg-white"
      />
      {value && (
        <button
          type="button"
          aria-label="Clear customer lookup"
          onClick={() => {
            onChange('');
            setOpen(false);
          }}
          className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-slate-400 hover:text-slate-700 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}

      {showDropdown && (
        <div className="absolute left-0 right-0 z-40 mt-1 bg-white border border-blue-200 rounded-lg shadow-xl max-h-72 overflow-y-auto">
          {matches.length === 0 ? (
            <div className="px-3 py-3 text-xs text-slate-500">
              No stored customers, leads, jobs, or estimates match “{value.trim()}”.
            </div>
          ) : (
            matches.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => {
                  onSelect(entry);
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-2 hover:bg-blue-50/70 border-b border-slate-100 last:border-b-0 cursor-pointer"
              >
                <div className="flex items-center gap-1.5 text-xs">
                  <User className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  <span className="font-semibold text-slate-900">{entry.customerName}</span>
                  <span className="text-slate-300">·</span>
                  <span className="text-[11px] text-slate-500 truncate">
                    {entry.estimates.length} est
                    {entry.customerPhone ? ` · ${entry.customerPhone}` : ''}
                  </span>
                </div>
                {entry.address && (
                  <div className="mt-0.5 text-[11px] text-slate-500 truncate pl-5">
                    {entry.address}
                  </div>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
};
