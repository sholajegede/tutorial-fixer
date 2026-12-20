import type { TscError } from './tsc';
import { involvedPackage, type AttributionSet } from './compare';

export type ErrorClass = 'article-error' | 'missing-context';

// Diagnostic codes whose errors are context or configuration, never the
// article's fault against a real package.
const MISSING_CONTEXT_CODES = new Set([
  'TS2304', // Cannot find name — context the article never showed
  'TS2451', 'TS2393', 'TS2323', 'TS2392', 'TS2300', 'TS2391', // redeclarations — article shows alternatives or before/after versions
  'TS17004', 'TS8009', 'TS8010', 'TS8011', // jsx / language flags — our tsconfig
  'TS5108', 'TS5102', 'TS5110', 'TS5111', // tsconfig options — our tsconfig
  'TS7005', 'TS7006', 'TS7012', 'TS7016', 'TS7019', 'TS7022', 'TS7023', 'TS7031', 'TS7032', // implicit any — untyped context
]);

const MODULE_RE = /(?:Cannot find module|Module)\s+'([^']+)'/;

// A tsc error counts as an article error only when a reader who copies the
// code and installs the article's packages would really hit it: the error
// must name the article's own package. Everything else is missing context.
export function classifyTscError(e: TscError, article: AttributionSet, infra: AttributionSet): ErrorClass {
  if (involvedPackage(e, infra)) return 'missing-context';
  const m = MODULE_RE.exec(e.message);
  if (m) {
    const mod = m[1]!.replace(/['"]/g, '');
    if (mod.startsWith('./') || mod.startsWith('../') || mod.startsWith('@/') || mod.startsWith('#') || mod.startsWith('/') || mod.startsWith('~')) {
      return 'missing-context'; // a local file the article never shows
    }
    return involvedPackage(e, article) ? 'article-error' : 'missing-context';
  }
  if (MISSING_CONTEXT_CODES.has(e.code)) return 'missing-context';
  return involvedPackage(e, article) ? 'article-error' : 'missing-context';
}

export function classifyArticleErrorKind(kind: string): ErrorClass {
  if (kind === 'unknown-package' || kind === 'mislabelled-file') return 'article-error';
  return 'missing-context'; // not-checkable, does-not-parse — pseudo-code, partial blocks, "..."
}
