import { getMeta, setMeta } from './store.ts';

export const PODIUM_LEAD_INTAKE_PAUSED_META = 'podiumLeadIntakePaused';

/** Unset defaults to paused so Podium does not refill Sales CRM after a deploy. */
export function isPodiumLeadIntakePaused(): boolean {
  const raw = getMeta(PODIUM_LEAD_INTAKE_PAUSED_META).trim().toLowerCase();
  if (!raw) return true;
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

export function setPodiumLeadIntakePaused(paused: boolean): void {
  setMeta(PODIUM_LEAD_INTAKE_PAUSED_META, paused ? 'true' : 'false');
}

export function podiumLeadIntakeStatus(): {
  podiumLeadIntakePaused: boolean;
  bringPodiumLeadsIntoSalesCrm: boolean;
} {
  const paused = isPodiumLeadIntakePaused();
  return {
    podiumLeadIntakePaused: paused,
    bringPodiumLeadsIntoSalesCrm: !paused,
  };
}
