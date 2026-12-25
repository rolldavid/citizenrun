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
import { BResultSchema, PartySchema, SafeUrlSchema, looksPersonal } from '@citizenrun/shared';
import type { BOffice, BResult } from '@citizenrun/shared';
import {
  containsPii,
  deriveUnopposedBySetSubtraction,
  normalizeContestKey,
  parseCancellationNotice,
  parseExplicitUnopposedReport,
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
    .replace(/\b(?:city|town|village|borough|county|parish|municipality|township)\b$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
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
    .replace(/\s+/gu, ' ')
    .trim();
}

function officeMatchesWinner(
  office: BOffice,
  winner: UnopposedWinnerRecord,
  jurisdictionName: string | undefined,
): boolean {
  if (office.placeholder) return false;
  if (office.slug.slice(0, 2).toUpperCase() !== winner.state.toUpperCase()) return false;

  if (winner.jurisdiction !== null && jurisdictionName !== undefined) {
    const winPlace = normalizePlaceName(winner.jurisdiction);
    const unitPlace = normalizePlaceName(jurisdictionName);
    if (winPlace !== '' && unitPlace !== '' && winPlace !== unitPlace) {
      return false;
    }
  }

  const normOfficeTitle = normalizeContestKey(office.title);
  const normWinnerTitle = normalizeContestKey(winner.officeTitle);
  if (normOfficeTitle === '' || normWinnerTitle === '') return false;

  if (winner.seat !== null) {
    const winSeat = normalizeSeatToken(winner.seat);
    const officeSeat = normalizeSeatToken(office.title);
    if (winSeat !== '' && !normOfficeTitle.includes(normalizeContestKey(winner.seat))) {
      if (officeSeat === '' || !officeSeat.includes(winSeat)) return false;
    }
  }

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
 * Deterministically matches collected unopposed winners to unique non-placeholder `BOffice` rows.
 * Refuses ambiguous multi-office matches rather than guessing a seat.
 */
export function matchUnopposedWinnersToOffices(input: {
  readonly winners: readonly TaggedUnopposedWinner[];
  readonly offices: readonly BOffice[];
  readonly jurisdictionNames?: ReadonlyMap<string, string>;
}): {
  readonly matched: readonly UnopposedOfficeWinner[];
  readonly unmatched: readonly TaggedUnopposedWinner[];
} {
  const matched: UnopposedOfficeWinner[] = [];
  const unmatched: TaggedUnopposedWinner[] = [];

  for (const item of input.winners) {
    const candidates = input.offices.filter((office) =>
      officeMatchesWinner(
        office,
        item.winner,
        input.jurisdictionNames?.get(office.jurisdiction_key),
      ),
    );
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

    const parsed = BResultSchema.safeParse({
      source_key: sourceKey,
      office_key: group.officeSlug,
      election_key: null,
      election_date: group.electionDate,
      kind: 'general',
      party: null,
      turnout_class: inferTurnoutClass(group.electionDate),
      total_votes: 0,
      winner_votes: 0,
      margin_votes: null,
      contested: false,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates,
      certified: true,
      source_url: group.sourceUrl,
      checked_at: normalizeCheckedAt(input.checkedAt),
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
