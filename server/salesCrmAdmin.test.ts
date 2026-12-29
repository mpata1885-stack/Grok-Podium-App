import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sales-crm-admin-'));
process.env.DATA_DIR = dataDir;

const { openStore, putDoc, getDoc, listDocs, putEstimate, getEstimate } = await import('./store.ts');
const { registerSalesCrmAdminRoutes, SALES_CRM_CLEAR_CONFIRM } = await import('./salesCrmAdmin.ts');

openStore();

putDoc('salesLeads', 'lead-podium', {
  customerName: 'Podium Lead',
  notes: 'Follow up',
  called: true,
  status: 'follow_up',
  source: 'Podium',
  estimates: [],
});
putDoc('salesLeads', 'lead-angi', {
  customerName: 'Angi Customer',
  notes: 'Angi notes',
  status: 'open',
  source: 'Angi',
  angiJobNumber: '9001',
  crmBoard: 'third_party',
  estimates: [],
});
putDoc('salesLeads', 'lead-scorpion', {
  customerName: 'Scorpion Customer',
  notes: 'Scorpion notes',
  status: 'open',
  source: 'Scorpion',
  scorpionDedupeKey: 'scorpion-1',
  crmBoard: 'third_party',
  estimates: [],
});
putEstimate({
  id: 'est-keep',
  shareToken: 'share-keep',
  estimateNumber: 'EST-1001',
  status: 'Sent',
  customerName: 'Podium Lead',
  searchText: 'podium lead',
  data: { id: 'est-keep', customerName: 'Podium Lead' },
  createdAt: '2026-12-01T12:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
  emailedAt: '',
  emailedTo: '',
  emailSendCount: 0,
  systemSummary: '',
});

async function withServer(handler: (baseUrl: string) => Promise<void>): Promise<void> {
  const app = express();
  app.use(express.json());
  registerSalesCrmAdminRoutes(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Unable to bind test server.');
  try {
    await handler(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

await withServer(async (baseUrl) => {
  const exported = await fetch(`${baseUrl}/api/sales-crm/leads/export`);
  assert.equal(exported.status, 200);
  const exportBody = (await exported.json()) as {
    count: number;
    leads: Array<{ id: string; notes?: string; called?: boolean; status?: string }>;
  };
  assert.equal(exportBody.count, 3);
  const podium = exportBody.leads.find((lead) => lead.id === 'lead-podium');
  assert.equal(podium?.notes, 'Follow up');
  assert.equal(podium?.called, true);
  assert.equal(podium?.status, 'follow_up');

  const missingConfirm = await fetch(`${baseUrl}/api/sales-crm/leads/clear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: 'nope' }),
  });
  assert.equal(missingConfirm.status, 400);
  assert.equal(listDocs('salesLeads').length, 3);

  const cleared = await fetch(`${baseUrl}/api/sales-crm/leads/clear`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ confirm: SALES_CRM_CLEAR_CONFIRM }),
  });
  assert.equal(cleared.status, 200);
  const clearBody = (await cleared.json()) as { deleted: number; kept: number; remaining: number };
  assert.equal(clearBody.deleted, 1);
  assert.equal(clearBody.kept, 2);
  assert.equal(clearBody.remaining, 2);
  assert.equal(getDoc('salesLeads', 'lead-podium'), null);
  assert.equal(getDoc('salesLeads', 'lead-angi')?.customerName, 'Angi Customer');
  assert.equal(getDoc('salesLeads', 'lead-scorpion')?.customerName, 'Scorpion Customer');
  assert.equal(getEstimate('est-keep')?.customerName, 'Podium Lead');

  const imported = await fetch(`${baseUrl}/api/sales-crm/leads/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify([
      {
        name: 'Pat ServiceTitan',
        phone: '5085550100',
        email: 'pat@example.com',
        address: '12 Main St, Chatham, MA',
        source: 'ServiceTitan',
        status: 'open',
        estimateNumber: '44521',
        estimateTotal: 12800,
        estimateCreatedDate: '2026-12-10',
        estimateStatus: 'Open',
        serviceTitanCustomerId: 'st-cust-1',
        serviceTitanJobId: 'st-job-1',
        serviceTitanEstimateId: 'st-est-1',
        notes: 'Imported from ServiceTitan',
      },
    ]),
  });
  assert.equal(imported.status, 200);
  const importBody = (await imported.json()) as { created: number; updated: number };
  assert.equal(importBody.created, 1);
  assert.equal(importBody.updated, 0);

  const again = await fetch(`${baseUrl}/api/sales-crm/leads/import`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      leads: [
        {
          name: 'Pat ServiceTitan Updated',
          phone: '5085550100',
          source: 'ServiceTitan',
          status: 'follow_up',
          estimateNumber: '44521',
          estimateTotal: 13100,
          serviceTitanCustomerId: 'st-cust-1',
          serviceTitanEstimateId: 'st-est-1',
          notes: 'Second import',
        },
      ],
    }),
  });
  assert.equal(again.status, 200);
  const againBody = (await again.json()) as { created: number; updated: number };
  assert.equal(againBody.created, 0);
  assert.equal(againBody.updated, 1);

  const stored = listDocs('salesLeads').filter((row) => String(row.data.source || '') === 'ServiceTitan');
  assert.equal(stored.length, 1);
  assert.equal(stored[0]?.data.customerName, 'Pat ServiceTitan Updated');
  assert.equal(stored[0]?.data.serviceTitanEstimateId, 'st-est-1');
  assert.equal(stored[0]?.data.status, 'follow_up');
  assert.equal(stored[0]?.data.notes, 'Second import');
  assert.equal(getDoc('salesLeads', 'lead-angi')?.customerName, 'Angi Customer');
});

console.log('Sales CRM export, clear, and import tests passed.');
