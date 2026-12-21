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
import { addYears, bump, byteOrder, isCurrentHolder } from './output.ts';
import type { Counts } from './output.ts';

type Winner = NonNullable<BResult['candidates']>[number];

export type HoldersInput = {
  readonly today: string;
  /** Only Idaho's statutory party office, with both vacancy sources checked. */
  readonly idaho?: { elections: readonly BElection[]; blocked: ReadonlySet<string> };
  readonly offices: readonly BOffice[];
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
  readonly conflicts: readonly ConflictRow[];
  readonly counts: Counts;
};

const GENERAL_KINDS: ReadonlySet<BResult['kind']> = new Set(['general', 'general_runoff']);

/** The office's newest certified regular general (or general runoff), with no party. */
export function newestGeneral(results: readonly BResult[]): BResult | null {
  let newest: BResult | null = null;
  for (const result of results) {
    if (!result.certified || result.party !== null || !GENERAL_KINDS.has(result.kind)) continue;
    if (
      newest === null ||
      result.election_date > newest.election_date ||
      (result.election_date === newest.election_date &&
        byteOrder(result.source_key, newest.source_key) > 0)
    ) {
      newest = result;
    }
  }
  return newest;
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
    const general = precinct?.result ?? newestGeneral(results);
    if (general === null) continue;
    const special = results.some(
      (result) =>
        result.certified &&
        result.kind === 'special' &&
        result.election_date > general.election_date,
    );
    if (special) continue;
    const winners = (general.candidates ?? []).filter((candidate) => candidate.winner);
    if (winners.length === 0) continue;
    const sourced = current.get(office.slug) ?? [];
    if (office.term_years === null) {
      if (sourced.length === 0) bump(counts, 'term_unknown', winners.length);
      continue;
    }
    if (addYears(general.election_date, office.term_years) <= input.today) continue;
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
    conflicts,
    counts,
  };
}
