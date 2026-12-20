import test from 'node:test';
import assert from 'node:assert/strict';
import { runFixes, buildRepairMessages, type FixableBlock, type FixModel, type FixVerifier, type RepairAttemptModel } from '../src/fix';

const MD = [
  'Intro.',
  '',
  '```ts',
  'const schema = z.record(z.string());',
  '```',
  '',
  'Middle text stays.',
  '',
  '```ts',
  'const other = 2;',
  '```',
  '',
  'End.',
].join('\n');

const GOOD = 'const schema = z.record(z.string(), z.string());';
const BAD_CHEAT = '// @ts-ignore\nconst schema = z.record(z.string());';

function fixable(index: number, code: string): FixableBlock {
  return {
    index,
    lang: 'ts',
    code,
    errors: ['snippets/snippet-1.ts:2 TS2554: Expected 2 arguments, but got 1.'],
    versions: ['zod: 3.23.8 -> 4.6.7'],
    note: null,
  };
}

function fakeModel(script: Array<RepairAttemptModel | 'good' | 'cheat'>) {
  const calls: Array<{ block: FixableBlock; previousFeedback?: string[] }> = [];
  const model: FixModel = {
    async repair(req) {
      calls.push({ block: req.block, previousFeedback: req.previousFeedback });
      const next = script[Math.min(calls.length - 1, script.length - 1)]!;
      if (next === 'good') return { fixedCode: GOOD, reason: 'zod 4 needs key and value schemas.', model: 'fake/model', tokens: 10 };
      if (next === 'cheat') return { fixedCode: BAD_CHEAT, reason: 'suppress it', model: 'fake/model', tokens: 10 };
      return next;
    },
  };
  return { model, calls };
}

function fakeVerifier(results: Array<{ ok: boolean; errors: string[] }>) {
  const seen: Array<{ blockIndex: number; markdown: string }> = [];
  const verify: FixVerifier = {
    async verify(blockIndex, candidateMarkdown) {
      seen.push({ blockIndex, markdown: candidateMarkdown });
      return results[Math.min(seen.length - 1, results.length - 1)]!;
    },
  };
  return { verify, seen };
}

test('a verified fix is accepted and only that block changes', async () => {
  const { model } = fakeModel(['good']);
  const { verify, seen } = fakeVerifier([{ ok: true, errors: [] }]);
  const { markdown, outcomes } = await runFixes(MD, [fixable(0, 'const schema = z.record(z.string());')], { model, verify });

  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0]!.status, 'fixed');
  assert.equal(outcomes[0]!.after, GOOD);
  assert.equal(outcomes[0]!.attempts, 1);
  assert.equal(outcomes[0]!.reason, 'zod 4 needs key and value schemas.');
  assert.equal(outcomes[0]!.model, 'fake/model');
  assert.equal(outcomes[0]!.tokens, 10);
  assert.equal(markdown, MD.replace('const schema = z.record(z.string());', GOOD));
  assert.equal(markdown.slice(markdown.indexOf('Middle text stays.')), MD.slice(MD.indexOf('Middle text stays.')));
  assert.equal(seen.length, 1);
  assert.equal(seen[0]!.blockIndex, 0);
  assert.equal(seen[0]!.markdown, markdown);
});

test('a fix that adds @ts-ignore is rejected and the model is asked again', async () => {
  const { model, calls } = fakeModel(['cheat', 'good']);
  const { verify, seen } = fakeVerifier([{ ok: true, errors: [] }]);
  const { markdown, outcomes } = await runFixes(MD, [fixable(0, 'const schema = z.record(z.string());')], { model, verify });

  assert.equal(outcomes[0]!.status, 'fixed');
  assert.equal(outcomes[0]!.attempts, 2);
  assert.equal(seen.length, 1);
  assert.ok(calls[1]!.previousFeedback?.join(' ').includes('rejected'));
  assert.equal(markdown, MD.replace('const schema = z.record(z.string());', GOOD));
});

test('three rejected attempts end as needs-a-human and the article is untouched', async () => {
  const { model, calls } = fakeModel(['cheat']);
  const { verify, seen } = fakeVerifier([{ ok: true, errors: [] }]);
  const { markdown, outcomes } = await runFixes(MD, [fixable(0, 'const schema = z.record(z.string());')], { model, verify });

  assert.equal(outcomes[0]!.status, 'needs-a-human');
  assert.equal(outcomes[0]!.attempts, 3);
  assert.equal(outcomes[0]!.after, null);
  assert.equal(calls.length, 3);
  assert.equal(seen.length, 0);
  assert.equal(markdown, MD);
});

test('verification errors are fed back and a later attempt can succeed', async () => {
  const { model, calls } = fakeModel(['good', 'good', 'good']);
  const { verify, seen } = fakeVerifier([
    { ok: false, errors: ['new error after the fix: snippets/snippet-1.ts:2 TS2345: something'] },
    { ok: true, errors: [] },
  ]);
  const { outcomes } = await runFixes(MD, [fixable(0, 'const schema = z.record(z.string());')], { model, verify });

  assert.equal(outcomes[0]!.status, 'fixed');
  assert.equal(outcomes[0]!.attempts, 2);
  assert.equal(seen.length, 2);
  assert.ok(calls[1]!.previousFeedback?.join(' ').includes('still fails'));
});

test('a fix that never verifies stops after three attempts and keeps the original block', async () => {
  const { model, calls } = fakeModel(['good']);
  const { verify } = fakeVerifier([{ ok: false, errors: ['error still present after the fix'] }]);
  const { markdown, outcomes } = await runFixes(MD, [fixable(0, 'const schema = z.record(z.string());')], { model, verify });

  assert.equal(outcomes[0]!.status, 'needs-a-human');
  assert.equal(outcomes[0]!.attempts, 3);
  assert.equal(calls.length, 3);
  assert.equal(markdown, MD);
});

test('a fix that picks a deprecated name when a non-deprecated one is at least as close is rejected', async () => {
  const suggestions = [
    { name: 'getAccessToken', distance: 3, deprecated: false },
    { name: 'getToken', distance: 9, deprecated: true },
  ];
  const block: FixableBlock = {
    ...fixable(0, 'const { getAccessTokenRaw } = useKindeAuth();'),
    suggestions,
  };
  const md = '```ts\nconst { getAccessTokenRaw } = useKindeAuth();\n```';
  const calls: string[] = [];
  const model: FixModel = {
    async repair(req) {
      calls.push(req.previousFeedback?.join(' ') ?? '');
      if (calls.length === 1) return { fixedCode: 'const { getToken } = useKindeAuth();', reason: 'uses getToken', model: 'fake', tokens: 1 };
      return { fixedCode: 'const { getAccessToken } = useKindeAuth();', reason: 'uses getAccessToken', model: 'fake', tokens: 1 };
    },
  };
  const { verify, seen } = fakeVerifier([{ ok: true, errors: [] }]);
  const { outcomes } = await runFixes(md, [block], { model, verify });
  assert.equal(outcomes[0]!.status, 'fixed');
  assert.equal(outcomes[0]!.attempts, 2);
  assert.equal(outcomes[0]!.after, 'const { getAccessToken } = useKindeAuth();');
  assert.match(calls[1]!, /deprecated/);
  assert.equal(seen.length, 1);
});

test('the repair prompt tells the model whether the error was there at publish time', () => {
  const base = fixable(0, 'const a = 1;');
  const published = buildRepairMessages({ ...base, timing: 'wrong-when-published' })[1]!.content;
  assert.match(published, /present with the publish-date versions too/);
  assert.match(published, /do not say the package changed, removed or no longer exports it/);
  const broke = buildRepairMessages({ ...base, timing: 'update-break' })[1]!.content;
  assert.match(broke, /appears only with today's package versions/);
  assert.ok(!broke.includes('publish-date versions too'));
});
