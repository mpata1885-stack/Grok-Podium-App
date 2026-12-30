import type { JasonScheduleEvent } from './jasonScheduleSync.ts';
import { JASON_SCHEDULE_TIME_ZONE, startOfTodayInNewYork } from './jasonScheduleSync.ts';
import { deleteDoc, listDocs, putDoc } from './store.ts';

export const JASON_FUTURE_SOURCE = 'Podium (Jason job)';

function nyDateString(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: JASON_SCHEDULE_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function addDaysYmd(ymd: string, days: number): string {
  const [year, month, day] = ymd.split('-').map(Number);
  const next = new Date(Date.UTC(year, (month || 1) - 1, (day || 1) + days));
  return next.toISOString().slice(0, 10);
}

export function jasonFutureLeadId(jobUid: string, visitUid: string): string {
  const key = (jobUid || visitUid).trim();
  return key ? `jason-job-${key}` : '';
}

export function shouldPromoteJasonFutureLead(jobDate: string, now = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jobDate)) return false;
  return nyDateString(now) >= addDaysYmd(jobDate, 1);
}

function findExistingJasonLead(jobUid: string, visitUid: string) {
  return listDocs('salesLeads').find((row) => {
    const storedJob = String(row.data.podiumJobUid || '').trim();
    const storedVisit = String(row.data.podiumVisitUid || '').trim();
    return (jobUid && storedJob === jobUid) || (visitUid && storedVisit === visitUid);
  });
}

export function promoteDueJasonFutureLeads(now = new Date()): number {
  let promoted = 0;
  for (const row of listDocs('salesLeads')) {
    if (row.data.jasonFuture !== true) continue;
    const jobDate = String(row.data.jasonJobDate || '').trim();
    if (!shouldPromoteJasonFutureLead(jobDate, now)) continue;
    putDoc('salesLeads', row.id, {
      ...row.data,
      jasonFuture: false,
      updatedAt: new Date().toISOString(),
    });
    promoted += 1;
  }
  if (promoted > 0) {
    console.log('Jason Future CRM leads moved to Sales Leads', { promoted });
  }
  return promoted;
}

export function syncJasonFutureLeadsFromSchedule(events: JasonScheduleEvent[], now = new Date()): {
  created: number;
  updated: number;
  removed: number;
  promoted: number;
} {
  const promoted = promoteDueJasonFutureLeads(now);
  const today = nyDateString(startOfTodayInNewYork(now));
  const seen = new Set<string>();
  let created = 0;
  let updated = 0;
  let removed = 0;

  for (const event of events) {
    const jobUid = String(event.jobUid || '').trim();
    const visitUid = String(event.visitUid || '').trim();
    const jobDate = nyDateString(event.start);
    if (!jobDate || jobDate < today) continue;
    const id = jasonFutureLeadId(jobUid, visitUid);
    if (!id) continue;
    seen.add(id);
    if (jobUid) seen.add(jasonFutureLeadId(jobUid, ''));
    if (visitUid) seen.add(`jason-job-${visitUid}`);

    const existing = findExistingJasonLead(jobUid, visitUid);
    if (existing && existing.data.jasonFuture !== true) {
      continue;
    }

    const incomingName = String(event.customerName || '').trim();
    const existingName = String(existing?.data.customerName || '').trim();
    const title = String(event.title || event.jobType || '').trim();
    const incomingNameIsTitle = Boolean(title) && incomingName.toLowerCase() === title.toLowerCase();
    const customerName =
      incomingName && !incomingNameIsTitle && incomingName !== 'Customer'
        ? incomingName
        : existingName && existingName.toLowerCase() !== title.toLowerCase()
          ? existingName
          : incomingName || 'Unnamed Lead';
    const payload = {
      ...(existing?.data || {}),
      ownerId: String(existing?.data.ownerId || 'podium'),
      customerName,
      customerPhone: event.phone || String(existing?.data.customerPhone || ''),
      address: event.address || String(existing?.data.address || ''),
      notes: event.notes || '',
      jobType: event.jobType || event.title || '',
      serviceDescription: event.jobType || event.title || '',
      createdDate: String(existing?.data.createdDate || today),
      requestedAppointment: event.start,
      jasonJobDate: jobDate,
      jasonJobStart: event.start,
      podiumJobUid: jobUid,
      podiumVisitUid: visitUid,
      podiumPageUrl: event.podiumUrl,
      estimatePageUrl: event.podiumUrl,
      source: JASON_FUTURE_SOURCE,
      crmBoard: 'sales_crm',
      jasonFuture: true,
      status: existing?.data.status || 'open',
      estimates: Array.isArray(existing?.data.estimates) ? existing.data.estimates : [],
      salesRep: 'Jason',
      updatedAt: new Date().toISOString(),
    };
    putDoc('salesLeads', existing?.id || id, payload);
    if (existing) updated += 1;
    else created += 1;
  }

  for (const row of listDocs('salesLeads')) {
    if (row.data.jasonFuture !== true) continue;
    const jobUid = String(row.data.podiumJobUid || '').trim();
    const visitUid = String(row.data.podiumVisitUid || '').trim();
    const id = jasonFutureLeadId(jobUid, visitUid) || row.id;
    if (seen.has(row.id) || seen.has(id)) continue;
    const jobDate = String(row.data.jasonJobDate || '').trim();
    if (shouldPromoteJasonFutureLead(jobDate, now)) {
      putDoc('salesLeads', row.id, {
        ...row.data,
        jasonFuture: false,
        updatedAt: new Date().toISOString(),
      });
      continue;
    }
    deleteDoc('salesLeads', row.id);
    removed += 1;
  }

  console.log('Jason Future CRM sync', { created, updated, removed, promoted, eventCount: events.length });
  return { created, updated, removed, promoted };
}
