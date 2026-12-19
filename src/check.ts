import { appendFileSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fetchArticle, type ArticleInfo } from './devApi';
import { analyzeArticle, isCodeBlock } from './analyze';
import type { Lang } from './extract';
import { moduleToPackage, type ImportInfo } from './packages';
import { fetchRegistryDoc, latestStable, newestStableOnOrBefore, earliestStable, type RegistryDoc } from './versions';
import { assertDockerAvailable, ensureNodeImage, runInProjectContainer } from './docker';
import { parseTscErrors, type TscError } from './tsc';
import { writeProject, type ProjectFile } from './buildProject';
import { detectExt, alternateExt, prepareSnippet, anyDecl, unknownNamesFromErrors } from './snippets';
import { diffErrors, type BindingOrigin } from './compare';
import { AppError } from './errors';
import { writeReportFile } from './report';

const INSTALL_SCRIPT = 'npm install --ignore-scripts --no-audit --no-fund --loglevel=error';
const TYPECHECK_SCRIPT = './node_modules/.bin/tsc --noEmit --pretty false';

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
  pkg: string;
  thenVersion: string;
  nowVersion: string;
}

export type BlockMode = 'file' | 'snippet' | 'mislabelled-file' | 'does-not-parse' | 'not-checkable';

export interface BlockStatus {
  index: number;
  lang: Lang;
  line: number;
  mode: BlockMode;
  path: string | null;
}

export interface CheckReport {
  tool: string;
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
  blocks: BlockStatus[];
  unplacedOther: Array<{ index: number; lang: Lang; line: number }>;
  duplicatePaths: string[];
  unsupportedBlocks: number;
  warnings: string[];
  seconds: number;
}

function tail(text: string, n = 2000): string {
  const t = text.trim();
  return t.length <= n ? t : t.slice(t.length - n);
}

export async function runCheck(url: string, opts: { article?: ArticleInfo } = {}): Promise<CheckReport> {
  const started = Date.now();
  const article = opts.article ?? (await fetchArticle(url));
  const analysis = analyzeArticle(article.bodyMarkdown);

  const articleErrors: ArticleError[] = [];
  const blockStatus = new Map<number, BlockStatus>();
  for (const b of analysis.blocks) {
    if (!isCodeBlock(b)) continue;
    blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'not-checkable', path: null });
  }

  const base = {
    tool: 'tutorial-fixer',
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
    blocks: [] as BlockStatus[],
    unplacedOther: analysis.unplacedOther.map((b) => ({ index: b.index, lang: b.lang, line: b.line })),
    duplicatePaths: [] as string[],
    unsupportedBlocks: analysis.unsupportedCount,
    warnings: [] as string[],
  };

  const reportsDir = join(process.cwd(), 'reports');
  const workRoot = join(process.cwd(), '.work', article.slug);

  const done = (
    extra: Omit<Partial<CheckReport>, 'verdict' | 'reason' | 'coverage'> & {
      verdict: Verdict;
      reason: string | null;
      coverage: { checked: number; total: number };
    },
  ): CheckReport => {
    const report: CheckReport = { ...base, ...extra, seconds: (Date.now() - started) / 1000 };
    writeReportFile(report, reportsDir);
    return report;
  };

  try {
    // Package resolution — always, even when no code can be checked.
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
          articleErrors.push({ kind: 'unknown-package', block: null, detail: `Unknown npm package "${ref.name}" (referenced by the article)` });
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
        articleErrors.push({ kind: 'unknown-package', block: null, detail: `${ref.name} has no stable release on npm` });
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
        articleErrors.push({
          kind: 'does-not-parse',
          block: p.block.index,
          detail: `${p.path} does not parse as .${ext} or .${alternateExt(ext)}; excluded from the check`,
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
        articleErrors.push({
          kind: 'not-checkable',
          block: b.index,
          detail: `block #${b.index + 1} does not parse, even wrapped in a function or fragment; excluded from the verdict`,
        });
        blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'not-checkable', path: null });
        continue;
      }
      projectFiles.push({ path: prep.path, content: prep.content });
      fileBlock.set(prep.path, b.index);
      snippetDeclared.set(prep.path, new Set(prep.declaredNames));
      blockStatus.set(b.index, { index: b.index, lang: b.lang, line: b.line, mode: 'snippet', path: prep.path });
    }

    const checkedCount = [...blockStatus.values()].filter((s) => s.mode === 'file' || s.mode === 'mislabelled-file' || s.mode === 'snippet').length;
    const coverage = { checked: checkedCount, total: analysis.codeBlockTotal };
    base.blocks = [...blockStatus.values()].sort((a, b) => a.index - b.index);
    base.packages = articlePlans;

    const seenPaths = new Set<string>();
    for (const p of analysis.placed) {
      if (seenPaths.has(p.path)) base.duplicatePaths.push(p.path);
      seenPaths.add(p.path);
    }

    if (checkedCount === 0) {
      return done({
        verdict: articleErrors.length > 0 ? 'article-error' : 'could-not-check',
        reason: 'no checkable code blocks',
        coverage,
      });
    }

    // Only article packages drive break attribution; infra is tool-added.
    const pkgNames = articlePlans.map((p) => p.name);
    const bindings: BindingOrigin[] = [];
    const seenBindings = new Set<string>();
    for (const imps of analysis.importsByBlockIndex.values()) {
      for (const imp of imps) {
        const pkg = moduleToPackage(imp.module);
        if (!pkg || !pkgNames.includes(pkg)) continue;
        for (const b of imp.bindings) {
          if (!seenBindings.has(b)) {
            seenBindings.add(b);
            bindings.push({ binding: b, pkg });
          }
        }
      }
    }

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
    const tsPlan = infraPlans.find((p) => p.name === 'typescript')!;
    const thenDev: Record<string, string> = { typescript: tsPlan.then };
    const nowDev: Record<string, string> = { typescript: tsPlan.now };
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

    const checkCopy = async (dir: string, deps: Record<string, string>, devDeps: Record<string, string>): Promise<CopyResult> => {
      writeProject(dir, projectFiles, { deps, devDeps });
      const install = await runInProjectContainer(dir, INSTALL_SCRIPT, { offline: false, timeoutMs: 300_000, useNpmCache: true });
      if (install.code !== 0) {
        return { installOk: false, installLog: tail(install.stderr || install.stdout), typecheckOk: null, errors: [] };
      }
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

    const thenRes = await checkCopy(join(workRoot, 'then'), thenDeps, thenDev);
    const nowRes = await checkCopy(join(workRoot, 'now'), nowDeps, nowDev);
    base.then = thenRes;
    base.now = nowRes;

    if (!thenRes.installOk || !nowRes.installOk) {
      const failed = !thenRes.installOk ? thenRes : nowRes;
      const which = !thenRes.installOk ? 'THEN' : 'NOW';
      return done({
        verdict: 'could-not-check',
        reason: `npm install failed inside Docker for the ${which} copy: ${failed.installLog.split('\n').at(-1) ?? failed.installLog}`,
        coverage,
      });
    }

    const diff = diffErrors(thenRes.errors, nowRes.errors, pkgNames, bindings);
    const updateBreaks: UpdateBreak[] = diff.breaks.map(({ err, pkg }) => {
      const plan = articlePlans.find((p) => p.name === pkg)!;
      return {
        block: fileBlock.get(err.file) ?? null,
        file: err.file,
        line: err.line,
        col: err.col,
        code: err.code,
        message: err.message,
        pkg,
        thenVersion: plan.then,
        nowVersion: plan.now,
      };
    });
    base.updateBreaks = updateBreaks;

    for (const e of diff.articleErrors) {
      articleErrors.push({
        kind: 'type-error',
        block: fileBlock.get(e.file) ?? null,
        detail: `${e.file}${e.line ? `:${e.line}` : ''} ${e.code}: ${e.message}`,
      });
    }

    let culprit: string | null = null;
    const culprits: string[] = [];
    if (updateBreaks.length > 0) {
      const breakKeys = new Set(updateBreaks.map((b) => `${b.file}|${b.line}|${b.col}|${b.code}|${b.message}`));
      for (const p of articlePlans.filter((x) => x.changed)) {
        const deps = { ...thenDeps, [p.name]: p.now };
        const vdir = join(workRoot, 'bisect', p.name.replace(/[^A-Za-z0-9._-]/g, '_'));
        const out = await checkCopy(vdir, deps, thenDev);
        const reproduces =
          !out.installOk ||
          out.errors.some((e) => breakKeys.has(`${e.file}|${e.line}|${e.col}|${e.code}|${e.message}`));
        if (reproduces) culprits.push(p.name);
      }
      culprit = culprits[0] ?? null;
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
