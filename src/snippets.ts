import ts from 'typescript';
import type { CodeBlock } from './extract';
import { extractImports, type ImportInfo } from './packages';

export interface PreparedSnippet {
  blockIndex: number;
  path: string;
  content: string;
  addedImports: ImportInfo[];
  declaredNames: string[];
  ok: boolean;
}

const GLOBALS = new Set([
  'undefined', 'NaN', 'Infinity', 'globalThis', 'console', 'window', 'document',
  'navigator', 'location', 'history', 'fetch', 'Request', 'Response', 'Headers',
  'URL', 'URLSearchParams', 'setTimeout', 'setInterval', 'clearTimeout',
  'clearInterval', 'queueMicrotask', 'structuredClone', 'atob', 'btoa', 'crypto',
  'performance', 'localStorage', 'sessionStorage', 'alert', 'confirm', 'prompt',
  'WebSocket', 'Event', 'CustomEvent', 'AbortController', 'AbortSignal',
  'TextEncoder', 'TextDecoder', 'Buffer', 'process', 'global', 'require', 'module',
  'exports', '__dirname', '__filename', 'Promise', 'Math', 'JSON', 'Object',
  'Array', 'String', 'Number', 'Boolean', 'Date', 'RegExp', 'Error', 'TypeError',
  'RangeError', 'SyntaxError', 'Map', 'Set', 'WeakMap', 'WeakSet', 'Symbol',
  'BigInt', 'Intl', 'ArrayBuffer', 'Uint8Array', 'Uint16Array', 'Uint32Array',
  'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array',
  'DataView', 'eval', 'isFinite', 'isNaN', 'parseFloat', 'parseInt',
  'decodeURI', 'decodeURIComponent', 'encodeURI', 'encodeURIComponent',
]);

const SCRIPT_KIND: Record<string, ts.ScriptKind> = {
  js: ts.ScriptKind.JS,
  jsx: ts.ScriptKind.JSX,
  ts: ts.ScriptKind.TS,
  tsx: ts.ScriptKind.TSX,
};

const ALT_EXT: Record<string, string> = { ts: 'tsx', js: 'jsx', tsx: 'ts', jsx: 'js' };

export function parsesClean(code: string, ext: string): boolean {
  const sf = ts.createSourceFile(`s.${ext}`, code, ts.ScriptTarget.ES2020, true, SCRIPT_KIND[ext] ?? ts.ScriptKind.TS);
  const diags = (sf as unknown as { parseDiagnostics?: unknown[] }).parseDiagnostics;
  return diags ? diags.length === 0 : true;
}

export function hasTopLevelReturn(code: string, ext: string): boolean {
  const sf = ts.createSourceFile('s.' + ext, code, ts.ScriptTarget.ES2020, true, SCRIPT_KIND[ext] ?? ts.ScriptKind.TS);
  let found = false;
  const visit = (node: ts.Node) => {
    if (found) return;
    if (ts.isFunctionLike(node) || ts.isClassLike(node)) return;
    if (ts.isReturnStatement(node)) {
      found = true;
      return;
    }
    node.forEachChild(visit);
  };
  sf.forEachChild(visit);
  return found;
}

export function alternateExt(ext: string): string {
  return ALT_EXT[ext] ?? ext;
}

export function extOfLang(lang: string): string {
  return lang === 'jsx' || lang === 'tsx' ? 'tsx' : 'ts';
}

export function detectExt(content: string, declaredExt: string): { ext: string; clean: boolean } {
  if (parsesClean(content, declaredExt)) return { ext: declaredExt, clean: true };
  const alt = alternateExt(declaredExt);
  if (parsesClean(content, alt)) return { ext: alt, clean: true };
  return { ext: declaredExt, clean: false };
}

function liftImports(code: string): { imports: string[]; rest: string } {
  const imports: string[] = [];
  let rest = code;
  for (const imp of extractImports(code)) {
    if (imp.bindings.length === 0) continue;
    imports.push(imp.statement);
    rest = rest.replace(imp.statement, '');
  }
  return { imports, rest: rest.trim() };
}

interface NameScan {
  free: Set<string>;
  bound: Set<string>;
}

function collectNames(code: string, ext: string): NameScan {
  const sf = ts.createSourceFile('s.' + ext, code, ts.ScriptTarget.ES2020, true, SCRIPT_KIND[ext] ?? ts.ScriptKind.TS);
  const free = new Set<string>();
  const bound = new Set<string>();

  const visit = (node: ts.Node) => {
    if (ts.isIdentifier(node)) {
      const p = node.parent!;
      const declared =
        (ts.isVariableDeclaration(p) || ts.isParameter(p) || ts.isFunctionDeclaration(p) ||
          ts.isClassDeclaration(p) || ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) ||
          ts.isEnumDeclaration(p) || ts.isTypeParameterDeclaration(p) || ts.isImportSpecifier(p) ||
          ts.isImportClause(p) || ts.isNamespaceImport(p) || ts.isExportSpecifier(p) || ts.isBindingElement(p)) &&
        p.name === node;
      const propertyName =
        (ts.isPropertyAccessExpression(p) && p.name === node) ||
        (ts.isQualifiedName(p) && p.right === node) ||
        ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isMethodDeclaration(p) ||
          ts.isMethodSignature(p) || ts.isPropertyDeclaration(p) || ts.isEnumMember(p) || ts.isJsxAttribute(p)) &&
          p.name === node && !ts.isShorthandPropertyAssignment(p)) ||
        ((ts.isLabeledStatement(p) || ts.isBreakStatement(p) || ts.isContinueStatement(p)) && p.label === node);
      if (declared) bound.add(node.text);
      else if (!propertyName) free.add(node.text);
    }
    node.forEachChild(visit);
  };
  visit(sf);

  for (const b of bound) free.delete(b);
  return { free, bound };
}

export const anyDecl = (name: string) => `declare const ${name}: any;\ntype ${name} = any;`;

export function prepareSnippet(block: CodeBlock, earlierImports: ImportInfo[]): PreparedSnippet {
  const base = `snippets/snippet-${block.index + 1}`;
  const fail: PreparedSnippet = { blockIndex: block.index, path: `${base}.${extOfLang(block.lang)}`, content: '', addedImports: [], declaredNames: [], ok: false };

  const declaredExt = extOfLang(block.lang);
  const lifted = liftImports(block.code);
  const candidates: Array<(body: string) => string> = [
    (body) => [...lifted.imports, body].join('\n'),
    (body) => [...lifted.imports, `async function snippet() {\n${body}\n}`].join('\n'),
    (body) => [...lifted.imports, `export default (\n<>\n${body}\n</>\n);`].join('\n'),
  ];
  let chosen: { ext: string; code: string } | null = null;
  for (const ext of new Set([declaredExt, alternateExt(declaredExt)])) {
    for (const build of candidates) {
      const candidate = build(lifted.rest);
      if (parsesClean(candidate, ext) && !hasTopLevelReturn(candidate, ext)) {
        chosen = { ext, code: candidate };
        break;
      }
    }
    if (chosen) break;
  }
  if (!chosen) return fail;

  const { free, bound } = collectNames(chosen.code, chosen.ext);

  const addedImports: ImportInfo[] = [];
  const injected = new Set<string>();
  for (const imp of earlierImports) {
    for (const b of imp.bindings) {
      if (free.has(b) && !bound.has(b) && !injected.has(b) && !GLOBALS.has(b)) {
        addedImports.push(imp);
        injected.add(b);
        break;
      }
    }
  }
  for (const b of injected) free.delete(b);

  const declaredNames = [...free].filter((n) => !GLOBALS.has(n) && /^[A-Za-z_$][\w$]*$/.test(n)).sort();
  const header = addedImports.map((i) => i.statement).join('\n');
  const decls = declaredNames.map(anyDecl).join('\n');
  const content = [header, chosen.code, decls].filter(Boolean).join('\n') + '\n';

  if (!parsesClean(content, chosen.ext)) return fail;
  return { blockIndex: block.index, path: `${base}.${chosen.ext}`, content, addedImports, declaredNames, ok: true };
}

export function unknownNamesFromErrors(output: string, alreadyDeclared: Set<string>): string[] {
  const names = new Set<string>();
  for (const m of output.matchAll(/Cannot find name '([^']+)'/g)) {
    const n = m[1]!;
    if (!alreadyDeclared.has(n) && !GLOBALS.has(n) && /^[A-Za-z_$][\w$]*$/.test(n)) names.add(n);
  }
  return [...names];
}
