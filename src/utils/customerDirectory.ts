import { InstallJob, PlumbingLead, SalesLead, SalesLeadEstimate } from '../types/hvac';
import { resolvePodiumUrl } from './podium';

export type CustomerSourceKind = 'lead' | 'job' | 'plumbing';

export interface CustomerEstimateRef {
  id: string;
  title: string;
  amount: number;
  estimateNumber: string;
  podiumUrl: string;
  source: 'lead_estimate' | 'sold_job';
  leadId?: string;
  jobId?: string;
  statusLabel: string;
}

export interface CustomerDirectoryEntry {
  key: string;
  customerName: string;
  address: string;
  customerPhone: string;
  customerEmail: string;
  podiumUrl: string;
  salesRep: string;
  notes: string;
  leadIds: string[];
  jobIds: string[];
  plumbingIds: string[];
  estimates: CustomerEstimateRef[];
  sources: CustomerSourceKind[];
}

export function normalizeCustomerKey(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, ' ');
}

function pickFirst(...values: Array<string | undefined>): string {
  for (const value of values) {
    if (value && value.trim()) return value.trim();
  }
  return '';
}

function jobStatusLabel(job: InstallJob): string {
  if (job.status === 'completed') return 'Completed';
  if (job.status === 'cancelled') return 'Cancelled';
  if (job.startDate.trim()) return 'Scheduled';
  if (job.jobType === 'Pending Estimate Import') return 'Pending Import';
  return 'Sold';
}

export function buildCustomerDirectory(params: {
  salesLeads?: SalesLead[];
  installJobs?: InstallJob[];
  plumbingLeads?: PlumbingLead[];
}): CustomerDirectoryEntry[] {
  const map = new Map<string, CustomerDirectoryEntry>();

  const ensure = (name: string): CustomerDirectoryEntry | null => {
    const key = normalizeCustomerKey(name);
    if (!key) return null;
    const existing = map.get(key);
    if (existing) return existing;
    const created: CustomerDirectoryEntry = {
      key,
      customerName: name.trim(),
      address: '',
      customerPhone: '',
      customerEmail: '',
      podiumUrl: '',
      salesRep: '',
      notes: '',
      leadIds: [],
      jobIds: [],
      plumbingIds: [],
      estimates: [],
      sources: [],
    };
    map.set(key, created);
    return created;
  };

  for (const lead of params.salesLeads || []) {
    const entry = ensure(lead.customerName);
    if (!entry) continue;
    if (!entry.sources.includes('lead')) entry.sources.push('lead');
    if (!entry.leadIds.includes(lead.id)) entry.leadIds.push(lead.id);
    entry.address = pickFirst(entry.address, lead.address);
    entry.customerPhone = pickFirst(entry.customerPhone, lead.customerPhone);
    entry.customerEmail = pickFirst(entry.customerEmail, lead.customerEmail);
    entry.salesRep = pickFirst(entry.salesRep, lead.salesRep);
    entry.notes = pickFirst(entry.notes, lead.notes);
    entry.podiumUrl = pickFirst(entry.podiumUrl, lead.podiumPageUrl, lead.estimatePageUrl);
    for (const estimate of lead.estimates || []) {
      entry.estimates.push(leadEstimateRef(lead, estimate));
      if (!entry.podiumUrl) {
        entry.podiumUrl = pickFirst(estimate.podiumUrl, estimate.serviceTitanUrl);
      }
    }
  }

  for (const job of params.installJobs || []) {
    const entry = ensure(job.customerName);
    if (!entry) continue;
    if (!entry.sources.includes('job')) entry.sources.push('job');
    if (!entry.jobIds.includes(job.id)) entry.jobIds.push(job.id);
    entry.address = pickFirst(entry.address, job.address);
    entry.customerPhone = pickFirst(entry.customerPhone, job.customerPhone);
    entry.customerEmail = pickFirst(entry.customerEmail, job.customerEmail);
    entry.salesRep = pickFirst(entry.salesRep, job.soldBy);
    entry.notes = pickFirst(entry.notes, job.notes);
    entry.podiumUrl = pickFirst(entry.podiumUrl, job.podiumUrl, job.serviceTitanUrl);
    const alreadyListed = entry.estimates.some((est) => {
      if (est.jobId === job.id) return true;
      if (
        est.estimateNumber &&
        job.estimateNumber &&
        est.estimateNumber === job.estimateNumber
      ) {
        return true;
      }
      if (job.saleAmount && est.amount && Math.abs(est.amount - job.saleAmount) < 1) {
        const jobTitle = (job.acceptedEquipment || '').trim().toLowerCase();
        const estTitle = (est.title || '').trim().toLowerCase();
        if (!jobTitle || !estTitle) return job.jobType === 'Pending Estimate Import';
        return jobTitle.includes(estTitle) || estTitle.includes(jobTitle);
      }
      return false;
    });
    if (!alreadyListed) {
      entry.estimates.push({
        id: `job_${job.id}`,
        title: job.acceptedEquipment?.trim() || job.jobType || 'Sold estimate',
        amount: job.saleAmount || 0,
        estimateNumber: job.estimateNumber || '',
        podiumUrl: resolvePodiumUrl(job.podiumUrl, job.serviceTitanUrl, entry.podiumUrl),
        source: 'sold_job',
        jobId: job.id,
        statusLabel: jobStatusLabel(job),
      });
    }
  }

  for (const lead of params.plumbingLeads || []) {
    const entry = ensure(lead.customerName);
    if (!entry) continue;
    if (!entry.sources.includes('plumbing')) entry.sources.push('plumbing');
    if (!entry.plumbingIds.includes(lead.id)) entry.plumbingIds.push(lead.id);
    entry.address = pickFirst(entry.address, lead.address);
    entry.customerPhone = pickFirst(entry.customerPhone, lead.customerPhone);
    entry.customerEmail = pickFirst(entry.customerEmail, lead.customerEmail);
    entry.notes = pickFirst(entry.notes, lead.notes, lead.jobSummary);
    entry.podiumUrl = pickFirst(entry.podiumUrl, lead.podiumUrl, lead.serviceTitanUrl);
  }

  return Array.from(map.values()).sort((a, b) => a.customerName.localeCompare(b.customerName));
}

function leadEstimateRef(lead: SalesLead, estimate: SalesLeadEstimate): CustomerEstimateRef {
  const sold = Array.isArray(lead.soldEstimateIds) && lead.soldEstimateIds.includes(estimate.id);
  return {
    id: estimate.id,
    title: estimate.title || 'Estimate',
    amount: estimate.amount || 0,
    estimateNumber: estimate.estimateNumber || '',
    podiumUrl: resolvePodiumUrl(
      estimate.podiumUrl,
      estimate.serviceTitanUrl,
      lead.podiumPageUrl,
      lead.estimatePageUrl
    ),
    source: 'lead_estimate',
    leadId: lead.id,
    statusLabel: sold ? 'Sold' : lead.status === 'lost' ? 'Lost' : 'Unsold',
  };
}

export function searchCustomerDirectory(
  directory: CustomerDirectoryEntry[],
  query: string,
  limit = 12
): CustomerDirectoryEntry[] {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return directory.slice(0, limit);
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  return directory
    .filter((entry) => {
      const haystack = [
        entry.customerName,
        entry.address,
        entry.customerPhone,
        entry.customerEmail,
        entry.salesRep,
        entry.notes,
        ...entry.estimates.map((est) => `${est.title} ${est.estimateNumber}`),
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((token) => haystack.includes(token));
    })
    .slice(0, limit);
}

export function findCustomerByName(
  directory: CustomerDirectoryEntry[],
  name: string
): CustomerDirectoryEntry | null {
  const key = normalizeCustomerKey(name);
  if (!key) return null;
  return directory.find((entry) => entry.key === key) || null;
}
