import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTscError, classifyArticleErrorKind } from '../src/classify';
import type { TscError } from '../src/tsc';

const article = { pkgNames: ['express', 'langchain'], bindings: [{ binding: 'Response', pkg: 'express' }] };
const infra = { pkgNames: ['react', '@types/react', '@types/node'], bindings: [{ binding: 'React', pkg: 'react' }] };

function err(code: string, message: string): TscError {
  return { file: 'a.ts', line: 1, col: 1, code, message };
}

test('an import of a local file the article never shows is missing context', () => {
  assert.equal(classifyTscError(err('TS2307', "Cannot find module './useExitPrompt.js' or its corresponding type declarations."), article, infra), 'missing-context');
  assert.equal(classifyTscError(err('TS2307', "Cannot find module '@/lib/auth' or its corresponding type declarations."), article, infra), 'missing-context');
});

test('a deep import path the package no longer has is an article error', () => {
  assert.equal(classifyTscError(err('TS2307', "Cannot find module 'langchain/chains' or its corresponding type declarations."), article, infra), 'article-error');
});

test('an import of something the package does not export is an article error', () => {
  assert.equal(classifyTscError(err('TS2305', "Module '\"express\"' has no exported member 'json'."), article, infra), 'article-error');
});

test('a method or prop the package does not have is an article error', () => {
  assert.equal(classifyTscError(err('TS2339', "Property 'send' does not exist on type 'Response'."), article, infra), 'article-error');
  assert.equal(classifyTscError(err('TS2345', "Argument of type 'string' is not assignable to parameter of type 'Response'."), article, infra), 'article-error');
});

test('a wrong-argument error that names no package type is missing context', () => {
  assert.equal(classifyTscError(err('TS2554', 'Expected 2 arguments, but got 1.'), { pkgNames: ['zod'], bindings: [{ binding: 'z', pkg: 'zod' }] }, infra), 'missing-context');
});

test('a local type error with no package involvement is missing context', () => {
  assert.equal(classifyTscError(err('TS2339', "Property 'foo' does not exist on type 'string'."), article, infra), 'missing-context');
});

test('names declared twice are missing context (the article shows alternatives)', () => {
  assert.equal(classifyTscError(err('TS2451', "Cannot redeclare block-scoped variable 'userSchema'."), article, infra), 'missing-context');
  assert.equal(classifyTscError(err('TS2393', 'Duplicate function implementation.'), article, infra), 'missing-context');
});

test('unknown names are missing context', () => {
  assert.equal(classifyTscError(err('TS2304', "Cannot find name 'MyContext'."), article, infra), 'missing-context');
});

test('errors involving tool-added infra packages are missing context', () => {
  assert.equal(classifyTscError(err('TS2339', "Property 'children' does not exist on type 'React.ReactNode'."), article, infra), 'missing-context');
});

test('tsconfig and flag errors are missing context', () => {
  assert.equal(classifyTscError(err('TS17004', "Cannot use JSX unless the '--jsx' flag is provided."), article, infra), 'missing-context');
});

test('article error kinds: unknown-package and mislabelled-file count, unparseable blocks do not', () => {
  assert.equal(classifyArticleErrorKind('unknown-package'), 'article-error');
  assert.equal(classifyArticleErrorKind('mislabelled-file'), 'article-error');
  assert.equal(classifyArticleErrorKind('not-checkable'), 'missing-context');
  assert.equal(classifyArticleErrorKind('does-not-parse'), 'missing-context');
});
