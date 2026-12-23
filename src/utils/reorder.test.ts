import assert from 'node:assert/strict';
import { moveItem, moveItemById } from './reorder.ts';

assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 0, 2), ['b', 'c', 'a', 'd']);
assert.deepEqual(moveItem(['a', 'b', 'c', 'd'], 3, 0), ['d', 'a', 'b', 'c']);
assert.deepEqual(moveItem(['a', 'b', 'c'], 1, 1), ['a', 'b', 'c']);
assert.deepEqual(moveItem(['a', 'b'], -1, 0), ['a', 'b']);
assert.deepEqual(moveItem(['a', 'b'], 0, 4), ['a', 'b']);

const lines = [
  { id: 'one', name: 'Outdoor unit' },
  { id: 'two', name: 'Indoor head' },
  { id: 'three', name: 'Line set' },
];
assert.deepEqual(
  moveItemById(lines, 'three', 0, (item) => item.id).map((item) => item.id),
  ['three', 'one', 'two']
);
assert.deepEqual(
  moveItemById(lines, 'missing', 1, (item) => item.id).map((item) => item.id),
  ['one', 'two', 'three']
);

console.log('Line item reorder tests passed.');
