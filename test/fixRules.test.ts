import test from 'node:test';
import assert from 'node:assert/strict';
import { validateFix } from '../src/fixRules';

const ERR = "TS2339: Property 'send' does not exist on type 'Response'.";

test('a minimal clean fix passes', () => {
  const violations = validateFix(
    "const r = express().get('/');",
    "const r = express().get('/');",
    ERR,
  );
  assert.deepEqual(violations, []);
});

test('adding @ts-ignore is rejected', () => {
  const violations = validateFix('const a = broken();', '// @ts-ignore\nconst a = broken();', ERR);
  assert.ok(violations.some((v) => v.rule === 'no-ts-suppression'));
});

test('adding @ts-expect-error is rejected, keeping an existing one is not', () => {
  assert.ok(validateFix('a();', '// @ts-expect-error\na();', ERR).some((v) => v.rule === 'no-ts-suppression'));
  assert.equal(validateFix('// @ts-expect-error\na();', '// @ts-expect-error\na();', ERR).length, 0);
});

test('adding a new any is rejected', () => {
  const violations = validateFix('const r = getResponse();', 'const r = getResponse() as any;', ERR);
  assert.ok(violations.some((v) => v.rule === 'no-new-any'));
});

test('a cast onto the type named in the error is rejected', () => {
  const violations = validateFix('const r = makeRes();', 'const r = makeRes() as Response;', ERR);
  assert.ok(violations.some((v) => v.rule === 'no-hiding-cast'));
});

test('an unrelated new cast is allowed', () => {
  const violations = validateFix('const x = f();', 'const x = f() as const;', ERR);
  assert.equal(violations.length, 0);
});

test('deleting most of the code is rejected', () => {
  const original = 'const a = 1;\nconst b = 2;\nconst c = 3;\nconst d = 4;';
  const violations = validateFix(original, 'const a = 1;', ERR);
  assert.ok(violations.some((v) => v.rule === 'no-deletion'));
});

test('dropping the writer\'s comments is rejected', () => {
  const violations = validateFix(
    '// Set up the server\nconst a = 1;',
    'const a = 1;',
    ERR,
  );
  assert.ok(violations.some((v) => v.rule === 'keep-comments'));
});

test('keeping the comments is accepted', () => {
  const violations = validateFix(
    '// Set up the server\nconst a = broken();',
    '// Set up the server\nconst a = fixed();',
    ERR,
  );
  assert.equal(violations.length, 0);
});

test('correcting a wrong filename in a comment is accepted', () => {
  const violations = validateFix(
    '// layout.ts\nexport default function Layout() { return <html />; }',
    '// layout.tsx\nexport default function Layout() { return <html />; }',
    'layout.ts contains JSX but is named .ts',
  );
  assert.equal(violations.length, 0);
});
