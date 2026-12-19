import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeArticle } from '../src/analyze';

test('billing-article regression: packages are collected even when no block has a path', () => {
  const md = [
    'Install the SDK:',
    '```bash',
    'npm install @kinde-oss/kinde-auth-reac',
    '```',
    'Then wrap your app:',
    '```jsx',
    '<KindeProvider>children</KindeProvider>',
    '```',
    'Component version:',
    '```jsx',
    '<LoginLink>Sign In</LoginLink>',
    '```',
  ].join('\n');
  const a = analyzeArticle(md);
  assert.equal(a.placed.length, 0);
  assert.equal(a.unplacedCode.length, 2);
  assert.equal(a.codeBlockTotal, 2);
  assert.equal(a.hasInstallCommand, true);
  assert.deepEqual([...a.pkgRefs.keys()], ['@kinde-oss/kinde-auth-reac']);
});

test('dependencies are read from package.json blocks', () => {
  const md = [
    'Your `package.json`:',
    '```json',
    JSON.stringify({ dependencies: { express: '^4.17.0', dotenv: '16.0.0' }, devDependencies: { nodemon: '^2.0.0' } }),
    '```',
  ].join('\n');
  const a = analyzeArticle(md);
  assert.equal(a.codeBlockTotal, 0);
  assert.deepEqual(
    [...a.pkgRefs.values()],
    [
      { name: 'express', source: 'package.json' },
      { name: 'dotenv', pinned: '16.0.0', source: 'package.json' },
      { name: 'nodemon', source: 'package.json' },
    ],
  );
});

test('imports are recorded per block for snippet import injection', () => {
  const md = [
    '```jsx',
    "import { LoginLink } from 'pkg-a';",
    '<LoginLink />',
    '```',
    '```jsx',
    '<LoginLink />',
    '```',
  ].join('\n');
  const a = analyzeArticle(md);
  assert.equal(a.unplacedCode.length, 2);
  const first = a.importsByBlockIndex.get(a.unplacedCode[0]!.index)!;
  assert.equal(first[0]!.module, 'pkg-a');
  assert.deepEqual(first[0]!.bindings, ['LoginLink']);
});

test('prose-only markdown has no code and no install command', () => {
  const a = analyzeArticle('Just words, no code.\n\n> npm install is mentioned but not in a fence.');
  assert.equal(a.codeBlockTotal, 0);
  assert.equal(a.hasInstallCommand, false);
  assert.equal(a.pkgRefs.size, 0);
});
