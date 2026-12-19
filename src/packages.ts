import type { CodeBlock } from './extract';

export interface PkgRef {
  name: string;
  pinned?: string;
  source: 'install' | 'import' | 'package.json';
}

export interface ImportInfo {
  module: string;
  statement: string;
  bindings: string[];
}

const INSTALL_CMD_RE = /^\s*(?:sudo\s+)?(?:npm|pnpm|yarn|bun)\s+(?:install|i|add)(?:\s+(.+))?$/;
const TOKEN_RE = /^(@[\w.-]+\/[\w.-]+|[\w.-]+)(?:@(.+))?$/;
const EXACT_VERSION_RE = /^\d+\.\d+\.\d+$/;
const NPM_NAME_RE = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;

const IMPORT_RE = /^[ \t]*import\s+(?:type\s+)?([\s\S]*?)\s*from\s*['"]([^'"\n]+)['"]\s*;?/gm;
const SIDE_EFFECT_IMPORT_RE = /^[ \t]*import\s*['"]([^'"\n]+)['"]\s*;?/gm;

const BUILTINS = new Set([
  'assert', 'buffer', 'child_process', 'cluster', 'console', 'constants', 'crypto',
  'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs', 'http', 'http2',
  'https', 'inspector', 'module', 'net', 'os', 'path', 'perf_hooks', 'process',
  'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder', 'sys',
  'timers', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm', 'wasi',
  'worker_threads', 'zlib',
]);

export function hasInstallCommand(code: string): boolean {
  return code.split('\n').some((line) => INSTALL_CMD_RE.test(line.split(/&&|;/)[0] ?? line));
}

export function extractImports(code: string): ImportInfo[] {
  const out: ImportInfo[] = [];
  for (const m of code.matchAll(IMPORT_RE)) {
    const clause = (m[1] ?? '').trim();
    const module = m[2]!;
    const bindings: string[] = [];
    let named = '';
    if (clause.startsWith('{')) {
      named = clause;
    } else if (clause.includes(',')) {
      const comma = clause.indexOf(',');
      const first = clause.slice(0, comma).trim();
      if (first && !first.startsWith('*')) bindings.push(first);
      named = clause.slice(comma + 1).trim();
    } else if (clause.startsWith('*')) {
      const as = /\bas\s+([\w$]+)$/.exec(clause);
      if (as) bindings.push(as[1]!);
    } else if (clause) {
      bindings.push(clause);
    }
    if (named.startsWith('{')) {
      for (let part of named.slice(1, named.lastIndexOf('}')).split(',')) {
        part = part.trim().replace(/^type\s+/, '');
        if (!part) continue;
        const as = /\bas\s+([\w$]+)$/.exec(part);
        bindings.push(as ? as[1]! : part.split(/\s+/)[0]!);
      }
    }
    out.push({ module, statement: m[0].trim(), bindings });
  }
  for (const m of code.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    out.push({ module: m[1]!, statement: m[0].trim(), bindings: [] });
  }
  return out;
}

export function packageImportsIn(code: string, pkgNames: string[]): string[] {
  const used: string[] = [];
  for (const imp of extractImports(code)) {
    const pkg = moduleToPackage(imp.module);
    if (pkg && pkgNames.includes(pkg) && imp.bindings.length > 0 && !used.includes(pkg)) used.push(pkg);
  }
  return used;
}

export function parsePackageJsonDeps(code: string): PkgRef[] {
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(code) as Record<string, unknown>;
  } catch {
    return [];
  }
  const out: PkgRef[] = [];
  for (const section of ['dependencies', 'devDependencies', 'peerDependencies']) {
    const deps = json[section];
    if (deps === null || typeof deps !== 'object' || Array.isArray(deps)) continue;
    for (const [name, range] of Object.entries(deps as Record<string, unknown>)) {
      if (typeof range !== 'string' || !NPM_NAME_RE.test(name)) continue;
      if (EXACT_VERSION_RE.test(range.trim())) out.push({ name, pinned: range.trim(), source: "package.json" });
      else out.push({ name, source: "package.json" });
    }
  }
  return out;
}

export function moduleToPackage(spec: string): string | null {
  if (spec.startsWith('.') || spec.startsWith('/') || spec.startsWith('#')) return null;
  if (spec.startsWith('node:') || spec.includes('://')) return null;
  const parts = spec.split('/');
  let name: string;
  if (spec.startsWith('@')) {
    name = `${parts[0]}/${parts[1] ?? ''}`;
  } else {
    name = parts[0]!;
    if (BUILTINS.has(name)) return null;
  }
  return NPM_NAME_RE.test(name) ? name : null;
}

function addInstallRefs(code: string, map: Map<string, PkgRef>): void {
  for (const rawLine of code.split('\n')) {
    for (const segment of rawLine.split(/&&|;/)) {
      const m = INSTALL_CMD_RE.exec(segment.trim());
      if (!m?.[1]) continue;
      for (const token of m[1].split(/\s+/)) {
        if (!token || token.startsWith('-') || token.startsWith('.') || token.startsWith('/')) continue;
        const t = TOKEN_RE.exec(token);
        if (!t) continue;
        const name = t[1]!;
        if (!NPM_NAME_RE.test(name)) continue;
        const ver = t[2];
        const pinned = ver && EXACT_VERSION_RE.test(ver) ? ver : undefined;
        const existing = map.get(name);
        if (pinned) map.set(name, { name, pinned, source: "install" });
        else if (existing?.pinned) map.set(name, { name, pinned: existing.pinned, source: "install" });
        else map.set(name, { name, source: "install" });
      }
    }
  }
}

function addImportRefs(code: string, map: Map<string, PkgRef>): void {
  const specs: string[] = [];
  const patterns = [
    /\bfrom\s*['"]([^'"\n]+)['"]/g,
    /require\(\s*['"]([^'"\n]+)['"]\s*\)/g,
    /import\(\s*['"]([^'"\n]+)['"]\s*\)/g,
  ];
  for (const re of patterns) {
    for (const m of code.matchAll(re)) specs.push(m[1]!);
  }
  for (const m of code.matchAll(/^[ \t]*import\s*['"]([^'"\n]+)['"]/gm)) specs.push(m[1]!);
  for (const spec of specs) {
    const name = moduleToPackage(spec);
    if (name && !map.has(name)) map.set(name, { name, source: "import" });
  }
}

export function collectPackages(blocks: CodeBlock[]): Map<string, PkgRef> {
  const map = new Map<string, PkgRef>();
  for (const b of blocks) {
    if (b.lang === 'shell') addInstallRefs(b.code, map);
    else if (b.lang === 'json') {
      for (const ref of parsePackageJsonDeps(b.code)) {
        const existing = map.get(ref.name);
        if (ref.pinned) map.set(ref.name, ref);
        else if (!existing) map.set(ref.name, ref);
      }
    } else addImportRefs(b.code, map);
  }
  return map;
}
