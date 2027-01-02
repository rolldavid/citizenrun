// A results contest placed on an office through the state's filing contest map (the same maps
// serve PIPE-results-state) or, for a source with none, through the contest inventory's resolver
// (PIPE-contest-inventory), and its election from the state's stage outputs or, when the date has
// none, from what the source says.
import { novemberElectionDay } from '@citizenrun/rules';
import { assertNever } from '@citizenrun/shared';
import type { AllowedFilingRow, ElectionKind } from '@citizenrun/shared';
import { resolveOffice as resolveNc } from '../../filings/adapters/nc-sbe/contest-map.ts';
import { resolveLaElection } from '../../filings/adapters/la-sos/elections.ts';
import { resolveOffice as resolveVa } from '../../filings/adapters/va-elections/contest-map.ts';
import { resolveOffice as resolveWa } from '../../filings/adapters/wa-sos/contest-map.ts';
import { filingParty } from '../../filings/status-map.ts';
import type { ParseContext } from '../../filings/types.ts';
import {
  foldUnitName,
  parseInventoryKey,
  resolveInventoryContest,
} from '../../stages/contests/resolve.ts';
import type {
  InventoryOfficeRef,
  PlaceableGroup,
  UnitIndexEntry,
} from '../../stages/contests/resolve.ts';
import type { LocalContestRule } from '../../stages/contests/rules.ts';
import { resolveOffice as resolveAk } from './contest-maps/ak.ts';
import { resolveOffice as resolveAl } from './contest-maps/al.ts';
import {
  resolveOffice as resolveAr,
  resolveOfficeWithSeat as resolveArWithSeat,
} from './contest-maps/ar.ts';
import {
  resolveOffice as resolveAz,
  resolveOfficeWithSeat as resolveAzWithSeat,
} from './contest-maps/az.ts';
import { resolveOffice as resolveCa } from './contest-maps/ca.ts';
import { resolveOffice as resolveCo } from './contest-maps/co.ts';
import { resolveOffice as resolveCt } from './contest-maps/ct.ts';
import { resolveOffice as resolveDc } from './contest-maps/dc.ts';
import { resolveOffice as resolveDe } from './contest-maps/de.ts';
import {
  resolveOffice as resolveFl,
  resolveOfficeWithSeat as resolveFlWithSeat,
} from './contest-maps/fl.ts';
import {
  resolveOffice as resolveGa,
  resolveOfficeWithSeat as resolveGaWithSeat,
} from './contest-maps/ga.ts';
import { resolveOffice as resolveHi } from './contest-maps/hi.ts';
import {
  resolveOffice as resolveIa,
  resolveOfficeWithSeat as resolveIaWithSeat,
} from './contest-maps/ia.ts';
import { resolveOffice as resolveId } from './contest-maps/id.ts';
import {
  resolveOffice as resolveIl,
  resolveOfficeWithSeat as resolveIlWithSeat,
} from './contest-maps/il.ts';
import { resolveOffice as resolveIn } from './contest-maps/in.ts';
import {
  resolveOffice as resolveKs,
  resolveOfficeWithSeat as resolveKsWithSeat,
} from './contest-maps/ks.ts';
import { resolveOffice as resolveKy } from './contest-maps/ky.ts';
import { resolveOffice as resolveLa } from './contest-maps/la.ts';
import { resolveOffice as resolveMa } from './contest-maps/ma.ts';
import { resolveOffice as resolveMd } from './contest-maps/md.ts';
import { resolveOffice as resolveMe } from './contest-maps/me.ts';
import { resolveOffice as resolveMi } from './contest-maps/mi.ts';
import {
  resolveOffice as resolveMn,
  resolveOfficeWithSeat as resolveMnWithSeat,
} from './contest-maps/mn.ts';
import { resolveOffice as resolveMo } from './contest-maps/mo.ts';
import { resolveOffice as resolveMs } from './contest-maps/ms.ts';
import { resolveOffice as resolveMt } from './contest-maps/mt.ts';
import { resolveNcBoardPrimary } from './contest-maps/nc.ts';
import { resolveOffice as resolveNd } from './contest-maps/nd.ts';
import {
  resolveOffice as resolveNe,
  resolveOfficeWithSeat as resolveNeWithSeat,
} from './contest-maps/ne.ts';
import { resolveOffice as resolveNh } from './contest-maps/nh.ts';
import {
  resolveOffice as resolveNj,
  resolveOfficeWithSeat as resolveNjWithSeat,
} from './contest-maps/nj.ts';
import {
  resolveOffice as resolveNm,
  resolveOfficeWithSeat as resolveNmWithSeat,
} from './contest-maps/nm.ts';
import {
  resolveOffice as resolveNv,
  resolveOfficeWithSeat as resolveNvWithSeat,
} from './contest-maps/nv.ts';
import { resolveOffice as resolveNy } from './contest-maps/ny.ts';
import {
  resolveOffice as resolveOh,
  resolveOfficeWithSeat as resolveOhWithSeat,
} from './contest-maps/oh.ts';
import { resolveOffice as resolveOk } from './contest-maps/ok.ts';
import {
  resolveOffice as resolveOr,
  resolveOfficeWithSeat as resolveOrWithSeat,
} from './contest-maps/or.ts';
import {
  resolveOffice as resolvePa,
  resolveOfficeWithSeat as resolvePaWithSeat,
} from './contest-maps/pa.ts';
import { resolveOffice as resolveSc } from './contest-maps/sc.ts';
import {
  resolveOffice as resolveSd,
  resolveOfficeWithSeat as resolveSdWithSeat,
} from './contest-maps/sd.ts';
import {
  resolveOffice as resolveTn,
  resolveOfficeWithSeat as resolveTnWithSeat,
} from './contest-maps/tn.ts';
import { resolveOffice as resolveTx } from './contest-maps/tx.ts';
import {
  resolveOffice as resolveUt,
  resolveOfficeWithSeat as resolveUtWithSeat,
} from './contest-maps/ut.ts';
import { resolveViOffice as resolveVi } from './contest-maps/vi.ts';
import { resolveOffice as resolveVt } from './contest-maps/vt.ts';
import {
  resolveOffice as resolveWi,
  resolveOfficeWithSeat as resolveWiWithSeat,
} from './contest-maps/wi.ts';
import { resolveOffice as resolveWv } from './contest-maps/wv.ts';
import { resolveOffice as resolveWy } from './contest-maps/wy.ts';
import { resolveAkCounty } from './ak-county-results.ts';
import { CA_COUNTY_SOURCE_IDS, isCaCountyRejected, resolveCaCountyContests } from './ca-county.ts';
import { resolveEnhancedCounty } from './enhanced-county.ts';
import { resolveNeCounty } from './ne-county-results.ts';
import { resolveNycRecap } from './nyc.ts';
import { resolveOhCounty } from './oh-county-results.ts';
import { resolveOhCountyCanvass } from './oh-county-canvass.ts';
import { resolveOrCounty } from './or-county.ts';
import { resolvePaTownship } from './pa-township.ts';
import { resolveWyCounty } from './wy-county-results.ts';
import { resolveSouthernContest } from './southern-contest.ts';
import { districtPrimary } from './district-primary.ts';
import { resolveVaGeneral } from './contest-maps/va.ts';
import { resolveNdMayor } from './whole-place.ts';
import { parseContestTerm } from './contest-term.ts';
import { resolveCtGeneral } from './ct-map.ts';
import { resolveOffice as resolveRi, resolveRiGeneral } from './contest-maps/ri.ts';
import { hiElectionOf } from './hi.ts';
import { resolveLegislativeContest } from './legislative-contest.ts';
import type { ResolvedOfficeWithSeat } from './contest-maps/sole-board.ts';
import type { ContestTally, ResultsState, StateResultsSource } from './types.ts';

export type ResolvedResultContest = {
  readonly officeSlug: string;
  readonly kind: ElectionKind;
  readonly party: string | null;
  readonly electionKey: string | null;
  /** Optional seat or term discriminator (e.g. `seat-3`, `district-2`, `ward-4`, `at-large`, `short-term`). */
  readonly seatKey?: string | null;
};

/** What the inventory resolver reads: the state's placing rules, units and offices (stage 2 and stage 4 refs). */
export type InventoryResolveContext = {
  readonly rules: readonly LocalContestRule[];
  readonly units: readonly UnitIndexEntry[];
  readonly offices: readonly InventoryOfficeRef[];
};

/** The source fields the dispatch reads; a source without `resolver` uses its state's filing map. */
export type ResultContestSource = Pick<
  StateResultsSource,
  'id' | 'resolver' | 'severalPerDate' | 'countyScoped'
>;

/** True when each stored export of `source` carries only a single county's vote slice. */
export function isCountyScopedSource(
  source: Pick<StateResultsSource, 'id' | 'countyScoped'>,
): boolean {
  return (
    source.countyScoped === true ||
    source.id === 'clarity-enr' ||
    source.id === 'enhanced-voting' ||
    source.id === 'civera-archives' ||
    source.id.endsWith('-county-results')
  );
}

/** Statewide sources excluded from the state contest map (e.g., party-only tallies without candidate names). */
const CONTEST_MAP_EXCLUDED_SOURCES: ReadonlySet<StateResultsSource['id']> = new Set([
  'wi-wec-results',
]);

/**
 * Office types that span the nation, state, state legislative districts, or party committees.
 * Single-county partial returns must never place contests onto these offices.
 */
const COUNTY_SCOPED_EXCLUDED_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-president',
  'us-vice-president',
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'state-senate',
  'state-house',
  'utility-commission',
  'oil-gas-land-commission',
  'insurance-commissioner',
  'labor-commissioner',
  'state-education-board',
  'university-regent',
  'state-appellate-judge',
  'party-precinct-committee',
  'party-committee',
]);

/** Party-office and precinct-committee titles excluded from county-scoped state contest-map fallback. */
const COUNTY_SCOPED_PARTY_OR_PRECINCT_TITLE =
  /\b(?:precinct\s+committee(?:man|woman|person|member)?|ward\s+committee(?:man|woman|person|member)?|county\s+(?:central|executive)\s+committee|state\s+(?:central|executive)\s+committee|delegate\s+to\s+(?:the\s+)?(?:national|state)\s+convention)\b/iu;

const MARYLAND_BALLOTS = new Map<
  StateResultsSource['id'],
  { kind: ElectionKind; party: string | null }
>([
  ['md-sbe-results', { kind: 'general', party: null }],
  ['md-sbe-results-dem', { kind: 'primary', party: 'democratic' }],
  ['md-sbe-results-rep', { kind: 'primary', party: 'republican' }],
  ['md-sbe-results-np', { kind: 'primary', party: null }],
]);

export const CONTEST_MAPS: Readonly<
  Partial<Record<ResultsState, (row: AllowedFilingRow, parse: ParseContext) => string | null>>
> = {
  AK: resolveAk,
  AL: resolveAl,
  AR: resolveAr,
  AZ: resolveAz,
  CA: resolveCa,
  CO: resolveCo,
  CT: resolveCt,
  DC: resolveDc,
  DE: resolveDe,
  FL: resolveFl,
  GA: resolveGa,
  HI: resolveHi,
  IA: resolveIa,
  ID: resolveId,
  IL: resolveIl,
  IN: resolveIn,
  KS: resolveKs,
  KY: resolveKy,
  LA: resolveLa,
  MA: resolveMa,
  MD: resolveMd,
  ME: resolveMe,
  MI: resolveMi,
  MN: resolveMn,
  MO: resolveMo,
  MS: resolveMs,
  MT: resolveMt,
  NC: resolveNc,
  ND: resolveNd,
  NE: resolveNe,
  NH: resolveNh,
  NJ: resolveNj,
  NM: resolveNm,
  NV: resolveNv,
  NY: resolveNy,
  OH: resolveOh,
  OK: resolveOk,
  OR: resolveOr,
  PA: resolvePa,
  RI: resolveRi,
  SC: resolveSc,
  SD: resolveSd,
  TN: resolveTn,
  TX: resolveTx,
  UT: resolveUt,
  VA: resolveVa,
  VI: resolveVi,
  VT: resolveVt,
  WA: resolveWa,
  WI: resolveWi,
  WV: resolveWv,
  WY: resolveWy,
};

export const CONTEST_MAPS_WITH_SEAT: Readonly<
  Partial<
    Record<
      ResultsState,
      (row: AllowedFilingRow, parse: ParseContext) => ResolvedOfficeWithSeat | null
    >
  >
> = {
  AR: resolveArWithSeat,
  AZ: resolveAzWithSeat,
  FL: resolveFlWithSeat,
  GA: resolveGaWithSeat,
  IA: resolveIaWithSeat,
  IL: resolveIlWithSeat,
  KS: resolveKsWithSeat,
  MN: resolveMnWithSeat,
  NE: resolveNeWithSeat,
  NJ: resolveNjWithSeat,
  NM: resolveNmWithSeat,
  NV: resolveNvWithSeat,
  OH: resolveOhWithSeat,
  OR: resolveOrWithSeat,
  PA: resolvePaWithSeat,
  SD: resolveSdWithSeat,
  TN: resolveTnWithSeat,
  UT: resolveUtWithSeat,
  WI: resolveWiWithSeat,
};

const HI_PARTY_CODES: Readonly<Record<string, string | null>> = {
  D: 'democratic',
  R: 'republican',
  L: 'libertarian',
  G: 'green',
  N: null,
};

function contestPartyOf(state: ResultsState, partyText: string | null): string | null {
  if (state === 'HI' && partyText !== null) {
    const code = partyText.trim().toUpperCase();
    if (code in HI_PARTY_CODES) return HI_PARTY_CODES[code] ?? null;
  }
  return filingParty(partyText);
}

/** The AllowedFilingRow a state's contest map reads, built from a tally: office_text = contestName, district_text = districtText, jurisdiction_text = jurisdictionText, party = filingParty(partyText), name = the tally's first non-write-in candidate, status = 'filed' (any valid value; the maps never read it), election_date = the date, source_url = the export's URL, filed_on and name parts null. Only the office, district and jurisdiction fields are read by the maps. */
export function contestRow(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
): AllowedFilingRow {
  const first =
    tally.candidates.find((candidate) => !candidate.writeIn) ??
    tally.candidates.find((candidate) => candidate.isWinner === true);
  return {
    name: first?.name ?? '',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: tally.contestName,
    district_text: tally.districtText,
    jurisdiction_text: tally.jurisdictionText,
    party: contestPartyOf(state, tally.partyText),
    filed_on: null,
    status: 'filed',
    election_date: electionDate,
    source_url: sourceUrl,
  };
}

/** A North Carolina contest of a runoff: `... RUNOFF` or `SECOND PRIMARY`. */
const NC_RUNOFF = /\b(?:runoff|second primary)\b/iu;

/** True when a contest title explicitly names a short, unexpired, partial, or vacancy term. */
function isShortTermContestTitle(contestName: string, electionDate: string): boolean {
  return parseContestTerm(contestName, { electionDate })?.kind === 'short';
}

/**
 * Explicit contest-title markers for an unexpired, partial, short-term, or vacancy seat.
 * Bare year counts like "(2 Year Term)" are not marked short on their own because some boards
 * have 2- or 3-year full terms; comparative shorter terms on the same board and date are
 * distinguished in `index.ts`. Case-sensitive `\bUTE\b` avoids place names such as "Ute".
 */
const SHORT_OR_VACANCY_TITLE =
  /\b(?:unexp(?:ired|\.?)(?:\s+(?:\d{1,2}|one|two|three|four|five|six)[- ]?(?:year|yr)s?)?(?:\s+term)?|(?:partial|short)[- ]+term|special\s+election\s+for|(?:to\s+)?fill\s+(?:a\s+|the\s+)?vacancy|fill\s+vac(?:an(?:cy|y))?|\d+\s*y(?:r)?\.?\s*fv|tfv|(?:remainder|balance)\s+of\s+(?:an?\s+|the\s+)?term|(?:unexpired\s+|partial\s+)?term\s+(?:ending|expir\w*)\s*(?:on\s*)?\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/iu;
const UTE_MARKER = /\bUTE\b|\bute\s*\d/u;

/** True when a contest title explicitly names an unexpired, partial, short, or vacancy term. */
export function isShortOrVacancyContestTitle(contestName: string, electionDate?: string): boolean {
  if (electionDate !== undefined && isShortTermContestTitle(contestName, electionDate)) {
    return true;
  }
  return SHORT_OR_VACANCY_TITLE.test(contestName) || UTE_MARKER.test(contestName);
}

/** Combines an optional seat label with a short-term/unexpired flag into a result seat key. */
export function combineSeatKey(
  seatLabel: string | null | undefined,
  shortTerm: boolean,
): string | null {
  const base = seatLabel !== undefined && seatLabel !== null && seatLabel !== '' ? seatLabel : null;
  if (!shortTerm) return base;
  if (base === null) return 'short-term';
  return base.endsWith('short-term') ? base : `${base}-short-term`;
}

function withSeatKey(
  contest: Omit<ResolvedResultContest, 'seatKey'>,
  seatKey: string | null | undefined,
): ResolvedResultContest {
  return seatKey !== undefined && seatKey !== null && seatKey !== ''
    ? { ...contest, seatKey }
    : contest;
}

function isPrimaryElectionLabel(label: string | null): boolean {
  const kind = kindFromLabel(label);
  return kind === 'primary' || kind === 'primary_runoff';
}

/** A contest title that marks a special election even on a regular ballot date. */
const SPECIAL_CONTEST_TITLE =
  /\b(?:unexpired|partial\s+term|special\s+election\s+for|to\s+fill\s+(?:a\s+|the\s+)?vacancy)\b/iu;

const ORDINAL_ONES: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
};

const ORDINAL_TEENS: Readonly<Record<string, number>> = {
  tenth: 10,
  eleventh: 11,
  twelfth: 12,
  thirteenth: 13,
  fourteenth: 14,
  fifteenth: 15,
  sixteenth: 16,
  seventeenth: 17,
  eighteenth: 18,
  nineteenth: 19,
};

const ORDINAL_TENS: Readonly<Record<string, number>> = {
  twentieth: 20,
  thirtieth: 30,
  fortieth: 40,
  fiftieth: 50,
  sixtieth: 60,
  seventieth: 70,
  eightieth: 80,
  ninetieth: 90,
};

const CARDINAL_TENS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};

const ORDINAL_WORD_PATTERN =
  /\b(?:(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)[\s-]+(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth|fiftieth|sixtieth|seventieth|eightieth|ninetieth)\b/giu;

function ordinalWordToNumber(raw: string): number | null {
  const lower = raw.trim().toLowerCase();
  if (lower in ORDINAL_ONES) return ORDINAL_ONES[lower] ?? null;
  if (lower in ORDINAL_TEENS) return ORDINAL_TEENS[lower] ?? null;
  if (lower in ORDINAL_TENS) return ORDINAL_TENS[lower] ?? null;
  const parts = lower.split(/[\s-]+/u);
  if (parts.length === 2) {
    const tens = CARDINAL_TENS[parts[0] ?? ''];
    const ones = ORDINAL_ONES[parts[1] ?? ''];
    if (tens !== undefined && ones !== undefined) return tens + ones;
  }
  return null;
}

function numericOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${String(n)}th`;
  switch (n % 10) {
    case 1:
      return `${String(n)}st`;
    case 2:
      return `${String(n)}nd`;
    case 3:
      return `${String(n)}rd`;
    default:
      return `${String(n)}th`;
  }
}

const DISTRICT_QUALIFIER =
  '(?:congressional|legislative|senatorial|senate|house|representative|assembly|delegate)';

const ORDINAL_DISTRICT_RE = new RegExp(
  `\\b0*(\\d{1,3})(?:st|nd|rd|th)\\s+(?:(${DISTRICT_QUALIFIER})\\s+)?district\\b`,
  'giu',
);

const LEADING_DISTRICT_RE = new RegExp(
  `^((?:${DISTRICT_QUALIFIER}\\s+)?district\\s+0*\\d{1,3})\\s*(?:[-,:]+\\s*|\\s+)(.+)$`,
  'iu',
);

const TRAILING_POSITION_RE = /^(?<role>.+?)(?:,\s*|\s+)(?<pos>(?:pos(?:ition)?\.?)\s*\d{1,2})$/iu;

/**
 * Generates normalized heading variants for statewide contest maps without mutating the original:
 * drops a leading `For `, strips `No.`/`#` and separator dashes, converts ordinal words and
 * numeric ordinals (`Eighth`, `43rd`) into `District N` / `Nth` forms, and places a leading
 * district clause after the office title.
 */
export function contestHeadingVariants(heading: string): readonly string[] {
  const original = heading.trim();
  if (original === '') return [];
  const seen = new Set<string>([original]);
  const out: string[] = [];
  const add = (candidate: string): void => {
    const cleaned = candidate.replace(/\s+/gu, ' ').trim();
    if (cleaned !== '' && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
  };

  const base = original.replace(/\s+/gu, ' ').replace(/[\u2013\u2014]/gu, '-');
  const seeds = [base];
  const withoutFor = base.replace(/^for\s+/iu, '');
  if (withoutFor !== base) seeds.push(withoutFor);

  for (const seed of seeds) {
    const noNumberSign = seed.replace(
      /\b(district|dist\.?|position|pos\.?|ward|seat|circuit|precinct)\s*(?:no\.?\s*|#\s*)(\d{1,3})\b/giu,
      '$1 $2',
    );
    const dashSpaced = noNumberSign.replace(/\s*-\s*/gu, ' ');
    const dashComma = noNumberSign.replace(/\s*-\s*/gu, ', ');

    const forms = new Set<string>([seed, noNumberSign, dashSpaced, dashComma]);
    for (const form of [...forms]) {
      const withDigitsOrd = form.replace(ORDINAL_WORD_PATTERN, (match) => {
        const n = ordinalWordToNumber(match);
        return n === null ? match : numericOrdinal(n);
      });
      forms.add(withDigitsOrd);
    }

    for (const form of [...forms]) {
      const districtNumbered = form.replace(
        ORDINAL_DISTRICT_RE,
        (_match, num: string, qualifier?: string) =>
          qualifier !== undefined && qualifier !== ''
            ? `${qualifier} District ${String(Number(num))}`
            : `District ${String(Number(num))}`,
      );
      forms.add(districtNumbered);
    }

    for (const form of [...forms]) {
      add(form);
      const leading = LEADING_DISTRICT_RE.exec(form);
      if (leading !== null) {
        const distPart = (leading[1] ?? '').trim();
        const rest = (leading[2] ?? '').trim();
        if (distPart !== '' && rest !== '') {
          const posMatch = TRAILING_POSITION_RE.exec(rest);
          if (posMatch?.groups?.['role'] && posMatch.groups['pos']) {
            add(`${posMatch.groups['role'].trim()}, ${distPart}, ${posMatch.groups['pos'].trim()}`);
            add(`${posMatch.groups['role'].trim()} ${distPart} ${posMatch.groups['pos'].trim()}`);
          }
          add(`${rest}, ${distPart}`);
          add(`${rest} ${distPart}`);
        }
      }
    }
  }

  return out;
}

/**
 * Resolves a tally through `map`: tries the raw heading first, then each variant from
 * `contestHeadingVariants`. Accepts a variant result only when every variant that places an office
 * agrees on the same office slug.
 */
export function resolveWithHeadingVariants(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  map: (row: AllowedFilingRow, parse: ParseContext) => string | null,
): string | null {
  const direct = map(contestRow(state, tally, electionDate, sourceUrl), parse);
  if (direct !== null) return direct;
  const variants = contestHeadingVariants(tally.contestName);
  if (variants.length === 0) return null;
  let agreed: string | null = null;
  for (const variant of variants) {
    const placed = map(
      contestRow(state, { ...tally, contestName: variant }, electionDate, sourceUrl),
      parse,
    );
    if (placed === null) continue;
    if (agreed === null) {
      agreed = placed;
    } else if (agreed !== placed) {
      return null;
    }
  }
  return agreed;
}

/** Runoff phrasing including hyphenated and spaced forms (`Runoff`, `Run-Off`, `Run Off`, `Second Primary`). */
const RUNOFF_LABEL = /\b(?:run[\s-]?off|second\s+primary)\b/iu;

/** Primary or party marker on a runoff label (`Primary Run-Off`, `Republican Runoff Election`). */
const PRIMARY_RUNOFF_MARKER = /\b(?:primary|democratic|republican|libertarian|green)\b/iu;

/** Regular non-primary general election phrasing used by state and local results archives. */
const GENERAL_LABEL =
  /\b(?:general|local\s+election|uniform(?:\s+election)?|consolidated|town\s+meeting|(?:school(?:\s+board|\s+district)?|annual|regular|district|city|town|borough|village)\s+election)\b/iu;

/**
 * The kind of an election the source names when the label identifies a single clear kind
 * (`Primary Election`, `General`, `Special Election`, `Municipal`, `Run-Off`); null when empty,
 * mixed (`General & Special Election`, `General & Primary`), or silent on kind.
 */
export function kindFromLabel(label: string | null): ElectionKind | null {
  if (label === null) {
    return null;
  }
  const text = label.toLowerCase();
  if (RUNOFF_LABEL.test(text)) {
    return PRIMARY_RUNOFF_MARKER.test(text) ? 'primary_runoff' : 'general_runoff';
  }
  const hasSpecial = /\b(?:special|recall)\b/u.test(text);
  const hasPrimary = /\bprimary\b/u.test(text);
  const hasGeneral =
    GENERAL_LABEL.test(text) || (/\bmunicipal\b/u.test(text) && !hasPrimary && !hasSpecial);
  if (hasGeneral && hasSpecial) {
    return /\bspecial\s+general\b/u.test(text) ||
      (/\bspecial\b.*\bgeneral\b/u.test(text) && !/\band\b|[&/]/u.test(text))
      ? 'special'
      : null;
  }
  if (hasPrimary && hasSpecial) {
    return /\bspecial\s+primary\b/u.test(text) ? 'special' : null;
  }
  if (hasGeneral && hasPrimary) {
    return /\bgeneral\s+primary\b/u.test(text) ? 'primary' : null;
  }
  if (hasSpecial) return 'special';
  if (hasPrimary) return 'primary';
  if (hasGeneral) return 'general';
  return null;
}

function formatUtcIso(date: Date): string {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** ISO date of the `n`-th occurrence (1-based) of `weekday` (0=Sun..6=Sat) in `month` (1..12). */
function nthWeekdayOfMonth(year: number, month: number, weekday: number, n: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (n - 1) * 7;
  return formatUtcIso(new Date(Date.UTC(year, month - 1, day)));
}

/** ISO date of the last occurrence of `weekday` (0=Sun..6=Sat) in `month` (1..12). */
function lastWeekdayOfMonth(year: number, month: number, weekday: number): string {
  const last = new Date(Date.UTC(year, month, 0));
  const back = (last.getUTCDay() - weekday + 7) % 7;
  return formatUtcIso(new Date(Date.UTC(year, month - 1, last.getUTCDate() - back)));
}

/** ISO date of the first Tuesday after the first Monday in `month` (1..12). */
function firstTuesdayAfterFirstMonday(year: number, month: number): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const firstMonday = 1 + ((1 - firstDow + 7) % 7);
  return formatUtcIso(new Date(Date.UTC(year, month - 1, firstMonday + 1)));
}

function addDaysIso(iso: string, days: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return formatUtcIso(new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days)));
}

function daysBetweenIso(earlier: string, later: string): number {
  const [y1, m1, d1] = earlier.split('-').map(Number);
  const [y2, m2, d2] = later.split('-').map(Number);
  const ms = Date.UTC(y2 ?? 0, (m2 ?? 1) - 1, d2 ?? 1) - Date.UTC(y1 ?? 0, (m1 ?? 1) - 1, d1 ?? 1);
  return Math.round(ms / 86_400_000);
}

/**
 * Statutory election kind inferred from a state's election calendar when neither the contest title,
 * source id, nor a single-kind election label settles it. Never applied to Louisiana (whose
 * November election is an open primary for many offices).
 */
export function kindFromDate(state: ResultsState, electionDate: string): ElectionKind | null {
  if (state === 'LA' || !/^\d{4}-\d{2}-\d{2}$/u.test(electionDate)) return null;
  const year = Number(electionDate.slice(0, 4));
  const month = Number(electionDate.slice(5, 7));
  const day = Number(electionDate.slice(8, 10));
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  const even = year % 2 === 0;
  const novDay = novemberElectionDay(year);
  // 2 U.S.C. § 7: first Tuesday after the first Monday in November of every even-numbered year.
  if (even && electionDate === novDay) return 'general';
  if (state === 'TX') {
    // Tex. Elec. Code § 41.001(a): uniform general dates (first Saturday in May; Nov general day).
    const mayUniform = nthWeekdayOfMonth(year, 5, 6, 1);
    if (electionDate === mayUniform || electionDate === novDay) return 'general';
    // Tex. Elec. Code § 41.007(a): general primary on the first Tuesday in March of even years.
    if (even && electionDate === nthWeekdayOfMonth(year, 3, 2, 1)) return 'primary';
    // Tex. Elec. Code § 41.007(b): primary runoff on the fourth Tuesday in May of even years.
    if (even && electionDate === nthWeekdayOfMonth(year, 5, 2, 4)) return 'primary_runoff';
    // Tex. Elec. Code § 2.025: general runoff on a Saturday 30 to 45 days after a uniform date.
    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (dow === 6) {
      const afterMay = daysBetweenIso(mayUniform, electionDate);
      const afterNov = daysBetweenIso(novDay, electionDate);
      if ((afterMay >= 30 && afterMay <= 45) || (afterNov >= 30 && afterNov <= 45)) {
        return 'general_runoff';
      }
    }
    return null;
  }
  if (state === 'MI') {
    // MCL 168.641: regular dates in May (special), August (primary), November (general), and
    // fourth Tuesday in February of presidential years (presidential primary).
    if (electionDate === firstTuesdayAfterFirstMonday(year, 8)) return 'primary';
    if (electionDate === firstTuesdayAfterFirstMonday(year, 5)) return 'special';
    if (electionDate === novDay) return 'general';
    if (year % 4 === 0 && electionDate === nthWeekdayOfMonth(year, 2, 2, 4)) return 'primary';
    return null;
  }
  if (state === 'CO') {
    // C.R.S. § 1-4-101 (even-year primary, last Tuesday in June), § 1-1-104(6.5) (coordinated
    // November election in any year), and presidential primary (first Tuesday in March).
    if (even && electionDate === lastWeekdayOfMonth(year, 6, 2)) return 'primary';
    if (electionDate === novDay) return 'general';
    if (year % 4 === 0 && electionDate === nthWeekdayOfMonth(year, 3, 2, 1)) return 'primary';
    return null;
  }
  if (state === 'CT') {
    // C.G.S. § 9-164: odd-year municipal elections in November and on the first Monday of May.
    if (!even && (electionDate === novDay || electionDate === nthWeekdayOfMonth(year, 5, 1, 1))) {
      return 'general';
    }
    return null;
  }
  if (state === 'MD') {
    // Md. Election Law § 8-201: fourth Tuesday in June (gubernatorial) or April (presidential).
    if (year % 4 === 2 && electionDate === nthWeekdayOfMonth(year, 6, 2, 4)) return 'primary';
    if (year % 4 === 0 && electionDate === nthWeekdayOfMonth(year, 4, 2, 4)) return 'primary';
    return null;
  }
  if (state === 'FL') {
    // Fla. Stat. § 100.061: primary held 11 weeks (77 days) before the even-year general election.
    if (even && electionDate === addDaysIso(novDay, -77)) return 'primary';
    return null;
  }
  if (state === 'OR') {
    // ORS 255.335(1): regular district election on the third Tuesday in May of odd-numbered years.
    if (!even && electionDate === nthWeekdayOfMonth(year, 5, 2, 3)) return 'general';
    return null;
  }
  if (state === 'OH') {
    // Ohio R.C. 3501.01(A): general election on the first Tuesday after the first Monday in November each year.
    if (electionDate === novDay) return 'general';
    return null;
  }
  if (state === 'IN') {
    // IC 3-10-6-5: municipal general elections on the first Tuesday after the first Monday in
    // November of odd-numbered years (even-year November is already handled above).
    if (electionDate === novDay) return 'general';
    return null;
  }
  if (state === 'GA') {
    // O.C.G.A. § 21-2-9(c): municipal general elections on the Tuesday next following the first
    // Monday in November of odd-numbered years (even-year November is already handled above).
    if (electionDate === novDay) return 'general';
    return null;
  }
  if (state === 'IL') {
    // 10 ILCS 5/2A-1.1(b): odd-year consolidated election on the first Tuesday in April.
    if (!even && electionDate === nthWeekdayOfMonth(year, 4, 2, 1)) return 'general';
    // 10 ILCS 5/2A-1.1(a): even-year general primary on the third Tuesday in March (2022 moved to
    // June 28 by P.A. 102-0015).
    if (year === 2022 && electionDate === '2022-06-28') return 'primary';
    if (even && year !== 2022 && electionDate === nthWeekdayOfMonth(year, 3, 2, 3)) {
      return 'primary';
    }
    return null;
  }
  return null;
}

/**
 * Statutory fallback for Louisiana workbook dates whose elections sit outside the current expand
 * window or mix party-primary and open-primary offices on the same date (`La. R.S. 18:402`;
 * `Acts 2026, No. 7`). Only consulted when `parse.elections` yields no unique office election and
 * `resolveLaElection` finds no single shared kind on the date.
 */
function laStatutoryKind(electionDate: string, hasParty: boolean): ElectionKind | null {
  const year = Number(electionDate.slice(0, 4));
  const month = electionDate.slice(5, 7);
  if (!Number.isInteger(year)) return null;
  if (year < 2026) {
    if (year % 2 === 0 && electionDate === novemberElectionDay(year)) return 'primary';
    if (year % 2 === 1 && month === '10') return 'primary';
    if (
      (year % 2 === 1 && (month === '11' || month === '12')) ||
      (year % 2 === 0 && month === '12')
    ) {
      return 'general';
    }
    if (month === '03' || month === '04') return 'primary';
    if (month === '05' || month === '06') return 'general';
    return null;
  }
  if (electionDate === '2026-05-16') return 'primary';
  if (electionDate === '2026-06-27') return hasParty ? 'primary_runoff' : 'general';
  if (year % 2 === 0 && electionDate === novemberElectionDay(year)) return 'primary';
  if (year % 2 === 0 && month === '12') return 'general';
  if (year % 2 === 1 && month === '10') return 'primary';
  if (year % 2 === 1 && (month === '11' || month === '12')) return 'general';
  if (month === '03' || month === '04') return 'primary';
  if (month === '05' || month === '06') return 'general';
  return null;
}

/**
 * The kind the source gives a contest whose date has no election in the stage outputs; null when it
 * gives none. Calendar, source id, and election label are consulted BEFORE an unexpired/vacancy
 * contest title flips a contest to `special`, so primaries for unexpired terms remain primaries
 * and keep their party.
 */
export function kindFromSource(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  parse: ParseContext,
  sourceId?: StateResultsSource['id'],
): ElectionKind | null {
  if (state === 'NC') {
    if (NC_RUNOFF.test(tally.contestName)) return 'primary_runoff';
    if (tally.partyText === null && isShortTermContestTitle(tally.contestName, electionDate)) {
      return 'special';
    }
    return tally.partyText === null ? 'general' : 'primary';
  }
  // Minnesota August special primaries carry the label 'Special Primary' even when the contest
  // title begins with 'Special Election for ...'. Store them as primaries rather than deciding
  // special elections so they advance nominees without replacing or hiding sitting officers.
  if (
    state === 'MN' &&
    ((tally.electionLabel !== null && /\bspecial\s+primary\b/iu.test(tally.electionLabel)) ||
      /\bspecial\s+primary\b/iu.test(tally.contestName))
  ) {
    return 'primary';
  }
  // North Dakota nonpartisan and partisan county, judicial, statewide, legislative, and Garrison
  // Diversion contests in June are primary nominations (even for unexpired terms decided in November).
  if (state === 'ND' && tally.electionLabel === 'Primary') {
    return 'primary';
  }
  let baseKind: ElectionKind | null = null;
  // Washington's and Alaska's exports name no election: the August date is the state's top-two or
  // top-four primary, the November date its general, and any other date a special election.
  if (state === 'WA' || state === 'AK') {
    const month = electionDate.slice(5, 7);
    baseKind = month === '08' ? 'primary' : month === '11' ? 'general' : 'special';
  } else if (state === 'LA') {
    const labelled = kindFromLabel(tally.electionLabel);
    if (labelled !== null || tally.electionLabel !== null) {
      baseKind = labelled;
    } else {
      const [year, month, day] = electionDate.split('-');
      const resolved = resolveLaElection(
        `${month ?? ''}/${day ?? ''}/${year ?? ''}`,
        null,
        null,
        parse,
      );
      baseKind = resolved?.kind ?? laStatutoryKind(electionDate, tally.partyText !== null);
    }
  } else if (state === 'HI') {
    const labelled = kindFromLabel(tally.electionLabel);
    baseKind =
      labelled !== null || tally.electionLabel !== null ? labelled : hiElectionOf(electionDate);
  } else if (state === 'CT' && electionDate === '2023-02-28') {
    // Connecticut's 2023-02-28 event holds special state House elections labeled `General` in the archive.
    baseKind = 'special';
  } else {
    // Maryland publishes general and party primary ballots as separate exports, and
    // legislature-moved primary dates (such as 2024-05-14) make the source id authoritative over date.
    const ballot = sourceId === undefined ? undefined : MARYLAND_BALLOTS.get(sourceId);
    if (ballot !== undefined) {
      baseKind = ballot.kind;
    } else {
      // Single clear election label (`Special Election` stays special regardless of date),
      // then statutory date calendar when the label is empty, mixed, or states no kind.
      baseKind = kindFromLabel(tally.electionLabel) ?? kindFromDate(state, electionDate);
    }
  }
  // A primary (or primary runoff) for an unexpired term stays a primary so its party is kept.
  if (baseKind === 'primary' || baseKind === 'primary_runoff') {
    return baseKind;
  }
  // On a general ballot (or when the date/label gives no kind), an unexpired/partial/vacancy or
  // explicit special-election contest title marks a special election.
  if (
    isShortOrVacancyContestTitle(tally.contestName) ||
    isShortTermContestTitle(tally.contestName, electionDate) ||
    SPECIAL_CONTEST_TITLE.test(tally.contestName) ||
    (state === 'NE' &&
      /\b(?:legislature|state\s+senat(?:or|e))\b/iu.test(tally.contestName) &&
      /\b(?:2|two)[- ]?year\s+term\b/iu.test(tally.contestName))
  ) {
    return 'special';
  }
  return baseKind;
}

/**
 * The contest a tally is to the inventory resolver: its office, district and place texts as
 * written, and its county's code when known (`countyFips`, a county site's own county), which
 * tells apart units of one name in several counties.
 */
export function inventoryGroup(
  source: ResultContestSource,
  tally: ContestTally,
  countyFips: string | null = null,
): PlaceableGroup {
  return {
    source: source.id,
    officeText: tally.contestName,
    districtText: tally.districtText,
    jurisdictionText: tally.jurisdictionText,
    countyFips,
    ...(isCountyScopedSource(source) ? { countyScoped: true } : {}),
  };
}

/** Per unit list: each county unit's folded name to its county codes. */
const countiesByName = new WeakMap<
  InventoryResolveContext['units'],
  Map<string, readonly string[]>
>();

const COUNTY_STRIP_WORDS = ['county of', 'parish of', 'borough of', 'county', 'parish', 'borough'];

/**
 * The county code of a county site's export: the one county unit its place text names (`Oakland`,
 * `Volusia County`, `Orleans Parish`), when that unit has one county code; null otherwise.
 */
export function siteCountyFips(
  jurisdictionText: string | null,
  units: InventoryResolveContext['units'],
): string | null {
  if (jurisdictionText === null) return null;
  const folded = foldUnitName(jurisdictionText, COUNTY_STRIP_WORDS);
  if (folded === '') return null;
  let byName = countiesByName.get(units);
  if (byName === undefined) {
    byName = new Map();
    for (const unit of units) {
      if (!unit.active || unit.kind !== 'county' || unit.countyGeoids.length !== 1) continue;
      const name = foldUnitName(unit.name, COUNTY_STRIP_WORDS);
      byName.set(name, [...(byName.get(name) ?? []), unit.countyGeoids[0] ?? '']);
    }
    countiesByName.set(units, byName);
  }
  const found = byName.get(folded) ?? [];
  const [only] = found;
  return found.length === 1 && only !== undefined && only !== '' ? only : null;
}

/** Per unit list: each unit by its key. */
const unitsByKey = new WeakMap<
  InventoryResolveContext['units'],
  Map<string, InventoryResolveContext['units'][number]>
>();

/** False when the inventory key's unit is listed in counties other than `county`; true otherwise. */
function inCounty(key: string, county: string, units: InventoryResolveContext['units']): boolean {
  let byKey = unitsByKey.get(units);
  if (byKey === undefined) {
    byKey = new Map(units.map((unit) => [unit.key, unit]));
    unitsByKey.set(units, byKey);
  }
  const unitKey = parseInventoryKey(key)?.unitKey;
  const unit = unitKey === undefined ? undefined : byKey.get(unitKey);
  return unit === undefined || unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county);
}

/**
 * False when `officeSlug` belongs to a unit whose `countyGeoids` excludes the reporting `county`.
 * Permits districts that cross the county line (i.e. `countyGeoids` includes `county`) and units
 * lacking county metadata.
 */
export function officeInCounty(
  officeSlug: string,
  county: string,
  parse: ParseContext,
  units: InventoryResolveContext['units'],
): boolean {
  const office = parse.offices.find((o) => o.slug === officeSlug);
  if (office === undefined) return true;
  let byKey = unitsByKey.get(units);
  if (byKey === undefined) {
    byKey = new Map(units.map((unit) => [unit.key, unit]));
    unitsByKey.set(units, byKey);
  }
  const unit = byKey.get(office.jurisdictionKey);
  return unit === undefined || unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county);
}

function resolveWithSeatHeadingVariants(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  mapWithSeat: (row: AllowedFilingRow, parse: ParseContext) => ResolvedOfficeWithSeat | null,
): ResolvedOfficeWithSeat | null {
  const direct = mapWithSeat(contestRow(state, tally, electionDate, sourceUrl), parse);
  if (direct !== null) return direct;
  const variants = contestHeadingVariants(tally.contestName);
  if (variants.length === 0) return null;
  let agreed: ResolvedOfficeWithSeat | null = null;
  for (const variant of variants) {
    const placed = mapWithSeat(
      contestRow(state, { ...tally, contestName: variant }, electionDate, sourceUrl),
      parse,
    );
    if (placed === null) continue;
    if (agreed === null) {
      agreed = placed;
    } else if (agreed.officeSlug !== placed.officeSlug || agreed.seatLabel !== placed.seatLabel) {
      return null;
    }
  }
  return agreed;
}

/**
 * Resolves a local contest on a county-scoped source through the state's contest map while
 * enforcing strict reporting-county containment:
 * - Requires a uniquely resolved reporting county FIPS in `inventory.units`.
 * - Excludes party/precinct committee titles and federal/statewide/legislative office types.
 * - Narrows `parse.jurisdictions` and `parse.offices` to units belonging to the reporting county
 *   (plus units with unknown county membership so duplicate names cannot collapse blindly).
 * - Accepts only an active, non-placeholder unit whose `countyGeoids` is strictly `[county]`,
 *   keeping statewide offices, multi-county districts, unknown-county units, and cross-county
 *   namesake municipalities strictly out.
 */
function resolveCountyScopedStateMap(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  inventory: InventoryResolveContext,
): { readonly officeSlug: string; readonly seatLabel: string | null } | null {
  if (COUNTY_SCOPED_PARTY_OR_PRECINCT_TITLE.test(tally.contestName)) {
    return null;
  }
  const county = siteCountyFips(tally.jurisdictionText, inventory.units);
  if (county === null) {
    return null;
  }
  const inCountyKeys = new Set<string>();
  for (const unit of inventory.units) {
    if (unit.active && (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))) {
      inCountyKeys.add(unit.key);
    }
  }
  if (inCountyKeys.size === 0) {
    return null;
  }
  const countyParse: ParseContext = {
    ...parse,
    jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
    offices: parse.offices.filter((o) => !o.placeholder && inCountyKeys.has(o.jurisdictionKey)),
  };

  let placed: ResolvedOfficeWithSeat | null = null;
  const mapWithSeat = CONTEST_MAPS_WITH_SEAT[state];
  if (mapWithSeat !== undefined) {
    placed = resolveWithSeatHeadingVariants(
      state,
      tally,
      electionDate,
      sourceUrl,
      countyParse,
      mapWithSeat,
    );
    if (placed === null && tally.jurisdictionText !== null) {
      placed = resolveWithSeatHeadingVariants(
        state,
        { ...tally, jurisdictionText: null },
        electionDate,
        sourceUrl,
        countyParse,
        mapWithSeat,
      );
    }
  } else {
    const map = CONTEST_MAPS[state];
    if (map === undefined) return null;
    let slug = resolveWithHeadingVariants(state, tally, electionDate, sourceUrl, countyParse, map);
    if (slug === null && tally.jurisdictionText !== null) {
      slug = resolveWithHeadingVariants(
        state,
        { ...tally, jurisdictionText: null },
        electionDate,
        sourceUrl,
        countyParse,
        map,
      );
    }
    placed = slug === null ? null : { officeSlug: slug, seatLabel: null };
  }

  if (placed === null) {
    return null;
  }
  const office = parse.offices.find((o) => o.slug === placed.officeSlug && !o.placeholder);
  if (
    office === undefined ||
    office.jurisdictionKey === `state:${state}` ||
    office.jurisdictionKey.startsWith('state:') ||
    office.jurisdictionKey === 'us' ||
    COUNTY_SCOPED_EXCLUDED_OFFICE_TYPES.has(office.officeTypeId)
  ) {
    return null;
  }
  const unit = inventory.units.find((u) => u.key === office.jurisdictionKey && u.active);
  if (unit === undefined || unit.countyGeoids.length !== 1 || unit.countyGeoids[0] !== county) {
    return null;
  }
  return { officeSlug: office.slug, seatLabel: placed.seatLabel };
}

/** The office slug (and optional board seat label) of a tally through the source's resolver; null when it places none. */
function officeOf(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource | undefined,
  inventory: InventoryResolveContext | null,
): { readonly officeSlug: string; readonly seatLabel: string | null } | null {
  // A sole reporting county is not the jurisdiction of a legislative district.
  // These two state files have their own district and seat grammar.
  if (source?.id === 'mi-sos-results' || source?.id === 'ok-sos-results') {
    if (source.severalPerDate === true || parse.state !== state) return null;
    const row = contestRow(state, tally, electionDate, sourceUrl);
    if (state === 'MI' && source.id === 'mi-sos-results') {
      const slug = resolveMi(row, parse);
      return slug === null ? null : { officeSlug: slug, seatLabel: null };
    }
    if (state === 'OK' && source.id === 'ok-sos-results') {
      const slug = resolveOk(row, parse);
      return slug === null ? null : { officeSlug: slug, seatLabel: null };
    }
    return null;
  }
  const resolver = source?.resolver ?? 'filing_map';
  switch (resolver) {
    case 'filing_map': {
      const mapWithSeat = CONTEST_MAPS_WITH_SEAT[state];
      if (mapWithSeat !== undefined) {
        return resolveWithSeatHeadingVariants(
          state,
          tally,
          electionDate,
          sourceUrl,
          parse,
          mapWithSeat,
        );
      }
      const map = CONTEST_MAPS[state];
      if (map === undefined) return null;
      const slug = resolveWithHeadingVariants(state, tally, electionDate, sourceUrl, parse, map);
      return slug === null ? null : { officeSlug: slug, seatLabel: null };
    }
    case 'inventory': {
      if (source === undefined) return null;
      if (inventory !== null) {
        const county =
          source.severalPerDate === true || isCountyScopedSource(source)
            ? siteCountyFips(tally.jurisdictionText, inventory.units)
            : null;
        const officesWithSeats = inventory.offices.map((ref) => {
          if (ref.seats !== undefined) return ref;
          const parsedOffice = parse.offices.find((o) => o.slug === ref.slug);
          return parsedOffice === undefined || parsedOffice.seats === null
            ? ref
            : { ...ref, seats: parsedOffice.seats };
        });
        const found = resolveInventoryContest(inventoryGroup(source, tally, county), {
          ...inventory,
          offices: officesWithSeats,
          state,
        });
        if ('officeSlug' in found) {
          // A county site holds only its county's votes: refuse units listed exclusively in
          // another county while admitting units that include this county (including multi-county
          // districts, which are subsequently summed across all participating counties).
          return county === null || inCounty(found.key, county, inventory.units)
            ? { officeSlug: found.officeSlug, seatLabel: found.seatLabel ?? null }
            : null;
        }
        // Wisconsin county-scoped canvass and county API sources can also resolve county-level
        // constitutional officers through the Wisconsin contest map when the matched office is
        // strictly contained within the reporting county (never statewide or cross-county).
        if (
          state === 'WI' &&
          county !== null &&
          (source.id === 'wi-county-canvass' || source.id === 'wi-dane-results')
        ) {
          const placed = resolveWi(contestRow(state, tally, electionDate, sourceUrl), parse);
          if (placed !== null) {
            const office = parse.offices.find((o) => o.slug === placed && !o.placeholder);
            if (office !== undefined && office.jurisdictionKey !== 'state:WI') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                unit.kind === 'county' &&
                (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
              ) {
                return { officeSlug: office.slug, seatLabel: null };
              }
            }
          }
        }
        if (
          state === 'NJ' &&
          county !== null &&
          (source.id === 'clarity-enr' ||
            source.id === 'nj-county-results' ||
            source.id === 'nj-gloucester-civera')
        ) {
          const inCountyKeys = new Set<string>(['state:NJ']);
          for (const unit of inventory.units) {
            if (
              unit.active &&
              (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
            ) {
              inCountyKeys.add(unit.key);
            }
          }
          const countyParse: ParseContext = {
            ...parse,
            jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
          };
          const mapWithSeat = CONTEST_MAPS_WITH_SEAT['NJ'];
          if (mapWithSeat !== undefined) {
            const placed = resolveWithSeatHeadingVariants(
              state,
              tally,
              electionDate,
              sourceUrl,
              countyParse,
              mapWithSeat,
            );
            if (placed !== null) {
              const office = parse.offices.find(
                (o) => o.slug === placed.officeSlug && !o.placeholder,
              );
              if (office !== undefined && office.jurisdictionKey !== 'state:NJ') {
                const unit = inventory.units.find(
                  (u) => u.key === office.jurisdictionKey && u.active,
                );
                if (
                  unit !== undefined &&
                  (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
                ) {
                  return { officeSlug: office.slug, seatLabel: placed.seatLabel };
                }
              }
            }
          }
        }
        // Illinois county-scoped local sources (Clarity county ENR, Kane County pages,
        // ElectionStats CSV, county canvass PDFs, Platinum) can also resolve local municipal,
        // township, school, and special-district contests through the Illinois contest map when
        // the matched office is non-statewide and its unit includes the reporting county.
        // Multi-county districts are then held until every listed county reports.
        if (
          state === 'IL' &&
          county !== null &&
          (source.id === 'clarity-enr' ||
            source.id === 'il-kane-results' ||
            source.id === 'il-county-results' ||
            source.id === 'il-electionstats-results' ||
            source.id === 'il-liberty-txt' ||
            source.id === 'il-platinum-results')
        ) {
          // Narrow jurisdictions to units whose county membership includes the reporting county
          // (keeping `state:IL` for rules that inspect state context) so namesake cities,
          // townships, and districts in other counties never cause ambiguity or cross-county bleed.
          const inCountyKeys = new Set<string>(['state:IL']);
          for (const unit of inventory.units) {
            if (
              unit.active &&
              (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
            ) {
              inCountyKeys.add(unit.key);
            }
          }
          const countyParse: ParseContext = {
            ...parse,
            jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
          };
          const placed =
            resolveIlWithSeat(contestRow(state, tally, electionDate, sourceUrl), countyParse) ??
            resolveIlWithSeat(
              contestRow(state, { ...tally, jurisdictionText: null }, electionDate, sourceUrl),
              countyParse,
            );
          if (placed !== null) {
            const office = parse.offices.find(
              (o) => o.slug === placed.officeSlug && !o.placeholder,
            );
            if (office !== undefined && office.jurisdictionKey !== 'state:IL') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
              ) {
                return { officeSlug: office.slug, seatLabel: placed.seatLabel };
              }
            }
          }
        }
        // Michigan county-scoped canvass PDFs and Marquette's election archive resolve local
        // school, municipal, township, and county contests via `contest-maps/mi.ts` with strict
        // reporting-county membership verification so cross-county bleed is impossible. Multi-county
        // school districts are held by `aggregateMultiCountyContests` until every listed county reports.
        if (
          state === 'MI' &&
          county !== null &&
          (source.id === 'mi-county-pdfs' || source.id === 'mi-marquette-archive')
        ) {
          const placed =
            resolveMi(contestRow(state, tally, electionDate, sourceUrl), parse) ??
            resolveMi(
              contestRow(state, { ...tally, jurisdictionText: null }, electionDate, sourceUrl),
              parse,
            );
          if (placed !== null) {
            const office = parse.offices.find((o) => o.slug === placed && !o.placeholder);
            if (office !== undefined && office.jurisdictionKey !== 'state:MI') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
              ) {
                return { officeSlug: office.slug, seatLabel: null };
              }
            }
          }
        }
        // New York county BOE results sources resolve local county, city, town, and village
        // contests through the NY contest map while strictly keeping statewide and out-of-county
        // offices off a single county's partial returns.
        if (
          state === 'NY' &&
          county !== null &&
          (source.id === 'ny-oswego-results' ||
            source.id === 'ny-schoharie-results' ||
            source.id === 'ny-seneca-results' ||
            source.id === 'ny-otsego-results' ||
            source.id === 'ny-dutchess-results' ||
            source.id === 'ny-greene-results' ||
            source.id === 'ny-westchester-canvass' ||
            source.id === 'ny-monroe-villages')
        ) {
          const inCountyKeys = new Set<string>(['state:NY']);
          for (const unit of inventory.units) {
            if (
              unit.active &&
              (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
            ) {
              inCountyKeys.add(unit.key);
            }
          }
          const countyParse: ParseContext = {
            ...parse,
            jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
          };
          const placed = resolveWithHeadingVariants(
            state,
            tally,
            electionDate,
            sourceUrl,
            countyParse,
            resolveNy,
          );
          if (placed !== null) {
            const office = parse.offices.find((o) => o.slug === placed && !o.placeholder);
            if (office !== undefined && office.jurisdictionKey !== 'state:NY') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                (unit.countyGeoids.length === 0 ||
                  (unit.countyGeoids.length === 1 && unit.countyGeoids[0] === county))
              ) {
                return { officeSlug: office.slug, seatLabel: null };
              }
            }
          }
        }
        // Pennsylvania county summary PDFs resolve local county, municipal, township, constable,
        // election-board, and school-board contests through the PA contest map while strictly
        // keeping statewide and out-of-county offices off single-county returns. Multi-county
        // school districts flow to `aggregateMultiCountyContests` until every listed county reports.
        if (state === 'PA' && county !== null && source.id === 'pa-county-results') {
          const inCountyKeys = new Set<string>(['state:PA']);
          for (const unit of inventory.units) {
            if (
              unit.active &&
              (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
            ) {
              inCountyKeys.add(unit.key);
            }
          }
          const countyParse: ParseContext = {
            ...parse,
            jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
          };
          const placed = resolveWithSeatHeadingVariants(
            state,
            tally,
            electionDate,
            sourceUrl,
            countyParse,
            resolvePaWithSeat,
          );
          if (placed !== null) {
            const office = parse.offices.find(
              (o) => o.slug === placed.officeSlug && !o.placeholder,
            );
            if (office !== undefined && office.jurisdictionKey !== 'state:PA') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
              ) {
                return { officeSlug: office.slug, seatLabel: placed.seatLabel };
              }
            }
          }
        }
        // Clark County, Nevada results resolve local county, school-district, and municipal
        // contests through the NV contest map while keeping statewide/federal/legislative offices
        // off single-county returns.
        if (state === 'NV' && county !== null && source.id === 'nv-clark-results') {
          const inCountyKeys = new Set<string>(['state:NV']);
          for (const unit of inventory.units) {
            if (
              unit.active &&
              (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
            ) {
              inCountyKeys.add(unit.key);
            }
          }
          const countyParse: ParseContext = {
            ...parse,
            jurisdictions: parse.jurisdictions.filter((j) => inCountyKeys.has(j.key)),
          };
          const placed = resolveWithSeatHeadingVariants(
            state,
            tally,
            electionDate,
            sourceUrl,
            countyParse,
            resolveNvWithSeat,
          );
          if (placed !== null) {
            const office = parse.offices.find(
              (o) => o.slug === placed.officeSlug && !o.placeholder,
            );
            if (office !== undefined && office.jurisdictionKey !== 'state:NV') {
              const unit = inventory.units.find(
                (u) => u.key === office.jurisdictionKey && u.active,
              );
              if (
                unit !== undefined &&
                (unit.countyGeoids.length === 0 || unit.countyGeoids.includes(county))
              ) {
                return { officeSlug: office.slug, seatLabel: placed.seatLabel };
              }
            }
          }
        }
      } else if (
        state !== 'NC' &&
        state !== 'WA' &&
        state !== 'LA' &&
        state !== 'VA' &&
        source.id !== 'ky-sbe-results' &&
        source.id !== 'ky-wkyt-results'
      ) {
        return null;
      }
      // A contest the inventory does not place goes to the state's results contest map when the
      // state has one. County-scoped sources fall back through `resolveCountyScopedStateMap` with
      // hard reporting-county containment (never statewide, federal, multi-county, or cross-county
      // offices); Wisconsin's statewide export stays excluded because its slices carry party
      // placeholders rather than candidate names; Kentucky's county recaps stay off `state:KY`.
      if (CONTEST_MAP_EXCLUDED_SOURCES.has(source.id)) {
        return null;
      }
      if (isCountyScopedSource(source)) {
        if (inventory === null) return null;
        return resolveCountyScopedStateMap(state, tally, electionDate, sourceUrl, parse, inventory);
      }
      const mapWithSeat = CONTEST_MAPS_WITH_SEAT[state];
      if (mapWithSeat !== undefined) {
        const mappedWithSeat = resolveWithSeatHeadingVariants(
          state,
          tally,
          electionDate,
          sourceUrl,
          parse,
          mapWithSeat,
        );
        if (mappedWithSeat === null) return null;
        return mappedWithSeat;
      }
      const map = CONTEST_MAPS[state];
      if (map === undefined) return null;
      const mapped = resolveWithHeadingVariants(state, tally, electionDate, sourceUrl, parse, map);
      if (mapped === null) return null;
      if (
        (source.id === 'ky-sbe-results' &&
          (tally.jurisdictionText !== null || /recap/iu.test(sourceUrl))) ||
        source.id === 'ky-wkyt-results'
      ) {
        const office = parse.offices.find((o) => o.slug === mapped);
        if (office?.jurisdictionKey === 'state:KY') return null;
      }
      return { officeSlug: mapped, seatLabel: null };
    }
    default:
      return assertNever(resolver);
  }
}

/**
 * Resolves Montana judicial retention tallies from `mt-county-results`:
 * - Aggregated districtwide District Court Judge retention tallies (`jurisdictionText === null`,
 *   produced only after every county of the judicial district has been summed) map to their
 *   `state:MT` trial-judge seat.
 * - Single-county Justice of the Peace retention tallies map strictly within the reporting county
 *   (or consolidated city-county Butte-Silver Bow / Anaconda-Deer Lodge).
 */
function resolveMtCountyRetentionContest(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
): ResolvedResultContest | null {
  if (
    parse.state !== 'MT' ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    electionDate > parse.today ||
    (tally.retentionCandidate?.trim() ?? '') === ''
  ) {
    return null;
  }
  if (tally.jurisdictionText === null) {
    const officeSlug = resolveMt(contestRow('MT', tally, electionDate, sourceUrl), parse);
    if (officeSlug === null) return null;
    const office = parse.offices.find((o) => o.slug === officeSlug && !o.placeholder);
    if (
      office === undefined ||
      office.jurisdictionKey !== 'state:MT' ||
      office.officeTypeId !== 'trial-judge'
    ) {
      return null;
    }
    const retentionElection = parse.elections.find(
      (election) =>
        election.officeSlug === officeSlug &&
        election.date === electionDate &&
        election.kind === 'retention' &&
        election.party === null,
    );
    return {
      officeSlug,
      kind: 'retention',
      party: null,
      electionKey: retentionElection?.key ?? null,
    };
  }
  const foldedCounty = foldUnitName(tally.jurisdictionText, COUNTY_STRIP_WORDS);
  if (foldedCounty === '') return null;
  const countyMatches = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'county' && foldUnitName(unit.name, COUNTY_STRIP_WORDS) === foldedCounty,
  );
  const countyUnit = countyMatches.length === 1 ? countyMatches[0] : undefined;
  const bsbUnit =
    foldedCounty === 'silver bow'
      ? parse.jurisdictions.find((unit) => foldUnitName(unit.name, []) === 'butte silver bow')
      : undefined;
  const adlUnit =
    foldedCounty === 'deer lodge'
      ? parse.jurisdictions.find(
          (unit) => foldUnitName(unit.name, COUNTY_STRIP_WORDS) === 'anaconda deer lodge',
        )
      : undefined;
  const matchedUnit = countyUnit ?? bsbUnit ?? adlUnit;
  if (matchedUnit === undefined) return null;
  const officeSlug = resolveMt(contestRow('MT', tally, electionDate, sourceUrl), parse);
  if (officeSlug === null) return null;
  const office = parse.offices.find((o) => o.slug === officeSlug && !o.placeholder);
  if (
    office === undefined ||
    office.jurisdictionKey !== matchedUnit.key ||
    office.officeTypeId !== 'trial-judge'
  ) {
    return null;
  }
  const retentionElection = parse.elections.find(
    (election) =>
      election.officeSlug === officeSlug &&
      election.date === electionDate &&
      election.kind === 'retention' &&
      election.party === null,
  );
  return {
    officeSlug,
    kind: 'retention',
    party: null,
    electionKey: retentionElection?.key ?? null,
  };
}

/**
 * Resolves single-county Montana `CTYALL` results through the MT contest map while enforcing
 * strict county containment (never placing statewide, legislative, or multi-county district court
 * contests from a single county's partial returns).
 */
function resolveMtCountyContest(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
  inventory: InventoryResolveContext | null,
): ResolvedResultContest | null {
  if (
    parse.state !== 'MT' ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    electionDate > parse.today ||
    tally.jurisdictionText === null
  ) {
    return null;
  }
  const foldedCounty = foldUnitName(tally.jurisdictionText, COUNTY_STRIP_WORDS);
  if (foldedCounty === '') return null;
  const countyMatches = parse.jurisdictions.filter(
    (unit) =>
      unit.kind === 'county' && foldUnitName(unit.name, COUNTY_STRIP_WORDS) === foldedCounty,
  );
  const countyUnit = countyMatches.length === 1 ? countyMatches[0] : undefined;
  const bsbUnit =
    foldedCounty === 'silver bow'
      ? parse.jurisdictions.find((unit) => foldUnitName(unit.name, []) === 'butte-silver bow')
      : undefined;
  const adlUnit =
    foldedCounty === 'deer lodge'
      ? parse.jurisdictions.find((unit) => foldUnitName(unit.name, []) === 'anaconda-deer lodge')
      : undefined;
  if (countyUnit === undefined && bsbUnit === undefined && adlUnit === undefined) {
    return null;
  }
  const officeSlug = resolveMt(contestRow('MT', tally, electionDate, sourceUrl), parse);
  if (officeSlug === null) return null;
  const office = parse.offices.find((o) => o.slug === officeSlug && !o.placeholder);
  if (office === undefined || office.jurisdictionKey === 'state:MT') {
    return null;
  }
  const directMatch =
    (countyUnit !== undefined && office.jurisdictionKey === countyUnit.key) ||
    (bsbUnit !== undefined && office.jurisdictionKey === bsbUnit.key) ||
    (adlUnit !== undefined && office.jurisdictionKey === adlUnit.key);
  if (!directMatch) {
    if (inventory === null) return null;
    const countyFips = siteCountyFips(tally.jurisdictionText, inventory.units);
    if (countyFips === null) return null;
    const unit = inventory.units.find((u) => u.key === office.jurisdictionKey && u.active);
    if (
      unit === undefined ||
      unit.countyGeoids.length !== 1 ||
      unit.countyGeoids[0] !== countyFips
    ) {
      return null;
    }
  }
  const party = contestPartyOf('MT', tally.partyText);
  const elections = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  if (
    party === null &&
    !isPrimaryElectionLabel(tally.electionLabel) &&
    isShortTermContestTitle(tally.contestName, electionDate)
  ) {
    const special = elections.find((e) => e.kind === 'special' && e.party === null);
    return {
      officeSlug,
      kind: 'special',
      party: null,
      electionKey: special?.key ?? null,
      seatKey: 'short-term',
    };
  }
  const [only] = elections;
  const chosen =
    elections.length === 1 ? only : elections.find((election) => election.party === party);
  if (chosen !== undefined) {
    return { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key };
  }
  const kind = kindFromSource('MT', tally, electionDate, parse, source.id);
  if (kind === null) return null;
  const partyKind = kind === 'primary' || kind === 'primary_runoff';
  return {
    officeSlug,
    kind,
    party: partyKind ? party : null,
    electionKey: null,
  };
}

/**
 * Resolves single-county Missouri results (`mo-county-results`, `county-archive-official`)
 * through the MO contest map while enforcing strict county containment: never places federal,
 * statewide, state legislative, or multi-county circuit judge offices from one county's returns.
 */
function resolveMoCountyContest(
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source: ResultContestSource,
): ResolvedResultContest | null {
  if (
    parse.state !== 'MO' ||
    source.severalPerDate !== true ||
    source.resolver !== 'inventory' ||
    electionDate > parse.today ||
    tally.jurisdictionText === null
  ) {
    return null;
  }
  const rawJurisdiction = tally.jurisdictionText.trim();
  const isStLouisCity =
    /^(?:city\s+of\s+)?st\.?\s*louis\s+city(?:\s+board\s+of\s+election\s+commissioners)?$/iu.test(
      rawJurisdiction,
    ) || /^city\s+of\s+st\.?\s*louis$/iu.test(rawJurisdiction);

  let reportingUnit: ParseContext['jurisdictions'][number] | undefined;
  if (isStLouisCity) {
    reportingUnit = parse.jurisdictions.find(
      (unit) => unit.kind === 'city' && /^st\.?\s*louis(?:\s+city)?$/iu.test(unit.name.trim()),
    );
  } else {
    const foldedCounty = foldUnitName(rawJurisdiction, COUNTY_STRIP_WORDS);
    if (foldedCounty === '') return null;
    const matches = parse.jurisdictions.filter(
      (unit) =>
        unit.kind === 'county' && foldUnitName(unit.name, COUNTY_STRIP_WORDS) === foldedCounty,
    );
    reportingUnit = matches.length === 1 ? matches[0] : undefined;
  }
  if (reportingUnit === undefined) return null;

  const officeSlug = resolveWithHeadingVariants(
    'MO',
    { ...tally, jurisdictionText: reportingUnit.name },
    electionDate,
    sourceUrl,
    parse,
    resolveMo,
  );
  if (officeSlug === null) return null;
  const office = parse.offices.find((o) => o.slug === officeSlug && !o.placeholder);
  if (office === undefined) return null;

  const isCountyContained =
    office.jurisdictionKey === reportingUnit.key ||
    (office.officeTypeId === 'trial-judge' && office.districtKey === reportingUnit.key);
  if (!isCountyContained) return null;

  const party = contestPartyOf('MO', tally.partyText);
  const elections = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  if (isShortTermContestTitle(tally.contestName, electionDate)) {
    const special = elections.find((e) => e.kind === 'special' && e.party === null);
    return {
      officeSlug,
      kind: 'special',
      party: null,
      electionKey: special?.key ?? null,
      seatKey: 'short-term',
    };
  }
  const [only] = elections;
  const chosen =
    elections.length === 1 ? only : elections.find((election) => election.party === party);
  if (chosen !== undefined) {
    return { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key };
  }
  const kind = kindFromSource('MO', tally, electionDate, parse, source.id);
  if (kind === null) return null;
  const partyKind = kind === 'primary' || kind === 'primary_runoff';
  return {
    officeSlug,
    kind,
    party: partyKind ? party : null,
    electionKey: null,
  };
}

/**
 * Resolves a tally into all target offices it fills (one for ordinary contests, or up to three for
 * combined California county office titles like `Auditor-Controller-Treasurer-Tax Collector`).
 */
export function resolveResultContests(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source?: ResultContestSource,
  inventory: InventoryResolveContext | null = null,
): readonly ResolvedResultContest[] {
  if (
    state === 'CA' &&
    source !== undefined &&
    CA_COUNTY_SOURCE_IDS.has(source.id) &&
    source.severalPerDate === true &&
    inventory !== null &&
    tally.candidates.some((candidate) => !candidate.writeIn)
  ) {
    if (isCaCountyRejected(tally, electionDate, inventory)) {
      return [];
    }
    const caContests = resolveCaCountyContests(tally, electionDate, parse, source, inventory);
    if (caContests.length > 0) {
      const reportingCounty = siteCountyFips(tally.jurisdictionText, inventory.units);
      const filtered =
        reportingCounty === null
          ? caContests
          : caContests.filter((r) =>
              officeInCounty(r.officeSlug, reportingCounty, parse, inventory.units),
            );
      if (filtered.length > 0) return filtered;
    }
  }
  const single = resolveResultContestUnchecked(
    state,
    tally,
    electionDate,
    sourceUrl,
    parse,
    source,
    inventory,
  );
  const raw = single === null ? [] : [single];
  if (source !== undefined && isCountyScopedSource(source) && inventory !== null) {
    const reportingCounty = siteCountyFips(tally.jurisdictionText, inventory.units);
    if (reportingCounty !== null) {
      return raw.filter((r) =>
        officeInCounty(r.officeSlug, reportingCounty, parse, inventory.units),
      );
    }
  }
  return raw;
}

/**
 * The office, kind, party and election key of a tally; null when the source's resolver places it
 * on no office or on a placeholder. `source` picks the resolver (absent: the state's filing contest
 * map); an `inventory` source needs `inventory`, and places nothing without it.
 */
export function resolveResultContest(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source?: ResultContestSource,
  inventory: InventoryResolveContext | null = null,
): ResolvedResultContest | null {
  return (
    resolveResultContests(state, tally, electionDate, sourceUrl, parse, source, inventory)[0] ??
    null
  );
}

function resolveResultContestUnchecked(
  state: ResultsState,
  tally: ContestTally,
  electionDate: string,
  sourceUrl: string,
  parse: ParseContext,
  source?: ResultContestSource,
  inventory: InventoryResolveContext | null = null,
): ResolvedResultContest | null {
  const allowsNeNoBallotCandidate =
    state === 'NE' &&
    (source?.id === 'ne-county-results' || source?.id === 'ne-sos-results') &&
    (tally.noBallotCandidate === true ||
      tally.writeInTotal > 0 ||
      tally.candidates.some((candidate) => candidate.writeIn && candidate.votes > 0));
  if (
    !allowsNeNoBallotCandidate &&
    !tally.candidates.some((candidate) => !candidate.writeIn || candidate.isWinner === true)
  ) {
    return null;
  }
  if (source?.id === 'mt-county-results' && state === 'MT') {
    if ((tally.retentionCandidate?.trim() ?? '') !== '') {
      return resolveMtCountyRetentionContest(tally, electionDate, sourceUrl, parse, source);
    }
    return resolveMtCountyContest(tally, electionDate, sourceUrl, parse, source, inventory);
  }
  if (
    state === 'MO' &&
    (source?.id === 'mo-county-results' || source?.id === 'county-archive-official')
  ) {
    return resolveMoCountyContest(tally, electionDate, sourceUrl, parse, source);
  }
  if (source && (state === 'CO' || state === 'CT' || state === 'RI')) {
    const primary = districtPrimary(state, tally, electionDate, sourceUrl, parse, source);
    if (primary !== undefined) return primary;
  }
  if (source?.id === 'va-results' && state === 'VA') {
    const result = resolveVaGeneral(tally, electionDate, parse, source);
    if (result !== undefined) return result;
  }
  if (
    (source?.id === 'nd-results' || source?.id === 'nd-enr-results') &&
    tally.contestName === 'Mayor'
  ) {
    return state === 'ND' &&
      source.severalPerDate !== true &&
      (source.resolver ?? 'filing_map') === 'filing_map'
      ? resolveNdMayor(tally, electionDate, parse, source.id)
      : null;
  }
  if (source?.id === 'ny-nyc-boe-results') {
    return state === 'NY' && source.severalPerDate === true && source.resolver === 'inventory'
      ? resolveNycRecap(tally, electionDate, sourceUrl, parse)
      : null;
  }
  const county = resolveEnhancedCounty(
    state,
    tally,
    electionDate,
    sourceUrl,
    parse,
    source,
    inventory,
  );
  if (county !== undefined) return county;
  const southern = resolveSouthernContest(state, tally, electionDate, parse, source, inventory);
  if (southern !== undefined) return southern;
  const legislative = resolveLegislativeContest(state, tally, electionDate, parse, source);
  if (legislative !== undefined) return legislative;
  if (
    source?.id === 'ct-sots-results' ||
    source?.id === 'ct-ctems-results' ||
    source?.id === 'ri-boe-results'
  ) {
    const expected = source.id === 'ri-boe-results' ? 'RI' : 'CT';
    if (state !== expected || parse.state !== state || source.severalPerDate === true) return null;
    const resolved =
      expected === 'CT'
        ? resolveCtGeneral(tally, electionDate, parse)
        : resolveRiGeneral(tally, electionDate, parse);
    if (resolved) return resolved;
  }
  const resolvedOffice = officeOf(state, tally, electionDate, sourceUrl, parse, source, inventory);
  const officeSlug = resolvedOffice?.officeSlug ?? null;
  const seatLabel = resolvedOffice?.seatLabel ?? null;
  if (
    officeSlug === null &&
    state === 'NC' &&
    source?.id === 'nc-enrs' &&
    source.severalPerDate !== true
  ) {
    return resolveNcBoardPrimary(tally, contestRow(state, tally, electionDate, sourceUrl), parse);
  }
  if (
    officeSlug === null &&
    state === 'PA' &&
    source?.id === 'clarity-enr' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolvePaTownship(tally, electionDate, sourceUrl, parse, inventory);
  if (
    officeSlug === null &&
    state === 'CA' &&
    source !== undefined &&
    CA_COUNTY_SOURCE_IDS.has(source.id) &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveCaCountyContests(tally, electionDate, parse, source, inventory)[0] ?? null;
  if (
    officeSlug === null &&
    state === 'OR' &&
    source?.id === 'or-county-results' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveOrCounty(tally, electionDate, sourceUrl, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'AK' &&
    source?.id === 'ak-county-results' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveAkCounty(tally, electionDate, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'NE' &&
    source?.id === 'ne-county-results' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveNeCounty(tally, electionDate, sourceUrl, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'OH' &&
    source?.id === 'oh-county-results' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveOhCounty(tally, electionDate, sourceUrl, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'WY' &&
    source?.id === 'wy-county-results' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveWyCounty(tally, electionDate, parse, source, inventory);
  if (
    officeSlug === null &&
    state === 'OH' &&
    source?.id === 'oh-county-canvass' &&
    source.severalPerDate === true &&
    inventory
  )
    return resolveOhCountyCanvass(tally, electionDate, sourceUrl, parse, source, inventory);
  // A placeholder office stands for a body whose seats are not known yet: no result is placed on it.
  if (officeSlug === null || parse.offices.some((o) => o.slug === officeSlug && o.placeholder)) {
    return null;
  }
  const party = contestPartyOf(state, tally.partyText);
  const shortOrVacancy = isShortOrVacancyContestTitle(tally.contestName, electionDate);
  const elections = parse.elections.filter(
    (election) => election.officeSlug === officeSlug && election.date === electionDate,
  );
  if (source?.id === 'mi-sos-results') {
    const year = Number(electionDate.slice(0, 4));
    if (
      party !== null ||
      !/^20\d{2}-11-\d{2}$/u.test(electionDate) ||
      year % 2 !== 0 ||
      electionDate !== novemberElectionDay(year)
    )
      return null;
    // An unexpired seat on the same ballot needs independent special-election evidence.
    const partial = /\b(?:unexpired|partial) term\b/iu.test(tally.contestName);
    const kind = partial ? 'special' : 'general';
    const compatible = elections.filter((e) => e.kind === kind && e.party === null);
    if ((partial || elections.length > 0) && compatible.length !== 1) return null;
    return withSeatKey(
      { officeSlug, kind, party: null, electionKey: compatible[0]?.key ?? null },
      combineSeatKey(seatLabel, partial),
    );
  }
  if (source?.id === 'ok-sos-results') {
    const month = electionDate.slice(5, 7);
    const year = Number(electionDate.slice(0, 4));
    // Oklahoma holds statewide general elections on even-year November election day and local
    // municipal/school/special elections on statutory dates in February, April, June, and August
    // (26 O.S. §§ 3-101, 13A-103; 11 O.S. § 16-103).
    const isEvenNovemberGeneral =
      year % 2 === 0 && month === '11' && electionDate === novemberElectionDay(year);
    const isOkLocalMonth =
      /^20\d{2}-\d{2}-\d{2}$/u.test(electionDate) &&
      (month === '02' || month === '04' || month === '06' || month === '08');
    if (party !== null || (!isEvenNovemberGeneral && !isOkLocalMonth)) return null;
    // An unexpired seat on the same ballot needs independent special-election evidence.
    const partial = /\b(?:unexpired|partial) term\b/iu.test(tally.contestName);
    const kind = partial ? 'special' : 'general';
    const compatible = elections.filter((e) => e.kind === kind && e.party === null);
    if ((partial || elections.length > 0) && compatible.length !== 1) return null;
    return { officeSlug, kind, party: null, electionKey: compatible[0]?.key ?? null };
  }
  // Maryland publishes the general election and each primary ballot as separate
  // exports. Older returns predate the calendar window. The ballot still identifies
  // the contest kind, but must never inherit a different party's election key.
  if (state === 'MD' && source !== undefined) {
    const ballot = MARYLAND_BALLOTS.get(source.id);
    if (ballot !== undefined) {
      if (party !== ballot.party) return null;
      const compatible = elections.filter(
        (e) => e.kind === ballot.kind && e.party === ballot.party,
      );
      if (elections.length > 0 && compatible.length !== 1) return null;
      return withSeatKey(
        { officeSlug, ...ballot, electionKey: compatible[0]?.key ?? null },
        combineSeatKey(seatLabel, shortOrVacancy),
      );
    }
  }
  // Kentucky county recap sheets may list both a regular contest and an unexpired-term contest
  // for the same school board or county office on the same November ballot. Keep unexpired terms
  // as `special` so they never collide with the regular general key or inherit a full term.
  if (state === 'KY' && source?.id === 'ky-sbe-results' && shortOrVacancy) {
    const specialElection = elections.find((e) => e.kind === 'special' && e.party === null);
    return withSeatKey(
      {
        officeSlug,
        kind: 'special',
        party: null,
        electionKey: specialElection?.key ?? null,
      },
      combineSeatKey(seatLabel, shortOrVacancy),
    );
  }
  const isMnSpecialPrimary =
    state === 'MN' &&
    ((tally.electionLabel !== null && /\bspecial\s+primary\b/iu.test(tally.electionLabel)) ||
      /\bspecial\s+primary\b/iu.test(tally.contestName));
  const isGaSpecialContest =
    state === 'GA' &&
    (/^(?:special\b)/iu.test(tally.contestName.trim()) ||
      /\((?:s|se)\)\s*$/iu.test(tally.contestName.trim()));
  // North Dakota nonpartisan county, judicial, statewide, and Garrison Diversion contests in June
  // are primary nominations even when the contest fills an unexpired term in November.
  const isNdPrimaryContest = state === 'ND' && tally.electionLabel === 'Primary';
  const effectiveShortOrVacancy =
    (shortOrVacancy || isShortTermContestTitle(tally.contestName, electionDate)) &&
    !isPrimaryElectionLabel(tally.electionLabel) &&
    !isMnSpecialPrimary &&
    !isNdPrimaryContest;
  // Check the calendar BEFORE an unexpired/vacancy contest title flips a contest to `special`,
  // so primaries for unexpired terms keep their primary kind and party.
  const [only] = elections;
  const chosen =
    elections.length === 1 ? only : elections.find((election) => election.party === party);
  if (chosen !== undefined) {
    if (chosen.kind === 'primary' || chosen.kind === 'primary_runoff') {
      return withSeatKey(
        { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key },
        combineSeatKey(seatLabel, shortOrVacancy),
      );
    }
    if ((effectiveShortOrVacancy || isGaSpecialContest) && chosen.kind === 'general') {
      const special = elections.find((election) => election.kind === 'special');
      return withSeatKey(
        { officeSlug, kind: 'special', party: null, electionKey: special?.key ?? null },
        combineSeatKey(seatLabel, effectiveShortOrVacancy),
      );
    }
    return withSeatKey(
      { officeSlug, kind: chosen.kind, party: chosen.party, electionKey: chosen.key },
      seatLabel,
    );
  }
  // Keep a vacancy/unexpired/short-term contest distinct from the regular general on the same
  // ballot date so neither collides on the general result key or inherits a full-term election key.
  if (
    (effectiveShortOrVacancy || isGaSpecialContest) &&
    party === null &&
    !isMnSpecialPrimary &&
    !isNdPrimaryContest
  ) {
    const specialElections = elections.filter(
      (election) => election.kind === 'special' && election.party === null,
    );
    const chosenSpecial = specialElections.length === 1 ? specialElections[0] : undefined;
    return withSeatKey(
      {
        officeSlug,
        kind: 'special',
        party: null,
        electionKey: chosenSpecial?.key ?? null,
      },
      combineSeatKey(seatLabel, effectiveShortOrVacancy),
    );
  }
  // A date outside the expand window, or a special election: the source says what it was.
  const wvLocalOffice = parse.offices.find((o) => o.slug === officeSlug);
  if (
    state === 'WV' &&
    party === null &&
    wvLocalOffice !== undefined &&
    /-05-/u.test(electionDate) &&
    !/^(?:DEM|REP|MTN|LBN|LIB)\s+/iu.test(tally.contestName) &&
    (wvLocalOffice.officeTypeId === 'city-council' ||
      wvLocalOffice.officeTypeId === 'mayor' ||
      wvLocalOffice.officeTypeId === 'city-officer' ||
      wvLocalOffice.officeTypeId === 'school-board' ||
      wvLocalOffice.officeTypeId === 'soil-water-conservation-board')
  ) {
    return { officeSlug, kind: 'general', party: null, electionKey: null };
  }
  const kind = kindFromSource(state, tally, electionDate, parse, source?.id);
  if (kind === null) {
    return null;
  }
  const partyKind = kind === 'primary' || kind === 'primary_runoff';
  return withSeatKey(
    {
      officeSlug,
      kind,
      party: partyKind && state !== 'WA' ? party : null,
      electionKey: null,
    },
    combineSeatKey(seatLabel, shortOrVacancy && !isNdPrimaryContest),
  );
}
