import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import {
  BLOCKED_PODIUM_LOCATION_NAME,
  BLOCKED_PODIUM_LOCATION_UID,
  BLOCKED_PODIUM_OAUTH_ERROR,
  PREFERRED_PODIUM_LOCATION_UID,
  isBlockedPodiumLocation,
  selectPreferredPodiumLocation,
} from './podiumLocationGuard.ts';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'podium-location-guard-'));
process.env.DATA_DIR = dataDir;
process.env.PODIUM_CLIENT_ID = 'test-client-id';
process.env.PODIUM_CLIENT_SECRET = 'test-client-secret';
process.env.APP_BASE_URL = 'http://127.0.0.1';

const { openStore, getPodiumConnection, savePodiumConnection, savePodiumOauthState, clearPodiumConnection } =
  await import('./store.ts');
const { registerPodiumRoutes } = await import('./podium.ts');

openStore();

const TEST_LOCATION = {
  uid: BLOCKED_PODIUM_LOCATION_UID,
  name: BLOCKED_PODIUM_LOCATION_NAME,
  archived: false,
};
const MONOMOY_LOCATION = {
  uid: PREFERRED_PODIUM_LOCATION_UID,
  name: 'Monomoy Mechanical',
  archived: false,
};
const OTHER_LOCATION = {
  uid: '01aaaaaaaa-bbbb-7ccc-8ddd-eeeeeeeeeeee',
  name: 'Other Shop',
  archived: false,
};

{
  assert.equal(isBlockedPodiumLocation(BLOCKED_PODIUM_LOCATION_UID), true);
  assert.equal(isBlockedPodiumLocation('  Test Location A  '), true);
  assert.equal(isBlockedPodiumLocation('test location a'), true);
  assert.equal(isBlockedPodiumLocation({ uid: BLOCKED_PODIUM_LOCATION_UID, name: 'Anything' }), true);
  assert.equal(isBlockedPodiumLocation({ locationUid: 'other-uid', name: 'TEST LOCATION A' }), true);
  assert.equal(isBlockedPodiumLocation({ uid: PREFERRED_PODIUM_LOCATION_UID, name: 'Monomoy Mechanical' }), false);
  assert.equal(isBlockedPodiumLocation('Monomoy Mechanical'), false);
}

{
  const selected = selectPreferredPodiumLocation([TEST_LOCATION, OTHER_LOCATION, MONOMOY_LOCATION]);
  assert.equal(selected?.uid, PREFERRED_PODIUM_LOCATION_UID);
  assert.equal(selectPreferredPodiumLocation([TEST_LOCATION]), null);
  assert.equal(selectPreferredPodiumLocation([TEST_LOCATION, OTHER_LOCATION])?.uid, OTHER_LOCATION.uid);
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

async function withServer(
  handler: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  registerPodiumRoutes(app);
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

{
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    requested.push(`${init?.method || 'GET'} ${url}`);
    if (url === 'https://api.podium.com/oauth/token') {
      return jsonResponse({
        access_token: 'blocked-access',
        refresh_token: 'blocked-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'read_locations',
      });
    }
    if (url.includes('/v4/locations')) {
      return jsonResponse({ data: [TEST_LOCATION] });
    }
    if (url.includes('/v4/webhooks')) {
      throw new Error('Webhook registration should not run for a Test Location A only account.');
    }
    return jsonResponse({ message: `Unexpected ${url}` }, 500);
  }) as typeof fetch;

  try {
    clearPodiumConnection();
    savePodiumOauthState('blocked-oauth-state');
    await withServer(async (baseUrl) => {
      const response = await originalFetch(
        `${baseUrl}/api/podium/callback?code=blocked-code&state=blocked-oauth-state`,
        { redirect: 'manual' }
      );
      assert.equal(response.status, 302);
      const location = response.headers.get('location') || '';
      const redirected = new URL(location);
      assert.equal(redirected.searchParams.get('podium'), 'error');
      assert.equal(redirected.searchParams.get('reason'), BLOCKED_PODIUM_OAUTH_ERROR);
    });
    assert.equal(getPodiumConnection(), null);
    assert.equal(
      requested.some((entry) => entry.includes('/v4/webhooks')),
      false
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  const originalFetch = globalThis.fetch;
  let savedWebhookLocation = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url === 'https://api.podium.com/oauth/token') {
      return jsonResponse({
        access_token: 'multi-access',
        refresh_token: 'multi-refresh',
        expires_in: 3600,
        token_type: 'Bearer',
        scope: 'read_locations read_contacts',
      });
    }
    if (url.includes('/v4/locations')) {
      return jsonResponse({ data: [TEST_LOCATION, OTHER_LOCATION, MONOMOY_LOCATION] });
    }
    if (url.includes('/v4/webhooks') && (init?.method || 'GET') === 'POST') {
      const body = JSON.parse(String(init?.body || '{}')) as { locationUid?: string };
      savedWebhookLocation = String(body.locationUid || '');
      return jsonResponse({ data: { uid: 'webhook-1' } });
    }
    return jsonResponse({ message: `Unexpected ${url}` }, 500);
  }) as typeof fetch;

  try {
    clearPodiumConnection();
    savePodiumOauthState('multi-oauth-state');
    await withServer(async (baseUrl) => {
      const response = await originalFetch(
        `${baseUrl}/api/podium/callback?code=multi-code&state=multi-oauth-state`,
        { redirect: 'manual' }
      );
      assert.equal(response.status, 302);
      const redirected = new URL(response.headers.get('location') || '');
      assert.equal(redirected.searchParams.get('podium'), 'connected');
    });
    const connection = getPodiumConnection();
    assert.equal(connection?.locationUid, PREFERRED_PODIUM_LOCATION_UID);
    assert.equal(connection?.accessToken, 'multi-access');
    assert.equal(savedWebhookLocation, PREFERRED_PODIUM_LOCATION_UID);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

{
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('/v4/locations')) {
      return jsonResponse({
        data: [
          TEST_LOCATION,
          { uid: 'named-blocked', name: '  Test Location A  ', archived: false },
          MONOMOY_LOCATION,
        ],
      });
    }
    return jsonResponse({ message: `Unexpected ${url}` }, 500);
  }) as typeof fetch;

  try {
    savePodiumConnection({
      accessToken: 'switch-access',
      refreshToken: 'switch-refresh',
      expiresAt: Date.now() + 60 * 60 * 1000,
      locationUid: PREFERRED_PODIUM_LOCATION_UID,
    });
    await withServer(async (baseUrl) => {
      const listed = await originalFetch(`${baseUrl}/api/podium/locations`);
      assert.equal(listed.status, 200);
      const payload = (await listed.json()) as {
        locations: Array<{ uid: string; name: string }>;
        blockedCurrentLocation?: boolean;
      };
      assert.equal(
        payload.locations.some((location) => location.uid === BLOCKED_PODIUM_LOCATION_UID),
        false
      );
      assert.equal(
        payload.locations.some((location) => location.name.trim().toLowerCase() === 'test location a'),
        false
      );
      assert.equal(payload.blockedCurrentLocation, false);

      const blockedUid = await originalFetch(`${baseUrl}/api/podium/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationUid: BLOCKED_PODIUM_LOCATION_UID }),
      });
      assert.equal(blockedUid.status, 400);
      const blockedUidBody = (await blockedUid.json()) as { error?: string };
      assert.match(String(blockedUidBody.error || ''), /Test Location A/);

      const blockedName = await originalFetch(`${baseUrl}/api/podium/location`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationUid: 'named-blocked' }),
      });
      assert.equal(blockedName.status, 400);
      const blockedNameBody = (await blockedName.json()) as { error?: string };
      assert.match(String(blockedNameBody.error || ''), /Test Location A/);
    });
    assert.equal(getPodiumConnection()?.locationUid, PREFERRED_PODIUM_LOCATION_UID);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

console.log('Podium Test Location A guardrail tests passed.');
