import type { Db } from '@citizenrun/db';
import { sql } from 'drizzle-orm';
import { listKeys, putObject } from '../../lib/bucket-ops.ts';
import { deleteMediaObjects } from '../../lib/media-delete.ts';
import { QUEUE_OPTIONS } from '../../queue-options.ts';
import { recordSitemapPaths } from '../sitemap/record-paths.ts';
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

/** The landing and the page it leads to. No date is known for them: their words change with the app. */
const PAGE_PATHS = ['/', '/explore'] as const;

function pageEntries(publicUrl: string): SitemapEntry[] {
  return PAGE_PATHS.map((path) => ({ loc: `${publicUrl}${path}`, lastmod: null }));
}

type RecordDates = { money: string | null; records: string | null };

// The UTC date of the newest loaded bundle of each kind; null for a kind never loaded. These loads
// keep no list of the rows they changed, so a page takes the date of its kind's newest load.
async function recordDates(db: Db): Promise<RecordDates> {
  // index: data_bundles_loaded
  const rows = await db.execute<{ kind: 'money' | 'records'; lastmod: string | null }>(
    sql`select b.kind, to_char(max(b.loaded_at) at time zone 'UTC', 'YYYY-MM-DD') as lastmod
        from data_bundles b
        where b.kind in ('money', 'records') and b.status = 'loaded'
        group by b.kind`,
    'objects',
  );
  const of = (kind: 'money' | 'records'): string | null =>
    rows.find((row) => row.kind === kind)?.lastmod ?? null;
  return { money: of('money'), records: of('records') };
}

/** The date of a record page: its own kind's load, and the later of the two for a method page. */
function recordLastmod(path: string, { money, records }: RecordDates): string | null {
  if (path.startsWith('/committees/') || path.endsWith('/funding')) {
    return money;
  }
  if (path.startsWith('/c/') || path.startsWith('/measures/')) {
    return records;
  }
  // The dates are YYYY-MM-DD, so the later one sorts last.
  return (
    [money, records]
      .filter((date) => date !== null)
      .sort()
      .at(-1) ?? null
  );
}

// The record pages that show (D-949): the paths come from the sitemap's one reader of them.
async function* recordEntries(
  db: Db,
  now: Date,
  publicUrl: string,
  count: { urls: number },
): AsyncIterable<SitemapEntry> {
  const dates = await recordDates(db);
  for await (const path of recordSitemapPaths(db, now)) {
    count.urls += 1;
    yield { loc: `${publicUrl}${path}`, lastmod: recordLastmod(path, dates) };
  }
}

/**
 * J-sitemap.build: writes the page, office, person and record parts, then the index over them, then
 * deletes the parts the new index does not list. Part names follow their position and the index is written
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

    const pageParts = await writeParts('pages', pageEntries(publicUrl), put, touch);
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
    const records = { urls: 0 };
    const recordParts = await writeParts(
      'records',
      recordEntries(ctx.db, ctx.now(), publicUrl, records),
      put,
      touch,
    );
    const written = [...pageParts, ...officeParts, ...personParts, ...recordParts];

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
      records: records.urls,
      parts: written.length,
    });
  },
};
