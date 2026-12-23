import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { insertionIndexFromPointer, moveItemById } from '../src/utils/reorderLineItems.ts';
import { buildEstimateEmailHtml } from './estimateEmail.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'estimate-line-order-'));
process.env.DATA_DIR = dataDir;

const { openStore } = await import('./store.ts');
const { registerEstimateRoutes } = await import('./estimatesApi.ts');

openStore();

{
  const items = [
    { id: 'a', name: 'A' },
    { id: 'b', name: 'B' },
    { id: 'c', name: 'C' },
  ];
  assert.deepEqual(
    moveItemById(items, 'c', 0).map((item) => item.id),
    ['c', 'a', 'b']
  );
  assert.deepEqual(
    moveItemById(items, 'a', 2).map((item) => item.id),
    ['b', 'c', 'a']
  );
  assert.equal(moveItemById(items, 'b', 1), items);
}

{
  const cards = [
    { id: 'a', top: 0, height: 40 },
    { id: 'b', top: 48, height: 40 },
    { id: 'c', top: 96, height: 40 },
  ];
  assert.equal(insertionIndexFromPointer(cards, 'a', 10), 0);
  assert.equal(insertionIndexFromPointer(cards, 'a', 80), 1);
  assert.equal(insertionIndexFromPointer(cards, 'a', 140), 2);
}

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

function line(id: string, name: string, unitPrice: number) {
  return {
    id,
    pricebookItemId: id,
    name,
    description: `${name} description`,
    quantity: 1,
    unitPrice,
    optional: false,
    selected: true,
    kind: 'item' as const,
  };
}

await withServer(async (baseUrl) => {
  const created = await fetch(`${baseUrl}/api/estimates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      customerName: 'Pat Homeowner',
      customerEmail: 'pat@example.com',
    }),
  });
  assert.equal(created.ok, true);
  const createdBody = (await created.json()) as {
    estimate: {
      id: string;
      shareToken: string;
      recommendedTier: string;
      tiers: Array<{ key: string; title: string; subtitle: string; summary: string; recommended: boolean; lineItems: unknown[] }>;
    };
  };
  const estimate = createdBody.estimate;
  const original = [
    line('line-outdoor', 'Fujitsu XLTH outdoor unit', 8200),
    line('line-head', 'Indoor wall head 12k', 1450),
    line('line-set', 'Line set and condensate', 680),
    line('line-disconnect', 'Electrical disconnect', 320),
  ];
  const reordered = [original[3], original[0], original[2], original[1]];

  const saved = await fetch(`${baseUrl}/api/estimates/${estimate.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...estimate,
      tiers: estimate.tiers.map((tier) =>
        tier.key === 'better' ? { ...tier, lineItems: reordered } : tier
      ),
    }),
  });
  assert.equal(saved.ok, true);
  const savedBody = (await saved.json()) as {
    estimate: { tiers: Array<{ key: string; lineItems: Array<{ name: string }> }> };
  };
  const savedBetter = savedBody.estimate.tiers.find((tier) => tier.key === 'better');
  assert.deepEqual(
    savedBetter?.lineItems.map((item) => item.name),
    ['Electrical disconnect', 'Fujitsu XLTH outdoor unit', 'Line set and condensate', 'Indoor wall head 12k']
  );

  const reloaded = await fetch(`${baseUrl}/api/estimates/${estimate.id}`);
  const reloadedBody = (await reloaded.json()) as {
    estimate: {
      shareToken: string;
      customerName: string;
      customerAddress: string;
      estimateNumber: string;
      recommendedTier: 'better';
      tiers: Array<{ key: string; lineItems: Array<{ name: string }> }>;
    };
  };
  const reloadedBetter = reloadedBody.estimate.tiers.find((tier) => tier.key === 'better');
  assert.deepEqual(
    reloadedBetter?.lineItems.map((item) => item.name),
    ['Electrical disconnect', 'Fujitsu XLTH outdoor unit', 'Line set and condensate', 'Indoor wall head 12k']
  );

  const publicRes = await fetch(`${baseUrl}/api/public/estimates/${reloadedBody.estimate.shareToken}`);
  assert.equal(publicRes.ok, true);
  const publicBody = (await publicRes.json()) as {
    estimate: { tiers: Array<{ key: string; lineItems: Array<{ name: string }> }> };
  };
  const publicBetter = publicBody.estimate.tiers.find((tier) => tier.key === 'better');
  assert.deepEqual(
    publicBetter?.lineItems.map((item) => item.name),
    ['Electrical disconnect', 'Fujitsu XLTH outdoor unit', 'Line set and condensate', 'Indoor wall head 12k']
  );

  const html = buildEstimateEmailHtml({
    estimate: reloadedBody.estimate as never,
    personalNote: '',
    viewUrl: 'https://example.test/estimate/share',
  });
  const disconnectIndex = html.indexOf('Electrical disconnect');
  const outdoorIndex = html.indexOf('Fujitsu XLTH outdoor unit');
  const lineSetIndex = html.indexOf('Line set and condensate');
  const headIndex = html.indexOf('Indoor wall head 12k');
  assert.ok(disconnectIndex >= 0 && outdoorIndex > disconnectIndex);
  assert.ok(lineSetIndex > outdoorIndex && headIndex > lineSetIndex);
  assert.match(html, /background:#E8F6FC/);
  assert.equal(html.includes('background:#EEEEEE'), false);
  assert.match(html, /View &amp; Approve Estimate/);
  assert.match(html, /Apply for Financing/);
});

console.log('Estimate line item order persistence tests passed.');
