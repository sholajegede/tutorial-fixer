import type { TscError } from './tsc';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface BindingOrigin {
  binding: string;
  pkg: string;
}

export function involvedPackage(
  err: TscError,
  pkgNames: string[],
  bindings: BindingOrigin[],
): string | null {
  for (const { binding, pkg } of bindings) {
    if (new RegExp(`\\b${escapeRe(binding)}\\b`).test(err.message)) return pkg;
  }
  for (const p of pkgNames) {
    if (p.includes('/')) {
      if (err.message.includes(p)) return p;
    } else if (new RegExp(`\\b${escapeRe(p)}\\b`).test(err.message)) {
      return p;
    }
  }
  return null;
}

export interface ErrorDiff {
  breaks: Array<{ err: TscError; pkg: string }>;
  articleErrors: TscError[];
}

const keyOf = (e: TscError) => `${e.file}|${e.line}|${e.col}|${e.code}|${e.message}`;

export function diffErrors(
  thenErrors: TscError[],
  nowErrors: TscError[],
  pkgNames: string[],
  bindings: BindingOrigin[],
): ErrorDiff {
  const thenKeys = new Set(thenErrors.map(keyOf));
  const nowKeys = new Set(nowErrors.map(keyOf));

  const breaks: ErrorDiff['breaks'] = [];
  for (const e of nowErrors) {
    if (thenKeys.has(keyOf(e))) continue;
    const pkg = involvedPackage(e, pkgNames, bindings);
    if (pkg) breaks.push({ err: e, pkg });
  }

  const articleErrors: TscError[] = [];
  const seen = new Set<string>();
  const addArticle = (e: TscError) => {
    if (!seen.has(keyOf(e))) {
      seen.add(keyOf(e));
      articleErrors.push(e);
    }
  };
  for (const e of nowErrors) {
    if (thenKeys.has(keyOf(e))) addArticle(e);
    else if (!involvedPackage(e, pkgNames, bindings)) addArticle(e);
  }
  for (const e of thenErrors) {
    if (involvedPackage(e, pkgNames, bindings) && !nowKeys.has(keyOf(e))) addArticle(e);
    else if (!involvedPackage(e, pkgNames, bindings) && !nowKeys.has(keyOf(e))) addArticle(e);
  }
  return { breaks, articleErrors };
}
