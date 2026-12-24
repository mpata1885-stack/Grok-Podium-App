import assert from 'node:assert/strict';
import { nextAutoGrowHeight, resizeTextareaToContent } from '../src/utils/autoGrowTextarea.ts';

assert.equal(nextAutoGrowHeight(0, 36), 36);
assert.equal(nextAutoGrowHeight(20, 36), 36);
assert.equal(nextAutoGrowHeight(36, 36), 36);
assert.equal(nextAutoGrowHeight(88.2, 36), 89);
assert.equal(nextAutoGrowHeight(Number.NaN, 56), 56);

{
  const el = {
    scrollHeight: 124,
    offsetHeight: 38,
    clientHeight: 36,
    style: { height: '36px' },
  };
  assert.equal(resizeTextareaToContent(el, 36), 126);
  assert.equal(el.style.height, '126px');
}

{
  const el = {
    scrollHeight: 18,
    style: { height: '140px' },
  };
  assert.equal(resizeTextareaToContent(el, 56), 56);
  assert.equal(el.style.height, '56px');
}

assert.equal(resizeTextareaToContent(null, 36), 36);

console.log('Auto-grow textarea height tests passed.');
