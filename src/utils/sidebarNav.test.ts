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

assert.match(estimatesGroup, /id: 'estimates'[\s\S]*id: 'jasons_sales'[\s\S]*id: 'sales'[\s\S]*id: 'third_party'/);
assert.equal(estimatesGroup.includes("id: 'pricebook'"), false);
assert.match(moreGroup, /id: 'pricebook'[\s\S]*id: 'mass_save'[\s\S]*id: 'settings'[\s\S]*id: 'podium'/);

assert.deepEqual([...ESTIMATES_NAV_IDS], ['estimates', 'jasons_sales', 'sales', 'third_party']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.estimates], ['estimates', 'jasons_sales', 'sales', 'third_party']);
assert.equal(SIDEBAR_GROUP_ITEMS.estimates.includes('pricebook'), false);

assert.deepEqual([...MORE_NAV_IDS], ['pricebook', 'mass_save', 'settings', 'podium']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.more], ['pricebook', 'mass_save', 'settings', 'podium']);
assert.equal(SIDEBAR_GROUP_ITEMS.more[0], 'pricebook');

assert.deepEqual([...INSTALLS_NAV_IDS], ['overview', 'installs', 'install_schedule']);
assert.deepEqual([...SIDEBAR_GROUP_ITEMS.workspace], ['plumbing', 'chat']);

assert.equal(isEstimatesNavActive('pricebook'), false);
assert.equal(isEstimatesNavActive('estimates'), true);
assert.equal(isEstimatesNavActive('jasons_sales'), true);
assert.equal(isEstimatesNavActive('sales'), true);
assert.equal(isEstimatesNavActive('third_party'), true);

assert.equal(isMoreNavActive('pricebook'), true);
assert.equal(isMoreNavActive('mass_save'), true);
assert.equal(isMoreNavActive('settings'), true);
assert.equal(isMoreNavActive('podium'), true);
assert.equal(isMoreNavActive('estimates'), false);

// More stays collapsed by default unless a More item is active.
assert.equal(isMoreGroupOpen(false, 'estimates'), false);
assert.equal(isMoreGroupOpen(false, 'overview'), false);
assert.equal(isMoreGroupOpen(false, 'plumbing'), false);
assert.equal(isMoreGroupOpen(false, 'chat'), false);

// More auto-expands when Pricebook or any other More item is the active view.
assert.equal(isMoreGroupOpen(false, 'pricebook'), true);
assert.equal(isMoreGroupOpen(false, 'mass_save'), true);
assert.equal(isMoreGroupOpen(false, 'settings'), true);
assert.equal(isMoreGroupOpen(false, 'podium'), true);
assert.equal(isMoreGroupOpen(true, 'estimates'), true);

// Estimates no longer auto-expands for Pricebook.
assert.equal(isEstimatesGroupOpen(false, 'pricebook'), false);
assert.equal(isEstimatesGroupOpen(true, 'pricebook'), true);
assert.equal(isEstimatesGroupOpen(false, 'estimates'), true);

console.log('sidebarNav tests passed');
