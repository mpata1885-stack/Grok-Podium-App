import 'dotenv/config';
import crypto from 'crypto';
import http from 'http';
import path from 'path';
import express from 'express';
import { GenerateContentResponse, GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { getIdentity } from './cursor/identity.ts';
import { openStore } from './server/store.ts';
import {
  isPublicPodiumPath,
  registerPodiumRoutes,
  repairPlaceholderPodiumLeadNames,
  type PodiumRequest,
} from './server/podium.ts';
import { isPublicMicrosoftPath, registerMicrosoftRoutes } from './server/microsoft.ts';
import { isPublicThirdPartyLeadImportPath, registerAngiLeadRoutes, startAngiLeadPoller } from './server/angiLeadImport.ts';
import { isPublicEstimatePath, registerEstimateRoutes } from './server/estimatesApi.ts';
import { registerWorkspaceRoutes, type AppActor } from './server/workspaceApi.ts';
import { isPodiumLeadIntakePaused } from './server/podiumLeadIntake.ts';
import { registerSalesCrmAdminRoutes } from './server/salesCrmAdmin.ts';
import { registerPlumbingPodiumAutofillRoutes } from './server/plumbingPodiumAutofill.ts';
import { registerJasonScheduleRoutes, startJasonSchedulePoller } from './server/jasonScheduleSync.ts';
import { isPublicScorpionCommsPath, registerScorpionCommsRoutes } from './server/scorpionCommsImport.ts';

const PORT = Number(process.env.PORT || 3000);
const ROOT_DIR = process.cwd();

const ALLOWED_SKILLS = [
  'Gas furnace/boiler',
  'Oil furnace/boiler',
  'Ductwork',
  'Plumbing/Gas',
] as const;

const ALLOWED_URGENCIES = ['emergency', 'urgent', 'high', 'standard'] as const;
const ALLOWED_SOLD_BY = ['Jason', 'Office', 'Matt', 'Chris', 'Paul', 'Dave'] as const;
const ALLOWED_ELECTRICAL = ['', 'Yes', 'No', 'NA', '?'] as const;
const ALLOWED_UTILITIES = ['', 'Yes', 'No', 'NA'] as const;

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
]);

interface ParsedEstimateDraft {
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
  serviceTitanUrl: string;
  depositDate?: string;
  depositAmount?: number;
  isFinanced?: boolean;
  electrical?: '' | 'Yes' | 'No' | 'NA' | '?';
  gotUtilities?: '' | 'Yes' | 'No' | 'NA';
  suggestedJobType: string;
  suggestedSkills: string[];
  suggestedDurationDays: number;
  suggestedCrewSize: number;
  suggestedUrgency: 'emergency' | 'urgent' | 'high' | 'standard';
  notes: string;
  preferredTimingNotes?: string;
  neededByDate?: string;
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
}

interface ParsedSalesLeadEstimate {
  id: string;
  title: string;
  amount: number;
  serviceTitanUrl: string;
  estimateNumber?: string;
}

interface ParsedSalesLeadDraft {
  id: string;
  source: 'paste' | 'screenshot' | 'file';
  receivedAt: string;
  customerName: string;
  createdDate: string;
  notes: string;
  address: string;
  customerPhone: string;
  estimatePageUrl: string;
  salesRep: string;
  estimates: ParsedSalesLeadEstimate[];
  hasMassSaveRebate?: boolean;
  massSaveRebateAmount?: number;
}

// ---------------------------------------------------------------------------
// Grok Build app identity — private app, signed-in owner is full admin
// ---------------------------------------------------------------------------
async function requireAppIdentity(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction
): Promise<void> {
  try {
    const identity = await getIdentity(req);
    if (!identity.verified) {
      res.status(401).json({ error: 'Sign in with Grok Build to open DispatchFlow HVAC.' });
      return;
    }
    if (identity.kind !== 'person') {
      res.status(403).json({ error: 'This private app requires a signed-in owner session.' });
      return;
    }
    const actor: AppActor = {
      uid: identity.sub,
      email: identity.email,
      name: identity.name || identity.email || 'Dispatcher',
      role: 'admin',
    };
    (req as express.Request & { actor: AppActor }).actor = actor;
    next();
  } catch (err) {
    console.error('App identity verification failed:', err instanceof Error ? err.message : err);
    res.status(401).json({ error: 'Unable to verify the signed-in Grok Build session.' });
  }
}

// ---------------------------------------------------------------------------
// Input Normalization Helpers
// ---------------------------------------------------------------------------
function stripHtmlToPlainText(input: string): string {
  return input
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    // Preserve markdown/plain angle-bracket autolinks like <https://app.podium.com/...>
    .replace(/<(https?:\/\/[^>\s]+)>/gi, ' $1 ')
    // Preserve href URLs on anchor tags before stripping HTML tags
    .replace(/<a\b[^>]*href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, '$2 [$1]')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function sanitizeHttpsUrl(rawUrl: string | undefined): string {
  let trimmed = (rawUrl || '')
    .trim()
    .replace(/^[<(["'`]+/, '')
    .replace(/[>)\]"'`,.;*]+$/, '')
    .trim()
    .slice(0, 500);
  if (!trimmed) return '';
  if (/^http:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed.slice('http://'.length)}`;
  } else if (/^[a-z0-9.-]+\.[a-z]{2,}(\/|$)/i.test(trimmed)) {
    trimmed = `https://${trimmed}`;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, 500);
  } catch {
    return '';
  }
}

function extractFallbackEstimatePageUrl(text: string, estimateUrls: string[]): string {
  const matches =
    text.match(
      /(?:https?:\/\/[^\s\])<>"]+|(?:[a-z0-9-]+\.)*(?:servicetitan|podium)\.com\/[^\s\])<>"]+)/gi
    ) || [];
  const validUrls: string[] = [];
  for (const m of matches) {
    const safe = sanitizeHttpsUrl(m);
    if (safe && !validUrls.includes(safe)) {
      validUrls.push(safe);
    }
  }
  const stUrls = validUrls.filter((u) => /(?:servicetitan|podium)\.com/i.test(u));
  if (stUrls.length > 0) {
    const pageLevel = stUrls.find(
      (u) =>
        /\/(Customer|Job|Location|Project|Opportunity|Estimates)\b/i.test(u) &&
        !/\/Estimate\/\d+/i.test(u)
    );
    return pageLevel || stUrls[0];
  }
  for (const url of estimateUrls) {
    const safe = sanitizeHttpsUrl(url);
    if (safe) return safe;
  }
  return validUrls[0] || '';
}

function extractEstimateNumberFromUrl(url: string): string {
  if (!url) return '';
  const match =
    url.match(/\/Estimate\/(\d{3,15})/i) ||
    url.match(/\/estimates?\/(\d{3,15})/i) ||
    url.match(/[?&]estimateId=(\d{3,15})/i);
  return match ? match[1] : '';
}

function normalizeDateString(raw: string | undefined): string {
  const val = (raw || '').trim();
  if (!val) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  const parsed = new Date(val);
  if (Number.isNaN(parsed.getTime())) return '';
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, '0');
  const d = String(parsed.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function normalizeSoldBy(raw: string | undefined): string {
  const cleaned = (raw || '').trim().slice(0, 80);
  if (!cleaned) return '';
  const lower = cleaned.toLowerCase();
  for (const rep of ALLOWED_SOLD_BY) {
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

function clampDurationDays(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 2;
  const rounded = Math.round(num * 100) / 100;
  return Math.max(0.05, Math.min(14, rounded));
}

// ---------------------------------------------------------------------------
// Server-Side Gemini Structured Extraction (Resilient Primary + Failover)
// ---------------------------------------------------------------------------
const EXTRACTION_MODELS: Array<{
  model: string;
  thinkingLevel?: ThinkingLevel;
}> = [
  // Primary: fast, high-throughput free-tier extraction model (default MINIMAL thinking)
  { model: 'gemini-3.1-flash-lite' },
  // Failover: Gemini 4 Flash with LOW thinking for fast fallback during demand spikes
  { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
];

class ApiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyGeminiError(err: unknown): {
  retryable: boolean;
  status: number;
  friendlyMessage: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const statusProp =
    typeof err === 'object' && err !== null && 'status' in err
      ? Number((err as { status?: unknown }).status)
      : NaN;

  const is503 =
    statusProp === 503 ||
    /\b503\b|UNAVAILABLE|high demand|overloaded|temporarily unavailable/i.test(raw);
  if (is503) {
    return {
      retryable: true,
      status: 503,
      friendlyMessage:
        'AI extraction is temporarily experiencing high demand. Try again in a few seconds, or paste labeled text (Customer Name:, Address:, Amount:, Equipment:) for instant parsing with no AI wait.',
    };
  }

  const is429 = statusProp === 429 || /\b429\b|RESOURCE_EXHAUSTED|quota|rate limit/i.test(raw);
  if (is429) {
    return {
      retryable: true,
      status: 429,
      friendlyMessage:
        'AI extraction hit a temporary rate limit. Wait a few seconds and retry, or paste labeled text for instant parsing.',
    };
  }

  const is5xx =
    (Number.isFinite(statusProp) && statusProp >= 500) ||
    /\b50[024]\b|INTERNAL|DEADLINE_EXCEEDED|ECONNRESET|ETIMEDOUT|fetch failed/i.test(raw);
  if (is5xx) {
    return {
      retryable: true,
      status: 503,
      friendlyMessage:
        'Temporary connection issue while reading the estimate. Please try again in a moment.',
    };
  }

  const isAuth =
    statusProp === 401 ||
    statusProp === 403 ||
    /PERMISSION_DENIED|API_KEY_INVALID|API key not valid/i.test(raw);
  if (isAuth) {
    return {
      retryable: false,
      status: 502,
      friendlyMessage:
        'AI extraction API key is missing or invalid. Please check GEMINI_API_KEY in Settings > Secrets.',
    };
  }

  return {
    retryable: false,
    status: 500,
    friendlyMessage:
      'Could not automatically read this estimate. Try a clearer screenshot/PDF, paste labeled text, or enter details manually.',
  };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new ApiHttpError(
      502,
      'AI extraction is not configured on the server. Check GEMINI_API_KEY in Settings > Secrets.'
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

async function parseServiceTitanEstimate(params: {
  source: ParsedEstimateDraft['source'];
  rawText?: string;
  serviceTitanUrl?: string;
  fileBase64?: string;
  fileMimeType?: string;
}): Promise<ParsedEstimateDraft> {
  const ai = getGeminiClient();
  const safeUrl = sanitizeHttpsUrl(params.serviceTitanUrl);
  const urlEstimateNum = extractEstimateNumberFromUrl(safeUrl);
  const cleanedBody = stripHtmlToPlainText(params.rawText || '').slice(0, 35000);

  const systemInstruction = `You are an HVAC dispatch intake parser for a residential and light commercial heating, ductwork, and plumbing/gas company.
Extract sold-estimate job details from whichever input the dispatcher provides:
1. A conversational Q&A summary or bullet list gathered by Gemini from Podium, OR
2. Raw copied text from a Podium estimate screen (Ctrl+A / Ctrl+C), OR
3. A clipboard screenshot of a Podium sold estimate, OR
4. A Podium Estimate PDF.

Return strictly valid JSON matching the schema.

Rules:
- customerName: Customer or account full name. Never invent a name if absent.
- customerPhone: Customer phone number if present, otherwise empty string.
- address: Full job site street address including city, state, and ZIP if present (prioritize Service Location / Job Address over Billing Address if both appear). Return empty string if not present; NEVER invent an address.
- saleAmount: Total sold/accepted dollar amount as a plain number (e.g. 14250.50). Prefer the final Total / Grand Total / Accepted Amount over individual line-item subtotals. Return 0 if unknown.
- acceptedEquipment: A clean, concise list of the exact HVAC equipment, model numbers, tonnage/BTU ratings, furnaces, boilers, coils, air handlers, water heaters, thermostats, ductwork, or gas piping items accepted on this sold estimate (separated by "; " or ", ", max 500 chars). Exclude declined/unselected options if the text shows multiple options. If only an estimate title is present, summarize the accepted equipment from it.
- soldBy: Salesperson, comfort advisor, estimator, or technician who sold the estimate. If the name matches one of the shop reps ("Jason", "Office", "Matt", "Chris", "Paul", "Dave"), return that exact short name; otherwise return the name as written or empty string if absent.
- estimateNumber: Podium estimate # (digits/code without leading #). Empty string if absent.
- soldDate: Sold/accepted date in YYYY-MM-DD format if present, else empty string.
- depositDate: Date deposit was paid in YYYY-MM-DD format ONLY if explicitly stated, else empty string.
- depositAmount: Deposit payment dollar amount as a plain number ONLY if explicitly stated, else 0.
- isFinanced: true ONLY if the estimate explicitly states the customer financed the purchase (e.g., GreenSky, GoodLeap, Synchrony, Service Finance, financed), otherwise false.
- electrical: "Yes", "No", "NA", or "?" ONLY if explicitly mentioned in the text, otherwise empty string "".
- gotUtilities: "Yes", "No", or "NA" ONLY if explicitly mentioned in the text, otherwise empty string "".
- estimateTitle: Short title of the sold estimate.
- suggestedJobType: Concise HVAC install job type name (max 80 chars).
- suggestedSkills: Map the accepted equipment and scope strictly to one or more of these 4 exact shop skills:
  1. "Gas furnace/boiler" (gas furnace, gas boiler, hydronic gas boiler, high-efficiency gas heat, oil-to-gas conversion, combi boiler)
  2. "Oil furnace/boiler" (oil furnace, oil boiler, oil tank, oil burner, oil-to-gas removal)
  3. "Ductwork" (ductwork, sheet metal, plenum, trunk line, supply/return runs, air handler ducts, zone dampers)
  4. "Plumbing/Gas" (gas piping, black iron gas line, CSST, water heater, hydronic piping, manifold, plumbing rough-in, condensate pump/piping)
  Always select at least 1 matching skill from the 4 exact strings above.
- suggestedDurationDays: Realistic install days as a number with up to 2 decimal places (e.g. 0.5 for a half-day water heater/thermostat/minor piping job, 1 for straightforward furnace swap, 1.5 or 2 for boiler/oil swap/ductwork retrofit, 3-4 for full system + ductwork or multi-zone boiler).
- suggestedCrewSize: Always return 2 by default (standard 2-tech install crew), unless the estimate explicitly specifies a different technician count.
- suggestedUrgency: "emergency" if customer has no heat/safety failure or marked emergency, "urgent" if asap/priority, "high" if large/time-sensitive, otherwise "standard".
- preferredTimingNotes: Customer notes about when they would like the install scheduled (e.g., preferred days of week, travel dates, availability windows), or empty string if not mentioned (max 500 chars).
- neededByDate: Deadline date in YYYY-MM-DD format ONLY if the estimate explicitly states when the install needs to be done by, else empty string "".
- hasMassSaveRebate: true ONLY if the estimate explicitly mentions a Mass Save rebate, otherwise false.
- massSaveRebateAmount: Mass Save rebate dollar amount as a plain number ONLY if explicitly stated, else 0.
- notes: Concise dispatcher notes covering site access, special install instructions, permits, removals/disposal, or customer requests (do not repeat the entire equipment list verbatim if already captured cleanly in acceptedEquipment).`;

  const promptParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (params.fileBase64 && params.fileMimeType) {
    promptParts.push({
      inlineData: {
        mimeType: params.fileMimeType,
        data: params.fileBase64,
      },
    });
  }

  const textContext = [
    safeUrl ? `Podium URL: ${safeUrl}` : '',
    cleanedBody ? `Pasted Notes / Podium Estimate Content:\n${cleanedBody}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  promptParts.push({
    text:
      textContext ||
      'Extract Customer Name, full job site street address, total sold dollar amount, exact accepted equipment/models, salesperson (Sold By), estimate #, sold date, and any deposit/financing details from the attached Podium estimate.',
  });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      customerName: { type: Type.STRING, description: 'Customer or account name' },
      customerPhone: { type: Type.STRING, description: 'Phone number if present, else empty string' },
      address: { type: Type.STRING, description: 'Full job site street address if present, else empty string' },
      estimateTitle: { type: Type.STRING, description: 'Podium estimate title or summary' },
      estimateNumber: { type: Type.STRING, description: 'Podium estimate number without #' },
      soldBy: { type: Type.STRING, description: 'Salesperson, comfort advisor, or tech who sold the estimate' },
      soldDate: { type: Type.STRING, description: 'Sold date in YYYY-MM-DD format if present' },
      saleAmount: { type: Type.NUMBER, description: 'Total sold estimate dollar amount' },
      acceptedEquipment: {
        type: Type.STRING,
        description: 'Concise list of exact accepted equipment, model numbers, and major scope items (max 500 chars)',
      },
      depositDate: { type: Type.STRING, description: 'Deposit date YYYY-MM-DD if explicitly stated, else empty string' },
      depositAmount: { type: Type.NUMBER, description: 'Deposit dollar amount if explicitly stated, else 0' },
      isFinanced: { type: Type.BOOLEAN, description: 'True only if explicitly financed' },
      electrical: { type: Type.STRING, description: 'Yes, No, NA, ?, or empty string' },
      gotUtilities: { type: Type.STRING, description: 'Yes, No, NA, or empty string' },
      suggestedJobType: { type: Type.STRING, description: 'Concise HVAC install job type name' },
      suggestedSkills: {
        type: Type.ARRAY,
        items: { type: Type.STRING },
        description: 'Matching skills from the 4 allowed company skills',
      },
      suggestedDurationDays: { type: Type.NUMBER, description: 'Estimated install days (0.05 to 14, up to 2 decimal places)' },
      suggestedCrewSize: { type: Type.INTEGER, description: 'Estimated crew size (1 to 8)' },
      suggestedUrgency: { type: Type.STRING, description: 'emergency, urgent, high, or standard' },
      preferredTimingNotes: {
        type: Type.STRING,
        description: 'Customer notes on when they would like the install scheduled, or empty string',
      },
      neededByDate: {
        type: Type.STRING,
        description: 'Deadline YYYY-MM-DD when the install needs to be done by, or empty string',
      },
      hasMassSaveRebate: {
        type: Type.BOOLEAN,
        description: 'True only if a Mass Save rebate is explicitly mentioned',
      },
      massSaveRebateAmount: {
        type: Type.NUMBER,
        description: 'Mass Save rebate dollar amount if explicitly stated, else 0',
      },
      notes: { type: Type.STRING, description: 'Concise dispatch notes from the estimate' },
    },
    required: [
      'customerName',
      'address',
      'estimateTitle',
      'estimateNumber',
      'soldBy',
      'soldDate',
      'saleAmount',
      'acceptedEquipment',
      'suggestedJobType',
      'suggestedSkills',
      'suggestedDurationDays',
      'suggestedCrewSize',
      'suggestedUrgency',
      'notes',
    ],
  };

  let response: GenerateContentResponse | null = null;
  let lastClassified: ReturnType<typeof classifyGeminiError> | null = null;

  for (const candidate of EXTRACTION_MODELS) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: candidate.model,
          contents: { parts: promptParts },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
          },
        });
        break;
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        console.warn(
          `Gemini extraction failed on ${candidate.model} (attempt ${attempt}/${maxAttempts}, status ${classified.status}):`,
          err instanceof Error ? err.message : err
        );

        // Only stop immediately for API key configuration / auth failures
        if (classified.status === 502) {
          throw new ApiHttpError(classified.status, classified.friendlyMessage);
        }

        // Non-retryable model error (e.g. 404/400 on this model) -> jump directly to next model
        if (!classified.retryable) {
          break;
        }

        if (attempt < maxAttempts) {
          const backoffMs = 800 * attempt + Math.floor(Math.random() * 250);
          await sleep(backoffMs);
        }
      }
    }

    if (response) break;
  }

  if (!response) {
    throw new ApiHttpError(
      lastClassified?.status || 503,
      lastClassified?.friendlyMessage ||
        'AI extraction is temporarily unavailable due to high demand. Please retry in a few seconds.'
    );
  }

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('Could not read details from the estimate. Please try again.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Could not read structured estimate fields from the response.');
  }

  const suggestedSkills: string[] = [];

  const rawUrgency = String(parsed.suggestedUrgency || 'standard').toLowerCase();
  const suggestedUrgency = (
    ALLOWED_URGENCIES.includes(rawUrgency as (typeof ALLOWED_URGENCIES)[number])
      ? rawUrgency
      : 'standard'
  ) as ParsedEstimateDraft['suggestedUrgency'];

  const estimateNumRaw = String(parsed.estimateNumber || '')
    .replace(/^#+/, '')
    .trim()
    .slice(0, 40);
  const estimateNumber = estimateNumRaw || urlEstimateNum;

  const rawAmount = Number(parsed.saleAmount);
  const saleAmount =
    Number.isFinite(rawAmount) && rawAmount >= 0
      ? Math.min(10000000, Math.round(rawAmount * 100) / 100)
      : 0;

  const rawDepositAmount = Number(parsed.depositAmount);
  const depositAmount =
    Number.isFinite(rawDepositAmount) && rawDepositAmount >= 0
      ? Math.min(10000000, Math.round(rawDepositAmount * 100) / 100)
      : 0;

  const rawElectrical = String(parsed.electrical || '').trim();
  const electrical = (
    ALLOWED_ELECTRICAL.includes(rawElectrical as (typeof ALLOWED_ELECTRICAL)[number])
      ? rawElectrical
      : ''
  ) as ParsedEstimateDraft['electrical'];

  const rawUtilities = String(parsed.gotUtilities || '').trim();
  const gotUtilities = (
    ALLOWED_UTILITIES.includes(rawUtilities as (typeof ALLOWED_UTILITIES)[number])
      ? rawUtilities
      : ''
  ) as ParsedEstimateDraft['gotUtilities'];

  const estimateTitle = String(parsed.estimateTitle || '').trim().slice(0, 120);
  const acceptedEquipment = String(parsed.acceptedEquipment || '').trim().slice(0, 500);
  const suggestedJobType = '';

  const rawRebateAmount = Number(parsed.massSaveRebateAmount);
  const massSaveRebateAmount =
    Number.isFinite(rawRebateAmount) && rawRebateAmount > 0
      ? Math.min(10000000, Math.round(rawRebateAmount * 100) / 100)
      : 0;
  const hasMassSaveRebate = Boolean(parsed.hasMassSaveRebate) || massSaveRebateAmount > 0;

  return {
    id: `st_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    source: params.source,
    receivedAt: new Date().toISOString(),
    customerName: String(parsed.customerName || '').trim().slice(0, 100),
    customerPhone: String(parsed.customerPhone || '').trim().slice(0, 30),
    address: String(parsed.address || '').trim().slice(0, 240),
    estimateTitle,
    estimateNumber,
    soldBy: normalizeSoldBy(String(parsed.soldBy || '')),
    soldDate: normalizeDateString(String(parsed.soldDate || '')),
    saleAmount,
    acceptedEquipment,
    serviceTitanUrl: safeUrl,
    depositDate: normalizeDateString(String(parsed.depositDate || '')),
    depositAmount,
    isFinanced: Boolean(parsed.isFinanced),
    electrical,
    gotUtilities,
    suggestedJobType,
    suggestedSkills,
    suggestedDurationDays: 0,
    suggestedCrewSize: Math.max(1, Math.min(8, Math.round(Number(parsed.suggestedCrewSize) || 2))),
    suggestedUrgency,
    notes: String(parsed.notes || '').trim().slice(0, 1000),
    preferredTimingNotes: String(parsed.preferredTimingNotes || '').trim().slice(0, 500),
    neededByDate: normalizeDateString(String(parsed.neededByDate || '')),
    hasMassSaveRebate,
    massSaveRebateAmount,
  };
}

async function parseServiceTitanLead(params: {
  source: ParsedSalesLeadDraft['source'];
  rawText?: string;
  estimatePageUrl?: string;
  fileBase64?: string;
  fileMimeType?: string;
}): Promise<ParsedSalesLeadDraft> {
  const ai = getGeminiClient();
  const safePageUrl = sanitizeHttpsUrl(params.estimatePageUrl);
  const cleanedBody = stripHtmlToPlainText(params.rawText || '').slice(0, 35000);

  const systemInstruction = `You are an HVAC sales CRM intake parser for Monomoy Mechanical, a residential and light commercial HVAC company.
Extract sales lead details and ALL unsold / open estimates from whichever input the user provides:
1. A structured summary or bullet list gathered from Podium, OR
2. Raw copied text (possibly with inline [https://...] links extracted from Podium HTML), OR
3. A clipboard screenshot of a Podium customer, job, or estimates screen, OR
4. A Podium Estimate PDF.

Return strictly valid JSON matching the schema.

Rules:
- customerName: Customer or lead full name. Never invent a name if absent.
- createdDate: Date the lead or estimate was created in YYYY-MM-DD format if present, otherwise empty string "".
- address: Full street address including city, state, and ZIP if present (prefer Service Location over Billing Address). Empty string if absent; NEVER invent an address.
- customerPhone: Customer phone number if present, otherwise empty string "".
- estimatePageUrl: Main Podium URL for the customer/job estimates page (https://...) if provided or found in text, otherwise empty string "".
- salesRep: Salesperson, comfort advisor, or estimator name if present. If it matches one of the shop reps ("Jason", "Office", "Matt", "Chris", "Paul", "Dave"), return that exact short name; otherwise return as written or empty string "".
- notes: Concise sales follow-up notes, customer preferences, equipment interest, or objections if mentioned (max 2000 chars). Do not just dump raw UI chrome.
- estimates: Extract EVERY estimate / proposal option shown for this lead (up to 25 items). For each estimate:
  - title: Concise estimate name/title (e.g. "Option 1 - Carrier 96% Gas Furnace + AC", "Boiler Replacement", etc., max 160 chars). If no title is given, summarize the equipment or use "Estimate #<number>".
  - amount: Total dollar amount for that estimate as a plain number (e.g. 14250.50). Return 0 if unknown.
  - estimateNumber: Podium estimate # (digits/code without leading #) if shown, else empty string "".
  - serviceTitanUrl: Direct https:// Podium URL for that specific estimate if present in the input (for example inside [https://...]), else empty string "". NEVER invent a URL.
- hasMassSaveRebate: true if any estimate, line item, discount, or note mentions Mass Save / MassSave rebate, discount, or incentive, otherwise false.
- massSaveRebateAmount: ALWAYS return 0 if any estimate title or line mentions Mass Save (the dollar figure on an estimate line is the estimate total price, NOT the rebate amount). Never copy an estimate's total price into massSaveRebateAmount. Only return a positive dollar amount if a separate explicit Mass Save rebate/discount figure is stated independently of estimate prices; otherwise return 0.`;

  const promptParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (params.fileBase64 && params.fileMimeType) {
    promptParts.push({
      inlineData: {
        mimeType: params.fileMimeType,
        data: params.fileBase64,
      },
    });
  }

  const textContext = [
    safePageUrl ? `Podium Estimate Page URL: ${safePageUrl}` : '',
    cleanedBody ? `Pasted Lead / Podium Estimates Content:\n${cleanedBody}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  promptParts.push({
    text:
      textContext ||
      'Extract Customer Name, Created Date, Address, Phone Number, Estimate Page URL, Notes, and ALL estimates (each with Title, Amount, Estimate #, and Podium URL if visible) from the attached Podium lead/estimates view.',
  });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      customerName: { type: Type.STRING, description: 'Customer or lead full name' },
      createdDate: { type: Type.STRING, description: 'Created date in YYYY-MM-DD format if present, else empty string' },
      address: { type: Type.STRING, description: 'Full street address if present, else empty string' },
      customerPhone: { type: Type.STRING, description: 'Customer phone number if present, else empty string' },
      estimatePageUrl: { type: Type.STRING, description: 'Main Podium estimates page URL (https://...) if present, else empty string' },
      salesRep: { type: Type.STRING, description: 'Salesperson / estimator name if present, else empty string' },
      notes: { type: Type.STRING, description: 'Concise sales notes and follow-up context' },
      estimates: {
        type: Type.ARRAY,
        description: 'All estimates associated with this sales lead',
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING, description: 'Estimate title or option summary' },
            amount: { type: Type.NUMBER, description: 'Estimate total dollar amount as plain number' },
            estimateNumber: { type: Type.STRING, description: 'Estimate number without # if present' },
            serviceTitanUrl: { type: Type.STRING, description: 'Direct https:// Podium URL for this estimate if present, else empty string' },
          },
          required: ['title', 'amount', 'serviceTitanUrl'],
        },
      },
      hasMassSaveRebate: {
        type: Type.BOOLEAN,
        description: 'True if any Mass Save rebate, discount, or incentive is mentioned',
      },
      massSaveRebateAmount: {
        type: Type.NUMBER,
        description: 'Positive dollar amount of Mass Save discount/rebate if shown, else 0',
      },
    },
    required: [
      'customerName',
      'createdDate',
      'address',
      'customerPhone',
      'estimatePageUrl',
      'notes',
      'estimates',
    ],
  };

  let response: GenerateContentResponse | null = null;
  let lastClassified: ReturnType<typeof classifyGeminiError> | null = null;

  for (const candidate of EXTRACTION_MODELS) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: candidate.model,
          contents: { parts: promptParts },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
          },
        });
        break;
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        console.warn(
          `Gemini lead extraction failed on ${candidate.model} (attempt ${attempt}/${maxAttempts}, status ${classified.status}):`,
          err instanceof Error ? err.message : err
        );

        if (classified.status === 502) {
          throw new ApiHttpError(classified.status, classified.friendlyMessage);
        }
        if (!classified.retryable) {
          break;
        }
        if (attempt < maxAttempts) {
          const backoffMs = 800 * attempt + Math.floor(Math.random() * 250);
          await sleep(backoffMs);
        }
      }
    }
    if (response) break;
  }

  if (!response) {
    throw new ApiHttpError(
      lastClassified?.status || 503,
      lastClassified?.friendlyMessage ||
        'AI extraction is temporarily unavailable due to high demand. Please retry in a few seconds.'
    );
  }

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('Could not read lead details. Please try again.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Could not parse structured sales lead fields from the response.');
  }

  const rawEstimates = Array.isArray(parsed.estimates) ? parsed.estimates : [];
  const estimates: ParsedSalesLeadEstimate[] = [];
  for (let i = 0; i < rawEstimates.length && estimates.length < 25; i += 1) {
    const item = rawEstimates[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const title = String(obj.title || '').trim().slice(0, 160);
    const numAmount = Number(obj.amount);
    const amount =
      Number.isFinite(numAmount) && numAmount >= 0
        ? Math.min(10000000, Math.round(numAmount * 100) / 100)
        : 0;
    const stUrl = sanitizeHttpsUrl(typeof obj.serviceTitanUrl === 'string' ? obj.serviceTitanUrl : '');
    const estNum =
      String(obj.estimateNumber || '')
        .replace(/^#+/, '')
        .trim()
        .slice(0, 40) || extractEstimateNumberFromUrl(stUrl);

    if (!title && amount === 0 && !stUrl && !estNum) continue;

    const cleanEst: ParsedSalesLeadEstimate = {
      id: `est_${Date.now().toString(36)}_${i}_${crypto.randomBytes(2).toString('hex')}`,
      title: title || (estNum ? `Estimate #${estNum}` : `Estimate Option ${i + 1}`),
      amount,
      serviceTitanUrl: stUrl,
    };
    if (estNum) cleanEst.estimateNumber = estNum;
    estimates.push(cleanEst);
  }

  const extractedPageUrl = sanitizeHttpsUrl(
    typeof parsed.estimatePageUrl === 'string' ? parsed.estimatePageUrl : ''
  );
  const fallbackPageUrl = extractFallbackEstimatePageUrl(
    cleanedBody,
    estimates.map((e) => e.serviceTitanUrl)
  );

  const anyEstimateMentionsMassSave = estimates.some((e) =>
    /\bmass\s*-?\s*save\b/i.test(e.title)
  );
  const rawMsAmount = Number(parsed.massSaveRebateAmount);
  const matchesAnyEstimatePrice =
    Number.isFinite(rawMsAmount) &&
    rawMsAmount > 0 &&
    estimates.some((e) => e.amount > 0 && Math.abs(e.amount - rawMsAmount) < 0.01);
  const massSaveRebateAmount =
    anyEstimateMentionsMassSave || matchesAnyEstimatePrice
      ? 0
      : Number.isFinite(rawMsAmount) && rawMsAmount > 0
        ? Math.min(1000000, Math.round(rawMsAmount * 100) / 100)
        : 0;
  const combinedHaystack = [
    cleanedBody,
    String(parsed.notes || ''),
    ...estimates.map((e) => e.title),
  ].join(' ');
  const hasMassSaveRebate =
    anyEstimateMentionsMassSave ||
    Boolean(parsed.hasMassSaveRebate) ||
    massSaveRebateAmount > 0 ||
    /\bmass\s*-?\s*save\b/i.test(combinedHaystack);

  return {
    id: `lead_draft_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    source: params.source,
    receivedAt: new Date().toISOString(),
    customerName: String(parsed.customerName || '').trim().slice(0, 100),
    createdDate: normalizeDateString(String(parsed.createdDate || '')),
    notes: String(parsed.notes || '').trim().slice(0, 2000),
    address: String(parsed.address || '').trim().slice(0, 240),
    customerPhone: String(parsed.customerPhone || '').trim().slice(0, 30),
    estimatePageUrl: safePageUrl || extractedPageUrl || fallbackPageUrl,
    salesRep: normalizeSoldBy(String(parsed.salesRep || '')),
    estimates,
    hasMassSaveRebate,
    massSaveRebateAmount: hasMassSaveRebate ? massSaveRebateAmount : 0,
  };
}

interface ParsedPlumbingLeadDraft {
  id: string;
  source: 'paste' | 'screenshot' | 'file';
  receivedAt: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  address: string;
  serviceTitanUrl: string;
  jobSummary: string;
  createdDate: string;
  neededByDate: string;
  notes: string;
}

async function parseServiceTitanPlumbing(params: {
  source: ParsedPlumbingLeadDraft['source'];
  rawText?: string;
  serviceTitanUrl?: string;
  fileBase64?: string;
  fileMimeType?: string;
}): Promise<ParsedPlumbingLeadDraft> {
  const ai = getGeminiClient();
  const safePageUrl = sanitizeHttpsUrl(params.serviceTitanUrl);
  const cleanedBody = stripHtmlToPlainText(params.rawText || '').slice(0, 35000);

  const systemInstruction = `You are a plumbing intake parser for Monomoy Mechanical, a Cape Cod HVAC and plumbing company.
Extract plumbing customer and job request details from whichever input the user provides:
1. A structured summary or bullet list gathered from Podium, OR
2. Raw copied text from a Podium customer or job page (possibly with inline [https://...] links extracted from HTML), OR
3. A clipboard screenshot of a Podium customer or job screen, OR
4. A Podium PDF.

Return strictly valid JSON matching the schema.

Rules:
- customerName: Customer full name. Never invent a name if absent.
- customerEmail: Customer email address if present, otherwise empty string "".
- customerPhone: Customer telephone number if present, otherwise empty string "".
- address: Full street address including city/town, state, and ZIP if present (prefer Service Location over Billing Address). Empty string if absent; NEVER invent an address.
- serviceTitanUrl: Direct https:// Podium URL for the customer's page (e.g. /Customer/..., /Location/..., or /Job/...) if provided or found in text (for example inside [https://...]), else empty string "". NEVER invent a URL.
- jobSummary: Clear, concise summary of the plumbing work requested or reported issue (max 2000 chars). Do not dump raw browser UI chrome or navigation menus.
- createdDate: Date the job/request was created in YYYY-MM-DD format if explicitly shown, otherwise empty string "".
- neededByDate: Target date the customer needs the plumbing job done by in YYYY-MM-DD format if explicitly mentioned, otherwise empty string "".
- notes: Any additional scheduling preferences, access instructions, or extra notes separate from the job summary (max 2000 chars), or empty string "" if none.`;

  const promptParts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];

  if (params.fileBase64 && params.fileMimeType) {
    promptParts.push({
      inlineData: {
        mimeType: params.fileMimeType,
        data: params.fileBase64,
      },
    });
  }

  const textContext = [
    safePageUrl ? `Podium Customer Page URL: ${safePageUrl}` : '',
    cleanedBody ? `Pasted Podium Plumbing Info:\n${cleanedBody}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  promptParts.push({
    text:
      textContext ||
      'Extract Customer Name, Email, Address, Telephone Number, Podium Page Link, Job Summary, Needed By Date, Created Date, and Notes from the attached Podium plumbing screen or document.',
  });

  const responseSchema = {
    type: Type.OBJECT,
    properties: {
      customerName: { type: Type.STRING, description: 'Customer full name' },
      customerEmail: { type: Type.STRING, description: 'Customer email address if present, else empty string' },
      customerPhone: { type: Type.STRING, description: 'Customer telephone number if present, else empty string' },
      address: { type: Type.STRING, description: 'Full service street address including town/city, state, and ZIP if present' },
      serviceTitanUrl: { type: Type.STRING, description: 'Podium customer/job page URL (https://...) if present, else empty string' },
      jobSummary: { type: Type.STRING, description: 'Summary of the plumbing job or issue requested' },
      createdDate: { type: Type.STRING, description: 'Date added/created in YYYY-MM-DD format if shown, else empty string' },
      neededByDate: { type: Type.STRING, description: 'Date the customer needs the job by in YYYY-MM-DD format if mentioned, else empty string' },
      notes: { type: Type.STRING, description: 'Additional notes or preferences, else empty string' },
    },
    required: [
      'customerName',
      'customerEmail',
      'customerPhone',
      'address',
      'serviceTitanUrl',
      'jobSummary',
      'createdDate',
      'neededByDate',
      'notes',
    ],
  };

  let response: GenerateContentResponse | null = null;
  let lastClassified: ReturnType<typeof classifyGeminiError> | null = null;

  for (const candidate of EXTRACTION_MODELS) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await ai.models.generateContent({
          model: candidate.model,
          contents: { parts: promptParts },
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema,
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
          },
        });
        break;
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        console.warn(
          `Gemini plumbing extraction failed on ${candidate.model} (attempt ${attempt}/${maxAttempts}, status ${classified.status}):`,
          err instanceof Error ? err.message : err
        );

        if (classified.status === 502) {
          throw new ApiHttpError(classified.status, classified.friendlyMessage);
        }
        if (!classified.retryable) {
          break;
        }
        if (attempt < maxAttempts) {
          const backoffMs = 800 * attempt + Math.floor(Math.random() * 250);
          await sleep(backoffMs);
        }
      }
    }
    if (response) break;
  }

  if (!response) {
    throw new ApiHttpError(
      lastClassified?.status || 503,
      lastClassified?.friendlyMessage ||
        'AI extraction is temporarily unavailable due to high demand. Please retry in a few seconds.'
    );
  }

  const rawJson = (response.text ?? '').trim();
  if (!rawJson) {
    throw new Error('Could not read plumbing details. Please try again.');
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    throw new Error('Could not parse structured plumbing fields from the response.');
  }

  const extractedPageUrl = sanitizeHttpsUrl(
    typeof parsed.serviceTitanUrl === 'string' ? parsed.serviceTitanUrl : ''
  );
  const fallbackPageUrl = extractFallbackEstimatePageUrl(cleanedBody, []);

  return {
    id: `plumb_draft_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
    source: params.source,
    receivedAt: new Date().toISOString(),
    customerName: String(parsed.customerName || '').trim().slice(0, 100),
    customerEmail: String(parsed.customerEmail || '').trim().slice(0, 160),
    customerPhone: String(parsed.customerPhone || '').trim().slice(0, 30),
    address: String(parsed.address || '').trim().slice(0, 240),
    serviceTitanUrl: safePageUrl || extractedPageUrl || fallbackPageUrl,
    jobSummary: String(parsed.jobSummary || '').trim().slice(0, 2000),
    createdDate: normalizeDateString(String(parsed.createdDate || '')),
    neededByDate: normalizeDateString(String(parsed.neededByDate || '')),
    notes: String(parsed.notes || '').trim().slice(0, 2000),
  };
}

// ---------------------------------------------------------------------------
// Server-Side Multi-Turn Gemini Dispatch Assistant Chat
// ---------------------------------------------------------------------------
interface IncomingChatMessage {
  role: 'user' | 'model';
  text: string;
}

async function runDispatchChatTurn(params: {
  mode: 'balanced' | 'fast';
  messages: IncomingChatMessage[];
  dispatchContext?: unknown;
}): Promise<{ reply: string; modelUsed: string }> {
  const ai = getGeminiClient();

  const sanitizedMessages = params.messages
    .filter(
      (m): m is IncomingChatMessage =>
        Boolean(m) &&
        (m.role === 'user' || m.role === 'model') &&
        typeof m.text === 'string' &&
        m.text.trim().length > 0
    )
    .slice(-24)
    .map((m) => ({
      role: m.role,
      text: m.text.trim().slice(0, 4000),
    }));

  if (sanitizedMessages.length === 0) {
    throw new ApiHttpError(400, 'Please enter a message before sending.');
  }

  const latest = sanitizedMessages[sanitizedMessages.length - 1];
  if (latest.role !== 'user') {
    throw new ApiHttpError(400, 'The latest chat turn must be a user message.');
  }

  const history = sanitizedMessages.slice(0, -1).map((m) => ({
    role: m.role,
    parts: [{ text: m.text }],
  }));

  let contextSummary = '';
  if (params.dispatchContext && typeof params.dispatchContext === 'object') {
    try {
      contextSummary = JSON.stringify(params.dispatchContext).slice(0, 28000);
    } catch {
      contextSummary = '';
    }
  }

  const systemInstruction = `You are the Senior HVAC Dispatch Assistant for Monomoy Mechanical, a residential and light commercial HVAC installation company on Cape Cod, Massachusetts.

Your role:
- Help the dispatcher schedule multi-day and half-day HVAC installs across their 13 field technicians (lead installers, install helpers, and emergency install techs).
- Always ground your answers strictly in the live Dispatch Workspace Snapshot provided below. Never invent customers, dates, dollar amounts, or technician names that are not in the snapshot.
- Pay special attention to:
  1. "neededByDate" (when an install needs to be done by) and flag any tight or overdue deadlines first.
  2. "preferredTimingNotes" (customer preferences on when they want the install scheduled).
  3. Unassigned scheduled jobs (jobs that have a startDate but no technicians assigned yet).
  4. Standard crew sizing (default 2 techs per install unless specified otherwise; install helpers pair with a lead or emergency installer) and matching required skills ("Gas furnace/boiler", "Oil furnace/boiler", "Ductwork", "Plumbing/Gas").
  5. Deposit readiness (deposited or financed jobs belong in the Ready-to-Schedule queue; jobs without deposits remain in Sold Estimates until deposit/financing is confirmed).
- Also help draft concise, courteous, ready-to-send SMS or email messages to Cape Cod homeowners when asked.
- Keep responses concise, operational, and easy to scan with short bullet points and bold customer/tech names.

${contextSummary ? `LIVE DISPATCH WORKSPACE SNAPSHOT (JSON):\n${contextSummary}` : 'No workspace snapshot was provided.'}`;

  const modelOrder: Array<{ model: string; thinkingLevel?: ThinkingLevel }> =
    params.mode === 'fast'
      ? [
          { model: 'gemini-3.1-flash-lite' },
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
        ]
      : [
          { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW },
          { model: 'gemini-3.1-flash-lite' },
        ];

  let lastClassified: ReturnType<typeof classifyGeminiError> | null = null;

  for (const candidate of modelOrder) {
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const chat = ai.chats.create({
          model: candidate.model,
          history,
          config: {
            systemInstruction,
            ...(candidate.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: candidate.thinkingLevel } }
              : {}),
          },
        });

        const response = await chat.sendMessage({ message: latest.text });
        const replyText = (response.text ?? '').trim();
        if (!replyText) {
          throw new Error('Empty response returned by assistant.');
        }
        return { reply: replyText, modelUsed: candidate.model };
      } catch (err) {
        const classified = classifyGeminiError(err);
        lastClassified = classified;
        console.warn(
          `Gemini chat failed on ${candidate.model} (attempt ${attempt}/${maxAttempts}, status ${classified.status}):`,
          err instanceof Error ? err.message : err
        );

        if (classified.status === 502) {
          throw new ApiHttpError(
            502,
            'AI assistant API key is missing or invalid. Please check GEMINI_API_KEY in Settings > Secrets.'
          );
        }

        if (!classified.retryable) {
          break;
        }

        if (attempt < maxAttempts) {
          await sleep(700 * attempt + Math.floor(Math.random() * 200));
        }
      }
    }
  }

  throw new ApiHttpError(
    lastClassified?.status || 503,
    lastClassified?.status === 503
      ? 'The dispatch assistant is temporarily experiencing high demand. Please retry in a few seconds.'
      : lastClassified?.friendlyMessage ||
          'The dispatch assistant could not complete your request right now. Please try again.'
  );
}

// ---------------------------------------------------------------------------
// Express App & API Routes
// ---------------------------------------------------------------------------
async function startServer() {
  openStore();
  try {
    const { promoteDueJasonFutureLeads } = await import('./server/jasonFutureCrm.ts');
    promoteDueJasonFutureLeads();
  } catch (err) {
    console.warn('Jason Future CRM promotion skipped:', err instanceof Error ? err.message : err);
  }
  try {
    const repaired = repairPlaceholderPodiumLeadNames();
    if (repaired > 0) {
      console.log(`Repaired ${repaired} Podium lead name${repaired === 1 ? '' : 's'} from contact.updated notes.`);
    }
  } catch (err) {
    console.warn('Podium placeholder name repair skipped:', err instanceof Error ? err.message : err);
  }
  const app = express();
  const httpServer = http.createServer(app);
  app.use(
    express.json({
      limit: '20mb',
      verify: (req, _res, buf) => {
        (req as PodiumRequest).rawBody = Buffer.from(buf);
      },
    })
  );
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'DENY');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, storage: 'sqlite' });
  });

  app.use('/api', (req, res, next) => {
    if (
      req.path === '/health' ||
      isPublicPodiumPath(req.path) ||
      isPublicMicrosoftPath(req.path) ||
      isPublicEstimatePath(req.path) ||
      isPublicThirdPartyLeadImportPath(req.path) ||
      isPublicScorpionCommsPath(req.path)
    ) {
      next();
      return;
    }
    void requireAppIdentity(req, res, next);
  });
  registerWorkspaceRoutes(app);
  registerSalesCrmAdminRoutes(app);
  registerPodiumRoutes(app);
  registerPlumbingPodiumAutofillRoutes(app);
  registerJasonScheduleRoutes(app);
  registerMicrosoftRoutes(app);
  registerAngiLeadRoutes(app);
  registerScorpionCommsRoutes(app);
  registerEstimateRoutes(app);

  // Parse pasted Gemini notes, Podium screen copy, clipboard screenshot, or Estimate PDF (Authenticated)
  app.post(['/api/servicetitan/parse', '/api/podium/parse'], requireAppIdentity, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        rawText?: unknown;
        emailText?: unknown;
        serviceTitanUrl?: unknown;
        fileBase64?: unknown;
        fileMimeType?: unknown;
        source?: unknown;
      };

      const rawText =
        typeof body.rawText === 'string'
          ? body.rawText
          : typeof body.emailText === 'string'
            ? body.emailText
            : '';
      const serviceTitanUrl = typeof body.serviceTitanUrl === 'string' ? body.serviceTitanUrl : '';
      const fileBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64 : '';
      const fileMimeType = typeof body.fileMimeType === 'string' ? body.fileMimeType : '';

      if (!rawText.trim() && !fileBase64.trim()) {
        res.status(400).json({
          error: 'Paste notes from Gemini or Podium, paste a screenshot, or drop an Estimate PDF first.',
        });
        return;
      }

      if (fileBase64) {
        if (!ALLOWED_MIME_TYPES.has(fileMimeType)) {
          res.status(400).json({
            error: 'Unsupported file type. Use a Podium Estimate PDF or PNG/JPG/WEBP screenshot.',
          });
          return;
        }
        if (fileBase64.length > 8_500_000) {
          res.status(413).json({ error: 'Uploaded file is too large (6 MB max).' });
          return;
        }
      }

      const source: ParsedEstimateDraft['source'] =
        body.source === 'screenshot'
          ? 'screenshot'
          : body.source === 'file'
            ? 'file'
            : 'paste';

      const draft = await parseServiceTitanEstimate({
        source,
        rawText,
        serviceTitanUrl,
        fileBase64: fileBase64 || undefined,
        fileMimeType: fileMimeType || undefined,
      });

      res.json({ draft });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      console.error('Parse Podium error:', err instanceof Error ? err.message : err);
      res.status(classified.status).json({ error: classified.friendlyMessage });
    }
  });

  // Parse Sales Lead & Unsold Estimates from Podium text, screenshot, or PDF (Authenticated)
  app.post(['/api/servicetitan/parse-lead', '/api/podium/parse-lead'], requireAppIdentity, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        rawText?: unknown;
        estimatePageUrl?: unknown;
        fileBase64?: unknown;
        fileMimeType?: unknown;
        source?: unknown;
      };

      const rawText = typeof body.rawText === 'string' ? body.rawText : '';
      const estimatePageUrl =
        typeof body.estimatePageUrl === 'string' ? body.estimatePageUrl : '';
      const fileBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64 : '';
      const fileMimeType = typeof body.fileMimeType === 'string' ? body.fileMimeType : '';

      if (isPodiumLeadIntakePaused()) {
        res.status(409).json({ error: 'Podium lead import is paused.' });
        return;
      }

      if (!rawText.trim() && !fileBase64.trim()) {
        res.status(400).json({
          error: 'Paste lead details from Podium, paste a screenshot, or drop a PDF/image first.',
        });
        return;
      }

      if (fileBase64) {
        if (!ALLOWED_MIME_TYPES.has(fileMimeType)) {
          res.status(400).json({
            error: 'Unsupported file type. Use a PDF or PNG/JPG/WEBP screenshot.',
          });
          return;
        }
        if (fileBase64.length > 8_500_000) {
          res.status(413).json({ error: 'Uploaded file is too large (6 MB max).' });
          return;
        }
      }

      const source: ParsedSalesLeadDraft['source'] =
        body.source === 'screenshot'
          ? 'screenshot'
          : body.source === 'file'
            ? 'file'
            : 'paste';

      const draft = await parseServiceTitanLead({
        source,
        rawText,
        estimatePageUrl,
        fileBase64: fileBase64 || undefined,
        fileMimeType: fileMimeType || undefined,
      });

      res.json({ draft });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      console.error('Parse Podium lead error:', err instanceof Error ? err.message : err);
      res.status(classified.status).json({ error: classified.friendlyMessage });
    }
  });

  // Parse Plumbing Customer & Job Info from Podium text, screenshot, or PDF (Authenticated)
  app.post(['/api/servicetitan/parse-plumbing', '/api/podium/parse-plumbing'], requireAppIdentity, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        rawText?: unknown;
        serviceTitanUrl?: unknown;
        fileBase64?: unknown;
        fileMimeType?: unknown;
        source?: unknown;
      };

      const rawText = typeof body.rawText === 'string' ? body.rawText : '';
      const serviceTitanUrl =
        typeof body.serviceTitanUrl === 'string' ? body.serviceTitanUrl : '';
      const fileBase64 = typeof body.fileBase64 === 'string' ? body.fileBase64 : '';
      const fileMimeType = typeof body.fileMimeType === 'string' ? body.fileMimeType : '';

      if (!rawText.trim() && !fileBase64.trim()) {
        res.status(400).json({
          error: 'Paste plumbing details from Podium, paste a screenshot, or drop a PDF/image first.',
        });
        return;
      }

      if (fileBase64) {
        if (!ALLOWED_MIME_TYPES.has(fileMimeType)) {
          res.status(400).json({
            error: 'Unsupported file type. Use a PDF or PNG/JPG/WEBP screenshot.',
          });
          return;
        }
        if (fileBase64.length > 8_500_000) {
          res.status(413).json({ error: 'Uploaded file is too large (6 MB max).' });
          return;
        }
      }

      const source: ParsedPlumbingLeadDraft['source'] =
        body.source === 'screenshot'
          ? 'screenshot'
          : body.source === 'file'
            ? 'file'
            : 'paste';

      const draft = await parseServiceTitanPlumbing({
        source,
        rawText,
        serviceTitanUrl,
        fileBase64: fileBase64 || undefined,
        fileMimeType: fileMimeType || undefined,
      });

      res.json({ draft });
    } catch (err) {
      if (err instanceof ApiHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      console.error('Parse Podium plumbing error:', err instanceof Error ? err.message : err);
      res.status(classified.status).json({ error: classified.friendlyMessage });
    }
  });

  // Multi-turn Dispatch Assistant Chat (Authenticated)
  app.post('/api/chat', requireAppIdentity, async (req, res) => {
    try {
      const body = (req.body || {}) as {
        mode?: unknown;
        messages?: unknown;
        dispatchContext?: unknown;
      };

      const mode: 'balanced' | 'fast' = body.mode === 'fast' ? 'fast' : 'balanced';
      const messages = Array.isArray(body.messages)
        ? (body.messages as IncomingChatMessage[])
        : [];

      const result = await runDispatchChatTurn({
        mode,
        messages,
        dispatchContext: body.dispatchContext,
      });

      res.json(result);
    } catch (err) {
      if (err instanceof ApiHttpError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      const classified = classifyGeminiError(err);
      console.error('Dispatch chat error:', err instanceof Error ? err.message : err);
      res.status(classified.status).json({ error: classified.friendlyMessage });
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Vite dev middleware or production static assets
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    const sendDistFile = (
      res: express.Response,
      relativePath: string,
      contentType: string,
      extraHeaders?: Record<string, string>
    ) => {
      const filePath = path.join(distDir, relativePath);
      res.setHeader('Content-Type', contentType);
      if (extraHeaders) {
        for (const [header, value] of Object.entries(extraHeaders)) {
          res.setHeader(header, value);
        }
      }
      res.sendFile(filePath, (err) => {
        if (err && !res.headersSent) {
          res.status(404).end();
        }
      });
    };

    app.get(['/manifest.webmanifest', '/manifest.json'], (_req, res) => {
      sendDistFile(res, 'manifest.webmanifest', 'application/manifest+json; charset=utf-8', {
        'Cache-Control': 'no-cache',
      });
    });
    app.get('/sw.js', (_req, res) => {
      sendDistFile(res, 'sw.js', 'application/javascript; charset=utf-8', {
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': '/',
      });
    });
    app.get('/favicon.ico', (_req, res) => {
      sendDistFile(res, 'favicon.ico', 'image/x-icon', {
        'Cache-Control': 'public, max-age=86400',
      });
    });
    app.get('/icons/:fileName', (req, res) => {
      const fileName = path.basename(req.params.fileName);
      if (!/^[A-Za-z0-9._-]+\.png$/.test(fileName)) {
        res.status(404).end();
        return;
      }
      sendDistFile(res, path.join('icons', fileName), 'image/png', {
        'Cache-Control': 'public, max-age=86400',
      });
    });

    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.webmanifest') || filePath.endsWith('manifest.json')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
          }
          if (filePath.endsWith(`${path.sep}sw.js`) || filePath.endsWith('/sw.js')) {
            res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
            res.setHeader('Service-Worker-Allowed', '/');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      if (
        req.path === '/sw.js' ||
        req.path === '/manifest.webmanifest' ||
        req.path === '/manifest.json' ||
        req.path === '/favicon.ico' ||
        req.path.startsWith('/icons/')
      ) {
        res.status(404).end();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Monomoy Mechanical server listening on http://0.0.0.0:${PORT}`);
    startAngiLeadPoller();
    startJasonSchedulePoller();
  });
}

void startServer();
