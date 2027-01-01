// PIPE-deadline-notices steps 2 to 4 (D-330, P8-22): stage 6's scraped notices settled against the
// computed tracks. Equal values give `basis: 'both'` at High; a different value is a
// `deadline_conflict` with both values shown and the earlier date kept at Low, so time left is never
// overstated; an unknown contest of a nonpartisan office is created from its notice (D-679).
import { classifyTurnout } from '@citizenrun/rules';
import type { TrackKind } from '@citizenrun/rules';
import {
  BElectionSchema,
  BFilingTrackSchema,
  IsoDateSchema,
  LocalTimeSchema,
} from '@citizenrun/shared';
import type { BElection, BFilingTrack, DeadlineConflict, FieldMetaRow } from '@citizenrun/shared';
import { contestRefKey, parseContestRefKey } from '../crawlers/refs.ts';
import { resolve } from '../lib/confidence.ts';
import type { Evidence } from '../lib/confidence.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { metaToEvidence } from '../stages/shared/evidence.ts';
import { schemaRule } from './row-hold.ts';
import type { HeldRow } from './row-hold.ts';

export type NoticeOffice = {
  readonly jurisdictionKey: string;
  readonly jurisdictionKind: string;
  readonly partisan: boolean | null;
  readonly state: string;
};

export type NoticeSettleInput = {
  readonly today: string;
  readonly now: Date;
  readonly elections: readonly BElection[];
  readonly tracks: readonly BFilingTrack[];
  /** By office slug. */
  readonly offices: ReadonlyMap<string, NoticeOffice>;
  readonly notices: readonly NoticeRow[];
  /** For the election's own evidence. */
  readonly stage4FinishedAt: string;
};

export type NoticeSettleResult = {
  readonly elections: readonly BElection[];
  readonly tracks: readonly BFilingTrack[];
  readonly createdElections: readonly BElection[];
  readonly createdTracks: readonly BFilingTrack[];
  readonly counts: Record<string, number>;
  /** The elections whose `field_meta.election_date` was resolved here, freshness applied. */
  readonly settledElectionDates: readonly string[];
  /** Rows held back or reverted because schema validation failed. */
  readonly heldRows: readonly HeldRow[];
};

/** The track column each deadline field of a notice settles. */
export const TRACK_FIELD = {
  filing_opens: 'opens_on',
  filing_closes: 'closes_on',
  filing_closes_time: 'closes_time',
} as const;

type DeadlineField = keyof typeof TRACK_FIELD;
type Column = (typeof TRACK_FIELD)[DeadlineField];

/** The order a track is picked in when a notice names an office (P8-21). */
const TRACK_ORDER: readonly TrackKind[] = [
  'nonpartisan',
  'party_primary',
  'independent',
  'write_in',
  'incumbent',
];

/** The most conflict entries one election carries (B-elections). */
const MAX_CONFLICTS = 20;

/**
 * Maximum days before an election a scraped notice's filing deadline may plausibly sit. Prevents
 * an undated or stale notice (for example a year-end 2026 deadline on a town page) from attaching
 * to or overwriting the computed filing deadline of an election more than a year away (such as an
 * April 2028 regular town election).
 */
export const MAX_FILING_LEAD_DAYS = 365;

/**
 * Maximum days a scraped filing open/close date may differ from a statute-computed date. Filters
 * mismatched notices from another cycle or unrelated deadline while preserving genuine early
 * primary or local filing shifts.
 */
export const MAX_COMPUTED_DRIFT_DAYS = 90;

/**
 * Matches scraped quotes about filling a vacant seat by appointment rather than filing for an
 * election.
 */
const APPOINTMENT_VACANCY_QUOTE_RE =
  /\b(?:application\s+deadline|letters?\s+of\s+interest|letters?\s+must\s+be\s+received|vacanc(?:y|ies)|appoint(?:ed|ing|ments?|s)?)\b/iu;

/** Election-filing terms that keep genuine special-election candidate filing notices. */
const ELECTION_FILING_QUOTE_RE =
  /\b(?:special\s+election|candidate\s+filing|declaration\s+of\s+candidacy|nomination\s+(?:papers?|petitions?)|file\s+for\s+(?:the\s+)?election)\b/iu;

function isAppointmentVacancyQuote(quote: string): boolean {
  return APPOINTMENT_VACANCY_QUOTE_RE.test(quote) && !ELECTION_FILING_QUOTE_RE.test(quote);
}

const DAY_MS = 86_400_000;

/** Whole calendar days from ISO date `earlier` to `later` (negative when `earlier > later`). */
function calendarDaysBetween(earlier: string, later: string): number {
  return Math.round(
    (Date.parse(`${later}T00:00:00Z`) - Date.parse(`${earlier}T00:00:00Z`)) / DAY_MS,
  );
}

/** True when a filing date sits more than MAX_FILING_LEAD_DAYS before the election date. */
function isTooEarlyForElection(date: string, electionDate: string): boolean {
  return calendarDaysBetween(date, electionDate) > MAX_FILING_LEAD_DAYS;
}

/** Every column of a track that holds a value and may take its proof from the top-level fields. */
const TRACK_VALUE_COLUMNS = [
  'opens_on',
  'closes_on',
  'closes_time',
  'petition_opens',
  'petition_due',
  'fee_cents',
  'signatures',
  'where_to_file',
] as const;

type Proof = {
  readonly source_url: string | null;
  readonly quote: string | null;
  readonly checked_at: string;
  readonly rule_citation: string | null;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function bump(counts: Record<string, number>, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/** Newest check first, then byte order of the URL and the unit: never input order. */
function newestFirst(a: NoticeRow, b: NoticeRow): number {
  return (
    byteOrder(b.checked_at, a.checked_at) ||
    byteOrder(a.url, b.url) ||
    byteOrder(a.unit_sha256, b.unit_sha256)
  );
}

function noticeOrder(a: NoticeRow, b: NoticeRow): number {
  return (
    byteOrder(a.ref_key, b.ref_key) ||
    byteOrder(a.field, b.field) ||
    byteOrder(a.url, b.url) ||
    byteOrder(a.unit_sha256, b.unit_sha256) ||
    byteOrder(a.value, b.value) ||
    byteOrder(a.checked_at, b.checked_at)
  );
}

function noticeEvidence(notice: NoticeRow): Evidence {
  return {
    kind: 'notice',
    value: notice.value,
    source_url: notice.url,
    quote: notice.quote,
    rule_citation: null,
    checked_at: notice.checked_at,
  };
}

/** A notice value in its column's canonical form, or null when it is not one. */
function validValue(column: Column | 'election_date', value: string): boolean {
  return column === 'closes_time'
    ? LocalTimeSchema.safeParse(value).success
    : IsoDateSchema.safeParse(value).success;
}

const KIND_ORDER: Readonly<Record<string, number>> = { general: 0, primary: 1 };

function kindRank(kind: string): number {
  return KIND_ORDER[kind] ?? 2;
}

/** General before primary, then the other kinds by name; then party, nulls first. */
function electionOrder(a: BElection, b: BElection): number {
  return (
    kindRank(a.kind) - kindRank(b.kind) ||
    byteOrder(a.kind, b.kind) ||
    (a.party === null ? (b.party === null ? 0 : -1) : b.party === null ? 1 : 0) ||
    byteOrder(a.party ?? '', b.party ?? '') ||
    byteOrder(a.source_key, b.source_key)
  );
}

function scopeMatches(
  scope: NonNullable<ReturnType<typeof parseContestRefKey>>['scope'],
  office: NoticeOffice,
): boolean {
  switch (scope.kind) {
    case 'state':
      return office.jurisdictionKey === `state:${office.state}`;
    case 'jurisdiction_kind':
      return office.jurisdictionKind === scope.value;
    case 'jurisdiction':
      return office.jurisdictionKey === scope.key;
  }
}

type TrackWork = {
  readonly original: BFilingTrack;
  track: BFilingTrack;
  readonly notices: Record<Column, NoticeRow[]>;
  /** How each column was settled: matched, scraped value kept, computed value kept. */
  readonly outcome: Partial<Record<Column, 'both' | 'scraped' | 'computed'>>;
};

function emptyNotices(): Record<Column, NoticeRow[]> {
  return { opens_on: [], closes_on: [], closes_time: [] };
}

function noticeProof(notice: NoticeRow): Proof {
  return {
    source_url: notice.url,
    quote: notice.quote,
    checked_at: notice.checked_at,
    rule_citation: null,
  };
}

function metaOf(proof: Proof, confidence: FieldMetaRow['confidence']): FieldMetaRow {
  const meta: FieldMetaRow = {
    source_url: proof.source_url,
    quote: proof.quote,
    confidence,
    checked_at: proof.checked_at,
  };
  if (proof.rule_citation !== null) meta.rule_citation = proof.rule_citation;
  return meta;
}

/** The computed proof of a column: its own field_meta entry, else the track's top-level proof. */
function computedProof(original: BFilingTrack, column: Column): Proof & { confidence: string } {
  const own = original.field_meta[column];
  if (own !== undefined) {
    return {
      source_url: own.source_url,
      quote: own.quote,
      checked_at: own.checked_at,
      rule_citation: own.rule_citation ?? original.rule_citation,
      confidence: own.confidence,
    };
  }
  return {
    source_url: original.source_url,
    quote: original.quote,
    checked_at: original.checked_at,
    rule_citation: original.rule_citation,
    confidence: original.confidence,
  };
}

/**
 * Before the top-level proof changes, every other column that holds a value and took its proof from
 * the top level gets that proof as its own field_meta entry, so it keeps its own source.
 */
function pinTopLevel(work: TrackWork): void {
  const { original } = work;
  const meta = { ...work.track.field_meta };
  for (const column of TRACK_VALUE_COLUMNS) {
    if (column === 'closes_on' || original[column] === null || meta[column] !== undefined) continue;
    meta[column] = metaOf(
      {
        source_url: original.source_url,
        quote: original.quote,
        checked_at: original.checked_at,
        rule_citation: original.rule_citation,
      },
      original.confidence,
    );
  }
  work.track = { ...work.track, field_meta: meta };
}

function setTopLevel(work: TrackWork, proof: Proof, confidence: FieldMetaRow['confidence']): void {
  pinTopLevel(work);
  work.track = {
    ...work.track,
    source_url: proof.source_url,
    quote: proof.quote,
    rule_citation: proof.rule_citation,
    checked_at: proof.checked_at,
    confidence,
  };
}

function setColumnMeta(work: TrackWork, column: Column, meta: FieldMetaRow): void {
  work.track = { ...work.track, field_meta: { ...work.track.field_meta, [column]: meta } };
}

function setValue(work: TrackWork, column: Column, value: string): void {
  if (column === 'opens_on' && work.track.opening_basis === 'not_set_by_law') {
    const next = { ...work.track, opens_on: value };
    delete next.opening_basis;
    work.track = next;
    return;
  }
  work.track = { ...work.track, [column]: value };
}

/** Distinct values with their notices, newest first; values in byte order (dates and times sort). */
function distinctValues(notices: readonly NoticeRow[]): [string, NoticeRow[]][] {
  const out = new Map<string, NoticeRow[]>();
  for (const notice of notices) {
    const list = out.get(notice.value) ?? [];
    list.push(notice);
    out.set(notice.value, list);
  }
  return [...out.entries()]
    .map(([value, list]): [string, NoticeRow[]] => [value, [...list].sort(newestFirst)])
    .sort(([a], [b]) => byteOrder(a, b));
}

type Settler = {
  readonly counts: Record<string, number>;
  readonly conflicts: Map<string, DeadlineConflict[]>;
  readonly heldRows: HeldRow[];
};

/** Settles one column of one track from its notices (D-330, P8-22, LR-2). */
function settleColumn(work: TrackWork, column: Column, electionKey: string, s: Settler): void {
  const rawNotices = work.notices[column];
  if (rawNotices.length === 0) return;
  const computed = work.original[column];
  const isTop = column === 'closes_on';

  let notices = rawNotices;
  if (computed !== null && (column === 'opens_on' || column === 'closes_on')) {
    const kept = rawNotices.filter(
      (row) => Math.abs(calendarDaysBetween(row.value, computed)) <= MAX_COMPUTED_DRIFT_DAYS,
    );
    const dropped = rawNotices.length - kept.length;
    if (dropped > 0) bump(s.counts, 'notice_unmatched', dropped);
    if (kept.length === 0) return;
    notices = kept;
  }

  const values = distinctValues(notices);
  const first = values[0];
  if (first === undefined) return;

  if (computed === null) {
    // No computed value: one scraped value is one grounded source; several keep the earliest, low.
    const [value, list] = first;
    const newest = list[0];
    if (newest === undefined) return;
    const confidence = values.length === 1 ? 'medium' : 'low';
    setValue(work, column, value);
    if (isTop) setTopLevel(work, noticeProof(newest), confidence);
    else setColumnMeta(work, column, metaOf(noticeProof(newest), confidence));
    work.outcome[column] = 'scraped';
    bump(s.counts, 'notice_filled');
    return;
  }

  if (values.length === 1 && first[0] === computed) {
    // Equal: the statute-computed value matched by a notice is High (PIPE-confidence).
    const newest = first[1][0];
    if (newest === undefined) return;
    const citation = computedProof(work.original, column).rule_citation;
    const proof: Proof = { ...noticeProof(newest), rule_citation: citation };
    if (isTop) setTopLevel(work, proof, 'high');
    else setColumnMeta(work, column, metaOf(proof, 'high'));
    work.outcome[column] = 'both';
    bump(s.counts, 'notice_matched');
    return;
  }

  // Different: one conflict per scraped value, the earliest value kept at Low, both shown.
  const own = computedProof(work.original, column);
  const list = s.conflicts.get(electionKey) ?? [];
  for (const [value, rows] of values) {
    if (value === computed) continue;
    const newest = rows[0];
    if (newest === undefined) continue;
    bump(s.counts, 'deadline_conflict');
    if (own.rule_citation === null) {
      bump(s.counts, 'conflict_no_citation');
      continue;
    }
    list.push({
      track: work.original.track,
      field: column,
      computed: { value: computed, rule_citation: own.rule_citation },
      scraped: {
        value,
        source_url: newest.url,
        quote: newest.quote,
        checked_at: newest.checked_at,
      },
    });
  }
  s.conflicts.set(electionKey, list);
  const earliest = first[0];
  if (byteOrder(earliest, computed) < 0) {
    const newest = first[1][0];
    if (newest === undefined) return;
    setValue(work, column, earliest);
    if (isTop) setTopLevel(work, noticeProof(newest), 'low');
    else setColumnMeta(work, column, metaOf(noticeProof(newest), 'low'));
    work.outcome[column] = 'scraped';
  } else {
    if (isTop) work.track = { ...work.track, confidence: 'low' };
    else setColumnMeta(work, column, metaOf(own, 'low'));
    work.outcome[column] = 'computed';
  }
}

/**
 * A local notice can be extracted twice against the two contest refs. When both quoted dates
 * reproduce the computed nonpartisan window, they need explicit write-in evidence to override a
 * different statutory write-in deadline. An independent source still goes through normal settlement.
 */
function dropRepeatedWindow(writeIn: TrackWork, ordinary: TrackWork, s: Settler): void {
  const regular = ordinary.original;
  if (
    regular.basis !== 'computed' ||
    writeIn.original.basis !== 'computed' ||
    regular.opens_on === null ||
    regular.closes_on === null ||
    writeIn.original.opens_on !== null ||
    writeIn.original.closes_on === null ||
    regular.closes_on === writeIn.original.closes_on
  ) {
    return;
  }

  const repeated = new Set<NoticeRow>();
  for (const close of writeIn.notices.closes_on) {
    if (close.ref_kind !== 'contest' || close.value !== regular.closes_on) continue;
    const key = parseContestRefKey(close.ref_key);
    if (key?.kind !== 'general' || key.scope.kind !== 'jurisdiction') continue;
    const regularKey = contestRefKey(key.date, key.kind, 'nonpartisan', key.scope);
    const sameUnit = (n: NoticeRow) => n.unit_sha256 === close.unit_sha256 && n.url === close.url;
    const matches = (n: NoticeRow, column: Column) =>
      ordinary.notices[column].some(
        (other) =>
          other.ref_key === regularKey &&
          sameUnit(other) &&
          other.value === n.value &&
          other.quote === n.quote,
      );
    const open = writeIn.notices.opens_on.find(
      (n) => n.ref_key === close.ref_key && sameUnit(n) && n.value === regular.opens_on,
    );
    if (!open || !matches(open, 'opens_on') || !matches(close, 'closes_on')) continue;
    const unit = [
      open,
      close,
      ...writeIn.notices.closes_time.filter((n) => n.ref_key === close.ref_key && sameUnit(n)),
    ];
    if (unit.some((n) => /\bwrite[\s‐‑–—-]*ins?\b/i.test(n.quote))) continue;
    for (const notice of unit) {
      if (notice.field !== 'filing_closes_time' || matches(notice, 'closes_time')) {
        repeated.add(notice);
      }
    }
    bump(s.counts, 'notice_repeated_write_in_window');
  }
  for (const field of ['opens_on', 'closes_on', 'closes_time'] as const) {
    writeIn.notices[field] = writeIn.notices[field].filter((n) => !repeated.has(n));
  }
}

const MONTH_NAMES: readonly string[] = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];
const MONTH_ABBREVS: readonly string[] = [
  'jan',
  'feb',
  'mar',
  'apr',
  'may',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
];

/** True when `quote` explicitly names `isoDate` (YYYY-MM-DD, M/D/YYYY, or Month D, YYYY). */
function quoteMentionsIsoDate(quote: string, isoDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(isoDate);
  if (match === null) return false;
  const year = match[1] ?? '';
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  const monthName = MONTH_NAMES[monthIdx];
  const monthAbbr = MONTH_ABBREVS[monthIdx];
  if (monthName === undefined || monthAbbr === undefined) return false;
  if (quote.includes(isoDate)) return true;
  const m = String(monthIdx + 1);
  const d = String(day);
  const slashRe = new RegExp(`\\b0?${m}[/-]0?${d}[/-](?:${year}|${year.slice(2)})\\b`, 'u');
  if (slashRe.test(quote)) return true;
  const writtenRe = new RegExp(
    `\\b(?:${monthName}|${monthAbbr}\\.?)\\s+0?${d}(?:st|nd|rd|th)?(?:,?\\s+${year})\\b`,
    'iu',
  );
  return writtenRe.test(quote);
}

/**
 * A closing time applies only with its own closing date (LR-2):
 * - the same unit and ref gave a `filing_closes` notice equal to the track's settled closing date;
 * - the same unit gave a matching `filing_closes` notice on this track with no conflicting date; or
 * - the track already has a statutory closing date and statutory closing time (`work.original`),
 *   the unit emitted no conflicting closing date, and the notice either corroborates that statutory
 *   time or explicitly quotes the settled closing date.
 */
function keepTimesWithDate(work: TrackWork, s: Settler): void {
  const settled = work.track.closes_on;
  const withDate = new Set(
    work.notices.closes_on
      .filter((notice) => notice.value === settled)
      .map((notice) => `${notice.unit_sha256}|${notice.ref_key}`),
  );
  const withDateUnit = new Set(
    work.notices.closes_on
      .filter((notice) => notice.value === settled)
      .map((notice) => notice.unit_sha256),
  );
  const conflictingDateUnits = new Set(
    work.notices.closes_on
      .filter((notice) => notice.value !== settled)
      .map((notice) => notice.unit_sha256),
  );
  const kept: NoticeRow[] = [];
  for (const notice of work.notices.closes_time) {
    const sameUnitRef = withDate.has(`${notice.unit_sha256}|${notice.ref_key}`);
    const sameUnitNoConflict =
      withDateUnit.has(notice.unit_sha256) && !conflictingDateUnits.has(notice.unit_sha256);
    const statutoryTimeGrounded =
      settled !== null &&
      work.original.closes_on === settled &&
      work.original.closes_time !== null &&
      !conflictingDateUnits.has(notice.unit_sha256) &&
      (notice.value === work.original.closes_time || quoteMentionsIsoDate(notice.quote, settled));
    if (sameUnitRef || sameUnitNoConflict || statutoryTimeGrounded) kept.push(notice);
    else bump(s.counts, 'notice_time_without_date');
  }
  work.notices.closes_time = kept;
}

function settleTrack(work: TrackWork, electionKey: string, s: Settler): void {
  settleColumn(work, 'opens_on', electionKey, s);
  settleColumn(work, 'closes_on', electionKey, s);
  keepTimesWithDate(work, s);
  settleColumn(work, 'closes_time', electionKey, s);
  const lead = work.outcome.closes_on ?? work.outcome.opens_on;
  if (lead !== undefined) work.track = { ...work.track, basis: lead };
}

function implausible(track: BFilingTrack, electionDate: string): boolean {
  return (
    (track.opens_on !== null && track.closes_on !== null && track.opens_on > track.closes_on) ||
    (track.closes_on !== null &&
      (track.closes_on > electionDate || isTooEarlyForElection(track.closes_on, electionDate)))
  );
}

type PendingCreate = {
  readonly slug: string;
  readonly date: string;
  readonly byUnit: Map<string, NoticeRow[]>;
};

function sameProof(a: FieldMetaRow, track: BFilingTrack): boolean {
  return (
    a.source_url === track.source_url &&
    a.quote === track.quote &&
    a.checked_at === track.checked_at &&
    a.confidence === track.confidence
  );
}

/** The election and its one nonpartisan track created from a nonpartisan office's notices. */
function createFromNotices(
  pending: PendingCreate,
  office: NoticeOffice,
  s: Settler,
): { election: BElection; track: BFilingTrack } | null {
  const qualifying: NoticeRow[] = [];
  for (const rows of pending.byUnit.values()) {
    if (rows.some((row) => row.field !== 'election_date')) qualifying.push(...rows);
    else bump(s.counts, 'notice_unmatched', rows.length);
  }
  if (qualifying.length === 0) return null;
  const electionKey = `${pending.slug}|${pending.date}|general|`;
  const skeleton: BFilingTrack = {
    source_key: `${electionKey}|nonpartisan`,
    election_key: electionKey,
    track: 'nonpartisan',
    opens_on: null,
    closes_on: null,
    closes_time: null,
    petition_opens: null,
    petition_due: null,
    fee_cents: null,
    signatures: null,
    where_to_file: null,
    basis: 'scraped',
    source_url: null,
    quote: null,
    rule_citation: null,
    confidence: 'medium',
    checked_at: '',
    field_meta: {},
  };
  const work: TrackWork = {
    original: skeleton,
    track: skeleton,
    notices: emptyNotices(),
    outcome: {},
  };
  for (const notice of qualifying) {
    if (notice.field === 'election_date') continue;
    work.notices[TRACK_FIELD[notice.field]].push(notice);
  }
  settleTrack(work, electionKey, s);
  let track = work.track;
  if (track.closes_on === null && track.opens_on === null) {
    bump(s.counts, 'notice_unmatched', qualifying.length);
    return null;
  }
  // The top-level proof is the closing date's notice, else the opening date's.
  if (track.closes_on === null) {
    const opens = track.field_meta['opens_on'];
    if (opens === undefined) return null;
    track = {
      ...track,
      source_url: opens.source_url,
      quote: opens.quote,
      checked_at: opens.checked_at,
      confidence: opens.confidence,
    };
  }
  const meta: Record<string, FieldMetaRow> = {};
  for (const [column, entry] of Object.entries(track.field_meta)) {
    if (!sameProof(entry, track)) meta[column] = entry;
  }
  const candidateTrack = {
    ...track,
    basis: 'scraped' as const,
    rule_citation: null,
    field_meta: meta,
  };
  if (implausible(candidateTrack, pending.date)) {
    bump(s.counts, 'rule_implausible');
    return null;
  }
  const parsedTrack = BFilingTrackSchema.safeParse(candidateTrack);
  if (!parsedTrack.success) {
    bump(s.counts, 'row_held');
    s.heldRows.push({
      file: 'filing_tracks',
      state: office.state,
      source_key: candidateTrack.source_key,
      rule: schemaRule(parsedTrack.error),
    });
    return null;
  }
  track = parsedTrack.data;
  const dateNotice =
    [...qualifying]
      .filter((row) => row.field === 'election_date' && row.value === pending.date)
      .sort(newestFirst)[0] ?? [...qualifying].sort(newestFirst)[0];
  if (dateNotice === undefined) return null;
  const parsedElection = BElectionSchema.safeParse({
    source_key: electionKey,
    office_key: pending.slug,
    election_date: pending.date,
    kind: 'general',
    party: null,
    turnout_class: classifyTurnout({
      date: pending.date,
      state: office.state,
      kind: 'general',
      party: null,
      concurrentTopOffice: null,
    }),
    deadline_conflict: null,
    field_meta: { election_date: metaOf(noticeProof(dateNotice), 'medium') },
  });
  if (!parsedElection.success) {
    bump(s.counts, 'row_held');
    s.heldRows.push({
      file: 'elections',
      state: office.state,
      source_key: electionKey,
      rule: schemaRule(parsedElection.error),
    });
    return null;
  }
  bump(s.counts, 'notice_created');
  return { election: parsedElection.data, track };
}

/** Settles stage 6's notices against one state's elections and tracks (PIPE-deadline-notices). */
export function settleDeadlineNotices(input: NoticeSettleInput): NoticeSettleResult {
  const counts: Record<string, number> = {};
  const heldRows: HeldRow[] = [];
  const s: Settler = { counts, conflicts: new Map(), heldRows };
  const electionsByOffice = new Map<string, BElection[]>();
  for (const election of input.elections) {
    const list = electionsByOffice.get(election.office_key) ?? [];
    list.push(election);
    electionsByOffice.set(election.office_key, list);
  }
  const trackByKey = new Map(input.tracks.map((track) => [track.source_key, track]));
  const tracksByElection = new Map<string, BFilingTrack[]>();
  for (const track of input.tracks) {
    const list = tracksByElection.get(track.election_key) ?? [];
    list.push(track);
    tracksByElection.set(track.election_key, list);
  }
  const work = new Map<string, TrackWork>();
  const electionEvidence = new Map<string, NoticeRow[]>();
  const pending = new Map<string, PendingCreate>();

  const addTrackNotice = (trackKey: string, notice: NoticeRow, field: DeadlineField): boolean => {
    const track = trackByKey.get(trackKey);
    if (track === undefined) return false;
    let entry = work.get(trackKey);
    if (entry === undefined) {
      entry = { original: track, track, notices: emptyNotices(), outcome: {} };
      work.set(trackKey, entry);
    }
    entry.notices[TRACK_FIELD[field]].push(notice);
    return true;
  };
  const addElectionEvidence = (electionKey: string, notice: NoticeRow) => {
    const list = electionEvidence.get(electionKey) ?? [];
    list.push(notice);
    electionEvidence.set(electionKey, list);
  };
  const addPending = (slug: string, date: string, notice: NoticeRow) => {
    const key = `${slug}|${date}`;
    let entry = pending.get(key);
    if (entry === undefined) {
      entry = { slug, date, byUnit: new Map() };
      pending.set(key, entry);
    }
    const list = entry.byUnit.get(notice.unit_sha256) ?? [];
    list.push(notice);
    entry.byUnit.set(notice.unit_sha256, list);
  };
  const firstTrack = (electionKey: string): BFilingTrack | null => {
    const tracks = tracksByElection.get(electionKey) ?? [];
    for (const kind of TRACK_ORDER) {
      const found = tracks.find((track) => track.track === kind);
      if (found !== undefined) return found;
    }
    return null;
  };

  for (const notice of [...input.notices].sort(noticeOrder)) {
    // A value from a native PDF never drives a deadline (D-286 rule 5).
    if (notice.evidence_kind === 'scanned') {
      bump(counts, 'notice_scanned');
      continue;
    }
    const column = notice.field === 'election_date' ? 'election_date' : TRACK_FIELD[notice.field];
    if (!validValue(column, notice.value)) {
      bump(counts, 'notice_bad_value');
      continue;
    }
    if (notice.field !== 'election_date' && isAppointmentVacancyQuote(notice.quote)) {
      bump(counts, 'notice_unmatched');
      continue;
    }
    if (notice.ref_kind === 'contest') {
      const key = parseContestRefKey(notice.ref_key);
      if (key === null) {
        bump(counts, 'notice_bad_key');
        continue;
      }
      const matched = input.elections.filter((election) => {
        const office = input.offices.get(election.office_key);
        return (
          office !== undefined &&
          election.election_date === key.date &&
          election.kind === key.kind &&
          scopeMatches(key.scope, office)
        );
      });
      if (notice.field === 'election_date') {
        // The contest is identified by its date: a different date names a different contest.
        if (notice.value !== key.date) {
          bump(counts, 'notice_date_mismatch');
          continue;
        }
        for (const election of matched) addElectionEvidence(election.source_key, notice);
        if (matched.length === 0) bump(counts, 'notice_unmatched');
        continue;
      }
      const field = notice.field;
      let hit = false;
      for (const election of matched) {
        hit = addTrackNotice(`${election.source_key}|${key.track}`, notice, field) || hit;
      }
      if (!hit) bump(counts, 'notice_unmatched');
      continue;
    }

    // An office ref: its key is the office slug.
    const office = input.offices.get(notice.ref_key);
    if (office === undefined) {
      bump(counts, 'notice_unmatched');
      continue;
    }
    const elections = electionsByOffice.get(notice.ref_key) ?? [];
    if (notice.field === 'election_date') {
      const same = elections.filter((election) => election.election_date === notice.value);
      if (same.length === 0) addPending(notice.ref_key, notice.value, notice);
      for (const election of same) addElectionEvidence(election.source_key, notice);
      continue;
    }
    let target: BElection | undefined;
    if (notice.election_date !== null) {
      const date = notice.election_date;
      target = elections
        .filter((election) => election.election_date === date)
        .sort(electionOrder)[0];
      if (target === undefined) {
        addPending(notice.ref_key, date, notice);
        continue;
      }
    } else {
      target = elections
        .filter((election) => election.election_date >= input.today)
        .sort((a, b) => byteOrder(a.election_date, b.election_date) || electionOrder(a, b))[0];
      if (
        target !== undefined &&
        (notice.field === 'filing_closes' || notice.field === 'filing_opens') &&
        isTooEarlyForElection(notice.value, target.election_date)
      ) {
        bump(counts, 'notice_unmatched');
        continue;
      }
    }
    const track = target === undefined ? null : firstTrack(target.source_key);
    if (
      target !== undefined &&
      (notice.field === 'filing_closes' || notice.field === 'filing_opens') &&
      isTooEarlyForElection(notice.value, target.election_date)
    ) {
      bump(counts, 'notice_unmatched');
      continue;
    }
    if (track === null || !addTrackNotice(track.source_key, notice, notice.field)) {
      bump(counts, 'notice_unmatched');
    }
  }

  // Settle each track. If scraped notices would make an already-valid dated track implausible,
  // preserve the original lawful computed track; if an empty-date track turns implausible, drop it.
  const electionByKey = new Map(input.elections.map((election) => [election.source_key, election]));
  const settled = new Map<string, BFilingTrack | null>();
  for (const [key, entry] of [...work.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    if (entry.original.track === 'write_in') {
      const ordinary = work.get(`${entry.original.election_key}|nonpartisan`);
      if (ordinary !== undefined) dropRepeatedWindow(entry, ordinary, s);
    }
    settleTrack(entry, entry.original.election_key, s);
    const election = electionByKey.get(entry.original.election_key);
    const state =
      election === undefined ? '' : (input.offices.get(election.office_key)?.state ?? '');
    if (election !== undefined && implausible(entry.track, election.election_date)) {
      bump(counts, 'rule_implausible');
      const existingConflicts = s.conflicts.get(entry.original.election_key);
      if (existingConflicts !== undefined) {
        const remaining = existingConflicts.filter((c) => c.track !== entry.original.track);
        if (remaining.length === 0) s.conflicts.delete(entry.original.election_key);
        else s.conflicts.set(entry.original.election_key, remaining);
      }
      const originalHasDate =
        entry.original.opens_on !== null ||
        entry.original.closes_on !== null ||
        entry.original.petition_opens !== null ||
        entry.original.petition_due !== null;
      const originalParsed = originalHasDate ? BFilingTrackSchema.safeParse(entry.original) : null;
      if (
        originalParsed !== null &&
        originalParsed.success &&
        !implausible(originalParsed.data, election.election_date)
      ) {
        settled.set(key, originalParsed.data);
      } else {
        settled.set(key, null);
      }
    } else {
      const parsed = BFilingTrackSchema.safeParse(entry.track);
      if (parsed.success) {
        settled.set(key, parsed.data);
      } else {
        bump(counts, 'row_held');
        heldRows.push({
          file: 'filing_tracks',
          state,
          source_key: entry.track.source_key,
          rule: schemaRule(parsed.error),
        });
        const existingConflicts = s.conflicts.get(entry.original.election_key);
        if (existingConflicts !== undefined) {
          const remaining = existingConflicts.filter((c) => c.track !== entry.original.track);
          if (remaining.length === 0) s.conflicts.delete(entry.original.election_key);
          else s.conflicts.set(entry.original.election_key, remaining);
        }
        const originalParsed = BFilingTrackSchema.safeParse(entry.original);
        settled.set(
          key,
          originalParsed.success &&
            (election === undefined || !implausible(originalParsed.data, election.election_date))
            ? originalParsed.data
            : null,
        );
      }
    }
  }

  // Election dates: the schedule's statute plus a matching notice (PIPE-confidence); the date
  // itself never changes.
  const settledElectionDates: string[] = [];
  const elections = input.elections.map((election) => {
    let out = election;
    const evidence = electionEvidence.get(election.source_key);
    if (evidence !== undefined && evidence.length > 0) {
      const own = metaToEvidence(
        'elections',
        's04-expand',
        election.election_date,
        election.field_meta['election_date'],
        input.stage4FinishedAt,
      );
      const result = resolve('election_date', [own, ...evidence.map(noticeEvidence)], input.now);
      if (result.meta !== null && result.value === election.election_date) {
        out = { ...out, field_meta: { ...out.field_meta, election_date: result.meta } };
        settledElectionDates.push(election.source_key);
        bump(counts, 'notice_election_date');
      }
    }
    const added = s.conflicts.get(election.source_key);
    if (added !== undefined && added.length > 0) {
      const all = [...(out.deadline_conflict ?? []), ...added];
      if (all.length > MAX_CONFLICTS) bump(counts, 'conflict_overflow', all.length - MAX_CONFLICTS);
      out = { ...out, deadline_conflict: all.slice(0, MAX_CONFLICTS) };
    }
    if (out === election) return election;
    const parsed = BElectionSchema.safeParse(out);
    if (parsed.success) return parsed.data;
    bump(counts, 'row_held');
    heldRows.push({
      file: 'elections',
      state: input.offices.get(election.office_key)?.state ?? '',
      source_key: election.source_key,
      rule: schemaRule(parsed.error),
    });
    return election;
  });

  const tracks: BFilingTrack[] = [];
  for (const track of input.tracks) {
    const done = settled.get(track.source_key);
    if (done === undefined) tracks.push(track);
    else if (done !== null) tracks.push(done);
  }

  // Elections created from a nonpartisan office's notices (step 4, D-679).
  const createdElections: BElection[] = [];
  const createdTracks: BFilingTrack[] = [];
  for (const key of [...pending.keys()].sort(byteOrder)) {
    const entry = pending.get(key);
    if (entry === undefined) continue;
    const office = input.offices.get(entry.slug);
    const all = [...entry.byUnit.values()].flat();
    if (office === undefined || office.partisan !== false) {
      // A partisan or unknown office has more than one possible contest; none is guessed.
      bump(counts, 'notice_unmatched', all.length);
      continue;
    }
    const created = createFromNotices(entry, office, s);
    if (created !== null) {
      createdElections.push(created.election);
      createdTracks.push(created.track);
    }
  }

  return {
    elections,
    tracks,
    createdElections,
    createdTracks,
    counts,
    settledElectionDates,
    heldRows,
  };
}
