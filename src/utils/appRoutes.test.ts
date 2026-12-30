import assert from 'node:assert/strict';
import {
  DEFAULT_APP_PATH,
  DEFAULT_NAV_SECTION,
  NAV_PATH_BY_SECTION,
  isKnownAppPath,
  navFromPath,
  normalizeAppPath,
  pathForNav,
} from './appRoutes.ts';
import { inAppEstimateListPath, inAppEstimatePath, isInAppEstimatesPath, readInAppEstimateId } from './estimateUrls.ts';
import type { SidebarNavSection } from './sidebarNav.ts';

const EXPECTED_PATHS: Record<SidebarNavSection, string> = {
  overview: '/',
  sales: '/sales-crm',
  third_party: '/third-party',
  jasons_sales: '/jasons-sales',
  jasons_schedule: '/jasons-schedule',
  installs: '/dispatch',
  install_schedule: '/install-schedule',
  plumbing: '/plumbing',
  chat: '/mary-jane',
  estimates: '/estimates',
  pricebook: '/pricebook',
  mass_save: '/mass-save',
  settings: '/settings',
  podium: '/podium',
  intake: '/intake',
};

assert.equal(DEFAULT_NAV_SECTION, 'overview');
assert.equal(DEFAULT_APP_PATH, '/');
assert.deepEqual(NAV_PATH_BY_SECTION, EXPECTED_PATHS);

for (const [section, path] of Object.entries(EXPECTED_PATHS) as [SidebarNavSection, string][]) {
  assert.equal(pathForNav(section), path);
  assert.equal(navFromPath(path), section);
  assert.equal(isKnownAppPath(path), true);
  if (path !== '/') {
    assert.equal(navFromPath(`${path}/`), section);
    assert.equal(isKnownAppPath(`${path}/`), true);
  }
}

assert.equal(navFromPath('/'), 'overview');
assert.equal(navFromPath(''), 'overview');
assert.equal(isKnownAppPath('/'), true);

assert.equal(inAppEstimateListPath(), '/estimates');
assert.equal(inAppEstimatePath('gbb_abc123'), '/estimates/gbb_abc123');
assert.equal(isInAppEstimatesPath('/estimates'), true);
assert.equal(isInAppEstimatesPath('/estimates/gbb_abc123'), true);
assert.equal(navFromPath('/estimates'), 'estimates');
assert.equal(navFromPath('/estimates/'), 'estimates');
assert.equal(navFromPath('/estimates/gbb_abc123'), 'estimates');
assert.equal(navFromPath('/estimates/gbb_abc123/'), 'estimates');
assert.equal(readInAppEstimateId('/estimates/gbb_abc123'), 'gbb_abc123');
assert.equal(isKnownAppPath('/estimates/gbb_abc123'), true);

assert.equal(navFromPath('/unknown'), 'overview');
assert.equal(navFromPath('/overview'), 'overview');
assert.equal(navFromPath('/sales'), 'overview');
assert.equal(navFromPath('/estimate/share-token'), 'overview');
assert.equal(navFromPath('/api/health'), 'overview');
assert.equal(navFromPath('/api/podium/callback'), 'overview');
assert.equal(navFromPath('/api/microsoft/callback'), 'overview');
assert.equal(isKnownAppPath('/unknown'), false);
assert.equal(isKnownAppPath('/estimate/share-token'), false);
assert.equal(isKnownAppPath('/api/podium/callback'), false);

assert.equal(normalizeAppPath('/sales-crm/'), '/sales-crm');
assert.equal(normalizeAppPath('sales-crm'), '/sales-crm');
assert.equal(normalizeAppPath('/'), '/');

const uniquePaths = new Set(Object.values(NAV_PATH_BY_SECTION));
assert.equal(uniquePaths.size, Object.keys(NAV_PATH_BY_SECTION).length);

console.log('appRoutes tests passed');
