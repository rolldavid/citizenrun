import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { resolveDirectoryCheckOnDay } from './roster-retention.ts';
import {
  parseVtUpdateDate,
  VT_TOWN_TERM_END,
  vtBooks,
  vtMember,
  vtPeriod,
} from '../../sources/state-local-rosters/vt-towns.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

const counties = [
  'Addison',
  'Bennington',
  'Caledonia',
  'Chittenden',
  'Essex',
  'Franklin',
  'Grand Isle',
  'Lamoille',
  'Orange',
  'Orleans',
  'Rutland',
  'Washington',
  'Windham',
  'Windsor',
];
// Vermont's town lists use the town alone (selectboard) or county and
// town (officers). Cities, villages and ambiguous town names never join.
export type VtRosterInput = {
  read: RosterRead<StoredDirectories>;
  today: string;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
};
const unitKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

export function vtHoldings(input: VtRosterInput): RosterHolding[] {
  const { read, today } = input;
  if (
    read.state !== 'VT' ||
    read.source !== 'directories' ||
    !vtPeriod(today) ||
    read.read_at.slice(0, 10) > today
  )
    return [];
  const towns = new Map<string, BJurisdiction | null>();
  for (const u of input.units) {
    if (u.state !== 'VT' || u.kind !== 'township') continue;
    const key = unitKey(u.name);
    towns.set(key, towns.has(key) ? null : u);
  }
  const out: RosterHolding[] = [];
  for (const book of vtBooks) {
    const check = resolveDirectoryCheckOnDay(read, book.key, today);
    if (check === null || !vtPeriod(check.day)) continue;
    const { at, day } = check;
    const groups = new Map<string, DirectoryHolder[]>();
    for (const row of read.payload.rows) {
      if (row.directory !== book.key) continue;
      const group = groups.get(row.unit_name) ?? [];
      group.push(row);
      groups.set(row.unit_name, group);
    }
    const board = book.role === 'Selectboard';
    const officeType = board ? 'township-board' : 'township-officer';
    for (const [town, rows] of groups) {
      const size = board ? rows.length : 1;
      if (board ? size !== 3 && size !== 5 && size !== 7 : rows.length !== 1) continue;
      const townLookup = /\btown$/iu.test(town) ? town : town + ' town';
      const u = towns.get(unitKey(townLookup));
      if (
        !u?.census_active ||
        input.units.filter((x) => x.source_key === u.source_key).length !== 1
      )
        continue;
      const refs = input.refs.filter(
        (r) =>
          r.jurisdiction_key === u.source_key &&
          r.office_type_id === officeType &&
          r.template_key?.startsWith('town-' + book.template + '-'),
      );
      const ref = refs[0];
      if (
        refs.length !== 1 ||
        !ref ||
        ref.origin !== 's04-expand' ||
        ref.jurisdiction_kind !== 'township' ||
        ref.party !== null ||
        ref.stagger_group !== null ||
        ref.schedule !== 'vt_muni_town_meeting' ||
        !ref.county_geoid ||
        !/^tiger:cousub:50\d{8}$/.test(ref.district_key) ||
        !ref.district_key.startsWith('tiger:cousub:' + ref.county_geoid) ||
        ref.seats !== size ||
        ref.template_seats !== size ||
        ref.body_size !== (board ? size : null) ||
        input.blocked.has(ref.slug)
      )
        continue;
      const method =
        ref.track_set === 'vt_muni_floor'
          ? 'floor'
          : ref.track_set === 'vt_muni_australian'
            ? 'australian'
            : null;
      if (!method || !ref.template_key?.startsWith('town-' + book.template + '-' + method + '-'))
        continue;
      const o = input.records.get(ref.slug);
      if (
        !o ||
        o.placeholder ||
        o.slug !== ref.slug ||
        o.source_key !== ref.slug ||
        o.office_type_id !== officeType ||
        o.district_key !== ref.district_key ||
        o.jurisdiction_key !== u.source_key ||
        o.seats !== size ||
        o.body_size !== ref.body_size ||
        o.title !== book.title + ', ' + u.name
      )
        continue;
      const county = counties[(Number(ref.county_geoid.slice(2)) - 1) / 2];
      if (!county) continue;
      // The treasurer sheet does not always distinguish city and town.
      // Confirm its county and town label in the companion clerk register.
      if (book.role === 'Treasurer') {
        const clerk = vtBooks[1];
        const clerkCheck = resolveDirectoryCheckOnDay(read, clerk.key, today);
        const source = read.payload.rows.filter(
          (r) => r.directory === clerk.key && unitKey(r.unit_name) === unitKey(town),
        );
        const row = source[0];
        const clerkUpdate = row?.quote.split(' … ')[0] ?? '';
        const clerkAsOf = row?.as_of;
        if (
          source.length !== 1 ||
          !row ||
          clerkCheck === null ||
          clerkCheck.day !== day ||
          row.read_on !== day ||
          !clerkAsOf ||
          clerkAsOf < clerk.date ||
          clerkAsOf > day ||
          parseVtUpdateDate(clerkUpdate) !== clerkAsOf ||
          row.source_url !== clerk.url ||
          row.office_title !== clerk.role ||
          row.quote !==
            vtMember(clerk, row.unit_name, county, row.name ?? '', day, {
              update: clerkUpdate,
              asOf: clerkAsOf,
            })?.quote
        )
          continue;
      }
      const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
      if (names.has(null) || names.size !== size) continue;
      const group: RosterHolding[] = [];
      for (const r of rows) {
        const update = r.quote.split(' … ')[0] ?? '';
        const asOf = r.as_of;
        if (
          !asOf ||
          asOf < book.date ||
          asOf > day ||
          parseVtUpdateDate(update) !== asOf ||
          (today > VT_TOWN_TERM_END && asOf <= VT_TOWN_TERM_END)
        )
          break;
        const proof = vtMember(book, town, board ? null : county, r.name ?? '', day, {
          update,
          asOf,
        });
        const p = proof?.holder;
        if (
          !proof ||
          !p ||
          proof.quote !== r.quote ||
          proof.sourceUrl !== r.source_url ||
          r.office_title !== book.role ||
          r.unit_kind !== 'township' ||
          p.first !== r.first ||
          p.last !== r.last ||
          p.middle !== r.middle ||
          p.suffix !== r.suffix ||
          r.read_on !== day ||
          r.as_of !== asOf ||
          r.saved_at ||
          r.term_start ||
          r.term_end ||
          r.term_years ||
          r.role ||
          r.seat ||
          r.roster_party ||
          r.council_term ||
          r.body_name ||
          r.body_size
        )
          break;
        group.push({
          kind: 'directory',
          officeKey: ref.slug,
          name: p.full,
          first: p.first,
          last: p.last,
          middle: p.middle,
          suffix: p.suffix,
          seatLabel: null,
          since: null,
          termEnd: null,
          website: null,
          sinceProof: null,
          termEndProof: null,
          proof: { source_url: book.url, quote: r.quote, confidence: 'medium', checked_at: at },
        });
      }
      if (group.length === size) {
        out.push(...(check.carried ? group.map((h) => ({ ...h, carried: true as const })) : group));
      }
    }
  }
  return out;
}
