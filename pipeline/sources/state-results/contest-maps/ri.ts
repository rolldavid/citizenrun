// Rhode Island results contest map: places federal, statewide executive, post-2021 General
// Assembly, municipal (city and town mayors, administrators, councils by ward/district/at-large,
// wardens, town officers, probate judges, fire committees), and non-placeholder school committee
// contests from Board of Elections long files onto non-placeholder offices.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import type { ResolvedResultContest } from '../contest.ts';
import { bindGeneral } from '../legislative-contest.ts';
import type { ContestTally } from '../types.ts';
import { senateSeatOfYear } from './senate.ts';

const RI_STATE_KEY = 'state:RI';

const RI_STATEWIDE: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['governor', ['governor', 'governor of rhode island']],
  ['lieutenant governor', ['statewide-executive-other', 'lieutenant governor of rhode island']],
  ['lt governor', ['statewide-executive-other', 'lieutenant governor of rhode island']],
  ['lt. governor', ['statewide-executive-other', 'lieutenant governor of rhode island']],
  ['secretary of state', ['secretary-of-state', 'secretary of state of rhode island']],
  ['attorney general', ['attorney-general', 'attorney general of rhode island']],
  ['general treasurer', ['state-treasurer', 'general treasurer of rhode island']],
  ['state treasurer', ['state-treasurer', 'general treasurer of rhode island']],
]);

/** Town-level single-office titles whose non-placeholder offices follow `<Title>, <Town>`. */
const RI_TOWN_OFFICERS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['town administrator', ['mayor', 'town administrator']],
  ['assistant town moderator', ['township-officer', 'assistant town moderator']],
  ['assistant moderator', ['township-officer', 'assistant town moderator']],
  ['town moderator', ['township-officer', 'town moderator']],
  ['moderator', ['township-officer', 'town moderator']],
  ['town clerk', ['township-officer', 'town clerk']],
  ['town treasurer', ['township-officer', 'town treasurer']],
  ['treasurer', ['township-officer', 'town treasurer']],
  ['town sergeant', ['township-officer', 'town sergeant']],
  ['zoning inspector', ['township-officer', 'zoning inspector']],
  ['director of human services', ['township-officer', 'director of human services']],
  ['director of public welfare', ['township-officer', 'director of public welfare']],
  ['tax board of review', ['township-officer', 'tax board of review']],
  ['board of assessment review', ['township-officer', 'board of assessment review']],
  ['budget committee', ['township-officer', 'budget committee']],
  ['planning commission', ['township-officer', 'planning commission']],
  ['tax assessor', ['township-officer', 'tax assessor']],
  ['block island housing board', ['township-officer', 'block island housing board']],
  ['block island land trust', ['township-officer', 'block island land trust trustee']],
  ['block island land trust trustee', ['township-officer', 'block island land trust trustee']],
  ['first warden', ['township-board', 'first warden']],
  ['second warden', ['township-board', 'second warden']],
  ['judge of probate', ['trial-judge', 'judge of probate']],
  ['probate judge', ['trial-judge', 'judge of probate']],
]);

/** Town names that elect town-specific delegations on a regional school committee. */
const RI_REGIONAL_SCHOOL_TOWNS: ReadonlyMap<string, readonly [string, string]> = new Map([
  ['bristol', ['bristol-warren', 'bristol']],
  ['warren', ['bristol-warren', 'warren']],
  ['charlestown', ['chariho', 'charlestown']],
  ['hopkinton', ['chariho', 'hopkinton']],
  ['richmond', ['chariho', 'richmond']],
  ['exeter', ['exeter-west greenwich', 'exeter']],
  ['west greenwich', ['exeter-west greenwich', 'west greenwich']],
]);

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const live = offices.filter((office) => !office.placeholder);
  const [only] = live;
  if (live.length === 1 && only !== undefined) return only.slug;
  const dated = live.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

/** Normalised contest heading with leading non-partisan marker and trailing term-length qualifiers removed. */
function cleanRiContest(officeText: string): string {
  return normaliseOfficeText(officeText)
    .replace(/^non[- ]?partisan /u, '')
    .replace(
      /(?:\s*\((?:unexpired|full|\d+[- ]year)(?:\s+term)?\)|\s+(?:unexpired|full|\d+[- ]year)\s+term)$/u,
      '',
    )
    .trim();
}

/** Fold a Rhode Island municipality name for comparison (`City of Warwick`, `Warwick city` -> `warwick`). */
function placeBase(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/^(?:city|town) of /u, '')
    .replace(/\s+(?:city|town)$/u, '')
    .trim();
}

/**
 * Resolve one RI city or town jurisdiction matching `rawPlace`. When `row.jurisdiction_text` is
 * present (the precincts' reporting town), require it to agree with `rawPlace` so a mislabelled
 * ballot title (e.g. "Warwick" on West Warwick precincts) is never placed on the wrong town.
 */
function riMunicipality(
  rawPlace: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  allowedKinds: readonly ('city' | 'township')[] = ['city', 'township'],
): ContestJurisdiction | null {
  const wanted = placeBase(rawPlace);
  if (wanted === '') return null;
  if (row.jurisdiction_text !== null && placeBase(row.jurisdiction_text) !== wanted) {
    return null;
  }
  const matches = parse.jurisdictions.filter(
    (j) =>
      (j.kind === 'city' || j.kind === 'township') &&
      allowedKinds.includes(j.kind) &&
      placeBase(j.name) === wanted,
  );
  return matches.length === 1 ? (matches[0] ?? null) : null;
}

/** Resolve one RI school district matching `rawPlace`, checking agreement with single-town precincts. */
function riSchoolDistrict(
  rawPlace: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): { readonly unit: ContestJurisdiction; readonly regionalTown: string | null } | null {
  const strip = (value: string) =>
    placeBase(value)
      .replace(
        /\s+(?:elementary|regional|public)\s+school\s+(?:district|committee|department)$/u,
        '',
      )
      .replace(/\s+school\s+(?:district|committee|department)$/u, '')
      .trim();
  const wanted = strip(rawPlace);
  if (wanted === '') return null;
  if (row.jurisdiction_text !== null && strip(row.jurisdiction_text) !== wanted) {
    return null;
  }
  const regional = RI_REGIONAL_SCHOOL_TOWNS.get(wanted);
  if (regional !== undefined) {
    const [regionalBase, townLabel] = regional;
    const regMatches = parse.jurisdictions.filter(
      (j) => j.kind === 'school_district' && strip(j.name) === regionalBase,
    );
    if (regMatches.length === 1 && regMatches[0] !== undefined) {
      return { unit: regMatches[0], regionalTown: townLabel };
    }
  }
  const matches = parse.jurisdictions.filter(
    (j) => j.kind === 'school_district' && strip(j.name) === wanted,
  );
  return matches.length === 1 && matches[0] !== undefined
    ? { unit: matches[0], regionalTown: null }
    : null;
}

function resolveMunicipal(
  rawText: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  let text = rawText;
  let explicitPlace: string | null = null;
  const colonIdx = text.indexOf(':');
  if (colonIdx > 0) {
    const left = text.slice(0, colonIdx).trim();
    const right = cleanRiContest(text.slice(colonIdx + 1));
    if (left !== '' && right !== '') {
      explicitPlace = left;
      text = right;
    }
  }
  const fallbackPlace = explicitPlace ?? row.jurisdiction_text;
  const resolveUnit = (
    placeInTitle: string | undefined,
    allowedKinds: readonly ('city' | 'township')[] = ['city', 'township'],
  ): ContestJurisdiction | null => {
    const candidate =
      placeInTitle !== undefined && placeInTitle.trim() !== '' ? placeInTitle : fallbackPlace;
    if (candidate === null || candidate.trim() === '') return null;
    if (
      explicitPlace !== null &&
      placeInTitle !== undefined &&
      placeInTitle.trim() !== '' &&
      placeBase(explicitPlace) !== placeBase(placeInTitle)
    ) {
      return null;
    }
    return riMunicipality(candidate, row, parse, allowedKinds);
  };
  const resolveSchool = (
    placeInTitle: string | undefined,
  ): { readonly unit: ContestJurisdiction; readonly regionalTown: string | null } | null => {
    const candidate =
      placeInTitle !== undefined && placeInTitle.trim() !== '' ? placeInTitle : fallbackPlace;
    if (candidate === null || candidate.trim() === '') return null;
    return riSchoolDistrict(candidate, row, parse);
  };

  // Party committee contests are never municipal offices.
  if (/\bcommittee\b/u.test(text) && !/\b(?:school|fire|budget) committee\b/u.test(text)) {
    return null;
  }

  // Mayor: `Mayor City of Warwick`, `Mayor Town of Cumberland`, `Mayor Providence`, or bare `Mayor` with jurisdiction_text.
  const mayor = /^mayor(?: (?:(?:city|town) of )?(?<place>[a-z][a-z ]+))?$/u.exec(text);
  if (mayor !== null) {
    const unit = resolveUnit(mayor.groups?.['place']);
    if (unit === null) return null;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'mayor' &&
          normaliseOfficeText(o.title) === `mayor, ${normaliseOfficeText(unit.name)}`,
      ),
      row,
      parse,
    );
  }

  // Council by ward or district, in either order or bare with jurisdiction_text:
  // `Council Ward 8 Warwick`, `City Council Member Ward 1 Providence`, `Town Council District 2 Cumberland`,
  // `City Council Central Falls Ward 1`, `Town Council Coventry District 3`, `City Council Ward 1`.
  const councilSeatBare =
    /^(?:(?<kind>city|town) )?council(?: member)? (?<label>ward|district) 0*(?<num>\d{1,2})$/u.exec(
      text,
    );
  const councilSeatBefore =
    /^(?:(?<kind>city|town) )?council(?: member)? (?<label>ward|district) 0*(?<num>\d{1,2}) (?:(?:city|town) of )?(?<place>[a-z][a-z -]+)$/u.exec(
      text,
    );
  const councilSeatAfter =
    /^(?:(?<kind>city|town) )?council(?: member)? (?:(?:city|town) of )?(?<place>[a-z][a-z -]+?) (?<label>ward|district) 0*(?<num>\d{1,2})$/u.exec(
      text,
    );
  const seatMatch = councilSeatBare ?? councilSeatBefore ?? councilSeatAfter;
  if (seatMatch !== null) {
    const kindWord = seatMatch.groups?.['kind'] ?? '';
    const allowedKinds: readonly ('city' | 'township')[] =
      kindWord === 'city' ? ['city'] : kindWord === 'town' ? ['township'] : ['city', 'township'];
    const unit = resolveUnit(seatMatch.groups?.['place'], allowedKinds);
    if (unit === null) return null;
    const expectedType = unit.kind === 'city' ? 'city-council' : 'township-board';
    const label = seatMatch.groups?.['label'] ?? '';
    const num = String(Number(seatMatch.groups?.['num'] ?? '0'));
    const prefix = unit.kind === 'city' ? 'city council member' : 'town council member';
    const expectedTitle = `${prefix}, ${normaliseOfficeText(unit.name)}, ${label} ${num}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === expectedType &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  // Council at large / city-wide: `City Council At-Large Cranston`, `Council-At-Large City of Newport`,
  // `Town Council Member At Large Town of Coventry`, `City Council At-Large`, `City Council - City Wide`.
  const councilAtLarge =
    /^(?:(?<kind>city|town) )?council(?: member)?(?:[- ]at[- ]large| - city[- ]?wide| city[- ]?wide)(?: (?:(?:city|town) of )?(?<place>[a-z][a-z -]+))?$/u.exec(
      text,
    ) ??
    /^(?:(?<kind>city|town) )?council(?: member)? (?:(?:city|town) of )?(?<place>[a-z][a-z -]+?) (?:at[- ]large|city[- ]?wide)$/u.exec(
      text,
    );
  if (councilAtLarge !== null) {
    const kindWord = councilAtLarge.groups?.['kind'] ?? '';
    const allowedKinds: readonly ('city' | 'township')[] =
      kindWord === 'city' ? ['city'] : kindWord === 'town' ? ['township'] : ['city', 'township'];
    const unit = resolveUnit(councilAtLarge.groups?.['place'], allowedKinds);
    if (unit === null) return null;
    const expectedType = unit.kind === 'city' ? 'city-council' : 'township-board';
    const prefix =
      unit.kind === 'city' ? 'city council member at large' : 'town council member at large';
    const expectedTitle = `${prefix}, ${normaliseOfficeText(unit.name)}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === expectedType &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  // Whole-municipality at-large council (e.g. Woonsocket City Council, Barrington Town Council,
  // Council Town of Barrington, New Shoreham Town Council, or bare `Town Council` / `City Council`).
  const wholeCouncil =
    /^(?:(?<kind>city|town) )?council(?: member)?(?: (?:(?<ofKind>city|town) of )?(?<place>[a-z][a-z -]+))?$/u.exec(
      text,
    );
  if (wholeCouncil !== null) {
    const kindWord = wholeCouncil.groups?.['kind'] || wholeCouncil.groups?.['ofKind'] || '';
    const allowedKinds: readonly ('city' | 'township')[] =
      kindWord === 'city' ? ['city'] : kindWord === 'town' ? ['township'] : ['city', 'township'];
    const unit = resolveUnit(wholeCouncil.groups?.['place'], allowedKinds);
    if (unit === null) return null;
    const isCity = unit.kind === 'city';
    const expectedType = isCity ? 'city-council' : 'township-board';
    const prefix = isCity ? 'city council member' : 'town council member';
    const expectedTitle = `${prefix}, ${normaliseOfficeText(unit.name)}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === expectedType &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  // Fire Committee (e.g. Cumberland Fire Committee by district or at large, with or without place in title).
  const fireBare =
    /^fire committee(?: member)?(?: (?<atlarge>at[- ]large)| district 0*(?<num>\d{1,2}))?$/u.exec(
      text,
    );
  const fireWithPlace =
    /^fire committee(?: member)? (?:(?<atlarge>at[- ]large) |district 0*(?<num>\d{1,2}) )?(?:town of )?(?<place>[a-z][a-z -]+?)(?: (?<atlarge2>at[- ]large)| district 0*(?<num2>\d{1,2}))?$/u.exec(
      text,
    );
  const fire = fireBare ?? fireWithPlace;
  if (fire !== null) {
    const unit = resolveUnit(fire.groups?.['place'], ['township']);
    if (unit === null) return null;
    const num = fire.groups?.['num'] ?? fire.groups?.['num2'] ?? '';
    const isAtLarge = (fire.groups?.['atlarge'] ?? fire.groups?.['atlarge2'] ?? '') !== '';
    const expectedTitle =
      num !== ''
        ? `fire committee member, ${normaliseOfficeText(unit.name)}, district ${String(Number(num))}`
        : isAtLarge
          ? `fire committee member at large, ${normaliseOfficeText(unit.name)}`
          : `fire committee member, ${normaliseOfficeText(unit.name)}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'township-officer' &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  // Water Commissioner by district (e.g. `Lincoln: Water Commissioner District 1`,
  // `Water Commissioner Lincoln District 5`).
  const waterBare = /^water commissioner district 0*(?<num>\d{1,2})$/u.exec(text);
  const waterWithPlace =
    /^water commissioner (?:(?:town of )?(?<place>[a-z][a-z -]+?) )?district 0*(?<num>\d{1,2})$/u.exec(
      text,
    );
  const water = waterBare ?? waterWithPlace;
  if (water !== null) {
    const unit = resolveUnit(water.groups?.['place'], ['township']);
    if (unit === null) return null;
    const num = String(Number(water.groups?.['num'] ?? '0'));
    const expectedTitle = `water commissioner, ${normaliseOfficeText(unit.name)}, district ${num}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === 'township-officer' &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  // School Committee / School Board (e.g. Providence School Board Region 1..5, Newport School Committee,
  // hyphenated regional districts, or bare `[Regional|Chariho|Bristol/Warren Regional] School Committee [At-Large | - City Wide | Ward/District/Region N]`).
  const schoolBare =
    /^(?:(?:bristol\/?\s*warren\s+)?regional\s+|chariho\s+)?school (?:committee|board)(?: member)?(?: (?<label>ward|district|region) 0*(?<num>\d{1,2})|(?: (?<atlarge>at[- ]large)| - (?<atlarge2>city[- ]?wide)| (?<atlarge3>city[- ]?wide)))?$/u.exec(
      text,
    );
  const schoolWithPlace =
    /^(?:(?:bristol\/?\s*warren\s+)?regional\s+|chariho\s+)?school (?:committee|board)(?: member)? (?:(?<label>ward|district|region) 0*(?<num>\d{1,2}) |(?<atlarge>at[- ]large) )?(?:(?:city|town) of )?(?<place>[a-z][a-z -]+?)(?: (?<label2>ward|district|region) 0*(?<num2>\d{1,2})| (?<atlarge2>at[- ]large))?$/u.exec(
      text,
    );
  const school = schoolBare ?? schoolWithPlace;
  if (school !== null) {
    const resolved = resolveSchool(school.groups?.['place']);
    if (resolved === null) return null;
    const { unit, regionalTown } = resolved;
    const candidates = parse.offices.filter(
      (o) => !o.placeholder && o.jurisdictionKey === unit.key && o.officeTypeId === 'school-board',
    );
    if (regionalTown !== null) {
      const townSuffix = `, ${regionalTown}`;
      return pickOne(
        candidates.filter((o) => normaliseOfficeText(o.title).endsWith(townSuffix)),
        row,
        parse,
      );
    }
    const label = school.groups?.['label'] ?? school.groups?.['label2'] ?? '';
    const num = school.groups?.['num'] ?? school.groups?.['num2'] ?? '';
    if (label !== '' && num !== '') {
      const suffix = `${label} ${String(Number(num))}`;
      return pickOne(
        candidates.filter((o) => normaliseOfficeText(o.title).endsWith(suffix)),
        row,
        parse,
      );
    }
    const isAtLarge =
      (school.groups?.['atlarge'] ??
        school.groups?.['atlarge2'] ??
        school.groups?.['atlarge3'] ??
        '') !== '';
    if (isAtLarge && candidates.length > 1) {
      return pickOne(
        candidates.filter((o) => /\bat[- ]large\b/iu.test(normaliseOfficeText(o.title))),
        row,
        parse,
      );
    }
    return pickOne(candidates, row, parse);
  }

  // Named town officers, wardens, and probate judges (with place in title or bare with jurisdiction_text).
  for (const [rolePrefix, [officeTypeId, canonicalTitle]] of RI_TOWN_OFFICERS) {
    if (text !== rolePrefix && !text.startsWith(`${rolePrefix} `)) continue;
    const rest = text === rolePrefix ? undefined : text.slice(rolePrefix.length + 1).trim();
    const unit = resolveUnit(rest, ['township']);
    if (unit === null) return null;
    const expectedTitle = `${canonicalTitle}, ${normaliseOfficeText(unit.name)}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === unit.key &&
          o.officeTypeId === officeTypeId &&
          normaliseOfficeText(o.title) === expectedTitle,
      ),
      row,
      parse,
    );
  }

  return null;
}

/** Federal, statewide executive, post-2021 General Assembly, municipal, and school contests of `ri-boe-results`. */
export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  if (parse.state !== 'RI') return null;
  const text = cleanRiContest(row.office_text);
  if (text === '') return null;
  if (
    text === 'senator in congress' ||
    text === 'united states senator' ||
    text === 'u.s. senator'
  ) {
    const seats = parse.offices.filter(
      (o) => !o.placeholder && o.jurisdictionKey === RI_STATE_KEY && o.officeTypeId === 'us-senate',
    );
    return pickOne(seats, row, parse) ?? senateSeatOfYear(row, parse);
  }
  const cd = /^(?:representative in congress|u\.? ?s\.? representative),? district ([12])$/u.exec(
    text,
  );
  if (cd?.[1] !== undefined) {
    if (row.election_date < '2022-01-01') return null;
    const districtKey = `tiger:cd:440${cd[1]}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === RI_STATE_KEY &&
          o.officeTypeId === 'us-house' &&
          o.districtKey === districtKey &&
          o.seats === 1,
      ),
      row,
      parse,
    );
  }
  const sw = RI_STATEWIDE.get(text);
  if (sw !== undefined) {
    const [officeTypeId, title] = sw;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === RI_STATE_KEY &&
          o.officeTypeId === officeTypeId &&
          o.seats === 1 &&
          normaliseOfficeText(o.title) === title,
      ),
      row,
      parse,
    );
  }
  const leg =
    /^(?<role>representative in general assembly|senator in general assembly|state representative|state senator),? district 0*(?<num>[1-9]\d?)$/u.exec(
      text,
    );
  if (leg !== null) {
    if (row.election_date < '2022-01-01') return null;
    const house = (leg.groups?.['role'] ?? '').includes('representative');
    const num = Number(leg.groups?.['num'] ?? '0');
    if (num < 1 || num > (house ? 75 : 38)) return null;
    const officeTypeId = house ? 'state-house' : 'state-senate';
    const districtKey = `${house ? 'tiger:sldl:44' : 'tiger:sldu:44'}${String(num).padStart(3, '0')}`;
    return pickOne(
      parse.offices.filter(
        (o) =>
          o.jurisdictionKey === RI_STATE_KEY &&
          o.officeTypeId === officeTypeId &&
          o.districtKey === districtKey &&
          o.seats === 1,
      ),
      row,
      parse,
    );
  }
  return resolveMunicipal(text, row, parse);
}

export function resolveRiGeneral(
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
): ResolvedResultContest | null {
  if (
    // Earlier results require a historical district crosswalk.
    electionDate < '2022-01-01' ||
    parse.state !== 'RI' ||
    tally.electionLabel !== 'General Election' ||
    tally.partyText !== null ||
    tally.magnitude !== 1
  )
    return null;
  const match = /^(Representative|Senator) in General Assembly District ([1-9]\d?)$/u.exec(
    tally.contestName,
  );
  const number = match?.[2];
  if (!number || tally.districtText !== 'District ' + number) return null;
  const house = match[1] === 'Representative';
  const type = house ? 'state-house' : 'state-senate';
  const district = (house ? 'tiger:sldl:44' : 'tiger:sldu:44') + number.padStart(3, '0');
  const title = (house ? 'State Representative, ' : 'State Senator, ') + tally.districtText;
  const matches = parse.offices.filter(
    (office) =>
      office.jurisdictionKey === 'state:RI' &&
      office.officeTypeId === type &&
      office.districtKey === district,
  );
  const [office] = matches;
  if (!office || matches.length !== 1 || office.seats !== 1 || office.title !== title) return null;
  return bindGeneral(office.slug, electionDate, parse);
}
