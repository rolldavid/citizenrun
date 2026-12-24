import { PostViewPageSchema } from '@citizenrun/shared';
import { expect } from '@playwright/test';
import type { APIRequestContext } from '@playwright/test';

import { pathOf } from './api.ts';
import { readSeedFacts } from './seed-facts.ts';

const POSTER = 'seed_user_02';

/** The newest live post of seed account 02: the seed fact, else read from E-USR-02. */
export async function postOfSeed02(request: APIRequestContext): Promise<string> {
  const fact = readSeedFacts().postOfSeed02;
  if (fact !== undefined) {
    return fact;
  }
  const answer = await request.get(pathOf('listUserPosts', POSTER), {
    headers: { 'X-OS-Client': 'web' },
  });
  expect(answer.status(), 'E-USR-02 lists the posts').toBe(200);
  const newest = PostViewPageSchema.parse(await answer.json()).items.find(
    (entry) => entry.status === 'live',
  );
  if (newest === undefined) {
    throw new Error(`${POSTER} has no live post`);
  }
  return newest.id;
}
