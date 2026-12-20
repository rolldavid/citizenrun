// Allegheny's 2025 Clarity ballots use identical headings for borough and township
// tax collectors. Only the regular cycle (53 P.S. § 65406(a)) is covered here.
import type { ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

const county = '42003';
const kinds = ['borough', 'municipality', 'city', 'town', 'township'];
const countyExport =
  /^https:\/\/results\.enr\.clarityelections\.com\/PA\/Allegheny\/(123625|124195)\/\d{1,12}\/reports\/detailxml\.zip$/u;

export function resolvePaTownship(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  const heading = /^(?:(DEM|REP) )?Tax Collector ([A-Z][A-Za-z.' -]*)$/u.exec(tally.contestName);
  const name = heading?.[2];
  const partyCode = heading?.[1] ?? null;
  const primary = partyCode !== null;
  if (
    !name ||
    parse.state !== 'PA' ||
    electionDate > parse.today ||
    tally.jurisdictionText !== 'Allegheny' ||
    tally.districtText !== null ||
    tally.magnitude !== 1 ||
    tally.partyText !== partyCode ||
    tally.electionLabel !== (primary ? '2025 Primary' : '2025 General') ||
    electionDate !== (primary ? '2025-05-20' : '2025-11-04') ||
    countyExport.exec(sourceUrl)?.[1] !== (primary ? '123625' : '124195')
  )
    return null;
  const named = tally.candidates.filter((c) => !c.writeIn);
  if (
    !named.some((c) => c.votes > tally.writeInTotal) ||
    (primary && named.some((c) => c.partyText !== partyCode))
  )
    return null;

  // Compare both kinds before accepting a township. A missing county cannot rule out a rival.
  const folded = foldUnitName(name, kinds);
  const matches = inventory.units.filter(
    (u) =>
      u.active &&
      (u.kind === 'city' || u.kind === 'township') &&
      (u.countyGeoids.length === 0 || u.countyGeoids.includes(county)) &&
      foldUnitName(u.name, kinds) === folded,
  );
  const [unit] = matches;
  if (
    !unit ||
    matches.length !== 1 ||
    unit.kind !== 'township' ||
    unit.countyGeoids.length !== 1 ||
    unit.name !== name + ' township'
  )
    return null;
  const offices = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === unit.key &&
      o.officeTypeId === 'township-officer' &&
      o.title === unit.name + ' Tax Collector',
  );
  const [office] = offices;
  if (
    !office ||
    offices.length !== 1 ||
    office.placeholder ||
    office.seats !== 1 ||
    !/^tiger:cousub:42003\d{5}$/u.test(office.districtKey)
  )
    return null;
  const refs = inventory.offices.filter((o) => o.slug === office.slug);
  const [ref] = refs;
  if (
    refs.length !== 1 ||
    !ref ||
    ref.jurisdiction_key !== unit.key ||
    ref.office_type_id !== office.officeTypeId ||
    (ref.title != null && ref.title !== office.title) ||
    ref.district_key !== office.districtKey ||
    ref.identity !== unit.key + '|township-tax-collector|' + office.districtKey
  )
    return null;

  const kind = primary ? 'primary' : 'general';
  const party = partyCode === 'DEM' ? 'democratic' : partyCode === 'REP' ? 'republican' : null;
  const elections = parse.elections.filter(
    (e) => e.officeSlug === office.slug && e.date === electionDate,
  );
  const same = elections.filter((e) => e.kind === kind && e.party === party);
  if (
    elections.length &&
    (same.length !== 1 ||
      !same[0]?.key ||
      elections.some(
        (e) =>
          e.kind !== kind ||
          (primary ? e.party !== 'democratic' && e.party !== 'republican' : e.party !== null),
      ))
  )
    return null;
  return { officeSlug: office.slug, kind, party, electionKey: same[0]?.key ?? null };
}
