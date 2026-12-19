import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareSnippet, detectExt, parsesClean, unknownNamesFromErrors } from '../src/snippets';
import { extractImports } from '../src/packages';
import type { CodeBlock, Lang } from '../src/extract';

function block(lang: Lang, code: string, index = 0): CodeBlock {
  return { index, lang, fenceInfo: lang, code, start: 0, end: 0, line: 1 };
}

test('a bare JSX block is wrapped in a fragment and parses', () => {
  const p = prepareSnippet(block('jsx', '<LoginLink>Sign In</LoginLink>\n<RegisterLink>Sign Up</RegisterLink>'), []);
  assert.equal(p.ok, true);
  assert.equal(p.path, 'snippets/snippet-1.tsx');
  assert.match(p.content, /export default \(/);
  assert.equal(parsesClean(p.content, 'tsx'), true);
});

test('a function-body fragment is wrapped in an async function', () => {
  const p = prepareSnippet(block('ts', 'const user = await getUser(id);\nreturn user;'), []);
  assert.equal(p.ok, true);
  assert.match(p.content, /async function snippet\(\)/);
  assert.equal(parsesClean(p.content, 'ts'), true);
});

test('a snippet with its own import hoists it exactly once when wrapped', () => {
  const code = 'import { LoginLink } from "pkg";\nreturn <LoginLink>Sign In</LoginLink>;';
  const p = prepareSnippet(block('jsx', code), []);
  assert.equal(p.ok, true);
  const occurrences = p.content.match(/import \{ LoginLink \}/g) ?? [];
  assert.equal(occurrences.length, 1);
  assert.match(p.content, /^import \{ LoginLink \} from "pkg";\nasync function snippet\(\)/);
});

test('a complete module is kept as-is', () => {
  const p = prepareSnippet(block('ts', "export const add = (a: number, b: number) => a + b;"), []);
  assert.equal(p.ok, true);
  assert.doesNotMatch(p.content, /async function snippet/);
  assert.equal(parsesClean(p.content, 'ts'), true);
});

test('unparseable garbage is marked not checkable', () => {
  const p = prepareSnippet(block('js', 'function {{{ ))) not code at all'), []);
  assert.equal(p.ok, false);
});

test('a snippet using a name imported by an earlier block gets that import', () => {
  const earlier = extractImports("import { LoginLink, RegisterLink } from '@kinde-oss/kinde-auth-nextjs';");
  const p = prepareSnippet(block('jsx', '<LoginLink>Sign In</LoginLink>', 5), earlier);
  assert.equal(p.ok, true);
  assert.equal(p.addedImports.length, 1);
  assert.match(p.content, /import \{ LoginLink, RegisterLink \} from '@kinde-oss\/kinde-auth-nextjs';/);
  assert.equal(p.declaredNames.includes('LoginLink'), false);
});

test('unknown names are declared as any, globals are not', () => {
  const p = prepareSnippet(block('js', 'doSomething(mysteryValue);\nconsole.log(Math.max(1, 2));'), []);
  assert.equal(p.ok, true);
  assert.ok(p.declaredNames.includes('doSomething'));
  assert.ok(p.declaredNames.includes('mysteryValue'));
  assert.equal(p.declaredNames.includes('console'), false);
  assert.equal(p.declaredNames.includes('Math'), false);
  assert.match(p.content, /declare const mysteryValue: any;/);
});

test('names declared in the snippet are not re-declared', () => {
  const p = prepareSnippet(block('js', 'function helper() { return 1; }\nhelper();'), []);
  assert.equal(p.ok, true);
  assert.equal(p.declaredNames.includes('helper'), false);
});

test('a ts-labeled snippet with JSX falls back to .tsx', () => {
  const p = prepareSnippet(block('ts', 'export default function App() { return <div>hi</div>; }'), []);
  assert.equal(p.ok, true);
  assert.equal(p.path, 'snippets/snippet-1.tsx');
});

test('detectExt flags a .ts file containing JSX', () => {
  const d = detectExt('export default function Layout() { return <html><body>{1}</body></html>; }', 'ts');
  assert.deepEqual(d, { ext: 'tsx', clean: true });
});

test('detectExt leaves a genuine .ts file alone', () => {
  const d = detectExt('export const a: number = 1;', 'ts');
  assert.deepEqual(d, { ext: 'ts', clean: true });
});

test('detectExt reports unparseable content', () => {
  const d = detectExt('const = = = ;', 'ts');
  assert.equal(d.clean, false);
});

test('unknownNamesFromErrors extracts TS2304 names', () => {
  const names = unknownNamesFromErrors("Cannot find name 'foo'.", new Set());
  assert.deepEqual(names, ['foo']);
  assert.deepEqual(unknownNamesFromErrors("Cannot find name 'foo'.", new Set(['foo'])), []);
  assert.deepEqual(unknownNamesFromErrors("Cannot find name 'console'.", new Set()), []);
});
