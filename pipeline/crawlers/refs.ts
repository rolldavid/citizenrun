// The office and contest references a page's queue entry carries (PIPE-ai-runner "Ref keys" of the
// findings schema), and the filing-window urgency that orders the crawl and the queue.
import type { TrackKind } from '@citizenrun/rules';
import { ElectionKindSchema, TrackSchema, daysUntil } from '@citizenrun/shared';
import type {
  BElection,
  BFilingTrack,
  BJurisdiction,
  BOffice,
  ElectionKind,
} from '@citizenrun/shared';
import type { QueueRef } from '../extract/queue.ts';
import type { CrawlInputs } from './inputs.ts';

/** The largest number of refs one queue entry carries (QueueEntrySchema). */
export const MAX_REFS = 200;
const LABEL_MAX = 300;
/** Elections from 0 to 365 days ahead are a page's contests and its urgency. */
const HORIZON_DAYS = 365;

export const CONTEST_SCOPE_KINDS = [
  'county',
  'city',
  'township',
  'school_district',
  'special_district',
] as const;
export type ContestScopeKind = (typeof CONTEST_SCOPE_KINDS)[number];

export type ContestScope =
  | { readonly kind: 'state' }
  | { readonly kind: 'jurisdiction_kind'; readonly value: ContestScopeKind }
  | { readonly kind: 'jurisdiction'; readonly key: string };

export type RefLine = { readonly key: string; readonly label: string };

/** `<title>, <jurisdiction name>, <seats> seat` (or `… seats`, or `seats unknown`), at most 300 characters. */
export function officeLabel(office: BOffice, jurisdiction: BJurisdiction): string {
  const seats =
    office.seats_known === false || office.seat_count_known === false
      ? 'seats unknown'
      : `${String(office.seats)} seat${office.seats === 1 ? '' : 's'}`;
  return `${office.title}, ${jurisdiction.name}, ${seats}`.slice(0, LABEL_MAX);
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

type Index = {
  readonly officesByJurisdiction: ReadonlyMap<string, readonly BOffice[]>;
  readonly officesBySlug: ReadonlyMap<string, BOffice>;
  readonly electionsByOffice: ReadonlyMap<string, readonly BElection[]>;
  readonly tracksByElection: ReadonlyMap<string, readonly BFilingTrack[]>;
};

const indexes = new WeakMap<CrawlInputs, Index>();

function group<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list === undefined) {
      out.set(k, [row]);
    } else {
      list.push(row);
    }
  }
  return out;
}

function indexOf(inputs: CrawlInputs): Index {
  let found = indexes.get(inputs);
  if (found === undefined) {
    found = {
      officesByJurisdiction: group(inputs.offices, (office) => office.jurisdiction_key),
      officesBySlug: new Map(inputs.offices.map((office) => [office.slug, office])),
      electionsByOffice: group(inputs.elections, (election) => election.office_key),
      tracksByElection: group(inputs.tracks, (track) => track.election_key),
    };
    indexes.set(inputs, found);
  }
  return found;
}

/** The jurisdiction of a key, or null when the inputs lack it. */
function jurisdictionOf(inputs: CrawlInputs, key: string): BJurisdiction | null {
  return inputs.jurisdictions.get(key) ?? null;
}

function labelFor(inputs: CrawlInputs, office: BOffice): string {
  const jurisdiction = jurisdictionOf(inputs, office.jurisdiction_key);
  if (jurisdiction !== null) {
    return officeLabel(office, jurisdiction);
  }
  const seats = `${String(office.seats)} seat${office.seats === 1 ? '' : 's'}`;
  return `${office.title}, ${seats}`.slice(0, LABEL_MAX);
}

/** The office refs of the given slugs that the inputs hold, sorted by slug. */
export function officeRefsBySlug(
  slugs: readonly string[],
  inputs: CrawlInputs,
): readonly RefLine[] {
  const { officesBySlug } = indexOf(inputs);
  return [...new Set(slugs)]
    .map((slug) => officesBySlug.get(slug))
    .filter((office): office is BOffice => office !== undefined)
    .sort((a, b) => byString(a.slug, b.slug))
    .map((office) => ({ key: office.slug, label: labelFor(inputs, office) }));
}

/** The offices of those jurisdictions, sorted by slug. */
export function officeRefsFor(
  jurisdictionKeys: readonly string[],
  inputs: CrawlInputs,
): readonly RefLine[] {
  const { officesByJurisdiction } = indexOf(inputs);
  const slugs = jurisdictionKeys.flatMap(
    (key) => officesByJurisdiction.get(key)?.map((office) => office.slug) ?? [],
  );
  return officeRefsBySlug(slugs, inputs);
}

function scopeText(scope: ContestScope): string {
  switch (scope.kind) {
    case 'state':
      return 'state';
    case 'jurisdiction_kind':
      return scope.value;
    case 'jurisdiction':
      return `jur:${scope.key}`;
  }
}

/** `contest|<YYYY-MM-DD>|<kind>|<track>|<scope>`. */
export function contestRefKey(
  date: string,
  kind: ElectionKind,
  track: TrackKind,
  scope: ContestScope,
): string {
  return `contest|${date}|${kind}|${track}|${scopeText(scope)}`;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The parts of a contest key, or null when it is not one. */
export function parseContestRefKey(key: string): {
  readonly date: string;
  readonly kind: ElectionKind;
  readonly track: TrackKind;
  readonly scope: ContestScope;
} | null {
  const parts = key.split('|');
  if (parts.length < 5 || parts[0] !== 'contest') {
    return null;
  }
  const [, date = '', kindText = '', trackText = ''] = parts;
  const scopeRaw = parts.slice(4).join('|');
  const kind = ElectionKindSchema.safeParse(kindText);
  const track = TrackSchema.safeParse(trackText);
  if (!DATE.test(date) || !kind.success || !track.success) {
    return null;
  }
  let scope: ContestScope;
  if (scopeRaw === 'state') {
    scope = { kind: 'state' };
  } else if ((CONTEST_SCOPE_KINDS as readonly string[]).includes(scopeRaw)) {
    scope = { kind: 'jurisdiction_kind', value: scopeRaw as ContestScopeKind };
  } else if (scopeRaw.startsWith('jur:') && scopeRaw.length > 'jur:'.length) {
    scope = { kind: 'jurisdiction', key: scopeRaw.slice('jur:'.length) };
  } else {
    return null;
  }
  return { date, kind: kind.data, track: track.data, scope };
}

/** The office's zone: its jurisdiction's, null when not known (daysUntil then uses its fallback). */
function zoneOf(inputs: CrawlInputs, office: BOffice): string | null {
  return jurisdictionOf(inputs, office.jurisdiction_key)?.timezone ?? null;
}

function inScope(inputs: CrawlInputs, office: BOffice, scope: ContestScope): boolean {
  switch (scope.kind) {
    case 'state':
      return office.jurisdiction_key === `state:${inputs.state}`;
    case 'jurisdiction_kind':
      return jurisdictionOf(inputs, office.jurisdiction_key)?.kind === scope.value;
    case 'jurisdiction':
      return office.jurisdiction_key === scope.key;
  }
}

/** Elections of the offices that are 0 to 365 days ahead, with the office they belong to. */
function upcoming(
  inputs: CrawlInputs,
  offices: readonly BOffice[],
  now: Date,
): { election: BElection; zone: string | null }[] {
  const { electionsByOffice } = indexOf(inputs);
  const out: { election: BElection; zone: string | null }[] = [];
  for (const office of offices) {
    const zone = zoneOf(inputs, office);
    for (const election of electionsByOffice.get(office.slug) ?? []) {
      const days = daysUntil(election.election_date, zone, now);
      if (days >= 0 && days <= HORIZON_DAYS) {
        out.push({ election, zone });
      }
    }
  }
  return out;
}

/**
 * One ref per (election date, kind, track) of the elections 0 to 365 days ahead whose office is in
 * the scope, sorted by date, then kind, then track.
 */
export function contestRefsFor(
  scope: ContestScope,
  inputs: CrawlInputs,
  now: Date,
): readonly RefLine[] {
  const { tracksByElection } = indexOf(inputs);
  const offices = inputs.offices.filter((office) => inScope(inputs, office, scope));
  const groups = new Map<string, { date: string; kind: ElectionKind; track: TrackKind }>();
  for (const { election } of upcoming(inputs, offices, now)) {
    for (const track of tracksByElection.get(election.source_key) ?? []) {
      const key = contestRefKey(election.election_date, election.kind, track.track, scope);
      groups.set(key, { date: election.election_date, kind: election.kind, track: track.track });
    }
  }
  return [...groups.entries()]
    .sort(
      ([, a], [, b]) =>
        byString(a.date, b.date) || byString(a.kind, b.kind) || byString(a.track, b.track),
    )
    .map(([key, g]) => ({ key, label: `${g.date} ${g.kind}, ${g.track} filers` }));
}

/**
 * Days from today to the earliest closing date on or after today among the tracks of the
 * jurisdictions' elections 0 to 365 days ahead, counted with daysUntil in the office's zone; null
 * when there is none.
 */
export function urgencyDays(
  jurisdictionKeys: readonly string[],
  inputs: CrawlInputs,
  now: Date,
): number | null {
  const { officesByJurisdiction, tracksByElection } = indexOf(inputs);
  const offices = jurisdictionKeys.flatMap((key) => officesByJurisdiction.get(key) ?? []);
  let best: number | null = null;
  for (const { election, zone } of upcoming(inputs, offices, now)) {
    for (const track of tracksByElection.get(election.source_key) ?? []) {
      if (track.closes_on === null) {
        continue;
      }
      const days = daysUntil(track.closes_on, zone, now);
      if (days >= 0 && (best === null || days < best)) {
        best = days;
      }
    }
  }
  return best;
}

/**
 * Office refs `o1…oN` in the given order, then contest refs `c1…cM`; at most 200 in all, every
 * contest kept and the last offices dropped first.
 */
export function toQueueRefs(
  offices: readonly RefLine[],
  contests: readonly RefLine[],
): readonly QueueRef[] {
  const keptContests = contests.slice(0, MAX_REFS);
  const keptOffices = offices.slice(0, MAX_REFS - keptContests.length);
  return [
    ...keptOffices.map((ref, i) => ({
      ref: `o${String(i + 1)}`,
      kind: 'office' as const,
      key: ref.key,
      label: ref.label,
    })),
    ...keptContests.map((ref, i) => ({
      ref: `c${String(i + 1)}`,
      kind: 'contest' as const,
      key: ref.key,
      label: ref.label,
    })),
  ];
}
