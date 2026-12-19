import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import {
  AlertCircle,
  Check,
  Clipboard,
  Copy,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  PlumbingLead,
  PlumbingLeadImportDraft,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { toDateString } from '../utils/scheduling';
import {
  extractTextWithLinksFromHtml,
  normalizeHttpsUrl,
} from '../utils/leadParser';
import {
  extractBestPlumbingServiceTitanUrl,
  tryParseStructuredPlumbingText,
} from '../utils/plumbingParser';
import { resolveAddressText } from '../hooks/useMapsServices';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';

interface ImportPlumbingLeadModalProps {
  open: boolean;
  workspace: Workspace | null;
  getIdToken: () => Promise<string>;
  onClose: () => void;
  onSaveLead: (data: Omit<PlumbingLead, 'id' | 'ownerId'>) => Promise<void>;
}

interface AttachedBinaryFile {
  name: string;
  sizeBytes: number;
  base64: string;
  mimeType: string;
  previewDataUrl?: string;
  fromClipboard?: boolean;
}

const MAX_FILE_BYTES = 6 * 1024 * 1024;

const GEMINI_PLUMBING_PROMPT = `Extract these fields from this ServiceTitan customer or plumbing job page, one per line (leave blank if not listed):
Name:
Email:
Address:
Telephone:
ServiceTitan Link:
Job Summary:
Need Job By:
Notes:`;

export const ImportPlumbingLeadModal: React.FC<ImportPlumbingLeadModalProps> = ({
  open,
  workspace,
  getIdToken,
  onClose,
  onSaveLead,
}) => {
  const placesLib = useMapsLibrary('places');

  // Capture inputs
  const [rawText, setRawText] = useState('');
  const [pageUrlInput, setPageUrlInput] = useState('');
  const [attachedFile, setAttachedFile] = useState<AttachedBinaryFile | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [parseError, setParseError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Review state
  const [step, setStep] = useState<'capture' | 'review'>('capture');
  const [parsedLocally, setParsedLocally] = useState(false);
  const [customerName, setCustomerName] = useState('');
  const [customerEmail, setCustomerEmail] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [verifyingAddress, setVerifyingAddress] = useState(false);
  const [serviceTitanUrl, setServiceTitanUrl] = useState('');
  const [jobSummary, setJobSummary] = useState('');
  const [createdDate, setCreatedDate] = useState(() => toDateString(new Date()));
  const [neededByDate, setNeededByDate] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [reviewError, setReviewError] = useState('');

  useEffect(() => {
    if (!open) return;
    setStep('capture');
    setRawText('');
    setPageUrlInput('');
    setAttachedFile(null);
    setParseError('');
    setReviewError('');
    setParsedLocally(false);
    setParsing(false);
    setSaving(false);
  }, [open]);

  const autoVerifyAddress = useCallback(
    async (rawAddress: string) => {
      const cleaned = rawAddress.trim();
      if (!cleaned || !placesLib) return;
      setVerifyingAddress(true);
      try {
        const biasCenter =
          workspace?.hasHq && (workspace.hqLat !== 0 || workspace.hqLng !== 0)
            ? { lat: workspace.hqLat, lng: workspace.hqLng }
            : undefined;
        const resolved = await resolveAddressText(placesLib, cleaned, biasCenter);
        if (resolved) {
          setAddress(resolved.address);
          setLat(resolved.lat);
          setLng(resolved.lng);
        }
      } finally {
        setVerifyingAddress(false);
      }
    },
    [placesLib, workspace]
  );

  const loadDraftIntoReview = useCallback(
    (draft: PlumbingLeadImportDraft, local: boolean) => {
      setParsedLocally(local);
      setCustomerName(draft.customerName || '');
      setCustomerEmail(draft.customerEmail || '');
      setCustomerPhone(draft.customerPhone || '');
      setAddress(draft.address || '');
      setLat(0);
      setLng(0);
      setServiceTitanUrl(normalizeHttpsUrl(draft.serviceTitanUrl) || '');
      setJobSummary(draft.jobSummary || '');
      setCreatedDate(draft.createdDate || toDateString(new Date()));
      setNeededByDate(draft.neededByDate || '');
      setNotes(draft.notes || '');
      setReviewError('');
      setStep('review');

      if (draft.address && draft.address.trim().length >= 5) {
        void autoVerifyAddress(draft.address);
      }
    },
    [autoVerifyAddress]
  );

  const runExtraction = useCallback(
    async (opts: {
      text: string;
      url: string;
      file: AttachedBinaryFile | null;
      source: PlumbingLeadImportDraft['source'];
    }) => {
      setParseError('');
      const trimmedText = opts.text.trim();
      const rawUrl = opts.url.trim();
      const safeUrl = normalizeHttpsUrl(rawUrl);

      if (rawUrl && !safeUrl) {
        setParseError('ServiceTitan page link must be a valid https:// URL.');
        return;
      }

      if (!trimmedText && !opts.file && safeUrl) {
        loadDraftIntoReview(
          {
            id: `plumb_link_${Date.now()}`,
            source: 'paste',
            receivedAt: new Date().toISOString(),
            customerName: '',
            customerEmail: '',
            customerPhone: '',
            address: '',
            serviceTitanUrl: safeUrl,
            jobSummary: '',
            createdDate: toDateString(new Date()),
            neededByDate: '',
            notes: '',
          },
          true
        );
        return;
      }

      if (!trimmedText && !opts.file) {
        setParseError(
          'Paste info from ServiceTitan, paste a screenshot (Ctrl+V), or upload a PDF/image first.'
        );
        return;
      }

      const detectedPageUrl =
        safeUrl || extractBestPlumbingServiceTitanUrl(trimmedText);

      // Instant 0ms local parse fast-path for structured text
      if (!opts.file && trimmedText) {
        const localDraft = tryParseStructuredPlumbingText(trimmedText, detectedPageUrl);
        if (localDraft) {
          loadDraftIntoReview(localDraft, true);
          return;
        }
      }

      setParsing(true);
      try {
        const token = await getIdToken();
        const response = await fetch('/api/servicetitan/parse-plumbing', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            rawText: trimmedText,
            serviceTitanUrl: detectedPageUrl,
            fileBase64: opts.file?.base64 || undefined,
            fileMimeType: opts.file?.mimeType || undefined,
            source: opts.source,
          }),
        });

        const data = (await response.json()) as {
          draft?: PlumbingLeadImportDraft;
          error?: string;
        };

        if (!response.ok || !data.draft) {
          throw new Error(data.error || 'Could not extract plumbing details.');
        }

        const draftWithUrl: PlumbingLeadImportDraft = {
          ...data.draft,
          serviceTitanUrl: data.draft.serviceTitanUrl || detectedPageUrl,
        };
        loadDraftIntoReview(draftWithUrl, false);
      } catch (err) {
        setParseError(
          err instanceof Error
            ? err.message
            : 'Could not extract plumbing details. Please try again.'
        );
      } finally {
        setParsing(false);
      }
    },
    [getIdToken, loadDraftIntoReview]
  );

  const attachBinaryFile = useCallback(
    (file: File, fromClipboard = false) => {
      setParseError('');
      const allowed = new Set([
        'application/pdf',
        'image/png',
        'image/jpeg',
        'image/webp',
      ]);
      if (!allowed.has(file.type)) {
        setParseError('Unsupported file type. Use a PDF or PNG/JPG/WEBP screenshot.');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setParseError('File is too large (6 MB max).');
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        if (commaIdx === -1) {
          setParseError('Could not read the selected file.');
          return;
        }
        const base64 = result.slice(commaIdx + 1);
        const attached: AttachedBinaryFile = {
          name:
            file.name ||
            (fromClipboard ? 'pasted-screenshot.png' : 'servicetitan-plumbing'),
          sizeBytes: file.size,
          base64,
          mimeType: file.type,
          previewDataUrl: file.type.startsWith('image/') ? result : undefined,
          fromClipboard,
        };
        setAttachedFile(attached);
      };
      reader.onerror = () => {
        setParseError('Could not read the selected file.');
      };
      reader.readAsDataURL(file);
    },
    []
  );

  // Global clipboard paste handler for images while in Capture step
  useEffect(() => {
    if (!open || step !== 'capture') return;
    const handleWindowPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            attachBinaryFile(file, true);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', handleWindowPaste);
    return () => window.removeEventListener('paste', handleWindowPaste);
  }, [open, step, attachBinaryFile]);

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const clipboard = e.clipboardData;
    if (!clipboard) return;

    const imageItem = Array.from(clipboard.items).find((item) =>
      item.type.startsWith('image/')
    );
    if (imageItem) {
      const file = imageItem.getAsFile();
      if (file) {
        e.preventDefault();
        attachBinaryFile(file, true);
        return;
      }
    }

    const html = clipboard.getData('text/html');
    const plain = clipboard.getData('text/plain');
    if (html && /<a\s[^>]*href=/i.test(html)) {
      const withLinks = extractTextWithLinksFromHtml(html);
      if (withLinks) {
        e.preventDefault();
        const target = e.currentTarget;
        const start = target.selectionStart ?? rawText.length;
        const end = target.selectionEnd ?? rawText.length;
        const nextText = rawText.slice(0, start) + withLinks + rawText.slice(end);
        setRawText(nextText);
        if (!pageUrlInput.trim()) {
          const detected = extractBestPlumbingServiceTitanUrl(withLinks);
          if (detected) setPageUrlInput(detected);
        }
        return;
      }
    }

    if (plain && !pageUrlInput.trim()) {
      const detected = extractBestPlumbingServiceTitanUrl(plain);
      if (detected) setPageUrlInput(detected);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(GEMINI_PLUMBING_PROMPT);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    if (file) attachBinaryFile(file, false);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError('');

    const cleanName = customerName.trim();
    if (!cleanName) {
      setReviewError('Customer name is required.');
      return;
    }

    const cleanUrl = serviceTitanUrl.trim();
    const safeUrl = cleanUrl ? normalizeHttpsUrl(cleanUrl) : '';
    if (cleanUrl && !safeUrl) {
      setReviewError('ServiceTitan page link must be a valid https:// URL.');
      return;
    }

    setSaving(true);
    try {
      await onSaveLead({
        customerName: cleanName.slice(0, VALIDATION_LIMITS.nameMax),
        customerEmail: customerEmail.trim().slice(0, VALIDATION_LIMITS.emailMax),
        customerPhone: customerPhone.trim().slice(0, VALIDATION_LIMITS.phoneMax),
        address: address.trim().slice(0, VALIDATION_LIMITS.addressMax),
        lat,
        lng,
        serviceTitanUrl: safeUrl,
        jobSummary: jobSummary.trim().slice(0, VALIDATION_LIMITS.jobSummaryMax),
        notes: notes.trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
        createdDate: createdDate || toDateString(new Date()),
        neededByDate: neededByDate || '',
        status: 'open',
      });
      onClose();
    } catch (err) {
      setReviewError(
        err instanceof Error ? err.message : 'Could not save plumbing lead.'
      );
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const safePreviewUrl = normalizeHttpsUrl(serviceTitanUrl);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-[2px] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-white rounded-xl border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50/70">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              {step === 'capture'
                ? 'Import Plumbing Job from ServiceTitan'
                : 'Review Plumbing Lead Details'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {step === 'capture'
                ? 'Copy & paste directly from ServiceTitan (links are captured automatically), paste a screenshot, or upload a PDF.'
                : parsedLocally
                  ? 'Parsed instantly — confirm details and save to Plumbing.'
                  : 'Extracted with AI — confirm details and save to Plumbing.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 transition-colors"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {step === 'capture' ? (
          <div className="p-5 overflow-y-auto space-y-4">
            {/* ServiceTitan Customer Page Link */}
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                ServiceTitan Customer Page Link{' '}
                <span className="font-normal text-slate-400">(optional — auto-detected from paste)</span>
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  value={pageUrlInput}
                  onChange={(e) => setPageUrlInput(e.target.value)}
                  placeholder="https://go.servicetitan.com/#/Customer/..."
                  className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            {/* Paste Area */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="text-xs font-semibold text-slate-700">
                  Paste ServiceTitan Customer &amp; Job Info
                </label>
                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-semibold border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 transition-colors"
                >
                  {copiedPrompt ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600" />
                      Prompt Copied
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5 text-slate-500" />
                      Copy Gemini Prompt
                    </>
                  )}
                </button>
              </div>
              <textarea
                rows={7}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                onPaste={handleTextareaPaste}
                placeholder={`Paste directly from ServiceTitan or Gemini:\nName: Jane Doe\nEmail: jane@example.com\nAddress: 42 Main St, Chatham, MA 02633\nTelephone: (508) 555-1234\nServiceTitan Link: https://go.servicetitan.com/#/Customer/...\nJob Summary: Replace leaking 50-gal water heater in basement`}
                className="w-full px-3 py-2.5 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 font-normal leading-relaxed resize-y"
              />
            </div>

            {/* Screenshot / PDF Dropzone */}
            <div>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={`border-2 border-dashed rounded-xl p-3.5 transition-colors ${
                  dragActive
                    ? 'border-blue-500 bg-blue-50/70'
                    : 'border-slate-200 bg-slate-50/60 hover:border-slate-300'
                }`}
              >
                {attachedFile ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {attachedFile.previewDataUrl ? (
                        <img
                          src={attachedFile.previewDataUrl}
                          alt="Pasted screenshot preview"
                          className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5 text-blue-600" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-800 truncate">
                          {attachedFile.name}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {(attachedFile.sizeBytes / 1024).toFixed(0)} KB
                          {attachedFile.fromClipboard ? ' • Pasted from clipboard' : ''}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                      aria-label="Remove attachment"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs text-slate-600">
                      <div className="w-8 h-8 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-500 shrink-0">
                        <ImageIcon className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="font-semibold text-slate-700">
                          Optional: Paste a screenshot (Ctrl+V) or drop a PDF/image
                        </p>
                        <p className="text-[11px] text-slate-500">
                          PNG, JPG, WEBP, or PDF up to 6 MB
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 transition-colors"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Choose File
                    </button>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="application/pdf,image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) attachBinaryFile(file, false);
                        e.target.value = '';
                      }}
                    />
                  </div>
                )}
              </div>
            </div>

            {parseError && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{parseError}</span>
              </div>
            )}

            {/* Capture Footer */}
            <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() =>
                  loadDraftIntoReview(
                    {
                      id: `plumb_manual_${Date.now()}`,
                      source: 'paste',
                      receivedAt: new Date().toISOString(),
                      customerName: '',
                      customerEmail: '',
                      customerPhone: '',
                      address: '',
                      serviceTitanUrl: normalizeHttpsUrl(pageUrlInput),
                      jobSummary: '',
                      createdDate: toDateString(new Date()),
                      neededByDate: '',
                      notes: '',
                    },
                    true
                  )
                }
                className="text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                Fill Out Manually Instead
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={parsing}
                  onClick={() =>
                    void runExtraction({
                      text: rawText,
                      url: pageUrlInput,
                      file: attachedFile,
                      source: attachedFile
                        ? attachedFile.fromClipboard
                          ? 'screenshot'
                          : 'file'
                        : 'paste',
                    })
                  }
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 transition-colors"
                >
                  {parsing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Extracting...
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      Extract Plumbing Info
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="p-5 overflow-y-auto space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Customer Name <span className="text-rose-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={VALIDATION_LIMITS.nameMax}
                  value={customerName}
                  onChange={(e) => setCustomerName(e.target.value)}
                  placeholder="Full name"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Telephone Number
                </label>
                <input
                  type="tel"
                  maxLength={VALIDATION_LIMITS.phoneMax}
                  value={customerPhone}
                  onChange={(e) => setCustomerPhone(e.target.value)}
                  placeholder="(508) 555-0199"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  maxLength={VALIDATION_LIMITS.emailMax}
                  value={customerEmail}
                  onChange={(e) => setCustomerEmail(e.target.value)}
                  placeholder="customer@example.com"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ServiceTitan Page Link
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                    value={serviceTitanUrl}
                    onChange={(e) => setServiceTitanUrl(e.target.value)}
                    placeholder="https://go.servicetitan.com/#/Customer/..."
                    className="flex-1 min-w-0 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {safePreviewUrl && (
                    <a
                      href={safePreviewUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-lg text-xs font-semibold border border-blue-200 bg-blue-50 text-blue-700 hover:bg-blue-100 shrink-0"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open ST
                    </a>
                  )}
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-semibold text-slate-700">
                  Service Address
                </label>
                {verifyingAddress && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-blue-600">
                    <Loader2 className="w-3 h-3 animate-spin" />
                    Verifying address...
                  </span>
                )}
              </div>
              <AddressAutocompleteInput
                value={address}
                hasCoordinates={lat !== 0 || lng !== 0}
                onChangeText={(txt) => {
                  setAddress(txt);
                  setLat(0);
                  setLng(0);
                }}
                onSelect={(resolved) => {
                  setAddress(resolved.address);
                  setLat(resolved.lat);
                  setLng(resolved.lng);
                }}
                onClear={() => {
                  setAddress('');
                  setLat(0);
                  setLng(0);
                }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Date Added
                </label>
                <input
                  type="date"
                  value={createdDate}
                  onChange={(e) => setCreatedDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Need Job By
                </label>
                <div className="flex items-center gap-1.5">
                  <input
                    type="date"
                    value={neededByDate}
                    onChange={(e) => setNeededByDate(e.target.value)}
                    className="flex-1 px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                  {neededByDate && (
                    <button
                      type="button"
                      onClick={() => setNeededByDate('')}
                      className="px-2 py-2 rounded-lg text-xs font-medium text-slate-500 hover:text-slate-800 hover:bg-slate-100"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Job Summary
              </label>
              <textarea
                rows={3}
                maxLength={VALIDATION_LIMITS.jobSummaryMax}
                value={jobSummary}
                onChange={(e) => setJobSummary(e.target.value)}
                placeholder="Describe the plumbing work requested..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Notes
              </label>
              <textarea
                rows={2}
                maxLength={VALIDATION_LIMITS.leadNotesMax}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Additional office or scheduling notes..."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 resize-y"
              />
            </div>

            {reviewError && (
              <div className="flex items-start gap-2 p-3 rounded-lg bg-rose-50 border border-rose-200 text-xs text-rose-700">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{reviewError}</span>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200 flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setStep('capture')}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-800 transition-colors"
              >
                <Clipboard className="w-3.5 h-3.5" />
                Back to Paste
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 rounded-lg text-xs font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white shadow-sm disabled:opacity-50 transition-colors"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Saving...
                    </>
                  ) : (
                    'Save to Plumbing'
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
