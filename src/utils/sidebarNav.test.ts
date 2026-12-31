import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ESTIMATES_NAV_IDS,
  INSTALLS_NAV_IDS,
  MORE_NAV_IDS,
  SIDEBAR_GROUP_ITEMS,
  isEstimatesGroupOpen,
  isEstimatesNavActive,
  isInstallsNavActive,
  isMoreGroupOpen,
  isMoreNavActive,
} from './sidebarNav.ts';

const appSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../App.tsx'), 'utf8');
const estimatesGroup = appSource.slice(
  appSource.indexOf("id: 'estimates',\n      label: 'Estimates'"),
  appSource.indexOf("id: 'installs',\n      label: 'Installs'")
);
const moreGroup = appSource.slice(
  appSource.indexOf("id: 'more',\n      label: 'More'"),
  appSource.indexOf('const isEstimatesSection')
);
const installsGroup = appSource.slice(
  appSource.indexOf("id: 'installs',\n      label: 'Installs'"),
  appSource.indexOf("id: 'workspace'")
);

assert.match(estimatesGroup, /id: 'sales'[\s\S]*id: 'third_party'[\s\S]*id: 'jasons_sales'[\s\S]*id: 'jasons_schedule'/);
assert.equal(estimatesGroup.includes("label: 'Estimates'"), true);
assert.equal(/id: 'estimates',\n          label: 'Estimates'/.test(estimatesGroup), false);
assert.equal(estimatesGroup.includes("id: 'pricebook'"), false);
assert.match(
  estimatesGroup,
  /id: 'jasons_sales'[\s\S]*isJasonsCompletedSale\(job\) && !job\.jasonPaidInFull/
);
assert.match(moreGroup, /id: 'estimates'[\s\S]*id: 'pricebook'[\s\S]*id: 'mass_save'[\s\S]*id: 'settings'[\s\S]*id: 'podium'/);
assert.equal(moreGroup.includes("id: 'sales'"), false);
assert.equal(moreGroup.includes("id: 'jasons_sales'"), false);
assert.equal(moreGroup.includes("id: 'jasons_schedule'"), false);

assert.deepEqual([...ESTIMATES_NAV_IDS], ['sales', 'third_party', 'jasons_sales', 'jasons_schedule']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.estimates], ['sales', 'third_party', 'jasons_sales', 'jasons_schedule']);
assert.equal(SIDEBAR_GROUP_ITEMS.estimates.includes('estimates'), false);
assert.equal(SIDEBAR_GROUP_ITEMS.estimates.includes('pricebook'), false);

assert.deepEqual([...MORE_NAV_IDS], ['estimates', 'pricebook', 'mass_save', 'settings', 'podium']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.more], ['estimates', 'pricebook', 'mass_save', 'settings', 'podium']);
assert.equal(SIDEBAR_GROUP_ITEMS.more[0], 'estimates');

assert.deepEqual([...INSTALLS_NAV_IDS], ['installs', 'install_schedule']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.installs], ['installs', 'install_schedule']);
assert.equal(installsGroup.includes("id: 'overview'"), false);
assert.equal(installsGroup.includes("label: 'Install Overview'"), false);
assert.equal(installsGroup.includes("id: 'installs'"), true);
assert.equal(installsGroup.includes("id: 'install_schedule'"), true);
assert.equal(installsGroup.includes("j.status !== 'cancelled').length"), false);
assert.match(
  installsGroup,
  /id: 'install_schedule'[\s\S]*j\.status !== 'completed' && j\.status !== 'scheduled' && j\.status !== 'cancelled'/
);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.workspace], ['plumbing', 'chat']);
assert.equal(appSource.includes("navFromPath(window.location.pathname)"), true);
assert.equal(appSource.includes("typeof window !== 'undefined' ? navFromPath(window.location.pathname) : 'overview'"), true);
assert.equal(appSource.includes('aria-label="Go to Install Overview"'), true);
assert.equal(appSource.includes("onClick={() => openNav('overview')}"), true);

assert.equal(isEstimatesNavActive('pricebook'), false);
assert.equal(isEstimatesNavActive('estimates'), false);
assert.equal(isEstimatesNavActive('jasons_sales'), true);
assert.equal(isEstimatesNavActive('jasons_schedule'), true);
assert.equal(isEstimatesNavActive('sales'), true);
assert.equal(isEstimatesNavActive('third_party'), true);

assert.equal(isMoreNavActive('estimates'), true);
assert.equal(isMoreNavActive('pricebook'), true);
assert.equal(isMoreNavActive('mass_save'), true);
assert.equal(isMoreNavActive('settings'), true);
assert.equal(isMoreNavActive('podium'), true);
assert.equal(isMoreNavActive('sales'), false);

// More stays collapsed by default unless a More item is active.
assert.equal(isMoreGroupOpen(false, 'sales'), false);
assert.equal(isMoreGroupOpen(false, 'third_party'), false);
assert.equal(isMoreGroupOpen(false, 'jasons_sales'), false);
assert.equal(isMoreGroupOpen(false, 'jasons_schedule'), false);
assert.equal(isMoreGroupOpen(false, 'overview'), false);
assert.equal(isInstallsNavActive('overview'), false);
assert.equal(isMoreGroupOpen(false, 'plumbing'), false);
assert.equal(isMoreGroupOpen(false, 'chat'), false);

// More auto-expands when Estimates, Pricebook, or any other More item is the active view.
assert.equal(isMoreGroupOpen(false, 'estimates'), true);
assert.equal(isMoreGroupOpen(false, 'pricebook'), true);
assert.equal(isMoreGroupOpen(false, 'mass_save'), true);
assert.equal(isMoreGroupOpen(false, 'settings'), true);
assert.equal(isMoreGroupOpen(false, 'podium'), true);
assert.equal(isMoreGroupOpen(true, 'sales'), true);

// Estimates stays expanded by default and auto-expands for Sales CRM, 3rd Party, Jason's Sales, and Jason's Schedule.
assert.equal(isEstimatesGroupOpen(false, 'pricebook'), false);
assert.equal(isEstimatesGroupOpen(false, 'estimates'), false);
assert.equal(isEstimatesGroupOpen(true, 'estimates'), true);
assert.equal(isEstimatesGroupOpen(false, 'sales'), true);
assert.equal(isEstimatesGroupOpen(false, 'third_party'), true);
assert.equal(isEstimatesGroupOpen(false, 'jasons_sales'), true);
assert.equal(isEstimatesGroupOpen(false, 'jasons_schedule'), true);

console.log('sidebarNav tests passed');
