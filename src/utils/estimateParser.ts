import {
  ElectricalStatus,
  HVAC_SKILLS,
  HvacSkill,
  SOLD_BY_OPTIONS,
  ServiceTitanEstimateDraft,
  UrgencyLevel,
  UtilitiesStatus,
} from '../types/hvac';

const LABEL_MAP: Record<string, string> = {
  // Customer Name
  customer: 'customerName',
  'customer name': 'customerName',
  name: 'customerName',
  client: 'customerName',
  'client name': 'customerName',
  account: 'customerName',
  'account name': 'customerName',
  homeowner: 'customerName',
  residence: 'customerName',
  'bill to': 'customerName',
  'customer / account': 'customerName',

  // Phone
  phone: 'customerPhone',
  'customer phone': 'customerPhone',
  'phone number': 'customerPhone',
  'contact phone': 'customerPhone',
  cell: 'customerPhone',
  mobile: 'customerPhone',
  tel: 'customerPhone',
  telephone: 'customerPhone',

  // Address
  address: 'address',
  'street address': 'address',
  'full street address': 'address',
  'service address': 'address',
  'job address': 'address',
  'job site': 'address',
  'job site address': 'address',
  'service location': 'address',
  location: 'address',

  // Sale Amount
  amount: 'saleAmount',
  'sale amount': 'saleAmount',
  'sale amount ($)': 'saleAmount',
  'sold amount': 'saleAmount',
  total: 'saleAmount',
  'total amount': 'saleAmount',
  'total sold': 'saleAmount',
  'total sold amount': 'saleAmount',
  'total sold amount ($)': 'saleAmount',
  'estimate total': 'saleAmount',
  'grand total': 'saleAmount',
  'accepted amount': 'saleAmount',
  'sold price': 'saleAmount',
  price: 'saleAmount',
  'total price': 'saleAmount',
  subtotal: 'saleAmount',

  // Accepted Equipment
  'accepted equipment': 'acceptedEquipment',
  equipment: 'acceptedEquipment',
  'equipment accepted': 'acceptedEquipment',
  'accepted equipment & models': 'acceptedEquipment',
  'accepted equipment and model numbers': 'acceptedEquipment',
  'equipment / models': 'acceptedEquipment',
  'equipment / scope': 'acceptedEquipment',
  'equipment / install notes': 'acceptedEquipment',
  scope: 'acceptedEquipment',
  'scope of work': 'acceptedEquipment',
  system: 'acceptedEquipment',
  items: 'acceptedEquipment',
  'accepted items': 'acceptedEquipment',
  'line items': 'acceptedEquipment',
  description: 'acceptedEquipment',

  // Sold By
  'sold by': 'soldBy',
  salesperson: 'soldBy',
  'sales person': 'soldBy',
  'sales rep': 'soldBy',
  rep: 'soldBy',
  'comfort advisor': 'soldBy',
  estimator: 'soldBy',
  technician: 'soldBy',
  tech: 'soldBy',

  // Estimate #
  'estimate #': 'estimateNumber',
  'estimate number': 'estimateNumber',
  'estimate no': 'estimateNumber',
  'estimate id': 'estimateNumber',
  estimate: 'estimateNumber',
  'est #': 'estimateNumber',
  est: 'estimateNumber',
  'quote #': 'estimateNumber',
  'job #': 'estimateNumber',

  // Sold Date
  'sold date': 'soldDate',
  'date sold': 'soldDate',
  'accepted date': 'soldDate',
  'estimate date': 'soldDate',
  date: 'soldDate',

  // Deposit & Financing
  'deposit date': 'depositDate',
  'date of deposit': 'depositDate',
  'deposit paid date': 'depositDate',
  'deposit amount': 'depositAmount',
  'deposit amount ($)': 'depositAmount',
  deposit: 'depositAmount',
  'deposit paid': 'depositAmount',
  financed: 'isFinanced',
  'financed (yes/no)': 'isFinanced',
  financing: 'isFinanced',
  'is financed': 'isFinanced',
  'mass save': 'hasMassSaveRebate',
  'mass save rebate': 'hasMassSaveRebate',
  'masssave': 'hasMassSaveRebate',
  'masssave rebate': 'hasMassSaveRebate',
  rebate: 'massSaveRebateAmount',
  'mass save rebate amount': 'massSaveRebateAmount',
  'mass save rebate ($)': 'massSaveRebateAmount',
  'mass save amount': 'massSaveRebateAmount',
  'rebate amount': 'massSaveRebateAmount',
  'rebate amount ($)': 'massSaveRebateAmount',

  // Electrical & Utilities
  electrical: 'electrical',
  electric: 'electrical',
  'got utilities': 'gotUtilities',
  utilities: 'gotUtilities',

  // Scheduling Hints
  'install days': 'durationDays',
  days: 'durationDays',
  duration: 'durationDays',
  'crew size': 'crewSize',
  techs: 'crewSize',
  'techs needed': 'crewSize',
  urgency: 'urgency',
  priority: 'urgency',
  emergency: 'urgency',
  'job type': 'jobType',
  'install job type': 'jobType',
  title: 'estimateTitle',
  'estimate title': 'estimateTitle',

  // Customer Preferred Timing & Needed By
  'preferred timing': 'preferredTimingNotes',
  'customer timing': 'preferredTimingNotes',
  'customer timing notes': 'preferredTimingNotes',
  'install timing': 'preferredTimingNotes',
  'preferred install timing': 'preferredTimingNotes',
  'preferred install date': 'preferredTimingNotes',
  'customer availability': 'preferredTimingNotes',
  'needs to be done by': 'neededByDate',
  'needed by': 'neededByDate',
  'done by': 'neededByDate',
  'deadline': 'neededByDate',
  'must be done by': 'neededByDate',

  // Notes
  notes: 'notes',
  'install notes': 'notes',
  'dispatch notes': 'notes',
  'special notes': 'notes',
  comments: 'notes',
  instructions: 'notes',
};

const CAPE_COD_TOWNS_PATTERN =
  'Hyannis|Barnstable|Falmouth|Yarmouth|South Yarmouth|West Yarmouth|Yarmouth Port|Dennis|South Dennis|West Dennis|East Dennis|Dennis Port|Chatham|Harwich|Harwich Port|West Harwich|East Harwich|Brewster|Orleans|Eastham|Wellfleet|Truro|Provincetown|Sandwich|East Sandwich|Forestdale|Bourne|Buzzards Bay|Pocasset|Cataumet|Sagamore|Sagamore Beach|Monument Beach|Mashpee|Osterville|Centerville|Cotuit|Marstons Mills|Cummaquid|Woods Hole|Teaticket|East Falmouth|North Falmouth|West Falmouth|Waquoit|Hatchville|Plymouth|Wareham|Marion|Mattapoisett';

const EQUIPMENT_HINT_RE =
  /(carrier|trane|lennox|mitsubishi|bosch|viessmann|buderus|weil.?mclain|navien|burnham|rheem|bryant|goodman|daikin|fujitsu|american standard|york|ruud|lochinv|bradford white|a\.?o\.?\s*smith|furnace|boiler|heat\s*pump|mini.?split|ductless|air\s*handler|condenser|evaporator|coil|water\s*heater|tankless|indirect|ductwork|plenum|trunk|thermostat|ecobee|honeywell|btu|ton\b|seer|afue|hyper.?heat|oil\s*tank|oil\s*burner|zone\s*valve|circulator|combi|hydronic)/i;

function cleanValue(raw: string): string {
  const cleaned = raw
    .replace(/\*\*/g, '')
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  if (/^(n\/a|na|none|null|unknown|not listed|not provided|not specified|not mentioned|-|—)$/i.test(cleaned)) {
    return '';
  }
  return cleaned;
}

function parseDollarAmount(raw: string): number {
  const cleaned = cleanValue(raw);
  if (!cleaned) return 0;
  const match = cleaned.match(/\$?\s*([\d,]+(?:\.\d{1,2})?)/);
  if (!match) return 0;
  const num = Number(match[1].replace(/,/g, ''));
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.min(10000000, Math.round(num * 100) / 100);
}

function parseDateValue(raw: string): string {
  const cleaned = cleanValue(raw);
  if (!cleaned) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  const parsed = new Date(cleaned);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  if (y < 2000 || y > 2100) return '';
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeSoldByValue(raw: string): string {
  const cleaned = cleanValue(raw).slice(0, 80);
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  for (const rep of SOLD_BY_OPTIONS) {
    const repLower = rep.toLowerCase();
    if (
      lower === repLower ||
      lower.startsWith(`${repLower} `) ||
      lower.startsWith(`${repLower}.`) ||
      lower.includes(`(${repLower})`)
    ) {
      return rep;
    }
  }
  return cleaned;
}

function parseBooleanYes(raw: string): boolean {
  const cleaned = raw.replace(/\*\*/g, '').trim().toLowerCase();
  return /^(yes|true|y|financed|greensky|goodleap|synchrony|service finance)/i.test(cleaned);
}

function parseElectrical(raw: string): ElectricalStatus {
  const cleaned = raw.replace(/\*\*/g, '').trim().toLowerCase();
  if (cleaned === 'yes' || cleaned === 'y') return 'Yes';
  if (cleaned === 'no' || cleaned === 'n') return 'No';
  if (cleaned === 'na' || cleaned === 'n/a') return 'NA';
  if (cleaned === '?' || cleaned === 'unsure' || cleaned === 'unknown') return '?';
  return '';
}

function parseUtilities(raw: string): UtilitiesStatus {
  const cleaned = raw.replace(/\*\*/g, '').trim().toLowerCase();
  if (cleaned === 'yes' || cleaned === 'y') return 'Yes';
  if (cleaned === 'no' || cleaned === 'n') return 'No';
  if (cleaned === 'na' || cleaned === 'n/a') return 'NA';
  return '';
}

function inferSkillsFromText(text: string): HvacSkill[] {
  const lower = text.toLowerCase();
  const skills: HvacSkill[] = [];

  if (/(oil|burner|oil tank|oil-to-gas|fuel oil)/i.test(lower)) {
    skills.push('Oil furnace/boiler');
  }
  if (/(gas furnace|gas boiler|furnace|boiler|combi|hydronic|heat pump|condenser|air handler|mini.?split|ac|a\/c|central air|coil)/i.test(lower)) {
    skills.push('Gas furnace/boiler');
  }
  if (/(duct|plenum|trunk|sheet metal|supply|return|damper|airflow|ventilation)/i.test(lower)) {
    skills.push('Ductwork');
  }
  if (/(water heater|tankless|gas line|gas pipe|piping|csst|black iron|plumbing|manifold|condensate|indirect|zone valve)/i.test(lower)) {
    skills.push('Plumbing/Gas');
  }

  const valid = skills.filter((s): s is HvacSkill => (HVAC_SKILLS as readonly string[]).includes(s));
  return valid.length > 0 ? Array.from(new Set(valid)) : ['Gas furnace/boiler'];
}

function inferJobType(equipment: string, title: string): string {
  if (title) return title.slice(0, 80);
  const lower = equipment.toLowerCase();
  if (/oil-to-gas|oil to gas/.test(lower)) return 'Oil-to-Gas Conversion';
  if (/boiler|hydronic|combi/.test(lower)) return 'Boiler Replacement';
  if (/mini.?split|ductless/.test(lower)) return 'Mini-Split Heat Pump Install';
  if (/heat pump/.test(lower)) return 'Heat Pump System Install';
  if (/water heater|tankless/.test(lower)) return 'Water Heater Replacement';
  if (/furnace/.test(lower) && /duct/.test(lower)) return 'Furnace & Ductwork Replacement';
  if (/furnace/.test(lower)) return 'Gas Furnace Replacement';
  if (/air handler|condenser|coil|a\/c|central air/.test(lower)) return 'AC / Air Handler Install';
  if (/duct/.test(lower)) return 'Ductwork Installation';
  return 'HVAC System Installation';
}

function extractEstimateNumberFromUrl(url: string): string {
  if (!url) return '';
  const match =
    url.match(/\/Estimate\/(\d{3,15})/i) ||
    url.match(/\/estimates?\/(\d{3,15})/i) ||
    url.match(/[?&]estimateId=(\d{3,15})/i);
  return match ? match[1] : '';
}

function normalizeLabelKey(rawLabel: string): string | null {
  const cleaned = rawLabel
    .replace(/\*/g, '')
    .replace(/[:|]+$/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
  return LABEL_MAP[cleaned] || null;
}

function buildDraftFromFields(
  fields: Record<string, string>,
  serviceTitanUrl?: string
): ServiceTitanEstimateDraft {
  const customerName = cleanValue(fields.customerName || '').slice(0, 100);
  const address = cleanValue(fields.address || '').slice(0, 240);
  const saleAmount = parseDollarAmount(fields.saleAmount || '');
  const acceptedEquipment = cleanValue(fields.acceptedEquipment || '').slice(0, 500);
  const soldBy = normalizeSoldByValue(fields.soldBy || '');
  const estimateNumber =
    cleanValue(fields.estimateNumber || '')
      .replace(/^#+/, '')
      .replace(/^est\.?\s*#?/i, '')
      .trim()
      .slice(0, 40) || extractEstimateNumberFromUrl(serviceTitanUrl || '');

  const customerPhone = cleanValue(fields.customerPhone || '').slice(0, 30);
  const soldDate = parseDateValue(fields.soldDate || '');
  const depositDate = parseDateValue(fields.depositDate || '');
  const depositAmount = parseDollarAmount(fields.depositAmount || '');
  const isFinanced = parseBooleanYes(fields.isFinanced || '');
  const massSaveFromFlag = parseDollarAmount(fields.hasMassSaveRebate || '');
  const massSaveRebateAmount =
    parseDollarAmount(fields.massSaveRebateAmount || '') || massSaveFromFlag;
  const hasMassSaveRebate =
    parseBooleanYes(fields.hasMassSaveRebate || '') || massSaveRebateAmount > 0;
  const electrical = parseElectrical(fields.electrical || '');
  const gotUtilities = parseUtilities(fields.gotUtilities || '');
  const notes = cleanValue(fields.notes || '').slice(0, 1000);
  const preferredTimingNotes = cleanValue(fields.preferredTimingNotes || '').slice(0, 500);
  const neededByDate = parseDateValue(fields.neededByDate || '');
  const estimateTitle = cleanValue(fields.estimateTitle || '').slice(0, 120);

  const suggestedDurationDays = 0;

  const parsedCrew = Number((fields.crewSize || '').match(/\d+/)?.[0] || 0);
  const suggestedCrewSize =
    Number.isFinite(parsedCrew) && parsedCrew >= 1 && parsedCrew <= 8 ? Math.round(parsedCrew) : 2;

  const urgencyRaw = (fields.urgency || '').toLowerCase();
  const combinedText = `${acceptedEquipment} ${notes} ${urgencyRaw}`.toLowerCase();
  let suggestedUrgency: UrgencyLevel = 'standard';
  if (/emergency|no heat|no hot water/.test(combinedText)) {
    suggestedUrgency = 'emergency';
  } else if (/urgent|asap/.test(urgencyRaw)) {
    suggestedUrgency = 'urgent';
  } else if (/high/.test(urgencyRaw)) {
    suggestedUrgency = 'high';
  }

  const suggestedSkills: HvacSkill[] = [];
  const suggestedJobType = '';

  return {
    id: `local_${Date.now().toString(36)}`,
    source: 'paste',
    receivedAt: new Date().toISOString(),
    customerName,
    customerPhone,
    address,
    estimateTitle,
    estimateNumber,
    soldBy,
    soldDate,
    saleAmount,
    acceptedEquipment,
    serviceTitanUrl: (serviceTitanUrl || '').trim(),
    depositDate,
    depositAmount,
    isFinanced,
    electrical,
    gotUtilities,
    suggestedJobType,
    suggestedSkills,
    suggestedDurationDays,
    suggestedCrewSize,
    suggestedUrgency,
    notes,
    preferredTimingNotes,
    neededByDate,
    hasMassSaveRebate,
    massSaveRebateAmount,
  };
}

/**
 * Deterministic instant parser for text pasted from Gemini or ServiceTitan.
 * Supports:
 *  1. Labeled lines (`Customer Name: ...`, `- **Address:** ...`)
 *  2. Markdown tables (`| Customer Name | John Smith |`)
 *  3. Tab-separated spreadsheet/ServiceTitan rows (`Customer Name\tJohn Smith`)
 *  4. Two-line ServiceTitan UI pairs (`Service Location\n412 Main St, Hyannis, MA 02601`)
 *  5. Free-form / raw ServiceTitan text containing recognizable MA/Cape Cod address,
 *     dollar totals, equipment models, phone numbers, or shop sales reps.
 *
 * Returns null only if the text contains almost no recognizable estimate fields.
 */
export function tryParseStructuredEstimateText(
  rawText: string,
  serviceTitanUrl?: string
): ServiceTitanEstimateDraft | null {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return null;

  const lines = normalized.split('\n');
  const fields: Record<string, string> = {};
  let currentKey: string | null = null;
  let matchedLabelCount = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const line = rawLine.trim();
    if (!line) {
      currentKey = null;
      continue;
    }

    // Skip Markdown table separator lines like |---|---|
    if (/^\|?[\s:-]+\|[\s|:-]*$/.test(line)) {
      continue;
    }

    // 1. Markdown table row: | Label | Value |
    if (line.includes('|')) {
      const cells = line
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((c) => c.trim());
      if (cells.length >= 2) {
        const mappedKey = normalizeLabelKey(cells[0]);
        if (mappedKey) {
          matchedLabelCount += 1;
          currentKey = mappedKey;
          const val = cells.slice(1).join(' ').replace(/\*\*/g, '').trim();
          if (val) {
            fields[mappedKey] = fields[mappedKey] ? `${fields[mappedKey]}; ${val}` : val;
          }
          continue;
        }
      }
    }

    // 2. Tab-separated row: Label\tValue
    if (rawLine.includes('\t')) {
      const parts = rawLine.split('\t').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2) {
        const mappedKey = normalizeLabelKey(parts[0]);
        if (mappedKey) {
          matchedLabelCount += 1;
          currentKey = mappedKey;
          const val = parts.slice(1).join(' ').trim();
          if (val) {
            fields[mappedKey] = fields[mappedKey] ? `${fields[mappedKey]}; ${val}` : val;
          }
          continue;
        }
      }
    }

    // 3. Labeled line with colon: `Customer Name: John Smith` or `- **Address:** 12 Main St`
    const stripped = line.replace(/^[-*•]\s+/, '').replace(/^\d+\.\s+/, '');
    const colonMatch = stripped.match(
      /^\*{0,2}([A-Za-z][A-Za-z0-9\s/#()$?-]{1,42}?)\*{0,2}\s*:\s*(.*)$/
    );

    if (colonMatch) {
      const mappedKey = normalizeLabelKey(colonMatch[1]);
      if (mappedKey) {
        matchedLabelCount += 1;
        currentKey = mappedKey;
        const val = colonMatch[2].replace(/^\*{1,2}\s*/, '').trim();
        if (val) {
          fields[mappedKey] = fields[mappedKey] ? `${fields[mappedKey]}; ${val}` : val;
        }
        continue;
      }
    }

    // 4. Two-line ServiceTitan UI format: Label alone on one line, value on the next line
    const standaloneKey = normalizeLabelKey(stripped);
    if (standaloneKey && i + 1 < lines.length) {
      const nextLine = lines[i + 1].trim();
      if (nextLine && !normalizeLabelKey(nextLine.replace(/^[-*•]\s+/, ''))) {
        matchedLabelCount += 1;
        currentKey = standaloneKey;
        fields[standaloneKey] = fields[standaloneKey]
          ? `${fields[standaloneKey]}; ${nextLine}`
          : nextLine;
        i += 1;
        continue;
      }
    }

    // 5. Continuation lines under equipment, notes, or address
    if (
      currentKey &&
      (currentKey === 'acceptedEquipment' || currentKey === 'notes' || currentKey === 'address')
    ) {
      const cont = stripped.replace(/\*\*/g, '').trim();
      if (cont) {
        const sep = currentKey === 'address' ? ', ' : '; ';
        fields[currentKey] = fields[currentKey] ? `${fields[currentKey]}${sep}${cont}` : cont;
      }
    }
  }

  // Fallback pattern-fill for any missing fields from raw pasted text (ServiceTitan screen copy / casual notes)
  if (!fields.address) {
    const maAddressMatch =
      normalized.match(
        new RegExp(
          `\\b\\d{1,6}\\s+[A-Za-z0-9.'\\-\\s]{2,45}(?:St|Street|Rd|Road|Ave|Avenue|Dr|Drive|Ln|Lane|Way|Ct|Court|Cir|Circle|Pl|Place|Blvd|Ter|Terrace|Pkwy|Hwy|Rte|Route|Path|Trail|Loop)\\.?\\s*,?\\s*(?:${CAPE_COD_TOWNS_PATTERN}|[A-Za-z][A-Za-z\\s]{2,22})\\s*,?\\s*(?:MA|Massachusetts)(?:\\s+\\d{5}(?:-\\d{4})?)?`,
          'i'
        )
      ) ||
      normalized.match(
        /\b\d{1,6}\s+[A-Za-z0-9.'\-\s]{2,45},\s*[A-Za-z\s]{2,25},\s*MA(?:\s+\d{5})?\b/i
      ) ||
      normalized.match(
        new RegExp(
          `\\b\\d{1,6}\\s+[A-Za-z0-9.'\\-\\s]{2,40},?\\s+(?:${CAPE_COD_TOWNS_PATTERN})\\b`,
          'i'
        )
      );
    if (maAddressMatch) {
      fields.address = maAddressMatch[0].replace(/\s+/g, ' ').trim();
    }
  }

  if (!fields.customerPhone) {
    const phoneMatch = normalized.match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/);
    if (phoneMatch) {
      fields.customerPhone = phoneMatch[0].trim();
    }
  }

  if (!fields.estimateNumber) {
    const estMatch =
      normalized.match(/(?:estimate|est\.?)\s*(?:#|no\.?|number|id)?\s*:?\s*#?(\d{3,15})/i) ||
      normalized.match(/#(\d{4,12})\b/);
    if (estMatch) {
      fields.estimateNumber = estMatch[1];
    }
  }

  if (!fields.saleAmount) {
    // Prefer an explicit Total / Grand Total / Accepted Amount dollar figure, else highest dollar figure >= $100
    const totalMatch = normalized.match(
      /(?:grand\s*total|estimate\s*total|total\s*sold|sold\s*amount|accepted\s*amount|total)\s*:?\s*\$\s*([\d,]+(?:\.\d{1,2})?)/i
    );
    if (totalMatch) {
      fields.saleAmount = totalMatch[1];
    } else {
      const allDollars = Array.from(normalized.matchAll(/\$\s*([\d,]+(?:\.\d{1,2})?)/g))
        .map((m) => Number(m[1].replace(/,/g, '')))
        .filter((n) => Number.isFinite(n) && n >= 100);
      if (allDollars.length > 0) {
        fields.saleAmount = String(Math.max(...allDollars));
      }
    }
  }

  if (!fields.soldBy) {
    for (const rep of SOLD_BY_OPTIONS) {
      const repRe = new RegExp(`(?:sold\\s*by|sales(?:person|rep)?|rep|advisor|estimator)\\s*:?\\s*${rep}\\b`, 'i');
      if (repRe.test(normalized)) {
        fields.soldBy = rep;
        break;
      }
    }
  }

  if (!fields.isFinanced && /\b(financed|financing|greensky|goodleap|synchrony|service finance)\b/i.test(normalized)) {
    fields.isFinanced = 'Yes';
  }

  if (!fields.depositAmount) {
    const depMatch = normalized.match(/deposit(?:\s*(?:paid|amount|received))?\s*:?\s*\$\s*([\d,]+(?:\.\d{1,2})?)/i);
    if (depMatch) {
      fields.depositAmount = depMatch[1];
    }
  }

  if (!fields.acceptedEquipment) {
    const eqLines = lines
      .map((l) => l.replace(/^[-*•\d.]+\s*/, '').replace(/\*\*/g, '').trim())
      .filter((l) => l.length >= 6 && l.length <= 220 && EQUIPMENT_HINT_RE.test(l));
    if (eqLines.length > 0) {
      fields.acceptedEquipment = Array.from(new Set(eqLines)).slice(0, 6).join('; ').slice(0, 500);
    }
  }

  // If Customer Name is still missing on raw ServiceTitan copy, try the first short clean line that looks like a person/account name
  if (!fields.customerName) {
    const firstNonEmpty = lines
      .map((l) => l.replace(/^[-*•]+\s*/, '').replace(/\*\*/g, '').trim())
      .find(
        (l) =>
          l.length >= 3 &&
          l.length <= 60 &&
          !l.includes('$') &&
          !l.includes(':') &&
          !/^\d/.test(l) &&
          !EQUIPMENT_HINT_RE.test(l) &&
          !/^(estimate|invoice|proposal|servicetitan|sold|total|subtotal|summary|details|date)/i.test(l) &&
          /^[A-Za-z][A-Za-z\s.&'-]+$/.test(l)
      );
    if (firstNonEmpty) {
      fields.customerName = firstNonEmpty;
    }
  }

  const draft = buildDraftFromFields(fields, serviceTitanUrl);

  const populatedCoreCount = [
    Boolean(draft.customerName),
    Boolean(draft.address),
    draft.saleAmount > 0,
    Boolean(draft.acceptedEquipment),
    Boolean(draft.soldBy),
    Boolean(draft.estimateNumber),
  ].filter(Boolean).length;

  // Accept instantly if we found labeled fields OR at least 2 real estimate fields in raw text
  if (matchedLabelCount >= 2 || populatedCoreCount >= 2) {
    return draft;
  }

  return null;
}
