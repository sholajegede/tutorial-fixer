import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { collectPackageTypeNames, nameInPackageJs } from '../src/check';

test('collectPackageTypeNames reads declared type names from a package\'s d.ts files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-types-'));
  try {
    const pkg = join(dir, '@scope', 'pkg');
    mkdirSync(join(pkg, 'dist'), { recursive: true });
    writeFileSync(
      join(pkg, 'dist', 'index.d.ts'),
      [
        'export interface WidgetProps { id: string }',
        'export type WidgetHandle = { close(): void };',
        'export declare class Widget { open(): void }',
        'export enum WidgetState { Open, Closed }',
        'export const widget: (x: string) => void;',
      ].join('\n'),
    );
    const names = collectPackageTypeNames(dir, ['@scope/pkg']);
    assert.ok(names.has('WidgetProps'));
    assert.ok(names.has('WidgetHandle'));
    assert.ok(names.has('Widget'));
    assert.ok(names.has('WidgetState'));
    assert.equal(names.has('string'), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('collectPackageTypeNames tolerates missing packages', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-types-'));
  try {
    assert.equal(collectPackageTypeNames(dir, ['not-installed']).size, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('nameInPackageJs: true when the name is in the package JavaScript, false when not, null when unreadable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'tf-js-'));
  try {
    const pkg = join(dir, 'some-pkg');
    mkdirSync(join(pkg, 'dist'), { recursive: true });
    writeFileSync(join(pkg, 'dist', 'index.js'), 'export const getAccessToken = () => token; export const getToken = () => token;');
    writeFileSync(join(pkg, 'dist', 'index.d.ts'), 'export declare const getAccessToken: () => string;');
    assert.equal(nameInPackageJs(dir, ['some-pkg'], 'getAccessToken'), true);
    assert.equal(nameInPackageJs(dir, ['some-pkg'], 'getAccessTokenRaw'), false);
    // a declaration file alone does not count as JavaScript
    assert.equal(nameInPackageJs(dir, ['some-pkg'], 'someTypeOnlyName'), false);
    // nothing readable at all -> can't tell
    assert.equal(nameInPackageJs(dir, ['missing-pkg'], 'anything'), null);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
