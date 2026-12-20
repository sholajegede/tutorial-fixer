import test from 'node:test';
import assert from 'node:assert/strict';
import { lev, collectPkgNames, rankClosest, missingNamesFromErrors, deprecatedChoiceViolation } from '../src/pkgNames';

test('lev computes edit distance', () => {
  assert.equal(lev('getAccessTokenRaw', 'getAccessToken'), 3);
  assert.equal(lev('getAccessTokenRaw', 'getToken'), 9);
  assert.equal(lev('abc', 'abc'), 0);
});

test('collectPkgNames reads exports, members and @deprecated notes', () => {
  const info = collectPkgNames([
    {
      path: 'index.d.ts',
      content: [
        'export declare const alpha: () => void;',
        '/** @deprecated use beta instead */',
        'export declare const beta: () => void;',
        'export { gamma, delta as epsilon };',
        'export interface Ctx {',
        '  getToken: () => Promise<string>;',
        '  /** @deprecated */',
        '  oldWay: () => void;',
        '  getAccessToken: () => Promise<string>;',
        '}',
      ].join('\n'),
    },
  ]);
  assert.ok(info.exports.has('alpha'));
  assert.equal(info.exports.get('beta'), true);
  assert.ok(info.exports.has('gamma'));
  assert.ok(info.exports.has('epsilon'));
  assert.ok(info.members.has('getToken'));
  assert.equal(info.members.get('oldWay'), true);
  assert.ok(info.members.has('getAccessToken'));
  assert.equal(info.members.get('getAccessToken'), false);
});

test('rankClosest puts the closest name first and keeps deprecated flags', () => {
  const names = new Map<string, boolean>([
    ['getToken', false],
    ['getAccessToken', false],
    ['getIdToken', false],
    ['getClaim', false],
  ]);
  const ranked = rankClosest('getAccessTokenRaw', names);
  assert.equal(ranked[0]!.name, 'getAccessToken');
  assert.equal(ranked[0]!.distance, 3);
  assert.equal(ranked.find((r) => r.name === 'getToken')!.distance, 9);
});

test('missingNamesFromErrors extracts export and property names', () => {
  assert.deepEqual(
    missingNamesFromErrors([
      `Module '"pkg"' has no exported member 'PortalLink'.`,
      "Property 'getAccessTokenRaw' does not exist on type 'KindeContextProps'.",
      "Argument of type 'string' is not assignable to parameter of type 'number'.",
    ]),
    [
      { name: 'PortalLink', kind: 'export' },
      { name: 'getAccessTokenRaw', kind: 'property' },
    ],
  );
});

test('a fix that picks a deprecated name when a non-deprecated one is at least as close is rejected', () => {
  const ranked = [
    { name: 'getAccessToken', distance: 3, deprecated: false },
    { name: 'getToken', distance: 9, deprecated: true },
  ];
  const original = 'const { getAccessTokenRaw } = useKindeAuth();';
  const fixedDeprecated = 'const { getToken } = useKindeAuth();';
  const fixedGood = 'const { getAccessToken } = useKindeAuth();';
  assert.ok(deprecatedChoiceViolation(original, fixedDeprecated, ranked)?.includes('deprecated'));
  assert.equal(deprecatedChoiceViolation(original, fixedGood, ranked), null);
});

test('a deprecated name is allowed when it is the closest fit', () => {
  const ranked = [
    { name: 'getToken', distance: 2, deprecated: true },
    { name: 'getAccessToken', distance: 6, deprecated: false },
  ];
  const v = deprecatedChoiceViolation('getTken()', 'getToken()', ranked);
  assert.equal(v, null);
});

test('a name that was already in the original code is not treated as newly chosen', () => {
  const ranked = [
    { name: 'getAccessToken', distance: 3, deprecated: false },
    { name: 'getToken', distance: 9, deprecated: true },
  ];
  const original = 'const t = getToken(); const { getAccessTokenRaw } = useKindeAuth();';
  const fixed = 'const t = getToken(); const { getAccessToken } = useKindeAuth();';
  assert.equal(deprecatedChoiceViolation(original, fixed, ranked), null);
});
