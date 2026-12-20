import { PlumbingLeadImportDraft, VALIDATION_LIMITS } from '../types/hvac';
import {
  extractBestEstimatePageUrl,
  extractUrlsFromText,
  normalizeHttpsUrl,
} from './leadParser';

const SERVICETITAN_LINK_LABELS = new Set([
  'servicetitan link',
  'servicetitan url',
  'servicetitan page',
  'servicetitan page link',
  'servicetitan page url',
  'servicetitan customer link',
  'servicetitan customer url',
  'podium link',
  'podium url',
  'podium page',
  'podium page link',
  'podium page url',
  'podium customer link',
  'podium customer url',
  'customer link',
  'customer url',
  'customer page',
  'customer page link',
  'customer page url',
  'person link',
  'profile link',
  'job link',
  'job url',
  'page link',
  'page url',
  'link',
  'url',
]);

function normalizeLabelLine(rawLine: string): string {
  return rawLine
    .replace(/^[-*•\u2022>\s]+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .trim();
}

function extractFirstUrlFromValue(raw: string): string {
  if (!raw) return '';
  const mdMatch = raw.match(
    /\[[^\]]*\]\((https?:\/\/[^\s)<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s)<>"]+)\)/i
  );
  if (mdMatch) {
    const safe = normalizeHttpsUrl(mdMatch[1]);
    if (safe) return safe;
  }
  const urlMatch = raw.match(
    /(?:https?:\/\/[^\s\])<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s\])<>"]+)/i
  );
  if (urlMatch) {
    const safe = normalizeHttpsUrl(urlMatch[0]);
    if (safe) return safe;
  }
  return normalizeHttpsUrl(raw);
}

function parseDateValue(raw: string): string {
  const val = raw.trim();
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function extractEmailFromText(raw: string): string {
  const match = raw.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0].trim().slice(0, VALIDATION_LIMITS.emailMax) : '';
}

function extractPhoneFromText(raw: string): string {
  const match = raw.match(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/);
  return match ? match[0].trim().slice(0, VALIDATION_LIMITS.phoneMax) : '';
}

/**
 * Picks the best Podium customer/page URL from pasted text,
 * prioritizing customer/location/job pages over individual estimates.
 */
export function extractBestPlumbingServiceTitanUrl(
  rawText: string,
  explicitUrl?: string
): string {
  const safeExplicit = normalizeHttpsUrl(explicitUrl);
  if (safeExplicit) return safeExplicit;

  const allUrls = extractUrlsFromText(rawText);
  const stUrls = allUrls.filter((u) => /(?:servicetitan|podium)\.com/i.test(u));
  if (stUrls.length > 0) {
    const customerUrl = stUrls.find((u) => /\/Customer\/\d+/i.test(u));
    if (customerUrl) return customerUrl;
    const locationOrJobUrl = stUrls.find((u) => /\/(Location|Job|Project)\b/i.test(u));
    if (locationOrJobUrl) return locationOrJobUrl;
    return stUrls[0];
  }

  return extractBestEstimatePageUrl(rawText);
}

/**
 * Instant 0ms local parser for structured labeled plumbing text (such as output from
 * the Copy Gemini Prompt template or structured Podium copies).
 * Returns null if unstructured so the caller falls back to the Gemini AI server endpoint.
 */
export function tryParseStructuredPlumbingText(
  rawText: string,
  explicitServiceTitanUrl?: string
): PlumbingLeadImportDraft | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return null;

  let customerName = '';
  let customerEmail = '';
  let customerPhone = '';
  let address = '';
  let serviceTitanUrl = normalizeHttpsUrl(explicitServiceTitanUrl);
  let createdDate = '';
  let neededByDate = '';
  const jobSummaryLines: string[] = [];
  const notesLines: string[] = [];
  let matchedFields = 0;
  let section: 'none' | 'job_summary' | 'notes' | 'servicetitan_url' = 'none';

  for (const rawLine of lines) {
    const cleanedLine = normalizeLabelLine(rawLine);
    const labelMatch = cleanedLine.match(/^([A-Za-z][A-Za-z0-9\s/#()-]{1,40}):\s*(.*)$/);

    if (labelMatch) {
      const label = labelMatch[1].replace(/\*/g, '').trim().toLowerCase();
      const val = labelMatch[2].replace(/^\*\*|\*\*$/g, '').trim();

      if (
        label === 'customer name' ||
        label === 'name' ||
        label === 'person' ||
        label === 'lead name' ||
        label === 'customer' ||
        label === 'client'
      ) {
        customerName = val.slice(0, VALIDATION_LIMITS.nameMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (
        label === 'email' ||
        label === 'email address' ||
        label === 'customer email' ||
        label === 'e-mail'
      ) {
        customerEmail = (extractEmailFromText(val) || val).slice(0, VALIDATION_LIMITS.emailMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (
        label === 'address' ||
        label === 'street address' ||
        label === 'service address' ||
        label === 'service location' ||
        label === 'location'
      ) {
        address = val.slice(0, VALIDATION_LIMITS.addressMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (
        label === 'phone' ||
        label === 'telephone' ||
        label === 'telephone number' ||
        label === 'phone number' ||
        label === 'customer phone' ||
        label === 'mobile' ||
        label === 'cell'
      ) {
        customerPhone = val.slice(0, VALIDATION_LIMITS.phoneMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (SERVICETITAN_LINK_LABELS.has(label)) {
        const safe = extractFirstUrlFromValue(val);
        if (safe && !serviceTitanUrl) {
          serviceTitanUrl = safe;
          section = 'none';
        } else {
          section = 'servicetitan_url';
        }
        matchedFields += 1;
        continue;
      }

      if (
        label === 'job summary' ||
        label === 'summary' ||
        label === 'work summary' ||
        label === 'job description' ||
        label === 'description' ||
        label === 'scope' ||
        label === 'scope of work' ||
        label === 'issue' ||
        label === 'problem'
      ) {
        matchedFields += 1;
        section = 'job_summary';
        if (val) jobSummaryLines.push(val);
        continue;
      }

      if (
        label === 'need by' ||
        label === 'needed by' ||
        label === 'need job by' ||
        label === 'needed by date' ||
        label === 'need by date' ||
        label === 'due date' ||
        label === 'target date' ||
        label === 'deadline'
      ) {
        neededByDate = parseDateValue(val);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (
        label === 'date added' ||
        label === 'created' ||
        label === 'created on' ||
        label === 'created date' ||
        label === 'date created' ||
        label === 'date'
      ) {
        createdDate = parseDateValue(val);
        matchedFields += 1;
        section = 'none';
        continue;
      }

      if (
        label === 'notes' ||
        label === 'plumbing notes' ||
        label === 'office notes' ||
        label === 'follow-up notes' ||
        label === 'additional notes'
      ) {
        matchedFields += 1;
        section = 'notes';
        if (val) notesLines.push(val);
        continue;
      }
    }

    if (section === 'servicetitan_url') {
      const safe = extractFirstUrlFromValue(rawLine);
      if (safe && !serviceTitanUrl) {
        serviceTitanUrl = safe;
      }
      section = 'none';
    } else if (section === 'job_summary') {
      jobSummaryLines.push(cleanedLine);
    } else if (section === 'notes') {
      notesLines.push(cleanedLine);
    }
  }

  if (matchedFields < 2 || !customerName) return null;

  if (!serviceTitanUrl) {
    serviceTitanUrl = extractBestPlumbingServiceTitanUrl(rawText);
  }
  if (!customerEmail) {
    customerEmail = extractEmailFromText(rawText);
  }
  if (!customerPhone) {
    customerPhone = extractPhoneFromText(rawText);
  }

  return {
    id: `plumb_local_${Date.now().toString(36)}`,
    source: 'paste',
    receivedAt: new Date().toISOString(),
    customerName,
    customerEmail,
    customerPhone,
    address,
    serviceTitanUrl,
    jobSummary: jobSummaryLines.join('\n').trim().slice(0, VALIDATION_LIMITS.jobSummaryMax),
    createdDate,
    neededByDate,
    notes: notesLines.join('\n').trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
  };
}
