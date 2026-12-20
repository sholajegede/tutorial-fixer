import { appendFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, type Dirent } from 'node:fs';
import { join } from 'node:path';
import { fetchArticle, type ArticleInfo } from './devApi';
import { analyzeArticle, isCodeBlock } from './analyze';
import type { Lang } from './extract';
import { moduleToPackage, packageImportsIn, type ImportInfo } from './packages';
import { fetchRegistryDoc, latestStable, newestStableOnOrBefore, earliestStable, type RegistryDoc } from './versions';
import { assertDockerAvailable, ensureNodeImage, runInProjectContainer } from './docker';
import { parseTscErrors, type TscError } from './tsc';
import { writeProject, type ProjectFile } from './buildProject';
import { detectExt, alternateExt, prepareSnippet, anyDecl, unknownNamesFromErrors } from './snippets';
import { diffErrors, errorKey, reproducesBreaks, type BindingOrigin } from './compare';
import { classifyTscError, classifyArticleErrorKind } from './classify';
import { AppError } from './errors';
import { writeReportFile } from './report';

const INSTALL_SCRIPT = 'npm install --ignore-scripts --no-audit --no-fund --loglevel=error';
const TYPECHECK_SCRIPT = './node_modules/.bin/tsc --noEmit --pretty false';

// Bump when pipeline behaviour changes, so fix can tell stale reports apart.
export const PIPELINE_VERSION = 5;

export interface RunCheckOptions {
  article?: ArticleInfo;
  /** Called at real pipeline steps, e.g. ('install', 'current copy'). */
  onProgress?: (step: string, detail?: string) => void;
  /** Verify-only mode: build and type check just the NOW copy, no bisect. */
  nowOnly?: boolean;
  workRootOverride?: string;
  writeReport?: boolean;
}

export type Verdict = 'no-break-found' | 'broken-by-updates' | 'article-error' | 'could-not-check';

export type ArticleErrorKind =
  | 'unknown-package'
  | 'mislabelled-file'
  | 'does-not-parse'
  | 'not-checkable'
  | 'type-error';

export interface ArticleError {
  kind: ArticleErrorKind;
  block: number | null;
  detail: string;
}

export interface PkgVersionPlan {
  name: string;
  pinned?: string;
  then: string;
  now: string;
  changed: boolean;
}

export interface InfraPlan {
  name: string;
  then: string;
  now: string;
}

export interface CopyResult {
  installOk: boolean;
  installLog: string;
  typecheckOk: boolean | null;
  errors: TscError[];
}

export interface UpdateBreak {
  block: number | null;
  file: string;
  line: number;
  col: number;
  code: string;
  message: string;
  pkg: string | null;
  thenVersion: string | null;
  nowVersion: string | null;
}

export type BlockMode =
  | 'file'
  | 'snippet'
  | 'mislabelled-file'
  | 'does-not-parse'
  | 'not-checkable'
  | 'parsed-nothing-to-check';

export interface BlockStatus {
  index: number;
  lang: Lang;
  line: number;
  mode: BlockMode;
  path: string | null;
}

export interface CheckReport {
  tool: string;
  pipeline: string;
  url: string;
  title: string;
  slug: string;
  username: string;
  publishedAt: string;
  checkedAt: string;
  verdict: Verdict;
  reason: string | null;
  coverage: { checked: number; total: number };
  packages: PkgVersionPlan[];
  infra: InfraPlan[];
  then: CopyResult | null;
  now: CopyResult | null;
  updateBreaks: UpdateBreak[];
  culprit: string | null;
  culprits: string[];
  articleErrors: ArticleError[];
  typeDisagreements: Array<{ block: number | null; detail: string }>;
  missingContext: Array<{ block: number | null; detail: string }>;
  blocks: BlockStatus[];
  parsedNothingToCheck: Array<{ index: number; lang: Lang; line: number }>;
  bisectUntested: string[];
  unplacedOther: Array<{ index: number; lang: Lang; line: number }>;
  duplicatePaths: string[];
  unsupportedBlocks: number;
  warnings: string[];
  seconds: number;
}

// Is `name` present in the article packages' own JavaScript? A missing field
// that still exists in the package's JS is only a gap in its type
// declarations, not a broken tutorial. Returns null when nothing could be read.
export function nameInPackageJs(nodeModulesDir: string, pkgNames: string[], name: string): boolean | null {
  const re = new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  let files = 0;
  let found = false;
  const walk = (dir: string, depth: number) => {
    if (found || files >= 150 || depth > 5) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as unknown as Dirent[];
    } catch {
      return;
    }
    for (const e of entries) {
      if (found || files >= 150) return;
      if (e.name === 'node_modules') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.(?:js|mjs|cjs)$/.test(e.name)) {
        files++;
        try {
          if (statSync(p).size > 2_000_000) continue;
          if (re.test(readFileSync(p, 'utf8'))) found = true;
        } catch {
          // unreadable file — skip
        }
      }
    }
  };
  for (const p of pkgNames) walk(join(nodeModulesDir, ...p.split('/')), 0);
  if (files === 0) return null;
  return found;
}

// Type names declared in the article packages' own .d.ts files. An error that
// names one of these (e.g. "does not exist on type 'KindeContextProps'")
// involves the package even when the message never spells its name.
export function collectPackageTypeNames(nodeModulesDir: string, pkgNames: string[]): Set<string> {
  const names = new Set<string>();
  const declRe = /(?:interface|type|class|enum)\s+([A-Za-z_$][\w$]*)/g;
  let files = 0;
  const walk = (dir: string, depth: number) => {
    if (files >= 80 || depth > 5) return;
    let entries: Dirent[];
    try {
      entries = readdirSync(dir, { withFileTypes: true }) as unknown as Dirent[];
    } catch {
      return;
    }
    for (const e of entries) {
      if (files >= 80) return;
      if (e.name === 'node_modules') continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p, depth + 1);
      else if (/\.d\.[cm]?ts$/.test(e.name)) {
        files++;
        try {
          const content = readFileSync(p, 'utf8');
          if (content.length > 1_500_000) continue;
          for (const m of content.matchAll(declRe)) names.add(m[1]!);
        } catch {
          // unreadable file — skip
        }
      }
    }
  };
  for (const p of pkgNames) walk(join(nodeModulesDir, ...p.split('/')), 0);
  return names;
}

function tail(text: string, n = 2000): string {
  const t = text.trim();
  return t.length <= n ? t : t.slice(t.length - n);
}

export async function runCheck(url: string, opts: RunCheckOptions = {}): Promise<CheckReport> {
  const started = Date.now();
  const progress = (step: string, detail?: string) => {
    try {
      opts.onProgress?.(step, detail);
    } catch {
      // a progress listener must never break a check
    }
  };
  progress('fetch', 'article from DEV');
  const article = opts.article ?? (await fetchArticle(url));
  const analysis = analyzeArticle(article.bodyMarkdown);
  progress('blocks', `${analysis.codeBlockTotal} code blocks`);

  const articleErrors: ArticleError[] = [];
  const blockStatus = new Map<number, BlockStatus>();
  for (const b of analysis.blocks) {
    if (!isCodeBlock(b)) continue;
    blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'not-checkable', path: null });
  }

  const base = {
    tool: 'tutorial-fixer',
    pipeline: String(PIPELINE_VERSION),
    url,
    title: article.title,
    slug: article.slug,
    username: article.username,
    publishedAt: article.publishedAt,
    checkedAt: new Date().toISOString(),
    packages: [] as PkgVersionPlan[],
    infra: [] as InfraPlan[],
    then: null as CopyResult | null,
    now: null as CopyResult | null,
    updateBreaks: [] as UpdateBreak[],
    culprit: null as string | null,
    culprits: [] as string[],
    articleErrors,
    typeDisagreements: [] as CheckReport['typeDisagreements'],
    missingContext: [] as CheckReport['missingContext'],
    blocks: [] as BlockStatus[],
    parsedNothingToCheck: [] as CheckReport['parsedNothingToCheck'],
    bisectUntested: [] as string[],
    unplacedOther: analysis.unplacedOther.map((b) => ({ index: b.index, lang: b.lang, line: b.line })),
    duplicatePaths: [] as string[],
    unsupportedBlocks: analysis.unsupportedCount,
    warnings: [] as string[],
  };

  const reportsDir = join(process.cwd(), 'reports');
  const workRoot = opts.workRootOverride ?? join(process.cwd(), '.work', article.slug);

  const done = (
    extra: Omit<Partial<CheckReport>, 'verdict' | 'reason' | 'coverage'> & {
      verdict: Verdict;
      reason: string | null;
      coverage: { checked: number; total: number };
    },
  ): CheckReport => {
    const report: CheckReport = { ...base, ...extra, seconds: (Date.now() - started) / 1000 };
    if (opts.writeReport !== false) writeReportFile(report, reportsDir);
    return report;
  };

  try {
    // Package resolution — always, even when no code can be checked.
    progress('versions', 'resolving npm versions');
    const docs = new Map<string, RegistryDoc>();
    const getDoc = async (name: string): Promise<RegistryDoc> => {
      let d = docs.get(name);
      if (!d) {
        d = await fetchRegistryDoc(name);
        docs.set(name, d);
      }
      return d;
    };

    const articlePlans: PkgVersionPlan[] = [];
    for (const ref of analysis.pkgRefs.values()) {
      let doc: RegistryDoc;
      try {
        doc = await getDoc(ref.name);
      } catch (e) {
        if (e instanceof AppError && e.code === 'unknown-package') {
          if (ref.source === 'import') {
            // The article imports a package it never installs and that is not
            // on npm — a reader hits a module-not-found, which is missing
            // context, not an error against a real package.
            base.missingContext.push({
              block: null,
              detail: `"${ref.name}" is imported by the article but is not on npm and is never installed by it`,
            });
          } else {
            articleErrors.push({ kind: 'unknown-package', block: null, detail: `Unknown npm package "${ref.name}" (referenced by the article)` });
          }
          continue;
        }
        throw e;
      }
      let then = ref.pinned ?? undefined;
      if (ref.pinned && !doc.versions[ref.pinned]) {
        articleErrors.push({
          kind: 'unknown-package',
          block: null,
          detail: `Article pins ${ref.name}@${ref.pinned}, which does not exist on npm`,
        });
        then = undefined;
      }
      const now = latestStable(doc);
      if (!now) {
        if (ref.source === 'import') {
          base.missingContext.push({
            block: null,
            detail: `"${ref.name}" is imported by the article but has no stable release on npm and is never installed by it`,
          });
        } else {
          articleErrors.push({ kind: 'unknown-package', block: null, detail: `${ref.name} has no stable release on npm` });
        }
        continue;
      }
      if (!then) {
        then = newestStableOnOrBefore(doc, article.publishedAt) ?? undefined;
        if (!then) {
          then = earliestStable(doc) ?? now;
          base.warnings.push(
            `${ref.name} had no stable version on ${article.publishedAt.slice(0, 10)}; the THEN copy uses its earliest stable ${then}`,
          );
        }
      }
      articlePlans.push({ name: ref.name, pinned: ref.pinned, then, now, changed: then !== now });
    }

    // Build the file set: placed files (with mislabel detection) + snippet modules.
    const projectFiles: ProjectFile[] = [];
    const fileBlock = new Map<string, number>();
    const snippetDeclared = new Map<string, Set<string>>();

    for (const p of analysis.placed) {
      if (!isCodeBlock(p.block)) {
        projectFiles.push({ path: p.path, content: p.block.code + '\n' });
        continue;
      }
      const ext = p.path.split('.').pop()!;
      const det = detectExt(p.block.code, ext);
      if (!det.clean) {
        base.missingContext.push({
          block: p.block.index,
          detail: `${p.path} does not parse as .${ext} or .${alternateExt(ext)}; excluded from the check (partial or pseudo-code)`,
        });
        blockStatus.set(p.block.index, { index: p.block.index, lang: p.block.lang, line: p.block.line, mode: 'does-not-parse', path: p.path });
        continue;
      }
      let path = p.path;
      let mode: BlockMode = 'file';
      if (det.ext !== ext) {
        path = `${p.path.slice(0, -(ext.length + 1))}.${det.ext}`;
        mode = 'mislabelled-file';
        articleErrors.push({
          kind: 'mislabelled-file',
          block: p.block.index,
          detail: `${p.path} contains JSX but is named .${ext}; checked as ${path}`,
        });
      }
      projectFiles.push({ path, content: p.block.code + '\n' });
      fileBlock.set(path, p.block.index);
      blockStatus.set(p.block.index, { index: p.block.index, lang: p.block.lang, line: p.block.line, mode, path });
    }

    const importsBefore = (idx: number): ImportInfo[] => {
      const out: ImportInfo[] = [];
      for (const [i, imps] of analysis.importsByBlockIndex) {
        if (i < idx) out.push(...imps);
      }
      return out;
    };
    for (const b of analysis.unplacedCode) {
      const prep = prepareSnippet(b, importsBefore(b.index));
      if (!prep.ok) {
        base.missingContext.push({
          block: b.index,
          detail: `block #${b.index + 1} does not parse, even wrapped in a function or fragment; excluded from the verdict (partial or pseudo-code)`,
        });
        blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'not-checkable', path: null });
        continue;
      }
      projectFiles.push({ path: prep.path, content: prep.content });
      fileBlock.set(prep.path, b.index);
      snippetDeclared.set(prep.path, new Set(prep.declaredNames));
      blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'snippet', path: prep.path });
    }

    // A block only counts as checked if it uses a name from a real imported npm
    // package (its own imports, or imports carried over from earlier blocks).
    // Blocks that parse but test no package are "parsed, nothing to check".
    const pkgNames = articlePlans.map((p) => p.name);
    const parsedNothingToCheck: CheckReport['parsedNothingToCheck'] = [];
    const qualifying = new Set<number>();
    for (const s of blockStatus.values()) {
      const parsed = s.mode === 'file' || s.mode === 'mislabelled-file' || s.mode === 'snippet';
      const raw = parsed
        ? projectFiles.find((f) => f.path === s.path)?.content
        : analysis.blocks.find((b) => b.index === s.index)?.code;
      const uses = raw ? packageImportsIn(raw, pkgNames) : [];
      if (uses.length > 0) qualifying.add(s.index);
      if (parsed && uses.length === 0) {
        s.mode = 'parsed-nothing-to-check';
        parsedNothingToCheck.push({ index: s.index, lang: s.lang, line: s.line });
      }
    }
    const checkedCount = [...blockStatus.values()].filter(
      (s) => (s.mode === 'file' || s.mode === 'mislabelled-file' || s.mode === 'snippet') && qualifying.has(s.index),
    ).length;
    const coverage = { checked: checkedCount, total: qualifying.size };
    base.blocks = [...blockStatus.values()].sort((a, b) => a.index - b.index);
    base.packages = articlePlans;
    base.parsedNothingToCheck = parsedNothingToCheck;

    const seenPaths = new Set<string>();
    for (const p of analysis.placed) {
      if (seenPaths.has(p.path)) base.duplicatePaths.push(p.path);
      seenPaths.add(p.path);
    }

    if (coverage.total === 0) {
      return done({
        verdict: articleErrors.length > 0 ? 'article-error' : 'could-not-check',
        reason: 'no code block tests an imported npm package',
        coverage,
      });
    }
    if (checkedCount === 0) {
      return done({
        verdict: articleErrors.length > 0 ? 'article-error' : 'could-not-check',
        reason: 'no checkable code blocks',
        coverage,
      });
    }

    // Only article packages drive break attribution; infra is tool-added.
    const bindingsFor = (names: string[]): BindingOrigin[] => {
      const out: BindingOrigin[] = [];
      const seen = new Set<string>();
      for (const imps of analysis.importsByBlockIndex.values()) {
        for (const imp of imps) {
          const pkg = moduleToPackage(imp.module);
          if (!pkg || !names.includes(pkg)) continue;
          for (const b of imp.bindings) {
            if (!seen.has(b)) {
              seen.add(b);
              out.push({ binding: b, pkg });
            }
          }
        }
      }
      return out;
    };
    const bindings = bindingsFor(pkgNames);

    await assertDockerAvailable();
    await ensureNodeImage();

    const hasJsx = projectFiles.some((f) => /\.(tsx|jsx)$/.test(f.path));
    const infraNames = [
      'typescript',
      '@types/node',
      ...(hasJsx ? ['react', 'react-dom', '@types/react', '@types/react-dom'] : []),
    ].filter((n) => !analysis.pkgRefs.has(n));

    const infraPlans: InfraPlan[] = [];
    for (const name of infraNames) {
      const doc = await getDoc(name);
      const now = latestStable(doc);
      if (!now) throw new AppError('unknown-package', `Could not resolve infra package ${name} on npm`);
      if (name === 'typescript') {
        infraPlans.push({ name, then: now, now });
      } else {
        const then = newestStableOnOrBefore(doc, article.publishedAt) ?? now;
        infraPlans.push({ name, then, now });
      }
    }
    base.infra = infraPlans;

    const thenDeps: Record<string, string> = {};
    const nowDeps: Record<string, string> = {};
    for (const p of articlePlans) {
      thenDeps[p.name] = p.then;
      nowDeps[p.name] = p.now;
    }
    // If the article installs typescript itself it is already an article package.
    const tsPlan = infraPlans.find((p) => p.name === 'typescript');
    const thenDev: Record<string, string> = tsPlan ? { typescript: tsPlan.then } : {};
    const nowDev: Record<string, string> = tsPlan ? { typescript: tsPlan.now } : {};
    for (const p of infraPlans) {
      if (p.name === 'typescript') continue;
      if (p.name === 'react' || p.name === 'react-dom') {
        thenDeps[p.name] = p.then;
        nowDeps[p.name] = p.now;
      } else {
        thenDev[p.name] = p.then;
        nowDev[p.name] = p.now;
      }
    }

    rmSync(workRoot, { recursive: true, force: true });
    mkdirSync(workRoot, { recursive: true });

    const checkCopy = async (dir: string, deps: Record<string, string>, devDeps: Record<string, string>, label: string): Promise<CopyResult> => {
      writeProject(dir, projectFiles, { deps, devDeps });
      progress('install', label);
      let install = await runInProjectContainer(dir, INSTALL_SCRIPT, { offline: false, timeoutMs: 300_000, useNpmCache: true });
      if (install.code !== 0 && /ERESOLVE/.test(install.stderr || install.stdout)) {
        base.warnings.push(`peer-dependency conflict during install in ${dir}; retried with --legacy-peer-deps`);
        install = await runInProjectContainer(dir, `${INSTALL_SCRIPT} --legacy-peer-deps`, { offline: false, timeoutMs: 300_000, useNpmCache: true });
      }
      if (install.code !== 0) {
        return { installOk: false, installLog: tail(install.stderr || install.stdout), typecheckOk: null, errors: [] };
      }
      progress('typecheck', label);
      let tc = await runInProjectContainer(dir, TYPECHECK_SCRIPT, { offline: true, timeoutMs: 180_000 });
      let errors = parseTscErrors(`${tc.stdout}\n${tc.stderr}`);

      const addNames = new Map<string, string[]>();
      for (const e of errors) {
        const declared = snippetDeclared.get(e.file);
        if (!declared || (e.code !== 'TS2304' && e.code !== 'TS2749')) continue;
        for (const n of unknownNamesFromErrors(e.message, declared)) {
          const list = addNames.get(e.file) ?? [];
          if (!list.includes(n)) list.push(n);
          addNames.set(e.file, list);
        }
      }
      if (addNames.size > 0) {
        for (const [path, names] of addNames) {
          appendFileSync(join(dir, path), names.map(anyDecl).join('\n') + '\n');
          names.forEach((n) => snippetDeclared.get(path)!.add(n));
        }
        tc = await runInProjectContainer(dir, TYPECHECK_SCRIPT, { offline: true, timeoutMs: 180_000 });
        errors = parseTscErrors(`${tc.stdout}\n${tc.stderr}`);
      }
      return { installOk: true, installLog: '', typecheckOk: tc.code === 0, errors };
    };

    let thenRes: CopyResult | null = null;
    if (!opts.nowOnly) {
      thenRes = await checkCopy(join(workRoot, 'then'), thenDeps, thenDev, 'publish-date copy');
    }
    const nowRes = await checkCopy(join(workRoot, 'now'), nowDeps, nowDev, 'current copy');
    base.then = thenRes;
    base.now = nowRes;

    if (nowRes.installOk === false || (thenRes !== null && !thenRes.installOk)) {
      const failed = thenRes !== null && !thenRes.installOk ? thenRes : nowRes;
      const which = thenRes !== null && !thenRes.installOk ? 'THEN' : 'NOW';
      return done({
        verdict: 'could-not-check',
        reason: `npm install failed inside Docker for the ${which} copy: ${failed.installLog.split('\n').at(-1) ?? failed.installLog}`,
        coverage: { checked: 0, total: analysis.codeBlockTotal },
      });
    }

    if (opts.nowOnly) {
      const verdict: Verdict = nowRes.errors.length > 0 || articleErrors.length > 0 ? 'article-error' : 'no-break-found';
      return done({ verdict, reason: null, coverage });
    }

    progress('compare', 'comparing errors');
    const infraSet = { pkgNames: infraPlans.map((p) => p.name), bindings: bindingsFor(infraPlans.map((p) => p.name)) };
    const diff = diffErrors(thenRes?.errors ?? [], nowRes.errors, { pkgNames, bindings }, infraSet);
    const updateBreaks: UpdateBreak[] = diff.breaks.map(({ err, pkg }) => {
      const plan = pkg ? articlePlans.find((p) => p.name === pkg) : undefined;
      return {
        block: fileBlock.get(err.file) ?? null,
        file: err.file,
        line: err.line,
        col: err.col,
        code: err.code,
        message: err.message,
        pkg: pkg ?? null,
        thenVersion: plan ? plan.then : null,
        nowVersion: plan ? plan.now : null,
      };
    });
    for (const e of diff.infraDrift) {
      base.warnings.push(
        `error changed between THEN and NOW but involves tool-added infra types, not an article package: ${e.file}:${e.line} ${e.code}: ${e.message}`,
      );
    }
    base.updateBreaks = updateBreaks;

    const nowModules = join(workRoot, 'now', 'node_modules');
    const pkgTypeNames = collectPackageTypeNames(nowModules, pkgNames);
    const ctx = { pkgTypeNames, nameInPackageJs: (n: string) => nameInPackageJs(nowModules, pkgNames, n) };
    for (const e of diff.articleErrors) {
      const cls = classifyTscError(e, { pkgNames, bindings }, infraSet, ctx);
      const detail = `${e.file}${e.line ? `:${e.line}` : ''} ${e.code}: ${e.message}`;
      const block = fileBlock.get(e.file) ?? null;
      if (cls === 'article-error') {
        articleErrors.push({ kind: 'type-error', block, detail });
      } else if (cls === 'type-disagreement') {
        base.typeDisagreements.push({ block, detail });
      } else {
        base.missingContext.push({ block, detail });
      }
    }

    let culprit: string | null = null;
    const culprits: string[] = [];
    if (updateBreaks.length > 0) {
      const breakKeys = new Set(
        updateBreaks.map((b) => errorKey({ file: b.file, line: b.line, col: b.col, code: b.code, message: b.message })),
      );
      for (const p of articlePlans.filter((x) => x.changed)) {
        const deps = { ...thenDeps, [p.name]: p.now };
        const vdir = join(workRoot, 'bisect', p.name.replace(/[^A-Za-z0-9._-]/g, '_'));
        progress('bisect', p.name);
        const out = await checkCopy(vdir, deps, thenDev, `bisect: ${p.name}`);
        if (!out.installOk) {
          base.bisectUntested.push(p.name);
          continue;
        }
        if (reproducesBreaks(out.installOk, out.errors, breakKeys)) culprits.push(p.name);
      }
      culprit = culprits[0] ?? null;
      if (culprits.length === 1) {
        const plan = articlePlans.find((p) => p.name === culprits[0])!;
        for (const b of updateBreaks) {
          if (b.pkg === null) {
            b.pkg = plan.name;
            b.thenVersion = plan.then;
            b.nowVersion = plan.now;
          }
        }
      }
    }
    base.culprits = culprits;
    base.culprit = culprit;

    const verdict: Verdict = updateBreaks.length > 0 ? 'broken-by-updates' : articleErrors.length > 0 ? 'article-error' : 'no-break-found';
    return done({ verdict, reason: null, coverage });
  } catch (e) {
    if (e instanceof AppError) return done({ verdict: 'could-not-check', reason: `${e.code}: ${e.message}`, coverage: { checked: 0, total: analysis.codeBlockTotal } });
    throw e;
  }
}
