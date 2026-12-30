import { normalizePhoneForPodium } from '../src/utils/phone.ts';

export const ANGI_LEAD_SENDER = 'no-reply@angi.com';
export const ANGI_LEAD_SOURCE = 'Angi';

const SOFT_HYPHEN = /\u00AD/g;
const ZERO_WIDTH = /[\u200B-\u200D\uFEFF]/g;
const NBSP = /\u00A0/g;

const ADDRESS_PATTERN = /^(.*),\s*([^,]+),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/i;
const JOB_NUMBER_PATTERN = /Job\s*#:\s*(\d+)/i;
const LEAD_TYPE_PATTERN = /Lead Type:\s*(Standard|Opportunity)/i;
const LEAD_ID_PATTERN = /[?&]leadId=(\d+)/i;

export interface AngiLeadEmailInput {
  from: string;
  subject?: string;
  html?: string;
  text?: string;
  receivedAt?: string;
  graphMessageId?: string;
}

export interface ParsedAngiLead {
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  address: string;
  street: string;
  city: string;
  state: string;
  zip: string;
  serviceDescription: string;
  comments: string;
  jobNumber: string;
  leadId: string;
  leadType: string;
  angiUrl: string;
  receivedAt: string;
}

export interface AngiLeadParseResult {
  kind: 'lead' | 'ignored' | 'invalid';
  reason: string;
  lead?: ParsedAngiLead;
}

export function parseMailboxAddress(raw: string): string {
  const value = String(raw || '').trim();
  const angled = value.match(/<([^>]+)>/);
  return (angled ? angled[1] : value).trim().toLowerCase();
}

export function decodeHtmlEntities(input: string): string {
  return String(input || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_, digits: string) => {
      const code = Number(digits);
      return Number.isFinite(code) ? String.fromCharCode(code) : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCharCode(code) : _;
    });
}

export function stripInvisibleChars(input: string): string {
  return String(input || '')
    .replace(SOFT_HYPHEN, '')
    .replace(ZERO_WIDTH, '')
    .replace(NBSP, ' ');
}

export function decodeProofpointUrl(raw: string): string {
  const decoded = decodeHtmlEntities(String(raw || '').trim());
  if (!decoded) return '';
  try {
    const parsed = new URL(decoded);
    const host = parsed.hostname.toLowerCase();
    if (host === 'urldefense.proofpoint.com' || host.endsWith('.urldefense.proofpoint.com')) {
      const wrapped = parsed.searchParams.get('u');
      if (wrapped) return decodeProofpointUParam(wrapped);
    }
  } catch {
    // Keep the original value when it is not a URL.
  }
  return decoded;
}

function decodeProofpointUParam(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    if (ch === '-' && i + 2 < value.length && /^[0-9A-Fa-f]{2}$/.test(value.slice(i + 1, i + 3))) {
      out += String.fromCharCode(Number.parseInt(value.slice(i + 1, i + 3), 16));
      i += 2;
      continue;
    }
    out += ch === '_' ? '/' : ch;
  }
  return out;
}

export function htmlToPlainText(html: string): string {
  const withBreaks = String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/h[1-6]|\/li|\/table)\b[^>]*>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ');
  return stripInvisibleChars(decodeHtmlEntities(withBreaks))
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function normalizeBodyText(input: AngiLeadEmailInput): string {
  if (input.html && input.html.trim()) return htmlToPlainText(input.html);
  return stripInvisibleChars(decodeHtmlEntities(String(input.text || '')));
}

function extractLinks(html: string): Array<{ href: string; text: string }> {
  const links: Array<{ href: string; text: string }> = [];
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const attrs = match[1] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = decodeHtmlEntities((hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim());
    const text = htmlToPlainText(match[2] || '');
    if (href) links.push({ href, text });
  }
  return links;
}

function sliceBetween(source: string, startMarker: string, endMarker: string): string {
  const start = source.toLowerCase().indexOf(startMarker.toLowerCase());
  if (start < 0) return '';
  const from = start + startMarker.length;
  const end = source.toLowerCase().indexOf(endMarker.toLowerCase(), from);
  return end < 0 ? source.slice(from) : source.slice(from, end);
}

function firstMatch(source: string, pattern: RegExp): string {
  const match = source.match(pattern);
  return match?.[1] ? match[1].trim() : '';
}

function parseAddress(raw: string): { address: string; street: string; city: string; state: string; zip: string } {
  const address = stripInvisibleChars(raw).replace(/\s+/g, ' ').trim();
  const match = address.match(ADDRESS_PATTERN);
  if (!match) {
    return { address, street: address, city: '', state: '', zip: '' };
  }
  return {
    address,
    street: match[1].trim(),
    city: match[2].trim(),
    state: match[3].toUpperCase(),
    zip: match[4],
  };
}

function fallbackCustomerName(name: string, email: string, phone: string, jobNumber: string): string {
  if (name) return name;
  if (email) return email;
  if (phone) return phone;
  return jobNumber ? `Angi lead #${jobNumber}` : 'Angi lead';
}

function looksLikeContactValue(value: string): boolean {
  const text = value.trim();
  if (!text) return true;
  if (/^send a message$/i.test(text)) return true;
  if (/@/.test(text)) return true;
  if (/^\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}$/.test(text)) return true;
  if (ADDRESS_PATTERN.test(text)) return true;
  return false;
}

function extractNameFromHtml(customerHtml: string): string {
  const cell = customerHtml.match(
    /<td\b[^>]*class="[^"]*font-size-med[^"]*"[^>]*colspan="2"[^>]*>([\s\S]*?)<\/td>/i
  );
  const name = htmlToPlainText(cell?.[1] || '').replace(/\s+/g, ' ').trim();
  return looksLikeContactValue(name) ? '' : name;
}

function extractNameFromText(customerText: string): string {
  const lines = customerText
    .split('\n')
    .map((line) =>
      line
        .replace(/^\[(Phone|Message|E-mail|Email|Address|Logo)\]\s*/i, '')
        .replace(/<[^>]+>/g, '')
        .trim()
    )
    .filter(Boolean);
  for (const line of lines) {
    if (!looksLikeContactValue(line)) return line;
  }
  return '';
}

function extractServiceDescription(bodyText: string): string {
  const afterHeading = sliceBetween(bodyText, 'You have a new lead!', 'Customer Information');
  return afterHeading.replace(/\s+/g, ' ').trim();
}

function extractComments(bodyText: string): string {
  const commentsBlock = sliceBetween(bodyText, 'Comments:', 'View Lead Details');
  const untilTips = commentsBlock.toLowerCase().includes('tips from angi')
    ? sliceBetween(commentsBlock, '', 'Tips from Angi') || commentsBlock.split(/Tips from Angi/i)[0]
    : commentsBlock;
  return untilTips.replace(/^\s+|\s+$/g, '').replace(/\n{3,}/g, '\n\n');
}

function extractLeadId(urls: string[]): string {
  for (const url of urls) {
    const decoded = decodeProofpointUrl(url);
    const match = decoded.match(LEAD_ID_PATTERN);
    if (match?.[1]) return match[1];
  }
  return '';
}

function pickAngiLeadUrl(urls: string[]): string {
  for (const url of urls) {
    const decoded = decodeProofpointUrl(url);
    if (/office\.angi\.com\/.+lead-board/i.test(decoded) || /[?&]leadId=\d+/i.test(decoded)) {
      if (/lead-board/i.test(decoded) || /View Lead Details/i.test(url)) return decoded;
    }
  }
  for (const url of urls) {
    const decoded = decodeProofpointUrl(url);
    if (/office\.angi\.com/i.test(decoded) && /leadId=/i.test(decoded) && !/channel/i.test(decoded)) {
      return decoded;
    }
  }
  return '';
}

export function isAngiNewLeadEmail(input: AngiLeadEmailInput): boolean {
  if (parseMailboxAddress(input.from) !== ANGI_LEAD_SENDER) return false;
  const body = normalizeBodyText(input);
  return (
    /You have a new lead!/i.test(body) &&
    /Customer Information/i.test(body) &&
    /Job information/i.test(body) &&
    /Job\s*#:/i.test(body)
  );
}

export function parseAngiLeadEmail(input: AngiLeadEmailInput): AngiLeadParseResult {
  const from = parseMailboxAddress(input.from);
  const subject = String(input.subject || '').trim();

  if (from === 'newlead@homeadvisor.com' || /^New Opportunity:/i.test(subject)) {
    return { kind: 'ignored', reason: 'homeadvisor_opportunity' };
  }
  if (from !== ANGI_LEAD_SENDER) {
    return { kind: 'ignored', reason: 'sender_mismatch' };
  }
  if (/^New Angi message received$/i.test(subject) || /^Receipt for lead #/i.test(subject)) {
    return { kind: 'ignored', reason: 'non_lead_angi_email' };
  }
  if (!isAngiNewLeadEmail(input)) {
    return { kind: 'ignored', reason: 'missing_lead_markers' };
  }

  const html = String(input.html || '');
  const bodyText = normalizeBodyText(input);
  const customerHtml = html ? sliceBetween(html, 'Customer Information', 'View Lead Details') : '';
  const customerText = sliceBetween(bodyText, 'Customer Information', 'View Lead Details');
  const jobText = sliceBetween(bodyText, 'Job information', 'Tips from Angi') || sliceBetween(bodyText, 'Job information', '');

  const links = html ? extractLinks(customerHtml || html) : [];
  const allLinks = html ? extractLinks(html) : [];
  const customerLinks = links.length ? links : allLinks;

  let phone = '';
  let email = '';
  let addressRaw = '';
  for (const link of customerLinks) {
    const href = decodeProofpointUrl(link.href);
    if (!phone && /^tel:/i.test(href)) {
      phone = normalizePhoneForPodium(href.replace(/^tel:\/\//i, '').replace(/^tel:/i, '') || link.text);
    }
    if (!email && /^mailto:/i.test(href)) {
      email = href.replace(/^mailto:/i, '').split('?')[0].trim();
    }
    if (!addressRaw && /maps\.google\.com|google\.com\/maps/i.test(href)) {
      addressRaw = link.text;
    }
  }

  if (!phone) {
    const phoneLine = customerText.match(/\(?\d{3}\)?[\s.-]*\d{3}[\s.-]*\d{4}/);
    if (phoneLine) phone = normalizePhoneForPodium(phoneLine[0]);
  }
  if (!email) {
    const emailLine = customerText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
    if (emailLine) email = emailLine[0].trim();
  }
  if (!addressRaw) {
    const addressLine = customerText
      .split('\n')
      .map((line) => line.replace(/^\[Address\]\s*/i, '').replace(/<[^>]+>/g, '').trim())
      .find((line) => ADDRESS_PATTERN.test(line));
    addressRaw = addressLine || '';
  }

  const parsedAddress = parseAddress(addressRaw);
  const jobNumber = firstMatch(stripInvisibleChars(jobText || bodyText), JOB_NUMBER_PATTERN);
  if (!jobNumber) {
    return { kind: 'invalid', reason: 'missing_job_number' };
  }

  const rawName = html ? extractNameFromHtml(customerHtml) : extractNameFromText(customerText);
  const leadType = firstMatch(jobText || bodyText, LEAD_TYPE_PATTERN);
  const comments = /Comments:/i.test(bodyText) ? extractComments(bodyText) : '';
  const decodedUrls = (html ? allLinks.map((link) => link.href) : []).concat(
    Array.from(bodyText.matchAll(/https?:\/\/[^\s>]+/gi)).map((match) => match[0])
  );
  const angiUrl = pickAngiLeadUrl(decodedUrls);
  const leadId = extractLeadId(decodedUrls);
  const serviceDescription = extractServiceDescription(bodyText);

  return {
    kind: 'lead',
    reason: 'parsed',
    lead: {
      customerName: fallbackCustomerName(rawName, email, phone, jobNumber),
      customerPhone: phone,
      customerEmail: email,
      address: parsedAddress.address,
      street: parsedAddress.street,
      city: parsedAddress.city,
      state: parsedAddress.state,
      zip: parsedAddress.zip,
      serviceDescription,
      comments,
      jobNumber,
      leadId,
      leadType,
      angiUrl,
      receivedAt: String(input.receivedAt || ''),
    },
  };
}
