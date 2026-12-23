import type { CustomerSearchHit } from '../src/types/estimates.ts';
import {
  compareEstimateToPodiumContact,
  describePodiumContactMismatches,
} from '../src/utils/podiumContactMatch.ts';
import { hydratePodiumContactByUid, isPodiumSessionConnected, fetchPodiumContactSnapshot } from './podium.ts';
import { listDocs } from './store.ts';

export interface SelectedPodiumContact {
  uid: string;
  name: string;
  phone: string;
  email: string;
}

export interface PodiumContactCheckResult {
  selected: boolean;
  found: boolean;
  bothMatch: boolean;
  nameMatches: boolean;
  phoneMatches: boolean;
  mismatches: Array<'name' | 'phone'>;
  details: string[];
  contact: SelectedPodiumContact | null;
}

function localContactByUid(uid: string): SelectedPodiumContact | null {
  for (const collection of ['salesLeads', 'plumbingLeads'] as const) {
    const row = listDocs(collection).find((item) => String(item.data.podiumContactUid || '') === uid);
    if (!row) continue;
    return {
      uid,
      name: String(row.data.customerName || row.data.name || ''),
      phone: String(row.data.customerPhone || row.data.phone || ''),
      email: String(row.data.customerEmail || row.data.email || ''),
    };
  }
  return null;
}

function fromHit(hit: CustomerSearchHit): SelectedPodiumContact {
  return {
    uid: hit.podiumContactUid,
    name: hit.customerName,
    phone: hit.customerPhone,
    email: hit.customerEmail,
  };
}

export async function lookupSelectedPodiumContact(contactUid: string): Promise<SelectedPodiumContact | null> {
  const uid = contactUid.trim();
  if (!uid) return null;
  if (isPodiumSessionConnected()) {
    const snapshot = await fetchPodiumContactSnapshot({ contactUid: uid });
    if (snapshot?.uid) {
      return {
        uid: snapshot.uid,
        name: snapshot.name,
        phone: snapshot.phone,
        email: snapshot.email,
      };
    }
  }
  const hydrated = await hydratePodiumContactByUid(uid);
  if (hydrated?.podiumContactUid) return fromHit(hydrated);
  return localContactByUid(uid);
}

export async function checkEstimateAgainstSelectedPodiumContact(input: {
  customerName: string;
  customerPhone: string;
  podiumContactUid: string;
}): Promise<PodiumContactCheckResult> {
  const uid = input.podiumContactUid.trim();
  if (!uid) {
    return {
      selected: false,
      found: false,
      bothMatch: true,
      nameMatches: true,
      phoneMatches: true,
      mismatches: [],
      details: [],
      contact: null,
    };
  }
  const contact = await lookupSelectedPodiumContact(uid);
  if (!contact) {
    return {
      selected: true,
      found: false,
      bothMatch: false,
      nameMatches: false,
      phoneMatches: false,
      mismatches: ['name', 'phone'],
      details: ['The selected Podium contact could not be loaded, so the name and phone could not be confirmed.'],
      contact: { uid, name: '', phone: '', email: '' },
    };
  }
  const comparison = compareEstimateToPodiumContact({
    estimateName: input.customerName,
    estimatePhone: input.customerPhone,
    contactName: contact.name,
    contactPhone: contact.phone,
  });
  return {
    selected: true,
    found: true,
    bothMatch: comparison.bothMatch,
    nameMatches: comparison.nameMatches,
    phoneMatches: comparison.phoneMatches,
    mismatches: comparison.mismatches,
    details: describePodiumContactMismatches({
      estimateName: input.customerName,
      estimatePhone: input.customerPhone,
      contactName: contact.name,
      contactPhone: contact.phone,
    }),
    contact,
  };
}
