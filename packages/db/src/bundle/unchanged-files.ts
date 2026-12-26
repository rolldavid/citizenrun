import { LOADER_SCHEMA_REVISION, localDateTimeIn } from '@citizenrun/shared';
import type { BundleFileName, BundleManifest } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { HOLD_TODAY_ZONE } from './holds.ts';
import { BundleStatsSchema } from './stats.ts';

// D-1135: a file whose checksum equals that of the edition that is live is not staged and counts as
// absent. The same file gives the same table only while nothing else a load reads has moved, so
// chooseUnchangedFiles leaves a file out only where that is certain, and reads everything otherwise.

/**
 * The files of the calendar. Their rows are written, retired and judged by each other's, so they are
 * left out together or not at all. Forms are here because a declaration's notice compares a form with
 * the office it is for.
 */
export const CALENDAR_FILES = [
  'jurisdictions',
  'districts',
  'district_registrations',
  'district_fallbacks',
  'offices',
  'office_powers',
  'office_pay_years',
  'elections',
  'filing_tracks',
  'forms',
] as const satisfies readonly BundleFileName[];

/** Files left out by themselves once the calendar is: no other file is judged by their rows. */
const LONE_FILES = ['finance_report_deadlines'] as const satisfies readonly BundleFileName[];

/**
 * Files left out once the calendar is, in an edition without contact points: a contact point is
 * refused when its quote names a candidate of these, so with contact points they are read.
 */
const CANDIDATE_FILES = [
  'results',
  'elector_contests',
] as const satisfies readonly BundleFileName[];

// Every other file is always read. Filings: the match also notes that a filing was seen again.
// People, aliases, holders and committees: a revert can leave a person live that no file has, and
// merges move holders. Contact points and campaign links: what they come to depends on other rows.
// Parties and the name, phrase and synonym lists are small.

export type UnchangedFiles = {
  readonly names: ReadonlySet<BundleFileName>;
  /** The state the live edition was loaded in (loaderState); null when nothing is left out. */
  readonly state: string | null;
};

/** Nothing left out: every file is read. */
export const READ_EVERY_FILE: UnchangedFiles = { names: new Set(), state: null };

/**
 * What a load reads beside the bundle, as one value: the loader's revision, the takedowns, the
 * overrides, the merges and splits of people, and the reverts, which do not restore every table. Two
 * equal values mean that the same file still gives the same rows. A hash alone: it holds no value.
 */
export async function loaderState(db: Db | Tx): Promise<string> {
  // index: none; suppressions and bundles are few, people and offices are read whole once a load
  const [row] = await db.execute<{ hash: string }>(
    sql`select md5(concat_ws('#',
          (select string_agg(concat_ws('|', x.target_table, x.target_key, x.field,
                                       (p.claimed_by is not null)::text), ','
                             order by x.target_table, x.target_key, x.field)
             from suppressions x
             left join people p on x.target_table = 'people' and p.source_key = x.target_key),
          'people',
          (select string_agg(md5(concat_ws('|', p.id::text, p.merged_into::text, p.overrides::text)), ','
                             order by p.id)
             from people p
            where p.overrides <> '{}'::jsonb or p.merged_into is not null
               or p.origin ->> 'created_by' = 'admin'),
          'offices',
          (select string_agg(md5(concat_ws('|', o.id::text, o.overrides::text)), ',' order by o.id)
             from offices o where o.overrides <> '{}'::jsonb),
          'reverted',
          (select string_agg(b.id::text, ',' order by b.id)
             from data_bundles b where b.status = 'reverted' and b.kind in ('full', 'filings'))
        )) as hash`,
    'objects',
  );
  return `${String(LOADER_SCHEMA_REVISION)}:${row?.hash ?? ''}`;
}

/** The checksum of every file a manifest lists, by name: what the next load compares. */
export function checksumsOf(manifest: BundleManifest): Record<string, string> {
  return Object.fromEntries(manifest.files.map((file) => [file.name, file.sha256.toLowerCase()]));
}

const dayOf = (at: Date): string => localDateTimeIn(HOLD_TODAY_ZONE, at).date;

/**
 * The files of a full manifest this load leaves out. The live edition is the full bundle whose rows
 * were put in place last, so after a revert it is the one before; when that one is held, rejected,
 * loading again or this very bundle, every file is read. Every file is read too on the first load of
 * a day, because the end of a government and a near deadline are of a day, and when the map shapes or
 * the state a load reads (loaderState) are not those of the live edition.
 */
export async function chooseUnchangedFiles(
  db: Db,
  manifest: BundleManifest,
  input: { readonly bundleId: string; readonly now: Date },
): Promise<UnchangedFiles> {
  // index: data_bundles_loaded
  const [live] = await db.execute<{ id: string; status: string; at: number; stats: unknown }>(
    sql`select id, status, (extract(epoch from loaded_at) * 1000)::float8 as at, stats
        from data_bundles
        where kind = 'full' and loaded_at is not null
        order by loaded_at desc, id desc
        limit 1`,
    'objects',
  );
  if (live?.status !== 'loaded' || live.id === input.bundleId) {
    return READ_EVERY_FILE;
  }
  const stats = BundleStatsSchema.safeParse(live.stats).data;
  const before = stats?.source_files;
  if (
    before === undefined ||
    stats?.source_state === undefined ||
    stats.geometry_version !== manifest.geometry_version ||
    dayOf(new Date(live.at)) !== dayOf(input.now)
  ) {
    return READ_EVERY_FILE;
  }
  const now = checksumsOf(manifest);
  const same = (name: BundleFileName): boolean => before[name] === now[name];
  if (now.offices === undefined || !CALENDAR_FILES.every(same)) {
    return READ_EVERY_FILE;
  }
  if ((await loaderState(db)) !== stats.source_state) {
    return READ_EVERY_FILE;
  }
  const candidates: BundleFileName[] = [
    ...CALENDAR_FILES,
    ...LONE_FILES,
    ...(now.contact_points === undefined ? CANDIDATE_FILES : []),
  ];
  return {
    names: new Set(candidates.filter((name) => now[name] !== undefined && same(name))),
    state: stats.source_state,
  };
}

/** The manifest as the load reads it: without the files left out. */
export function withoutFiles(
  manifest: BundleManifest,
  names: ReadonlySet<BundleFileName>,
): BundleManifest {
  return names.size === 0
    ? manifest
    : { ...manifest, files: manifest.files.filter((file) => !names.has(file.name)) };
}
