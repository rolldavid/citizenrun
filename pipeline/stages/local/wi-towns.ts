import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  wiTownBook,
  wiTownMember,
  wiTownPeriod,
} from '../../sources/state-local-rosters/wi-towns.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string };
const townKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bste\.?\s+/gu, 'sainte ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// Wis. Stat. 60.30(1)(a)1 includes the chair in the three supervisors.
// A larger or numbered board must not be assigned to this office.
export function wiTownSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const placements = new Map<DirectoryHolder, Target>();
  if (!input.records || !input.refs || !wiTownPeriod(input.today)) return placements;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'WI' && u.kind === 'township' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const towns = new Map<string, Target | null>();
  for (const ref of input.refs) {
    const unit = units.get(ref.jurisdiction_key),
      o = input.records.get(ref.slug);
    if (
      !unit ||
      !o ||
      o.placeholder ||
      ref.jurisdiction_kind !== 'township' ||
      ref.origin !== 's04-expand' ||
      ref.office_type_id !== 'township-board' ||
      ref.template_key !== 'wi-muni-town-board' ||
      !ref.county_geoid ||
      !/^tiger:cousub:55\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + ref.county_geoid) ||
      o.district_key !== ref.district_key ||
      ref.seats !== 3 ||
      ref.body_size !== 3 ||
      o.title !== unit.name + ' Board Supervisor'
    )
      continue;
    const key = ref.county_geoid + '|' + townKey(unit.name);
    towns.set(key, towns.has(key) ? null : { slug: ref.slug, unit: unit.source_key });
  }
  const groups = new Map<Target, DirectoryHolder[]>();
  for (const row of input.rows) {
    const book = wiTownBook(row.directory);
    if (!book) continue;
    const target = towns.get(book.fips + '|' + townKey(row.unit_name + ' town'));
    if (!target) continue;
    const group = groups.get(target) ?? [];
    group.push(row);
    groups.set(target, group);
  }
  for (const [target, rows] of groups) {
    if (
      rows.length !== 3 ||
      new Set(rows.map((r) => r.read_on)).size !== 1 ||
      !/^Chair(?:man|person)?\|Supervisor\|Supervisor$/.test(
        rows
          .map((r) => r.office_title)
          .sort()
          .join('|'),
      )
    )
      continue;
    const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
    if (names.size !== 3 || names.has(null)) continue;
    if (
      !rows.every((row) => {
        const book = wiTownBook(row.directory);
        if (!book) return false;
        const proof = wiTownMember(
          book,
          row.unit_name,
          row.office_title ?? '',
          row.name ?? '',
          row.read_on,
        );
        const age = Date.parse(input.today) - Date.parse(row.read_on);
        return (
          proof?.holder &&
          age >= 0 &&
          age <= 7 * 86400000 &&
          row.unit_kind === 'township' &&
          proof.sourceUrl === row.source_url &&
          proof.quote === row.quote &&
          proof.holder.first === row.first &&
          proof.holder.last === row.last &&
          proof.holder.middle === row.middle &&
          proof.holder.suffix === row.suffix &&
          row.seat === null &&
          row.term_start === null &&
          row.term_end === null &&
          !row.roster_party &&
          proof.asOf === (row.as_of ?? null) &&
          !row.council_term
        );
      })
    )
      continue;
    for (const row of rows) placements.set(row, target);
  }
  return placements;
}
