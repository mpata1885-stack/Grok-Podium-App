import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  DISCOUNT_PRESET_CUSTOM,
  MASS_SAVE_INSTANT_REBATE_NAME,
  discountNameSelectValue,
  nameAfterDiscountPreset,
  newDiscountLineDefaults,
} from '../src/utils/estimateDiscounts.ts';
import {
  addEstimateOption,
  defaultEstimateTiers,
  nextEstimateOption,
  removeEstimateOption,
} from '../src/utils/estimateTiers.ts';
import {
  collapsedEstimateTierCount,
  defaultEstimateTierCollapseState,
  estimateTierGridTemplateColumns,
  pruneEstimateTierCollapseState,
  toggleEstimateTierCollapsed,
} from '../src/utils/estimateTierLayout.ts';
import { recommendedTierOf } from '../src/utils/estimateMath.ts';
import { buildEstimateEmailHtml, buildEstimateEmailText } from './estimateEmail.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'estimate-builder-options-'));
process.env.DATA_DIR = dataDir;

const { openStore } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');

openStore();

type LinePayload = {
  id: string;
  name: string;
  kind: string;
  quantity: number;
  unitPrice: number;
};

type TierPayload = {
  key: string;
  title: string;
  subtitle: string;
  summary: string;
  recommended: boolean;
  lineItems: LinePayload[];
};

type EstimatePayload = {
  id: string;
  shareToken: string;
  recommendedTier: string;
  acceptedTier: string;
  tiers: TierPayload[];
};

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerEstimateRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Unable to bind test server.');
  }
  try {
    await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

function itemLine(id: string, name: string, unitPrice: number) {
  return {
    id,
    pricebookItemId: '',
    name,
    description: '',
    quantity: 1,
    unitPrice,
    optional: false,
    selected: true,
    kind: 'item' as const,
  };
}

function discountLine(id: string, name: string, unitPrice: number) {
  return {
    id,
    pricebookItemId: '',
    name,
    description: '',
    quantity: 1,
    unitPrice,
    optional: false,
    selected: true,
    kind: 'discount' as const,
  };
}

{
  assert.equal(discountNameSelectValue(''), '');
  assert.equal(discountNameSelectValue(MASS_SAVE_INSTANT_REBATE_NAME), MASS_SAVE_INSTANT_REBATE_NAME);
  assert.equal(discountNameSelectValue('Utility rebate'), DISCOUNT_PRESET_CUSTOM);
  assert.equal(nameAfterDiscountPreset('', MASS_SAVE_INSTANT_REBATE_NAME), MASS_SAVE_INSTANT_REBATE_NAME);
  assert.equal(nameAfterDiscountPreset(MASS_SAVE_INSTANT_REBATE_NAME, DISCOUNT_PRESET_CUSTOM), '');
  assert.equal(nameAfterDiscountPreset('Utility rebate', DISCOUNT_PRESET_CUSTOM), 'Utility rebate');
  assert.deepEqual(newDiscountLineDefaults(), { name: '', kind: 'discount', unitPrice: 0 });
}

{
  const defaults = defaultEstimateTiers();
  assert.deepEqual(
    defaults.map((tier) => tier.key),
    ['good', 'better', 'best']
  );
  const added = addEstimateOption(defaults);
  assert.equal(added.length, 4);
  assert.equal(added[3]?.key, 'option_4');
  assert.equal(added[3]?.title, 'Option 4');
  const withoutBetter = removeEstimateOption(added, 'better', 'better');
  assert.equal(withoutBetter.tiers.some((tier) => tier.key === 'better'), false);
  assert.equal(withoutBetter.recommendedTier, 'good');
  const reused = nextEstimateOption(withoutBetter.tiers);
  assert.equal(reused.key, 'better');
  assert.equal(reused.title, 'Better');
  const onlyOne = removeEstimateOption(
    [{ ...defaults[0]!, recommended: true }],
    'good',
    'good'
  );
  assert.equal(onlyOne.tiers.length, 1);
}

{
  const tiers = defaultEstimateTiers();
  let collapsed = defaultEstimateTierCollapseState(tiers);
  assert.equal(collapsedEstimateTierCount(tiers, collapsed), 0);
  collapsed = toggleEstimateTierCollapsed(collapsed, 'good');
  collapsed = toggleEstimateTierCollapsed(collapsed, 'best');
  assert.equal(collapsed.good, true);
  assert.equal(collapsed.better, false);
  assert.equal(collapsed.best, true);
  assert.equal(estimateTierGridTemplateColumns(tiers, collapsed), '60px minmax(0, 1fr) 60px');
  const pruned = pruneEstimateTierCollapseState(collapsed, tiers.filter((tier) => tier.key !== 'best'));
  assert.equal(pruned.best, undefined);
  assert.equal(pruned.good, true);
}

{
  assert.equal(
    recommendedTierOf({
      recommendedTier: 'option_4',
      tiers: [
        { key: 'good', recommended: false },
        { key: 'option_4', recommended: true },
      ] as never,
    }),
    'option_4'
  );
}

await withServer(async (baseUrl) => {
  const created = await fetch(`${baseUrl}/api/estimates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ customerName: 'Pat Homeowner' }),
  });
  assert.equal(created.ok, true);
  const createdBody = (await created.json()) as { estimate: EstimatePayload };
  const estimate = createdBody.estimate;
  assert.deepEqual(
    estimate.tiers.map((tier) => tier.key),
    ['good', 'better', 'best']
  );
  assert.deepEqual(
    estimate.tiers.map((tier) => tier.title),
    ['Good', 'Better', 'Best']
  );

  const titled = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recommendedTier: 'better',
      tiers: estimate.tiers.map((tier) => ({
        ...tier,
        title:
          tier.key === 'good'
            ? 'Value Heat Pump'
            : tier.key === 'better'
              ? 'Comfort Plus'
              : 'Premium Whole Home',
        lineItems:
          tier.key === 'better'
            ? [
                itemLine('line-better', 'Fujitsu XLTH outdoor unit', 9800),
                discountLine('line-mass-save', MASS_SAVE_INSTANT_REBATE_NAME, 1250),
                discountLine('line-custom', 'Utility rebate', 250),
                discountLine('line-legacy', 'Discount / rebate', 100),
              ]
            : [itemLine(`line-${tier.key}`, `${tier.title} system`, 8000)],
      })),
    }),
  });
  assert.equal(titled.ok, true);
  const titledBody = (await titled.json()) as { estimate: EstimatePayload };
  assert.deepEqual(
    titledBody.estimate.tiers.map((tier) => tier.title),
    ['Value Heat Pump', 'Comfort Plus', 'Premium Whole Home']
  );
  const better = titledBody.estimate.tiers.find((tier) => tier.key === 'better');
  assert.deepEqual(
    better?.lineItems.map((item) => item.name),
    ['Fujitsu XLTH outdoor unit', MASS_SAVE_INSTANT_REBATE_NAME, 'Utility rebate', 'Discount / rebate']
  );

  const reloaded = await fetch(`${baseUrl}/api/estimates/${estimate.id}`);
  const reloadedBody = (await reloaded.json()) as { estimate: EstimatePayload };
  assert.deepEqual(
    reloadedBody.estimate.tiers.map((tier) => tier.title),
    ['Value Heat Pump', 'Comfort Plus', 'Premium Whole Home']
  );

  const publicRes = await fetch(`${baseUrl}/api/public/estimates/${estimate.shareToken}`);
  const publicBody = (await publicRes.json()) as { estimate: EstimatePayload };
  assert.deepEqual(
    publicBody.estimate.tiers.map((tier) => tier.title),
    ['Value Heat Pump', 'Comfort Plus', 'Premium Whole Home']
  );
  assert.equal(
    publicBody.estimate.tiers
      .find((tier) => tier.key === 'better')
      ?.lineItems.some((item) => item.name === MASS_SAVE_INSTANT_REBATE_NAME),
    true
  );

  const html = buildEstimateEmailHtml({
    estimate: reloadedBody.estimate as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  const text = buildEstimateEmailText({
    estimate: reloadedBody.estimate as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  assert.match(html, /Value Heat Pump/);
  assert.match(html, /Comfort Plus/);
  assert.match(html, /Premium Whole Home/);
  assert.match(html, /Mass Save Instant Rebate/);
  assert.match(html, /Utility rebate/);
  assert.match(html, /Discount \/ rebate/);
  assert.equal(html.includes('width:33.33%'), true);
  assert.match(text, /Mass Save Instant Rebate/);
  assert.match(text, /Utility rebate/);

  const fourOptionTiers = [
    ...reloadedBody.estimate.tiers,
    {
      key: 'option_4',
      title: 'Ductless Upgrade',
      subtitle: '',
      summary: '',
      recommended: false,
      lineItems: [itemLine('line-option-4', 'Single-zone head', 4200)],
    },
  ];
  const savedFour = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recommendedTier: 'option_4',
      tiers: fourOptionTiers,
    }),
  });
  assert.equal(savedFour.ok, true);
  const savedFourBody = (await savedFour.json()) as { estimate: EstimatePayload };
  assert.equal(savedFourBody.estimate.tiers.length, 4);
  assert.equal(savedFourBody.estimate.recommendedTier, 'option_4');
  assert.equal(savedFourBody.estimate.tiers[3]?.title, 'Ductless Upgrade');

  const fourHtml = buildEstimateEmailHtml({
    estimate: savedFourBody.estimate as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  assert.match(fourHtml, /Ductless Upgrade/);
  assert.equal((fourHtml.match(/class="option-card"/g) || []).length, 4);

  const twoOptionTiers = savedFourBody.estimate.tiers.filter(
    (tier) => tier.key === 'good' || tier.key === 'option_4'
  );
  const savedTwo = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recommendedTier: 'better',
      tiers: twoOptionTiers,
    }),
  });
  assert.equal(savedTwo.ok, true);
  const savedTwoBody = (await savedTwo.json()) as { estimate: EstimatePayload };
  assert.equal(savedTwoBody.estimate.tiers.length, 2);
  assert.equal(savedTwoBody.estimate.recommendedTier, 'good');
  assert.deepEqual(
    savedTwoBody.estimate.tiers.map((tier) => tier.title),
    ['Value Heat Pump', 'Ductless Upgrade']
  );

  const twoPublic = await fetch(`${baseUrl}/api/public/estimates/${estimate.shareToken}`);
  const twoPublicBody = (await twoPublic.json()) as { estimate: EstimatePayload };
  assert.equal(twoPublicBody.estimate.tiers.length, 2);

  const twoHtml = buildEstimateEmailHtml({
    estimate: savedTwoBody.estimate as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  assert.equal(twoHtml.includes('width:50%'), true);
  assert.equal((twoHtml.match(/class="option-card"/g) || []).length, 2);

  const approved = await fetch(`${baseUrl}/api/public/estimates/${estimate.shareToken}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tier: 'option_4', note: 'Signed by: Pat Homeowner' }),
  });
  assert.equal(approved.ok, true);
  const approvedBody = (await approved.json()) as { estimate: EstimatePayload };
  assert.equal(approvedBody.estimate.acceptedTier, 'option_4');

  const oneSaved = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      recommendedTier: 'good',
      tiers: [savedTwoBody.estimate.tiers[0]],
    }),
  });
  assert.equal(oneSaved.ok, true);
  const oneBody = (await oneSaved.json()) as { estimate: EstimatePayload };
  assert.equal(oneBody.estimate.tiers.length, 1);
  assert.equal(oneBody.estimate.tiers[0]?.title, 'Value Heat Pump');
  const oneHtml = buildEstimateEmailHtml({
    estimate: oneBody.estimate as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  assert.equal(oneHtml.includes('width:100%'), true);
});

console.log('Estimate builder option, title, rebate, and collapse tests passed.');
