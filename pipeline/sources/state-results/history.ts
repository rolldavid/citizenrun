// One past election of a state results source (PIPE-results-state rule 7): the date's export is
// fetched outside the 1-to-45-day window, its tallies are placed and aggregated as the window path
// places them, and its rows are certified by rule 3, or, for an election older than PIPE-expand's
// window, when the authority's own page or file carries the source's certified label (rule 3 as
// D-945 amends it). Election night still holds no request (rule 4, D-331).
import { addDays, classifyTurnout, novemberElectionDay } from '@citizenrun/rules';
import { TurnoutClassSchema } from '@citizenrun/shared';
import type { BResult, TurnoutClass } from '@citizenrun/shared';
import { z } from 'zod';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { BucketJsonError } from '../../lib/bucket.ts';
import { ForbiddenHostError } from '../../lib/fetch/errors.ts';
import { NdjsonLineError } from '../../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
  readStageRows,
} from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { loadTimezoneRegister, zoneForState } from '../../lib/timezones.ts';
import { concurrentTopOffice, emptyDateOffices } from '../../stages/s07-results-map.ts';
import type { DateOffices } from '../../stages/s07-results-map.ts';
import { electionWindow } from '../../stages/shared/contests.ts';
import { toContestTermRow } from '../../stages/shared/contest-terms.ts';
import type { ContestTermRow } from '../../stages/shared/contest-terms.ts';
import { arkansasWinnerThreshold, resolveContestMagnitude, tallyToResult } from './aggregate.ts';
import type { StaggerScheduleGroup } from './aggregate.ts';
import { CA_NONPARTISAN_COUNTY_OFFICE_TYPES } from './ca-county.ts';
import { parseContestTerm } from './contest-term.ts';
import { resolveResultContests } from './contest.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import { localDateTime } from './due.ts';
import { disambiguateComparativeShortTerms } from './index.ts';
import type { StateResultsOutcome } from './index.ts';
import { aggregateMultiCountyContests } from './multi-county.ts';
import { fetchPage, withZip } from './read.ts';
import { expandJointGovernorTallies } from './ticket-split.ts';
import { canReadStored, fromOwnerSave, reviewedFor } from './verified-saves.ts';
import {
  carriesCertifiedLabel,
  certifiedLabelOf,
  exportsByDate,
  listReadableExports,
  readDateTallies,
  verifiedAtOf,
} from './store.ts';
export { carriesCertifiedLabel };
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

/**
 * A source a past election can be read from. `certifiedLabelUrl` names the authority's page that
 * carries the certified label for a stored export when the export itself does not (a results
 * site's heading, an archive page's link); absent or null, the export's own bytes are read.
 */
export type HistorySource = StateResultsSource & {
  readonly certifiedLabelUrl?: (stored: StoredExport) => string | null;
};

/** Why a date is not read now: it is not past, or its election night has not ended. */
export type HistoryRefusal = 'not_past' | 'election_night';

/** A history run asked for a date it may not read now (rule 4): nothing was requested. */
export class HistoryDateRefusedError extends Error {
  override readonly name = 'HistoryDateRefusedError';
  readonly source: string;
  readonly reason: HistoryRefusal;

  constructor(source: string, date: string, reason: HistoryRefusal) {
    super(`${source} ${date}: ${reason}`);
    this.source = source;
    this.reason = reason;
  }
}

/** The zone of a state with no data/timezones.yaml entry. */
const FALLBACK_ZONE = 'America/New_York';
/** Election night starts at 17:00 local on the election date and ends at 06:00 the next day. */
const EVENING_MINUTES = 17 * 60;
const MORNING_MINUTES = 6 * 60;

/**
 * Null when `date` may be read at `now` in `zone`; else why not: a date after local today is not
 * past, and so is local today before 17:00; from then until 06:00 the next day is election night.
 */
export function historyRefusal(date: string, now: Date, zone: string): HistoryRefusal | null {
  const local = localDateTime(now, zone);
  if (date > local.date) return 'not_past';
  if (date === local.date) return local.minutes >= EVENING_MINUTES ? 'election_night' : 'not_past';
  if (addDays(date, 1) === local.date && local.minutes < MORNING_MINUTES) return 'election_night';
  return null;
}

function isZip(raw: Uint8Array): boolean {
  return raw[0] === 0x50 && raw[1] === 0x4b && raw[2] === 0x03 && raw[3] === 0x04;
}

/** Whether the authority labels the stored export as its certified canvass. */
async function labelSeen(
  ctx: RunContext,
  source: HistorySource,
  stored: StoredExport,
): Promise<boolean> {
  const label = certifiedLabelOf(source, stored);
  if (label === null || label.trim() === '') return false;
  const url = source.certifiedLabelUrl?.(stored) ?? null;
  if (url !== null) {
    try {
      const page = await fetchPage(ctx, source, url);
      return page !== null && carriesCertifiedLabel(page.bytes, label);
    } catch (error) {
      if (error instanceof ForbiddenHostError) {
        ctx.log.warn('results_history.refused', { source: source.id, host: error.host });
        return false;
      }
      if (!(error instanceof ResultsFetchError)) throw error;
      ctx.log.warn('results_history.label_unread', { source: source.id, reason: error.reason });
      return false;
    }
  }
  const raw = await ctx.bucket.getBytes(stored.objectKey);
  if (raw === null) return false;
  if (!isZip(raw)) return carriesCertifiedLabel(raw, label);
  try {
    return await withZip(source.id, raw, async (zip) => {
      for (const name of zip.names) {
        if (carriesCertifiedLabel(await zip.read(name), label)) return true;
      }
      return false;
    });
  } catch (error) {
    if (error instanceof ResultsFormatError) return false;
    throw error;
  }
}

const OfficeSeatsFields = z.object({
  slug: z.string(),
  seats_up_next: z.int().nullable(),
  seats_known: z.boolean().optional(),
  seat_count_known: z.boolean().optional(),
});
const OfficeRefScheduleFields = z.object({
  slug: z.string(),
  stagger: z
    .array(
      z.object({
        seats: z.int().min(1),
        every: z.int().min(1),
        first: z.int(),
      }),
    )
    .optional(),
  seat_count_known: z.boolean().optional(),
});
const ElectionClassFields = z.object({ source_key: z.string(), turnout_class: TurnoutClassSchema });

/** Rows of one stage file of the state, or none when its output is absent or incomplete. */
async function stageRows<T>(
  ctx: RunContext,
  stage: 's02-known' | 's04-expand',
  state: string,
  name: string,
  schema: z.ZodType<T>,
): Promise<T[]> {
  try {
    const meta = await readStageMeta(ctx.bucket, stage, state);
    if (meta === null || !meta.files.some((file) => file.name === name)) return [];
    const rows: T[] = [];
    for await (const row of readStageRows(ctx.bucket, stage, state, name, schema)) {
      rows.push(row);
    }
    return rows;
  } catch (error) {
    if (
      error instanceof BucketJsonError ||
      error instanceof StageOutputMismatchError ||
      error instanceof StageOutputMissingError ||
      error instanceof NdjsonLineError
    ) {
      ctx.log.warn('results_history.expand_incomplete', { state, file: name });
      return [];
    }
    throw error;
  }
}

const NOT_STATEWIDE: ReadonlySet<string> = new Set([
  'state-senate',
  'state-house',
  'state-appellate-judge',
  'us-senate',
  'us-house',
  'governor',
]);

/** Marks what one placed office says about its date's ballot (PIPE-turnout-class's union). */
function noteOffice(seen: DateOffices, office: ContestOffice | undefined, state: string): void {
  if (office === undefined) return;
  if (office.officeTypeId === 'governor') seen.governor = true;
  else if (office.officeTypeId === 'us-senate' || office.officeTypeId === 'us-house')
    seen.federal = true;
  else if (office.officeTypeId === 'state-senate' || office.officeTypeId === 'state-house')
    seen.legislature = true;
  else if (office.jurisdictionKey === `state:${state}` && !NOT_STATEWIDE.has(office.officeTypeId)) {
    seen.statewide = true;
  }
}

function isPresidentialDate(date: string): boolean {
  const year = Number(date.slice(0, 4));
  return year % 4 === 0 && novemberElectionDay(year) === date;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const WARD_LABEL_RE =
  /\b(?:ward\s*(?:no\.?\s*)?(\d{1,2}|[a-z])|(\d{1,2})(?:st|nd|rd|th)\s+ward)\b/iu;

function extractWardKey(contestName: string): string | null {
  const m = WARD_LABEL_RE.exec(contestName);
  if (m === null) return null;
  const raw = (m[1] ?? m[2] ?? '').trim().toLowerCase();
  return raw === '' ? null : `ward:${raw}`;
}

function combineDistinctWardResults(
  entries: readonly {
    readonly row: BResult;
    readonly contestName: string;
    readonly officeTypeId: string | null;
  }[],
): BResult | null {
  if (entries.length < 2) return null;
  if (entries.some((e) => e.officeTypeId !== 'city-council')) return null;
  const wards = new Set<string>();
  for (const e of entries) {
    const ward = extractWardKey(e.contestName);
    if (ward === null || wards.has(ward)) return null;
    wards.add(ward);
  }
  const firstEntry = entries[0];
  if (firstEntry === undefined) return null;
  const first = firstEntry.row;
  const candidates = entries
    .flatMap((e) => e.row.candidates ?? [])
    .sort((a, b) => b.votes - a.votes || byteOrder(a.name, b.name));
  const winners = candidates.filter((c) => c.winner);
  const totalVotes = entries.reduce((sum, e) => sum + (e.row.total_votes ?? 0), 0);
  const certified = entries.every((e) => e.row.certified);
  const contested = entries.some((e) => e.row.contested);
  const topWinnerVotes = winners[0]?.votes ?? null;
  return {
    ...first,
    total_votes: totalVotes > 0 ? totalVotes : null,
    winner_votes: topWinnerVotes,
    margin_votes: null,
    contested,
    candidates,
    certified,
  };
}

type Counts = { contests: number; mapped: number; unmapped: number; tooMany: number; tie: number };

/**
 * The rows of one date's stored exports (one per county site of a several-per-date source), each
 * certified as `certified` says per election key and export.
 */
function historyRows(input: {
  readonly ctx: RunContext;
  readonly source: HistorySource;
  readonly date: string;
  readonly exports: readonly {
    readonly stored: StoredExport;
    readonly tallies: readonly ContestTally[];
  }[];
  readonly parse: ParseContext;
  readonly inventory: InventoryResolveContext | null;
  readonly seatsUpNext: ReadonlyMap<string, number | null>;
  readonly stagger: ReadonlyMap<string, readonly StaggerScheduleGroup[]>;
  readonly seatCountKnown: ReadonlyMap<string, boolean>;
  readonly turnout: ReadonlyMap<string, TurnoutClass>;
  readonly certified: (electionKey: string | null, stored: StoredExport) => boolean;
  readonly counts: Counts;
}): { readonly rows: BResult[]; readonly contestTerms: ContestTermRow[] } {
  if (input.source.inventoryOnly) return { rows: [], contestTerms: [] };
  const { source, date, parse, counts } = input;
  const state = source.state;
  const offices = new Map(parse.offices.map((office) => [office.slug, office]));
  const resolved: { stored: StoredExport; tally: ContestTally; contest: ResolvedResultContest }[] =
    [];
  const seen = emptyDateOffices();
  seen.president = isPresidentialDate(date);
  for (const { stored, tallies } of input.exports) {
    const expanded = expandJointGovernorTallies(tallies);
    if (expanded.refused > 0) {
      counts.contests += expanded.refused;
      counts.unmapped += expanded.refused;
    }
    for (const tally of expanded.tallies) {
      const contests = resolveResultContests(
        state,
        tally,
        date,
        stored.url,
        parse,
        source,
        input.inventory,
      );
      if (contests.length === 0) {
        counts.contests += 1;
        counts.unmapped += 1;
        continue;
      }
      for (const contest of contests) {
        counts.contests += 1;
        resolved.push({ stored, tally, contest });
        noteOffice(seen, offices.get(contest.officeSlug), state);
      }
    }
  }
  disambiguateComparativeShortTerms(date, resolved);
  const top = concurrentTopOffice(seen);
  const partition = aggregateMultiCountyContests({
    source,
    date,
    entries: resolved,
    offices,
    units: input.inventory?.units ?? [],
  });
  counts.unmapped += partition.withheldCount;

  const rows: {
    readonly row: BResult;
    readonly contestName: string;
    readonly officeTypeId: string | null;
  }[] = [];
  const termsByKey = new Map<string, ContestTermRow>();
  const emitHistoryRow = (
    tally: ContestTally,
    contest: ResolvedResultContest,
    certified: boolean,
    sourceUrl: string,
  ): void => {
    const office = offices.get(contest.officeSlug);
    const knownSeatCount = input.seatCountKnown.get(contest.officeSlug);
    const effectiveOfficeSeats = knownSeatCount === false ? null : office?.seats;
    const allowOfficeSizeFallback =
      typeof source.allowOfficeSizeFallback === 'function'
        ? source.allowOfficeSizeFallback(tally)
        : source.allowOfficeSizeFallback === true;
    const magnitude = resolveContestMagnitude({
      tally,
      seatsUpNext: input.seatsUpNext.get(contest.officeSlug),
      officeSeats: effectiveOfficeSeats,
      seatKey: contest.seatKey,
      electionDate: date,
      stagger: input.stagger.get(contest.officeSlug),
      seatCountKnown: knownSeatCount,
      officePlaceholder: office?.placeholder,
      allowOfficeSizeFallback,
      state,
      ...(office?.officeTypeId === undefined ? {} : { officeTypeId: office.officeTypeId }),
      kind: contest.kind,
    });
    let turnoutClass: TurnoutClass | null =
      contest.electionKey === null ? null : (input.turnout.get(contest.electionKey) ?? null);
    if (turnoutClass === null) {
      try {
        turnoutClass = classifyTurnout({
          date,
          state,
          kind: contest.kind,
          party: contest.party,
          concurrentTopOffice: top,
        });
      } catch (error) {
        if (!(error instanceof RangeError)) throw error;
      }
    }
    if (turnoutClass === null) {
      counts.unmapped += 1;
      return;
    }
    const requireMajority =
      state === 'CA' &&
      contest.kind === 'primary' &&
      contest.party === null &&
      office !== undefined &&
      office.jurisdictionKey !== 'state:CA' &&
      CA_NONPARTISAN_COUNTY_OFFICE_TYPES.has(office.officeTypeId);
    const built = tallyToResult({
      tally,
      officeSlug: contest.officeSlug,
      officeTypeId: office?.officeTypeId ?? null,
      electionDate: date,
      kind: contest.kind,
      party: contest.party,
      seatKey: contest.seatKey,
      magnitude,
      officeSeats: effectiveOfficeSeats,
      electionKey: contest.electionKey,
      turnoutClass,
      certified,
      sourceUrl,
      checkedAt: input.ctx.now.toISOString(),
      winnerThreshold: arkansasWinnerThreshold(state, date, contest.kind, office?.officeTypeId),
      requireMajority,
    });
    if ('skipped' in built) {
      if (built.skipped === 'tie') counts.tie += 1;
      else if (built.skipped === 'too_many_candidates') counts.tooMany += 1;
      else counts.unmapped += 1;
      return;
    }
    counts.mapped += 1;
    rows.push({
      row: built,
      contestName: tally.contestName,
      officeTypeId: office?.officeTypeId ?? null,
    });
    const parsedTerm = parseContestTerm(tally.contestName, { electionDate: date });
    if (parsedTerm !== null) {
      termsByKey.set(built.source_key, toContestTermRow(built.source_key, parsedTerm));
    }
  };

  for (const group of partition.combined) {
    const [first] = group.entries;
    if (first === undefined) continue;
    const allCertified = group.entries.every(
      (e) =>
        (!fromOwnerSave(e.stored) || reviewedFor(source, date, e.stored)) &&
        input.certified(e.contest.electionKey, e.stored),
    );
    emitHistoryRow(group.tally, group.contest, allCertified, first.stored.url);
  }
  for (const { stored, tally, contest } of partition.ordinary) {
    emitHistoryRow(
      tally,
      contest,
      (!fromOwnerSave(stored) || reviewedFor(source, date, stored)) &&
        input.certified(contest.electionKey, stored),
      stored.url,
    );
  }
  // Rows that share a source key cannot be told apart (an unexpired term beside the regular seat,
  // or one office's contest in several county sites' exports): drop them UNLESS every colliding
  // row is a distinct ward of the same whole-council office on the same election date.
  const byKey = new Map<
    string,
    {
      readonly row: BResult;
      readonly contestName: string;
      readonly officeTypeId: string | null;
    }[]
  >();
  for (const item of rows) {
    byKey.set(item.row.source_key, [...(byKey.get(item.row.source_key) ?? []), item]);
  }
  const kept: BResult[] = [];
  for (const list of byKey.values()) {
    const [only] = list;
    if (list.length === 1 && only !== undefined) {
      kept.push(only.row);
    } else {
      const mergedWards = combineDistinctWardResults(list);
      if (mergedWards !== null) {
        kept.push(mergedWards);
        counts.mapped -= list.length - 1;
      } else {
        counts.mapped -= list.length;
        counts.unmapped += list.length;
      }
    }
  }
  const keptKeys = new Set(kept.map((r) => r.source_key));
  const contestTerms = [...termsByKey.values()]
    .filter((term) => keptKeys.has(term.result_key))
    .sort((a, b) => byteOrder(a.result_key, b.result_key));
  return {
    rows: kept.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    contestTerms,
  };
}

type HistoryStatus = 'loaded' | 'robots' | 'none';

function outcomeOf(input: {
  readonly source: HistorySource;
  readonly date: string;
  readonly status: HistoryStatus;
  readonly rows: readonly BResult[];
  readonly contestTerms: readonly ContestTermRow[];
  readonly stored: StoredExport | null;
  readonly failures: number;
  readonly counts: Counts;
  readonly labelled: boolean;
}): StateResultsOutcome {
  const { source, counts } = input;
  const detail = JSON.stringify({
    source: source.id,
    date: input.date,
    status: input.status,
    dates: input.status === 'loaded' ? 1 : 0,
    contests: counts.contests,
    mapped: counts.mapped,
    unmapped: counts.unmapped,
    skipped: { too_many_candidates: counts.tooMany, tie: counts.tie },
    certified_label: input.labelled,
  });
  const check = { name: `results_history:${source.state}`, passed: input.failures === 0, detail };
  return {
    rows: input.rows,
    ...(input.contestTerms.length > 0 ? { contestTerms: input.contestTerms } : {}),
    datasets:
      input.stored === null
        ? {}
        : {
            [source.id]: {
              edition: input.stored.date,
              downloaded_on: input.stored.fetchedAt.slice(0, 10),
              source_url: input.stored.url,
            },
          },
    check,
    checks: [{ ...check, name: `results_history:${source.state}:${source.id}` }],
    coverage: {
      status: input.status,
      dates: input.status === 'loaded' ? 1 : 0,
      contests: counts.contests,
      mapped: counts.mapped,
      unmapped: counts.unmapped,
      skipped: counts.tooMany + counts.tie,
    },
  };
}

/**
 * Reads one past election of `source` (PIPE-results-state rule 7): its export for `date` is asked
 * for whatever rule 4's window says, conditional on the stored copy, then its tallies become rows
 * as on the window path, merged by the caller by rule 6. A row is certified when today is after
 * its election's certification date (rule 3), or, for a date older than PIPE-expand's window, when
 * the authority labels the export with the source's certified label. Throws
 * HistoryDateRefusedError, with no request, for a date that is not past or whose election night
 * has not ended in the state's zone.
 */
export async function runHistory(
  ctx: RunContext,
  source: HistorySource,
  date: string,
  parseContext: ParseContext,
  certificationByElectionKey: ReadonlyMap<string, string>,
  options: { readonly inventory?: InventoryResolveContext; readonly zone?: string } = {},
): Promise<StateResultsOutcome> {
  const counts: Counts = { contests: 0, mapped: 0, unmapped: 0, tooMany: 0, tie: 0 };
  const done = (
    status: HistoryStatus,
    rows: readonly BResult[],
    contestTerms: readonly ContestTermRow[],
    stored: StoredExport | null,
    failures: number,
    labelled: boolean,
  ): StateResultsOutcome => {
    ctx.log.info('results_history.done', {
      state: source.state,
      source: source.id,
      date,
      status,
      contests: counts.contests,
      mapped: counts.mapped,
      unmapped: counts.unmapped,
      certifiedLabel: labelled,
    });
    return outcomeOf({
      source,
      date,
      status,
      rows,
      contestTerms,
      stored,
      failures,
      counts,
      labelled,
    });
  };

  if (!canReadStored(source)) {
    return done('robots', [], [], null, 0, false);
  }
  const zone =
    options.zone ?? zoneForState(await loadTimezoneRegister(), source.state) ?? FALLBACK_ZONE;
  const refusal = historyRefusal(date, ctx.now, zone);
  if (refusal !== null) {
    throw new HistoryDateRefusedError(source.id, date, refusal);
  }

  let failures = 0;
  const previous =
    (await listReadableExports(ctx, source)).find((stored) => stored.date === date) ?? null;
  let stored = previous;
  // A host the fetcher refuses (a forbidden or link-only host, D-331) is the source's refusal, as
  // on the window path: no failure, and a stored export of the date is still read.
  let refused = source.status !== 'export';
  try {
    if (!refused && (previous === null || !fromOwnerSave(previous))) {
      stored = (await source.fetchDate(ctx, date, previous)) ?? previous;
    }
  } catch (error) {
    if (error instanceof ForbiddenHostError) {
      refused = true;
      ctx.log.warn('results_history.refused', {
        state: source.state,
        source: source.id,
        host: error.host,
      });
    } else {
      if (!(error instanceof ResultsFetchError || error instanceof ResultsFormatError)) {
        throw error;
      }
      failures += 1;
      ctx.log.warn('results_history.fetch_failed', {
        state: source.state,
        source: source.id,
        error: error.name,
      });
    }
  }
  if (stored === null) {
    return done(refused ? 'robots' : 'none', [], [], null, failures, false);
  }

  // The date's newest export, or, for a source that stores one export per site of a date, the
  // newest download of each of its stored files, as the window path reads them.
  const list = exportsByDate(await listReadableExports(ctx, source)).get(date) ?? [stored];
  const { read, failed } = await readDateTallies(
    ctx,
    source,
    date,
    source.severalPerDate === true ? list : list.slice(-1),
  );
  for (const problem of failed) {
    failures += 1;
    ctx.log.warn('results_history.parse_failed', {
      state: source.state,
      source: source.id,
      error: problem.error.name,
    });
  }
  if (read.length === 0) {
    return done('none', [], [], stored, failures, false);
  }

  const pastWindow = date < electionWindow(ctx.today).from;
  const labelledExports = new Set<string>();
  if (pastWindow && source.uncertifiedCopy !== true) {
    for (const item of read) {
      if (
        (!fromOwnerSave(item.stored) || reviewedFor(source, date, item.stored)) &&
        (await labelSeen(ctx, source, item.stored))
      )
        labelledExports.add(item.stored.objectKey);
    }
  }
  const labelled = labelledExports.size > 0;
  const officeRows = await stageRows(ctx, 's04-expand', source.state, 'offices', OfficeSeatsFields);
  const seatsUpNext = new Map(officeRows.map((row) => [row.slug, row.seats_up_next]));
  const refRows = [
    ...(await stageRows(ctx, 's02-known', source.state, 'office_refs', OfficeRefScheduleFields)),
    ...(await stageRows(ctx, 's04-expand', source.state, 'office_refs', OfficeRefScheduleFields)),
  ];
  const stagger = new Map<string, readonly StaggerScheduleGroup[]>();
  const seatCountKnown = new Map<string, boolean>();
  for (const row of officeRows) {
    if (row.seats_known === false || row.seat_count_known === false) {
      seatCountKnown.set(row.slug, false);
    }
  }
  for (const ref of refRows) {
    if (ref.stagger !== undefined && ref.stagger.length > 0) {
      stagger.set(ref.slug, ref.stagger);
    }
    if (ref.seat_count_known === false) {
      seatCountKnown.set(ref.slug, false);
    }
  }
  const turnout = new Map(
    (await stageRows(ctx, 's04-expand', source.state, 'elections', ElectionClassFields)).map(
      (row) => [row.source_key, row.turnout_class],
    ),
  );
  const aggregatedRead =
    source.aggregateDateExports === undefined
      ? read
      : source.aggregateDateExports(read, { log: ctx.log });
  const { rows, contestTerms } = historyRows({
    ctx,
    source,
    date,
    exports: aggregatedRead,
    parse: parseContext,
    inventory: options.inventory ?? null,
    seatsUpNext,
    stagger,
    seatCountKnown,
    turnout,
    certified: (electionKey, item) => {
      if (source.uncertifiedCopy === true) return false;
      const certifiedOn =
        electionKey === null ? undefined : certificationByElectionKey.get(electionKey);
      const effectiveDate = verifiedAtOf(item).slice(0, 10);
      return (
        (certifiedOn !== undefined && ctx.today > certifiedOn && effectiveDate > certifiedOn) ||
        labelledExports.has(item.objectKey)
      );
    },
    counts,
  });
  return done('loaded', rows, contestTerms, stored, failures, labelled);
}
