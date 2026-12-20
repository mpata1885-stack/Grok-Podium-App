import {
  SOLD_BY_OPTIONS,
  SalesLeadEstimate,
  SalesLeadImportDraft,
  VALIDATION_LIMITS,
} from '../types/hvac';
import { extractMassSaveAmountFromText } from './massSave';

export function normalizeHttpsUrl(raw: string | undefined): string {
  let trimmed = (raw || '').trim();
  if (!trimmed) return '';

  // Strip surrounding angle brackets, markdown link punctuation, or quotes
  trimmed = trimmed
    .replace(/^[<(["'`]+/, '')
    .replace(/[>)\]"'`,.;*]+$/, '')
    .trim();
  if (!trimmed) return '';

  // Upgrade http:// to https://
  if (/^http:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed.slice('http://'.length)}`;
  } else if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, VALIDATION_LIMITS.serviceTitanUrlMax);
  } catch {
    return '';
  }
}

export function isValidHttpsUrl(raw: string | undefined): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  try {
    return new URL(trimmed).protocol === 'https:';
  } catch {
    return false;
  }
}

export function extractEstimateNumberFromUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return '';
  const match =
    trimmed.match(/\/Estimate\/(\d{3,15})/i) ||
    trimmed.match(/\/estimates?\/(\d{3,15})/i) ||
    trimmed.match(/[?&]estimateId=(\d{3,15})/i);
  return match ? match[1] : '';
}

const ESTIMATE_PAGE_LINK_LABELS = new Set([
  'estimate page link',
  'estimate page url',
  'estimate link',
  'estimate url',
  'servicetitan link',
  'servicetitan url',
  'servicetitan estimate link',
  'servicetitan estimate url',
  'servicetitan page link',
  'servicetitan page url',
  'servicetitan estimate page link',
  'servicetitan estimate page url',
  'podium link',
  'podium url',
  'podium estimate link',
  'podium estimate url',
  'podium page link',
  'podium page url',
  'podium estimate page link',
  'podium estimate page url',
  'podium customer link',
  'podium customer url',
  'customer link',
  'customer url',
  'customer page link',
  'customer page url',
  'job link',
  'job url',
  'proposal link',
  'proposal url',
  'page link',
  'page url',
  'link',
  'url',
]);

function extractFirstUrlFromValue(raw: string): string {
  if (!raw) return '';
  // Prefer markdown link target: [text](url)
  const mdMatch = raw.match(/\[[^\]]*\]\((https?:\/\/[^\s)<>"]+|(?:go|app)\.(?:servicetitan|podium)\.com\/[^\s)<>"]+)\)/i);
  if (mdMatch) {
    const safe = normalizeHttpsUrl(mdMatch[1]);
    if (safe) return safe;
  }
  // Match full http(s):// URL or bare Podium domain URL
  const urlMatch = raw.match(
    /(?:https?:\/\/[^\s\])<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s\])<>"]+)/i
  );
  if (urlMatch) {
    const safe = normalizeHttpsUrl(urlMatch[0]);
    if (safe) return safe;
  }
  return normalizeHttpsUrl(raw);
}

export function extractUrlsFromText(text: string): string[] {
  if (!text) return [];
  const matches =
    text.match(
      /(?:https?:\/\/[^\s\])<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s\])<>"]+)/gi
    ) || [];
  const seen = new Set<string>();
  const results: string[] = [];
  for (const m of matches) {
    const safe = normalizeHttpsUrl(m);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      results.push(safe);
    }
  }
  return results;
}

function normalizeLabelLine(rawLine: string): string {
  return rawLine
    .replace(/^[-*•\u2022>\s]+/, '')
    .replace(/^\d+[.)]\s+/, '')
    .replace(/\*\*/g, '')
    .replace(/__/g, '')
    .trim();
}

/**
 * Finds the best Podium Estimate Page URL from pasted text (labeled lines,
 * next-line values, Podium page links, or fallback estimate links).
 */
export function extractBestEstimatePageUrl(
  rawText: string,
  fallbackEstimateUrls: string[] = []
): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Check explicit labeled lines (same line or immediately following line)
  for (let i = 0; i < lines.length; i += 1) {
    const cleaned = normalizeLabelLine(lines[i]);
    const labelMatch = cleaned.match(/^([A-Za-z][A-Za-z0-9\s/#()-]{1,40}):\s*(.*)$/);
    if (!labelMatch) continue;
    const label = labelMatch[1].trim().toLowerCase();
    if (!ESTIMATE_PAGE_LINK_LABELS.has(label)) continue;

    const val = labelMatch[2].trim();
    const direct = extractFirstUrlFromValue(val);
    if (direct) return direct;

    // URL may have wrapped onto the next line (common in HTML / Gemini pastes)
    if (i + 1 < lines.length) {
      const nextLineUrl = extractFirstUrlFromValue(lines[i + 1]);
      if (nextLineUrl) return nextLineUrl;
    }
  }

  // 2. Look for Podium URLs anywhere in the pasted text
  const allUrls = extractUrlsFromText(rawText);
  const stUrls = allUrls.filter((u) => /(?:servicetitan|podium)\.com/i.test(u));
  if (stUrls.length > 0) {
    const pageLevel = stUrls.find(
      (u) =>
        /\/(Customer|Job|Location|Project|Opportunity|Estimates)\b/i.test(u) &&
        !/\/Estimate\/\d+/i.test(u)
    );
    if (pageLevel) return pageLevel;
    return stUrls[0];
  }

  // 3. Fallback to first valid estimate URL if provided
  for (const estUrl of fallbackEstimateUrls) {
    const safe = normalizeHttpsUrl(estUrl);
    if (safe) return safe;
  }

  // 4. Fallback to any standalone https:// URL line in the paste
  for (const line of lines) {
    const cleaned = normalizeLabelLine(line);
    if (/^https?:\/\/\S+$/i.test(cleaned)) {
      const safe = normalizeHttpsUrl(cleaned);
      if (safe) return safe;
    }
  }

  return '';
}

function normalizeServiceTitanHref(rawHref: string): string {
  const trimmed = (rawHref || '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    return normalizeHttpsUrl(trimmed);
  }
  if (/^\/?#\/(Customer|Job|Location|Project|Opportunity|Estimate|Estimates)\b/i.test(trimmed)) {
    const hashPart = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
    return normalizeHttpsUrl(`https://go.servicetitan.com${hashPart}`);
  }
  return normalizeHttpsUrl(trimmed);
}

/**
 * Converts pasted HTML (e.g. copied directly from Podium estimates table or Gemini)
 * into plain text while preserving every https:// (and Podium hash) anchor href
 * inline as [https://...] so AI & local parsers recover links automatically.
 */
export function extractTextWithLinksFromHtml(html: string): string {
  if (!html || !html.trim()) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());

    doc.querySelectorAll('a[href]').forEach((anchor) => {
      const href = anchor.getAttribute('href') || '';
      const safe = normalizeServiceTitanHref(href);
      if (safe) {
        const label = (anchor.textContent || '').trim();
        const labelAsUrl = normalizeHttpsUrl(label);
        if (!label || (labelAsUrl && labelAsUrl === safe)) {
          anchor.textContent = safe;
        } else {
          anchor.textContent = `${label} [${safe}]`;
        }
      }
    });

    const lines: string[] = [];
    const walk = (node: Node) => {
      if (node.nodeType === Node.TEXT_NODE) {
        const t = node.textContent || '';
        if (t) lines.push(t);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node as HTMLElement;
      const tag = el.tagName.toLowerCase();
      const isBlock =
        tag === 'div' ||
        tag === 'p' ||
        tag === 'tr' ||
        tag === 'li' ||
        tag === 'br' ||
        tag === 'section' ||
        tag === 'article' ||
        /^h[1-6]$/.test(tag);

      if (tag === 'td' || tag === 'th') {
        lines.push(' | ');
      }
      if (isBlock) lines.push('\n');
      el.childNodes.forEach(walk);
      if (isBlock) lines.push('\n');
    };

    if (doc.body) walk(doc.body);
    return lines
      .join('')
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } catch {
    return '';
  }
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

function parseAmountValue(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(10000000, Math.round(num * 100) / 100);
}

function normalizeSalesRep(raw: string): string {
  const cleaned = raw.trim().slice(0, VALIDATION_LIMITS.soldByMax);
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  for (const rep of SOLD_BY_OPTIONS) {
    const repLower = rep.toLowerCase();
    if (
      lower === repLower ||
      lower.startsWith(`${repLower} `) ||
      lower.startsWith(`${repLower}.`) ||
      lower.includes(`(${repLower})`)
    ) {
      return rep;
    }
  }
  return cleaned;
}

function parseEstimateLine(line: string, idx: number): SalesLeadEstimate | null {
  let working = line.replace(/^[-*•\d.)\s]+/, '').trim();
  if (!working) return null;

  // Extract markdown link [label](url) first if present
  let serviceTitanUrl = '';
  const mdLinkMatch = working.match(
    /\[([^\]]*)\]\((https?:\/\/[^\s)<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s)<>"]+)\)/i
  );
  if (mdLinkMatch) {
    serviceTitanUrl = normalizeHttpsUrl(mdLinkMatch[2]);
    working = working.replace(mdLinkMatch[0], mdLinkMatch[1] || ' ').trim();
  } else {
    // Extract any http(s):// or bare servicetitan.com URL (either inside [...] or standalone)
    const urlMatch = working.match(
      /\[?(https?:\/\/[^\s\])<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s\])<>"]+)\]?/i
    );
    if (urlMatch) {
      serviceTitanUrl = normalizeHttpsUrl(urlMatch[1]);
      working = working.replace(urlMatch[0], ' ').trim();
    }
  }

  // Extract dollar amount like $14,250.00 or $9,800
  let amount = 0;
  const amountMatch = working.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/);
  if (amountMatch) {
    amount = parseAmountValue(amountMatch[1]);
    working = working.replace(amountMatch[0], ' ').trim();
  }

  // Extract estimate number if written as #48219 or Est #48219
  let estimateNumber = extractEstimateNumberFromUrl(serviceTitanUrl);
  const estNumMatch = working.match(/(?:est(?:imate)?\s*#?\s*|#)(\d{3,15})\b/i);
  if (estNumMatch && !estimateNumber) {
    estimateNumber = estNumMatch[1];
  }

  const title = working
    .replace(/\*\*/g, '')
    .replace(/^[|\-–—:,/;\s]+|[|\-–—:,/;\s]+$/g, '')
    .replace(/\s*\|\s*/g, ' — ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, VALIDATION_LIMITS.estimateTitleMax);

  if (!title && amount === 0 && !serviceTitanUrl && !estimateNumber) return null;

  const est: SalesLeadEstimate = {
    id: `est_loc_${Date.now().toString(36)}_${idx}`,
    title: title || (estimateNumber ? `Estimate #${estimateNumber}` : `Estimate ${idx + 1}`),
    amount,
    serviceTitanUrl,
  };
  if (estimateNumber) est.estimateNumber = estimateNumber;
  return est;
}

/**
 * Instant 0ms local parser for structured labeled text (such as output from the
 * Copy Gemini Prompt template). Returns null if the paste is unstructured so the
 * caller falls back to the Gemini AI server endpoint.
 */
export function tryParseStructuredLeadText(
  rawText: string,
  estimatePageUrlInput: string
): SalesLeadImportDraft | null {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length < 2) return null;

  let customerName = '';
  let createdDate = '';
  let address = '';
  let customerPhone = '';
  let estimatePageUrl = normalizeHttpsUrl(estimatePageUrlInput);
  let salesRep = '';
  let hasMassSaveRebate = false;
  let massSaveRebateAmount = 0;
  const notesLines: string[] = [];
  const estimates: SalesLeadEstimate[] = [];
  let matchedFields = 0;
  let section: 'none' | 'estimates' | 'notes' | 'estimate_page_url' = 'none';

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
        label === 'customer'
      ) {
        customerName = val.slice(0, VALIDATION_LIMITS.nameMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (
        label === 'created on' ||
        label === 'created date' ||
        label === 'date created' ||
        label === 'lead date' ||
        label === 'date'
      ) {
        createdDate = parseDateValue(val);
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (label === 'address' || label === 'street address' || label === 'service address') {
        address = val.slice(0, VALIDATION_LIMITS.addressMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (label === 'phone' || label === 'phone number' || label === 'customer phone') {
        customerPhone = val.slice(0, VALIDATION_LIMITS.phoneMax);
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (ESTIMATE_PAGE_LINK_LABELS.has(label)) {
        const safe = extractFirstUrlFromValue(val);
        if (safe && !estimatePageUrl) {
          estimatePageUrl = safe;
          section = 'none';
        } else {
          section = 'estimate_page_url';
        }
        matchedFields += 1;
        continue;
      }
      if (label === 'sales rep' || label === 'estimator' || label === 'sold by' || label === 'rep') {
        salesRep = normalizeSalesRep(val);
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (label === 'estimates' || label === 'unsold estimates' || label === 'estimate options') {
        matchedFields += 1;
        section = 'estimates';
        if (val) {
          const est = parseEstimateLine(val, estimates.length);
          if (est) estimates.push(est);
        }
        continue;
      }
      if (label.startsWith('estimate ') || label.startsWith('option ')) {
        matchedFields += 1;
        section = 'estimates';
        const est = parseEstimateLine(val || cleanedLine, estimates.length);
        if (est) estimates.push(est);
        continue;
      }
      if (
        label === 'mass save' ||
        label === 'mass save rebate' ||
        label === 'mass save discount'
      ) {
        const lowerVal = val.toLowerCase();
        if (lowerVal && lowerVal !== 'no' && lowerVal !== 'none' && lowerVal !== 'n/a' && lowerVal !== '$0') {
          hasMassSaveRebate = true;
          const amt = parseAmountValue(val);
          if (amt > 0) massSaveRebateAmount = amt;
        }
        matchedFields += 1;
        section = 'none';
        continue;
      }
      if (label === 'notes' || label === 'sales notes' || label === 'follow-up notes') {
        matchedFields += 1;
        section = 'notes';
        if (val) notesLines.push(val);
        continue;
      }
    }

    if (section === 'estimate_page_url') {
      const safe = extractFirstUrlFromValue(rawLine);
      if (safe && !estimatePageUrl) {
        estimatePageUrl = safe;
      }
      section = 'none';
    } else if (section === 'estimates') {
      const est = parseEstimateLine(rawLine, estimates.length);
      if (est) estimates.push(est);
    } else if (section === 'notes') {
      notesLines.push(cleanedLine);
    }
  }

  if (matchedFields < 2 || !customerName) return null;

  if (!estimatePageUrl) {
    estimatePageUrl = extractBestEstimatePageUrl(
      rawText,
      estimates.map((e) => e.serviceTitanUrl)
    );
  }

  const anyEstimateMentionsMassSave = estimates.some((e) =>
    /\bmass\s*-?\s*save\b/i.test(e.title)
  );
  if (anyEstimateMentionsMassSave) {
    hasMassSaveRebate = true;
    massSaveRebateAmount = 0;
  } else if (!hasMassSaveRebate) {
    const inferred = extractMassSaveAmountFromText(rawText);
    if (inferred.hasMassSave) {
      hasMassSaveRebate = true;
    }
  }

  return {
    id: `lead_local_${Date.now().toString(36)}`,
    source: 'paste',
    receivedAt: new Date().toISOString(),
    customerName,
    createdDate,
    notes: notesLines.join('\n').trim().slice(0, VALIDATION_LIMITS.leadNotesMax),
    address,
    customerPhone,
    estimatePageUrl,
    salesRep,
    estimates: estimates.slice(0, VALIDATION_LIMITS.maxLeadEstimates),
    hasMassSaveRebate,
    massSaveRebateAmount,
  };
}
