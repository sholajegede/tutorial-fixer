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

test('a deep import path the package no longer has is a real problem', () => {
  assert.equal(classifyTscError(err('TS2307', "Cannot find module 'langchain/chains' or its corresponding type declarations."), article, infra), 'article-error');
});

test('an import of something the package does not export is a real problem', () => {
  assert.equal(classifyTscError(err('TS2305', "Module '\"express\"' has no exported member 'json'."), article, infra), 'article-error');
});

test('a missing method that is in neither the types nor the JavaScript is a real problem', () => {
  const e = err('TS2339', "Property 'send' does not exist on type 'Response'.");
  assert.equal(classifyTscError(e, article, infra, { nameInPackageJs: () => false }), 'article-error');
});

test('a missing method that IS in the package JavaScript is only a type disagreement', () => {
  const e = err('TS2339', "Property 'send' does not exist on type 'Response'.");
  assert.equal(classifyTscError(e, article, infra, { nameInPackageJs: () => true }), 'type-disagreement');
});

test('a missing method that cannot be checked is only a type disagreement', () => {
  const e = err('TS2339', "Property 'send' does not exist on type 'Response'.");
  assert.equal(classifyTscError(e, article, infra, {}), 'type-disagreement');
  assert.equal(classifyTscError(e, article, infra, { nameInPackageJs: () => null }), 'type-disagreement');
});

test('a property error naming a type declared in the package is attributed via the type name', () => {
  const e = err('TS2339', "Property 'getAccessTokenRaw' does not exist on type 'KindeContextProps'.");
  const art = { pkgNames: ['@kinde-oss/kinde-auth-react'], bindings: [] };
  const ctx = { pkgTypeNames: new Set(['KindeContextProps']), nameInPackageJs: () => false };
  assert.equal(classifyTscError(e, art, infra, ctx), 'article-error');
  // if the JS check finds the name, it is a type disagreement
  assert.equal(classifyTscError(e, art, infra, { ...ctx, nameInPackageJs: () => true }), 'type-disagreement');
});

test('extra props, extra keys and mismatched values are type disagreements', () => {
  assert.equal(classifyTscError(err('TS2322', "Type '{ planInterest: string; }' is not assignable to type 'PropsType'."), article, infra, { pkgTypeNames: new Set(['PropsType']) }), 'type-disagreement');
  assert.equal(classifyTscError(err('TS2353', "Object literal may only specify known properties, and 'requestBody' does not exist in type 'Omit<KindeAPIRequest, \"method\">'."), article, infra, { pkgTypeNames: new Set(['KindeAPIRequest']) }), 'type-disagreement');
  assert.equal(classifyTscError(err('TS2345', "Argument of type 'string' is not assignable to parameter of type 'Response'."), article, infra), 'type-disagreement');
});

test('a local type error with no package involvement is missing context', () => {
  assert.equal(classifyTscError(err('TS2339', "Property 'foo' does not exist on type 'string'."), article, infra), 'missing-context');
  assert.equal(classifyTscError(err('TS2322', "Type 'string' is not assignable to type 'number'."), article, infra), 'missing-context');
});

test('a type name that is not in the package stays missing context', () => {
  const e = err('TS2339', "Property 'foo' does not exist on type 'MyLocalThing'.");
  assert.equal(classifyTscError(e, article, infra, { pkgTypeNames: new Set(['KindeContextProps']) }), 'missing-context');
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

test('tsconfig, flag and wrapping artifacts are missing context', () => {
  assert.equal(classifyTscError(err('TS17004', "Cannot use JSX unless the '--jsx' flag is provided."), article, infra), 'missing-context');
  assert.equal(classifyTscError(err('TS2702', "'React' only refers to a type, but is being used as a namespace here."), article, infra, { pkgTypeNames: new Set(['React']) }), 'missing-context');
  assert.equal(classifyTscError(err('TS1375', "'await' expressions are only allowed at the top level of a file when that file is a module, but this file has no imports or exports."), article, infra, { pkgTypeNames: new Set(['AgentConfig']) }), 'missing-context');
  assert.equal(classifyTscError(err('TS1240', 'Unable to resolve signature of property decorator when called as an expression.'), article, infra, { pkgTypeNames: new Set(['Column']) }), 'missing-context');
});

test('a relative side-effect import is missing context', () => {
  assert.equal(classifyTscError(err('TS2882', "Cannot find module or type declarations for side-effect import of './Main.css'."), article, infra), 'missing-context');
});

test('article error kinds: unknown-package and mislabelled-file count, unparseable blocks do not', () => {
  assert.equal(classifyArticleErrorKind('unknown-package'), 'article-error');
  assert.equal(classifyArticleErrorKind('mislabelled-file'), 'article-error');
  assert.equal(classifyArticleErrorKind('not-checkable'), 'missing-context');
  assert.equal(classifyArticleErrorKind('does-not-parse'), 'missing-context');
});
