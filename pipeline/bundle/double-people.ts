// Finds one person who stands twice in one state's edition. It reports office slugs and person
// keys and changes no row: two people can share a name, and only a source can say which.
import { nameKeyReadings, parseName } from '@citizenrun/shared';
import type { BOffice, BOfficeholder, BPerson } from '@citizenrun/shared';
import { sameBody } from '../stages/derive/moved-seats.ts';
import type { ManifestCheck } from './checks.ts';
import { differentPeople } from './mayor-assignments.ts';

export type DoublePeople = {
  /** One office with one seat, two current holders who read as one person. */
  readonly sameSeat: readonly { readonly office: string; readonly people: readonly string[] }[];
  /** One office with one seat, two current holders with two names: one of them has left. */
  readonly twoNames: readonly { readonly office: string; readonly people: readonly string[] }[];
  /** One office with several seats, two current holders who read as one person. */
  readonly sameBoard: readonly { readonly office: string; readonly people: readonly string[] }[];
  /** One office, a holder of today and a past holder with two keys who read as one person. */
  readonly pastAndNow: readonly { readonly office: string; readonly people: readonly string[] }[];
  /** One name on two offices of a body where nobody holds two (the types of `moved-seats`). */
  readonly sameBody: readonly {
    readonly offices: readonly string[];
    readonly people: readonly string[];
  }[];
  /** A person of a local source with no office at all, named as a holder of this state. */
  readonly pageOnly: readonly { readonly person: string; readonly holder: string }[];
};

/** Counts and public office slugs only (never person names or person keys), for logs and manifests. */
export type DoublePeopleSummary = {
  readonly counts: {
    readonly sameSeat: number;
    readonly twoNames: number;
    readonly sameBoard: number;
    readonly pastAndNow: number;
    readonly sameBody: number;
    readonly pageOnly: number;
  };
  readonly offices: {
    readonly sameSeat: readonly string[];
    readonly twoNames: readonly string[];
    readonly sameBoard: readonly string[];
    readonly pastAndNow: readonly string[];
    readonly sameBody: readonly string[];
  };
};

const LOCAL_KEY = /^(?:wikidata|legistar|roster|result):/;
const DETAIL_MAX = 2000;
const SAME_SEAT_RE = /\bsameSeat=(\d+)\b/;

function readingsOf(person: BPerson): readonly string[] {
  return nameKeyReadings(parseName(person.name, 'first_last'));
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function uniqueSlugs(slugs: Iterable<string>): readonly string[] {
  return [...new Set(slugs)].sort(byteOrder);
}

export function doublePeople(rows: {
  readonly offices: readonly BOffice[];
  readonly officeholders: readonly BOfficeholder[];
  readonly people: readonly BPerson[];
}): DoublePeople {
  const offices = new Map(rows.offices.map((o) => [o.source_key, o]));
  const people = new Map(rows.people.map((p) => [p.source_key, p]));
  const byOffice = new Map<string, BPerson[]>();
  const pastByOffice = new Map<string, BPerson[]>();
  const byBody = new Map<string, { office: BOffice; person: BPerson }[]>();
  const holding = new Set<string>();
  const holderOf = new Map<string, string>();
  for (const h of rows.officeholders) {
    holding.add(h.person_key);
    const person = people.get(h.person_key),
      office = offices.get(h.office_key);
    if (person === undefined || office === undefined) continue;
    if (h.until !== null) {
      pastByOffice.set(h.office_key, [...(pastByOffice.get(h.office_key) ?? []), person]);
      continue;
    }
    byOffice.set(h.office_key, [...(byOffice.get(h.office_key) ?? []), person]);
    for (const reading of readingsOf(person)) {
      if (!holderOf.has(reading)) holderOf.set(reading, h.person_key);
      const at = `${office.jurisdiction_key}|${reading}`;
      byBody.set(at, [...(byBody.get(at) ?? []), { office, person }]);
    }
  }
  const sameSeat: { office: string; people: string[] }[] = [],
    twoNames: typeof sameSeat = [],
    sameBoard: typeof sameSeat = [];
  for (const [slug, holders] of byOffice) {
    const office = offices.get(slug);
    if (office === undefined || office.placeholder || holders.length < 2) continue;
    const pair = holders.flatMap((a, i) =>
      holders
        .slice(i + 1)
        .filter((b) => a.source_key !== b.source_key && differentPeople(a, b) === null)
        .map((b) => [a.source_key, b.source_key]),
    );
    for (const found of pair)
      (office.seats === 1 ? sameSeat : sameBoard).push({ office: slug, people: found });
    if (office.seats === 1 && pair.length === 0)
      twoNames.push({ office: slug, people: holders.map((p) => p.source_key) });
  }
  const pastAndNow = [...byOffice].flatMap(([office, holders]) =>
    holders.flatMap((now) =>
      [...new Set(pastByOffice.get(office) ?? [])]
        .filter((past) => past.source_key !== now.source_key && differentPeople(now, past) === null)
        .map((past) => ({ office, people: [now.source_key, past.source_key] })),
    ),
  );
  const bodies = new Map<string, { offices: string[]; people: string[] }>();
  for (const seats of byBody.values()) {
    for (const [i, a] of seats.entries())
      for (const b of seats.slice(i + 1)) {
        if (!sameBody(a.office, b.office) || differentPeople(a.person, b.person) !== null) continue;
        const slugs = [a.office.slug, b.office.slug].sort(byteOrder);
        const personKeys = [a.person.source_key, b.person.source_key].sort(byteOrder);
        bodies.set(slugs.join('|') + '|' + personKeys.join('|'), {
          offices: slugs,
          people: [a.person.source_key, b.person.source_key],
        });
      }
  }
  const pageOnly = rows.people.flatMap((person) => {
    if (holding.has(person.source_key) || !LOCAL_KEY.test(person.source_key)) return [];
    const holder = readingsOf(person)
      .map((reading) => holderOf.get(reading))
      .find((key) => key !== undefined);
    const other = holder === undefined ? undefined : people.get(holder);
    return holder === undefined || other === undefined || differentPeople(person, other) !== null
      ? []
      : [{ person: person.source_key, holder }];
  });
  return { sameSeat, twoNames, sameBoard, pastAndNow, sameBody: [...bodies.values()], pageOnly };
}

/** Counts and office slugs for logs and manifest checks, strictly omitting person names and keys. */
export function doublePeopleSummary(doubles: DoublePeople): DoublePeopleSummary {
  return {
    counts: {
      sameSeat: doubles.sameSeat.length,
      twoNames: doubles.twoNames.length,
      sameBoard: doubles.sameBoard.length,
      pastAndNow: doubles.pastAndNow.length,
      sameBody: doubles.sameBody.length,
      pageOnly: doubles.pageOnly.length,
    },
    offices: {
      sameSeat: uniqueSlugs(doubles.sameSeat.map((entry) => entry.office)),
      twoNames: uniqueSlugs(doubles.twoNames.map((entry) => entry.office)),
      sameBoard: uniqueSlugs(doubles.sameBoard.map((entry) => entry.office)),
      pastAndNow: uniqueSlugs(doubles.pastAndNow.map((entry) => entry.office)),
      sameBody: uniqueSlugs(doubles.sameBody.flatMap((entry) => entry.offices)),
    },
  };
}

/** Manifest check entry (`double_people:<ST>`) listing all six counts and public office slugs only. */
export function doublePeopleManifestCheck(state: string, doubles: DoublePeople): ManifestCheck {
  const summary = doublePeopleSummary(doubles);
  const parts = [
    `sameSeat=${String(summary.counts.sameSeat)}`,
    `twoNames=${String(summary.counts.twoNames)}`,
    `sameBoard=${String(summary.counts.sameBoard)}`,
    `pastAndNow=${String(summary.counts.pastAndNow)}`,
    `sameBody=${String(summary.counts.sameBody)}`,
    `pageOnly=${String(summary.counts.pageOnly)}`,
  ];
  const slugGroups: readonly (readonly [string, readonly string[]])[] = [
    ['sameSeat_offices', summary.offices.sameSeat],
    ['twoNames_offices', summary.offices.twoNames],
    ['sameBoard_offices', summary.offices.sameBoard],
    ['pastAndNow_offices', summary.offices.pastAndNow],
    ['sameBody_offices', summary.offices.sameBody],
  ];
  for (const [label, slugs] of slugGroups) {
    if (slugs.length > 0) parts.push(`${label}=${slugs.join(',')}`);
  }
  const raw = parts.join(' ');
  const detail = raw.length <= DETAIL_MAX ? raw : `${raw.slice(0, DETAIL_MAX - 3)}...`;
  return { name: `double_people:${state}`, passed: true, detail };
}

/** Reads `sameSeat=<n>` from a previous edition's `double_people:<ST>` manifest check detail. */
export function parseSameSeatFromDetail(detail: string): number | null {
  const match = SAME_SEAT_RE.exec(detail);
  if (match?.[1] === undefined) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}
