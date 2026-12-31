import { isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { PA_DCED_OFFICIALS, PA_REPORT_PAGE } from '../../sources/state-local-rosters/pa.ts';
import {
  buildPaCountyCorroborationIndex,
  paRosterEvidence,
  resolvePaGroup,
} from '../../sources/state-local-rosters/pa-statewide.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { unit: string; slug: string; size: number };
type Candidate = Target & {
  district: string;
  county: string;
  municipalityCouncil?: boolean;
};

function paUnitKey(name: string) {
  return name
    .toUpperCase()
    .replace(/['’]/gu, '')
    .replace(/[.-]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\bST\b/gu, 'SAINT')
    .replace(/\bMT\b/gu, 'MOUNT');
}

function addTarget(targets: Map<string, Candidate | null>, key: string, candidate: Candidate) {
  targets.set(key, targets.has(key) ? null : candidate);
}

function countyRoleFor(expected: string, officeTypeId: string): string | null {
  if (
    (expected === 'Commissioners' || expected === 'Governing Body') &&
    officeTypeId === 'county-commission'
  )
    return 'COMMISSIONERS';
  if (expected === 'Sheriff' && officeTypeId === 'sheriff') return 'SHERIFF';
  if (expected === 'Treasurer' && officeTypeId === 'county-treasurer') return 'TREASURER';
  if (expected === 'District Attorney' && officeTypeId === 'district-attorney')
    return 'DISTRICT ATTORNEY';
  if (officeTypeId !== 'county-row-other') return null;
  if (expected === 'Coroner') return 'CORONER';
  if (expected === 'Controller') return 'CONTROLLER';
  if (expected === 'Auditors' || expected === 'Auditor') return 'AUDITOR';
  if (expected === 'Jury Commissioner' || expected === 'Jury Commissioners')
    return 'JURY COMMISSIONER';
  if (expected === 'Prothonotary') return 'PROTHONOTARY';
  if (expected === 'Clerk of Courts') return 'CLERK OF COURTS';
  if (expected === 'Recorder of Deeds') return 'RECORDER OF DEEDS';
  if (
    expected === 'Register of Wills' ||
    expected === "Register of Wills and Clerk of Orphans' Court"
  )
    return 'REGISTER OF WILLS';
  return null;
}

export function pennsylvaniaSeats(input: {
  readonly rows: readonly DirectoryHolder[];
  readonly units: readonly BJurisdiction[];
  readonly refs?: readonly OfficeRefRow[];
  readonly records?: ReadonlyMap<
    string,
    Pick<BOffice, 'title' | 'placeholder'> & Partial<Pick<BOffice, 'district_key'>>
  >;
  readonly today: string;
}) {
  const placed = new Map<DirectoryHolder, Target>();
  if (!input.refs || !input.records) return placed;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'PA' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const counties = new Map<string, string | null>();
  for (const ref of input.refs) {
    const u = units.get(ref.jurisdiction_key),
      fips = ref.county_geoid;
    if (
      !u ||
      u.kind !== 'county' ||
      ref.jurisdiction_kind !== 'county' ||
      !fips ||
      !/^42\d{3}$/.test(fips) ||
      ref.district_key !== 'tiger:county:' + fips ||
      !u.name.endsWith(' County')
    )
      continue;
    const name = u.name.slice(0, -7).toUpperCase();
    counties.set(fips, counties.has(fips) && counties.get(fips) !== name ? null : name);
  }
  const targets = new Map<string, Candidate | null>();
  for (const ref of input.refs) {
    const u = units.get(ref.jurisdiction_key),
      fips = ref.county_geoid,
      record = input.records.get(ref.slug);
    if (
      !u ||
      !fips ||
      !record ||
      record.placeholder ||
      ref.origin !== 's04-expand' ||
      ref.jurisdiction_kind !== u.kind ||
      record.district_key !== ref.district_key
    )
      continue;
    const county = counties.get(fips);
    if (!county) continue;

    // Counties (excluding Philadelphia, which is a consolidated first-class city).
    if (u.kind === 'county' && u.name.endsWith(' County')) {
      if (county === 'PHILADELPHIA' || ref.district_key !== 'tiger:county:' + fips) continue;
      if (!record.title.startsWith(u.name + ' ')) continue;
      const expected = record.title.slice(u.name.length + 1);
      const roleKey = countyRoleFor(expected, ref.office_type_id);
      if (!roleKey) continue;
      addTarget(targets, county + '|' + roleKey, {
        unit: u.source_key,
        slug: ref.slug,
        size: ref.seats,
        county: fips,
        district: ref.district_key,
      });
      continue;
    }

    const town = u.kind === 'township' && u.name.endsWith(' township');
    const borough =
      u.kind === 'city' &&
      (u.name.endsWith(' borough') ||
        u.name === 'South New Castle CDP' ||
        u.name === 'Bloomsburg town');
    const municipality = u.kind === 'city' && u.name.endsWith(' municipality');
    const cityUnit =
      u.kind === 'city' &&
      ((u.name.endsWith(' city') && u.name !== 'Philadelphia city') || municipality);
    if (town) {
      if (
        !/^tiger:cousub:42\d{8}$/.test(ref.district_key) ||
        !ref.district_key.startsWith('tiger:cousub:' + fips)
      )
        continue;
    } else if (borough || cityUnit) {
      if (!/^tiger:place:42\d{5}$/.test(ref.district_key)) continue;
    } else {
      continue;
    }
    if (!record.title.startsWith(u.name + ' ')) continue;
    const expected = record.title.slice(u.name.length + 1);

    const candidate: Candidate = {
      unit: u.source_key,
      slug: ref.slug,
      size: ref.seats,
      county: fips,
      district: ref.district_key,
      ...(municipality ? { municipalityCouncil: true } : {}),
    };

    if (town) {
      if (
        (expected === 'Board of Supervisors' || expected === 'Board of Commissioners') &&
        ref.office_type_id === 'township-board'
      ) {
        // Accept both Second Class Township Supervisors and First Class Township Commissioners
        // onto the unit's single township-board office.
        addTarget(targets, county + '|' + paUnitKey(u.name) + '|BOARD OF SUPERVISORS', candidate);
        addTarget(targets, county + '|' + paUnitKey(u.name) + '|BOARD OF COMMISSIONERS', candidate);
        continue;
      }
      if (
        (expected === 'Auditor' ||
          expected === 'Tax Collector' ||
          expected === 'Treasurer' ||
          expected === 'Controller') &&
        ref.office_type_id === 'township-officer'
      ) {
        addTarget(
          targets,
          county + '|' + paUnitKey(u.name) + '|' + expected.toUpperCase(),
          candidate,
        );
      }
      continue;
    }

    if (borough) {
      const type =
        expected === 'Auditor' || expected === 'Tax Collector' || expected === 'Controller'
          ? 'city-officer'
          : expected === 'Mayor'
            ? 'mayor'
            : expected === 'Council' &&
                (ref.template_key === 'borough-council' || u.name === 'Bloomsburg town') &&
                (u.name === 'Bloomsburg town' ||
                  (ref.body_size === ref.seats &&
                    ref.seats >= 3 &&
                    ref.seats <= 16 &&
                    ref.term_years === 4))
              ? 'city-council'
              : null;
      if (ref.office_type_id !== type) continue;
      const unitName =
        u.name === 'South New Castle CDP'
          ? 'South New Castle borough'
          : u.name === 'Bloomsburg town'
            ? 'Bloomsburg borough'
            : u.name;
      addTarget(
        targets,
        county + '|' + paUnitKey(unitName) + '|' + expected.toUpperCase(),
        candidate,
      );
      continue;
    }

    // Cities and home-rule municipalities (including Clairton, Mount Lebanon, Penn Hills).
    const cityType =
      expected === 'Controller' || expected === 'Treasurer' || expected === 'Tax Collector'
        ? 'city-officer'
        : expected === 'Mayor'
          ? 'mayor'
          : expected === 'Council'
            ? 'city-council'
            : null;
    if (ref.office_type_id !== cityType) continue;
    const baseName = municipality ? u.name.slice(0, -' municipality'.length) : u.name;
    const cityName = municipality ? baseName + ' city' : u.name;
    addTarget(
      targets,
      county + '|' + paUnitKey(cityName) + '|' + expected.toUpperCase(),
      candidate,
    );
    // Home-rule First Class Townships listed by Census as municipalities (e.g., Mount Lebanon
    // municipality, Penn Hills municipality) already stand as city-council offices; route DCED
    // First Class Township rows onto that existing council/mayor office with no second board.
    if (municipality && expected === 'Council') {
      addTarget(
        targets,
        county + '|' + paUnitKey(baseName + ' township') + '|BOARD OF COMMISSIONERS',
        candidate,
      );
    } else if (municipality && expected === 'Mayor') {
      addTarget(targets, county + '|' + paUnitKey(baseName + ' township') + '|MAYOR', candidate);
    }
  }
  const countyCorroboration = buildPaCountyCorroborationIndex(
    input.rows
      .filter(
        (row) =>
          (row.directory === 'pa-lycoming-local-directory' ||
            row.directory === 'pa-indiana-tax-collectors') &&
          row.name !== null &&
          row.read_on <= input.today &&
          isRosterReadKept(row.read_on, input.today),
      )
      .map((row) => ({
        county:
          row.directory === 'pa-lycoming-local-directory'
            ? 'LYCOMING'
            : row.directory === 'pa-indiana-tax-collectors'
              ? 'INDIANA'
              : null,
        unitName: row.unit_name,
        unitKind: row.unit_kind,
        officeTitle: row.office_title,
        first: row.first,
        last: row.last,
        termEnd: row.term_end,
        sourceUrl: row.source_url,
      })),
  );
  const groups = new Map<
    Candidate,
    { row: DirectoryHolder; e: NonNullable<ReturnType<typeof paRosterEvidence>> }[]
  >();
  for (const row of input.rows) {
    if (
      row.directory !== PA_DCED_OFFICIALS.key ||
      row.source_url !== PA_REPORT_PAGE ||
      !row.name ||
      row.term_start !== null ||
      row.seat !== null ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const e = paRosterEvidence(row.quote, input.today, countyCorroboration);
    if (
      !e ||
      e.row.asOf === null ||
      e.row.asOf > row.read_on ||
      e.row.asOf !== row.as_of ||
      e.row.officeTitle !== row.office_title ||
      (!e.corroborated && e.row.termEnd !== row.term_end) ||
      e.row.unit.kind !== row.unit_kind ||
      e.row.unit.name !== row.unit_name ||
      e.row.holder?.full !== row.name ||
      e.row.holder.first !== row.first ||
      e.row.holder.last !== row.last ||
      e.row.holder.middle !== row.middle ||
      e.row.holder.suffix !== row.suffix
    )
      continue;
    const lookupKey =
      row.unit_kind === 'county'
        ? e.county + '|' + e.role.toUpperCase()
        : e.county +
          '|' +
          paUnitKey([row.unit_name, row.unit_kind].join(' ')) +
          '|' +
          e.role.toUpperCase();
    const target = targets.get(lookupKey);
    if (!target) continue;
    const allowMunicipalityCouncil =
      target.municipalityCouncil === true &&
      e.role === 'Board of Commissioners' &&
      target.size <= e.seats;
    if (!e.variableSeats && !allowMunicipalityCouncil && target.size !== e.seats) continue;
    if (
      e.role === 'Council' &&
      e.council !== null &&
      (e.council.unit !== target.unit ||
        e.council.district !== target.district ||
        e.council.county !== target.county)
    )
      continue;
    const group = groups.get(target) ?? [];
    group.push({ row, e });
    groups.set(target, group);
  }
  for (const [target, group] of groups) {
    // Never reconstruct a group by joining fragments of different reports.
    if (new Set(group.map((g) => g.row.read_on)).size !== 1) continue;
    const resolved = resolvePaGroup(
      group.map((g) => g.e),
      target.size,
    );
    if (resolved === null) continue;
    const keptEvidence = new Set(resolved);
    const { unit, slug, size } = target;
    const office = { unit, slug, size };
    for (const { row, e } of group) {
      if (keptEvidence.has(e)) placed.set(row, office);
    }
  }
  return placed;
}
