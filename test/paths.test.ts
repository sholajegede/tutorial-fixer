import test from 'node:test';
import assert from 'node:assert/strict';
import { extractCodeBlocks } from '../src/extract';
import { resolveBlockPath } from '../src/paths';

function resolve(md: string) {
  const { blocks } = extractCodeBlocks(md);
  assert.equal(blocks.length, 1);
  return resolveBlockPath(blocks[0]!, md);
}

test('path in the fence info string', () => {
  const r = resolve('prose\n```ts src/index.ts\nconst a: number = 1;\n```');
  assert.deepEqual(r, { path: 'src/index.ts', source: 'fence-info' });
});

test('path in a first-line comment', () => {
  const r = resolve('prose\n```js\n// file: utils/date.js\nmodule.exports = 1;\n```');
  assert.deepEqual(r, { path: 'utils/date.js', source: 'first-line-comment' });
});

test('shell block path from a # comment', () => {
  const r = resolve('prose\n```sh\n# deploy.sh\nset -e\n```');
  assert.deepEqual(r, { path: 'deploy.sh', source: 'first-line-comment' });
});

test('backticked filename in the preceding text', () => {
  const r = resolve('Create `server.js` and add:\n\n```js\nhttp.createServer()\n```');
  assert.deepEqual(r, { path: 'server.js', source: 'preceding-text' });
});

test('filename in the nearest preceding heading', () => {
  const filler = 'Some long prose without a filename. '.repeat(12);
  const r = resolve(`# Intro\n\n## Updating app.tsx\n\n${filler}\n\n\`\`\`tsx\nexport default 1;\n\`\`\``);
  assert.deepEqual(r, { path: 'app.tsx', source: 'heading' });
});

test('first-line comment beats preceding text', () => {
  const r = resolve('Open `old.js`:\n\n```js\n// real.js\n1;\n```');
  assert.equal(r.path, 'real.js');
  assert.equal(r.source, 'first-line-comment');
});

test('a ts-labeled block may point at a .tsx file', () => {
  const r = resolve('prose\n```ts\n// app/dashboard/page.tsx\nexport default function Page() { return <div />; }\n```');
  assert.deepEqual(r, { path: 'app/dashboard/page.tsx', source: 'first-line-comment' });
});

test('next.js dynamic route segments keep their brackets', () => {
  const r = resolve('prose\n```ts\n// app/api/auth/[kindeAuth]/route.ts\nexport const GET = () => {};\n```');
  assert.deepEqual(r, { path: 'app/api/auth/[kindeAuth]/route.ts', source: 'first-line-comment' });
});

test('no signal means unplaced, never a guess', () => {
  const r = resolve('Here is the code:\n\n```js\nconsole.log(1);\n```');
  assert.deepEqual(r, { path: null, source: null });
});

test('rejects traversal paths', () => {
  const r = resolve('Edit `../evil.js`:\n\n```js\n1;\n```');
  assert.equal(r.path, null);
});

test('extension family must match the block language', () => {
  const r = resolve('See `config.json`:\n\n```js\nconsole.log(1);\n```');
  assert.equal(r.path, null);
});

test('json block can be placed as package.json', () => {
  const r = resolve('Your `package.json`:\n\n```json\n{"name": "x"}\n```');
  assert.equal(r.path, 'package.json');
  assert.equal(r.source, 'preceding-text');
});

test('ignores filenames inside string literals of preceding code', () => {
  const r = resolve("const p = require('./data.json')\n\n```js\nconsole.log(1);\n```");
  assert.equal(r.path, null);
});
