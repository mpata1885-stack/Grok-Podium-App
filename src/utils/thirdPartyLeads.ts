import type { SalesLead } from '../types/hvac';

export const THIRD_PARTY_BOARD = 'third_party';
export const SALES_CRM_BOARD = 'sales_crm';

export function isAngiLead(lead: Pick<SalesLead, 'source' | 'angiJobNumber'>): boolean {
  return String(lead.source || '').toLowerCase() === 'angi' || Boolean(lead.angiJobNumber);
}

export function isScorpionLead(lead: Pick<SalesLead, 'source' | 'scorpionDedupeKey'>): boolean {
  return String(lead.source || '').toLowerCase() === 'scorpion' || Boolean(lead.scorpionDedupeKey);
}

export function isThirdPartyLead(
  lead: Pick<SalesLead, 'source' | 'angiJobNumber' | 'scorpionDedupeKey' | 'crmBoard'>
): boolean {
  if (lead.crmBoard === SALES_CRM_BOARD) return false;
  if (lead.crmBoard === THIRD_PARTY_BOARD) return true;
  return isAngiLead(lead) || isScorpionLead(lead);
}

export function isJasonFutureLead(lead: Pick<SalesLead, 'jasonFuture'>): boolean {
  return lead.jasonFuture === true;
}

export function isSalesCrmLead(
  lead: Pick<SalesLead, 'source' | 'angiJobNumber' | 'scorpionDedupeKey' | 'crmBoard'>
): boolean {
  return !isThirdPartyLead(lead);
}

export function thirdPartySourceLabel(
  lead: Pick<SalesLead, 'source' | 'angiJobNumber' | 'scorpionDedupeKey' | 'scorpionLeadType'>
): string {
  if (isScorpionLead(lead)) {
    return lead.scorpionLeadType ? `Scorpion · ${lead.scorpionLeadType}` : 'Scorpion';
  }
  if (isAngiLead(lead)) return 'Angi';
  return lead.source || '3rd Party';
}

export function countOpenThirdPartyLeads(leads: SalesLead[]): number {
  return leads.filter(
    (lead) => isThirdPartyLead(lead) && (lead.status === 'open' || lead.status === 'follow_up')
  ).length;
}

export function countOpenSalesCrmLeads(leads: SalesLead[]): number {
  return leads.filter(
    (lead) => isSalesCrmLead(lead) && !isJasonFutureLead(lead) && (lead.status === 'open' || lead.status === 'follow_up')
  ).length;
}
