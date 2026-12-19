import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldCheck,
  pendingArticles,
  summarize,
  urlsFromText,
  statePathFor,
  summaryPathFor,
  type BatchArticle,
  type BatchRow,
  type BatchState,
} from '../src/batch';

function art(slug: string, bodyMarkdown: string): BatchArticle {
  return { id: 1, slug, url: `https://dev.to/u/${slug}`, title: slug, publishedAt: '2026-01-01T00:00:00Z', bodyMarkdown };
}

function row(slug: string, verdict: BatchRow['verdict'], hasArticleErrors = false): BatchRow {
  return { slug, title: slug, url: '', date: '2026-01-01', verdict, hasArticleErrors, coverage: '1/1', culprit: null, seconds: 1, error: null };
}

test('shouldCheck accepts JS/TS code or an install command', () => {
  assert.equal(shouldCheck(art('a', '```ts\nconst a = 1;\n```')), true);
  assert.equal(shouldCheck(art('b', '```bash\nnpm install express\n```')), true);
  assert.equal(shouldCheck(art('c', '```bash\nls -la\n```')), false);
  assert.equal(shouldCheck(art('d', 'plain prose only')), false);
});

test('pendingArticles skips completed slugs so a run can resume', () => {
  const state: BatchState = {
    key: 'u',
    selected: [art('a', ''), art('b', ''), art('c', '')],
    completed: { b: row('b', 'no-break-found') },
  };
  assert.deepEqual(pendingArticles(state).map((a) => a.slug), ['a', 'c']);
});

test('summarize counts verdicts, article errors and total seconds', () => {
  const state: BatchState = {
    key: 'u',
    selected: [art('a', ''), art('b', ''), art('c', '')],
    completed: {
      a: row('a', 'broken-by-updates', true),
      b: row('b', 'no-break-found'),
      c: row('c', 'article-error', true),
    },
  };
  const s = summarize('u', state);
  assert.equal(s.totals.completed, 3);
  assert.equal(s.totals.brokenByUpdates, 1);
  assert.equal(s.totals.withArticleErrors, 2);
  assert.deepEqual(s.totals.verdicts, { 'broken-by-updates': 1, 'no-break-found': 1, 'article-error': 1 });
  assert.equal(s.articles.length, 3);
});

test('urlsFromText reads one URL per line, skipping blanks and comments', () => {
  const text = [
    '# a comment',
    'https://dev.to/user/article-one',
    '',
    '   https://dev.to/user/article-two   ',
    'not a url',
  ].join('\n');
  assert.deepEqual(urlsFromText(text), [
    'https://dev.to/user/article-one',
    'https://dev.to/user/article-two',
    'not a url',
  ]);
});

test('user and urls batches use separate state and summary files', () => {
  assert.match(statePathFor('user', 'sholajegede'), /batch-sholajegede\.state\.json$/);
  assert.match(statePathFor('urls', 'older-tutorials'), /batch-urls-older-tutorials\.state\.json$/);
  assert.match(summaryPathFor('user', 'sholajegede'), /summary\.json$/);
  assert.match(summaryPathFor('urls', 'older-tutorials'), /summary-older-tutorials\.json$/);
});
