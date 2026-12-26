// The Maryland State Archives publishes the elected board lists in each
// county executive branch. The electoral offices belong to the school system.
// The selected templates in data/templates/md/schools.yaml have an exact
// match for every seat below. Never collapse residence districts into a pool.
import { matchesSubDistrictKey } from '../../lib/district-keys.ts';
import { resolveDirectoryCheckOnDay } from './roster-retention.ts';
import { looksPersonal, nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { MD_MANUAL } from '../../sources/state-local-rosters/md.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

// Maryland Education Article §§ 3-2A-01/02, 3-401, 3-701, 3-1301,
// 3-13A-01/02. December 8 is after the first Monday and first Tuesday
// transitions. Wicomico's seven district seats begin with this election.
// No term in this set is inferred from a winner or assigned an exact day.
const plans = [
  {
    county: 'Carroll',
    path: 'carr',
    fips: '24013',
    count: 5,
    size: 5,
    seat: 'pool',
    district: 'tiger:unsd:2400210',
  },
  {
    county: 'Washington',
    path: 'wa',
    fips: '24043',
    count: 7,
    size: 7,
    seat: 'pool',
    district: 'tiger:unsd:2400660',
  },
  {
    county: 'Anne Arundel',
    path: 'an',
    fips: '24003',
    count: 7,
    size: 7,
    seat: 'Councilmanic Dist.',
    until: '2028',
  },
  {
    county: 'Howard',
    path: 'how',
    fips: '24027',
    count: 5,
    size: 7,
    seat: 'Councilmanic Dist.',
    until: '2028',
  },
  {
    county: 'Wicomico',
    path: 'wi',
    fips: '24045',
    count: 7,
    size: 7,
    seat: 'Dist.',
    until: '2030',
  },
] as const;
type Plan = (typeof plans)[number];

function member(row: DirectoryHolder, plan: Plan, day: string) {
  const url =
    'https://msa.maryland.gov/msa/mdmanual/36loc/' + plan.path + '/html/' + plan.path + 'e.html';
  if (
    row.source_url !== url ||
    row.unit_kind !== 'county' ||
    row.body_name !== 'BOARD OF EDUCATION' ||
    row.office_title !== row.body_name ||
    row.term_years !== 4 ||
    row.term_start !== null ||
    row.read_on !== day ||
    row.roster_party ||
    row.saved_at ||
    row.as_of ||
    !row.name ||
    !row.first ||
    !row.last ||
    !row.quote.startsWith(row.name + ', ') ||
    looksPersonal(row.quote)
  )
    return null;
  const name = holderName(row.name);
  if (
    !name ||
    name.full !== row.name ||
    name.first !== row.first ||
    name.last !== row.last ||
    name.middle !== row.middle ||
    name.suffix !== row.suffix
  )
    return null;
  const identity = nameKey(row.first, row.last);
  if (!identity) return null;
  let tail = row.quote
    .slice(row.name.length + 2)
    .replace(
      /^(?:(?:Esq|Ph\.D|M\.D|Ed\.D|D\.Min|D\.C|D\.D\.S|D\.V\.M|R\.N|J\.D|CPA|P\.E)\.?, )+/u,
      '',
    );
  const role =
    /^(President|Vice[- ]President|Chair(?:man|woman|person)?|Vice[- ]Chair(?:man|woman|person)?),? \(chosen by Board in [A-Z][a-z]+\.?, [12]-year term\),? /.exec(
      tail,
    );
  if (role) tail = tail.slice(role[0].length);
  if (plan.seat === 'pool') {
    if (
      row.seat !== null ||
      row.role !== (role?.[1] ?? null) ||
      tail !== row.term_end ||
      !['2028', '2030'].includes(tail)
    )
      return null;
    return { identity, number: 0, seat: null, name };
  }
  // Anne Arundel and Wicomico publish one "Terms expire" line for
  // the entire elected list. Howard gives the year on each line. The
  // Manual parser retains Councilmanic Dist. in the note or officer quote.
  if (row.term_end !== plan.until) return null;
  const expected = plan.count;
  const match = /^((?:Councilmanic )?Dist\. ([1-7]))(?:, (2028|2030))?$/.exec(tail);
  const seat = match?.[1],
    number = Number(match?.[2]);
  if (
    !seat ||
    seat !== plan.seat + ' ' + String(number) ||
    number > expected ||
    (match[3] ?? null) !== (plan.count === 5 ? plan.until : null) ||
    row.seat !== (plan.seat === 'Dist.' ? seat : null) ||
    row.role !== (role?.[1] ?? (plan.seat === 'Dist.' ? null : seat))
  )
    return null;
  return { identity, number, seat, name };
}

export function marylandSchoolHoldings(input: {
  read: RosterRead<StoredDirectories>;
  today: string;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, today } = input;
  const check = resolveDirectoryCheckOnDay(read, MD_MANUAL.key, today);
  if (
    read.state !== 'MD' ||
    read.source !== 'directories' ||
    check === null ||
    check.day < '2026-12-08' ||
    today >= '2028-11-01'
  )
    return [];
  const checkedAt = check.at;
  const { day } = check;
  const out: RosterHolding[] = [];
  for (const plan of plans) {
    const systems = input.units.filter(
      (u) =>
        u.state === 'MD' &&
        u.kind === 'school_district' &&
        u.name === plan.county + ' County Public Schools',
    );
    const unit = systems[0];
    if (
      systems.length !== 1 ||
      !unit?.census_active ||
      !/^census:\d{6}$/.test(unit.source_key) ||
      input.units.filter((u) => u.source_key === unit.source_key).length !== 1
    )
      continue;
    const howard = plan.county === 'Howard';
    const template =
      plan.county.toLowerCase().replaceAll(' ', '-') +
      '-board-of-education' +
      (howard ? '-districts' : '');
    const refs = input.refs.filter(
      (r) =>
        r.jurisdiction_key === unit.source_key &&
        r.office_type_id === 'school-board' &&
        !(howard && r.template_key === 'howard-board-of-education-at-large'),
    );
    const roster = read.payload.rows.filter(
      (r) =>
        r.directory === MD_MANUAL.key &&
        r.unit_name === plan.county &&
        (r.office_title === 'BOARD OF EDUCATION' || r.body_name === 'BOARD OF EDUCATION'),
    );
    const rows = roster.filter((r) => !(howard && r.seat === 'At Large'));
    const seats = plan.seat === 'pool' ? plan.count : 1;
    if (rows.length !== plan.count || refs.length * seats !== plan.count) continue;
    const members: RosterHolding[] = [];
    // Keep the two Howard at-large seats outside this pass, but reject
    // any identity that also appears on that list.
    const people = new Set(
        roster
          .filter((r) => howard && r.seat === 'At Large' && r.first && r.last)
          .map((r) => nameKey(r.first ?? '', r.last ?? '')),
      ),
      numbers = new Set<number>();
    for (const row of rows) {
      const m = member(row, plan, day);
      if (!m || people.has(m.identity) || (m.number && numbers.has(m.number))) break;
      people.add(m.identity);
      numbers.add(m.number);
      const matched = refs.filter((r) =>
        plan.seat === 'pool'
          ? r.district_key === plan.district
          : matchesSubDistrictKey(r.district_key, unit.source_key, 'district-' + String(m.number)),
      );
      const ref = matched[0];
      if (
        !ref ||
        matched.length !== 1 ||
        ref.origin !== 's04-expand' ||
        ref.jurisdiction_kind !== 'school_district' ||
        ref.template_key !== template ||
        ref.schedule !== 'md_school_board' ||
        ref.track_set !== 'md_school_nonpartisan' ||
        ref.partisan !== false ||
        ref.party !== null ||
        ref.stagger_group !== null ||
        ref.county_geoid !== plan.fips ||
        ref.body_size !== plan.size ||
        ref.term_years !== 4 ||
        ref.seats !== seats ||
        ref.template_seats !== seats ||
        input.blocked.has(ref.slug)
      )
        break;
      const o = input.records.get(ref.slug);
      if (
        !o ||
        o.source_key !== ref.slug ||
        o.slug !== ref.slug ||
        o.placeholder ||
        o.partisan !== false ||
        o.jurisdiction_key !== unit.source_key ||
        o.district_key !== ref.district_key ||
        o.office_type_id !== 'school-board' ||
        o.seats !== seats ||
        o.term_years !== 4 ||
        o.body_size !== plan.size ||
        o.title !==
          unit.name + ' Board of Education' + (m.number ? ', District ' + String(m.number) : '')
      )
        break;
      members.push({
        kind: 'directory',
        officeKey: ref.slug,
        name: m.name.full,
        first: m.name.first,
        last: m.name.last,
        middle: m.name.middle,
        suffix: m.name.suffix,
        seatLabel: m.seat,
        since: null,
        termEnd: null,
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: {
          source_url: row.source_url,
          quote: row.quote,
          confidence: 'medium',
          checked_at: checkedAt,
        },
      });
    }
    if (members.length === plan.count) {
      out.push(
        ...(check.carried ? members.map((h) => ({ ...h, carried: true as const })) : members),
      );
    }
  }
  return out;
}
