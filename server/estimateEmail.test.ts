import assert from 'node:assert/strict';
import type { EstimateTier, HvacEstimate } from '../src/types/estimates.ts';
import {
  EMAIL_DESCRIPTION_PREVIEW_CHARS,
  buildEstimateEmailHtml,
  buildEstimateEmailText,
  emailOptionPreviewText,
  optionEmailPreviewSource,
  startEmailPreviewAtSystemSummary,
} from './estimateEmail.ts';

const FUJITSU_WITH_PREAMBLE =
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
  const started = startEmailPreviewAtSystemSummary(FUJITSU_WITH_PREAMBLE);
  assert.equal(started.startsWith('SYSTEM SUMMARY'), true);
  assert.equal(started.includes('Fujitsu XLTH Dual-Zone'), false);
  assert.equal(started.includes('🔥'), false);
  assert.equal(started.includes('❄️'), false);
}

{
  const preview = emailOptionPreviewText(FUJITSU_WITH_PREAMBLE);
  assert.equal(preview.truncated, true);
  assert.equal(preview.preview.startsWith('SYSTEM SUMMARY'), true);
  assert.equal(preview.preview.endsWith('…'), true);
  assert.equal(preview.preview.includes('Fujitsu XLTH Dual-Zone'), false);
  assert.ok(preview.preview.length <= EMAIL_DESCRIPTION_PREVIEW_CHARS + 1);
  const withoutEllipsis = preview.preview.slice(0, -1);
  assert.equal(/\s$/.test(withoutEllipsis), false);
  assert.equal(FUJITSU_WITH_PREAMBLE.includes(withoutEllipsis.replace(/^SYSTEM SUMMARY /, 'SYSTEM SUMMARY ')), true);
}

{
  const mixedCase = emailOptionPreviewText(
    'Preamble copy. system summary • Compact dual-zone install with Hyper-Heat outdoor unit and two wall heads.'
  );
  assert.equal(mixedCase.preview.toLowerCase().startsWith('system summary'), true);
  assert.equal(mixedCase.preview.toLowerCase().includes('preamble copy'), false);
}

{
  const fallback = emailOptionPreviewText(FALLBACK_DESCRIPTION);
  assert.equal(fallback.preview.startsWith('Quality equipment sized for the home'), true);
  assert.equal(fallback.preview.includes('SYSTEM SUMMARY'), false);
}

{
  const source = optionEmailPreviewSource(
    tier({
      key: 'better',
      title: 'Better',
      summary: FUJITSU_WITH_PREAMBLE,
      lineItems: [line('li-1', 'Fujitsu XLTH outdoor unit', 'Hyper-Heat condenser', 8200)],
    })
  );
  assert.equal(source.startsWith('SYSTEM SUMMARY'), true);
}

{
  const source = optionEmailPreviewSource(
    tier({
      key: 'good',
      title: 'Good',
      summary: FALLBACK_DESCRIPTION,
      lineItems: [line('li-2', 'Standard heat pump', 'Includes startup and haul-away.', 6400)],
    })
  );
  assert.equal(source, FALLBACK_DESCRIPTION);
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
      summary: FUJITSU_WITH_PREAMBLE,
      recommended: true,
      lineItems: [line('b1', 'Fujitsu XLTH outdoor unit', 'Hyper-Heat condenser', 9800)],
    }),
    tier({
      key: 'best',
      title: 'Best',
      subtitle: 'Premium performance',
      summary: FUJITSU_WITH_PREAMBLE,
      lineItems: [line('x1', 'Fujitsu XLTH dual-zone package', 'Premium install package', 12400)],
    }),
  ]);
  const viewUrl = 'https://example.test/estimate/share-token-test';
  const html = buildEstimateEmailHtml({
    estimate,
    personalNote: 'Here are the options we discussed.',
    viewUrl,
    financingApplyUrl: 'https://apply.svcfin.com/embedded',
  });
  const text = buildEstimateEmailText({
    estimate,
    personalNote: 'Here are the options we discussed.',
    viewUrl,
    financingApplyUrl: 'https://apply.svcfin.com/embedded',
  });

  const totalIndex = html.indexOf('Total Price');
  const summaryIndex = html.indexOf('SYSTEM SUMMARY');
  const viewIndex = html.indexOf('View &amp; Approve Estimate');
  const financingIndex = html.indexOf('Apply for Financing');
  assert.ok(totalIndex >= 0 && summaryIndex > totalIndex);
  assert.ok(viewIndex >= 0 && financingIndex > viewIndex);
  assert.equal(html.split('Apply for Financing').length - 1, 1);
  assert.equal(html.includes('Fujitsu XLTH Dual-Zone Hyper-Heat Mini-Split Installation'), false);
  assert.equal(html.includes('🔥'), false);
  assert.match(html, /Show more/);
  assert.match(html, /expand=better#option-better/);
  assert.match(html, /https:\/\/apply\.svcfin\.com\/embedded/);

  const textViewIndex = text.indexOf('View & Approve Estimate:');
  const textFinancingIndex = text.indexOf('Apply for Financing:');
  assert.ok(textViewIndex >= 0 && textFinancingIndex > textViewIndex);
  assert.equal(text.includes('SYSTEM SUMMARY'), true);
  assert.equal(text.includes('🔥❄️ Fujitsu XLTH'), false);
  assert.equal(text.split('Apply for Financing:').length - 1, 1);
}

console.log('Estimate email SYSTEM SUMMARY preview tests passed.');
