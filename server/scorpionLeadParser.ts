import crypto from 'crypto';
import { normalizePhoneForPodium } from '../src/utils/phone.ts';
import {
  decodeHtmlEntities,
  decodeProofpointUrl,
  htmlToPlainText,
  parseMailboxAddress,
  stripInvisibleChars,
} from './angiLeadParser.ts';

export const SCORPION_CONTACT_SENDER = 'e@scorpioncontact.com';
export const SCORPION_NOTIFY_SENDER = 'noreply@notifications.scorpion.co';
export const SCORPION_LEAD_SOURCE = 'Scorpion';
export const SCORPION_DASHBOARD_URL = 'https://app.scorpion.co/communications/customers/messages';

const SCORPION_LEAD_SENDERS = new Set([SCORPION_CONTACT_SENDER, SCORPION_NOTIFY_SENDER]);
const NON_LEAD_SENDERS = new Set(['confirm@scorpion.co', 'welcome@scorpion.co']);

const TEMPLATE_A_SUBJECT = /^New Contact Form Submitted on monomoymechanical\.com\s*$/i;
const TEMPLATE_B_SUBJECT =
  /^New (Appointment Request|AI Chat Opportunity|Text Request|Google Message Request|Thumbtack Contact Form|Angi Contact Form|.+?) from\s+(.+?)\s*$/i;
const TEMPLATE_C_SUBJECT = /^Scorpion Convert Qualified a Lead from\s+(.+?)\s*$/i;

const TEMPLATE_A_LABELS = [
  'Street Address',
  'Email Address',
  'Zip Code',
  'First Name',
  'Last Name',
  'Phone',
  'Address',
  'Message',
  'City',
  'State',
];

const TEMPLATE_B_DETAIL_LABELS = [
  'Appt Date Requested',
  'Choose an option below',
  'Chat Transcript',
  'First Name',
  'Last Name',
  'Phone',
  'Email',
  'Address 1',
  'Address',
  'City',
  'State',
  'Zip',
  'Message',
];

export interface ScorpionLeadEmailInput {
  from: string;
  subject?: string;
  html?: string;
  text?: string;
  receivedAt?: string;
  graphMessageId?: string;
}

export interface ParsedScorpionLead {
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
  leadType: string;
  scorpionSubType: string;
  campaign: string;
  referringSite: string;
  formPage: string;
  requestedAppointment: string;
  scorpionUrl: string;
  commId: string;
  formId: string;
  leadOid: string;
  dedupeKey: string;
  originalSentAt: string;
  receivedAt: string;
  forwarded: boolean;
}

export interface ScorpionLeadParseResult {
  kind: 'lead' | 'ignored' | 'invalid';
  reason: string;
  lead?: ParsedScorpionLead;
}

interface ForwardedHeader {
  fromAddress: string;
  sentRaw: string;
  subject: string;
}

function collapseWs(value: string): string {
  return stripInvisibleChars(value).replace(/\s+/g, ' ').trim();
}

function emptyIfNullish(value: string, keepNewlines = false): string {
  const text = keepNewlines
    ? stripInvisibleChars(value)
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim()
    : collapseWs(value);
  if (!text) return '';
  if (/^(null|n\/a|na|none|-)$/i.test(text)) return '';
  return text;
}

function normalizeBodyText(input: ScorpionLeadEmailInput): string {
  if (input.html && input.html.trim()) return htmlToPlainText(input.html);
  return stripInvisibleChars(decodeHtmlEntities(String(input.text || '')));
}

function extractLinks(html: string): Array<{ href: string; text: string; alt: string }> {
  const links: Array<{ href: string; text: string; alt: string }> = [];
  const pattern = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(html))) {
    const attrs = match[1] || '';
    const hrefMatch = attrs.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const href = decodeHtmlEntities((hrefMatch?.[1] || hrefMatch?.[2] || hrefMatch?.[3] || '').trim());
    const inner = match[2] || '';
    const altMatch = inner.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const text = htmlToPlainText(inner);
    if (href) links.push({ href, text, alt: (altMatch?.[1] || altMatch?.[2] || '').trim() });
  }
  return links;
}

function decodedLinks(html: string, bodyText: string): string[] {
  const fromHtml = html ? extractLinks(html).map((link) => decodeProofpointUrl(link.href)) : [];
  const fromText = Array.from(bodyText.matchAll(/https?:\/\/[^\s>]+/gi)).map((match) =>
    decodeProofpointUrl(match[0])
  );
  return [...fromHtml, ...fromText];
}

export function isScorpionLeadSender(address: string): boolean {
  return SCORPION_LEAD_SENDERS.has(parseMailboxAddress(address));
}

export function isTrustedCompanySender(address: string): boolean {
  return parseMailboxAddress(address).endsWith('@monomoymechanical.com');
}

export function isReplySubject(subject: string): boolean {
  return /^(re|aw|sv)\s*:/i.test(collapseWs(subject));
}

function extractForwardedHeaders(html: string, bodyText: string): ForwardedHeader[] {
  const headers: ForwardedHeader[] = [];
  const source = html || bodyText;
  const pattern =
    /(?:<b>)?From:(?:<\/b>)?\s*([^<\n]+?)(?:&lt;|<)\s*([^>&]+?)\s*(?:&gt;|>)[\s\S]{0,400}?(?:<b>)?Sent:(?:<\/b>)?\s*([^<\n]+?)(?:<br\s*\/?>|\n)[\s\S]{0,800}?(?:<b>)?Subject:(?:<\/b>)?\s*([^<\n]+)/gi;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(source))) {
    headers.push({
      fromAddress: parseMailboxAddress(decodeHtmlEntities(match[2] || '')),
      sentRaw: collapseWs(decodeHtmlEntities(match[3] || '')),
      subject: collapseWs(decodeHtmlEntities(match[4] || '')),
    });
  }
  if (headers.length) return headers;

  const textPattern =
    /From:\s*.*?<?([A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,})>?\s*[\r\n]+Sent:\s*([^\r\n]+)[\s\S]{0,400}?Subject:\s*([^\r\n]+)/gi;
  while ((match = textPattern.exec(bodyText))) {
    headers.push({
      fromAddress: parseMailboxAddress(match[1] || ''),
      sentRaw: collapseWs(match[2] || ''),
      subject: collapseWs(match[3] || ''),
    });
  }
  return headers;
}

function scorpionForwardHeader(headers: ForwardedHeader[]): ForwardedHeader | null {
  for (let i = headers.length - 1; i >= 0; i -= 1) {
    if (isScorpionLeadSender(headers[i].fromAddress)) return headers[i];
  }
  return null;
}

function parseEasternTimestamp(raw: string): string {
  const text = collapseWs(raw).replace(/\s+at\s+/i, ' ');
  if (!text) return '';

  const iso = Date.parse(text);
  if (!Number.isNaN(iso) && /Z|[+-]\d{2}:?\d{2}$/.test(text)) {
    return new Date(iso).toISOString();
  }

  const named = text.match(
    /(?:[A-Za-z]+,\s*)?([A-Za-z]+)\s+(\d{1,2}),\s*(\d{4})(?:\s+(\d{1,2}):(\d{2})\s*(am|pm)?(?:\s*(EDT|EST|ET))?)?/i
  );
  const short = text.match(
    /([A-Za-z]{3})\s+(\d{1,2}),\s*(\d{4})\s+(\d{1,2}):(\d{2})\s*(am|pm)?\s*(EDT|EST|ET)?/i
  );
  const match = named || short;
  if (!match) return '';

  const monthName = match[1];
  const day = Number(match[2]);
  const year = Number(match[3]);
  let hour = match[4] ? Number(match[4]) : 0;
  const minute = match[5] ? Number(match[5]) : 0;
  const ampm = (match[6] || '').toLowerCase();
  const zone = (match[7] || '').toUpperCase();
  const month = monthIndex(monthName);
  if (month < 0 || !day || !year) return '';
  if (ampm === 'pm' && hour < 12) hour += 12;
  if (ampm === 'am' && hour === 12) hour = 0;

  const offset = zone === 'EDT' ? '-04:00' : zone === 'EST' ? '-05:00' : easternOffsetForDate(year, month, day);
  const stamp = `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00${offset}`;
  const parsed = Date.parse(stamp);
  return Number.isNaN(parsed) ? '' : new Date(parsed).toISOString();
}

function monthIndex(name: string): number {
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  return months.indexOf(name.slice(0, 3).toLowerCase());
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function easternOffsetForDate(year: number, month: number, day: number): string {
  const utc = Date.UTC(year, month, day, 16, 0, 0);
  const tz =
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/New_York',
      timeZoneName: 'short',
    })
      .formatToParts(new Date(utc))
      .find((part) => part.type === 'timeZoneName')?.value || '';
  return /EDT|GMT-4/i.test(tz) ? '-04:00' : '-05:00';
}

function extractLabeledFields(html: string, labels: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  if (!html) return fields;
  const sorted = [...labels].sort((a, b) => b.length - a.length);
  for (const label of sorted) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const colon = new RegExp(
      `<(?:b|strong)[^>]*>\\s*${escaped}\\s*<\\/(?:b|strong)>\\s*:\\s*([\\s\\S]*?)(?=<(?:b|strong)\\b|<\\/p>|<\\/td>|$)`,
      'i'
    );
    const stacked = new RegExp(
      `<(?:b|strong)[^>]*>\\s*${escaped}\\s*<\\/(?:b|strong)>\\s*(?:<br\\s*\\/?>\\s*){1,3}([\\s\\S]*?)(?=<\\/(?:td|div|p)>|<(?:b|strong)\\b)`,
      'i'
    );
    const inline = new RegExp(
      `<(?:b|strong)[^>]*>\\s*${escaped}\\s*<\\/(?:b|strong)>\\s*<span\\b[^>]*>([\\s\\S]*?)<\\/span>`,
      'i'
    );
    const match = html.match(inline) || html.match(colon) || html.match(stacked);
    if (!match) continue;
    const multiline = /^(message|chat transcript|comments|description)$/i.test(label);
    const value = emptyIfNullish(htmlToPlainText(match[1] || ''), multiline);
    if (value && fields[label] === undefined) fields[label] = value;
  }
  return fields;
}

function extractTextLabeledFields(bodyText: string, labels: string[]): Record<string, string> {
  const fields: Record<string, string> = {};
  const sorted = [...labels].sort((a, b) => b.length - a.length);
  const lines = bodyText.split('\n').map((line) => collapseWs(line));
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const label of sorted) {
      if (fields[label]) continue;
      const colon = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*:\\s*(.*)$`, 'i');
      const colonMatch = line.match(colon);
      if (colonMatch) {
        fields[label] = emptyIfNullish(colonMatch[1] || '');
        continue;
      }
      if (line.toLowerCase() === label.toLowerCase() && lines[i + 1]) {
        fields[label] = emptyIfNullish(lines[i + 1]);
      }
      const inline = new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s+(.+)$`, 'i');
      const inlineMatch = line.match(inline);
      if (inlineMatch && !fields[label]) fields[label] = emptyIfNullish(inlineMatch[1] || '');
    }
  }
  return fields;
}

function mergeFields(...groups: Array<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const group of groups) {
    for (const [key, value] of Object.entries(group)) {
      if (value && !out[key]) out[key] = value;
    }
  }
  return out;
}

function parseFreeformAddress(raw: string): { street: string; city: string; state: string; zip: string } {
  const address = collapseWs(raw).replace(/,?\s*USA$/i, '');
  const punctuated = address.match(/^(.*),\s*([^,]+),\s*([A-Z]{2})(?:\s+(\d{5}(?:-\d{4})?))?$/i);
  if (punctuated) {
    return {
      street: punctuated[1].trim(),
      city: punctuated[2].trim(),
      state: punctuated[3].toUpperCase(),
      zip: punctuated[4] || '',
    };
  }
  const loose = address.match(/^(.*)\s+([A-Za-z .'-]+)\s+([A-Z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (loose) {
    return {
      street: loose[1].trim(),
      city: loose[2].trim(),
      state: loose[3].toUpperCase(),
      zip: loose[4],
    };
  }
  return { street: address, city: '', state: '', zip: '' };
}

function composeAddress(parts: { street: string; city: string; state: string; zip: string; fallback: string }): string {
  const line = [parts.street, parts.city, [parts.state, parts.zip].filter(Boolean).join(' ')]
    .filter(Boolean)
    .join(', ');
  return line || parts.fallback;
}

function extractCommId(urls: string[]): { commId: string; url: string } {
  for (const url of urls) {
    const decoded = decodeProofpointUrl(url);
    const match = decoded.match(/[?&]commId=([0-9a-f-]{8,})/i);
    if (match?.[1] && /app\.scorpion\.co\/communications\/customers\/messages/i.test(decoded)) {
      return { commId: match[1], url: decoded };
    }
  }
  return { commId: '', url: '' };
}

function extractFormId(urls: string[]): { formId: string; url: string } {
  for (const url of urls) {
    const decoded = decodeProofpointUrl(url);
    const match = decoded.match(/lead-info\/print\/?\?ID=([0-9a-f]{32,})/i);
    if (match?.[1]) return { formId: match[1], url: decoded };
  }
  return { formId: '', url: '' };
}

function pickScorpionUrl(urls: string[], commId: string): string {
  if (commId) {
    const withComm = urls
      .map((url) => decodeProofpointUrl(url))
      .find((url) => url.includes(`commId=${commId}`));
    if (withComm) return withComm;
  }
  const dashboard = urls
    .map((url) => decodeProofpointUrl(url))
    .find((url) => /app\.scorpion\.co\/communications\/customers\/messages/i.test(url));
  return dashboard || SCORPION_DASHBOARD_URL;
}

function fallbackName(name: string, email: string, phone: string, leadType: string): string {
  if (name) return name;
  if (email) return email;
  if (phone) return phone;
  return leadType ? `Scorpion ${leadType}` : 'Scorpion lead';
}

function classifyLeadType(subject: string, bodyText: string): { template: 'A' | 'B' | 'C' | ''; leadType: string } {
  const heading = bodyText.match(/You have a new\s+([^\n.]+)/i)?.[1] || '';
  if (TEMPLATE_A_SUBJECT.test(subject) || (/Lead Information/i.test(bodyText) && /Lead Details/i.test(bodyText))) {
    return { template: 'A', leadType: 'Contact Form' };
  }
  if (TEMPLATE_C_SUBJECT.test(subject) || (/Qualified a Lead/i.test(bodyText) && /Opportunity Details/i.test(bodyText))) {
    return { template: 'C', leadType: 'Convert Qualified Lead' };
  }
  const subjectMatch = subject.match(TEMPLATE_B_SUBJECT);
  const typeFromSubject = subjectMatch?.[1] ? collapseWs(subjectMatch[1]) : '';
  const typeFromHeading = collapseWs(heading);
  const leadType = typeFromHeading || typeFromSubject;
  if (
    leadType &&
    (/You have a new/i.test(bodyText) || /This lead contacted/i.test(bodyText) || /DETAILS/i.test(bodyText))
  ) {
    return { template: 'B', leadType: displayLeadType(leadType) };
  }
  return { template: '', leadType: '' };
}

function displayLeadType(raw: string): string {
  const value = collapseWs(raw);
  if (/^AI Chat Opportunity$/i.test(value)) return 'AI Chat';
  if (/^Text Request$/i.test(value)) return 'Text';
  if (/^Google Message Request$/i.test(value)) return 'Google';
  if (/^Thumbtack Contact Form$/i.test(value)) return 'Thumbtack';
  if (/^Angi Contact Form$/i.test(value)) return 'Angi';
  if (/^Appointment Request$/i.test(value)) return 'Appointment Request';
  return value;
}

function hasTemplateSignature(template: 'A' | 'B' | 'C', sender: string, bodyText: string): boolean {
  if (template === 'A') {
    return sender === SCORPION_CONTACT_SENDER && /Lead Information/i.test(bodyText) && /Lead Details/i.test(bodyText);
  }
  if (template === 'B') {
    return (
      sender === SCORPION_NOTIFY_SENDER &&
      /You have a new/i.test(bodyText) &&
      /This lead contacted/i.test(bodyText) &&
      /DETAILS/i.test(bodyText)
    );
  }
  return sender === SCORPION_NOTIFY_SENDER && /Qualified a Lead/i.test(bodyText) && /Opportunity Details/i.test(bodyText);
}

function stripChatTokens(value: string): string {
  return stripInvisibleChars(value)
    .replace(/##CONTACT_DISCLAIMER##/g, ' ')
    .replace(/##END##/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function originalLeadTime(bodyText: string, forwardedSent: string, receivedAt: string): string {
  const intro = bodyText.match(
    /This lead contacted[\s\S]{0,80}?on\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})\s+at\s+(\d{1,2}:\d{2}\s*[ap]m(?:\s*[A-Z]{2,3})?)/i
  );
  if (intro) {
    const parsed = parseEasternTimestamp(`${intro[1]} ${intro[2]}`);
    if (parsed) return parsed;
  }
  if (forwardedSent) {
    const parsed = parseEasternTimestamp(forwardedSent);
    if (parsed) return parsed;
  }
  if (receivedAt && !Number.isNaN(Date.parse(receivedAt))) return new Date(receivedAt).toISOString();
  return '';
}

export function buildScorpionDedupeKey(input: {
  commId: string;
  formId: string;
  template: string;
  leadType: string;
  originalSentAt: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  comments: string;
}): string {
  if (input.commId) return `scorpion:comm:${input.commId.toLowerCase()}`;
  if (input.formId) return `scorpion:form:${input.formId.toLowerCase()}`;
  const material = [
    input.template,
    input.leadType,
    input.originalSentAt,
    collapseWs(input.customerName).toLowerCase(),
    normalizePhoneForPodium(input.customerPhone) || input.customerPhone.replace(/\D+/g, ''),
    input.customerEmail.trim().toLowerCase(),
    collapseWs(input.comments).toLowerCase(),
  ].join('|');
  return `scorpion:hash:${crypto.createHash('sha256').update(material).digest('hex')}`;
}

function parseTemplateA(html: string, bodyText: string, urls: string[]): Omit<ParsedScorpionLead, 'dedupeKey' | 'originalSentAt' | 'receivedAt' | 'forwarded' | 'leadType' | 'scorpionSubType'> {
  const htmlFields = extractLabeledFields(html, TEMPLATE_A_LABELS);
  const textFields = extractTextLabeledFields(bodyText, TEMPLATE_A_LABELS);
  const fields = mergeFields(htmlFields, textFields);
  const first = fields['First Name'] || '';
  const last = fields['Last Name'] || '';
  const phone = normalizePhoneForPodium(fields.Phone || '') || fields.Phone || '';
  const email = (fields['Email Address'] || '').toLowerCase();
  const street = fields['Street Address'] || '';
  const city = fields.City || '';
  const state = fields.State || '';
  const zip = fields['Zip Code'] || '';
  const combined = fields.Address || '';
  const parsedCombined = combined ? parseFreeformAddress(combined) : { street: '', city: '', state: '', zip: '' };
  const resolved = {
    street: street || parsedCombined.street,
    city: city || parsedCombined.city,
    state: state || parsedCombined.state,
    zip: zip || parsedCombined.zip,
  };
  const detailsHtml = html;
  const referringSite = emptyIfNullish(
    extractLabeledFields(detailsHtml, ['Referring Site'])['Referring Site'] ||
      extractTextLabeledFields(bodyText, ['Referring Site'])['Referring Site'] ||
      ''
  );
  const formPage = emptyIfNullish(
    extractLabeledFields(detailsHtml, ['Where was this form filled out?'])['Where was this form filled out?'] ||
      extractTextLabeledFields(bodyText, ['Where was this form filled out?'])['Where was this form filled out?'] ||
      ''
  );
  const campaign = emptyIfNullish(
    extractLabeledFields(detailsHtml, ['Campaign'])['Campaign'] ||
      extractTextLabeledFields(bodyText, ['Campaign'])['Campaign'] ||
      ''
  );
  const form = extractFormId(urls);
  const comm = extractCommId(urls);
  return {
    customerName: fallbackName(collapseWs(`${first} ${last}`), email, phone, 'Contact Form'),
    customerPhone: phone,
    customerEmail: email,
    address: composeAddress({ ...resolved, fallback: combined }),
    street: resolved.street,
    city: resolved.city,
    state: resolved.state,
    zip: resolved.zip,
    serviceDescription: 'Website contact form',
    comments: fields.Message || '',
    campaign,
    referringSite,
    formPage,
    requestedAppointment: '',
    scorpionUrl: pickScorpionUrl(urls, comm.commId),
    commId: comm.commId,
    formId: form.formId,
    leadOid: '',
  };
}

function sectionHtml(html: string, start: string, end: string): string {
  const lower = html.toLowerCase();
  const from = lower.indexOf(start.toLowerCase());
  if (from < 0) return '';
  const startAt = from + start.length;
  const to = end ? lower.indexOf(end.toLowerCase(), startAt) : -1;
  return to < 0 ? html.slice(startAt) : html.slice(startAt, to);
}

function parseTemplateB(
  html: string,
  bodyText: string,
  urls: string[],
  leadType: string,
  subject: string
): Omit<ParsedScorpionLead, 'dedupeKey' | 'originalSentAt' | 'receivedAt' | 'forwarded' | 'leadType' | 'scorpionSubType'> {
  const detailsHtml = sectionHtml(html, 'DETAILS', 'ADDITIONAL DETAILS') || html;
  const additionalHtml = sectionHtml(html, 'ADDITIONAL DETAILS', 'Download the Scorpion App') || '';
  const details = mergeFields(
    extractLabeledFields(detailsHtml, [...TEMPLATE_B_DETAIL_LABELS, 'Primary Phone', 'Service Type', 'Task Name', 'Category', 'Title', 'Comments', 'Description']),
    extractTextLabeledFields(bodyText, [...TEMPLATE_B_DETAIL_LABELS, 'Primary Phone'])
  );
  const additional = mergeFields(
    extractLabeledFields(additionalHtml, [
      'Source',
      'Campaign',
      'Chat Transcript',
      'Service Type',
      'Task Name',
      'Category',
      'Title',
      'Description',
      'Comments',
      'Message',
      'Address',
      'City',
      'State Province',
      'Postal Code',
      'Zip Code',
      'Primary Phone',
      'Lead OID',
      'First Name',
      'Last Name',
      'Email',
    ]),
    extractTextLabeledFields(bodyText, ['Source', 'Campaign', 'Chat Transcript', 'Lead OID', 'Task Name'])
  );

  const first = details['First Name'] || additional['First Name'] || '';
  const last = details['Last Name'] || additional['Last Name'] || '';
  const introName = collapseWs(bodyText.match(/You have a new[^\n]*\n+\s*([^\n]+?)\s+This lead contacted/i)?.[1] || '');
  const subjectName = collapseWs(subject.match(TEMPLATE_B_SUBJECT)?.[2] || '');
  const phoneRaw = details.Phone || additional['Primary Phone'] || details['Primary Phone'] || '';
  const phone = normalizePhoneForPodium(phoneRaw) || phoneRaw;
  const email = (details.Email || additional.Email || '').toLowerCase();
  const street = details['Address 1'] || details.Address || additional.Address || '';
  const city = details.City || additional.City || '';
  const state = details.State || additional['State Province'] || additional.State || '';
  const zip = details.Zip || additional['Zip Code'] || additional['Postal Code'] || '';
  const parsedStreet = street && !city ? parseFreeformAddress(street) : { street, city, state, zip };
  const resolved = {
    street: parsedStreet.street || street,
    city: city || parsedStreet.city,
    state: state || parsedStreet.state,
    zip: zip || parsedStreet.zip,
  };
  const transcript = stripChatTokens(additional['Chat Transcript'] || details['Chat Transcript'] || '');
  const message =
    details.Message ||
    additional.Message ||
    additional.Comments ||
    additional.Description ||
    transcript ||
    '';
  const service =
    details['Choose an option below'] ||
    additional['Service Type'] ||
    additional['Task Name'] ||
    additional.Category ||
    additional.Title ||
    '';
  const comm = extractCommId(urls);
  const name = collapseWs(`${first} ${last}`) || introName || subjectName;
  return {
    customerName: fallbackName(name, email, phone, leadType),
    customerPhone: phone,
    customerEmail: email,
    address: composeAddress({ ...resolved, fallback: street }),
    street: resolved.street,
    city: resolved.city,
    state: resolved.state,
    zip: resolved.zip,
    serviceDescription: service,
    comments: message,
    campaign: additional.Campaign || '',
    referringSite: additional.Source || '',
    formPage: '',
    requestedAppointment: details['Appt Date Requested'] || '',
    scorpionUrl: pickScorpionUrl(urls, comm.commId),
    commId: comm.commId,
    formId: '',
    leadOid: additional['Lead OID'] || '',
  };
}

function parseTemplateC(
  html: string,
  bodyText: string,
  urls: string[],
  subject: string
): Omit<ParsedScorpionLead, 'dedupeKey' | 'originalSentAt' | 'receivedAt' | 'forwarded' | 'leadType' | 'scorpionSubType'> {
  const fields = mergeFields(
    extractLabeledFields(html, ['First Name', 'Last Name', 'Phone', 'Address', 'Service Requested', 'Marketing Source']),
    extractTextLabeledFields(bodyText, ['First Name', 'Last Name', 'Phone', 'Address', 'Service Requested', 'Marketing Source'])
  );
  const first = fields['First Name'] || '';
  const last = fields['Last Name'] || '';
  const subjectName = collapseWs(subject.match(TEMPLATE_C_SUBJECT)?.[1] || '');
  const phone = normalizePhoneForPodium(fields.Phone || '') || fields.Phone || '';
  const parsed = parseFreeformAddress(fields.Address || '');
  const comm = extractCommId(urls);
  return {
    customerName: fallbackName(collapseWs(`${first} ${last}`) || subjectName, '', phone, 'Convert Qualified Lead'),
    customerPhone: phone,
    customerEmail: '',
    address: composeAddress({ ...parsed, fallback: fields.Address || '' }),
    street: parsed.street,
    city: parsed.city,
    state: parsed.state,
    zip: parsed.zip,
    serviceDescription: fields['Service Requested'] || '',
    comments: '',
    campaign: '',
    referringSite: fields['Marketing Source'] || '',
    formPage: '',
    requestedAppointment: '',
    scorpionUrl: pickScorpionUrl(urls, comm.commId),
    commId: comm.commId,
    formId: '',
    leadOid: '',
  };
}

export function parseScorpionLeadEmail(input: ScorpionLeadEmailInput): ScorpionLeadParseResult {
  const outerFrom = parseMailboxAddress(input.from);
  const outerSubject = collapseWs(String(input.subject || ''));
  const html = String(input.html || '');
  const bodyText = normalizeBodyText(input);

  if (NON_LEAD_SENDERS.has(outerFrom) || /^Confirm your identity$/i.test(outerSubject) || /^Welcome to Scorpion$/i.test(outerSubject)) {
    return { kind: 'ignored', reason: 'non_lead_scorpion_email' };
  }
  if (isReplySubject(outerSubject)) {
    return { kind: 'ignored', reason: 'reply_quotes_lead' };
  }

  let originalSender = '';
  let originalSubject = outerSubject.replace(/^(fw|fwd)\s*:\s*/i, '');
  let forwardedSent = '';
  let forwarded = false;

  if (isScorpionLeadSender(outerFrom)) {
    originalSender = outerFrom;
  } else if (isTrustedCompanySender(outerFrom)) {
    const header = scorpionForwardHeader(extractForwardedHeaders(html, bodyText));
    if (!header) {
      return { kind: 'ignored', reason: 'company_mail_without_scorpion_forward' };
    }
    originalSender = header.fromAddress;
    originalSubject = header.subject || originalSubject;
    forwardedSent = header.sentRaw;
    forwarded = true;
  } else {
    return { kind: 'ignored', reason: 'sender_mismatch' };
  }

  const classified = classifyLeadType(originalSubject, bodyText);
  if (!classified.template) {
    return { kind: 'ignored', reason: 'missing_lead_markers' };
  }
  if (!hasTemplateSignature(classified.template, originalSender, bodyText)) {
    return { kind: 'ignored', reason: 'template_signature_mismatch' };
  }

  const urls = decodedLinks(html, bodyText);
  const parsed =
    classified.template === 'A'
      ? parseTemplateA(html, bodyText, urls)
      : classified.template === 'C'
        ? parseTemplateC(html, bodyText, urls, originalSubject)
        : parseTemplateB(html, bodyText, urls, classified.leadType, originalSubject);

  if (!parsed.customerName && !parsed.customerPhone && !parsed.customerEmail) {
    return { kind: 'invalid', reason: 'missing_customer_identity' };
  }

  const originalSentAt = originalLeadTime(bodyText, forwardedSent, String(input.receivedAt || ''));
  const lead: ParsedScorpionLead = {
    ...parsed,
    leadType: classified.leadType,
    scorpionSubType: classified.leadType,
    originalSentAt,
    receivedAt: originalSentAt || String(input.receivedAt || ''),
    forwarded,
    dedupeKey: '',
  };
  lead.dedupeKey = buildScorpionDedupeKey({
    commId: lead.commId,
    formId: lead.formId,
    template: classified.template,
    leadType: lead.leadType,
    originalSentAt: lead.originalSentAt,
    customerName: lead.customerName,
    customerPhone: lead.customerPhone,
    customerEmail: lead.customerEmail,
    comments: lead.comments,
  });
  return { kind: 'lead', reason: forwarded ? 'parsed_forward' : 'parsed', lead };
}

export function scorpionLeadLooksLikeAngiRelay(lead: ParsedScorpionLead): boolean {
  return /^angi$/i.test(lead.scorpionSubType) || /^angi$/i.test(lead.leadType) || /^angi$/i.test(lead.referringSite);
}
