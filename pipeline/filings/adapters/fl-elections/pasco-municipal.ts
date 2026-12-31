// Pasco County, Florida municipal candidate prefiling parser (`Tot2027M.pdf`), monotonic edition
// merger, and Zephyrhills municipal charter calendar/vacancy validator (`CR-37`).
//
// Reads ONLY the candidate name column (around `x=124`) when the status column (around `x=487`)
// carries a filing status (`Prefiled`, `Qualified`, `Withdrawn`, `Disqualified`), never reading
// the adjacent campaign treasurer column as a candidate. Resets municipality and seat context on
// every heading — including page-2 headings without repeated column headers — keeps
// `New Port Richey` and `Port Richey` strictly distinct, preserves `NPA` as a raw filing code
// only, and retains explicit no-candidate watches (San Antonio, St. Leo) and Dade City's
// no-election notice.
import { addDays } from '@citizenrun/rules';
import { IsoDateSchema, looksPersonal, normaliseRawName } from '@citizenrun/shared';
import type { CandidacyStatusFromFiling } from '@citizenrun/shared';
import type { PositionedPdfItem } from '../../../lib/pdf-columns.ts';

export const PASCO_MUNICIPAL_ELECTIONS_URL =
  'https://www.pascovotes.gov/elections/about_municipal_elections.php';
export const PASCO_MUNICIPAL_PDF_URL =
  'https://www.pascovotes.gov/Documents/Candidates/List%20Of%20Municipal%20Candidates/Tot2027M.pdf';
export const PASCO_2027_ELECTION_DATE = '2027-04-13';
export const PASCO_2027_QUALIFYING_OPENS = '2027-02-09';
export const PASCO_2027_QUALIFYING_CLOSES = '2027-02-16';

export type PascoMunicipality =
  'Dade City' | 'New Port Richey' | 'Port Richey' | 'San Antonio' | 'St. Leo' | 'Zephyrhills';

export type PascoColumnBands = {
  readonly candidateMinX: number;
  readonly candidateMaxX: number;
  readonly partyMinX: number;
  readonly partyMaxX: number;
  readonly statusMinX: number;
};

/** Default coordinate bands for Pasco's `Tot2027M.pdf` (candidate ~x124, treasurer excluded, status ~x487). */
export const DEFAULT_PASCO_COLUMN_BANDS: PascoColumnBands = {
  candidateMinX: 90,
  candidateMaxX: 260,
  partyMinX: 420,
  partyMaxX: 465,
  statusMinX: 466,
};

export type PascoCandidateRow = {
  readonly kind: 'candidate';
  readonly municipality: PascoMunicipality;
  readonly office: string;
  readonly seat: string | null;
  readonly contestKey: string;
  readonly candidateName: string;
  readonly normalizedName: string;
  readonly rawPartyCode: string | null;
  /** Always null for `NPA` — NPA is a raw filing code and proves neither nonpartisan law nor affiliation. */
  readonly party: string | null;
  readonly rawStatus: string;
  readonly status: CandidacyStatusFromFiling;
  readonly electionDate: string;
  readonly editionDate: string;
  readonly sourceUrl: string;
};

export type PascoNoCandidateWatch = {
  readonly kind: 'no_candidate_watch';
  readonly municipality: PascoMunicipality;
  readonly office: string;
  readonly seat: string | null;
  readonly contestKey: string;
  readonly noticeText: string;
  readonly impliesVacancy: false;
  readonly electionDate: string;
  readonly editionDate: string;
  readonly sourceUrl: string;
};

export type PascoNoElectionNotice = {
  readonly kind: 'no_election_notice';
  readonly municipality: PascoMunicipality;
  readonly noticeText: string;
  readonly electionDate: string;
  readonly editionDate: string;
  readonly sourceUrl: string;
};

export type PascoMunicipalEvent = PascoCandidateRow | PascoNoCandidateWatch | PascoNoElectionNotice;

export type ParsePascoMunicipalOptions = {
  readonly electionDate?: string;
  readonly editionDate?: string;
  readonly sourceUrl?: string;
  readonly columns?: Partial<PascoColumnBands>;
};

export type ParsePascoMunicipalResult = {
  readonly candidates: readonly PascoCandidateRow[];
  readonly noCandidateWatches: readonly PascoNoCandidateWatch[];
  readonly noElectionNotices: readonly PascoNoElectionNotice[];
  readonly events: readonly PascoMunicipalEvent[];
  readonly skippedContactRows: number;
};

const MUNICIPALITY_PATTERNS: readonly {
  readonly name: PascoMunicipality;
  readonly re: RegExp;
}[] = [
  // Order matters: match `New Port Richey` strictly BEFORE `Port Richey`!
  { name: 'New Port Richey', re: /\b(?:city\s+of\s+)?new\s+port\s+richey\b/iu },
  { name: 'Port Richey', re: /\b(?:city\s+of\s+)?(?<!new\s+)port\s+richey\b/iu },
  { name: 'Dade City', re: /\b(?:city\s+of\s+)?dade\s+city\b/iu },
  { name: 'San Antonio', re: /\b(?:city\s+of\s+)?san\s+antonio\b/iu },
  { name: 'St. Leo', re: /\b(?:town\s+of\s+)?st\.?\s+leo\b/iu },
  { name: 'Zephyrhills', re: /\b(?:city\s+of\s+)?zephyrhills\b/iu },
];

const STATUS_MAP: Readonly<Record<string, CandidacyStatusFromFiling>> = {
  prefiled: 'filed',
  'pre-filed': 'filed',
  filed: 'filed',
  qualified: 'qualified',
  'on ballot': 'on_ballot',
  withdrawn: 'withdrawn',
  withdrew: 'withdrawn',
  disqualified: 'disqualified',
};

function clean(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/gu, ' ').trim();
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function clusterPdfRows(
  items: readonly PositionedPdfItem[],
  yTolerance = 3,
): PositionedPdfItem[][] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const clusters: { y: number; items: PositionedPdfItem[] }[] = [];
  for (const item of sorted) {
    const str = clean(item.str);
    if (str === '') continue;
    const last = clusters[clusters.length - 1];
    if (last !== undefined && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push({ ...item, str });
    } else {
      clusters.push({ y: item.y, items: [{ ...item, str }] });
    }
  }
  return clusters.map((c) => c.items.sort((a, b) => a.x - b.x));
}

/** Matches a Pasco municipality heading while keeping `New Port Richey` and `Port Richey` distinct. */
export function matchPascoMunicipality(line: string): PascoMunicipality | null {
  for (const entry of MUNICIPALITY_PATTERNS) {
    if (entry.re.test(line)) return entry.name;
  }
  return null;
}

function parseSeatFromHeading(text: string): {
  readonly office: string;
  readonly seat: string | null;
} {
  const cleaned = clean(text);
  const multiSeat = /\b(Seats?\s+\d+(?:\s*(?:and|&|,)\s*\d+)*)\b/iu.exec(cleaned);
  if (multiSeat?.[1]) {
    const office =
      clean(cleaned.replace(multiSeat[0], '').replace(/[-–—,:]+$/u, '')) || 'Council Member';
    return { office, seat: multiSeat[1] };
  }
  const singleSeat = /\b(Seat\s+\d+|Group\s+\d+|District\s+\d+)\b/iu.exec(cleaned);
  if (singleSeat?.[1]) {
    const office =
      clean(cleaned.replace(singleSeat[0], '').replace(/[-–—,:]+$/u, '')) || 'Council Member';
    return { office, seat: singleSeat[1] };
  }
  return { office: cleaned, seat: null };
}

function buildContestKey(
  municipality: PascoMunicipality,
  office: string,
  seat: string | null,
): string {
  return [municipality, office, seat ?? ''].map((part) => clean(part).toLowerCase()).join('|');
}

function mapPascoStatus(raw: string): CandidacyStatusFromFiling | null {
  const key = clean(raw).toLowerCase();
  if (key === '') return null;
  if (Object.hasOwn(STATUS_MAP, key)) return STATUS_MAP[key] ?? null;
  for (const [label, mapped] of Object.entries(STATUS_MAP)) {
    if (key.includes(label)) return mapped;
  }
  return null;
}

function isSeatOrOfficeHeading(line: string): boolean {
  return /\b(?:mayor|city\s+council|town\s+commission|commissioner|council\s*member|council\s+seat|seats?\s+\d+)\b/iu.test(
    line,
  );
}

/**
 * Coordinate-aware parser for Pasco County `Tot2027M.pdf` municipal candidate PDF pages.
 * - Reads ONLY candidate names from the candidate column (~x124) when status (~x487) is present.
 * - Never reads the campaign treasurer column as a candidate.
 * - Resets cleanly on every municipality and seat heading (including page 2 headings without a
 *   repeated column header).
 * - Preserves `NPA` strictly as `rawPartyCode: 'NPA'` with `party: null`.
 * - Preserves explicit no-candidate watch rows (`impliesVacancy: false`) and Dade City's
 *   no-election notice.
 */
export function parsePascoMunicipalPdfPages(
  pages: readonly (readonly PositionedPdfItem[])[],
  options: ParsePascoMunicipalOptions = {},
): ParsePascoMunicipalResult {
  const electionDate = options.electionDate ?? PASCO_2027_ELECTION_DATE;
  const editionDate = options.editionDate ?? '2026-12-10';
  const sourceUrl = options.sourceUrl ?? PASCO_MUNICIPAL_PDF_URL;
  const bands: PascoColumnBands = {
    ...DEFAULT_PASCO_COLUMN_BANDS,
    ...options.columns,
  };

  let currentMunicipality: PascoMunicipality | null = null;
  let currentOffice: string | null = null;
  let currentSeat: string | null = null;

  const candidates: PascoCandidateRow[] = [];
  const noCandidateWatches: PascoNoCandidateWatch[] = [];
  const noElectionNotices: PascoNoElectionNotice[] = [];
  let skippedContactRows = 0;

  for (const page of pages) {
    for (const row of clusterPdfRows(page)) {
      const fullLine = clean(row.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      // Skip repeated table header rows (`Candidate  Treasurer  Party  Status`) and page furniture.
      if (
        /^(?:pasco\s+county|supervisor\s+of\s+elections|list\s+of\s+municipal\s+candidates|page\s+\d+|municipal\s+elections)/iu.test(
          fullLine,
        ) ||
        (/\bcandidate\b/iu.test(fullLine) && /\bstatus\b/iu.test(fullLine))
      ) {
        continue;
      }

      // Check for a status token in the status column (~x487) BEFORE heading detection.
      const statusText = clean(
        row
          .filter((it) => it.x >= bands.statusMinX)
          .map((it) => it.str)
          .join(' '),
      );
      const mappedStatus = mapPascoStatus(statusText);

      // 1. Municipality heading — resets municipality, office, and seat context cleanly!
      if (mappedStatus === null) {
        const matchedMuni = matchPascoMunicipality(fullLine);
        if (matchedMuni !== null) {
          currentMunicipality = matchedMuni;
          currentOffice = null;
          currentSeat = null;

          // Inline no-election notice (e.g., `Dade City - No Municipal Election in 2027`).
          if (/\bno\s+(?:municipal\s+)?election\b/iu.test(fullLine)) {
            noElectionNotices.push({
              kind: 'no_election_notice',
              municipality: currentMunicipality,
              noticeText: fullLine,
              electionDate,
              editionDate,
              sourceUrl,
            });
            continue;
          }

          // Inline seat/office after municipality name (e.g., `Zephyrhills - Mayor` or `St. Leo - Seats 2 and 4`).
          const muniPattern = MUNICIPALITY_PATTERNS.find((m) => m.name === matchedMuni);
          const remainder = clean(
            (muniPattern ? fullLine.replace(muniPattern.re, '') : fullLine).replace(
              /^[\s–—:-]+/u,
              '',
            ),
          );
          if (remainder !== '' && isSeatOrOfficeHeading(remainder)) {
            const parsedSeat = parseSeatFromHeading(remainder);
            currentOffice = parsedSeat.office;
            currentSeat = parsedSeat.seat;
          }
          continue;
        }
      }

      if (currentMunicipality === null) continue;

      // 2. Standalone no-election notice under an active municipality (e.g., Dade City).
      if (mappedStatus === null && /\bno\s+(?:municipal\s+)?election\b/iu.test(fullLine)) {
        noElectionNotices.push({
          kind: 'no_election_notice',
          municipality: currentMunicipality,
          noticeText: fullLine,
          electionDate,
          editionDate,
          sourceUrl,
        });
        continue;
      }

      // 3. Explicit no-candidate watch row (e.g., `No candidates filed` / `No Candidates` under
      // San Antonio Commissioner or St. Leo Seats 2 and 4). Empty list != vacancy!
      if (
        mappedStatus === null &&
        /\bno\s+candidates?(?:\s+(?:have\s+)?(?:pre-?)?filed|\s+at\s+this\s+time|\s+qualified)?\b/iu.test(
          fullLine,
        )
      ) {
        const office = currentOffice ?? 'Municipal Office';
        noCandidateWatches.push({
          kind: 'no_candidate_watch',
          municipality: currentMunicipality,
          office,
          seat: currentSeat,
          contestKey: buildContestKey(currentMunicipality, office, currentSeat),
          noticeText: fullLine,
          impliesVacancy: false,
          electionDate,
          editionDate,
          sourceUrl,
        });
        continue;
      }

      // 4. Seat / Office heading (including page-2 headings without repeated column header!).
      if (mappedStatus === null && isSeatOrOfficeHeading(fullLine)) {
        const parsedSeat = parseSeatFromHeading(fullLine);
        currentOffice = parsedSeat.office;
        currentSeat = parsedSeat.seat;
        continue;
      }

      // 5. Candidate row: read ONLY candidate column (~x124) when status (~x487) is valid.
      // Campaign treasurer items sit strictly outside `[candidateMinX, candidateMaxX)` and are NEVER read!
      if (mappedStatus !== null && currentOffice !== null) {
        const candidateName = clean(
          row
            .filter((it) => it.x >= bands.candidateMinX && it.x < bands.candidateMaxX)
            .map((it) => it.str)
            .join(' '),
        );
        if (candidateName === '') continue;
        if (looksPersonal(candidateName)) {
          skippedContactRows += 1;
          continue;
        }

        const rawPartyCode =
          clean(
            row
              .filter((it) => it.x >= bands.partyMinX && it.x <= bands.partyMaxX)
              .map((it) => it.str)
              .join(' '),
          ) || null;
        // Preserve NPA strictly as a raw filing code only; never infer nonpartisan law or affiliation.
        const party =
          rawPartyCode === null || rawPartyCode.toUpperCase() === 'NPA'
            ? null
            : rawPartyCode.toUpperCase() === 'DEM'
              ? 'democratic'
              : rawPartyCode.toUpperCase() === 'REP'
                ? 'republican'
                : null;

        candidates.push({
          kind: 'candidate',
          municipality: currentMunicipality,
          office: currentOffice,
          seat: currentSeat,
          contestKey: buildContestKey(currentMunicipality, currentOffice, currentSeat),
          candidateName,
          normalizedName: normaliseRawName(candidateName),
          rawPartyCode,
          party,
          rawStatus: statusText,
          status: mappedStatus,
          electionDate,
          editionDate,
          sourceUrl,
        });
      }
    }
  }

  return {
    candidates,
    noCandidateWatches,
    noElectionNotices,
    events: [...candidates, ...noCandidateWatches, ...noElectionNotices],
    skippedContactRows,
  };
}

// ---------------------------------------------------------------------------
// Monotonic Edition Merger
// ---------------------------------------------------------------------------

export type PascoMunicipalEdition = {
  readonly editionDate: string;
  readonly sourceUrl: string;
  readonly candidates: readonly PascoCandidateRow[];
};

export type MergedPascoCandidate = {
  readonly candidate: PascoCandidateRow;
  readonly firstObservedEdition: string;
  readonly lastObservedEdition: string;
  readonly retainedFromLaterEdition: boolean;
  readonly reviewFlags: readonly string[];
};

export type MergePascoEditionsResult = {
  readonly candidates: readonly MergedPascoCandidate[];
  readonly shrinkageReviewKeys: readonly string[];
  readonly editionOrder: readonly string[];
};

/**
 * Monotonic edition merger for Pasco municipal candidate lists.
 * Compares `(editionDate, contestKey, normalizedName)` chronologically so an older edition
 * (e.g. December 10 with 9 candidates) NEVER erases a later edition's candidate (10th candidate),
 * and any silent disappearance in a later edition without an affirmative `withdrawn` or
 * `disqualified` event is retained under review (`edition_shrinkage_without_event`).
 */
export function mergePascoMunicipalEditions(
  editions: readonly PascoMunicipalEdition[],
): MergePascoEditionsResult {
  const ordered = [...editions].sort(
    (a, b) => byteOrder(a.editionDate, b.editionDate) || byteOrder(a.sourceUrl, b.sourceUrl),
  );
  const latestEditionDate = ordered[ordered.length - 1]?.editionDate ?? '';

  type State = {
    candidate: PascoCandidateRow;
    firstObservedEdition: string;
    lastObservedEdition: string;
    reviewFlags: Set<string>;
  };

  const merged = new Map<string, State>();

  for (const edition of ordered) {
    const presentInThisEdition = new Set<string>();

    for (const cand of edition.candidates) {
      const key = `${cand.contestKey}|${cand.normalizedName}`;
      presentInThisEdition.add(key);
      const existing = merged.get(key);
      if (existing === undefined) {
        merged.set(key, {
          candidate: cand,
          firstObservedEdition: edition.editionDate,
          lastObservedEdition: edition.editionDate,
          reviewFlags: new Set<string>(),
        });
      } else if (edition.editionDate >= existing.lastObservedEdition) {
        existing.candidate = cand;
        existing.lastObservedEdition = edition.editionDate;
      }
    }

    // If a previously seen active candidate is absent from a strictly newer edition without an
    // affirmative withdrawal/disqualification event, keep the candidate and flag shrinkage!
    for (const [key, state] of merged.entries()) {
      if (
        edition.editionDate > state.lastObservedEdition &&
        !presentInThisEdition.has(key) &&
        state.candidate.status !== 'withdrawn' &&
        state.candidate.status !== 'disqualified'
      ) {
        state.reviewFlags.add('edition_shrinkage_without_event');
      }
    }
  }

  const shrinkageReviewKeys: string[] = [];
  const results: MergedPascoCandidate[] = [];
  for (const [key, state] of [...merged.entries()].sort((a, b) => byteOrder(a[0], b[0]))) {
    const flags = [...state.reviewFlags].sort(byteOrder);
    if (flags.includes('edition_shrinkage_without_event')) {
      shrinkageReviewKeys.push(key);
    }
    results.push({
      candidate: state.candidate,
      firstObservedEdition: state.firstObservedEdition,
      lastObservedEdition: state.lastObservedEdition,
      retainedFromLaterEdition: state.lastObservedEdition === latestEditionDate,
      reviewFlags: flags,
    });
  }

  return {
    candidates: results,
    shrinkageReviewKeys,
    editionOrder: ordered.map((e) => e.editionDate),
  };
}

// ---------------------------------------------------------------------------
// Zephyrhills Municipal Charter Calendar & Vacancy Clock Validator
// ---------------------------------------------------------------------------

export type ZephyrhillsPetitionWindowInput = {
  readonly electionDate: string;
  readonly qualifyingOpensOn: string;
  readonly qualifyingClosesOn: string;
  readonly signatureLimitDaysBeforeElection?: number;
};

export type ZephyrhillsPetitionWindowCheck = {
  readonly electionDate: string;
  readonly charterPetitionDeadline: string;
  readonly qualifyingOpensOn: string;
  readonly qualifyingClosesOn: string;
  readonly overlapRequiresClerkClarification: boolean;
  readonly holdPublicGuidance: boolean;
  readonly citation: 'Zephyrhills Charter § 51.041';
  readonly reviewNote: string;
};

/**
 * Validates Zephyrhills Charter § 51.041 (60-day petition signature limit before the municipal
 * election -> Feb 12, 2027 for April 13, 2027) against Pasco County's noon-to-noon qualifying
 * window (Feb 9–16, 2027) and flags overlaps for clerk clarification before publishing guidance.
 */
export function validateZephyrhillsPetitionWindow(
  input: ZephyrhillsPetitionWindowInput,
): ZephyrhillsPetitionWindowCheck {
  if (
    !IsoDateSchema.safeParse(input.electionDate).success ||
    !IsoDateSchema.safeParse(input.qualifyingOpensOn).success ||
    !IsoDateSchema.safeParse(input.qualifyingClosesOn).success
  ) {
    throw new RangeError('Zephyrhills petition window validator requires valid ISO dates');
  }
  const limitDays = input.signatureLimitDaysBeforeElection ?? 60;
  const charterPetitionDeadline = addDays(input.electionDate, -limitDays);
  const overlap =
    charterPetitionDeadline >= input.qualifyingOpensOn &&
    charterPetitionDeadline <= input.qualifyingClosesOn;

  return {
    electionDate: input.electionDate,
    charterPetitionDeadline,
    qualifyingOpensOn: input.qualifyingOpensOn,
    qualifyingClosesOn: input.qualifyingClosesOn,
    overlapRequiresClerkClarification: overlap,
    holdPublicGuidance: overlap,
    citation: 'Zephyrhills Charter § 51.041',
    reviewNote: overlap
      ? `Charter § 51.041 60-day signature deadline (${charterPetitionDeadline}) falls inside Pasco qualifying (${input.qualifyingOpensOn} to ${input.qualifyingClosesOn}); confirm operative petition cutoff with City Clerk before publishing public guidance.`
      : `Charter § 51.041 signature deadline (${charterPetitionDeadline}) does not overlap Pasco qualifying (${input.qualifyingOpensOn} to ${input.qualifyingClosesOn}).`,
  };
}

export type ZephyrhillsVacancyInput = {
  readonly office: 'mayor' | 'council';
  readonly vacancyDate: string;
  readonly nextRegularElectionDate: string;
  readonly remainingCouncilMembers?: number;
};

export type ZephyrhillsVacancyClock = {
  readonly office: 'mayor' | 'council';
  readonly citation: 'Zephyrhills Charter § 32.02' | 'Zephyrhills Charter § 51.043';
  readonly mechanism:
    'special_election_30_60_days' | 'special_election_60_90_days' | 'next_regular_election';
  readonly windowEarliest: string | null;
  readonly windowLatest: string | null;
  readonly interimActingMayorRequired: boolean;
  readonly quorumRestorationWatch: boolean;
};

function monthsBetweenApprox(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  return (e - s) / (86_400_000 * 30.4375);
}

/**
 * Computes Zephyrhills separate mayoral (§ 32.02) and city council (§ 51.043) vacancy clocks.
 * - Mayor with no regular election within 6 months -> 30–60 day special election + interim acting mayor.
 * - Council > 6 months before regular election -> 60–90 day special election; <= 6 months -> regular election.
 * - Council membership < 3 -> triggers quorum restoration watch.
 */
export function zephyrhillsVacancyClock(input: ZephyrhillsVacancyInput): ZephyrhillsVacancyClock {
  const monthsOut = monthsBetweenApprox(input.vacancyDate, input.nextRegularElectionDate);
  const moreThanSixMonths = monthsOut > 6;

  if (input.office === 'mayor') {
    return {
      office: 'mayor',
      citation: 'Zephyrhills Charter § 32.02',
      mechanism: moreThanSixMonths ? 'special_election_30_60_days' : 'next_regular_election',
      windowEarliest: moreThanSixMonths ? addDays(input.vacancyDate, 30) : null,
      windowLatest: moreThanSixMonths ? addDays(input.vacancyDate, 60) : null,
      interimActingMayorRequired: true,
      quorumRestorationWatch: false,
    };
  }

  const quorumWatch =
    input.remainingCouncilMembers !== undefined && input.remainingCouncilMembers < 3;
  return {
    office: 'council',
    citation: 'Zephyrhills Charter § 51.043',
    mechanism: moreThanSixMonths ? 'special_election_60_90_days' : 'next_regular_election',
    windowEarliest: moreThanSixMonths ? addDays(input.vacancyDate, 60) : null,
    windowLatest: moreThanSixMonths ? addDays(input.vacancyDate, 90) : null,
    interimActingMayorRequired: false,
    quorumRestorationWatch: quorumWatch,
  };
}
