// PIPE-derived step 3's inputs: a holder's terms in the office, from the role histories stage 2
// and stage 9b already keep (Congress terms by bioguide id, Open States roles by person id, the
// Legistar office records of a main body by person id). The files are read again from where those
// stages stored them; nothing is fetched here.
import { IsoDateSchema, IsoInstantSchema } from '@citizenrun/shared';
import { bucketKeys } from '../../lib/bucket.ts';
import { readStageMeta } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CONGRESS_TERMS_DATASET,
  LEGISLATORS_YAML_FILE,
  LEGISLATORS_YAML_URL,
  RUN_GAP_DAYS,
  parseCongressTerms,
} from '../../sources/congress-terms.ts';
import type { CongressMember, CongressTerm } from '../../sources/congress-terms.ts';
import { legistarUrl } from '../../sources/legistar.ts';
import {
  LEGISLATURE_PATH,
  OPENSTATES_PEOPLE_DATASET,
  OPENSTATES_PEOPLE_TARBALL,
  isCurrentRole,
  readTarGz,
} from '../../sources/openstates-executive.ts';
import { ROLE_GAP_DAYS, parseLegislator } from '../../sources/openstates-legislature.ts';
import type { LegislatorRoles } from '../../sources/openstates-legislature.ts';
import { isCurrentRecord } from '../local/holders.ts';
import { isNonMemberRecord, isVacancyRecord } from '../local/match.ts';
import { readClientState } from '../local/state.ts';
import type { LegistarClientState, StoredRecord } from '../local/state.ts';
import { byteOrder, dayNumber } from './output.ts';

/** One seat a run was served in: from the first day there, null when not known, to the last. */
export type RunSeat = {
  /** Its number, and any other the same time is on file under. */
  readonly districts: readonly string[];
  readonly from: string | null;
  /** Null for the present one. */
  readonly until: string | null;
};

/** A holder's terms in the office: the unbroken run ending at the current term, and all of them. */
export type TermHistory = {
  readonly consecutive: number;
  /**
   * The most that all of the time in the office can have been by the end of the present term; null
   * when a part of it has no first day.
   */
  readonly lifetime: number | null;
  /** The first day of the unbroken run; null when not known. */
  readonly runStart: string | null;
  /** The first day of any time that is counted; null when not known. */
  readonly firstServed: string | null;
  /** How many of the run's counted terms are an ended role shorter than half a term. */
  readonly shortRoles: number;
  /** The seats of the run, first to last; empty where the history names no districts. */
  readonly seats: readonly RunSeat[];
  readonly sourceUrl: string;
  readonly checkedAt: string;
};

export type HistoryHolder = {
  readonly personKey: string;
  readonly officeTypeId: string;
  /** Whether terms in either chamber of the legislature count to the limit of the office. */
  readonly bothChambers: boolean;
  /** The office's term length, by which a role or record's days are counted in terms. */
  readonly termYears: number;
  readonly today: string;
  /** The last day the present term can run to; `today` where it is not given. */
  readonly termEnd?: string;
};

/** The histories as read: each null (or empty) when its file is not stored. */
export type HistorySources = {
  readonly congress: {
    readonly members: ReadonlyMap<string, CongressMember>;
    readonly checkedAt: string;
  } | null;
  readonly openStates: {
    readonly people: ReadonlyMap<string, LegislatorRoles>;
    readonly checkedAt: string;
  } | null;
  /** By client name. */
  readonly legistar: ReadonlyMap<string, LegistarClientState>;
};

type Counted = Omit<TermHistory, 'sourceUrl' | 'checkedAt'>;

const DAYS_PER_YEAR = 365.25;
const BIOGUIDE_KEY = /^bioguide:([A-Z]\d{6})$/;
const OPENSTATES_KEY = /^openstates:(ocd-person\/[0-9a-f-]{36})$/;
const LEGISTAR_KEY = /^legistar:([a-z0-9][a-z0-9-]{0,62}):([0-9]{1,15})$/;
/** The file the Open States people tarball is stored as (PIPE-known-bodies step 5). */
const OPENSTATES_TARBALL_FILE = 'main.tar.gz';

/** A span of `days` counted in terms of `termYears`: at least one (PIPE-derived step 3). */
function termsIn(days: number, termYears: number): number {
  return Math.max(1, Math.round(days / (termYears * DAYS_PER_YEAR)));
}

/**
 * How many terms a span of `days` can have been in: each one begun counts. A first or last day a few
 * weeks off another term is no part of it.
 */
function termsBegun(days: number, termYears: number): number {
  return Math.max(1, Math.ceil((days - ROLE_GAP_DAYS) / (termYears * DAYS_PER_YEAR)));
}

/** Whether an ended span of `days` is a part of a term too short to have been one. */
function isShort(days: number, termYears: number): boolean {
  return days < (termYears * DAYS_PER_YEAR) / 2;
}

function sameSeat(a: CongressTerm, b: CongressTerm): boolean {
  return (
    a.type === b.type && a.state === b.state && (a.type === 'sen' || a.district === b.district)
  );
}

/** Each Congress term entry of the current seat is one term. */
function congressHistory(member: CongressMember): Counted | null {
  const current = member.terms[member.terms.length - 1];
  if (current === undefined) return null;
  const lifetime = member.terms.filter((term) => sameSeat(term, current)).length;
  let consecutive = 1;
  let next = current;
  for (let i = member.terms.length - 2; i >= 0; i -= 1) {
    const previous = member.terms[i];
    if (
      previous === undefined ||
      !sameSeat(previous, next) ||
      dayNumber(next.start) - dayNumber(previous.end) > RUN_GAP_DAYS
    ) {
      break;
    }
    consecutive += 1;
    next = previous;
  }
  // Each entry is a term as the source counts it.
  const firstServed = member.terms.map(({ start }) => start).sort(byteOrder)[0] ?? null;
  return { consecutive, lifetime, runStart: next.start, firstServed, shortRoles: 0, seats: [] };
}

/** The types of the roles that hold an office of a chamber. */
const CHAMBER_ROLES: Readonly<Record<string, readonly string[]>> = {
  'state-senate': ['upper', 'legislature'],
  'state-house': ['lower'],
};
const LEGISLATIVE_ROLES = Object.values(CHAMBER_ROLES).flat();

type Served = { district: string | null; from: string | null; to: string };

/** The time a person has served in roles of `types`, earliest first, each to its end or to `today`. */
function servedIn(person: LegislatorRoles, types: readonly string[], today: string): Served[] {
  return person.roles
    .filter(
      (role) => types.includes(role.type) && (role.startDate === null || role.startDate <= today),
    )
    .map((role) => ({
      district: role.district,
      from: role.startDate,
      to: role.endDate === null || role.endDate > today ? today : role.endDate,
    }))
    .sort((a, b) => byteOrder(a.from ?? '', b.from ?? '') || byteOrder(a.to, b.to));
}

/**
 * The most terms the time can have been by the end of the present one, however often it is on file;
 * null when a first day is not.
 */
function mostTerms(
  served: readonly Served[],
  { termYears, today, termEnd = today }: HistoryHolder,
): number | null {
  const joined: { from: string; to: string }[] = [];
  for (const { from, to: until } of served) {
    if (from === null) return null;
    const to = until === today && termEnd > today ? termEnd : until;
    const last = joined.at(-1);
    if (last !== undefined && dayNumber(from) - dayNumber(last.to) <= ROLE_GAP_DAYS) {
      if (to > last.to) last.to = to;
    } else joined.push({ from, to });
  }
  return joined.reduce(
    (sum, { from, to }) => sum + termsBegun(dayNumber(to) - dayNumber(from), termYears),
    0,
  );
}

/**
 * The time in the office's chamber, whatever the district: a limit is on the office, and new maps
 * give the same seat another number. A file often has one time under the old number and the new one,
 * which is the same term. Time in the other chamber breaks the run at its end, also where the file
 * has the two side by side.
 */
function openStatesHistory(person: LegislatorRoles, holder: HistoryHolder): Counted | null {
  const { termYears, today } = holder;
  const types = CHAMBER_ROLES[holder.officeTypeId] ?? [];
  if (!person.roles.some((role) => types.includes(role.type) && isCurrentRole(role, today))) {
    return null;
  }
  const own = servedIn(person, types, today);
  const others = servedIn(
    person,
    LEGISLATIVE_ROLES.filter((type) => !types.includes(type)),
    today,
  );
  const elsewhere = others
    .map(({ to }) => to)
    .sort(byteOrder)
    .at(-1);
  // The day a member moves over is often in both roles.
  const startOf = (from: string | null): string | null =>
    elsewhere !== undefined &&
    (from === null || dayNumber(elsewhere) - dayNumber(from) > ROLE_GAP_DAYS)
      ? elsewhere
      : from;
  const run: Served[] = [];
  let first: string | null = today;
  for (const role of own.toReversed()) {
    if (first === null || dayNumber(first) - dayNumber(role.to) > ROLE_GAP_DAYS) continue;
    const from = startOf(role.from);
    if (from !== null && from !== role.from && role.to <= from) continue;
    run.unshift({ ...role, from });
    if (from === null || from < first) first = from;
  }
  const seats: { districts: string[]; from: string | null; until: string | null }[] = [];
  for (const { district, from, to } of run) {
    const last = seats.at(-1);
    const number = district ?? '';
    if (
      last !== undefined &&
      (last.districts.includes(number) ||
        from === null ||
        dayNumber(last.until ?? today) - dayNumber(from) > ROLE_GAP_DAYS)
    ) {
      if (!last.districts.includes(number)) last.districts.push(number);
      if (to > (last.until ?? '')) last.until = to;
    } else seats.push({ districts: [number], from, until: to });
  }
  const present = seats.at(-1);
  if (present !== undefined) present.until = null;
  const counted = holder.bothChambers ? servedIn(person, LEGISLATIVE_ROLES, today) : own;
  const known = run.flatMap(({ from }) => (from === null ? [] : [from])).sort(byteOrder)[0];
  const byDays = termsIn(dayNumber(today) - dayNumber(known ?? today), termYears);
  return {
    // Of a time with no first day nothing says that it was a whole term.
    consecutive: byDays + (first === null ? 1 : 0),
    shortRoles: first === null ? 1 : 0,
    lifetime: mostTerms(counted, holder),
    runStart: first,
    firstServed: counted[0]?.from ?? null,
    seats,
  };
}

type Span = { start: string; end: string; current: boolean };

/**
 * The person's member records of the main body, overlapping records (a chair's and a member's)
 * joined; each span of D days counts max(1, round(D / term)). Null without a current record.
 */
function legistarHistory(
  records: readonly StoredRecord[],
  personId: string,
  { termYears, today, termEnd = today }: HistoryHolder,
): Counted | null {
  const own = records
    .filter(
      (record) =>
        record.personId === personId &&
        record.start !== null &&
        record.start <= today &&
        !isVacancyRecord(record) &&
        !isNonMemberRecord(record),
    )
    .map((record) => ({
      start: record.start ?? today,
      end: record.end ?? today,
      current: isCurrentRecord(record, today),
    }))
    .sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0));
  const spans: Span[] = [];
  for (const record of own) {
    const last = spans[spans.length - 1];
    if (last !== undefined && record.start <= last.end) {
      if (record.end > last.end) last.end = record.end;
      last.current ||= record.current;
    } else {
      spans.push({ ...record });
    }
  }
  const at = spans.findLastIndex((span) => span.current);
  const current = spans[at];
  if (current === undefined) return null;
  const count = (span: Span) => termsIn(dayNumber(span.end) - dayNumber(span.start), termYears);
  const lifetime = spans.slice(0, at + 1).reduce((sum, span) => {
    const end = span === current && termEnd > span.end ? termEnd : span.end;
    return sum + termsBegun(dayNumber(end) - dayNumber(span.start), termYears);
  }, 0);
  let consecutive = count(current);
  let shortRoles = 0;
  let first = current;
  for (let i = at - 1; i >= 0; i -= 1) {
    const previous = spans[i];
    if (previous === undefined || dayNumber(first.start) - dayNumber(previous.end) > RUN_GAP_DAYS) {
      break;
    }
    consecutive += count(previous);
    if (isShort(dayNumber(previous.end) - dayNumber(previous.start), termYears)) shortRoles += 1;
    first = previous;
  }
  const firstServed = spans[0]?.start ?? null;
  return { consecutive, lifetime, runStart: first.start, firstServed, shortRoles, seats: [] };
}

/**
 * The holder's terms in the office from the history its person key names, with that history's
 * source URL and the time it was read; null when the key names no history that is read, or the
 * history holds no current term.
 */
export function termHistory(holder: HistoryHolder, sources: HistorySources): TermHistory | null {
  const bioguide = BIOGUIDE_KEY.exec(holder.personKey)?.[1];
  if (bioguide !== undefined) {
    const member = sources.congress?.members.get(bioguide);
    const counted = member === undefined ? null : congressHistory(member);
    return counted === null || sources.congress === null
      ? null
      : { ...counted, sourceUrl: LEGISLATORS_YAML_URL, checkedAt: sources.congress.checkedAt };
  }
  const openStatesId = OPENSTATES_KEY.exec(holder.personKey)?.[1];
  if (openStatesId !== undefined) {
    const person = sources.openStates?.people.get(openStatesId);
    const counted = person === undefined ? null : openStatesHistory(person, holder);
    return counted === null || sources.openStates === null
      ? null
      : {
          ...counted,
          sourceUrl: OPENSTATES_PEOPLE_TARBALL,
          checkedAt: sources.openStates.checkedAt,
        };
  }
  const legistar = LEGISTAR_KEY.exec(holder.personKey);
  const client = legistar?.[1];
  const personId = legistar?.[2];
  if (client !== undefined && personId !== undefined) {
    const state = sources.legistar.get(client);
    if (state === undefined || state.main_body_id === null || state.processed_at === null) {
      return null;
    }
    const counted = legistarHistory(state.records, personId, holder);
    return counted === null
      ? null
      : {
          ...counted,
          sourceUrl: legistarUrl(client, `Bodies/${state.main_body_id}/OfficeRecords`, {}),
          checkedAt: state.processed_at,
        };
  }
  return null;
}

/** The Legistar client a person key names, or null. */
export function legistarClientOf(personKey: string): string | null {
  return LEGISTAR_KEY.exec(personKey)?.[1] ?? null;
}

/** A dataset's `downloaded_on` (a day or an instant) as an instant. */
function downloadedAt(value: string): string | null {
  if (IsoDateSchema.safeParse(value).success) return `${value}T00:00:00.000Z`;
  return IsoInstantSchema.safeParse(value).success ? value : null;
}

// Per bucket, so two test contexts never share a parse; each file is parsed once per process.
const memo = new WeakMap<object, Map<string, Promise<unknown>>>();

function once<T>(ctx: RunContext, key: string, load: () => Promise<T>): Promise<T> {
  let byKey = memo.get(ctx.bucket);
  if (byKey === undefined) {
    byKey = new Map();
    memo.set(ctx.bucket, byKey);
  }
  let pending = byKey.get(key) as Promise<T> | undefined;
  if (pending === undefined) {
    pending = load();
    byKey.set(key, pending);
    pending.catch(() => byKey.delete(key));
  }
  return pending;
}

async function readCongress(ctx: RunContext, key: string) {
  return once(ctx, key, async () => {
    const bytes = await ctx.bucket.getBytes(key);
    if (bytes === null) return null;
    const parsed = parseCongressTerms(new TextDecoder('utf-8').decode(bytes));
    return parsed.ok ? new Map(parsed.members.map((member) => [member.bioguide, member])) : null;
  });
}

/** The stored tarball of the edition stage 2 read, else the newest stored one. */
async function openStatesKey(ctx: RunContext, edition: string): Promise<string | null> {
  const exact = bucketKeys.dataset(OPENSTATES_PEOPLE_DATASET, edition, OPENSTATES_TARBALL_FILE);
  if ((await ctx.bucket.head(exact)) !== null) return exact;
  let newest: { key: string; at: number } | null = null;
  for await (const info of ctx.bucket.list(bucketKeys.datasetPrefix(OPENSTATES_PEOPLE_DATASET))) {
    if (!info.key.endsWith(`/${OPENSTATES_TARBALL_FILE}`)) continue;
    const at = info.lastModified.getTime();
    if (newest === null || at > newest.at) newest = { key: info.key, at };
  }
  return newest?.key ?? null;
}

async function readOpenStates(ctx: RunContext, key: string) {
  return once(ctx, key, async () => {
    const found = await ctx.bucket.getStream(key);
    if (found === null) return null;
    const people = new Map<string, LegislatorRoles>();
    for await (const entry of readTarGz(found.body, (path) => LEGISLATURE_PATH.test(path))) {
      const state = LEGISLATURE_PATH.exec(entry.path)?.[1] ?? '';
      const person = parseLegislator(Buffer.from(entry.bytes).toString('utf8'), state);
      if (person !== null && !people.has(person.id)) people.set(person.id, person);
    }
    return people;
  });
}

/**
 * The histories of the state's holders: the Congress terms and Open States roles stage 2 of the
 * state read (by the editions its `_meta.json` names) and the stored state of every Legistar client
 * `clients` names. `absent` lists the histories that could not be read.
 */
export async function loadHistories(
  ctx: RunContext,
  state: string,
  clients: readonly string[],
): Promise<{ sources: HistorySources; absent: readonly string[] }> {
  const absent: string[] = [];
  const meta = await readStageMeta(ctx.bucket, 's02-known', state);
  let congress: HistorySources['congress'] = null;
  const congressEntry = meta?.datasets[CONGRESS_TERMS_DATASET];
  if (congressEntry !== undefined) {
    const members = await readCongress(
      ctx,
      bucketKeys.dataset(CONGRESS_TERMS_DATASET, congressEntry.edition, LEGISLATORS_YAML_FILE),
    );
    const checkedAt = downloadedAt(congressEntry.downloaded_on);
    if (members !== null && checkedAt !== null) congress = { members, checkedAt };
  }
  if (congress === null) absent.push(CONGRESS_TERMS_DATASET);
  let openStates: HistorySources['openStates'] = null;
  const openStatesEntry = meta?.datasets[OPENSTATES_PEOPLE_DATASET];
  if (openStatesEntry !== undefined) {
    const key = await openStatesKey(ctx, openStatesEntry.edition);
    const people = key === null ? null : await readOpenStates(ctx, key);
    const checkedAt = downloadedAt(openStatesEntry.downloaded_on);
    if (people !== null && checkedAt !== null) openStates = { people, checkedAt };
  }
  if (openStates === null) absent.push(OPENSTATES_PEOPLE_DATASET);
  const legistar = new Map<string, LegistarClientState>();
  for (const client of [...new Set(clients)].sort()) {
    legistar.set(client, await readClientState(ctx, client));
  }
  return { sources: { congress, openStates, legistar }, absent };
}
