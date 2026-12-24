import assert from 'node:assert/strict';
import {
  inAppEstimateListPath,
  inAppEstimatePath,
  inAppEstimateUrl,
  isInAppEstimatesPath,
  publicEstimatePath,
  publicEstimateUrl,
  readInAppEstimateId,
  readPublicEstimateToken,
} from '../src/utils/estimateUrls.ts';

const BASE = 'https://dispatchflow-hvac-production.up.railway.app';

assert.equal(publicEstimatePath('share-token'), '/estimate/share-token');
assert.equal(inAppEstimatePath('gbb_abc123'), '/estimates/gbb_abc123');
assert.equal(inAppEstimatePath(''), '/estimates');
assert.equal(inAppEstimateListPath(), '/estimates');
assert.equal(publicEstimateUrl(`${BASE}/`, 'share-token'), `${BASE}/estimate/share-token`);
assert.equal(inAppEstimateUrl(`${BASE}/`, 'gbb_abc123'), `${BASE}/estimates/gbb_abc123`);

assert.equal(readPublicEstimateToken('/estimate/share-token'), 'share-token');
assert.equal(readPublicEstimateToken('/estimate/share-token/'), 'share-token');
assert.equal(readPublicEstimateToken('/estimates/gbb_abc123'), '');
assert.equal(readPublicEstimateToken('/api/estimates/gbb_abc123'), '');

assert.equal(isInAppEstimatesPath('/estimates'), true);
assert.equal(isInAppEstimatesPath('/estimates/'), true);
assert.equal(isInAppEstimatesPath('/estimates/gbb_abc123'), true);
assert.equal(isInAppEstimatesPath('/estimate/share-token'), false);
assert.equal(isInAppEstimatesPath('/api/estimates/gbb_abc123'), false);

assert.equal(readInAppEstimateId('/estimates/gbb_abc123'), 'gbb_abc123');
assert.equal(readInAppEstimateId('/estimates/gbb_abc123/'), 'gbb_abc123');
assert.equal(readInAppEstimateId('/estimates'), '');
assert.equal(readInAppEstimateId('/estimates/'), '');
assert.equal(readInAppEstimateId('/estimate/share-token'), '');
assert.equal(readInAppEstimateId('/api/estimates/gbb_abc123'), '');
assert.equal(readInAppEstimateId('/estimates/gbb%2Fabc'), 'gbb/abc');

assert.equal(
  inAppEstimateUrl(BASE, 'gbb_abc123').includes('/estimate/'),
  false
);
assert.equal(
  publicEstimateUrl(BASE, 'share-token').includes('/estimates/'),
  false
);

console.log('estimateUrls tests passed');
