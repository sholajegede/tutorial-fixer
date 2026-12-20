import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildSiteModel, renderSite, lineDiff, htmlEscape } from '../src/site';
import type { CheckReport } from '../src/check';

function makeReport(slug: string, over: Partial<CheckReport>): CheckReport {
  return {
    tool: 'tutorial-fixer',
    pipeline: '4',
    url: `https://dev.to/sholajegede/${slug}`,
    title: `Article ${slug}`,
    slug,
    username: 'sholajegede',
    publishedAt: '2026-01-01T00:00:00Z',
    checkedAt: '2026-01-01T00:00:00Z',
    verdict: 'no-break-found',
    reason: null,
    coverage: { checked: 1, total: 1 },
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
    ...over,
  };
}

function fixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tf-site-'));
  const reports = join(dir, 'reports');
  const fixed = join(dir, 'fixed');
  mkdirSync(reports);
  mkdirSync(fixed);

  writeFileSync(
    join(reports, 'summary.json'),
    JSON.stringify({
      totals: { selected: 3 },
      articles: [
        { slug: 'mine-broken', verdict: 'broken-by-updates', coverage: '3/3' },
        { slug: 'mine-clean', verdict: 'no-break-found', coverage: '2/2' },
        { slug: 'mine-empty', verdict: 'could-not-check', coverage: '3/3' },
      ],
    }),
  );
  writeFileSync(
    join(reports, 'summary-older-tutorials.json'),
    JSON.stringify({
      totals: { selected: 2 },
      articles: [
        { slug: 'other-tutorial', verdict: 'broken-by-updates', coverage: '5/5' },
        { slug: 'other-fine', verdict: 'no-break-found', coverage: '0/0' },
      ],
    }),
  );
  writeFileSync(join(reports, 'mine-broken.json'), JSON.stringify(makeReport('mine-broken', {
    title: 'Bad <script>alert("x")</script> Article',
    verdict: 'broken-by-updates',
    updateBreaks: [{ block: 1, file: 'app/page.tsx', line: 7, col: 1, code: 'TS2305', message: 'Module has no exported member <b>Evil</b>', pkg: 'lottie-react', thenVersion: '2.4.1', nowVersion: '3.1.2' }],
  })));
  writeFileSync(join(reports, 'mine-clean.json'), JSON.stringify(makeReport('mine-clean', {})));
  writeFileSync(join(reports, 'mine-empty.json'), JSON.stringify(makeReport('mine-empty', { verdict: 'could-not-check', coverage: { checked: 0, total: 0 } })));
  writeFileSync(join(reports, 'other-tutorial.json'), JSON.stringify(makeReport('other-tutorial', {
    title: 'Secret Other Tutorial',
    username: 'someoneelse',
    url: 'https://dev.to/someoneelse/other-tutorial',
    verdict: 'broken-by-updates',
  })));
  writeFileSync(
    join(fixed, 'mine-broken.json'),
    JSON.stringify({
      slug: 'mine-broken',
      fixed: 1,
      needsHuman: 0,
      blocks: [{ index: 1, status: 'fixed', before: 'const a = "<script>bad()</script>";', after: 'const a = "<span>ok</span>";', reason: 'uses the current API <b>safely</b>' }],
    }),
  );
  writeFileSync(
    join(fixed, 'other-tutorial.json'),
    JSON.stringify({
      slug: 'other-tutorial',
      fixed: 2,
      needsHuman: 1,
      blocks: [{ index: 0, status: 'fixed', before: 'OTHERWRITERSECRET();', after: 'OTHERWRITERFIXED();', reason: 'other writer reason' }],
    }),
  );
  return dir;
}

test('page numbers are computed from the saved JSON', () => {
  const dir = fixture();
  try {
    const model = buildSiteModel({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed') });
    assert.deepEqual(model.stats, {
      myScanned: 3,
      myTested: 2,
      myWithProblems: 1,
      olderChecked: 2,
      olderBroken: 1,
      blocksRepaired: 3,
      blocksLeftHuman: 1,
    });
    // "Tested" counts rows with a verdict, not rows with coverage: mine-empty
    // has coverage 3/3 but could-not-check, so it is excluded and tested +
    // could-not-check = scanned.
    const couldNotCheck = 1; // the fixture summary has one could-not-check row
    assert.equal(model.stats.myTested + couldNotCheck, model.stats.myScanned);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('all article content is escaped before reaching the page', () => {
  const dir = fixture();
  try {
    const model = buildSiteModel({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed') });
    const { html } = renderSite(model);
    assert.ok(html.includes('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;'));
    assert.ok(html.includes('&lt;b&gt;Evil&lt;/b&gt;'));
    assert.ok(html.includes('&lt;script&gt;bad()&lt;/script&gt;'));
    assert.ok(html.includes('&lt;b&gt;safely&lt;/b&gt;'));
    assert.ok(!html.includes('alert("x")<'));
    assert.ok(!/<script>alert/.test(html));
    assert.ok(!html.includes('<b>Evil</b>'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('privacy: other writers appear as totals only, never titles, slugs or code', () => {
  const dir = fixture();
  try {
    const model = buildSiteModel({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed') });
    const { html } = renderSite(model);
    assert.equal(model.articles.length, 1);
    assert.equal(model.articles[0]!.slug, 'mine-broken');
    for (const banned of ['other-tutorial', 'Secret Other Tutorial', 'someoneelse', 'OTHERWRITERSECRET', 'OTHERWRITERFIXED', 'other writer reason']) {
      assert.ok(!html.includes(banned), `page leaks other-writer data: ${banned}`);
    }
    // their results still count toward the totals
    assert.equal(model.stats.olderBroken, 1);
    assert.equal(model.stats.blocksRepaired, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('lineDiff marks removed, added and shared lines', () => {
  const d = lineDiff('const a = 1;\nkeep();\nconst b = 2;', 'const a = 1;\nkeep();\nconst b = 3;');
  assert.deepEqual(
    d.map((x) => `${x.t}${x.text}`),
    [' const a = 1;', ' keep();', '-const b = 2;', '+const b = 3;'],
  );
});

test('htmlEscape covers the dangerous characters', () => {
  assert.equal(htmlEscape(`<a href="x" class='y'>&</a>`), '&lt;a href=&quot;x&quot; class=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
});
