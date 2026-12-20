import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CheckReport } from './check';
import { THEME_CSS } from './theme';

export const OWNER = 'sholajegede';

export const GITHUB_URL = 'https://github.com/sholajegede/tutorial-fixer';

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
  const message = (problem ? problem.message : 'type error').replace(/\.+$/, '');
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

export function diffHtml(diff: Array<{ t: '-' | '+' | ' '; text: string }>, label: string): string {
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
<meta name="description" content="tutorial-fixer type checks published DEV tutorials against the publish-date and current versions of their npm packages, finds what broke, and repairs it. Results computed from the saved reports.">
<meta property="og:title" content="tutorial-fixer — results">
<meta property="og:description" content="tutorial-fixer type checks published DEV tutorials against the publish-date and current versions of their npm packages, finds what broke, and repairs it.">
<meta property="og:type" content="website">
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

  const css = THEME_CSS;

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
