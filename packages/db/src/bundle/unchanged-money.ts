import { MONEY_KIND_FILES } from '@citizenrun/shared/kinds';
import type { KindBundleStats, KindManifest, MoneyKindFileName } from '@citizenrun/shared/kinds';
import { localDateTimeIn } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { Db, Tx } from '../client.ts';
import { HOLD_TODAY_ZONE } from './holds.ts';
import { loaderState } from './unchanged-files.ts';

// D-1140: a money file whose checksum equals that of the live money edition is not staged and counts
// as absent, but only together with the files it is joined to. The checks, the deletes and the upserts
// of a money load read the staged rows of one file by those of another, so a file is left out only
// when no file that is read looks into it.

/**
 * The files each file's rows are judged or written by, as the references check, the gates and the
 * upsert read them. Donors and their spellings look into each other, so they go together.
 */
export const MONEY_LOOKUPS: Readonly<Record<MoneyKindFileName, readonly MoneyKindFileName[]>> = {
  entity_groups: [],
  donor_entities: ['entity_groups', 'donor_entity_names'],
  donor_entity_names: ['donor_entities'],
  entity_links: ['donor_entities'],
  money_scopes: ['issue_money_lists'],
  money_filers: ['donor_entities'],
  money_filings: [],
  finance_filer_links: [],
  money_receipts: [
    'donor_entities',
    'money_filers',
    'money_filings',
    'finance_filer_links',
    'money_scopes',
    'money_person_cycles',
  ],
  money_person_cycles: ['money_scopes', 'finance_filer_links', 'donor_entities'],
  money_comparisons: ['donor_entities', 'money_receipts', 'money_filers', 'finance_filer_links'],
  entity_topic_links: ['donor_entities'],
  issue_money_lists: [],
  state_lobbying_rows: ['donor_entities'],
  donor_categories: [],
  money_category_breakdowns: ['donor_categories', 'donor_entities'],
  money_win_benchmarks: ['money_person_cycles'],
  money_spending_lines: ['finance_filer_links', 'money_scopes'],
  money_spending_payees: ['money_spending_lines'],
  money_reports: ['finance_filer_links', 'money_scopes'],
  money_seat_cycles: ['money_scopes'],
  label_changes: ['donor_entities'],
  override_resolutions: [],
  record_report_resolutions: [],
};

/** Always read: what they ask for is done or not by the state of the reports, not by their rows alone. */
const ALWAYS_READ = [
  'override_resolutions',
  'record_report_resolutions',
] as const satisfies readonly MoneyKindFileName[];

/**
 * Their rows wait while a person key is not known yet, their own or that of their filer's links, so the
 * same file can give more rows later. The receipts and the reports wait too and are read with the links,
 * the payees with their lines, the benchmarks with the person cycles.
 */
const WAITING_FILES = [
  'finance_filer_links',
  'money_person_cycles',
  'state_lobbying_rows',
  'money_category_breakdowns',
  'money_spending_lines',
  'money_seat_cycles',
] as const satisfies readonly MoneyKindFileName[];

export type UnchangedMoneyFiles = {
  /** The listed files this load leaves out. */
  readonly names: ReadonlySet<MoneyKindFileName>;
  /** The state this load reads (moneyState), for the next one to compare. */
  readonly state: string;
};

/**
 * What a money load reads beside the bundle, as one value: what every load reads (loaderState), whom
 * each filing known by `upTo` belongs to, who is in Congress, and the issues and office types there
 * are. A filing that came later is left out: no row waited for it, or the waiting files are read. A
 * hash alone: it holds no value.
 */
export async function moneyState(db: Db | Tx, upTo: Date): Promise<string> {
  // index: none; filings are read whole once a load, the others are few
  const [row] = await db.execute<{ hash: string }>(
    sql`select md5(concat_ws('#',
          (select string_agg(md5(f.filing_key || '|' || c.person_id::text), ',' order by f.filing_key)
             from candidacy_filings f join candidacies c on c.id = f.candidacy_id
            where f.created_at <= ${upTo.toISOString()}::timestamptz),
          'congress',
          (select string_agg(h.person_id::text || '|' || o.office_type_id, ','
                             order by h.person_id, o.office_type_id)
             from officeholders h
             join offices o on o.id = h.office_id and o.retired_at is null
            where h.until is null and o.office_type_id in ('us-house', 'us-senate')),
          'issues', (select string_agg(i.id, ',' order by i.id) from issues i),
          'types', (select string_agg(t.id, ',' order by t.id) from office_types t)
        )) as hash`,
    'objects',
  );
  return `${await loaderState(db)}:${row?.hash ?? ''}`;
}

/**
 * The listed files to read when `changed` differ and `again` are read whatever their checksum: the
 * changed ones, every file judged by the rows of one of those, and all that a file read looks into.
 */
export function moneyFilesToRead(
  listed: ReadonlySet<MoneyKindFileName>,
  changed: ReadonlySet<MoneyKindFileName>,
  again: ReadonlySet<MoneyKindFileName> = new Set(),
): ReadonlySet<MoneyKindFileName> {
  const read = new Set<MoneyKindFileName>([...changed, ...again]);
  for (const file of MONEY_KIND_FILES) {
    if (MONEY_LOOKUPS[file].some((other) => changed.has(other))) {
      read.add(file);
    }
  }
  // A set visits what is added to it while it is walked.
  for (const file of read) {
    for (const other of MONEY_LOOKUPS[file]) {
      read.add(other);
    }
  }
  return new Set([...read].filter((file) => listed.has(file)));
}

type LiveMoney = {
  id: string;
  status: string;
  at: number;
  files: Record<string, string> | null;
  state: string | null;
  pending: number | null;
  lowered: number | null;
};

const dayOf = (at: Date): string => localDateTimeIn(HOLD_TODAY_ZONE, at).date;

/**
 * The files of a money manifest this load leaves out. The live edition is the money bundle whose rows
 * were put in place last. Every file is read when that one is held, rejected, loading again or this
 * very bundle, on the first load of a day, when it lists other files, and when the state a load reads
 * is not the one it was loaded in. The person cycles are read again while the race rule holds some
 * back: it only ever lowers the live rows, and the file is what raises them.
 */
export async function chooseUnchangedMoneyFiles(
  db: Db,
  manifest: KindManifest,
  input: { readonly bundleId: string; readonly now: Date },
): Promise<UnchangedMoneyFiles> {
  const state = await moneyState(db, input.now);
  const everything: UnchangedMoneyFiles = { names: new Set(), state };
  // index: data_bundles_loaded
  const [live] = await db.execute<LiveMoney>(
    sql`select id, status, (extract(epoch from loaded_at) * 1000)::float8 as at,
               stats -> 'files' as files, stats ->> 'source_state' as state,
               (stats ->> 'pending_filings')::int as pending,
               (stats ->> 'race_downgrades')::int as lowered
        from data_bundles
        where kind = 'money' and loaded_at is not null
        order by loaded_at desc, id desc
        limit 1`,
    'objects',
  );
  if (
    live?.status !== 'loaded' ||
    live.id === input.bundleId ||
    live.files === null ||
    live.state === null
  ) {
    return everything;
  }
  const loadedAt = new Date(live.at);
  if (dayOf(loadedAt) !== dayOf(input.now) || (await moneyState(db, loadedAt)) !== live.state) {
    return everything;
  }
  const before = live.files;
  const listed = new Set(
    MONEY_KIND_FILES.filter((name) => manifest.files.some((file) => file.name === name)),
  );
  // A file listed in one edition alone leaves or gives up its table, so the rest is judged afresh.
  if (MONEY_KIND_FILES.some((name) => `${name}/` in before !== listed.has(name))) {
    return everything;
  }
  const changed = new Set(
    manifest.files
      .filter((file) => before[`${file.name}/${file.part}`] !== file.sha256)
      .map((file) => file.name as MoneyKindFileName),
  );
  if (live.pending !== 0) {
    for (const file of WAITING_FILES) {
      changed.add(file);
    }
  }
  const again = new Set<MoneyKindFileName>(ALWAYS_READ);
  if (live.lowered !== 0) {
    again.add('money_person_cycles');
  }
  const read = moneyFilesToRead(listed, changed, again);
  return { names: new Set([...listed].filter((file) => !read.has(file))), state };
}

/** The manifest as the load stages it: without the files left out. */
export function withoutMoneyFiles(
  manifest: KindManifest,
  names: ReadonlySet<MoneyKindFileName>,
): KindManifest {
  return names.size === 0
    ? manifest
    : {
        ...manifest,
        files: manifest.files.filter((file) => !names.has(file.name as MoneyKindFileName)),
      };
}

/** The counts of the files left out: their rows are the live ones, and none was written. */
export function unchangedCounts(
  manifest: KindManifest,
  names: ReadonlySet<MoneyKindFileName>,
): KindBundleStats['counts'] {
  return Object.fromEntries(
    manifest.files
      .filter((file) => names.has(file.name as MoneyKindFileName))
      .map((file) => [file.name, { rows: file.rows, inserted: 0, updated: 0, retired: 0 }]),
  );
}

/** The stats keys of the choice: what the next load compares, and what this one left out. */
export function unchangedMoneyStats(
  choice: UnchangedMoneyFiles,
): Pick<KindBundleStats, 'source_state' | 'skipped_files'> {
  return {
    source_state: choice.state,
    ...(choice.names.size === 0 ? {} : { skipped_files: [...choice.names].sort() }),
  };
}
