// Bridges the cross-state unopposed & cancelled-election winner engine
// (`pipeline/sources/state-local-rosters/unopposed-winners.ts`) into stage 10a's
// officeholder derivation pipeline.
//
// Collects unopposed winners across all three statutory evidence paths (explicit status flags,
// post-deadline set subtraction, and official cancellation notices), matches each winner
// deterministically to a unique non-placeholder office without guessing, and converts verified
// winners into certified general `BResult` rows with full statutory provenance so `deriveHolders`
// enforces cited term-start dates, the 100-day unknown-start hold, seat caps, sourced-holder
// protection, and certified-ballot precedence. Pure.
import { novemberElectionDay } from '@citizenrun/rules';
import {
  BJurisdictionSchema,
  BOfficeSchema,
  BResultSchema,
  PartySchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  text,
} from '@citizenrun/shared';
import type {
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
  BResult,
  ElectionKind,
} from '@citizenrun/shared';
import { z } from 'zod';
import {
  OK_COUNTY_OFFICE_TYPES,
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  OK_FILINGS_STATE,
} from '../../filings/adapters/ok-filings/adapter.ts';
import type { OkUnopposedOfficial } from '../../filings/adapters/ok-filings/adapter.ts';
import { newestArchivedSnapshot } from '../../filings/raw-snapshot.ts';
import { loadUnopposedRules } from '../../lib/data-files.ts';
import type { UnopposedRuleRow } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  okDistrictCountyKey,
  verifyOkSoleFilersWithBoardRoster,
} from '../../sources/state-local-rosters/ok-school-boards.ts';
import type {
  OkConfirmedUnexpiredReplacement,
  OkDistrictBoardRoster,
  OkHeldSoleFiler,
} from '../../sources/state-local-rosters/ok-school-boards.ts';
import {
  containsPii,
  deriveUnopposedBySetSubtraction,
  normalizeContestKey,
  officeLevelFromTypeId,
  parseCancellationNotice,
  parseExplicitUnopposedReport,
  resolveUnopposedRule,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import type {
  CancellationNoticeFormat,
  CancellationNoticeOptions,
  ExplicitReportOptions,
  ExplicitUnopposedFormat,
  RejectedContest,
  SetSubtractionInput,
  UnopposedWinnerRecord,
  VacancySignal,
} from '../../sources/state-local-rosters/unopposed-winners.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadStageRows } from '../shared/stage-io.ts';
import { buildNoVoteProof } from './unopposed-no-vote.ts';
import type { UnifiedWinnerInput } from './winner-writer.ts';

export type UnopposedEvidenceInput =
  | {
      readonly kind: 'explicit_report';
      readonly format: ExplicitUnopposedFormat;
      readonly raw: string;
      readonly options: ExplicitReportOptions;
      readonly dataset?: string;
    }
  | {
      readonly kind: 'set_subtraction';
      readonly input: SetSubtractionInput;
      readonly dataset?: string;
    }
  | {
      readonly kind: 'cancellation_notice';
      readonly format: CancellationNoticeFormat;
      readonly rawText: string;
      readonly options: CancellationNoticeOptions;
      readonly dataset?: string;
    };

export type TaggedUnopposedWinner = {
  readonly winner: UnopposedWinnerRecord;
  readonly dataset: string;
};

export type CollectedUnopposedEvidence = {
  readonly winners: readonly TaggedUnopposedWinner[];
  readonly vacancies: readonly VacancySignal[];
  readonly rejected: readonly RejectedContest[];
  readonly strippedPiiCount: number;
};

export type UnopposedOfficeWinner = {
  readonly officeSlug: string;
  readonly winner: UnopposedWinnerRecord;
  readonly dataset?: string;
};

export type UnopposedResultProvenance = {
  readonly quote: string;
  readonly statutoryBasis: string | null;
  readonly dataset: string;
  readonly path: UnopposedWinnerRecord['path'];
  readonly sourceFormat: UnopposedWinnerRecord['sourceFormat'];
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;
const ISO_TS_NO_MS_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})Z$/u;

function normalizeCheckedAt(raw: string): string {
  const m = ISO_TS_NO_MS_RE.exec(raw.trim());
  if (m?.[1] !== undefined) return `${m[1]}.000Z`;
  return raw.trim();
}

function defaultDatasetFor(source: UnopposedEvidenceInput): string {
  if (source.dataset !== undefined && source.dataset.trim() !== '') {
    return source.dataset.trim();
  }
  switch (source.kind) {
    case 'explicit_report':
      return `unopposed-${source.format}`;
    case 'set_subtraction':
      return `unopposed-set-subtraction-${source.input.state.toLowerCase()}`;
    case 'cancellation_notice':
      return `unopposed-${source.format}`;
  }
}

/**
 * Runs all three statutory paths of `unopposed-winners.ts` over the supplied unopposed evidence
 * inputs and returns the merged winners, explicit vacancy signals, rejections, and PII-strip count.
 */
export function collectUnopposedEvidence(
  sources: readonly UnopposedEvidenceInput[],
): CollectedUnopposedEvidence {
  const winners: TaggedUnopposedWinner[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  let strippedPiiCount = 0;

  for (const source of sources) {
    const dataset = defaultDatasetFor(source);
    const parsed =
      source.kind === 'explicit_report'
        ? parseExplicitUnopposedReport(source.format, source.raw, source.options)
        : source.kind === 'set_subtraction'
          ? deriveUnopposedBySetSubtraction(source.input)
          : parseCancellationNotice(source.format, source.rawText, source.options);

    for (const winner of parsed.winners) {
      winners.push({ winner, dataset });
    }
    vacancies.push(...parsed.vacancies);
    rejected.push(...parsed.rejected);
    strippedPiiCount += parsed.strippedPiiCount;
  }

  return { winners, vacancies, rejected, strippedPiiCount };
}

function normalizePlaceName(raw: string): string {
  return normalizeContestKey(raw)
    .replace(
      /\b(?:city\s+and\s+county\s+of|city\s+of|town\s+of|village\s+of|county\s+of|parish\s+of)\b/gu,
      ' ',
    )
    .replace(/(?:\s+(?:city|town|village|borough|county|parish|municipality|township))+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeCountyKey(raw: string | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  return normalizeContestKey(raw)
    .replace(/\b(?:county|parish|borough)\b/gu, ' ')
    .replace(/\ble\s+flore\b/gu, 'leflore')
    .replace(/\s+/gu, ' ')
    .trim();
}

function normalizeDistrictUnitName(raw: string, dropTrailingNumber: boolean): string {
  let s = normalizeContestKey(raw)
    .replace(/\bdomestic\s+water\s+improvement\s+districts?\b/gu, 'water')
    .replace(/\bwater\s+conservation\s+project\s+districts?\b/gu, 'water conservation')
    .replace(/\bwater\s+conservation\s+districts?\b/gu, 'water conservation')
    .replace(/\bunion\s+high\s+school\s+districts?\b/gu, 'union high')
    .replace(/\belementary\s+school\s+districts?\b/gu, 'elementary')
    .replace(/\bunified\s+school\s+districts?\b/gu, 'unified')
    .replace(/\bhigh\s+school\s+districts?\b/gu, 'high')
    .replace(/\bcommunity\s+college\s+districts?\b/gu, 'community college')
    .replace(/\bfire\s+and\s+medical\s+(?:authority|district)\b/gu, 'fire')
    .replace(/\bfire\s+medical\s+(?:authority|district)\b/gu, 'fire')
    .replace(/\bfire\s+districts?\b/gu, 'fire')
    .replace(/\bsanitary\s+districts?\b/gu, 'sanitary')
    .replace(/\bschool\s+districts?\b/gu, '')
    .replace(/\bschools?\b/gu, '')
    .replace(/\bdistricts?\b/gu, '')
    .replace(/\bcap\b$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (dropTrailingNumber) {
    s = s.replace(/\s+(?:no\s*)?\d+$/u, '').trim();
  }
  return s;
}

function unitHasTrailingNumber(raw: string): boolean {
  return /(?:^|\s)#?\d+$/u.test(normalizeContestKey(raw));
}

function districtCategoryMatchesOfficeType(
  category: string | null | undefined,
  officeTypeId: string,
): boolean {
  if (category === null || category === undefined || category.trim() === '') return true;
  const cat = category.trim().toLowerCase();
  const type = officeTypeId.trim().toLowerCase();
  switch (cat) {
    case 'school':
      return type === 'school-board' || type.includes('school') || type.includes('college');
    case 'fire':
      return type === 'fire-district-board' || type.includes('fire');
    case 'water':
    case 'canal_project':
      return (
        type === 'water-district-board' ||
        type.includes('water') ||
        type.includes('irrigation') ||
        type.includes('conservation')
      );
    case 'sanitary':
      return (
        type === 'sanitary-district-board' || type.includes('sanitary') || type.includes('sewer')
      );
    default:
      return true;
  }
}

export type JurisdictionMatchInfo = {
  readonly name: string;
  readonly county?: string | null;
  readonly kind?: string | null;
};

/**
 * Builds a jurisdiction match map (`jurisdiction_key -> { name, county, kind }`) from stage 1
 * jurisdictions and optional stage 2/4 `OfficeRefRow` county GEOIDs so unit matching always
 * scopes strictly by county.
 */
export function buildJurisdictionMatchMap(
  jurisdictions: readonly BJurisdiction[],
  officeRefs?: readonly OfficeRefRow[],
): ReadonlyMap<string, JurisdictionMatchInfo> {
  const byKey = new Map<string, BJurisdiction>();
  const countyByFips = new Map<string, string>();
  for (const j of jurisdictions) {
    byKey.set(j.source_key, j);
    if (j.kind === 'county') {
      const fipsMatch = /:(\d{5})$/u.exec(j.source_key);
      if (fipsMatch?.[1] !== undefined) {
        countyByFips.set(fipsMatch[1], j.name);
      }
    }
  }
  const countyGeoidByJur = new Map<string, string>();
  for (const ref of officeRefs ?? []) {
    if (ref.county_geoid !== null && !countyGeoidByJur.has(ref.jurisdiction_key)) {
      countyGeoidByJur.set(ref.jurisdiction_key, ref.county_geoid);
    }
  }

  const out = new Map<string, JurisdictionMatchInfo>();
  for (const j of jurisdictions) {
    let county: string | null = null;
    if (j.kind === 'county') {
      county = j.name;
    } else if (j.parent_key !== null) {
      const parent = byKey.get(j.parent_key);
      if (parent?.kind === 'county') {
        county = parent.name;
      }
    }
    if (county === null) {
      const geoid = countyGeoidByJur.get(j.source_key);
      if (geoid !== undefined) {
        county = countyByFips.get(geoid) ?? null;
      }
    }
    out.set(j.source_key, { name: j.name, county, kind: j.kind });
  }
  return out;
}

function normalizeSeatToken(raw: string): string {
  return normalizeContestKey(raw)
    .replace(
      /\b(?:dist|district|ward|seat|division|div|area|trustee\s+area|place|position|pos|zone|group|precinct|no|number)\b/gu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
}

function stripJurisdictionFromTitle(title: string, jurisdiction: string | null): string {
  const normTitle = normalizeContestKey(title);
  if (jurisdiction === null) return normTitle;
  const normJur = normalizePlaceName(jurisdiction);
  if (normJur === '') return normTitle;
  return normTitle
    .replace(new RegExp(`\\b${normJur.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'gu'), ' ')
    .replace(/\b(city|town|village|borough)\s+\1\b/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function officeSeatLess(office: BOffice, info: JurisdictionMatchInfo | undefined): boolean {
  return (
    !/\b(?:ward|district|seat|place|office|position)\b/iu.test(office.title) && info !== undefined
  );
}

function canonicalOfficeRole(raw: string): string {
  return raw
    .replace(/\b(?:ward|district|seat|place|office|position)\s*(?:no\s*)?[a-z0-9]+\b/gu, ' ')
    .replace(/\b(?:city|town)\s+council\s*(?:member|man|woman|person)?\b/gu, 'city council')
    .replace(/\bcouncil\s*(?:member|man|woman|person|or)?\b/gu, 'city council')
    .replace(/\btown\s+board\s+of\s+trustees\b/gu, 'board of trustees')
    .replace(/\b(?:city|town)\s+(city council)\b/gu, '$1')
    .replace(/\s+/gu, ' ')
    .trim();
}

function officeHasSeatQualifier(title: string): boolean {
  return /\b(?:office|seat|position|pos\.?|district|dist\.?|ward|division|div\.?|area|trustee\s+area|place|zone|group|precinct)\s*(?:no\.?\s*|#\s*)?(?:\d+[A-Za-z]?|[IVX]{1,4})\b/iu.test(
    title,
  );
}

function officeMatchesWinner(
  office: BOffice,
  winner: UnopposedWinnerRecord,
  jurisdictionInfo: JurisdictionMatchInfo | undefined,
  allowNumberOptionalUnitMatch: boolean,
  allowBoardLevelSeatFallback = false,
): boolean {
  if (office.placeholder) return false;
  if (office.slug.slice(0, 2).toUpperCase() !== winner.state.toUpperCase()) return false;

  // Hard county guard: when winner carries a county and the office's county is known,
  // they MUST match (never seat a winner in another county).
  const winCounty = normalizeCountyKey(winner.county);
  const offCounty = normalizeCountyKey(jurisdictionInfo?.county);
  if (winCounty !== '' && offCounty !== '' && winCounty !== offCounty) {
    return false;
  }

  // Enforce office-family compatibility when winner carries a district category hint.
  if (!districtCategoryMatchesOfficeType(winner.districtCategory, office.office_type_id)) {
    return false;
  }

  const jurisdictionName = jurisdictionInfo?.name;

  if (winner.seat !== null) {
    const winSeat = normalizeSeatToken(winner.seat);
    const normOfficeTitle = normalizeContestKey(office.title);
    const officeSeat = normalizeSeatToken(office.title);
    if (winSeat !== '' && !normOfficeTitle.includes(normalizeContestKey(winner.seat))) {
      const boardLevelMultiSeat =
        allowBoardLevelSeatFallback && office.seats > 1 && !officeHasSeatQualifier(office.title);
      const wholeCouncil =
        office.office_type_id === 'city-council' && officeSeatLess(office, jurisdictionInfo);
      if (
        !boardLevelMultiSeat &&
        !(wholeCouncil && winner.state === 'OK') &&
        (officeSeat === '' || !officeSeat.includes(winSeat))
      ) {
        return false;
      }
    }
  }

  if (winner.jurisdiction !== null && jurisdictionName !== undefined) {
    const winPlace = normalizePlaceName(winner.jurisdiction);
    const unitPlace = normalizePlaceName(jurisdictionName);
    const exactUnitMatch = winPlace !== '' && unitPlace !== '' && winPlace === unitPlace;
    const districtExactMatch =
      normalizeDistrictUnitName(winner.jurisdiction, false) !== '' &&
      normalizeDistrictUnitName(winner.jurisdiction, false) ===
        normalizeDistrictUnitName(jurisdictionName, false);
    const districtNumberOptionalMatch =
      allowNumberOptionalUnitMatch &&
      unitHasTrailingNumber(winner.jurisdiction) &&
      !unitHasTrailingNumber(jurisdictionName) &&
      normalizeDistrictUnitName(winner.jurisdiction, true) !== '' &&
      normalizeDistrictUnitName(winner.jurisdiction, true) ===
        normalizeDistrictUnitName(jurisdictionName, true);

    if (!exactUnitMatch && !districtExactMatch && !districtNumberOptionalMatch) {
      return false;
    }
    if (
      (districtExactMatch || districtNumberOptionalMatch) &&
      winner.districtCategory !== undefined &&
      winner.districtCategory !== null
    ) {
      return true;
    }
  }

  const normOfficeTitle = normalizeContestKey(office.title);
  const normWinnerTitle = normalizeContestKey(winner.officeTitle);
  if (normOfficeTitle === '' || normWinnerTitle === '') return false;

  if (normOfficeTitle === normWinnerTitle) return true;

  const strippedOffice = stripJurisdictionFromTitle(
    office.title,
    jurisdictionName ?? winner.jurisdiction,
  );
  const strippedWinner = stripJurisdictionFromTitle(
    winner.officeTitle,
    winner.jurisdiction ?? jurisdictionName ?? null,
  );
  if (strippedOffice !== '' && strippedOffice === strippedWinner) return true;

  const canonicalOffice = canonicalOfficeRole(strippedOffice);
  const canonicalWinner = canonicalOfficeRole(strippedWinner);
  if (canonicalOffice !== '' && canonicalOffice === canonicalWinner) return true;

  // Match when the modeled office title carries the jurisdiction prefix/suffix around the winner's office title.
  if (
    winner.jurisdiction !== null &&
    jurisdictionName !== undefined &&
    strippedOffice !== '' &&
    strippedWinner !== '' &&
    (strippedOffice.includes(strippedWinner) || strippedWinner.includes(strippedOffice))
  ) {
    return true;
  }

  return false;
}

/**
 * Deterministically matches collected unopposed winners to unique non-placeholder `BOffice` rows
 * scoped by `(state, county, unit, office_type, seat)`. Refuses cross-county and ambiguous
 * multi-office matches rather than guessing a seat.
 */
export function matchUnopposedWinnersToOffices(input: {
  readonly winners: readonly TaggedUnopposedWinner[];
  readonly offices: readonly BOffice[];
  readonly jurisdictionNames?: ReadonlyMap<string, string>;
  readonly jurisdictions?: ReadonlyMap<string, JurisdictionMatchInfo>;
}): {
  readonly matched: readonly UnopposedOfficeWinner[];
  readonly unmatched: readonly TaggedUnopposedWinner[];
} {
  const matched: UnopposedOfficeWinner[] = [];
  const unmatched: TaggedUnopposedWinner[] = [];

  const infoFor = (jurisdictionKey: string): JurisdictionMatchInfo | undefined => {
    const rich = input.jurisdictions?.get(jurisdictionKey);
    if (rich !== undefined) return rich;
    const name = input.jurisdictionNames?.get(jurisdictionKey);
    return name === undefined ? undefined : { name, county: null };
  };

  for (const item of input.winners) {
    // Tier 1: exact normalized unit + county + office_type match (preserving district numbers).
    let candidates = input.offices.filter((office) =>
      officeMatchesWinner(office, item.winner, infoFor(office.jurisdiction_key), false),
    );
    // When substring matching produces multiple candidates (for example County Clerk vs Court
    // Clerk), narrow to exact stripped-title matches before giving up as ambiguous.
    if (candidates.length > 1) {
      const exactTitle = candidates.filter((office) => {
        const jurName = infoFor(office.jurisdiction_key)?.name;
        const normOff = normalizeContestKey(office.title);
        const normWin = normalizeContestKey(item.winner.officeTitle);
        if (normOff === normWin) return true;
        const strippedOff = stripJurisdictionFromTitle(
          office.title,
          jurName ?? item.winner.jurisdiction,
        );
        const strippedWin = stripJurisdictionFromTitle(
          item.winner.officeTitle,
          item.winner.jurisdiction ?? jurName ?? null,
        );
        return strippedOff !== '' && strippedOff === strippedWin;
      });
      if (exactTitle.length === 1) {
        candidates = exactTitle;
      }
    }
    // Tier 2: county-scoped number-optional match ONLY when tier 1 found 0 candidates and
    // the winner's district carries a trailing number omitted by the unit name.
    if (candidates.length === 0) {
      candidates = input.offices.filter((office) =>
        officeMatchesWinner(office, item.winner, infoFor(office.jurisdiction_key), true, false),
      );
    }
    // Tier 3: when a numbered-seat winner has no dedicated per-seat office modeled, allow a
    // unique multi-seat board office (with no conflicting seat qualifier in its title) in the
    // exact same county, unit, and office family.
    if (candidates.length === 0 && item.winner.seat !== null) {
      candidates = input.offices.filter((office) =>
        officeMatchesWinner(office, item.winner, infoFor(office.jurisdiction_key), false, true),
      );
    }
    if (candidates.length === 1 && candidates[0] !== undefined) {
      matched.push({
        officeSlug: candidates[0].slug,
        winner: item.winner,
        dataset: item.dataset,
      });
    } else {
      unmatched.push(item);
    }
  }

  return { matched, unmatched };
}

function normalizeBundleParty(raw: string | null): string | null {
  if (raw === null) return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === '' || cleaned === 'nonpartisan' || cleaned === 'np' || cleaned === 'none') {
    return null;
  }
  const map: Readonly<Record<string, string>> = {
    d: 'democratic',
    dem: 'democratic',
    democrat: 'democratic',
    democratic: 'democratic',
    r: 'republican',
    rep: 'republican',
    republican: 'republican',
    l: 'libertarian',
    lib: 'libertarian',
    libertarian: 'libertarian',
    g: 'green',
    grn: 'green',
    green: 'green',
    i: 'independent',
    ind: 'independent',
    independent: 'independent',
    npa: 'independent',
    unaffiliated: 'independent',
  };
  const mapped = map[cleaned] ?? cleaned.replace(/[^a-z0-9]+/gu, '_').replace(/^_|_$/gu, '');
  return PartySchema.safeParse(mapped).success ? mapped : null;
}

function inferTurnoutClass(electionDate: string): BResult['turnout_class'] {
  const year = Number(electionDate.slice(0, 4));
  const month = Number(electionDate.slice(5, 7));
  if (month === 11) {
    if (year % 4 === 0) return 'presidential_general';
    if (year % 2 === 0) return 'midterm_general';
    return 'odd_year_general';
  }
  if (month >= 2 && month <= 6) return 'spring_local';
  return 'standalone_local';
}

export type UnopposedResultsConversion = {
  readonly results: readonly BResult[];
  readonly provenanceByResultKey: ReadonlyMap<string, UnopposedResultProvenance>;
  readonly skippedMissingDate: number;
  readonly skippedInvalid: number;
};

/**
 * Converts office-matched unopposed winners into schema-validated certified `BResult` rows
 * keyed deterministically by office, election date, and source format. Rejects any entry
 * lacking an ISO election date, carrying personal contact data, or exceeding contest magnitude.
 */
export function unopposedWinnersToResults(input: {
  readonly entries: readonly UnopposedOfficeWinner[];
  readonly checkedAt: string;
}): UnopposedResultsConversion {
  type Group = {
    readonly officeSlug: string;
    readonly electionDate: string;
    readonly sourceFormat: UnopposedWinnerRecord['sourceFormat'];
    readonly path: UnopposedWinnerRecord['path'];
    readonly sourceUrl: string;
    readonly statutoryBasis: string | null;
    readonly dataset: string;
    readonly magnitude: number;
    readonly winners: UnopposedWinnerRecord[];
  };

  const groups = new Map<string, Group>();
  let skippedMissingDate = 0;
  let skippedInvalid = 0;

  for (const entry of input.entries) {
    const { winner } = entry;
    if (winner.electionDate === null || !ISO_DATE_RE.test(winner.electionDate)) {
      skippedMissingDate += 1;
      continue;
    }
    if (
      winner.holder === null ||
      containsPii(winner.candidateName) ||
      containsPii(winner.quote) ||
      looksPersonal(winner.candidateName) ||
      !SafeUrlSchema.safeParse(winner.sourceUrl).success
    ) {
      skippedInvalid += 1;
      continue;
    }

    const groupKey = `${entry.officeSlug}|${winner.electionDate}|${winner.sourceFormat}|${winner.sourceUrl}`;
    const existing = groups.get(groupKey);
    if (existing !== undefined) {
      if (
        !existing.winners.some(
          (w) => w.candidateName.toLowerCase() === winner.candidateName.toLowerCase(),
        )
      ) {
        existing.winners.push(winner);
      }
      continue;
    }

    groups.set(groupKey, {
      officeSlug: entry.officeSlug,
      electionDate: winner.electionDate,
      sourceFormat: winner.sourceFormat,
      path: winner.path,
      sourceUrl: winner.sourceUrl,
      statutoryBasis: winner.statutoryBasis,
      dataset: entry.dataset ?? `unopposed-${winner.sourceFormat}`,
      magnitude: winner.magnitude,
      winners: [winner],
    });
  }

  const results: BResult[] = [];
  const provenanceByResultKey = new Map<string, UnopposedResultProvenance>();

  for (const group of groups.values()) {
    if (group.winners.length === 0 || group.winners.length > group.magnitude) {
      skippedInvalid += group.winners.length;
      continue;
    }

    const sourceKey = `unopposed:${group.sourceFormat}:${group.officeSlug}|${group.electionDate}|general|`;
    const candidates = group.winners.map((w) => ({
      name: w.candidateName,
      party: normalizeBundleParty(w.party),
      votes: 0,
      winner: true,
    }));

    const noVote = buildNoVoteProof({
      seats: Math.max(group.magnitude, candidates.length),
      law: group.statutoryBasis,
      lawUrl: null,
    });
    const parsed = BResultSchema.safeParse({
      source_key: sourceKey,
      office_key: group.officeSlug,
      election_key: null,
      election_date: group.electionDate,
      kind: 'general',
      party: null,
      turnout_class: inferTurnoutClass(group.electionDate),
      total_votes: null,
      winner_votes: null,
      margin_votes: null,
      contested: false,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates,
      certified: true,
      source_url: group.sourceUrl,
      checked_at: normalizeCheckedAt(input.checkedAt),
      ...(noVote !== null ? { no_vote: noVote } : {}),
    });
    if (!parsed.success) {
      skippedInvalid += group.winners.length;
      continue;
    }

    results.push(parsed.data);
    provenanceByResultKey.set(sourceKey, {
      quote: group.winners
        .map((w) => w.quote)
        .join('; ')
        .slice(0, 1950),
      statutoryBasis: group.statutoryBasis,
      dataset: group.dataset,
      path: group.path,
      sourceFormat: group.sourceFormat,
    });
  }

  return { results, provenanceByResultKey, skippedMissingDate, skippedInvalid };
}

// --- Stage-Persisted Evidence Schema & Production Caller ----------------------------------------

/** Stage-internal NDJSON file holding verified unopposed/cancelled-election winner records. */
export const UNOPPOSED_WINNERS_FILE = 'unopposed_winners';

/** Schema for stage-persisted unopposed winner evidence rows read by Stage 7 and Stage 10a. */
export const UnopposedWinnerEvidenceRowSchema = z.strictObject({
  path: z.enum(['explicit_status_flag', 'set_subtraction', 'cancellation_notice']),
  state: StateCodeSchema,
  county: text(200).nullable().optional(),
  jurisdiction: text(300).nullable(),
  officeTitle: text(300),
  seat: text(200).nullable(),
  electionDate: z.string().regex(ISO_DATE_RE).nullable(),
  candidateName: text(200),
  party: text(80).nullable(),
  magnitude: z.int().min(1).max(200),
  termYears: z.int().min(1).max(12).nullable().optional(),
  districtCategory: text(80).nullable().optional(),
  statusFlag: text(160),
  sourceFormat: z.enum([
    'ca-cfmr009',
    'ca-san-diego',
    'fl-unopposed',
    'la-unopposed',
    'set-subtraction',
    'ut-pmn',
    'de-canceled',
    'az-cancellation',
    'tx-form-13',
    'co-cancellation',
    'ok-unopposed',
    'md-municipal-cancellation',
  ]),
  statutoryBasis: text(300).nullable(),
  sourceUrl: SafeUrlSchema,
  quote: text(2000),
  officeSlug: text(200).nullable().optional(),
  kind: z
    .enum(['general', 'general_runoff', 'primary', 'primary_runoff', 'special', 'retention'])
    .optional(),
  certified: z.boolean().optional(),
  dataset: text(120).optional(),
});
export type UnopposedWinnerEvidenceRow = z.infer<typeof UnopposedWinnerEvidenceRowSchema>;

/** Serializes an `UnopposedWinnerRecord` into a validated stage evidence row. */
export function toUnopposedEvidenceRow(
  winner: UnopposedWinnerRecord,
  extra?: {
    readonly officeSlug?: string | null;
    readonly kind?: ElectionKind;
    readonly certified?: boolean;
    readonly dataset?: string;
  },
): UnopposedWinnerEvidenceRow {
  return UnopposedWinnerEvidenceRowSchema.parse({
    path: winner.path,
    state: winner.state,
    ...(winner.county === undefined ? {} : { county: winner.county }),
    jurisdiction: winner.jurisdiction,
    officeTitle: winner.officeTitle,
    seat: winner.seat,
    electionDate: winner.electionDate,
    candidateName: winner.candidateName,
    party: winner.party,
    magnitude: winner.magnitude,
    ...(winner.termYears === undefined ? {} : { termYears: winner.termYears }),
    ...(winner.districtCategory === undefined ? {} : { districtCategory: winner.districtCategory }),
    statusFlag: winner.statusFlag,
    sourceFormat: winner.sourceFormat,
    statutoryBasis: winner.statutoryBasis,
    sourceUrl: winner.sourceUrl,
    quote: winner.quote,
    ...(extra?.officeSlug === undefined ? {} : { officeSlug: extra.officeSlug }),
    ...(extra?.kind === undefined ? {} : { kind: extra.kind }),
    ...(extra?.certified === undefined ? {} : { certified: extra.certified }),
    ...(extra?.dataset === undefined ? {} : { dataset: extra.dataset }),
  });
}

function evidenceRowToRecord(row: UnopposedWinnerEvidenceRow): UnopposedWinnerRecord {
  return {
    path: row.path,
    state: row.state,
    ...(row.county === undefined ? {} : { county: row.county }),
    jurisdiction: row.jurisdiction,
    officeTitle: row.officeTitle,
    seat: row.seat,
    electionDate: row.electionDate,
    candidateName: row.candidateName,
    holder: holderName(row.candidateName),
    party: row.party,
    magnitude: row.magnitude,
    ...(row.termYears === undefined ? {} : { termYears: row.termYears }),
    ...(row.districtCategory === undefined ? {} : { districtCategory: row.districtCategory }),
    statusFlag: row.statusFlag,
    sourceFormat: row.sourceFormat,
    statutoryBasis: row.statutoryBasis,
    sourceUrl: row.sourceUrl,
    quote: row.quote,
  };
}

export type UnopposedRoutingReceipt = {
  readonly state: string;
  readonly totalRows: number;
  readonly acceptedCount: number;
  readonly heldByRuleCount: number;
  readonly unmatchedCount: number;
  readonly heldKeys: readonly string[];
  readonly unmatchedKeys: readonly string[];
  readonly heldByRule: readonly {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly officeSlug: string;
    readonly ruleClass: string;
    readonly policy: string;
  }[];
  readonly unmatched: readonly {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly jurisdiction: string | null;
    readonly county: string | null;
    readonly officeSlug: string | null;
    readonly dataset: string;
  }[];
};

export type ResolvedUncontestedInputsResult = {
  /** Verified `UnifiedWinnerInput` entries with pre-resolved non-null `officeSlug`. */
  readonly inputs: readonly UnifiedWinnerInput[];
  /** Entries held by the state rule table (e.g. Class C write-in towns waiting for canvass). */
  readonly heldByRule: readonly {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly officeSlug?: string;
    readonly ruleClass: string;
    readonly policy: string;
  }[];
  /** Entries that did not match a unique non-placeholder office in the required county. */
  readonly unmatched: readonly TaggedUnopposedWinner[];
  /** Structured routing receipt exposing held/unmatched counts and affected keys. */
  readonly receipt: UnopposedRoutingReceipt;
};

function directOfficeSlugVerified(
  candidate: BOffice,
  winner: UnopposedWinnerRecord,
  info: JurisdictionMatchInfo | undefined,
): boolean {
  if (candidate.placeholder) return false;
  if (candidate.slug.slice(0, 2).toUpperCase() !== winner.state.toUpperCase()) return false;
  if (!districtCategoryMatchesOfficeType(winner.districtCategory, candidate.office_type_id)) {
    return false;
  }

  const winCounty = normalizeCountyKey(winner.county);
  const offCounty = normalizeCountyKey(info?.county);
  if (winCounty !== '' && offCounty !== '') {
    return winCounty === offCounty;
  }

  // County is missing on at least one side: never allow loose pass-through. Require verified
  // unit + authority match (statewide offices match state authority; local offices require unit
  // name AND office authority/title agreement).
  if (info === undefined) return false;

  const isStateOffice = info.kind === 'state';
  const normOfficeTitle = normalizeContestKey(candidate.title);
  const normWinnerTitle = normalizeContestKey(winner.officeTitle);
  const strippedOffice = stripJurisdictionFromTitle(candidate.title, info.name);
  const strippedWinner = stripJurisdictionFromTitle(
    winner.officeTitle,
    winner.jurisdiction ?? info.name,
  );
  const authorityMatches =
    normOfficeTitle !== '' &&
    normWinnerTitle !== '' &&
    (normOfficeTitle === normWinnerTitle ||
      (strippedOffice !== '' &&
        strippedWinner !== '' &&
        (strippedOffice === strippedWinner ||
          strippedOffice.includes(strippedWinner) ||
          strippedWinner.includes(strippedOffice))));

  if (!authorityMatches) return false;
  if (isStateOffice) {
    return winCounty === '';
  }

  if (winner.jurisdiction === null || winner.jurisdiction.trim() === '') {
    return false;
  }
  const winPlace = normalizePlaceName(winner.jurisdiction);
  const unitPlace = normalizePlaceName(info.name);
  const exactUnitMatch = winPlace !== '' && unitPlace !== '' && winPlace === unitPlace;
  const districtUnitMatch =
    normalizeDistrictUnitName(winner.jurisdiction, false) !== '' &&
    normalizeDistrictUnitName(winner.jurisdiction, false) ===
      normalizeDistrictUnitName(info.name, false);
  return exactUnitMatch || districtUnitMatch;
}

/**
 * Enforces the state unopposed/write-in rule table (`data/unopposed-rules.csv`) and resolves
 * each eligible winner's `officeSlug` from `(unit, county, office_type, seat)` BEFORE merging
 * into Stage 7 or Stage 10a.
 *
 * Guarantees:
 * - Every returned `UnifiedWinnerInput` has a verified, non-null `officeSlug`.
 * - Class C / D offices (where any write-in can beat a sole candidate, especially municipal/town
 *   and township races) are held until the official canvass and never seated off-ballot.
 * - Cross-county mismatches and unverified missing-county direct slug matches are hard-rejected.
 * - Returns a structured `receipt` reporting accepted, held-by-rule, and unmatched counts & keys.
 */
export function resolveUnopposedWinnersToUnifiedInputs(input: {
  readonly state: string;
  readonly rows: readonly UnopposedWinnerEvidenceRow[];
  readonly offices: readonly BOffice[];
  readonly jurisdictions: ReadonlyMap<string, JurisdictionMatchInfo>;
  readonly rules: readonly UnopposedRuleRow[];
}): ResolvedUncontestedInputsResult {
  const officeBySlug = new Map<string, BOffice>();
  for (const office of input.offices) {
    officeBySlug.set(office.slug, office);
  }

  const inputs: UnifiedWinnerInput[] = [];
  const heldByRule: {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly officeSlug: string;
    readonly ruleClass: string;
    readonly policy: string;
  }[] = [];
  const unmatched: TaggedUnopposedWinner[] = [];
  const unmatchedReceiptRows: {
    readonly candidateName: string;
    readonly officeTitle: string;
    readonly jurisdiction: string | null;
    readonly county: string | null;
    readonly officeSlug: string | null;
    readonly dataset: string;
  }[] = [];

  let totalRows = 0;

  for (const row of input.rows) {
    if (row.state.toUpperCase() !== input.state.toUpperCase()) continue;
    totalRows += 1;
    const winner = evidenceRowToRecord(row);
    const dataset = row.dataset ?? `unopposed-${row.sourceFormat}`;

    // Resolve office first (either pre-supplied slug verified against county or unit+authority,
    // or county-scoped deterministic match).
    let office: BOffice | undefined;
    if (row.officeSlug !== undefined && row.officeSlug !== null && row.officeSlug !== '') {
      const candidate = officeBySlug.get(row.officeSlug);
      if (candidate !== undefined) {
        const info = input.jurisdictions.get(candidate.jurisdiction_key);
        if (directOfficeSlugVerified(candidate, winner, info)) {
          office = candidate;
        }
      }
    }
    if (office === undefined) {
      const matched = matchUnopposedWinnersToOffices({
        winners: [{ winner, dataset }],
        offices: input.offices,
        jurisdictions: input.jurisdictions,
      });
      const hit = matched.matched[0];
      if (hit !== undefined) {
        office = officeBySlug.get(hit.officeSlug);
      }
    }

    if (office === undefined || office.placeholder) {
      unmatched.push({ winner, dataset });
      unmatchedReceiptRows.push({
        candidateName: winner.candidateName,
        officeTitle: winner.officeTitle,
        jurisdiction: winner.jurisdiction,
        county: winner.county ?? null,
        officeSlug: row.officeSlug ?? null,
        dataset,
      });
      continue;
    }

    // Enforce state rule table: Class C/D rules ALWAYS hold sole candidates until canvass.
    const officeLevel = officeLevelFromTypeId(office.office_type_id, office.title, input.state);
    const resolvedRule = resolveUnopposedRule(input.rules, {
      state: input.state,
      officeLevel,
      officeTypeId: office.office_type_id,
      officeTitle: office.title,
      partisan: office.partisan,
    });
    if (
      resolvedRule.ruleClass === 'C' ||
      resolvedRule.ruleClass === 'D' ||
      resolvedRule.policy === 'writein_can_beat'
    ) {
      heldByRule.push({
        candidateName: winner.candidateName,
        officeTitle: office.title,
        officeSlug: office.slug,
        ruleClass: resolvedRule.ruleClass,
        policy: resolvedRule.policy,
      });
      continue;
    }
    // For Class B (on_ballot), filing-list set subtraction must wait for the ballot result unless
    // an explicit official cancellation notice or explicit status report declared the race off-ballot.
    if (resolvedRule.policy === 'on_ballot' && winner.path === 'set_subtraction') {
      heldByRule.push({
        candidateName: winner.candidateName,
        officeTitle: office.title,
        officeSlug: office.slug,
        ruleClass: resolvedRule.ruleClass,
        policy: resolvedRule.policy,
      });
      continue;
    }

    const law = (winner.statutoryBasis?.trim() || resolvedRule.statute?.trim() || '').trim();
    const rawStatuteUrl = resolvedRule.matchedRule?.statute_url ?? '';
    const lawUrl = rawStatuteUrl !== '' ? rawStatuteUrl : null;
    // Never auto-certify unknown or filing-subtraction rows; only official signed cancellation
    // orders (Path C under Class A) default to certified when `row.certified` is omitted.
    const resolvedCertified =
      row.certified !== undefined
        ? row.certified
        : row.path === 'cancellation_notice' && resolvedRule.ruleClass === 'A';
    inputs.push({
      officeSlug: office.slug,
      winner,
      ...(row.kind === undefined ? {} : { kind: row.kind }),
      certified: resolvedCertified,
      dataset,
      ...(law === ''
        ? {}
        : {
            noVote: {
              seats: winner.magnitude,
              law,
              lawUrl,
            },
          }),
    });
  }

  const receipt: UnopposedRoutingReceipt = {
    state: input.state.toUpperCase(),
    totalRows,
    acceptedCount: inputs.length,
    heldByRuleCount: heldByRule.length,
    unmatchedCount: unmatched.length,
    heldKeys: heldByRule.map((h) => `${h.officeSlug}|${h.candidateName}`),
    unmatchedKeys: unmatchedReceiptRows.map(
      (u) =>
        `${u.officeSlug ?? u.jurisdiction ?? u.county ?? 'unknown'}|${u.officeTitle}|${u.candidateName}`,
    ),
    heldByRule,
    unmatched: unmatchedReceiptRows,
  };

  return { inputs, heldByRule, unmatched, receipt };
}

export type UncontestedLoaderContext = {
  readonly offices?: readonly BOffice[];
  readonly officeRefs?: readonly OfficeRefRow[];
  readonly jurisdictions?: readonly BJurisdiction[];
  readonly rules?: readonly UnopposedRuleRow[];
  readonly sourced?: readonly BOfficeholder[];
  readonly people?: ReadonlyMap<string, BPerson>;
  /** Optional observer receiving the structured routing receipt (`heldByRule`, `unmatched`, counts, keys). */
  readonly onReceipt?: (receipt: UnopposedRoutingReceipt) => void;
};

const OK_SCHOOL_TYPES: ReadonlySet<string> = new Set(['SBI', 'SBD', 'TBD']);
const OK_DISTRICT_NUM_RE = /(?:district|dist\.?)\s*(?:no\.?\s*|#\s*)?0?([1-9]\d?)\b/iu;

function formatOkCountyName(rawCounty: string): string {
  const trimmed = rawCounty.replace(/\s+county$/iu, '').trim();
  if (trimmed === '') return '';
  if (/^le\s*flore$/iu.test(trimmed)) return 'Le Flore County';
  const titled = trimmed
    .split(/\s+/u)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ')
    .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  return `${titled} County`;
}

const OK_NAME_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu;

function formatOkCandidateDisplayName(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.includes(',')) {
    const [last = '', rest = ''] = trimmed.split(',', 2);
    const restTokens = rest.trim().split(/\s+/u).filter(Boolean);
    let suffix = '';
    if (restTokens.length > 1 && OK_NAME_SUFFIX_RE.test(restTokens.at(-1) ?? '')) {
      suffix = restTokens.pop() ?? '';
    }
    const flipped = [restTokens.join(' '), last.trim(), suffix]
      .filter((part) => part !== '')
      .join(' ')
      .replace(/\s+/gu, ' ')
      .trim();
    if (flipped !== '') {
      const parsed = holderName(flipped);
      return parsed !== null && parsed.full.trim() !== '' ? parsed.full : flipped;
    }
  }
  const parsed = holderName(trimmed);
  if (parsed !== null && parsed.full.trim() !== '') {
    return parsed.full;
  }
  return trimmed;
}

function okDistrictLabel(desc: string, officeCode: string): string | null {
  const fromDesc = OK_DISTRICT_NUM_RE.exec(desc);
  if (fromDesc?.[1] !== undefined) return `District ${String(Number(fromDesc[1]))}`;
  const fromCode = /^0?([1-9]\d?)$/u.exec(officeCode.trim());
  if (fromCode?.[1] !== undefined) return `District ${String(Number(fromCode[1]))}`;
  return null;
}

const OK_SCHOOL_SEAT_RE =
  /\b(?:office|seat|position|pos\.?|post)\s*(?:no\.?\s*|#\s*)?0?([1-9]\d?)\b/iu;

function okSchoolSeatLabel(desc: string, officeCode: string): string | null {
  const fromDesc = OK_SCHOOL_SEAT_RE.exec(desc);
  if (fromDesc?.[1] !== undefined) return `Office No. ${String(Number(fromDesc[1]))}`;
  const fromCode = /^0?([1-9]\d?)$/u.exec(officeCode.trim());
  if (fromCode?.[1] !== undefined) return `Office No. ${String(Number(fromCode[1]))}`;
  const trimmed = desc.trim();
  return trimmed !== '' && !/^board\s+of\s+education$/iu.test(trimmed) ? trimmed : null;
}

function okOfficialToEvidenceRow(official: OkUnopposedOfficial): UnopposedWinnerEvidenceRow | null {
  const candidateName = formatOkCandidateDisplayName(official.candidateName);
  if (candidateName === '' || containsPii(candidateName) || looksPersonal(candidateName)) {
    return null;
  }
  const ty = official.officeType.toUpperCase();
  const filingYear = Number(official.filingDate.slice(0, 4));
  const county =
    official.filingCounty.toLowerCase() === 'state'
      ? null
      : formatOkCountyName(official.filingCounty) || null;

  if (ty === 'SEN') {
    const seat = okDistrictLabel(official.officeDescription, official.officeCode);
    if (seat === null) return null;
    const electionDate = official.electionDate ?? novemberElectionDay(filingYear);
    return UnopposedWinnerEvidenceRowSchema.parse({
      path: 'set_subtraction',
      state: 'OK',
      county: null,
      jurisdiction: 'Oklahoma',
      officeTitle: 'State Senate',
      seat,
      electionDate,
      candidateName,
      party: null,
      magnitude: 1,
      termYears: 4,
      statusFlag: official.unexpired ? 'unopposed_unexpired' : 'unopposed_sole_filer',
      sourceFormat: 'set-subtraction',
      statutoryBasis: '26 O.S. § 6-102; Okla. Const. art. V, § 9A',
      sourceUrl: OK_FILINGS_EXTRACT_URL,
      quote: `Oklahoma State Senate ${seat} | ${candidateName} | filed ${official.filingDate} | sole filer elected unopposed ${electionDate}${official.expectedSeatingDate ? ` (seating ${official.expectedSeatingDate})` : ''}`,
      certified: false,
      dataset: 'ok-filings-unopposed',
    });
  }

  if (OK_COUNTY_OFFICE_TYPES.has(ty)) {
    if (county === null) return null;
    const electionDate = official.electionDate ?? novemberElectionDay(filingYear);
    let officeTitle: string;
    let seat: string | null = null;
    switch (ty) {
      case 'CC':
        officeTitle = 'County Commissioner';
        seat = okDistrictLabel(official.officeDescription, official.officeCode);
        if (seat === null) return null;
        break;
      case 'CA':
        officeTitle = 'County Assessor';
        break;
      case 'CTREA':
        officeTitle = 'County Treasurer';
        break;
      case 'CLK':
        officeTitle = 'County Clerk';
        break;
      case 'COURT':
        officeTitle = 'Court Clerk';
        break;
      case 'SHER':
        officeTitle = 'County Sheriff';
        break;
      default:
        return null;
    }
    return UnopposedWinnerEvidenceRowSchema.parse({
      path: 'set_subtraction',
      state: 'OK',
      county,
      jurisdiction: county,
      officeTitle,
      seat,
      electionDate,
      candidateName,
      party: null,
      magnitude: 1,
      termYears: 4,
      statusFlag: official.unexpired ? 'unopposed_unexpired' : 'unopposed_sole_filer',
      sourceFormat: 'set-subtraction',
      statutoryBasis: '26 O.S. § 6-102; 19 O.S. § 131',
      sourceUrl: OK_FILINGS_EXTRACT_URL,
      quote: `${county} ${officeTitle}${seat ? `, ${seat}` : ''} | ${candidateName} | filed ${official.filingDate} | sole filer elected unopposed ${electionDate}${official.expectedSeatingDate ? ` (seating ${official.expectedSeatingDate})` : ''}`,
      certified: false,
      dataset: 'ok-filings-unopposed',
    });
  }

  if (OK_SCHOOL_TYPES.has(ty)) {
    const seat = okSchoolSeatLabel(official.officeDescription, official.officeCode);
    // Preserve actual contest width (1 for a numbered single-seat contest) instead of substituting
    // full board size (3 or 5), and NEVER substitute expectedSeatingDate as electionDate.
    const magnitude = Math.max(1, official.seats);
    const termYears = ty === 'SBD' ? 3 : ty === 'TBD' ? 7 : 5;
    const electionDate = official.electionDate ?? null;
    const dateDetail = [
      `filed ${official.filingDate}`,
      electionDate !== null ? `election ${electionDate}` : 'no-election authority 26 O.S. § 6-102',
      ...(official.expectedSeatingDate !== null ? [`seating ${official.expectedSeatingDate}`] : []),
    ].join('; ');
    return UnopposedWinnerEvidenceRowSchema.parse({
      path: 'set_subtraction',
      state: 'OK',
      county,
      jurisdiction: official.entityName,
      officeTitle: 'Board of Education',
      seat,
      electionDate,
      candidateName,
      party: null,
      magnitude,
      termYears,
      districtCategory: 'school',
      statusFlag: official.unexpired ? 'unopposed_unexpired' : 'unopposed_sole_filer',
      sourceFormat: 'set-subtraction',
      statutoryBasis: '26 O.S. § 6-102; 26 O.S. § 13A-103',
      sourceUrl: OK_FILINGS_EXTRACT_URL,
      quote: `${official.entityName}${county ? ` (${county})` : ''} | ${seat ?? (official.officeDescription || 'Board of Education')} | ${candidateName} | ${dateDetail}`,
      certified: false,
      dataset: 'ok-filings-unopposed',
    });
  }

  const isFire = ty === 'FBD';
  // Use actual contest seats-on-ballot rather than full board size, and never substitute
  // expectedSeatingDate as electionDate.
  const magnitude = Math.max(1, official.seats);
  const seat =
    ty === 'COUN' && official.officeDescription !== '' ? official.officeDescription : null;
  const electionDate = official.electionDate ?? null;
  const dateDetail = [
    `filed ${official.filingDate}`,
    electionDate !== null ? `election ${electionDate}` : 'no-election authority 26 O.S. § 6-102',
    ...(official.expectedSeatingDate !== null ? [`seating ${official.expectedSeatingDate}`] : []),
  ].join('; ');
  return UnopposedWinnerEvidenceRowSchema.parse({
    path: 'set_subtraction',
    state: 'OK',
    county,
    jurisdiction: official.entityName,
    officeTitle: official.officeLabel,
    seat,
    electionDate,
    candidateName,
    party: null,
    magnitude,
    ...(official.inferredTermYears === undefined ? {} : { termYears: official.inferredTermYears }),
    ...(isFire ? { districtCategory: 'fire' } : {}),
    statusFlag: official.unexpired ? 'unopposed_unexpired' : 'unopposed_sole_filer',
    sourceFormat: 'set-subtraction',
    statutoryBasis: '26 O.S. § 6-102',
    sourceUrl: OK_FILINGS_EXTRACT_URL,
    quote: `${official.entityName}${county ? ` (${county})` : ''} | ${official.officeLabel}${seat ? ` (${seat})` : ''} | ${candidateName} | ${dateDetail}`,
    certified: false,
    dataset: 'ok-filings-unopposed',
  });
}

export type OkUnopposedEvidenceBuildResult = {
  readonly rows: readonly UnopposedWinnerEvidenceRow[];
  readonly heldSoleFilers: readonly OkHeldSoleFiler[];
  readonly confirmedUnexpiredReplacements: readonly OkConfirmedUnexpiredReplacement[];
};

/**
 * Builds Oklahoma county-disambiguated unopposed winner evidence rows from the state filing
 * extract while enforcing both the unexpired-term replacement guard and full board-page
 * verification against `boardRosters`.
 */
export function buildOkUnopposedEvidenceRows(
  filingsRaw: Uint8Array,
  options: {
    readonly asOf: string;
    readonly upcomingCutoffDate?: string;
    readonly boardRosters?: ReadonlyMap<string, OkDistrictBoardRoster>;
    readonly includeSenate?: boolean;
  },
): OkUnopposedEvidenceBuildResult {
  const verified = verifyOkSoleFilersWithBoardRoster(
    filingsRaw,
    options.boardRosters ?? new Map(),
    {
      asOf: options.asOf,
      ...(options.upcomingCutoffDate === undefined
        ? {}
        : { upcomingCutoffDate: options.upcomingCutoffDate }),
      includeSenate: options.includeSenate ?? true,
    },
  );

  const rows: UnopposedWinnerEvidenceRow[] = [];
  for (const official of verified.retainedOfficials) {
    const row = okOfficialToEvidenceRow(official);
    if (row !== null) rows.push(row);
  }
  return {
    rows,
    heldSoleFilers: verified.heldSoleFilers,
    confirmedUnexpiredReplacements: verified.confirmedUnexpiredReplacements,
  };
}

/**
 * Builds a `(county, district)` school board roster map from current Stage 9 sourced officeholders
 * so Stage 10a can verify every Oklahoma school sole filer against full board pages.
 */
export function buildOkSchoolBoardRostersFromSourced(input: {
  readonly today: string;
  readonly offices: readonly BOffice[];
  readonly jurisdictions: ReadonlyMap<string, JurisdictionMatchInfo>;
  readonly sourced: readonly BOfficeholder[];
  readonly people: ReadonlyMap<string, BPerson>;
}): ReadonlyMap<string, OkDistrictBoardRoster> {
  const officeBySlug = new Map<string, BOffice>();
  for (const office of input.offices) {
    if (office.slug.startsWith('ok-') && office.office_type_id === 'school-board') {
      officeBySlug.set(office.slug, office);
    }
  }
  const namesByOffice = new Map<string, Set<string>>();
  for (const holder of input.sourced) {
    if (holder.until !== null && holder.until <= input.today) continue;
    if (!officeBySlug.has(holder.office_key)) continue;
    const person = input.people.get(holder.person_key);
    const fullName = person?.name.trim() ?? '';
    if (fullName === '') continue;
    let names = namesByOffice.get(holder.office_key);
    if (names === undefined) {
      names = new Set<string>();
      namesByOffice.set(holder.office_key, names);
    }
    names.add(fullName);
  }

  const out = new Map<string, OkDistrictBoardRoster>();
  for (const [slug, names] of namesByOffice) {
    const office = officeBySlug.get(slug);
    if (office === undefined) continue;
    const info = input.jurisdictions.get(office.jurisdiction_key);
    const county = info?.county ?? '';
    const districtName = info?.name ?? '';
    if (county === '' || districtName === '') continue;
    const knownSeats = office.body_size ?? (office.seats >= 3 ? office.seats : null);
    const members = [...names];
    out.set(okDistrictCountyKey(county, districtName), {
      members,
      isFullBoard: knownSeats !== null && members.length >= knownSeats && members.length >= 3,
    });
  }
  return out;
}

function emptyRoutingReceipt(state: string): ResolvedUncontestedInputsResult {
  return {
    inputs: [],
    heldByRule: [],
    unmatched: [],
    receipt: {
      state: state.toUpperCase(),
      totalRows: 0,
      acceptedCount: 0,
      heldByRuleCount: 0,
      unmatchedCount: 0,
      heldKeys: [],
      unmatchedKeys: [],
      heldByRule: [],
      unmatched: [],
    },
  };
}

/**
 * Loads verified unopposed winner evidence rows for a state, enforces `data/unopposed-rules.csv`,
 * scopes unit matches by county/authority, and returns the full resolution result including the
 * structured routing receipt (`heldByRule`, `unmatched`, counts, affected keys).
 */
export async function loadUncontestedWinnersWithReceipt(
  ctx: RunContext,
  state: string,
  context?: UncontestedLoaderContext,
): Promise<ResolvedUncontestedInputsResult> {
  const storedRows =
    (await loadStageRows(
      ctx,
      's09-local',
      state,
      UNOPPOSED_WINNERS_FILE,
      UnopposedWinnerEvidenceRowSchema,
    )) ?? [];

  let okFilingsBytes: Uint8Array | null = null;
  if (
    state.toUpperCase() === OK_FILINGS_STATE &&
    context?.sourced !== undefined &&
    context.people !== undefined
  ) {
    const snapshot = await newestArchivedSnapshot(
      ctx.bucket,
      OK_FILINGS_STATE,
      OK_FILINGS_SOURCE_ID,
    );
    if (snapshot !== null) {
      okFilingsBytes = await ctx.bucket.getBytes(snapshot.bodyKey);
    }
  }

  if (storedRows.length === 0 && okFilingsBytes === null) {
    const empty = emptyRoutingReceipt(state);
    context?.onReceipt?.(empty.receipt);
    return empty;
  }

  const offices: readonly BOffice[] = context?.offices ?? [
    ...((await loadStageRows(ctx, 's02-known', state, 'offices', BOfficeSchema)) ?? []),
    ...((await loadStageRows(ctx, 's02-coops', state, 'offices', BOfficeSchema)) ?? []),
    ...((await loadStageRows(ctx, 's04-expand', state, 'offices', BOfficeSchema)) ?? []),
  ];
  if (offices.length === 0) {
    const empty = emptyRoutingReceipt(state);
    context?.onReceipt?.(empty.receipt);
    return empty;
  }

  const officeRefs: readonly OfficeRefRow[] = context?.officeRefs ?? [
    ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
    ...((await loadStageRows(ctx, 's02-coops', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
    ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
      []),
  ];
  const jurisdictions: readonly BJurisdiction[] =
    context?.jurisdictions ??
    (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ??
    [];
  const rules = context?.rules ?? (await loadUnopposedRules());

  const jurisdictionMap = buildJurisdictionMatchMap(jurisdictions, officeRefs);

  const evidenceRows: UnopposedWinnerEvidenceRow[] = [...storedRows];
  if (okFilingsBytes !== null) {
    const boardRosters =
      context?.sourced !== undefined && context.people !== undefined
        ? buildOkSchoolBoardRostersFromSourced({
            today: ctx.today,
            offices,
            jurisdictions: jurisdictionMap,
            sourced: context.sourced,
            people: context.people,
          })
        : new Map<string, OkDistrictBoardRoster>();
    const okBuilt = buildOkUnopposedEvidenceRows(okFilingsBytes, {
      asOf: ctx.today,
      boardRosters,
      includeSenate: true,
    });
    evidenceRows.push(...okBuilt.rows);
  }

  if (evidenceRows.length === 0) {
    const empty = emptyRoutingReceipt(state);
    context?.onReceipt?.(empty.receipt);
    return empty;
  }

  const resolved = resolveUnopposedWinnersToUnifiedInputs({
    state,
    rows: evidenceRows,
    offices,
    jurisdictions: jurisdictionMap,
    rules,
  });
  context?.onReceipt?.(resolved.receipt);
  return resolved;
}

/**
 * Production supplier for Stage 10a (`s10Derive`) and Stage 7 (`s07Results`): loads verified
 * unopposed winner evidence rows from `s09-local/unopposed_winners` (plus, for Oklahoma, the
 * newest archived `ok-filings` extract verified against current school board rosters), enforces
 * `data/unopposed-rules.csv`, scopes every unit match by county, pre-resolves `officeSlug`,
 * and delivers the structured routing receipt via `context?.onReceipt`.
 */
export async function loadUncontestedWinnersForState(
  ctx: RunContext,
  state: string,
  context?: UncontestedLoaderContext,
): Promise<readonly UnifiedWinnerInput[]> {
  const resolved = await loadUncontestedWinnersWithReceipt(ctx, state, context);
  return resolved.inputs;
}
