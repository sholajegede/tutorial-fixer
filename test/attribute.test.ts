import test from 'node:test';
import assert from 'node:assert/strict';
import { attributeArticleErrors } from '../src/fix';
import type { CheckReport, ArticleError } from '../src/check';

const MD = [
  'Install:',
  '',
  '```bash',
  'npm install @kinde-oss/kinde-auth-reac',
  '```',
  '',
  'Use it:',
  '',
  '```jsx',
  '<LoginLink>Sign in</LoginLink>',
  '```',
].join('\n');

function reportWith(errors: ArticleError[]): CheckReport {
  return {
    tool: 'tutorial-fixer',
    pipeline: '3',
    url: 'https://dev.to/u/a',
    title: 'A',
    slug: 'a',
    username: 'u',
    publishedAt: '2024-01-01T00:00:00Z',
    checkedAt: '2024-01-01T00:00:00Z',
    verdict: 'article-error',
    reason: null,
    coverage: { checked: 1, total: 1 },
    packages: [],
    infra: [],
    then: null,
    now: null,
    updateBreaks: [],
    culprit: null,
    culprits: [],
    articleErrors: errors,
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
  };
}

test('an unknown-package error is attributed to the block that names the package', () => {
  const r = attributeArticleErrors(
    reportWith([{ kind: 'unknown-package', block: null, detail: 'Unknown npm package "@kinde-oss/kinde-auth-reac" (referenced by the article)' }]),
    MD,
  );
  assert.deepEqual([...r.keys()], [0]); // the bash block
});

test('other article errors keep their block; type errors are excluded', () => {
  const r = attributeArticleErrors(
    reportWith([
      { kind: 'mislabelled-file', block: 1, detail: 'layout.ts contains JSX' },
      { kind: 'type-error', block: 1, detail: 'x.ts:1 TS2339: something' },
    ]),
    MD,
  );
  assert.equal(r.size, 1);
  assert.deepEqual([...r.get(1)!.map((e) => e.kind)], ['mislabelled-file']);
});

test('a scoped package name is attributed by plain inclusion, not word boundaries', () => {
  const r = attributeArticleErrors(
    reportWith([{ kind: 'unknown-package', block: null, detail: 'Unknown npm package "@kinde-oss/kinde-auth-reac" (referenced by the article)' }]),
    MD,
  );
  assert.equal(r.size, 1);
  assert.deepEqual([...r.keys()], [0]);
});
