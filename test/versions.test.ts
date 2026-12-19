import test from 'node:test';
import assert from 'node:assert/strict';
import { compareVersions, earliestStable, isStable, latestStable, newestStableOnOrBefore, type RegistryDoc } from '../src/versions';

function doc(versions: string[], time: Record<string, string> = {}): RegistryDoc {
  return {
    versions: Object.fromEntries(versions.map((v) => [v, {}])),
    time: Object.fromEntries(versions.map((v) => [v, time[v] ?? '2020-01-01T00:00:00.000Z'])),
  };
}

test('isStable excludes prerelease and loose forms', () => {
  assert.equal(isStable('1.2.3'), true);
  assert.equal(isStable('1.2.3-beta.1'), false);
  assert.equal(isStable('1.2'), false);
  assert.equal(isStable('v1.2.3'), false);
});

test('compareVersions orders numerically, not lexically', () => {
  assert.equal(compareVersions('2.10.0', '2.9.9'), 1);
  assert.equal(compareVersions('10.0.0', '9.0.0'), 1);
  assert.equal(compareVersions('1.2.3', '1.2.3'), 0);
  assert.equal(compareVersions('1.2.3', '1.2.4'), -1);
});

test('latestStable ignores prereleases', () => {
  assert.equal(latestStable(doc(['1.0.0', '2.0.0', '3.0.0-beta.1'])), '2.0.0');
  assert.equal(latestStable(doc(['1.0.0-rc.1'])), null);
});

test('earliestStable finds the oldest stable release', () => {
  assert.equal(earliestStable(doc(['0.1.0', '1.0.0', '2.0.0'])), '0.1.0');
});

test('newestStableOnOrBefore respects the publish date', () => {
  const d = doc(
    ['1.0.0', '1.5.0', '2.0.0', '2.1.0-beta.1'],
    {
      '1.0.0': '2020-01-01T00:00:00.000Z',
      '1.5.0': '2021-06-01T00:00:00.000Z',
      '2.0.0': '2021-07-01T00:00:00.000Z',
      '2.1.0-beta.1': '2021-08-01T00:00:00.000Z',
    },
  );
  assert.equal(newestStableOnOrBefore(d, '2021-06-15T12:00:00Z'), '1.5.0');
  assert.equal(newestStableOnOrBefore(d, '2021-07-15T00:00:00Z'), '2.0.0');
  assert.equal(newestStableOnOrBefore(d, '2019-01-01T00:00:00Z'), null);
});

test('newestStableOnOrBefore ignores created/modified meta entries', () => {
  const d = doc(['1.0.0'], {
    '1.0.0': '2020-01-01T00:00:00.000Z',
    created: '2020-01-01T00:00:00.000Z',
    modified: '2024-05-05T00:00:00.000Z',
  });
  d.time['created'] = '2020-01-01T00:00:00.000Z';
  d.time['modified'] = '2024-05-05T00:00:00.000Z';
  assert.equal(newestStableOnOrBefore(d, '2021-01-01T00:00:00Z'), '1.0.0');
});
