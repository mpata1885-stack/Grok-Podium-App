import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import {
  AttachmentMimeType,
  DEFAULT_TEAM_SEED,
  HVAC_SKILLS,
  HvacSkill,
  InstallJob,
  LEGACY_PLACEHOLDER_NAMES,
  LeadPhoto,
  PhotoEntityType,
  PlumbingLead,
  PlumbingLeadStatus,
  SalesLead,
  SalesLeadEstimate,
  SalesLeadStatus,
  SalesLeadTag,
  Technician,
  VALIDATION_LIMITS,
  Workspace,
} from './types/hvac';

export const DEFAULT_COMPANY_NAME = 'Monomoy Mechanical';
export const SHARED_WORKSPACE_ID = 'monomoy_mechanical_shared';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

function clampStr(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function clampCoord(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, val));
}

function clampHttpsUrl(val: string | undefined, maxLen: number): string {
  const trimmed = (val || '').trim().slice(0, maxLen);
  if (!trimmed) return '';
  return /^https:\/\/.+/.test(trimmed) ? trimmed : '';
}

function clampDateStr(val: string | undefined): string {
  const trimmed = (val || '').trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? trimmed : '';
}

function clampDurationDays(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  const rounded = Math.round(val * 100) / 100;
  return Math.max(VALIDATION_LIMITS.minDurationDays, Math.min(VALIDATION_LIMITS.maxDurationDays, rounded));
}

function clampElectrical(val: string | undefined): '' | 'Yes' | 'No' | 'NA' | '?' {
  const v = (val || '').trim();
  if (v === 'Yes' || v === 'No' || v === 'NA' || v === '?') return v;
  return '';
}

function clampUtilities(val: string | undefined): '' | 'Yes' | 'No' | 'NA' {
  const v = (val || '').trim();
  if (v === 'Yes' || v === 'No' || v === 'NA') return v;
  return '';
}

function clampStartTime(val: string | undefined): '' | '8AM' | '1PM' {
  const v = (val || '').trim().toUpperCase();
  if (v === '8AM' || v === '1PM') return v;
  return '';
}

function clampJasonEquipmentType(val: string | undefined): '' | 'Hot Water Heater' | 'Generator' {
  const v = (val || '').trim();
  if (v === 'Hot Water Heater' || v === 'Generator') return v;
  return '';
}

function sanitizeStringArray(arr: unknown, maxItems: number, maxItemLen: number): string[] {
  if (!Array.isArray(arr)) return [];
  return arr
    .map((item) => clampStr(String(item || ''), maxItemLen))
    .filter((item) => item.length > 0)
    .slice(0, maxItems);
}

function makeDocId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function sanitizeLegacyJobForShared(
  uid: string,
  d: Record<string, unknown>
): Record<string, unknown> {
  const rawUrgency = String(d.urgency || 'standard');
  const urgency =
    rawUrgency === 'emergency' ||
    rawUrgency === 'urgent' ||
    rawUrgency === 'high' ||
    rawUrgency === 'standard'
      ? rawUrgency
      : 'standard';

  const rawStatus = String(d.status || 'unscheduled');
  let status =
    rawStatus === 'unscheduled' ||
    rawStatus === 'scheduled' ||
    rawStatus === 'in_progress' ||
    rawStatus === 'completed' ||
    rawStatus === 'cancelled'
      ? rawStatus
      : 'unscheduled';

  const startDate = clampDateStr(String(d.startDate || ''));
  if (status === 'unscheduled' && startDate.length > 0) {
    status = 'scheduled';
  }

  const payload: Record<string, unknown> = {
    ownerId: uid,
    workspaceId: SHARED_WORKSPACE_ID,
    customerName: clampStr(String(d.customerName || ''), VALIDATION_LIMITS.nameMax) || 'Customer',
    customerPhone: clampStr(String(d.customerPhone || ''), VALIDATION_LIMITS.phoneMax),
    address: clampStr(String(d.address || ''), VALIDATION_LIMITS.addressMax) || 'Cape Cod, MA',
    lat: clampCoord(Number(d.lat || 0), -90, 90),
    lng: clampCoord(Number(d.lng || 0), -180, 180),
    jobType: clampStr(String(d.jobType || ''), VALIDATION_LIMITS.jobTypeMax),
    requiredSkills: sanitizeStringArray(d.requiredSkills, VALIDATION_LIMITS.maxSkills, 60),
    crewSize: Math.max(1, Math.min(8, Math.round(Number(d.crewSize || 2)) || 2)),
    durationDays: clampDurationDays(Number(d.durationDays || 0)),
    urgency,
    status,
    startDate,
    assignedTechIds: sanitizeStringArray(
      d.assignedTechIds,
      VALIDATION_LIMITS.maxAssignedTechs,
      128
    ),
    notes: clampStr(String(d.notes || ''), VALIDATION_LIMITS.notesMax),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const startTime = clampStartTime(d.startTime ? String(d.startTime) : undefined);
  if (startTime) payload.startTime = startTime;

  const estimateNumber = clampStr(String(d.estimateNumber || ''), VALIDATION_LIMITS.estimateNumberMax);
  if (estimateNumber) payload.estimateNumber = estimateNumber;

  const soldBy = clampStr(String(d.soldBy || ''), VALIDATION_LIMITS.soldByMax);
  if (soldBy) payload.soldBy = soldBy;

  const soldDate = clampDateStr(d.soldDate ? String(d.soldDate) : undefined);
  if (soldDate) payload.soldDate = soldDate;

  if (typeof d.saleAmount === 'number' && Number.isFinite(d.saleAmount) && d.saleAmount >= 0) {
    payload.saleAmount = Math.min(10000000, Math.round(d.saleAmount * 100) / 100);
  }

  const serviceTitanUrl = clampHttpsUrl(
    d.serviceTitanUrl ? String(d.serviceTitanUrl) : undefined,
    VALIDATION_LIMITS.serviceTitanUrlMax
  );
  if (serviceTitanUrl) payload.serviceTitanUrl = serviceTitanUrl;

  const acceptedEquipment = clampStr(
    String(d.acceptedEquipment || ''),
    VALIDATION_LIMITS.acceptedEquipmentMax
  );
  if (acceptedEquipment) payload.acceptedEquipment = acceptedEquipment;

  const depositDate = clampDateStr(d.depositDate ? String(d.depositDate) : undefined);
  if (depositDate) payload.depositDate = depositDate;

  if (typeof d.depositAmount === 'number' && Number.isFinite(d.depositAmount) && d.depositAmount > 0) {
    payload.depositAmount = Math.min(10000000, Math.round(d.depositAmount * 100) / 100);
  }

  if (typeof d.isFinanced === 'boolean') {
    payload.isFinanced = d.isFinanced;
  }

  const electrical = clampElectrical(d.electrical ? String(d.electrical) : undefined);
  if (electrical) payload.electrical = electrical;

  const gotUtilities = clampUtilities(d.gotUtilities ? String(d.gotUtilities) : undefined);
  if (gotUtilities) payload.gotUtilities = gotUtilities;

  const preferredTimingNotes = clampStr(
    String(d.preferredTimingNotes || ''),
    VALIDATION_LIMITS.preferredTimingNotesMax
  );
  if (preferredTimingNotes) payload.preferredTimingNotes = preferredTimingNotes;

  const neededByDate = clampDateStr(d.neededByDate ? String(d.neededByDate) : undefined);
  if (neededByDate) payload.neededByDate = neededByDate;

  if (typeof d.hasMassSaveRebate === 'boolean') {
    payload.hasMassSaveRebate = d.hasMassSaveRebate;
  }

  if (
    d.hasMassSaveRebate === true &&
    typeof d.massSaveRebateAmount === 'number' &&
    Number.isFinite(d.massSaveRebateAmount) &&
    d.massSaveRebateAmount > 0
  ) {
    payload.massSaveRebateAmount = Math.min(
      10000000,
      Math.round(d.massSaveRebateAmount * 100) / 100
    );
  }

  return payload;
}

function sanitizeLegacyTechForShared(
  uid: string,
  d: Record<string, unknown>
): Record<string, unknown> {
  const rawRole = String(d.role || 'install');
  const role =
    rawRole === 'emergency' || rawRole === 'service'
      ? 'emergency'
      : rawRole === 'helper'
        ? 'helper'
        : 'install';

  const rawStatus = String(d.status || 'available');
  const status =
    rawStatus === 'available' ||
    rawStatus === 'on_job' ||
    rawStatus === 'en_route' ||
    rawStatus === 'off_duty'
      ? rawStatus
      : 'available';

  const rawColor = String(d.color || '#1D4ED8');
  const color = /^#[0-9A-Fa-f]{6}$/.test(rawColor) ? rawColor : '#1D4ED8';

  const validDaysOff = sanitizeStringArray(d.daysOff, VALIDATION_LIMITS.maxDaysOff, 10).filter(
    (s) => /^\d{4}-\d{2}-\d{2}$/.test(s)
  );

  return {
    ownerId: uid,
    workspaceId: SHARED_WORKSPACE_ID,
    name: clampStr(String(d.name || ''), VALIDATION_LIMITS.nameMax) || 'Technician',
    role,
    vanLabel: clampStr(String(d.vanLabel || ''), VALIDATION_LIMITS.vanLabelMax),
    phone: clampStr(String(d.phone || ''), VALIDATION_LIMITS.phoneMax),
    color,
    status,
    skills: sanitizeStringArray(d.skills, VALIDATION_LIMITS.maxSkills, 60),
    baseAddress: clampStr(String(d.baseAddress || ''), VALIDATION_LIMITS.addressMax),
    baseLat: clampCoord(Number(d.baseLat || 0), -90, 90),
    baseLng: clampCoord(Number(d.baseLng || 0), -180, 180),
    hasBaseLocation: Boolean(d.hasBaseLocation),
    daysOff: validDaysOff,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

export interface WorkspaceBootstrapResult {
  migratedJobsCount: number;
}

export async function ensureWorkspaceAndRoster(uid: string): Promise<WorkspaceBootstrapResult> {
  const workspacePath = `workspaces/${SHARED_WORKSPACE_ID}`;
  const workspaceRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID);
  const memberRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'members', uid);
  let migratedJobsCount = 0;

  try {
    // 1. Ensure shared company workspace document exists
    let wsSnap = await getDoc(workspaceRef);
    if (!wsSnap.exists()) {
      await setDoc(workspaceRef, {
        ownerId: uid,
        companyName: DEFAULT_COMPANY_NAME,
        hqAddress: '21 Fruean Ave Unit L, South Yarmouth, MA 02664',
        hqLat: 0,
        hqLng: 0,
        hasHq: false,
        seeded: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      wsSnap = await getDoc(workspaceRef);
    }

    // 2. Register this verified Google user as a member of the shared workspace (Master Gate)
    let memberSnap = await getDoc(memberRef);
    if (!memberSnap.exists()) {
      await setDoc(memberRef, {
        uid,
        workspaceId: SHARED_WORKSPACE_ID,
        role: 'member',
        legacyMigrated: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      memberSnap = await getDoc(memberRef);
    }

    // Ensure shared company name is Monomoy Mechanical if still legacy default
    const existingCompanyName = String(wsSnap.data()?.companyName || '').trim();
    if (!existingCompanyName || existingCompanyName === 'DispatchFlow HVAC') {
      try {
        await updateDoc(workspaceRef, {
          companyName: DEFAULT_COMPANY_NAME,
          updatedAt: serverTimestamp(),
        });
      } catch (renameErr) {
        console.warn('Skipped legacy companyName migration:', renameErr);
      }
    }

    // 3. One-time zero-loss automatic migration from this user's legacy per-user workspace (workspaces/{uid})
    const alreadyMigrated = Boolean(memberSnap.data()?.legacyMigrated);
    if (!alreadyMigrated) {
      try {
        let failedJobCopies = 0;
        const legacyWsRef = doc(db, 'workspaces', uid);
        let legacyWsSnap: Awaited<ReturnType<typeof getDoc>> | null = null;
        try {
          legacyWsSnap = await getDoc(legacyWsRef);
        } catch (wsReadErr) {
          console.warn('Skipped reading legacy workspace doc:', wsReadErr);
        }

        if (legacyWsSnap?.exists()) {
          const legacyWsData = legacyWsSnap.data() as Record<string, unknown>;
          const sharedWsData = wsSnap.data();

          // Carry over resolved HQ coordinates if shared workspace does not have them yet
          if (
            !sharedWsData?.hasHq &&
            legacyWsData?.hasHq === true &&
            String(legacyWsData?.hqAddress || '').trim()
          ) {
            try {
              await updateDoc(workspaceRef, {
                hqAddress: clampStr(String(legacyWsData.hqAddress), VALIDATION_LIMITS.addressMax),
                hqLat: clampCoord(Number(legacyWsData.hqLat || 0), -90, 90),
                hqLng: clampCoord(Number(legacyWsData.hqLng || 0), -180, 180),
                hasHq: true,
                updatedAt: serverTimestamp(),
              });
            } catch (hqErr) {
              console.warn('Skipped legacy HQ carry-over:', hqErr);
            }
          }
        }

        // Migrate legacy technicians not yet in shared workspace (even if legacy parent doc was missing)
        const [legacyTechsSnap, sharedTechsSnap] = await Promise.all([
          getDocs(query(collection(db, 'workspaces', uid, 'technicians'), where('ownerId', '==', uid))),
          getDocs(
            query(
              collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians'),
              where('workspaceId', '==', SHARED_WORKSPACE_ID)
            )
          ),
        ]);
        const existingSharedTechIds = new Set(sharedTechsSnap.docs.map((d) => d.id));
        const techsToCopy = legacyTechsSnap.docs.filter((docSnap) => {
          if (existingSharedTechIds.has(docSnap.id)) return false;
          const name = String(docSnap.data()?.name || '').trim();
          return name.length > 0 && !LEGACY_PLACEHOLDER_NAMES.includes(name);
        });

        for (let i = 0; i < techsToCopy.length; i += 350) {
          const chunk = techsToCopy.slice(i, i + 350);
          try {
            const batch = writeBatch(db);
            for (const docSnap of chunk) {
              batch.set(
                doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians', docSnap.id),
                sanitizeLegacyTechForShared(uid, docSnap.data())
              );
            }
            await batch.commit();
          } catch {
            for (const docSnap of chunk) {
              try {
                await setDoc(
                  doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians', docSnap.id),
                  sanitizeLegacyTechForShared(uid, docSnap.data())
                );
              } catch (singleTechErr) {
                console.warn('Skipped migrating technician:', docSnap.id, singleTechErr);
              }
            }
          }
        }

        // Migrate all legacy installJobs / sold estimates not yet in shared workspace
        const [legacyJobsSnap, sharedJobsSnap] = await Promise.all([
          getDocs(query(collection(db, 'workspaces', uid, 'installJobs'), where('ownerId', '==', uid))),
          getDocs(
            query(
              collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'installJobs'),
              where('workspaceId', '==', SHARED_WORKSPACE_ID)
            )
          ),
        ]);
        const existingSharedJobIds = new Set(sharedJobsSnap.docs.map((d) => d.id));
        const jobsToCopy = legacyJobsSnap.docs.filter((docSnap) => !existingSharedJobIds.has(docSnap.id));

        for (let i = 0; i < jobsToCopy.length; i += 350) {
          const chunk = jobsToCopy.slice(i, i + 350);
          try {
            const batch = writeBatch(db);
            for (const docSnap of chunk) {
              batch.set(
                doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'installJobs', docSnap.id),
                sanitizeLegacyJobForShared(uid, docSnap.data())
              );
            }
            await batch.commit();
            migratedJobsCount += chunk.length;
          } catch {
            for (const docSnap of chunk) {
              try {
                await setDoc(
                  doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'installJobs', docSnap.id),
                  sanitizeLegacyJobForShared(uid, docSnap.data())
                );
                migratedJobsCount += 1;
              } catch (singleJobErr) {
                failedJobCopies += 1;
                console.warn('Skipped migrating install job:', docSnap.id, singleJobErr);
              }
            }
          }
        }

        // Only mark legacy migration complete if zero legacy jobs failed to copy
        if (failedJobCopies === 0) {
          await updateDoc(memberRef, {
            legacyMigrated: true,
            updatedAt: serverTimestamp(),
          });
        }
      } catch (migErr) {
        console.warn('Legacy workspace migration encountered an error (will retry next load):', migErr);
      }
    }

    // 4. Ensure shared crew roster is populated and normalized (non-blocking if already populated)
    try {
      const existingTechsSnap = await getDocs(
        query(
          collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians'),
          where('workspaceId', '==', SHARED_WORKSPACE_ID)
        )
      );

      if (existingTechsSnap.empty) {
      const batch = writeBatch(db);
      for (const tech of DEFAULT_TEAM_SEED) {
        const techRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians', tech.id);
        batch.set(techRef, {
          ownerId: uid,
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
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    } else {
      const existingById: Record<string, { name: string; role: string; vanLabel: string; skills: string[] }> = {};
      existingTechsSnap.forEach((docSnap) => {
        const d = docSnap.data();
        existingById[docSnap.id] = {
          name: String(d.name || ''),
          role: String(d.role || 'install'),
          vanLabel: String(d.vanLabel || ''),
          skills: Array.isArray(d.skills) ? d.skills.map(String) : [],
        };
      });

      const validSkillSet = new Set<string>(HVAC_SKILLS);
      const hasLegacyPlaceholders = existingTechsSnap.docs.some((docSnap) =>
        LEGACY_PLACEHOLDER_NAMES.includes(String(docSnap.data().name || ''))
      );
      const hasLegacyDuplicates =
        existingById['inst_13']?.name === 'Tim D' ||
        existingById['inst_14']?.name === 'Troy Whiteside';
      const paulDocIds = existingTechsSnap.docs
        .filter((docSnap) => String(docSnap.data().name || '').trim() === 'Paul T')
        .map((docSnap) => docSnap.id);
      const hasLegacySkills = existingTechsSnap.docs.some((docSnap) => {
        const skills = Array.isArray(docSnap.data().skills) ? docSnap.data().skills : [];
        return skills.some((s: unknown) => !validSkillSet.has(String(s)));
      });

      const legacyServiceDocs = existingTechsSnap.docs.filter((docSnap) => {
        const d = docSnap.data();
        return String(d.role || '') === 'service' || String(d.vanLabel || '').startsWith('Service Van');
      });

      if (hasLegacyPlaceholders || hasLegacyDuplicates || paulDocIds.length > 0 || hasLegacySkills) {
        const batch = writeBatch(db);
        for (const tech of DEFAULT_TEAM_SEED) {
          const techRef = doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians', tech.id);
          if (existingById[tech.id] !== undefined) {
            batch.update(techRef, {
              name: clampStr(tech.name, VALIDATION_LIMITS.nameMax),
              role: tech.role,
              vanLabel: clampStr(tech.vanLabel, VALIDATION_LIMITS.vanLabelMax),
              phone: clampStr(tech.phone, VALIDATION_LIMITS.phoneMax),
              color: tech.color,
              skills: tech.skills.slice(0, VALIDATION_LIMITS.maxSkills),
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(techRef, {
              ownerId: uid,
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
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        const idsToDelete = new Set<string>(paulDocIds);
        if (existingById['inst_13'] !== undefined) idsToDelete.add('inst_13');
        if (existingById['inst_14'] !== undefined) idsToDelete.add('inst_14');
        for (const delId of idsToDelete) {
          batch.delete(doc(db, 'workspaces', SHARED_WORKSPACE_ID, 'technicians', delId));
        }

        const existingJobsSnap = await getDocs(
          query(
            collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'installJobs'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          )
        );
        const mapLegacySkill = (s: string): HvacSkill => {
          if (validSkillSet.has(s)) return s as HvacSkill;
          if (s.toLowerCase().includes('duct')) return 'Ductwork';
          if (s.toLowerCase().includes('oil')) return 'Oil furnace/boiler';
          if (s.toLowerCase().includes('plumb') || s.toLowerCase().includes('electric')) {
            return 'Plumbing/Gas';
          }
          return 'Gas furnace/boiler';
        };
        existingJobsSnap.forEach((jobSnap) => {
          const d = jobSnap.data();
          if (d.status === 'completed' || d.status === 'cancelled') return;
          const oldSkills: string[] = Array.isArray(d.requiredSkills) ? d.requiredSkills.map(String) : [];
          const oldAssigned: string[] = Array.isArray(d.assignedTechIds) ? d.assignedTechIds.map(String) : [];
          const hasOldJobSkill = oldSkills.some((s) => !validSkillSet.has(s));
          const hasRemovedTech = oldAssigned.some((id) => idsToDelete.has(id));
          if (hasOldJobSkill || hasRemovedTech) {
            const nextSkills = Array.from(new Set(oldSkills.map(mapLegacySkill))).slice(
              0,
              VALIDATION_LIMITS.maxSkills
            );
            const nextAssigned = oldAssigned.filter((id) => !idsToDelete.has(id));
            batch.update(jobSnap.ref, {
              requiredSkills: nextSkills,
              assignedTechIds: nextAssigned,
              updatedAt: serverTimestamp(),
            });
          }
        });

        await batch.commit();
      } else if (legacyServiceDocs.length > 0) {
        const batch = writeBatch(db);
        legacyServiceDocs.forEach((docSnap, index) => {
          const d = docSnap.data();
          const currentLabel = String(d.vanLabel || '');
          const nextLabel = currentLabel.startsWith('Service Van')
            ? currentLabel.replace(/^Service Van\s*S-/i, 'Emergency Truck E-').replace(/^Service Van/i, 'Emergency Truck')
            : currentLabel || `Emergency Truck E-0${index + 1}`;
          batch.update(docSnap.ref, {
            role: 'emergency',
            vanLabel: clampStr(nextLabel, VALIDATION_LIMITS.vanLabelMax),
            color: index % 2 === 0 ? '#DC2626' : '#B91C1C',
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }

      // Repair any active install jobs that have a startDate but legacy 'unscheduled' status
      try {
        const allJobsSnap = await getDocs(
          query(
            collection(db, 'workspaces', SHARED_WORKSPACE_ID, 'installJobs'),
            where('workspaceId', '==', SHARED_WORKSPACE_ID)
          )
        );
        const jobsToPromote = allJobsSnap.docs.filter((docSnap) => {
          const d = docSnap.data();
          return d.status === 'unscheduled' && clampDateStr(String(d.startDate || '')).length > 0;
        });
        if (jobsToPromote.length > 0) {
          const repairBatch = writeBatch(db);
          for (const docSnap of jobsToPromote) {
            repairBatch.update(docSnap.ref, {
              status: 'scheduled',
              updatedAt: serverTimestamp(),
            });
          }
          await repairBatch.commit();
        }
      } catch (repairErr) {
        console.warn('Skipped legacy dated-job status repair:', repairErr);
      }
    }
    } catch (rosterErr) {
      console.warn('Skipped non-critical shared crew roster normalization:', rosterErr);
    }

    return { migratedJobsCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }
}

export async function updateWorkspaceProfile(
  workspaceId: string,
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
  const path = `workspaces/${workspaceId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.companyName !== undefined) {
      payload.companyName = clampStr(updates.companyName || DEFAULT_COMPANY_NAME, VALIDATION_LIMITS.companyNameMax);
    }
    if (updates.hqAddress !== undefined) {
      payload.hqAddress = clampStr(updates.hqAddress, VALIDATION_LIMITS.addressMax);
    }
    if (updates.hqLat !== undefined) payload.hqLat = clampCoord(updates.hqLat, -90, 90);
    if (updates.hqLng !== undefined) payload.hqLng = clampCoord(updates.hqLng, -180, 180);
    if (updates.hqPlaceId !== undefined) {
      payload.hqPlaceId = clampStr(updates.hqPlaceId, VALIDATION_LIMITS.placeIdMax);
    }
    if (updates.hqCoordsCachedAt !== undefined) {
      payload.hqCoordsCachedAt = clampStr(updates.hqCoordsCachedAt, VALIDATION_LIMITS.coordsCachedAtMax);
    }
    if (updates.hasHq !== undefined) payload.hasHq = Boolean(updates.hasHq);
    if (updates.seeded !== undefined) payload.seeded = Boolean(updates.seeded);
    if (updates.jasonPastSalesImportKey !== undefined) {
      payload.jasonPastSalesImportKey = clampStr(updates.jasonPastSalesImportKey, 80);
    }

    await updateDoc(doc(db, 'workspaces', workspaceId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function createTechnician(
  creatorUid: string,
  input: Omit<Technician, 'id' | 'ownerId'>,
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const id = makeDocId(
    input.role === 'emergency' ? 'emg' : input.role === 'helper' ? 'hlp' : 'inst'
  );
  const path = `workspaces/${workspaceId}/technicians/${id}`;
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'technicians', id), {
      ownerId: creatorUid,
      workspaceId,
      name: clampStr(input.name, VALIDATION_LIMITS.nameMax),
      role: input.role,
      vanLabel: clampStr(input.vanLabel, VALIDATION_LIMITS.vanLabelMax),
      phone: clampStr(input.phone, VALIDATION_LIMITS.phoneMax),
      color: /^#[0-9A-Fa-f]{6}$/.test(input.color) ? input.color : '#1D4ED8',
      status: input.status,
      skills: sanitizeStringArray(input.skills, VALIDATION_LIMITS.maxSkills, 60),
      baseAddress: clampStr(input.baseAddress, VALIDATION_LIMITS.addressMax),
      baseLat: clampCoord(input.baseLat, -90, 90),
      baseLng: clampCoord(input.baseLng, -180, 180),
      hasBaseLocation: Boolean(input.hasBaseLocation),
      daysOff: sanitizeStringArray(input.daysOff, VALIDATION_LIMITS.maxDaysOff, 10),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateTechnician(
  workspaceId: string,
  techId: string,
  updates: Partial<Omit<Technician, 'id' | 'ownerId'>>
): Promise<void> {
  const path = `workspaces/${workspaceId}/technicians/${techId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.name !== undefined) payload.name = clampStr(updates.name, VALIDATION_LIMITS.nameMax);
    if (updates.role !== undefined) payload.role = updates.role;
    if (updates.vanLabel !== undefined) payload.vanLabel = clampStr(updates.vanLabel, VALIDATION_LIMITS.vanLabelMax);
    if (updates.phone !== undefined) payload.phone = clampStr(updates.phone, VALIDATION_LIMITS.phoneMax);
    if (updates.color !== undefined && /^#[0-9A-Fa-f]{6}$/.test(updates.color)) payload.color = updates.color;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.skills !== undefined) {
      payload.skills = sanitizeStringArray(updates.skills, VALIDATION_LIMITS.maxSkills, 60);
    }
    if (updates.baseAddress !== undefined) {
      payload.baseAddress = clampStr(updates.baseAddress, VALIDATION_LIMITS.addressMax);
    }
    if (updates.baseLat !== undefined) payload.baseLat = clampCoord(updates.baseLat, -90, 90);
    if (updates.baseLng !== undefined) payload.baseLng = clampCoord(updates.baseLng, -180, 180);
    if (updates.hasBaseLocation !== undefined) payload.hasBaseLocation = Boolean(updates.hasBaseLocation);
    if (updates.daysOff !== undefined) {
      payload.daysOff = sanitizeStringArray(updates.daysOff, VALIDATION_LIMITS.maxDaysOff, 10);
    }

    await updateDoc(doc(db, 'workspaces', workspaceId, 'technicians', techId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeTechnician(workspaceId: string, techId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/technicians/${techId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'technicians', techId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function createInstallJob(
  creatorUid: string,
  input: Omit<InstallJob, 'id' | 'ownerId'>,
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const id = makeDocId('job');
  const path = `workspaces/${workspaceId}/installJobs/${id}`;
  try {
    const payload: Record<string, unknown> = {
      ownerId: creatorUid,
      workspaceId,
      customerName: clampStr(input.customerName, VALIDATION_LIMITS.nameMax),
      customerPhone: clampStr(input.customerPhone, VALIDATION_LIMITS.phoneMax),
      address: clampStr(input.address, VALIDATION_LIMITS.addressMax),
      lat: clampCoord(input.lat, -90, 90),
      lng: clampCoord(input.lng, -180, 180),
      jobType: clampStr(input.jobType, VALIDATION_LIMITS.jobTypeMax),
      requiredSkills: sanitizeStringArray(input.requiredSkills, VALIDATION_LIMITS.maxSkills, 60),
      crewSize: Math.max(1, Math.min(8, Math.round(Number(input.crewSize) || 2))),
      durationDays: clampDurationDays(input.durationDays),
      urgency: input.urgency,
      status: input.status,
      startDate: clampDateStr(input.startDate),
      assignedTechIds: sanitizeStringArray(
        input.assignedTechIds,
        VALIDATION_LIMITS.maxAssignedTechs,
        128
      ),
      notes: clampStr(input.notes, VALIDATION_LIMITS.notesMax),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (input.placeId !== undefined && input.placeId.trim()) {
      payload.placeId = clampStr(input.placeId, VALIDATION_LIMITS.placeIdMax);
    }
    if (input.coordsCachedAt !== undefined && input.coordsCachedAt.trim()) {
      payload.coordsCachedAt = clampStr(input.coordsCachedAt, VALIDATION_LIMITS.coordsCachedAtMax);
    }

    if (input.startTime !== undefined) {
      const cleanedStartTime = clampStartTime(input.startTime);
      if (cleanedStartTime) payload.startTime = cleanedStartTime;
    }

    if (input.estimateNumber !== undefined && input.estimateNumber.trim()) {
      payload.estimateNumber = clampStr(input.estimateNumber, VALIDATION_LIMITS.estimateNumberMax);
    }
    if (input.soldBy !== undefined && input.soldBy.trim()) {
      payload.soldBy = clampStr(input.soldBy, VALIDATION_LIMITS.soldByMax);
    }
    if (input.soldDate !== undefined) {
      const cleanedDate = clampDateStr(input.soldDate);
      if (cleanedDate) payload.soldDate = cleanedDate;
    }
    if (input.saleAmount !== undefined && Number.isFinite(input.saleAmount) && input.saleAmount >= 0) {
      payload.saleAmount = Math.min(10000000, Math.round(input.saleAmount * 100) / 100);
    }
    if (input.serviceTitanUrl !== undefined) {
      const safeUrl = clampHttpsUrl(input.serviceTitanUrl, VALIDATION_LIMITS.serviceTitanUrlMax);
      if (safeUrl) payload.serviceTitanUrl = safeUrl;
    }
    if (input.acceptedEquipment !== undefined && input.acceptedEquipment.trim()) {
      payload.acceptedEquipment = clampStr(
        input.acceptedEquipment,
        VALIDATION_LIMITS.acceptedEquipmentMax
      );
    }
    if (input.depositDate !== undefined) {
      const cleanedDepositDate = clampDateStr(input.depositDate);
      if (cleanedDepositDate) payload.depositDate = cleanedDepositDate;
    }
    if (
      input.depositAmount !== undefined &&
      Number.isFinite(input.depositAmount) &&
      input.depositAmount > 0
    ) {
      payload.depositAmount = Math.min(10000000, Math.round(input.depositAmount * 100) / 100);
    }
    if (input.isFinanced !== undefined) {
      payload.isFinanced = Boolean(input.isFinanced);
    }
    if (input.electrical !== undefined) {
      const cleanedElec = clampElectrical(input.electrical);
      if (cleanedElec) payload.electrical = cleanedElec;
    }
    if (input.gotUtilities !== undefined) {
      const cleanedUtil = clampUtilities(input.gotUtilities);
      if (cleanedUtil) payload.gotUtilities = cleanedUtil;
    }
    if (input.preferredTimingNotes !== undefined && input.preferredTimingNotes.trim()) {
      payload.preferredTimingNotes = clampStr(
        input.preferredTimingNotes,
        VALIDATION_LIMITS.preferredTimingNotesMax
      );
    }
    if (input.neededByDate !== undefined) {
      const cleanedNeededBy = clampDateStr(input.neededByDate);
      if (cleanedNeededBy) payload.neededByDate = cleanedNeededBy;
    }
    if (input.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(input.hasMassSaveRebate);
    }
    if (
      input.hasMassSaveRebate &&
      input.massSaveRebateAmount !== undefined &&
      Number.isFinite(input.massSaveRebateAmount) &&
      input.massSaveRebateAmount > 0
    ) {
      payload.massSaveRebateAmount = Math.min(
        10000000,
        Math.round(input.massSaveRebateAmount * 100) / 100
      );
    }
    if (
      typeof input.photoCount === 'number' &&
      Number.isFinite(input.photoCount) &&
      input.photoCount >= 0
    ) {
      payload.photoCount = Math.min(500, Math.round(input.photoCount));
    }
    if (input.gaveSchedule !== undefined) {
      payload.gaveSchedule = Boolean(input.gaveSchedule);
    }
    if (input.electricChecked !== undefined) {
      payload.electricChecked = Boolean(input.electricChecked);
    }
    if (input.jasonHotWaterOrGenerator !== undefined) {
      payload.jasonHotWaterOrGenerator = Boolean(input.jasonHotWaterOrGenerator);
    }
    if (input.jasonEquipmentType !== undefined) {
      const cleanedEquip = clampJasonEquipmentType(input.jasonEquipmentType);
      if (cleanedEquip) payload.jasonEquipmentType = cleanedEquip;
    }
    if (input.jasonPaidInFull !== undefined) {
      payload.jasonPaidInFull = Boolean(input.jasonPaidInFull);
    }
    if (input.jasonCommissionPaid !== undefined) {
      payload.jasonCommissionPaid = Boolean(input.jasonCommissionPaid);
    }
    if (input.jasonNeedsReview !== undefined) {
      payload.jasonNeedsReview = Boolean(input.jasonNeedsReview);
    }
    if (input.jasonLowerMargin !== undefined) {
      payload.jasonLowerMargin = Boolean(input.jasonLowerMargin);
    }
    if (input.jasonSalesNotes !== undefined && input.jasonSalesNotes.trim()) {
      payload.jasonSalesNotes = clampStr(input.jasonSalesNotes, VALIDATION_LIMITS.notesMax);
    }

    await setDoc(doc(db, 'workspaces', workspaceId, 'installJobs', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateInstallJob(
  workspaceId: string,
  jobId: string,
  updates: Partial<Omit<InstallJob, 'id' | 'ownerId'>>
): Promise<void> {
  const path = `workspaces/${workspaceId}/installJobs/${jobId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.customerName !== undefined) payload.customerName = clampStr(updates.customerName, VALIDATION_LIMITS.nameMax);
    if (updates.customerPhone !== undefined) payload.customerPhone = clampStr(updates.customerPhone, VALIDATION_LIMITS.phoneMax);
    if (updates.address !== undefined) payload.address = clampStr(updates.address, VALIDATION_LIMITS.addressMax);
    if (updates.lat !== undefined) payload.lat = clampCoord(updates.lat, -90, 90);
    if (updates.lng !== undefined) payload.lng = clampCoord(updates.lng, -180, 180);
    if (updates.placeId !== undefined) {
      payload.placeId = clampStr(updates.placeId, VALIDATION_LIMITS.placeIdMax);
    }
    if (updates.coordsCachedAt !== undefined) {
      payload.coordsCachedAt = clampStr(updates.coordsCachedAt, VALIDATION_LIMITS.coordsCachedAtMax);
    }
    if (updates.jobType !== undefined) payload.jobType = clampStr(updates.jobType, VALIDATION_LIMITS.jobTypeMax);
    if (updates.requiredSkills !== undefined) {
      payload.requiredSkills = sanitizeStringArray(updates.requiredSkills, VALIDATION_LIMITS.maxSkills, 60);
    }
    if (updates.crewSize !== undefined && Number.isFinite(updates.crewSize)) {
      payload.crewSize = Math.max(1, Math.min(8, Math.round(updates.crewSize)));
    }
    if (updates.durationDays !== undefined) payload.durationDays = clampDurationDays(updates.durationDays);
    if (updates.urgency !== undefined) payload.urgency = updates.urgency;
    if (updates.status !== undefined) payload.status = updates.status;
    if (updates.startDate !== undefined) payload.startDate = clampDateStr(updates.startDate);
    if (updates.startTime !== undefined) payload.startTime = clampStartTime(updates.startTime);
    if (updates.assignedTechIds !== undefined) {
      payload.assignedTechIds = sanitizeStringArray(
        updates.assignedTechIds,
        VALIDATION_LIMITS.maxAssignedTechs,
        128
      );
    }
    if (updates.notes !== undefined) payload.notes = clampStr(updates.notes, VALIDATION_LIMITS.notesMax);
    if (updates.estimateNumber !== undefined) {
      payload.estimateNumber = clampStr(updates.estimateNumber, VALIDATION_LIMITS.estimateNumberMax);
    }
    if (updates.soldBy !== undefined) {
      payload.soldBy = clampStr(updates.soldBy, VALIDATION_LIMITS.soldByMax);
    }
    if (updates.soldDate !== undefined) {
      payload.soldDate = clampDateStr(updates.soldDate);
    }
    if (updates.saleAmount !== undefined && Number.isFinite(updates.saleAmount) && updates.saleAmount >= 0) {
      payload.saleAmount = Math.min(10000000, Math.round(updates.saleAmount * 100) / 100);
    }
    if (updates.serviceTitanUrl !== undefined) {
      payload.serviceTitanUrl = clampHttpsUrl(updates.serviceTitanUrl, VALIDATION_LIMITS.serviceTitanUrlMax);
    }
    if (updates.acceptedEquipment !== undefined) {
      payload.acceptedEquipment = clampStr(
        updates.acceptedEquipment,
        VALIDATION_LIMITS.acceptedEquipmentMax
      );
    }
    if (updates.depositDate !== undefined) {
      payload.depositDate = clampDateStr(updates.depositDate);
    }
    if (
      updates.depositAmount !== undefined &&
      Number.isFinite(updates.depositAmount) &&
      updates.depositAmount >= 0
    ) {
      payload.depositAmount = Math.min(10000000, Math.round(updates.depositAmount * 100) / 100);
    }
    if (updates.isFinanced !== undefined) {
      payload.isFinanced = Boolean(updates.isFinanced);
    }
    if (updates.electrical !== undefined) {
      payload.electrical = clampElectrical(updates.electrical);
    }
    if (updates.gotUtilities !== undefined) {
      payload.gotUtilities = clampUtilities(updates.gotUtilities);
    }
    if (updates.preferredTimingNotes !== undefined) {
      payload.preferredTimingNotes = clampStr(
        updates.preferredTimingNotes,
        VALIDATION_LIMITS.preferredTimingNotesMax
      );
    }
    if (updates.neededByDate !== undefined) {
      payload.neededByDate = clampDateStr(updates.neededByDate);
    }
    if (updates.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(updates.hasMassSaveRebate);
      if (!updates.hasMassSaveRebate) {
        payload.massSaveRebateAmount = 0;
      }
    }
    if (
      updates.massSaveRebateAmount !== undefined &&
      Number.isFinite(updates.massSaveRebateAmount) &&
      updates.massSaveRebateAmount >= 0
    ) {
      payload.massSaveRebateAmount =
        updates.hasMassSaveRebate === false
          ? 0
          : Math.min(10000000, Math.round(updates.massSaveRebateAmount * 100) / 100);
    }
    if (
      updates.photoCount !== undefined &&
      Number.isFinite(updates.photoCount) &&
      updates.photoCount >= 0
    ) {
      payload.photoCount = Math.min(500, Math.round(updates.photoCount));
    }
    if (updates.gaveSchedule !== undefined) {
      payload.gaveSchedule = Boolean(updates.gaveSchedule);
    }
    if (updates.electricChecked !== undefined) {
      payload.electricChecked = Boolean(updates.electricChecked);
    }
    if (updates.jasonHotWaterOrGenerator !== undefined) {
      payload.jasonHotWaterOrGenerator = Boolean(updates.jasonHotWaterOrGenerator);
    }
    if (updates.jasonEquipmentType !== undefined) {
      payload.jasonEquipmentType = clampJasonEquipmentType(updates.jasonEquipmentType);
    }
    if (updates.jasonPaidInFull !== undefined) {
      payload.jasonPaidInFull = Boolean(updates.jasonPaidInFull);
    }
    if (updates.jasonCommissionPaid !== undefined) {
      payload.jasonCommissionPaid = Boolean(updates.jasonCommissionPaid);
    }
    if (updates.jasonNeedsReview !== undefined) {
      payload.jasonNeedsReview = Boolean(updates.jasonNeedsReview);
    }
    if (updates.jasonLowerMargin !== undefined) {
      payload.jasonLowerMargin = Boolean(updates.jasonLowerMargin);
    }
    if (updates.jasonSalesNotes !== undefined) {
      payload.jasonSalesNotes = clampStr(updates.jasonSalesNotes, VALIDATION_LIMITS.notesMax);
    }

    await updateDoc(doc(db, 'workspaces', workspaceId, 'installJobs', jobId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeInstallJob(workspaceId: string, jobId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/installJobs/${jobId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'installJobs', jobId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function clampSalesLeadStatus(val: string | undefined): SalesLeadStatus {
  if (val === 'open' || val === 'follow_up' || val === 'won' || val === 'lost') return val;
  return 'open';
}

function clampSalesLeadTag(val: string | undefined): SalesLeadTag {
  if (
    val === 'no_reply' ||
    val === 'no_estimate' ||
    val === 'needs_time' ||
    val === 'has_questions'
  ) {
    return val;
  }
  return '';
}

function sanitizeSalesEstimates(arr: unknown): SalesLeadEstimate[] {
  if (!Array.isArray(arr)) return [];
  const results: SalesLeadEstimate[] = [];
  for (let i = 0; i < arr.length && results.length < VALIDATION_LIMITS.maxLeadEstimates; i += 1) {
    const raw = arr[i];
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const rawId = clampStr(String(item.id || ''), 64) || `est_${Date.now().toString(36)}_${i}`;
    const title = clampStr(String(item.title || ''), VALIDATION_LIMITS.estimateTitleMax);
    const numAmount = Number(item.amount);
    const amount =
      Number.isFinite(numAmount) && numAmount >= 0
        ? Math.min(10000000, Math.round(numAmount * 100) / 100)
        : 0;
    const serviceTitanUrl = clampHttpsUrl(
      typeof item.serviceTitanUrl === 'string' ? item.serviceTitanUrl : '',
      VALIDATION_LIMITS.serviceTitanUrlMax
    );
    const estimateNumber = clampStr(
      String(item.estimateNumber || '').replace(/^#+/, ''),
      VALIDATION_LIMITS.estimateNumberMax
    );

    if (!title && amount === 0 && !serviceTitanUrl && !estimateNumber) continue;

    const cleanEstimate: SalesLeadEstimate = {
      id: rawId,
      title: title || (estimateNumber ? `Estimate #${estimateNumber}` : 'Untitled Estimate'),
      amount,
      serviceTitanUrl,
    };
    if (estimateNumber) {
      cleanEstimate.estimateNumber = estimateNumber;
    }
    results.push(cleanEstimate);
  }
  return results;
}

function defaultTodayStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function sanitizeSoldEstimateIds(raw: string[] | undefined): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    if (clean.length >= VALIDATION_LIMITS.maxLeadEstimates) break;
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 64);
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
  }
  return clean;
}

export async function createSalesLead(
  creatorUid: string,
  input: Omit<SalesLead, 'id' | 'ownerId'>,
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const id = makeDocId('lead');
  const path = `workspaces/${workspaceId}/salesLeads/${id}`;
  try {
    const sanitizedEstimates = sanitizeSalesEstimates(input.estimates);
    const payload: Record<string, unknown> = {
      ownerId: creatorUid,
      workspaceId,
      customerName: clampStr(input.customerName, VALIDATION_LIMITS.nameMax) || 'Unnamed Lead',
      createdDate: clampDateStr(input.createdDate) || defaultTodayStr(),
      notes: clampStr(input.notes, VALIDATION_LIMITS.leadNotesMax),
      address: clampStr(input.address, VALIDATION_LIMITS.addressMax),
      customerPhone: clampStr(input.customerPhone, VALIDATION_LIMITS.phoneMax),
      estimatePageUrl: clampHttpsUrl(input.estimatePageUrl, VALIDATION_LIMITS.serviceTitanUrlMax),
      estimates: sanitizedEstimates,
      status: clampSalesLeadStatus(input.status),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (typeof input.lat === 'number' && Number.isFinite(input.lat)) {
      payload.lat = clampCoord(input.lat, -90, 90);
    }
    if (typeof input.lng === 'number' && Number.isFinite(input.lng)) {
      payload.lng = clampCoord(input.lng, -180, 180);
    }
    if (input.salesRep !== undefined && input.salesRep.trim()) {
      payload.salesRep = clampStr(input.salesRep, VALIDATION_LIMITS.soldByMax);
    }
    if (input.called !== undefined) payload.called = Boolean(input.called);
    if (input.texted !== undefined) payload.texted = Boolean(input.texted);
    if (input.voicemail !== undefined) payload.voicemail = Boolean(input.voicemail);
    if (input.emailed !== undefined) payload.emailed = Boolean(input.emailed);
    if (input.followUpDate !== undefined) {
      const cleanedFollowUp = clampDateStr(input.followUpDate);
      if (cleanedFollowUp) payload.followUpDate = cleanedFollowUp;
    }
    if (input.leadTag !== undefined) {
      payload.leadTag = clampSalesLeadTag(input.leadTag);
    } else {
      payload.leadTag = sanitizedEstimates.length === 0 ? 'no_estimate' : 'no_reply';
    }
    if (input.isHot !== undefined) payload.isHot = Boolean(input.isHot);
    if (input.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(input.hasMassSaveRebate);
    }
    if (
      input.hasMassSaveRebate &&
      input.massSaveRebateAmount !== undefined &&
      Number.isFinite(input.massSaveRebateAmount) &&
      input.massSaveRebateAmount > 0
    ) {
      payload.massSaveRebateAmount = Math.min(
        10000000,
        Math.round(input.massSaveRebateAmount * 100) / 100
      );
    }
    if (
      typeof input.photoCount === 'number' &&
      Number.isFinite(input.photoCount) &&
      input.photoCount >= 0
    ) {
      payload.photoCount = Math.min(500, Math.round(input.photoCount));
    }
    if (input.soldEstimateIds !== undefined) {
      payload.soldEstimateIds = sanitizeSoldEstimateIds(input.soldEstimateIds);
    }

    await setDoc(doc(db, 'workspaces', workspaceId, 'salesLeads', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateSalesLead(
  workspaceId: string,
  leadId: string,
  updates: Partial<Omit<SalesLead, 'id' | 'ownerId'>>
): Promise<void> {
  const path = `workspaces/${workspaceId}/salesLeads/${leadId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.customerName !== undefined) {
      const cleanedName = clampStr(updates.customerName, VALIDATION_LIMITS.nameMax);
      if (cleanedName) payload.customerName = cleanedName;
    }
    if (updates.createdDate !== undefined) {
      const cleanedDate = clampDateStr(updates.createdDate);
      if (cleanedDate) payload.createdDate = cleanedDate;
    }
    if (updates.notes !== undefined) {
      payload.notes = clampStr(updates.notes, VALIDATION_LIMITS.leadNotesMax);
    }
    if (updates.address !== undefined) {
      payload.address = clampStr(updates.address, VALIDATION_LIMITS.addressMax);
    }
    if (updates.lat !== undefined) {
      payload.lat = clampCoord(updates.lat, -90, 90);
    }
    if (updates.lng !== undefined) {
      payload.lng = clampCoord(updates.lng, -180, 180);
    }
    if (updates.customerPhone !== undefined) {
      payload.customerPhone = clampStr(updates.customerPhone, VALIDATION_LIMITS.phoneMax);
    }
    if (updates.estimatePageUrl !== undefined) {
      payload.estimatePageUrl = clampHttpsUrl(
        updates.estimatePageUrl,
        VALIDATION_LIMITS.serviceTitanUrlMax
      );
    }
    if (updates.estimates !== undefined) {
      payload.estimates = sanitizeSalesEstimates(updates.estimates);
    }
    if (updates.status !== undefined) {
      payload.status = clampSalesLeadStatus(updates.status);
    }
    if (updates.salesRep !== undefined) {
      payload.salesRep = clampStr(updates.salesRep, VALIDATION_LIMITS.soldByMax);
    }
    if (updates.called !== undefined) {
      payload.called = Boolean(updates.called);
    }
    if (updates.texted !== undefined) {
      payload.texted = Boolean(updates.texted);
    }
    if (updates.voicemail !== undefined) {
      payload.voicemail = Boolean(updates.voicemail);
    }
    if (updates.emailed !== undefined) {
      payload.emailed = Boolean(updates.emailed);
    }
    if (updates.followUpDate !== undefined) {
      payload.followUpDate = clampDateStr(updates.followUpDate);
    }
    if (updates.leadTag !== undefined) {
      payload.leadTag = clampSalesLeadTag(updates.leadTag);
    }
    if (updates.isHot !== undefined) {
      payload.isHot = Boolean(updates.isHot);
    }
    if (updates.hasMassSaveRebate !== undefined) {
      payload.hasMassSaveRebate = Boolean(updates.hasMassSaveRebate);
      if (!updates.hasMassSaveRebate) {
        payload.massSaveRebateAmount = 0;
      }
    }
    if (
      updates.massSaveRebateAmount !== undefined &&
      Number.isFinite(updates.massSaveRebateAmount) &&
      updates.massSaveRebateAmount >= 0
    ) {
      payload.massSaveRebateAmount =
        updates.hasMassSaveRebate === false
          ? 0
          : Math.min(10000000, Math.round(updates.massSaveRebateAmount * 100) / 100);
    }
    if (
      updates.photoCount !== undefined &&
      Number.isFinite(updates.photoCount) &&
      updates.photoCount >= 0
    ) {
      payload.photoCount = Math.min(500, Math.round(updates.photoCount));
    }
    if (updates.soldEstimateIds !== undefined) {
      payload.soldEstimateIds = sanitizeSoldEstimateIds(updates.soldEstimateIds);
    }

    await updateDoc(doc(db, 'workspaces', workspaceId, 'salesLeads', leadId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeSalesLead(workspaceId: string, leadId: string): Promise<void> {
  const path = `workspaces/${workspaceId}/salesLeads/${leadId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'salesLeads', leadId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

function clampPlumbingLeadStatus(val: string | undefined): PlumbingLeadStatus {
  if (val === 'open' || val === 'scheduled' || val === 'completed') return val;
  return 'open';
}

export async function createPlumbingLead(
  creatorUid: string,
  input: Omit<PlumbingLead, 'id' | 'ownerId'>,
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const id = makeDocId('plumb');
  const path = `workspaces/${workspaceId}/plumbingLeads/${id}`;
  try {
    const payload: Record<string, unknown> = {
      ownerId: creatorUid,
      workspaceId,
      customerName: clampStr(input.customerName, VALIDATION_LIMITS.nameMax) || 'Unnamed Customer',
      customerEmail: clampStr(input.customerEmail, VALIDATION_LIMITS.emailMax),
      customerPhone: clampStr(input.customerPhone, VALIDATION_LIMITS.phoneMax),
      address: clampStr(input.address, VALIDATION_LIMITS.addressMax),
      lat:
        typeof input.lat === 'number' && Number.isFinite(input.lat)
          ? clampCoord(input.lat, -90, 90)
          : 0,
      lng:
        typeof input.lng === 'number' && Number.isFinite(input.lng)
          ? clampCoord(input.lng, -180, 180)
          : 0,
      serviceTitanUrl: clampHttpsUrl(input.serviceTitanUrl, VALIDATION_LIMITS.serviceTitanUrlMax),
      jobSummary: clampStr(input.jobSummary, VALIDATION_LIMITS.jobSummaryMax),
      notes: clampStr(input.notes, VALIDATION_LIMITS.leadNotesMax),
      createdDate: clampDateStr(input.createdDate) || defaultTodayStr(),
      neededByDate: clampDateStr(input.neededByDate),
      status: clampPlumbingLeadStatus(input.status),
      isUrgent: Boolean(input.isUrgent),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(doc(db, 'workspaces', workspaceId, 'plumbingLeads', id), payload);
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updatePlumbingLead(
  workspaceId: string,
  plumbingId: string,
  updates: Partial<Omit<PlumbingLead, 'id' | 'ownerId'>>
): Promise<void> {
  const path = `workspaces/${workspaceId}/plumbingLeads/${plumbingId}`;
  try {
    const payload: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (updates.customerName !== undefined) {
      const cleanedName = clampStr(updates.customerName, VALIDATION_LIMITS.nameMax);
      if (cleanedName) payload.customerName = cleanedName;
    }
    if (updates.customerEmail !== undefined) {
      payload.customerEmail = clampStr(updates.customerEmail, VALIDATION_LIMITS.emailMax);
    }
    if (updates.customerPhone !== undefined) {
      payload.customerPhone = clampStr(updates.customerPhone, VALIDATION_LIMITS.phoneMax);
    }
    if (updates.address !== undefined) {
      payload.address = clampStr(updates.address, VALIDATION_LIMITS.addressMax);
    }
    if (updates.lat !== undefined) {
      payload.lat = clampCoord(updates.lat, -90, 90);
    }
    if (updates.lng !== undefined) {
      payload.lng = clampCoord(updates.lng, -180, 180);
    }
    if (updates.serviceTitanUrl !== undefined) {
      payload.serviceTitanUrl = clampHttpsUrl(
        updates.serviceTitanUrl,
        VALIDATION_LIMITS.serviceTitanUrlMax
      );
    }
    if (updates.jobSummary !== undefined) {
      payload.jobSummary = clampStr(updates.jobSummary, VALIDATION_LIMITS.jobSummaryMax);
    }
    if (updates.notes !== undefined) {
      payload.notes = clampStr(updates.notes, VALIDATION_LIMITS.leadNotesMax);
    }
    if (updates.createdDate !== undefined) {
      const cleanedDate = clampDateStr(updates.createdDate);
      if (cleanedDate) payload.createdDate = cleanedDate;
    }
    if (updates.neededByDate !== undefined) {
      payload.neededByDate = clampDateStr(updates.neededByDate);
    }
    if (updates.status !== undefined) {
      payload.status = clampPlumbingLeadStatus(updates.status);
    }
    if (updates.isUrgent !== undefined) {
      payload.isUrgent = Boolean(updates.isUrgent);
    }

    await updateDoc(doc(db, 'workspaces', workspaceId, 'plumbingLeads', plumbingId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removePlumbingLead(
  workspaceId: string,
  plumbingId: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/plumbingLeads/${plumbingId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'plumbingLeads', plumbingId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export function makePhotoEntityKey(entityType: PhotoEntityType, entityId: string): string {
  return `${entityType}_${entityId}`;
}

function makePhotoChunkKey(parentPhotoId: string): string {
  return `chunk_${parentPhotoId}`;
}

function normalizeAttachmentMime(raw: unknown): AttachmentMimeType {
  if (
    raw === 'application/pdf' ||
    raw === 'image/png' ||
    raw === 'image/webp' ||
    raw === 'image/jpeg'
  ) {
    return raw;
  }
  return 'image/jpeg';
}

export async function uploadEntityPhoto(
  creatorUid: string,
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
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<string> {
  const id = makeDocId(input.mimeType === 'application/pdf' ? 'doc' : 'photo');
  const path = `workspaces/${workspaceId}/photos/${id}`;
  const entityKey = makePhotoEntityKey(input.entityType, input.entityId);
  const fallbackName = input.mimeType === 'application/pdf' ? 'document.pdf' : 'photo.jpg';
  const safeFileName = clampStr(input.fileName, VALIDATION_LIMITS.photoFileNameMax) || fallbackName;
  const safeSizeBytes = Math.max(
    1,
    Math.min(VALIDATION_LIMITS.pdfMaxBytes * 2, Math.round(input.sizeBytes || input.dataUrl.length))
  );

  try {
    const needsChunking = input.dataUrl.length > VALIDATION_LIMITS.photoDataUrlMax;
    let chunkCount = 0;

    if (needsChunking) {
      const chunkSize = VALIDATION_LIMITS.pdfChunkMaxChars;
      const chunks: string[] = [];
      for (let offset = 0; offset < input.dataUrl.length; offset += chunkSize) {
        chunks.push(input.dataUrl.slice(offset, offset + chunkSize));
      }
      chunkCount = chunks.length;

      for (let i = 0; i < chunks.length; i += 1) {
        const chunkId = `${id}_chunk_${i}`;
        await setDoc(doc(db, 'workspaces', workspaceId, 'photos', chunkId), {
          ownerId: creatorUid,
          workspaceId,
          entityType: input.entityType,
          entityId: input.entityId,
          entityKey: makePhotoChunkKey(id),
          chunkIndex: i,
          fileName: safeFileName,
          caption: '',
          mimeType: input.mimeType,
          dataUrl: chunks[i],
          width: 0,
          height: 0,
          sizeBytes: chunks[i].length,
          uploadedByEmail: clampStr(input.uploadedByEmail || '', 120),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    }

    await setDoc(doc(db, 'workspaces', workspaceId, 'photos', id), {
      ownerId: creatorUid,
      workspaceId,
      entityType: input.entityType,
      entityId: input.entityId,
      entityKey,
      fileName: safeFileName,
      caption: clampStr(input.caption || '', VALIDATION_LIMITS.photoCaptionMax),
      mimeType: input.mimeType,
      dataUrl: needsChunking ? '' : input.dataUrl,
      chunkCount,
      width: Math.max(0, Math.min(4096, Math.round(input.width || 0))),
      height: Math.max(0, Math.min(4096, Math.round(input.height || 0))),
      sizeBytes: safeSizeBytes,
      uploadedByEmail: clampStr(input.uploadedByEmail || '', 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadEntityPhotoDataUrl(
  workspaceId: string,
  photo: Pick<LeadPhoto, 'id' | 'dataUrl' | 'chunkCount'>
): Promise<string> {
  if (photo.dataUrl) {
    return photo.dataUrl;
  }
  if (!photo.chunkCount || photo.chunkCount <= 0) {
    return '';
  }

  const path = `workspaces/${workspaceId}/photos`;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, 'photos'),
        where('workspaceId', '==', workspaceId),
        where('entityKey', '==', makePhotoChunkKey(photo.id))
      )
    );
    const ordered = snap.docs
      .map((docSnap) => {
        const d = docSnap.data();
        return {
          index: typeof d.chunkIndex === 'number' ? d.chunkIndex : 0,
          part: String(d.dataUrl || ''),
        };
      })
      .sort((a, b) => a.index - b.index);
    return ordered.map((item) => item.part).join('');
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateEntityPhotoCaption(
  workspaceId: string,
  photoId: string,
  caption: string
): Promise<void> {
  const path = `workspaces/${workspaceId}/photos/${photoId}`;
  try {
    await updateDoc(doc(db, 'workspaces', workspaceId, 'photos', photoId), {
      caption: clampStr(caption, VALIDATION_LIMITS.photoCaptionMax),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEntityPhoto(
  workspaceId: string,
  photoId: string,
  chunkCount: number = 0
): Promise<void> {
  const path = `workspaces/${workspaceId}/photos/${photoId}`;
  try {
    await deleteDoc(doc(db, 'workspaces', workspaceId, 'photos', photoId));
    if (chunkCount > 0) {
      for (let i = 0; i < chunkCount; i += 1) {
        try {
          await deleteDoc(doc(db, 'workspaces', workspaceId, 'photos', `${photoId}_chunk_${i}`));
        } catch (chunkErr) {
          console.warn(`Non-critical chunk cleanup warning for ${photoId}_chunk_${i}:`, chunkErr);
        }
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncEntityPhotoCount(
  workspaceId: string,
  entityType: PhotoEntityType,
  entityId: string,
  count: number
): Promise<void> {
  const safeCount = Math.max(0, Math.min(500, Math.round(count)));
  try {
    if (entityType === 'lead') {
      await updateSalesLead(workspaceId, entityId, { photoCount: safeCount });
    } else {
      await updateInstallJob(workspaceId, entityId, { photoCount: safeCount });
    }
  } catch (err) {
    console.warn('Non-critical photoCount sync error:', err);
  }
}

export async function copyLeadPhotosToJob(
  creatorUid: string,
  leadId: string,
  jobId: string,
  workspaceId: string = SHARED_WORKSPACE_ID
): Promise<number> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', workspaceId, 'photos'),
        where('workspaceId', '==', workspaceId),
        where('entityKey', '==', makePhotoEntityKey('lead', leadId))
      )
    );
    if (snap.empty) return 0;

    let copied = 0;
    for (const docSnap of snap.docs) {
      const mapped = mapPhotoDoc(docSnap.id, docSnap.data() as Record<string, unknown>);
      const dataUrl = await loadEntityPhotoDataUrl(workspaceId, mapped);
      if (!dataUrl) continue;
      await uploadEntityPhoto(
        creatorUid,
        {
          entityType: 'job',
          entityId: jobId,
          fileName: mapped.fileName,
          caption: mapped.caption,
          mimeType: mapped.mimeType,
          dataUrl,
          width: mapped.width,
          height: mapped.height,
          sizeBytes: mapped.sizeBytes || dataUrl.length,
          uploadedByEmail: mapped.uploadedByEmail,
        },
        workspaceId
      );
      copied += 1;
    }

    if (copied > 0) {
      await syncEntityPhotoCount(workspaceId, 'job', jobId, copied);
    }
    return copied;
  } catch (err) {
    console.warn('Skipped copying lead photos to sold estimate:', err);
    return 0;
  }
}

export function mapPhotoDoc(id: string, d: Record<string, unknown>): LeadPhoto {
  const mime = normalizeAttachmentMime(d.mimeType);
  const rawCreated = d.createdAt as { toMillis?: () => number } | undefined;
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
    chunkCount: typeof d.chunkCount === 'number' && d.chunkCount > 0 ? d.chunkCount : 0,
    width: Number(d.width || 0),
    height: Number(d.height || 0),
    sizeBytes: Number(d.sizeBytes || 0),
    uploadedByEmail: String(d.uploadedByEmail || ''),
    createdAtMs: typeof rawCreated?.toMillis === 'function' ? rawCreated.toMillis() : Date.now(),
  };
}

export function workspaceCollection(
  workspaceId: string,
  sub: 'technicians' | 'installJobs' | 'salesLeads' | 'plumbingLeads' | 'photos'
) {
  return collection(db, 'workspaces', workspaceId, sub);
}
