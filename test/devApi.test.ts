import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDevUrl } from '../src/devApi';
import { AppError } from '../src/errors';

test('parseDevUrl accepts usernames and slugs with underscores', () => {
  assert.deepEqual(parseDevUrl('https://dev.to/ajones_codes/create-an-entire-backend-without-writing-a-single-sql-query-intro-to-postgres-and-prisma-for-frontend-developers-1ffl'), {
    username: 'ajones_codes',
    slug: 'create-an-entire-backend-without-writing-a-single-sql-query-intro-to-postgres-and-prisma-for-frontend-developers-1ffl',
  });
  assert.deepEqual(parseDevUrl('https://dev.to/sholajegede/add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md'), {
    username: 'sholajegede',
    slug: 'add-billing-to-your-saas-in-under-10-minutes-with-kinde-20md',
  });
});

test('parseDevUrl rejects non-dev hosts and incomplete paths', () => {
  assert.throws(() => parseDevUrl('https://medium.com/user/post'), AppError);
  assert.throws(() => parseDevUrl('https://dev.to/onlyuser'), AppError);
  assert.throws(() => parseDevUrl('not a url'), AppError);
});
