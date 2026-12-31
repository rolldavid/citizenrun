// A county site's totals are sufficient only for a contest wholly within that county.
// Bind the reporting site and calendar before interpreting even an unqualified "Clerk".
import { normaliseOfficeText } from '../../filings/filing-key.ts';
import { precinctContest } from '../../filings/party-precinct.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ContestOffice, ParseContext } from '../../filings/types.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { contestRow, isShortOrVacancyContestTitle, kindFromLabel } from './contest.ts';
import { parseContestTerm } from './contest-term.ts';
import type {
  InventoryResolveContext,
  ResolvedResultContest,
  ResultContestSource,
} from './contest.ts';
import { resolveOfficeWithSeat as resolveAzWithSeat } from './contest-maps/az.ts';
import { resolveOfficeWithSeat as resolveFlWithSeat } from './contest-maps/fl.ts';
import { parseIdRetainMagistrateTitle, resolveOffice as resolveId } from './contest-maps/id.ts';
import { resolveOfficeWithSeat as resolveIlWithSeat } from './contest-maps/il.ts';
import { resolveOffice as resolveMi } from './contest-maps/mi.ts';
import { parseNyContestMeta, resolveOffice as resolveNy } from './contest-maps/ny.ts';
export { evaluateNyEvenYearGuard } from './ny-dutchess.ts';
import { resolveOfficeWithSeat as resolveOhWithSeat } from './contest-maps/oh.ts';
import { resolveOfficeWithSeat as resolveTnWithSeat } from './contest-maps/tn.ts';
import type { ResolvedOfficeWithSeat } from './contest-maps/sole-board.ts';
import { resolveOffice as resolveWa } from '../../filings/adapters/wa-sos/contest-map.ts';
import { enhancedVotingAnswerSite } from './clarity.ts';
import { evaluateWaCountyTitleGuard } from './wa.ts';
import type { ContestTally, ResultsState } from './types.ts';

const ballots = {
  ID: [
    {
      date: '2025-11-04',
      label: 'General Election - November 4, 2025',
      id: 'nov2025',
      kind: 'general',
    },
    {
      date: '2025-11-04',
      label: 'Consolidated Election - November 4, 2025',
      id: 'nov2025',
      kind: 'general',
    },
    {
      date: '2025-12-02',
      label: 'Runoff Election - December 2, 2025',
      id: 'dec2025',
      kind: 'general_runoff',
    },
    {
      date: '2025-12-02',
      label: '2025 December Special Election',
      id: 'dec2025',
      kind: 'general_runoff',
    },
    {
      date: '2026-05-19',
      label: 'Primary Election - May 19, 2026',
      id: 'may2026',
      kind: 'primary',
    },
    {
      date: '2026-11-03',
      label: 'General Election - November 3, 2026',
      id: 'nov2026',
      kind: 'general',
    },
    {
      date: '2026-11-03',
      label: 'General & Primary',
      id: 'nov2026',
      kind: 'general',
    },
  ],
  WA: [
    { date: '2026-08-04', label: '2026 Primary', id: '20260804', kind: 'primary' },
    { date: '2026-11-03', label: '2026 General', id: '20261103', kind: 'general' },
  ],
} as const;

const types = new Map([
  ['Assessor', 'county-assessor'],
  ['Treasurer', 'county-treasurer'],
  ['Coroner', 'county-row-other'],
  ['Clerk of the District Court', 'county-clerk'],
  ['Clerk', 'county-clerk'],
  ['Sheriff', 'sheriff'],
  ['Auditor', 'county-row-other'],
  ['Prosecuting Attorney', 'district-attorney'],
  ['Prosecutor', 'district-attorney'],
]);

// Idaho's own contest map also names the county clerk as Clerk of the District Court.
// The primary export carries both a party suffix and a separate party column.
const idTitle =
  /^(County (?:Assessor|Coroner|Treasurer|Clerk|Sheriff|Prosecuting Attorney|Prosecutor)|Clerk of the District Court|Prosecuting Attorney|Sheriff)(?: *- *(Republican|REP|Democratic|DEM|Libertarian|LIB|Constitution|CON))?$/u;
const waTitle =
  /^(?:County )?(Assessor|Treasurer|Coroner|Clerk|Sheriff|Auditor|Prosecuting Attorney)$/u;

const ID_PARTY_WORDS: Readonly<Record<string, string>> = {
  Republican: 'Republican',
  REP: 'Republican',
  Democratic: 'Democratic',
  DEM: 'Democratic',
  Libertarian: 'Libertarian',
  LIB: 'Libertarian',
  Constitution: 'Constitution',
  CON: 'Constitution',
};

const ID_SPECIAL_TYPES: Readonly<Record<string, string>> = {
  'fire protection': 'fire-district-board',
  'water and sewer': 'water-district-board',
  'water & sewer': 'water-district-board',
  'water sewer': 'water-district-board',
  hospital: 'hospital-district-board',
  'soil and water conservation': 'soil-water-conservation-board',
  'soil & water conservation': 'soil-water-conservation-board',
  cemetery: 'special-district-other',
  'cemetery maintenance': 'special-district-other',
  highway: 'special-district-other',
  library: 'special-district-other',
  recreation: 'special-district-other',
  auditorium: 'special-district-other',
};

function pickUniqueOffice(
  offices: readonly ContestOffice[],
  electionDate: string,
  parse: ParseContext,
): string | null {
  const live = offices.filter((o) => !o.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((o) =>
    parse.elections.some((e) => e.officeSlug === o.slug && e.date === electionDate),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function idUnitInCounty(
  units: readonly UnitIndexEntry[],
  fips: string,
  kind: UnitIndexEntry['kind'],
  raw: string,
  stripWords: readonly string[],
): UnitIndexEntry | null {
  const wanted = foldUnitName(raw, stripWords);
  if (wanted === '') return null;
  const hits = units.filter(
    (u) =>
      u.active &&
      u.kind === kind &&
      u.countyGeoids.length === 1 &&
      u.countyGeoids[0] === fips &&
      foldUnitName(u.name, stripWords) === wanted,
  );
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/** Resolves single-county Idaho municipal, school, community college and special-district Enhanced Voting contests. */
function idCountyLocal(
  tally: ContestTally,
  electionDate: string,
  fips: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): string | null {
  if (/\b(?:recall|joint|jt\.?|retain|retention)\b/iu.test(tally.contestName)) return null;
  const text = normaliseOfficeText(tally.contestName)
    .replace(
      /(?: - (?:\d+[- ]year(?: unexpired)? term|unexpired term|full term)| \((?:\d+[- ]year(?: unexpired)? term|unexpired term|full term)\))$/u,
      '',
    )
    .trim();

  // Municipal Mayor: `City of Meridian Mayor`, `Mayor - City of Boise`, `Mayor of Eagle`, `Meridian Mayor`.
  const mayor =
    /^(?:(?:city of )?(?<c1>[a-z][a-z .'-]+?) mayor|mayor(?: - | of |,? )(?:city of )?(?<c2>[a-z][a-z .'-]+?))$/u.exec(
      text,
    );
  const mayorCity = mayor?.groups?.['c1'] ?? mayor?.groups?.['c2'];
  if (mayorCity !== undefined) {
    const stripCity = (v: string) =>
      normaliseOfficeText(v)
        .replace(/^city of /u, '')
        .replace(/(?:\s+city)+$/u, '')
        .trim();
    const wanted = stripCity(mayorCity);
    const hits =
      wanted === ''
        ? []
        : inventory.units.filter(
            (u) =>
              u.active &&
              u.kind === 'city' &&
              u.countyGeoids.length === 1 &&
              u.countyGeoids[0] === fips &&
              stripCity(u.name) === wanted,
          );
    const [unit] = hits;
    if (hits.length !== 1 || unit === undefined) return null;
    return pickUniqueOffice(
      parse.offices.filter(
        (o) => o.jurisdictionKey === unit.key && o.officeTypeId === 'mayor' && o.seats === 1,
      ),
      electionDate,
      parse,
    );
  }

  // Boise City Council by district (District 1..6).
  const boiseCouncil =
    /^(?:city of )?boise(?: city)? (?:city )?council(?: member)?(?: - |,? )(?:seat|dist(?:rict|\.)?) 0*(?<num>[1-6])$/u.exec(
      text,
    );
  if (boiseCouncil?.groups?.['num'] !== undefined && fips === '16001') {
    const expected = `boise city city council, district ${String(Number(boiseCouncil.groups['num']))}`;
    return pickUniqueOffice(
      parse.offices.filter(
        (o) => o.officeTypeId === 'city-council' && normaliseOfficeText(o.title) === expected,
      ),
      electionDate,
      parse,
    );
  }

  // Other single-county city councils / aldermen (e.g., Bellevue Aldermen in Blaine County).
  const muniCouncil =
    /^(?:(?:city of )?(?<c1>[a-z][a-z .'-]+?) (?:(?:city )?council(?: member|man|person)?s?|alderm[ae]n)|(?:(?:city )?council(?: member|man|person)?s?|alderm[ae]n)(?: - | of |,? )(?:city of )?(?<c2>[a-z][a-z .'-]+?))(?:(?: - |,? )(?:seat|dist(?:rict|\.)?|pos(?:ition)?) ?#?0*\d{1,2})?$/u.exec(
      text,
    );
  const councilCity = muniCouncil?.groups?.['c1'] ?? muniCouncil?.groups?.['c2'];
  if (councilCity !== undefined) {
    const stripCity = (v: string) =>
      normaliseOfficeText(v)
        .replace(/^city of /u, '')
        .replace(/(?:\s+city)+$/u, '')
        .trim();
    const wanted = stripCity(councilCity);
    const hits =
      wanted === ''
        ? []
        : inventory.units.filter(
            (u) =>
              u.active &&
              u.kind === 'city' &&
              u.countyGeoids.length === 1 &&
              u.countyGeoids[0] === fips &&
              stripCity(u.name) === wanted,
          );
    const [unit] = hits;
    if (hits.length === 1 && unit !== undefined) {
      const slug = pickUniqueOffice(
        parse.offices.filter(
          (o) => o.jurisdictionKey === unit.key && o.officeTypeId === 'city-council',
        ),
        electionDate,
        parse,
      );
      if (slug !== null) return slug;
    }
  }

  // Single-county community college boards (e.g. North Idaho College in Kootenai County,
  // College of Eastern Idaho printed as `College District 1/3/5` in Bonneville County).
  const college =
    /^(?:(?<d1>(?:college of [a-z ]+|[a-z ]+? college)(?: district)?) (?:board of )?trustees?|community college(?: trustee)?(?: - |,? )(?<d2>.+?)|(?<bonn>college district)(?: (?:trustee )?(?:zone|seat|district))? 0*\d{1,2})(?:(?: - |,? )(?:trustee )?(?:zone|seat|district) 0*\d{1,2})?$/u.exec(
      text,
    );
  if (college !== null) {
    const rawCollege =
      college.groups?.['bonn'] !== undefined
        ? fips === '16019'
          ? 'college of eastern idaho'
          : ''
        : (college.groups?.['d1'] ?? college.groups?.['d2'] ?? '')
            .replace(/\s+district$/u, '')
            .trim();
    if (rawCollege !== '') {
      const prefix = `${rawCollege} `;
      const hits = inventory.units.filter(
        (u) =>
          u.active &&
          u.kind === 'school_district' &&
          u.countyGeoids.length === 1 &&
          u.countyGeoids[0] === fips &&
          (normaliseOfficeText(u.name) === rawCollege ||
            normaliseOfficeText(u.name).startsWith(prefix)),
      );
      const [unit] = hits;
      if (hits.length === 1 && unit !== undefined) {
        return pickUniqueOffice(
          parse.offices.filter(
            (o) => o.jurisdictionKey === unit.key && o.officeTypeId === 'community-college-board',
          ),
          electionDate,
          parse,
        );
      }
    }
  }

  // School District Board of Trustees by Zone (1..5), wholly within the reporting county.
  const school =
    /^(?:(?<d1>.+? (?:school district|schools?)(?: (?:#|no\.?\s*)?\d+)?) (?:board of )?trustees?(?: - |,? )(?:trustee )?zone 0*(?<z1>[1-5])|(?:board of )?trustees?(?: - |,? )(?:trustee )?zone 0*(?<z2>[1-5])(?: - |,? )(?<d2>.+? (?:school district|schools?)(?: (?:#|no\.?\s*)?\d+)?))$/u.exec(
      text,
    );
  const sDist = school?.groups?.['d1'] ?? school?.groups?.['d2'];
  const sZone = school?.groups?.['z1'] ?? school?.groups?.['z2'];
  if (sDist !== undefined && sZone !== undefined) {
    const stripSchool = (v: string) =>
      normaliseOfficeText(v)
        .replace(
          /\s+(?:independent |elementary )?(?:school district|schools?)(?:\s+(?:no\.?\s*)?#?\d+)?$/u,
          '',
        )
        .trim();
    const wanted = stripSchool(sDist);
    if (wanted === '') return null;
    const hits = inventory.units.filter(
      (u) =>
        u.active &&
        u.kind === 'school_district' &&
        u.countyGeoids.length === 1 &&
        u.countyGeoids[0] === fips &&
        stripSchool(u.name) === wanted,
    );
    const [unit] = hits;
    if (hits.length !== 1 || unit === undefined) return null;
    const suffix = `, zone ${String(Number(sZone))}`;
    return pickUniqueOffice(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'school-board' &&
          normaliseOfficeText(o.title).endsWith(suffix),
      ),
      electionDate,
      parse,
    );
  }

  // Special districts wholly within the reporting county (fire, water & sewer, hospital, highway,
  // library, recreation, cemetery, soil & water conservation, auditorium).
  const special =
    /^(?:(?<dist>.+? (?<kind>fire protection|water (?:and|&) sewer|water sewer|hospital|soil (?:and|&) water conservation|cemetery(?: maintenance)?|highway|library|recreation|auditorium) district)(?: (?:board of )?(?:commissioners?|directors?|trustees?|supervisors?)(?: \(county wide\))?)?|(?<kind2>highway) district commissioner(?: \(county wide\))?(?: - |,? )(?<dist2>.+? highway district))(?:(?: - |,? )(?:subdistrict|zone|seat|district) 0*\d{1,2})?$/u.exec(
      text,
    );
  const specDist = special?.groups?.['dist'] ?? special?.groups?.['dist2'];
  const specKind = special?.groups?.['kind'] ?? special?.groups?.['kind2'];
  if (specDist !== undefined && specKind !== undefined) {
    const officeTypeId = ID_SPECIAL_TYPES[specKind];
    if (officeTypeId === undefined) return null;
    const unit = idUnitInCounty(inventory.units, fips, 'special_district', specDist, []);
    if (unit === null) return null;
    return pickUniqueOffice(
      parse.offices.filter(
        (o) => o.jurisdictionKey === unit.key && o.officeTypeId === officeTypeId,
      ),
      electionDate,
      parse,
    );
  }

  return null;
}

// County ballots use both `101 Precinct Committeeman - Republican` and
// `Precinct 101 Committeeman - Republican`. Keep the entire precinct name.
function idCommittee(tally: ContestTally) {
  const m =
    /^(?:(?:(?<pLead>Republican|Democratic|Libertarian|Constitution|REP|DEM|LIB|CON) )?(?:(?<l1>.+?) Precinct Committee(?:man|men|person)|(?:Precinct|Pct\.?) (?<l2>.+?) Committee(?:man|men|person)|Precinct Committee(?:man|men|person)(?:,? | - | )(?<l3>.+?)))(?:(?: *- *| )(?<pTrail>Republican|Democratic|Libertarian|Constitution|REP|DEM|LIB|CON))?$/u.exec(
      tally.contestName,
    );
  const label = m?.groups?.['l1'] ?? m?.groups?.['l2'] ?? m?.groups?.['l3'];
  const rawParty = m?.groups?.['pTrail'] ?? m?.groups?.['pLead'];
  if (!label || !tally.partyText || !rawParty) return null;
  const party = filingParty(rawParty);
  if (
    !party ||
    party !== filingParty(tally.partyText) ||
    !tally.candidates.length ||
    tally.candidates.some((c) => filingParty(c.partyText) !== party)
  )
    return null;
  const totals = tally.candidates.map((c) => c.votes).sort((a, b) => b - a);
  const top = totals[0];
  // A grouped write-in count cannot prove a winner.
  if (
    !top ||
    top <= tally.writeInTotal ||
    top === totals[1] ||
    tally.candidates.some((c) => c.votes === top && c.writeIn)
  )
    return null;
  return { party, precinct: label.replace(/^(?:Precinct|Pct\.?) /iu, '').trim() };
}

function liftPlainMap(
  map: (row: ReturnType<typeof contestRow>, parse: ParseContext) => string | null,
): (row: ReturnType<typeof contestRow>, parse: ParseContext) => ResolvedOfficeWithSeat | null {
  return (row, parse) => {
    const slug = map(row, parse);
    return slug === null ? null : { officeSlug: slug, seatLabel: null };
  };
}

const SINGLE_COUNTY_MAPS: Readonly<
  Partial<
    Record<
      ResultsState,
      (row: ReturnType<typeof contestRow>, parse: ParseContext) => ResolvedOfficeWithSeat | null
    >
  >
> = {
  AZ: resolveAzWithSeat,
  FL: resolveFlWithSeat,
  IL: resolveIlWithSeat,
  MI: liftPlainMap(resolveMi),
  NY: liftPlainMap(resolveNy),
  OH: resolveOhWithSeat,
  TN: resolveTnWithSeat,
  WA: liftPlainMap(resolveWa),
};

const STATE_FIPS_PREFIX: Readonly<Partial<Record<ResultsState, string>>> = {
  AZ: '04',
  FL: '12',
  IL: '17',
  MI: '26',
  NY: '36',
  OH: '39',
  TN: '47',
  WA: '53',
};

function cleanEnhancedTitle(raw: string): string {
  return raw
    .replace(/<br\s*\/?>/giu, ' ')
    .replace(/^for\s+/iu, '')
    .replace(/\s*[-–—]\s*$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function slugMatchesCounty(client: string, county: string, state: ResultsState): boolean {
  const expected = `${county.toLowerCase().replace(/[^a-z0-9]+/gu, '-')}-${state.toLowerCase()}`;
  const withoutCounty = `${county
    .replace(/\s+county$/iu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '-')}-${state.toLowerCase()}`;
  const lower = client.toLowerCase();
  const normalizedClient = lower.replace(/[^a-z0-9]+/gu, '-');
  return (
    lower === expected ||
    lower === withoutCounty ||
    normalizedClient === expected ||
    normalizedClient === withoutCounty
  );
}

/**
 * Resolves single-county local/county contests from Enhanced Voting county sites in OH, NY, MI,
 * FL, IL, TN, and WA via each state's contest map, strictly enforcing that the target office's
 * jurisdiction lies wholly inside the reporting county (never placing statewide or multi-county
 * offices from one county's partial returns).
 */
function resolveWhollyContainedCountyContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext | null,
): ResolvedResultContest | undefined {
  const mapper = SINGLE_COUNTY_MAPS[state];
  const fipsPrefix = STATE_FIPS_PREFIX[state];
  if (
    mapper === undefined ||
    fipsPrefix === undefined ||
    parse.state !== state ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    inventory === null ||
    electionDate > parse.today
  ) {
    return undefined;
  }
  const county = tally.jurisdictionText?.trim() ?? '';
  if (county === '') return undefined;
  if (state === 'WA' && !evaluateWaCountyTitleGuard(tally.contestName, county).ok) {
    return undefined;
  }
  const site = enhancedVotingAnswerSite(sourceUrl);
  if (site === null || site.state !== state || !slugMatchesCounty(site.client, county, state)) {
    return undefined;
  }
  const countyFolded = foldUnitName(county, ['county']);
  const counties = inventory.units.filter(
    (u) =>
      u.active &&
      u.kind === 'county' &&
      u.countyGeoids.length === 1 &&
      (u.countyGeoids[0] ?? '').startsWith(fipsPrefix) &&
      foldUnitName(u.name, ['county']) === countyFolded,
  );
  const [countyUnit] = counties;
  const fips = countyUnit?.countyGeoids[0];
  if (counties.length !== 1 || countyUnit === undefined || fips === undefined) {
    return undefined;
  }
  const inCountyKeys = new Set<string>([`state:${state}`, countyUnit.key]);
  for (const unit of inventory.units) {
    if (unit.active && unit.countyGeoids.includes(fips)) {
      inCountyKeys.add(unit.key);
    }
  }
  const countyParse: ParseContext = {
    ...parse,
    jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
  };
  const nyMeta = state === 'NY' ? parseNyContestMeta(tally.contestName, electionDate) : null;
  const nyContestGroup =
    state === 'NY' && tally.contestGroupText != null && tally.contestGroupText.trim() !== ''
      ? tally.contestGroupText.trim()
      : null;
  const cleanedTally: ContestTally = {
    ...tally,
    contestName: cleanEnhancedTitle(tally.contestName),
    districtText: tally.districtText ?? nyMeta?.wardOrDistrict ?? nyContestGroup,
    jurisdictionText: countyUnit.name,
    ...(nyMeta !== null ? { magnitude: tally.magnitude ?? nyMeta.voteFor } : {}),
  };
  const mapped = mapper(contestRow(state, cleanedTally, electionDate, sourceUrl), countyParse);
  if (mapped === null) return undefined;
  const officeSlug = mapped.officeSlug;
  const seatLabel = mapped.seatLabel;
  const office = parse.offices.find((o) => o.slug === officeSlug && !o.placeholder);
  if (office === undefined || office.jurisdictionKey === `state:${state}`) {
    return undefined;
  }
  if (office.jurisdictionKey !== countyUnit.key) {
    const unit = inventory.units.find((u) => u.key === office.jurisdictionKey && u.active);
    if (unit === undefined || unit.countyGeoids.length !== 1 || unit.countyGeoids[0] !== fips) {
      return undefined;
    }
  }
  const party =
    tally.partyText !== null && !/^nonpartisan$/iu.test(tally.partyText)
      ? filingParty(tally.partyText)
      : null;
  const shortOrVacancy =
    isShortOrVacancyContestTitle(tally.contestName, electionDate) ||
    parseContestTerm(tally.contestName, { electionDate })?.kind === 'short';
  const combineSeat = (isShort: boolean): string | null => {
    if (!isShort) return seatLabel;
    if (seatLabel === null) return 'short-term';
    return seatLabel.endsWith('short-term') ? seatLabel : `${seatLabel}-short-term`;
  };
  const withSeat = (
    base: Omit<ResolvedResultContest, 'seatKey'>,
    key: string | null,
  ): ResolvedResultContest => (key !== null ? { ...base, seatKey: key } : base);
  const calendar = parse.elections.filter(
    (e) => e.officeSlug === officeSlug && e.date === electionDate,
  );
  const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === party);
  if (chosen !== undefined) {
    if (
      chosen.kind === 'primary' ||
      chosen.kind === 'primary_runoff' ||
      chosen.kind === 'general_runoff'
    ) {
      return withSeat(
        { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key },
        combineSeat(shortOrVacancy),
      );
    }
    if (shortOrVacancy) {
      const specialMatches = calendar.filter((e) => e.kind === 'special');
      return withSeat(
        {
          officeSlug,
          kind: 'special',
          party: null,
          electionKey: specialMatches.length === 1 ? (specialMatches[0]?.key ?? null) : null,
        },
        combineSeat(true),
      );
    }
    return withSeat(
      { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key },
      seatLabel,
    );
  }
  const baseKind = kindFromLabel(tally.electionLabel);
  if (baseKind === null) {
    return shortOrVacancy
      ? withSeat(
          {
            officeSlug,
            kind: 'special',
            party: null,
            electionKey: null,
          },
          combineSeat(true),
        )
      : undefined;
  }
  const kind =
    shortOrVacancy &&
    baseKind !== 'primary' &&
    baseKind !== 'primary_runoff' &&
    baseKind !== 'general_runoff'
      ? 'special'
      : baseKind;
  const partyKind = kind === 'primary' || kind === 'primary_runoff';
  return withSeat(
    {
      officeSlug,
      kind,
      party: partyKind && state !== 'WA' ? party : null,
      electionKey: null,
    },
    combineSeat(shortOrVacancy),
  );
}

export function resolveEnhancedCounty(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource | undefined,
  inventory: InventoryResolveContext | null,
): ResolvedResultContest | null | undefined {
  if (source?.id !== 'enhanced-voting' && source?.id !== 'az-enhanced-county-results') {
    return undefined;
  }
  if (state !== 'ID' && state !== 'WA') {
    return resolveWhollyContainedCountyContest(
      state,
      tally,
      electionDate,
      sourceUrl,
      parse,
      source,
      inventory,
    );
  }
  const county = tally.jurisdictionText;
  if (state === 'WA' && county !== null) {
    if (!evaluateWaCountyTitleGuard(tally.contestName, county).ok) {
      return null;
    }
  }
  // Statewide Idaho Enhanced Voting sites (`.../elections/id/<ballot>/data`, no reporting county):
  // place federal, statewide, legislative and appellate/district judicial contests through the ID
  // contest map rather than dropping them because `enhanced-voting` is `severalPerDate`.
  if (state === 'ID' && county === null) {
    const ballot = ballots.ID.find(
      (b) =>
        b.date === electionDate &&
        sourceUrl === `https://results.voteidaho.gov/results/public/api/elections/id/${b.id}/data`,
    );
    if (
      !ballot ||
      electionDate > parse.today ||
      parse.state !== 'ID' ||
      source.resolver !== 'inventory'
    ) {
      return undefined;
    }
    const officeSlug = resolveId(contestRow('ID', tally, electionDate, sourceUrl), parse);
    if (officeSlug === null || parse.offices.some((o) => o.slug === officeSlug && o.placeholder)) {
      return undefined;
    }
    const party =
      tally.partyText !== null && !/^nonpartisan$/iu.test(tally.partyText)
        ? filingParty(tally.partyText)
        : null;
    const shortOrVacancy =
      isShortOrVacancyContestTitle(tally.contestName) ||
      parseContestTerm(tally.contestName, { electionDate })?.kind === 'short';
    const calendar = parse.elections.filter(
      (e) => e.officeSlug === officeSlug && e.date === electionDate,
    );
    const chosen = calendar.length === 1 ? calendar[0] : calendar.find((e) => e.party === party);
    if (chosen !== undefined) {
      if (
        chosen.kind === 'primary' ||
        chosen.kind === 'primary_runoff' ||
        chosen.kind === 'general_runoff'
      ) {
        return {
          officeSlug,
          kind: chosen.kind,
          party: chosen.party,
          electionKey: chosen.key,
          ...(shortOrVacancy ? { seatKey: 'short-term' } : {}),
        };
      }
      if (shortOrVacancy) {
        const specialMatches = calendar.filter((e) => e.kind === 'special');
        return {
          officeSlug,
          kind: 'special',
          party: null,
          electionKey: specialMatches.length === 1 ? (specialMatches[0]?.key ?? null) : null,
          seatKey: 'short-term',
        };
      }
      return { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key };
    }
    const baseKind = kindFromLabel(tally.electionLabel) ?? ballot.kind;
    const kind =
      shortOrVacancy &&
      baseKind !== 'primary' &&
      baseKind !== 'primary_runoff' &&
      baseKind !== 'general_runoff'
        ? 'special'
        : baseKind;
    return {
      officeSlug,
      kind,
      party: kind === 'primary' || kind === 'primary_runoff' ? party : null,
      electionKey: null,
      ...(shortOrVacancy ? { seatKey: 'short-term' } : {}),
    };
  }
  const full = county ? county + ' ' : '';
  const prefixed = state === 'WA' && full !== '' && tally.contestName.startsWith(full);
  const text = prefixed ? tally.contestName.slice(full.length) : tally.contestName;
  if (prefixed && text.startsWith('County ')) return null;
  const match = (state === 'ID' ? idTitle : waTitle).exec(text);
  const committee = state === 'ID' && /\bcommittee(?:man|men|person)\b/iu.test(text);
  const ballot = ballots[state].find(
    (b) => b.date === electionDate && b.label === tally.electionLabel,
  );
  // Idaho county Enhanced Voting local contests (municipal mayors, Boise council, school trustee
  // zones, special districts) wholly inside the reporting county.
  if (state === 'ID' && !match?.[1] && !committee) {
    if (
      !ballot ||
      electionDate > parse.today ||
      parse.state !== 'ID' ||
      source.severalPerDate !== true ||
      source.resolver !== 'inventory' ||
      !inventory ||
      !county ||
      !/^[A-Za-z]+(?: [A-Za-z]+)* County$/u.test(county) ||
      tally.districtText !== null
    ) {
      return undefined;
    }
    const client = county.toLowerCase().replaceAll(' ', '-') + '-id';
    if (
      sourceUrl !==
      `https://results.voteidaho.gov/results/public/api/elections/${client}/${ballot.id}/data`
    ) {
      return undefined;
    }
    const counties = inventory.units.filter(
      (u) => u.kind === 'county' && u.name === county && u.active,
    );
    const [unit] = counties;
    const fips = unit?.countyGeoids[0];
    if (
      !unit ||
      counties.length !== 1 ||
      unit.countyGeoids.length !== 1 ||
      !fips ||
      !/^16\d{3}$/u.test(fips)
    ) {
      return undefined;
    }
    const retainMagistrate = parseIdRetainMagistrateTitle(tally.contestName);
    if (retainMagistrate !== null) {
      const magTitle = `${county} Magistrate Judge`;
      const magOffices = parse.offices.filter(
        (o) =>
          !o.placeholder &&
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'trial-judge' &&
          o.title === magTitle,
      );
      const [magOffice] = magOffices;
      if (magOffices.length !== 1 || magOffice === undefined) return undefined;
      const calendar = parse.elections.filter(
        (e) =>
          e.officeSlug === magOffice.slug &&
          e.date === electionDate &&
          e.kind === 'retention' &&
          e.party === null,
      );
      return {
        officeSlug: magOffice.slug,
        kind: 'retention',
        party: null,
        electionKey: calendar.length === 1 ? (calendar[0]?.key ?? null) : null,
      };
    }
    const localSlug = idCountyLocal(tally, electionDate, fips, parse, inventory);
    if (localSlug === null) return undefined;
    const shortOrVacancy =
      isShortOrVacancyContestTitle(tally.contestName) ||
      parseContestTerm(tally.contestName, { electionDate })?.kind === 'short';
    const calendar = parse.elections.filter(
      (e) => e.officeSlug === localSlug && e.date === electionDate && e.party === null,
    );
    if (calendar.length === 1 && calendar[0] !== undefined) {
      const chosen = calendar[0];
      if (
        chosen.kind === 'primary' ||
        chosen.kind === 'primary_runoff' ||
        chosen.kind === 'general_runoff'
      ) {
        return {
          officeSlug: localSlug,
          kind: chosen.kind,
          party: null,
          electionKey: chosen.key,
          ...(shortOrVacancy ? { seatKey: 'short-term' } : {}),
        };
      }
      if (shortOrVacancy) {
        const specialMatches = calendar.filter((e) => e.kind === 'special');
        return {
          officeSlug: localSlug,
          kind: 'special',
          party: null,
          electionKey: specialMatches.length === 1 ? (specialMatches[0]?.key ?? null) : null,
          seatKey: 'short-term',
        };
      }
      return {
        officeSlug: localSlug,
        kind: chosen.kind,
        party: null,
        electionKey: chosen.key,
      };
    }
    const baseKind =
      ballot.kind === 'general_runoff'
        ? ballot.kind
        : (kindFromLabel(tally.electionLabel) ?? ballot.kind);
    const kind =
      shortOrVacancy &&
      baseKind !== 'primary' &&
      baseKind !== 'primary_runoff' &&
      baseKind !== 'general_runoff'
        ? 'special'
        : baseKind;
    return {
      officeSlug: localSlug,
      kind,
      party: null,
      electionKey: null,
      ...(shortOrVacancy ? { seatKey: 'short-term' } : {}),
    };
  }
  if (!match?.[1] && !committee) {
    if (state === 'WA') {
      return resolveWhollyContainedCountyContest(
        state,
        tally,
        electionDate,
        sourceUrl,
        parse,
        source,
        inventory,
      );
    }
    return undefined;
  }
  if (
    !ballot ||
    electionDate > parse.today ||
    parse.state !== state ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    !inventory ||
    !county ||
    !/^[A-Za-z]+(?: [A-Za-z]+)* County$/u.test(county) ||
    tally.districtText !== null ||
    (tally.magnitude !== null && tally.magnitude !== 1)
  )
    return null;
  const host = state === 'ID' ? 'results.voteidaho.gov' : 'results.votewa.gov';
  const client = county.toLowerCase().replaceAll(' ', '-') + '-' + state.toLowerCase();
  if (sourceUrl !== `https://${host}/results/public/api/elections/${client}/${ballot.id}/data`)
    return null;
  if (committee && ballot.kind !== 'primary') return null;
  let party: string | null = null;
  if (match?.[1]) {
    if (state === 'ID' && ballot.kind === 'primary') {
      const suffix = match[2] !== undefined ? ID_PARTY_WORDS[match[2]] : undefined;
      if (!suffix || tally.partyText !== suffix) return null;
      party = suffix.toLowerCase();
    } else if (
      match[2] ||
      (tally.partyText !== null && !(state === 'ID' && tally.partyText === 'Nonpartisan'))
    ) {
      return null;
    }
  }
  const counties = inventory.units.filter(
    (u) => u.kind === 'county' && u.name === county && u.active,
  );
  const [unit] = counties;
  const fips = unit?.countyGeoids[0];
  if (
    !unit ||
    !/^census:\d{6}$/u.test(unit.key) ||
    counties.length !== 1 ||
    unit.countyGeoids.length !== 1 ||
    !fips ||
    !(state === 'ID' ? /^16\d{3}$/u : /^53\d{3}$/u).test(fips)
  )
    return null;
  const jurisdictions = parse.jurisdictions.filter((u) => u.key === unit.key);
  if (
    jurisdictions.length !== 1 ||
    jurisdictions[0]?.kind !== 'county' ||
    jurisdictions[0].name !== county
  )
    return null;
  const districtKey = 'tiger:county:' + fips;
  const districts = parse.districts.filter((d) => d.key === districtKey);
  if (
    districts.length !== 1 ||
    districts[0]?.jurisdictionKey !== unit.key ||
    districts[0].name !== county
  )
    return null;
  if (committee) {
    const parsed = idCommittee(tally);
    if (!parsed) return null;
    const found = precinctContest(parse, {
      ...parsed,
      state: 'ID',
      county,
      date: electionDate,
      kind: 'primary',
    });
    return found
      ? {
          officeSlug: found.officeSlug,
          electionKey: found.key,
          kind: found.kind,
          party: found.party,
        }
      : null;
  }
  if (!match?.[1]) return null;
  const rawTitle =
    match[1] === 'County Clerk' ? 'Clerk of the District Court' : match[1].replace(/^County /u, '');
  const title = rawTitle === 'Prosecutor' ? 'Prosecuting Attorney' : rawTitle;
  const type = types.get(title);
  const offices = parse.offices.filter(
    (o) => o.jurisdictionKey === unit.key && o.officeTypeId === type && o.title === full + title,
  );
  const [office] = offices;
  if (
    !office ||
    offices.length !== 1 ||
    !office.slug ||
    office.placeholder ||
    office.seats !== 1 ||
    office.districtKey !== districtKey ||
    parse.offices.filter((o) => o.slug === office.slug).length !== 1
  )
    return null;
  const calendar = parse.elections.filter(
    (e) => e.officeSlug === office.slug && e.date === electionDate,
  );
  // Washington charter county officers (e.g. San Juan, Clark, Clallam, King, Pierce, Whatcom) may
  // vote on county-specific cycles absent from the generic calendar: fall through to inventory rules.
  if (state === 'WA' && calendar.length === 0) return undefined;
  if (
    calendar.some((e) => e.kind !== ballot.kind || (party !== null && e.party === null)) ||
    (party === null && calendar.length !== 1)
  )
    return null;
  const matches = calendar.filter((e) => e.party === party);
  const electionKey = matches[0]?.key;
  if (matches.length !== 1 || !electionKey) return null;
  return { officeSlug: office.slug, kind: ballot.kind, party, electionKey };
}
