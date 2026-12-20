import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckReport } from './check';

const OWNER = 'sholajegede';

export interface SiteProblem {
  kind: 'update-break' | 'wrong-when-published';
  file: string;
  line: number | null;
  message: string;
  pkg: string | null;
  thenVersion: string | null;
  nowVersion: string | null;
}

export interface SiteRepair {
  block: number;
  status: 'fixed' | 'needs-a-human';
  reason: string | null;
  diff: Array<{ t: '-' | '+' | ' '; text: string }>;
}

export interface SiteArticle {
  slug: string;
  title: string;
  url: string;
  date: string;
  verdict: 'broken-by-updates' | 'article-error';
  problems: SiteProblem[];
  repairs: SiteRepair[];
}

export interface SiteStats {
  myScanned: number;
  myTested: number;
  myWithProblems: number;
  olderChecked: number;
  olderBroken: number;
  blocksRepaired: number;
  blocksLeftHuman: number;
}

export interface SiteModel {
  stats: SiteStats;
  articles: SiteArticle[];
  generatedAt: string;
}

interface SummaryRow {
  slug: string;
  verdict: string;
  coverage: string;
}

export function htmlEscape(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const KEYWORDS = new Set([
  'import', 'from', 'export', 'const', 'let', 'var', 'function', 'return',
  'async', 'await', 'new', 'class', 'extends', 'type', 'interface', 'if',
  'else', 'for', 'while', 'default', 'as', 'this', 'true', 'false', 'null',
  'undefined', 'try', 'catch', 'throw', 'typeof', 'declare', 'useEffect', 'useState',
]);

// Escape-while-tokenizing so no unescaped article text ever reaches the page.
export function highlight(code: string): string {
  let out = '';
  let i = 0;
  while (i < code.length) {
    const rest = code.slice(i);
    let m: RegExpExecArray | null;
    if ((m = /^\/\/[^\n]*/.exec(rest))) {
      out += `<span class="tok-c">${htmlEscape(m[0])}</span>`;
    } else if ((m = /^(['"`])(?:\\.|(?!\1)[\s\S])*?\1/.exec(rest))) {
      out += `<span class="tok-s">${htmlEscape(m[0])}</span>`;
    } else if ((m = /^[A-Za-z_$][\w$]*/.exec(rest))) {
      out += KEYWORDS.has(m[0]) ? `<span class="tok-k">${htmlEscape(m[0])}</span>` : htmlEscape(m[0]);
    } else if ((m = /^\d[\d._]*/.exec(rest))) {
      out += `<span class="tok-n">${htmlEscape(m[0])}</span>`;
    } else if ((m = /^\s+/.exec(rest))) {
      out += htmlEscape(m[0]);
    } else {
      out += htmlEscape(rest[0]!);
      i += 1;
      continue;
    }
    i += m[0].length;
  }
  return out;
}

// Small LCS line diff — the blocks are short.
export function lineDiff(before: string, after: string): Array<{ t: '-' | '+' | ' '; text: string }> {
  const a = before.split('\n');
  const b = after.split('\n');
  const dp: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      dp[i]![j] = a[i] === b[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: Array<{ t: '-' | '+' | ' '; text: string }> = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ t: ' ', text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ t: '-', text: a[i]! });
      i++;
    } else {
      out.push({ t: '+', text: b[j]! });
      j++;
    }
  }
  while (i < a.length) out.push({ t: '-', text: a[i++]! });
  while (j < b.length) out.push({ t: '+', text: b[j++]! });
  return out;
}

function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function computeStats(
  mySummary: { articles: SummaryRow[]; totals: { selected: number } },
  olderSummary: { articles: SummaryRow[]; totals: { selected: number } },
  fixReports: Array<{ fixed: number; needsHuman: number }>,
): SiteStats {
  // "Tested" means the article got a verdict — anything except could-not-check.
  const tested = mySummary.articles.filter((r) => r.verdict !== 'could-not-check').length;
  const withProblems = mySummary.articles.filter((r) => r.verdict === 'broken-by-updates' || r.verdict === 'article-error').length;
  const olderBroken = olderSummary.articles.filter((r) => r.verdict === 'broken-by-updates').length;
  return {
    myScanned: mySummary.totals.selected,
    myTested: tested,
    myWithProblems: withProblems,
    olderChecked: olderSummary.totals.selected,
    olderBroken,
    blocksRepaired: fixReports.reduce((s, f) => s + f.fixed, 0),
    blocksLeftHuman: fixReports.reduce((s, f) => s + f.needsHuman, 0),
  };
}

function problemsOf(report: CheckReport): SiteProblem[] {
  const out: SiteProblem[] = [];
  for (const b of report.updateBreaks) {
    out.push({
      kind: 'update-break',
      file: b.file,
      line: b.line,
      message: b.message,
      pkg: b.pkg,
      thenVersion: b.thenVersion,
      nowVersion: b.nowVersion,
    });
  }
  for (const ae of report.articleErrors) {
    if (ae.kind === 'unknown-package') {
      out.push({ kind: 'wrong-when-published', file: 'install command', line: null, message: ae.detail, pkg: null, thenVersion: null, nowVersion: null });
      continue;
    }
    const m = /^(.+?)(?::(\d+))? (TS\d+): (.*)$/.exec(ae.detail);
    out.push({
      kind: 'wrong-when-published',
      file: m ? m[1]! : ae.detail,
      line: m ? Number(m[2]) : null,
      message: m ? `${m[3]}: ${m[4]}` : ae.detail,
      pkg: null,
      thenVersion: null,
      nowVersion: null,
    });
  }
  return out;
}

interface FixReportFile {
  slug: string;
  blocks: Array<{ index: number; status: string; before: string; after: string | null; reason: string | null }>;
  fixed: number;
  needsHuman: number;
}

export function buildSiteModel(opts: { reportsDir?: string; fixedDir?: string } = {}): SiteModel {
  const reportsDir = opts.reportsDir ?? join(process.cwd(), 'reports');
  const fixedDir = opts.fixedDir ?? join(process.cwd(), 'fixed');

  const mySummary = readJson<{ articles: SummaryRow[]; totals: { selected: number } }>(join(reportsDir, 'summary.json'));
  const olderSummary = readJson<{ articles: SummaryRow[]; totals: { selected: number } }>(join(reportsDir, 'summary-older-tutorials.json'));
  if (!mySummary || !olderSummary) throw new Error('reports/summary.json and reports/summary-older-tutorials.json are required');

  const fixReports: FixReportFile[] = [];
  if (existsSync(fixedDir)) {
    for (const f of readdirSync(fixedDir).filter((x) => x.endsWith('.json'))) {
      const parsed = readJson<FixReportFile>(join(fixedDir, f));
      if (parsed) fixReports.push({ ...parsed, slug: parsed.slug ?? f.replace('.json', '') });
    }
  }
  const stats = computeStats(mySummary, olderSummary, fixReports);

  // Only the owner's articles get detail. Other writers' results are totals only.
  const articles: SiteArticle[] = [];
  for (const row of mySummary.articles) {
    if (row.verdict !== 'broken-by-updates' && row.verdict !== 'article-error') continue;
    const report = readJson<CheckReport>(join(reportsDir, `${row.slug}.json`));
    if (!report || report.username !== OWNER) continue;
    const fix = fixReports.find((f) => f.slug === row.slug);
    const repairs: SiteRepair[] = (fix?.blocks ?? []).map((b) => ({
      block: b.index,
      status: b.status === 'fixed' ? 'fixed' : 'needs-a-human',
      reason: b.reason,
      diff: b.status === 'fixed' && b.after !== null ? lineDiff(b.before, b.after) : [],
    }));
    articles.push({
      slug: report.slug,
      title: report.title,
      url: report.url,
      date: report.publishedAt.slice(0, 10),
      verdict: row.verdict === 'broken-by-updates' ? 'broken-by-updates' : 'article-error',
      problems: problemsOf(report),
      repairs,
    });
  }
  articles.sort((a, b) => (a.verdict === b.verdict ? b.date.localeCompare(a.date) : a.verdict === 'broken-by-updates' ? -1 : 1));

  return { stats, articles, generatedAt: new Date().toISOString() };
}

function problemRow(p: SiteProblem): string {
  const loc = p.line !== null ? `${htmlEscape(p.file)}:${p.line}` : htmlEscape(p.file);
  const pkg =
    p.pkg !== null
      ? `<span class="pkg">${htmlEscape(p.pkg)} ${htmlEscape(p.thenVersion ?? '?')} → ${htmlEscape(p.nowVersion ?? '?')}</span>`
      : '';
  const kind = p.kind === 'update-break' ? 'broken by an update' : 'wrong when published';
  return `        <div class="problem">
          <div class="problem-head"><span class="tag ${p.kind === 'update-break' ? 'tag-break' : 'tag-wrong'}">${kind}</span><code>${loc}</code>${pkg}</div>
          <div class="problem-msg">${htmlEscape(p.message)}</div>
        </div>`;
}

function repairBlock(r: SiteRepair): string {
  const rows = r.diff
    .map((d) => {
      const sign = d.t === ' ' ? ' ' : d.t;
      return `<div class="dl ${d.t === '-' ? 'dl-del' : d.t === '+' ? 'dl-add' : ''}"><span class="dl-sign">${sign}</span><span class="dl-code">${highlight(d.text)}</span></div>`;
    })
    .join('\n');
  return `        <div class="repair">
          <div class="repair-head">Block #${r.block + 1} — ${r.status === 'fixed' ? 'repaired' : 'left for a human'}</div>
          <div class="repair-reason">${htmlEscape(r.reason ?? '')}</div>
          <div class="diff">${rows}</div>
        </div>`;
}

export function renderSite(model: SiteModel): { html: string; css: string; js: string } {
  const s = model.stats;
  const stat = (n: number, label: string) => `      <div class="stat"><div class="stat-n">${n}</div><div class="stat-l">${label}</div></div>`;
  const statsHtml = [
    stat(s.myScanned, 'of my articles scanned'),
    stat(s.myTested, 'got a verdict'),
    stat(s.myWithProblems, 'have real problems'),
    stat(s.olderChecked, 'older tutorials checked'),
    stat(s.olderBroken, 'broken by updates'),
    stat(s.blocksRepaired, 'blocks repaired'),
    stat(s.blocksLeftHuman, 'left for a human'),
  ].join('\n');

  const articlesHtml = model.articles
    .map((a) => {
      const verdictTag =
        a.verdict === 'broken-by-updates'
          ? '<span class="tag tag-break">broken by updates</span>'
          : '<span class="tag tag-wrong">wrong when published</span>';
      const problems = a.problems.map(problemRow).join('\n');
      const repairs = a.repairs.length > 0 ? a.repairs.map(repairBlock).join('\n') : '        <div class="norepair">Not repaired yet — the fix stage has not been run on this article.</div>';
      return `      <details class="article">
        <summary><span class="sum-verdict">${verdictTag}</span><span class="sum-title">${htmlEscape(a.title)}</span><span class="sum-date">${a.date}</span></summary>
        <div class="article-body">
          <div class="article-meta"><a href="${htmlEscape(a.url)}">${htmlEscape(a.url)}</a></div>
          <h3>What is wrong</h3>
${problems}
          <h3>Repairs</h3>
${repairs}
        </div>
      </details>`;
    })
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tutorial-fixer — results</title>
<link rel="stylesheet" href="site.css">
</head>
<body>
<header class="top">
  <div class="wrap">
    <span class="wordmark">tutorial-fixer</span>
    <span class="commands">check · batch · fix</span>
  </div>
</header>
<main class="wrap">
  <section class="intro">
    <h1>Tutorials keep getting readers long after their code stops working — and nobody re-checks them.</h1>
    <p class="sub">tutorial-fixer re-checks published DEV tutorials against the publish-date and current versions of their npm packages, finds what broke, and repairs it. The numbers and findings below are computed from the saved reports; nothing is typed in.</p>
  </section>

  <section class="numbers" aria-label="Results so far">
${statsHtml}
  </section>

  <section class="articles">
    <h2>My ${model.articles.length} articles with real problems</h2>
    <p class="sectionnote">Open each one for the broken line, what is wrong, the package and both versions, and the repair diff where there is one. Results for tutorials by other writers appear only as totals above.</p>
${articlesHtml}
  </section>

  <section class="how">
    <h2>How it decides</h2>
    <ol>
      <li>Every block of code is type checked twice in Docker: once against each package's newest version on the article's publish date, once against today's versions.</li>
      <li>Only errors a reader would really hit count — an import the package does not export, a method it does not have, wrong arguments, JSX in a .ts file, an install of a package that is not on npm. Missing context is set aside, not blamed.</li>
      <li>An error that appears only under today's versions is broken by an update; one present under both was wrong when published. The tool then moves one package at a time to find which update caused it.</li>
      <li>Every repair is re-checked the same way, and anything that still fails — or needs invented code — is handed to a human.</li>
    </ol>
    <div class="note">It type checks code. It does not run it.</div>
  </section>
</main>
<footer class="foot">
  <div class="wrap">Generated ${htmlEscape(model.generatedAt.slice(0, 10))} · tutorial-fixer · DEV · npm · Docker · Fireworks</div>
</footer>
<script src="site.js"></script>
</body>
</html>`;

  const css = `:root {
  --bg: #fcfcfa;
  --ink: #1c1e21;
  --mid: #5b6068;
  --line: #e3e4e8;
  --accent: #0b5cc0;
  --accent-ink: #0b5cc0;
  --del: #b3564b;
  --del-bg: #fdf1ef;
  --add: #2c7a4b;
  --add-bg: #eef6f0;
  --mono: ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.6 -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; }
.wrap { max-width: 980px; margin: 0 auto; padding: 0 24px; }
.top { border-bottom: 1px solid var(--line); background: #fff; }
.top .wrap { display: flex; align-items: baseline; justify-content: space-between; padding-top: 14px; padding-bottom: 14px; }
.wordmark { font-weight: 700; font-size: 18px; letter-spacing: -0.02em; }
.wordmark::after { content: ""; }
.commands { color: var(--mid); font-family: var(--mono); font-size: 13px; }
.intro { padding: 56px 0 8px; }
.intro h1 { font-size: clamp(26px, 4vw, 40px); line-height: 1.2; letter-spacing: -0.02em; margin: 0 0 12px; max-width: 30ch; }
.sub { color: var(--mid); max-width: 62ch; margin: 0; }
.numbers { display: flex; flex-wrap: wrap; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); margin: 36px 0; padding: 18px 0; }
.stat { padding: 6px 26px 6px 22px; border-left: 1px solid var(--line); flex: 1 1 120px; min-width: 130px; }
.stat:first-child { border-left: none; padding-left: 0; }
.stat-n { font-family: var(--mono); font-size: 34px; font-weight: 700; color: var(--accent); line-height: 1.1; }
.stat-l { color: var(--mid); font-size: 13px; margin-top: 2px; }
h2 { font-size: 22px; letter-spacing: -0.01em; margin: 40px 0 6px; }
.sectionnote { color: var(--mid); margin: 0 0 18px; max-width: 70ch; }
details.article { border: 1px solid var(--line); border-radius: 6px; background: #fff; margin: 0 0 12px; }
details.article[open] { border-color: var(--accent); }
details.article > summary { list-style: none; cursor: pointer; padding: 14px 18px; display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
details.article > summary::-webkit-details-marker { display: none; }
details.article > summary::before { content: "+"; color: var(--accent); font-family: var(--mono); font-weight: 700; }
details.article[open] > summary::before { content: "\\2212"; }
.sum-title { font-weight: 600; }
.sum-date { color: var(--mid); font-size: 13px; margin-left: auto; font-family: var(--mono); }
.article-body { padding: 4px 18px 18px; border-top: 1px solid var(--line); }
.article-meta a { color: var(--accent-ink); text-decoration: none; font-family: var(--mono); font-size: 13px; }
.article-body h3 { font-size: 14px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--mid); margin: 18px 0 10px; }
.tag { font-family: var(--mono); font-size: 12px; padding: 2px 8px; border-radius: 3px; white-space: nowrap; }
.tag-break { color: var(--del); background: var(--del-bg); }
.tag-wrong { color: var(--add); background: var(--add-bg); }
.problem { border-left: 3px solid var(--line); padding: 8px 0 8px 14px; margin: 0 0 10px; }
.problem-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.problem-head code { font-family: var(--mono); font-size: 13px; color: var(--ink); }
.pkg { font-family: var(--mono); font-size: 12px; color: var(--accent-ink); }
.problem-msg { color: var(--mid); font-size: 14px; margin-top: 4px; font-family: var(--mono); overflow-wrap: anywhere; }
.repair { margin: 0 0 18px; }
.repair-head { font-weight: 600; margin-bottom: 2px; }
.repair-reason { color: var(--mid); font-size: 14px; margin-bottom: 10px; }
.norepair { color: var(--mid); font-size: 14px; border-left: 3px solid var(--line); padding-left: 14px; }
.diff { font-family: var(--mono); font-size: 13.5px; line-height: 1.55; border: 1px solid var(--line); border-radius: 4px; overflow-x: auto; background: #fff; }
.dl { display: flex; white-space: pre; }
.dl-sign { width: 2ch; flex: none; color: var(--mid); text-align: center; user-select: none; }
.dl-code { flex: 1; }
.dl-del { background: var(--del-bg); }
.dl-del .dl-sign, .dl-del .dl-code { color: var(--del); }
.dl-add { background: var(--add-bg); }
.dl-add .dl-sign, .dl-add .dl-code { color: var(--add); }
.tok-k { color: #0b5cc0; font-weight: 600; }
.tok-s { color: #7a4e2d; }
.tok-c { color: #777c86; font-style: italic; }
.tok-n { color: #7a4e2d; }
.how ol { padding-left: 20px; max-width: 76ch; }
.how li { margin-bottom: 10px; }
.note { margin-top: 28px; border-left: 3px solid var(--accent); padding: 10px 16px; background: #fff; font-weight: 600; }
.foot { border-top: 1px solid var(--line); margin-top: 48px; padding: 18px 0 28px; color: var(--mid); font-size: 13px; font-family: var(--mono); }
@media (max-width: 640px) {
  .stat { flex: 1 1 40%; padding: 6px 12px; }
  .stat:nth-child(odd) { border-left: none; padding-left: 0; }
  .intro { padding-top: 36px; }
  .sum-date { margin-left: 0; }
}
`;

  const js = `document.querySelectorAll('details.article > summary').forEach(function (s) {
  s.addEventListener('keydown', function (e) { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); s.parentElement.open = !s.parentElement.open; } });
});
`;

  return { html, css, js };
}

export function buildSite(opts: { reportsDir?: string; fixedDir?: string; outDir?: string } = {}): { siteDir: string; model: SiteModel } {
  const model = buildSiteModel(opts);
  const { html, css, js } = renderSite(model);
  const siteDir = opts.outDir ?? join(process.cwd(), 'site');
  mkdirSync(siteDir, { recursive: true });
  writeFileSync(join(siteDir, 'index.html'), html);
  writeFileSync(join(siteDir, 'site.css'), css);
  writeFileSync(join(siteDir, 'site.js'), js);

  // Copies for judges: only the owner's reports and fixes, nothing from other writers.
  const reportsDir = opts.reportsDir ?? join(process.cwd(), 'reports');
  const fixedDir = opts.fixedDir ?? join(process.cwd(), 'fixed');
  const exReports = join(process.cwd(), 'examples', 'reports');
  const exFixed = join(process.cwd(), 'examples', 'fixed');
  rmSync(exReports, { recursive: true, force: true });
  rmSync(exFixed, { recursive: true, force: true });
  mkdirSync(exReports, { recursive: true });
  mkdirSync(exFixed, { recursive: true });
  for (const a of model.articles) {
    copyFileSync(join(reportsDir, `${a.slug}.json`), join(exReports, `${a.slug}.json`));
    for (const ext of ['.json', '.md']) {
      const src = join(fixedDir, `${a.slug}${ext}`);
      if (existsSync(src)) copyFileSync(src, join(exFixed, `${a.slug}${ext}`));
    }
  }
  return { siteDir, model };
}
