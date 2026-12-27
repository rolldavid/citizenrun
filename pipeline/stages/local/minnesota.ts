import { isRosterReadKept } from './roster-retention.ts';
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import {
  mnTownships,
  townshipYear,
  townshipOfficer,
} from '../../sources/state-local-rosters/mn-townships.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder } from './state.ts';

type Target = { slug: string; unit: string };
type SizedTarget = Target & { seats: number; board: boolean };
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
export function townshipSeats(input: {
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
  if (!input.refs || !input.records || !townshipYear(input.today)) return placements;
  const units = new Map(
    input.units
      .filter((u) => u.state === 'MN' && u.kind === 'township' && u.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const targets = new Map<string, SizedTarget | null>();
  for (const ref of input.refs) {
    const unit = units.get(ref.jurisdiction_key),
      record = input.records.get(ref.slug);
    if (
      !unit ||
      !record ||
      record.placeholder ||
      ref.jurisdiction_kind !== 'township' ||
      ref.origin !== 's04-expand' ||
      !ref.county_geoid ||
      record.district_key !== ref.district_key ||
      !/^tiger:cousub:27\d{8}$/.test(ref.district_key) ||
      !ref.district_key.startsWith('tiger:cousub:' + ref.county_geoid)
    )
      continue;
    const board = ref.office_type_id === 'township-board';
    if (!board && ref.office_type_id !== 'township-officer') continue;
    if (board ? ref.seats !== 3 && ref.seats !== 5 : ref.seats !== 1) continue;
    for (const title of board ? ['Board of Supervisors'] : ['Clerk', 'Treasurer']) {
      if (record.title !== unit.name + ' ' + title) continue;
      const key = ref.county_geoid + '|' + townKey(unit.name) + '|' + title.toLowerCase();
      targets.set(
        key,
        targets.has(key)
          ? null
          : { slug: ref.slug, unit: unit.source_key, seats: ref.seats, board },
      );
    }
  }
  const groups = new Map<SizedTarget, DirectoryHolder[]>();
  for (const row of input.rows) {
    const s = mnTownships.find((d) => d.key === row.directory);
    if (
      !s ||
      s.url !== row.source_url ||
      !row.name ||
      !row.office_title ||
      row.unit_kind !== 'township' ||
      row.seat !== null ||
      !townshipYear(row.read_on) ||
      row.read_on > input.today ||
      !isRosterReadKept(row.read_on, input.today)
    )
      continue;
    const title = row.office_title;
    const single = title === 'Clerk' || title === 'Treasurer';
    if (
      !single &&
      (s.county === 'Mower' ||
        (title !== 'Supervisor' &&
          title !==
            (s.county === 'Morrison' || s.county === 'Polk' || s.county === 'Becker'
              ? 'Chairperson'
              : 'Chairman')))
    )
      continue;
    const town =
      row.unit_name +
      (s.county === 'Becker'
        ? ' Twp'
        : s.county === 'Morrison' || s.county === 'Mower'
          ? ' Township'
          : '');
    const years = row.quote.split(' … ').slice(3).join(' … ');
    if (!townshipYear(row.read_on, years) || !townshipYear(input.today, years)) continue;
    const evidence = townshipOfficer({ town, title, name: row.name, years }, s, row.read_on);
    if (
      !evidence ||
      evidence.quote !== row.quote ||
      evidence.termStart !== row.term_start ||
      evidence.termEnd !== row.term_end ||
      evidence.holder?.first !== row.first ||
      evidence.holder.last !== row.last ||
      evidence.asOf !== (row.as_of ?? null)
    )
      continue;
    const key =
      s.fips +
      '|' +
      townKey(row.unit_name + ' township') +
      '|' +
      (single ? title : 'Board of Supervisors').toLowerCase();
    const target = targets.get(key);
    if (!target) continue;
    const group = groups.get(target) ?? [];
    group.push(row);
    groups.set(target, group);
  }
  for (const [target, rows] of groups) {
    const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
    if (names.size !== rows.length || names.has(null)) continue;
    if (rows.length !== target.seats) continue;
    if (!target.board) {
      const onlyTitle = rows[0]?.office_title;
      if (onlyTitle !== 'Clerk' && onlyTitle !== 'Treasurer') continue;
    } else {
      const chairCount = rows.filter(
        (r) => r.office_title === 'Chairman' || r.office_title === 'Chairperson',
      ).length;
      const supervisorCount = rows.filter((r) => r.office_title === 'Supervisor').length;
      const validWithChair = chairCount === 1 && supervisorCount === target.seats - 1;
      const validWithoutChair = chairCount === 0 && supervisorCount === target.seats;
      if (!validWithChair && !validWithoutChair) continue;
      const first = rows[0];
      if (
        target.seats === 3 &&
        (first?.directory === 'mn-27107-townships' ||
          first?.directory === 'mn-27119-townships' ||
          first?.directory === 'mn-27005-townships') &&
        rows
          .map((row) => row.quote.slice(-4))
          .sort()
          .join(',') !== '2027,2028,2029'
      )
        continue;
    }
    const placed: Target = { slug: target.slug, unit: target.unit };
    for (const row of rows) placements.set(row, placed);
  }
  return placements;
}
