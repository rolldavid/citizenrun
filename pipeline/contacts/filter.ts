// Pre-write filtering for contact_points using @citizenrun/shared's contactPointSet and
// mayLinkContact so the bundle writer enforces the exact same rules as the loader before writing
// contact_points.ndjson.gz. Refused rows are dropped and tallied strictly by reason code; no
// contact value, label, quote, or person name is ever included in counts or log payloads.
import {
  BContactPointSchema,
  contactPlaceKeys,
  contactPointSet,
  mayLinkContact,
} from '@citizenrun/shared';
import type {
  BContactPoint,
  BElectorContest,
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
  ContactUnit,
} from '@citizenrun/shared';
import { isWithheldContactRole } from './schema.ts';

/** Stage identifier and stage-output file name for collected official contact points. */
export const CONTACT_POINTS_STAGE = 's06-contacts' as const;
export const CONTACT_POINTS_FILE = 'contact_points' as const;

export type ContactFilterEdition = {
  /** UTC calendar day (YYYY-MM-DD) used as the upper bound for `checked_at`. */
  readonly today: string;
  readonly jurisdictions: readonly Pick<
    BJurisdiction,
    'source_key' | 'name' | 'kind' | 'state' | 'parent_key' | 'website' | 'county_gov_site'
  >[];
  readonly offices: readonly Pick<
    BOffice,
    'source_key' | 'slug' | 'jurisdiction_key' | 'office_type_id' | 'title'
  >[];
  readonly people: readonly Pick<BPerson, 'source_key' | 'name'>[];
  readonly officeholders: readonly Pick<BOfficeholder, 'office_key' | 'person_key'>[];
  readonly results: readonly Pick<BResult, 'office_key' | 'candidates'>[];
  readonly electorContests: readonly Pick<BElectorContest, 'office_key' | 'candidates'>[];
  /** Optional known office type IDs for validating `body` owner keys. */
  readonly officeTypeIds?: ReadonlySet<string> | null;
};

export type ContactFilterResult = {
  /** Validated contact points surviving all rules, sorted by `source_key` in UTF-8 byte order. */
  readonly kept: BContactPoint[];
  /** Total candidate rows dropped across all refusal reasons. */
  readonly refusedCount: number;
  /** Counts strictly keyed by refusal reason code (never values, labels, or names). */
  readonly refusedByReason: Readonly<Record<string, number>>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** Builds the set of place keys (`contactPlaceKeys`) for every city, township, and county. */
export function buildEditionPlaces(
  jurisdictions: ContactFilterEdition['jurisdictions'],
): Set<string> {
  const places = new Set<string>();
  for (const jurisdiction of jurisdictions) {
    if (
      jurisdiction.kind === 'city' ||
      jurisdiction.kind === 'township' ||
      jurisdiction.kind === 'county'
    ) {
      for (const key of contactPlaceKeys(jurisdiction.name, jurisdiction.state)) {
        places.add(key);
      }
    }
  }
  return places;
}

/**
 * Collects all officeholders and candidates (from `results` and `elector_contests`) for each
 * jurisdiction so any quote naming a holder or candidate is refused.
 */
export function buildUnitPeopleIndex(edition: ContactFilterEdition): Map<string, string[]> {
  const personNameByKey = new Map(edition.people.map((person) => [person.source_key, person.name]));
  const unitByOffice = new Map<string, string>();
  for (const office of edition.offices) {
    unitByOffice.set(office.source_key, office.jurisdiction_key);
    unitByOffice.set(office.slug, office.jurisdiction_key);
  }

  const byUnit = new Map<string, Set<string>>();
  const addPerson = (officeKey: string, name: string | null | undefined): void => {
    if (name === null || name === undefined || name.trim() === '') return;
    const unitKey = unitByOffice.get(officeKey);
    if (unitKey === undefined) return;
    let names = byUnit.get(unitKey);
    if (names === undefined) {
      names = new Set<string>();
      byUnit.set(unitKey, names);
    }
    names.add(name);
  };

  for (const holder of edition.officeholders) {
    addPerson(holder.office_key, personNameByKey.get(holder.person_key));
  }
  for (const result of edition.results) {
    for (const candidate of result.candidates ?? []) {
      addPerson(result.office_key, candidate.name);
    }
  }
  for (const contest of edition.electorContests) {
    for (const candidate of contest.candidates ?? []) {
      addPerson(contest.office_key, candidate.name);
    }
  }

  return new Map([...byUnit.entries()].map(([unitKey, names]) => [unitKey, [...names]]));
}

/**
 * Filters candidate contact-point rows against `BContactPointSchema`, owner existence, withheld
 * judicial/prosecutorial rules (`mayLinkContact` plus unit-level role check), and
 * `@citizenrun/shared`'s `contactPointSet({ today, places })`.
 */
export function filterContactPoints(
  candidates: readonly unknown[],
  edition: ContactFilterEdition,
): ContactFilterResult {
  const places = buildEditionPlaces(edition.jurisdictions);
  const peopleByUnit = buildUnitPeopleIndex(edition);
  const jurisdictionByKey = new Map(
    edition.jurisdictions.map((jurisdiction) => [jurisdiction.source_key, jurisdiction]),
  );
  const officeByKey = new Map<string, ContactFilterEdition['offices'][number]>();
  for (const office of edition.offices) {
    officeByKey.set(office.source_key, office);
    officeByKey.set(office.slug, office);
  }

  const set = contactPointSet<number>({ today: edition.today, places });
  const rowsByRef = new Map<number, BContactPoint>();
  const reasons = new Map<string, number>();
  const tally = (reason: string): void => {
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1);
  };

  const contactUnitOf = (
    jurisdiction: ContactFilterEdition['jurisdictions'][number],
  ): ContactUnit => {
    const parent =
      jurisdiction.parent_key === null
        ? null
        : (jurisdictionByKey.get(jurisdiction.parent_key) ?? null);
    return {
      key: jurisdiction.source_key,
      name: jurisdiction.name,
      kind: jurisdiction.kind,
      state: jurisdiction.state,
      website: jurisdiction.website,
      countyWebsite: parent !== null && parent.kind === 'county' ? parent.website : null,
      countyGovSite: jurisdiction.county_gov_site ?? null,
      people: peopleByUnit.get(jurisdiction.source_key) ?? [],
    };
  };

  candidates.forEach((candidate, index) => {
    const parsed = BContactPointSchema.safeParse(candidate);
    if (!parsed.success) {
      tally('row_not_valid');
      return;
    }
    const row = parsed.data;

    let jurisdiction: ContactFilterEdition['jurisdictions'][number] | undefined;
    let officeTypeId: string | null = null;
    let officeTitle = '';

    if (row.owner_kind === 'unit') {
      jurisdiction = jurisdictionByKey.get(row.owner_key);
    } else if (row.owner_kind === 'body') {
      const separator = row.owner_key.indexOf('|');
      const unitKey = separator === -1 ? '' : row.owner_key.slice(0, separator);
      const bodyType = separator === -1 ? '' : row.owner_key.slice(separator + 1);
      if (
        edition.officeTypeIds !== undefined &&
        edition.officeTypeIds !== null &&
        !edition.officeTypeIds.has(bodyType)
      ) {
        tally('owner_not_found');
        return;
      }
      jurisdiction = jurisdictionByKey.get(unitKey);
      officeTypeId = bodyType;
    } else {
      const office = officeByKey.get(row.owner_key);
      if (office !== undefined) {
        jurisdiction = jurisdictionByKey.get(office.jurisdiction_key);
        officeTypeId = office.office_type_id;
        officeTitle = office.title;
      }
    }

    if (jurisdiction === undefined) {
      tally('owner_not_found');
      return;
    }

    const unit = contactUnitOf(jurisdiction);

    // Refuse withheld offices (judges, prosecutors, public defenders, chancellors, corporation
    // counsel, referees, and their staff), whether owned by an office, body, or unit.
    if (
      officeTypeId !== null &&
      !mayLinkContact({ officeTypeId, title: officeTitle, jurisdictionName: unit.name })
    ) {
      tally('office_withheld');
      return;
    }
    if (
      isWithheldContactRole(row.label, unit.name) ||
      isWithheldContactRole(row.official_role, unit.name) ||
      isWithheldContactRole(row.recipient_title, unit.name)
    ) {
      tally('office_withheld');
      return;
    }

    rowsByRef.set(index, row);
    set.add(index, row, unit);
  });

  for (const { problem } of set.problems()) {
    tally(problem);
  }

  const kept: BContactPoint[] = [];
  for (const { ref } of set.points()) {
    const row = rowsByRef.get(ref);
    if (row !== undefined) kept.push(row);
  }
  kept.sort((a, b) => byteOrder(a.source_key, b.source_key));

  const sortedReasons: Record<string, number> = {};
  let refusedCount = 0;
  for (const reason of [...reasons.keys()].sort(byteOrder)) {
    const count = reasons.get(reason) ?? 0;
    sortedReasons[reason] = count;
    refusedCount += count;
  }

  return { kept, refusedCount, refusedByReason: sortedReasons };
}
