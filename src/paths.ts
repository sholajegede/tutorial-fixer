import type { CodeBlock, Lang } from './extract';

export type PathSource = 'fence-info' | 'first-line-comment' | 'preceding-text' | 'heading';

export interface PathResolution {
  path: string | null;
  source: PathSource | null;
}

const EXT = 'js|jsx|ts|tsx|mjs|cjs|json|sh|bash';
const SEG = '[\\w@.\\[\\]\\-]+';
const FILE_GLOBAL = new RegExp(`(?:${SEG}/)*${SEG}\\.(?:${EXT})\\b`, 'g');
const PATH_EXACT = new RegExp(`^${SEG}(?:/${SEG})*\\.(?:${EXT})$`);
const ALLOWED_EXT: Record<Lang, RegExp> = {
  js: /\.(?:js|mjs|cjs|jsx)$/,
  ts: /\.(?:ts|tsx)$/,
  jsx: /\.jsx$/,
  tsx: /\.tsx$/,
  json: /\.json$/,
  shell: /\.(?:sh|bash)$/,
};

function candidates(text: string, lang: Lang): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(FILE_GLOBAL)) {
    const before = m.index! > 0 ? text[m.index! - 1]! : '';
    if (before === '"' || before === "'" || before === '`') continue;
    if (!ALLOWED_EXT[lang].test(m[0])) continue;
    out.push(m[0]);
  }
  return out;
}

function sanitize(raw: string): string | null {
  const p = raw.replace(/^\.\//, '');
  if (!PATH_EXACT.test(p)) return null;
  if (p.startsWith('/') || p.includes('..') || p.includes('\\')) return null;
  return p;
}

export function resolveBlockPath(block: CodeBlock, markdown: string): PathResolution {
  const finish = (source: PathSource, raw: string): PathResolution => {
    const path = sanitize(raw);
    return path ? { path, source } : { path: null, source: null };
  };

  const infoRest = block.fenceInfo.replace(/^\S+\s*/, '');
  const fromInfo = candidates(infoRest, block.lang)[0];
  if (fromInfo) return finish('fence-info', fromInfo);

  const first = block.code.split('\n')[0] ?? '';
  const comment = /^\s*(?:\/\/|#|--|\/\*|<!--)\s*(?:file\s*:\s*)?(.*)$/i.exec(first);
  if (comment) {
    const fromComment = candidates(comment[1]!, block.lang)[0];
    if (fromComment) return finish('first-line-comment', fromComment);
  }

  const tail = markdown.slice(Math.max(0, block.start - 300), block.start);
  const backticked = [...tail.matchAll(/`([^`\n]+)`/g)]
    .map((m) => m[1]!)
    .filter((t) => PATH_EXACT.test(t.replace(/^\.\//, '')) && ALLOWED_EXT[block.lang].test(t))
    .at(-1);
  if (backticked) return finish('preceding-text', backticked);
  const fromTail = candidates(tail, block.lang).at(-1);
  if (fromTail) return finish('preceding-text', fromTail);

  const headings = [...markdown.slice(0, block.start).matchAll(/^#{1,6}[ \t]+.*$/gm)];
  const lastHeading = headings.at(-1)?.[0] ?? '';
  const fromHeading = candidates(lastHeading, block.lang)[0];
  if (fromHeading) return finish('heading', fromHeading);

  return { path: null, source: null };
}
