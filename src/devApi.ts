import { AppError } from './errors';
import { fetchJson } from './http';

export interface DevArticle {
  id: number;
  title: string;
  slug: string;
  published_at: string;
  body_markdown?: string;
  url: string;
  positive_reactions_count?: number;
  user?: { username: string };
}

export interface ArticleInfo {
  id: number;
  title: string;
  slug: string;
  username: string;
  publishedAt: string;
  bodyMarkdown: string;
}

export function parseDevUrl(input: string): { username: string; slug: string } {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new AppError('bad-url', `Not a valid URL: ${input}`);
  }
  if (url.hostname !== 'dev.to') {
    throw new AppError('bad-url', `Expected a dev.to article URL, got host "${url.hostname}"`);
  }
  const parts = url.pathname.split('/').filter(Boolean);
  if (parts.length < 2) {
    throw new AppError('bad-url', `URL path must look like /<username>/<article-slug>: ${input}`);
  }
  const username = parts[0]!;
  const slug = parts[1]!;
  if (!/^[A-Za-z0-9_-]+$/.test(username) || !/^[a-z0-9_-]+$/.test(slug)) {
    throw new AppError('bad-url', `URL path must look like /<username>/<article-slug>: ${input}`);
  }
  return { username, slug };
}

export async function listArticles(username: string): Promise<DevArticle[]> {
  const out: DevArticle[] = [];
  for (let page = 1; page <= 10; page++) {
    const batch = await fetchJson<DevArticle[]>(
      `https://dev.to/api/articles?username=${encodeURIComponent(username)}&per_page=100&page=${page}`,
      30000,
    );
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

export async function fetchArticle(input: string): Promise<ArticleInfo> {
  const { username, slug } = parseDevUrl(input);
  const list = await listArticles(username);
  const hit = list.find((a) => a.slug === slug);
  if (!hit) {
    throw new AppError('article-not-found', `No published dev.to article "${slug}" by ${username}`);
  }
  const full = await fetchJson<DevArticle>(`https://dev.to/api/articles/${hit.id}`, 30000);
  if (!full.body_markdown) {
    throw new AppError('article-not-found', `Article "${slug}" has no body_markdown`);
  }
  return {
    id: full.id,
    title: full.title,
    slug: full.slug,
    username,
    publishedAt: full.published_at,
    bodyMarkdown: full.body_markdown,
  };
}

export async function listArticlesByTag(tag: string, maxPages = 3): Promise<DevArticle[]> {
  const out: DevArticle[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const batch = await fetchJson<DevArticle[]>(
      `https://dev.to/api/articles?tag=${encodeURIComponent(tag)}&per_page=100&page=${page}`,
      30000,
    );
    out.push(...batch);
    if (batch.length < 100) break;
  }
  return out;
}

export async function fetchArticleBody(id: number): Promise<DevArticle> {
  return fetchJson<DevArticle>(`https://dev.to/api/articles/${id}`, 30000);
}
