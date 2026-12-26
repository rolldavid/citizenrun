import { postWords } from '@citizenrun/shared/slide';
import { and, asc, eq, isNotNull } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { postMedia } from '../schema/social.ts';

// Everything a post says: its caption and the words of its slides (D-1084). Every screening job
// and every decision reads this, never the caption alone. The words are never logged.

/** The designs of a post's slides, in the post's order. */
export async function slidesOf(db: Db | Tx, postId: string): Promise<unknown[]> {
  // index: post_media_position_key
  const rows = await db
    .select({ slide: postMedia.slide })
    .from(postMedia)
    .where(and(eq(postMedia.postId, postId), isNotNull(postMedia.slide)))
    .orderBy(asc(postMedia.position));
  return rows.map((row) => row.slide);
}

/** The caption and then each slide's words, joined by line breaks; null when the post says nothing. */
export async function wordsOfPost(
  db: Db | Tx,
  post: { id: string; caption: string | null },
): Promise<string | null> {
  return postWords(post.caption, await slidesOf(db, post.id));
}
