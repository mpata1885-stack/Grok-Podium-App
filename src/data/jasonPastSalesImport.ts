import { InstallJob, JasonEquipmentType } from '../types/hvac';

export interface JasonPastSaleImportRow {
  customerName: string;
  customerPhone?: string;
  address?: string;
  soldDate?: string; // YYYY-MM-DD or blank
  startDate?: string; // YYYY-MM-DD or blank
  saleAmount?: number;
  estimateNumber?: string;
  jobType?: string;
  acceptedEquipment?: string;
  serviceTitanUrl?: string;
  jasonEquipmentType?: JasonEquipmentType;
  jasonPaidInFull?: boolean;
  jasonLowerMargin?: boolean;
  pendingReview?: boolean;
  jasonSalesNotes?: string;
  notes?: string;
}

/**
 * Unique batch identifier for the one-time Jason's past sales import.
 */
export const JASON_PAST_SALES_IMPORT_KEY = 'jason_past_sales_csv_2026_12_04_v1';

/**
 * Filtered rows from Jason's Past Sales CSV where Commission Paid is "No",
 * "Pending", or "Needs Review" (40 records total). Missing fields stay blank.
 */
export const JASON_PAST_SALES_IMPORT_ROWS: JasonPastSaleImportRow[] = [
  {
    customerName: 'Jeff Long',
    address: '8 Pilgrim Lane, Eastham',
    saleAmount: 26750,
    jasonPaidInFull: true,
    pendingReview: true,
  },
  {
    customerName: 'Chuck Tencza',
    address: '70 Townhouse Terrace, Hyannis',
    saleAmount: 24122,
    jasonPaidInFull: true,
    pendingReview: true,
    jasonSalesNotes: 'GP% / labor time Below - Took two extra days and 3 follow ups',
  },
  {
    customerName: 'Paul Chae',
    address: '106 Stage Neck Road, Chatham',
    saleAmount: 103850,
    jasonPaidInFull: false,
    jasonSalesNotes: 'Will require full review',
  },
  {
    customerName: 'Allyson Hendrickson',
    address: '53 Spice Lane, Ossterville',
    saleAmount: 7530,
    jasonPaidInFull: true,
    pendingReview: true,
    jasonSalesNotes: 'Below GP%',
  },
  {
    customerName: 'Rich Peckham',
    address: '32 Buckwood Drive, Hyannis',
    saleAmount: 24730,
    jasonPaidInFull: false,
    jasonSalesNotes: 'Not Finished',
  },
  {
    customerName: 'Tanner Ellison',
    address: '107 Massachusetts 6A, Yarmouth',
    saleAmount: 18441,
    jasonPaidInFull: true,
    jasonSalesNotes: 'Not Finished',
  },
  {
    customerName: 'Jennien Colozzi',
    address: '83 Diane Drive, Chatham',
    saleAmount: 23440,
    jasonPaidInFull: true,
    pendingReview: true,
    jasonSalesNotes: 'Wrong Equipment',
  },
  {
    customerName: 'Moniz',
    address: '50 Main St Extension, Harwich',
    saleAmount: 1330,
    jasonPaidInFull: true,
    pendingReview: true,
    jasonSalesNotes: 'Did not meet GP%',
  },
  {
    customerName: 'Charlie Foss',
    address: '4 Freeman Lane, Orleans',
    saleAmount: 34200,
    jasonPaidInFull: true,
    pendingReview: true,
    jasonSalesNotes: 'GP% Low will review',
  },
  {
    customerName: 'Dan Luczkow',
    address: '16 Hill Creek Road, Centerville',
    saleAmount: 26025,
    jasonPaidInFull: false,
    jasonEquipmentType: 'Generator',
    jasonSalesNotes: 'Generator',
  },
  {
    customerName: 'Bob Ericson',
    address: '385 Highbank Road, Yarmouth',
    saleAmount: 16966,
    jasonPaidInFull: false,
  },
  {
    customerName: 'Jen and Thom Murray***',
    address: '8 Paddocks Path, Dennis',
    saleAmount: 19485,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Brittany Blood',
    address: '44 Howes Road, Yarmouth',
    saleAmount: 705,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Charlie Norberg',
    address: '92 Shorewood Drive, Mashpee',
    saleAmount: 18475,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Robert Baker',
    address: '1403 Massachusetts 28A, Cataumet',
    saleAmount: 4865,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
    jasonEquipmentType: 'Hot Water Heater',
  },
  {
    customerName: 'Bill and Lela Tatarouns',
    address: '36 Barry Lane',
    saleAmount: 13694,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Dan Luczkow',
    address: '16 Hill Creek Road, Centerville',
    saleAmount: 36240,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Kristina Cardillo',
    address: '38 Old Colony Drive, Mashpee',
    saleAmount: 20525,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Stephanie Cronan',
    address: "55 Joshua's Way, Eastham",
    saleAmount: 17390,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'William Mathews',
    address: '47 Sandy Valley Road, Marstons Mills',
    saleAmount: 10650,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: "Nor'East Beer Garden",
    address: '45 Main Street, Orleans',
    saleAmount: 11790,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Meredith Bell',
    address: '57B Town Brook Road, Yarmouth',
    saleAmount: 9816,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Pat + Mary Rogers',
    address: '93 Redwood Lane, Hyannis',
    saleAmount: 4945,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Mark Zaremba',
    address: '4 George Street, Chatham',
    saleAmount: 16155,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'David Lecuyer',
    address: '18 Farm Hill Road, Dennis',
    saleAmount: 11196.26,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Jerry Demeusy',
    address: '62 Blueberry Lane, Harwich',
    saleAmount: 2180,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Kathy Vendetti',
    address: '54 Melgo Lane, Yarmouth',
    saleAmount: 7290,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Lombards Farms',
    address: '2321 Meetinghouse Way, Barnstable',
    saleAmount: 27180,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Sheryll Healy',
    address: '16 Holly Ridge Drive, Sandwich',
    saleAmount: 9805,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Maria Ryder',
    address: '52 Church Street, Dennis',
    saleAmount: 12233,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Jack Meagher',
    address: '40 Freedom Trail, Orleans',
    saleAmount: 16930,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Jack Meagher',
    address: '40 Freedom Trail, Orleans',
    saleAmount: 1750,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Bob Rubega',
    address: '81 Ocean Avenue, Yarmouth',
    saleAmount: 20880,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Rob Johnstone',
    address: '32 Potonumecot Road, Chatham',
    saleAmount: 18630,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Mary Ann (Mimi) Lipman**',
    address: '15 Shannon Court, Yarmouth',
    saleAmount: 9000,
    jasonPaidInFull: false,
    jasonLowerMargin: true,
  },
  {
    customerName: 'Marjorie Phillips',
    address: '34 Huron Avenue, Mashpee',
    saleAmount: 4760,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
    jasonEquipmentType: 'Hot Water Heater',
  },
  {
    customerName: 'Sandra Roddy',
    address: '17 Pontiac Street, Hyannis',
    saleAmount: 2315,
    jasonPaidInFull: true,
    jasonLowerMargin: true,
    jasonEquipmentType: 'Hot Water Heater',
  },
  {
    customerName: 'Barnstable Housing',
    address: '29 Moss Pl, Marston Mills',
    saleAmount: 7500,
    jasonPaidInFull: false,
  },
  {
    customerName: 'Roy Santos',
    address: '23 Depot Road, Harwich',
    saleAmount: 20115,
    jasonPaidInFull: false,
  },
  {
    customerName: 'Jeff Cookson',
    address: '98 Whistleberry Drive, Marstons Mills',
    saleAmount: 2385,
    jasonPaidInFull: false,
    jasonEquipmentType: 'Hot Water Heater',
  },
];

export function normalizeJasonCustomerName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ');
}

export function buildInstallJobFromJasonImport(
  row: JasonPastSaleImportRow
): Omit<InstallJob, 'id' | 'ownerId'> {
  const rawNotes = (row.jasonSalesNotes || '').trim();
  let finalJasonNotes = rawNotes;

  if (row.pendingReview) {
    if (!finalJasonNotes) {
      finalJasonNotes = 'Pending Review';
    } else if (!/pending\s*review/i.test(finalJasonNotes)) {
      finalJasonNotes = `Pending Review — ${finalJasonNotes}`;
    }
  }

  const equipmentType: JasonEquipmentType =
    row.jasonEquipmentType === 'Hot Water Heater' || row.jasonEquipmentType === 'Generator'
      ? row.jasonEquipmentType
      : '';

  const payload: Omit<InstallJob, 'id' | 'ownerId'> = {
    customerName: row.customerName.trim(),
    customerPhone: (row.customerPhone || '').trim(),
    address: (row.address || '').trim(),
    lat: 0,
    lng: 0,
    jobType: (row.jobType || '').trim(),
    requiredSkills: [],
    crewSize: 2,
    durationDays: 0,
    urgency: 'standard',
    status: 'completed',
    startDate: (row.startDate || '').trim(),
    assignedTechIds: [],
    notes: (row.notes || '').trim(),
    soldBy: 'Jason',
    jasonEquipmentType: equipmentType,
    jasonHotWaterOrGenerator: Boolean(equipmentType),
    jasonPaidInFull: Boolean(row.jasonPaidInFull),
    jasonCommissionPaid: false,
    jasonNeedsReview: Boolean(row.pendingReview),
    jasonLowerMargin: Boolean(row.jasonLowerMargin),
    jasonSalesNotes: finalJasonNotes,
  };

  if (row.soldDate && row.soldDate.trim()) {
    payload.soldDate = row.soldDate.trim();
  }
  if (typeof row.saleAmount === 'number' && Number.isFinite(row.saleAmount) && row.saleAmount > 0) {
    payload.saleAmount = Math.round(row.saleAmount * 100) / 100;
  }
  if (row.estimateNumber && row.estimateNumber.trim()) {
    payload.estimateNumber = row.estimateNumber.trim();
  }
  if (row.acceptedEquipment && row.acceptedEquipment.trim()) {
    payload.acceptedEquipment = row.acceptedEquipment.trim();
  }
  if (row.serviceTitanUrl && row.serviceTitanUrl.trim()) {
    payload.serviceTitanUrl = row.serviceTitanUrl.trim();
  }

  return payload;
}
