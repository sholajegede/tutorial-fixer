import test from 'node:test';
import assert from 'node:assert/strict';
import { collectPackages, extractImports, hasInstallCommand, packageImportsIn, parsePackageJsonDeps, type PkgRef } from '../src/packages';
import type { CodeBlock, Lang } from '../src/extract';

function block(lang: Lang, code: string): CodeBlock {
  return { index: 0, lang, fenceInfo: lang, code, start: 0, end: 0, line: 1 };
}

function names(lang: Lang, code: string): Map<string, PkgRef> {
  return collectPackages([block(lang, code)]);
}

test('npm install with several packages', () => {
  const m = names('shell', 'npm install express dotenv');
  assert.deepEqual([...m.keys()], ['express', 'dotenv']);
});

test('flags are skipped, -D included as package', () => {
  const m = names('shell', 'npm install --save-dev jest ts-jest');
  assert.deepEqual([...m.keys()], ['jest', 'ts-jest']);
});

test('yarn add with an exact pinned version', () => {
  const m = names('shell', 'yarn add react@18.2.0');
  assert.deepEqual([...m.values()], [{ name: 'react', pinned: '18.2.0', source: 'install' }]);
});

test('range versions are not treated as pins', () => {
  const m = names('shell', 'bun add zod@^3.22.0');
  assert.deepEqual([...m.values()], [{ name: 'zod', source: 'install' }]);
});

test('scoped packages across package managers', () => {
  const m = names('shell', 'pnpm add @nestjs/core @nestjs/common');
  assert.deepEqual([...m.keys()], ['@nestjs/core', '@nestjs/common']);
});

test('local paths and non-install segments are ignored', () => {
  const m = names('shell', 'npm install ./local-pkg && npm run build');
  assert.equal(m.size, 0);
});

test('sudo and chained commands are handled', () => {
  const m = names('shell', 'sudo npm i -g typescript; echo done');
  assert.deepEqual([...m.keys()], ['typescript']);
});

test('import statements, require, dynamic import and side-effect imports', () => {
  const m = names('ts', [
    "import express from 'express';",
    "import { Router } from 'express';",
    "const _ = require('lodash');",
    "const ms = (await import('ms')).default;",
    "import 'dotenv/config';",
    "export * from '@scope/pkg';",
  ].join('\n'));
  assert.deepEqual([...m.keys()].sort(), ['@scope/pkg', 'dotenv', 'express', 'lodash', 'ms']);
});

test('relative, builtin and URL specifiers are skipped', () => {
  const m = names('js', [
    "import x from './utils';",
    "import y from '../lib/y';",
    "import fs from 'fs';",
    "import fs2 from 'node:fs';",
    "const z = await import('https://cdn.example.com/x.js');",
  ].join('\n'));
  assert.equal(m.size, 0);
});

test('path aliases like @/components are not npm packages', () => {
  const m = names('tsx', [
    "import { Button } from '@/components/ui/button';",
    "import { auth } from '@/lib/auth';",
  ].join('\n'));
  assert.equal(m.size, 0);
});

test('an install pin survives a matching import', () => {
  const m = collectPackages([
    block('shell', 'npm install react@18.2.0'),
    block('js', "import React from 'react';"),
  ]);
  assert.deepEqual([...m.values()], [{ name: 'react', pinned: '18.2.0', source: 'install' }]);
});

test('json blocks contribute nothing via imports alone', () => {
  const m = names('json', '{"scripts": {"dev": "vite"}}');
  assert.equal(m.size, 0);
});

test('parsePackageJsonDeps reads deps, devDeps and exact pins', () => {
  const refs = parsePackageJsonDeps(
    JSON.stringify({ dependencies: { express: '^4.17.0', dotenv: '16.0.0' }, devDependencies: { tsx: '^4.0.0' }, peerDependencies: { react: '19.0.0' } }),
  );
  assert.deepEqual(refs, [
    { name: 'express', source: 'package.json' },
    { name: 'dotenv', pinned: '16.0.0', source: 'package.json' },
    { name: 'tsx', source: 'package.json' },
    { name: 'react', pinned: '19.0.0', source: 'package.json' },
  ]);
});

test('parsePackageJsonDeps tolerates invalid JSON and bad names', () => {
  assert.deepEqual(parsePackageJsonDeps('{not json'), []);
  assert.deepEqual(parsePackageJsonDeps(JSON.stringify({ dependencies: { 'UPPER-CASE': '1.0.0' } })), []);
});

test('collectPackages reads dependencies from package.json blocks', () => {
  const m = collectPackages([block('json', JSON.stringify({ dependencies: { express: '4.17.1' } }))]);
  assert.deepEqual([...m.values()], [{ name: 'express', pinned: '4.17.1', source: 'package.json' }]);
});

test('extractImports captures default, named, aliased and namespace bindings', () => {
  const imps = extractImports([
    "import express from 'express';",
    "import { Router, json as jsonMid } from 'express';",
    "import * as path from 'path';",
    "import def, { a, b as c } from 'mod';",
    "import 'side-effect';",
  ].join('\n'));
  assert.deepEqual(imps.map((i) => i.module), ['express', 'express', 'path', 'mod', 'side-effect']);
  assert.deepEqual(imps[0]!.bindings, ['express']);
  assert.deepEqual(imps[1]!.bindings, ['Router', 'jsonMid']);
  assert.deepEqual(imps[2]!.bindings, ['path']);
  assert.deepEqual(imps[3]!.bindings, ['def', 'a', 'c']);
  assert.deepEqual(imps[4]!.bindings, []);
});

test('hasInstallCommand detects install commands and rejects other lines', () => {
  assert.equal(hasInstallCommand('npm install express'), true);
  assert.equal(hasInstallCommand('yarn add react'), true);
  assert.equal(hasInstallCommand('npm run dev'), false);
  assert.equal(hasInstallCommand('npx create-next-app my-app'), false);
});

test('a bare install command does not swallow the following lines as packages', () => {
  const m = names('shell', 'bun install\nbun run dev\nbun test');
  assert.equal(m.size, 0);
});

test('install commands on separate lines are each parsed', () => {
  const m = names('shell', 'npm install express\nnpm install -D jest');
  assert.deepEqual([...m.keys()], ['express', 'jest']);
});

test('packageImportsIn reports which resolved packages a block imports', () => {
  const code = [
    "import express from 'express';",
    "import { z } from 'zod';",
    "import fs from 'fs';",
    "import local from './helper';",
    "import ghost from 'not-a-real-pkg';",
  ].join('\n');
  assert.deepEqual(packageImportsIn(code, ['express', 'zod']), ['express', 'zod']);
  assert.deepEqual(packageImportsIn(code, ['express']), ['express']);
  assert.deepEqual(packageImportsIn('const a = 1;', ['express']), []);
});
