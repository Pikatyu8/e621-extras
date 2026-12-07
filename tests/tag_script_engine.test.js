const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../scripts/tag_script/engine.js');

const makePost = (tags, extra = {}) => E.postDataFromApi({
  id: 1, tag_string: tags, ...extra
});

test('conditional add and plain tags', () => {
  assert.equal(E.runTagScript(makePost('cat'), '[if cat, feline] dog'), 'feline dog');
});

test('negated condition', () => {
  assert.equal(E.runTagScript(makePost('cat'), '[if -dog, no_dog]'), 'no_dog');
  assert.equal(E.runTagScript(makePost('cat dog'), '[if -dog, no_dog]'), '');
});

test('multi-term AND condition with positive and negative tags', () => {
  assert.equal(E.runTagScript(makePost('cat mammal'), '[if cat mammal -dog, feline]'), 'feline');
  assert.equal(E.runTagScript(makePost('cat'), '[if cat mammal -dog, feline]'), '');
});

test('[reset] removes all current tags and discards prior diffs', () => {
  assert.equal(E.runTagScript(makePost('a b'), 'old_diff [reset] new_tag'), '-a -b new_tag');
  assert.equal(E.runTagScript(makePost('a b'), '[reset]'), '-a -b');
});

test('empty or whitespace script returns empty diff', () => {
  assert.equal(E.runTagScript(makePost('cat'), '   '), '');
});

test('malformed [if] without comma is ignored', () => {
  assert.equal(E.runTagScript(makePost('cat'), '[if cat] dog'), 'dog');
});

test('postDataFromApi accepts tags grouped by category', () => {
  const p = E.postDataFromApi({ id: 2, tags: { general: ['a'], species: ['b'] } });
  assert.equal(p.id, 2);
  assert.deepEqual([...p.tagsSet], ['a', 'b']);
});