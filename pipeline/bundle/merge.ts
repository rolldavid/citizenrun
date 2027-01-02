// Step 4 of the bundle writer: the precinct ramp, facts by PIPE-confidence, freshness, "keeps a
// day job?" and plausibility. Values that fail are dropped, never replaced.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import {
  BDistrictSchema,
  BElectionSchema,
  BFilingTrackSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BundleManifestSchema,
  BundlePointerSchema,
  fitsDayJob,
} from '@citizenrun/shared';
import type { BElection, BFilingTrack, BGeometry, BOffice, FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';
import { parseStatePrecinctKey, precinctDistrictKey } from '../sources/precinct-keys.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { cityEd } from '../sources/nyc-precincts.ts';
import {
  NEW_YORK_CITY,
  PRECINCT_OFFICE_TYPE,
  TEXAS,
  WASHINGTON,
  isOfMap,
  oregonCounty,
  registeredMap,
} from './held-maps.ts';
import type { HeldPrecinctMap, PrecinctMap } from './held-maps.ts';
import { checkCityMap } from './nyc-precincts.ts';
import { washingtonPrecinct } from '../sources/wa-precincts.ts';
import { checkTexasMap } from './tx-precincts.ts';
import { checkWashingtonMap } from './wa-precincts.ts';
import { oregonPrecinct, MULTNOMAH } from '../sources/or-precincts.ts';
import { checkedOregonCounties } from './or-precincts.ts';
import {
  checkStatePrecinctMaps,
  DEFAULT_STATE_PRECINCT_MAPS,
  type StatePrecinctMapCheckSpec,
} from './state-precincts.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { EVIDENCE_RANK, FRESHNESS_DAYS, resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import {
  UnknownFactFieldError,
  factKey,
  groupFacts,
  mergeFacts as mergeTableFacts,
} from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import {
  checkDateInRange,
  checkElectionDateInRange,
  checkFee,
  checkHours,
  checkPay,
  checkSeats,
  checkSignatures,
  checkTerm,
  checkTrackDates,
} from '../lib/plausibility.ts';
import { excludesBodyRate, excludesLocalRate } from '../pay/local-rate.ts';
import { membershipOnly } from '../pay/board-service.ts';
import { cachedPayInForce, maximumInForce } from '../pay/appropriations.ts';
import { certifiedElectionKeys, historyElections } from '../stages/history/elections.ts';
import { metaToEvidence } from '../stages/shared/evidence.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import type { Assembled, AssembledRows, AssembledState, OriginIndex } from './assemble.ts';
import { settleDeadlineNotices } from './notices.ts';
import type { NoticeOffice } from './notices.ts';
import type { HeldRow } from './row-hold.ts';
import { fieldReportFacts, fieldReportNotices } from './field-report-resolutions.ts';
import type { MergedValue } from './field-report-resolutions.ts';
import { readFieldReportState } from '../extract/field-reports.ts';
import type { FieldReportState } from '../extract/field-reports.ts';
import type { DataBucket } from '../lib/bucket.ts';
import { appendAll } from '../lib/arrays.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readNdjsonGz } from '../lib/ndjson.ts';
import type { RunContext } from '../lib/runner.ts';

const MS_PER_DAY = 86_400_000;
const LEAN_LIMIT = 100; // B-districts: a lean is in points, -100 to 100

type Confidence = FieldMetaRow['confidence'];

type MetaTable = 'jurisdictions' | 'districts' | 'offices' | 'elections' | 'filing_tracks';
const META_TABLES: readonly MetaTable[] = [
  'jurisdictions',
  'districts',
  'offices',
  'elections',
  'filing_tracks',
];

/**
 * The columns of a bundle row schema that a parsed row may leave out: those that take no value and
 * give none (`.optional()`, as the office's body page and contact page of revision 21, D-1017). A
 * defaulted column is present once parsed, so it is not among them.
 */
function optionalColumns(shape: Readonly<Record<string, z.ZodType>>): ReadonlySet<string> {
  const out = new Set<string>();
  for (const [column, schema] of Object.entries(shape)) {
    const parsed = schema.safeParse(undefined);
    if (parsed.success && parsed.data === undefined) out.add(column);
  }
  return out;
}

/**
 * Per table, the columns a stage may leave out of a row that a fact may still set (the merged row
 * then carries them). A column the table's schema lacks stays an UnknownFactFieldError.
 */
const OPTIONAL_COLUMNS: Readonly<Record<MetaTable, ReadonlySet<string>>> = {
  jurisdictions: optionalColumns(BJurisdictionSchema.shape),
  districts: optionalColumns(BDistrictSchema.shape),
  offices: optionalColumns(BOfficeSchema.shape),
  elections: optionalColumns(BElectionSchema.shape),
  filing_tracks: optionalColumns(BFilingTrackSchema.shape),
};

/** The officeholders columns a fact may set: stage 7's cash values, which carry no field_meta. */
const OFFICEHOLDER_FACT_FIELDS: ReadonlySet<string> = new Set([
  'cash_on_hand_cents',
  'cash_as_of',
  'cash_source_url',
  'not_running',
]);

function isHttps(url: string | null): url is string {
  return url !== null && url.startsWith('https://');
}

/**
 * The proof URL of a field whose only evidence is `estimate` evidence carrying a source URL: an
 * estimate has no quote, so resolve leaves its source_url null; the merge sets the URL the
 * estimate was taken from (PIPE-lean `field_meta.lean`). Other entries are returned unchanged.
 */
function estimateUrl(
  meta: FieldMetaRow,
  evidence: readonly { kind: string; source_url: string | null }[],
): FieldMetaRow {
  if (meta.source_url !== null || evidence.length === 0) return meta;
  if (!evidence.every((item) => item.kind === 'estimate')) return meta;
  const url = evidence.find((item) => isHttps(item.source_url))?.source_url ?? null;
  return url === null ? meta : { ...meta, source_url: url };
}

/** Stage 7's cash facts on officeholders: values only, each resolved by PIPE-confidence. */
function mergeHolderFacts(
  rows: AssembledRows['officeholders'],
  grouped: ReturnType<typeof groupFacts>,
  now: Date,
): { rows: AssembledRows['officeholders']; conflicts: number } {
  const fields = new Map<string, string[]>();
  for (const key of grouped.keys()) {
    const [table, rowKey, field] = splitFactKey(key);
    if (table !== 'officeholders') continue;
    const list = fields.get(rowKey) ?? [];
    list.push(field);
    fields.set(rowKey, list);
  }
  let conflicts = 0;
  const out = rows.map((row) => {
    const rowFields = fields.get(row.source_key);
    if (rowFields === undefined) return row;
    const merged: Record<string, unknown> = { ...row };
    for (const field of [...rowFields].sort()) {
      if (!OFFICEHOLDER_FACT_FIELDS.has(field)) {
        throw new UnknownFactFieldError('officeholders', field);
      }
      const evidence =
        grouped.get(factKey({ table: 'officeholders', key: row.source_key, field })) ?? [];
      const result = resolve(field, evidence, now);
      merged[field] = result.value ?? null;
      if (result.conflict !== null) conflicts += 1;
    }
    return merged as AssembledRows['officeholders'][number];
  });
  return { rows: out, conflicts };
}

/** `<table>|<key>|<field>` split back into its parts; the key may itself hold `|`. */
function splitFactKey(key: string): [string, string, string] {
  const first = key.indexOf('|');
  const last = key.lastIndexOf('|');
  return [key.slice(0, first), key.slice(first + 1, last), key.slice(last + 1)];
}

/** The office columns a placeholder office never carries (B-offices, D-956). */
const PLACEHOLDER_NULL_FIELDS = [
  'pay_annual_cents',
  'pay_kind',
  'pay_amount_cents',
  'pay_period',
  'pay_change_note',
  'pay_min_cents',
  'pay_min_period',
  'pay_min_annual_cents',
  'pay_set_by',
  'powers_set_by',
  'filing_fee_cents',
  'signatures_required',
  'where_to_file',
] as const;

/**
 * The stage that supplied an office's merged value: a fact of that value when there is one (the
 * first origin in byte order), else the stage that wrote the row; `unknown` when neither is known.
 */
function valueSource(
  office: BOffice,
  field: string,
  value: unknown,
  facts: readonly Fact[],
  origins: OriginIndex,
): string {
  const encoded = JSON.stringify(value);
  const fromFacts = facts
    .filter(
      (f) =>
        f.table === 'offices' &&
        f.key === office.source_key &&
        f.field === field &&
        JSON.stringify(f.value) === encoded,
    )
    .map((f) => f.origin)
    .sort(bytes);
  return fromFacts[0] ?? origins.get(`offices|${office.source_key}`)?.origin ?? 'unknown';
}

/**
 * D-956: a placeholder office keeps none of PLACEHOLDER_NULL_FIELDS, whatever stage or source gave
 * the value. Each value set to null loses its proof and is counted
 * `placeholder_dropped:<field>:<source stage>`; the build never fails for it.
 */
function dropPlaceholderValues(
  offices: readonly BOffice[],
  facts: readonly Fact[],
  origins: OriginIndex,
  dropped: Dropped,
): BOffice[] {
  return offices.map((office) => {
    if (!office.placeholder) return office;
    const fields = PLACEHOLDER_NULL_FIELDS.filter(
      (field) => office[field] !== null && office[field] !== undefined,
    );
    if (fields.length === 0) return office;
    const next: Record<string, unknown> = { ...office };
    for (const field of fields) {
      const source = valueSource(office, field, office[field], facts, origins);
      count(dropped, `placeholder_dropped:${field}:${source}`);
      next[field] = null;
    }
    next['field_meta'] = withoutMeta(office.field_meta, fields);
    return next as BOffice;
  });
}

const PAGE_SEATS_KINDS: ReadonlySet<Evidence['kind']> = new Set([
  'page',
  'page_two_pass',
  'scanned',
]);

function hasConflictingPageSeats(evidence: readonly Evidence[]): boolean {
  let maxRank = -1;
  for (const item of evidence) {
    const rank = EVIDENCE_RANK[item.kind];
    if (rank > maxRank) maxRank = rank;
  }
  const top = evidence.filter((item) => EVIDENCE_RANK[item.kind] === maxRank);
  if (top.length < 2 || !top.every((item) => PAGE_SEATS_KINDS.has(item.kind))) {
    return false;
  }
  const values = new Set(top.map((item) => JSON.stringify(item.value)));
  return values.size > 1;
}

function isValidSeatCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 1000;
}

function isWholeBoardOffice(office: BOffice): boolean {
  return (
    !office.district_key.startsWith('ward:') && !office.district_key.startsWith('parent_fallback:')
  );
}

/**
 * Counts offices that carry `seats === 1` with a known seat count while listing two or more
 * sitting officeholders (split between non-placeholder offices and placeholders).
 */
export function countOneKnownSeatMultiHolderOffices(
  offices: readonly BOffice[],
  officeholders: readonly AssembledRows['officeholders'][number][],
): {
  readonly nonPlaceholder: number;
  readonly placeholder: number;
  readonly total: number;
  readonly nonPlaceholderSlugs: readonly string[];
} {
  const sittingCountByOffice = new Map<string, number>();
  for (const holder of officeholders) {
    if (holder.until !== null) continue;
    sittingCountByOffice.set(
      holder.office_key,
      (sittingCountByOffice.get(holder.office_key) ?? 0) + 1,
    );
  }
  const nonPlaceholderSlugs: string[] = [];
  let placeholder = 0;
  for (const office of offices) {
    if (office.seats !== 1) continue;
    if (office.seats_known === false || office.seat_count_known === false) continue;
    if ((sittingCountByOffice.get(office.source_key) ?? 0) < 2) continue;
    if (office.placeholder) {
      placeholder += 1;
    } else {
      nonPlaceholderSlugs.push(office.slug);
    }
  }
  nonPlaceholderSlugs.sort(bytes);
  return {
    nonPlaceholder: nonPlaceholderSlugs.length,
    placeholder,
    total: nonPlaceholderSlugs.length + placeholder,
    nonPlaceholderSlugs,
  };
}

// The amount, period and kind share a proof on governing-body pages. Exclude
// unsupported groups before they can displace an independent verified rate.
// Candidate-list vote_for counts are seats up in one election, never board size.
function* currentFacts(facts: readonly Fact[], dropped?: Dropped): Generator<Fact> {
  for (const fact of facts) {
    if (fact.table === 'offices' && fact.field === 'seats' && fact.origin === 's08-filings') {
      if (dropped) count(dropped, 'filings_seats_ignored');
      continue;
    }
    if (
      fact.table === 'offices' &&
      (fact.origin === 's09-local' || fact.origin === 's06-extract') &&
      (fact.field === 'pay_amount_cents' ||
        fact.field === 'pay_annual_cents' ||
        fact.field === 'pay_period' ||
        fact.field === 'pay_kind') &&
      (fact.evidence.kind === 'page' || fact.evidence.kind === 'scanned') &&
      (excludesLocalRate(fact.evidence.quote) ||
        (fact.origin === 's09-local' && excludesBodyRate(fact.evidence.quote)))
    ) {
      if (dropped) count(dropped, 'local_rate_unsupported');
      continue;
    }
    yield fact;
  }
}

/**
 * For each row and field with at least one fact: the facts' evidence plus the owning stage's
 * value as evidence (when not null), resolved by PIPE-confidence. `conflicts` counts the fields
 * whose resolution returned a conflict. Then a placeholder office's pay, fee, signatures and
 * where-to-file are set to null and counted in `dropped` (D-956).
 */
export function mergeFacts(
  rows: AssembledRows,
  facts: readonly Fact[],
  origins: OriginIndex,
  now: Date,
): { rows: AssembledRows; conflicts: number; dropped: Record<string, number> } {
  // A successful stage can be reused after its fiscal year has closed. Remove its
  // expired rates before resolving any independent evidence for those fields.
  const today = now.toISOString().slice(0, 10);
  const daily = new Map<string, BOffice>();
  const dropped: Dropped = {};
  const rawGrouped = groupFacts(currentFacts(facts, dropped));
  const grouped = new Map<string, readonly Evidence[]>();
  const rowsWithFactsByTable = new Map<MetaTable, Set<string>>();
  for (const [key, evidence] of rawGrouped) {
    const [table, rowKey, field] = splitFactKey(key);
    if (table === 'offices' && field === 'seats' && hasConflictingPageSeats(evidence)) {
      count(dropped, 'seats_page_conflict');
      continue;
    }
    grouped.set(key, evidence);
    if (META_TABLES.includes(table as MetaTable)) {
      let rowSet = rowsWithFactsByTable.get(table as MetaTable);
      if (rowSet === undefined) {
        rowSet = new Set();
        rowsWithFactsByTable.set(table as MetaTable, rowSet);
      }
      rowSet.add(rowKey);
    }
  }
  const maximum = ['pay_max_cents', 'pay_max_period', 'pay_max_annual_cents'] as const;
  const currentOffices = rows.offices.map((office) => {
    // A district-specific payment may be for additional duties. Withhold the
    // membership-only default as a group, even for a nonannual local payment.
    const paidLocally =
      membershipOnly(office.field_meta['pay_amount_cents']?.source_url) &&
      ['pay_amount_cents', 'pay_annual_cents'].some((field) =>
        grouped
          .get(factKey({ table: 'offices', key: office.source_key, field }))
          ?.some((e) => typeof e.value === 'number' && e.value > 0 && isHttps(e.source_url)),
      );
    const expired = (
      ['pay_kind', 'pay_period', 'pay_amount_cents', 'pay_annual_cents'] as const
    ).filter(
      (field) =>
        (paidLocally && membershipOnly(office.field_meta[field]?.source_url)) ||
        !cachedPayInForce(
          office.field_meta[field],
          today,
          office.pay_annual_cents,
          office.office_type_id,
          { allowCarryForward: true },
        ),
    );
    // S04 emits the three ceiling fields as one composite proof. Do not
    // preserve part of a lapsed schedule or discard a separate paid rate.
    const lapsed = maximum.some(
      (field) => !maximumInForce(office.field_meta[field]?.source_url, today),
    );
    if (expired.length === 0 && office.pay_period === 'day') daily.set(office.source_key, office);
    if (expired.length === 0 && !lapsed) return office;
    const drop = lapsed ? [...expired, ...maximum] : expired;
    const current = { ...office, field_meta: withoutMeta(office.field_meta, drop) };
    for (const field of drop) current[field] = null;
    return current;
  });
  let conflicts = 0;
  const out: AssembledRows = { ...rows };
  for (const table of META_TABLES) {
    const input = table === 'offices' ? currentOffices : rows[table];
    const rowsWithFacts = rowsWithFactsByTable.get(table);
    if (rowsWithFacts === undefined || rowsWithFacts.size === 0) {
      (out as Record<MetaTable, unknown[]>)[table] = table === 'offices' ? input : [...input];
      continue;
    }
    const merged = mergeTableFacts(
      table,
      input as readonly (BOffice & { source_key: string })[],
      grouped,
      (row, field) => {
        const value = (row as unknown as Record<string, unknown>)[field];
        const origin = origins.get(`${table}|${row.source_key}`);
        if (value === null || value === undefined || origin === undefined) {
          return null;
        }
        // When seat count is unknown, seats=1 is a placeholder and must not compete with facts.
        if (
          table === 'offices' &&
          field === 'seats' &&
          (row.seats_known === false || row.seat_count_known === false)
        ) {
          return null;
        }
        return metaToEvidence(
          table,
          origin.origin,
          value,
          row.field_meta[field],
          origin.finishedAt,
        );
      },
      now,
      OPTIONAL_COLUMNS[table],
    );
    const before = new Map<string, { source_key: string }>();
    for (const row of input as readonly { source_key: string }[]) {
      if (rowsWithFacts.has(row.source_key)) before.set(row.source_key, row);
    }
    (out as Record<MetaTable, unknown[]>)[table] = merged.rows.map((row) => {
      if (!rowsWithFacts.has(row.source_key)) return row;
      let fieldMeta = row.field_meta;
      for (const [field, meta] of Object.entries(row.field_meta)) {
        const evidence = grouped.get(factKey({ table, key: row.source_key, field }));
        if (evidence === undefined) continue;
        const own = before.get(row.source_key) as Record<string, unknown> | undefined;
        // Only when the owning stage gave no value: the estimate is then the field's only evidence.
        if (own?.[field] !== null && own?.[field] !== undefined) continue;
        const fixed = estimateUrl(meta, evidence);
        if (fixed !== meta) fieldMeta = { ...fieldMeta, [field]: fixed };
      }
      let nextRow = fieldMeta === row.field_meta ? row : { ...row, field_meta: fieldMeta };
      if (
        table === 'offices' &&
        grouped.has(factKey({ table: 'offices', key: row.source_key, field: 'seats' }))
      ) {
        const officeRow = nextRow;
        const prior = before.get(row.source_key) as BOffice | undefined;
        const seatsEvidence =
          grouped.get(factKey({ table: 'offices', key: row.source_key, field: 'seats' })) ?? [];
        const pageOnlySeats =
          seatsEvidence.length > 0 && seatsEvidence.every((e) => PAGE_SEATS_KINDS.has(e.kind));
        const verifiedWholeBodySize =
          prior !== undefined &&
          isWholeBoardOffice(prior) &&
          prior.body_size !== null &&
          prior.body_size > 1 &&
          ((!prior.placeholder &&
            prior.seats_known !== false &&
            prior.seat_count_known !== false &&
            prior.seats === prior.body_size) ||
            (officeRow.body_size !== null && officeRow.body_size > 1))
            ? prior.body_size
            : null;
        const smallerPageThanVerifiedBody =
          pageOnlySeats &&
          verifiedWholeBodySize !== null &&
          isValidSeatCount(officeRow.seats) &&
          officeRow.seats < verifiedWholeBodySize;
        if (smallerPageThanVerifiedBody && prior !== undefined) {
          count(dropped, 'seats_page_smaller_than_body');
          const restoredMeta = { ...officeRow.field_meta };
          if (prior.field_meta['seats'] === undefined) {
            delete restoredMeta['seats'];
          } else {
            restoredMeta['seats'] = prior.field_meta['seats'];
          }
          nextRow = {
            ...officeRow,
            seats: prior.seats,
            ...(prior.seats_known === false ? { seats_known: false } : {}),
            ...(prior.seat_count_known === false ? { seat_count_known: false } : {}),
            field_meta: restoredMeta,
          };
        } else if (isValidSeatCount(officeRow.seats)) {
          if (officeRow.seats_known === false || officeRow.seat_count_known === false) {
            const cleared = { ...officeRow };
            delete cleared.seats_known;
            delete cleared.seat_count_known;
            nextRow = cleared;
          }
        } else if (prior !== undefined && isValidSeatCount(prior.seats)) {
          const restoredMeta = { ...officeRow.field_meta };
          if (prior.field_meta['seats'] === undefined) {
            delete restoredMeta['seats'];
          } else {
            restoredMeta['seats'] = prior.field_meta['seats'];
          }
          nextRow = { ...officeRow, seats: prior.seats, field_meta: restoredMeta };
        }
      }
      return nextRow;
    });
    conflicts += merged.conflicts.length;
  }
  const holders = mergeHolderFacts(rows.officeholders, grouped, now);
  out.officeholders = holders.rows;
  conflicts += holders.conflicts;
  // A local fact can win a single field. Never combine its amount with a register's
  // daily period or its annual figure with a stipend. Retain the register history.
  if (daily.size) {
    out.offices = out.offices.map((office) => {
      const prior = daily.get(office.source_key);
      if (!prior) return office;
      const fields = ['pay_period', 'pay_kind', 'pay_amount_cents', 'pay_annual_cents'] as const;
      if (fields.every((field) => office[field] === prior[field])) return office;
      const proof = prior.field_meta['pay_amount_cents'];
      const mixed = fields.filter((field) => {
        const merged = office.field_meta[field];
        return (
          office[field] !== null &&
          merged?.source_url === proof?.source_url &&
          merged?.quote === proof?.quote
        );
      });
      if (!mixed.length) return office;
      count(dropped, 'daily_pay_mixed_proofs');
      const safe = { ...office, field_meta: withoutMeta(office.field_meta, mixed) };
      for (const field of mixed) safe[field] = null;
      return safe;
    });
  }
  out.offices = dropPlaceholderValues(out.offices, facts, origins, dropped);
  return { rows: out, conflicts, dropped };
}

function hasHighCodeUnit(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    if (value.charCodeAt(i) >= 0xd800) return true;
  }
  return false;
}

function bytes(a: string, b: string): number {
  if (a === b) return 0;
  if (!hasHighCodeUnit(a) && !hasHighCodeUnit(b)) {
    return a < b ? -1 : 1;
  }
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/**
 * PIPE-deadline-notices over one state's assembled rows, before `mergeFacts`: each state's notices
 * settle its tracks and election dates, the state's elections and tracks are replaced and the
 * created ones appended. `stage4FinishedAt` is by state. `settled` lists the fact keys of the
 * election dates resolved here, for `freshenRows`.
 */
export function applyDeadlineNotices(
  rows: AssembledRows,
  notices: readonly NoticeRow[],
  today: string,
  now: Date,
  stage4FinishedAt: ReadonlyMap<string, string>,
): {
  rows: AssembledRows;
  counts: Record<string, number>;
  settled: readonly string[];
  heldRows: readonly HeldRow[];
} {
  if (notices.length === 0) return { rows, counts: {}, settled: [], heldRows: [] };
  const jurisdictions = new Map(rows.jurisdictions.map((row) => [row.source_key, row]));
  const offices = new Map<string, NoticeOffice>();
  const officeState = new Map<string, string>();
  for (const office of rows.offices) {
    const jurisdiction = jurisdictions.get(office.jurisdiction_key);
    if (jurisdiction === undefined) continue;
    offices.set(office.slug, {
      jurisdictionKey: office.jurisdiction_key,
      jurisdictionKind: jurisdiction.kind,
      partisan: office.partisan,
      state: jurisdiction.state,
    });
    officeState.set(office.slug, jurisdiction.state);
  }
  const states = [...new Set(officeState.values())].sort(bytes);
  const electionState = new Map(
    rows.elections.map((election) => [election.source_key, officeState.get(election.office_key)]),
  );
  const counts: Record<string, number> = {};
  const settled: string[] = [];
  const heldRows: HeldRow[] = [];
  const elections: BElection[] = rows.elections.filter(
    (election) => electionState.get(election.source_key) === undefined,
  );
  const tracks: BFilingTrack[] = rows.filing_tracks.filter(
    (track) => electionState.get(track.election_key) === undefined,
  );
  const created: { elections: BElection[]; tracks: BFilingTrack[] } = { elections: [], tracks: [] };
  for (const state of states) {
    const stateElections = rows.elections.filter(
      (election) => electionState.get(election.source_key) === state,
    );
    const result = settleDeadlineNotices({
      today,
      now,
      elections: stateElections,
      tracks: rows.filing_tracks.filter((track) => electionState.get(track.election_key) === state),
      offices: new Map([...offices].filter(([, office]) => office.state === state)),
      notices,
      stage4FinishedAt: stage4FinishedAt.get(state) ?? now.toISOString(),
    });
    appendAll(elections, result.elections);
    appendAll(tracks, result.tracks);
    appendAll(created.elections, result.createdElections);
    appendAll(created.tracks, result.createdTracks);
    for (const [name, value] of Object.entries(result.counts)) {
      counts[name] = (counts[name] ?? 0) + value;
    }
    for (const key of result.settledElectionDates) {
      settled.push(factKey({ table: 'elections', key, field: 'election_date' }));
    }
    appendAll(heldRows, result.heldRows);
  }
  // Rows keep the order they came in; the writer sorts every file by key.
  const order = new Map(rows.elections.map((election, i) => [election.source_key, i]));
  const trackOrder = new Map(rows.filing_tracks.map((track, i) => [track.source_key, i]));
  elections.sort((a, b) => (order.get(a.source_key) ?? 0) - (order.get(b.source_key) ?? 0));
  tracks.sort((a, b) => (trackOrder.get(a.source_key) ?? 0) - (trackOrder.get(b.source_key) ?? 0));
  return {
    rows: {
      ...rows,
      elections: [...elections, ...created.elections],
      filing_tracks: [...tracks, ...created.tracks],
    },
    counts,
    settled,
    heldRows,
  };
}

function stale(checkedAt: string, now: Date): boolean {
  return now.getTime() - Date.parse(checkedAt) > FRESHNESS_DAYS * MS_PER_DAY;
}

function dropOne(level: Confidence): Confidence {
  return level === 'high' ? 'medium' : 'low';
}

/** One level down (high to medium, medium to low) when `now - checked_at` exceeds 180 days. */
export function applyFreshness(meta: FieldMetaRow, now: Date): FieldMetaRow {
  return stale(meta.checked_at, now) ? { ...meta, confidence: dropOne(meta.confidence) } : meta;
}

function freshMap(
  table: MetaTable,
  key: string,
  map: Record<string, FieldMetaRow>,
  merged: ReadonlySet<string>,
  now: Date,
): Record<string, FieldMetaRow> {
  let out: Record<string, FieldMetaRow> | null = null;
  for (const [field, meta] of Object.entries(map)) {
    const next = merged.has(factKey({ table, key, field })) ? meta : applyFreshness(meta, now);
    if (out !== null) {
      out[field] = next;
    } else if (next !== meta) {
      out = { ...map, [field]: next };
    }
  }
  return out ?? map;
}

/**
 * Freshness once per bundle: every `field_meta` entry the merge did not produce (those of the
 * fields `facts` name, and the `settled` keys of `applyDeadlineNotices`, were resolved with
 * freshness already), and the row confidence of every office power and filing track.
 */
export function freshenRows(
  rows: AssembledRows,
  facts: readonly Fact[],
  now: Date,
  settled: readonly string[] = [],
): AssembledRows {
  const merged = new Set(settled);
  for (const fact of currentFacts(facts)) merged.add(factKey(fact));
  const out: AssembledRows = { ...rows };
  for (const table of META_TABLES) {
    (out as Record<MetaTable, unknown[]>)[table] = rows[table].map((row) => {
      const nextMeta = freshMap(table, row.source_key, row.field_meta, merged, now);
      return nextMeta === row.field_meta ? row : { ...row, field_meta: nextMeta };
    });
  }
  out.filing_tracks = out.filing_tracks.map((track) =>
    stale(track.checked_at, now) ? { ...track, confidence: dropOne(track.confidence) } : track,
  );
  out.office_powers = rows.office_powers.map((power) =>
    power.checked_at !== null && stale(power.checked_at, now)
      ? { ...power, confidence: dropOne(power.confidence) }
      : power,
  );
  return out;
}

/** `fits_day_job` from full time, hours a week and meeting times (L-fits-day-job, D-500). */
export function deriveFitsDayJob(office: BOffice): BOffice {
  const next = fitsDayJob(office.full_time, office.hours_per_week, office.meeting_times);
  return next === office.fits_day_job ? office : { ...office, fits_day_job: next };
}

type Dropped = Record<string, number>;

function count(dropped: Dropped, name: string): void {
  dropped[name] = (dropped[name] ?? 0) + 1;
}

function withoutMeta(
  map: Record<string, FieldMetaRow>,
  fields: readonly string[],
): Record<string, FieldMetaRow> {
  const out: Record<string, FieldMetaRow> = {};
  for (const [field, meta] of Object.entries(map)) {
    if (!fields.includes(field)) {
      out[field] = meta;
    }
  }
  return out;
}

function dropOfficeValues(
  office: BOffice,
  refs: ReadonlyMap<string, OfficeRefRow>,
  dropped: Dropped,
): BOffice {
  let row = office;
  const drop = (check: string, fields: readonly (keyof BOffice)[]) => {
    count(dropped, `plausibility_dropped:${check}`);
    const next: Record<string, unknown> = { ...row };
    for (const field of fields) next[field] = null;
    next['field_meta'] = withoutMeta(row.field_meta, fields);
    row = next as BOffice;
  };
  if (row.body_size !== null) {
    const failure = checkSeats({ seats: null, body_size: row.body_size, seats_up_next: null });
    if (failure !== null) drop(failure.check, ['body_size']);
  }
  const seatsUp = checkSeats({
    seats: null,
    body_size: row.body_size,
    seats_up_next: row.seats_up_next,
  });
  if (seatsUp !== null) drop(seatsUp.check, ['seats_up_next', 'vacant_seats_up_next']);
  if (
    row.vacant_seats_up_next !== null &&
    (row.seats_up_next === null ||
      row.vacant_seats_up_next > row.seats_up_next ||
      row.vacant_seats_up_next > row.seats)
  ) {
    drop('vacant_exceeds_seats_up', ['vacant_seats_up_next']);
  }
  if (row.term_years !== null) {
    const failure = checkTerm(row.term_years);
    if (failure !== null) drop(failure.check, ['term_years']);
  }
  if (row.hours_per_week !== null) {
    const failure = checkHours(row.hours_per_week);
    if (failure !== null) drop(failure.check, ['hours_per_week']);
  }
  const payRange = refs.get(row.slug)?.pay_range ?? null;
  for (let guard = 0; guard < 2; guard++) {
    const failure = checkPay(row, payRange);
    if (failure === null) break;
    drop(
      failure.check,
      failure.check === 'pay_per_day'
        ? ['pay_amount_cents', 'pay_period', 'pay_kind']
        : failure.check === 'pay_per_meeting'
          ? ['pay_amount_cents']
          : ['pay_annual_cents'],
    );
  }
  if (row.filing_fee_cents !== null) {
    const failure = checkFee(row.filing_fee_cents);
    if (failure !== null) drop(failure.check, ['filing_fee_cents']);
  }
  // A signature count of 0 is a real zero: the rule is of kind `none`.
  if (row.signatures_required !== null && row.signatures_required !== 0) {
    const failure = checkSignatures(row.signatures_required, null);
    if (failure !== null) drop(failure.check, ['signatures_required']);
  }
  return row;
}

const TRACK_DATE_FIELD: Readonly<Record<string, readonly (keyof BFilingTrack)[]>> = {
  closes_before_election: ['closes_on', 'closes_time'],
  opens_before_closes: ['opens_on'],
  petition_due_before_election: ['petition_due'],
  petition_opens_before_due: ['petition_opens'],
};

function dropTrackValues(
  track: BFilingTrack,
  electionDate: string,
  dropped: Dropped,
): BFilingTrack {
  let row = track;
  const drop = (check: string, fields: readonly (keyof BFilingTrack)[]) => {
    count(dropped, `plausibility_dropped:${check}`);
    const next: Record<string, unknown> = { ...row };
    for (const field of fields) next[field] = null;
    next['field_meta'] = withoutMeta(row.field_meta, fields);
    row = next as BFilingTrack;
  };
  for (let guard = 0; guard < 4; guard++) {
    const failure = checkTrackDates(row, electionDate);
    if (failure === null) break;
    drop(failure.check, TRACK_DATE_FIELD[failure.check] ?? []);
  }
  if (row.fee_cents !== null) {
    const failure = checkFee(row.fee_cents);
    if (failure !== null) drop(failure.check, ['fee_cents']);
  }
  if (row.signatures !== null && row.signatures !== 0) {
    const failure = checkSignatures(row.signatures, null);
    if (failure !== null) drop(failure.check, ['signatures']);
  }
  return row;
}

function trackDates(track: BFilingTrack): string[] {
  return [track.opens_on, track.closes_on, track.petition_opens, track.petition_due].filter(
    (date): date is string => date !== null,
  );
}

/**
 * PIPE-plausibility on every value: a failing nullable value becomes null and loses its proof
 * (`plausibility_dropped:<check>`); a seat count outside 1 to 1,000 drops the office with its
 * powers, elections, tracks and holders (`office_implausible`); an election date more than five
 * years before `today` or more than max(5, its office's term_years + 1) years after drops that
 * election with its tracks, and a track date more than five years from `today` drops that track.
 *
 * Past elections (D-1024): each certified result since 2018 of a kept office whose election the
 * rows lack gives that election a row (`historyElections`), and an election with a certified result
 * has no earliest date, so the results history keeps its elections whatever their age.
 */
export function applyPlausibility(
  rows: AssembledRows,
  refs: ReadonlyMap<string, OfficeRefRow>,
  today: string,
): { rows: AssembledRows; dropped: Record<string, number> } {
  const dropped: Dropped = {};
  const offices: BOffice[] = [];
  const droppedOffices = new Set<string>();
  for (const office of rows.offices) {
    if (checkSeats({ seats: office.seats, body_size: null, seats_up_next: null }) !== null) {
      count(dropped, 'office_implausible');
      droppedOffices.add(office.source_key);
      continue;
    }
    offices.push(dropOfficeValues(office, refs, dropped));
  }
  // Only rows of a dropped office or election go with it; a dangling key is left for the integrity check.
  const termYearsByOffice = new Map(offices.map((o) => [o.source_key, o.term_years]));
  const certified = certifiedElectionKeys(rows.results);
  const past = historyElections({
    results: rows.results,
    elections: rows.elections,
    officeKeys: new Set(offices.map((o) => o.source_key)),
  });
  const elections: BElection[] = [];
  const droppedElections = new Set<string>();
  for (const election of [...rows.elections, ...past]) {
    if (droppedOffices.has(election.office_key)) {
      droppedElections.add(election.source_key);
      continue;
    }
    const termYears = termYearsByOffice.get(election.office_key) ?? null;
    if (
      checkElectionDateInRange(
        election.election_date,
        today,
        termYears,
        certified.has(election.source_key),
      ) !== null
    ) {
      count(dropped, 'plausibility_dropped:date_in_range');
      droppedElections.add(election.source_key);
      continue;
    }
    elections.push(election);
  }
  const electionDates = new Map(elections.map((e) => [e.source_key, e.election_date]));
  const tracks: BFilingTrack[] = [];
  for (const track of rows.filing_tracks) {
    if (droppedElections.has(track.election_key)) continue;
    if (trackDates(track).some((date) => checkDateInRange(date, today) !== null)) {
      count(dropped, 'plausibility_dropped:date_in_range');
      continue;
    }
    const electionDate = electionDates.get(track.election_key);
    tracks.push(electionDate === undefined ? track : dropTrackValues(track, electionDate, dropped));
  }
  // A lean is a share of the vote in points: outside -100 to 100 it is dropped with its basis.
  const districts = rows.districts.map((district) => {
    if (district.lean === null || (district.lean >= -LEAN_LIMIT && district.lean <= LEAN_LIMIT)) {
      return district;
    }
    count(dropped, 'plausibility_dropped:lean_range');
    return {
      ...district,
      lean: null,
      lean_basis: null,
      field_meta: withoutMeta(district.field_meta, ['lean', 'lean_basis']),
    };
  });
  return {
    rows: {
      ...rows,
      districts,
      offices,
      office_pay_years:
        droppedOffices.size === 0
          ? rows.office_pay_years
          : rows.office_pay_years.filter((row) => !droppedOffices.has(row.office_key)),
      office_powers:
        droppedOffices.size === 0
          ? rows.office_powers
          : rows.office_powers.filter((power) => !droppedOffices.has(power.office_key)),
      elections,
      filing_tracks: tracks,
      officeholders:
        droppedOffices.size === 0
          ? rows.officeholders
          : rows.officeholders.filter((holder) => !droppedOffices.has(holder.office_key)),
      ...(rows.contact_points === undefined
        ? {}
        : {
            contact_points:
              droppedOffices.size === 0
                ? rows.contact_points
                : rows.contact_points.filter(
                    (point) =>
                      point.owner_kind !== 'office' || !droppedOffices.has(point.owner_key),
                  ),
          }),
    },
    dropped,
  };
}

// ---------------------------------------------------------------------------------------------
// The precinct ramp (PIPE-bundle-writer step 4, PIPE-precincts, D-318)

/** A bundle's precinct offices may stand at most this many above the previous full bundle's. */
export const PRECINCT_RAMP_PER_BUNDLE = 60_000;

const ELECTION_BOARD_OFFICE_TYPE = 'county-clerk';
const PARTY_STATE = /^party:([A-Z]{2}):/;
const STATE_CODE_BY_FIPS: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((row) => [row.fips, row.code]),
);

/** The previous published full bundle's precinct offices: their count P and the states they are in. */
export type PreviousPrecincts = {
  readonly nycMap?: true;
  readonly washingtonMap?: true;
  readonly oregonCounties?: ReadonlySet<string>;
  readonly precinctMapStates?: ReadonlySet<string>;
  readonly offices: number;
  readonly states: ReadonlySet<string>;
};

/** What the ramp did, for the `precinct_ramp` check. */
export type PrecinctRamp = {
  /** P, the previous full bundle's precinct offices. */
  readonly previous: number;
  /** The precinct offices this bundle carries. */
  readonly bundle: number;
  /** In rollout order. */
  readonly admitted: readonly string[];
  /** The rollout states whose precinct seats wait for a later bundle, in rollout order. */
  readonly held: readonly string[];
};

/** A published full bundle whose offices the ramp must read and cannot. */
export class PreviousBundleUnreadable extends Error {
  override readonly name = 'PreviousBundleUnreadable';
}

/** A precinct committee or precinct election-board office on a voting district / state precinct. */
export function isPrecinctOffice(
  office: Pick<BOffice, 'office_type_id' | 'district_key'>,
): boolean {
  return (
    (office.office_type_id === PRECINCT_OFFICE_TYPE ||
      office.office_type_id === ELECTION_BOARD_OFFICE_TYPE) &&
    precinctDistrictKey(office.district_key)
  );
}

function precinctOfficeState(
  office: Pick<BOffice, 'jurisdiction_key' | 'district_key'>,
): string | undefined {
  const fromParty = PARTY_STATE.exec(office.jurisdiction_key)?.[1];
  if (fromParty !== undefined) return fromParty;
  const parsed = parseStatePrecinctKey(office.district_key);
  if (parsed !== null) return parsed.state;
  if (office.district_key.startsWith('tiger:vtd:')) {
    return STATE_CODE_BY_FIPS.get(
      office.district_key.slice('tiger:vtd:'.length, 'tiger:vtd:'.length + 2),
    );
  }
  return undefined;
}

const PublishedOfficeSchema = z.looseObject({
  office_type_id: z.string(),
  district_key: z.string(),
  jurisdiction_key: z.string(),
});

/**
 * P and its states, from the `offices` file of the full bundle the full pointer names, read through
 * the bucket and checked against the manifest's hash. No pointer: none (the first bundle). A
 * pointer whose manifest or offices file cannot be read throws PreviousBundleUnreadable, since the
 * ramp would otherwise drop the states that bundle carries.
 */
export async function previousPrecincts(
  ctx: Pick<RunContext, 'bucket'>,
): Promise<PreviousPrecincts> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) {
    return { offices: 0, states: new Set() };
  }
  const manifest = await ctx.bucket.getJson(pointer.manifest, BundleManifestSchema);
  if (manifest === null) {
    throw new PreviousBundleUnreadable(`the full bundle ${pointer.version} has no manifest`);
  }
  const entries = manifest.files.filter((file) => file.name === 'offices');
  if (entries.length === 0) {
    throw new PreviousBundleUnreadable(`the full bundle ${manifest.version} lists no offices file`);
  }
  let offices = 0;
  let nycMap = false;
  let washingtonMap = false;
  const oregonCounties = new Set<string>();
  const precinctMapStates = new Set<string>();
  const states = new Set<string>();
  for (const entry of entries) {
    const bytes = await ctx.bucket.getBytes(bucketKeys.bundleFile(manifest.version, entry.path));
    if (bytes === null || createHash('sha256').update(bytes).digest('hex') !== entry.sha256) {
      throw new PreviousBundleUnreadable(
        `the offices file of the full bundle ${manifest.version} is missing or changed`,
      );
    }
    for await (const row of readNdjsonGz(
      Readable.from([Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)]),
      PublishedOfficeSchema,
    )) {
      if (!isPrecinctOffice(row)) continue;
      offices += 1;
      const state = precinctOfficeState(row);
      if (state !== undefined) states.add(state);
      if (state === 'NY' && cityEd(row.district_key)) nycMap = true;
      if (state === 'WA' && washingtonPrecinct(row.district_key)) washingtonMap = true;
      if (state === 'OR') {
        const county = oregonPrecinct(row.district_key)?.map.county;
        if (county) oregonCounties.add(county);
      }
      if (
        row.office_type_id === PRECINCT_OFFICE_TYPE &&
        state !== undefined &&
        state !== 'NY' &&
        state !== 'WA' &&
        state !== 'OR' &&
        state !== 'TX'
      ) {
        const parsed = parseStatePrecinctKey(row.district_key);
        if (parsed !== null && parsed.state === state) precinctMapStates.add(state);
      }
    }
  }
  return {
    offices,
    states,
    ...(nycMap ? { nycMap: true as const } : {}),
    ...(washingtonMap ? { washingtonMap: true as const } : {}),
    ...(oregonCounties.size ? { oregonCounties } : {}),
    ...(precinctMapStates.size ? { precinctMapStates } : {}),
  };
}

/** One state's rows without the given offices (with their dependants) and the districts `dropDistrict` names. */
function withoutForm(
  state: AssembledState,
  offices: ReadonlySet<string>,
  dropDistrict: (key: string) => boolean,
  onDroppedKeys?: (gone: Readonly<Record<string, ReadonlySet<string>>>) => void,
): AssembledState {
  const { rows } = state;
  const districts = new Set(
    rows.districts.filter((d) => dropDistrict(d.source_key)).map((d) => d.source_key),
  );
  if (offices.size === 0 && districts.size === 0) return state;
  const elections = new Set(
    rows.elections.filter((e) => offices.has(e.office_key)).map((e) => e.source_key),
  );
  const tracks = new Set(
    rows.filing_tracks.filter((t) => elections.has(t.election_key)).map((t) => t.source_key),
  );
  const powers = new Set(
    rows.office_powers.filter((p) => offices.has(p.office_key)).map((p) => p.source_key),
  );
  const holders = new Set(
    rows.officeholders.filter((h) => offices.has(h.office_key)).map((h) => h.source_key),
  );
  const gone: Readonly<Record<string, ReadonlySet<string>>> = {
    offices,
    elections,
    filing_tracks: tracks,
    office_powers: powers,
    officeholders: holders,
    districts,
  };
  onDroppedKeys?.(gone);
  return {
    ...state,
    rows: {
      ...rows,
      districts: rows.districts.filter((d) => !districts.has(d.source_key)),
      district_fallbacks: rows.district_fallbacks.filter((d) => !districts.has(d.district_key)),
      ...(rows.district_registrations === undefined
        ? {}
        : {
            district_registrations: rows.district_registrations.filter(
              (row) => !districts.has(row.district_key),
            ),
          }),
      offices: rows.offices.filter((o) => !offices.has(o.source_key)),
      office_pay_years: rows.office_pay_years.filter((row) => !offices.has(row.office_key)),
      office_powers: rows.office_powers.filter((p) => !powers.has(p.source_key)),
      elections: rows.elections.filter((e) => !elections.has(e.source_key)),
      filing_tracks: rows.filing_tracks.filter((t) => !tracks.has(t.source_key)),
      officeholders: rows.officeholders.filter((h) => !holders.has(h.source_key)),
      results: rows.results.filter((r) => !offices.has(r.office_key)),
      ...(rows.contact_points === undefined
        ? {}
        : {
            contact_points: rows.contact_points.filter(
              (point) => point.owner_kind !== 'office' || !offices.has(point.owner_key),
            ),
          }),
    },
    facts: state.facts.filter((fact) => gone[fact.table]?.has(fact.key) !== true),
  };
}

/**
 * A3's precinct ramp over the assembled states. A state's precinct form (its `tiger:vtd:`
 * districts and geometry rows, and the offices whose ref is marked `precinct`, with their powers,
 * elections, tracks and facts) is kept when the previous full bundle carried the state; the other
 * states of `rollout` are taken in its order while the running total of precinct offices, those of
 * the carried states first, stays at most `previous.offices + perBundle`, and from the first state
 * refused every later one waits too. A state whose precinct form is kept loses its county form (the
 * offices marked `county`); every other state keeps its county form and loses its precinct form, so
 * the two forms of one county never reach one bundle. The marker itself stays in the refs.
 *
 * With `holdFailedMaps` a map that fails its check is held alone (`heldMaps`) and stops nothing. Where
 * the previous bundle carried it, none of its rows are kept, for the older ones to come back
 * (`restoreHeldMaps`), and no further state is taken in; elsewhere its seats stay in their county form.
 */
export function applyPrecinctRamp(
  assembled: Assembled,
  rollout: readonly string[],
  previous: PreviousPrecincts,
  perBundle: number = PRECINCT_RAMP_PER_BUNDLE,
  precinctMaps: readonly StatePrecinctMapCheckSpec[] = DEFAULT_STATE_PRECINCT_MAPS,
  opts: {
    readonly holdFailedMaps?: boolean;
    readonly consumeAssembled?: boolean;
    /** Called per state when precinct ramp drops rows, so spilled facts can apply the exact same filter. */
    readonly onStateDroppedKeys?: (
      state: string,
      gone: Readonly<Record<string, ReadonlySet<string>>>,
    ) => void;
  } = {},
): {
  assembled: Assembled;
  ramp: PrecinctRamp;
  droppedOffices: ReadonlySet<string>;
  heldMaps: readonly HeldPrecinctMap[];
} {
  const heldMaps: HeldPrecinctMap[] = [];
  const runMapCheck = <T>(map: PrecinctMap, carried: boolean, check: () => T, fallback: T): T => {
    if (opts.holdFailedMaps !== true) {
      return check();
    }
    try {
      return check();
    } catch (error) {
      heldMaps.push({
        state: map.state,
        rule:
          error instanceof Error && error.message !== '' ? error.message : 'precinct_map_invalid',
        map,
        restore: carried,
      });
      return fallback;
    }
  };
  runMapCheck(
    NEW_YORK_CITY,
    previous.states.has('NY'),
    () => {
      checkCityMap(assembled, previous.nycMap === true);
    },
    undefined,
  );
  runMapCheck(
    WASHINGTON,
    previous.states.has('WA'),
    () => {
      checkWashingtonMap(assembled, previous.washingtonMap === true);
    },
    undefined,
  );
  checkStatePrecinctMaps(
    assembled,
    previous.precinctMapStates ?? new Set(),
    precinctMaps,
    (spec, check) =>
      runMapCheck(registeredMap(spec), previous.states.has(spec.state), check, false),
  );
  const texasReady = runMapCheck(
    TEXAS,
    previous.states.has('TX'),
    () => checkTexasMap(assembled, previous.states.has('TX')),
    false,
  );
  const oregonBefore =
    previous.oregonCounties ?? new Set(previous.states.has('OR') ? [MULTNOMAH.county] : []);
  const oregonReady = checkedOregonCounties(assembled, oregonBefore, (county, check) =>
    runMapCheck(oregonCounty(county), oregonBefore.has(county), check, false),
  );
  const mapGoesBack = heldMaps.some((held) => held.restore);
  const waiting = heldMaps.filter((held) => !held.restore);
  // Oregon's maps wait one by one; another map waits with the precinct seats of its state.
  const waitingStates = new Set(
    waiting.map(({ state }) => state).filter((state) => state !== 'OR'),
  );
  const retainMap = (key: string) => {
    const local = oregonPrecinct(key);
    return !local || oregonReady.has(local.map.county);
  };
  const formOf = (office: BOffice) => assembled.officeRefs.get(office.slug)?.ramp;
  const precinctCount = new Map(
    assembled.states.map((s) => [
      s.state,
      s.rows.offices.filter((office) => formOf(office) === 'precinct').length,
    ]),
  );
  const admitted = new Set<string>();
  let total = 0;
  for (const state of previous.states) {
    if (!precinctCount.has(state)) continue;
    admitted.add(state);
    total += precinctCount.get(state) ?? 0;
  }
  const limit = previous.offices + perBundle;
  const held: string[] = [];
  for (const state of rollout) {
    if (
      admitted.has(state) ||
      waitingStates.has(state) ||
      !precinctCount.has(state) ||
      (state === 'TX' && !texasReady) ||
      (state === 'OR' && oregonReady.size === 0)
    )
      continue;
    const n = precinctCount.get(state) ?? 0;
    // How many offices a map that goes back has is not known here.
    if (held.length === 0 && !mapGoesBack && total + n <= limit) {
      admitted.add(state);
      total += n;
    } else {
      held.push(state);
    }
  }
  const geometry = new Map<string, readonly BGeometry[]>();
  const droppedOffices = new Set<string>();
  const mutableStates =
    opts.consumeAssembled === true ? (assembled.states as (AssembledState | undefined)[]) : null;
  const mutableGeometry =
    opts.consumeAssembled === true
      ? (assembled.geometry as Map<string, readonly BGeometry[]>)
      : null;
  const states: AssembledState[] = [];
  for (let i = 0; i < assembled.states.length; i += 1) {
    const state = assembled.states[i];
    if (state === undefined) continue;
    const keep = admitted.has(state.state);
    const drop: 'precinct' | 'county' = keep ? 'county' : 'precinct';
    const own = heldMaps.filter((held) => held.state === state.state);
    const isDropped = (office: BOffice) => {
      const map = own.find((held) => isOfMap(held.map, office));
      if (map?.restore === true) return true;
      return formOf(office) === (map === undefined ? drop : 'precinct');
    };
    const offices = new Set(state.rows.offices.filter(isDropped).map((o) => o.source_key));
    for (const officeKey of offices) droppedOffices.add(officeKey);
    const dropDistrict = (key: string) =>
      (!keep && precinctDistrictKey(key)) || own.some((held) => held.map.district(key));
    const origGeometry = assembled.geometry.get(state.state);
    if (origGeometry !== undefined) {
      let nextGeometry =
        !keep || own.length > 0
          ? origGeometry.filter((row) => !dropDistrict(row.source_key))
          : origGeometry;
      if (keep && state.state === 'OR') {
        nextGeometry = nextGeometry.filter((r) => retainMap(r.source_key));
      }
      geometry.set(state.state, nextGeometry);
      if (mutableGeometry !== null) mutableGeometry.delete(state.state);
    }
    const result = withoutForm(
      state,
      offices,
      dropDistrict,
      opts.onStateDroppedKeys === undefined
        ? undefined
        : (gone) => {
            opts.onStateDroppedKeys?.(state.state, gone);
          },
    );
    // S01 may contain a newly reviewed county while S04 still carries county offices.
    states.push(
      keep && state.state === 'OR'
        ? {
            ...result,
            rows: {
              ...result.rows,
              districts: result.rows.districts.filter((d) => retainMap(d.source_key)),
            },
          }
        : result,
    );
    if (mutableStates !== null) mutableStates[i] = undefined;
  }
  for (const [key, geom] of assembled.geometry) {
    if (!geometry.has(key)) geometry.set(key, geom);
  }
  if (mutableGeometry !== null) mutableGeometry.clear();
  return {
    assembled: { ...assembled, states, geometry },
    ramp: {
      previous: previous.offices,
      bundle: total,
      admitted: rollout.filter((state) => admitted.has(state)),
      held,
    },
    droppedOffices,
    heldMaps,
  };
}

/** The correction loop's evidence for the merge, by the state of each report's office. */
export type FieldReportMerge = {
  /** The loop's state file; null when absent. */
  readonly state: FieldReportState | null;
  readonly facts: ReadonlyMap<string, readonly Fact[]>;
  readonly notices: ReadonlyMap<string, readonly NoticeRow[]>;
};

/**
 * Splits a pre-loaded `FieldReportState` into per-state facts and notices for the offices each
 * state carries.
 */
export function splitFieldReportMerge(
  state: FieldReportState | null,
  states: readonly Pick<AssembledState, 'state' | 'rows'>[],
): FieldReportMerge {
  const facts = new Map<string, readonly Fact[]>();
  const notices = new Map<string, readonly NoticeRow[]>();
  if (state === null) return { state, facts, notices };
  const officeState = new Map<string, string>();
  for (const assembled of states) {
    for (const office of assembled.rows.offices) officeState.set(office.slug, assembled.state);
  }
  const byState = new Map<string, FieldReportState['reports']>();
  for (const [id, record] of Object.entries(state.reports)) {
    const st = officeState.get(record.office_slug);
    if (st === undefined) continue;
    const reports = byState.get(st) ?? {};
    reports[id] = record;
    byState.set(st, reports);
  }
  for (const [st, reports] of byState) {
    const part: FieldReportState = { ...state, reports };
    facts.set(st, fieldReportFacts(part));
    notices.set(st, fieldReportNotices(part));
  }
  return { state, facts, notices };
}

/**
 * Reads `pipeline-state/field-reports/processed.json` (PIPE-field-report-loop "Into the bundle")
 * and splits its facts and notices by the state whose rows hold each report's office; a report on
 * an office no state holds adds nothing. An invalid file throws FieldReportStateError.
 */
export async function readFieldReportMerge(
  bucket: DataBucket,
  states: readonly Pick<AssembledState, 'state' | 'rows'>[],
): Promise<FieldReportMerge> {
  const state = await readFieldReportState(bucket);
  return splitFieldReportMerge(state, states);
}

/** The merged value of a row's column over the merged offices, elections and filing tracks. */
export function mergedValueOf(
  rows: Pick<AssembledRows, 'offices' | 'elections' | 'filing_tracks'>,
  neededKeys?: {
    readonly offices?: ReadonlySet<string>;
    readonly elections?: ReadonlySet<string>;
    readonly filing_tracks?: ReadonlySet<string>;
  },
): MergedValue {
  const index = <T extends { readonly source_key: string }>(
    list: readonly T[],
    only?: ReadonlySet<string>,
  ): Map<string, T> => {
    const out = new Map<string, T>();
    if (only !== undefined && only.size === 0) return out;
    for (const row of list) {
      if (only === undefined || only.has(row.source_key)) out.set(row.source_key, row);
    }
    return out;
  };
  const tables = {
    offices: index(rows.offices, neededKeys?.offices),
    elections: index(rows.elections, neededKeys?.elections),
    filing_tracks: index(rows.filing_tracks, neededKeys?.filing_tracks),
  };
  return (table, key, column) => {
    const row = tables[table].get(key) as Readonly<Record<string, unknown>> | undefined;
    if (row === undefined) return undefined;
    return row[column] ?? null;
  };
}

export {
  DIRECTORY_OUT_OF_SCOPE_ALARM_COUNT,
  STATE_HOLDER_DROP_ALARM_PERCENT,
  detectDirectoryReaderAlarms,
  detectStateHolderDropAlarms,
  detectStateHolderDrops,
  directoryReaderAlarmChecks,
  emitBundleDirectoryFunnelLogs,
  formatDirectoryReaderAlarmLine,
  previousStateHolderCounts,
  reconcileBundleDirectoryFunnel,
  stateHolderDropAlarmChecks,
  summarizeBundleDirectoryFunnel,
} from './directory-funnel.ts';
export type {
  BundleDirectoryFunnelRow,
  BundleDirectoryFunnelSummary,
  BundleStateFunnelInput,
  DirectoryReaderAlarm,
  DirectoryReaderAlarmCheck,
  DirectoryReaderAlarmKind,
  PreviousStateHolderCountsResult,
  PreviousStateHolderUnavailableReason,
  StateHolderDrop,
  StateHolderDropAlarmCheck,
} from './directory-funnel.ts';
