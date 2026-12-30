import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { DEFAULT_TIER_COPY, ESTIMATE_TIER_KEYS } from '../src/types/estimates.ts';
import { buildEstimateEmailHtml, buildEstimateEmailText } from './estimateEmail.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'estimate-defaults-'));
process.env.DATA_DIR = dataDir;

const { openStore, getEstimate, putEstimate } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');

openStore();

const LEGACY_COPY = {
  good: {
    subtitle: 'Reliable comfort',
    summary: 'Quality equipment sized for the home, with a solid manufacturer warranty.',
  },
  better: {
    subtitle: 'Recommended efficiency',
    summary: 'Higher SEER/AFUE, quieter operation, and stronger warranty coverage.',
  },
  best: {
    subtitle: 'Premium performance',
    summary: 'Top-tier efficiency, longest warranty, and the most complete install package.',
  },
} as const;

type TierPayload = {
  key: string;
  title: string;
  subtitle: string;
  summary: string;
  recommended: boolean;
  lineItems: unknown[];
};

type EstimatePayload = {
  id: string;
  shareToken: string;
  estimateNumber: string;
  customerName: string;
  customerAddress: string;
  recommendedTier: string;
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

function assertBlankTierCopy(tiers: TierPayload[]): void {
  assert.deepEqual(
    tiers.map((tier) => tier.key),
    [...ESTIMATE_TIER_KEYS]
  );
  for (const key of ESTIMATE_TIER_KEYS) {
    const tier = tiers.find((item) => item.key === key);
    assert.ok(tier, `missing ${key} tier`);
    assert.equal(tier.title, DEFAULT_TIER_COPY[key].title);
    assert.equal(tier.subtitle, '');
    assert.equal(tier.summary, '');
  }
}

{
  for (const key of ESTIMATE_TIER_KEYS) {
    assert.equal(DEFAULT_TIER_COPY[key].title, key === 'good' ? 'Good' : key === 'better' ? 'Better' : 'Best');
    assert.equal(DEFAULT_TIER_COPY[key].subtitle, '');
    assert.equal(DEFAULT_TIER_COPY[key].summary, '');
  }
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
  assertBlankTierCopy(estimate.tiers);

  const reloaded = await fetch(`${baseUrl}/api/estimates/${estimate.id}`);
  assert.equal(reloaded.ok, true);
  const reloadedBody = (await reloaded.json()) as { estimate: EstimatePayload };
  assertBlankTierCopy(reloadedBody.estimate.tiers);

  const publicRes = await fetch(`${baseUrl}/api/public/estimates/${estimate.shareToken}`);
  assert.equal(publicRes.ok, true);
  const publicBody = (await publicRes.json()) as { estimate: EstimatePayload };
  assertBlankTierCopy(publicBody.estimate.tiers);

  const html = buildEstimateEmailHtml({
    estimate: {
      ...reloadedBody.estimate,
      customerEmail: '',
      notes: '',
      expirationDate: '',
      status: 'Draft',
    } as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
  });
  const text = buildEstimateEmailText({
    estimate: {
      ...reloadedBody.estimate,
      customerEmail: '',
      notes: '',
      expirationDate: '',
      status: 'Draft',
    } as never,
    personalNote: '',
    viewUrl: `https://example.test/estimate/${estimate.shareToken}`,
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
  assert.equal(html.includes('Quality equipment sized for the home'), false);
  assert.equal(html.includes('Higher SEER/AFUE'), false);
  assert.equal(html.includes('Top-tier efficiency'), false);
  assert.match(text, /^Good$/m);
  assert.match(text, /^Better$/m);
  assert.match(text, /^Best$/m);
  assert.equal(text.includes('Good —'), false);
  assert.equal(text.includes('Reliable comfort'), false);

  const savedEmpty = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tiers: estimate.tiers.map((tier) => ({ ...tier, subtitle: '', summary: '' })),
    }),
  });
  assert.equal(savedEmpty.ok, true);
  const savedEmptyBody = (await savedEmpty.json()) as { estimate: EstimatePayload };
  assertBlankTierCopy(savedEmptyBody.estimate.tiers);

  const reloadedEmpty = await fetch(`${baseUrl}/api/estimates/${estimate.id}`);
  const reloadedEmptyBody = (await reloadedEmpty.json()) as { estimate: EstimatePayload };
  assertBlankTierCopy(reloadedEmptyBody.estimate.tiers);

  const savedCustom = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tiers: estimate.tiers.map((tier) => ({
        ...tier,
        subtitle: `${tier.title} custom subtitle`,
        summary: `${tier.title} custom summary`,
      })),
    }),
  });
  assert.equal(savedCustom.ok, true);
  const savedCustomBody = (await savedCustom.json()) as { estimate: EstimatePayload };
  for (const tier of savedCustomBody.estimate.tiers) {
    assert.equal(tier.subtitle, `${tier.title} custom subtitle`);
    assert.equal(tier.summary, `${tier.title} custom summary`);
  }

  const stored = getEstimate(estimate.id);
  assert.ok(stored);
  putEstimate({
    ...stored,
    data: {
      ...stored.data,
      tiers: ESTIMATE_TIER_KEYS.map((key) => ({
        key,
        title: DEFAULT_TIER_COPY[key].title,
        subtitle: LEGACY_COPY[key].subtitle,
        summary: LEGACY_COPY[key].summary,
        recommended: key === 'better',
        lineItems: [],
      })),
    },
  });

  const legacyReload = await fetch(`${baseUrl}/api/estimates/${estimate.id}`);
  const legacyBody = (await legacyReload.json()) as { estimate: EstimatePayload };
  for (const key of ESTIMATE_TIER_KEYS) {
    const tier = legacyBody.estimate.tiers.find((item) => item.key === key);
    assert.ok(tier);
    assert.equal(tier.title, DEFAULT_TIER_COPY[key].title);
    assert.equal(tier.subtitle, LEGACY_COPY[key].subtitle);
    assert.equal(tier.summary, LEGACY_COPY[key].summary);
  }
});

console.log('Estimate default subtitle and summary tests passed.');
