import type { Request } from 'express';
import {
  isCompanyEmailAddress,
  normalizeEmailAddress,
} from '../src/utils/companyEmail.ts';
import { listEstimates, listDocs, getMicrosoftTokens } from './store.ts';
import { listMicrosoftCompanyDirectoryUsers } from './microsoft.ts';
import { listPodiumCompanyDirectoryUsers } from './podium.ts';

export type CompanyEmailSource = 'podium' | 'microsoft' | 'app';

export interface CompanyEmailRecipient {
  email: string;
  name: string;
  sources: CompanyEmailSource[];
}

export interface CompanyEmailDirectory {
  recipients: CompanyEmailRecipient[];
  sources: {
    podium: { ok: boolean; count: number; error: string | null };
    microsoft: { ok: boolean; count: number; error: string | null };
    app: { ok: boolean; count: number; error: string | null };
  };
}

interface Candidate {
  email: string;
  name: string;
  source: CompanyEmailSource;
}

function displayName(value: string, email: string): string {
  const name = value.trim();
  if (!name || name.toLowerCase() === 'podium lead') return email;
  return name;
}

function addCandidate(map: Map<string, CompanyEmailRecipient>, candidate: Candidate): void {
  if (!isCompanyEmailAddress(candidate.email)) return;
  const email = normalizeEmailAddress(candidate.email);
  const existing = map.get(email);
  if (!existing) {
    map.set(email, {
      email,
      name: displayName(candidate.name, email),
      sources: [candidate.source],
    });
    return;
  }
  if (!existing.sources.includes(candidate.source)) {
    existing.sources.push(candidate.source);
  }
  const nextName = displayName(candidate.name, email);
  if (existing.name === existing.email && nextName !== email) {
    existing.name = nextName;
  } else if (candidate.source === 'podium' && nextName !== email) {
    existing.name = nextName;
  }
}

function collectStoredAppEmails(): Candidate[] {
  const found: Candidate[] = [];
  const collections: Array<'salesLeads' | 'plumbingLeads' | 'installJobs'> = [
    'salesLeads',
    'plumbingLeads',
    'installJobs',
  ];
  for (const collection of collections) {
    for (const row of listDocs(collection)) {
      const email = String(row.data.customerEmail || row.data.email || '').trim();
      if (!email) continue;
      found.push({
        email,
        name: String(row.data.customerName || row.data.name || '').trim(),
        source: 'app',
      });
    }
  }
  for (const estimate of listEstimates()) {
    const email = String(estimate.data.customerEmail || '').trim();
    if (!email) continue;
    found.push({
      email,
      name: String(estimate.data.customerName || estimate.customerName || '').trim(),
      source: 'app',
    });
  }
  const microsoft = getMicrosoftTokens();
  if (microsoft?.userEmail) {
    found.push({
      email: microsoft.userEmail,
      name: microsoft.displayName || microsoft.userEmail,
      source: 'app',
    });
  }
  return found;
}

function actorCandidate(req: Request): Candidate | null {
  const actor = (req as Request & { actor?: { name?: string; email?: string } }).actor;
  const email = String(actor?.email || '').trim();
  if (!email) return null;
  return {
    email,
    name: String(actor?.name || email).trim(),
    source: 'app',
  };
}

export async function loadCompanyEmailDirectory(req: Request): Promise<CompanyEmailDirectory> {
  const map = new Map<string, CompanyEmailRecipient>();
  const sources: CompanyEmailDirectory['sources'] = {
    podium: { ok: false, count: 0, error: null },
    microsoft: { ok: false, count: 0, error: null },
    app: { ok: false, count: 0, error: null },
  };

  try {
    const podiumUsers = await listPodiumCompanyDirectoryUsers();
    sources.podium.ok = podiumUsers.ok;
    sources.podium.error = podiumUsers.error;
    for (const user of podiumUsers.users) {
      addCandidate(map, { email: user.email, name: user.name, source: 'podium' });
    }
    sources.podium.count = podiumUsers.users.filter((user) => isCompanyEmailAddress(user.email)).length;
  } catch (err) {
    sources.podium.error = err instanceof Error ? err.message : 'Unable to list Podium users.';
  }

  try {
    const microsoftUsers = await listMicrosoftCompanyDirectoryUsers();
    sources.microsoft.ok = microsoftUsers.ok;
    sources.microsoft.error = microsoftUsers.error;
    for (const user of microsoftUsers.users) {
      addCandidate(map, { email: user.email, name: user.name, source: 'microsoft' });
    }
    sources.microsoft.count = microsoftUsers.users.filter((user) => isCompanyEmailAddress(user.email)).length;
  } catch (err) {
    sources.microsoft.error = err instanceof Error ? err.message : 'Unable to list Microsoft 365 users.';
  }

  try {
    const stored = collectStoredAppEmails();
    const actor = actorCandidate(req);
    if (actor) stored.push(actor);
    for (const candidate of stored) {
      addCandidate(map, candidate);
    }
    sources.app.ok = true;
    sources.app.count = stored.filter((item) => isCompanyEmailAddress(item.email)).length;
  } catch (err) {
    sources.app.error = err instanceof Error ? err.message : 'Unable to read stored company emails.';
  }

  const recipients = [...map.values()].sort((a, b) => {
    const nameCmp = a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
    return nameCmp !== 0 ? nameCmp : a.email.localeCompare(b.email);
  });

  return { recipients, sources };
}
