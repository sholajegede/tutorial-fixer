import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { buildSite, buildSiteModel, renderSite, lineDiff, htmlEscape, repairSummary } from '../src/site';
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
    assert.ok(html.includes('Broken by an update: Module has no exported member &lt;b&gt;Evil&lt;/b&gt;.'));
    assert.ok(!html.includes('alert("x")<'));
    assert.ok(!/<script>alert/.test(html));
    assert.ok(!html.includes('<b>Evil</b>'));
    // the model's own reason is not rendered on the page
    assert.ok(!html.includes('uses the current API'));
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

function fixtureTwo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'tf-site2-'));
  const reports = join(dir, 'reports');
  const fixed = join(dir, 'fixed');
  mkdirSync(reports);
  mkdirSync(fixed);
  writeFileSync(join(reports, 'summary.json'), JSON.stringify({
    totals: { selected: 2 },
    articles: [
      { slug: 'mine-one', verdict: 'article-error', coverage: '2/2' },
      { slug: 'mine-three', verdict: 'article-error', coverage: '3/3' },
    ],
  }));
  writeFileSync(join(reports, 'summary-older-tutorials.json'), JSON.stringify({
    totals: { selected: 2 },
    articles: [
      { slug: 'other-a', verdict: 'broken-by-updates', coverage: '5/5' },
      { slug: 'other-b', verdict: 'no-break-found', coverage: '1/1' },
    ],
  }));
  writeFileSync(join(reports, 'mine-one.json'), JSON.stringify(makeReport('mine-one', {
    verdict: 'article-error',
    articleErrors: [{ kind: 'type-error', block: 0, detail: 'snippet-1.ts:1 TS2305: Module \'"pkg"\' has no exported member \'OldName\'.' }],
  })));
  writeFileSync(join(reports, 'mine-three.json'), JSON.stringify(makeReport('mine-three', {
    verdict: 'article-error',
    articleErrors: [{ kind: 'type-error', block: 0, detail: 'snippet-1.ts:1 TS2305: Module \'"pkg"\' has no exported member \'A\'.' }],
  })));
  writeFileSync(join(fixed, 'mine-one.json'), JSON.stringify({
    slug: 'mine-one', fixed: 1, needsHuman: 0,
    blocks: [{ index: 0, status: 'fixed', before: 'import { OldName } from "pkg";', after: 'import { NewName } from "pkg";', reason: 'model reason' }],
  }));
  writeFileSync(join(fixed, 'mine-three.json'), JSON.stringify({
    slug: 'mine-three', fixed: 3, needsHuman: 0,
    blocks: [
      { index: 0, status: 'fixed', before: 'import { A } from "pkg";', after: 'import { B } from "pkg";', reason: 'r1' },
      { index: 1, status: 'fixed', before: 'const x = 1;', after: 'const x = 2;', reason: 'r2' },
      { index: 2, status: 'fixed', before: 'const y = 1;', after: 'const y = 2;', reason: 'r3' },
    ],
  }));
  writeFileSync(join(fixed, 'other-tutorial.json'), JSON.stringify({
    slug: 'other-a', fixed: 2, needsHuman: 1,
    blocks: [{ index: 0, status: 'fixed', before: 'OTHERSECRET();', after: 'OTHERFIXED();', reason: 'other' }],
  }));
  return dir;
}

test('articles with repairs come first, most repairs at the top', () => {
  const dir = fixtureTwo();
  try {
    const model = buildSiteModel({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed') });
    assert.deepEqual(model.articles.map((a) => a.slug), ['mine-three', 'mine-one']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a repair summary is built from the saved error and diff, never from the model reason', () => {
  const dir = fixtureTwo();
  try {
    const model = buildSiteModel({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed') });
    const three = model.articles[0]!;
    const one = model.articles[1]!;
    assert.ok(one.repairs[0]!.summary.includes('Wrong when published'));
    assert.ok(one.repairs[0]!.summary.includes("has no exported member 'OldName'"));
    assert.ok(one.repairs[0]!.summary.includes('changes OldName to NewName'));
    assert.ok(!one.repairs[0]!.summary.includes('model reason'));
    assert.ok(!three.repairs.some((r) => r.summary.includes('r1')));
    // "broken by an update" wording appears only for broken-by-updates articles
    assert.ok(!one.repairs[0]!.summary.includes('Broken by an update'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fresh copy: site builds from examples/ when reports/ is missing, without touching examples/', () => {
  const dir = fixtureTwo();
  try {
    const examplesDir = join(dir, 'examples');
    const out1 = join(dir, 'site1');
    const first = buildSite({ reportsDir: join(dir, 'reports'), fixedDir: join(dir, 'fixed'), outDir: out1, examplesDir });
    assert.equal(first.fromExamples, false);
    assert.ok(existsSync(join(examplesDir, 'summary.json')));
    assert.ok(existsSync(join(examplesDir, 'reports', 'mine-three.json')));
    const summary = JSON.parse(readFileSync(join(examplesDir, 'summary.json'), 'utf8'));
    assert.equal(summary.my.stats.scanned, 2);
    assert.equal(summary.my.verdicts.articleError, 2);
    assert.equal(summary.older.checked, 2);
    assert.equal(summary.older.broken, 1);
    assert.ok(!JSON.stringify(summary).includes('other-a'), 'older tutorials are totals only');

    const snapshot = () => readdirSync(join(examplesDir, 'reports')).map((f) => f + ':' + readFileSync(join(examplesDir, 'reports', f), 'utf8')).join('|');
    const before = snapshot();
    const out2 = join(dir, 'site2');
    const second = buildSite({ reportsDir: join(dir, 'no-reports'), fixedDir: join(dir, 'no-fixed'), outDir: out2, examplesDir });
    assert.equal(second.fromExamples, true);
    assert.deepEqual(second.model.stats, first.model.stats);
    assert.deepEqual(second.model.breakdown, first.model.breakdown);
    assert.equal(readFileSync(join(out1, 'index.html'), 'utf8'), readFileSync(join(out2, 'index.html'), 'utf8'));
    assert.equal(snapshot(), before, 'examples/ must not be modified when building from it');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
