import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { listArticles, fetchArticle, type DevArticle, type ArticleInfo } from './devApi';
import { fetchJson } from './http';
import { analyzeArticle } from './analyze';
import { runCheck, type CheckReport } from './check';
import { AppError } from './errors';

export interface BatchArticle {
  id: number;
  slug: string;
  url: string;
  title: string;
  publishedAt: string;
  bodyMarkdown: string;
}

export interface BatchRow {
  slug: string;
  title: string;
  url: string;
  date: string;
  verdict: string;
  hasArticleErrors: boolean;
  coverage: string;
  culprit: string | null;
  seconds: number;
  error: string | null;
}

export interface BatchState {
  key: string;
  selected: BatchArticle[];
  completed: Record<string, BatchRow>;
}

export type BatchKind = 'user' | 'urls';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const CONCURRENCY = 2;

export function urlsFromText(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !l.startsWith('#'));
}

export function statePathFor(kind: BatchKind, key: string): string {
  // 'user' keeps the original path so cached selections survive from earlier runs.
  return kind === 'user'
    ? join(process.cwd(), '.work', `batch-${key}.state.json`)
    : join(process.cwd(), '.work', `batch-urls-${key}.state.json`);
}

export function summaryPathFor(kind: BatchKind, key: string): string {
  return kind === 'user'
    ? join(process.cwd(), 'reports', 'summary.json')
    : join(process.cwd(), 'reports', `summary-${key}.json`);
}

export function shouldCheck(article: BatchArticle): boolean {
  const a = analyzeArticle(article.bodyMarkdown);
  return a.codeBlockTotal > 0 || a.hasInstallCommand;
}

export function rowFromReport(r: CheckReport): BatchRow {
  return {
    slug: r.slug,
    title: r.title,
    url: r.url,
    date: r.publishedAt.slice(0, 10),
    verdict: r.verdict,
    hasArticleErrors: r.articleErrors.length > 0,
    coverage: `${r.coverage.checked}/${r.coverage.total}`,
    culprit: r.culprit ?? (r.verdict === 'broken-by-updates' ? 'none-single' : null),
    seconds: Math.round(r.seconds * 10) / 10,
    error: null,
  };
}

export function pendingArticles(state: BatchState): BatchArticle[] {
  return state.selected.filter((a) => !state.completed[a.slug]);
}

export function summarize(key: string, state: BatchState) {
  const rows = state.selected.map((a) => state.completed[a.slug]).filter((r): r is BatchRow => Boolean(r));
  const verdictCounts: Record<string, number> = {};
  for (const r of rows) verdictCounts[r.verdict] = (verdictCounts[r.verdict] ?? 0) + 1;
  return {
    generatedAt: new Date().toISOString(),
    key,
    totals: {
      selected: state.selected.length,
      completed: rows.length,
      verdicts: verdictCounts,
      brokenByUpdates: rows.filter((r) => r.verdict === 'broken-by-updates').length,
      withArticleErrors: rows.filter((r) => r.hasArticleErrors).length,
      seconds: Math.round(rows.reduce((s, r) => s + r.seconds, 0) * 10) / 10,
    },
    articles: rows,
  };
}

function saveState(path: string, state: BatchState): void {
  mkdirSync(join(path, '..'), { recursive: true });
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(state, null, 2));
  renameSync(tmp, path);
}

function verdictCell(r: BatchRow): string {
  const base =
    r.verdict === 'broken-by-updates'
      ? 'broken'
      : r.verdict === 'no-break-found'
        ? 'no-break'
        : r.verdict === 'article-error'
          ? 'article-error'
          : 'could-not-check';
  return r.hasArticleErrors && r.verdict === 'broken-by-updates' ? `${base}+article-error` : base;
}

function printTable(rows: BatchRow[]): void {
  const cols = [
    ['article', 44],
    ['date', 10],
    ['verdict', 24],
    ['coverage', 8],
    ['culprit', 26],
    ['secs', 6],
  ] as const;
  const fmt = (vals: string[]) => vals.map((v, i) => v.padEnd(cols[i]![1])).join(' ');
  console.log(fmt(cols.map((c) => c[0])));
  console.log(cols.map((c) => '-'.repeat(c[1])).join(' '));
  for (const r of rows) {
    const article = r.slug.length > 44 ? r.slug.slice(0, 41) + '…' : r.slug;
    const culprit = r.error ? 'ERROR' : (r.culprit ?? '');
    console.log(fmt([article, r.date, verdictCell(r), r.coverage, culprit.slice(0, 26), String(r.seconds)]));
  }
}

async function selectByUsername(username: string): Promise<BatchArticle[]> {
  console.log(`batch: listing articles for ${username}…`);
  const list = await listArticles(username);
  const selected: BatchArticle[] = [];
  for (const meta of list) {
    const full = await fetchJson<DevArticle>(`https://dev.to/api/articles/${meta.id}`, 30000);
    const article: BatchArticle = {
      id: meta.id,
      slug: meta.slug,
      url: full.url || `https://dev.to/${username}/${meta.slug}`,
      title: meta.title,
      publishedAt: meta.published_at,
      bodyMarkdown: full.body_markdown ?? '',
    };
    if (shouldCheck(article)) selected.push(article);
    await sleep(400);
  }
  console.log(`batch: ${list.length} articles listed, ${selected.length} have JS/TS code or an install command`);
  return selected;
}

async function selectByUrls(urls: string[]): Promise<BatchArticle[]> {
  const selected: BatchArticle[] = [];
  for (const url of urls) {
    const info: ArticleInfo = await fetchArticle(url);
    selected.push({
      id: info.id,
      slug: info.slug,
      url,
      title: info.title,
      publishedAt: info.publishedAt,
      bodyMarkdown: info.bodyMarkdown,
    });
    await sleep(400);
  }
  return selected;
}

async function runBatchJob(kind: BatchKind, key: string, select: () => Promise<BatchArticle[]>): Promise<void> {
  const statePath = statePathFor(kind, key);
  const summaryPath = summaryPathFor(kind, key);
  let state: BatchState = { key, selected: [], completed: {} };
  if (existsSync(statePath)) {
    try {
      const parsed = JSON.parse(readFileSync(statePath, 'utf8')) as BatchState;
      if (parsed.key === key && Array.isArray(parsed.selected)) state = parsed;
    } catch {
      // corrupt state — start fresh
    }
  }

  if (state.selected.length === 0) {
    state = { key, selected: await select(), completed: state.completed };
    saveState(statePath, state);
  }

  const queue = pendingArticles(state);
  console.log(`batch[${key}]: ${state.selected.length} selected, ${queue.length} to check (${Object.keys(state.completed).length} already done, resuming)`);
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      const a = queue[cursor++]!;
      const t0 = Date.now();
      let row: BatchRow;
      try {
        const info: ArticleInfo = {
          id: a.id,
          title: a.title,
          slug: a.slug,
          username: key,
          publishedAt: a.publishedAt,
          bodyMarkdown: a.bodyMarkdown,
        };
        const report = await runCheck(a.url, { article: info });
        row = rowFromReport(report);
      } catch (e) {
        row = {
          slug: a.slug,
          title: a.title,
          url: a.url,
          date: a.publishedAt.slice(0, 10),
          verdict: 'could-not-check',
          hasArticleErrors: false,
          coverage: '0/0',
          culprit: null,
          seconds: Math.round(((Date.now() - t0) / 1000) * 10) / 10,
          error: e instanceof AppError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e),
        };
      }
      state.completed[a.slug] = row;
      saveState(statePath, state);
      console.log(`done ${row.slug} → ${verdictCell(row)} (${row.coverage}) ${row.seconds}s`);
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const summary = summarize(key, state);
  mkdirSync(join(process.cwd(), 'reports'), { recursive: true });
  writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + '\n');

  console.log('');
  printTable(summary.articles);
  console.log('');
  console.log(`Totals: ${summary.totals.completed}/${summary.totals.selected} checked · ${JSON.stringify(summary.totals.verdicts)} · ${summary.totals.withArticleErrors} with article errors · ${summary.totals.seconds}s total`);
  console.log(`Summary: ${summaryPath}`);
}

export async function runBatch(username: string): Promise<void> {
  const key = username.replace(/^@/, '');
  await runBatchJob('user', key, () => selectByUsername(key));
}

export async function runUrlsBatch(file: string): Promise<void> {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    throw new AppError('bad-urls-file', `Cannot read URL list file: ${file}`);
  }
  const urls = urlsFromText(text);
  if (urls.length === 0) throw new AppError('bad-urls-file', `No DEV article URLs found in ${file}`);
  const key = basename(file).replace(/\.[^.]*$/, '');
  await runBatchJob('urls', key, () => selectByUrls(urls));
}
