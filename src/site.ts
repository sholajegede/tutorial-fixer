import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckReport } from './check';

const OWNER = 'sholajegede';

// Set this to your repository URL to show the GitHub link in the nav and footer.
const GITHUB_URL = '';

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
  summary: string;
  diff: Array<{ t: '-' | '+' | ' '; text: string }>;
}

export interface SiteArticle {
  slug: string;
  title: string;
  url: string;
  date: string;
  verdict: 'broken-by-updates' | 'article-error';
  coverage: { checked: number; total: number };
  versions: Array<{ name: string; then: string; now: string }>;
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

export interface VerdictBreakdown {
  broken: number;
  articleError: number;
  noBreak: number;
  couldNotCheck: number;
  total: number;
}

export interface HeroExample {
  beforeLine: string;
  afterLine: string;
  errorLine: string;
}

export interface SiteModel {
  stats: SiteStats;
  breakdown: { my: VerdictBreakdown; older: VerdictBreakdown };
  hero: HeroExample | null;
  howOutputs: string[];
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

function breakdownOf(rows: SummaryRow[]): VerdictBreakdown {
  const b: VerdictBreakdown = { broken: 0, articleError: 0, noBreak: 0, couldNotCheck: 0, total: rows.length };
  for (const r of rows) {
    if (r.verdict === 'broken-by-updates') b.broken++;
    else if (r.verdict === 'article-error') b.articleError++;
    else if (r.verdict === 'no-break-found') b.noBreak++;
    else b.couldNotCheck++;
  }
  return b;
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
  found?: number;
  fixed: number;
  needsHuman: number;
}

// Pick the repair shown in the hero: prefer a removed method/field whose name
// appears in a "does not exist on type" error; otherwise any real code change.
function pickHero(articles: SiteArticle[]): HeroExample | null {
  let best: { score: number; hero: HeroExample } | null = null;
  for (const a of articles) {
    for (const r of a.repairs) {
      if (r.status !== 'fixed') continue;
      const removed = r.diff.filter((d) => d.t === '-').map((d) => d.text.trim()).filter((l) => l && !l.startsWith('//'));
      const added = r.diff.filter((d) => d.t === '+').map((d) => d.text.trim()).filter((l) => l && !l.startsWith('//'));
      for (const beforeLine of removed) {
        for (const afterLine of added) {
          const wordsBefore = new Set(beforeLine.split(/[^A-Za-z0-9_$]+/).filter((w) => w.length > 3));
          const wordsAfter = new Set(afterLine.split(/[^A-Za-z0-9_$]+/).filter((w) => w.length > 3));
          const changed = [...wordsBefore].filter((w) => !wordsAfter.has(w));
          if (changed.length === 0) continue;
          const err = a.problems.find((p) => changed.some((c) => p.message.includes(c)));
          const errorLine = err ? err.message : '';
          const score = errorLine.includes('does not exist on type') ? 2 : errorLine ? 1 : 0;
          if (!best || score > best.score) best = { score, hero: { beforeLine, afterLine, errorLine } };
        }
      }
    }
  }
  return best ? best.hero : null;
}

const TOKEN_SPLIT = /[^A-Za-z0-9_$@/.-]+/;

function tokensOf(line: string): string[] {
  return line.split(TOKEN_SPLIT).filter((w) => w.length > 2);
}

// Describe what a repair changed, from the saved diff alone.
export function describeChange(diff: Array<{ t: '-' | '+' | ' '; text: string }>): string {
  const removed = diff.filter((d) => d.t === '-').map((d) => d.text.trim());
  const added = diff.filter((d) => d.t === '+').map((d) => d.text.trim());
  for (const r of removed) {
    for (const a of added) {
      if (r.startsWith('//') && a.startsWith('//')) return `updates the file name comment to ${a.replace(/^\/\/\s*/, '')}`;
      const rw = tokensOf(r);
      const aw = tokensOf(a);
      const removedOnly = rw.filter((w) => !aw.includes(w));
      const addedOnly = aw.filter((w) => !rw.includes(w));
      if (removedOnly.length > 0 && addedOnly.length > 0) return `changes ${removedOnly.join(', ')} to ${addedOnly.join(', ')}`;
    }
  }
  return 'updates the block';
}

// A sentence built from the saved error and the repair — never the model's own
// wording. "Changed / removed" claims are only made when an update broke it.
export function repairSummary(a: SiteArticle, r: SiteRepair): string {
  const removedTokens = r.diff.filter((d) => d.t === '-').flatMap((d) => tokensOf(d.text));
  const addedTokens = new Set(r.diff.filter((d) => d.t === '+').flatMap((d) => tokensOf(d.text)));
  const changed = removedTokens.filter((t) => !addedTokens.has(t));
  const problem = a.problems.find((p) => changed.some((c) => p.message.includes(c))) ?? a.problems[0];
  const cause = a.verdict === 'broken-by-updates' ? 'Broken by an update' : 'Wrong when published (the same error is there at the publish date)';
  const message = problem ? problem.message : 'type error';
  if (r.status !== 'fixed') return `${cause}: ${message}. Not repaired — left for a human.`;
  return `${cause}: ${message}. The repair ${describeChange(r.diff)}.`;
}

export interface ExamplesSummary {
  generatedAt: string;
  owner: string;
  my: {
    stats: { scanned: number; tested: number; withProblems: number; blocksRepaired: number; blocksLeftHuman: number };
    verdicts: VerdictBreakdown;
    articles: SummaryRow[];
  };
  older: { checked: number; broken: number; verdicts: VerdictBreakdown };
}

function readFixReports(fixedDir: string): FixReportFile[] {
  const out: FixReportFile[] = [];
  if (existsSync(fixedDir)) {
    for (const f of readdirSync(fixedDir).filter((x) => x.endsWith('.json'))) {
      const parsed = readJson<FixReportFile>(join(fixedDir, f));
      if (parsed) out.push({ ...parsed, slug: parsed.slug ?? f.replace('.json', '') });
    }
  }
  return out;
}

export function buildSiteModel(opts: { reportsDir?: string; fixedDir?: string; examplesDir?: string } = {}): SiteModel {
  const reportsDir = opts.reportsDir ?? join(process.cwd(), 'reports');
  const fixedDir = opts.fixedDir ?? join(process.cwd(), 'fixed');
  const examplesDir = opts.examplesDir ?? join(process.cwd(), 'examples');

  const mySummary = readJson<{ articles: SummaryRow[]; totals: { selected: number } }>(join(reportsDir, 'summary.json'));
  const olderSummary = readJson<{ articles: SummaryRow[]; totals: { selected: number } }>(join(reportsDir, 'summary-older-tutorials.json'));

  let stats: SiteStats;
  let breakdown: { my: VerdictBreakdown; older: VerdictBreakdown };
  let myRows: SummaryRow[];
  let fixReports: FixReportFile[];
  let detailReportsDir: string;
  if (mySummary && olderSummary) {
    fixReports = readFixReports(fixedDir);
    stats = computeStats(mySummary, olderSummary, fixReports);
    breakdown = { my: breakdownOf(mySummary.articles), older: breakdownOf(olderSummary.articles) };
    myRows = mySummary.articles;
    detailReportsDir = reportsDir;
  } else {
    // Fresh copy: reports/ is not committed — build the same page from examples/.
    const ex = readJson<ExamplesSummary>(join(examplesDir, 'summary.json'));
    if (!ex) {
      throw new Error('No reports/summary.json found and no examples/summary.json to fall back to — run check/batch first, or restore examples/.');
    }
    stats = {
      myScanned: ex.my.stats.scanned,
      myTested: ex.my.stats.tested,
      myWithProblems: ex.my.stats.withProblems,
      olderChecked: ex.older.checked,
      olderBroken: ex.older.broken,
      blocksRepaired: ex.my.stats.blocksRepaired,
      blocksLeftHuman: ex.my.stats.blocksLeftHuman,
    };
    breakdown = { my: ex.my.verdicts, older: ex.older.verdicts };
    myRows = ex.my.articles;
    fixReports = readFixReports(join(examplesDir, 'fixed'));
    detailReportsDir = join(examplesDir, 'reports');
  }

  // Only the owner's articles get detail. Other writers' results are totals only.
  const articles: SiteArticle[] = [];
  for (const row of myRows) {
    if (row.verdict !== 'broken-by-updates' && row.verdict !== 'article-error') continue;
    const report = readJson<CheckReport>(join(detailReportsDir, `${row.slug}.json`));
    if (!report || report.username !== OWNER) continue;
    const fix = fixReports.find((f) => f.slug === row.slug);
    const repairs: SiteRepair[] = (fix?.blocks ?? []).map((b) => ({
      block: b.index,
      status: b.status === 'fixed' ? 'fixed' : 'needs-a-human',
      reason: b.reason,
      summary: '',
      diff: b.status === 'fixed' && b.after !== null ? lineDiff(b.before, b.after) : [],
    }));
    articles.push({
      slug: report.slug,
      title: report.title,
      url: report.url,
      date: report.publishedAt.slice(0, 10),
      verdict: row.verdict === 'broken-by-updates' ? 'broken-by-updates' : 'article-error',
      coverage: { checked: report.coverage.checked, total: report.coverage.total },
      versions: report.packages.filter((p) => p.changed).map((p) => ({ name: p.name, then: p.then, now: p.now })),
      problems: problemsOf(report),
      repairs,
    });
  }
  articles.sort((a, b) => (a.verdict === b.verdict ? b.date.localeCompare(a.date) : a.verdict === 'broken-by-updates' ? -1 : 1));
  // Articles with repairs come first, most repairs at the top.
  articles.sort((a, b) => b.repairs.length - a.repairs.length);
  for (const a of articles) {
    for (const r of a.repairs) r.summary = repairSummary(a, r);
  }

  const hero = pickHero(articles);

  // Real output for the "How it decides" panel, one entry per step.
  const versionLines = articles.find((a) => a.versions.length > 0)?.versions.slice(0, 3) ?? [];
  const broken = articles.find((a) => a.verdict === 'broken-by-updates');
  const first = articles[0];
  const fixWithFound = fixReports.find((f) => f.fixed > 0);
  const howOutputs = [
    versionLines.length > 0
      ? versionLines.map((v) => `${v.name}  ${v.then} → ${v.now}`).join('\n')
      : 'no changed versions in the saved reports',
    first
      ? `verdict  ${first.verdict}\ncoverage ${first.coverage.checked}/${first.coverage.total}\nproblems ${first.problems.length}`
      : 'no saved reports',
    broken
      ? `culprit  ${broken.problems.find((p) => p.kind === 'update-break')?.pkg ?? '—'} ${broken.problems.find((p) => p.kind === 'update-break')?.thenVersion ?? ''} → ${broken.problems.find((p) => p.kind === 'update-break')?.nowVersion ?? ''}\n${broken.problems.find((p) => p.kind === 'update-break')?.file ?? ''}:${broken.problems.find((p) => p.kind === 'update-break')?.line ?? ''} ${broken.problems.find((p) => p.kind === 'update-break')?.message ?? ''}`
      : 'no update breaks in the saved reports',
    fixWithFound
      ? `found ${fixWithFound.found ?? fixWithFound.blocks.length} · fixed ${fixWithFound.fixed} · needs a human ${fixWithFound.needsHuman}\n${fixWithFound.blocks.map((b) => `block #${b.index + 1}  ${b.status}`).join('\n')}`
      : 'the fix stage has not been run yet',
  ];

  return {
    stats,
    breakdown,
    hero,
    howOutputs,
    articles,
    generatedAt: new Date().toISOString(),
  };
}

// ---------------------------------------------------------------- rendering

function mark(): string {
  return '<svg class="mark" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><rect x="1" y="1" width="10" height="10" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M1 11 11 1" stroke="currentColor" stroke-width="1.6"/></svg>';
}

function sectionLabel(text: string): string {
  return `<div class="slabel">${mark()}<span>${htmlEscape(text)}</span></div>`;
}

function heading(dark: string, faded: string, id?: string): string {
  const idAttr = id ? ` id="${id}"` : '';
  return `<h2${idAttr} class="h"><span class="h-a">${htmlEscape(dark)}</span> <span class="h-b">${htmlEscape(faded)}</span></h2>`;
}

function diffHtml(diff: Array<{ t: '-' | '+' | ' '; text: string }>, label: string): string {
  const rows = diff
    .map((d) => {
      const cls = d.t === '-' ? 'dl-del' : d.t === '+' ? 'dl-add' : 'dl-ctx';
      const sign = d.t === ' ' ? ' ' : d.t === '-' ? '−' : '+';
      return `<div class="dl ${cls}"><span class="dl-sign" aria-hidden="true">${sign}</span><span class="dl-code">${highlight(d.text)}</span></div>`;
    })
    .join('\n');
  return `<div class="diff" role="group" aria-label="${htmlEscape(label)}">
            <div class="diff-legend"><span class="lg lg-del"><b aria-hidden="true">−</b> removed</span><span class="lg lg-add"><b aria-hidden="true">+</b> added</span></div>
            <div class="diff-body">${rows}</div>
          </div>`;
}

function problemRow(p: SiteProblem): string {
  const loc = p.line !== null ? `${htmlEscape(p.file)}:${p.line}` : htmlEscape(p.file);
  const pkg =
    p.pkg !== null
      ? `<div class="pkg"><span class="k">package</span> ${htmlEscape(p.pkg)} <span class="ver">${htmlEscape(p.thenVersion ?? '?')} → ${htmlEscape(p.nowVersion ?? '?')}</span></div>`
      : '';
  const kind = p.kind === 'update-break' ? 'broken by an update' : 'wrong when published';
  return `            <div class="problem">
              <div class="problem-head"><span class="tag ${p.kind === 'update-break' ? 'tag-break' : 'tag-wrong'}">${kind}</span><code class="loc">${loc}</code></div>
              <div class="problem-msg">${htmlEscape(p.message)}</div>
              ${pkg}
            </div>`;
}

function repairBlock(r: SiteRepair): string {
  const head = r.status === 'fixed' ? `Block #${r.block + 1} — repaired` : `Block #${r.block + 1} — left for a human`;
  const body = r.status === 'fixed' ? diffHtml(r.diff, `Repair diff for block ${r.block + 1}`) : '';
  return `            <div class="repair">
              <div class="repair-head">${htmlEscape(head)}</div>
              <div class="repair-reason">${htmlEscape(r.summary)}</div>
              ${body}
            </div>`;
}

function bar(b: VerdictBreakdown, label: string): string {
  const pct = (n: number) => `${((n / Math.max(b.total, 1)) * 100).toFixed(2)}%`;
  const seg = (cls: string, n: number, name: string) =>
    n > 0 ? `<span class="seg ${cls}" style="width:${pct(n)}" title="${name}: ${n}"></span>` : '';
  return `<div class="barwrap">
              <div class="bar" role="img" aria-label="${htmlEscape(label)}: ${b.broken} broken by updates, ${b.articleError} article errors, ${b.noBreak} no break found, ${b.couldNotCheck} could not check, of ${b.total}">
                ${seg('seg-broken', b.broken, 'broken by updates')}${seg('seg-err', b.articleError, 'article error')}${seg('seg-ok', b.noBreak, 'no break found')}${seg('seg-cnc', b.couldNotCheck, 'could not check')}
              </div>
              <ul class="legend">
                <li><i class="sw sw-broken"></i><span class="mono">${b.broken}</span> broken by updates</li>
                <li><i class="sw sw-err"></i><span class="mono">${b.articleError}</span> article errors</li>
                <li><i class="sw sw-ok"></i><span class="mono">${b.noBreak}</span> no break found</li>
                <li><i class="sw sw-cnc"></i><span class="mono">${b.couldNotCheck}</span> could not check</li>
              </ul>
            </div>`;
}

const HOW_STEPS: Array<{ title: string; text: string }> = [
  {
    title: 'Two copies, two dates',
    text: 'Every code block is installed and type checked twice inside Docker: once against each package\'s newest version published on or before the article\'s publish date, once against today\'s latest versions.',
  },
  {
    title: 'What counts as a problem',
    text: 'Only errors a reader would really hit: a package that is not on npm, an import the package does not export, a file type that is wrong (JSX in a .ts file), or a method or field that is in neither the package\'s types nor its JavaScript. Type disagreements — extra props, extra keys, values that do not match a type — are reported in the report but not counted as mistakes. Missing context is set aside.',
  },
  {
    title: 'Broken by an update, or wrong when published',
    text: 'An error that appears only under today\'s versions means an update broke it; the tool moves one package at a time from its old version to the new one to name the culprit. An error present under both versions was wrong when published.',
  },
  {
    title: 'Repair, then re-check',
    text: 'The model gets the block, the exact errors, both versions and the package\'s real names, closest first. A repair is rejected if it adds @ts-ignore, a new any, or a cast that hides the error. Every accepted repair is type checked again in Docker; after three failed attempts the block is left for a human.',
  },
];

function heroTexture(): string {
  const glyphs = ['const', '=>', '{', '}', 'await', 'fn(', ')', ';', 'TS2339', 'import', '//', '.tsx', '404', 'return', 'type', '+', '−', '()', '[]', 'export', '?', 'async'];
  const rows: string[] = [];
  for (let r = 0; r < 16; r++) {
    let line = '';
    for (let c = 0; c < 46; c++) line += glyphs[(r * 7 + c * 3 + ((r * c) % 5)) % glyphs.length] + ' ';
    rows.push(line.trimEnd());
  }
  return rows.join('\n');
}

export function renderSite(model: SiteModel): { html: string; css: string; js: string } {
  const s = model.stats;
  const n = model.articles.length;

  const navLinks = [
    '<a href="#results">Results</a>',
    '<a href="#articles">Articles</a>',
    '<a href="#how">How it decides</a>',
    GITHUB_URL ? `<a href="${htmlEscape(GITHUB_URL)}" rel="noopener">GitHub</a>` : '',
  ].filter(Boolean).join('\n      ');

  const heroCode = model.hero
    ? `<div class="hero-panel" id="hero-panel" aria-label="A real repair from the billing article">
          <div class="hp-head"><span class="hp-dot" aria-hidden="true"></span><span class="mono">repair · billing article · block #5</span></div>
          <div class="hp-step hp-broken" data-step="0"><div class="hp-label"><span class="hp-num">1</span> the broken line</div><div class="hp-code dl-del"><span class="dl-sign" aria-hidden="true">−</span><span class="dl-code">${highlight(model.hero.beforeLine)}</span></div></div>
          <div class="hp-step hp-error" data-step="1"><div class="hp-label"><span class="hp-num">2</span> the error</div><div class="hp-code hp-err">${htmlEscape(model.hero.errorLine || 'type check failed')}</div></div>
          <div class="hp-step hp-fixed" data-step="2"><div class="hp-label"><span class="hp-num">3</span> the fixed line</div><div class="hp-code dl-add"><span class="dl-sign" aria-hidden="true">+</span><span class="dl-code">${highlight(model.hero.afterLine)}</span></div></div>
          <div class="hp-step hp-pass" data-step="3"><div class="hp-label"><span class="hp-num">4</span> re-check</div><div class="hp-code hp-ok">re-check passed — type checks with current versions</div></div>
        </div>`
    : `<div class="hero-panel" id="hero-panel"><div class="hp-head"><span class="mono">no repaired block saved yet</span></div></div>`;

  const stat = (num: number, label: string) =>
    `<div class="stat"><div class="stat-n mono">${num}</div><div class="stat-l">${htmlEscape(label)}</div></div>`;
  const statsHtml = [
    stat(s.myScanned, 'of my articles scanned'),
    stat(s.myTested, 'got a verdict'),
    stat(s.myWithProblems, 'have real problems'),
    stat(s.olderChecked, 'older tutorials checked'),
    stat(s.olderBroken, 'older tutorials broken by updates'),
    stat(s.blocksRepaired, 'blocks repaired'),
    stat(s.blocksLeftHuman, 'blocks left for a human'),
  ].join('\n        ');

  const articlesHtml = model.articles
    .map((a, i) => {
      const verdictTag =
        a.verdict === 'broken-by-updates'
          ? '<span class="tag tag-break">broken by updates</span>'
          : '<span class="tag tag-wrong">wrong when published</span>';
      const problems = a.problems.map(problemRow).join('\n');
      const repairs = a.repairs.length > 0
        ? a.repairs.map(repairBlock).join('\n')
        : '            <div class="norepair">Not repaired yet — the fix stage has not been run on this article.</div>';
      return `        <details class="article" id="article-${i + 1}">
          <summary>
            <span class="row-num mono">${String(i + 1).padStart(2, '0')}</span>
            <span class="row-main"><span class="row-title">${htmlEscape(a.title)}</span><span class="row-meta">${verdictTag}<span class="mono row-date">${htmlEscape(a.date)}</span></span></span>
            <span class="row-plus" aria-hidden="true">+</span>
          </summary>
          <div class="article-body">
            <div class="article-meta"><a href="${htmlEscape(a.url)}">${htmlEscape(a.url)}</a></div>
            <h3 class="sub-label">${sectionLabel('What is wrong')}</h3>
${problems}
            <h3 class="sub-label">${sectionLabel('Repairs')}</h3>
${repairs}
          </div>
        </details>`;
    })
    .join('\n');

  const stepsHtml = HOW_STEPS.map(
    (st, i) => `          <li class="step">
            <button type="button" class="step-btn${i === 0 ? ' is-active' : ''}" data-step="${i}" aria-controls="step-out-${i}" aria-pressed="${i === 0 ? 'true' : 'false'}">
              <span class="step-num mono">${String(i + 1).padStart(2, '0')}</span>
              <span class="step-body"><span class="step-title">${htmlEscape(st.title)}</span><span class="step-text">${htmlEscape(st.text)}</span></span>
            </button>
          </li>`,
  ).join('\n');
  const outputsHtml = model.howOutputs
    .map((o, i) => `<pre class="step-out${i === 0 ? ' is-active' : ''}" id="step-out-${i}" data-step="${i}">${htmlEscape(o)}</pre>`)
    .join('\n          ');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>tutorial-fixer — results</title>
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<nav class="nav" aria-label="Main">
  <div class="wrap nav-row">
    <a class="brand" href="#top">tutorial-fixer</a>
    <div class="nav-links">
      ${navLinks}
    </div>
  </div>
</nav>

<header class="hero" id="top">
  <pre class="hero-tex" aria-hidden="true">${htmlEscape(heroTexture())}</pre>
  <div class="wrap hero-grid">
    <div class="hero-copy">
      <div class="hero-kicker mono">${mark()} check · batch · fix</div>
      <h1 class="hero-h1"><span class="h-a">Tutorials stop working after they're published.</span> <span class="h-b">Nobody <span class="nw">re-checks</span> them.</span></h1>
      <p class="hero-sub">tutorial-fixer type checks published DEV tutorials against the publish-date and current versions of their npm packages, finds what broke, and repairs it.</p>
      <div class="hero-cta">
        <a class="btn btn-fill" href="#results"><span class="arr" aria-hidden="true">→</span>See the results</a>
        <a class="btn btn-line" href="#how"><span class="arr" aria-hidden="true">→</span>How it decides</a>
      </div>
    </div>
    <div class="hero-right">
      ${heroCode}
    </div>
  </div>
</header>

<main id="main">
  <section class="sec" id="results">
    <div class="wrap">
      ${sectionLabel('Results')}
      ${heading('What the checks', 'found so far')}
      <p class="lede">Every number below is computed from the saved reports; nothing is typed in. Results for tutorials by other writers appear as totals only.</p>
      <div class="stats">
        ${statsHtml}
      </div>
      <div class="bars">
        <div class="bar-block">
          <div class="bar-title"><span class="mono">${model.breakdown.my.total}</span> of my articles, by verdict</div>
          ${bar(model.breakdown.my, 'My articles by verdict')}
        </div>
        <div class="bar-block">
          <div class="bar-title"><span class="mono">${model.breakdown.older.total}</span> older tutorials, by verdict</div>
          ${bar(model.breakdown.older, 'Older tutorials by verdict')}
        </div>
      </div>
    </div>
  </section>

  <section class="sec" id="articles">
    <div class="wrap">
      ${sectionLabel('Articles')}
      ${heading(`My ${n} articles`, 'with real problems')}
      <p class="lede">Open a row for the broken line, what is wrong, the package and both versions, whether an update broke it or it was wrong when published, and the before/after diff where it was repaired.</p>
      <div class="rows">
${articlesHtml}
      </div>
    </div>
  </section>

  <section class="sec" id="how">
    <div class="wrap">
      ${sectionLabel('How it decides')}
      ${heading('From article to', 'a checked repair')}
      <div class="how-grid">
        <ol class="steps">
${stepsHtml}
        </ol>
        <div class="how-panel" aria-live="polite">
          <div class="hp-head"><span class="hp-dot" aria-hidden="true"></span><span class="mono">real output · saved reports</span></div>
          <div class="how-out">
          ${outputsHtml}
          </div>
        </div>
      </div>
    </div>
  </section>

  <section class="sec" id="older">
    <div class="wrap">
      ${sectionLabel('Older tutorials')}
      ${heading(`${model.breakdown.older.total} tutorials from 2021–2024,`, 'by other writers, totals only')}
      <p class="lede">Popular tutorials using packages that have had major releases since: <span class="mono">${s.olderChecked}</span> checked, <span class="mono accent">${s.olderBroken}</span> broken by updates. Their titles, links and code are not shown here.</p>
      ${bar(model.breakdown.older, 'Older tutorials by verdict')}
    </div>
  </section>

  <section class="sec sec-note">
    <div class="wrap">
      <div class="note">${mark()}<span>It type checks code. It does not run it.</span></div>
    </div>
  </section>
</main>

<footer class="foot">
  <div class="wrap foot-row">
    <div class="foot-links">
      <a href="#results">Results</a>
      <a href="#articles">Articles</a>
      <a href="#how">How it decides</a>
      ${GITHUB_URL ? `<a href="${htmlEscape(GITHUB_URL)}" rel="noopener">GitHub</a>` : ''}
    </div>
    <div class="foot-meta mono">Generated ${htmlEscape(model.generatedAt.slice(0, 10))} · DEV · npm · Docker · Fireworks</div>
  </div>
  <div class="foot-name" aria-hidden="true">tutorial-fixer</div>
</footer>
<script src="site.js"></script>
</body>
</html>`;

  const css = `@font-face{font-family:"Source Serif 4";font-weight:300;font-style:normal;font-display:swap;src:url("fonts/source-serif-4-latin-300-normal.woff2") format("woff2")}
@font-face{font-family:"Source Serif 4";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/source-serif-4-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:500;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-500-normal.woff2") format("woff2")}
@font-face{font-family:"Instrument Sans";font-weight:600;font-style:normal;font-display:swap;src:url("fonts/instrument-sans-latin-600-normal.woff2") format("woff2")}
@font-face{font-family:"Geist Mono";font-weight:400;font-style:normal;font-display:swap;src:url("fonts/geist-mono-latin-400-normal.woff2") format("woff2")}
@font-face{font-family:"Geist Mono";font-weight:500;font-style:normal;font-display:swap;src:url("fonts/geist-mono-latin-500-normal.woff2") format("woff2")}

:root {
  --peach: #f6e3d0;
  --peach-2: #f1d9c2;
  --peach-3: #e9c9ac;
  --maroon: #2b1512;
  --maroon-2: #3a1c17;
  --maroon-3: #4a241d;
  --ink: #2b1512;
  --muted: #86605a;
  --accent: #e2491b;
  --accent-2: #c93d12;
  --faded: #7d564e;
  --dash: rgba(43, 21, 18, 0.34);
  --serif: "Source Serif 4", Georgia, "Times New Roman", serif;
  --sans: "Instrument Sans", -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  --mono: "Geist Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
@media (prefers-reduced-motion: reduce) { html { scroll-behavior: auto; } }
body { margin: 0; background: var(--peach); color: var(--ink); font: 16px/1.6 var(--sans); -webkit-font-smoothing: antialiased; overflow-x: hidden; }
.wrap { max-width: 1180px; margin: 0 auto; padding: 0 28px; }
a { color: var(--accent-2); }
.mono { font-family: var(--mono); }
.nw { white-space: nowrap; }
.skip { position: absolute; left: -9999px; top: 0; background: var(--maroon); color: var(--peach); padding: 10px 14px; z-index: 100; }
.skip:focus { left: 12px; top: 12px; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }

/* nav */
.nav { background: var(--maroon); color: var(--peach); border-bottom: 1px dashed rgba(246, 227, 208, 0.28); }
.nav-row { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding-top: 14px; padding-bottom: 14px; flex-wrap: wrap; }
.brand { font-family: var(--serif); font-weight: 400; font-size: 22px; letter-spacing: -0.01em; color: var(--peach); text-decoration: none; }
.nav-links { display: flex; gap: 22px; flex-wrap: wrap; }
.nav-links a { font-family: var(--mono); font-size: 14px; color: var(--peach); text-decoration: none; border-bottom: 1px dashed transparent; padding-bottom: 2px; }
.nav-links a:hover, .nav-links a:focus-visible { border-bottom-color: var(--accent); color: #fff; }

/* hero */
.hero { position: relative; overflow: hidden; background: linear-gradient(180deg, #170a08 0%, #3d120d 28%, #8f2a12 55%, #d95a22 78%, var(--peach) 100%); color: #fbeadc; }
.hero-tex { position: absolute; inset: 0; margin: 0; padding: 18px 22px; font-family: var(--mono); font-size: 13px; line-height: 1.9; color: #fbeadc; opacity: 0.09; white-space: pre; overflow: hidden; pointer-events: none; user-select: none; }
.hero-grid { position: relative; display: grid; grid-template-columns: minmax(0, 1.05fr) minmax(0, 1fr); gap: 44px; align-items: center; padding-top: 76px; padding-bottom: 96px; }
.hero-grid > * { min-width: 0; }
.hero-kicker { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; letter-spacing: 0.04em; color: #f7d9c4; background: rgba(23, 10, 8, 0.35); border: 1px dashed rgba(251, 234, 220, 0.4); padding: 6px 12px; margin-bottom: 22px; }
.hero-kicker .mark { color: var(--accent); }
.hero-h1 { font-family: var(--serif); font-weight: 300; font-size: clamp(34px, 5vw, 64px); line-height: 1.04; letter-spacing: -0.015em; margin: 0 0 20px; color: #fff3e6; text-wrap: balance; }
.hero-h1 .h-b { color: rgba(255, 243, 230, 0.68); }
.hero-sub { font-size: 18px; line-height: 1.55; max-width: 46ch; color: #f6dcc9; margin: 0 0 30px; }
.hero-cta { display: flex; gap: 14px; flex-wrap: wrap; }
.btn { display: inline-flex; align-items: center; gap: 10px; font-family: var(--sans); font-weight: 600; font-size: 16px; text-decoration: none; padding: 13px 20px; border: 1.5px solid transparent; }
.btn .arr { font-family: var(--mono); font-weight: 500; }
.btn-fill { background: #fbe3cf; color: var(--maroon); border-color: #fbe3cf; }
.btn-fill:hover { background: #f3d2b6; border-color: #f3d2b6; }
.btn-line { background: transparent; color: #fff3e6; border-color: rgba(255, 243, 230, 0.7); }
.btn-line:hover { border-color: #fff3e6; background: rgba(255, 243, 230, 0.08); }

.hero-panel { background: var(--maroon); border: 1px solid var(--maroon-3); box-shadow: 10px 10px 0 rgba(23, 10, 8, 0.35); color: #f7e6d8; padding: 0 0 8px; }
.hp-head { display: flex; align-items: center; gap: 10px; padding: 12px 18px; border-bottom: 1px dashed rgba(246, 227, 208, 0.25); font-size: 13px; color: #d9b9a8; }
.hp-dot { width: 8px; height: 8px; background: var(--accent); display: inline-block; }
.hp-step { padding: 12px 18px 4px; border-left: 3px solid transparent; }
.hp-label { font-family: var(--mono); font-size: 12.5px; letter-spacing: 0.03em; color: #cfa593; margin-bottom: 6px; display: flex; align-items: center; gap: 8px; }
.hp-num { display: inline-flex; width: 18px; height: 18px; align-items: center; justify-content: center; background: rgba(226, 73, 27, 0.2); color: #ffb99c; font-size: 11px; }
.hp-code { font-family: var(--mono); font-size: 15px; line-height: 1.55; padding: 8px 12px; display: flex; gap: 8px; white-space: pre-wrap; overflow-wrap: anywhere; }
.hp-code .dl-sign { flex: none; }
.hp-err { color: #ffc0ab; background: rgba(226, 73, 27, 0.14); border-left: 2px solid var(--accent); white-space: pre-wrap; overflow-wrap: anywhere; display: block; }
.hp-ok { color: #a9e6b5; background: rgba(70, 160, 95, 0.16); border-left: 2px solid #5fbf7c; display: block; }
.hp-step .dl-del { background: rgba(226, 73, 27, 0.14); color: #ffc0ab; }
.hp-step .dl-add { background: rgba(70, 160, 95, 0.16); color: #a9e6b5; }
.hp-step .tok-k { color: #ffd9a6; }
.hp-step .tok-s { color: #f5c99b; }
.hp-step .tok-n { color: #f5c99b; }
.hp-step .tok-c { color: #b79a8c; }
.hero-panel.anim .hp-step { opacity: 0.22; transition: opacity 0.35s ease; }
.hero-panel.anim .hp-step.is-shown { opacity: 1; }
.hero-panel.anim .hp-step.is-active { border-left-color: var(--accent); }
@media (prefers-reduced-motion: reduce) { .hero-panel.anim .hp-step { transition: none; } }

/* sections */
.sec { position: relative; padding: 72px 0 8px; }
.sec::before { content: ""; position: absolute; top: 0; left: 28px; right: 28px; border-top: 1px dashed var(--dash); }
.sec::after { content: ""; position: absolute; top: -4px; left: 28px; width: 7px; height: 7px; background: var(--ink); }
.slabel { display: inline-flex; align-items: center; gap: 8px; background: var(--peach-3); color: var(--ink); font-family: var(--mono); font-size: 13px; letter-spacing: 0.04em; padding: 5px 10px; margin-bottom: 20px; }
.slabel .mark { color: var(--accent-2); }
.h { font-family: var(--serif); font-weight: 300; font-size: clamp(30px, 4vw, 50px); line-height: 1.06; letter-spacing: -0.015em; margin: 0 0 16px; max-width: 24ch; text-wrap: balance; }
.h .h-a { color: var(--ink); }
.h .h-b { color: var(--faded); }
.lede { font-size: 17px; color: var(--muted); max-width: 62ch; margin: 0 0 34px; }
.accent { color: var(--accent-2); font-weight: 500; }

/* stats */
.stats { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 12px; margin-bottom: 40px; }
.stat { background: var(--maroon); color: #f7e6d8; padding: 18px 16px 16px; border-top: 3px solid var(--accent); }
.stat-n { font-family: var(--mono); font-size: 40px; font-weight: 500; line-height: 1; color: #ffb48f; }
.stat-l { font-size: 14px; line-height: 1.35; color: #e3c7b6; margin-top: 8px; }

/* bars */
.bars { display: grid; grid-template-columns: 1fr 1fr; gap: 30px; margin-bottom: 44px; }
.bar-title { font-size: 15px; color: var(--ink); margin-bottom: 10px; }
.bar { display: flex; height: 22px; background: var(--peach-2); border: 1px solid var(--dash); overflow: hidden; }
.seg { display: block; height: 100%; }
.seg-broken { background: var(--accent); }
.seg-err { background: #b3542f; }
.seg-ok { background: var(--maroon); }
.seg-cnc { background: var(--peach-3); }
.barwrap { margin-bottom: 26px; }
#older .barwrap { margin-bottom: 48px; }
.legend { list-style: none; padding: 0; margin: 10px 0 0; display: flex; flex-wrap: wrap; gap: 6px 18px; font-size: 14px; color: var(--muted); }
.legend li { display: inline-flex; align-items: center; gap: 6px; }
.legend .mono { color: var(--ink); }
.sw { width: 10px; height: 10px; display: inline-block; }
.sw-broken { background: var(--accent); }
.sw-err { background: #b3542f; }
.sw-ok { background: var(--maroon); }
.sw-cnc { background: var(--peach-3); border: 1px solid var(--dash); }

/* articles */
.rows { border-top: 1px dashed var(--dash); }
details.article { border-bottom: 1px dashed var(--dash); }
details.article > summary { list-style: none; cursor: pointer; display: flex; align-items: baseline; gap: 18px; padding: 22px 0; }
details.article > summary::-webkit-details-marker { display: none; }
.row-num { font-size: 14px; color: var(--accent-2); flex: none; width: 2.4ch; }
.row-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
.row-title { font-family: var(--serif); font-weight: 400; font-size: clamp(20px, 2.4vw, 28px); line-height: 1.15; letter-spacing: -0.01em; color: var(--ink); }
.row-meta { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.row-date { font-size: 13px; color: var(--muted); }
.row-plus { font-family: var(--mono); font-size: 26px; font-weight: 400; color: var(--accent-2); flex: none; line-height: 1; }
details.article[open] .row-plus { transform: rotate(45deg); }
.article-body { padding: 4px 0 26px 44px; }
.article-meta { margin-bottom: 6px; }
.article-meta a { font-family: var(--mono); font-size: 14px; color: var(--accent-2); text-decoration: none; border-bottom: 1px dashed var(--accent-2); overflow-wrap: anywhere; }
.sub-label { margin: 22px 0 12px; font-weight: 400; }
.problem { border-left: 2px dashed var(--dash); padding: 4px 0 4px 16px; margin: 0 0 16px; }
.problem-head { display: flex; gap: 12px; align-items: baseline; flex-wrap: wrap; }
.loc { font-family: var(--mono); font-size: 15px; color: var(--ink); overflow-wrap: anywhere; }
.pkg { font-family: var(--mono); font-size: 14px; color: var(--ink); margin-top: 8px; }
.pkg .k { color: var(--muted); }
.pkg .ver { color: var(--accent-2); }
.problem-msg { color: var(--muted); font-size: 15px; margin-top: 6px; font-family: var(--mono); overflow-wrap: anywhere; }
.tag { font-family: var(--mono); font-size: 12.5px; padding: 3px 8px; white-space: nowrap; display: inline-block; }
.tag-break { background: var(--accent); color: #fff7ee; }
.tag-wrong { background: var(--maroon); color: #f7e6d8; }
.repair { margin: 0 0 22px; }
.repair-head { font-weight: 600; margin-bottom: 4px; }
.repair-reason { color: var(--muted); font-size: 16px; margin-bottom: 12px; }
.norepair { color: var(--muted); font-size: 16px; border-left: 2px dashed var(--dash); padding-left: 16px; }

/* diffs on dark panels */
.diff { background: var(--maroon); border: 1px solid var(--maroon-3); }
.diff-legend { display: flex; gap: 18px; padding: 10px 16px; border-bottom: 1px dashed rgba(246, 227, 208, 0.25); font-family: var(--mono); font-size: 13px; }
.lg-del { color: #ffb3a0; }
.lg-add { color: #a9e6b5; }
.lg-ctx { color: #c9ac9d; }
.diff-body { overflow-x: auto; padding: 8px 0; }
.dl { display: flex; white-space: pre; font-family: var(--mono); font-size: 15px; line-height: 1.6; color: #f7e6d8; }
.dl-sign { width: 2.2ch; flex: none; text-align: center; user-select: none; font-weight: 500; }
.dl-code { flex: 1; }
.dl-del { background: rgba(226, 73, 27, 0.18); color: #ffc0ab; }
.dl-del .dl-sign { color: #ff8f6a; }
.dl-add { background: rgba(70, 160, 95, 0.18); color: #a9e6b5; }
.dl-add .dl-sign { color: #7fdc9a; }
.tok-k { color: #ffd9a6; }
.tok-s { color: #f5c99b; }
.tok-c { color: #b79a8c; font-style: italic; }
.tok-n { color: #f5c99b; }

/* how it decides */
.how-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 36px; align-items: start; margin-bottom: 30px; }
.steps { list-style: none; margin: 0; padding: 0; }
.step { border-top: 1px dashed var(--dash); }
.step:last-child { border-bottom: 1px dashed var(--dash); }
.step-btn { display: flex; gap: 16px; width: 100%; text-align: left; background: none; border: 0; padding: 18px 12px 18px 0; cursor: pointer; color: var(--ink); font: inherit; }
.step-btn:hover .step-title { color: var(--accent-2); }
.step-btn.is-active { border-left: 3px solid var(--accent); padding-left: 12px; background: rgba(226, 73, 27, 0.06); }
.step-num { font-size: 13px; color: var(--accent-2); flex: none; width: 2.4ch; padding-top: 3px; }
.step-body { display: flex; flex-direction: column; gap: 6px; }
.step-title { font-weight: 600; font-size: 17px; }
.step-text { font-size: 16px; color: var(--muted); line-height: 1.55; }
.how-panel { background: var(--maroon); border: 1px solid var(--maroon-3); color: #f7e6d8; position: sticky; top: 18px; }
.how-out { padding: 16px 18px 18px; min-height: 150px; }
.step-out { display: none; margin: 0; font-family: var(--mono); font-size: 15px; line-height: 1.65; white-space: pre-wrap; overflow-wrap: anywhere; color: #f7e6d8; }
.step-out.is-active { display: block; }

/* note */
.sec-note { padding-bottom: 72px; }
.note { display: inline-flex; align-items: center; gap: 12px; background: var(--maroon); color: #fff3e6; font-family: var(--serif); font-size: clamp(20px, 2.4vw, 28px); font-weight: 300; padding: 18px 24px; border-left: 4px solid var(--accent); }
.note .mark { color: var(--accent); flex: none; }

/* footer */
.foot { position: relative; overflow: hidden; background: var(--maroon); color: #f7e6d8; padding: 30px 0 0; }
.foot-row { display: flex; justify-content: space-between; gap: 18px; flex-wrap: wrap; align-items: center; }
.foot-links { display: flex; gap: 22px; flex-wrap: wrap; }
.foot-links a { font-family: var(--mono); font-size: 14px; color: #f7e6d8; text-decoration: none; border-bottom: 1px dashed transparent; }
.foot-links a:hover, .foot-links a:focus-visible { border-bottom-color: var(--accent); }
.foot-meta { font-size: 13px; color: #c9ac9d; }
.foot-name { font-family: var(--serif); font-weight: 300; font-size: clamp(38px, 14vw, 220px); line-height: 0.86; letter-spacing: -0.03em; color: rgba(247, 230, 216, 0.13); padding: 26px 28px 0; white-space: nowrap; user-select: none; pointer-events: none; margin-bottom: -0.16em; }

@media (max-width: 960px) {
  .stats { grid-template-columns: repeat(4, minmax(0, 1fr)); }
  .hero-grid { grid-template-columns: 1fr; gap: 30px; padding-top: 48px; padding-bottom: 56px; }
  .how-grid { grid-template-columns: 1fr; }
  .how-panel { position: static; }
  .bars { grid-template-columns: 1fr; }
}
@media (max-width: 640px) {
  .wrap { padding: 0 18px; }
  .sec::before { left: 18px; right: 18px; }
  .sec::after { left: 18px; }
  .stats { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .stat-n { font-size: 32px; }
  .hero-panel { box-shadow: 6px 6px 0 rgba(23, 10, 8, 0.35); }
  .article-body { padding-left: 0; }
  .foot-name { padding: 20px 18px 0; }
  .row-plus { font-size: 22px; }
}
`;

  const js = `(function () {
  var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // Hero: cycle broken line -> error -> fixed line -> re-check passed.
  var panel = document.getElementById('hero-panel');
  if (panel && !reduce) {
    var steps = panel.querySelectorAll('.hp-step');
    if (steps.length > 1) {
      panel.classList.add('anim');
      var cur = 0;
      var show = function () {
        steps.forEach(function (s, i) {
          s.classList.toggle('is-shown', i <= cur);
          s.classList.toggle('is-active', i === cur);
        });
      };
      var advance = function () {
        cur = cur + 1;
        if (cur >= steps.length) {
          // Hold the final state for 4 seconds, then start again.
          window.setTimeout(function () { cur = 0; show(); window.setTimeout(advance, 1900); }, 4000);
          return;
        }
        show();
        window.setTimeout(advance, 1900);
      };
      show();
      window.setTimeout(advance, 1900);
    }
  }

  // How it decides: select a step, show its real output.
  var btns = document.querySelectorAll('.step-btn');
  var outs = document.querySelectorAll('.step-out');
  btns.forEach(function (b) {
    b.addEventListener('click', function () {
      var idx = b.getAttribute('data-step');
      btns.forEach(function (x) {
        var on = x === b;
        x.classList.toggle('is-active', on);
        x.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      outs.forEach(function (o) {
        o.classList.toggle('is-active', o.getAttribute('data-step') === idx);
      });
    });
  });
})();
`;

  return { html, css, js };
}

const FONT_FILES: Array<[string, string]> = [
  ['@fontsource/source-serif-4/files/source-serif-4-latin-300-normal.woff2', 'source-serif-4-latin-300-normal.woff2'],
  ['@fontsource/source-serif-4/files/source-serif-4-latin-400-normal.woff2', 'source-serif-4-latin-400-normal.woff2'],
  ['@fontsource/instrument-sans/files/instrument-sans-latin-400-normal.woff2', 'instrument-sans-latin-400-normal.woff2'],
  ['@fontsource/instrument-sans/files/instrument-sans-latin-500-normal.woff2', 'instrument-sans-latin-500-normal.woff2'],
  ['@fontsource/instrument-sans/files/instrument-sans-latin-600-normal.woff2', 'instrument-sans-latin-600-normal.woff2'],
  ['@fontsource/geist-mono/files/geist-mono-latin-400-normal.woff2', 'geist-mono-latin-400-normal.woff2'],
  ['@fontsource/geist-mono/files/geist-mono-latin-500-normal.woff2', 'geist-mono-latin-500-normal.woff2'],
];

export function buildSite(opts: { reportsDir?: string; fixedDir?: string; outDir?: string; examplesDir?: string } = {}): { siteDir: string; model: SiteModel; fromExamples: boolean } {
  const cwd = process.cwd();
  const reportsDir = opts.reportsDir ?? join(cwd, 'reports');
  const fixedDir = opts.fixedDir ?? join(cwd, 'fixed');
  const examplesDir = opts.examplesDir ?? join(cwd, 'examples');
  const hasReports = existsSync(join(reportsDir, 'summary.json')) && existsSync(join(reportsDir, 'summary-older-tutorials.json'));

  const model = buildSiteModel({ reportsDir, fixedDir, examplesDir });
  const { html, css, js } = renderSite(model);
  const siteDir = opts.outDir ?? join(cwd, 'site');
  mkdirSync(join(siteDir, 'fonts'), { recursive: true });
  writeFileSync(join(siteDir, 'index.html'), html);
  writeFileSync(join(siteDir, 'site.css'), css);
  writeFileSync(join(siteDir, 'site.js'), js);
  for (const [src, dst] of FONT_FILES) {
    const from = join(cwd, 'node_modules', src);
    if (existsSync(from)) copyFileSync(from, join(siteDir, 'fonts', dst));
  }
  for (const pkg of ['source-serif-4', 'instrument-sans', 'geist-mono']) {
    const lic = join(cwd, 'node_modules', '@fontsource', pkg, 'LICENSE');
    if (existsSync(lic)) copyFileSync(lic, join(siteDir, 'fonts', `LICENSE-${pkg}.txt`));
  }

  // When reports/ exists, refresh examples/ (only the owner's reports and fixes,
  // nothing from other writers) plus examples/summary.json. When building FROM
  // examples/ (fresh copy), examples/ is read-only — never cleared or rewritten.
  if (hasReports) {
    const mySummary = readJson<{ articles: SummaryRow[] }>(join(reportsDir, 'summary.json'));
    const exReports = join(examplesDir, 'reports');
    const exFixed = join(examplesDir, 'fixed');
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
    const s = model.stats;
    const summary: ExamplesSummary = {
      generatedAt: model.generatedAt,
      owner: OWNER,
      my: {
        stats: { scanned: s.myScanned, tested: s.myTested, withProblems: s.myWithProblems, blocksRepaired: s.blocksRepaired, blocksLeftHuman: s.blocksLeftHuman },
        verdicts: model.breakdown.my,
        articles: mySummary?.articles ?? [],
      },
      older: { checked: s.olderChecked, broken: s.olderBroken, verdicts: model.breakdown.older },
    };
    writeFileSync(join(examplesDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');
  }
  return { siteDir, model, fromExamples: !hasReports };
}
