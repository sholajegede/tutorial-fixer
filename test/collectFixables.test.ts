import test from 'node:test';
import assert from 'node:assert/strict';
import { collectFixables } from '../src/fix';
import type { CheckReport } from '../src/check';

const MD = [
  'Install:',
  '',
  '```bash',
  'npm install ghost-pkg',
  '```',
  '',
  '```ts',
  "import { a } from 'real-pkg';",
  'a(1);',
  '```',
  '',
  '```ts',
  "import { helper } from './not-shown';",
  'helper();',
  '```',
  '',
  '```jsx',
  '// layout.ts',
  '<Layout />',
  '```',
].join('\n');

function report(partial: Partial<CheckReport>): CheckReport {
  return {
    tool: 'tutorial-fixer',
    pipeline: '4',
    url: 'https://dev.to/u/a',
    title: 'A',
    slug: 'a',
    username: 'u',
    publishedAt: '2024-01-01T00:00:00Z',
    checkedAt: '2024-01-01T00:00:00Z',
    verdict: 'article-error',
    reason: null,
    coverage: { checked: 3, total: 3 },
    packages: [],
    infra: [],
    then: null,
    now: null,
    updateBreaks: [],
    culprit: null,
    culprits: [],
    articleErrors: [],
    typeDisagreements: [],
    missingContext: [],
    blocks: [],
    parsedNothingToCheck: [],
    bisectUntested: [],
    unplacedOther: [],
    duplicatePaths: [],
    unsupportedBlocks: 0,
    warnings: [],
    seconds: 1,
    ...partial,
  };
}

test('only update breaks and real article errors are fixable, not missing context', () => {
  const r = collectFixables(MD, report({
    updateBreaks: [{ block: 1, file: 'snippets/snippet-2.ts', line: 2, col: 1, code: 'TS2345', message: 'wrong args', pkg: 'real-pkg', thenVersion: '1.0.0', nowVersion: '2.0.0' }],
    articleErrors: [{ kind: 'type-error', block: 3, detail: 'snippets/snippet-4.tsx:1 TS2322: bad jsx prop' }],
    now: { installOk: true, installLog: '', typecheckOk: false, errors: [
      { file: 'snippets/snippet-3.ts', line: 1, col: 1, code: 'TS2307', message: "Cannot find module './not-shown' or its corresponding type declarations." },
    ] },
    missingContext: [{ block: 2, detail: 'local file not shown' }],
  }));
  assert.deepEqual(r.map((f) => f.index).sort(), [1, 3]);
  assert.match(r[0]!.errors[0]!, /UPDATE BREAK \(real-pkg 1\.0\.0 -> 2\.0\.0\)/);
  assert.match(r[1]!.errors[0]!, /ARTICLE ERROR \(type-error\)/);
  // timing tells the model whether the error was there at publish time
  assert.equal(r[0]!.timing, 'update-break');
  assert.equal(r[1]!.timing, 'wrong-when-published');
});

test('an install of a nonexistent package is fixable with the suggestion note', () => {
  const r = collectFixables(MD, report({
    articleErrors: [{ kind: 'unknown-package', block: null, detail: 'Unknown npm package "ghost-pkg" (referenced by the article)' }],
  }));
  assert.equal(r.length, 1);
  assert.equal(r[0]!.index, 0); // the bash block that names the package
  assert.match(r[0]!.note!, /exists on npm/);
  assert.equal(r[0]!.timing, 'wrong-when-published');
});

test('a mislabelled file block is fixable', () => {
  const r = collectFixables(MD, report({
    articleErrors: [{ kind: 'mislabelled-file', block: 3, detail: 'layout.ts contains JSX but is named .ts; checked as layout.tsx' }],
  }));
  assert.equal(r.length, 1);
  assert.equal(r[0]!.index, 3);
  assert.match(r[0]!.note!, /\.tsx/);
});

test('a report with only missing-context problems yields nothing to fix', () => {
  const r = collectFixables(MD, report({
    now: { installOk: true, installLog: '', typecheckOk: false, errors: [
      { file: 'snippets/snippet-3.ts', line: 1, col: 1, code: 'TS2307', message: "Cannot find module './not-shown' or its corresponding type declarations." },
    ] },
    missingContext: [{ block: 2, detail: 'local file not shown' }],
  }));
  assert.equal(r.length, 0);
});
