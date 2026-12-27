import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { evaluateRosterTurnover, resolveDirectoryCheckOnDay } from './roster-retention.ts';
import {
  ctBooks,
  ctDate,
  ctOfficer,
  ctPeriod,
  ctTermEnd,
  hasElection,
  parseCtStampDate,
} from '../../sources/state-local-rosters/ct-towns.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

const unitKey = (name: string) =>
  name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();

// Join the printed town only to an active township with an exact matching
// CT county subdivision, template and capacity. No consolidated cities.
export function ctHoldings(input: {
  read: RosterRead<StoredDirectories>;
  today: string;
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
}): RosterHolding[] {
  const { read, today } = input;
  if (
    read.state !== 'CT' ||
    read.source !== 'directories' ||
    !ctPeriod(today) ||
    read.read_at.slice(0, 10) > today
  )
    return [];
  const towns = new Map<string, BJurisdiction | null>();
  for (const u of input.units) {
    if (u.state !== 'CT' || u.kind !== 'township') continue;
    const key = unitKey(u.name);
    towns.set(key, towns.has(key) ? null : u);
  }
  const out: RosterHolding[] = [];
  for (const book of ctBooks) {
    const check = resolveDirectoryCheckOnDay(read, book.key, today);
    if (check === null || !ctPeriod(check.day, book)) continue;
    const { at, day } = check;
    const groups = new Map<string, DirectoryHolder[]>();
    for (const row of read.payload.rows) {
      if (row.directory !== book.key) continue;
      const group = groups.get(row.unit_name) ?? [];
      group.push(row);
      groups.set(row.unit_name, group);
    }
    const { size } = book;
    const registrar = size === 2;
    const title = registrar ? 'Registrar of voters' : 'Town clerk';
    for (const [town, rows] of groups) {
      const asOfDates = new Set(rows.map((r) => r.as_of ?? null));
      const groupAsOf = asOfDates.size === 1 ? (rows[0]?.as_of ?? null) : null;
      const turnover = evaluateRosterTurnover({
        termEnd: ctTermEnd(book, town),
        today,
        asOf: groupAsOf,
      });
      if (turnover.status === 'expired') continue;
      const u = towns.get(unitKey(town + ' town'));
      if (
        !u?.census_active ||
        rows.length !== size ||
        !hasElection(rows) ||
        input.units.filter((x) => x.source_key === u.source_key).length !== 1
      )
        continue;
      const union = town === 'Union';
      const refs = input.refs.filter(
        (r) =>
          r.jurisdiction_key === u.source_key &&
          (registrar
            ? r.template_key === 'town-registrars'
            : r.template_key === 'town-clerk' || r.template_key === 'union-clerk'),
      );
      const ref = refs[0];
      if (
        refs.length !== 1 ||
        !ref ||
        ref.origin !== 's04-expand' ||
        ref.jurisdiction_kind !== 'township' ||
        ref.office_type_id !== 'township-officer' ||
        ref.template_key !==
          (registrar ? 'town-registrars' : union ? 'union-clerk' : 'town-clerk') ||
        ref.party !== null ||
        ref.stagger_group !== null ||
        ref.schedule !==
          (registrar ? 'ct_muni_registrar' : union ? 'ct_muni_may' : 'ct_muni_november') ||
        ref.track_set !== (registrar ? 'ct_muni_registrar' : 'ct_muni_partisan') ||
        !ref.county_geoid ||
        !/^09\d{3}$/.test(ref.county_geoid) ||
        !/^tiger:cousub:09\d{8}$/.test(ref.district_key) ||
        !ref.district_key.startsWith('tiger:cousub:' + ref.county_geoid) ||
        ref.seats !== size ||
        ref.template_seats !== size ||
        ref.body_size !== null ||
        input.blocked.has(ref.slug)
      )
        continue;
      const o = input.records.get(ref.slug);
      if (
        !o ||
        o.placeholder ||
        o.slug !== ref.slug ||
        o.source_key !== ref.slug ||
        o.office_type_id !== ref.office_type_id ||
        o.district_key !== ref.district_key ||
        o.jurisdiction_key !== u.source_key ||
        o.seats !== size ||
        o.body_size !== ref.body_size ||
        o.title !== title + ', ' + u.name
      )
        continue;
      const names = new Set(rows.map((r) => nameKey(r.first, r.last)));
      if (names.has(null) || names.size !== size) continue;
      const group: RosterHolding[] = [];
      for (const r of rows) {
        const partyCode =
          r.roster_party === 'democratic'
            ? 'D'
            : r.roster_party === 'republican'
              ? 'R'
              : r.roster_party === 'independent'
                ? 'U'
                : null;
        const stamp = r.quote.split(' … ')[1] ?? '';
        const proof =
          r.as_of !== undefined &&
          r.as_of >= ctDate &&
          r.as_of <= day &&
          parseCtStampDate(stamp) === r.as_of
            ? ctOfficer(book, town, r.name ?? '', r.quote.split(' ').at(-1) ?? '', day, partyCode, {
                stamp,
                asOf: r.as_of,
              })
            : null;
        const p = proof?.holder;
        if (
          !proof ||
          !p ||
          proof.quote !== r.quote ||
          proof.sourceUrl !== r.source_url ||
          r.office_title !== book.title ||
          r.unit_kind !== null ||
          r.unit_site ||
          r.meeting_schedule ||
          r.body_page ||
          p.first !== r.first ||
          p.last !== r.last ||
          p.middle !== r.middle ||
          p.suffix !== r.suffix ||
          r.read_on !== day ||
          r.as_of !== proof.asOf ||
          r.saved_at ||
          r.term_start ||
          r.term_end ||
          r.term_years ||
          r.role ||
          r.seat ||
          r.council_term ||
          r.body_name ||
          r.body_size
        )
          break;
        const holdingProof = {
          source_url: book.url,
          quote: r.quote,
          confidence: 'medium' as const,
          checked_at: at,
        };
        group.push({
          kind: 'directory',
          directory: r.directory,
          officeKey: ref.slug,
          name: p.full,
          first: p.first,
          last: p.last,
          middle: p.middle,
          suffix: p.suffix,
          ...(r.roster_party && o.partisan !== false ? { rosterParty: r.roster_party } : {}),
          seatLabel: null,
          since: null,
          termEnd: null,
          ...(turnover.status === 'held'
            ? { termEndedOn: turnover.termEndedOn, termEndedProof: holdingProof }
            : {}),
          website: null,
          sinceProof: null,
          termEndProof: null,
          proof: holdingProof,
        });
      }
      if (group.length === size) {
        out.push(...(check.carried ? group.map((h) => ({ ...h, carried: true as const })) : group));
      }
    }
  }
  return out;
}
