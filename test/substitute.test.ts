import test from 'node:test';
import assert from 'node:assert/strict';
import { substituteBlock } from '../src/substitute';

const MD = [
  'Intro text here.',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  'Middle text.',
  '',
  '```ts',
  'const b: number = 2;',
  '```',
  '',
  'End.',
].join('\n');

test('substituting a block changes only that block', () => {
  const r = substituteBlock(MD, 1, 'const b: number = 3;');
  assert.equal(r.ok, true);
  assert.equal(
    r.markdown,
    MD.replace('const b: number = 2;', 'const b: number = 3;'),
  );
});

test('substituting the first block keeps the rest identical', () => {
  const r = substituteBlock(MD, 0, 'const a = 42;');
  assert.equal(r.ok, true);
  assert.equal(r.markdown.slice(r.markdown.indexOf('Middle text.')), MD.slice(MD.indexOf('Middle text.')));
  assert.equal(r.markdown.slice(0, r.markdown.indexOf('```js')), MD.slice(0, MD.indexOf('```js')));
});

test('a fix containing a fence marker is rejected', () => {
  const r = substituteBlock(MD, 0, 'const a = 1;\n```js\nsneaky\n```');
  assert.equal(r.ok, false);
  assert.equal(r.markdown, MD);
});

test('an unknown block index is rejected', () => {
  const r = substituteBlock(MD, 7, 'anything');
  assert.equal(r.ok, false);
});

test('substitution preserves the indentation of an indented fence', () => {
  const md = '- list\n\n  ```js\n  const a = 1;\n  ```\n';
  const r = substituteBlock(md, 0, 'const a = 2;');
  assert.equal(r.ok, true);
  assert.equal(r.markdown, '- list\n\n  ```js\nconst a = 2;\n  ```\n');
});
