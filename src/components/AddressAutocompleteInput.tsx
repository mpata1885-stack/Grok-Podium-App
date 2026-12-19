import React, { useEffect, useRef, useState } from 'react';
import { Check, Loader2, MapPin, X } from 'lucide-react';
import { ResolvedAddress, useAutocompleteSuggestions } from '../hooks/useMapsServices';

interface AddressAutocompleteInputProps {
  value: string;
  hasCoordinates?: boolean;
  placeholder?: string;
  onSelect: (resolved: ResolvedAddress) => void;
  onChangeText?: (text: string) => void;
  onClear?: () => void;
  id?: string;
  disabled?: boolean;
}

export const AddressAutocompleteInput: React.FC<AddressAutocompleteInputProps> = ({
  value,
  hasCoordinates = false,
  placeholder = 'Search Massachusetts street address...',
  onSelect,
  onChangeText,
  onClear,
  id,
  disabled = false,
}) => {
  const [inputValue, setInputValue] = useState(value);
  const [isOpen, setIsOpen] = useState(false);
  const [resolving, setResolving] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setInputValue(value);
  }, [value]);

  const { suggestions, isLoading, selectSuggestion, resetSession } =
    useAutocompleteSuggestions(isOpen ? inputValue : '');

  useEffect(() => {
    function handleOutsideClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  const handlePick = async (suggestion: google.maps.places.AutocompleteSuggestion) => {
    setResolving(true);
    const resolved = await selectSuggestion(suggestion);
    setResolving(false);
    setIsOpen(false);
    if (resolved) {
      setInputValue(resolved.address);
      onSelect(resolved);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <div className="relative flex items-center">
        <MapPin className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          id={id}
          type="text"
          value={inputValue}
          disabled={disabled}
          onChange={(e) => {
            const nextVal = e.target.value;
            setInputValue(nextVal);
            setIsOpen(true);
            onChangeText?.(nextVal);
          }}
          onFocus={() => {
            if (inputValue.trim().length >= 3) setIsOpen(true);
          }}
          placeholder={placeholder}
          autoComplete="off"
          className="w-full pl-9 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 disabled:bg-slate-50"
        />
        <div className="absolute right-2.5 flex items-center gap-1">
          {(isLoading || resolving) && <Loader2 className="w-4 h-4 text-slate-400 animate-spin" />}
          {!isLoading && !resolving && hasCoordinates && value === inputValue && (
            <Check className="w-4 h-4 text-emerald-600" aria-label="Verified address" />
          )}
          {inputValue && !disabled && onClear && (
            <button
              type="button"
              onClick={() => {
                setInputValue('');
                resetSession();
                setIsOpen(false);
                onClear();
              }}
              aria-label="Clear address"
              className="p-0.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {isOpen && suggestions.length > 0 && (
        <ul
          role="listbox"
          className="absolute z-40 mt-1 w-full bg-white border border-slate-200 rounded-md shadow-lg max-h-56 overflow-y-auto divide-y divide-slate-100"
        >
          {suggestions.map((suggestion, idx) => {
            const label = suggestion.placePrediction?.text?.text || 'Address suggestion';
            return (
              <li key={`${label}-${idx}`}>
                <button
                  type="button"
                  onClick={() => void handlePick(suggestion)}
                  className="w-full text-left px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50 hover:text-slate-900 flex items-start gap-2 transition-colors cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                  <span className="leading-snug">{label}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
