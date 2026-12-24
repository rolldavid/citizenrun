// PIPE-derived step 1: the winners of an office's newest certified general as its holders, when no
// other stage names one and their term is still running (D-942 O-A). A sourced holder is never
// replaced: a newer general that names someone else is listed as a conflict (D-944). Pure.
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  looksPersonal,
  nameKeyReadings,
  parseName,
  personSlug,
  sourceKeyName,
} from '@citizenrun/shared';
import type {
  BElection,
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  FieldMetaRow,
} from '@citizenrun/shared';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { ConflictRow } from '../../lib/conflicts.ts';
import { idahoRegister, idahoWinners } from '../../sources/id-precincts.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { termEndFor, termStartDate } from '../../templates/term-start.ts';
import {
  ElectRowSchema,
  addDays,
  addYears,
  bump,
  byteOrder,
  dayNumber,
  isCurrentHolder,
} from './output.ts';
import type { Counts, ElectRow } from './output.ts';

type Winner = NonNullable<BResult['candidates']>[number];

/**
 * Days after an election to hold back a certified winner when the office has no cited term-start
 * rule. Most regular terms begin within 90 days (December through February 1); holding for 100
 * days keeps recent winners from being seated prematurely while keeping earlier-cycle holders
 * seated across the turnover gap.
 */
export const UNKNOWN_START_HOLD_DAYS = 100;

/** Maximum gap in days between a general election and a subsequent runoff in the same cycle. */
const RUNOFF_WINDOW_DAYS = 90;

export type SeatClaim =
  | { readonly state: 'seated'; readonly from: string; readonly to: string }
  | {
      readonly state: 'elect';
      readonly takesOfficeOn: string | null;
      readonly basis: 'cited_term_start' | 'unknown_start';
    }
  | { readonly state: 'term_unknown' }
  | { readonly state: 'expired' };

export type HoldersInput = {
  readonly today: string;
  /** Only Idaho's statutory party office, with both vacancy sources checked. */
  readonly idaho?: { elections: readonly BElection[]; blocked: ReadonlySet<string> };
  readonly offices: readonly BOffice[];
  /** Cited term-start rule by office slug, when known. Absent means start date is unknown. */
  readonly termStarts?: ReadonlyMap<string, TermStartRule>;
  /** Stage 7's results of the state. */
  readonly results: readonly BResult[];
  /** The `checked_at` of a result that has none: the results output's finish time. */
  readonly resultsCheckedAt: string;
  /** The dataset a result was read from, for its people's `origin.datasets`. */
  readonly datasetOf: (result: BResult) => string;
  /** Every other stage's officeholders of the state. */
  readonly holders: readonly BOfficeholder[];
  /** Every other stage's people, by key. */
  readonly people: ReadonlyMap<string, BPerson>;
};

export type HoldersOutput = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly elects: readonly ElectRow[];
  readonly conflicts: readonly ConflictRow[];
  readonly counts: Counts;
};

const GENERAL_KINDS: ReadonlySet<BResult['kind']> = new Set(['general', 'general_runoff']);

function compareGeneralDesc(a: BResult, b: BResult): number {
  if (a.election_date !== b.election_date) {
    return a.election_date > b.election_date ? -1 : 1;
  }
  return byteOrder(b.source_key, a.source_key);
}

/** Certified regular generals (and general runoffs) with no party, newest first. */
function certifiedGeneralsDesc(results: readonly BResult[]): BResult[] {
  return results
    .filter((result) => result.certified && result.party === null && GENERAL_KINDS.has(result.kind))
    .sort(compareGeneralDesc);
}

/** The office's newest certified regular general (or general runoff), with no party. */
export function newestGeneral(results: readonly BResult[]): BResult | null {
  return certifiedGeneralsDesc(results)[0] ?? null;
}

/** Election cycle year of `result`, attributing a January runoff to the prior autumn general. */
function cycleYearOf(result: BResult, generals: readonly BResult[]): number {
  const resultYear = Number(result.election_date.slice(0, 4));
  if (result.kind !== 'general_runoff') return resultYear;
  const runoffDay = dayNumber(result.election_date);
  for (const candidate of generals) {
    if (candidate.kind !== 'general' || candidate.election_date >= result.election_date) continue;
    const generalYear = Number(candidate.election_date.slice(0, 4));
    if (
      generalYear < resultYear &&
      runoffDay - dayNumber(candidate.election_date) <= RUNOFF_WINDOW_DAYS
    ) {
      return generalYear;
    }
  }
  return resultYear;
}

function safeTermStart(rule: TermStartRule, electionYear: number): string | null {
  try {
    return termStartDate(rule, electionYear);
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

function safeTermEnd(
  rule: TermStartRule,
  electionYear: number,
  rawStart: string,
  termYears: number,
): string {
  if (Number.isInteger(termYears)) {
    try {
      return termEndFor(rule, electionYear + termYears);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
    }
  }
  return addYears(rawStart, termYears);
}

/**
 * Whether a certified general winner is currently seated, still pending accession (`elect`),
 * expired, or unable to be bounded because `termYears` is null.
 */
export function seatClaim(
  result: BResult,
  generals: readonly BResult[],
  rule: TermStartRule | null,
  termYears: number | null,
  today: string,
): SeatClaim {
  if (rule !== null) {
    const electionYear = cycleYearOf(result, generals);
    const rawStart = safeTermStart(rule, electionYear);
    if (rawStart !== null) {
      // A regular general's statutory term start never precedes election day; a runoff held
      // shortly after the statutory start still cannot seat its winner before the runoff itself.
      const applies =
        rawStart >= result.election_date ||
        (result.kind === 'general_runoff' &&
          dayNumber(result.election_date) - dayNumber(rawStart) <= RUNOFF_WINDOW_DAYS);
      if (applies) {
        const from = rawStart < result.election_date ? result.election_date : rawStart;
        if (today < from) {
          return { state: 'elect', takesOfficeOn: from, basis: 'cited_term_start' };
        }
        if (termYears === null) {
          return { state: 'term_unknown' };
        }
        const to = safeTermEnd(rule, electionYear, rawStart, termYears);
        if (today >= to) {
          return { state: 'expired' };
        }
        return { state: 'seated', from, to };
      }
    }
  }
  const safeStart = addDays(result.election_date, UNKNOWN_START_HOLD_DAYS);
  if (today < safeStart) {
    return { state: 'elect', takesOfficeOn: null, basis: 'unknown_start' };
  }
  if (termYears === null) {
    return { state: 'term_unknown' };
  }
  // With no cited start rule on file, end the prior winner on 31 December of the year the term
  // runs out (exclusive end 1 January of the following year), rather than holding them into
  // February or cutting them off on election day.
  const endYear = Number.isInteger(termYears)
    ? cycleYearOf(result, generals) + termYears
    : Number(addYears(result.election_date, termYears).slice(0, 4));
  const safeEnd = `${String(endYear + 1)}-01-01`;
  if (today >= safeEnd) {
    return { state: 'expired' };
  }
  return { state: 'seated', from: safeStart, to: safeEnd };
}

/** The winner's line as the result row writes it: `<name> <votes>`. */
export function winnerQuote(winner: Winner): string {
  return `${winner.name} ${String(winner.votes)}`;
}

/** The name part of a winner's person source key (frozen, D-1016); null when it names nobody. */
function winnerKey(winner: Winner): string | null {
  const parts = parseName(winner.name, 'auto');
  return sourceKeyName(parts.first, parts.last);
}

/** The name keys a winner's name can be read as (a two-part surname with or without its hyphen). */
function winnerReadings(winner: Winner): readonly string[] {
  return nameKeyReadings(parseName(winner.name, 'auto'));
}

function personReadings(person: BPerson | undefined): readonly string[] {
  if (person === undefined) return [];
  const parts =
    person.first_name === null && person.last_name === null
      ? parseName(person.name, 'auto')
      : { first: person.first_name, middle: person.middle_name, last: person.last_name };
  return nameKeyReadings(parts);
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function winnerPerson(slug: string, key: string, winner: Winner, dataset: string): BPerson {
  const sourceKey = `result:${slug}:${key}`;
  const name = collapse(winner.name);
  const parts = parseName(name, 'auto');
  return BPersonSchema.parse({
    source_key: sourceKey,
    slug: personSlug(name, sourceKey),
    name,
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
    party: winner.party,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key: sourceKey, datasets: [dataset] },
  });
}

function aliasesOf(person: BPerson): BPersonAlias[] {
  const values = [
    person.name,
    person.first_name !== null && person.last_name !== null
      ? `${person.first_name} ${person.last_name}`
      : null,
  ];
  const out = new Map<string, BPersonAlias>();
  for (const value of values) {
    if (value === null || value.trim() === '') continue;
    const alias = collapse(value);
    const sourceKey = `${person.source_key}|${alias}`;
    out.set(
      sourceKey,
      BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
    );
  }
  return [...out.values()];
}

/** The holder's conflict value: its person key, or its `since` when the key is not one a conflict may name. */
function chosenValue(holder: BOfficeholder): string | null {
  const probe = (value: string) =>
    ConflictRowSchema.shape.chosen.shape.value.safeParse(value).success ? value : null;
  return probe(holder.person_key) ?? (holder.since === null ? null : probe(holder.since));
}

/**
 * Derived holders, their people and aliases, and the conflicts with sourced holders
 * (PIPE-derived step 1).
 * Offices are visited in byte order of their slugs.
 */
export function deriveHolders(input: HoldersInput): HoldersOutput {
  const counts: Counts = {};
  const byOffice = new Map<string, BResult[]>();
  for (const result of input.results) {
    const list = byOffice.get(result.office_key) ?? [];
    list.push(result);
    byOffice.set(result.office_key, list);
  }
  const current = new Map<string, BOfficeholder[]>();
  for (const holder of input.holders) {
    if (!isCurrentHolder(holder, input.today)) continue;
    const list = current.get(holder.office_key) ?? [];
    list.push(holder);
    current.set(holder.office_key, list);
  }
  const people = new Map<string, BPerson>();
  const aliases = new Map<string, BPersonAlias>();
  const officeholders = new Map<string, BOfficeholder>();
  const elects = new Map<string, ElectRow>();
  const conflicts: ConflictRow[] = [];

  const idaho = input.idaho
    ? idahoWinners({
        ...input,
        elections: input.idaho.elections,
        blocked: new Set([
          ...input.idaho.blocked,
          ...input.holders
            .filter((h) => h.until === null || h.until >= '2026-05-27')
            .map((h) => h.office_key),
        ]),
      })
    : null;
  const offices = [...input.offices].sort((a, b) => byteOrder(a.slug, b.slug));
  for (const office of offices) {
    const results = byOffice.get(office.slug) ?? [];
    const precinct = idaho?.get(office.slug);
    const idParty = input.idaho && office.office_type_id === 'party-precinct-committee';
    if (idParty && !precinct) {
      if (results.length) bump(counts, 'id_precinct_unverified');
      continue;
    }
    if (precinct && idahoRegister(precinct.district)) {
      bump(counts, 'id_precinct_roster_scope');
      continue;
    }
    const sourced = current.get(office.slug) ?? [];
    const hasSpecialAfter = (date: string) =>
      results.some(
        (result) => result.certified && result.kind === 'special' && result.election_date > date,
      );

    let general: BResult | null = null;
    if (precinct) {
      // Idaho precinct committeemen enforce their own statutory term and review window.
      if (office.term_years === null) {
        const winners = (precinct.result.candidates ?? []).filter((c) => c.winner);
        if (sourced.length === 0 && winners.length > 0) {
          bump(counts, 'term_unknown', winners.length);
        }
        continue;
      }
      if (addYears(precinct.result.election_date, office.term_years) <= input.today) continue;
      general = precinct.result;
    } else {
      const generals = certifiedGeneralsDesc(results);
      if (generals.length === 0) continue;
      const rule = input.termStarts?.get(office.slug) ?? null;
      let pending: {
        readonly result: BResult;
        readonly takesOfficeOn: string | null;
        readonly basis: 'cited_term_start' | 'unknown_start';
      } | null = null;
      let termUnknown: BResult | null = null;

      for (const candidateResult of generals) {
        const claim = seatClaim(candidateResult, generals, rule, office.term_years, input.today);
        if (claim.state === 'elect') {
          if (pending === null) {
            const hasWinners = (candidateResult.candidates ?? []).some((c) => c.winner);
            if (hasWinners) {
              pending = {
                result: candidateResult,
                takesOfficeOn: claim.takesOfficeOn,
                basis: claim.basis,
              };
            }
          }
          continue;
        }
        if (claim.state === 'seated') {
          general = candidateResult;
          break;
        }
        if (claim.state === 'term_unknown') {
          termUnknown = candidateResult;
          break;
        }
      }

      if (pending !== null && !hasSpecialAfter(pending.result.election_date)) {
        const pendingWinners = (pending.result.candidates ?? []).filter((c) => c.winner);
        if (pendingWinners.length <= office.seats) {
          const pendingCheckedAt = pending.result.checked_at ?? input.resultsCheckedAt;
          for (const winner of pendingWinners) {
            const key = winnerKey(winner);
            const name = collapse(winner.name);
            if (key === null || looksPersonal(winner.name) || looksPersonal(name)) continue;
            const personKey = `result:${office.slug}:${key}`;
            const electKey = `${office.slug}|${personKey}|${pending.result.source_key}`;
            if (elects.has(electKey)) continue;
            elects.set(
              electKey,
              ElectRowSchema.parse({
                office_key: office.slug,
                person_key: personKey,
                name,
                result_key: pending.result.source_key,
                election_date: pending.result.election_date,
                takes_office_on: pending.takesOfficeOn,
                basis: pending.basis,
                source_url: pending.result.source_url,
                checked_at: pendingCheckedAt,
              }),
            );
            bump(counts, 'derived_elected');
            if (pending.basis === 'unknown_start') {
              bump(counts, 'derived_elected_unknown_start');
            }
          }
        }
      }

      if (general === null) {
        if (
          termUnknown !== null &&
          sourced.length === 0 &&
          !hasSpecialAfter(termUnknown.election_date)
        ) {
          const unknownWinners = (termUnknown.candidates ?? []).filter((c) => c.winner);
          if (unknownWinners.length > 0) {
            bump(counts, 'term_unknown', unknownWinners.length);
          }
        }
        continue;
      }
    }

    if (hasSpecialAfter(general.election_date)) continue;
    const winners = (general.candidates ?? []).filter((candidate) => candidate.winner);
    if (winners.length === 0) continue;
    const checkedAt = general.checked_at ?? input.resultsCheckedAt;

    if (sourced.length === 0) {
      // Count every declared winner before parsing any names. An unreadable
      // name cannot resolve an uncertain district or a contested seat count.
      if (winners.length > office.seats) {
        bump(counts, 'derived_over_seats', winners.length);
        continue;
      }
      for (const winner of winners) {
        const key = winnerKey(winner);
        if (key === null || looksPersonal(winner.name)) {
          bump(counts, 'winner_unnamed');
          continue;
        }
        const person = winnerPerson(office.slug, key, winner, input.datasetOf(general));
        const personAliases = aliasesOf(person);
        if (personAliases.some((alias) => looksPersonal(alias.alias))) {
          bump(counts, 'winner_unnamed');
          continue;
        }
        const holderKey = `${office.slug}|${person.source_key}|`;
        if (officeholders.has(holderKey)) continue;
        const proof: FieldMetaRow = {
          source_url: general.source_url,
          quote: winnerQuote(winner),
          confidence: 'low',
          checked_at: checkedAt,
          ...(precinct
            ? {
                rule_citation:
                  'Idaho Code §§ 34-601, 34-624, 34-502. Elected at primary, subject to replacement. State precinct ID ' +
                  precinct.district.sourceId +
                  '.',
              }
            : {}),
          derived: { rule: 'result_winner', inputs: [general.source_key] },
        };
        people.set(person.source_key, person);
        for (const alias of personAliases) aliases.set(alias.source_key, alias);
        officeholders.set(
          holderKey,
          BOfficeholderSchema.parse({
            source_key: holderKey,
            office_key: office.slug,
            person_key: person.source_key,
            seat_label: null,
            since: null,
            until: null,
            term_end: null,
            seat_up_next: null,
            term_limited: null,
            not_running: null,
            cash_on_hand_cents: null,
            cash_as_of: null,
            cash_source_url: null,
            field_meta: { person: proof },
          }),
        );
        if (precinct) bump(counts, 'id_precinct_derived');
        bump(counts, 'derived_holders');
      }
      continue;
    }

    // A sourced holder stays; a newer general naming other winners is a disagreement (D-944).
    const older = sourced
      .filter((holder) => holder.since === null || holder.since < general.election_date)
      .sort((a, b) => byteOrder(a.source_key, b.source_key));
    const chosen = older[0];
    if (chosen === undefined) continue;
    const held = new Set(
      sourced.flatMap((holder) => personReadings(input.people.get(holder.person_key))),
    );
    const others = winners.filter((winner) => {
      const readings = winnerReadings(winner);
      return readings.length > 0 && !readings.some((key) => held.has(key));
    });
    if (others.length === 0) continue;
    bump(counts, 'holder_conflict');
    const value = chosenValue(chosen);
    const meta = chosen.field_meta['person'];
    const row = {
      table: 'officeholders' as const,
      row_key: chosen.source_key,
      field: 'person',
      chosen: {
        value: value ?? '',
        source_url: meta?.source_url ?? null,
        checked_at: meta?.checked_at ?? checkedAt,
      },
      others: others.slice(0, 5).map((winner) => ({
        value: general.election_date,
        source_url: general.source_url,
        quote: winnerQuote(winner),
        checked_at: checkedAt,
      })),
    };
    const parsed = ConflictRowSchema.safeParse(row);
    if (value === null || !parsed.success) {
      bump(counts, 'holder_conflict_refused');
      continue;
    }
    conflicts.push(parsed.data);
  }

  return {
    people: [...people.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    aliases: [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders: [...officeholders.values()].sort((a, b) =>
      byteOrder(a.source_key, b.source_key),
    ),
    elects: [...elects.values()].sort((a, b) =>
      byteOrder(
        `${a.office_key}|${a.person_key}|${a.result_key}`,
        `${b.office_key}|${b.person_key}|${b.result_key}`,
      ),
    ),
    conflicts,
    counts,
  };
}
