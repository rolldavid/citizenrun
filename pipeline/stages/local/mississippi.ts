// The 82 active S01 counties corroborated by the county FIPS on S04 refs.
// Verify the name, county code, countywide or numbered district identity,
// office template, title, type and capacity together before assigning anyone.
import { matchesSubDistrictKey } from '../../lib/district-keys.ts';
import { isRosterReadKept } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  MS_DIRECTORY,
  MS_AS_OF,
  msCurrent,
  msHeld,
  msHeldSeatCount,
  msJusticeCourtExceedsPopulationCap,
  msName,
  msQuote,
  msOffice,
} from '../../sources/state-local-rosters/ms.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

const counties = new Map([
  ['ADAMS COUNTY', '28001'],
  ['ALCORN COUNTY', '28003'],
  ['AMITE COUNTY', '28005'],
  ['ATTALA COUNTY', '28007'],
  ['BENTON COUNTY', '28009'],
  ['BOLIVAR COUNTY', '28011'],
  ['CALHOUN COUNTY', '28013'],
  ['CARROLL COUNTY', '28015'],
  ['CHICKASAW COUNTY', '28017'],
  ['CHOCTAW COUNTY', '28019'],
  ['CLAIBORNE COUNTY', '28021'],
  ['CLARKE COUNTY', '28023'],
  ['CLAY COUNTY', '28025'],
  ['COAHOMA COUNTY', '28027'],
  ['COPIAH COUNTY', '28029'],
  ['COVINGTON COUNTY', '28031'],
  ['DESOTO COUNTY', '28033'],
  ['FORREST COUNTY', '28035'],
  ['FRANKLIN COUNTY', '28037'],
  ['GEORGE COUNTY', '28039'],
  ['GREENE COUNTY', '28041'],
  ['GRENADA COUNTY', '28043'],
  ['HANCOCK COUNTY', '28045'],
  ['HARRISON COUNTY', '28047'],
  ['HINDS COUNTY', '28049'],
  ['HOLMES COUNTY', '28051'],
  ['HUMPHREYS COUNTY', '28053'],
  ['ISSAQUENA COUNTY', '28055'],
  ['ITAWAMBA COUNTY', '28057'],
  ['JACKSON COUNTY', '28059'],
  ['JASPER COUNTY', '28061'],
  ['JEFFERSON COUNTY', '28063'],
  ['JEFFERSON DAVIS COUNTY', '28065'],
  ['JONES COUNTY', '28067'],
  ['KEMPER COUNTY', '28069'],
  ['LAFAYETTE COUNTY', '28071'],
  ['LAMAR COUNTY', '28073'],
  ['LAUDERDALE COUNTY', '28075'],
  ['LAWRENCE COUNTY', '28077'],
  ['LEAKE COUNTY', '28079'],
  ['LEE COUNTY', '28081'],
  ['LEFLORE COUNTY', '28083'],
  ['LINCOLN COUNTY', '28085'],
  ['LOWNDES COUNTY', '28087'],
  ['MADISON COUNTY', '28089'],
  ['MARION COUNTY', '28091'],
  ['MARSHALL COUNTY', '28093'],
  ['MONROE COUNTY', '28095'],
  ['MONTGOMERY COUNTY', '28097'],
  ['NESHOBA COUNTY', '28099'],
  ['NEWTON COUNTY', '28101'],
  ['NOXUBEE COUNTY', '28103'],
  ['OKTIBBEHA COUNTY', '28105'],
  ['PANOLA COUNTY', '28107'],
  ['PEARL RIVER COUNTY', '28109'],
  ['PERRY COUNTY', '28111'],
  ['PIKE COUNTY', '28113'],
  ['PONTOTOC COUNTY', '28115'],
  ['PRENTISS COUNTY', '28117'],
  ['QUITMAN COUNTY', '28119'],
  ['RANKIN COUNTY', '28121'],
  ['SCOTT COUNTY', '28123'],
  ['SHARKEY COUNTY', '28125'],
  ['SIMPSON COUNTY', '28127'],
  ['SMITH COUNTY', '28129'],
  ['STONE COUNTY', '28131'],
  ['SUNFLOWER COUNTY', '28133'],
  ['TALLAHATCHIE COUNTY', '28135'],
  ['TATE COUNTY', '28137'],
  ['TIPPAH COUNTY', '28139'],
  ['TISHOMINGO COUNTY', '28141'],
  ['TUNICA COUNTY', '28143'],
  ['UNION COUNTY', '28145'],
  ['WALTHALL COUNTY', '28147'],
  ['WARREN COUNTY', '28149'],
  ['WASHINGTON COUNTY', '28151'],
  ['WAYNE COUNTY', '28153'],
  ['WEBSTER COUNTY', '28155'],
  ['WILKINSON COUNTY', '28157'],
  ['WINSTON COUNTY', '28159'],
  ['YALOBUSHA COUNTY', '28161'],
  ['YAZOO COUNTY', '28163'],
]);

const MULTI_SEAT_TEMPLATE_PREFIX: Readonly<Record<string, ReadonlySet<string>>> = {
  constables: new Set([
    'constables',
    'constables-2b',
    'constables-3',
    'constables-4',
    'constables-5',
  ]),
  'justice-court-judge': new Set([
    'justice-court-judge',
    'justice-court-judge-2b',
    'justice-court-judge-3',
    'justice-court-judge-4',
    'justice-court-judge-5',
  ]),
};

function templateMatches(refKey: string | null, expected: string, multiSeat: boolean): boolean {
  if (refKey === null) return false;
  if (!multiSeat) return refKey === expected;
  return MULTI_SEAT_TEMPLATE_PREFIX[expected]?.has(refKey) === true;
}

type Target = { unit: string; slug: string };
export function mississippiSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const result = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records || !msCurrent(input.today)) return result;
  const units = new Map<string, BJurisdiction | null>();
  for (const unit of input.units) {
    if (unit.state !== 'MS' || unit.kind !== 'county' || unit.census_active !== true) continue;
    const county = unit.name.toUpperCase();
    units.set(county, units.has(county) ? null : unit);
  }
  const offices = new Map<string, OfficeRefRow | null>();
  for (const ref of input.refs) {
    const record = input.records.get(ref.slug);
    if (!record || ref.origin !== 's04-expand' || ref.jurisdiction_kind !== 'county') continue;
    const key = ref.jurisdiction_key + '|' + record.title;
    offices.set(key, offices.has(key) ? null : ref);
  }
  const groups = new Map<string, DirectoryHolder[]>();
  for (const row of input.rows) {
    if (row.directory !== MS_DIRECTORY.key || !row.office_title) continue;
    const key = row.unit_name + '|' + row.office_title;
    const group = groups.get(key) ?? [];
    group.push(row);
    groups.set(key, group);
  }
  for (const rows of groups.values()) {
    const first = rows[0];
    if (!first) continue;
    const county = first.unit_name;
    const unit = units.get(county),
      fips = counties.get(county);
    if (!unit || !fips || !first.office_title || msHeld(county, first.office_title)) continue;
    // The 2026 edition lists counties in FIPS order. Harrison spans two consecutive
    // sheets (pages 72 and 73), shifting later counties by one page.
    const page = 49 + (Number(fips) - 28001) / 2 + (fips > '28047' ? 1 : 0);
    const allowedPages = fips === '28047' ? new Set([72, 73]) : new Set([page]);
    const numbered =
      first.office_title === 'Supervisors' || first.office_title === 'Election Commissioners';
    const multiSeatRole =
      first.office_title === 'Constables' || first.office_title === 'Justice Court Judges';
    if (
      new Set(rows.map((r) => r.seat)).size !== rows.length ||
      new Set(rows.map((r) => nameKey(r.first, r.last))).size !== rows.length
    )
      continue;
    if (numbered) {
      const expected = 5 - msHeldSeatCount(county, first.office_title);
      if (rows.length !== expected) continue;
    } else if (multiSeatRole) {
      if (rows.length < 1 || rows.length > 5) continue;
      if (
        first.office_title === 'Justice Court Judges' &&
        msJusticeCourtExceedsPopulationCap(rows.length, unit.population)
      )
        continue;
    } else if (rows.length !== 1) {
      continue;
    }

    const placed = new Map<DirectoryHolder, Target>();
    let multiRefSeats: number | null = null;
    for (const row of rows) {
      if (
        !row.name ||
        !row.office_title ||
        row.unit_kind !== 'county' ||
        msHeld(county, row.office_title, row.seat) ||
        row.as_of !== MS_AS_OF ||
        row.term_start !== null ||
        row.term_end !== null ||
        row.saved_at !== undefined ||
        !msCurrent(row.read_on) ||
        row.read_on > input.today ||
        !isRosterReadKept(row.read_on, input.today) ||
        row.quote !== msQuote(county, row.office_title, row.seat, row.name)
      )
        continue;
      const validUrl = [...allowedPages].some(
        (p) => row.source_url === MS_DIRECTORY.url + '#page=' + String(p),
      );
      if (!validUrl) continue;
      const holder = msName(row.name);
      if (
        !holder ||
        holder.first !== row.first ||
        holder.last !== row.last ||
        holder.middle !== row.middle ||
        holder.suffix !== row.suffix
      )
        continue;
      const descriptor = msOffice(row.office_title, row.seat);
      if (!descriptor) continue;
      const ref = offices.get(unit.source_key + '|' + unit.name + ' ' + descriptor.suffix);
      if (
        !ref ||
        ref.county_geoid !== fips ||
        !templateMatches(ref.template_key, descriptor.template, descriptor.multiSeat) ||
        ref.office_type_id !== descriptor.type
      )
        continue;
      if (descriptor.multiSeat) {
        if (ref.seats < 2 || rows.length > ref.seats) continue;
        if (
          row.office_title === 'Justice Court Judges' &&
          msJusticeCourtExceedsPopulationCap(ref.seats, unit.population)
        )
          continue;
        multiRefSeats = ref.seats;
      } else if (ref.seats !== 1) {
        continue;
      }
      const record = input.records.get(ref.slug);
      const districtMatches = (key: string | undefined): boolean =>
        key !== undefined &&
        (descriptor.district
          ? matchesSubDistrictKey(key, unit.source_key, 'district-' + descriptor.district, fips)
          : key === 'tiger:county:' + fips);
      if (
        !record ||
        record.placeholder ||
        !districtMatches(record.district_key) ||
        !districtMatches(ref.district_key) ||
        record.district_key !== ref.district_key
      )
        continue;
      placed.set(row, { unit: unit.source_key, slug: ref.slug });
    }
    if (placed.size === rows.length && (multiRefSeats === null || placed.size <= multiRefSeats)) {
      for (const [row, target] of placed) result.set(row, target);
    }
  }
  return result;
}
