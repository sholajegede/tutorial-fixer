import type { TscError } from './tsc';

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface BindingOrigin {
  binding: string;
  pkg: string;
}

export interface AttributionSet {
  pkgNames: string[];
  bindings: BindingOrigin[];
}

export function involvedPackage(err: TscError, set: AttributionSet): string | null {
  for (const { binding, pkg } of set.bindings) {
    if (new RegExp(`\\b${escapeRe(binding)}\\b`).test(err.message)) return pkg;
  }
  for (const p of set.pkgNames) {
    if (p.includes('/')) {
      if (err.message.includes(p)) return p;
    } else if (new RegExp(`\\b${escapeRe(p)}\\b`).test(err.message)) {
      return p;
    }
  }
  return null;
}

export interface ErrorDiff {
  breaks: Array<{ err: TscError; pkg: string | null }>;
  infraDrift: TscError[];
  articleErrors: TscError[];
}

// Error identity is position + diagnostic code only. The message text can
// change between versions for the same underlying error ("Expected 2-3
// arguments" vs "Expected 2 arguments"), which must not read as a new break.
export const errorKey = (e: TscError) => `${e.file}|${e.line}|${e.col}|${e.code}`;
const keyOf = errorKey;

// A failed install is never evidence that a package reproduces a break.
export function reproducesBreaks(installOk: boolean, errors: TscError[], breakKeys: Set<string>): boolean {
  if (!installOk) return false;
  return errors.some((e) => breakKeys.has(keyOf(e)));
}

export function diffErrors(
  thenErrors: TscError[],
  nowErrors: TscError[],
  article: AttributionSet,
  infra: AttributionSet = { pkgNames: [], bindings: [] },
): ErrorDiff {
  // THEN and NOW contain identical code; only package versions differ.
  // So any error present in NOW but not THEN is caused by a version change.
  // If it is attributable to a tool-added infra package it is setup drift,
  // not an update break; otherwise it is a break.
  const thenKeys = new Set(thenErrors.map(keyOf));
  const nowKeys = new Set(nowErrors.map(keyOf));

  const breaks: ErrorDiff['breaks'] = [];
  const infraDrift: TscError[] = [];
  for (const e of nowErrors) {
    if (thenKeys.has(keyOf(e))) continue;
    if (involvedPackage(e, infra)) {
      infraDrift.push(e);
      continue;
    }
    breaks.push({ err: e, pkg: involvedPackage(e, article) });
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
  }
  for (const e of thenErrors) {
    if (!nowKeys.has(keyOf(e))) addArticle(e);
  }
  return { breaks, infraDrift, articleErrors };
}
