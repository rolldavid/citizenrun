// Minnesota township Option B and Option D same-day election nullification guard:
// under Minn. Stat. 367.34, subd. 1 (Option B, appointed clerk/treasurer) and Minn. Stat. 367.36,
// subd. 1 (Option D, combining clerk and treasurer), when voters adopt the option on the same
// ballot that also elects the affected township officer, the election of that officer is null and
// void and the person elected shall not take office.
import { cleanCell } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const SOURCE_ID = 'mn-sos-results';
const MN_BALLOT_QUESTION_COLUMNS = 7;

/** Township officer roles that can be nullified by a same-day Option B or Option D vote. */
export type MnTownOfficerRole = 'clerk' | 'treasurer' | 'clerk-treasurer';

/** One row from Minnesota's 7-column semicolon-delimited `BallotQuestions.txt` file. */
export type MnBallotQuestionRow = {
  readonly countyCode: string;
  readonly officeId: string;
  readonly mcdCode: string | null;
  readonly schoolDistrictCode: string | null;
  readonly questionName: string;
  readonly questionTitle: string;
  readonly questionBody: string;
};

/** Classified township Option B / Option D ballot question directive. */
export type MnTownOptionSpec = {
  readonly kind: 'option_b' | 'option_d';
  readonly roles: readonly MnTownOfficerRole[];
  readonly contingentOnQ1: boolean;
};

/** One YES/NO ballot question outcome extracted from Minnesota's `local.txt`. */
export type MnTownQuestionVote = {
  readonly officeId: string;
  readonly mcdCode: string;
  readonly yesVotes: number;
  readonly noVotes: number;
  readonly passed: boolean;
};

/** One verified historical Minnesota township officer contest nullified by law on its ballot date. */
export type VerifiedVoidMnTownshipContest = {
  readonly date: string;
  readonly mcdCode: string;
  readonly censusKey: string;
  readonly role: MnTownOfficerRole;
  readonly statute: '367.34' | '367.36';
};

const TOWNSHIP_QUESTION_NAME_RE = /^town(?:ship)?\s+question\b/iu;

const ABANDON_OR_REPEAL_RE =
  /\babandon(?:ed|ing|ment)?\b|\brepeal(?:ed|ing)?\b|\bseparate the clerk and treasurer\b/iu;

// Non-resident / no-filer fallback authority (e.g. Danielson Township 2026) does not adopt Option B
// and does not nullify a same-day election of the township clerk or treasurer.
const NON_RESIDENT_FALLBACK_RE =
  /\bin the event that no one files\b|\bfrom outside the township\b|\boutside the town\b|\bnon[- ]?resident\b/iu;

const CONTINGENT_ON_Q1_RE =
  /\bif town question 1 is approved\b|\bcontingent on (?:the )?(?:simultaneous )?approval of (?:the )?option d\b|\bquestion no\.?\s*1 must be first adopted\b/iu;

const TRAILING_NOTE_SPLIT_RE =
  /\bnote\s*[-:]|\bapproval of (?:the )?option b(?:\s+questions?)?\s+(?:#\d+\s+)?is\s+contingent\b|\bin order for the board\b|\bminnesota statutes,?\s*sections?\s*367\./iu;

const OPTION_B_RE =
  /\boption\s+b\b|\boptional plan b\b|\bappoint(?:ment|ed|ing)?\b.{0,50}\b(?:clerk|treasurer)\b|\b(?:clerk|treasurer)(?:[-/ ]treasurer)?\b.{0,50}\bappointed position\b|\bmake the (?:town(?:ship)? )?(?:clerk|treasurer)(?:[-/ ]treasurer)? an appointed\b|\brevoke the election of the position of (?:clerk|treasurer)\b|\bchanging the (?:clerk|treasurer)(?:[-/ ]treasurer)? position from an elected position to an appointed\b/iu;

const OPTION_D_RE =
  /\boption\s+d\b|\bcombin(?:e|ing|ation)\b.{0,40}\b(?:offices? of )?(?:town(?:ship)? )?clerk\b.{0,20}\btreasurer\b|\bclerk[-/ ]treasurer combination of offices\b/iu;

const CLERK_TREASURER_CONTEST_RE = /\btown(?:ship)?\s+clerk\s*(?:[-/]|and|&)\s*treasurer\b/iu;
const CLERK_CONTEST_RE = /\btown(?:ship)?\s+clerk\b/iu;
const TREASURER_CONTEST_RE = /\btown(?:ship)?\s+treasurer\b/iu;

/**
 * Extracts the township clerk/treasurer officer role from a Minnesota contest heading, or `null`
 * for non-officer races (supervisors, city officers, county officers, school boards).
 */
export function extractMnTownOfficerRole(contestName: string): MnTownOfficerRole | null {
  if (CLERK_TREASURER_CONTEST_RE.test(contestName)) return 'clerk-treasurer';
  if (CLERK_CONTEST_RE.test(contestName)) return 'clerk';
  if (TREASURER_CONTEST_RE.test(contestName)) return 'treasurer';
  return null;
}

/**
 * Parses Minnesota's 7-column semicolon-delimited `BallotQuestions.txt` media file.
 * Empty files return `[]`; HTML responses or malformed rows throw `ResultsFormatError`.
 */
export function parseMnBallotQuestions(text: string): readonly MnBallotQuestionRow[] {
  const stripped = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const trimmed = stripped.trimStart();
  if (trimmed === '') return [];
  if (trimmed.startsWith('<')) {
    throw new ResultsFormatError(SOURCE_ID, 'the ballot questions file is HTML');
  }
  const lines = stripped.split(/\r?\n/u).filter((line) => line.trim() !== '');
  const rows: MnBallotQuestionRow[] = [];
  for (const line of lines) {
    const cells = line.split(';');
    if (cells.length < MN_BALLOT_QUESTION_COLUMNS) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'a ballot questions row does not have at least 7 semicolon fields',
      );
    }
    const countyCode = cleanCell(cells[0]);
    const officeId = cleanCell(cells[1]);
    const mcdCode = cleanCell(cells[2]) || null;
    const schoolDistrictCode = cleanCell(cells[3]) || null;
    const questionName = cleanCell(cells[4]);
    const questionTitle = cleanCell(cells[5]);
    const questionBody = cleanCell(cells.slice(6).join(';'));
    if (!/^\d+$/u.test(officeId) || questionName === '') {
      throw new ResultsFormatError(
        SOURCE_ID,
        'a ballot questions row is missing its office id or question name',
      );
    }
    rows.push({
      countyCode,
      officeId,
      mcdCode,
      schoolDistrictCode,
      questionName,
      questionTitle,
      questionBody,
    });
  }
  return rows;
}

/**
 * Classifies a Minnesota township ballot question to determine whether its passage voids a
 * same-day township clerk, treasurer, or combined clerk-treasurer election under Minn. Stat.
 * 367.34, subd. 1 (Option B) or 367.36, subd. 1 (Option D).
 */
export function classifyMnTownOptionQuestion(input: {
  readonly questionName?: string | undefined;
  readonly title: string;
  readonly body: string;
}): MnTownOptionSpec | null {
  if (
    input.questionName !== undefined &&
    input.questionName.trim() !== '' &&
    !TOWNSHIP_QUESTION_NAME_RE.test(input.questionName.trim())
  ) {
    return null;
  }
  const fullText = `${input.title} ${input.body}`.toLowerCase().replace(/\s+/gu, ' ').trim();
  if (fullText === '') return null;
  if (ABANDON_OR_REPEAL_RE.test(fullText)) return null;
  if (NON_RESIDENT_FALLBACK_RE.test(fullText)) return null;

  const contingentOnQ1 = CONTINGENT_ON_Q1_RE.test(fullText);
  const operative = fullText.split(TRAILING_NOTE_SPLIT_RE, 1)[0] ?? fullText;

  if (OPTION_B_RE.test(operative)) {
    const hasClerk = /\bclerk\b/u.test(operative);
    const hasTreasurer = /\btreasurer\b/u.test(operative);
    if (!hasClerk && !hasTreasurer) return null;
    const roles: MnTownOfficerRole[] =
      hasClerk && hasTreasurer
        ? ['clerk', 'clerk-treasurer', 'treasurer']
        : hasClerk
          ? ['clerk']
          : ['treasurer'];
    return { kind: 'option_b', roles, contingentOnQ1 };
  }

  if (OPTION_D_RE.test(operative)) {
    // Under Minn. Stat. 367.36, subd. 1, adopting Option D combines the offices and nullifies a
    // same-day treasurer election while keeping the elected clerk.
    return { kind: 'option_d', roles: ['treasurer'], contingentOnQ1 };
  }

  return null;
}

/**
 * Joins classified township option question specs with YES/NO vote outcomes for one election date,
 * returning the set of voided officer roles per 5-digit MCD code.
 */
export function resolveMnVoidedTownshipOffices(
  specs: readonly {
    readonly officeId: string;
    readonly mcdCode: string;
    readonly spec: MnTownOptionSpec;
  }[],
  votes: readonly MnTownQuestionVote[],
): ReadonlyMap<string, ReadonlySet<MnTownOfficerRole>> {
  const passedByKey = new Map<string, boolean>();
  const q1PassedByMcd = new Set<string>();
  for (const vote of votes) {
    passedByKey.set(`${vote.mcdCode}:${vote.officeId}`, vote.passed);
    if (vote.officeId === '4031' && vote.passed) {
      q1PassedByMcd.add(vote.mcdCode);
    }
  }

  const voided = new Map<string, Set<MnTownOfficerRole>>();
  for (const { officeId, mcdCode, spec } of specs) {
    if (passedByKey.get(`${mcdCode}:${officeId}`) !== true) continue;
    if (spec.contingentOnQ1 && !q1PassedByMcd.has(mcdCode)) continue;
    let roles = voided.get(mcdCode);
    if (roles === undefined) {
      roles = new Set<MnTownOfficerRole>();
      voided.set(mcdCode, roles);
    }
    for (const role of spec.roles) {
      roles.add(role);
    }
  }
  return voided;
}

/**
 * Removes township clerk/treasurer tallies whose same-day election was nullified by a passed
 * Option B or Option D question in that township (`unitCode`).
 */
export function filterVoidMnTownshipTallies(
  tallies: readonly ContestTally[],
  voidedByUnitCode: ReadonlyMap<string, ReadonlySet<MnTownOfficerRole>>,
): readonly ContestTally[] {
  if (voidedByUnitCode.size === 0) return tallies;
  return tallies.filter((tally) => {
    const unitCode = tally.unitCode ?? null;
    if (unitCode === null) return true;
    const voidRoles = voidedByUnitCode.get(unitCode);
    if (voidRoles === undefined) return true;
    const role = extractMnTownOfficerRole(tally.contestName);
    if (role === null) return true;
    return !voidRoles.has(role);
  });
}

/**
 * Verified historical Minnesota township officer contests nullified by same-day passage of
 * Option B (Minn. Stat. 367.34, subd. 1) or Option D (Minn. Stat. 367.36, subd. 1) in official
 * Minnesota Secretary of State `BallotQuestions.txt` and `local.txt` exports (2022, 2024, 2026).
 *
 * Used as a fallback when `local.txt` is processed without `BallotQuestions.txt` and as a
 * secondary defense in the Minnesota results contest map.
 */
export const MN_VERIFIED_VOID_TOWNSHIP_CONTESTS: readonly VerifiedVoidMnTownshipContest[] =
  Object.freeze([
    // 2022-11-08 (14 void contests: 9 named, 5 write-in-only)
    {
      date: '2022-11-08',
      mcdCode: '00280',
      censusKey: 'census:168518',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '03178',
      censusKey: 'census:167969',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '05338',
      censusKey: 'census:168085',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '05608',
      censusKey: 'census:186081',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '05608',
      censusKey: 'census:186081',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '07210',
      censusKey: 'census:168142',
      role: 'treasurer',
      statute: '367.36',
    },
    {
      date: '2022-11-08',
      mcdCode: '27962',
      censusKey: 'census:128887',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '29366',
      censusKey: 'census:167810',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '29366',
      censusKey: 'census:167810',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '31580',
      censusKey: 'census:168414',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '31922',
      censusKey: 'census:168425',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '41102',
      censusKey: 'census:106976',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '58216',
      censusKey: 'census:106977',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2022-11-08',
      mcdCode: '71716',
      censusKey: 'census:128805',
      role: 'clerk',
      statute: '367.34',
    },

    // 2024-11-05 (18 void contests: 9 named, 9 write-in-only)
    {
      date: '2024-11-05',
      mcdCode: '00280',
      censusKey: 'census:168518',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '07156',
      censusKey: 'census:106974',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '07156',
      censusKey: 'census:106974',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '17162',
      censusKey: 'census:168225',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '37916',
      censusKey: 'census:107010',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '39212',
      censusKey: 'census:190556',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '40022',
      censusKey: 'census:202017',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '42002',
      censusKey: 'census:167871',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '42002',
      censusKey: 'census:167871',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '46006',
      censusKey: 'census:168239',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '49250',
      censusKey: 'census:128845',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '49336',
      censusKey: 'census:168402',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '49336',
      censusKey: 'census:168402',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '58864',
      censusKey: 'census:129011',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '59548',
      censusKey: 'census:167940',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '59548',
      censusKey: 'census:167940',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2024-11-05',
      mcdCode: '64336',
      censusKey: 'census:168046',
      role: 'treasurer',
      statute: '367.36',
    },
    {
      date: '2024-11-05',
      mcdCode: '70780',
      censusKey: 'census:168275',
      role: 'treasurer',
      statute: '367.36',
    },

    // 2026-11-03 (26 void contests: 9 named, 17 write-in-only)
    {
      date: '2026-11-03',
      mcdCode: '01072',
      censusKey: 'census:168100',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '01441',
      censusKey: 'census:128857',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '04744',
      censusKey: 'census:107094',
      role: 'treasurer',
      statute: '367.36',
    },
    {
      date: '2026-11-03',
      mcdCode: '08344',
      censusKey: 'census:190574',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '11682',
      censusKey: 'census:167979',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '11818',
      censusKey: 'census:190613',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '11944',
      censusKey: 'census:190609',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '14356',
      censusKey: 'census:128974',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '14356',
      censusKey: 'census:128974',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '15328',
      censusKey: 'census:167990',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '17440',
      censusKey: 'census:208567',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '21878',
      censusKey: 'census:128954',
      role: 'clerk-treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '27044',
      censusKey: 'census:128934',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '29114',
      censusKey: 'census:128799',
      role: 'clerk-treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '33668',
      censusKey: 'census:106979',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '42300',
      censusKey: 'census:167715',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '43468',
      censusKey: 'census:128863',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '60790',
      censusKey: 'census:128842',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '63040',
      censusKey: 'census:167874',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '63652',
      censusKey: 'census:128933',
      role: 'treasurer',
      statute: '367.36',
    },
    {
      date: '2026-11-03',
      mcdCode: '64930',
      censusKey: 'census:128866',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '64930',
      censusKey: 'census:128866',
      role: 'treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '65434',
      censusKey: 'census:106978',
      role: 'clerk',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '68350',
      censusKey: 'census:107053',
      role: 'treasurer',
      statute: '367.36',
    },
    {
      date: '2026-11-03',
      mcdCode: '70780',
      censusKey: 'census:168275',
      role: 'clerk-treasurer',
      statute: '367.34',
    },
    {
      date: '2026-11-03',
      mcdCode: '71194',
      censusKey: 'census:107033',
      role: 'clerk',
      statute: '367.34',
    },
  ]);

const VOID_BY_CENSUS_KEY: ReadonlySet<string> = new Set(
  MN_VERIFIED_VOID_TOWNSHIP_CONTESTS.flatMap((entry) =>
    entry.role === 'clerk-treasurer'
      ? [
          `${entry.date}|${entry.censusKey}|clerk-treasurer`,
          `${entry.date}|${entry.censusKey}|clerk`,
          `${entry.date}|${entry.censusKey}|treasurer`,
        ]
      : [`${entry.date}|${entry.censusKey}|${entry.role}`],
  ),
);

/**
 * True when the given Minnesota township officer election on `electionDate` was rendered null and
 * void by a same-day Option B or Option D ballot question (Minn. Stat. 367.34 / 367.36).
 */
export function isVoidMnTownshipElectionByCensusKey(
  electionDate: string,
  censusKey: string,
  role: MnTownOfficerRole,
): boolean {
  return VOID_BY_CENSUS_KEY.has(`${electionDate}|${censusKey}|${role}`);
}

/**
 * Verified void township officer roles keyed by 5-digit MCD code for a historical election date,
 * used when `local.txt` is processed without a stored `BallotQuestions.txt` export.
 */
export function verifiedVoidMnTownshipRolesByDate(
  date: string,
): ReadonlyMap<string, ReadonlySet<MnTownOfficerRole>> {
  const byMcd = new Map<string, Set<MnTownOfficerRole>>();
  for (const entry of MN_VERIFIED_VOID_TOWNSHIP_CONTESTS) {
    if (entry.date !== date) continue;
    let roles = byMcd.get(entry.mcdCode);
    if (roles === undefined) {
      roles = new Set<MnTownOfficerRole>();
      byMcd.set(entry.mcdCode, roles);
    }
    roles.add(entry.role);
  }
  return byMcd;
}
