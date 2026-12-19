import { AppError } from './errors';
import { fetchJson } from './http';

export interface RegistryDoc {
  versions: Record<string, unknown>;
  time: Record<string, string>;
  'dist-tags'?: Record<string, string>;
}

export async function fetchRegistryDoc(name: string, timeoutMs = 15000): Promise<RegistryDoc> {
  try {
    return await fetchJson<RegistryDoc>(`https://registry.npmjs.org/${encodeURIComponent(name)}`, timeoutMs);
  } catch (e) {
    if (e instanceof AppError && e.code === 'not-found') {
      throw new AppError('unknown-package', `Unknown npm package: ${name}`);
    }
    throw e;
  }
}

export function isStable(v: string): boolean {
  return /^\d+\.\d+\.\d+$/.test(v);
}

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export function latestStable(doc: RegistryDoc): string | null {
  let best: string | null = null;
  for (const v of Object.keys(doc.versions)) {
    if (!isStable(v)) continue;
    if (!best || compareVersions(v, best) > 0) best = v;
  }
  return best;
}

export function earliestStable(doc: RegistryDoc): string | null {
  let best: string | null = null;
  for (const v of Object.keys(doc.versions)) {
    if (!isStable(v)) continue;
    if (!best || compareVersions(v, best) < 0) best = v;
  }
  return best;
}

export function newestStableOnOrBefore(doc: RegistryDoc, isoDate: string): string | null {
  const cutoff = Date.parse(isoDate);
  if (Number.isNaN(cutoff)) return null;
  let best: string | null = null;
  for (const [v, t] of Object.entries(doc.time)) {
    if (v === 'created' || v === 'modified') continue;
    if (!isStable(v) || !doc.versions[v]) continue;
    const ts = Date.parse(t);
    if (Number.isNaN(ts) || ts > cutoff) continue;
    if (!best || compareVersions(v, best) > 0) best = v;
  }
  return best;
}
