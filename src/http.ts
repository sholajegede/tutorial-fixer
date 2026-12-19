import { AppError } from './errors';

const MAX_RETRIES = 4;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchJson<T>(url: string, timeoutMs: number): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { accept: 'application/json' },
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new AppError('timeout', `Request failed or timed out after ${timeoutMs}ms: ${url} (${msg})`);
    }
    if (res.status === 429 || res.status === 503) {
      if (attempt < MAX_RETRIES) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 2000 * 2 ** attempt;
        await sleep(Math.min(waitMs, 60_000));
        continue;
      }
      throw new AppError('http-error', `HTTP ${res.status} (rate limited) from ${url}`);
    }
    if (res.status === 404) throw new AppError('not-found', `Not found: ${url}`);
    if (!res.ok) throw new AppError('http-error', `HTTP ${res.status} from ${url}`);
    return (await res.json()) as T;
  }
}
