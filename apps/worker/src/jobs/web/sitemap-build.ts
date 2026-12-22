import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { listKeys, putObject } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import type { JobDefinition } from '../types.ts';
import {
  SITEMAP_INDEX_KEY,
  SITEMAP_PART_NAME,
  SITEMAP_PREFIX,
  sitemapIndexXml,
  writeParts,
} from './sitemap-xml.ts';
import type { SitemapEntry, SitemapKind } from './sitemap-xml.ts';

/** Rows read per keyset batch (J-sitemap.build). */
export const SITEMAP_BATCH_ROWS = 10_000;

// Below every uuid, so the first batch starts at the first row.
const BEFORE_FIRST_ID = '00000000-0000-0000-0000-000000000000';

type EntryRow = { id: string; slug: string; lastmod: string };

// The next live offices after `afterId`, in id order, each with the UTC date of its change.
async function officeBatch(db: Db, afterId: string): Promise<EntryRow[]> {
  // index: offices_pkey
  return db.execute<EntryRow>(
    sql`select o.id, o.slug, to_char(o.changed_at at time zone 'UTC', 'YYYY-MM-DD') as lastmod
        from offices o
        where o.retired_at is null and not o.placeholder and o.id > ${afterId}::uuid
        order by o.id
        limit ${SITEMAP_BATCH_ROWS}::int`,
    'objects',
  );
}

// The next listed people after `afterId`, in id order: a candidacy or a current seat, never a
// roster-only, merged or retired person. The date is the newest candidacy's, else the person's.
async function personBatch(db: Db, afterId: string): Promise<EntryRow[]> {
  // index: people_pkey; candidacies_person_election_key and officeholders_person for the subqueries
  return db.execute<EntryRow>(
    sql`select p.id, p.slug,
          to_char(coalesce((select max(c.created_at) from candidacies c where c.person_id = p.id),
                           p.created_at) at time zone 'UTC', 'YYYY-MM-DD') as lastmod
        from people p
        where p.retired_at is null and p.merged_into is null and not p.roster_only
          and (exists (select 1 from candidacies c where c.person_id = p.id)
               or exists (select 1 from officeholders h where h.person_id = p.id and h.until is null))
          and p.id > ${afterId}::uuid
        order by p.id
        limit ${SITEMAP_BATCH_ROWS}::int`,
    'objects',
  );
}

// Each batch is read and released before its entries are written, so no pool connection is held
// across a bucket call.
async function* entries(
  read: (afterId: string) => Promise<EntryRow[]>,
  loc: (slug: string) => string,
  count: { urls: number },
): AsyncIterable<SitemapEntry> {
  let afterId = BEFORE_FIRST_ID;
  for (;;) {
    const rows = await read(afterId);
    for (const row of rows) {
      count.urls += 1;
      yield { loc: loc(row.slug), lastmod: row.lastmod };
    }
    const last = rows[rows.length - 1];
    if (last === undefined || rows.length < SITEMAP_BATCH_ROWS) {
      return;
    }
    afterId = last.id;
  }
}

/**
 * J-sitemap.build: writes the office and person parts, then the index over them, then deletes the
 * parts the new index does not list. Part names follow their position and the index is written
 * after every part, so a repeat or a retry overwrites the same objects. User and post pages are
 * never listed.
 */
export const sitemapBuild: JobDefinition<'sitemap.build'> = {
  name: 'sitemap.build',
  queue: QUEUE_OPTIONS['sitemap.build'].queue,
  work: QUEUE_OPTIONS['sitemap.build'].work,
  async handle(_payload, ctx) {
    const media = ctx.storage.media;
    const publicUrl = ctx.env.PUBLIC_URL;
    const put = (key: string, body: Uint8Array, contentType: string): Promise<void> =>
      putObject(media, key, body, { contentType }, ctx.signal);
    const touch = (): Promise<void> => ctx.touch();
    const write = (
      kind: SitemapKind,
      read: (afterId: string) => Promise<EntryRow[]>,
      path: string,
      count: { urls: number },
    ): Promise<string[]> =>
      writeParts(
        kind,
        entries(read, (slug) => `${publicUrl}${path}${slug}`, count),
        put,
        touch,
      );

    const offices = { urls: 0 };
    const people = { urls: 0 };
    const officeParts = await write(
      'offices',
      (afterId) => officeBatch(ctx.db, afterId),
      '/office/',
      offices,
    );
    const personParts = await write(
      'people',
      (afterId) => personBatch(ctx.db, afterId),
      '/c/',
      people,
    );
    const written = [...officeParts, ...personParts];

    // The index last, so it never lists a part that is not there yet.
    const today = ctx.now().toISOString().slice(0, 10);
    const index = sitemapIndexXml(
      written.map((name) => ({ name, lastmod: today })),
      publicUrl,
    );
    await putObject(
      media,
      SITEMAP_INDEX_KEY,
      new TextEncoder().encode(index),
      { contentType: 'application/xml' },
      ctx.signal,
    );

    // Then the parts the new index does not list; nothing else under the folder is touched.
    const kept = new Set(written);
    const stale: string[] = [];
    for await (const object of listKeys(media, SITEMAP_PREFIX, ctx.signal)) {
      const name = object.key.slice(SITEMAP_PREFIX.length);
      if (SITEMAP_PART_NAME.test(name) && !kept.has(name)) {
        stale.push(object.key);
      }
    }
    // Through the media trash (OPS-media-trash).
    if (stale.length > 0) {
      await deleteMediaObjects(media, stale, 'cleanup', {
        now: ctx.now(),
        log: ctx.log,
        signal: ctx.signal,
      });
      await touch();
    }

    ctx.log.info('sitemap.built', {
      offices: offices.urls,
      people: people.urls,
      parts: written.length,
    });
  },
};
