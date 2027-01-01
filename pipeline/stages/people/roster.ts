// Holders from stage 6's roster findings (PIPE-people-photos holders 2 and 3, D-315): local
// officeholders from a jurisdiction's own roster, and the agency roster page as the grounded
// source for statewide holders, which confirms or fills the Open States and Wikidata holders and
// never replaces one. No name is guessed: a roster longer than the office's seats gives none.
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  looksPersonal,
  nameKey,
  nameKeyReadings,
  parseName,
  personSlug,
  sourceKeyName,
} from '@citizenrun/shared';
import type { BOfficeholder, BPerson, BPersonAlias } from '@citizenrun/shared';
import type { HolderRow } from '../../extract/stage6-files.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { photoTermsFor } from './photo-terms.ts';
import type { PhotoTermsEntry } from './photo-terms.ts';

export type RosterInput = {
  readonly state: string;
  /** Optional run date (`YYYY-MM-DD`); drops roster rows whose `term_end` has already passed. */
  readonly today?: string;
  /** stage-out/s06-extract/<ST>/holders */
  readonly holderRows: readonly HolderRow[];
  /** Stages 2 and 4. */
  readonly officeRefs: readonly OfficeRefRow[];
  /** By office slug, from buildHolders' Open States and Wikidata step. */
  readonly statewideHolders: ReadonlyMap<
    string,
    readonly { readonly personKey: string; readonly nameKey: string | null }[]
  >;
  /** data/photo_terms.yaml */
  readonly photoTerms: readonly PhotoTermsEntry[];
};

/** `origin.datasets` of a person the crawl found (PIPE-people-photos step 3). */
export const ROSTER_DATASET = 'crawl';

/** The counters `rosterHolders` reports, in the order of the `holders` check. */
export const ROSTER_COUNTS = [
  'roster_local',
  'roster_statewide',
  'roster_confirmed',
  'roster_mismatch',
  'roster_ambiguous',
  'holder_scanned',
  'holder_unnamed',
  'holder_dataset_office',
  'holder_personal',
  'holder_office_unknown',
  'photo_terms_unsupported',
] as const;

type Found = {
  /** The name part of the person's source key (frozen, D-1016). */
  readonly idKey: string;
  /** The name keys the name can be read as (a two-part surname with or without its hyphen). */
  readonly readings: readonly string[];
  readonly name: string;
  readonly first: string | null;
  readonly middle: string | null;
  readonly last: string | null;
  readonly suffix: string | null;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function collapse(value: string): string {
  return value.trim().replace(/\s+/g, ' ');
}

function rosterPerson(slug: string, found: Found): BPerson {
  const sourceKey = `roster:${slug}:${found.idKey}`;
  return BPersonSchema.parse({
    source_key: sourceKey,
    slug: personSlug(found.name, sourceKey),
    name: found.name,
    first_name: found.first,
    middle_name: found.middle,
    last_name: found.last,
    suffix: found.suffix,
    party: null,
    photo: null,
    website: null,
    roster_only: false,
    origin: { created_by: 'bundle', key: sourceKey, datasets: [ROSTER_DATASET] },
  });
}

function rosterHolder(slug: string, personKey: string): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: `${slug}|${personKey}|`,
    office_key: slug,
    person_key: personKey,
    seat_label: null,
    since: null,
    until: null,
    seat_up_next: null,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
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
    if (!out.has(sourceKey)) {
      out.set(
        sourceKey,
        BPersonAliasSchema.parse({ source_key: sourceKey, person_key: person.source_key, alias }),
      );
    }
  }
  return [...out.values()];
}

function holdsPersonalText(person: BPerson, aliases: readonly BPersonAlias[]): boolean {
  const strings = [
    person.name,
    person.first_name,
    person.middle_name,
    person.last_name,
    person.suffix,
    ...aliases.map((alias) => alias.alias),
  ];
  return strings.some((value) => value !== null && looksPersonal(value));
}

/**
 * Stage 9's people, officeholders and aliases from one state's roster findings. Scanned rows,
 * names with no name key and names that look like contact data are left out; an office of stage
 * 2 keeps its dataset holders.
 */
export function rosterHolders(input: RosterInput): {
  readonly people: readonly BPerson[];
  readonly officeholders: readonly BOfficeholder[];
  readonly aliases: readonly BPersonAlias[];
  readonly counts: Record<string, number>;
} {
  const counts: Record<string, number> = Object.fromEntries(ROSTER_COUNTS.map((n) => [n, 0]));
  const bump = (name: string, by = 1) => {
    counts[name] = (counts[name] ?? 0) + by;
  };

  // Each office's roster: its distinct name keys, each with the first spelling in byte order.
  const rosters = new Map<string, Map<string, Found>>();
  const rows = [...input.holderRows].sort(
    (a, b) =>
      byteOrder(a.office_key, b.office_key) ||
      byteOrder(a.name, b.name) ||
      byteOrder(a.url, b.url) ||
      byteOrder(a.unit_sha256, b.unit_sha256),
  );
  for (const row of rows) {
    if (row.evidence_kind === 'scanned') {
      bump('holder_scanned');
      continue;
    }
    if (
      input.today !== undefined &&
      row.term_end !== undefined &&
      row.term_end < input.today.slice(0, row.term_end.length)
    ) {
      continue;
    }
    const name = collapse(row.name);
    if (looksPersonal(name)) {
      bump('holder_personal');
      continue;
    }
    const parts = parseName(name, 'auto');
    const key = nameKey(parts.first, parts.last);
    const idKey = sourceKeyName(parts.first, parts.last);
    if (key === null || idKey === null) {
      bump('holder_unnamed');
      continue;
    }
    const readings = nameKeyReadings(parts);
    const roster = rosters.get(row.office_key) ?? new Map<string, Found>();
    let matchedKey: string | null = roster.has(key) ? key : null;
    if (matchedKey === null) {
      for (const [existingKey, existingFound] of roster) {
        if (readings.some((reading) => existingFound.readings.includes(reading))) {
          matchedKey = existingKey;
          break;
        }
      }
    }
    if (matchedKey === null) {
      roster.set(key, {
        idKey,
        readings,
        name,
        first: parts.first,
        middle: parts.middle,
        last: parts.last,
        suffix: parts.suffix,
      });
    } else {
      const existing = roster.get(matchedKey);
      if (existing !== undefined) {
        const mergedReadings = [...new Set([...existing.readings, ...readings])];
        const preferNew = !existing.name.includes('-') && name.includes('-');
        roster.set(
          matchedKey,
          preferNew
            ? {
                idKey,
                readings: mergedReadings,
                name,
                first: parts.first,
                middle: parts.middle,
                last: parts.last,
                suffix: parts.suffix,
              }
            : { ...existing, readings: mergedReadings },
        );
      }
    }
    rosters.set(row.office_key, roster);
  }

  const refs = new Map<string, OfficeRefRow>();
  for (const ref of input.officeRefs) {
    if (!refs.has(ref.slug)) refs.set(ref.slug, ref);
  }
  const people = new Map<string, BPerson>();
  const officeholders = new Map<string, BOfficeholder>();
  const aliases = new Map<string, BPersonAlias>();
  const add = (ref: OfficeRefRow, found: Found, local: boolean): boolean => {
    const person = rosterPerson(ref.slug, found);
    const personAliases = aliasesOf(person);
    if (holdsPersonalText(person, personAliases)) {
      bump('holder_personal');
      return false;
    }
    // The photo gate: no entry, no photo and no request; an entry takes none either (D-333).
    if (local && photoTermsFor(ref.jurisdiction_key, input.photoTerms) !== null) {
      bump('photo_terms_unsupported');
    }
    people.set(person.source_key, person);
    const holder = rosterHolder(ref.slug, person.source_key);
    officeholders.set(holder.source_key, holder);
    for (const alias of personAliases) aliases.set(alias.source_key, alias);
    return true;
  };

  for (const slug of [...rosters.keys()].sort(byteOrder)) {
    const roster = rosters.get(slug);
    if (roster === undefined) continue;
    const ref = refs.get(slug);
    if (ref === undefined) {
      bump('holder_office_unknown', roster.size);
      continue;
    }
    if (ref.origin === 's02-known' || ref.origin === 's02-coops') {
      bump('holder_dataset_office', roster.size);
      continue;
    }
    const names = [...roster.entries()].sort(([a], [b]) => byteOrder(a, b));
    if (ref.jurisdiction_key === `state:${input.state}`) {
      // Statewide: the agency roster confirms or fills the dataset holders (D-315).
      const existing = input.statewideHolders.get(slug) ?? [];
      if (existing.length > 0) {
        const keys = new Set(existing.map((holder) => holder.nameKey));
        const read = new Set(names.flatMap(([, found]) => found.readings));
        for (const holder of existing) {
          if (holder.nameKey !== null && read.has(holder.nameKey)) bump('roster_confirmed');
        }
        for (const [, found] of names) {
          if (!found.readings.some((key) => keys.has(key))) bump('roster_mismatch');
        }
        continue;
      }
      if (names.length > ref.seats) {
        bump('roster_ambiguous');
        continue;
      }
      for (const [, found] of names) {
        if (add(ref, found, false)) bump('roster_statewide');
      }
      continue;
    }
    if (names.length > ref.seats) {
      bump('roster_ambiguous');
      continue;
    }
    for (const [, found] of names) {
      if (add(ref, found, true)) bump('roster_local');
    }
  }

  const sorted = <T extends { source_key: string }>(map: ReadonlyMap<string, T>): T[] =>
    [...map.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  return {
    people: sorted(people),
    officeholders: sorted(officeholders),
    aliases: sorted(aliases),
    counts,
  };
}
