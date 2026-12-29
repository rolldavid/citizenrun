import { JOB_PAYLOADS, filingTrackKey, localDateTimeIn } from '@citizenrun/shared';
import type { BundleManifest, DeadlineChange, Logger } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';

import { officeZoneSql } from '../sql/office-zone.ts';
import type { Db, Tx } from '../client.ts';
import type { Enqueue } from '../queue/enqueue.ts';
import { diffDeclaration, selectedTrackKinds } from './change-diff.ts';
import type {
  DeclarationSide,
  FormState,
  OfficeRequirements,
  OverridableColumn,
  TrackKind,
  TrackValues,
} from './change-diff.ts';

// PIPE-loader-change-events: before anything is written, every open
// declaration of an office the bundle carries is compared, staged against live, and each one with a
// change becomes one delayed `deadline_changed` notice. The reads never leave this module: no id
// list, ballot line or value is logged (INV-06, INV-36).

export type DeclarationNotice = {
  readonly declarationId: string;
  readonly officeId: string;
  readonly electionId: string | null;
  readonly changes: readonly DeadlineChange[];
};

/** An open run whose government the bundle gives its first last day. */
export type GovernmentEndNotice = {
  readonly declarationId: string;
  readonly officeId: string;
};

/** Declarations read per page. */
const PAGE_ROWS = 1000;
/** The zone of a jurisdiction with none (L-days-until). */
const FALLBACK_ZONE = 'America/New_York';
/** The `deadline_notices` hold: more notices than this hold the bundle (PIPE-loader-hold-revert). */
export const DEADLINE_NOTICES_MAX = 500;
/** Load-triggered notices wait 30 minutes, so a revert can cancel them. */
export const DEADLINE_NOTICE_DELAY_SECONDS = 1800;
const FIRST_ID = '00000000-0000-0000-0000-000000000000';
const OVERRIDABLE: readonly OverridableColumn[] = [
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
  'eligibility',
];
/** L-target-election rule 2: the order of kinds when deadlines and dates tie. */
const KIND_ORDER: Readonly<Record<string, number>> = { primary: 0, general: 1, special: 2 };

type DeclarationRow = {
  id: string;
  office_id: string;
  ballot_line: string | null;
  election_id: string | null;
  office_key: string;
  partisan: boolean | null;
  state: string;
  office_type_id: string;
  jurisdiction_id: string;
  jurisdiction_key: string;
  timezone: string | null;
  /** The last day of the government the bundle states, else the live one (D-1111). */
  government_ends_on: string | null;
  filing_fee_cents: number | null;
  signatures_required: number | null;
  where_to_file: string | null;
  eligibility: unknown;
  overrides: unknown;
};

type ElectionRow = {
  id: string;
  source_key: string;
  office_id: string;
  election_date: string;
  kind: string;
  party: string | null;
  filing_deadline: string | null;
  retired: boolean;
};

type TrackRow = TrackValues & { key: string; track: string };

type FormRow = {
  id: string;
  state: string;
  office_type_id: string | null;
  jurisdiction: string | null; // live: jurisdiction_id; staged: jurisdiction_key
  ballot_line: string | null;
  status: FormState['status'];
  sha256: string;
};

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const TRACK_KINDS: readonly string[] = [
  'party_primary',
  'independent',
  'nonpartisan',
  'write_in',
  'incumbent',
] satisfies readonly TrackKind[];

function isTrackKind(value: string): value is TrackKind {
  return TRACK_KINDS.includes(value);
}

/** The live track kinds of an election, from the keyed live tracks; which one a line selects depends on them (D-959). */
function liveKindsOf(rows: ReadonlyMap<string, TrackRow>, electionKey: string | null): string[] {
  if (electionKey === null) {
    return [];
  }
  return TRACK_KINDS.filter(
    (kind) => isTrackKind(kind) && rows.has(filingTrackKey(electionKey, kind)),
  );
}

/** Whether the election is one of its government's, held on or before its last day (electionStandsSql). */
function stands(election: ElectionRow, d: DeclarationRow): boolean {
  return d.government_ends_on === null || election.election_date <= d.government_ends_on;
}

const PARTY_PREFIX = 'party:';

/** L-target-election rules 1 and 2: the next fileable election, never a runoff; null when none. */
function nextFileable(elections: readonly ElectionRow[], today: string): ElectionRow | null {
  const open = elections.filter(
    (e) =>
      !e.retired &&
      e.kind !== 'primary_runoff' &&
      e.kind !== 'general_runoff' &&
      (e.filing_deadline !== null ? e.filing_deadline >= today : e.election_date > today),
  );
  open.sort(
    (a, b) =>
      compareText(a.filing_deadline ?? a.election_date, b.filing_deadline ?? b.election_date) ||
      compareText(a.election_date, b.election_date) ||
      (KIND_ORDER[a.kind] ?? 3) - (KIND_ORDER[b.kind] ?? 3) ||
      compareText(a.party ?? '', b.party ?? '') ||
      compareText(a.id, b.id),
  );
  return open[0] ?? null;
}

/**
 * L-ballot-select rule 3's election for a line, which rule 5 stores on the declaration's next read
 * when its stored election is null or retired: `party:<k>` that party's earliest upcoming primary,
 * `independent` and `write_in` the earliest upcoming general (J-notify.deadlines step 2), a null
 * line the next fileable election.
 */
function lineElection(
  elections: readonly ElectionRow[],
  line: string | null,
  today: string,
): ElectionRow | null {
  if (line === null) {
    return nextFileable(elections, today);
  }
  const upcoming = elections
    .filter((e) => !e.retired && e.election_date >= today)
    .sort((a, b) => compareText(a.election_date, b.election_date) || compareText(a.id, b.id));
  if (line.startsWith(PARTY_PREFIX)) {
    const party = line.slice(PARTY_PREFIX.length);
    return upcoming.find((e) => e.kind === 'primary' && e.party === party) ?? null;
  }
  if (line === 'independent' || line === 'write_in') {
    return upcoming.find((e) => e.kind === 'general') ?? null;
  }
  return null;
}

function overriddenOf(overrides: unknown): Set<OverridableColumn> {
  const found = new Set<OverridableColumn>();
  if (overrides !== null && typeof overrides === 'object' && !Array.isArray(overrides)) {
    for (const column of OVERRIDABLE) {
      if (Object.hasOwn(overrides, column)) {
        found.add(column);
      }
    }
  }
  return found;
}

function asInt(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

function asText(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** T-forms: the form's state is the office's, and each other key is null or the office's or the declaration's. */
function applies(form: FormRow, d: DeclarationRow, jurisdiction: string): boolean {
  return (
    form.state === d.state &&
    (form.office_type_id === null || form.office_type_id === d.office_type_id) &&
    (form.jurisdiction === null || form.jurisdiction === jurisdiction) &&
    (form.ballot_line === null || form.ballot_line === d.ballot_line)
  );
}

function formsOf(
  forms: readonly FormRow[],
  d: DeclarationRow,
  jurisdiction: string,
): Map<string, FormState> {
  const found = new Map<string, FormState>();
  for (const form of forms) {
    if (applies(form, d, jurisdiction)) {
      found.set(form.id, { status: form.status, sha256: form.sha256 });
    }
  }
  return found;
}

function tracksOf(
  rows: ReadonlyMap<string, TrackRow>,
  electionKey: string | null,
  kinds: readonly TrackKind[],
): Map<TrackKind, TrackValues> {
  const tracks = new Map<TrackKind, TrackValues>();
  if (electionKey === null) {
    return tracks;
  }
  for (const kind of kinds) {
    const row = rows.get(filingTrackKey(electionKey, kind));
    if (row !== undefined) {
      tracks.set(kind, {
        opens_on: row.opens_on,
        closes_on: row.closes_on,
        closes_time: row.closes_time,
        petition_opens: row.petition_opens,
        petition_due: row.petition_due,
        fee_cents: row.fee_cents,
        signatures: row.signatures,
        where_to_file: row.where_to_file,
      });
    }
  }
  return tracks;
}

async function declarationsPage(
  db: Db,
  bundleId: string,
  after: string,
): Promise<DeclarationRow[]> {
  // index: declarations_office; offices_pkey; jurisdictions_pkey; bundle_rows_key
  return db.execute<DeclarationRow>(
    sql`select d.id, d.office_id, d.ballot_line, d.election_id, o.source_key as office_key,
               o.partisan, o.state::text as state, o.office_type_id, o.jurisdiction_id,
               j.source_key as jurisdiction_key, ${officeZoneSql('j')} as timezone,
               case when sj.id is null then j.ended_on::text else sj.data ->> 'ended_on' end
                 as government_ends_on,
               o.filing_fee_cents::float8 as filing_fee_cents, o.signatures_required,
               o.where_to_file, o.eligibility, o.overrides
        from declarations d
        join offices o on o.id = d.office_id
        join jurisdictions j on j.id = o.jurisdiction_id
        left join staging.bundle_rows sj on sj.bundle_id = ${bundleId}::uuid
             and sj.file = 'jurisdictions' and sj.source_key = j.source_key
        where d.ended_at is null and d.id > ${after}::uuid
          and exists (select 1 from staging.bundle_rows s
                      where s.bundle_id = ${bundleId}::uuid and s.file = 'offices'
                        and s.source_key = o.source_key)
        order by d.id
        limit ${PAGE_ROWS}`,
    'objects',
  );
}

async function liveElections(
  db: Db,
  officeIds: readonly string[],
  electionIds: readonly string[],
): Promise<ElectionRow[]> {
  // index: elections_contest_key; elections_pkey
  return db.execute<ElectionRow>(
    sql`select e.id, e.source_key, e.office_id, e.election_date::text as election_date, e.kind,
               e.party, e.filing_deadline::text as filing_deadline,
               e.retired_at is not null as retired
        from elections e
        where e.office_id = any(${sql.param(officeIds)}::uuid[])
           or e.id = any(${sql.param(electionIds)}::uuid[])`,
    'objects',
  );
}

async function stagedElectionDates(
  db: Db,
  bundleId: string,
  keys: readonly string[],
): Promise<Map<string, string | null>> {
  // index: bundle_rows_key
  const rows = await db.execute<{ source_key: string; election_date: string | null }>(
    sql`select s.source_key, s.data ->> 'election_date' as election_date
        from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'elections'
          and s.source_key = any(${sql.param(keys)}::text[])`,
    'objects',
  );
  return new Map(rows.map((row) => [row.source_key, row.election_date]));
}

/** The live tracks of the compared elections, keyed as the staged rows are: <election key>|<track>. */
async function liveTracks(
  db: Db,
  elections: readonly ElectionRow[],
): Promise<Map<string, TrackRow>> {
  if (elections.length === 0) {
    return new Map();
  }
  // index: filing_tracks_track_key; elections_pkey
  const rows = await db.execute<TrackRow & { election_key: string }>(
    sql`select e.source_key as election_key, t.track, t.opens_on::text as opens_on,
               t.closes_on::text as closes_on, to_char(t.closes_time, 'HH24:MI') as closes_time,
               t.petition_opens::text as petition_opens, t.petition_due::text as petition_due,
               t.fee_cents::float8 as fee_cents, t.signatures, t.where_to_file
        from filing_tracks t
        join elections e on e.id = t.election_id
        where t.election_id = any(${sql.param(elections.map((e) => e.id))}::uuid[])`,
    'objects',
  );
  const keyed = new Map<string, TrackRow>();
  for (const { election_key: electionKey, ...row } of rows) {
    if (isTrackKind(row.track)) {
      const key = filingTrackKey(electionKey, row.track);
      keyed.set(key, { ...row, key });
    }
  }
  return keyed;
}

async function stagedTracks(
  db: Db,
  bundleId: string,
  keys: readonly string[],
): Promise<Map<string, TrackRow>> {
  // index: bundle_rows_key
  const rows = await db.execute<{ key: string; data: Record<string, unknown> }>(
    sql`select s.source_key as key, s.data from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'filing_tracks'
          and s.source_key = any(${sql.param(keys)}::text[])`,
    'objects',
  );
  return new Map(
    rows.map(({ key, data }) => [
      key,
      {
        key,
        track: asText(data.track) ?? '',
        opens_on: asText(data.opens_on),
        closes_on: asText(data.closes_on),
        closes_time: asText(data.closes_time),
        petition_opens: asText(data.petition_opens),
        petition_due: asText(data.petition_due),
        fee_cents: asInt(data.fee_cents),
        signatures: asInt(data.signatures),
        where_to_file: asText(data.where_to_file),
      },
    ]),
  );
}

async function stagedOffices(
  db: Db,
  bundleId: string,
  keys: readonly string[],
): Promise<Map<string, OfficeRequirements>> {
  // index: bundle_rows_key
  const rows = await db.execute<{ key: string; data: Record<string, unknown> }>(
    sql`select s.source_key as key, s.data from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'offices'
          and s.source_key = any(${sql.param(keys)}::text[])`,
    'objects',
  );
  return new Map(
    rows.map(({ key, data }) => [
      key,
      {
        filing_fee_cents: asInt(data.filing_fee_cents),
        signatures_required: asInt(data.signatures_required),
        where_to_file: asText(data.where_to_file),
        eligibility: data.eligibility ?? null,
      },
    ]),
  );
}

async function liveForms(db: Db, states: readonly string[]): Promise<FormRow[]> {
  // index: forms_lookup
  return db.execute<FormRow>(
    sql`select f.id, f.state::text as state, f.office_type_id, f.jurisdiction_id::text as jurisdiction,
               f.ballot_line, f.status, f.sha256
        from forms f
        where f.state = any(${sql.param(states)}::text[])`,
    'objects',
  );
}

async function stagedForms(db: Db, bundleId: string): Promise<FormRow[]> {
  // index: bundle_rows_key
  return db.execute<FormRow>(
    sql`select s.id, s.data ->> 'state' as state, s.data ->> 'office_type_id' as office_type_id,
               s.data ->> 'jurisdiction_key' as jurisdiction, s.data ->> 'ballot_line' as ballot_line,
               s.data ->> 'status' as status, s.data ->> 'sha256' as sha256
        from staging.bundle_rows s
        where s.bundle_id = ${bundleId}::uuid and s.file = 'forms'`,
    'objects',
  );
}

/** PIPE-loader-change-events rule 1: staged rows against live rows, before any civic write. Full bundles only. */
export async function detectDeadlineChanges(
  db: Db,
  bundleId: string,
  manifest: BundleManifest,
  now: Date,
  log?: Logger,
): Promise<DeclarationNotice[]> {
  const files = new Set<string>(manifest.files.map((file) => file.name));
  if (manifest.kind !== 'full' || !files.has('offices')) {
    return [];
  }
  // A table whose file is absent is left untouched, so its staged side is its live side.
  const hasElections = files.has('elections');
  const hasTracks = files.has('filing_tracks');
  const compareForms = files.has('forms');
  const staged = compareForms ? await stagedForms(db, bundleId) : [];
  const live = new Map<string, FormRow[]>(); // by state, read once per state
  const notices: DeclarationNotice[] = [];
  let compared = 0;
  let after = FIRST_ID;
  for (;;) {
    const read = await declarationsPage(db, bundleId, after);
    if (read.length === 0) {
      break;
    }
    after = read.at(-1)?.id ?? after;
    const todayOf = (d: DeclarationRow): string =>
      localDateTimeIn(d.timezone ?? FALLBACK_ZONE, now).date;
    // Nothing is left to file for once the government has ended (D-1111).
    const page = read.filter(
      (d) => d.government_ends_on === null || d.government_ends_on > todayOf(d),
    );
    compared += page.length;

    const elections = await liveElections(
      db,
      [...new Set(page.map((d) => d.office_id))],
      [...new Set(page.flatMap((d) => (d.election_id === null ? [] : [d.election_id])))],
    );
    const byId = new Map(elections.map((e) => [e.id, e]));
    const byOffice = new Map<string, ElectionRow[]>();
    for (const e of elections) {
      const list = byOffice.get(e.office_id) ?? [];
      list.push(e);
      byOffice.set(e.office_id, list);
    }
    const chosen = new Map<string, ElectionRow | null>();
    for (const d of page) {
      const stored = d.election_id === null ? null : (byId.get(d.election_id) ?? null);
      // A stored election an earlier load retired is no longer the plan's: the declaration moves to
      // the election its ballot line selects when it is next read (L-ballot-select rule 5), so that
      // is the one compared, and the retirement is not announced again by every later load. So it is
      // with an election after the last day of its government, which will not be held (D-1111).
      chosen.set(
        d.id,
        d.election_id === null ||
          stored?.retired === true ||
          (stored !== null && !stands(stored, d))
          ? lineElection(
              (byOffice.get(d.office_id) ?? []).filter((e) => stands(e, d)),
              d.ballot_line,
              todayOf(d),
            )
          : stored,
      );
    }
    const compareElections = [
      ...new Map(
        [...chosen.values()].flatMap((e) => (e === null ? [] : [[e.id, e] as const])),
      ).values(),
    ];
    const stagedDates = hasElections
      ? await stagedElectionDates(
          db,
          bundleId,
          compareElections.map((e) => e.source_key),
        )
      : null;
    const liveTrackRows = await liveTracks(db, compareElections);
    const trackKeys = new Set<string>();
    for (const d of page) {
      const election = chosen.get(d.id) ?? null;
      if (election !== null) {
        const electionKinds = liveKindsOf(liveTrackRows, election.source_key);
        for (const kind of selectedTrackKinds(d.ballot_line, d.partisan, electionKinds)) {
          trackKeys.add(filingTrackKey(election.source_key, kind));
        }
      }
    }
    const stagedTrackRows = hasTracks
      ? await stagedTracks(db, bundleId, [...trackKeys])
      : liveTrackRows;
    const offices = await stagedOffices(db, bundleId, [...new Set(page.map((d) => d.office_key))]);
    if (compareForms) {
      const states = [...new Set(page.map((d) => d.state))].filter((state) => !live.has(state));
      if (states.length > 0) {
        const rows = await liveForms(db, states);
        for (const state of states) {
          live.set(
            state,
            rows.filter((row) => row.state === state),
          );
        }
      }
    }

    for (const d of page) {
      const election = chosen.get(d.id) ?? null;
      const key = election?.source_key ?? null;
      const kinds = selectedTrackKinds(d.ballot_line, d.partisan, liveKindsOf(liveTrackRows, key));
      const liveOffice: OfficeRequirements = {
        filing_fee_cents: d.filing_fee_cents,
        signatures_required: d.signatures_required,
        where_to_file: d.where_to_file,
        eligibility: d.eligibility,
      };
      const liveSide: DeclarationSide = {
        electionDate: election?.election_date ?? null,
        tracks: tracksOf(liveTrackRows, key, kinds),
        office: liveOffice,
        forms: compareForms ? formsOf(live.get(d.state) ?? [], d, d.jurisdiction_id) : new Map(),
      };
      // A live election the full bundle no longer has was retired by it: its date reads null.
      const stagedSide: DeclarationSide = {
        electionDate:
          key === null || stagedDates === null
            ? liveSide.electionDate
            : (stagedDates.get(key) ?? null),
        tracks: tracksOf(stagedTrackRows, key, kinds),
        office: offices.get(d.office_key) ?? liveOffice,
        forms: compareForms ? formsOf(staged, d, d.jurisdiction_key) : new Map(),
      };
      const changes = diffDeclaration(liveSide, stagedSide, {
        overridden: overriddenOf(d.overrides),
        compareForms,
      });
      if (changes.length > 0) {
        notices.push({
          declarationId: d.id,
          officeId: d.office_id,
          electionId: election?.id ?? null,
          changes,
        });
      }
    }
    if (read.length < PAGE_ROWS) {
      break;
    }
  }
  log?.info('bundle.deadline_changes', {
    bundleId,
    declarations: compared,
    notices: notices.length,
  });
  return notices;
}

/**
 * PIPE-loader-change-events rule 4: the open runs of every government that has no last day in the
 * live rows and gets one, with its source, from the bundle. An edition may leave out the office of
 * a government that ended, so the staged offices are not read. Before any civic write; full
 * bundles only. The day is not carried: the notice reads it when it is sent.
 */
export async function detectGovernmentEnds(
  db: Db,
  bundleId: string,
  manifest: BundleManifest,
  log?: Logger,
): Promise<GovernmentEndNotice[]> {
  if (manifest.kind !== 'full' || !manifest.files.some((file) => file.name === 'jurisdictions')) {
    return [];
  }
  const notices: GovernmentEndNotice[] = [];
  let after = FIRST_ID;
  for (;;) {
    // index: bundle_rows_key; jurisdictions_source_key_key; offices_jurisdiction; declarations_office
    const rows = await db.execute<{ id: string; office_id: string }>(
      sql`select d.id, d.office_id
          from declarations d
          join offices o on o.id = d.office_id
          join jurisdictions j on j.id = o.jurisdiction_id and j.ended_on is null
          join staging.bundle_rows sj on sj.bundle_id = ${bundleId}::uuid
               and sj.file = 'jurisdictions' and sj.source_key = j.source_key
          where d.ended_at is null and d.id > ${after}::uuid
            and sj.data ->> 'ended_on' is not null
            and coalesce(sj.data -> 'field_meta' -> 'ended_on' ->> 'source_url', '') <> ''
          order by d.id
          limit ${PAGE_ROWS}`,
      'objects',
    );
    notices.push(...rows.map((row) => ({ declarationId: row.id, officeId: row.office_id })));
    after = rows.at(-1)?.id ?? after;
    if (rows.length < PAGE_ROWS) {
      break;
    }
  }
  log?.info('bundle.government_ends', { bundleId, notices: notices.length });
  return notices;
}

/** One notify.event per run, startAfter 1800 as the deadline notices, inside the transaction it is given. */
export async function enqueueGovernmentEnds(
  tx: Tx,
  enqueue: Enqueue,
  bundleId: string,
  notices: readonly GovernmentEndNotice[],
): Promise<void> {
  for (const notice of notices) {
    const payload = JOB_PAYLOADS['notify.event'].parse({
      event: 'government_ends',
      declarationId: notice.declarationId,
      officeId: notice.officeId,
      bundleId,
    });
    await enqueue('notify.event', payload, { tx, startAfter: DEADLINE_NOTICE_DELAY_SECONDS });
  }
}

/** Rule 3: one notify.event per notice, startAfter 1800, inside the transaction it is given. */
export async function enqueueDeadlineNotices(
  tx: Tx,
  enqueue: Enqueue,
  bundleId: string,
  notices: readonly DeclarationNotice[],
): Promise<void> {
  for (const notice of notices) {
    // Ids, enum values, dates, times and integers only (INV-37); a parse failure is a bug.
    const payload = JOB_PAYLOADS['notify.event'].parse({
      event: 'deadline_changed',
      declarationId: notice.declarationId,
      officeId: notice.officeId,
      electionId: notice.electionId,
      bundleId,
      changes: [...notice.changes],
    });
    await enqueue('notify.event', payload, { tx, startAfter: DEADLINE_NOTICE_DELAY_SECONDS });
  }
}

/**
 * Writes the count of the notices into `stats.notices.deadline_changed` in the transaction that
 * enqueued them, never lowering a count an earlier attempt of the same load wrote. A row with no
 * stats yet starts from `base` (the load's stats so far), so it parses as stats while it loads.
 */
export async function recordDeadlineNoticeCount(
  tx: Tx,
  bundleId: string,
  count: number,
  base: unknown,
): Promise<void> {
  if (count === 0) {
    return;
  }
  await tx.execute(
    sql`update data_bundles d
        set stats = jsonb_set(c.stats, '{notices}',
          coalesce(c.stats -> 'notices', '{}'::jsonb) || jsonb_build_object('deadline_changed',
            greatest(${count}::int, coalesce((c.stats -> 'notices' ->> 'deadline_changed')::int, 0))))
        from (select coalesce(stats, ${JSON.stringify(base)}::jsonb) as stats from data_bundles
              where id = ${bundleId}::uuid) c
        where d.id = ${bundleId}::uuid`,
  );
}
