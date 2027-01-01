// New Jersey results contest map: federal, Governor & Lieutenant Governor, Legislature (State
// Senate & General Assembly), county offices (Board of County Commissioners / former Freeholders,
// County Executive, Clerk, Surrogate, Sheriff, Registrar of Deeds), municipal mayors & councils
// (including numbered & lettered wards and at-large), school boards, and fire districts matched
// against data/templates/nj/*.yaml.
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { senateSeatOfYear } from './senate.ts';
import { resolveBoardSeat } from './sole-board.ts';
import type { ResolvedOfficeWithSeat } from './sole-board.ts';

const STATE_KEY = 'state:NJ';
const STATE_FIPS = '34';

export type NjResultsContestRule = {
  readonly id: string;
  readonly test: RegExp;
  readonly resolve: (
    m: RegExpExecArray,
    row: AllowedFilingRow,
    parse: ParseContext,
  ) => string | ResolvedOfficeWithSeat | null;
};

const REJECT_PATTERN =
  /\b(?:(?:us|u\.s\.|united states) president|president(?:ial)? (?:and|&|\/) vice president|president of the united states|presidential electors?|vice president|electors?|public question|state question|county question|municipal question|constitutional amendment|referendum|ballot (?:measure|question)|county committee|state committee|delegate)\b|^president$/u;

const PARTY_PREFIX =
  /^(?:(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?(?: primary)?(?:\s*[-:]\s*|\s+))+/u;
const PARTY_TAIL =
  /(?:\s*(?:-|\u2013|\u2014)\s*(?:democratic|republican|libertarian|green|nonpartisan|dem|rep|lib)(?: party)?|\s*\((?:democratic|republican|libertarian|green|dem|rep|d|r|l|np)\))+$/u;
const TERM_TAIL =
  /(?:\s*(?:-|\u2013|\u2014|\()?\s*(?:full term|unexpired (?:\d+[- ]year )?term|\d+[- ]year term|special(?: election)?|to fill (?:a )?vacancy)\)?)+$/u;
const INLINE_TERM_NOISE =
  /\(\s*(?:\d+\s*(?:yr\.?|year)s?\s+)?(?:full\s+term|unexp(?:ired)?(?:\s+t(?:e(?:rm?)?)?)?|un|special(?:\s+election)?|to\s+fill\s+(?:a\s+)?vacancy|vote\s+for\s+\d+)[^)]*\)?|\b(?:\d+\s*y\s*unexp(?:ired)?|\d+\s*(?:yr\.?|year)s?\s+unexp(?:ired)?(?:\s+term)?|unexp(?:ired)?(?:\s+term)?|full\s+term|vote\s+for\s+\d+|vacancy)\b/gu;

function cleanHeading(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(INLINE_TERM_NOISE, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, ' ')
    .replace(/(?<=\S)(?:-|\u2013|\u2014)(?=\s+)/gu, ' ')
    .replace(/(?<=\s)(?:-|\u2013|\u2014)(?=\S)/gu, ' ')
    .replace(/\s+/gu, ' ')
    .replace(/[-(\s]+$/u, '')
    .trim();
}

function rx(source: string): RegExp {
  return new RegExp(`^(?:${source})$`, 'u');
}

function pickOne(
  offices: readonly ContestOffice[],
  row: AllowedFilingRow,
  parse: ParseContext,
): string | null {
  const real = offices.filter((office) => !office.placeholder);
  const [only] = real;
  if (real.length === 1 && only !== undefined) return only.slug;
  const dated = real.filter((office) =>
    parse.elections.some(
      (election) => election.officeSlug === office.slug && election.date === row.election_date,
    ),
  );
  const [first] = dated;
  return dated.length === 1 && first !== undefined ? first.slug : null;
}

function readNumber(m: RegExpExecArray, row: AllowedFilingRow, name = 'n'): number | null {
  const fromTitle = m.groups?.[name] ?? '';
  if (fromTitle !== '') {
    const n = Number(fromTitle);
    return Number.isSafeInteger(n) && n >= 1 ? n : null;
  }
  if (row.district_text === null) return null;
  const norm = normaliseOfficeText(row.district_text);
  const parsed =
    /^(?:(?:congressional |legislative |senate |assembly |commissioner |council )?(?:district|dist|ward) )?0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(
      norm,
    )?.[1];
  if (parsed === undefined) return null;
  const n = Number(parsed);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

function statewideByTitle(officeTypeId: string, title: string) {
  return (_m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null =>
    pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          normaliseOfficeText(office.title) === title,
      ),
      row,
      parse,
    );
}

function tigerSeat(
  officeTypeId: string,
  layer: 'cd' | 'sldu' | 'sldl',
  width: 2 | 3,
  maxDistrict: number,
) {
  return (m: RegExpExecArray, row: AllowedFilingRow, parse: ParseContext): string | null => {
    const n = readNumber(m, row);
    if (n === null || n < 1 || n > maxDistrict) return null;
    const key = `tiger:${layer}:${STATE_FIPS}${String(n).padStart(width, '0')}`;
    return pickOne(
      parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === STATE_KEY &&
          office.officeTypeId === officeTypeId &&
          office.districtKey === key,
      ),
      row,
      parse,
    );
  };
}

function countyBase(name: string): string {
  const norm = normaliseOfficeText(name)
    .replace(/\s+county$/u, '')
    .trim();
  return norm === 'county' ? '' : norm;
}

function njCounty(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const fromNamed = countyBase(named);
  const wanted = fromNamed !== '' ? fromNamed : countyBase(row.jurisdiction_text ?? '');
  if (wanted === '') return null;
  const found = parse.jurisdictions.filter(
    (unit) => unit.kind === 'county' && countyBase(unit.name) === wanted,
  );
  return found.length === 1 ? (found[0] ?? null) : null;
}

type NjMuniClass = 'city' | 'borough' | 'town' | 'township' | 'village';

function expandNjMuniAbbreviations(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/(?:-|\s+)w\d{1,2}$/u, '')
    .replace(/\bboro\.?(?=\s|$)/gu, 'borough')
    .replace(/\btwp\.?(?=\s|$)/gu, 'township')
    .replace(/\s+/gu, ' ')
    .trim();
}

function njMunicipality(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
  classHint: NjMuniClass | null = null,
): ContestJurisdiction | null {
  const raw = named !== '' ? named : (row.jurisdiction_text ?? '');
  const expanded = expandNjMuniAbbreviations(raw);
  if (expanded === '') return null;

  const prefixClass = /^(city|borough|town|township|village) of (.+)$/u.exec(expanded);
  const rawNorm = (prefixClass?.[2] ?? expanded).trim();
  const suffixClass = /^(.+?) (city|borough|town|township|village|municipality)$/u.exec(rawNorm);
  const explicitClass = (prefixClass?.[1] ??
    (suffixClass?.[2] === 'municipality' ? null : suffixClass?.[2]) ??
    null) as NjMuniClass | null;
  const stripped = (suffixClass?.[1] ?? rawNorm).trim();
  const preferredClass = explicitClass ?? classHint;

  const scopeCounty = njCounty('', row, parse);
  const narrowByCounty = (
    units: readonly ContestJurisdiction[],
  ): readonly ContestJurisdiction[] => {
    if (units.length <= 1 || scopeCounty === null) return units;
    const inCounty = units.filter((unit) => unit.parentKey === scopeCounty.key);
    return inCounty.length > 0 ? inCounty : units;
  };

  const muniUnits = parse.jurisdictions.filter(
    (unit) => unit.kind === 'city' || unit.kind === 'township',
  );

  const expandAliases = (base: string): string[] => {
    const out = [base];
    if (base.includes('-')) {
      out.push(base.replace(/-/gu, ' and '));
      out.push(base.replace(/-/gu, ' '));
    }
    return out;
  };

  // 1. Prefer exact class match when the title explicitly names a class or office class hint.
  if (preferredClass !== null && stripped !== '') {
    const exactCandidates = new Set<string>();
    for (const alias of expandAliases(stripped)) {
      exactCandidates.add(`${alias} ${preferredClass}`);
    }
    for (const alias of expandAliases(rawNorm)) {
      exactCandidates.add(`${alias} ${preferredClass}`);
      exactCandidates.add(alias);
    }
    const exactFound = narrowByCounty(
      muniUnits.filter((unit) => {
        const norm = normaliseOfficeText(unit.name);
        if (!exactCandidates.has(norm)) return false;
        if (preferredClass === 'township')
          return unit.kind === 'township' || norm.endsWith(' township');
        return norm.endsWith(` ${preferredClass}`);
      }),
    );
    if (exactFound.length === 1) return exactFound[0] ?? null;
  }

  // 2. General match across NJ municipal suffixes (including Census `municipality` such as Princeton).
  const names = new Set<string>();
  for (const base of new Set([
    ...expandAliases(rawNorm),
    ...(stripped !== '' ? expandAliases(stripped) : []),
  ])) {
    names.add(base);
    names.add(`${base} city`);
    names.add(`${base} borough`);
    names.add(`${base} town`);
    names.add(`${base} township`);
    names.add(`${base} village`);
    names.add(`${base} municipality`);
  }
  const found = narrowByCounty(
    muniUnits.filter((unit) => names.has(normaliseOfficeText(unit.name))),
  );
  if (found.length === 1) return found[0] ?? null;
  if (found.length > 1 && preferredClass !== null) {
    const byClass = found.filter((unit) =>
      preferredClass === 'township'
        ? unit.kind === 'township'
        : normaliseOfficeText(unit.name).endsWith(` ${preferredClass}`),
    );
    if (byClass.length === 1) return byClass[0] ?? null;
  }
  return null;
}

export type ParsedNjMunicipalHeading = {
  readonly role: 'mayor' | 'township-committee' | 'municipal-council';
  readonly municipality: string;
  readonly classHint: NjMuniClass | null;
  readonly ward: string | null;
  readonly atLarge: boolean;
};

const MUNI_CLASS_OF_RE = /\b(city|borough|town|township|village) of ([a-z .'-]+)$/u;
const INLINE_WARD_RE =
  /\b(?:(?<ord>\d{1,2})(?:st|nd|rd|th)\s+ward|ward\s+(?<ward>[a-z0-9]{1,2}))\b/u;
const AT_LARGE_RE = /\bat[- ]large\b/u;
const MUNI_CLASS_WORD_RE = /\b(city|borough|boro|town|township|twp|village)\b/u;

function normalizeNjMunicipalWorkText(raw: string): string {
  return normaliseOfficeText(raw)
    .replace(/\bu\.?\s*s\.?\s+/gu, 'us ')
    .replace(/,\s*/gu, ' ')
    .replace(INLINE_TERM_NOISE, ' ')
    .replace(/-(?=(?:city|borough|town|township|village) of\b|ward\b)/gu, ' - ')
    .replace(
      /(?<=\b(?:council|committee|mayor|at[- ]large|ward\s+[a-z0-9]{1,2}|(?:\d{1,2})(?:st|nd|rd|th)\s+ward))(?!-?(?:members?|m[ae]n|wom[ae]n|persons?|at[- ]large))\s*(?:-|\u2013|\u2014)\s*/gu,
      ' - ',
    )
    .replace(
      /\s*(?:-|\u2013|\u2014)\s*(?=(?:mayor|township committee|committee|(?:(?:members? of (?:the )?)?(?:city |borough |town |township |common |municipal )?council(?:[- ]?members?|m[ae]n|wom[ae]n|persons?)?))\b)/gu,
      ' - ',
    )
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(PARTY_PREFIX, '')
    .replace(PARTY_TAIL, '')
    .replace(TERM_TAIL, '')
    .replace(PARTY_TAIL, '')
    .replace(/[-(\s]+$/u, '')
    .trim();
}

function classHintFromOfficePhrase(phrase: string): NjMuniClass | null {
  if (/\btownship\b/u.test(phrase)) return 'township';
  if (/\bborough\b/u.test(phrase)) return 'borough';
  if (/\bcity\b/u.test(phrase)) return 'city';
  if (/\btown\b/u.test(phrase)) return 'town';
  if (/\bvillage\b/u.test(phrase)) return 'village';
  return null;
}

function extractWardAndAtLarge(text: string): {
  readonly rest: string;
  readonly ward: string | null;
  readonly atLarge: boolean;
} {
  let rest = text;
  let ward: string | null = null;
  const wardMatch = INLINE_WARD_RE.exec(rest);
  if (wardMatch !== null) {
    ward = wardMatch.groups?.['ord'] ?? wardMatch.groups?.['ward'] ?? null;
    rest = rest.replace(INLINE_WARD_RE, ' ').replace(/\s+/gu, ' ').trim();
  }
  const trailingW = /(?:-|\s+)w(\d{1,2})$/u.exec(rest);
  if (trailingW !== null) {
    ward ??= trailingW[1] ?? null;
    rest = rest.slice(0, trailingW.index).trim();
  }
  const atLarge = AT_LARGE_RE.test(rest);
  if (atLarge) {
    rest = rest
      .replace(/\s*-?\s*at[- ]large\b/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim();
  }
  return { rest: rest.replace(/(?:^\s*-\s*|\s*-\s*$)/gu, '').trim(), ward, atLarge };
}

/**
 * Parses New Jersey municipal contest titles across all 21 counties' ballot formats:
 * - `OFFICE - TOWN` (`COUNCIL - CLAYTON`, `TOWNSHIP COMMITTEE - EAST GREENWICH`, `Council Ward 1 - ABSECON`, `TOWN COUNCIL WARD 1 - BOONTON-W1`)
 * - `TOWN - OFFICE` (`Ewing Twp - Council`, `Belleville Ward 2 - Township Council`, `Hopewell Twp - Committee`, `Bordentown Township - Township Committee`)
 * - `OFFICE - Class of TOWN [- Ward N]` (`Member of Council-Township of Lower-Ward 1`, `Mayor-Borough of Woodbine`)
 * - `OFFICE TOWN [Class]` (`Borough Council Allentown Boro`, `Mayor BLOOMINGDALE`, `Township Committee Colts Neck Twp`, `Township Council Franklin Ward 1`)
 * - `TOWN OFFICE` (`Bridgeton Council-at-Large`, `Commercial Township Committee`, `Piscataway Township Council Ward 1`, `Town of Harrison Council - Ward 1`)
 */
export function parseNjMunicipalHeading(raw: string): ParsedNjMunicipalHeading | null {
  const work = normalizeNjMunicipalWorkText(raw);
  if (work === '' || REJECT_PATTERN.test(work)) return null;
  if (
    /\b(?:county|board of education|school|fire|senate|assembly|congress|governor)\b/u.test(work)
  ) {
    return null;
  }

  // Split on spaced dashes first while keeping hyphenated town names like `peapack-gladstone` intact.
  const segments = work
    .split(/\s+(?:-|\u2013|\u2014)\s+/u)
    .map((s) => s.trim())
    .filter((s) => s !== '');

  let ward: string | null = null;
  let atLarge = false;
  const cleanedSegments: string[] = [];
  for (const seg of segments) {
    const extracted = extractWardAndAtLarge(seg);
    if (extracted.ward !== null) ward ??= extracted.ward;
    if (extracted.atLarge) atLarge = true;
    if (extracted.rest !== '') cleanedSegments.push(extracted.rest);
  }

  const MAYOR_EXACT = /^mayor$/u;
  const COMMITTEE_EXACT = /^(?:members? of (?:the )?)?(?:township )?committee$/u;
  const COUNCIL_EXACT =
    /^(?:members? of (?:the )?)?(?:(?:city|borough|town|township|common|municipal) )?(?:council(?:[- ]?members?|m[ae]n|wom[ae]n|persons?)?)$/u;

  const classifyExactOffice = (
    seg: string,
  ): {
    readonly role: ParsedNjMunicipalHeading['role'];
    readonly classHint: NjMuniClass | null;
  } | null => {
    if (MAYOR_EXACT.test(seg)) return { role: 'mayor', classHint: null };
    if (COMMITTEE_EXACT.test(seg)) {
      return { role: 'township-committee', classHint: 'township' };
    }
    if (COUNCIL_EXACT.test(seg)) {
      return { role: 'municipal-council', classHint: classHintFromOfficePhrase(seg) };
    }
    return null;
  };

  // Case 1: Dash-separated segments (`OFFICE - TOWN`, `TOWN - OFFICE`, `OFFICE - Class of TOWN`).
  if (cleanedSegments.length >= 2) {
    const firstOffice = classifyExactOffice(cleanedSegments[0] ?? '');
    if (firstOffice !== null) {
      const muniRaw = cleanedSegments.slice(1).join(' ');
      const ofMatch = MUNI_CLASS_OF_RE.exec(muniRaw);
      const classHint = (ofMatch?.[1] as NjMuniClass | undefined) ?? firstOffice.classHint;
      return {
        role: firstOffice.role,
        municipality: muniRaw,
        classHint,
        ward,
        atLarge,
      };
    }
    const lastOffice = classifyExactOffice(cleanedSegments[cleanedSegments.length - 1] ?? '');
    if (lastOffice !== null) {
      const muniRaw = cleanedSegments.slice(0, -1).join(' ');
      // Guard `Hopewell Twp - Committee`: bare `committee` only counts as township committee
      // when paired with a township or non-party municipality.
      if (
        cleanedSegments[cleanedSegments.length - 1] === 'committee' &&
        !/\b(?:twp|township)\b/u.test(muniRaw)
      ) {
        return null;
      }
      return {
        role: lastOffice.role,
        municipality: muniRaw,
        classHint: lastOffice.classHint,
        ward,
        atLarge,
      };
    }
  }

  // Case 2: Single segment without dash separator (or combined after stripping ward segment).
  const flat = cleanedSegments.join(' ');
  if (flat === '') return null;

  // 2a. Office-first with `Class of Town` (`Mayor City of Newark`, `Council Borough of East Newark`).
  const officeThenClassOf =
    /^(?<office>mayor|(?:members? of (?:the )?)?township committee|(?:members? of (?:the )?)?(?:(?:city|borough|town|township|common|municipal) )?(?:council(?:[- ]?members?|m[ae]n|wom[ae]n|persons?)?)) (?<muni>(?:city|borough|town|township|village) of [a-z .'-]+)$/u.exec(
      flat,
    );
  if (officeThenClassOf?.groups?.['office'] && officeThenClassOf.groups['muni']) {
    const officeInfo = classifyExactOffice(officeThenClassOf.groups['office']);
    if (officeInfo !== null) {
      const ofMatch = MUNI_CLASS_OF_RE.exec(officeThenClassOf.groups['muni']);
      return {
        role: officeInfo.role,
        municipality: officeThenClassOf.groups['muni'],
        classHint: (ofMatch?.[1] as NjMuniClass | undefined) ?? officeInfo.classHint,
        ward,
        atLarge,
      };
    }
  }

  // 2b. Town-first (`Bridgeton Mayor`, `Commercial Township Committee`, `Town of Harrison Council`,
  // `Shiloh Borough Council`, `Burlington City Council`, `Piscataway Township Council`).
  const townFirstMayor = /^(?<muni>[a-z .'-]+?) mayor$/u.exec(flat);
  if (townFirstMayor?.groups?.['muni']) {
    return {
      role: 'mayor',
      municipality: townFirstMayor.groups['muni'],
      classHint: null,
      ward,
      atLarge,
    };
  }
  const townFirstCommittee = /^(?<muni>[a-z .'-]+? township) committee$/u.exec(flat);
  if (townFirstCommittee?.groups?.['muni']) {
    return {
      role: 'township-committee',
      municipality: townFirstCommittee.groups['muni'],
      classHint: 'township',
      ward,
      atLarge,
    };
  }
  const townFirstCouncil =
    /^(?<muni>[a-z .'-]+?) (?:(?<cls>city|borough|town|township) )?(?:common )?(?:council(?:[- ]?members?|m[ae]n|wom[ae]n|persons?)?)$/u.exec(
      flat,
    );
  if (
    townFirstCouncil?.groups?.['muni'] &&
    !/^(?:members? of(?: the)?|common|municipal)$/u.test(townFirstCouncil.groups['muni'])
  ) {
    const cls = (townFirstCouncil.groups['cls'] as NjMuniClass | undefined) ?? null;
    const baseMuni = townFirstCouncil.groups['muni'];
    const muniWithClass =
      cls !== null && !MUNI_CLASS_WORD_RE.test(baseMuni) ? `${baseMuni} ${cls}` : baseMuni;
    return {
      role: 'municipal-council',
      municipality: muniWithClass,
      classHint: cls,
      ward,
      atLarge,
    };
  }

  // 2c. Office-first followed directly by town name (`Borough Council Allentown Boro`,
  // `Mayor Belmar Boro`, `Township Committee Colts Neck Twp`, `Mayor BLOOMINGDALE`,
  // `Members of Borough Council BLOOMINGDALE`, `Council CLIFTON`, `Township Committee Bedminster`,
  // `Township Council Franklin`).
  const officeFirst =
    /^(?<office>mayor|(?:members? of (?:the )?)?township committee|(?:members? of (?:the )?)?(?:(?:city|borough|town|township|common|municipal) )?(?:council(?:[- ]?members?|m[ae]n|wom[ae]n|persons?)?)) (?<muni>[a-z .'-]+)$/u.exec(
      flat,
    );
  if (officeFirst?.groups?.['office'] && officeFirst.groups['muni']) {
    const officeInfo = classifyExactOffice(officeFirst.groups['office']);
    if (officeInfo !== null) {
      return {
        role: officeInfo.role,
        municipality: officeFirst.groups['muni'],
        classHint: officeInfo.classHint,
        ward,
        atLarge,
      };
    }
  }

  return null;
}

function resolveNjGoverningBodySeat(
  muni: ContestJurisdiction,
  role: 'township-committee' | 'municipal-council',
  ward: string | null,
  atLarge: boolean,
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | string | null {
  const preferredTypes: readonly string[] =
    role === 'township-committee' || muni.kind === 'township'
      ? ['township-board', 'city-council']
      : ['city-council', 'township-board'];

  for (const officeTypeId of preferredTypes) {
    const seats = parse.offices.filter(
      (office) =>
        !office.placeholder &&
        office.jurisdictionKey === muni.key &&
        office.officeTypeId === officeTypeId,
    );
    if (seats.length === 0) continue;

    if (atLarge || /at[- ]large/iu.test(row.district_text ?? '')) {
      const atLargeHit = resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => /at[- ]large$/iu.test(normaliseOfficeText(office.title))),
        seat: { kind: 'at-large' },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
      if (atLargeHit !== null) return atLargeHit;
    }

    const effectiveWard =
      ward ??
      /^ward ([a-z0-9]{1,2})$/u.exec(normaliseOfficeText(row.district_text ?? ''))?.[1] ??
      null;
    if (effectiveWard !== null) {
      const wardHit = resolveBoardSeat({
        offices: seats,
        matched: seats.filter((office) => seatMatches(office, muni.key, 'ward', effectiveWard)),
        seat: { kind: 'ward', value: effectiveWard },
        pickOne: (candidates) => pickOne(candidates, row, parse),
      });
      if (wardHit !== null) return wardHit;
    }

    // If the municipality is modeled as a single whole-body governing office without ward splits,
    // allow ward or at-large titles to resolve to that single body rather than dropping the contest.
    const hasWardSplit = seats.some(
      (office) =>
        /\bward\b/iu.test(office.title) ||
        office.districtKey.includes(':ward-') ||
        /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
    );
    if (!hasWardSplit || (!atLarge && effectiveWard === null)) {
      const single = pickOne(seats, row, parse);
      if (single !== null) return single;
    }
  }
  return null;
}

function njSchoolDistrict(
  named: string,
  row: AllowedFilingRow,
  parse: ParseContext,
): ContestJurisdiction | null {
  const clean = (raw: string) =>
    normaliseOfficeText(raw)
      .replace(/^(?:city|borough|town|township) of /u, '')
      .replace(/ (?:public )?school(?:s| district)?$/u, '')
      .replace(/ board of education$/u, '')
      .replace(/\s+(?:-|\u2013|\u2014)\s+/gu, '-')
      .replace(/\s+/gu, ' ')
      .trim();
  const rawInput = named !== '' ? named : (row.district_text ?? row.jurisdiction_text ?? '');
  const wanted = clean(rawInput);
  if (wanted === '') return null;

  const scopeCounty = njCounty('', row, parse);
  const narrowByCounty = (
    units: readonly ContestJurisdiction[],
  ): readonly ContestJurisdiction[] => {
    if (units.length <= 1 || scopeCounty === null) return units;
    const inCounty = units.filter((unit) => unit.parentKey === scopeCounty.key);
    return inCounty.length > 0 ? inCounty : units;
  };

  const candidates = new Set<string>([wanted, wanted.replace(/-/gu, ' ')]);
  // Handle NJ regional school district constituent-municipality splits such as
  // `CLEARVIEW REGIONAL - HARRISON` or `GATEWAY REGIONAL - WESTVILLE`.
  const regionalSplit = /^(.+?\bregional)\s*(?:-|\u2013|\u2014)\s*.+$/iu.exec(
    normaliseOfficeText(rawInput),
  );
  if (regionalSplit?.[1] !== undefined) {
    const regBase = clean(regionalSplit[1]);
    if (regBase !== '') {
      candidates.add(regBase);
      candidates.add(`${regBase} high`);
    }
  }

  const schoolUnits = parse.jurisdictions.filter((unit) => unit.kind === 'school_district');
  const exact = narrowByCounty(
    schoolUnits.filter((unit) => {
      const unitClean = clean(unit.name);
      return (
        candidates.has(unitClean) ||
        candidates.has(unitClean.replace(/-/gu, ' ')) ||
        candidates.has(unitClean.replace(/ (?:township|borough|city|town)$/u, ''))
      );
    }),
  );
  return exact.length === 1 ? (exact[0] ?? null) : null;
}

function seatMatches(
  office: ContestOffice,
  unitKey: string,
  label: string,
  value: string,
): boolean {
  const slugLabel = `${label}-${value.toLowerCase()}`;
  if (
    office.districtKey === `parent_fallback:${unitKey}:${slugLabel}` ||
    office.districtKey.endsWith(`:${slugLabel}`)
  ) {
    return true;
  }
  const normTitle = normaliseOfficeText(office.title);
  return (
    normTitle.endsWith(`, ${label} ${value.toLowerCase()}`) ||
    normTitle.endsWith(` ${label} ${value.toLowerCase()}`)
  );
}

const COUNTY_ROLES: Readonly<Record<string, { readonly type: string; readonly suffix: string }>> = {
  clerk: { type: 'county-clerk', suffix: 'clerk' },
  surrogate: { type: 'county-row-other', suffix: 'surrogate' },
  sheriff: { type: 'sheriff', suffix: 'sheriff' },
  executive: { type: 'county-executive', suffix: 'executive' },
  'registrar of deeds': { type: 'county-row-other', suffix: 'registrar of deeds' },
  'register of deeds': { type: 'county-row-other', suffix: 'registrar of deeds' },
  'register of deeds and mortgages': { type: 'county-row-other', suffix: 'registrar of deeds' },
};

export const NJ_RESULTS_CONTEST_RULES: readonly NjResultsContestRule[] = [
  {
    id: 'us-senate',
    test: rx('(?:us|united states) senat(?:or|e)'),
    resolve: (_m, row, parse) => {
      const placed = pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === STATE_KEY &&
            office.officeTypeId === 'us-senate',
        ),
        row,
        parse,
      );
      return placed ?? senateSeatOfYear(row, parse);
    },
  },
  {
    id: 'us-house',
    test: rx(
      String.raw`(?:(?:us|united states) (?:representative|house of representatives)|house of representatives|representative in congress)(?: (?:congressional )?district (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) congressional district(?: representative)?`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('us-house', 'cd', 2, 12)(merged, row, parse);
    },
  },
  {
    id: 'governor',
    test: rx(
      '(?:new jersey )?governor(?: (?:and|&) (?:lieutenant|lt\\.?) governor)?(?: of new jersey)?',
    ),
    resolve: statewideByTitle('governor', 'governor of new jersey'),
  },
  {
    id: 'lieutenant-governor',
    test: rx('(?:new jersey )?(?:lieutenant|lt\\.?) governor(?: of new jersey)?'),
    resolve: statewideByTitle('statewide-executive-other', 'lieutenant governor of new jersey'),
  },
  {
    id: 'state-senate',
    test: rx(
      String.raw`(?:new jersey )?(?:state )?senat(?:or|e)(?: (?:legislative |senate )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:legislative |state )?senate district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-senate', 'sldu', 3, 40)(merged, row, parse);
    },
  },
  {
    id: 'general-assembly',
    test: rx(
      String.raw`(?:member(?:s)? of (?:the )?)?(?:new jersey )?(?:general )?assembly(?: (?:legislative |assembly )?(?:district|dist) (?<n>\d{1,2}))?|(?<ord>\d{1,2})(?:st|nd|rd|th) (?:legislative |assembly )?district`,
    ),
    resolve: (m, row, parse) => {
      const merged = Object.assign([], m, {
        groups: { n: m.groups?.['ord'] || m.groups?.['n'] || '' },
      }) as RegExpExecArray;
      return tigerSeat('state-house', 'sldl', 3, 40)(merged, row, parse);
    },
  },
  {
    id: 'county-commission',
    test: rx(
      String.raw`(?:(?:members? of (?:the )?)?(?:board of (?:county commissioners|chosen freeholders)|county commissioners?|chosen freeholders?)|(?<county>[a-z .'-]+?) (?:county )?(?:members? of (?:the )?)?(?:board of (?:county commissioners|chosen freeholders)|county commissioners?|chosen freeholders?))(?: (?<atlarge>at[- ]large)| (?:district|dist) (?<n>\d{1,2}))?`,
    ),
    resolve: (m, row, parse) => {
      const county = njCounty(m.groups?.['county'] ?? '', row, parse);
      if (county === null) return null;
      const seats = parse.offices.filter(
        (office) =>
          !office.placeholder &&
          office.jurisdictionKey === county.key &&
          office.officeTypeId === 'county-commission',
      );
      if (m.groups?.['atlarge'] || /at[- ]large/iu.test(row.district_text ?? '')) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) =>
            /at[- ]large$/iu.test(normaliseOfficeText(office.title)),
          ),
          seat: { kind: 'at-large' },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      const n = readNumber(m, row);
      if (n !== null) {
        return resolveBoardSeat({
          offices: seats,
          matched: seats.filter((office) => seatMatches(office, county.key, 'district', String(n))),
          seat: { kind: 'district', value: n },
          pickOne: (candidates) => pickOne(candidates, row, parse),
        });
      }
      return pickOne(seats, row, parse);
    },
  },
  {
    id: 'county-row-officer',
    test: rx(
      String.raw`(?:(?<county>[a-z .'-]+?) )?(?:county )?(?<role>register of deeds and mortgages|registrar of deeds|register of deeds|surrogate|executive|sheriff|clerk)`,
    ),
    resolve: (m, row, parse) => {
      const county = njCounty(m.groups?.['county'] ?? '', row, parse);
      const role = COUNTY_ROLES[m.groups?.['role'] ?? ''];
      if (county === null || role === undefined) return null;
      const wanted = `${normaliseOfficeText(county.name)} ${role.suffix}`;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === county.key &&
            office.officeTypeId === role.type &&
            normaliseOfficeText(office.title) === wanted,
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'city-mayor',
    test: /\bmayor\b/u,
    resolve: (_m, row, parse) => {
      const parsed =
        parseNjMunicipalHeading(row.office_text) ??
        (row.district_text !== null && row.district_text.trim() !== ''
          ? parseNjMunicipalHeading(`${row.office_text} - ${row.district_text}`)
          : null);
      if (parsed === null || parsed.role !== 'mayor') return null;
      const muni = njMunicipality(parsed.municipality, row, parse, parsed.classHint);
      if (muni === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === muni.key &&
            office.officeTypeId === 'mayor',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'township-committee',
    test: /\b(?:township )?committee\b/u,
    resolve: (_m, row, parse) => {
      const parsed =
        parseNjMunicipalHeading(row.office_text) ??
        (row.district_text !== null && row.district_text.trim() !== ''
          ? parseNjMunicipalHeading(`${row.office_text} - ${row.district_text}`)
          : null);
      if (parsed === null || parsed.role !== 'township-committee') return null;
      const muni = njMunicipality(parsed.municipality, row, parse, parsed.classHint ?? 'township');
      if (muni === null) return null;
      return resolveNjGoverningBodySeat(
        muni,
        'township-committee',
        parsed.ward,
        parsed.atLarge,
        row,
        parse,
      );
    },
  },
  {
    id: 'municipal-council',
    test: /\bcouncil/u,
    resolve: (_m, row, parse) => {
      const parsed =
        parseNjMunicipalHeading(row.office_text) ??
        (row.district_text !== null && row.district_text.trim() !== ''
          ? parseNjMunicipalHeading(`${row.office_text} - ${row.district_text}`)
          : null);
      if (parsed === null || parsed.role !== 'municipal-council') return null;
      const muni = njMunicipality(parsed.municipality, row, parse, parsed.classHint);
      if (muni === null) return null;
      return resolveNjGoverningBodySeat(
        muni,
        'municipal-council',
        parsed.ward,
        parsed.atLarge,
        row,
        parse,
      );
    },
  },
  {
    id: 'school-board',
    test: rx(
      String.raw`(?:(?:members? of (?:the )?)?board of education (?:city|borough|town|township) of (?<school2>[a-z .'-]+)|(?:(?<school1>(?!members? of\b)[a-z .'-]+?) )?(?:members? of (?:the )?)?board of education)`,
    ),
    resolve: (m, row, parse) => {
      const school = njSchoolDistrict(
        m.groups?.['school1'] || m.groups?.['school2'] || '',
        row,
        parse,
      );
      if (school === null) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === school.key &&
            office.officeTypeId === 'school-board',
        ),
        row,
        parse,
      );
    },
  },
  {
    id: 'fire-district',
    test: rx(String.raw`(?:(?<dist>[a-z0-9 .'-]+?) )?(?:board of )?fire commissioners?`),
    resolve: (m, row, parse) => {
      const wanted = normaliseOfficeText(
        m.groups?.['dist'] || row.district_text || row.jurisdiction_text || '',
      ).trim();
      if (wanted === '') return null;
      const scopeCounty = njCounty('', row, parse);
      let units = parse.jurisdictions.filter(
        (unit) =>
          unit.kind === 'special_district' && normaliseOfficeText(unit.name).includes(wanted),
      );
      if (units.length > 1 && scopeCounty !== null) {
        const inCounty = units.filter((u) => u.parentKey === scopeCounty.key);
        if (inCounty.length > 0) units = inCounty;
      }
      const [unit] = units;
      if (units.length !== 1 || unit === undefined) return null;
      return pickOne(
        parse.offices.filter(
          (office) =>
            !office.placeholder &&
            office.jurisdictionKey === unit.key &&
            office.officeTypeId === 'fire-district-board',
        ),
        row,
        parse,
      );
    },
  },
];

export function resolveOfficeWithSeat(
  row: AllowedFilingRow,
  parse: ParseContext,
): ResolvedOfficeWithSeat | null {
  if (parse.state !== 'NJ') return null;
  const raw = normaliseOfficeText(row.office_text);
  if (raw === '' || REJECT_PATTERN.test(raw)) return null;
  const text = cleanHeading(row.office_text);
  for (const rule of NJ_RESULTS_CONTEST_RULES) {
    const match = rule.test.exec(text);
    if (match !== null) {
      const placed = rule.resolve(match, row, parse);
      if (placed !== null) {
        return typeof placed === 'string' ? { officeSlug: placed, seatLabel: null } : placed;
      }
    }
  }
  return null;
}

export function resolveOffice(row: AllowedFilingRow, parse: ParseContext): string | null {
  return resolveOfficeWithSeat(row, parse)?.officeSlug ?? null;
}
