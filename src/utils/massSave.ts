import { InstallJob, SalesLead } from '../types/hvac';

const MASS_SAVE_REGEX = /mass\s*save/i;

export function jobHasMassSaveDiscount(job: InstallJob): boolean {
  if (job.hasMassSaveRebate === true) return true;
  if (typeof job.massSaveRebateAmount === 'number' && job.massSaveRebateAmount > 0) return true;
  return false;
}

export function leadHasMassSaveDiscount(lead: SalesLead): boolean {
  if (lead.hasMassSaveRebate === true) return true;
  if (typeof lead.massSaveRebateAmount === 'number' && lead.massSaveRebateAmount > 0) return true;
  if (lead.hasMassSaveRebate === false) return false;
  if (MASS_SAVE_REGEX.test(lead.notes || '')) return true;
  return lead.estimates.some((e) => MASS_SAVE_REGEX.test(e.title || ''));
}

export function extractMassSaveAmountFromText(text: string): {
  hasMassSave: boolean;
  amount: number;
} {
  if (!MASS_SAVE_REGEX.test(text)) {
    return { hasMassSave: false, amount: 0 };
  }
  const nearbyMatch =
    text.match(/mass\s*save[^\n$]{0,50}\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i) ||
    text.match(/\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)[^\n]{0,40}mass\s*save/i);
  if (nearbyMatch) {
    const num = Number(nearbyMatch[1].replace(/,/g, ''));
    if (Number.isFinite(num) && num > 0) {
      return {
        hasMassSave: true,
        amount: Math.min(10000000, Math.round(num * 100) / 100),
      };
    }
  }
  return { hasMassSave: true, amount: 0 };
}
