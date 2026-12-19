import test from 'node:test';
import assert from 'node:assert/strict';
import { diffErrors, errorKey, involvedPackage, reproducesBreaks } from '../src/compare';
import type { TscError } from '../src/tsc';

function err(file: string, line: number, code: string, message: string): TscError {
  return { file, line, col: 1, code, message };
}

const article = { pkgNames: ['express'], bindings: [{ binding: 'Response', pkg: 'express' }] };
const infra = { pkgNames: ['react', '@types/react'], bindings: [{ binding: 'React', pkg: 'react' }] };

test('involvedPackage matches a package name in the message', () => {
  const e = err('a.ts', 1, 'TS2305', "Module '\"express\"' has no exported member 'json'.");
  assert.equal(involvedPackage(e, article), 'express');
});

test('involvedPackage matches an imported binding name', () => {
  const e = err('a.ts', 1, 'TS2339', "Property 'send' does not exist on type 'Response'.");
  assert.equal(involvedPackage(e, article), 'express');
});

test('involvedPackage returns null for unrelated errors', () => {
  const e = err('a.ts', 1, 'TS2339', "Property 'foo' does not exist on type 'string'.");
  assert.equal(involvedPackage(e, article), null);
});

test('an error only in NOW that involves a package is a break with that package', () => {
  const then = [err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'.")];
  const now = [
    err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'."),
    err('a.ts', 9, 'TS2339', "Property 'send' does not exist on type 'Response'."),
  ];
  const d = diffErrors(then, now, article, infra);
  assert.equal(d.breaks.length, 1);
  assert.equal(d.breaks[0]!.pkg, 'express');
  assert.equal(d.breaks[0]!.err.line, 9);
  assert.equal(d.articleErrors.length, 1);
});

test('a NOW-only error whose cause is not named in the message is still a break (pkg null)', () => {
  const e = err('a.ts', 1, 'TS2339', "Property 'nonempty' does not exist on type 'ZodString'.");
  const d = diffErrors([], [e], { pkgNames: ['zod'], bindings: [{ binding: 'z', pkg: 'zod' }] }, infra);
  assert.equal(d.breaks.length, 1);
  assert.equal(d.breaks[0]!.pkg, null);
});

test('a NOW-only error attributable to tool-added infra is drift, not a break', () => {
  const e = err('a.tsx', 1, 'TS2339', "Property 'x' does not exist on type 'React.ReactNode'.");
  const d = diffErrors([], [e], article, infra);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.infraDrift.length, 1);
  assert.equal(d.articleErrors.length, 0);
});

test('errors present in both copies are article errors, not breaks', () => {
  const same = err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'.");
  const d = diffErrors([same], [same], article, infra);
  assert.equal(d.breaks.length, 0);
  assert.deepEqual(d.articleErrors, [same]);
});

test('an error fixed by updates is reported as an article error, not a break', () => {
  const then = [err('a.ts', 1, 'TS2305', "Module '\"express\"' has no exported member 'old'.")];
  const d = diffErrors(then, [], article, infra);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.articleErrors.length, 1);
});

test('reproducesBreaks: a matching error after a successful install reproduces', () => {
  const e = err('a.ts', 9, 'TS2339', "Property 'send' does not exist on type 'Response'.");
  const keys = new Set([errorKey(e)]);
  assert.equal(reproducesBreaks(true, [e], keys), true);
  assert.equal(reproducesBreaks(true, [], keys), false);
  assert.equal(reproducesBreaks(true, [err('a.ts', 1, 'TS2339', 'other')], keys), false);
});

test('reproducesBreaks: a failed install never counts as reproducing the break', () => {
  const e = err('a.ts', 9, 'TS2339', "Property 'send' does not exist on type 'Response'.");
  const keys = new Set([errorKey(e)]);
  assert.equal(reproducesBreaks(false, [e], keys), false);
  assert.equal(reproducesBreaks(false, [], keys), false);
});

test('same position and code with different message wording is not a break', () => {
  const then = [err('a.ts', 11, 'TS2554', 'Expected 2-3 arguments, but got 1.')];
  const now = [err('a.ts', 11, 'TS2554', 'Expected 2 arguments, but got 1.')];
  const d = diffErrors(then, now, article, infra);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.articleErrors.length, 1);
});

test('same position and code with a renamed type in the message is not a break', () => {
  const then = [err('a.tsx', 11, 'TS2322', "Type '{ exact: true; }' is not assignable to type 'IntrinsicAttributes & (IndexRouteProps | LayoutRouteProps | PathRouteProps)'.")];
  const now = [err('a.tsx', 11, 'TS2322', "Type '{ exact: true; }' is not assignable to type 'IntrinsicAttributes & RouteProps'.")];
  const d = diffErrors(then, now, article, infra);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.articleErrors.length, 1);
});
