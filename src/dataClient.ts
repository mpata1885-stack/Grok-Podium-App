import type {
  AttachmentMimeType,
  InstallJob,
  LeadPhoto,
  PhotoEntityType,
  PlumbingLead,
  SalesLead,
  Technician,
  Workspace,
} from './types/hvac';

export const DEFAULT_COMPANY_NAME = 'Monomoy Mechanical';
export const SHARED_WORKSPACE_ID = 'monomoy_mechanical_shared';
export const WORKSPACE_REFRESH_EVENT = 'dispatchflow:workspace-refresh';

export function requestWorkspaceRefresh(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new Event(WORKSPACE_REFRESH_EVENT));
}

export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  role: 'admin';
  getIdToken: () => Promise<string>;
}

export interface WorkspaceSnapshot {
  workspace: Workspace;
  technicians: Technician[];
  installJobs: InstallJob[];
  salesLeads: SalesLead[];
  plumbingLeads: PlumbingLead[];
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    credentials: 'include',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
  });
  const payload = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || `Request failed (${res.status})`);
  }
  return payload;
}

export async function fetchSessionUser(): Promise<AppUser> {
  const me = await api<{ uid: string; email: string; displayName: string; role: 'admin' }>('/api/me');
  return {
    uid: me.uid,
    email: me.email,
    displayName: me.displayName,
    role: 'admin',
    getIdToken: async () => '',
  };
}

export async function ensureWorkspaceAndRoster(_uid: string): Promise<{ migratedJobsCount: number }> {
  return api<{ migratedJobsCount: number }>('/api/workspace/bootstrap', { method: 'POST', body: '{}' });
}

export async function fetchWorkspaceSnapshot(): Promise<WorkspaceSnapshot> {
  return api<WorkspaceSnapshot>('/api/workspace/snapshot');
}

export interface PodiumStatus {
  configured: boolean;
  connected: boolean;
  statusLabel: 'Not configured' | 'Ready to connect' | 'Connected';
  locationUid: string;
  locationName?: string;
  blockedLocation?: boolean;
  webhookStatus: string;
  webhookUid: string | null;
  webhookError: string | null;
  lastSyncAt: string | null;
  lastSyncContactsScanned?: number;
  lastSyncContactsKept?: number;
  lastSyncMessage?: string | null;
  recentEventCount: number;
  redirectUri: string;
  webhookUrl: string;
  scopes: string[];
  grantedScopes?: string[];
  hasReadProducts?: boolean;
  hasReadFsmCustomers?: boolean;
  eventTypes: string[];
  requestedEventTypes?: string[];
  pricebookCount?: number;
  pricebookLastSyncAt?: string | null;
  pricebookLastSyncError?: string | null;
  estimateContactFields?: string[];
  syncInProgress?: boolean;
  syncContactsProcessed?: number;
  syncContactsScanned?: number;
  syncPagesProcessed?: number;
  syncConversationsProcessed?: number;
  syncLeadsCreated?: number;
  syncLeadsUpdated?: number;
  podiumLeadIntakePaused?: boolean;
  bringPodiumLeadsIntoSalesCrm?: boolean;
  syncMessage?: string | null;
  syncError?: string | null;
  syncStartedAt?: string | null;
  syncFinishedAt?: string | null;
  recentEvents: Array<{
    id: string;
    eventType: string;
    receivedAt: string;
    processed: boolean;
    leadId: string | null;
    leadCollection: string | null;
  }>;
  syncedLeads: Array<{
    id: string;
    customerName: string;
    customerPhone: string;
    customerEmail: string;
    podiumContactUid: string;
    updatedAt: string;
  }>;
}

export async function fetchPodiumStatus(): Promise<PodiumStatus> {
  return api<PodiumStatus>('/api/podium/status');
}

export async function fetchPodiumLeadIntake(): Promise<{
  podiumLeadIntakePaused: boolean;
  bringPodiumLeadsIntoSalesCrm: boolean;
}> {
  return api('/api/podium/lead-intake');
}

export async function setPodiumLeadIntake(bringPodiumLeadsIntoSalesCrm: boolean): Promise<{
  ok: boolean;
  podiumLeadIntakePaused: boolean;
  bringPodiumLeadsIntoSalesCrm: boolean;
}> {
  return api('/api/podium/lead-intake', {
    method: 'POST',
    body: JSON.stringify({ bringPodiumLeadsIntoSalesCrm }),
  });
}

export async function syncPodiumNow(): Promise<{
  ok: boolean;
  started?: boolean;
  contactsProcessed: number;
  contactsScanned: number;
  conversationsProcessed: number;
  leadsCreated: number;
  leadsUpdated: number;
  message: string;
  lastSyncAt: string | null;
  syncInProgress?: boolean;
  syncError?: string | null;
}> {
  const started = await api<{
    ok: boolean;
    started?: boolean;
    contactsProcessed: number;
    contactsScanned?: number;
    conversationsProcessed: number;
    leadsCreated: number;
    leadsUpdated: number;
    message?: string | null;
    lastSyncAt: string | null;
    syncInProgress?: boolean;
    syncError?: string | null;
  }>('/api/podium/sync', { method: 'POST', body: '{}' });
  if (!started.syncInProgress) {
    return {
      ...started,
      contactsScanned: started.contactsScanned || 0,
      message:
        started.message ||
        `Synced ${started.contactsProcessed} most recent contacts (scanned ${started.contactsScanned || 0} total)`,
    };
  }

  const deadline = Date.now() + 15 * 60 * 1000;
  while (Date.now() < deadline) {
    await new Promise((resolve) => window.setTimeout(resolve, 1200));
    const status = await fetchPodiumStatus();
    if (!status.syncInProgress) {
      if (status.syncError) throw new Error(status.syncError);
      const contactsProcessed = status.syncContactsProcessed || status.lastSyncContactsKept || 0;
      const contactsScanned = status.syncContactsScanned || status.lastSyncContactsScanned || 0;
      return {
        ok: true,
        started: true,
        contactsProcessed,
        contactsScanned,
        conversationsProcessed: status.syncConversationsProcessed || 0,
        leadsCreated: status.syncLeadsCreated || 0,
        leadsUpdated: status.syncLeadsUpdated || 0,
        message:
          status.syncMessage ||
          status.lastSyncMessage ||
          `Synced ${contactsProcessed} most recent contacts (scanned ${contactsScanned} total)`,
        lastSyncAt: status.lastSyncAt,
        syncInProgress: false,
        syncError: status.syncError || null,
      };
    }
  }
  throw new Error('Podium contact sync is still running. Check Podium status for progress.');
}

export async function disconnectPodium(): Promise<void> {
  await api('/api/podium/disconnect', { method: 'POST', body: '{}' });
}

export async function registerPodiumWebhook(): Promise<{
  ok: boolean;
  webhookStatus: string;
  webhookUid: string | null;
  eventTypes: string[];
}> {
  return api('/api/podium/register-webhook', { method: 'POST', body: '{}' });
}

export interface PodiumLocationOption {
  uid: string;
  name: string;
  archived: boolean;
}

export async function fetchPodiumLocations(): Promise<{
  currentLocationUid: string;
  currentLocationName: string;
  blockedCurrentLocation?: boolean;
  locations: PodiumLocationOption[];
}> {
  return api('/api/podium/locations');
}

export async function switchPodiumLocation(locationUid: string): Promise<{
  ok: boolean;
  locationUid: string;
  locationName: string;
  webhookStatus: string;
  webhookError: string | null;
  syncStarted: boolean;
}> {
  return api('/api/podium/location', {
    method: 'POST',
    body: JSON.stringify({ locationUid }),
  });
}

export async function syncPodiumProducts(): Promise<{
  ok: boolean;
  productsProcessed: number;
  upserted: number;
  count: number;
  lastSyncAt: string | null;
  message: string;
  needsReconnect: boolean;
}> {
  return api('/api/podium/sync-products', { method: 'POST', body: '{}' });
}

export async function updateWorkspaceProfile(
  _workspaceId: string,
  updates: Partial<
    Pick<
      Workspace,
      | 'companyName'
      | 'hqAddress'
      | 'hqLat'
      | 'hqLng'
      | 'hqPlaceId'
      | 'hqCoordsCachedAt'
      | 'hasHq'
      | 'seeded'
      | 'jasonPastSalesImportKey'
    >
  >
): Promise<void> {
  await api('/api/workspace', { method: 'PATCH', body: JSON.stringify(updates) });
}

export async function createTechnician(
  _creatorUid: string,
  input: Omit<Technician, 'id' | 'ownerId'>,
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const result = await api<{ id: string }>('/api/technicians', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.id;
}

export async function updateTechnician(
  _workspaceId: string,
  techId: string,
  updates: Partial<Omit<Technician, 'id' | 'ownerId'>>
): Promise<void> {
  await api(`/api/technicians/${encodeURIComponent(techId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export async function removeTechnician(_workspaceId: string, techId: string): Promise<void> {
  await api(`/api/technicians/${encodeURIComponent(techId)}`, { method: 'DELETE' });
}

export async function createInstallJob(
  _creatorUid: string,
  input: Omit<InstallJob, 'id' | 'ownerId'>,
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const result = await api<{ id: string }>('/api/install-jobs', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.id;
}

export async function updateInstallJob(
  _workspaceId: string,
  jobId: string,
  updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
): Promise<void> {
  await api(`/api/install-jobs/${encodeURIComponent(jobId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export async function removeInstallJob(_workspaceId: string, jobId: string): Promise<void> {
  await api(`/api/install-jobs/${encodeURIComponent(jobId)}`, { method: 'DELETE' });
}

export async function createSalesLead(
  _creatorUid: string,
  input: Omit<SalesLead, 'id' | 'ownerId'>,
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const result = await api<{ id: string }>('/api/sales-leads', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.id;
}

export async function updateSalesLead(
  _workspaceId: string,
  leadId: string,
  updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>
): Promise<void> {
  await api(`/api/sales-leads/${encodeURIComponent(leadId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export async function removeSalesLead(_workspaceId: string, leadId: string): Promise<void> {
  await api(`/api/sales-leads/${encodeURIComponent(leadId)}`, { method: 'DELETE' });
}

export async function createPlumbingLead(
  _creatorUid: string,
  input: Omit<PlumbingLead, 'id' | 'ownerId'>,
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const result = await api<{ id: string }>('/api/plumbing-leads', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.id;
}

export async function updatePlumbingLead(
  _workspaceId: string,
  plumbingId: string,
  updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
): Promise<void> {
  await api(`/api/plumbing-leads/${encodeURIComponent(plumbingId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  });
}

export async function removePlumbingLead(_workspaceId: string, plumbingId: string): Promise<void> {
  await api(`/api/plumbing-leads/${encodeURIComponent(plumbingId)}`, { method: 'DELETE' });
}

export function makePhotoEntityKey(entityType: PhotoEntityType, entityId: string): string {
  return `${entityType}_${entityId}`;
}

export async function listEntityPhotos(
  entityType: PhotoEntityType,
  entityId: string
): Promise<LeadPhoto[]> {
  const params = new URLSearchParams({ entityType, entityId });
  const result = await api<{ photos: LeadPhoto[] }>(`/api/photos?${params.toString()}`);
  return result.photos;
}

export async function uploadEntityPhoto(
  _creatorUid: string,
  input: {
    entityType: PhotoEntityType;
    entityId: string;
    fileName: string;
    caption?: string;
    mimeType: AttachmentMimeType;
    dataUrl: string;
    width: number;
    height: number;
    sizeBytes: number;
    uploadedByEmail?: string;
  },
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const result = await api<{ id: string }>('/api/photos', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.id;
}

export async function loadEntityPhotoDataUrl(
  _workspaceId: string,
  photo: Pick<LeadPhoto, 'id' | 'dataUrl' | 'chunkCount'>
): Promise<string> {
  if (photo.dataUrl) return photo.dataUrl;
  const result = await api<{ dataUrl: string }>(`/api/photos/${encodeURIComponent(photo.id)}/data`);
  return result.dataUrl || '';
}

export async function updateEntityPhotoCaption(
  _workspaceId: string,
  photoId: string,
  caption: string
): Promise<void> {
  await api(`/api/photos/${encodeURIComponent(photoId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ caption }),
  });
}

export async function deleteEntityPhoto(
  _workspaceId: string,
  photoId: string,
  _chunkCount: number = 0
): Promise<void> {
  await api(`/api/photos/${encodeURIComponent(photoId)}`, { method: 'DELETE' });
}

export async function syncEntityPhotoCount(
  _workspaceId: string,
  entityType: PhotoEntityType,
  entityId: string,
  count: number
): Promise<void> {
  await api('/api/photos/sync-count', {
    method: 'POST',
    body: JSON.stringify({ entityType, entityId, count }),
  });
}

export async function copyLeadPhotosToJob(
  _creatorUid: string,
  leadId: string,
  jobId: string,
  _workspaceId: string = SHARED_WORKSPACE_ID
): Promise<number> {
  try {
    const result = await api<{ copied: number }>('/api/photos/copy-lead-to-job', {
      method: 'POST',
      body: JSON.stringify({ leadId, jobId }),
    });
    return result.copied;
  } catch (err) {
    console.warn('Skipped copying lead photos to sold estimate:', err);
    return 0;
  }
}

export async function searchEstimateCustomers(query: string): Promise<import('./types/estimates').CustomerSearchHit[]> {
  const result = await api<{ customers: import('./types/estimates').CustomerSearchHit[] }>(
    `/api/customers/search?q=${encodeURIComponent(query)}`
  );
  return result.customers;
}

export async function searchPodiumContacts(query: string): Promise<{
  customers: import('./types/estimates').CustomerSearchHit[];
  localCount: number;
  podiumCount: number;
  podiumQueried: boolean;
  podiumError: string | null;
}> {
  return api(`/api/podium/contacts/search?q=${encodeURIComponent(query)}`);
}

export async function hydratePodiumContact(
  uid: string
): Promise<import('./types/estimates').CustomerSearchHit> {
  const result = await api<{ customer: import('./types/estimates').CustomerSearchHit }>(
    `/api/podium/contacts/${encodeURIComponent(uid)}`
  );
  return result.customer;
}

export async function hydrateEstimateCustomer(
  id: string
): Promise<import('./types/estimates').CustomerSearchHit> {
  const result = await api<{ customer: import('./types/estimates').CustomerSearchHit }>(
    '/api/customers/hydrate',
    {
      method: 'POST',
      body: JSON.stringify({ id }),
    }
  );
  return result.customer;
}

export async function fetchPricebook(
  query = '',
  includeArchived = false,
  options: { limit?: number; offset?: number; category?: string } = {}
): Promise<{
  items: import('./types/estimates').PricebookItem[];
  count: number;
  total?: number;
  categories?: string[];
  limit?: number;
  offset?: number;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  lastSyncCount: number;
}> {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (includeArchived) params.set('includeArchived', '1');
  if (options.category) params.set('category', options.category);
  if (options.limit) params.set('limit', String(options.limit));
  if (options.offset !== undefined) params.set('offset', String(options.offset));
  const path =
    options.limit || options.offset !== undefined || options.category
      ? '/api/pricebook/search'
      : '/api/pricebook';
  return api(`${path}?${params.toString()}`);
}

export async function createPricebookItem(
  input: Partial<import('./types/estimates').PricebookItem>
): Promise<import('./types/estimates').PricebookItem> {
  const result = await api<{ item: import('./types/estimates').PricebookItem }>('/api/pricebook', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.item;
}

export async function updatePricebookItem(
  id: string,
  updates: Partial<import('./types/estimates').PricebookItem>
): Promise<import('./types/estimates').PricebookItem> {
  const result = await api<{ item: import('./types/estimates').PricebookItem }>(
    `/api/pricebook/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: JSON.stringify(updates) }
  );
  return result.item;
}

export async function archivePricebookItem(id: string): Promise<void> {
  await api(`/api/pricebook/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function importPricebook(payload: { csv?: string; json?: string }): Promise<{
  imported: number;
  skipped: number;
  count: number;
}> {
  return api('/api/pricebook/import', { method: 'POST', body: JSON.stringify(payload) });
}

export async function fetchEstimates(query = '', status = ''): Promise<import('./types/estimates').HvacEstimate[]> {
  const params = new URLSearchParams();
  if (query) params.set('q', query);
  if (status) params.set('status', status);
  const result = await api<{ estimates: import('./types/estimates').HvacEstimate[] }>(
    `/api/estimates?${params.toString()}`
  );
  return result.estimates;
}

export async function createEstimate(
  input: Partial<import('./types/estimates').HvacEstimate> = {}
): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>('/api/estimates', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  return result.estimate;
}

export async function fetchEstimate(id: string): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>(
    `/api/estimates/${encodeURIComponent(id)}`
  );
  return result.estimate;
}

export async function updateEstimate(
  id: string,
  updates: Partial<import('./types/estimates').HvacEstimate>,
  options?: { confirmPodiumContactMismatch?: boolean }
): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>(
    `/api/estimates/${encodeURIComponent(id)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        ...updates,
        confirmPodiumContactMismatch: Boolean(options?.confirmPodiumContactMismatch),
      }),
    }
  );
  return result.estimate;
}

export interface PodiumContactCheckResult {
  selected: boolean;
  found: boolean;
  bothMatch: boolean;
  nameMatches: boolean;
  phoneMatches: boolean;
  mismatches: Array<'name' | 'phone'>;
  details: string[];
  contact: {
    uid: string;
    name: string;
    phone: string;
    email: string;
  } | null;
}

export async function checkEstimatePodiumContact(input: {
  customerName: string;
  customerPhone: string;
  podiumContactUid: string;
}): Promise<PodiumContactCheckResult> {
  return api<PodiumContactCheckResult>('/api/estimates/podium-contact-check', {
    method: 'POST',
    body: JSON.stringify(input),
  });
}

export async function syncEstimatePodiumProfile(id: string): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>(
    `/api/estimates/${encodeURIComponent(id)}/sync-podium-profile`,
    { method: 'POST', body: '{}' }
  );
  return result.estimate;
}

export async function unsellEstimate(id: string): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>(
    `/api/estimates/${encodeURIComponent(id)}/unsell`,
    { method: 'POST', body: '{}' }
  );
  return result.estimate;
}

export async function duplicateEstimate(id: string): Promise<import('./types/estimates').HvacEstimate> {
  const result = await api<{ estimate: import('./types/estimates').HvacEstimate }>(
    `/api/estimates/${encodeURIComponent(id)}/duplicate`,
    { method: 'POST', body: '{}' }
  );
  return result.estimate;
}

export async function deleteEstimate(id: string): Promise<void> {
  await api(`/api/estimates/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export class PodiumEstimateSendError extends Error {
  optedOut: boolean;
  channel: 'phone' | 'email' | '';
  identifier: string;

  constructor(
    message: string,
    options: { optedOut?: boolean; channel?: 'phone' | 'email' | ''; identifier?: string } = {}
  ) {
    super(message);
    this.name = 'PodiumEstimateSendError';
    this.optedOut = Boolean(options.optedOut);
    this.channel = options.channel || '';
    this.identifier = options.identifier || '';
  }
}

export async function sendEstimateViaPodium(
  id: string,
  payload: { message: string; phone?: string; email?: string; channel?: 'phone' | 'email' }
): Promise<import('./types/estimates').HvacEstimate> {
  const res = await fetch(`/api/estimates/${encodeURIComponent(id)}/send-podium`, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const result = (await res.json().catch(() => ({}))) as {
    estimate?: import('./types/estimates').HvacEstimate;
    error?: string;
    optedOut?: boolean;
    channel?: 'phone' | 'email';
    identifier?: string;
  };
  if (!res.ok || !result.estimate) {
    throw new PodiumEstimateSendError(result.error || `Request failed (${res.status})`, {
      optedOut: Boolean(result.optedOut) || /opted out|opt out|opt-out/i.test(result.error || ''),
      channel: result.channel || payload.channel || '',
      identifier: result.identifier || '',
    });
  }
  return result.estimate;
}

export interface Microsoft365Status {
  configured: boolean;
  connected: boolean;
  email: string;
  displayName: string;
  redirectUri: string;
  tenantId: string;
  missingEnvVars: string[];
  scopes: string[];
  grantedScopes?: string[];
  mailReadGranted?: boolean;
  mailReadRequested?: boolean;
  needsReconnectForMailRead?: boolean;
  connectedAt: string | null;
}

export interface AngiLeadImportStatus {
  connected: boolean;
  configured: boolean;
  mailReadGranted: boolean;
  needsReconnect: boolean;
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  importedCount: number;
  lastError: string | null;
  checking: boolean;
}

export interface ThirdPartySourceImportStatus {
  lastCheckedAt: string | null;
  lastSuccessAt: string | null;
  importedCount: number;
  lastError: string | null;
}

export interface ThirdPartyLeadImportStatus extends AngiLeadImportStatus {
  lastEmailImportAt?: string | null;
  sources: {
    angi: ThirdPartySourceImportStatus;
    scorpion: ThirdPartySourceImportStatus;
  };
}

export async function fetchMicrosoft365Status(): Promise<Microsoft365Status> {
  return api<Microsoft365Status>('/api/microsoft/status');
}

export async function disconnectMicrosoft365(): Promise<void> {
  await api('/api/microsoft/disconnect', { method: 'POST', body: '{}' });
}

export async function fetchAngiLeadImportStatus(): Promise<AngiLeadImportStatus> {
  return api<AngiLeadImportStatus>('/api/angi-leads/status');
}

export async function checkAngiLeadsNow(): Promise<AngiLeadImportStatus> {
  const result = await api<{ status: AngiLeadImportStatus }>('/api/angi-leads/check', {
    method: 'POST',
    body: '{}',
  });
  return result.status;
}

export interface ScorpionCommDisplay {
  scorpionId: string;
  type: string;
  receivedAt: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  summary: string;
  message: string;
  status: string;
  podiumContactUid: string;
  noteAddedAt: string;
  noteError: string;
  messages?: Array<{
    messageId: string;
    receivedAt: string;
    body: string;
    channel: string;
    subject: string;
    importStatus: string;
    importedAt: string;
  }>;
}

export async function fetchScorpionComms(): Promise<ScorpionCommDisplay[]> {
  const result = await api<{ items: ScorpionCommDisplay[] }>('/api/scorpion-comms');
  return result.items || [];
}

export async function fetchThirdPartyLeadImportStatus(): Promise<ThirdPartyLeadImportStatus> {
  return api<ThirdPartyLeadImportStatus>('/api/third-party-leads/status');
}

export async function checkThirdPartyLeadsNow(): Promise<ThirdPartyLeadImportStatus> {
  const result = await api<{ status: ThirdPartyLeadImportStatus }>('/api/third-party-leads/check', {
    method: 'POST',
    body: '{}',
  });
  return result.status;
}

export interface CompanyEmailRecipient {
  email: string;
  name: string;
  sources: Array<'podium' | 'microsoft' | 'app'>;
}

export interface CompanyEmailDirectory {
  recipients: CompanyEmailRecipient[];
  sources: {
    podium: { ok: boolean; count: number; error: string | null };
    microsoft: { ok: boolean; count: number; error: string | null };
    app: { ok: boolean; count: number; error: string | null };
  };
}

export async function fetchCompanyEmailDirectory(): Promise<CompanyEmailDirectory> {
  return api<CompanyEmailDirectory>('/api/company-emails');
}

export async function sendEstimateEmail(
  id: string,
  payload: {
    to?: string;
    cc?: string;
    ccEmails?: string[];
    subject?: string;
    personalNote?: string;
    systemSummary?: string;
  }
): Promise<{
  estimate: import('./types/estimates').HvacEstimate;
  from: string;
  to: string;
  savedToSentItems: boolean;
}> {
  return api(`/api/estimates/${encodeURIComponent(id)}/send-email`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function fetchPublicEstimate(shareToken: string): Promise<{
  estimateNumber: string;
  status: import('./types/estimates').EstimateStatus;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  customerAddress: string;
  salesRep: string;
  notes: string;
  expirationDate: string;
  recommendedTier: import('./types/estimates').EstimateTierKey;
  tiers: import('./types/estimates').EstimateTier[];
  acceptedTier: import('./types/estimates').EstimateTierKey | '';
  acceptedAt: string;
  acceptedNote: string;
  companyName: string;
  createdAt: string;
  financingApplyUrl: string;
}> {
  const res = await fetch(`/api/public/estimates/${encodeURIComponent(shareToken)}`);
  const payload = (await res.json().catch(() => ({}))) as {
    estimate?: {
      estimateNumber: string;
      status: import('./types/estimates').EstimateStatus;
      customerName: string;
      customerPhone: string;
      customerEmail: string;
      customerAddress: string;
      salesRep: string;
      notes: string;
      expirationDate: string;
      recommendedTier: import('./types/estimates').EstimateTierKey;
      tiers: import('./types/estimates').EstimateTier[];
      acceptedTier: import('./types/estimates').EstimateTierKey | '';
      acceptedAt: string;
      acceptedNote: string;
      companyName: string;
      createdAt: string;
      financingApplyUrl: string;
    };
    error?: string;
  };
  if (!res.ok || !payload.estimate) {
    throw new Error(payload.error || 'Unable to load this estimate.');
  }
  return payload.estimate;
}

export async function approvePublicEstimate(
  shareToken: string,
  tier: import('./types/estimates').EstimateTierKey,
  note = ''
): Promise<void> {
  const res = await fetch(`/api/public/estimates/${encodeURIComponent(shareToken)}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier, note }),
  });
  const payload = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) {
    throw new Error(payload.error || 'Unable to approve this estimate.');
  }
}

export function mapPhotoDoc(id: string, d: Record<string, unknown>): LeadPhoto {
  return {
    id,
    ownerId: String(d.ownerId || ''),
    workspaceId: String(d.workspaceId || SHARED_WORKSPACE_ID),
    entityType: d.entityType === 'job' ? 'job' : 'lead',
    entityId: String(d.entityId || ''),
    entityKey: String(d.entityKey || ''),
    fileName: String(d.fileName || 'photo.jpg'),
    caption: String(d.caption || ''),
    mimeType:
      d.mimeType === 'application/pdf' ||
      d.mimeType === 'image/png' ||
      d.mimeType === 'image/webp' ||
      d.mimeType === 'image/jpeg'
        ? d.mimeType
        : 'image/jpeg',
    dataUrl: String(d.dataUrl || ''),
    chunkCount: 0,
    width: Number(d.width || 0),
    height: Number(d.height || 0),
    sizeBytes: Number(d.sizeBytes || 0),
    uploadedByEmail: String(d.uploadedByEmail || ''),
    createdAtMs: typeof d.createdAtMs === 'number' ? d.createdAtMs : Date.now(),
  };
}
