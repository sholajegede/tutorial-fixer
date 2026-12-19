import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCodeBlocks } from '../src/extract';

test('extracts a js block with exact replacement span', () => {
  const md = 'intro\n```js\nconst a = 1;\n```\nend';
  const { blocks, unsupportedCount } = extractCodeBlocks(md);
  assert.equal(unsupportedCount, 0);
  assert.equal(blocks.length, 1);
  const b = blocks[0]!;
  assert.equal(b.lang, 'js');
  assert.equal(b.code, 'const a = 1;');
  assert.equal(b.line, 2);
  assert.equal(md.slice(b.start, b.end), '```js\nconst a = 1;\n```\n');
});

test('maps language aliases', () => {
  const md = '```typescript\nlet x: number;\n```\n```shell\nls\n```\n```json\n{}\n```';
  const { blocks } = extractCodeBlocks(md);
  assert.deepEqual(blocks.map((b) => b.lang), ['ts', 'shell', 'json']);
});

test('supports tilde fences and indented fences', () => {
  const md = '~~~ts\nconst a = 1;\n~~~\n\n- item\n  ```js\n  b()\n  ```\n';
  const { blocks } = extractCodeBlocks(md);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0]!.lang, 'ts');
  assert.equal(blocks[0]!.code, 'const a = 1;');
  assert.equal(blocks[1]!.lang, 'js');
  assert.equal(blocks[1]!.code, '  b()');
});

test('counts unsupported languages without emitting blocks', () => {
  const md = '```python\nprint(1)\n```\n```ruby\nputs 1\n```';
  const { blocks, unsupportedCount } = extractCodeBlocks(md);
  assert.equal(blocks.length, 0);
  assert.equal(unsupportedCount, 2);
});

test('handles an unterminated fence', () => {
  const md = '```js\nconst a = 1;';
  const { blocks } = extractCodeBlocks(md);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0]!.code, 'const a = 1;');
  assert.equal(blocks[0]!.end, md.length);
});

test('keeps block order and indices across many blocks', () => {
  const md = '```js\na\n```\ntext\n```ts\nb\n```\n```sh\nc\n```';
  const { blocks } = extractCodeBlocks(md);
  assert.deepEqual(blocks.map((b) => b.index), [0, 1, 2]);
  assert.deepEqual(blocks.map((b) => b.code), ['a', 'b', 'c']);
});

test('keeps fence info string', () => {
  const md = '```js title="app.js"\nconsole.log(1)\n```';
  const { blocks } = extractCodeBlocks(md);
  assert.equal(blocks[0]!.fenceInfo, 'js title="app.js"');
});
