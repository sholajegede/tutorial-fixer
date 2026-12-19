import test from 'node:test';
import assert from 'node:assert/strict';
import { diffErrors, involvedPackage } from '../src/compare';
import type { TscError } from '../src/tsc';

function err(file: string, line: number, code: string, message: string): TscError {
  return { file, line, col: 1, code, message };
}

const bindings = [{ binding: 'Response', pkg: 'express' }];

test('involvedPackage matches a package name in the message', () => {
  const e = err('a.ts', 1, 'TS2305', "Module '\"express\"' has no exported member 'json'.");
  assert.equal(involvedPackage(e, ['express'], []), 'express');
});

test('involvedPackage matches an imported binding name', () => {
  const e = err('a.ts', 1, 'TS2339', "Property 'send' does not exist on type 'Response'.");
  assert.equal(involvedPackage(e, ['express'], bindings), 'express');
});

test('involvedPackage returns null for unrelated errors', () => {
  const e = err('a.ts', 1, 'TS2339', "Property 'foo' does not exist on type 'string'.");
  assert.equal(involvedPackage(e, ['express'], bindings), null);
});

test('an error only in NOW that involves a package is a break', () => {
  const then = [err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'.")];
  const now = [
    err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'."),
    err('a.ts', 9, 'TS2339', "Property 'send' does not exist on type 'Response'."),
  ];
  const d = diffErrors(then, now, ['express'], bindings);
  assert.equal(d.breaks.length, 1);
  assert.equal(d.breaks[0]!.pkg, 'express');
  assert.equal(d.breaks[0]!.err.line, 9);
  assert.equal(d.articleErrors.length, 1);
});

test('errors present in both copies are article errors, not breaks', () => {
  const same = err('a.ts', 3, 'TS2339', "Property 'x' does not exist on type 'Response'.");
  const d = diffErrors([same], [same], ['express'], bindings);
  assert.equal(d.breaks.length, 0);
  assert.deepEqual(d.articleErrors, [same]);
});

test('a NOW-only error not involving any package is not a break', () => {
  const d = diffErrors([], [err('a.ts', 1, 'TS2339', "Property 'foo' does not exist on type 'string'.")], ['express'], []);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.articleErrors.length, 1);
});

test('an error fixed by updates is reported as an article error, not a break', () => {
  const then = [err('a.ts', 1, 'TS2305', "Module '\"express\"' has no exported member 'old'.")];
  const d = diffErrors(then, [], ['express'], []);
  assert.equal(d.breaks.length, 0);
  assert.equal(d.articleErrors.length, 1);
});
