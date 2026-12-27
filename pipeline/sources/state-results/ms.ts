// Mississippi official results (`ms-sos-results`): parses official Mississippi judicial return
// tables and sample-ballot unopposed judicial notices (Supreme Court, Court of Appeals, Circuit
// Court, Chancery Court, and County Court). The Secretary of State's results index challenges
// automated requests, so this source remains offline (`robots`) and makes no network requests.
//
// Miss. Code Ann. § 23-15-981 requires a strict majority (> 50% of votes cast) to win a
// nonpartisan judicial election in November; any contest where no candidate exceeds 50% (or that
// appears on the December runoff ballot) is held empty until the certified runoff return is read.
import { parse as parseCsv } from 'csv-parse/sync';
import { ContestAccumulator, cleanCell, countCell, decodeText, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const SOURCE_IDS = ['ms-sos-results'] as const;

const SOURCE_ID = 'ms-sos-results';

/** September 2026 sample ballot URL listing unopposed and contested judicial seats. */
export const MS_2026_SAMPLE_BALLOT_URL =
  'https://www.sos.ms.gov/content/documents/Elections/2026/Sample%20Ballot%209-9-26.pdf';

/** December 1, 2026 runoff sample ballot URL identifying trial seats held for runoff. */
export const MS_2026_RUNOFF_BALLOT_URL =
  'https://www.sos.ms.gov/content/documents/Elections/2026/Run%20Off%20Sample%20Ballot%2012-1-2026.pdf';

const ORDINAL_WORDS: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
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
  twentieth: 20,
  'twenty-first': 21,
  'twenty-second': 22,
};

const PLACE_WORDS: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
};

const MS_JUDICIAL_RE =
  /\b(?:supreme\s+court|court\s+of\s+appeals|circuit(?:\s+court)?\s+judge|circuit\s+court|chancery(?:\s+court)?\s+judge|chancery\s+court|chancellor|county\s+court(?:\s+judge)?)\b/iu;

const NON_CANDIDATE_RE =
  /^(?:|total(?:\s+votes)?|over\s*votes?|under\s*votes?|blank(?:\s+votes?)?|ballots?\s+cast|no\s+candidate(?:\s+filed)?)$/iu;

function parseSmallNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const norm = raw.trim().toLowerCase().replace(/\s+/gu, '-');
  if (norm in ORDINAL_WORDS) return ORDINAL_WORDS[norm] ?? null;
  if (norm in PLACE_WORDS) return PLACE_WORDS[norm] ?? null;
  const m = /^0*(\d{1,2})(?:st|nd|rd|th)?$/u.exec(norm);
  if (!m?.[1]) return null;
  const n = Number(m[1]);
  return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

/** True when a contest heading names a Mississippi nonpartisan judicial office. */
export function isMsJudicialContest(contestName: string): boolean {
  return MS_JUDICIAL_RE.test(contestName);
}

/**
 * Canonical seat key for a Mississippi judicial contest so November returns, September sample
 * ballot entries, and December runoff headings match regardless of punctuation or ordinal style.
 * Returns `null` when the heading is not a recognized Mississippi judicial contest.
 */
export function msJudicialSeatKey(contestName: string): string | null {
  const text = contestName.toLowerCase().replace(/,/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!MS_JUDICIAL_RE.test(text)) return null;

  let court: string | null = null;
  if (/\bsupreme\s+court\b/u.test(text)) court = 'supreme-court';
  else if (/\bcourt\s+of\s+appeals\b/u.test(text)) court = 'court-of-appeals';
  else if (/\bcircuit\b/u.test(text)) court = 'circuit';
  else if (/\b(?:chancery|chancellor)\b/u.test(text)) court = 'chancery';
  else if (/\bcounty\s+court\b/u.test(text)) court = 'county-court';
  if (court === null) return null;

  if (court === 'county-court') {
    const ofCounty =
      /\bcounty\s+court(?:\s+judge)?\s+of\s+([a-z][a-z .'-]+?)(?:\s+county)?(?:\s+place|\s+position|\s+pos\.?|$)/u.exec(
        text,
      );
    const leadCounty = /^([a-z][a-z .'-]+?)\s+county\s+(?:county\s+)?court\b/u.exec(text);
    const county = (ofCounty?.[1] ?? leadCounty?.[1] ?? '').trim();
    const placeMatch = /\b(?:place|position|pos\.?)\s+([a-z0-9]+)\b/u.exec(text);
    const place = parseSmallNumber(placeMatch?.[1]);
    return county === ''
      ? null
      : `county-court|${county}${place !== null ? `|p${String(place)}` : ''}`;
  }

  const subFull = /\bsub-?district\s+0*(\d{1,2})-0*(\d{1,2})\b/u.exec(text);
  let district: number | null = subFull?.[1] ? Number(subFull[1]) : null;
  let subdistrict: string | null =
    subFull?.[1] && subFull[2]
      ? `${String(Number(subFull[1]))}-${String(Number(subFull[2]))}`
      : null;

  if (district === null) {
    const distAfter = /\b(?:district|dist\.?)\s+([a-z0-9-]+)\b/u.exec(text);
    district = parseSmallNumber(distAfter?.[1]);
    if (district === null) {
      const distBefore =
        /\b([a-z0-9-]+)\s+(?:judicial\s+|circuit\s+|chancery\s+|court\s+)*district\b/u.exec(text);
      district = parseSmallNumber(distBefore?.[1]);
    }
  }
  if (district === null) return null;

  if (subdistrict === null) {
    const subOnly = /\bsub-?district\s+0*(\d{1,2})\b/u.exec(text);
    if (subOnly?.[1]) {
      subdistrict = `${String(district)}-${String(Number(subOnly[1]))}`;
    }
  }

  const placeMatch = /\b(?:place|position|pos\.?)\s+([a-z0-9]+)\b/u.exec(text);
  const place = parseSmallNumber(placeMatch?.[1]);

  const parts = [court, `d${String(district)}`];
  if (subdistrict !== null) parts.push(`sub${subdistrict}`);
  if (place !== null) parts.push(`p${String(place)}`);
  return parts.join('|');
}

/**
 * True when a Mississippi judicial tally requires a runoff under Miss. Code Ann. § 23-15-981
 * (no candidate received a strict majority, > 50% of total votes cast, or top candidates tied).
 * Contests requiring a runoff must remain empty until the certified runoff result is read.
 */
export function requiresMsJudicialRunoff(
  tally: Pick<ContestTally, 'contestName' | 'electionLabel' | 'candidates' | 'writeInTotal'>,
): boolean {
  if (!isMsJudicialContest(tally.contestName)) return false;
  if (tally.electionLabel !== null && /\brun-?off\b/iu.test(tally.electionLabel)) {
    return false;
  }
  const active = tally.candidates.filter((c) => !c.writeIn);
  if (active.length === 0) return false;
  const totalVotes = tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;
  if (totalVotes <= 0) return active.length > 1;
  const sorted = [...active].sort((a, b) => b.votes - a.votes);
  const top = sorted[0]?.votes ?? 0;
  const second = sorted[1]?.votes ?? 0;
  if (sorted.length > 1 && top === second) return true;
  return top * 2 <= totalVotes;
}

/**
 * Extracts canonical judicial seat keys from Mississippi December runoff sample-ballot text.
 * Every seat returned here advanced to the runoff and must be held empty on November returns.
 */
export function parseMsRunoffBallotText(text: string): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const rawLine of text.split(/\r?\n/u)) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '' || !isMsJudicialContest(line)) continue;
    const key = msJudicialSeatKey(line);
    if (key !== null) keys.add(key);
  }
  return keys;
}

export type MsSampleBallotJudicialSeat = {
  readonly contestName: string;
  readonly seatKey: string;
  readonly candidates: readonly string[];
};

export type MsSampleBallotParseResult = {
  readonly unopposed: readonly MsSampleBallotJudicialSeat[];
  readonly contested: readonly MsSampleBallotJudicialSeat[];
  readonly runoffHeld: readonly MsSampleBallotJudicialSeat[];
};

const BALLOT_NOISE_RE =
  /^(?:vote\s+for\s+\d+|nonpartisan\s+judicial\s+election|sample\s+ballot|general\s+election|official\s+ballot|page\s+\d+(?:\s+of\s+\d+)?|write-?in|_{3,}|-{3,})$/iu;

/**
 * Parses text extracted from a Mississippi sample ballot (`Sample Ballot 9-9-26.pdf`), separating
 * sole-candidate (unopposed) judicial seats from contested seats and explicitly holding any seat
 * present in `runoffSeatKeys` empty.
 */
export function parseMsUnopposedJudicialBallot(
  text: string,
  runoffSeatKeys: ReadonlySet<string> = new Set(),
): MsSampleBallotParseResult {
  const unopposed: MsSampleBallotJudicialSeat[] = [];
  const contested: MsSampleBallotJudicialSeat[] = [];
  const runoffHeld: MsSampleBallotJudicialSeat[] = [];

  let currentHeading: string | null = null;
  let currentKey: string | null = null;
  let currentCandidates: string[] = [];

  const flush = () => {
    if (currentHeading === null || currentKey === null) return;
    const seat: MsSampleBallotJudicialSeat = {
      contestName: currentHeading,
      seatKey: currentKey,
      candidates: [...currentCandidates],
    };
    if (runoffSeatKeys.has(currentKey)) {
      runoffHeld.push(seat);
    } else if (currentCandidates.length === 1) {
      unopposed.push(seat);
    } else if (currentCandidates.length > 1) {
      contested.push(seat);
    }
    currentHeading = null;
    currentKey = null;
    currentCandidates = [];
  };

  for (const rawLine of text.split(/\r?\n/u)) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '' || BALLOT_NOISE_RE.test(line)) continue;
    if (isMsJudicialContest(line)) {
      const key = msJudicialSeatKey(line);
      if (key !== null) {
        flush();
        currentHeading = line;
        currentKey = key;
        continue;
      }
    }
    if (currentKey !== null && !NON_CANDIDATE_RE.test(line)) {
      if (!currentCandidates.includes(line)) {
        currentCandidates.push(line);
      }
    }
  }
  flush();

  return { unopposed, contested, runoffHeld };
}

export type MsJudicialCsvResult = {
  readonly tallies: readonly ContestTally[];
  readonly runoffHeld: readonly ContestTally[];
  readonly contestCount: number;
};

type CsvRow = Record<string, string | undefined>;

function headerValue(row: CsvRow, names: readonly string[]): string {
  for (const name of names) {
    const val = row[name];
    if (val !== undefined) return cleanCell(val);
  }
  return '';
}

function buildContestHeading(
  office: string,
  district: string,
  subdistrict: string,
  place: string,
): string {
  const parts = [office];
  if (
    district !== '' &&
    !new RegExp(`\\b${district.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'iu').test(office)
  ) {
    parts.push(/^\d+$/u.test(district) ? `District ${district}` : district);
  }
  if (subdistrict !== '' && !office.toLowerCase().includes(subdistrict.toLowerCase())) {
    parts.push(/^\d+-\d+$/u.test(subdistrict) ? `Subdistrict ${subdistrict}` : subdistrict);
  }
  if (place !== '' && !/\b(?:place|position|pos\.?)\b/iu.test(office)) {
    parts.push(/^\d+$/u.test(place) ? `Place ${place}` : place);
  }
  return parts.join(', ').replace(/\s+/gu, ' ').trim();
}

/**
 * Parses official tabular Mississippi election return rows (CSV with `office`, `candidate`,
 * `votes`, and optional `county`, `district`, `subdistrict`, `place`, `party`, `election_label`).
 * Multi-county judicial districts are summed across counties; when place labels drift between
 * counties in typed files, `joinByCandidateSet` joins slices carrying the exact same candidate set
 * within the same court and district. Any judicial seat in `runoffSeatKeys` or failing the
 * Miss. Code Ann. § 23-15-981 strict-majority (> 50%) check is held in `runoffHeld` and excluded
 * from `tallies`.
 */
export function parseMsJudicialCsv(
  csvText: string,
  options?: {
    readonly electionLabel?: string | null;
    readonly runoffSeatKeys?: ReadonlySet<string>;
    readonly joinByCandidateSet?: boolean;
  },
): MsJudicialCsvResult {
  const trimmed = csvText.trim();
  if (trimmed === '') {
    throw new ResultsFormatError(SOURCE_ID, 'the Mississippi results file is empty');
  }
  let records: CsvRow[];
  try {
    records = parseCsv<CsvRow>(trimmed, {
      columns: (headers: string[]) => headers.map((h) => cleanCell(h).toLowerCase()),
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    throw new ResultsFormatError(SOURCE_ID, 'the Mississippi results file is not valid CSV');
  }
  if (records.length === 0) {
    throw new ResultsFormatError(SOURCE_ID, 'the Mississippi results file has no rows');
  }
  const first = records[0] ?? {};
  const keys = Object.keys(first);
  if (
    !keys.some((k) => k === 'office' || k === 'contest') ||
    !keys.some((k) => k === 'candidate' || k === 'choice') ||
    !keys.some((k) => k === 'votes' || k === 'total_votes')
  ) {
    throw new ResultsFormatError(
      SOURCE_ID,
      'the Mississippi results CSV is missing required office, candidate, or votes columns',
    );
  }

  const runoffSeatKeys = options?.runoffSeatKeys ?? new Set<string>();
  const defaultLabel = options?.electionLabel ?? null;
  const joinByCandidateSet = options?.joinByCandidateSet ?? true;

  const bySlice = new Map<
    string,
    { readonly acc: ContestAccumulator; readonly courtDistrict: string | null }
  >();

  for (const row of records) {
    const office = headerValue(row, ['office', 'contest']);
    const candidate = headerValue(row, ['candidate', 'choice']);
    const votesRaw = headerValue(row, ['votes', 'total_votes']);
    if (office === '' || candidate === '' || NON_CANDIDATE_RE.test(candidate)) continue;
    const votes = countCell(SOURCE_ID, votesRaw.replaceAll(',', ''));
    if (votes === null) {
      throw new ResultsFormatError(
        SOURCE_ID,
        'a Mississippi results row has a non-numeric vote count',
      );
    }
    const county = headerValue(row, ['county', 'jurisdiction']);
    const district = headerValue(row, ['district']);
    const subdistrict = headerValue(row, ['subdistrict']);
    const place = headerValue(row, ['place', 'position']);
    const rawParty = headerValue(row, ['party']);
    const partyText =
      rawParty === '' || /^non-?partisan$/iu.test(rawParty) || rawParty === 'NP' ? null : rawParty;
    const electionLabel = headerValue(row, ['election_label', 'election']) || defaultLabel;

    const heading = buildContestHeading(office, district, subdistrict, place);
    const seatKey = msJudicialSeatKey(heading);
    const courtDistrict = seatKey !== null ? seatKey.split('|').slice(0, 2).join('|') : null;
    const sliceKey =
      joinByCandidateSet && courtDistrict !== null && county !== ''
        ? `${heading}\u0000${county}`
        : `${seatKey ?? heading}\u0000${electionLabel ?? ''}`;

    let entry = bySlice.get(sliceKey);
    if (entry === undefined) {
      entry = {
        acc: new ContestAccumulator(heading, {
          districtText: district || null,
          partyText: null,
          electionLabel,
        }),
        courtDistrict,
      };
      bySlice.set(sliceKey, entry);
    }
    entry.acc.add({
      choice: candidate,
      namedWriteIn: null,
      partyText,
      votes,
      place: county || null,
      magnitude: 1,
    });
  }

  // Merge county slices belonging to the same court + district that share the exact same candidate
  // set (protects against place-number drift across counties in Mississippi multi-county districts).
  const merged: ContestAccumulator[] = [];
  const byCourtDistrict = new Map<string, ContestAccumulator[]>();
  for (const { acc, courtDistrict } of bySlice.values()) {
    if (joinByCandidateSet && courtDistrict !== null) {
      const group = byCourtDistrict.get(courtDistrict) ?? [];
      const same = group.find((other) => other.signature() === acc.signature());
      if (same !== undefined) {
        same.absorb(acc);
      } else {
        group.push(acc);
        byCourtDistrict.set(courtDistrict, group);
        merged.push(acc);
      }
    } else {
      merged.push(acc);
    }
  }

  const tallies: ContestTally[] = [];
  const runoffHeld: ContestTally[] = [];
  for (const acc of merged) {
    const tally = acc.tally(SOURCE_ID);
    const seatKey = msJudicialSeatKey(tally.contestName);
    if ((seatKey !== null && runoffSeatKeys.has(seatKey)) || requiresMsJudicialRunoff(tally)) {
      runoffHeld.push(tally);
      continue;
    }
    tallies.push(tally);
  }

  return {
    tallies: sortTallies(tallies),
    runoffHeld: sortTallies(runoffHeld),
    contestCount: merged.length,
  };
}

export const SOURCE: StateResultsSource = {
  id: SOURCE_ID,
  state: 'MS',
  status: 'robots',
  resolver: 'inventory',
  certifiedLabel: null,
  parserVersion: 1,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(null);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  parse(raw: Uint8Array, date: string): Promise<readonly ContestTally[]> {
    return Promise.resolve().then(() => {
      const label = date === '2026-11-03' ? 'General Election - November 3, 2026' : null;
      return parseMsJudicialCsv(decodeText(raw), { electionLabel: label }).tallies;
    });
  },
};
