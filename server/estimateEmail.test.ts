import assert from 'node:assert/strict';
import type { EstimateTier, HvacEstimate } from '../src/types/estimates.ts';
import {
  EMAIL_DESCRIPTION_PREVIEW_CHARS,
  EMAIL_LOGO_URL,
  buildEstimateEmailHtml,
  buildEstimateEmailText,
  emailOptionPreviewText,
  optionEmailPreviewSource,
} from './estimateEmail.ts';

const FUJITSU_DESCRIPTION =
  '🔥❄️ Fujitsu XLTH Dual-Zone Hyper-Heat Mini-Split Installation ❄️🔥 SYSTEM SUMMARY • Furnish and install a Fujitsu XLTH dual-zone Hyper-Heat mini-split system with indoor heads, outdoor condenser, line sets, condensate management, electrical disconnect, and startup.';

const FALLBACK_DESCRIPTION =
  'Quality equipment sized for the home, with a solid manufacturer warranty and a complete startup after installation.';

function line(id: string, name: string, description: string, unitPrice: number) {
  return {
    id,
    pricebookItemId: '',
    name,
    description,
    quantity: 1,
    unitPrice,
    optional: false,
    selected: true,
    kind: 'item' as const,
  };
}

function tier(partial: Partial<EstimateTier> & Pick<EstimateTier, 'key' | 'title' | 'summary'>): EstimateTier {
  return {
    subtitle: '',
    recommended: false,
    lineItems: [],
    ...partial,
  };
}

function sampleEstimate(tiers: EstimateTier[]): HvacEstimate {
  return {
    id: 'est-test',
    shareToken: 'share-token-test',
    estimateNumber: 'EST-1001',
    status: 'Sent',
    customerName: 'Pat Homeowner',
    customerPhone: '5085550100',
    customerEmail: 'pat@example.com',
    customerAddress: '12 Shore Rd, Chatham, MA',
    podiumContactUid: '',
    podiumUrl: '',
    podiumConversationUid: '',
    podiumEstimateSyncedAt: '',
    podiumNotePostedAt: '',
    podiumSyncStatus: '',
    podiumSyncError: '',
    podiumContactMismatchConfirmedUid: '',
    salesRep: 'Matt',
    notes: '',
    expirationDate: '2027-01-21',
    recommendedTier: 'better',
    tiers,
    acceptedTier: '',
    acceptedAt: '',
    acceptedNote: '',
    sentAt: '',
    emailedAt: '',
    emailedTo: '',
    emailSendCount: 0,
    emailHistory: [],
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:00.000Z',
  };
}

{
  const preview = emailOptionPreviewText(FUJITSU_DESCRIPTION);
  assert.equal(preview.truncated, true);
  assert.equal(preview.preview.startsWith('🔥❄️ Fujitsu XLTH Dual-Zone Hyper-Heat Mini-Split Installation'), true);
  assert.equal(preview.preview.includes('SYSTEM SUMMARY'), true);
  assert.equal(preview.preview.endsWith('…'), true);
  assert.ok(preview.preview.length <= EMAIL_DESCRIPTION_PREVIEW_CHARS + 1);
}

{
  const fallback = emailOptionPreviewText(FALLBACK_DESCRIPTION);
  assert.equal(fallback.preview.startsWith('Quality equipment sized for the home'), true);
}

{
  const source = optionEmailPreviewSource(
    tier({
      key: 'better',
      title: 'Better',
      summary: FUJITSU_DESCRIPTION,
      lineItems: [line('li-1', 'Fujitsu XLTH outdoor unit', 'Hyper-Heat condenser', 8200)],
    })
  );
  assert.equal(source.startsWith('🔥❄️ Fujitsu XLTH'), true);
}

{
  const estimate = sampleEstimate([
    tier({
      key: 'good',
      title: 'Good',
      subtitle: 'Reliable comfort',
      summary: FALLBACK_DESCRIPTION,
      lineItems: [line('g1', 'Standard heat pump', 'Includes startup.', 6400)],
    }),
    tier({
      key: 'better',
      title: 'Better',
      subtitle: 'Recommended efficiency',
      summary: FUJITSU_DESCRIPTION,
      recommended: true,
      lineItems: [line('b1', 'Fujitsu XLTH outdoor unit', 'Hyper-Heat condenser', 9800)],
    }),
    tier({
      key: 'best',
      title: 'Best',
      subtitle: 'Premium performance',
      summary: FUJITSU_DESCRIPTION,
      lineItems: [line('x1', 'Fujitsu XLTH dual-zone package', 'Premium install package', 12400)],
    }),
  ]);
  const viewUrl = 'https://example.test/estimate/share-token-test';
  const html = buildEstimateEmailHtml({
    estimate,
    personalNote: 'Here are the options we discussed.',
    viewUrl,
    financingApplyUrl: 'https://apply.svcfin.com/home/dealerAuthentication?id=900127596&key=1742219857',
  });
  const text = buildEstimateEmailText({
    estimate,
    personalNote: 'Here are the options we discussed.',
    viewUrl,
    financingApplyUrl: 'https://apply.svcfin.com/home/dealerAuthentication?id=900127596&key=1742219857',
  });

  const titleIndex = html.indexOf('Better — Recommended efficiency');
  const fujitsuIndex = html.indexOf('Fujitsu XLTH Dual-Zone Hyper-Heat Mini-Split Installation');
  const bulletIndex = html.indexOf('Fujitsu XLTH outdoor unit');
  const totalIndex = html.indexOf('Total Price', fujitsuIndex);
  const viewIndex = html.indexOf('View &amp; Approve Estimate');
  const financingIndex = html.indexOf('Apply for Financing');
  assert.ok(titleIndex >= 0 && fujitsuIndex > titleIndex);
  assert.ok(bulletIndex > fujitsuIndex);
  assert.ok(totalIndex > bulletIndex);
  assert.ok(viewIndex >= 0 && financingIndex > viewIndex);
  assert.equal(html.split('Apply for Financing').length - 1, 1);
  assert.equal(
    EMAIL_LOGO_URL,
    'https://dispatchflow-hvac-production.up.railway.app/assets/monomoy-mechanical-logo.png'
  );
  assert.match(html, /https:\/\/dispatchflow-hvac-production\.up\.railway\.app\/assets\/monomoy-mechanical-logo\.png/);
  assert.equal(html.includes('localhost'), false);
  assert.equal(html.includes('Gemini_Generated'), false);
  assert.match(html, /Show more/);
  assert.match(html, /expand=better#option-better/);
  assert.match(
    html,
    /https:\/\/apply\.svcfin\.com\/home\/dealerAuthentication\?id=900127596&amp;key=1742219857/
  );
  assert.equal(html.includes('https://apply.svcfin.com/embedded'), false);
  assert.equal(html.includes('>Reliable comfort</li>'), false);
  assert.equal(html.includes('>Recommended efficiency</li>'), false);
  assert.equal(html.includes('>Premium performance</li>'), false);
  assert.match(html, /Standard heat pump/);
  assert.match(html, /Fujitsu XLTH outdoor unit/);
  assert.match(html, /Fujitsu XLTH dual-zone package/);
  assert.match(
    text,
    /https:\/\/apply\.svcfin\.com\/home\/dealerAuthentication\?id=900127596&key=1742219857/
  );

  const textViewIndex = text.indexOf('View & Approve Estimate:');
  const textFinancingIndex = text.indexOf('Apply for Financing:');
  assert.ok(textViewIndex >= 0 && textFinancingIndex > textViewIndex);
  assert.equal(text.includes('Fujitsu XLTH Dual-Zone Hyper-Heat Mini-Split Installation'), true);
  assert.equal(text.split('Apply for Financing:').length - 1, 1);
}

{
  const estimate = sampleEstimate([
    tier({
      key: 'good',
      title: 'Good',
      subtitle: '',
      summary: '',
      lineItems: [line('g1', 'Standard heat pump', 'Includes startup.', 6400)],
    }),
    tier({
      key: 'better',
      title: 'Better',
      subtitle: '',
      summary: '',
      recommended: true,
      lineItems: [line('b1', 'Fujitsu XLTH outdoor unit', 'Hyper-Heat condenser', 9800)],
    }),
    tier({
      key: 'best',
      title: 'Best',
      subtitle: '',
      summary: '',
      lineItems: [line('x1', 'Fujitsu XLTH dual-zone package', 'Premium install package', 12400)],
    }),
  ]);
  const html = buildEstimateEmailHtml({
    estimate,
    personalNote: '',
    viewUrl: 'https://example.test/estimate/share-token-test',
  });
  const text = buildEstimateEmailText({
    estimate,
    personalNote: '',
    viewUrl: 'https://example.test/estimate/share-token-test',
  });
  assert.match(html, />Good</);
  assert.match(html, />Better</);
  assert.match(html, />Best</);
  assert.equal(html.includes('Good —'), false);
  assert.equal(html.includes('Better —'), false);
  assert.equal(html.includes('Best —'), false);
  assert.equal(html.includes('Reliable comfort'), false);
  assert.equal(html.includes('Recommended efficiency'), false);
  assert.equal(html.includes('Premium performance'), false);
  assert.match(html, /Includes startup/);
  assert.match(text, /^Good$/m);
  assert.match(text, /^Better$/m);
  assert.match(text, /^Best$/m);
}

console.log('Estimate email Fujitsu preview and financing layout tests passed.');
