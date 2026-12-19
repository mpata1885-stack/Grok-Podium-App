import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CopyNameButtonProps {
  name: string;
  tone?: 'default' | 'inverse';
  size?: 'xs' | 'sm';
  className?: string;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (e.g., restricted iframe clipboard permissions)
    }
  }

  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export const CopyNameButton: React.FC<CopyNameButtonProps> = ({
  name,
  tone = 'default',
  size = 'sm',
  className = '',
}) => {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const trimmed = name.trim();
  if (!trimmed) return null;

  const handleCopy = async (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    e.preventDefault();
    const ok = await copyTextToClipboard(trimmed);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      setCopied(false);
      timerRef.current = null;
    }, 1500);
  };

  const sizeClass = size === 'xs' ? 'p-0.5 rounded' : 'p-1 rounded';
  const iconClass = size === 'xs' ? 'w-2.5 h-2.5' : 'w-3 h-3';

  const toneClass =
    tone === 'inverse'
      ? copied
        ? 'text-emerald-200 bg-emerald-900/80'
        : 'text-emerald-200/80 hover:text-white hover:bg-emerald-900/80'
      : copied
        ? 'text-emerald-700 bg-emerald-50'
        : 'text-slate-400 hover:text-blue-700 hover:bg-blue-50/80';

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      onKeyDown={(e) => e.stopPropagation()}
      title={copied ? `Copied "${trimmed}"` : `Copy "${trimmed}"`}
      aria-label={copied ? `Copied ${trimmed}` : `Copy ${trimmed}`}
      className={`inline-flex items-center justify-center shrink-0 transition-colors cursor-pointer ${sizeClass} ${toneClass} ${className}`}
    >
      {copied ? <Check className={iconClass} /> : <Copy className={iconClass} />}
    </button>
  );
};
