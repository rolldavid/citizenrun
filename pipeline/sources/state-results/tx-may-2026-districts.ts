// Texas May 2, 2026 official county canvass results for special-purpose districts
// (Montgomery, Hays, Galveston, Collin, Waller, and Tarrant counties).
//
// Delegated to `county-canvass-pdf.ts` (without modifying that shared parser) with Texas
// district-specific guards:
// - Galveston prints "Election Night Tally" alongside "Official Results": accepts ONLY when
//   "Official Results" is present and rejects pure Election Night / Unofficial / Preliminary PDFs.
// - Collin's Golden Ranch MUD had zero votes cast: any contest with zero total votes cast is
//   withheld as `no_votes_cast` with zero winners emitted.
// - Waller's copy (`brookshiremwd1.org`) is an image-only scan: detects empty text extraction
//   gracefully as `scan_ocr_needed` and supports pre-extracted OCR / transcribed lines.
// - Tracks the 13 newly created districts (62 winners) separately so they are not mis-matched
//   onto existing Census units until their district units are created.
import type { RunContext } from '../../lib/runner.ts';
import { isPdfBytes } from '../state-local-rosters/batch23-shared.ts';
import {
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  parseCountyCanvassLines,
} from './county-canvass-pdf.ts';
import type {
  CanvassCertificationCheck,
  CanvassContestRecord,
  WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { downloadExport } from './store.ts';
import { ResultsFetchError, ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['tx-may-2026-districts'] as const;

export const TX_MAY_2026_SOURCE_ID = SOURCE_IDS[0];
export const TX_MAY_2026_ELECTION_DATE = '2026-05-02';

export type TxMay2026CountyFile = {
  readonly county: string;
  readonly countyFips: string;
  readonly electionDate: string;
  readonly runDate: string;
  readonly url: string;
  readonly format: 'cumulative_pdf' | 'summary_pdf' | 'scan_pdf';
  /** Galveston prints "Election Night Tally" beside "Official Results" in its official PDF header. */
  readonly hasElectionNightCoHeader?: boolean;
  readonly expectedDistrictContests: number;
};

/** Official county canvass PDFs for the May 2, 2026 Texas uniform district election. */
export const TX_MAY_2026_COUNTY_FILES: readonly TxMay2026CountyFile[] = Object.freeze([
  {
    county: 'Montgomery',
    countyFips: '48339',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-05-11',
    url: 'https://elections.mctx.org/results/2026_May_Cumulative_Report.pdf',
    format: 'cumulative_pdf',
    expectedDistrictContests: 18,
  },
  {
    county: 'Hays',
    countyFips: '48209',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-05-08',
    url: 'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/results/2026/0502%20Uniform/Cumulative%20Results%2020260502%20Official.pdf',
    format: 'cumulative_pdf',
    expectedDistrictContests: 4,
  },
  {
    county: 'Galveston',
    countyFips: '48167',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-05-15',
    url: 'https://galvestonvotes.org/wp-content/uploads/2026/05/Cumulative-Results-5-15-2026-09-28-55-AM.pdf',
    format: 'cumulative_pdf',
    hasElectionNightCoHeader: true,
    expectedDistrictContests: 10,
  },
  {
    county: 'Collin',
    countyFips: '48085',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-05-12',
    url: 'https://www.collincountytx.gov/docs/default-source/elections/results-archive/may-2-2026---joint-election---summary-report----official-results.pdf?sfvrsn=fb14afa_8',
    format: 'summary_pdf',
    expectedDistrictContests: 5,
  },
  {
    county: 'Waller',
    countyFips: '48473',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-05-06',
    url: 'https://brookshiremwd1.org/documents/1375/May_2_2026_Joint_Uniform_Official_Cumulative_Results__Road_Fac_Bond_Election__05-02-2026__1_.pdf',
    format: 'scan_pdf',
    expectedDistrictContests: 4,
  },
  {
    county: 'Tarrant',
    countyFips: '48439',
    electionDate: TX_MAY_2026_ELECTION_DATE,
    runDate: '2026-06-16',
    url: 'https://www.tarrantcountytx.gov/content/dam/main/elections/2026/en26/reports/cumulative.pdf',
    format: 'cumulative_pdf',
    expectedDistrictContests: 2,
  },
]);

export type TxMay2026DistrictContestSpec = {
  readonly county: string;
  readonly board: string;
  readonly seatsOnBallot: number;
  readonly contested: boolean;
  /** True for the 13 newly created districts (62 winners) not yet present as Census units. */
  readonly isNewDistrict: boolean;
  /** True for Golden Ranch MUD where zero votes were cast. */
  readonly zeroVotesCast: boolean;
  readonly stateListFiledOn: string | null;
};

/** All 43 special-district contests across the six May 2, 2026 official county canvass reports. */
export const TX_MAY_2026_DISTRICT_CONTESTS: readonly TxMay2026DistrictContestSpec[] = Object.freeze(
  [
    // Hays (4)
    {
      county: 'Hays',
      board: 'County Line SUD',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-04-01',
    },
    {
      county: 'Hays',
      board: 'Headwaters MUD',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-03',
    },
    {
      county: 'Hays',
      board: 'La Cima MUD 1',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Hays',
      board: 'Reunion Ranch WCID',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-04',
    },
    // Montgomery (18)
    {
      county: 'Montgomery',
      board: 'East Montgomery County Improvement District, places 5 to 8',
      seatsOnBallot: 4,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-07-13',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County WCID 6',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Montgomery',
      board: 'Corinthian Point MUD 2',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-21',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 6',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-26',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 7',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-26',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 36',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-26',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 67',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-26',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 88',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-05',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 226A',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 235',
      seatsOnBallot: 4,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 245',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-23',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 246',
      seatsOnBallot: 4,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-23',
    },
    {
      county: 'Montgomery',
      board: 'Montgomery County MUD 251',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Montgomery',
      board: 'Porter MUD',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-19',
    },
    {
      county: 'Montgomery',
      board: 'River Plantation MUD',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-13',
    },
    {
      county: 'Montgomery',
      board: 'The Woodlands MUD 1',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-26',
    },
    {
      county: 'Montgomery',
      board: 'Woodridge MUD',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-23',
    },
    {
      county: 'Montgomery',
      board: 'Roman Forest PUD 3',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-04',
    },
    // Galveston (10)
    {
      county: 'Galveston',
      board: 'San Leon MUD',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-25',
    },
    {
      county: 'Galveston',
      board: 'Galveston County Consolidated Drainage District, positions 3 and 4',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-27',
    },
    {
      county: 'Galveston',
      board: 'Galveston County Drainage District 2, positions 2 and 3',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-01-29',
    },
    {
      county: 'Galveston',
      board: 'Galveston County Drainage District 2, position 1',
      seatsOnBallot: 1,
      contested: false,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-01-29',
    },
    {
      county: 'Galveston',
      board: 'Galveston County WCID 1 (Dickinson)',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-06-08',
    },
    {
      county: 'Galveston',
      board: 'Galveston County WCID 8',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-06',
    },
    {
      county: 'Galveston',
      board: 'Galveston County WCID 12',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-01-29',
    },
    {
      county: 'Galveston',
      board: 'WCID 19',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-27',
    },
    {
      county: 'Galveston',
      board: 'Galveston County MUD 69',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Galveston',
      board: 'Saint Barts MUD 1',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    // Collin (5)
    {
      county: 'Collin',
      board: 'Seis Lagos Utility District',
      seatsOnBallot: 2,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Collin',
      board: 'Bainbridge MUD',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-19',
    },
    {
      county: 'Collin',
      board: 'Golden Ranch MUD',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: true,
      stateListFiledOn: null,
    },
    {
      county: 'Collin',
      board: 'Seven Points MUD of Collin County 1',
      seatsOnBallot: 5,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: null,
    },
    {
      county: 'Collin',
      board: 'Southeast Collin County MUD 1',
      seatsOnBallot: 4,
      contested: false,
      isNewDistrict: true,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-23',
    },
    // Waller (4)
    {
      county: 'Waller',
      board: 'Willow Creek Farms MUD',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-04',
    },
    {
      county: 'Waller',
      board: 'Harris-Waller Counties MUD 3',
      seatsOnBallot: 3,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-03-02',
    },
    {
      county: 'Waller',
      board: 'Brookshire-Katy Drainage District, area 3',
      seatsOnBallot: 1,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-01-20',
    },
    {
      county: 'Waller',
      board: 'Brookshire-Katy Drainage District, areas 4 and 5',
      seatsOnBallot: 2,
      contested: false,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-01-20',
    },
    // Tarrant (2)
    {
      county: 'Tarrant',
      board: 'Trophy Club MUD 1, place 4',
      seatsOnBallot: 1,
      contested: true,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-06',
    },
    {
      county: 'Tarrant',
      board: 'Trophy Club MUD 1, places 3 and 5',
      seatsOnBallot: 2,
      contested: false,
      isNewDistrict: false,
      zeroVotesCast: false,
      stateListFiledOn: '2026-02-06',
    },
  ],
);

const TX_DISTRICT_CONTEST_RE =
  /\b(?:M\.?U\.?D\.?|Municipal\s+Utility\s+District|W\.?C\.?I\.?D\.?|Water\s+Control\s+(?:and|&)\s+Improvement\s+District|S\.?U\.?D\.?|Special\s+Utility\s+District|P\.?U\.?D\.?|Public\s+Utility\s+District|F\.?W\.?S\.?D\.?|Fresh\s+Water\s+Supply\s+District|Utility\s+District|Drainage\s+District|Improvement\s+District|Water\s+District|Water\s+Authority|Navigation\s+District|Hospital\s+District|Flood\s+Control\s+District)\b/iu;

const TX_NEW_DISTRICT_PATTERNS: readonly RegExp[] = [
  /\bLa\s+Cima\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
  /\bMontgomery\s+County\s+(?:WCID|Water\s+Control(?:\s+and|\s+&)\s+Improvement\s+District)\s*(?:No\.?\s*)?#?6\b/iu,
  /\bMontgomery\s+County\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?(?:226A|235|245|246|251)\b/iu,
  /\bGalveston\s+County\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?69\b/iu,
  /\b(?:Saint|St\.?)\s+Barts\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
  /\bBainbridge\s+(?:MUD|Municipal\s+Utility\s+District)\b/iu,
  /\bGolden\s+Ranch\s+(?:MUD|Municipal\s+Utility\s+District)\b/iu,
  /\bSeven\s+Points\s+(?:MUD|Municipal\s+Utility\s+District)\s+of\s+Collin\s+County\s*(?:No\.?\s*)?#?1\b/iu,
  /\bSoutheast\s+Collin\s+County\s+(?:MUD|Municipal\s+Utility\s+District)\s*(?:No\.?\s*)?#?1\b/iu,
];

/** True when a contest title names one of the 13 newly created May 2026 Texas districts. */
export function isTxMay2026NewDistrictContest(contestTitle: string): boolean {
  return TX_NEW_DISTRICT_PATTERNS.some((pattern) => pattern.test(contestTitle));
}

/** True when a canvass contest title is a Texas special-purpose district director/trustee contest. */
export function isTxSpecialDistrictContest(contestTitle: string): boolean {
  if (!TX_DISTRICT_CONTEST_RE.test(contestTitle)) return false;
  if (
    /\b(?:Proposition|Prop\.?\s+[A-Z0-9]|Bond|Tax\s+Rate|Maintenance\s+Tax|Confirmation\s+Only)\b/iu.test(
      contestTitle,
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Evaluates certification for a May 2, 2026 Texas county canvass PDF.
 * - Rejects any `UNOFFICIAL` or `PRELIMINARY` file unconditionally.
 * - For Galveston (which prints "Election Night Tally" beside "Official Results"), accepts ONLY
 *   when "Official Results" is explicitly printed in the report header and rejects pure Election
 *   Night tallies.
 * - Requires explicit official/certified certification across all six Texas counties.
 */
export function evaluateTxMay2026Certification(
  text: string,
  county?: string,
): CanvassCertificationCheck {
  const sample = text.slice(0, 6000);
  if (/\b(?:unofficial|semi-?official|incomplete|test\s+deck|sample\s+ballot)\b/iu.test(sample)) {
    return { accepted: false, certified: false, reason: 'rejected_unofficial' };
  }
  if (/\b(?:preliminary|draft\s+results?|unverified)\b/iu.test(sample)) {
    return { accepted: false, certified: false, reason: 'rejected_preliminary' };
  }
  const hasOfficial =
    /\bofficial\s+(?:results?|summary|canvass|final|cumulative|certified|election\s+results?)\b/iu.test(
      sample,
    ) || /\bcertified\s+(?:official|final|canvass|results?)\b/iu.test(sample);
  const hasElectionNight = /\belection\s+night\b/iu.test(sample);

  if (county?.toLowerCase() === 'galveston') {
    if (hasOfficial) {
      return { accepted: true, certified: true, reason: 'certified_official' };
    }
    return {
      accepted: false,
      certified: false,
      reason: hasElectionNight ? 'rejected_election_night' : 'rejected_unmarked',
    };
  }

  return evaluateCanvassCertification(text, { requireExplicitCertification: true });
}

export type TxMay2026WithheldReason =
  'no_votes_cast' | 'new_district_pending_unit' | WithheldCanvassContest['verification'];

export type TxMay2026WithheldContest = {
  readonly contestName: string;
  readonly reason: TxMay2026WithheldReason;
  readonly totalVotes: number;
  readonly tally: ContestTally;
};

export type TxMay2026CountyParseResult = {
  readonly county: string;
  readonly status: 'ok' | 'scan_ocr_needed' | 'rejected_certification';
  readonly certification: CanvassCertificationCheck;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly newDistrictTallies: readonly ContestTally[];
  readonly withheld: readonly TxMay2026WithheldContest[];
  readonly skippedNonDistrict: number;
};

/**
 * Parses extracted text lines from one of the six May 2, 2026 Texas county official canvass PDFs.
 * - Enforces Official-only certification (handling Galveston's "Election Night Tally" co-header).
 * - Filters to Texas special-district director contests (excluding propositions/cities/ISDs).
 * - Withholds zero-vote contests (e.g. Golden Ranch MUD where nobody voted) with zero winners.
 * - Separates the 13 newly created districts (62 winners) into `newDistrictTallies` so they wait
 *   for unit creation rather than mis-matching an existing district.
 */
export function parseTxMay2026CanvassLines(
  lines: readonly string[],
  options: {
    readonly county: string;
    readonly electionLabel?: string | undefined;
    readonly includeNewDistricts?: boolean | undefined;
  },
): TxMay2026CountyParseResult {
  const joined = lines.join('\n');
  if (joined.trim() === '') {
    return {
      county: options.county,
      status: 'scan_ocr_needed',
      certification: { accepted: false, certified: false, reason: 'rejected_unmarked' },
      tallies: [],
      contests: [],
      newDistrictTallies: [],
      withheld: [],
      skippedNonDistrict: 0,
    };
  }

  const cert = evaluateTxMay2026Certification(joined, options.county);
  if (!cert.accepted) {
    return {
      county: options.county,
      status: 'rejected_certification',
      certification: cert,
      tallies: [],
      contests: [],
      newDistrictTallies: [],
      withheld: [],
      skippedNonDistrict: 0,
    };
  }

  // Normalize Galveston's "Election Night Tally" co-header once Official Results is verified
  // and guard Texas district contest titles ending in a digit (e.g. "Positions 3 and 4",
  // "Place 4", "Area 3", "MUD 67") when immediately followed by a "Vote For" line so the
  // shared canvass parser never misreads the trailing seat/district number as a vote count.
  const normalizedLines = lines.map((line, i) => {
    let out =
      options.county.toLowerCase() === 'galveston'
        ? line.replace(/\belection\s+night\s+tally\b/giu, 'Official Results')
        : line;
    const nextLine = lines[i + 1] ?? '';
    if (
      isTxSpecialDistrictContest(out) &&
      /\b\d+\s*$/u.test(out) &&
      !/%/u.test(out) &&
      /^\s*(?:Vote\s+For|Elect)\b/iu.test(nextLine)
    ) {
      out = `${out} — Director`;
    }
    return out;
  });

  const parsed = parseCountyCanvassLines(normalizedLines, {
    sourceId: TX_MAY_2026_SOURCE_ID,
    jurisdictionText: `${options.county} County`,
    electionLabel: options.electionLabel ?? 'May 2, 2026 Uniform Election',
    requireExplicitCertification: false,
    skipBallotQuestions: true,
  });

  const tallies: ContestTally[] = [];
  const contests: CanvassContestRecord[] = [];
  const newDistrictTallies: ContestTally[] = [];
  const withheld: TxMay2026WithheldContest[] = [];
  let skippedNonDistrict = 0;

  for (const record of parsed.contests) {
    const title = record.tally.contestName;
    if (!isTxSpecialDistrictContest(title)) {
      skippedNonDistrict += 1;
      continue;
    }
    const candidateVotes = record.tally.candidates.reduce((sum, c) => sum + c.votes, 0);
    const totalVotes = candidateVotes + record.tally.writeInTotal;
    if (totalVotes <= 0) {
      withheld.push({
        contestName: title,
        reason: 'no_votes_cast',
        totalVotes: 0,
        tally: record.tally,
      });
      continue;
    }
    if (isTxMay2026NewDistrictContest(title)) {
      newDistrictTallies.push(record.tally);
      if (options.includeNewDistricts !== true) {
        withheld.push({
          contestName: title,
          reason: 'new_district_pending_unit',
          totalVotes,
          tally: record.tally,
        });
        continue;
      }
    }
    tallies.push(record.tally);
    contests.push(record);
  }

  for (const held of parsed.withheld) {
    if (!isTxSpecialDistrictContest(held.contestName)) continue;
    withheld.push({
      contestName: held.contestName,
      reason: held.verification,
      totalVotes: held.computedTotalVotes,
      tally: held.tally,
    });
  }

  return {
    county: options.county,
    status: 'ok',
    certification: cert,
    tallies,
    contests,
    newDistrictTallies,
    withheld,
    skippedNonDistrict,
  };
}

/**
 * Extracts text from a May 2, 2026 Texas county official canvass PDF and parses district contests.
 * Gracefully detects image-only scan PDFs (such as Waller County's copy on `brookshiremwd1.org`)
 * as `status: 'scan_ocr_needed'` when no text layer is present.
 */
export async function parseTxMay2026CanvassPdf(
  bytes: Uint8Array,
  options: {
    readonly county: string;
    readonly electionLabel?: string | undefined;
    readonly includeNewDistricts?: boolean | undefined;
  },
): Promise<TxMay2026CountyParseResult> {
  if (!isPdfBytes(bytes)) {
    throw new ResultsFormatError(TX_MAY_2026_SOURCE_ID, 'expected PDF bytes');
  }
  const lines = await extractCanvassPdfLines(bytes, { sourceId: TX_MAY_2026_SOURCE_ID });
  return parseTxMay2026CanvassLines(lines, options);
}

function countyForStoredExport(stored: StoredExport): string {
  const file = TX_MAY_2026_COUNTY_FILES.find(
    (entry) =>
      entry.url === stored.url ||
      stored.objectKey.toLowerCase().includes(entry.county.toLowerCase()),
  );
  return file?.county ?? 'Texas';
}

async function parseTxStoredBytes(
  raw: Uint8Array,
  county: string,
): Promise<TxMay2026CountyParseResult> {
  if (!isPdfBytes(raw)) {
    const text = Buffer.from(raw).toString('utf8');
    return parseTxMay2026CanvassLines(text.split(/\r?\n/u), { county });
  }
  return parseTxMay2026CanvassPdf(raw, { county });
}

/** State results source for the six May 2, 2026 Texas county official district canvass PDFs. */
export const SOURCE: StateResultsSource = {
  id: TX_MAY_2026_SOURCE_ID,
  state: 'TX',
  status: 'export',
  resolver: 'inventory',
  severalPerDate: true,
  countyScoped: true,
  backfillListedDates: true,
  certifiedLabel: 'Official Results',
  parserVersion: 1,

  listDates(): Promise<readonly string[]> {
    return Promise.resolve([TX_MAY_2026_ELECTION_DATE]);
  },

  expectedExportUrls(date: string): readonly string[] {
    if (date !== TX_MAY_2026_ELECTION_DATE) return [];
    return TX_MAY_2026_COUNTY_FILES.map((file) => file.url);
  },

  async fetchDate(
    ctx: RunContext,
    date: string,
    previous: StoredExport | null,
  ): Promise<StoredExport | null> {
    if (date !== TX_MAY_2026_ELECTION_DATE) return null;
    let first: StoredExport | null = null;
    let lastError: ResultsFetchError | null = null;
    for (const file of TX_MAY_2026_COUNTY_FILES) {
      try {
        const stored = await downloadExport(ctx, SOURCE, {
          date,
          url: file.url,
          fileName: `${file.countyFips}-${file.county.toLowerCase()}-${date}.pdf`,
          previous,
        });
        first ??= stored;
      } catch (error) {
        if (error instanceof ResultsFetchError) {
          lastError = error;
          continue;
        }
        throw error;
      }
    }
    if (first === null && lastError !== null) {
      throw lastError;
    }
    return first;
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const county = countyForStoredExport(stored);
    const parsed = await parseTxStoredBytes(raw, county);
    if (parsed.status === 'scan_ocr_needed') {
      // Image-only scan (e.g. Waller): return empty tallies cleanly rather than failing the state.
      return [];
    }
    if (parsed.status === 'rejected_certification') {
      throw new ResultsFormatError(
        TX_MAY_2026_SOURCE_ID,
        `${county}: rejected (${parsed.certification.reason})`,
      );
    }
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseTxStoredBytes(raw, 'Texas');
    if (parsed.status === 'scan_ocr_needed') return [];
    if (parsed.status === 'rejected_certification') {
      throw new ResultsFormatError(
        TX_MAY_2026_SOURCE_ID,
        `Texas: rejected (${parsed.certification.reason})`,
      );
    }
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const county = countyForStoredExport(stored);
      const parsed = await parseTxStoredBytes(raw, county);
      return (
        parsed.status === 'ok' && parsed.certification.accepted && parsed.certification.certified
      );
    } catch {
      return false;
    }
  },
};
