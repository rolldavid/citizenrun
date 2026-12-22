// Allegheny's Clarity ballots use identical headings for borough and township tax
// collectors and auditors, and carry countywide Court of Common Pleas (5th Judicial
// District, wholly Allegheny County) returns. Regular cycles are covered here.
import type { ElectionKind } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

const county = '42003';
const kinds = ['borough', 'municipality', 'city', 'town', 'township'];
const countyExport =
  /^https:\/\/results\.enr\.clarityelections\.com\/PA\/Allegheny\/(117758|118632|123625|124195)\/\d{1,12}\/reports\/detailxml\.zip$/u;

type AlleghenyExport = {
  readonly id: string;
  readonly label: string;
  readonly primary: boolean;
};

const alleghenyDates = new Map<string, AlleghenyExport>([
  ['2023-05-16', { id: '117758', label: '2023 Primary', primary: true }],
  ['2023-11-07', { id: '118632', label: '2023 General', primary: false }],
  ['2025-05-20', { id: '123625', label: '2025 Primary', primary: true }],
  ['2025-11-04', { id: '124195', label: '2025 General', primary: false }],
]);

function bindElection(
  officeSlug: string,
  electionDate: string,
  kind: ElectionKind,
  party: string | null,
  parse: ParseContext,
): ResolvedResultContest | null {
  const primary = kind === 'primary';
  const elections = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate,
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
  return { officeSlug, kind, party, electionKey: same[0]?.key ?? null };
}

export function resolvePaTownship(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): ResolvedResultContest | null {
  const exp = alleghenyDates.get(electionDate);
  if (
    !exp ||
    parse.state !== 'PA' ||
    electionDate > parse.today ||
    tally.jurisdictionText !== 'Allegheny' ||
    tally.districtText !== null ||
    tally.electionLabel !== exp.label ||
    countyExport.exec(sourceUrl)?.[1] !== exp.id
  )
    return null;

  // Allegheny County is the entire 5th Judicial District (42 Pa.C.S. § 901(a)).
  const court = /^(?:(DEM|REP|Dem|Rep) )?Judge of the Court of Common Pleas$/u.exec(
    tally.contestName,
  );
  if (court) {
    const partyCode = court[1] ? court[1].toUpperCase() : null;
    if (
      (partyCode !== null) !== exp.primary ||
      (exp.primary ? tally.partyText?.toUpperCase() !== partyCode : tally.partyText !== null) ||
      (tally.magnitude !== null && tally.magnitude < 1)
    )
      return null;
    const named = tally.candidates.filter((c) => !c.writeIn);
    if (
      !named.some((c) => c.votes > 0) ||
      (exp.primary && named.some((c) => c.partyText?.toUpperCase() !== partyCode))
    )
      return null;
    const offices = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === 'state:PA' &&
        o.officeTypeId === 'trial-judge' &&
        o.title === 'Judge of the Court of Common Pleas of Allegheny County' &&
        !o.placeholder,
    );
    const [office] = offices;
    if (!office || offices.length !== 1) return null;
    const kind: ElectionKind = exp.primary ? 'primary' : 'general';
    const party = partyCode === 'DEM' ? 'democratic' : partyCode === 'REP' ? 'republican' : null;
    return bindElection(office.slug, electionDate, kind, party, parse);
  }

  // Third-class city and Clairton municipality Controller / Treasurer (8/11 Pa.C.S.).
  const cityOfficer =
    /^(?:(DEM|REP|Dem|Rep) )?(Controller|Treasurer) (?!(?:Pittsburgh|Bethel Park|Penn Hills|Monroeville)(?: \(|$))([A-Z][A-Za-z.' -]*?)(?: \(\d Year Term\))?$/u.exec(
      tally.contestName,
    );
  if (cityOfficer) {
    const partyCode = cityOfficer[1] ? cityOfficer[1].toUpperCase() : null;
    const role = cityOfficer[2];
    const cityName = cityOfficer[3];
    if (
      !role ||
      !cityName ||
      (partyCode !== null) !== exp.primary ||
      (exp.primary ? tally.partyText?.toUpperCase() !== partyCode : tally.partyText !== null) ||
      tally.magnitude !== 1
    )
      return null;
    const named = tally.candidates.filter((c) => !c.writeIn);
    if (
      !named.some((c) => c.votes > tally.writeInTotal) ||
      (exp.primary && named.some((c) => c.partyText?.toUpperCase() !== partyCode))
    )
      return null;
    const folded = foldUnitName(cityName, kinds);
    const matches = inventory.units.filter(
      (u) =>
        u.active &&
        (u.kind === 'city' || u.kind === 'township') &&
        (u.countyGeoids.length === 0 || u.countyGeoids.includes(county)) &&
        foldUnitName(u.name, kinds) === folded,
    );
    const [unit] = matches;
    if (!unit || matches.length !== 1 || unit.kind !== 'city' || unit.countyGeoids.length !== 1)
      return null;
    const offices = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === unit.key &&
        o.officeTypeId === 'city-officer' &&
        o.title === unit.name + ' ' + role &&
        !o.placeholder &&
        o.seats === 1,
    );
    const [office] = offices;
    if (!office || offices.length !== 1) return null;
    const kind: ElectionKind = exp.primary ? 'primary' : 'general';
    const party = partyCode === 'DEM' ? 'democratic' : partyCode === 'REP' ? 'republican' : null;
    return bindElection(office.slug, electionDate, kind, party, parse);
  }

  const taxHeading = /^(?:(DEM|REP|Dem|Rep) )?Tax Collector ([A-Z][A-Za-z.' -]*)$/u.exec(
    tally.contestName,
  );
  const auditorHeading =
    taxHeading === null
      ? /^(?:(DEM|REP|Dem|Rep) )?Auditor ([A-Z][A-Za-z.' -]*?)(?: \((\d) Year Term\))?$/u.exec(
          tally.contestName,
        )
      : null;

  const isTax = taxHeading !== null;
  const rawName = taxHeading?.[2] ?? auditorHeading?.[2];
  const rawParty = taxHeading?.[1] ?? auditorHeading?.[1] ?? null;
  const termYears = auditorHeading?.[3] ?? null;
  const partyCode = rawParty ? rawParty.toUpperCase() : null;
  if (!rawName || (partyCode !== null) !== exp.primary) return null;
  if (isTax) {
    if (
      tally.magnitude !== 1 ||
      (exp.primary ? tally.partyText?.toUpperCase() !== partyCode : tally.partyText !== null)
    )
      return null;
  } else {
    if (
      (tally.magnitude !== null && tally.magnitude < 1) ||
      (exp.primary ? tally.partyText?.toUpperCase() !== partyCode : tally.partyText !== null)
    )
      return null;
  }

  const named = tally.candidates.filter((c) => !c.writeIn);
  if (isTax) {
    if (
      !named.some((c) => c.votes > tally.writeInTotal) ||
      (exp.primary && named.some((c) => c.partyText?.toUpperCase() !== partyCode))
    )
      return null;
  } else if (
    !named.some((c) => c.votes > 0) ||
    (exp.primary && named.some((c) => c.partyText?.toUpperCase() !== partyCode))
  ) {
    return null;
  }

  // Strip an explicit trailing `Township` (e.g. `Elizabeth Township`, `Springdale Township`).
  const baseName = rawName.replace(/ Township$/u, '');
  // Compare both kinds before accepting a township. A missing county cannot rule out a rival.
  const folded = foldUnitName(baseName, kinds);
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
    unit.name !== baseName + ' township'
  )
    return null;

  const roleTitle = isTax ? 'Tax Collector' : 'Auditor';
  const expectedSeats = isTax ? 1 : 3;
  const expectedTemplateKey = isTax ? 'township-tax-collector' : 'township-auditors';
  const offices = parse.offices.filter(
    (o) =>
      o.jurisdictionKey === unit.key &&
      o.officeTypeId === 'township-officer' &&
      o.title === unit.name + ' ' + roleTitle,
  );
  const [office] = offices;
  if (
    !office ||
    offices.length !== 1 ||
    office.placeholder ||
    office.seats !== expectedSeats ||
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
    ref.identity !== unit.key + '|' + expectedTemplateKey + '|' + office.districtKey
  )
    return null;

  const isPartialAuditor = !isTax && termYears !== null && termYears !== '6';
  const kind: ElectionKind = exp.primary ? 'primary' : isPartialAuditor ? 'special' : 'general';
  const party = partyCode === 'DEM' ? 'democratic' : partyCode === 'REP' ? 'republican' : null;
  return bindElection(office.slug, electionDate, kind, party, parse);
}
