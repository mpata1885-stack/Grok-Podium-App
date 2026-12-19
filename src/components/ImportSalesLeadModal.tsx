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
  Leaf,
  Link2,
  Loader2,
  MapPin,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  SOLD_BY_OPTIONS,
  SalesLead,
  SalesLeadEstimate,
  SalesLeadImportDraft,
  VALIDATION_LIMITS,
  Workspace,
} from '../types/hvac';
import { toDateString } from '../utils/scheduling';
import {
  extractBestEstimatePageUrl,
  extractEstimateNumberFromUrl,
  extractTextWithLinksFromHtml,
  normalizeHttpsUrl,
  tryParseStructuredLeadText,
} from '../utils/leadParser';
import { resolveAddressText } from '../hooks/useMapsServices';
import { AddressAutocompleteInput } from './AddressAutocompleteInput';

interface ImportSalesLeadModalProps {
  open: boolean;
  workspace: Workspace | null;
  getIdToken: () => Promise<string>;
  onClose: () => void;
  onSaveLead: (data: Omit<SalesLead, 'id' | 'ownerId'>) => Promise<void>;
}

interface AttachedBinaryFile {
  name: string;
  sizeBytes: number;
  base64: string;
  mimeType: string;
  previewDataUrl?: string;
  fromClipboard?: boolean;
}

interface ReviewEstimateRow {
  id: string;
  title: string;
  amountInput: string;
  serviceTitanUrl: string;
  estimateNumber: string;
}

const MAX_FILE_BYTES = 6 * 1024 * 1024;

const GEMINI_LEAD_PROMPT = `Extract these fields from this ServiceTitan customer / unsold estimates page, one per line (leave blank if not listed):
Customer Name:
Created On:
Phone:
Address:
Sales Rep:
Mass Save Rebate:
Estimate Page Link:
Estimates:
- <Estimate Title> | $<Amount> | <ServiceTitan Estimate Link>
Notes:`;

function makeReviewEstimateRow(est?: Partial<SalesLeadEstimate>): ReviewEstimateRow {
  return {
    id: est?.id || `est_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    title: est?.title || '',
    amountInput:
      typeof est?.amount === 'number' && est.amount > 0 ? String(est.amount) : '',
    serviceTitanUrl: est?.serviceTitanUrl || '',
    estimateNumber: est?.estimateNumber || '',
  };
}

export const ImportSalesLeadModal: React.FC<ImportSalesLeadModalProps> = ({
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
  const [createdDate, setCreatedDate] = useState(() => toDateString(new Date()));
  const [address, setAddress] = useState('');
  const [lat, setLat] = useState(0);
  const [lng, setLng] = useState(0);
  const [verifyingAddress, setVerifyingAddress] = useState(false);
  const [customerPhone, setCustomerPhone] = useState('');
  const [estimatePageUrl, setEstimatePageUrl] = useState('');
  const [salesRep, setSalesRep] = useState('');
  const [hasMassSaveRebate, setHasMassSaveRebate] = useState(false);
  const [massSaveRebateAmountInput, setMassSaveRebateAmountInput] = useState('');
  const [notes, setNotes] = useState('');
  const [estimates, setEstimates] = useState<ReviewEstimateRow[]>([]);
  const [saving, setSaving] = useState(false);
  const [reviewError, setReviewError] = useState('');

  // Reset when modal opens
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
    (draft: SalesLeadImportDraft, local: boolean) => {
      setParsedLocally(local);
      setCustomerName(draft.customerName || '');
      setCreatedDate(draft.createdDate || toDateString(new Date()));
      setAddress(draft.address || '');
      setLat(0);
      setLng(0);
      setCustomerPhone(draft.customerPhone || '');
      const fallbackEstimateLink =
        draft.estimates.find((e) => Boolean(normalizeHttpsUrl(e.serviceTitanUrl)))?.serviceTitanUrl ||
        '';
      setEstimatePageUrl(
        normalizeHttpsUrl(draft.estimatePageUrl) || normalizeHttpsUrl(fallbackEstimateLink) || ''
      );
      setSalesRep(draft.salesRep || '');
      const anyEstimateMentionsMassSave = draft.estimates.some((e) =>
        /\bmass\s*-?\s*save\b/i.test(e.title || '')
      );
      const hasMs = Boolean(
        anyEstimateMentionsMassSave ||
          draft.hasMassSaveRebate ||
          (draft.massSaveRebateAmount && draft.massSaveRebateAmount > 0)
      );
      setHasMassSaveRebate(hasMs);
      setMassSaveRebateAmountInput(
        !anyEstimateMentionsMassSave &&
          typeof draft.massSaveRebateAmount === 'number' &&
          draft.massSaveRebateAmount > 0
          ? String(draft.massSaveRebateAmount)
          : ''
      );
      setNotes(draft.notes || '');
      setEstimates(
        draft.estimates.length > 0
          ? draft.estimates.map((e) => makeReviewEstimateRow(e))
          : [makeReviewEstimateRow()]
      );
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
      source: SalesLeadImportDraft['source'];
    }) => {
      setParseError('');
      const trimmedText = opts.text.trim();
      const rawUrl = opts.url.trim();
      const safeUrl = normalizeHttpsUrl(rawUrl);

      if (rawUrl && !safeUrl) {
        setParseError('Estimate page link must be a valid https:// URL.');
        return;
      }

      if (!trimmedText && !opts.file && safeUrl) {
        loadDraftIntoReview(
          {
            id: `link_${Date.now()}`,
            source: 'paste',
            receivedAt: new Date().toISOString(),
            customerName: '',
            createdDate: toDateString(new Date()),
            notes: '',
            address: '',
            customerPhone: '',
            estimatePageUrl: safeUrl,
            salesRep: '',
            estimates: [],
          },
          true
        );
        return;
      }

      if (!trimmedText && !opts.file) {
        setParseError(
          'Paste text from ServiceTitan, paste a screenshot (Ctrl+V), or upload an estimate PDF/image first.'
        );
        return;
      }

      const detectedPageUrl = safeUrl || extractBestEstimatePageUrl(trimmedText);

      // 0ms fast path for structured labeled text
      if (!opts.file && trimmedText) {
        const localDraft = tryParseStructuredLeadText(trimmedText, detectedPageUrl);
        if (localDraft) {
          loadDraftIntoReview(localDraft, true);
          return;
        }
      }

      setParsing(true);
      try {
        const token = await getIdToken();
        const res = await fetch('/api/servicetitan/parse-lead', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            source: opts.source,
            rawText: trimmedText,
            estimatePageUrl: detectedPageUrl,
            fileBase64: opts.file ? opts.file.base64 : undefined,
            fileMimeType: opts.file ? opts.file.mimeType : undefined,
          }),
        });

        const payload = (await res.json().catch(() => ({}))) as {
          draft?: SalesLeadImportDraft;
          error?: string | { message?: string };
        };
        if (!res.ok || !payload.draft) {
          const msg =
            typeof payload.error === 'string'
              ? payload.error
              : payload.error?.message || 'Could not extract lead details.';
          throw new Error(msg);
        }
        loadDraftIntoReview(payload.draft, false);
      } catch (err) {
        setParseError(
          err instanceof Error ? err.message : 'Unable to extract sales lead details right now.'
        );
      } finally {
        setParsing(false);
      }
    },
    [getIdToken, loadDraftIntoReview]
  );

  const processBinaryFile = useCallback(
    (file: File | null, opts?: { fromClipboard?: boolean; autoExtract?: boolean }) => {
      setParseError('');
      if (!file) return;

      if (file.size > MAX_FILE_BYTES) {
        setParseError('File is too large. Please use a PDF or screenshot under 6 MB.');
        return;
      }

      const lower = file.name.toLowerCase();
      const allowedMimes = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];
      const isSupported =
        allowedMimes.includes(file.type) ||
        lower.endsWith('.pdf') ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp');

      if (!isSupported) {
        setParseError('Supported files: PDF or PNG/JPG/WEBP screenshots.');
        return;
      }

      let mimeType = file.type;
      if (!mimeType) {
        if (lower.endsWith('.pdf')) mimeType = 'application/pdf';
        else if (lower.endsWith('.png')) mimeType = 'image/png';
        else if (lower.endsWith('.webp')) mimeType = 'image/webp';
        else mimeType = 'image/jpeg';
      }

      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = dataUrl.indexOf(',');
        const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
        const isImage = mimeType.startsWith('image/');
        const nextFile: AttachedBinaryFile = {
          name: file.name || (opts?.fromClipboard ? 'pasted-screenshot.png' : 'lead-upload'),
          sizeBytes: file.size,
          base64,
          mimeType,
          previewDataUrl: isImage ? dataUrl : undefined,
          fromClipboard: opts?.fromClipboard,
        };
        setAttachedFile(nextFile);

        if (opts?.autoExtract) {
          void runExtraction({
            text: rawText,
            url: pageUrlInput,
            file: nextFile,
            source: opts.fromClipboard ? 'screenshot' : 'file',
          });
        }
      };
      reader.readAsDataURL(file);
    },
    [pageUrlInput, rawText, runExtraction]
  );

  // Capture Ctrl+V screenshots anywhere while modal is on the capture step
  useEffect(() => {
    if (!open || step !== 'capture') return;
    const handlePaste = (event: ClipboardEvent) => {
      if (parsing) return;
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;

      const items = Array.from(clipboardData.items || []);
      const imageItem = items.find((item) => item.type.startsWith('image/'));
      if (imageItem) {
        const imageFile = imageItem.getAsFile();
        if (imageFile) {
          event.preventDefault();
          processBinaryFile(imageFile, { fromClipboard: true, autoExtract: true });
        }
      }
    };
    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [open, step, parsing, processBinaryFile]);

  if (!open) return null;

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const html = e.clipboardData.getData('text/html');
    const plain = e.clipboardData.getData('text/plain');

    if (
      html &&
      /<a\s+[^>]*href\s*=\s*["'](?:https?:\/\/|\/?#\/(?:Customer|Job|Location|Project|Opportunity|Estimate))/i.test(
        html
      )
    ) {
      const enriched = extractTextWithLinksFromHtml(html);
      if (enriched) {
        e.preventDefault();
        setRawText((prev) => (prev.trim() ? `${prev.trim()}\n\n${enriched}` : enriched));
        if (!pageUrlInput.trim()) {
          const detected = extractBestEstimatePageUrl(enriched);
          if (detected) setPageUrlInput(detected);
        }
        return;
      }
    }

    if (plain && !pageUrlInput.trim()) {
      const detected = extractBestEstimatePageUrl(plain);
      if (detected) setPageUrlInput(detected);
    }
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(GEMINI_LEAD_PROMPT);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 2500);
    } catch {
      // Ignore clipboard restriction
    }
  };

  const handleSaveSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviewError('');

    if (!customerName.trim()) {
      setReviewError('Customer name is required.');
      return;
    }

    const rawPageUrl = estimatePageUrl.trim();
    const safePageUrl = normalizeHttpsUrl(rawPageUrl);
    if (rawPageUrl && !safePageUrl) {
      setReviewError('Estimate page link must be a valid https:// URL.');
      return;
    }

    const cleanEstimates: SalesLeadEstimate[] = [];
    for (let i = 0; i < estimates.length; i += 1) {
      const row = estimates[i];
      const title = row.title.trim();
      const rawUrl = row.serviceTitanUrl.trim();
      const amtNum = row.amountInput.trim()
        ? Number(row.amountInput.replace(/[^0-9.]/g, ''))
        : 0;
      const safeAmt =
        Number.isFinite(amtNum) && amtNum >= 0
          ? Math.min(10000000, Math.round(amtNum * 100) / 100)
          : 0;
      if (!title && safeAmt === 0 && !rawUrl && !row.estimateNumber.trim()) continue;

      const normUrl = normalizeHttpsUrl(rawUrl);
      if (rawUrl && !normUrl) {
        setReviewError(
          `Estimate "${title || `#${i + 1}`}" link must be a valid https:// URL.`
        );
        return;
      }

      const estNum =
        row.estimateNumber.trim().replace(/^#+/, '').slice(0, VALIDATION_LIMITS.estimateNumberMax) ||
        extractEstimateNumberFromUrl(normUrl);

      const estObj: SalesLeadEstimate = {
        id: row.id,
        title: (title || (estNum ? `Estimate #${estNum}` : `Estimate ${i + 1}`)).slice(
          0,
          VALIDATION_LIMITS.estimateTitleMax
        ),
        amount: safeAmt,
        serviceTitanUrl: normUrl,
      };
      if (estNum) estObj.estimateNumber = estNum;
      cleanEstimates.push(estObj);
    }

    setSaving(true);
    try {
      const parsedMassSave = massSaveRebateAmountInput.trim()
        ? Number(massSaveRebateAmountInput.replace(/[^0-9.]/g, ''))
        : 0;
      const safeMassSaveAmount =
        hasMassSaveRebate && Number.isFinite(parsedMassSave) && parsedMassSave > 0
          ? Math.min(1000000, Math.round(parsedMassSave * 100) / 100)
          : 0;

      await onSaveLead({
        customerName: customerName.trim(),
        createdDate: createdDate.trim() || toDateString(new Date()),
        notes: notes.trim(),
        address: address.trim(),
        lat,
        lng,
        customerPhone: customerPhone.trim(),
        estimatePageUrl: safePageUrl,
        estimates: cleanEstimates,
        status: 'open',
        leadTag: cleanEstimates.length === 0 ? 'no_estimate' : 'no_reply',
        salesRep: salesRep.trim(),
        hasMassSaveRebate,
        massSaveRebateAmount: safeMassSaveAmount,
      });
      onClose();
    } catch (err) {
      setReviewError(err instanceof Error ? err.message : 'Unable to save sales lead.');
    } finally {
      setSaving(false);
    }
  };

  const legacyRep =
    salesRep.trim() && !(SOLD_BY_OPTIONS as readonly string[]).includes(salesRep.trim())
      ? salesRep.trim()
      : '';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/55"
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-lead-modal-title"
      onClick={onClose}
    >
      <div
        className="bg-white border border-blue-200 rounded-lg shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 bg-blue-50/80 border-b border-blue-200 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles className="w-4 h-4 text-blue-700 shrink-0" />
            <h2
              id="import-lead-modal-title"
              className="text-sm font-bold text-blue-950 truncate"
            >
              {step === 'capture'
                ? 'Import Sales Lead & Unsold Estimates'
                : 'Quick Review — Confirm Imported Lead'}
            </h2>
            {step === 'review' && (
              <span className="text-[11px] font-mono text-blue-800 shrink-0">
                · {parsedLocally ? 'Instant Parse' : 'AI Extracted'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close import modal"
            className="p-1.5 text-slate-500 hover:text-slate-900 hover:bg-blue-100/70 rounded-md cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Step 1: Capture */}
        {step === 'capture' ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const source: SalesLeadImportDraft['source'] = attachedFile
                ? attachedFile.fromClipboard
                  ? 'screenshot'
                  : 'file'
                : 'paste';
              void runExtraction({
                text: rawText,
                url: pageUrlInput,
                file: attachedFile,
                source,
              });
            }}
            className="flex-1 flex flex-col min-h-0"
          >
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {parseError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{parseError}</span>
                </div>
              )}

              {/* Estimate Page Link Input */}
              <div>
                <label
                  htmlFor="import-lead-url"
                  className="text-xs font-semibold text-slate-700 mb-1 flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5 text-slate-500" />
                  <span>ServiceTitan Estimate Page Link (Optional)</span>
                </label>
                <input
                  id="import-lead-url"
                  type="url"
                  maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                  value={pageUrlInput}
                  onChange={(e) => setPageUrlInput(e.target.value)}
                  placeholder="https://go.servicetitan.com/#/Customer/... or Estimates page URL"
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {/* Paste ServiceTitan Content or Gemini Summary */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                  <label
                    htmlFor="import-lead-text"
                    className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
                  >
                    <Clipboard className="w-3.5 h-3.5 text-slate-500" />
                    <span>Paste from ServiceTitan (preserves estimate links) or Gemini Summary</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded transition-colors cursor-pointer"
                  >
                    {copiedPrompt ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-700" />
                        <span>Copied Prompt</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy Gemini Prompt</span>
                      </>
                    )}
                  </button>
                </div>
                <textarea
                  id="import-lead-text"
                  rows={6}
                  value={rawText}
                  onPaste={handleTextareaPaste}
                  onChange={(e) => setRawText(e.target.value)}
                  placeholder="Copy & paste directly from a ServiceTitan customer/estimates page (Ctrl+A / Ctrl+C) — any clickable ServiceTitan estimate links in your selection are captured automatically — or paste a summary with Customer Name, Address, Phone, and Estimates..."
                  className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>

              {/* Screenshot Paste / File Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragActive(true);
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragActive(false);
                  const file = e.dataTransfer.files?.[0] || null;
                  processBinaryFile(file, { autoExtract: false });
                }}
                className={`p-4 rounded-md border-2 border-dashed transition-colors ${
                  dragActive
                    ? 'border-blue-500 bg-blue-50/70'
                    : 'border-slate-300 bg-slate-50/60'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/pdf,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0] || null;
                    processBinaryFile(file, { autoExtract: false });
                    e.target.value = '';
                  }}
                />
                {attachedFile ? (
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {attachedFile.previewDataUrl ? (
                        <img
                          src={attachedFile.previewDataUrl}
                          alt="Attached estimate screenshot"
                          className="w-12 h-12 rounded object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 truncate">
                          {attachedFile.name}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {(attachedFile.sizeBytes / 1024).toFixed(0)} KB · Ready to extract
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAttachedFile(null)}
                      className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 text-xs text-slate-600">
                      <ImageIcon className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>
                        Press <strong className="font-mono text-slate-800">Ctrl+V</strong> to paste
                        a ServiceTitan screenshot, or drop a PDF / image here.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Choose File</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() =>
                  loadDraftIntoReview(
                    {
                      id: `manual_${Date.now()}`,
                      source: 'paste',
                      receivedAt: new Date().toISOString(),
                      customerName: '',
                      createdDate: toDateString(new Date()),
                      notes: rawText.trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
                      address: '',
                      customerPhone: '',
                      estimatePageUrl:
                        normalizeHttpsUrl(pageUrlInput) || extractBestEstimatePageUrl(rawText),
                      salesRep: '',
                      estimates: [],
                    },
                    true
                  )
                }
                className="text-xs font-semibold text-slate-600 hover:text-blue-700 cursor-pointer"
              >
                Fill Out Manually Instead
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={parsing}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  {parsing ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Extracting Lead...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Extract Lead &amp; Estimates</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        ) : (
          /* Step 2: Quick Review */
          <form onSubmit={handleSaveSubmit} className="flex-1 flex flex-col min-h-0">
            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              {reviewError && (
                <div
                  role="alert"
                  className="p-3 bg-red-50 border border-red-200 rounded-md flex items-start gap-2 text-xs text-red-700"
                >
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{reviewError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-5">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Person&apos;s Name
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={VALIDATION_LIMITS.nameMax}
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Customer full name"
                    className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Phone Number
                  </label>
                  <input
                    type="tel"
                    maxLength={VALIDATION_LIMITS.phoneMax}
                    value={customerPhone}
                    onChange={(e) => setCustomerPhone(e.target.value)}
                    placeholder="(508) 555-0199"
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Created On
                  </label>
                  <input
                    type="date"
                    required
                    value={createdDate}
                    onChange={(e) => setCreatedDate(e.target.value)}
                    className="w-full px-2.5 py-2 text-sm font-mono tabular-nums border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
                    <MapPin className="w-3.5 h-3.5 text-slate-500" />
                    <span>Address</span>
                  </label>
                  {verifyingAddress && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-blue-700">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      Verifying...
                    </span>
                  )}
                </div>
                <AddressAutocompleteInput
                  id="import-review-address"
                  value={address}
                  hasCoordinates={lat !== 0 || lng !== 0}
                  placeholder="Street address, town, MA..."
                  onChangeText={(nextText) => {
                    setAddress(nextText);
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

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-8">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Estimate Page Link (ServiceTitan)
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="url"
                      maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                      value={estimatePageUrl}
                      onChange={(e) => setEstimatePageUrl(e.target.value)}
                      placeholder="https://go.servicetitan.com/..."
                      className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                    />
                    {normalizeHttpsUrl(estimatePageUrl) && (
                      <a
                        href={normalizeHttpsUrl(estimatePageUrl)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Open Estimate Page"
                        className="p-2 text-blue-700 hover:bg-blue-50 border border-slate-300 rounded-md shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                </div>
                <div className="sm:col-span-4">
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    Sales Rep (Optional)
                  </label>
                  <select
                    value={salesRep}
                    onChange={(e) => setSalesRep(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                  >
                    <option value="">Unassigned</option>
                    {SOLD_BY_OPTIONS.map((rep) => (
                      <option key={rep} value={rep}>
                        {rep}
                      </option>
                    ))}
                    {legacyRep && <option value={legacyRep}>{legacyRep}</option>}
                  </select>
                </div>
              </div>

              {/* Extracted Estimates */}
              <div className="pt-3 border-t border-slate-200 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-blue-950">
                    Estimates ({estimates.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() =>
                      estimates.length < VALIDATION_LIMITS.maxLeadEstimates &&
                      setEstimates((prev) => [...prev, makeReviewEstimateRow()])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-blue-700 bg-blue-50 hover:bg-blue-100 border border-blue-200 rounded cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Estimate</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {estimates.map((est, idx) => (
                    <div
                      key={est.id}
                      className="p-2.5 bg-slate-50 border border-slate-200 rounded-md grid grid-cols-1 sm:grid-cols-12 gap-2 items-end"
                    >
                      <div className="sm:col-span-5">
                        <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                          Estimate #{idx + 1} Title
                        </label>
                        <input
                          type="text"
                          maxLength={VALIDATION_LIMITS.estimateTitleMax}
                          value={est.title}
                          onChange={(e) =>
                            setEstimates((prev) =>
                              prev.map((r) =>
                                r.id === est.id ? { ...r, title: e.target.value } : r
                              )
                            )
                          }
                          placeholder="Estimate title"
                          className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                          Amount ($)
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="0.01"
                          value={est.amountInput}
                          onChange={(e) =>
                            setEstimates((prev) =>
                              prev.map((r) =>
                                r.id === est.id ? { ...r, amountInput: e.target.value } : r
                              )
                            )
                          }
                          placeholder="0"
                          className="w-full px-2 py-1.5 text-xs font-mono tabular-nums bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div className="sm:col-span-4">
                        <label className="block text-[10px] font-medium text-slate-500 mb-0.5">
                          ServiceTitan Link
                        </label>
                        <input
                          type="url"
                          maxLength={VALIDATION_LIMITS.serviceTitanUrlMax}
                          value={est.serviceTitanUrl}
                          onChange={(e) =>
                            setEstimates((prev) =>
                              prev.map((r) =>
                                r.id === est.id
                                  ? { ...r, serviceTitanUrl: e.target.value }
                                  : r
                              )
                            )
                          }
                          placeholder="https://go.servicetitan.com/..."
                          className="w-full px-2 py-1.5 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                        />
                      </div>
                      <div className="sm:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            setEstimates((prev) => prev.filter((r) => r.id !== est.id))
                          }
                          aria-label="Remove estimate"
                          className="p-1.5 text-slate-400 hover:text-red-700 hover:bg-red-50 rounded cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Mass Save Discount / Rebate */}
              <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-md flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Leaf className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span className="text-xs font-semibold text-emerald-950">
                    Mass Save Discount / Rebate?
                  </span>
                  <div className="inline-flex items-center rounded border border-emerald-300 bg-white overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setHasMassSaveRebate(true)}
                      className={`px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                        hasMassSaveRebate
                          ? 'bg-emerald-700 text-white'
                          : 'text-slate-700 hover:bg-emerald-50'
                      }`}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setHasMassSaveRebate(false);
                        setMassSaveRebateAmountInput('');
                      }}
                      className={`px-2.5 py-1 text-xs font-semibold border-l border-emerald-300 cursor-pointer ${
                        !hasMassSaveRebate
                          ? 'bg-slate-700 text-white'
                          : 'text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      No
                    </button>
                  </div>
                </div>
                {hasMassSaveRebate && (
                  <div className="flex items-center gap-1.5">
                    <label
                      htmlFor="import-mass-save-amount"
                      className="text-xs font-medium text-emerald-900 whitespace-nowrap"
                    >
                      Rebate ($):
                    </label>
                    <input
                      id="import-mass-save-amount"
                      type="number"
                      min={0}
                      max={1000000}
                      step="0.01"
                      value={massSaveRebateAmountInput}
                      onChange={(e) => setMassSaveRebateAmountInput(e.target.value)}
                      placeholder="e.g. 10000"
                      className="w-28 px-2.5 py-1 text-xs font-mono tabular-nums bg-white border border-emerald-300 rounded focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                    />
                  </div>
                )}
              </div>

              {/* Notes */}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Notes
                </label>
                <textarea
                  rows={2}
                  maxLength={VALIDATION_LIMITS.leadNotesMax}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Initial lead notes or follow-up details..."
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600"
                />
              </div>
            </div>

            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setStep('capture')}
                className="text-xs font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                ← Back to Import
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md cursor-pointer disabled:opacity-50"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Save to Sales CRM</span>
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
