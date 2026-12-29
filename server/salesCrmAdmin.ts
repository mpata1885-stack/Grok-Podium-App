import type { Express, Request, Response } from 'express';
import { SalesLeadEstimate, VALIDATION_LIMITS } from '../src/types/hvac.ts';
import {
  clampDateStr,
  clampPhone,
  clampSalesLeadStatus,
  clampStr,
  defaultTodayStr,
  makeDocId,
  nowIso,
  sanitizeSalesEstimates,
} from './sanitize.ts';
import {
  deleteDoc,
  listDocs,
  patchDoc,
  putDoc,
  SHARED_WORKSPACE_ID,
} from './store.ts';

export const SALES_CRM_CLEAR_CONFIRM = 'DELETE_ALL_SALES_CRM_LEADS';

const SYSTEM_OWNER_ID = 'sales-crm-admin';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

function sourceKey(value: unknown): string {
  return String(value || '')
    .trim()
    .toLowerCase();
}

export function isProtectedThirdPartyLead(data: Record<string, unknown>): boolean {
  const source = sourceKey(data.source);
  if (source === 'angi' || source === 'scorpion') return true;
  if (String(data.angiJobNumber || '').trim()) return true;
  if (String(data.angiLeadId || '').trim()) return true;
  if (String(data.scorpionDedupeKey || '').trim()) return true;
  if (String(data.crmBoard || '').trim() === 'third_party') return true;
  return false;
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    const text = String(value ?? '').trim();
    if (text) return text;
  }
  return '';
}

function optionalNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value.replace(/[^0-9.-]/g, ''));
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function externalIds(input: Record<string, unknown>): {
  serviceTitanCustomerId: string;
  serviceTitanJobId: string;
  serviceTitanEstimateId: string;
} {
  return {
    serviceTitanCustomerId: clampStr(firstString(input.serviceTitanCustomerId, input.customerId), 80),
    serviceTitanJobId: clampStr(firstString(input.serviceTitanJobId, input.jobId), 80),
    serviceTitanEstimateId: clampStr(firstString(input.serviceTitanEstimateId, input.estimateId), 80),
  };
}

function findLeadByExternalIds(ids: {
  serviceTitanCustomerId: string;
  serviceTitanJobId: string;
  serviceTitanEstimateId: string;
}): { id: string; data: Record<string, unknown> } | null {
  if (!ids.serviceTitanCustomerId && !ids.serviceTitanJobId && !ids.serviceTitanEstimateId) {
    return null;
  }
  for (const row of listDocs('salesLeads')) {
    if (isProtectedThirdPartyLead(row.data)) continue;
    if (
      ids.serviceTitanEstimateId &&
      String(row.data.serviceTitanEstimateId || '') === ids.serviceTitanEstimateId
    ) {
      return row;
    }
    if (ids.serviceTitanJobId && String(row.data.serviceTitanJobId || '') === ids.serviceTitanJobId) {
      return row;
    }
    if (
      ids.serviceTitanCustomerId &&
      String(row.data.serviceTitanCustomerId || '') === ids.serviceTitanCustomerId
    ) {
      return row;
    }
  }
  return null;
}

function estimateFromImport(input: Record<string, unknown>): SalesLeadEstimate[] {
  if (Array.isArray(input.estimates) && input.estimates.length > 0) {
    return sanitizeSalesEstimates(input.estimates);
  }
  const estimateNumber = clampStr(
    firstString(input.estimateNumber, input.serviceTitanEstimateNumber).replace(/^#+/, ''),
    VALIDATION_LIMITS.estimateNumberMax
  );
  const amount = optionalNumber(
    input.estimateTotal ?? input.serviceTitanEstimateTotal ?? input.amount ?? input.total
  );
  const createdDate = clampDateStr(
    firstString(input.estimateCreatedDate, input.serviceTitanEstimateCreatedDate, input.createdDate)
  );
  const status = clampStr(
    firstString(input.estimateStatus, input.serviceTitanEstimateStatus),
    40
  );
  if (!estimateNumber && amount === undefined && !createdDate && !status) return [];
  const estimate: SalesLeadEstimate = {
    id: firstString(input.serviceTitanEstimateId, input.estimateId) || `est_${Date.now().toString(36)}`,
    title: estimateNumber ? `Estimate #${estimateNumber}` : 'ServiceTitan Estimate',
    amount: amount !== undefined && amount >= 0 ? Math.min(10000000, Math.round(amount * 100) / 100) : 0,
    serviceTitanUrl: '',
    podiumUrl: '',
  };
  if (estimateNumber) estimate.estimateNumber = estimateNumber;
  if (createdDate) estimate.createdDate = createdDate;
  if (status) estimate.status = status;
  return [estimate];
}

function buildLeadPayload(
  input: Record<string, unknown>,
  existing?: Record<string, unknown>
): Record<string, unknown> {
  const ids = externalIds(input);
  const ts = nowIso();
  const estimates = estimateFromImport(input);
  const name = clampStr(firstString(input.name, input.customerName), VALIDATION_LIMITS.nameMax);
  const payload: Record<string, unknown> = {
    ownerId: String(existing?.ownerId || SYSTEM_OWNER_ID),
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: name || String(existing?.customerName || '') || 'Unnamed Lead',
    customerPhone: clampPhone(
      firstString(input.phone, input.customerPhone) || String(existing?.customerPhone || ''),
      VALIDATION_LIMITS.phoneMax
    ),
    customerEmail: clampStr(
      firstString(input.email, input.customerEmail) || String(existing?.customerEmail || ''),
      VALIDATION_LIMITS.emailMax
    ),
    address: clampStr(
      firstString(input.address) || String(existing?.address || ''),
      VALIDATION_LIMITS.addressMax
    ),
    createdDate:
      clampDateStr(firstString(input.createdDate, input.estimateCreatedDate)) ||
      String(existing?.createdDate || '') ||
      defaultTodayStr(),
    notes: clampStr(
      firstString(input.notes) || String(existing?.notes || ''),
      VALIDATION_LIMITS.leadNotesMax
    ),
    estimatePageUrl: String(existing?.estimatePageUrl || ''),
    podiumPageUrl: String(existing?.podiumPageUrl || ''),
    estimates: estimates.length > 0 ? estimates : Array.isArray(existing?.estimates) ? existing.estimates : [],
    status: clampSalesLeadStatus(firstString(input.status) || String(existing?.status || 'open')),
    source: clampStr(firstString(input.source) || String(existing?.source || '') || 'ServiceTitan', 40),
    leadTag:
      (estimates.length > 0 ? estimates : Array.isArray(existing?.estimates) ? existing.estimates : []).length === 0
        ? 'no_estimate'
        : String(existing?.leadTag || 'no_reply'),
    updatedAt: ts,
  };
  if (!existing) payload.createdAt = ts;
  if (ids.serviceTitanCustomerId) payload.serviceTitanCustomerId = ids.serviceTitanCustomerId;
  else if (existing?.serviceTitanCustomerId) payload.serviceTitanCustomerId = existing.serviceTitanCustomerId;
  if (ids.serviceTitanJobId) payload.serviceTitanJobId = ids.serviceTitanJobId;
  else if (existing?.serviceTitanJobId) payload.serviceTitanJobId = existing.serviceTitanJobId;
  if (ids.serviceTitanEstimateId) payload.serviceTitanEstimateId = ids.serviceTitanEstimateId;
  else if (existing?.serviceTitanEstimateId) payload.serviceTitanEstimateId = existing.serviceTitanEstimateId;

  const estimateNumber = clampStr(
    firstString(input.estimateNumber, input.serviceTitanEstimateNumber).replace(/^#+/, ''),
    VALIDATION_LIMITS.estimateNumberMax
  );
  if (estimateNumber) payload.serviceTitanEstimateNumber = estimateNumber;
  else if (existing?.serviceTitanEstimateNumber) {
    payload.serviceTitanEstimateNumber = existing.serviceTitanEstimateNumber;
  }

  const estimateTotal = optionalNumber(input.estimateTotal ?? input.serviceTitanEstimateTotal ?? input.total);
  if (estimateTotal !== undefined) payload.serviceTitanEstimateTotal = estimateTotal;
  else if (typeof existing?.serviceTitanEstimateTotal === 'number') {
    payload.serviceTitanEstimateTotal = existing.serviceTitanEstimateTotal;
  }

  const estimateCreatedDate = clampDateStr(
    firstString(input.estimateCreatedDate, input.serviceTitanEstimateCreatedDate)
  );
  if (estimateCreatedDate) payload.serviceTitanEstimateCreatedDate = estimateCreatedDate;
  else if (existing?.serviceTitanEstimateCreatedDate) {
    payload.serviceTitanEstimateCreatedDate = existing.serviceTitanEstimateCreatedDate;
  }

  const estimateStatus = clampStr(firstString(input.estimateStatus, input.serviceTitanEstimateStatus), 40);
  if (estimateStatus) payload.serviceTitanEstimateStatus = estimateStatus;
  else if (existing?.serviceTitanEstimateStatus) {
    payload.serviceTitanEstimateStatus = existing.serviceTitanEstimateStatus;
  }

  if (existing) {
    for (const key of [
      'called',
      'texted',
      'voicemail',
      'emailed',
      'followUpDate',
      'isHot',
      'salesRep',
      'hasMassSaveRebate',
      'massSaveRebateAmount',
      'photoCount',
      'soldEstimateIds',
      'lat',
      'lng',
    ]) {
      if (existing[key] !== undefined && payload[key] === undefined) payload[key] = existing[key];
    }
  }
  return payload;
}

export function exportSalesCrmLeads(): Array<Record<string, unknown>> {
  return listDocs('salesLeads').map((row) => ({ id: row.id, ...row.data }));
}

export function clearSalesCrmLeads(): {
  deleted: number;
  kept: number;
  remaining: number;
  deletedIds: string[];
  keptIds: string[];
} {
  const deletedIds: string[] = [];
  const keptIds: string[] = [];
  for (const row of listDocs('salesLeads')) {
    if (isProtectedThirdPartyLead(row.data)) {
      keptIds.push(row.id);
      continue;
    }
    if (deleteDoc('salesLeads', row.id)) deletedIds.push(row.id);
  }
  return {
    deleted: deletedIds.length,
    kept: keptIds.length,
    remaining: listDocs('salesLeads').length,
    deletedIds,
    keptIds,
  };
}

export function importSalesCrmLeads(raw: unknown): {
  created: number;
  updated: number;
  skipped: number;
  leads: Array<{ id: string; created: boolean }>;
} {
  const rows = Array.isArray(raw)
    ? raw
    : Array.isArray(asRecord(raw).leads)
      ? (asRecord(raw).leads as unknown[])
      : null;
  if (!rows) {
    throw new Error('Import body must be an array of lead objects.');
  }
  let created = 0;
  let updated = 0;
  let skipped = 0;
  const leads: Array<{ id: string; created: boolean }> = [];
  for (const item of rows) {
    const input = asRecord(item);
    const ids = externalIds(input);
    const name = firstString(input.name, input.customerName);
    if (!name && !ids.serviceTitanCustomerId && !ids.serviceTitanJobId && !ids.serviceTitanEstimateId) {
      skipped += 1;
      continue;
    }
    const existing = findLeadByExternalIds(ids);
    if (existing) {
      const payload = buildLeadPayload(input, existing.data);
      patchDoc('salesLeads', existing.id, payload);
      updated += 1;
      leads.push({ id: existing.id, created: false });
      continue;
    }
    const id = makeDocId('lead');
    putDoc('salesLeads', id, buildLeadPayload(input));
    created += 1;
    leads.push({ id, created: true });
  }
  return { created, updated, skipped, leads };
}

export function registerSalesCrmAdminRoutes(app: Express): void {
  app.get('/api/sales-crm/leads/export', (_req: Request, res: Response) => {
    const leads = exportSalesCrmLeads();
    res.json({ count: leads.length, leads });
  });

  app.post('/api/sales-crm/leads/clear', (req: Request, res: Response) => {
    const confirm = String(asRecord(req.body).confirm || '');
    if (confirm !== SALES_CRM_CLEAR_CONFIRM) {
      sendError(res, 400, 'Clear requires JSON body {"confirm":"DELETE_ALL_SALES_CRM_LEADS"}.');
      return;
    }
    res.json({ ok: true, ...clearSalesCrmLeads() });
  });

  app.post('/api/sales-crm/leads/import', (req: Request, res: Response) => {
    try {
      const result = importSalesCrmLeads(req.body);
      res.json({ ok: true, ...result });
    } catch (err) {
      sendError(res, 400, err instanceof Error ? err.message : 'Unable to import Sales CRM leads.');
    }
  });
}
