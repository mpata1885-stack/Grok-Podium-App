import type { Express, Request, Response } from 'express';
import {
  DEFAULT_TEAM_SEED,
  HVAC_SKILLS,
  HvacSkill,
  InstallJob,
  LeadPhoto,
  LEGACY_PLACEHOLDER_NAMES,
  PlumbingLead,
  SalesLead,
  SalesLeadEstimate,
  Technician,
  VALIDATION_LIMITS,
  Workspace,
} from '../src/types/hvac.ts';
import {
  clampCoord,
  clampDateStr,
  clampDurationDays,
  clampElectrical,
  clampHttpsUrl,
  clampJasonEquipmentType,
  clampPlumbingLeadStatus,
  clampSalesLeadStatus,
  clampSalesLeadTag,
  clampStartTime,
  clampPhone,
  clampStr,
  clampUtilities,
  defaultTodayStr,
  makeDocId,
  nowIso,
  sanitizeSalesEstimates,
  sanitizeSoldEstimateIds,
  sanitizeStringArray,
} from './sanitize.ts';
import {
  countDocs,
  DEFAULT_COMPANY_NAME,
  deleteDoc,
  getDoc,
  listDocs,
  migrateAngiLeadsToThirdParty,
  patchDoc,
  putDoc,
  SHARED_WORKSPACE_ID,
} from './store.ts';
import { isPodiumLeadIntakePaused } from './podiumLeadIntake.ts';

function readStoredUrl(d: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = d[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

function incomingUrl(input: Record<string, unknown>, ...keys: string[]): string | undefined {
  for (const key of keys) {
    if (input[key] !== undefined) return String(input[key] || '');
  }
  return undefined;
}

export interface AppActor {
  uid: string;
  email: string;
  name: string;
  role: 'admin';
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function mapWorkspace(id: string, d: Record<string, unknown>, fallbackOwner: string): Workspace {
  return {
    id,
    ownerId: String(d.ownerId || fallbackOwner),
    companyName: String(d.companyName || DEFAULT_COMPANY_NAME),
    hqAddress: String(d.hqAddress || ''),
    hqLat: Number(d.hqLat || 0),
    hqLng: Number(d.hqLng || 0),
    hqPlaceId: d.hqPlaceId ? String(d.hqPlaceId) : undefined,
    hqCoordsCachedAt: d.hqCoordsCachedAt ? String(d.hqCoordsCachedAt) : undefined,
    hasHq: Boolean(d.hasHq),
    seeded: Boolean(d.seeded),
    jasonPastSalesImportKey: d.jasonPastSalesImportKey ? String(d.jasonPastSalesImportKey) : undefined,
  };
}

function mapTechnician(id: string, d: Record<string, unknown>, fallbackOwner: string): Technician {
  const rawRole = String(d.role || 'install');
  return {
    id,
    ownerId: String(d.ownerId || fallbackOwner),
    name: String(d.name || ''),
    role: rawRole === 'emergency' || rawRole === 'service' ? 'emergency' : rawRole === 'helper' ? 'helper' : 'install',
    vanLabel: String(d.vanLabel || ''),
    phone: String(d.phone || ''),
    color: String(d.color || '#157A4A'),
    status: (d.status as Technician['status']) || 'available',
    skills: Array.isArray(d.skills) ? d.skills.map(String) : [],
    baseAddress: String(d.baseAddress || ''),
    baseLat: Number(d.baseLat || 0),
    baseLng: Number(d.baseLng || 0),
    hasBaseLocation: Boolean(d.hasBaseLocation),
    daysOff: Array.isArray(d.daysOff) ? d.daysOff.map(String) : [],
  };
}

function mapInstallJob(id: string, d: Record<string, unknown>, fallbackOwner: string): InstallJob {
  return {
    id,
    ownerId: String(d.ownerId || fallbackOwner),
    customerName: String(d.customerName || ''),
    customerPhone: String(d.customerPhone || ''),
    customerEmail: d.customerEmail ? String(d.customerEmail) : '',
    address: String(d.address || ''),
    lat: Number(d.lat || 0),
    lng: Number(d.lng || 0),
    placeId: d.placeId ? String(d.placeId) : undefined,
    coordsCachedAt: d.coordsCachedAt ? String(d.coordsCachedAt) : undefined,
    jobType: String(d.jobType || ''),
    requiredSkills: Array.isArray(d.requiredSkills) ? d.requiredSkills.map(String) : [],
    crewSize: Number(d.crewSize || 2),
    durationDays:
      typeof d.durationDays === 'number' && Number.isFinite(d.durationDays) && d.durationDays >= 0
        ? d.durationDays
        : 0,
    urgency: (d.urgency as InstallJob['urgency']) || 'standard',
    status: (d.status as InstallJob['status']) || 'unscheduled',
    startDate: String(d.startDate || ''),
    startTime: d.startTime === '8AM' || d.startTime === '1PM' ? d.startTime : '',
    assignedTechIds: Array.isArray(d.assignedTechIds) ? d.assignedTechIds.map(String) : [],
    notes: String(d.notes || ''),
    estimateNumber: d.estimateNumber ? String(d.estimateNumber) : undefined,
    soldBy: d.soldBy ? String(d.soldBy) : undefined,
    soldDate: d.soldDate ? String(d.soldDate) : undefined,
    saleAmount: typeof d.saleAmount === 'number' ? d.saleAmount : undefined,
    serviceTitanUrl: readStoredUrl(d, 'podiumUrl', 'serviceTitanUrl') || undefined,
    podiumUrl: readStoredUrl(d, 'podiumUrl', 'serviceTitanUrl') || undefined,
    acceptedEquipment: d.acceptedEquipment ? String(d.acceptedEquipment) : undefined,
    depositDate: d.depositDate ? String(d.depositDate) : undefined,
    depositAmount: typeof d.depositAmount === 'number' ? d.depositAmount : undefined,
    isFinanced: Boolean(d.isFinanced),
    electrical:
      d.electrical === 'Yes' || d.electrical === 'No' || d.electrical === 'NA' || d.electrical === '?'
        ? d.electrical
        : '',
    gotUtilities:
      d.gotUtilities === 'Yes' || d.gotUtilities === 'No' || d.gotUtilities === 'NA' ? d.gotUtilities : '',
    preferredTimingNotes: d.preferredTimingNotes ? String(d.preferredTimingNotes) : undefined,
    neededByDate: d.neededByDate ? String(d.neededByDate) : undefined,
    hasMassSaveRebate: Boolean(d.hasMassSaveRebate),
    massSaveRebateAmount: typeof d.massSaveRebateAmount === 'number' ? d.massSaveRebateAmount : undefined,
    photoCount: typeof d.photoCount === 'number' ? d.photoCount : 0,
    gaveSchedule: Boolean(d.gaveSchedule),
    electricChecked: Boolean(d.electricChecked),
    jasonHotWaterOrGenerator: Boolean(d.jasonHotWaterOrGenerator),
    jasonEquipmentType:
      d.jasonEquipmentType === 'Hot Water Heater' || d.jasonEquipmentType === 'Generator'
        ? d.jasonEquipmentType
        : '',
    jasonPaidInFull: Boolean(d.jasonPaidInFull),
    jasonCommissionPaid: Boolean(d.jasonCommissionPaid),
    jasonNeedsReview: Boolean(d.jasonNeedsReview),
    jasonLowerMargin: Boolean(d.jasonLowerMargin),
    jasonSalesNotes: d.jasonSalesNotes ? String(d.jasonSalesNotes) : '',
  };
}

function mapSalesLead(id: string, d: Record<string, unknown>, fallbackOwner: string): SalesLead {
  const rawEstimates: SalesLeadEstimate[] = Array.isArray(d.estimates)
    ? d.estimates
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item, idx) => ({
          id: String(item.id || `est_${id}_${idx}`),
          title: String(item.title || ''),
          amount: typeof item.amount === 'number' ? item.amount : Number(item.amount || 0),
          serviceTitanUrl: readStoredUrl(item, 'podiumUrl', 'serviceTitanUrl'),
          podiumUrl: readStoredUrl(item, 'podiumUrl', 'serviceTitanUrl'),
          estimateNumber: item.estimateNumber ? String(item.estimateNumber) : undefined,
          createdDate: item.createdDate ? String(item.createdDate) : undefined,
          status: item.status ? String(item.status) : undefined,
        }))
    : [];
  const rawStatus = String(d.status || 'open');
  const status =
    rawStatus === 'follow_up' || rawStatus === 'won' || rawStatus === 'lost' ? rawStatus : 'open';
  const hasExplicitTagField = typeof d.leadTag === 'string';
  const rawTag = String(d.leadTag || '');
  const leadTag =
    rawTag === 'no_reply' || rawTag === 'no_estimate' || rawTag === 'needs_time' || rawTag === 'has_questions'
      ? rawTag
      : hasExplicitTagField && rawTag === ''
        ? ''
        : rawEstimates.length === 0
          ? 'no_estimate'
          : 'no_reply';
  return {
    id,
    ownerId: String(d.ownerId || fallbackOwner),
    customerName: String(d.customerName || ''),
    createdDate: String(d.createdDate || ''),
    notes: String(d.notes || ''),
    address: String(d.address || ''),
    lat: typeof d.lat === 'number' ? d.lat : 0,
    lng: typeof d.lng === 'number' ? d.lng : 0,
    customerPhone: String(d.customerPhone || ''),
    customerEmail: d.customerEmail ? String(d.customerEmail) : '',
    estimatePageUrl: readStoredUrl(d, 'podiumPageUrl', 'estimatePageUrl', 'podiumUrl', 'serviceTitanUrl'),
    podiumPageUrl: readStoredUrl(d, 'podiumPageUrl', 'estimatePageUrl', 'podiumUrl', 'serviceTitanUrl'),
    estimates: rawEstimates,
    status,
    salesRep: d.salesRep ? String(d.salesRep) : undefined,
    called: Boolean(d.called),
    texted: Boolean(d.texted),
    voicemail: Boolean(d.voicemail),
    emailed: Boolean(d.emailed),
    followUpDate: d.followUpDate ? String(d.followUpDate) : '',
    leadTag,
    isHot: Boolean(d.isHot),
    hasMassSaveRebate: Boolean(d.hasMassSaveRebate),
    massSaveRebateAmount: typeof d.massSaveRebateAmount === 'number' ? d.massSaveRebateAmount : 0,
    photoCount: typeof d.photoCount === 'number' ? d.photoCount : 0,
    soldEstimateIds: Array.isArray(d.soldEstimateIds)
      ? d.soldEstimateIds.filter((v): v is string => typeof v === 'string')
      : [],
    source: d.source ? String(d.source) : undefined,
    jobType: d.jobType ? String(d.jobType) : d.serviceDescription ? String(d.serviceDescription) : undefined,
    serviceDescription: d.serviceDescription ? String(d.serviceDescription) : d.jobType ? String(d.jobType) : undefined,
    comments: d.comments ? String(d.comments) : undefined,
    street: d.street ? String(d.street) : undefined,
    city: d.city ? String(d.city) : undefined,
    state: d.state ? String(d.state) : undefined,
    zip: d.zip ? String(d.zip) : undefined,
    angiJobNumber: d.angiJobNumber ? String(d.angiJobNumber) : undefined,
    angiLeadId: d.angiLeadId ? String(d.angiLeadId) : undefined,
    angiLeadType: d.angiLeadType ? String(d.angiLeadType) : undefined,
    angiUrl: d.angiUrl ? String(d.angiUrl) : undefined,
    receivedAt: d.receivedAt ? String(d.receivedAt) : undefined,
    crmBoard: d.crmBoard === 'sales_crm' || d.crmBoard === 'third_party' ? d.crmBoard : undefined,
    scorpionDedupeKey: d.scorpionDedupeKey ? String(d.scorpionDedupeKey) : undefined,
    scorpionLeadType: d.scorpionLeadType ? String(d.scorpionLeadType) : undefined,
    scorpionUrl: d.scorpionUrl ? String(d.scorpionUrl) : undefined,
    scorpionCommId: d.scorpionCommId ? String(d.scorpionCommId) : undefined,
    scorpionFormId: d.scorpionFormId ? String(d.scorpionFormId) : undefined,
    scorpionCampaign: d.scorpionCampaign ? String(d.scorpionCampaign) : undefined,
    requestedAppointment: d.requestedAppointment ? String(d.requestedAppointment) : undefined,
    podiumContactUid: d.podiumContactUid ? String(d.podiumContactUid) : undefined,
    podiumJobUid: d.podiumJobUid ? String(d.podiumJobUid) : undefined,
    podiumVisitUid: d.podiumVisitUid ? String(d.podiumVisitUid) : undefined,
    jasonFuture: d.jasonFuture === true,
    jasonJobDate: d.jasonJobDate ? String(d.jasonJobDate) : undefined,
    jasonJobStart: d.jasonJobStart ? String(d.jasonJobStart) : undefined,
    serviceTitanCustomerId: d.serviceTitanCustomerId ? String(d.serviceTitanCustomerId) : undefined,
    serviceTitanJobId: d.serviceTitanJobId ? String(d.serviceTitanJobId) : undefined,
    serviceTitanEstimateId: d.serviceTitanEstimateId ? String(d.serviceTitanEstimateId) : undefined,
    serviceTitanEstimateNumber: d.serviceTitanEstimateNumber ? String(d.serviceTitanEstimateNumber) : undefined,
    serviceTitanEstimateTotal:
      typeof d.serviceTitanEstimateTotal === 'number' ? d.serviceTitanEstimateTotal : undefined,
    serviceTitanEstimateCreatedDate: d.serviceTitanEstimateCreatedDate
      ? String(d.serviceTitanEstimateCreatedDate)
      : undefined,
    serviceTitanEstimateStatus: d.serviceTitanEstimateStatus ? String(d.serviceTitanEstimateStatus) : undefined,
  };
}

function mapPlumbingLead(id: string, d: Record<string, unknown>, fallbackOwner: string): PlumbingLead {
  const rawStatus = String(d.status || 'open');
  return {
    id,
    ownerId: String(d.ownerId || fallbackOwner),
    customerName: String(d.customerName || ''),
    customerEmail: String(d.customerEmail || ''),
    customerPhone: String(d.customerPhone || ''),
    address: String(d.address || ''),
    lat: typeof d.lat === 'number' ? d.lat : 0,
    lng: typeof d.lng === 'number' ? d.lng : 0,
    serviceTitanUrl: readStoredUrl(d, 'podiumUrl', 'serviceTitanUrl'),
    podiumUrl: readStoredUrl(d, 'podiumUrl', 'serviceTitanUrl'),
    podiumContactUid: d.podiumContactUid ? String(d.podiumContactUid) : undefined,
    podiumConversationUid: d.podiumConversationUid ? String(d.podiumConversationUid) : undefined,
    jobSummary: String(d.jobSummary || ''),
    notes: String(d.notes || ''),
    createdDate: String(d.createdDate || ''),
    neededByDate: String(d.neededByDate || ''),
    status: rawStatus === 'scheduled' || rawStatus === 'completed' ? rawStatus : 'open',
    isUrgent: Boolean(d.isUrgent),
  };
}

function mapPhoto(id: string, d: Record<string, unknown>): LeadPhoto {
  const mime =
    d.mimeType === 'application/pdf' ||
    d.mimeType === 'image/png' ||
    d.mimeType === 'image/webp' ||
    d.mimeType === 'image/jpeg'
      ? d.mimeType
      : 'image/jpeg';
  const createdAtMs =
    typeof d.createdAtMs === 'number'
      ? d.createdAtMs
      : Date.parse(String(d.createdAt || '')) || Date.now();
  return {
    id,
    ownerId: String(d.ownerId || ''),
    workspaceId: String(d.workspaceId || SHARED_WORKSPACE_ID),
    entityType: d.entityType === 'job' ? 'job' : 'lead',
    entityId: String(d.entityId || ''),
    entityKey: String(d.entityKey || ''),
    fileName: String(d.fileName || (mime === 'application/pdf' ? 'document.pdf' : 'photo.jpg')),
    caption: String(d.caption || ''),
    mimeType: mime,
    dataUrl: String(d.dataUrl || ''),
    chunkCount: 0,
    width: Number(d.width || 0),
    height: Number(d.height || 0),
    sizeBytes: Number(d.sizeBytes || 0),
    uploadedByEmail: String(d.uploadedByEmail || ''),
    createdAtMs,
  };
}

function seedTechnician(actor: AppActor, tech: (typeof DEFAULT_TEAM_SEED)[number]): Record<string, unknown> {
  const ts = nowIso();
  return {
    ownerId: actor.uid,
    workspaceId: SHARED_WORKSPACE_ID,
    name: clampStr(tech.name, VALIDATION_LIMITS.nameMax),
    role: tech.role,
    vanLabel: clampStr(tech.vanLabel, VALIDATION_LIMITS.vanLabelMax),
    phone: clampStr(tech.phone, VALIDATION_LIMITS.phoneMax),
    color: tech.color,
    status: 'available',
    skills: tech.skills.slice(0, VALIDATION_LIMITS.maxSkills),
    baseAddress: '',
    baseLat: 0,
    baseLng: 0,
    hasBaseLocation: false,
    daysOff: [],
    createdAt: ts,
    updatedAt: ts,
  };
}

export function ensureWorkspaceAndRoster(actor: AppActor): { migratedJobsCount: number } {
  const existing = getDoc('workspace', SHARED_WORKSPACE_ID);
  if (!existing) {
    const ts = nowIso();
    putDoc('workspace', SHARED_WORKSPACE_ID, {
      ownerId: actor.uid,
      companyName: DEFAULT_COMPANY_NAME,
      hqAddress: '21 Fruean Ave Unit L, South Yarmouth, MA 02664',
      hqLat: 0,
      hqLng: 0,
      hasHq: false,
      seeded: true,
      createdAt: ts,
      updatedAt: ts,
    });
  } else {
    const existingCompanyName = String(existing.companyName || '').trim();
    if (!existingCompanyName || existingCompanyName === 'DispatchFlow HVAC') {
      patchDoc('workspace', SHARED_WORKSPACE_ID, { companyName: DEFAULT_COMPANY_NAME });
    }
  }

  const techs = listDocs('technicians');
  if (techs.length === 0) {
    for (const tech of DEFAULT_TEAM_SEED) {
      putDoc('technicians', tech.id, seedTechnician(actor, tech));
    }
  } else {
    const existingById: Record<string, { name: string; role: string; vanLabel: string; skills: string[] }> = {};
    for (const row of techs) {
      existingById[row.id] = {
        name: String(row.data.name || ''),
        role: String(row.data.role || 'install'),
        vanLabel: String(row.data.vanLabel || ''),
        skills: Array.isArray(row.data.skills) ? row.data.skills.map(String) : [],
      };
    }
    const validSkillSet = new Set<string>(HVAC_SKILLS);
    const hasLegacyPlaceholders = techs.some((row) =>
      LEGACY_PLACEHOLDER_NAMES.includes(String(row.data.name || ''))
    );
    const hasLegacyDuplicates =
      existingById['inst_13']?.name === 'Tim D' || existingById['inst_14']?.name === 'Troy Whiteside';
    const paulDocIds = techs
      .filter((row) => String(row.data.name || '').trim() === 'Paul T')
      .map((row) => row.id);
    const hasLegacySkills = techs.some((row) => {
      const skills = Array.isArray(row.data.skills) ? row.data.skills : [];
      return skills.some((s) => !validSkillSet.has(String(s)));
    });
    const legacyServiceDocs = techs.filter((row) => {
      return String(row.data.role || '') === 'service' || String(row.data.vanLabel || '').startsWith('Service Van');
    });

    if (hasLegacyPlaceholders || hasLegacyDuplicates || paulDocIds.length > 0 || hasLegacySkills) {
      for (const tech of DEFAULT_TEAM_SEED) {
        if (existingById[tech.id] !== undefined) {
          patchDoc('technicians', tech.id, {
            name: clampStr(tech.name, VALIDATION_LIMITS.nameMax),
            role: tech.role,
            vanLabel: clampStr(tech.vanLabel, VALIDATION_LIMITS.vanLabelMax),
            phone: clampStr(tech.phone, VALIDATION_LIMITS.phoneMax),
            color: tech.color,
            skills: tech.skills.slice(0, VALIDATION_LIMITS.maxSkills),
          });
        } else {
          putDoc('technicians', tech.id, seedTechnician(actor, tech));
        }
      }
      const idsToDelete = new Set<string>(paulDocIds);
      if (existingById['inst_13'] !== undefined) idsToDelete.add('inst_13');
      if (existingById['inst_14'] !== undefined) idsToDelete.add('inst_14');
      for (const delId of idsToDelete) deleteDoc('technicians', delId);

      const mapLegacySkill = (s: string): HvacSkill => {
        if (validSkillSet.has(s)) return s as HvacSkill;
        if (s.toLowerCase().includes('duct')) return 'Ductwork';
        if (s.toLowerCase().includes('oil')) return 'Oil furnace/boiler';
        if (s.toLowerCase().includes('plumb') || s.toLowerCase().includes('electric')) return 'Plumbing/Gas';
        return 'Gas furnace/boiler';
      };
      for (const job of listDocs('installJobs')) {
        if (job.data.status === 'completed' || job.data.status === 'cancelled') continue;
        const oldSkills = Array.isArray(job.data.requiredSkills) ? job.data.requiredSkills.map(String) : [];
        const oldAssigned = Array.isArray(job.data.assignedTechIds) ? job.data.assignedTechIds.map(String) : [];
        const hasOldJobSkill = oldSkills.some((s) => !validSkillSet.has(s));
        const hasRemovedTech = oldAssigned.some((id) => idsToDelete.has(id));
        if (hasOldJobSkill || hasRemovedTech) {
          patchDoc('installJobs', job.id, {
            requiredSkills: Array.from(new Set(oldSkills.map(mapLegacySkill))).slice(0, VALIDATION_LIMITS.maxSkills),
            assignedTechIds: oldAssigned.filter((id) => !idsToDelete.has(id)),
          });
        }
      }
    } else if (legacyServiceDocs.length > 0) {
      legacyServiceDocs.forEach((row, index) => {
        const currentLabel = String(row.data.vanLabel || '');
        const nextLabel = currentLabel.startsWith('Service Van')
          ? currentLabel.replace(/^Service Van\s*S-/i, 'Emergency Truck E-').replace(/^Service Van/i, 'Emergency Truck')
          : currentLabel || `Emergency Truck E-0${index + 1}`;
        patchDoc('technicians', row.id, {
          role: 'emergency',
          vanLabel: clampStr(nextLabel, VALIDATION_LIMITS.vanLabelMax),
          color: index % 2 === 0 ? '#DC2626' : '#B91C1C',
        });
      });
    }

    for (const job of listDocs('installJobs')) {
      if (job.data.status === 'unscheduled' && clampDateStr(String(job.data.startDate || '')).length > 0) {
        patchDoc('installJobs', job.id, { status: 'scheduled' });
      }
    }
  }

  return { migratedJobsCount: 0 };
}

function snapshot(actor: AppActor) {
  const ws = getDoc('workspace', SHARED_WORKSPACE_ID) || {};
  const technicians = listDocs('technicians')
    .map((row) => mapTechnician(row.id, row.data, actor.uid))
    .sort((a, b) => a.vanLabel.localeCompare(b.vanLabel));
  return {
    workspace: mapWorkspace(SHARED_WORKSPACE_ID, ws, actor.uid),
    technicians,
    installJobs: listDocs('installJobs').map((row) => mapInstallJob(row.id, row.data, actor.uid)),
    salesLeads: (() => {
      migrateAngiLeadsToThirdParty();
      return listDocs('salesLeads').map((row) => mapSalesLead(row.id, row.data, actor.uid));
    })(),
    plumbingLeads: listDocs('plumbingLeads').map((row) => mapPlumbingLead(row.id, row.data, actor.uid)),
  };
}

function actorFrom(req: Request): AppActor {
  return (req as Request & { actor: AppActor }).actor;
}

function sendError(res: Response, status: number, message: string): void {
  res.status(status).json({ error: message });
}

export function registerWorkspaceRoutes(app: Express): void {
  app.get('/api/me', (req, res) => {
    const actor = actorFrom(req);
    res.json({
      uid: actor.uid,
      email: actor.email,
      displayName: actor.name || 'Dispatcher',
      role: actor.role,
    });
  });

  app.post('/api/workspace/bootstrap', (req, res) => {
    const actor = actorFrom(req);
    res.json(ensureWorkspaceAndRoster(actor));
  });

  app.get('/api/workspace/snapshot', async (req, res) => {
    const actor = actorFrom(req);
    ensureWorkspaceAndRoster(actor);
    const { promoteDueJasonFutureLeads } = await import('./jasonFutureCrm.ts');
    promoteDueJasonFutureLeads();
    res.json(snapshot(actor));
  });

  app.patch('/api/workspace', (req, res) => {
    const updates = asRecord(req.body);
    const payload: Record<string, unknown> = {};
    if (updates.companyName !== undefined) {
      payload.companyName = clampStr(String(updates.companyName || DEFAULT_COMPANY_NAME), VALIDATION_LIMITS.companyNameMax);
    }
    if (updates.hqAddress !== undefined) payload.hqAddress = clampStr(String(updates.hqAddress || ''), VALIDATION_LIMITS.addressMax);
    if (updates.hqLat !== undefined) payload.hqLat = clampCoord(Number(updates.hqLat), -90, 90);
    if (updates.hqLng !== undefined) payload.hqLng = clampCoord(Number(updates.hqLng), -180, 180);
    if (updates.hqPlaceId !== undefined) payload.hqPlaceId = clampStr(String(updates.hqPlaceId || ''), VALIDATION_LIMITS.placeIdMax);
    if (updates.hqCoordsCachedAt !== undefined) {
      payload.hqCoordsCachedAt = clampStr(String(updates.hqCoordsCachedAt || ''), VALIDATION_LIMITS.coordsCachedAtMax);
    }
    if (updates.hasHq !== undefined) payload.hasHq = Boolean(updates.hasHq);
    if (updates.seeded !== undefined) payload.seeded = Boolean(updates.seeded);
    if (updates.jasonPastSalesImportKey !== undefined) {
      payload.jasonPastSalesImportKey = clampStr(String(updates.jasonPastSalesImportKey || ''), 80);
    }
    const next = patchDoc('workspace', SHARED_WORKSPACE_ID, payload);
    if (!next) {
      sendError(res, 404, 'Workspace not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/technicians', (req, res) => {
    const actor = actorFrom(req);
    const input = asRecord(req.body);
    const role = input.role === 'emergency' ? 'emergency' : input.role === 'helper' ? 'helper' : 'install';
    const id = makeDocId(role === 'emergency' ? 'emg' : role === 'helper' ? 'hlp' : 'inst');
    const ts = nowIso();
    putDoc('technicians', id, {
      ownerId: actor.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      name: clampStr(String(input.name || ''), VALIDATION_LIMITS.nameMax),
      role,
      vanLabel: clampStr(String(input.vanLabel || ''), VALIDATION_LIMITS.vanLabelMax),
      phone: clampStr(String(input.phone || ''), VALIDATION_LIMITS.phoneMax),
      color: /^#[0-9A-Fa-f]{6}$/.test(String(input.color || '')) ? String(input.color) : '#157A4A',
      status: input.status || 'available',
      skills: sanitizeStringArray(input.skills, VALIDATION_LIMITS.maxSkills, 60),
      baseAddress: clampStr(String(input.baseAddress || ''), VALIDATION_LIMITS.addressMax),
      baseLat: clampCoord(Number(input.baseLat || 0), -90, 90),
      baseLng: clampCoord(Number(input.baseLng || 0), -180, 180),
      hasBaseLocation: Boolean(input.hasBaseLocation),
      daysOff: sanitizeStringArray(input.daysOff, VALIDATION_LIMITS.maxDaysOff, 10),
      createdAt: ts,
      updatedAt: ts,
    });
    res.json({ id });
  });

  app.patch('/api/technicians/:id', (req, res) => {
    const updates = asRecord(req.body);
    const payload: Record<string, unknown> = {};
    if (updates.name !== undefined) payload.name = clampStr(String(updates.name), VALIDATION_LIMITS.nameMax);
    if (updates.role !== undefined) payload.role = updates.role;
    if (updates.vanLabel !== undefined) payload.vanLabel = clampStr(String(updates.vanLabel), VALIDATION_LIMITS.vanLabelMax);
    if (updates.phone !== undefined) payload.phone = clampStr(String(updates.phone), VALIDATION_LIMITS.phoneMax);
    if (updates.color !== undefined && /^#[0-9A-Fa-f]{6}$/.test(String(updates.color))) payload.color = updates.color;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.skills !== undefined) payload.skills = sanitizeStringArray(updates.skills, VALIDATION_LIMITS.maxSkills, 60);
    if (updates.baseAddress !== undefined) payload.baseAddress = clampStr(String(updates.baseAddress), VALIDATION_LIMITS.addressMax);
    if (updates.baseLat !== undefined) payload.baseLat = clampCoord(Number(updates.baseLat), -90, 90);
    if (updates.baseLng !== undefined) payload.baseLng = clampCoord(Number(updates.baseLng), -180, 180);
    if (updates.hasBaseLocation !== undefined) payload.hasBaseLocation = Boolean(updates.hasBaseLocation);
    if (updates.daysOff !== undefined) payload.daysOff = sanitizeStringArray(updates.daysOff, VALIDATION_LIMITS.maxDaysOff, 10);
    const next = patchDoc('technicians', req.params.id, payload);
    if (!next) {
      sendError(res, 404, 'Technician not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/technicians/:id', (req, res) => {
    if (!deleteDoc('technicians', req.params.id)) {
      sendError(res, 404, 'Technician not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/install-jobs', (req, res) => {
    const actor = actorFrom(req);
    const input = asRecord(req.body);
    const id = makeDocId('job');
    const ts = nowIso();
    const payload: Record<string, unknown> = {
      ownerId: actor.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      customerName: clampStr(String(input.customerName || ''), VALIDATION_LIMITS.nameMax),
      customerPhone: clampPhone(String(input.customerPhone || ''), VALIDATION_LIMITS.phoneMax),
      customerEmail: clampStr(String(input.customerEmail || ''), VALIDATION_LIMITS.emailMax),
      address: clampStr(String(input.address || ''), VALIDATION_LIMITS.addressMax),
      lat: clampCoord(Number(input.lat || 0), -90, 90),
      lng: clampCoord(Number(input.lng || 0), -180, 180),
      jobType: clampStr(String(input.jobType || ''), VALIDATION_LIMITS.jobTypeMax),
      requiredSkills: sanitizeStringArray(input.requiredSkills, VALIDATION_LIMITS.maxSkills, 60),
      crewSize: Math.max(1, Math.min(8, Math.round(Number(input.crewSize) || 2))),
      durationDays: clampDurationDays(Number(input.durationDays || 0)),
      urgency: input.urgency || 'standard',
      status: input.status || 'unscheduled',
      startDate: clampDateStr(String(input.startDate || '')),
      assignedTechIds: sanitizeStringArray(input.assignedTechIds, VALIDATION_LIMITS.maxAssignedTechs, 128),
      notes: clampStr(String(input.notes || ''), VALIDATION_LIMITS.notesMax),
      createdAt: ts,
      updatedAt: ts,
    };
    if (typeof input.placeId === 'string' && input.placeId.trim()) {
      payload.placeId = clampStr(input.placeId, VALIDATION_LIMITS.placeIdMax);
    }
    if (typeof input.coordsCachedAt === 'string' && input.coordsCachedAt.trim()) {
      payload.coordsCachedAt = clampStr(input.coordsCachedAt, VALIDATION_LIMITS.coordsCachedAtMax);
    }
    const startTime = clampStartTime(input.startTime ? String(input.startTime) : undefined);
    if (startTime) payload.startTime = startTime;
    if (typeof input.estimateNumber === 'string' && input.estimateNumber.trim()) {
      payload.estimateNumber = clampStr(input.estimateNumber, VALIDATION_LIMITS.estimateNumberMax);
    }
    if (typeof input.soldBy === 'string' && input.soldBy.trim()) {
      payload.soldBy = clampStr(input.soldBy, VALIDATION_LIMITS.soldByMax);
    }
    if (input.soldDate !== undefined) {
      const cleanedDate = clampDateStr(String(input.soldDate || ''));
      if (cleanedDate) payload.soldDate = cleanedDate;
    }
    if (typeof input.saleAmount === 'number' && Number.isFinite(input.saleAmount) && input.saleAmount >= 0) {
      payload.saleAmount = Math.min(10000000, Math.round(input.saleAmount * 100) / 100);
    }
    {
      const incoming = incomingUrl(input, 'podiumUrl', 'serviceTitanUrl');
      if (incoming !== undefined) {
        const safeUrl = clampHttpsUrl(incoming, VALIDATION_LIMITS.podiumUrlMax);
        if (safeUrl) {
          payload.podiumUrl = safeUrl;
          payload.serviceTitanUrl = safeUrl;
        }
      }
    }
    if (typeof input.acceptedEquipment === 'string' && input.acceptedEquipment.trim()) {
      payload.acceptedEquipment = clampStr(input.acceptedEquipment, VALIDATION_LIMITS.acceptedEquipmentMax);
    }
    if (input.depositDate !== undefined) {
      const cleanedDepositDate = clampDateStr(String(input.depositDate || ''));
      if (cleanedDepositDate) payload.depositDate = cleanedDepositDate;
    }
    if (typeof input.depositAmount === 'number' && Number.isFinite(input.depositAmount) && input.depositAmount > 0) {
      payload.depositAmount = Math.min(10000000, Math.round(input.depositAmount * 100) / 100);
    }
    if (input.isFinanced !== undefined) payload.isFinanced = Boolean(input.isFinanced);
    const electrical = clampElectrical(input.electrical ? String(input.electrical) : undefined);
    if (electrical) payload.electrical = electrical;
    const gotUtilities = clampUtilities(input.gotUtilities ? String(input.gotUtilities) : undefined);
    if (gotUtilities) payload.gotUtilities = gotUtilities;
    if (typeof input.preferredTimingNotes === 'string' && input.preferredTimingNotes.trim()) {
      payload.preferredTimingNotes = clampStr(input.preferredTimingNotes, VALIDATION_LIMITS.preferredTimingNotesMax);
    }
    if (input.neededByDate !== undefined) {
      const cleanedNeededBy = clampDateStr(String(input.neededByDate || ''));
      if (cleanedNeededBy) payload.neededByDate = cleanedNeededBy;
    }
    if (input.hasMassSaveRebate !== undefined) payload.hasMassSaveRebate = Boolean(input.hasMassSaveRebate);
    if (
      input.hasMassSaveRebate &&
      typeof input.massSaveRebateAmount === 'number' &&
      Number.isFinite(input.massSaveRebateAmount) &&
      input.massSaveRebateAmount > 0
    ) {
      payload.massSaveRebateAmount = Math.min(10000000, Math.round(input.massSaveRebateAmount * 100) / 100);
    }
    if (typeof input.photoCount === 'number' && Number.isFinite(input.photoCount) && input.photoCount >= 0) {
      payload.photoCount = Math.min(500, Math.round(input.photoCount));
    }
    if (input.gaveSchedule !== undefined) payload.gaveSchedule = Boolean(input.gaveSchedule);
    if (input.electricChecked !== undefined) payload.electricChecked = Boolean(input.electricChecked);
    if (input.jasonHotWaterOrGenerator !== undefined) {
      payload.jasonHotWaterOrGenerator = Boolean(input.jasonHotWaterOrGenerator);
    }
    if (input.jasonEquipmentType !== undefined) {
      const cleanedEquip = clampJasonEquipmentType(String(input.jasonEquipmentType || ''));
      if (cleanedEquip) payload.jasonEquipmentType = cleanedEquip;
    }
    if (input.jasonPaidInFull !== undefined) payload.jasonPaidInFull = Boolean(input.jasonPaidInFull);
    if (input.jasonCommissionPaid !== undefined) payload.jasonCommissionPaid = Boolean(input.jasonCommissionPaid);
    if (input.jasonNeedsReview !== undefined) payload.jasonNeedsReview = Boolean(input.jasonNeedsReview);
    if (input.jasonLowerMargin !== undefined) payload.jasonLowerMargin = Boolean(input.jasonLowerMargin);
    if (typeof input.jasonSalesNotes === 'string' && input.jasonSalesNotes.trim()) {
      payload.jasonSalesNotes = clampStr(input.jasonSalesNotes, VALIDATION_LIMITS.notesMax);
    }
    putDoc('installJobs', id, payload);
    res.json({ id });
  });

  app.patch('/api/install-jobs/:id', (req, res) => {
    const updates = asRecord(req.body);
    const payload: Record<string, unknown> = {};
    if (updates.customerName !== undefined) payload.customerName = clampStr(String(updates.customerName), VALIDATION_LIMITS.nameMax);
    if (updates.customerPhone !== undefined) payload.customerPhone = clampPhone(String(updates.customerPhone), VALIDATION_LIMITS.phoneMax);
    if (updates.customerEmail !== undefined) payload.customerEmail = clampStr(String(updates.customerEmail), VALIDATION_LIMITS.emailMax);
    if (updates.address !== undefined) payload.address = clampStr(String(updates.address), VALIDATION_LIMITS.addressMax);
    if (updates.lat !== undefined) payload.lat = clampCoord(Number(updates.lat), -90, 90);
    if (updates.lng !== undefined) payload.lng = clampCoord(Number(updates.lng), -180, 180);
    if (updates.placeId !== undefined) payload.placeId = clampStr(String(updates.placeId), VALIDATION_LIMITS.placeIdMax);
    if (updates.coordsCachedAt !== undefined) {
      payload.coordsCachedAt = clampStr(String(updates.coordsCachedAt), VALIDATION_LIMITS.coordsCachedAtMax);
    }
    if (updates.jobType !== undefined) payload.jobType = clampStr(String(updates.jobType), VALIDATION_LIMITS.jobTypeMax);
    if (updates.requiredSkills !== undefined) {
      payload.requiredSkills = sanitizeStringArray(updates.requiredSkills, VALIDATION_LIMITS.maxSkills, 60);
    }
    if (updates.crewSize !== undefined && Number.isFinite(Number(updates.crewSize))) {
      payload.crewSize = Math.max(1, Math.min(8, Math.round(Number(updates.crewSize))));
    }
    if (updates.durationDays !== undefined) payload.durationDays = clampDurationDays(Number(updates.durationDays));
    if (updates.urgency !== undefined) payload.urgency = updates.urgency;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.startDate !== undefined) payload.startDate = clampDateStr(String(updates.startDate));
    if (updates.startTime !== undefined) payload.startTime = clampStartTime(String(updates.startTime));
    if (updates.assignedTechIds !== undefined) {
      payload.assignedTechIds = sanitizeStringArray(updates.assignedTechIds, VALIDATION_LIMITS.maxAssignedTechs, 128);
    }
    if (updates.notes !== undefined) payload.notes = clampStr(String(updates.notes), VALIDATION_LIMITS.notesMax);
    if (updates.estimateNumber !== undefined) {
      payload.estimateNumber = clampStr(String(updates.estimateNumber), VALIDATION_LIMITS.estimateNumberMax);
    }
    if (updates.soldBy !== undefined) payload.soldBy = clampStr(String(updates.soldBy), VALIDATION_LIMITS.soldByMax);
    if (updates.soldDate !== undefined) payload.soldDate = clampDateStr(String(updates.soldDate));
    if (updates.saleAmount !== undefined && Number.isFinite(Number(updates.saleAmount)) && Number(updates.saleAmount) >= 0) {
      payload.saleAmount = Math.min(10000000, Math.round(Number(updates.saleAmount) * 100) / 100);
    }
    {
      const incoming = incomingUrl(updates, 'podiumUrl', 'serviceTitanUrl');
      if (incoming !== undefined) {
        const safeUrl = clampHttpsUrl(incoming, VALIDATION_LIMITS.podiumUrlMax);
        payload.podiumUrl = safeUrl;
        payload.serviceTitanUrl = safeUrl;
      }
    }
    if (updates.acceptedEquipment !== undefined) {
      payload.acceptedEquipment = clampStr(String(updates.acceptedEquipment), VALIDATION_LIMITS.acceptedEquipmentMax);
    }
    if (updates.depositDate !== undefined) payload.depositDate = clampDateStr(String(updates.depositDate));
    if (updates.depositAmount !== undefined && Number.isFinite(Number(updates.depositAmount)) && Number(updates.depositAmount) >= 0) {
      payload.depositAmount = Math.min(10000000, Math.round(Number(updates.depositAmount) * 100) / 100);
    }
    if (updates.isFinanced !== undefined) payload.isFinanced = Boolean(updates.isFinanced);
    if (updates.electrical !== undefined) payload.electrical = clampElectrical(String(updates.electrical));
    if (updates.gotUtilities !== undefined) payload.gotUtilities = clampUtilities(String(updates.gotUtilities));
    if (updates.preferredTimingNotes !== undefined) {
      payload.preferredTimingNotes = clampStr(String(updates.preferredTimingNotes), VALIDATION_LIMITS.preferredTimingNotesMax);
    }
    if (updates.neededByDate !== undefined) payload.neededByDate = clampDateStr(String(updates.neededByDate));
    if (updates.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(updates.hasMassSaveRebate);
      if (!updates.hasMassSaveRebate) payload.massSaveRebateAmount = 0;
    }
    if (updates.massSaveRebateAmount !== undefined && Number.isFinite(Number(updates.massSaveRebateAmount)) && Number(updates.massSaveRebateAmount) >= 0) {
      payload.massSaveRebateAmount =
        updates.hasMassSaveRebate === false
          ? 0
          : Math.min(10000000, Math.round(Number(updates.massSaveRebateAmount) * 100) / 100);
    }
    if (updates.photoCount !== undefined && Number.isFinite(Number(updates.photoCount)) && Number(updates.photoCount) >= 0) {
      payload.photoCount = Math.min(500, Math.round(Number(updates.photoCount)));
    }
    if (updates.gaveSchedule !== undefined) payload.gaveSchedule = Boolean(updates.gaveSchedule);
    if (updates.electricChecked !== undefined) payload.electricChecked = Boolean(updates.electricChecked);
    if (updates.jasonHotWaterOrGenerator !== undefined) {
      payload.jasonHotWaterOrGenerator = Boolean(updates.jasonHotWaterOrGenerator);
    }
    if (updates.jasonEquipmentType !== undefined) {
      payload.jasonEquipmentType = clampJasonEquipmentType(String(updates.jasonEquipmentType));
    }
    if (updates.jasonPaidInFull !== undefined) payload.jasonPaidInFull = Boolean(updates.jasonPaidInFull);
    if (updates.jasonCommissionPaid !== undefined) payload.jasonCommissionPaid = Boolean(updates.jasonCommissionPaid);
    if (updates.jasonNeedsReview !== undefined) payload.jasonNeedsReview = Boolean(updates.jasonNeedsReview);
    if (updates.jasonLowerMargin !== undefined) payload.jasonLowerMargin = Boolean(updates.jasonLowerMargin);
    if (updates.jasonSalesNotes !== undefined) {
      payload.jasonSalesNotes = clampStr(String(updates.jasonSalesNotes), VALIDATION_LIMITS.notesMax);
    }
    const next = patchDoc('installJobs', req.params.id, payload);
    if (!next) {
      sendError(res, 404, 'Install job not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/install-jobs/:id', (req, res) => {
    if (!deleteDoc('installJobs', req.params.id)) {
      sendError(res, 404, 'Install job not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/sales-leads', (req, res) => {
    const actor = actorFrom(req);
    const input = asRecord(req.body);
    const source = typeof input.source === 'string' ? input.source.trim() : '';
    if (
      isPodiumLeadIntakePaused() &&
      (source.toLowerCase() === 'podium' || String(input.podiumContactUid || '').trim())
    ) {
      sendError(res, 409, 'Podium lead import is paused.');
      return;
    }
    const id = makeDocId('lead');
    const ts = nowIso();
    const sanitizedEstimates = sanitizeSalesEstimates(input.estimates);
    const payload: Record<string, unknown> = {
      ownerId: actor.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      customerName: clampStr(String(input.customerName || ''), VALIDATION_LIMITS.nameMax) || 'Unnamed Lead',
      createdDate: clampDateStr(String(input.createdDate || '')) || defaultTodayStr(),
      notes: clampStr(String(input.notes || ''), VALIDATION_LIMITS.leadNotesMax),
      address: clampStr(String(input.address || ''), VALIDATION_LIMITS.addressMax),
      customerPhone: clampPhone(String(input.customerPhone || ''), VALIDATION_LIMITS.phoneMax),
      customerEmail: clampStr(String(input.customerEmail || ''), VALIDATION_LIMITS.emailMax),
      estimatePageUrl: clampHttpsUrl(
        String(incomingUrl(input, 'podiumPageUrl', 'estimatePageUrl', 'podiumUrl') || ''),
        VALIDATION_LIMITS.podiumUrlMax
      ),
      podiumPageUrl: clampHttpsUrl(
        String(incomingUrl(input, 'podiumPageUrl', 'estimatePageUrl', 'podiumUrl') || ''),
        VALIDATION_LIMITS.podiumUrlMax
      ),
      estimates: sanitizedEstimates,
      status: clampSalesLeadStatus(String(input.status || 'open')),
      createdAt: ts,
      updatedAt: ts,
    };
    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) payload.lat = clampCoord(input.lat, -90, 90);
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) payload.lng = clampCoord(input.lng, -180, 180);
    if (typeof input.salesRep === 'string' && input.salesRep.trim()) {
      payload.salesRep = clampStr(input.salesRep, VALIDATION_LIMITS.soldByMax);
    }
    if (input.called !== undefined) payload.called = Boolean(input.called);
    if (input.texted !== undefined) payload.texted = Boolean(input.texted);
    if (input.voicemail !== undefined) payload.voicemail = Boolean(input.voicemail);
    if (input.emailed !== undefined) payload.emailed = Boolean(input.emailed);
    if (input.followUpDate !== undefined) {
      const cleanedFollowUp = clampDateStr(String(input.followUpDate || ''));
      if (cleanedFollowUp) payload.followUpDate = cleanedFollowUp;
    }
    payload.leadTag =
      input.leadTag !== undefined
        ? clampSalesLeadTag(String(input.leadTag || ''))
        : sanitizedEstimates.length === 0
          ? 'no_estimate'
          : 'no_reply';
    if (input.isHot !== undefined) payload.isHot = Boolean(input.isHot);
    if (input.hasMassSaveRebate !== undefined) payload.hasMassSaveRebate = Boolean(input.hasMassSaveRebate);
    if (
      input.hasMassSaveRebate &&
      typeof input.massSaveRebateAmount === 'number' &&
      Number.isFinite(input.massSaveRebateAmount) &&
      input.massSaveRebateAmount > 0
    ) {
      payload.massSaveRebateAmount = Math.min(10000000, Math.round(input.massSaveRebateAmount * 100) / 100);
    }
    if (typeof input.photoCount === 'number' && Number.isFinite(input.photoCount) && input.photoCount >= 0) {
      payload.photoCount = Math.min(500, Math.round(input.photoCount));
    }
    if (input.soldEstimateIds !== undefined) {
      payload.soldEstimateIds = sanitizeSoldEstimateIds(input.soldEstimateIds as string[]);
    }
    if (typeof input.source === 'string' && input.source.trim()) {
      payload.source = clampStr(input.source, 40);
    }
    if (typeof input.podiumContactUid === 'string' && input.podiumContactUid.trim()) {
      payload.podiumContactUid = clampStr(input.podiumContactUid, 80);
    }
    putDoc('salesLeads', id, payload);
    res.json({ id });
  });

  app.patch('/api/sales-leads/:id', (req, res) => {
    const updates = asRecord(req.body);
    const payload: Record<string, unknown> = {};
    if (updates.customerName !== undefined) {
      const cleanedName = clampStr(String(updates.customerName), VALIDATION_LIMITS.nameMax);
      if (cleanedName) payload.customerName = cleanedName;
    }
    if (updates.createdDate !== undefined) {
      const cleanedDate = clampDateStr(String(updates.createdDate));
      if (cleanedDate) payload.createdDate = cleanedDate;
    }
    if (updates.notes !== undefined) payload.notes = clampStr(String(updates.notes), VALIDATION_LIMITS.leadNotesMax);
    if (updates.address !== undefined) payload.address = clampStr(String(updates.address), VALIDATION_LIMITS.addressMax);
    if (updates.lat !== undefined) payload.lat = clampCoord(Number(updates.lat), -90, 90);
    if (updates.lng !== undefined) payload.lng = clampCoord(Number(updates.lng), -180, 180);
    if (updates.customerPhone !== undefined) payload.customerPhone = clampPhone(String(updates.customerPhone), VALIDATION_LIMITS.phoneMax);
    if (updates.customerEmail !== undefined) payload.customerEmail = clampStr(String(updates.customerEmail), VALIDATION_LIMITS.emailMax);
    if (updates.source !== undefined) payload.source = clampStr(String(updates.source), 40);
    if (updates.podiumContactUid !== undefined) {
      payload.podiumContactUid = clampStr(String(updates.podiumContactUid), 80);
    }
    {
      const incoming = incomingUrl(updates, 'podiumPageUrl', 'estimatePageUrl', 'podiumUrl');
      if (incoming !== undefined) {
        const safeUrl = clampHttpsUrl(incoming, VALIDATION_LIMITS.podiumUrlMax);
        payload.estimatePageUrl = safeUrl;
        payload.podiumPageUrl = safeUrl;
      }
    }
    if (updates.estimates !== undefined) payload.estimates = sanitizeSalesEstimates(updates.estimates);
    if (updates.status !== undefined) payload.status = clampSalesLeadStatus(String(updates.status));
    if (updates.salesRep !== undefined) payload.salesRep = clampStr(String(updates.salesRep), VALIDATION_LIMITS.soldByMax);
    if (updates.called !== undefined) payload.called = Boolean(updates.called);
    if (updates.texted !== undefined) payload.texted = Boolean(updates.texted);
    if (updates.voicemail !== undefined) payload.voicemail = Boolean(updates.voicemail);
    if (updates.emailed !== undefined) payload.emailed = Boolean(updates.emailed);
    if (updates.followUpDate !== undefined) payload.followUpDate = clampDateStr(String(updates.followUpDate));
    if (updates.leadTag !== undefined) payload.leadTag = clampSalesLeadTag(String(updates.leadTag));
    if (updates.isHot !== undefined) payload.isHot = Boolean(updates.isHot);
    if (updates.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(updates.hasMassSaveRebate);
      if (!updates.hasMassSaveRebate) payload.massSaveRebateAmount = 0;
    }
    if (updates.massSaveRebateAmount !== undefined && Number.isFinite(Number(updates.massSaveRebateAmount)) && Number(updates.massSaveRebateAmount) >= 0) {
      payload.massSaveRebateAmount =
        updates.hasMassSaveRebate === false
          ? 0
          : Math.min(10000000, Math.round(Number(updates.massSaveRebateAmount) * 100) / 100);
    }
    if (updates.photoCount !== undefined && Number.isFinite(Number(updates.photoCount)) && Number(updates.photoCount) >= 0) {
      payload.photoCount = Math.min(500, Math.round(Number(updates.photoCount)));
    }
    if (updates.soldEstimateIds !== undefined) {
      payload.soldEstimateIds = sanitizeSoldEstimateIds(updates.soldEstimateIds as string[]);
    }
    if (updates.crmBoard === 'sales_crm' || updates.crmBoard === 'third_party') {
      payload.crmBoard = updates.crmBoard;
    }
    const next = patchDoc('salesLeads', req.params.id, payload);
    if (!next) {
      sendError(res, 404, 'Sales lead not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/sales-leads/:id', (req, res) => {
    if (!deleteDoc('salesLeads', req.params.id)) {
      sendError(res, 404, 'Sales lead not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/plumbing-leads', (req, res) => {
    const actor = actorFrom(req);
    const input = asRecord(req.body);
    const id = makeDocId('plumb');
    const ts = nowIso();
    putDoc('plumbingLeads', id, {
      ownerId: actor.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      customerName: clampStr(String(input.customerName || ''), VALIDATION_LIMITS.nameMax) || 'Unnamed Customer',
      customerEmail: clampStr(String(input.customerEmail || ''), VALIDATION_LIMITS.emailMax),
      customerPhone: clampPhone(String(input.customerPhone || ''), VALIDATION_LIMITS.phoneMax),
      address: clampStr(String(input.address || ''), VALIDATION_LIMITS.addressMax),
      lat: typeof input.lat === 'number' && Number.isFinite(input.lat) ? clampCoord(input.lat, -90, 90) : 0,
      lng: typeof input.lng === 'number' && Number.isFinite(input.lng) ? clampCoord(input.lng, -180, 180) : 0,
      serviceTitanUrl: clampHttpsUrl(
        String(incomingUrl(input, 'podiumUrl', 'serviceTitanUrl') || ''),
        VALIDATION_LIMITS.podiumUrlMax
      ),
      podiumUrl: clampHttpsUrl(
        String(incomingUrl(input, 'podiumUrl', 'serviceTitanUrl') || ''),
        VALIDATION_LIMITS.podiumUrlMax
      ),
      podiumContactUid: clampStr(String(input.podiumContactUid || ''), 80) || undefined,
      podiumConversationUid: clampStr(String(input.podiumConversationUid || ''), 80) || undefined,
      jobSummary: clampStr(String(input.jobSummary || ''), VALIDATION_LIMITS.jobSummaryMax),
      notes: clampStr(String(input.notes || ''), VALIDATION_LIMITS.leadNotesMax),
      createdDate: clampDateStr(String(input.createdDate || '')) || defaultTodayStr(),
      neededByDate: clampDateStr(String(input.neededByDate || '')),
      status: clampPlumbingLeadStatus(String(input.status || 'open')),
      isUrgent: Boolean(input.isUrgent),
      createdAt: ts,
      updatedAt: ts,
    });
    res.json({ id });
  });

  app.patch('/api/plumbing-leads/:id', (req, res) => {
    const updates = asRecord(req.body);
    const payload: Record<string, unknown> = {};
    if (updates.customerName !== undefined) {
      const cleanedName = clampStr(String(updates.customerName), VALIDATION_LIMITS.nameMax);
      if (cleanedName) payload.customerName = cleanedName;
    }
    if (updates.customerEmail !== undefined) payload.customerEmail = clampStr(String(updates.customerEmail), VALIDATION_LIMITS.emailMax);
    if (updates.customerPhone !== undefined) payload.customerPhone = clampPhone(String(updates.customerPhone), VALIDATION_LIMITS.phoneMax);
    if (updates.address !== undefined) payload.address = clampStr(String(updates.address), VALIDATION_LIMITS.addressMax);
    if (updates.lat !== undefined) payload.lat = clampCoord(Number(updates.lat), -90, 90);
    if (updates.lng !== undefined) payload.lng = clampCoord(Number(updates.lng), -180, 180);
    {
      const incoming = incomingUrl(updates, 'podiumUrl', 'serviceTitanUrl');
      if (incoming !== undefined) {
        const safeUrl = clampHttpsUrl(incoming, VALIDATION_LIMITS.podiumUrlMax);
        payload.serviceTitanUrl = safeUrl;
        payload.podiumUrl = safeUrl;
      }
    }
    if (updates.jobSummary !== undefined) payload.jobSummary = clampStr(String(updates.jobSummary), VALIDATION_LIMITS.jobSummaryMax);
    if (updates.notes !== undefined) payload.notes = clampStr(String(updates.notes), VALIDATION_LIMITS.leadNotesMax);
    if (updates.createdDate !== undefined) {
      const cleanedDate = clampDateStr(String(updates.createdDate));
      if (cleanedDate) payload.createdDate = cleanedDate;
    }
    if (updates.neededByDate !== undefined) payload.neededByDate = clampDateStr(String(updates.neededByDate));
    if (updates.status !== undefined) payload.status = clampPlumbingLeadStatus(String(updates.status));
    if (updates.isUrgent !== undefined) payload.isUrgent = Boolean(updates.isUrgent);
    if (updates.podiumContactUid !== undefined) {
      payload.podiumContactUid = clampStr(String(updates.podiumContactUid || ''), 80);
    }
    if (updates.podiumConversationUid !== undefined) {
      payload.podiumConversationUid = clampStr(String(updates.podiumConversationUid || ''), 80);
    }
    const next = patchDoc('plumbingLeads', req.params.id, payload);
    if (!next) {
      sendError(res, 404, 'Plumbing lead not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/plumbing-leads/:id', (req, res) => {
    if (!deleteDoc('plumbingLeads', req.params.id)) {
      sendError(res, 404, 'Plumbing lead not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/photos', (req, res) => {
    const entityType = req.query.entityType === 'job' ? 'job' : 'lead';
    const entityId = String(req.query.entityId || '');
    const entityKey = `${entityType}_${entityId}`;
    const photos = listDocs('photos')
      .filter((row) => String(row.data.entityKey || '') === entityKey)
      .map((row) => mapPhoto(row.id, row.data))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
    res.json({ photos });
  });

  app.get('/api/photos/:id/data', (req, res) => {
    const doc = getDoc('photos', req.params.id);
    if (!doc) {
      sendError(res, 404, 'Photo not found.');
      return;
    }
    res.json({ dataUrl: String(doc.dataUrl || '') });
  });

  app.post('/api/photos', (req, res) => {
    const actor = actorFrom(req);
    const input = asRecord(req.body);
    const mimeType =
      input.mimeType === 'application/pdf' ||
      input.mimeType === 'image/png' ||
      input.mimeType === 'image/webp' ||
      input.mimeType === 'image/jpeg'
        ? input.mimeType
        : 'image/jpeg';
    const entityType = input.entityType === 'job' ? 'job' : 'lead';
    const entityId = clampStr(String(input.entityId || ''), 128);
    if (!entityId) {
      sendError(res, 400, 'A lead or job is required to upload an attachment.');
      return;
    }
    const dataUrl = String(input.dataUrl || '');
    if (!dataUrl) {
      sendError(res, 400, 'Attachment data is missing.');
      return;
    }
    const id = makeDocId(mimeType === 'application/pdf' ? 'doc' : 'photo');
    const ts = nowIso();
    const fallbackName = mimeType === 'application/pdf' ? 'document.pdf' : 'photo.jpg';
    putDoc('photos', id, {
      ownerId: actor.uid,
      workspaceId: SHARED_WORKSPACE_ID,
      entityType,
      entityId,
      entityKey: `${entityType}_${entityId}`,
      fileName: clampStr(String(input.fileName || ''), VALIDATION_LIMITS.photoFileNameMax) || fallbackName,
      caption: clampStr(String(input.caption || ''), VALIDATION_LIMITS.photoCaptionMax),
      mimeType,
      dataUrl,
      chunkCount: 0,
      width: Math.max(0, Math.min(4096, Math.round(Number(input.width || 0)))),
      height: Math.max(0, Math.min(4096, Math.round(Number(input.height || 0)))),
      sizeBytes: Math.max(1, Math.min(VALIDATION_LIMITS.pdfMaxBytes * 2, Math.round(Number(input.sizeBytes || dataUrl.length)))),
      uploadedByEmail: clampStr(String(input.uploadedByEmail || actor.email), 120),
      createdAt: ts,
      createdAtMs: Date.now(),
      updatedAt: ts,
    });
    res.json({ id });
  });

  app.patch('/api/photos/:id', (req, res) => {
    const updates = asRecord(req.body);
    const next = patchDoc('photos', req.params.id, {
      caption: clampStr(String(updates.caption || ''), VALIDATION_LIMITS.photoCaptionMax),
    });
    if (!next) {
      sendError(res, 404, 'Photo not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.delete('/api/photos/:id', (req, res) => {
    if (!deleteDoc('photos', req.params.id)) {
      sendError(res, 404, 'Photo not found.');
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/photos/copy-lead-to-job', (req, res) => {
    const actor = actorFrom(req);
    const body = asRecord(req.body);
    const leadId = String(body.leadId || '');
    const jobId = String(body.jobId || '');
    if (!leadId || !jobId) {
      sendError(res, 400, 'Lead and job ids are required.');
      return;
    }
    const source = listDocs('photos').filter((row) => String(row.data.entityKey || '') === `lead_${leadId}`);
    let copied = 0;
    for (const row of source) {
      const mapped = mapPhoto(row.id, row.data);
      if (!mapped.dataUrl) continue;
      const id = makeDocId(mapped.mimeType === 'application/pdf' ? 'doc' : 'photo');
      const ts = nowIso();
      putDoc('photos', id, {
        ...row.data,
        ownerId: actor.uid,
        entityType: 'job',
        entityId: jobId,
        entityKey: `job_${jobId}`,
        createdAt: ts,
        createdAtMs: Date.now(),
        updatedAt: ts,
      });
      copied += 1;
    }
    if (copied > 0) {
      patchDoc('installJobs', jobId, { photoCount: copied });
    }
    res.json({ copied });
  });

  app.post('/api/photos/sync-count', (req, res) => {
    const body = asRecord(req.body);
    const entityType = body.entityType === 'job' ? 'job' : 'lead';
    const entityId = String(body.entityId || '');
    const count = Math.max(0, Math.min(500, Math.round(Number(body.count || 0))));
    if (!entityId) {
      sendError(res, 400, 'Entity id is required.');
      return;
    }
    if (entityType === 'lead') patchDoc('salesLeads', entityId, { photoCount: count });
    else patchDoc('installJobs', entityId, { photoCount: count });
    res.json({ ok: true });
  });
}

export function storeStats() {
  return {
    technicians: countDocs('technicians'),
    installJobs: countDocs('installJobs'),
    salesLeads: countDocs('salesLeads'),
    plumbingLeads: countDocs('plumbingLeads'),
    photos: countDocs('photos'),
  };
}
