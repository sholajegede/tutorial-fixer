import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { runCheck, type CheckReport, type RunCheckOptions } from './check';
import { runFix, type FixReportFile, type RunFixOptions } from './fix';
import { parseDevUrl, listArticlesByTag, fetchArticleBody, type DevArticle } from './devApi';
import { analyzeArticle } from './analyze';
import { dockerReady } from './docker';
import { buildSiteModel, htmlEscape, lineDiff, repairSummary, diffHtml, OWNER, GITHUB_URL, type SiteModel, type SiteArticle } from './site';
import { THEME_CSS } from './theme';
import { loadEnv } from './env';
import { AppError } from './errors';

const EXAMPLE_URL = 'https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md';

export interface JobEvent {
  step: string;
  detail: string;
  at: number;
}

export interface Job {
  id: string;
  kind: 'check' | 'fix';
  url: string;
  source: 'manual' | 'find';
  status: 'running' | 'done' | 'error';
  events: JobEvent[];
  result: unknown;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
}

export interface LibraryEntry {
  slug: string;
  title: string;
  username: string;
  publishedAt: string;
  checkedAt: string;
  verdict: string;
  problems: number;
  repairs: number;
}

export interface FindMatch {
  id: number;
  slug: string;
  url: string;
  title: string;
  username: string;
  publishedAt: string;
  reactions: number;
  codeBlocks: number;
  packages: string[];
}

export interface FindParams {
  tag: string;
  words: string[];
  before: string | null;
  limit: number;
}

export interface AppDeps {
  runCheckFn: (url: string, opts?: RunCheckOptions) => Promise<CheckReport>;
  runFixFn: (url: string, opts?: RunFixOptions) => Promise<FixReportFile>;
  listByTagFn: (tag: string) => Promise<DevArticle[]>;
  articleBodyFn: (id: number) => Promise<DevArticle>;
  dockerReadyFn: () => Promise<boolean>;
  siteModelFn: () => SiteModel;
  fixConfiguredFn: () => boolean;
  reportsDir: string;
  fixedDir: string;
  fontsDir: string;
  findDelayMs?: number;
}

export function defaultDeps(): AppDeps {
  const cwd = process.cwd();
  return {
    runCheckFn: runCheck,
    runFixFn: runFix,
    listByTagFn: listArticlesByTag,
    articleBodyFn: fetchArticleBody,
    dockerReadyFn: dockerReady,
    siteModelFn: () => buildSiteModel({}),
    fixConfiguredFn: () => {
      try {
        loadEnv('FIREWORKS_API_KEY');
        return true;
      } catch {
        return false;
      }
    },
    reportsDir: join(cwd, 'reports'),
    fixedDir: join(cwd, 'fixed'),
    fontsDir: join(cwd, 'site', 'fonts'),
    findDelayMs: 250,
  };
}

// ------------------------------------------------------------ pure helpers

export function buildLibrary(reportsDir: string, fixedDir: string): LibraryEntry[] {
  const out: LibraryEntry[] = [];
  if (!existsSync(reportsDir)) return out;
  for (const f of readdirSync(reportsDir).filter((x) => x.endsWith('.json') && !x.startsWith('summary'))) {
    try {
      const r = JSON.parse(readFileSync(join(reportsDir, f), 'utf8')) as CheckReport;
      if (typeof r.slug !== 'string' || typeof r.verdict !== 'string') continue;
      let repairs = 0;
      const fp = join(fixedDir, `${r.slug}.json`);
      if (existsSync(fp)) {
        const fx = JSON.parse(readFileSync(fp, 'utf8')) as { blocks?: Array<{ status: string }> };
        repairs = (fx.blocks ?? []).filter((b) => b.status === 'fixed').length;
      }
      out.push({
        slug: r.slug,
        title: r.title,
        username: r.username,
        publishedAt: r.publishedAt,
        checkedAt: r.checkedAt,
        verdict: r.verdict,
        problems: (r.articleErrors?.length ?? 0) + (r.updateBreaks?.length ?? 0),
        repairs,
      });
    } catch {
      // skip unreadable report
    }
  }
  out.sort((a, b) => (b.problems > 0 ? 1 : 0) - (a.problems > 0 ? 1 : 0) || b.checkedAt.localeCompare(a.checkedAt));
  return out;
}

export function parseFindParams(q: URLSearchParams): FindParams | { error: string } {
  const tag = (q.get('tag') ?? '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]{0,40}$/.test(tag)) return { error: 'Enter a DEV tag (letters, numbers and dashes).' };
  const words = (q.get('title') ?? '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  const beforeRaw = (q.get('before') ?? '').trim();
  let before: string | null = null;
  if (beforeRaw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(beforeRaw) || Number.isNaN(Date.parse(beforeRaw))) return { error: 'The date must look like YYYY-MM-DD.' };
    before = beforeRaw;
  }
  const limitRaw = Number(q.get('limit') ?? '5');
  const limit = Number.isFinite(limitRaw) ? Math.min(15, Math.max(1, Math.floor(limitRaw))) : 5;
  return { tag, words, before, limit };
}

export function matchesCriteria(a: { title: string; published_at: string }, p: FindParams): boolean {
  if (p.before && a.published_at.slice(0, 10) > p.before) return false;
  const t = a.title.toLowerCase();
  return p.words.every((w) => t.includes(w));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function findMatches(params: FindParams, deps: AppDeps): Promise<{ matches: FindMatch[]; skipped: number }> {
  const list = await deps.listByTagFn(params.tag);
  const filtered = list.filter((a) => matchesCriteria(a, params));
  const matches: FindMatch[] = [];
  let skipped = 0;
  for (const meta of filtered) {
    if (matches.length >= params.limit) break;
    if (deps.findDelayMs) await sleep(deps.findDelayMs);
    let body: DevArticle;
    try {
      body = await deps.articleBodyFn(meta.id);
    } catch {
      skipped++;
      continue;
    }
    const an = analyzeArticle(body.body_markdown ?? '');
    if (an.codeBlockTotal === 0 || an.pkgRefs.size === 0) continue;
    const username = meta.user?.username ?? '';
    matches.push({
      id: meta.id,
      slug: meta.slug,
      url: meta.url || `https://dev.to/${username}/${meta.slug}`,
      title: meta.title,
      username,
      publishedAt: meta.published_at,
      reactions: meta.positive_reactions_count ?? 0,
      codeBlocks: an.codeBlockTotal,
      packages: [...an.pkgRefs.keys()].slice(0, 8),
    });
  }
  return { matches, skipped };
}

function articleLike(report: CheckReport | null, slug: string): SiteArticle {
  if (!report) {
    return { slug, title: '', url: '', date: '', verdict: 'article-error', coverage: { checked: 0, total: 0 }, versions: [], problems: [], repairs: [] };
  }
  const problems = [
    ...report.updateBreaks.map((b) => ({
      kind: 'update-break' as const,
      file: b.file,
      line: b.line,
      message: b.message,
      pkg: b.pkg,
      thenVersion: b.thenVersion,
      nowVersion: b.nowVersion,
    })),
    ...report.articleErrors.map((ae) => {
      if (ae.kind === 'unknown-package') {
        return { kind: 'wrong-when-published' as const, file: 'install command', line: null, message: ae.detail, pkg: null, thenVersion: null, nowVersion: null };
      }
      const m = /^(.+?)(?::(\d+))? (TS\d+): (.*)$/.exec(ae.detail);
      return {
        kind: 'wrong-when-published' as const,
        file: m ? m[1]! : ae.detail,
        line: m ? Number(m[2]) : null,
        message: m ? `${m[3]}: ${m[4]}` : ae.detail,
        pkg: null,
        thenVersion: null,
        nowVersion: null,
      };
    }),
  ];
  return {
    slug: report.slug,
    title: report.title,
    url: report.url,
    date: report.publishedAt.slice(0, 10),
    verdict: report.verdict === 'broken-by-updates' ? 'broken-by-updates' : 'article-error',
    coverage: { checked: report.coverage.checked, total: report.coverage.total },
    versions: [],
    problems,
    repairs: [],
  };
}

const VERDICT_TEXT: Record<string, string> = {
  'broken-by-updates': 'Broken by updates',
  'article-error': 'Wrong when published',
  'no-break-found': 'No break found',
  'could-not-check': 'Could not check',
};

// ------------------------------------------------------------ HTML fragments

export function renderRepairsFragment(report: CheckReport | null, fix: FixReportFile): string {
  const a = articleLike(report, fix.slug);
  const rows = fix.blocks
    .map((b) => {
      const diff = b.status === 'fixed' && b.after !== null ? lineDiff(b.before, b.after) : [];
      const rep = { block: b.index, status: (b.status === 'fixed' ? 'fixed' : 'needs-a-human') as 'fixed' | 'needs-a-human', reason: b.reason, summary: '', diff };
      rep.summary = repairSummary(a, rep);
      const head = b.status === 'fixed' ? `Block #${b.index + 1} — repaired` : `Block #${b.index + 1} — left for a human`;
      const body = b.status === 'fixed' ? diffHtml(diff, `Repair diff for block ${b.index + 1}`) : '';
      const actions =
        b.status === 'fixed'
          ? `<div class="row-actions"><button type="button" class="btn btn-line-dark btn-sm" data-copy-block="${b.index}"><span class="arr" aria-hidden="true">→</span>Copy fixed block</button></div>`
          : '';
      return `<div class="repair">
        <div class="repair-head">${htmlEscape(head)}</div>
        <div class="repair-reason">${htmlEscape(rep.summary)}</div>
        ${body}${actions}
      </div>`;
    })
    .join('\n');
  const download =
    fix.fixed > 0
      ? `<div class="repair-actions"><a class="btn btn-fill" href="/api/download/${htmlEscape(fix.slug)}" download><span class="arr" aria-hidden="true">→</span>Download updated article</a></div>`
      : '';
  return `<section class="result-block"><h3 class="sub-label">Repairs</h3>${rows}${download}</section>`;
}

export function renderReportFragment(report: CheckReport, fix: FixReportFile | null, opts: { savedDate?: string } = {}): string {
  const verdict = report.verdict;
  const tagCls = verdict === 'broken-by-updates' ? 'tag-break' : verdict === 'article-error' ? 'tag-wrong' : 'tag-ok';
  const versions = report.packages.filter((p) => p.changed);
  const versionRows = versions
    .map((p) => `<tr><td class="mono">${htmlEscape(p.name)}</td><td class="mono">${htmlEscape(p.then)}</td><td class="mono">${htmlEscape(p.now)}</td></tr>`)
    .join('');
  const breakRows = report.updateBreaks
    .map(
      (b) => `<div class="problem">
        <div class="problem-head"><span class="tag tag-break">broken by an update</span><code class="loc">${htmlEscape(b.file)}${b.line ? `:${b.line}` : ''}</code></div>
        <div class="problem-msg">${htmlEscape(b.message)}</div>
        <div class="pkg"><span class="k">package</span> ${htmlEscape(b.pkg ?? '—')} <span class="ver">${htmlEscape(b.thenVersion ?? '?')} → ${htmlEscape(b.nowVersion ?? '?')}</span></div>
      </div>`,
    )
    .join('');
  const errRows = report.articleErrors
    .map(
      (ae) => `<div class="problem">
        <div class="problem-head"><span class="tag tag-wrong">wrong when published</span></div>
        <div class="problem-msg">${htmlEscape(ae.detail)}</div>
      </div>`,
    )
    .join('');
  const realCount = report.updateBreaks.length + report.articleErrors.length;
  const tdRows = report.typeDisagreements.map((e) => `<li>${htmlEscape(e.detail)}</li>`).join('');
  const mcRows = report.missingContext.map((e) => `<li>${htmlEscape(e.detail)}</li>`).join('');
  const saved = opts.savedDate ? `<div class="saved-banner">Saved result from ${htmlEscape(opts.savedDate)}</div>` : '';
  return `${saved}
  <div class="result-head">
    <h2 class="result-title">${htmlEscape(report.title)}</h2>
    <div class="row-meta"><span class="tag ${tagCls}">${htmlEscape(VERDICT_TEXT[verdict] ?? verdict)}</span><span class="mono row-date">${htmlEscape(report.publishedAt.slice(0, 10))}</span><a class="mono" href="${htmlEscape(report.url)}">${htmlEscape(report.url)}</a></div>
  </div>
  <div class="result-line"><span class="k">Blocks checked</span> <span class="mono">${report.coverage.checked} of ${report.coverage.total}</span>${report.reason ? ` · ${htmlEscape(report.reason)}` : ''}</div>
  ${versions.length > 0 ? `<h3 class="sub-label">Package versions — then and now</h3><table class="vtable"><thead><tr><th>package</th><th>at publish</th><th>now</th></tr></thead><tbody>${versionRows}</tbody></table>` : ''}
  ${realCount > 0 ? `<h3 class="sub-label">Real problems (${realCount})</h3>${breakRows}${errRows}` : '<div class="ok-line">No real problems found.</div>'}
  ${report.typeDisagreements.length > 0 ? `<details class="minor"><summary>Type disagreements — not counted (${report.typeDisagreements.length})</summary><ul>${tdRows}</ul></details>` : ''}
  ${report.missingContext.length > 0 ? `<details class="minor"><summary>Missing context — not counted (${report.missingContext.length})</summary><ul>${mcRows}</ul></details>` : ''}
  ${realCount > 0 ? `<div class="repair-actions"><button type="button" class="btn btn-fill" data-action="repair"><span class="arr" aria-hidden="true">→</span>Repair</button><span class="hint" id="repair-hint"></span></div>` : ''}
  ${fix ? renderRepairsFragment(report, fix) : ''}`;
}

// ------------------------------------------------------------ server

const STEP_LABELS: Record<string, string> = {
  fetch: 'Fetch article',
  blocks: 'Read code blocks',
  versions: 'Find versions',
  install: 'Install',
  typecheck: 'Type check',
  compare: 'Compare',
  bisect: 'Find the breaking package',
  model: 'Check the model',
  repair: 'Repair',
  asking: 'Asking the model',
  rechecking: 'Re-checking',
  passed: 'Passed',
  'needs-human': 'Needs a human',
};

function readJsonBody(req: http.IncomingMessage, limit = 64 * 1024): Promise<Record<string, unknown> | null> {
  return new Promise((resolve) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > limit) {
        req.destroy();
        resolve(null);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
        resolve(v && typeof v === 'object' ? (v as Record<string, unknown>) : null);
      } catch {
        resolve(null);
      }
    });
    req.on('error', () => resolve(null));
  });
}

const SLUG_RE = /^[a-z0-9_-]{1,200}$/;

export function createApp(deps: AppDeps): { server: http.Server; jobs: Map<string, Job> } {
  const jobs = new Map<string, Job>();
  let seq = 0;

  // Docker status is cached: probed once at startup, refreshed in the background,
  // and served to pages without ever making a request wait for Docker.
  let dockerKnown: boolean | null = null;
  let dockerCheckedAt = 0;
  let dockerInFlight: Promise<void> | null = null;
  const refreshDocker = (): Promise<void> => {
    if (dockerInFlight) return dockerInFlight;
    dockerInFlight = deps
      .dockerReadyFn()
      .then((ok) => {
        dockerKnown = ok;
      })
      .catch(() => {
        dockerKnown = false;
      })
      .then(() => {
        dockerCheckedAt = Date.now();
        dockerInFlight = null;
      });
    return dockerInFlight;
  };
  void refreshDocker();
  const dockerTimer = setInterval(() => {
    void refreshDocker();
  }, 15_000);
  dockerTimer.unref?.();

  const running = () => [...jobs.values()].filter((j) => j.status === 'running');
  const pushEvent = (job: Job) => (step: string, detail?: string) => {
    if (job.events.length < 400) job.events.push({ step, detail: detail ?? '', at: Date.now() });
  };

  function startJob(kind: 'check' | 'fix', url: string, source: 'manual' | 'find', work: (job: Job) => Promise<void>): Job {
    seq += 1;
    const job: Job = {
      id: `${Date.now().toString(36)}-${seq}`,
      kind,
      url,
      source,
      status: 'running',
      events: [],
      result: null,
      error: null,
      startedAt: Date.now(),
      finishedAt: null,
    };
    jobs.set(job.id, job);
    work(job).then(
      () => {
        job.status = 'done';
        job.finishedAt = Date.now();
      },
      (e: unknown) => {
        job.status = 'error';
        job.finishedAt = Date.now();
        job.error = e instanceof AppError ? e.message : `Unexpected error: ${e instanceof Error ? e.message : String(e)}`;
      },
    );
    // keep the job map small
    if (jobs.size > 100) {
      const oldest = [...jobs.values()].filter((j) => j.status !== 'running').sort((a, b) => a.startedAt - b.startedAt)[0];
      if (oldest) jobs.delete(oldest.id);
    }
    return job;
  }

  function loadFix(slug: string): FixReportFile | null {
    const p = join(deps.fixedDir, `${slug}.json`);
    if (!existsSync(p)) return null;
    try {
      return JSON.parse(readFileSync(p, 'utf8')) as FixReportFile;
    } catch {
      return null;
    }
  }

  function send(res: http.ServerResponse, status: number, body: unknown, type = 'application/json; charset=utf-8'): void {
    const text: string | Buffer = typeof body === 'string' ? body : Buffer.isBuffer(body) ? body : JSON.stringify(body);
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(text);
  }

  const server = http.createServer((req, res) => {
    void handle(req, res).catch(() => send(res, 500, { error: 'Internal error' }));
  });
  server.on('close', () => clearInterval(dockerTimer));

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const port = (server.address() as AddressInfo | null)?.port ?? 0;
    const host = (req.headers.host ?? '').toLowerCase();
    const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (!allowedHosts.includes(host)) return send(res, 403, { error: 'Forbidden host.' });
    const origin = req.headers.origin;
    if (origin && !allowedHosts.some((h) => origin === `http://${h}`)) return send(res, 403, { error: 'Forbidden origin.' });

    const url = new URL(req.url ?? '/', `http://${allowedHosts[0]}`);
    const path = url.pathname;
    const method = req.method ?? 'GET';

    // static shell + assets
    if (method === 'GET' || method === 'HEAD') {
      if (path === '/' || path === '/find' || path === '/library' || path === '/results' || path.startsWith('/report/')) {
        return send(res, 200, shellHtml(), 'text/html; charset=utf-8');
      }
      if (path === '/app.css') return send(res, 200, THEME_CSS + APP_CSS, 'text/css; charset=utf-8');
      if (path === '/app.js') return send(res, 200, CLIENT_JS, 'application/javascript; charset=utf-8');
      if (path.startsWith('/fonts/')) {
        const name = path.slice('/fonts/'.length);
        if (!/^[A-Za-z0-9._-]+$/.test(name)) return send(res, 404, { error: 'Not found.' });
        const file = join(deps.fontsDir, name);
        if (!existsSync(file)) return send(res, 404, { error: 'Not found.' });
        const type = name.endsWith('.woff2') ? 'font/woff2' : 'text/plain; charset=utf-8';
        return send(res, 200, readFileSync(file), type);
      }
    }

    // API
    if (path === '/api/status') {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      if (dockerKnown === null || Date.now() - dockerCheckedAt > 10_000) void refreshDocker();
      return send(res, 200, { docker: dockerKnown, fixConfigured: deps.fixConfiguredFn(), exampleUrl: EXAMPLE_URL });
    }

    if (path === '/api/jobs/active') {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      return send(res, 200, { jobs: running() });
    }

    if (path.startsWith('/api/jobs/')) {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      const job = jobs.get(path.slice('/api/jobs/'.length));
      if (!job) return send(res, 404, { error: 'No such job.' });
      return send(res, 200, job);
    }

    if (path === '/api/check') {
      if (method !== 'POST') return send(res, 405, { error: 'Use POST.' });
      const body = await readJsonBody(req);
      const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
      const source = body?.source === 'find' ? 'find' : 'manual';
      try {
        parseDevUrl(rawUrl);
      } catch (e) {
        return send(res, 400, { error: e instanceof AppError ? e.message : 'Only dev.to article links are accepted.' });
      }
      const act = running();
      if (source === 'manual') {
        if (act.length > 0) return send(res, 409, { error: 'busy', message: 'Another check or repair is still running. Wait for it to finish.' });
      } else {
        if (act.some((j) => j.source === 'manual')) return send(res, 409, { error: 'busy', message: 'A check or repair is still running. Wait for it to finish.' });
        if (act.length >= 2) return send(res, 409, { error: 'busy', message: 'Two Find checks are already running. Wait for one to finish.' });
      }
      const job = startJob('check', rawUrl, source, async (j) => {
        const report = await deps.runCheckFn(rawUrl, { onProgress: pushEvent(j) });
        const fix = loadFix(report.slug);
        j.result = { report, html: renderReportFragment(report, fix, {}), fixBlocks: fix ? fix.blocks : [] };
      });
      return send(res, 202, { jobId: job.id });
    }

    if (path === '/api/fix') {
      if (method !== 'POST') return send(res, 405, { error: 'Use POST.' });
      const body = await readJsonBody(req);
      const rawUrl = typeof body?.url === 'string' ? body.url.trim() : '';
      try {
        parseDevUrl(rawUrl);
      } catch (e) {
        return send(res, 400, { error: e instanceof AppError ? e.message : 'Only dev.to article links are accepted.' });
      }
      if (!deps.fixConfiguredFn()) {
        return send(res, 400, { error: 'fix-not-configured', message: 'Repair needs a Fireworks API key. Add FIREWORKS_API_KEY=... to the .env file in the project folder and try again.' });
      }
      if (running().length > 0) return send(res, 409, { error: 'busy', message: 'Another check or repair is still running. Wait for it to finish.' });
      const job = startJob('fix', rawUrl, 'manual', async (j) => {
        const fix = await deps.runFixFn(rawUrl, { onProgress: pushEvent(j) });
        let report: CheckReport | null = null;
        try {
          report = JSON.parse(readFileSync(join(deps.reportsDir, `${fix.slug}.json`), 'utf8')) as CheckReport;
        } catch {
          report = null;
        }
        j.result = { fix, html: renderRepairsFragment(report, fix) };
      });
      return send(res, 202, { jobId: job.id });
    }

    if (path.startsWith('/api/report/')) {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      const slug = path.slice('/api/report/'.length);
      if (!SLUG_RE.test(slug)) return send(res, 400, { error: 'Bad slug.' });
      const rp = join(deps.reportsDir, `${slug}.json`);
      if (!existsSync(rp)) return send(res, 404, { error: 'No saved report for this article.' });
      try {
        const report = JSON.parse(readFileSync(rp, 'utf8')) as CheckReport;
        const fix = loadFix(slug);
        return send(res, 200, { report, fix, html: renderReportFragment(report, fix, { savedDate: report.checkedAt.slice(0, 10) }) });
      } catch {
        return send(res, 500, { error: 'The saved report could not be read.' });
      }
    }

    if (path === '/api/library') {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      return send(res, 200, { entries: buildLibrary(deps.reportsDir, deps.fixedDir), owner: OWNER });
    }

    if (path === '/api/results') {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      try {
        const m = deps.siteModelFn();
        return send(res, 200, { stats: m.stats, breakdown: m.breakdown, generatedAt: m.generatedAt });
      } catch (e) {
        return send(res, 500, { error: e instanceof Error ? e.message : 'No saved results yet.' });
      }
    }

    if (path === '/api/find') {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      const params = parseFindParams(url.searchParams);
      if ('error' in params) return send(res, 400, { error: params.error });
      try {
        const { matches, skipped } = await findMatches(params, deps);
        return send(res, 200, { matches, skipped });
      } catch (e) {
        return send(res, 502, { error: e instanceof AppError ? e.message : 'Could not reach the DEV API.' });
      }
    }

    if (path.startsWith('/api/download/')) {
      if (method !== 'GET') return send(res, 405, { error: 'Use GET.' });
      const slug = path.slice('/api/download/'.length);
      if (!SLUG_RE.test(slug)) return send(res, 400, { error: 'Bad slug.' });
      const fp = join(deps.fixedDir, `${slug}.md`);
      if (!existsSync(fp)) return send(res, 404, { error: 'No repaired article saved for this slug.' });
      const text = readFileSync(fp, 'utf8');
      res.writeHead(200, {
        'content-type': 'text/markdown; charset=utf-8',
        'content-disposition': `attachment; filename="${slug}.md"`,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(text);
      return;
    }

    if (path.startsWith('/api/')) {
      const known = ['/api/status', '/api/check', '/api/fix', '/api/library', '/api/results', '/api/find', '/api/jobs/active'];
      if (known.includes(path) || path.startsWith('/api/jobs/') || path.startsWith('/api/report/') || path.startsWith('/api/download/')) {
        return send(res, 405, { error: 'Method not allowed.' });
      }
      return send(res, 404, { error: 'Not found.' });
    }
    return send(res, 404, { error: 'Not found.' });
  }

  return { server, jobs };
}

function shellHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tutorial-fixer</title>
<link rel="stylesheet" href="/app.css">
</head>
<body>
<a class="skip" href="#app">Skip to content</a>
<nav class="nav" aria-label="Main">
  <div class="wrap nav-row">
    <a class="brand" href="/">tutorial-fixer</a>
    <div class="nav-links" id="nav-links">
      <a href="/" data-nav="check">Check</a>
      <a href="/find" data-nav="find">Find</a>
      <a href="/library" data-nav="library">Library</a>
      <a href="/results" data-nav="results">Results</a>
    </div>
    <span class="chip" id="docker-chip" role="status">Docker: checking…</span>
  </div>
</nav>
<main id="app" class="wrap app-main"></main>
<footer class="foot app-foot">
  <div class="wrap foot-row">
    <span class="mono">Type checks code. Doesn't run it.</span>
    <span class="foot-meta mono">tutorial-fixer${GITHUB_URL ? ` · <a href="${htmlEscape(GITHUB_URL)}" rel="noopener">GitHub</a>` : ''}</span>
  </div>
</footer>
<script id="app-config" type="application/json">${JSON.stringify({ exampleUrl: EXAMPLE_URL }).replace(/</g, '\\u003c')}</script>
<script src="/app.js"></script>
</body>
</html>`;
}

const APP_CSS = `
body { min-height: 100vh; display: flex; flex-direction: column; }
.nav, .foot { flex: none; }
.app-main { padding-top: 34px; padding-bottom: 56px; flex: 1 0 auto; width: 100%; }
.chip { font-family: var(--mono); font-size: 12.5px; padding: 4px 10px; border: 1px dashed rgba(246,227,208,.4); color: #f7e6d8; white-space: nowrap; }
.chip.ok { color: #a9e6b5; border-color: rgba(169,230,181,.5); }
.chip.bad { color: #ffb3a0; border-color: rgba(255,179,160,.5); }
.nav-links a[aria-current="page"] { border-bottom-color: var(--accent); color: #fff; }
.app-foot { margin-top: 0; }
.page-title { font-family: var(--serif); font-weight: 300; font-size: clamp(26px, 3.4vw, 40px); line-height: 1.08; margin: 0 0 18px; letter-spacing: -0.01em; }
.page-title .h-b { color: var(--faded); }
.panel { background: var(--maroon); border: 1px solid var(--maroon-3); color: #f7e6d8; padding: 16px 18px; }
.panel .mono { color: #f7e6d8; }
.form-row { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-end; margin-bottom: 18px; }
.field { display: flex; flex-direction: column; gap: 6px; flex: 1 1 220px; min-width: 0; }
.field label { font-family: var(--mono); font-size: 13px; color: var(--muted); }
.field input, .field select { font: 16px/1.4 var(--sans); color: var(--ink); background: #fff8f1; border: 1px solid var(--dash); padding: 10px 12px; border-radius: 0; min-width: 0; width: 100%; }
.field input:focus-visible, .field select:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.btn { cursor: pointer; font: 600 16px/1.2 var(--sans); }
.btn[disabled] { opacity: 0.45; cursor: not-allowed; }
.btn-sm { padding: 8px 12px; font-size: 14.5px; }
.form-actions { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
.find-form { display: grid; grid-template-columns: 1.2fr 1.2fr 0.9fr 110px auto; gap: 12px; align-items: end; }
.find-form .field { flex: none; }
.find-form .btn { align-self: end; }
.recent { margin-top: 34px; border-top: 1px dashed var(--dash); padding-top: 16px; }
.recent-head { font-family: var(--serif); font-weight: 400; font-size: 22px; margin: 0 0 4px; }
.recent-list { margin-top: 12px; }
.recent-row { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; padding: 10px 0; border-bottom: 1px dashed var(--dash); }
.recent-title { color: var(--ink); font-weight: 600; text-decoration: none; border-bottom: 1px dashed var(--accent-2); flex: 1 1 240px; min-width: 0; }
.recent-title:hover { color: var(--accent-2); }
.recent-date { font-size: 13px; color: var(--muted); }
.tag-neutral { background: var(--peach-2); color: var(--muted); border: 1px dashed var(--dash); }
.link-btn { padding: 10px 2px; }
.link-btn:hover { color: var(--ink); text-decoration-style: solid; }
.foot-meta a { color: #f7e6d8; text-decoration: underline; text-decoration-style: dashed; text-underline-offset: 3px; }
.foot-meta a:hover { color: #fff; }
.btn-line-dark { background: transparent; color: var(--maroon); border-color: var(--maroon); }
.btn-line-dark:hover { background: rgba(43,21,18,.06); }
.link-btn { background: none; border: 0; padding: 0; color: var(--accent-2); font: 500 15px var(--sans); text-decoration: underline; text-decoration-style: dashed; cursor: pointer; }
.hint { font-size: 14px; color: var(--muted); }
.error-box { background: var(--maroon); color: #ffc0ab; border-left: 4px solid var(--accent); padding: 12px 16px; margin: 14px 0; font-size: 15px; }
.ok-line { color: var(--muted); font-size: 16px; margin: 8px 0 14px; }
.progress { list-style: none; padding: 0; margin: 14px 0; border-top: 1px dashed var(--dash); }
.progress li { display: flex; gap: 14px; align-items: baseline; padding: 7px 0; border-bottom: 1px dashed var(--dash); font-size: 15px; }
.progress .p-label { font-weight: 600; min-width: 190px; }
.progress .p-detail { font-family: var(--mono); font-size: 14px; color: var(--muted); }
.progress .p-time { margin-left: auto; font-family: var(--mono); font-size: 12.5px; color: var(--muted); white-space: nowrap; }
.progress .p-running { color: var(--accent-2); font-weight: 600; }
.result-head { margin-bottom: 8px; }
.result-title { font-family: var(--serif); font-weight: 400; font-size: clamp(22px, 2.6vw, 30px); line-height: 1.15; margin: 0 0 8px; }
.result-head .row-meta a { font-family: var(--mono); font-size: 13px; color: var(--accent-2); overflow-wrap: anywhere; }
.result-line { margin: 8px 0 14px; font-size: 15px; }
.result-line .k { color: var(--muted); }
.saved-banner { display: inline-block; font-family: var(--mono); font-size: 13px; background: var(--peach-3); padding: 4px 10px; margin-bottom: 12px; }
.tag-ok { background: #e6f0e6; color: #235c37; }
.vtable { border-collapse: collapse; width: 100%; max-width: 560px; margin: 6px 0 16px; font-size: 14.5px; }
.vtable th { text-align: left; font-family: var(--mono); font-weight: 400; font-size: 12.5px; color: var(--muted); border-bottom: 1px dashed var(--dash); padding: 6px 12px 6px 0; }
.vtable td { border-bottom: 1px dashed var(--dash); padding: 7px 12px 7px 0; overflow-wrap: anywhere; }
details.minor { margin: 10px 0; border-top: 1px dashed var(--dash); padding-top: 10px; }
details.minor summary { cursor: pointer; font-family: var(--mono); font-size: 13.5px; color: var(--muted); }
details.minor ul { margin: 10px 0 0; padding-left: 20px; font-family: var(--mono); font-size: 13.5px; color: var(--muted); }
details.minor li { margin-bottom: 4px; overflow-wrap: anywhere; }
.result-block { margin-top: 26px; border-top: 1px dashed var(--dash); padding-top: 16px; }
.repair-actions { margin: 16px 0 8px; display: flex; gap: 14px; align-items: center; flex-wrap: wrap; }
.repair { margin: 0 0 20px; }
.row-actions { margin-top: 10px; }
.find-row { display: flex; gap: 14px; align-items: flex-start; padding: 14px 0; border-bottom: 1px dashed var(--dash); }
.find-row input[type="checkbox"] { margin-top: 5px; width: 18px; height: 18px; accent-color: var(--accent); }
.find-main { flex: 1; min-width: 0; }
.find-title { font-weight: 600; font-size: 17px; line-height: 1.3; }
.find-title a { color: var(--ink); text-decoration: none; border-bottom: 1px dashed var(--accent-2); }
.find-meta { font-family: var(--mono); font-size: 13px; color: var(--muted); margin-top: 4px; overflow-wrap: anywhere; }
.find-pkgs { font-family: var(--mono); font-size: 13px; color: var(--accent-2); margin-top: 4px; overflow-wrap: anywhere; }
.find-status { font-family: var(--mono); font-size: 13px; color: var(--muted); margin-top: 6px; }
.find-status.done-bad { color: var(--accent-2); }
.find-status.done-ok { color: #235c37; }
.lib-controls { display: flex; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
.lib-table { width: 100%; border-collapse: collapse; }
.lib-table th { text-align: left; font-family: var(--mono); font-weight: 400; font-size: 12.5px; color: var(--muted); border-bottom: 1px dashed var(--dash); padding: 8px 10px 8px 0; }
.lib-table td { border-bottom: 1px dashed var(--dash); padding: 10px 10px 10px 0; vertical-align: top; font-size: 15px; }
.lib-table td.title a { color: var(--ink); text-decoration: none; border-bottom: 1px dashed var(--accent-2); font-weight: 600; }
.lib-table .mono { font-size: 13px; color: var(--muted); }
.lib-table td:nth-child(3) { white-space: nowrap; }
.empty { color: var(--muted); font-size: 16px; padding: 16px 0; }
@media (max-width: 900px) {
  .find-form { grid-template-columns: 1fr 1fr; }
}
@media (max-width: 640px) {
  .find-form { grid-template-columns: 1fr; }
  .progress .p-label { min-width: 0; }
  .progress li { flex-wrap: wrap; gap: 4px 12px; }
  .progress .p-time { margin-left: 0; }
  .lib-table thead { display: none; }
  .lib-table, .lib-table tbody, .lib-table tr, .lib-table td { display: block; width: auto; }
  .lib-table tr { border-bottom: 1px dashed var(--dash); padding: 10px 0; }
  .lib-table td { border: none; padding: 2px 0; }
  .lib-table td:nth-child(2), .lib-table td:nth-child(3), .lib-table td:nth-child(4), .lib-table td:nth-child(5), .lib-table td:nth-child(6) { display: inline-block; margin-right: 14px; }
}
`;

const CLIENT_JS = `(function () {
  var app = document.getElementById('app');
  var STEP_LABELS = ${JSON.stringify(STEP_LABELS)};
  var VERDICT_LABELS = ${JSON.stringify(VERDICT_TEXT)};
  function verdictLabel(v) { return VERDICT_LABELS[v] || v; }
  function verdictClass(v) { return v === 'broken-by-updates' ? 'tag-break' : v === 'article-error' ? 'tag-wrong' : v === 'no-break-found' ? 'tag-ok' : 'tag-neutral'; }
  var CFG = {};
  try { CFG = JSON.parse(document.getElementById('app-config').textContent); } catch (e) {}

  function h(tag, attrs) {
    var el = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (k === 'class') el.className = attrs[k];
      else if (k === 'text') el.textContent = attrs[k];
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] !== null && attrs[k] !== undefined) el.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) {
      var c = arguments[i];
      if (c === null || c === undefined) continue;
      if (Array.isArray(c)) c.forEach(function (x) { if (x) el.appendChild(typeof x === 'string' ? document.createTextNode(x) : x); });
      else el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
    }
    return el;
  }

  function getJSON(url, opts) {
    return fetch(url, opts).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.message || j.error || ('HTTP ' + r.status)); e.status = r.status; e.code = j.error; throw e; }
        return j;
      });
    });
  }
  function postJSON(url, body) {
    return getJSON(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  }

  function timeOf(t) { var d = new Date(t); return d.toTimeString().slice(0, 8); }

  function renderEvents(listEl, events, active) {
    listEl.textContent = '';
    events.forEach(function (ev) {
      listEl.appendChild(h('li', null,
        h('span', { class: 'p-label', text: STEP_LABELS[ev.step] || ev.step }),
        h('span', { class: 'p-detail', text: ev.detail || '' }),
        h('span', { class: 'p-time', text: timeOf(ev.at) })));
    });
    if (active) listEl.appendChild(h('li', null, h('span', { class: 'p-label p-running', text: 'Working…' })));
  }

  function wireCopy(root, blocks) {
    root.querySelectorAll('[data-copy-block]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-copy-block'));
        var block = blocks && blocks.filter(function (b) { return b.index === idx; })[0];
        if (!block || !block.after) return;
        var done = function () { btn.textContent = 'Copied'; setTimeout(function () { btn.innerHTML = '<span class="arr" aria-hidden="true">→</span>Copy fixed block'; }, 1500); };
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(block.after).then(done, done);
        else { var ta = document.createElement('textarea'); ta.value = block.after; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); } catch (e) {} document.body.removeChild(ta); done(); }
      });
    });
  }

  function pollJob(jobId, onUpdate, onDone, onFail) {
    var stopped = false;
    function tick() {
      if (stopped) return;
      getJSON('/api/jobs/' + encodeURIComponent(jobId)).then(function (job) {
        onUpdate(job);
        if (job.status === 'running') setTimeout(tick, 400);
        else if (job.status === 'done') onDone(job);
        else onFail(job);
      }, function () {
        onUpdate(null);
        setTimeout(tick, 1500);
      });
    }
    tick();
    return function () { stopped = true; };
  }

  function updateDocker() {
    getJSON('/api/status').then(function (s) {
      var chip = document.getElementById('docker-chip');
      if (!chip) return;
      if (s.docker === null || s.docker === undefined) {
        chip.textContent = 'Docker: checking…';
        chip.className = 'chip';
        setTimeout(updateDocker, 1200);
        return;
      }
      chip.textContent = s.docker ? 'Docker ready' : 'Docker not running';
      chip.className = 'chip ' + (s.docker ? 'ok' : 'bad');
    }, function () { setTimeout(updateDocker, 3000); });
  }

  function markNav(key) {
    document.querySelectorAll('#nav-links a').forEach(function (a) {
      if (a.getAttribute('data-nav') === key) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  // ---------------------------------------------------------------- CHECK
  function renderCheck() {
    markNav('check');
    var input = h('input', { id: 'url', type: 'text', placeholder: 'https://dev.to/<author>/<article>', autocomplete: 'off', spellcheck: 'false' });
    var checkBtn = h('button', { type: 'submit', class: 'btn btn-fill' }, h('span', { class: 'arr', 'aria-hidden': 'true', text: '→' }), 'Check');
    var exampleBtn = h('button', { type: 'button', class: 'link-btn', text: 'Try an example', onclick: function () {
      input.value = CFG.exampleUrl || '';
      input.focus();
    } });
    var statusEl = h('div', { 'aria-live': 'polite' });
    var progressEl = h('ul', { class: 'progress', id: 'progress', hidden: 'hidden' });
    var resultEl = h('div', { id: 'result' });
    var form = h('form', { class: 'form-row check-form', novalidate: 'novalidate', onsubmit: function (e) { e.preventDefault(); go(); } },
      h('div', { class: 'field' }, h('label', { for: 'url', text: 'DEV article link' }), input),
      h('div', { class: 'form-actions' }, checkBtn, exampleBtn));
    var recentEl = h('section', { class: 'recent', hidden: 'hidden' });
    app.appendChild(h('h1', { class: 'page-title' }, h('span', { text: 'Check ' }), h('span', { class: 'h-b', text: 'one tutorial' })));
    app.appendChild(form);
    app.appendChild(statusEl);
    app.appendChild(progressEl);
    app.appendChild(resultEl);
    app.appendChild(recentEl);
    getJSON('/api/library').then(function (r) {
      var mine = r.entries.filter(function (e) { return e.username === r.owner && e.problems > 0; })
        .sort(function (a, b) { return b.checkedAt.localeCompare(a.checkedAt); }).slice(0, 5);
      if (!mine.length) return;
      recentEl.hidden = false;
      recentEl.appendChild(h('h2', { class: 'recent-head', text: 'Recent checks' }));
      recentEl.appendChild(h('p', { class: 'hint', text: 'It type checks published DEV tutorials against the publish-date and current versions of their npm packages, and repairs what broke.' }));
      var list = h('div', { class: 'recent-list' });
      mine.forEach(function (e) {
        list.appendChild(h('div', { class: 'recent-row' },
          h('a', { class: 'recent-title', href: '/report/' + encodeURIComponent(e.slug), text: e.title }),
          h('span', { class: 'tag ' + verdictClass(e.verdict), text: verdictLabel(e.verdict) }),
          h('span', { class: 'mono recent-date', text: e.checkedAt.slice(0, 10) })));
      });
      recentEl.appendChild(list);
    }, function () {});
    var currentStop = null;
    var lastUrl = '';

    function showError(msg) { statusEl.textContent = ''; statusEl.appendChild(h('div', { class: 'error-box', text: msg })); }
    function clearError() { statusEl.textContent = ''; }

    function slugOf(u) {
      var m = /^https?:\\/\\/dev\\.to\\/([A-Za-z0-9_-]+)\\/([a-z0-9_-]+)/.exec(u.trim());
      return m ? m[2] : null;
    }

    function renderResult(html, url, blocks) {
      resultEl.innerHTML = html;
      wireCopy(resultEl, blocks || []);
      var repairBtn = resultEl.querySelector('[data-action="repair"]');
      var hint = resultEl.querySelector('#repair-hint');
      if (repairBtn) repairBtn.addEventListener('click', function () { startRepair(url); });
      if (hint) getJSON('/api/status').then(function (s) { if (!s.fixConfigured) hint.textContent = 'Repair needs FIREWORKS_API_KEY in .env'; }, function () {});
    }

    function attach(jobId, url) {
      if (currentStop) currentStop();
      progressEl.hidden = false;
      progressEl.textContent = '';
      currentStop = pollJob(jobId, function (job) {
        if (job) renderEvents(progressEl, job.events, job.status === 'running');
        else statusEl.textContent = '';
        if (!job) { statusEl.textContent = ''; statusEl.appendChild(h('div', { class: 'error-box', text: 'Connection lost — retrying…' })); }
        else clearError();
      }, function (job) {
        renderEvents(progressEl, job.events, false);
        if (job.result && job.result.html) { lastUrl = url; renderResult(job.result.html, url, job.result.fixBlocks); }
      }, function (job) {
        renderEvents(progressEl, job.events, false);
        showError(job.error || 'The check failed.');
      });
    }

    function startRepair(url) {
      clearError();
      progressEl.hidden = false;
      progressEl.textContent = '';
      postJSON('/api/fix', { url: url }).then(function (r) { attachRepair(r.jobId, url); }, function (e) { showError(e.message); });
    }

    function attachRepair(jobId, url) {
      if (currentStop) currentStop();
      currentStop = pollJob(jobId, function (job) {
        if (job) renderEvents(progressEl, job.events, job.status === 'running');
        else showError('Connection lost — retrying…');
      }, function (job) {
        renderEvents(progressEl, job.events, false);
        if (job.result) {
          var old = resultEl.querySelector('.result-block');
          if (old) old.remove();
          var wrap = document.createElement('div');
          wrap.innerHTML = job.result.html;
          resultEl.appendChild(wrap);
          wireCopy(resultEl, job.result.fix.blocks);
          var btn = resultEl.querySelector('[data-action="repair"]');
          if (btn) btn.disabled = true;
        }
      }, function (job) {
        renderEvents(progressEl, job.events, false);
        showError(job.error || 'The repair failed.');
      });
    }

    function go(forceRun) {
      clearError();
      var url = input.value.trim();
      if (!url) { showError('Paste a dev.to article link first.'); return; }
      var slug = slugOf(url);
      if (!slug) { showError('Only dev.to article links are accepted, e.g. https://dev.to/<author>/<article>.'); return; }
      if (!forceRun) {
        getJSON('/api/report/' + encodeURIComponent(slug)).then(function (r) {
          progressEl.hidden = true;
          renderResult(r.html, url, r.fix ? r.fix.blocks : []);
          var again = h('div', { class: 'repair-actions' }, h('button', { type: 'button', class: 'btn btn-line-dark', onclick: function () { runNow(url); } }, h('span', { class: 'arr', 'aria-hidden': 'true', text: '→' }), 'Run again'));
          resultEl.insertBefore(again, resultEl.firstChild.nextSibling);
        }, function (e) {
          if (e.status === 404) runNow(url); else showError(e.message);
        });
      } else runNow(url);
    }

    function runNow(url) {
      clearError();
      progressEl.hidden = false;
      progressEl.textContent = '';
      resultEl.textContent = '';
      postJSON('/api/check', { url: url }).then(function (r) { attach(r.jobId, url); }, function (e) { showError(e.message); });
    }

    getJSON('/api/jobs/active').then(function (r) {
      var job = r.jobs.filter(function (j) { return j.source === 'manual'; })[0];
      if (job) { input.value = job.url; attach(job.id, job.url); }
    }, function () {});
  }

  // ---------------------------------------------------------------- SAVED REPORT PAGE
  function renderSaved(slug) {
    markNav('');
    app.appendChild(h('div', { class: 'form-row' }, h('a', { class: 'btn btn-line-dark', href: '/' }, h('span', { class: 'arr', 'aria-hidden': 'true', text: '←' }), 'Back to Check')));
    var resultEl = h('div', { id: 'result' });
    app.appendChild(resultEl);
    getJSON('/api/report/' + encodeURIComponent(slug)).then(function (r) {
      resultEl.innerHTML = r.html;
      wireCopy(resultEl, r.fix ? r.fix.blocks : []);
      var repairBtn = resultEl.querySelector('[data-action="repair"]');
      var hint = resultEl.querySelector('#repair-hint');
      if (repairBtn) repairBtn.addEventListener('click', function () {
        postJSON('/api/fix', { url: r.report.url }).then(function (x) {
          var progressEl = h('ul', { class: 'progress' });
          resultEl.insertBefore(progressEl, resultEl.querySelector('.result-block') || null);
          pollJob(x.jobId, function (job) { if (job) renderEvents(progressEl, job.events, job.status === 'running'); }, function (job) {
            renderEvents(progressEl, job.events, false);
            if (job.result) {
              var old = resultEl.querySelector('.result-block'); if (old) old.remove();
              var wrap = document.createElement('div'); wrap.innerHTML = job.result.html; resultEl.appendChild(wrap);
              wireCopy(resultEl, job.result.fix.blocks);
              repairBtn.disabled = true;
            }
          }, function (job) { progressEl.appendChild(h('li', null, h('span', { class: 'p-detail', text: job.error || 'The repair failed.' }))); });
        }, function (e) { hint.textContent = e.message; });
      });
      if (hint) getJSON('/api/status').then(function (s) { if (!s.fixConfigured) hint.textContent = 'Repair needs FIREWORKS_API_KEY in .env'; }, function () {});
    }, function (e) { resultEl.appendChild(h('div', { class: 'error-box', text: e.message })); });
  }

  // ---------------------------------------------------------------- FIND
  function renderFind() {
    markNav('find');
    var tag = h('input', { id: 'tag', type: 'text', placeholder: 'e.g. zod', autocomplete: 'off' });
    var words = h('input', { id: 'words', type: 'text', placeholder: 'optional words in the title' });
    var before = h('input', { id: 'before', type: 'date' });
    var limit = h('input', { id: 'limit', type: 'number', min: '1', max: '15', value: '5' });
    var findBtn = h('button', { type: 'submit', class: 'btn btn-fill' }, h('span', { class: 'arr', 'aria-hidden': 'true', text: '→' }), 'Find');
    var statusEl = h('div', { 'aria-live': 'polite' });
    var listEl = h('div', { id: 'find-list' });
    var actionsEl = h('div', { class: 'repair-actions' });
    app.appendChild(h('h1', { class: 'page-title' }, h('span', { text: 'Find ' }), h('span', { class: 'h-b', text: 'tutorials to check' })));
    app.appendChild(h('form', { class: 'form-row find-form', onsubmit: function (e) { e.preventDefault(); doFind(); } },
      h('div', { class: 'field' }, h('label', { for: 'tag', text: 'DEV tag' }), tag),
      h('div', { class: 'field' }, h('label', { for: 'words', text: 'Title contains' }), words),
      h('div', { class: 'field' }, h('label', { for: 'before', text: 'Published before' }), before),
      h('div', { class: 'field' }, h('label', { for: 'limit', text: 'How many' }), limit),
      findBtn));
    app.appendChild(statusEl);
    app.appendChild(actionsEl);
    app.appendChild(listEl);

    var rows = [];

    function makeRow(match, isRunning) {
      var cb = h('input', { type: 'checkbox', 'aria-label': 'Select ' + match.title });
      var statusEl2 = h('div', { class: 'find-status', text: isRunning ? 'Resuming…' : 'Not checked' });
      var row = h('div', { class: 'find-row' },
        isRunning ? '' : cb,
        h('div', { class: 'find-main' },
          h('div', { class: 'find-title', text: match.title }),
          h('div', { class: 'find-meta', text: (match.username ? '@' + match.username + ' · ' : '') + match.publishedAt.slice(0, 10) + ' · ' + match.reactions + ' reactions · ' + match.codeBlocks + ' code blocks' }),
          h('div', { class: 'find-pkgs', text: match.packages.join(', ') }),
          statusEl2));
      var entry = { match: match, cb: cb, statusEl: statusEl2, row: row, verdict: null, jobId: null };
      rows.push(entry);
      return entry;
    }

    function doFind() {
      statusEl.textContent = '';
      actionsEl.textContent = '';
      listEl.textContent = '';
      rows = [];
      var qs = '?tag=' + encodeURIComponent(tag.value.trim()) + '&title=' + encodeURIComponent(words.value.trim()) + '&before=' + encodeURIComponent(before.value.trim()) + '&limit=' + encodeURIComponent(limit.value.trim());
      findBtn.disabled = true;
      getJSON('/api/find' + qs).then(function (r) {
        findBtn.disabled = false;
        if (!r.matches.length) { listEl.appendChild(h('div', { class: 'empty', text: 'No matching tutorials with JavaScript or TypeScript code that imports npm packages.' + (r.skipped ? ' (' + r.skipped + ' articles could not be fetched — DEV may be rate limiting.)' : '') })); return; }
        r.matches.forEach(function (m) { listEl.appendChild(makeRow(m, false).row); });
        var checkBtn = h('button', { type: 'button', class: 'btn btn-fill', onclick: function () { checkSelected(); } }, h('span', { class: 'arr', 'aria-hidden': 'true', text: '→' }), 'Check selected');
        actionsEl.appendChild(checkBtn);
        actionsEl.appendChild(h('span', { class: 'hint', text: 'Checks run two at a time.' }));
      }, function (e) { findBtn.disabled = false; statusEl.appendChild(h('div', { class: 'error-box', text: e.message })); });
    }

    function checkSelected() {
      var selected = rows.filter(function (r) { return r.cb.checked && !r.jobId; });
      if (!selected.length) { statusEl.textContent = ''; statusEl.appendChild(h('div', { class: 'error-box', text: 'Select at least one tutorial first.' })); return; }
      statusEl.textContent = '';
      var queue = selected.slice();
      var active = 0;
      function next() {
        while (active < 2 && queue.length) {
          var entry = queue.shift();
          active++;
          startRow(entry, function () { active--; next(); });
        }
        if (active === 0 && queue.length === 0) sortRows();
      }
      next();
    }

    function startRow(entry, onFinish) {
      entry.statusEl.textContent = 'Starting…';
      entry.statusEl.className = 'find-status';
      postJSON('/api/check', { url: entry.match.url, source: 'find' }).then(function (r) {
        entry.jobId = r.jobId;
        pollJob(r.jobId, function (job) {
          if (!job) { entry.statusEl.textContent = 'Connection lost — retrying…'; return; }
          var ev = job.events[job.events.length - 1];
          entry.statusEl.textContent = ev ? (STEP_LABELS[ev.step] || ev.step) + (ev.detail ? ' — ' + ev.detail : '') : 'Running…';
        }, function (job) {
          var rep = job.result && job.result.report;
          entry.verdict = rep ? rep.verdict : 'could-not-check';
          entry.statusEl.className = 'find-status ' + (entry.verdict === 'broken-by-updates' || entry.verdict === 'article-error' ? 'done-bad' : 'done-ok');
          entry.statusEl.textContent = '';
          entry.statusEl.appendChild(document.createTextNode(verdictLabel(entry.verdict) + ' · '));
          entry.statusEl.appendChild(h('a', { href: '/report/' + encodeURIComponent(entry.match.slug), text: 'Full result' }));
          onFinish();
        }, function (job) {
          entry.verdict = 'could-not-check';
          entry.statusEl.textContent = job.error || 'The check failed.';
          onFinish();
        });
      }, function (e) {
        entry.statusEl.textContent = e.message;
        onFinish();
      });
    }

    function sortRows() {
      var real = { 'broken-by-updates': 0, 'article-error': 1 };
      rows.sort(function (a, b) {
        var ra = a.verdict in real ? real[a.verdict] : 2;
        var rb = b.verdict in real ? real[b.verdict] : 2;
        return ra - rb;
      });
      rows.forEach(function (r) { listEl.appendChild(r.row); });
    }

    getJSON('/api/jobs/active').then(function (r) {
      r.jobs.filter(function (j) { return j.source === 'find'; }).forEach(function (job) {
        var entry = makeRow({ title: job.url, url: job.url, slug: '', username: '', publishedAt: '', reactions: 0, codeBlocks: 0, packages: [] }, true);
        entry.jobId = job.id;
        listEl.appendChild(entry.row);
        pollJob(job.id, function (j) { if (j) { var ev = j.events[j.events.length - 1]; entry.statusEl.textContent = ev ? (STEP_LABELS[ev.step] || ev.step) + (ev.detail ? ' — ' + ev.detail : '') : 'Running…'; } },
          function (j) { var rep = j.result && j.result.report; entry.statusEl.textContent = rep ? verdictLabel(rep.verdict) + ' · finished' : 'finished'; },
          function (j) { entry.statusEl.textContent = j.error || 'failed'; });
      });
    }, function () {});
  }

  // ---------------------------------------------------------------- LIBRARY
  function renderLibrary() {
    markNav('library');
    var search = h('input', { type: 'search', placeholder: 'Search by title', 'aria-label': 'Search by title' });
    var filter = h('select', { 'aria-label': 'Filter by verdict' },
      h('option', { value: '', text: 'All verdicts' }),
      h('option', { value: 'broken-by-updates', text: 'Broken by updates' }),
      h('option', { value: 'article-error', text: 'Wrong when published' }),
      h('option', { value: 'no-break-found', text: 'No break found' }),
      h('option', { value: 'could-not-check', text: 'Could not check' }));
    var tableWrap = h('div');
    app.appendChild(h('h1', { class: 'page-title' }, h('span', { text: 'Library ' }), h('span', { class: 'h-b', text: '— every saved check' })));
    app.appendChild(h('div', { class: 'lib-controls' }, h('div', { class: 'field' }, search), h('div', { class: 'field', style: 'flex:0 1 220px' }, filter)));
    app.appendChild(tableWrap);
    var entries = [];
    function draw() {
      var q = search.value.trim().toLowerCase();
      var v = filter.value;
      var shown = entries.filter(function (e) { return (!v || e.verdict === v) && (!q || e.title.toLowerCase().indexOf(q) !== -1); });
      tableWrap.textContent = '';
      if (!shown.length) { tableWrap.appendChild(h('div', { class: 'empty', text: entries.length ? 'Nothing matches that filter.' : 'No saved checks yet — run a Check first.' })); return; }
      var table = h('table', { class: 'lib-table' },
        h('thead', null, h('tr', null, h('th', { text: 'Title' }), h('th', { text: 'Author' }), h('th', { text: 'Published' }), h('th', { text: 'Verdict' }), h('th', { text: 'Problems' }), h('th', { text: 'Repairs' }))),
        h('tbody', null, shown.map(function (e) {
          return h('tr', null,
            h('td', { class: 'title' }, h('a', { href: '/report/' + encodeURIComponent(e.slug), text: e.title })),
            h('td', { class: 'mono', text: e.username }),
            h('td', { class: 'mono', text: e.publishedAt.slice(0, 10) }),
            h('td', null, h('span', { class: 'tag ' + verdictClass(e.verdict), text: verdictLabel(e.verdict) })),
            h('td', { class: 'mono', text: String(e.problems) }),
            h('td', { class: 'mono', text: String(e.repairs) }));
        })));
      tableWrap.appendChild(table);
    }
    search.addEventListener('input', draw);
    filter.addEventListener('change', draw);
    getJSON('/api/library').then(function (r) { entries = r.entries; draw(); }, function (e) { tableWrap.appendChild(h('div', { class: 'error-box', text: e.message })); });
  }

  // ---------------------------------------------------------------- RESULTS
  function renderResults() {
    markNav('results');
    app.appendChild(h('h1', { class: 'page-title' }, h('span', { text: 'Results ' }), h('span', { class: 'h-b', text: 'so far' })));
    var body = h('div');
    app.appendChild(body);
    getJSON('/api/results').then(function (r) {
      var s = r.stats;
      var stats = [['myScanned', 'of my articles scanned'], ['myTested', 'got a verdict'], ['myWithProblems', 'have real problems'], ['olderChecked', 'older tutorials checked'], ['olderBroken', 'older tutorials broken by updates'], ['blocksRepaired', 'blocks repaired'], ['blocksLeftHuman', 'blocks left for a human']];
      body.appendChild(h('div', { class: 'stats' }, stats.map(function (p) {
        return h('div', { class: 'stat' }, h('div', { class: 'stat-n mono', text: String(s[p[0]]) }), h('div', { class: 'stat-l', text: p[1] }));
      })));
      function barBlock(title, b) {
        var pct = function (n) { return (n / Math.max(b.total, 1) * 100).toFixed(2) + '%'; };
        var bar = h('div', { class: 'bar', role: 'img', 'aria-label': title },
          h('span', { class: 'seg seg-broken', style: 'width:' + pct(b.broken) }),
          h('span', { class: 'seg seg-err', style: 'width:' + pct(b.articleError) }),
          h('span', { class: 'seg seg-ok', style: 'width:' + pct(b.noBreak) }),
          h('span', { class: 'seg seg-cnc', style: 'width:' + pct(b.couldNotCheck) }));
        var legend = h('ul', { class: 'legend' },
          h('li', null, h('i', { class: 'sw sw-broken' }), h('span', { class: 'mono', text: String(b.broken) }), ' broken by updates'),
          h('li', null, h('i', { class: 'sw sw-err' }), h('span', { class: 'mono', text: String(b.articleError) }), ' article errors'),
          h('li', null, h('i', { class: 'sw sw-ok' }), h('span', { class: 'mono', text: String(b.noBreak) }), ' no break found'),
          h('li', null, h('i', { class: 'sw sw-cnc' }), h('span', { class: 'mono', text: String(b.couldNotCheck) }), ' could not check'));
        return h('div', { class: 'barwrap' }, h('div', { class: 'bar-title', text: title }), bar, legend);
      }
      body.appendChild(h('div', { class: 'bars' },
        barBlock(r.breakdown.my.total + ' of my articles, by verdict', r.breakdown.my),
        barBlock(r.breakdown.older.total + ' older tutorials, by verdict', r.breakdown.older)));
    }, function (e) { body.appendChild(h('div', { class: 'error-box', text: e.message })); });
  }

  updateDocker();
  var path = location.pathname;
  if (path === '/find') renderFind();
  else if (path === '/library') renderLibrary();
  else if (path === '/results') renderResults();
  else if (path.indexOf('/report/') === 0) renderSaved(decodeURIComponent(path.slice('/report/'.length)));
  else renderCheck();
})();
`;

export interface StartedApp {
  server: http.Server;
  url: string;
  jobs: Map<string, Job>;
}

export function listen(server: http.Server, startPort: number): Promise<number> {
  return new Promise((resolve, reject) => {
    let port = startPort;
    const tryListen = () => {
      const onError = (e: NodeJS.ErrnoException) => {
        server.removeListener('listening', onListening);
        if (e.code === 'EADDRINUSE' && port < startPort + 50) {
          port += 1;
          tryListen();
        } else reject(e);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve((server.address() as AddressInfo).port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    };
    tryListen();
  });
}

export async function startApp(deps: AppDeps = defaultDeps(), startPort = 8787): Promise<StartedApp> {
  const { server, jobs } = createApp(deps);
  const port = await listen(server, startPort);
  const url = `http://127.0.0.1:${port}`;
  console.log(`app: ${url}`);
  return { server, url, jobs };
}

