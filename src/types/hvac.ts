export type TechRole = 'install' | 'helper' | 'emergency';

export type TechStatus = 'available' | 'on_job' | 'en_route' | 'off_duty';

export type UrgencyLevel = 'emergency' | 'urgent' | 'high' | 'standard';

export type InstallStatus =
  | 'unscheduled'
  | 'scheduled'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

export type HvacSkill =
  | 'Gas furnace/boiler'
  | 'Oil furnace/boiler'
  | 'Ductwork'
  | 'Plumbing/Gas';

export const HVAC_SKILLS: HvacSkill[] = [
  'Gas furnace/boiler',
  'Oil furnace/boiler',
  'Ductwork',
  'Plumbing/Gas',
];

export const SOLD_BY_OPTIONS = [
  'Jason',
  'Office',
  'Matt',
  'Chris',
  'Paul',
  'Dave',
] as const;

export type SoldByOption = (typeof SOLD_BY_OPTIONS)[number];

export const ELECTRICAL_OPTIONS = ['Yes', 'No', 'NA', '?'] as const;
export type ElectricalStatus = '' | (typeof ELECTRICAL_OPTIONS)[number];

export const UTILITIES_OPTIONS = ['Yes', 'No', 'NA'] as const;
export type UtilitiesStatus = '' | (typeof UTILITIES_OPTIONS)[number];

export const START_TIME_OPTIONS = ['8AM', '1PM'] as const;
export type StartTimeOption = '' | (typeof START_TIME_OPTIONS)[number];

export const JASON_EQUIPMENT_OPTIONS = ['Hot Water Heater', 'Generator'] as const;
export type JasonEquipmentType = '' | (typeof JASON_EQUIPMENT_OPTIONS)[number];

export type SalesLeadStatus = 'open' | 'follow_up' | 'won' | 'lost';

export type SalesLeadTag = '' | 'no_reply' | 'no_estimate' | 'needs_time' | 'has_questions';

export const SALES_LEAD_TAG_OPTIONS: Array<{ value: Exclude<SalesLeadTag, ''>; label: string }> = [
  { value: 'no_reply', label: 'No Reply' },
  { value: 'no_estimate', label: 'No Estimate' },
  { value: 'needs_time', label: 'Needs Time' },
  { value: 'has_questions', label: 'Has Questions' },
];

export const SALES_LEAD_STATUS_META: Record<
  SalesLeadStatus,
  { label: string; textClass: string; bgClass: string; borderClass: string }
> = {
  open: {
    label: 'Open',
    textClass: 'text-cyan-800',
    bgClass: 'bg-cyan-50',
    borderClass: 'border-cyan-200',
  },
  follow_up: {
    label: 'Follow-Up',
    textClass: 'text-amber-800',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
  },
  won: {
    label: 'Sold',
    textClass: 'text-blue-800',
    bgClass: 'bg-blue-50',
    borderClass: 'border-blue-200',
  },
  lost: {
    label: 'Lost',
    textClass: 'text-slate-600',
    bgClass: 'bg-slate-100',
    borderClass: 'border-slate-200',
  },
};

export const VALIDATION_LIMITS = {
  companyNameMax: 100,
  addressMax: 240,
  nameMax: 100,
  vanLabelMax: 40,
  phoneMax: 30,
  emailMax: 160,
  jobTypeMax: 80,
  notesMax: 1000,
  leadNotesMax: 2000,
  jobSummaryMax: 2000,
  estimateTitleMax: 160,
  maxLeadEstimates: 25,
  estimateNumberMax: 40,
  soldByMax: 80,
  serviceTitanUrlMax: 500,
  podiumUrlMax: 500,
  acceptedEquipmentMax: 500,
  preferredTimingNotesMax: 500,
  maxSkills: 10,
  maxDaysOff: 31,
  maxAssignedTechs: 8,
  minCrewSize: 1,
  maxCrewSize: 8,
  minDurationDays: 0.05,
  maxDurationDays: 14,
  photoCaptionMax: 200,
  photoFileNameMax: 160,
  photoDataUrlMax: 950000,
  pdfChunkMaxChars: 750000,
  pdfMaxBytes: 10 * 1024 * 1024,
  placeIdMax: 256,
  coordsCachedAtMax: 40,
} as const;

export interface Workspace {
  id: string;
  ownerId: string;
  companyName: string;
  hqAddress: string;
  hqLat: number;
  hqLng: number;
  hqPlaceId?: string;
  hqCoordsCachedAt?: string;
  hasHq: boolean;
  seeded: boolean;
  jasonPastSalesImportKey?: string;
}

export interface Technician {
  id: string;
  ownerId: string;
  name: string;
  role: TechRole;
  vanLabel: string;
  phone: string;
  color: string;
  status: TechStatus;
  skills: string[];
  baseAddress: string;
  baseLat: number;
  baseLng: number;
  hasBaseLocation: boolean;
  daysOff: string[];
}

export interface InstallJob {
  id: string;
  ownerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail?: string;
  address: string;
  lat: number;
  lng: number;
  placeId?: string;
  coordsCachedAt?: string;
  jobType: string;
  requiredSkills: string[];
  crewSize: number;
  durationDays: number;
  urgency: UrgencyLevel;
  status: InstallStatus;
  startDate: string; // '' if unscheduled, else YYYY-MM-DD
  startTime?: StartTimeOption; // '' | '8AM' | '1PM'
  assignedTechIds: string[];
  notes: string;
  estimateNumber?: string;
  soldBy?: string;
  soldDate?: string; // '' or YYYY-MM-DD
  saleAmount?: number;
  serviceTitanUrl?: string;
  podiumUrl?: string;
  acceptedEquipment?: string;
  depositDate?: string; // '' or YYYY-MM-DD
  depositAmount?: number;
  isFinanced?: boolean;
  electrical?: ElectricalStatus;
  gotUtilities?: UtilitiesStatus;
  preferredTimingNotes?: string;
  neededByDate?: string; // '' or YYYY-MM-DD
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
  photoCount?: number;
  gaveSchedule?: boolean;
  electricChecked?: boolean;
  jasonHotWaterOrGenerator?: boolean;
  jasonEquipmentType?: JasonEquipmentType;
  jasonPaidInFull?: boolean;
  jasonCommissionPaid?: boolean;
  jasonNeedsReview?: boolean;
  jasonLowerMargin?: boolean;
  jasonSalesNotes?: string;
}

export interface PodiumEstimateDraft {
  id: string;
  source: 'paste' | 'screenshot' | 'file';
  receivedAt: string;
  customerName: string;
  customerPhone: string;
  address: string;
  estimateTitle: string;
  estimateNumber: string;
  soldBy: string;
  soldDate: string;
  saleAmount: number;
  acceptedEquipment: string;
  depositDate?: string;
  depositAmount?: number;
  isFinanced?: boolean;
  electrical?: ElectricalStatus;
  gotUtilities?: UtilitiesStatus;
  serviceTitanUrl: string;
  podiumUrl?: string;
  suggestedJobType: string;
  suggestedSkills: HvacSkill[];
  suggestedDurationDays: number;
  suggestedCrewSize: number;
  suggestedUrgency: UrgencyLevel;
  notes: string;
  preferredTimingNotes?: string;
  neededByDate?: string;
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
}

export interface SalesLeadEstimate {
  id: string;
  title: string;
  amount: number;
  serviceTitanUrl: string;
  podiumUrl?: string;
  estimateNumber?: string;
  createdDate?: string;
  status?: string;
}

/** @deprecated Use PodiumEstimateDraft. Kept so older imports continue to type-check. */
export type ServiceTitanEstimateDraft = PodiumEstimateDraft;

export interface SalesLead {
  id: string;
  ownerId: string;
  customerName: string;
  createdDate: string; // YYYY-MM-DD
  notes: string;
  address: string;
  lat?: number;
  lng?: number;
  customerPhone: string;
  customerEmail?: string;
  estimatePageUrl: string;
  podiumPageUrl?: string;
  estimates: SalesLeadEstimate[];
  status: SalesLeadStatus;
  source?: string;
  jobType?: string;
  serviceDescription?: string;
  comments?: string;
  street?: string;
  city?: string;
  state?: string;
  zip?: string;
  angiJobNumber?: string;
  angiLeadId?: string;
  angiLeadType?: string;
  angiUrl?: string;
  receivedAt?: string;
  crmBoard?: 'third_party' | 'sales_crm';
  scorpionDedupeKey?: string;
  scorpionLeadType?: string;
  scorpionUrl?: string;
  scorpionCommId?: string;
  scorpionFormId?: string;
  scorpionCampaign?: string;
  requestedAppointment?: string;
  podiumContactUid?: string;
  podiumJobUid?: string;
  podiumVisitUid?: string;
  jasonFuture?: boolean;
  jasonJobDate?: string;
  jasonJobStart?: string;
  serviceTitanCustomerId?: string;
  serviceTitanJobId?: string;
  serviceTitanEstimateId?: string;
  serviceTitanEstimateNumber?: string;
  serviceTitanEstimateTotal?: number;
  serviceTitanEstimateCreatedDate?: string;
  serviceTitanEstimateStatus?: string;
  salesRep?: string;
  called?: boolean;
  texted?: boolean;
  voicemail?: boolean;
  emailed?: boolean;
  followUpDate?: string; // '' or YYYY-MM-DD
  leadTag?: SalesLeadTag;
  isHot?: boolean;
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
  photoCount?: number;
  soldEstimateIds?: string[];
}

export type PhotoEntityType = 'lead' | 'job';

export type AttachmentMimeType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf';

export interface LeadPhoto {
  id: string;
  ownerId: string;
  workspaceId: string;
  entityType: PhotoEntityType;
  entityId: string;
  entityKey: string;
  fileName: string;
  caption: string;
  mimeType: AttachmentMimeType;
  dataUrl: string;
  chunkCount?: number;
  width: number;
  height: number;
  sizeBytes: number;
  uploadedByEmail: string;
  createdAtMs: number;
}

export interface SalesLeadImportDraft {
  id: string;
  source: 'paste' | 'screenshot' | 'file';
  receivedAt: string;
  customerName: string;
  createdDate: string;
  notes: string;
  address: string;
  customerPhone: string;
  customerEmail?: string;
  estimatePageUrl: string;
  podiumPageUrl?: string;
  salesRep: string;
  estimates: SalesLeadEstimate[];
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
}

export type PlumbingLeadStatus = 'open' | 'scheduled' | 'completed';

export const PLUMBING_LEAD_STATUS_META: Record<
  PlumbingLeadStatus,
  { label: string; textClass: string; bgClass: string; borderClass: string }
> = {
  open: {
    label: 'Open',
    textClass: 'text-cyan-800',
    bgClass: 'bg-cyan-50',
    borderClass: 'border-cyan-200',
  },
  scheduled: {
    label: 'Scheduled',
    textClass: 'text-amber-800',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
  },
  completed: {
    label: 'Completed',
    textClass: 'text-blue-800',
    bgClass: 'bg-blue-50',
    borderClass: 'border-blue-200',
  },
};

export interface PlumbingLead {
  id: string;
  ownerId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  lat: number;
  lng: number;
  serviceTitanUrl: string;
  podiumUrl?: string;
  podiumContactUid?: string;
  podiumConversationUid?: string;
  jobSummary: string;
  notes: string;
  createdDate: string; // YYYY-MM-DD (Date Added)
  neededByDate: string; // '' or YYYY-MM-DD
  status: PlumbingLeadStatus;
  isUrgent?: boolean;
}

export interface PlumbingLeadImportDraft {
  id: string;
  source: 'paste' | 'screenshot' | 'file';
  receivedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  serviceTitanUrl: string;
  podiumUrl?: string;
  jobSummary: string;
  createdDate: string;
  neededByDate?: string;
  notes?: string;
}

export interface InstallJobPreset {
  jobType: string;
  defaultDays: number;
  defaultCrewSize: number;
  requiredSkills: HvacSkill[];
}

export const INSTALL_JOB_PRESETS: InstallJobPreset[] = [
  {
    jobType: 'Gas Furnace / Boiler Replacement',
    defaultDays: 1,
    defaultCrewSize: 2,
    requiredSkills: ['Gas furnace/boiler', 'Plumbing/Gas'],
  },
  {
    jobType: 'Full Furnace & Ductwork Install',
    defaultDays: 3,
    defaultCrewSize: 2,
    requiredSkills: ['Gas furnace/boiler', 'Ductwork'],
  },
  {
    jobType: 'Oil Furnace / Boiler Replacement',
    defaultDays: 2,
    defaultCrewSize: 2,
    requiredSkills: ['Oil furnace/boiler'],
  },
  {
    jobType: 'Oil-to-Gas Conversion',
    defaultDays: 2,
    defaultCrewSize: 2,
    requiredSkills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Plumbing/Gas'],
  },
  {
    jobType: 'Ductwork & Sheet Metal Retrofit',
    defaultDays: 2,
    defaultCrewSize: 2,
    requiredSkills: ['Ductwork'],
  },
  {
    jobType: 'Hydronic Boiler & Piping Overhaul',
    defaultDays: 3,
    defaultCrewSize: 2,
    requiredSkills: ['Gas furnace/boiler', 'Plumbing/Gas'],
  },
  {
    jobType: 'Gas Line & Plumbing Rough-In',
    defaultDays: 1,
    defaultCrewSize: 2,
    requiredSkills: ['Plumbing/Gas'],
  },
  {
    jobType: 'Ductless Heat Pump',
    defaultDays: 0,
    defaultCrewSize: 2,
    requiredSkills: [],
  },
  {
    jobType: 'New Construction HVAC Rough-In',
    defaultDays: 4,
    defaultCrewSize: 2,
    requiredSkills: ['Gas furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
];

export const URGENCY_META: Record<
  UrgencyLevel,
  { label: string; rank: number; textClass: string; barBg: string; borderClass: string }
> = {
  emergency: {
    label: 'Emergency',
    rank: 4,
    textClass: 'text-red-700',
    barBg: 'bg-red-100',
    borderClass: 'border-red-400',
  },
  urgent: {
    label: 'Urgent',
    rank: 3,
    textClass: 'text-amber-800',
    barBg: 'bg-amber-100/90',
    borderClass: 'border-amber-400',
  },
  high: {
    label: 'High',
    rank: 2,
    textClass: 'text-sky-800',
    barBg: 'bg-sky-100',
    borderClass: 'border-sky-400',
  },
  standard: {
    label: 'Standard',
    rank: 1,
    textClass: 'text-blue-800',
    barBg: 'bg-blue-100/80',
    borderClass: 'border-blue-300',
  },
};

export interface DefaultTechSeed {
  id: string;
  name: string;
  role: TechRole;
  vanLabel: string;
  phone: string;
  color: string;
  skills: HvacSkill[];
}

export const LEGACY_PLACEHOLDER_NAMES = [
  'Marcus Vance',
  'Elena Rostova',
  'Devon Brooks',
  'Carlos Mendez',
  'Hannah Lindholm',
  'Trevor Kowalski',
  'Nadia Patel',
  'Garrett Boone',
  'Jordan Reyes',
  'Samira Al-Mansoor',
];

export const DEFAULT_TEAM_SEED: DefaultTechSeed[] = [
  // 8 Lead Install Technicians
  {
    id: 'inst_2',
    name: 'Cristiano A',
    role: 'install',
    vanLabel: 'Install Truck I-01',
    phone: '',
    color: '#157A4A',
    skills: ['Gas furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
  {
    id: 'inst_3',
    name: 'David Byrnes',
    role: 'install',
    vanLabel: 'Install Truck I-02',
    phone: '',
    color: '#4338CA',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
  {
    id: 'inst_4',
    name: 'Dustin Johnson',
    role: 'install',
    vanLabel: 'Install Truck I-03',
    phone: '',
    color: '#0F766E',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Ductwork'],
  },
  {
    id: 'inst_5',
    name: 'Javia Williams',
    role: 'install',
    vanLabel: 'Install Truck I-04',
    phone: '',
    color: '#11633C',
    skills: ['Gas furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
  {
    id: 'inst_6',
    name: 'Matthew Byrnes',
    role: 'install',
    vanLabel: 'Install Truck I-05',
    phone: '',
    color: '#155E75',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
  {
    id: 'inst_7',
    name: 'Max Crosby',
    role: 'install',
    vanLabel: 'Install Truck I-06',
    phone: '',
    color: '#3730A3',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Plumbing/Gas'],
  },
  {
    id: 'inst_9',
    name: 'Oriano F.',
    role: 'install',
    vanLabel: 'Install Truck I-07',
    phone: '',
    color: '#1F945C',
    skills: ['Ductwork', 'Gas furnace/boiler'],
  },
  {
    id: 'inst_11',
    name: 'Ricardo Alvira',
    role: 'install',
    vanLabel: 'Install Truck I-08',
    phone: '',
    color: '#0F766E',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Plumbing/Gas'],
  },
  // 3 Install Helpers (typically partnered with a lead installer)
  {
    id: 'inst_1',
    name: 'Connor M',
    role: 'helper',
    vanLabel: 'Install Helper H-01',
    phone: '',
    color: '#475569',
    skills: ['Ductwork', 'Gas furnace/boiler'],
  },
  {
    id: 'inst_8',
    name: 'Nicholas B',
    role: 'helper',
    vanLabel: 'Install Helper H-02',
    phone: '',
    color: '#475569',
    skills: ['Ductwork', 'Plumbing/Gas'],
  },
  {
    id: 'inst_12',
    name: 'Troy Whiteside',
    role: 'helper',
    vanLabel: 'Install Helper H-03',
    phone: '',
    color: '#334155',
    skills: ['Ductwork', 'Gas furnace/boiler', 'Oil furnace/boiler'],
  },
  // 2 Emergency Install Techs
  {
    id: 'svc_1',
    name: 'Tim D',
    role: 'emergency',
    vanLabel: 'Emergency Truck E-01',
    phone: '',
    color: '#DC2626',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Plumbing/Gas'],
  },
  {
    id: 'svc_2',
    name: 'Josh T',
    role: 'emergency',
    vanLabel: 'Emergency Truck E-02',
    phone: '',
    color: '#B91C1C',
    skills: ['Gas furnace/boiler', 'Oil furnace/boiler', 'Ductwork', 'Plumbing/Gas'],
  },
];
