import type { DtsFile } from './typeContext';

export interface RankedName {
  name: string;
  distance: number;
  deprecated: boolean;
}

export function lev(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  const prev = new Array<number>(n + 1);
  const cur = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j]!;
  }
  return prev[n]!;
}

export interface PkgNames {
  /** name -> deprecated, for names the package exports. */
  exports: Map<string, boolean>;
  /** name -> deprecated, for member/method names declared in the package's types. */
  members: Map<string, boolean>;
}

// Collect exported names and type members from a package's .d.ts files,
// noting @deprecated from the JSDoc just above a declaration.
export function collectPkgNames(files: DtsFile[]): PkgNames {
  const exports = new Map<string, boolean>();
  const members = new Map<string, boolean>();
  const put = (map: Map<string, boolean>, name: string, dep: boolean) => {
    map.set(name, dep || map.get(name) === true);
  };
  for (const f of files) {
    const lines = f.content.split('\n');
    lines.forEach((line, i) => {
      let dep = false;
      for (let j = i - 1; j >= 0 && i - j <= 8; j--) {
        const t = lines[j]!.trim();
        if (t.startsWith('*') || t.startsWith('/**') || t.startsWith('*/') || t.startsWith('//') || t.startsWith('/*')) {
          if (t.includes('@deprecated')) dep = true;
          continue;
        }
        break;
      }
      let m: RegExpExecArray | null;
      if ((m = /export\s+(?:declare\s+)?(?:const|let|var|function|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/.exec(line))) {
        put(exports, m[1]!, dep);
      }
      if ((m = /export\s*\{([^}]*)\}/.exec(line))) {
        for (const part of m[1]!.split(',')) {
          const as = /\bas\s+([A-Za-z_$][\w$]*)\s*$/.exec(part.trim());
          const n = as ? as[1]! : part.trim().split(/\s+/)[0] ?? '';
          if (/^[A-Za-z_$][\w$]*$/.test(n)) put(exports, n, dep);
        }
      }
      if ((m = /^\s{2,}([A-Za-z_$][\w$]*)\??\s*[:(]/.exec(line)) && m[1] !== 'constructor') {
        put(members, m[1]!, dep);
      }
    });
  }
  return { exports, members };
}

export function rankClosest(missing: string, names: Map<string, boolean>, limit = 12): RankedName[] {
  const out: RankedName[] = [];
  for (const [name, deprecated] of names) {
    if (name === missing) continue;
    out.push({ name, distance: lev(missing.toLowerCase(), name.toLowerCase()), deprecated });
  }
  out.sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name));
  return out.slice(0, limit);
}

export function missingNamesFromErrors(errors: string[]): Array<{ name: string; kind: 'export' | 'property' }> {
  const out: Array<{ name: string; kind: 'export' | 'property' }> = [];
  for (const e of errors) {
    let m: RegExpExecArray | null;
    if ((m = /has no exported member '([^']+)'/.exec(e))) out.push({ name: m[1]!, kind: 'export' });
    else if ((m = /Property '([^']+)' does not exist on type/.exec(e))) out.push({ name: m[1]!, kind: 'property' });
  }
  return out;
}

// A repair must not choose a deprecated name when a non-deprecated name is at
// least as close to the missing one. Only names the fix newly introduces count.
export function deprecatedChoiceViolation(originalCode: string, fixedCode: string, ranked: RankedName[]): string | null {
  const word = (n: string) => new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
  const introduced = ranked.filter((r) => word(r.name).test(fixedCode) && !word(r.name).test(originalCode));
  for (const chosen of introduced.filter((r) => r.deprecated)) {
    const better = ranked.find((r) => !r.deprecated && r.distance <= chosen.distance);
    if (better) {
      return `the fix uses deprecated "${chosen.name}" while the non-deprecated "${better.name}" is at least as close`;
    }
  }
  return null;
}
