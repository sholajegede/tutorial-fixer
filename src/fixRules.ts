export interface FixViolation {
  rule: string;
  detail: string;
}

const TS_SUPPRESS_RE = /@(?:ts-ignore|ts-expect-error|ts-nocheck)/g;
const ANY_WORD_RE = /\bany\b/g;
const CAST_RE = /\bas\s+([A-Za-z_$][\w$]*)/g;

function countMatches(code: string, re: RegExp): number {
  return [...code.matchAll(re)].length;
}

function commentLines(code: string): string[] {
  return code
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('//') || l.startsWith('#') || l.startsWith('/*') || l.startsWith('*'));
}

function codeLines(code: string): number {
  return code.split('\n').filter((l) => {
    const t = l.trim();
    return t.length > 0 && !t.startsWith('//') && !t.startsWith('#') && !t.startsWith('/*') && !t.startsWith('*');
  }).length;
}

// A fix may not hide the error: no new suppression comments, no new `any`,
// no new cast onto a type named in the errors, no gutting the code, and the
// writer's comments must survive.
export function validateFix(original: string, fixed: string, errorText: string): FixViolation[] {
  const violations: FixViolation[] = [];
  const same = (re: RegExp) => countMatches(fixed, re) - countMatches(original, re);

  if (same(TS_SUPPRESS_RE) > 0) {
    violations.push({ rule: 'no-ts-suppression', detail: 'the fix adds @ts-ignore, @ts-expect-error or @ts-nocheck' });
  }
  if (same(ANY_WORD_RE) > 0) {
    violations.push({ rule: 'no-new-any', detail: 'the fix adds a new `any`' });
  }

  const originalCasts = [...original.matchAll(CAST_RE)].map((m) => m[1]!);
  const errorWords = new Set(errorText.split(/[^A-Za-z0-9_$]+/).filter(Boolean));
  for (const m of fixed.matchAll(CAST_RE)) {
    const target = m[1]!;
    if (originalCasts.includes(target)) continue;
    if (errorWords.has(target)) {
      violations.push({ rule: 'no-hiding-cast', detail: `the fix adds a cast to "${target}", the type the error mentions` });
    }
  }

  if (codeLines(fixed) < codeLines(original) * 0.5) {
    violations.push({ rule: 'no-deletion', detail: 'the fix deletes most of the code without replacing what it did' });
  }

  // Comments may be edited (a wrong filename in a comment is itself an error),
  // but dropping them entirely is losing the writer's words.
  if (commentLines(fixed).length < commentLines(original).length) {
    violations.push({ rule: 'keep-comments', detail: 'the fix drops comments instead of keeping or correcting them' });
  }

  return violations;
}
