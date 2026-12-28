// Verified post-election holder changes (official appointments, certified special/runoff
// winners, certified regular-election winners, and verified vacancies) loaded from
// `data/verified-holder-changes.yaml`.
// Keeps Stage 10a (`s10-derive`) pure while letting verified official acts seat appointees,
// seat recent winners ahead of lagging rosters, and hold stated vacancies open from their
// effective date.
import {
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  kebab,
  looksPersonal,
  nameKeyReadings,
  parseName,
  personSlug,
  sourceKeyName,
} from '@citizenrun/shared';
import type {
  BOffice,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  FieldMetaRow,
} from '@citizenrun/shared';
import type { VerifiedHolderChangeEntry } from '../../lib/data-files.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { byteOrder, isCurrentHolder } from './output.ts';

export type PreparedHolderChanges = {
  /** Sourced holders with stale pre-change rows filtered out where an active verified change applies. */
  readonly sourced: readonly BOfficeholder[];
  /** Source keys of stale sourced holders ended by an active verified change (for bundle assembly). */
  readonly supersededSourcedKeys: readonly string[];
  /** Single-seat office slugs with an active verified vacancy on `today`. */
  readonly vacantOffices: ReadonlySet<string>;
  /** Multi-seat office slugs mapped to normalized seat labels (`kebab(seat_label)`) with active verified vacancies. */
  readonly vacantSeats: ReadonlyMap<string, ReadonlySet<string>>;
  /** Matched active `appointment`, `special_winner`, and `regular_winner` entries ready to emit after `deriveHolders`. */
  readonly activePlacements: readonly {
    readonly office: BOffice;
    readonly entry: VerifiedHolderChangeEntry;
  }[];
  /** Count of single-seat offices and named board seats marked vacant by active verified vacancy entries. */
  readonly vacancyCount: number;
};

export type MergedHolderChanges = {
  readonly people: readonly BPerson[];
  readonly aliases: readonly BPersonAlias[];
  readonly officeholders: readonly BOfficeholder[];
  readonly appliedCount: number;
};

function collapse(value: string): string {
  return value.trim().replace(/\s+/gu, ' ');
}

function isEntryActive(entry: VerifiedHolderChangeEntry, today: string): boolean {
  if (today < entry.effective_on) return false;
  if (entry.until !== null && today >= entry.until) return false;
  if (entry.term_end !== null && today >= entry.term_end) return false;
  return true;
}

function matchesSeat(office: BOffice, seatLabel: string): boolean {
  const wanted = seatLabel.trim().toLowerCase();
  if (office.title.toLowerCase().includes(wanted)) return true;
  const wantedKebab = kebab(seatLabel);
  if (office.slug.endsWith(`-${wantedKebab}`) || office.district_key.endsWith(`:${wantedKebab}`)) {
    return true;
  }
  return false;
}

function matchUniqueOffice(
  entry: VerifiedHolderChangeEntry,
  offices: readonly BOffice[],
  refBySlug: ReadonlyMap<string, OfficeRefRow>,
): BOffice | null {
  if (entry.office_slug !== undefined) {
    const exact = offices.filter((o) => o.slug === entry.office_slug);
    return exact.length === 1 ? (exact[0] ?? null) : null;
  }

  const matches = offices.filter((office) => {
    if (entry.office_type_id !== undefined && office.office_type_id !== entry.office_type_id) {
      return false;
    }
    if (entry.district_key !== undefined && office.district_key !== entry.district_key) {
      return false;
    }
    if (entry.office_template !== undefined) {
      const ref = refBySlug.get(office.slug);
      if (ref?.template_key !== entry.office_template) return false;
    }
    if (entry.seat_label !== null && office.seats === 1 && !matchesSeat(office, entry.seat_label)) {
      return false;
    }
    return true;
  });

  return matches.length === 1 ? (matches[0] ?? null) : null;
}

function nameReadingsOf(rawName: string): ReadonlySet<string> {
  return new Set(nameKeyReadings(parseName(rawName, 'auto')));
}

function personMatchesName(person: BPerson | undefined, targetName: string): boolean {
  if (person === undefined) return false;
  const target = nameReadingsOf(targetName);
  if (target.size === 0) return false;
  const existing = nameReadingsOf(person.name);
  for (const key of existing) {
    if (target.has(key)) return true;
  }
  return false;
}

function isSupersededByFreshSourced(
  sourcedForOffice: readonly BOfficeholder[],
  effectiveOn: string,
): boolean {
  return sourcedForOffice.some((holder) => holder.since !== null && holder.since >= effectiveOn);
}

/**
 * Evaluates verified holder changes for `state` on `today` before `deriveHolders`:
 * - Collects active verified vacancies for single-seat offices (`vacantOffices`)
 * - Removes stale pre-change sourced holders for single-seat offices superseded by an active
 *   verified appointment, special winner, or vacancy (while preserving any fresher sourced holder
 *   with `since >= effective_on`)
 */
export function prepareVerifiedHolderChanges(input: {
  readonly state: string;
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly sourced: readonly BOfficeholder[];
  readonly changes: readonly VerifiedHolderChangeEntry[];
}): PreparedHolderChanges {
  const stateChanges = input.changes.filter(
    (entry) => entry.state === input.state && isEntryActive(entry, input.today),
  );
  if (stateChanges.length === 0) {
    return {
      sourced: input.sourced,
      supersededSourcedKeys: [],
      vacantOffices: new Set(),
      vacantSeats: new Map(),
      activePlacements: [],
      vacancyCount: 0,
    };
  }

  const refBySlug = new Map<string, OfficeRefRow>(input.officeRefs.map((r) => [r.slug, r]));
  const currentSourcedByOffice = new Map<string, BOfficeholder[]>();
  for (const holder of input.sourced) {
    if (!isCurrentHolder(holder, input.today)) continue;
    const list = currentSourcedByOffice.get(holder.office_key) ?? [];
    list.push(holder);
    currentSourcedByOffice.set(holder.office_key, list);
  }

  const vacantOffices = new Set<string>();
  const vacantSeats = new Map<string, Set<string>>();
  const activePlacements: {
    readonly office: BOffice;
    readonly entry: VerifiedHolderChangeEntry;
  }[] = [];
  const supersedeCutoffByOffice = new Map<string, string>();
  const supersedeCutoffBySeat = new Map<string, string>();

  for (const entry of stateChanges) {
    const office = matchUniqueOffice(entry, input.offices, refBySlug);
    if (office === null) continue;
    const currentSourced = currentSourcedByOffice.get(office.slug) ?? [];

    if (entry.kind === 'vacancy') {
      if (office.seats === 1) {
        if (office.seats === 1 && isSupersededByFreshSourced(currentSourced, entry.effective_on)) {
      continue;
    }
        vacantOffices.add(office.slug);
        const prior = supersedeCutoffByOffice.get(office.slug);
        if (prior === undefined || entry.effective_on > prior) {
          supersedeCutoffByOffice.set(office.slug, entry.effective_on);
        }
        continue;
      }
      if (entry.seat_label !== null) {
        const seatKey = kebab(entry.seat_label);
        const seatSourced = currentSourced.filter(
          (holder) => holder.seat_label !== null && kebab(holder.seat_label) === seatKey,
        );
        if (isSupersededByFreshSourced(seatSourced, entry.effective_on)) continue;
        const set = vacantSeats.get(office.slug) ?? new Set<string>();
        set.add(seatKey);
        vacantSeats.set(office.slug, set);
        const fullKey = `${office.slug}|${seatKey}`;
        const prior = supersedeCutoffBySeat.get(fullKey);
        if (prior === undefined || entry.effective_on > prior) {
          supersedeCutoffBySeat.set(fullKey, entry.effective_on);
        }
      }
      continue;
    }

    if (office.seats === 1 && isSupersededByFreshSourced(currentSourced, entry.effective_on)) {
      continue;
    }
    activePlacements.push({ office, entry });
    if (office.seats === 1) {
      const prior = supersedeCutoffByOffice.get(office.slug);
      if (prior === undefined || entry.effective_on > prior) {
        supersedeCutoffByOffice.set(office.slug, entry.effective_on);
      }
    }
  }

  const supersededKeySet = new Set<string>();
  const filteredSourced =
    supersedeCutoffByOffice.size === 0 && supersedeCutoffBySeat.size === 0
      ? input.sourced
      : input.sourced.filter((holder) => {
          const officeCutoff = supersedeCutoffByOffice.get(holder.office_key);
          if (officeCutoff !== undefined) {
            const keep = holder.since !== null && holder.since >= officeCutoff;
            if (!keep) supersededKeySet.add(holder.source_key);
            return keep;
          }
          if (holder.seat_label !== null) {
            const seatCutoff = supersedeCutoffBySeat.get(
              `${holder.office_key}|${kebab(holder.seat_label)}`,
            );
            if (seatCutoff !== undefined) {
              const keep = holder.since !== null && holder.since >= seatCutoff;
              if (!keep) supersededKeySet.add(holder.source_key);
              return keep;
            }
          }
          return true;
        });

  let seatVacancyCount = 0;
  for (const seats of vacantSeats.values()) seatVacancyCount += seats.size;

  return {
    sourced: filteredSourced,
    supersededSourcedKeys: [...supersededKeySet].sort(byteOrder),
    vacantOffices,
    vacantSeats,
    activePlacements,
    vacancyCount: vacantOffices.size + seatVacancyCount,
  };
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

/**
 * Merges active verified `appointment` and `special_winner` placements into Stage 10a's derived
 * people, aliases, and officeholders without duplicating existing sourced or derived rows for
 * the same person on the same office.
 */
export function mergeVerifiedHolderPlacements(input: {
  readonly today: string;
  readonly placements: PreparedHolderChanges['activePlacements'];
  readonly sourced: readonly BOfficeholder[];
  readonly sourcedPeople: ReadonlyMap<string, BPerson>;
  readonly derivedPeople: readonly BPerson[];
  readonly derivedAliases: readonly BPersonAlias[];
  readonly derivedHolders: readonly BOfficeholder[];
}): MergedHolderChanges {
  if (input.placements.length === 0) {
    return {
      people: input.derivedPeople,
      aliases: input.derivedAliases,
      officeholders: input.derivedHolders,
      appliedCount: 0,
    };
  }

  const people = new Map<string, BPerson>(input.derivedPeople.map((p) => [p.source_key, p]));
  const aliases = new Map<string, BPersonAlias>(input.derivedAliases.map((a) => [a.source_key, a]));
  const holders = new Map<string, BOfficeholder>(
    input.derivedHolders.map((h) => [h.source_key, h]),
  );

  const allPeople = new Map<string, BPerson>(input.sourcedPeople);
  for (const p of input.derivedPeople) allPeople.set(p.source_key, p);

  let appliedCount = 0;

  for (const { office, entry } of input.placements) {
    if (entry.holder_name === null) continue;
    const name = collapse(entry.holder_name);
    if (name === '' || looksPersonal(name)) continue;
    const parts = parseName(name, 'auto');
    const nameKey = sourceKeyName(parts.first, parts.last);
    if (nameKey === null) continue;

    // Skip if a current sourced holder already names the same person for this office.
    const alreadySourced = input.sourced.some(
      (h) =>
        h.office_key === office.slug &&
        isCurrentHolder(h, input.today) &&
        personMatchesName(allPeople.get(h.person_key), name),
    );
    if (alreadySourced) continue;

    // For single-seat offices, a verified appointment or special winner takes precedence over
    // any stale derived row for the same office.
    if (office.seats === 1) {
      for (const [key, existing] of holders.entries()) {
        if (existing.office_key === office.slug) {
          holders.delete(key);
        }
      }
    }

    const personKey = `verified:${office.slug}:${nameKey}`;
    const checkedAt = `${entry.verified_on}T00:00:00.000Z`;
    const selectionTag = entry.kind === 'appointment' ? 'Appointed: ' : '';
    const proof: FieldMetaRow = {
      source_url: entry.source_url,
      quote: `${selectionTag}${entry.quote}`,
      confidence: 'high',
      checked_at: checkedAt,
      ...(entry.rule_citation !== null ? { rule_citation: entry.rule_citation } : {}),
    };

    const person = BPersonSchema.parse({
      source_key: personKey,
      slug: personSlug(name, personKey),
      name,
      first_name: parts.first,
      middle_name: parts.middle,
      last_name: parts.last,
      suffix: parts.suffix,
      party: entry.party,
      ...(entry.party !== null ? { field_meta: { party: proof } } : {}),
      photo: null,
      website: null,
      roster_only: false,
      origin: { created_by: 'bundle', key: personKey, datasets: ['verified-holder-changes'] },
    });
    const personAliases = aliasesOf(person);
    if (personAliases.some((a) => looksPersonal(a.alias))) continue;

    const seatSuffix = entry.seat_label ?? '';
    const holderKey = `${office.slug}|${personKey}|${seatSuffix}`;
    if (holders.has(holderKey)) continue;

    const fieldMeta: Record<string, FieldMetaRow> = {
      person: proof,
      since: proof,
      ...(entry.term_end !== null ? { term_end: proof } : {}),
    };

    people.set(person.source_key, person);
    for (const alias of personAliases) aliases.set(alias.source_key, alias);
    holders.set(
      holderKey,
      BOfficeholderSchema.parse({
        source_key: holderKey,
        office_key: office.slug,
        person_key: person.source_key,
        seat_label: entry.seat_label,
        since: entry.effective_on,
        until: entry.until,
        term_end: entry.term_end,
        seat_up_next: null,
        term_limited: null,
        not_running: null,
        cash_on_hand_cents: null,
        cash_as_of: null,
        cash_source_url: null,
        field_meta: fieldMeta,
      }),
    );
    appliedCount += 1;
  }

  return {
    people: [...people.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    aliases: [...aliases.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    officeholders: [...holders.values()].sort((a, b) => byteOrder(a.source_key, b.source_key)),
    appliedCount,
  };
}
