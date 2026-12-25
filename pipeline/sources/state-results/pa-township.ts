// Pennsylvania county Clarity ballots use identical headings for borough and township tax
// collectors and auditors, and carry countywide Court of Common Pleas (single-county judicial
// districts) returns. Registered regular cycles for Allegheny, Delaware, and Erie are covered here.
import type { ElectionKind } from '@citizenrun/shared';
import type { ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { InventoryResolveContext, ResolvedResultContest } from './contest.ts';
import type { ContestTally } from './types.ts';

const kinds = [
  'borough of',
  'city of',
  'town of',
  'township of',
  'borough',
  'boro',
  'municipality',
  'muni',
  'city',
  'town',
  'township',
  'twp',
];
const countyExport =
  /^https:\/\/results\.enr\.clarityelections\.com\/PA\/(Allegheny|Delaware|Erie)\/(\d{1,9})\/\d{1,12}\/reports\/detailxml\.zip$/u;

type PaCountyExport = {
  readonly countyFips: string;
  readonly region: string;
  readonly courtTitle: string;
  readonly id: string;
  readonly labels: ReadonlySet<string>;
  readonly primary: boolean;
  readonly homeRuleExcluded: RegExp;
};

const ALLEGHENY_EXCLUDED = /^(?:Pittsburgh|Bethel Park|Penn Hills|Monroeville)$/u;
const NONE_EXCLUDED = /^$/u;

const paCountyExports = new Map<string, PaCountyExport>([
  [
    'Allegheny|2022-05-17',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '112982',
      labels: new Set(['2022 Primary']),
      primary: true,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2022-11-08',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '115752',
      labels: new Set(['2022 General']),
      primary: false,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2023-05-16',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '117758',
      labels: new Set(['2023 Primary']),
      primary: true,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2023-11-07',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '118632',
      labels: new Set(['2023 General']),
      primary: false,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2024-04-23',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '120751',
      labels: new Set(['2024 Primary']),
      primary: true,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2024-11-05',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '122424',
      labels: new Set(['2024 General']),
      primary: false,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2025-05-20',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '123625',
      labels: new Set(['2025 Primary']),
      primary: true,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2025-11-04',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '124195',
      labels: new Set(['2025 General']),
      primary: false,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2026-05-19',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '126196',
      labels: new Set(['2026 Primary']),
      primary: true,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Allegheny|2026-11-03',
    {
      countyFips: '42003',
      region: 'Allegheny',
      courtTitle: 'Judge of the Court of Common Pleas of Allegheny County',
      id: '127287',
      labels: new Set(['2026 General']),
      primary: false,
      homeRuleExcluded: ALLEGHENY_EXCLUDED,
    },
  ],
  [
    'Delaware|2026-11-03',
    {
      countyFips: '42045',
      region: 'Delaware',
      courtTitle: 'Judge of the Court of Common Pleas of Delaware County',
      id: '127482',
      labels: new Set(['2026 General', '2026 General Election', 'General Election']),
      primary: false,
      homeRuleExcluded: NONE_EXCLUDED,
    },
  ],
  [
    'Erie|2024-11-05',
    {
      countyFips: '42049',
      region: 'Erie',
      courtTitle: 'Judge of the Court of Common Pleas of Erie County',
      id: '122589',
      labels: new Set(['2024 General', '2024 General Election', 'General Election']),
      primary: false,
      homeRuleExcluded: NONE_EXCLUDED,
    },
  ],
  [
    'Erie|2026-05-19',
    {
      countyFips: '42049',
      region: 'Erie',
      courtTitle: 'Judge of the Court of Common Pleas of Erie County',
      id: '126273',
      labels: new Set([
        '2026 Primary',
        '2026 General Primary Election',
        'General Primary Election',
        'Primary Election',
      ]),
      primary: true,
      homeRuleExcluded: NONE_EXCLUDED,
    },
  ],
]);

function normalizePaParty(code: string | null | undefined): 'DEM' | 'REP' | null {
  if (!code) return null;
  const upper = code.trim().toUpperCase();
  if (upper === 'D' || upper === 'DEM' || upper === 'DEMOCRATIC PARTY' || upper === 'DEMOCRATIC') {
    return 'DEM';
  }
  if (upper === 'R' || upper === 'REP' || upper === 'REPUBLICAN PARTY' || upper === 'REPUBLICAN') {
    return 'REP';
  }
  return null;
}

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
  const urlMatch = countyExport.exec(sourceUrl);
  const region = urlMatch?.[1];
  const exportId = urlMatch?.[2];
  const exp = region ? paCountyExports.get(`${region}|${electionDate}`) : undefined;
  if (
    !exp ||
    parse.state !== 'PA' ||
    electionDate > parse.today ||
    tally.jurisdictionText !== exp.region ||
    tally.districtText !== null ||
    !tally.electionLabel ||
    !exp.labels.has(tally.electionLabel) ||
    exportId !== exp.id
  )
    return null;

  const county = exp.countyFips;
  const tallyParty = normalizePaParty(tally.partyText);

  // Single-county judicial districts (42 Pa.C.S. § 901(a)): Allegheny (5th), Erie (6th), Delaware (32nd).
  const court =
    /^(?:(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?(?: ?- ?| ))?Judge of the Court of Common Pleas(?: \((?:10[- ]?(?:Year|Yr) Term|Full Term)\)| \(?Vote for (?:Not More Than |Up To )?\d+\)?)*(?: ?- ?(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?| \((DEM|REP|Dem|Rep|D|R)\))?$/u.exec(
      tally.contestName,
    );
  if (court) {
    const partyCode = normalizePaParty(court[1] ?? court[2] ?? court[3] ?? null);
    if (
      (partyCode !== null) !== exp.primary ||
      tallyParty !== partyCode ||
      (tally.magnitude !== null && tally.magnitude < 1)
    )
      return null;
    const named = tally.candidates.filter((c) => !c.writeIn);
    if (
      !named.some((c) => c.votes > 0) ||
      (exp.primary && named.some((c) => normalizePaParty(c.partyText) !== partyCode))
    )
      return null;
    const offices = parse.offices.filter(
      (o) =>
        o.jurisdictionKey === 'state:PA' &&
        o.officeTypeId === 'trial-judge' &&
        o.title === exp.courtTitle &&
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
    /^(?:(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?(?: ?- ?| ))?(Controller|Treasurer)(?:, | - | of | )([A-Z][A-Za-z.' -]*?)(?: \(\d[- ]?(?:Year|Yr) Term\)| \(Full Term\)| \(?Vote for (?:Not More Than |Up To )?\d+\)?)*(?: ?- ?(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?| \((DEM|REP|Dem|Rep|D|R)\))?$/u.exec(
      tally.contestName,
    );
  if (cityOfficer) {
    const partyCode = normalizePaParty(cityOfficer[1] ?? cityOfficer[4] ?? cityOfficer[5] ?? null);
    const role = cityOfficer[2];
    const cityName = cityOfficer[3];
    if (
      !role ||
      !cityName ||
      exp.homeRuleExcluded.test(cityName) ||
      (partyCode !== null) !== exp.primary ||
      tallyParty !== partyCode ||
      tally.magnitude !== 1
    )
      return null;
    const named = tally.candidates.filter((c) => !c.writeIn);
    if (
      !named.some((c) => c.votes > tally.writeInTotal) ||
      (exp.primary && named.some((c) => normalizePaParty(c.partyText) !== partyCode))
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

  const taxHeading =
    /^(?:(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?(?: ?- ?| ))?Tax Collector(?:, | - | of | )([A-Z][A-Za-z.' -]*?)(?: \((?:4[- ]?(?:Year|Yr) Term|Full Term)\)| \(?Vote for (?:Not More Than |Up To )?\d+\)?)*(?: ?- ?(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?| \((DEM|REP|Dem|Rep|D|R)\))?$/u.exec(
      tally.contestName,
    );
  const auditorHeading =
    taxHeading === null
      ? /^(?:(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?(?: ?- ?| ))?Auditor(?:, | - | of | )([A-Z][A-Za-z.' -]*?)(?: \((\d)[- ]?(?:Year|Yr) Term\)| \(Full Term\)| \(?Vote for (?:Not More Than |Up To )?\d+\)?)*(?: ?- ?(DEM|REP|Dem|Rep|Democratic|Republican)(?: Party)?| \((DEM|REP|Dem|Rep|D|R)\))?$/u.exec(
          tally.contestName,
        )
      : null;

  const isTax = taxHeading !== null;
  const rawName = taxHeading?.[2] ?? auditorHeading?.[2];
  const rawParty =
    taxHeading?.[1] ??
    taxHeading?.[3] ??
    taxHeading?.[4] ??
    auditorHeading?.[1] ??
    auditorHeading?.[4] ??
    auditorHeading?.[5] ??
    null;
  const termYears = auditorHeading?.[3] ?? null;
  const partyCode = normalizePaParty(rawParty);
  if (!rawName || (partyCode !== null) !== exp.primary) return null;
  if (isTax) {
    if (tally.magnitude !== 1 || tallyParty !== partyCode) return null;
  } else {
    if (
      (tally.magnitude !== null && tally.magnitude < 1) ||
      (exp.primary ? tallyParty !== partyCode : tally.partyText !== null)
    )
      return null;
  }

  const named = tally.candidates.filter((c) => !c.writeIn);
  if (isTax) {
    if (
      !named.some((c) => c.votes > tally.writeInTotal) ||
      (exp.primary && named.some((c) => normalizePaParty(c.partyText) !== partyCode))
    )
      return null;
  } else if (
    !named.some((c) => c.votes > 0) ||
    (exp.primary && named.some((c) => normalizePaParty(c.partyText) !== partyCode))
  ) {
    return null;
  }

  // Strip an explicit trailing `Township` / `Twp` or leading `Township of` (`Elizabeth Township`, `Fawn Twp`).
  const baseName = rawName
    .replace(/^Township of /u, '')
    .replace(/ (?:Township|Twp\.?)$/u, '')
    .trim();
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
    !new RegExp(`^tiger:cousub:${county}\\d{5}$`, 'u').test(office.districtKey)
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
