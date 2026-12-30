import type { Express, Request, Response } from 'express';
import { VALIDATION_LIMITS } from '../src/types/hvac.ts';
import { sanitizePhoneDisplay } from '../src/utils/phone.ts';
import {
  parsePodiumLink,
  parsedPodiumLinkHasUid,
  podiumConversationAppUrl,
} from '../src/utils/podiumLink.ts';
import { podiumContactUrl } from '../src/utils/podium.ts';
import {
  PODIUM_JOB_LINK_UNAVAILABLE_ERROR,
  PodiumReadError,
  readPodiumJobForPlumbing,
  readPodiumPlumbingSource,
  type PodiumJobReadResult,
  type PodiumPlumbingReadResult,
} from './podium.ts';
import { clampDateStr, clampStr } from './sanitize.ts';
import { listDocs } from './store.ts';

export const PLUMBING_AUTOFILL_FIELD_LABELS = {
  customerName: 'Customer name',
  customerPhone: 'Telephone number',
  customerEmail: 'Email address',
  address: 'Service address',
  serviceTitanUrl: 'Podium page link',
  jobSummary: 'Job summary',
  notes: 'Notes',
  createdDate: 'Date added',
  neededByDate: 'Need job by',
  isUrgent: 'Urgent',
  podiumContactUid: 'Podium contact',
  podiumConversationUid: 'Podium conversation',
} as const;

export type PlumbingAutofillField = keyof typeof PLUMBING_AUTOFILL_FIELD_LABELS;

export interface PlumbingPodiumAutofillDraft {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  serviceTitanUrl: string;
  podiumUrl: string;
  jobSummary: string;
  notes: string;
  createdDate: string;
  neededByDate: string;
  isUrgent: boolean;
  podiumContactUid: string;
  podiumConversationUid: string;
  requestedServiceType: string;
  preferredTiming: string;
}

export interface PlumbingPodiumAutofillResult {
  draft: PlumbingPodiumAutofillDraft;
  filledFields: PlumbingAutofillField[];
  missingFields: PlumbingAutofillField[];
  summary: string;
}

const SERVICE_TYPE_PATTERNS: Array<{ label: string; pattern: RegExp }> = [
  { label: 'Water heater', pattern: /\b(water heater|hot water heater|tankless|hot water tank)\b/i },
  { label: 'Drain / clog', pattern: /\b(drain|clog|clogged|backed up|backup|snake)\b/i },
  { label: 'Leak', pattern: /\b(leak|leaking|dripping|pipe burst|burst pipe)\b/i },
  { label: 'Toilet', pattern: /\b(toilet|running toilet|clogged toilet)\b/i },
  { label: 'Faucet / fixture', pattern: /\b(faucet|fixture|sink|shower|bathtub|tub)\b/i },
  { label: 'Garbage disposal', pattern: /\b(garbage disposal|disposal)\b/i },
  { label: 'Sump pump', pattern: /\b(sump pump|sump)\b/i },
  { label: 'Gas line', pattern: /\b(gas line|gas piping|csst|black iron)\b/i },
  { label: 'Boiler / hydronic', pattern: /\b(boiler|hydronic|radiator|baseboard)\b/i },
  { label: 'Frozen pipe', pattern: /\b(frozen pipe|frozen pipes)\b/i },
  { label: 'No hot water', pattern: /\b(no hot water|no water)\b/i },
  { label: 'Sewer', pattern: /\b(sewer|septic|main line)\b/i },
];

const URGENT_PATTERN =
  /\b(emergency|urgent|asap|immediately|flood(?:ing|ed)?|burst|gas smell|sewage|no water|no hot water|leak(?:ing)? everywhere)\b/i;

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

function asDateOnly(value: string): string {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const iso = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return '';
  const date = new Date(parsed);
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function todayUtcDate(): Date {
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

function formatUtcDate(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addUtcDays(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function extractEmail(text: string): string {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match ? match[0].trim().slice(0, VALIDATION_LIMITS.emailMax) : '';
}

function extractPhone(text: string): string {
  const match = text.match(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}/);
  return match ? sanitizePhoneDisplay(match[0]).slice(0, VALIDATION_LIMITS.phoneMax) : '';
}

function extractAddress(text: string): string {
  const labeled = text.match(
    /(?:service address|property address|address|located at|i(?:'m| am) at)\s*[:\-]?\s*(\d{1,6}\s+[A-Za-z0-9.'\- ]{3,60}(?:,\s*[A-Za-z .'-]+)?(?:,\s*[A-Z]{2})?(?:\s+\d{5}(?:-\d{4})?)?)/i
  );
  if (labeled?.[1]) return labeled[1].trim().slice(0, VALIDATION_LIMITS.addressMax);
  const street = text.match(
    /\b\d{1,6}\s+[A-Za-z0-9.'\-]+\s+(?:st|street|ave|avenue|rd|road|ln|lane|dr|drive|ct|court|way|blvd|hwy|highway|pl|place)\b[^.\n]{0,40}/i
  );
  return street ? street[0].trim().slice(0, VALIDATION_LIMITS.addressMax) : '';
}

function extractNeededByDate(text: string, now = todayUtcDate()): string {
  const iso = text.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const us = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](20\d{2})\b/);
  if (us) {
    const month = String(Number(us[1])).padStart(2, '0');
    const day = String(Number(us[2])).padStart(2, '0');
    return `${us[3]}-${month}-${day}`;
  }
  if (/\btoday\b/i.test(text)) return formatUtcDate(now);
  if (/\btomorrow\b/i.test(text)) return formatUtcDate(addUtcDays(now, 1));
  if (/\bnext week\b/i.test(text)) return formatUtcDate(addUtcDays(now, 7));
  for (let index = 0; index < WEEKDAYS.length; index += 1) {
    const name = WEEKDAYS[index];
    if (!new RegExp(`\\b(?:by |on |this |next )?${name}\\b`, 'i').test(text)) continue;
    const current = now.getUTCDay();
    let delta = (index - current + 7) % 7;
    if (delta === 0) delta = 7;
    if (new RegExp(`\\bnext ${name}\\b`, 'i').test(text) && delta < 7) delta += 7;
    return formatUtcDate(addUtcDays(now, delta));
  }
  return '';
}

function extractPreferredTiming(text: string): string {
  const windowMatch = text.match(
    /\b((?:after|before|around|by)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?|\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*(?:-|to)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)?)\b/i
  );
  if (windowMatch) return windowMatch[1].trim();
  if (/\bmorning\b/i.test(text)) return 'Morning';
  if (/\bafternoon\b/i.test(text)) return 'Afternoon';
  if (/\bevening\b/i.test(text)) return 'Evening';
  if (/\banytime\b/i.test(text)) return 'Anytime';
  return '';
}

function detectServiceType(text: string): string {
  for (const item of SERVICE_TYPE_PATTERNS) {
    if (item.pattern.test(text)) return item.label;
  }
  return '';
}

function conversationText(source: PodiumPlumbingReadResult): string {
  const inbound = source.messages.filter((message) => message.inbound).map((message) => message.body);
  const all = source.messages.map((message) => message.body);
  return (inbound.length > 0 ? inbound : all).join('\n').trim();
}

function customFieldAddress(source: PodiumPlumbingReadResult): string {
  for (const field of source.customFields) {
    if (/address|location|property|service/i.test(field.label) && field.value.trim()) {
      return field.value.trim();
    }
  }
  if (source.properties[0]?.address) return source.properties[0].address;
  return '';
}

function extraNotes(source: PodiumPlumbingReadResult, preferredTiming: string, serviceType: string): string {
  const lines: string[] = [];
  if (serviceType) lines.push(`Requested service: ${serviceType}`);
  if (preferredTiming) lines.push(`Preferred timing: ${preferredTiming}`);
  if (source.extraPhones.length > 0) lines.push(`Other phones: ${source.extraPhones.join(', ')}`);
  if (source.extraEmails.length > 0) lines.push(`Other emails: ${source.extraEmails.join(', ')}`);
  for (const field of source.customFields) {
    if (/address|email|phone|name/i.test(field.label)) continue;
    lines.push(`${field.label}: ${field.value}`);
  }
  if (source.properties.length > 1) {
    lines.push(
      `Other properties: ${source.properties
        .slice(1)
        .map((property) => property.address)
        .filter(Boolean)
        .join(' | ')}`
    );
  }
  return lines.join('\n').trim();
}

function jobSummaryFromMessages(source: PodiumPlumbingReadResult, serviceType: string): string {
  const inbound = source.messages.filter((message) => message.inbound && message.body.trim());
  const bodies = (inbound.length > 0 ? inbound : source.messages)
    .map((message) => message.body.trim())
    .filter(Boolean);
  if (bodies.length === 0) {
    return serviceType ? `${serviceType} request from Podium.` : '';
  }
  const summary = bodies.slice(-6).join('\n');
  if (serviceType && !summary.toLowerCase().includes(serviceType.toLowerCase())) {
    return `${serviceType}: ${summary}`.slice(0, VALIDATION_LIMITS.jobSummaryMax);
  }
  return summary.slice(0, VALIDATION_LIMITS.jobSummaryMax);
}

export function mapPodiumDataToPlumbingFields(
  source: PodiumPlumbingReadResult
): PlumbingPodiumAutofillResult {
  const text = conversationText(source);
  const serviceType = detectServiceType(text);
  const preferredTiming = extractPreferredTiming(text);
  const neededByDate = extractNeededByDate(text);
  const isUrgent = URGENT_PATTERN.test(text);
  const address =
    source.address.trim() || customFieldAddress(source) || extractAddress(text);
  const phone = source.phone.trim() || extractPhone(text);
  const email = source.email.trim() || extractEmail(text);
  const podiumUrl =
    source.podiumUrl ||
    podiumConversationAppUrl(source.conversationUid) ||
    (source.contactUid ? podiumContactUrl(source.contactUid) : '');

  const draft: PlumbingPodiumAutofillDraft = {
    customerName: clampStr(source.name, VALIDATION_LIMITS.nameMax),
    customerEmail: clampStr(email, VALIDATION_LIMITS.emailMax),
    customerPhone: clampStr(sanitizePhoneDisplay(phone), VALIDATION_LIMITS.phoneMax),
    address: clampStr(address, VALIDATION_LIMITS.addressMax),
    serviceTitanUrl: podiumUrl,
    podiumUrl,
    jobSummary: jobSummaryFromMessages(source, serviceType),
    notes: clampStr(extraNotes(source, preferredTiming, serviceType), VALIDATION_LIMITS.leadNotesMax),
    createdDate: clampDateStr(asDateOnly(source.createdAt)),
    neededByDate: clampDateStr(neededByDate),
    isUrgent,
    podiumContactUid: clampStr(source.contactUid, 80),
    podiumConversationUid: clampStr(source.conversationUid, 80),
    requestedServiceType: serviceType,
    preferredTiming,
  };

  const filledFields: PlumbingAutofillField[] = [];
  const missingFields: PlumbingAutofillField[] = [];
  const consider = (field: PlumbingAutofillField, value: string | boolean) => {
    const present = typeof value === 'boolean' ? value : Boolean(String(value || '').trim());
    if (present) filledFields.push(field);
    else missingFields.push(field);
  };
  consider('customerName', draft.customerName);
  consider('customerPhone', draft.customerPhone);
  consider('customerEmail', draft.customerEmail);
  consider('address', draft.address);
  consider('serviceTitanUrl', draft.serviceTitanUrl);
  consider('jobSummary', draft.jobSummary);
  consider('notes', draft.notes);
  consider('createdDate', draft.createdDate);
  consider('neededByDate', draft.neededByDate);
  consider('isUrgent', draft.isUrgent);
  consider('podiumContactUid', draft.podiumContactUid);
  consider('podiumConversationUid', draft.podiumConversationUid);

  const filledLabels = filledFields.map((field) => PLUMBING_AUTOFILL_FIELD_LABELS[field]);
  const missingLabels = missingFields
    .filter((field) => field !== 'isUrgent' && field !== 'podiumContactUid' && field !== 'podiumConversationUid')
    .map((field) => PLUMBING_AUTOFILL_FIELD_LABELS[field]);
  const summaryParts = [
    filledLabels.length > 0 ? `Filled ${filledLabels.join(', ')}.` : 'No plumbing fields could be filled.',
    missingLabels.length > 0 ? `Not found: ${missingLabels.join(', ')}.` : '',
  ].filter(Boolean);

  return {
    draft,
    filledFields,
    missingFields,
    summary: summaryParts.join(' '),
  };
}

function summarizeDraft(draft: PlumbingPodiumAutofillDraft): PlumbingPodiumAutofillResult {
  const filledFields: PlumbingAutofillField[] = [];
  const missingFields: PlumbingAutofillField[] = [];
  const consider = (field: PlumbingAutofillField, value: string | boolean) => {
    const present = typeof value === 'boolean' ? value : Boolean(String(value || '').trim());
    if (present) filledFields.push(field);
    else missingFields.push(field);
  };
  consider('customerName', draft.customerName);
  consider('customerPhone', draft.customerPhone);
  consider('customerEmail', draft.customerEmail);
  consider('address', draft.address);
  consider('serviceTitanUrl', draft.serviceTitanUrl);
  consider('jobSummary', draft.jobSummary);
  consider('notes', draft.notes);
  consider('createdDate', draft.createdDate);
  consider('neededByDate', draft.neededByDate);
  consider('isUrgent', draft.isUrgent);
  consider('podiumContactUid', draft.podiumContactUid);
  consider('podiumConversationUid', draft.podiumConversationUid);
  const filledLabels = filledFields.map((field) => PLUMBING_AUTOFILL_FIELD_LABELS[field]);
  const missingLabels = missingFields
    .filter((field) => field !== 'isUrgent' && field !== 'podiumContactUid' && field !== 'podiumConversationUid')
    .map((field) => PLUMBING_AUTOFILL_FIELD_LABELS[field]);
  return {
    draft,
    filledFields,
    missingFields,
    summary: [
      filledLabels.length > 0 ? `Filled ${filledLabels.join(', ')}.` : 'No plumbing fields could be filled.',
      missingLabels.length > 0 ? `Not found: ${missingLabels.join(', ')}.` : '',
    ]
      .filter(Boolean)
      .join(' '),
  };
}

function overlayJobFields(
  mapped: PlumbingPodiumAutofillResult,
  job: PodiumJobReadResult,
  sourceUrl: string
): PlumbingPodiumAutofillResult {
  const draft = { ...mapped.draft };
  if (job.customerName && !draft.customerName) {
    draft.customerName = clampStr(job.customerName, VALIDATION_LIMITS.nameMax);
  }
  if (job.customerPhone && !draft.customerPhone) {
    draft.customerPhone = clampStr(job.customerPhone, VALIDATION_LIMITS.phoneMax);
  }
  if (job.customerEmail && !draft.customerEmail) {
    draft.customerEmail = clampStr(job.customerEmail, VALIDATION_LIMITS.emailMax);
  }
  if (job.address) draft.address = clampStr(job.address, VALIDATION_LIMITS.addressMax);
  const jobSummary = [job.title, job.description, job.jobType ? `Job type: ${job.jobType}` : '']
    .filter(Boolean)
    .join('\n')
    .trim();
  if (jobSummary) {
    draft.jobSummary = clampStr(jobSummary, VALIDATION_LIMITS.jobSummaryMax);
  }
  if (job.notes) {
    draft.notes = clampStr(
      draft.notes ? `${job.notes}\n${draft.notes}` : job.notes,
      VALIDATION_LIMITS.leadNotesMax
    );
  }
  if (job.scheduledDate) draft.neededByDate = clampDateStr(job.scheduledDate);
  if (job.createdAt && !draft.createdDate) {
    draft.createdDate = clampDateStr(job.createdAt.slice(0, 10));
  }
  if (sourceUrl) {
    draft.serviceTitanUrl = sourceUrl;
    draft.podiumUrl = draft.podiumUrl || sourceUrl;
  }
  if (job.contactUid && !draft.podiumContactUid) {
    draft.podiumContactUid = clampStr(job.contactUid, 80);
  }
  if (job.conversationUid && !draft.podiumConversationUid) {
    draft.podiumConversationUid = clampStr(job.conversationUid, 80);
  }
  if (job.jobType && !draft.requestedServiceType) draft.requestedServiceType = job.jobType;
  return summarizeDraft(draft);
}

export async function autofillPlumbingFromPodiumLink(link: string): Promise<PlumbingPodiumAutofillResult> {
  const parsed = parsePodiumLink(link);
  if (parsed.isJobLink && !parsed.jobUid) {
    throw new PodiumReadError(
      400,
      'This Podium jobs page does not include a selected job. Open the job in Podium and paste that link instead.'
    );
  }
  if (!parsedPodiumLinkHasUid(parsed) && !parsed.isJobLink) {
    throw new PodiumReadError(
      400,
      'That link is not a recognized Podium conversation, contact, or job link. Paste a Podium inbox, contact, or job URL, or a Podium uid.'
    );
  }

  if (parsed.jobUid) {
    const job = await readPodiumJobForPlumbing(parsed.jobUid);
    if (!job.contactUid && !job.address && !job.description && !job.title) {
      throw new PodiumReadError(404, PODIUM_JOB_LINK_UNAVAILABLE_ERROR);
    }
    let mapped: PlumbingPodiumAutofillResult;
    if (job.contactUid) {
      try {
        const source = await readPodiumPlumbingSource({
          contactUid: job.contactUid,
          conversationUid: job.conversationUid,
          locationUid: parsed.locationUid || job.locationUid,
        });
        mapped = mapPodiumDataToPlumbingFields({
          ...source,
          messages: [],
        });
      } catch (err) {
        console.warn(
          'Podium job contact conversation lookup skipped:',
          err instanceof Error ? err.message : err
        );
        mapped = mapPodiumDataToPlumbingFields({
          contactUid: job.contactUid,
          conversationUid: '',
          locationUid: job.locationUid,
          name: job.customerName,
          phone: job.customerPhone,
          email: job.customerEmail,
          extraPhones: [],
          extraEmails: [],
          address: job.address,
          properties: [],
          customFields: [],
          createdAt: job.createdAt,
          messages: [],
          podiumUrl: parsed.sourceUrl,
        });
      }
    } else {
      mapped = mapPodiumDataToPlumbingFields({
        contactUid: '',
        conversationUid: '',
        locationUid: job.locationUid,
        name: job.customerName,
        phone: job.customerPhone,
        email: job.customerEmail,
        extraPhones: [],
        extraEmails: [],
        address: job.address,
        properties: [],
        customFields: [],
        createdAt: job.createdAt,
        messages: [],
        podiumUrl: parsed.sourceUrl,
      });
    }
    return overlayJobFields(mapped, job, parsed.sourceUrl);
  }

  const source = await readPodiumPlumbingSource({
    conversationUid: parsed.conversationUid,
    contactUid: parsed.contactUid,
    rawUid: parsed.rawUid,
    locationUid: parsed.locationUid,
  });
  return mapPodiumDataToPlumbingFields(source);
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function registerPlumbingPodiumAutofillRoutes(app: Express): void {
  app.post('/api/plumbing/podium-autofill', async (req: Request, res: Response) => {
    const salesLeadCountBefore = listDocs('salesLeads').length;
    try {
      const body = (req.body || {}) as { link?: unknown; podiumUrl?: unknown; url?: unknown };
      const link = String(body.link || body.podiumUrl || body.url || '').trim();
      if (!link) {
        sendError(res, 400, 'Paste a Podium link first.');
        return;
      }
      const result = await autofillPlumbingFromPodiumLink(link);
      const salesLeadCountAfter = listDocs('salesLeads').length;
      if (salesLeadCountAfter !== salesLeadCountBefore) {
        sendError(res, 500, 'Plumbing Podium autofill refused to change Sales CRM.');
        return;
      }
      res.json(result);
    } catch (err) {
      if (err instanceof PodiumReadError) {
        sendError(res, err.status, err.message);
        return;
      }
      const message = err instanceof Error ? err.message : 'Could not read that Podium link.';
      const status = /not connected|blocked|Test Location A|Monomoy Mechanical/i.test(message) ? 409 : 502;
      sendError(res, status, message);
    }
  });
}
