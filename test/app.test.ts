import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import http, { request as httpRequest } from 'node:http';
import { createApp, listen, buildLibrary, parseFindParams, matchesCriteria, findMatches, renderReportFragment, renderRepairsFragment, type AppDeps } from '../src/app';
import { AppError } from '../src/errors';
import type { CheckReport } from '../src/check';
import type { DevArticle } from '../src/devApi';
import { repairSummary } from '../src/site';

function makeReport(slug: string, over: Partial<CheckReport> = {}): CheckReport {
  return {
    tool: 'tutorial-fixer',
    pipeline: '5',
    url: `https://dev.to/sholajegede/${slug}`,
    title: `Article ${slug}`,
    slug,
    username: 'sholajegede',
    publishedAt: '2026-01-01T00:00:00Z',
    checkedAt: '2026-01-02T00:00:00Z',
    verdict: 'article-error',
    reason: null,
    coverage: { checked: 2, total: 2 },
    packages: [{ name: 'pkg-a', then: '1.0.0', now: '2.0.0', changed: true }],
    infra: [],
    then: null,
    now: null,
    updateBreaks: [],
    culprit: null,
    culprits: [],
    articleErrors: [{ kind: 'type-error', block: 0, detail: "snippet-1.ts:3 TS2305: Module '\"pkg-a\"' has no exported member 'OldName'." }],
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

const FIX_REPORT = {
  url: 'https://dev.to/sholajegede/mine',
  slug: 'mine',
  title: 'Article mine',
  publishedAt: '2026-01-01T00:00:00Z',
  fixedAt: '2026-01-02T00:00:00Z',
  model: 'fake/model',
  found: 1,
  fixed: 1,
  needsHuman: 0,
  seconds: 2,
  blocks: [{ index: 0, status: 'fixed', before: "import { OldName } from 'pkg-a';", after: "import { NewName } from 'pkg-a';", reason: 'model reason', attempts: 1, feedbackLog: [], model: 'fake/model', tokens: 10, seconds: 1 }],
};

interface Ctx {
  url: string;
  server: http.Server;
  deps: AppDeps;
  dir: string;
  close: () => Promise<void>;
}

async function start(over: Partial<AppDeps> = {}): Promise<Ctx> {
  const dir = mkdtempSync(join(tmpdir(), 'tf-app-'));
  const reportsDir = join(dir, 'reports');
  const fixedDir = join(dir, 'fixed');
  const fontsDir = join(dir, 'fonts');
  mkdirSync(reportsDir);
  mkdirSync(fixedDir);
  mkdirSync(fontsDir);
  writeFileSync(join(fontsDir, 'x.woff2'), 'FONT');
  const deps: AppDeps = {
    runCheckFn: async () => makeReport('mine'),
    runFixFn: async () => FIX_REPORT as never,
    listByTagFn: async () => [],
    articleBodyFn: async () => ({ id: 0, title: '', slug: '', published_at: '', url: '' }),
    dockerReadyFn: async () => true,
    siteModelFn: () => ({
      stats: { myScanned: 49, myTested: 21, myWithProblems: 7, olderChecked: 15, olderBroken: 4, blocksRepaired: 7, blocksLeftHuman: 2 },
      breakdown: { my: { broken: 1, articleError: 6, noBreak: 14, couldNotCheck: 28, total: 49 }, older: { broken: 4, articleError: 1, noBreak: 5, couldNotCheck: 5, total: 15 } },
      hero: null,
      howOutputs: [],
      articles: [],
      generatedAt: '2026-01-02T00:00:00.000Z',
    }),
    fixConfiguredFn: () => true,
    reportsDir,
    fixedDir,
    fontsDir,
    findDelayMs: 0,
    ...over,
  };
  const { server } = createApp(deps);
  const port = await listen(server, 0);
  return {
    url: `http://127.0.0.1:${port}`,
    server,
    deps,
    dir,
    close: () => new Promise<void>((res) => server.close(() => res())).then(() => rmSync(dir, { recursive: true, force: true })),
  };
}

async function waitForJob(base: string, id: string, timeoutMs = 3000): Promise<{ status: string; events: Array<{ step: string; detail: string }>; result: any; error: string | null }> {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const r = await fetch(`${base}/api/jobs/${id}`);
    const job = (await r.json()) as { status: string };
    if (job.status !== 'running' || Date.now() > end) return job as never;
    await new Promise((res) => setTimeout(res, 20));
  }
}

test('pages and assets are served; unknown paths 404', async () => {
  const c = await start();
  try {
    for (const p of ['/', '/find', '/library', '/results', '/report/mine']) {
      const r = await fetch(c.url + p);
      assert.equal(r.status, 200);
      const text = await r.text();
      assert.ok(text.includes('id="docker-chip"'));
      assert.ok(text.includes('id="app"'));
    }
    const css = await fetch(c.url + '/app.css');
    assert.equal(css.status, 200);
    assert.ok((await css.text()).includes('--maroon'));
    const js = await fetch(c.url + '/app.js');
    assert.equal(js.status, 200);
    assert.ok((await js.text()).includes('/api/check'));
    assert.equal((await fetch(c.url + '/nope')).status, 404);
    const font = await fetch(c.url + '/fonts/x.woff2');
    assert.equal(font.status, 200);
    assert.equal(await font.text(), 'FONT');
    assert.equal((await fetch(c.url + '/fonts/..%2Fsecret')).status, 404);
    let status = await (await fetch(c.url + '/api/status')).json();
    for (let i = 0; i < 50 && status.docker === null; i++) {
      await new Promise((res) => setTimeout(res, 10));
      status = await (await fetch(c.url + '/api/status')).json();
    }
    assert.equal(status.docker, true);
    assert.equal(status.fixConfigured, true);
    assert.ok(typeof status.exampleUrl === 'string' && status.exampleUrl.includes('dev.to/sholajegede/add-billing'));
  } finally {
    await c.close();
  }
});

test('requests with a foreign Host or Origin are rejected', async () => {
  const c = await start();
  try {
    const port = new URL(c.url).port;
    const bad = await new Promise<number>((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port: Number(port), path: '/api/status', method: 'GET', headers: { Host: 'evil.example' } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(bad, 403);
    const badOrigin = await fetch(`${c.url}/api/status`, { headers: { Origin: 'http://evil.example' } });
    assert.equal(badOrigin.status, 403);
    const goodOrigin = await fetch(`${c.url}/api/status`, { headers: { Origin: `http://127.0.0.1:${port}` } });
    assert.equal(goodOrigin.status, 200);
  } finally {
    await c.close();
  }
});

test('state-changing endpoints accept POST only', async () => {
  const c = await start();
  try {
    assert.equal((await fetch(`${c.url}/api/check`)).status, 405);
    assert.equal((await fetch(`${c.url}/api/fix`)).status, 405);
    assert.equal((await fetch(`${c.url}/api/library`, { method: 'POST' })).status, 405);
  } finally {
    await c.close();
  }
});

test('only dev.to article links are accepted', async () => {
  const c = await start();
  try {
    const post = (body: unknown) => fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ url: 'https://example.com/a/b' })).status, 400);
    assert.equal((await post({ url: 'https://dev.to/onlyuser' })).status, 400);
    assert.equal((await post({ url: '' })).status, 400);
    assert.equal((await post({})).status, 400);
  } finally {
    await c.close();
  }
});

test('progress events stream into the job and the result carries the escaped html', async () => {
  const c = await start({
    runCheckFn: async (_url, opts) => {
      opts?.onProgress?.('fetch', 'article from DEV');
      opts?.onProgress?.('install', 'current copy');
      return makeReport('mine', { title: 'Safe <script>alert(1)</script> title' });
    },
  });
  try {
    const r = await fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/mine' }) });
    assert.equal(r.status, 202);
    const { jobId } = (await r.json()) as { jobId: string };
    const job = await waitForJob(c.url, jobId);
    assert.equal(job.status, 'done');
    assert.deepEqual(job.events.map((e) => e.step), ['fetch', 'install']);
    assert.equal(job.events[1]!.detail, 'current copy');
    assert.ok(job.result.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!job.result.html.includes('<script>alert(1)'));
    assert.equal(job.result.report.verdict, 'article-error');
  } finally {
    await c.close();
  }
});

test('reloading reconnects: the active job is listed while running, and only one manual job runs at a time', async () => {
  let release!: () => void;
  const gate = new Promise<void>((res) => { release = () => res(); });
  const c = await start({
    runCheckFn: async (_url, opts) => {
      opts?.onProgress?.('fetch', 'article from DEV');
      await gate;
      return makeReport('mine');
    },
  });
  try {
    const r = await fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/mine' }) });
    const { jobId } = (await r.json()) as { jobId: string };
    const active = (await (await fetch(`${c.url}/api/jobs/active`)).json()) as { jobs: Array<{ id: string; status: string; source: string }> };
    assert.equal(active.jobs.length, 1);
    assert.equal(active.jobs[0]!.id, jobId);
    assert.equal(active.jobs[0]!.status, 'running');
    // a second manual job is refused
    const second = await fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/other' }) });
    assert.equal(second.status, 409);
    // find checks are also refused while a manual job runs
    const findJob = await fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/other', source: 'find' }) });
    assert.equal(findJob.status, 409);
    release();
    const done = await waitForJob(c.url, jobId);
    assert.equal(done.status, 'done');
    const after = (await (await fetch(`${c.url}/api/jobs/active`)).json()) as { jobs: unknown[] };
    assert.equal(after.jobs.length, 0);
  } finally {
    await c.close();
  }
});

test('Find allows two checks at once and refuses a third', async () => {
  let releases: Array<() => void> = [];
  const c = await start({
    runCheckFn: async () => {
      await new Promise<void>((res) => releases.push(() => res()));
      return makeReport('mine');
    },
  });
  try {
    const post = (url: string) => fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url, source: 'find' }) });
    const a = await post('https://dev.to/someone/a');
    const b = await post('https://dev.to/someone/b');
    assert.equal(a.status, 202);
    assert.equal(b.status, 202);
    const third = await post('https://dev.to/someone/c');
    assert.equal(third.status, 409);
    releases.forEach((r) => r());
  } finally {
    await c.close();
  }
});

test('a failing check reports a clear error and the key never appears in responses', async () => {
  const c = await start({
    runCheckFn: async () => {
      throw new AppError('docker-unavailable', 'Docker is not installed or not responding. Start Docker and try again.');
    },
  });
  try {
    const r = await fetch(`${c.url}/api/check`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/mine' }) });
    const { jobId } = (await r.json()) as { jobId: string };
    const job = await waitForJob(c.url, jobId);
    assert.equal(job.status, 'error');
    assert.match(job.error ?? '', /Docker is not installed or not responding/);
    const statusText = await (await fetch(`${c.url}/api/status`)).text();
    assert.ok(!/FIREWORKS_API_KEY=/.test(statusText));
  } finally {
    await c.close();
  }
});

test('repair is refused with setup instructions when no API key is configured', async () => {
  const c = await start({ fixConfiguredFn: () => false });
  try {
    const r = await fetch(`${c.url}/api/fix`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/mine' }) });
    assert.equal(r.status, 400);
    const body = (await r.json()) as { error: string; message: string };
    assert.equal(body.error, 'fix-not-configured');
    assert.match(body.message, /FIREWORKS_API_KEY/);
  } finally {
    await c.close();
  }
});

test('repair job streams phases and returns diffs with copy and download hooks', async () => {
  const c = await start({
    runFixFn: async (_url, opts) => {
      opts?.onProgress?.('asking', 'block #1, attempt 1');
      opts?.onProgress?.('rechecking', 'block #1, attempt 1');
      opts?.onProgress?.('passed', 'block #1');
      return FIX_REPORT as never;
    },
  });
  try {
    const r = await fetch(`${c.url}/api/fix`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: 'https://dev.to/sholajegede/mine' }) });
    assert.equal(r.status, 202);
    const { jobId } = (await r.json()) as { jobId: string };
    const job = await waitForJob(c.url, jobId);
    assert.equal(job.status, 'done');
    assert.deepEqual(job.events.map((e) => e.step), ['asking', 'rechecking', 'passed']);
    assert.ok(job.result.html.includes('data-copy-block="0"'));
    assert.ok(job.result.html.includes('/api/download/mine'));
    assert.ok(job.result.html.includes('Wrong when published'));
    assert.ok(!job.result.html.includes('model reason'));
  } finally {
    await c.close();
  }
});

test('saved report endpoint returns the report, the fix and the html; unknown slug 404', async () => {
  const c = await start();
  try {
    writeFileSync(join(c.deps.reportsDir, 'mine.json'), JSON.stringify(makeReport('mine')));
    writeFileSync(join(c.deps.fixedDir, 'mine.json'), JSON.stringify(FIX_REPORT));
    const r = await fetch(`${c.url}/api/report/mine`);
    assert.equal(r.status, 200);
    const body = (await r.json()) as { report: CheckReport; fix: unknown; html: string };
    assert.equal(body.report.slug, 'mine');
    assert.ok(body.html.includes('Saved result from 2026-01-02'));
    assert.equal((await fetch(`${c.url}/api/report/missing`)).status, 404);
    assert.equal((await fetch(`${c.url}/api/report/..%2Fetc`)).status, 400);
  } finally {
    await c.close();
  }
});

test('download returns the repaired markdown as an attachment', async () => {
  const c = await start();
  try {
    writeFileSync(join(c.deps.fixedDir, 'mine.md'), '# Fixed article\n\nonly repaired blocks changed\n');
    const r = await fetch(`${c.url}/api/download/mine`);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-disposition') ?? '', /attachment; filename="mine\.md"/);
    assert.equal(await r.text(), '# Fixed article\n\nonly repaired blocks changed\n');
    assert.equal((await fetch(`${c.url}/api/download/nope`)).status, 404);
    assert.equal((await fetch(`${c.url}/api/download/..%2Fsecret`)).status, 400);
  } finally {
    await c.close();
  }
});

test('library lists saved checks with problems and repairs counts', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-lib-'));
  try {
    mkdirSync(join(dir, 'reports'));
    mkdirSync(join(dir, 'fixed'));
    writeFileSync(join(dir, 'reports', 'a.json'), JSON.stringify(makeReport('a', { title: 'Alpha', verdict: 'article-error' })));
    writeFileSync(join(dir, 'reports', 'b.json'), JSON.stringify(makeReport('b', { title: 'Beta', verdict: 'broken-by-updates', articleErrors: [], updateBreaks: [{ block: 0, file: 'x.ts', line: 1, col: 1, code: 'TS2305', message: 'm', pkg: 'p', thenVersion: '1', nowVersion: '2' }] })));
    writeFileSync(join(dir, 'fixed', 'a.json'), JSON.stringify(FIX_REPORT));
    const lib = buildLibrary(join(dir, 'reports'), join(dir, 'fixed'));
    assert.equal(lib.length, 2);
    const a = lib.find((e) => e.slug === 'a')!;
    assert.equal(a.problems, 1);
    assert.equal(a.repairs, 1);
    const b = lib.find((e) => e.slug === 'b')!;
    assert.equal(b.problems, 1);
    assert.equal(b.repairs, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('find parameters: defaults, caps and validation', () => {
  const def = parseFindParams(new URLSearchParams('tag=Zod'));
  assert.deepEqual(def, { tag: 'zod', words: [], before: null, limit: 5 });
  const capped = parseFindParams(new URLSearchParams('tag=zod&limit=99&title=Build a Schema&before=2024-06-01'));
  assert.ok(!('error' in capped));
  if (!('error' in capped)) {
    assert.equal(capped.limit, 15);
    assert.deepEqual(capped.words, ['build', 'a', 'schema']);
    assert.equal(capped.before, '2024-06-01');
  }
  assert.ok('error' in parseFindParams(new URLSearchParams('')));
  assert.ok('error' in parseFindParams(new URLSearchParams('tag=zod&before=not-a-date')));
  assert.equal(matchesCriteria({ title: 'Build a Schema with Zod', published_at: '2023-05-01T00:00:00Z' }, { tag: 'zod', words: ['schema'], before: '2024-01-01', limit: 5 }), true);
  assert.equal(matchesCriteria({ title: 'Build a Schema', published_at: '2025-05-01T00:00:00Z' }, { tag: 'zod', words: [], before: '2024-01-01', limit: 5 }), false);
  assert.equal(matchesCriteria({ title: 'Something else', published_at: '2023-05-01T00:00:00Z' }, { tag: 'zod', words: ['schema'], before: null, limit: 5 }), false);
});

test('find keeps only articles with JS/TS code that imports npm packages, respects the limit and tolerates failures', async () => {
  const meta = (id: number, title: string, date: string): DevArticle => ({ id, title, slug: `s${id}`, published_at: date, url: `https://dev.to/u/s${id}`, user: { username: 'u' }, positive_reactions_count: id });
  const bodies: Record<number, string> = {
    1: '```ts\nimport { z } from "zod";\nconst s = z.string();\n```',
    2: '```ts\nconst x = 1;\n```',
    3: '```bash\nnpm install zod\n```',
    4: '```ts\nimport { a } from "pkg-a";\n```',
    5: '```js\nimport fs from "fs";\n```',
  };
  const deps = {
    listByTagFn: async () => [meta(1, 'Zod one', '2023-01-01T00:00:00Z'), meta(2, 'Zod two', '2023-02-01T00:00:00Z'), meta(3, 'Zod three', '2023-03-01T00:00:00Z'), meta(4, 'Zod four', '2023-04-01T00:00:00Z'), meta(5, 'Zod five', '2023-05-01T00:00:00Z')],
    articleBodyFn: async (id: number) => {
      if (id === 4) throw new AppError('http-error', 'HTTP 429');
      return { id, title: '', slug: '', published_at: '', url: '', body_markdown: bodies[id] ?? '' };
    },
  } as never as AppDeps;
  const { matches, skipped } = await findMatches({ tag: 'zod', words: [], before: null, limit: 5 }, deps);
  assert.deepEqual(matches.map((m) => m.id), [1]);
  assert.equal(skipped, 1);
  assert.deepEqual(matches[0]!.packages, ['zod']);
  const limited = await findMatches({ tag: 'zod', words: [], before: null, limit: 1 }, deps);
  assert.equal(limited.matches.length, 1);
  const none = await findMatches({ tag: 'zod', words: ['nomatch'], before: null, limit: 5 }, deps);
  assert.equal(none.matches.length, 0);
});

test('find endpoint returns matches and validates the tag', async () => {
  const c = await start({
    listByTagFn: async () => [{ id: 1, title: 'Zod guide', slug: 'zod-guide', published_at: '2023-01-01T00:00:00Z', url: 'https://dev.to/u/zod-guide', user: { username: 'u' }, positive_reactions_count: 3 }],
    articleBodyFn: async () => ({ id: 1, title: 'Zod guide', slug: 'zod-guide', published_at: '2023-01-01T00:00:00Z', url: 'https://dev.to/u/zod-guide', body_markdown: '```ts\nimport { z } from "zod";\nz.string();\n```' }),
  });
  try {
    const r = await (await fetch(`${c.url}/api/find?tag=zod&limit=3`)).json();
    assert.equal(r.matches.length, 1);
    assert.equal(r.matches[0].slug, 'zod-guide');
    assert.equal((await fetch(`${c.url}/api/find?tag=`)).status, 400);
    const empty = await (await fetch(`${c.url}/api/find?tag=zod&title=nomatch`)).json();
    assert.equal(empty.matches.length, 0);
  } finally {
    await c.close();
  }
});

test('escaping: report fragments escape every piece of article content', () => {
  const evil = makeReport('evil', {
    title: 'Title <img src=x onerror=alert(1)>',
    url: 'https://dev.to/u/evil"><script>alert(2)</script>',
    articleErrors: [{ kind: 'type-error', block: 0, detail: "a.ts:1 TS2305: Module '<script>bad()</script>' has no exported member 'X'." }],
    typeDisagreements: [{ block: 0, detail: '<b>td</b>' }],
    missingContext: [{ block: 0, detail: '<i>mc</i>' }],
  });
  const html = renderReportFragment(evil, null);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('Title &lt;img src=x onerror=alert(1)&gt;'));
  assert.ok(html.includes('&lt;script&gt;bad()&lt;/script&gt;'));
  assert.ok(html.includes('&lt;b&gt;td&lt;/b&gt;'));
  assert.ok(html.includes('&lt;i&gt;mc&lt;/i&gt;'));
  const fix = { ...FIX_REPORT, blocks: [{ ...FIX_REPORT.blocks[0], before: 'const a = "<script>x</script>";', after: 'const a = "<b>ok</b>";' }] };
  const rep = renderRepairsFragment(makeReport('evil'), fix as never);
  assert.ok(!rep.includes('<script>x'));
  assert.ok(rep.includes('&lt;script&gt;x&lt;/script&gt;'));
  assert.ok(!rep.includes('<b>ok</b>'));
  assert.ok(rep.includes('&lt;b&gt;ok&lt;/b&gt;'));
});

test('repair summaries never end with two full stops', () => {
  const a = {
    slug: 's',
    title: '',
    url: '',
    date: '',
    verdict: 'article-error' as const,
    coverage: { checked: 1, total: 1 },
    versions: [],
    problems: [{ kind: 'wrong-when-published' as const, file: 'a.ts', line: 1, message: "TS2339: Property 'x' does not exist on type 'Y'.", pkg: null, thenVersion: null, nowVersion: null }],
    repairs: [],
  };
  const r = { block: 0, status: 'fixed' as const, reason: null, summary: '', diff: [{ t: '-' as const, text: 'x' }, { t: '+' as const, text: 'y' }] };
  const s = repairSummary(a, r);
  assert.ok(!s.includes('..'), s);
  assert.ok(s.endsWith('.'));
});

test('docker status is cached: pages never wait for it and the probe runs once', async () => {
  let calls = 0;
  let resolve!: (v: boolean) => void;
  const c = await start({
    dockerReadyFn: () => {
      calls++;
      return new Promise<boolean>((res) => { resolve = res; });
    },
  });
  try {
    const t0 = Date.now();
    const first = await (await fetch(c.url + '/api/status')).json();
    assert.ok(Date.now() - t0 < 1000, 'status must answer without waiting for Docker');
    assert.equal(first.docker, null);
    const second = await (await fetch(c.url + '/api/status')).json();
    assert.equal(second.docker, null);
    assert.equal(calls, 1, 'the probe is not re-run while one is in flight');
    resolve(true);
    let status = first;
    for (let i = 0; i < 50 && status.docker === null; i++) {
      await new Promise((res) => setTimeout(res, 10));
      status = await (await fetch(c.url + '/api/status')).json();
    }
    assert.equal(status.docker, true);
    assert.equal(calls, 1);
  } finally {
    await c.close();
  }
});

test('library sorts articles with real problems first, then by most recent', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-lib2-'));
  try {
    mkdirSync(join(dir, 'reports'));
    mkdirSync(join(dir, 'fixed'));
    const mk = (slug: string, title: string, checkedAt: string, problems: number) =>
      writeFileSync(join(dir, 'reports', `${slug}.json`), JSON.stringify(makeReport(slug, {
        title,
        checkedAt,
        articleErrors: problems > 0 ? [{ kind: 'type-error', block: 0, detail: 'a.ts:1 TS2305: x' }] : [],
      })));
    mk('clean-new', 'Clean newest', '2026-03-01T00:00:00Z', 0);
    mk('clean-old', 'Clean old', '2026-01-01T00:00:00Z', 0);
    mk('bad-old', 'Bad old', '2026-02-01T00:00:00Z', 1);
    mk('bad-new', 'Bad new', '2026-04-01T00:00:00Z', 1);
    const lib = buildLibrary(join(dir, 'reports'), join(dir, 'fixed'));
    assert.deepEqual(lib.map((e) => e.slug), ['bad-new', 'bad-old', 'clean-new', 'clean-old']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('report fragments use readable verdict labels', () => {
  const html = renderReportFragment(makeReport('mine', { verdict: 'article-error' }), null);
  assert.ok(html.includes('Wrong when published'));
  assert.ok(!html.includes('Article error —'));
  const clean = renderReportFragment(makeReport('mine', { verdict: 'no-break-found', articleErrors: [] }), null);
  assert.ok(clean.includes('No break found'));
});
