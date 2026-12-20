import type { TscError } from './tsc';
import { involvedPackage, type AttributionSet } from './compare';

export type ErrorClass = 'article-error' | 'type-disagreement' | 'missing-context';

// Diagnostic codes whose errors are context or configuration, never the
// article's fault against a real package.
const MISSING_CONTEXT_CODES = new Set([
  'TS2304', 'TS2552', // Cannot find name — context the article never showed
  'TS2451', 'TS2393', 'TS2323', 'TS2392', 'TS2300', 'TS2391', // redeclarations — article shows alternatives or before/after versions
  'TS17004', 'TS8009', 'TS8010', 'TS8011', // jsx / language flags — our tsconfig
  'TS2702', // React used as a namespace — jsx types, our setup
  'TS1375', // top-level await in a script — our snippet wrapping
  'TS5108', 'TS5102', 'TS5110', 'TS5111', // tsconfig options — our tsconfig
  'TS1206', 'TS1238', 'TS1240', // decorators — our tsconfig
  'TS7005', 'TS7006', 'TS7012', 'TS7016', 'TS7019', 'TS7022', 'TS7023', 'TS7031', 'TS7032', // implicit any — untyped context
]);

// "Property 'x' does not exist on type 'Y'" — a missing method or field.
const PROPERTY_MISSING_CODES = new Set(['TS2339', 'TS2551']);

const MODULE_RE = /(?:Cannot find module|Module|import of)\s+'([^']+)'/;
const MISSING_PROPERTY_RE = /Property '([^']+)' does not exist on type/;

export interface ClassifyContext {
  pkgTypeNames?: Set<string>;
  /** true: the name is in the package's JavaScript, false: it is not, null: can't tell. */
  nameInPackageJs?: (name: string) => boolean | null;
}

function attributedToPackage(e: TscError, article: AttributionSet, pkgTypeNames?: Set<string>): boolean {
  if (involvedPackage(e, article)) return true;
  if (pkgTypeNames) {
    for (const w of e.message.split(/[^A-Za-z0-9_$]+/)) {
      if (w.length >= 3 && pkgTypeNames.has(w)) return true;
    }
  }
  return false;
}

// A tsc error counts as a real article problem only when a reader who copies
// the code and installs the article's packages would really hit it:
// - the import doesn't exist (a module error against the article's package);
// - the code uses a method or field that is in neither the package's types
//   nor its JavaScript (if the name is in the JavaScript, or can't be checked,
//   it is only a disagreement between the types and the docs).
// Everything else that involves a package — extra props, extra keys, values
// that don't match a type — is a "type disagreement": kept in the report,
// not counted as a problem. Everything else is missing context.
export function classifyTscError(
  e: TscError,
  article: AttributionSet,
  infra: AttributionSet,
  ctx: ClassifyContext = {},
): ErrorClass {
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
  if (PROPERTY_MISSING_CODES.has(e.code)) {
    if (!attributedToPackage(e, article, ctx.pkgTypeNames)) return 'missing-context';
    const pm = MISSING_PROPERTY_RE.exec(e.message);
    if (!pm) return 'type-disagreement';
    const inJs = ctx.nameInPackageJs ? ctx.nameInPackageJs(pm[1]!) : null;
    if (inJs === false) return 'article-error';
    return 'type-disagreement';
  }
  return attributedToPackage(e, article, ctx.pkgTypeNames) ? 'type-disagreement' : 'missing-context';
}

export function classifyArticleErrorKind(kind: string): ErrorClass {
  if (kind === 'unknown-package' || kind === 'mislabelled-file') return 'article-error';
  return 'missing-context'; // not-checkable, does-not-parse — pseudo-code, partial blocks, "..."
}
