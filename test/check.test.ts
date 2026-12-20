import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCheck } from '../src/check';

test('a block that parses but tests no npm package does not count as checked', async () => {
  const md = [
    'Some local code:',
    '',
    '```js',
    'function add(a, b) { return a + b; }',
    'console.log(add(1, 2));',
    '```',
  ].join('\n');
  const prev = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'tf-check-'));
  process.chdir(dir);
  try {
    const report = await runCheck('https://dev.to/someone/local-only', {
      article: {
        id: 1,
        title: 'Local only',
        slug: 'local-only',
        username: 'someone',
        publishedAt: '2023-01-01T00:00:00Z',
        bodyMarkdown: md,
      },
    });
    assert.equal(report.verdict, 'could-not-check');
    assert.equal(report.reason, 'no code block tests an imported npm package');
    assert.deepEqual(report.coverage, { checked: 0, total: 0 });
    assert.equal(report.parsedNothingToCheck.length, 1);
    assert.equal(report.blocks[0]!.mode, 'parsed-nothing-to-check');
  } finally {
    process.chdir(prev);
    rmSync(dir, { recursive: true, force: true });
  }
});

test('an import of a package that is not on npm is missing context, not an article error', async () => {
  const md = [
    'Use the helper:',
    '',
    '```ts',
    "import { validateEmail } from '@utils/email-validator';",
    'validateEmail("a@b.com");',
    '```',
  ].join('\n');
  const prev = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'tf-check-'));
  process.chdir(dir);
  // No network in tests: the registry answers 404 for the ghost package, and
  // any other URL fails loudly.
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://registry.npmjs.org/') && decodeURIComponent(url).endsWith('/@utils/email-validator')) {
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404, headers: { 'content-type': 'application/json' } });
    }
    throw new Error(`unexpected network request in test: ${url}`);
  }) as typeof fetch;
  try {
    const report = await runCheck('https://dev.to/someone/ghost-import', {
      article: {
        id: 2,
        title: 'Ghost import',
        slug: 'ghost-import',
        username: 'someone',
        publishedAt: '2023-01-01T00:00:00Z',
        bodyMarkdown: md,
      },
    });
    assert.equal(report.articleErrors.length, 0);
    assert.equal(report.missingContext.length, 1);
    assert.match(report.missingContext[0]!.detail, /@utils\/email-validator/);
    assert.equal(report.verdict, 'could-not-check');
  } finally {
    globalThis.fetch = realFetch;
    process.chdir(prev);
    rmSync(dir, { recursive: true, force: true });
  }
});
