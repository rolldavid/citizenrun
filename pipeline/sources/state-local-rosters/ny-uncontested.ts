// New York Election Law § 6-160(2) uncontested primary and party-position derivation engine.
//
// Under N.Y. Election Law § 6-160(2), persons designated for uncontested party positions at a
// primary election (such as County Committee Member, State Committee Member, and Judicial
// Convention Delegates) are deemed elected without balloting. Persons designated for uncontested
// public offices at a primary election are deemed nominated for the general election without
// balloting and are NEVER seated as officeholders from primary designations.
//
// All personal contact and voter-registration fields (street addresses, phone numbers, emails,
// voter IDs) are stripped in memory immediately before parsing.
import { parse as parseCsv } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import { containsPii, normalizeContestKey, stripPiiRecord } from './unopposed-winners.ts';
import type { RejectedContest, UnopposedWinnerRecord, VacancySignal } from './unopposed-winners.ts';
import { countsOf, directoryRow, holderName } from './types.ts';
import type { DirectoryRead, DirectoryRow } from './types.ts';

export const SOURCE_IDS = ['ny-boe-uncontested'] as const;

export const NY_UNCONTESTED_PARTY_POSITIONS = {
  key: 'ny-boe-uncontested',
  name: 'New York County BOE Uncontested Party Positions (§ 6-160(2))',
  state: 'NY',
} as const;

export type NyUncontestedTarget = {
  readonly county: string;
  readonly url: string;
  readonly electionDate: string;
  readonly certificationDate: string;
  readonly contestedPrimaryContests?: readonly string[];
  readonly delimiter?: ',' | '\t';
};

const MAX_UNCONTESTED_BYTES = 8_000_000;

export const NY_ELECTION_LAW_6_160_BASIS = 'N.Y. Election Law § 6-160(2)';

export type NyContestCategory = 'party_position' | 'public_office';

export type NyMarginClassification = 'uncontested_without_balloting' | 'contested_ballot';

export type NyPrimaryNomination = {
  readonly county: string;
  readonly party: string;
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly electionDate: string;
  readonly candidateName: string;
  readonly statutoryBasis: string;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type NyUncontestedOptions = {
  readonly county: string;
  readonly electionDate: string;
  /** ISO date when the county BOE finalized/certified primary petitions and designations. */
  readonly certificationDate: string;
  /** ISO date when this candidate list snapshot was captured. */
  readonly snapshotDate: string;
  readonly sourceUrl: string;
  /** Optional contested primary contest keys or raw titles from the BOE's Contested Primary List. */
  readonly contestedPrimaryContests?: readonly string[];
  /** Optional delimiter override (`','` or `'\t'`); auto-detected if omitted. */
  readonly delimiter?: ',' | '\t';
};

export type NyUncontestedParseResult = {
  /** Party-position designees deemed elected without balloting under § 6-160(2). */
  readonly partyWinners: readonly UnopposedWinnerRecord[];
  /** Public-office primary designees deemed nominated (NOT seated) under § 6-160(2). */
  readonly publicOfficeNominations: readonly NyPrimaryNomination[];
  /** Unfilled or underfilled party-position seats. */
  readonly vacancies: readonly VacancySignal[];
  /** Contests refused due to active contestation, pre-certification snapshot, over-subscription, or PII. */
  readonly rejected: readonly RejectedContest[];
  /** Margin state by normalized contest key (`uncontested_without_balloting` vs `contested_ballot`). */
  readonly marginStates: ReadonlyMap<string, NyMarginClassification>;
  /** Count of PII columns stripped in memory before extraction. */
  readonly strippedPiiCount: number;
};

const PARTY_POSITION_RE =
  /\b(?:county\s+committee|state\s+committee|judicial\s+(?:convention\s+)?delegate|alternate\s+judicial\s+(?:convention\s+)?delegate|delegate\s+to\s+(?:the\s+)?judicial\s+(?:district\s+)?convention|district\s+leader)\b/iu;

const DISQUALIFIED_STATUS_RE =
  /\b(?:invalid|disqualified|declined|withdrawn|removed|ruled\s+off|insufficient|rejected|deceased)\b/iu;

const EXPLICIT_CONTESTED_STATUS_RE = /\bcontested\b/iu;

const PARTY_NORMALIZE: Readonly<Record<string, string>> = {
  d: 'democratic',
  dem: 'democratic',
  democratic: 'democratic',
  r: 'republican',
  rep: 'republican',
  republican: 'republican',
  c: 'conservative',
  con: 'conservative',
  conservative: 'conservative',
  w: 'working-families',
  wf: 'working-families',
  wfp: 'working-families',
  'working families': 'working-families',
  l: 'libertarian',
  lib: 'libertarian',
  libertarian: 'libertarian',
  g: 'green',
  grn: 'green',
  green: 'green',
};

function cleanCell(raw: string | undefined): string {
  return (raw ?? '').replace(/\s+/gu, ' ').trim();
}

function normalizeParty(raw: string): string | null {
  const key = cleanCell(raw).toLowerCase();
  if (key === '') return null;
  return PARTY_NORMALIZE[key] ?? key;
}

/** Classifies whether a New York primary contest is a party position elected on primary day or a public office nominated for the general. */
export function classifyNyPrimaryContest(officeTitle: string): NyContestCategory {
  return PARTY_POSITION_RE.test(officeTitle) ? 'party_position' : 'public_office';
}

function pickField(
  record: Readonly<Record<string, string>>,
  candidates: readonly string[],
): string {
  const lowered = new Map<string, string>();
  for (const [k, v] of Object.entries(record)) {
    lowered.set(
      k
        .replace(/^\uFEFF/u, '')
        .trim()
        .toLowerCase(),
      v,
    );
  }
  for (const name of candidates) {
    const val = lowered.get(name);
    if (val !== undefined && cleanCell(val) !== '') return cleanCell(val);
  }
  return '';
}

function composeSeat(record: Readonly<Record<string, string>>): string | null {
  const direct = pickField(record, ['seat', 'district', 'subdistrict', 'ward/ed', 'ad/ed']);
  const ad = pickField(record, ['ad', 'assembly district', 'assembly_district']);
  const ed = pickField(record, ['ed', 'election district', 'election_district']);
  if (ad !== '' && ed !== '') {
    return `AD ${ad} ED ${ed}`;
  }
  if (ed !== '') {
    return `ED ${ed}`;
  }
  if (ad !== '') {
    return `AD ${ad}`;
  }
  return direct === '' ? null : direct;
}

function parseMagnitude(raw: string): number {
  const cleaned = cleanCell(raw);
  if (cleaned === '') return 1;
  const digits = /(\d{1,2})/u.exec(cleaned)?.[1];
  if (digits === undefined) return 0;
  const parsed = Number(digits);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 50 ? parsed : 0;
}

/**
 * Parses a New York County Board of Elections certified primary designation list against an
 * optional Contested Primary List under N.Y. Election Law § 6-160(2).
 */
export function parseNyUncontestedList(
  rawText: string,
  options: NyUncontestedOptions,
): NyUncontestedParseResult {
  const trimmed = rawText.replace(/^\uFEFF/u, '').trim();
  const partyWinners: UnopposedWinnerRecord[] = [];
  const publicOfficeNominations: NyPrimaryNomination[] = [];
  const vacancies: VacancySignal[] = [];
  const rejected: RejectedContest[] = [];
  const marginStates = new Map<string, NyMarginClassification>();
  let strippedPiiCount = 0;

  if (trimmed === '') {
    return {
      partyWinners,
      publicOfficeNominations,
      vacancies,
      rejected,
      marginStates,
      strippedPiiCount,
    };
  }

  const firstLine = trimmed.split(/\r?\n/u)[0] ?? '';
  const delimiter =
    options.delimiter ?? (firstLine.includes('\t') && !firstLine.includes(',') ? '\t' : ',');

  const rawRows: Record<string, string>[] = parseCsv(trimmed, {
    columns: true,
    delimiter,
    skip_empty_lines: true,
    relax_column_count: true,
    trim: true,
  });

  const contestedKeys = new Set(
    (options.contestedPrimaryContests ?? []).map((entry) => normalizeContestKey(entry)),
  );

  type CandidateEntry = {
    readonly name: string;
    readonly status: string;
    readonly explicitlyContested: boolean;
  };
  type ContestGroup = {
    readonly key: string;
    readonly county: string;
    readonly party: string;
    readonly officeTitle: string;
    readonly seat: string | null;
    readonly category: NyContestCategory;
    readonly magnitude: number;
    readonly candidates: CandidateEntry[];
    readonly seenNames: Set<string>;
    readonly explicitlyContested: boolean;
  };

  const groups = new Map<string, ContestGroup>();
  const preCert = options.snapshotDate < options.certificationDate;

  for (const rawRow of rawRows) {
    const { clean, strippedCount } = stripPiiRecord(rawRow);
    strippedPiiCount += strippedCount;

    const officeTitle = pickField(clean, [
      'office',
      'office_title',
      'office title',
      'position',
      'title',
      'contest',
    ]);
    if (officeTitle === '') continue;

    const county = pickField(clean, ['county']) || options.county;
    const party =
      normalizeParty(pickField(clean, ['party', 'party_name', 'party name'])) ?? 'unknown';
    const seat = composeSeat(clean);
    const status = pickField(clean, ['status', 'ballot_status', 'ballot status', 'disposition']);
    const magnitude = parseMagnitude(
      pickField(clean, ['seats', 'positions', 'vote_for', 'vote for', 'magnitude', 'to_elect']),
    );
    const fullName =
      pickField(clean, ['candidate', 'candidate_name', 'candidate name', 'name']) ||
      [
        pickField(clean, ['first_name', 'first name', 'first']),
        pickField(clean, ['middle_name', 'middle name', 'middle']),
        pickField(clean, ['last_name', 'last name', 'last']),
      ]
        .filter((part) => part !== '')
        .join(' ');

    const key = normalizeContestKey([county, party, officeTitle, seat ?? ''].join(' '));
    let group = groups.get(key);
    const rowContested =
      EXPLICIT_CONTESTED_STATUS_RE.test(status) && !/\buncontested\b/iu.test(status);
    if (group === undefined) {
      group = {
        key,
        county,
        party,
        officeTitle,
        seat,
        category: classifyNyPrimaryContest(officeTitle),
        magnitude,
        candidates: [],
        seenNames: new Set(),
        explicitlyContested: rowContested,
      };
      groups.set(key, group);
    } else if (rowContested) {
      const updated: ContestGroup = { ...group, explicitlyContested: true };
      groups.set(key, updated);
      group = updated;
    }

    if (fullName === '' || DISQUALIFIED_STATUS_RE.test(status)) {
      continue;
    }
    const normName = fullName.toLowerCase();
    if (group.seenNames.has(normName)) continue;
    group.seenNames.add(normName);
    group.candidates.push({
      name: fullName,
      status,
      explicitlyContested: rowContested,
    });
  }

  for (const group of groups.values()) {
    const titleOnlyKey = normalizeContestKey(
      [group.officeTitle, group.seat ?? ''].filter((s) => s !== '').join(' '),
    );
    const isContested =
      group.explicitlyContested ||
      contestedKeys.has(group.key) ||
      contestedKeys.has(titleOnlyKey) ||
      (group.magnitude >= 1 && group.candidates.length > group.magnitude);

    if (isContested) {
      marginStates.set(group.key, 'contested_ballot');
      rejected.push({
        contestKey: group.key,
        officeTitle: group.officeTitle,
        reason:
          group.magnitude >= 1 && group.candidates.length > group.magnitude
            ? 'contested_exceeds_magnitude'
            : 'present_in_contested_ballot',
        detail: `${group.officeTitle}${group.seat ? ` (${group.seat})` : ''} is a contested primary race requiring balloting`,
      });
      continue;
    }

    if (preCert) {
      rejected.push({
        contestKey: group.key,
        officeTitle: group.officeTitle,
        reason: 'pre_deadline_snapshot',
        detail: `snapshot ${options.snapshotDate} precedes certification date ${options.certificationDate}`,
      });
      continue;
    }

    if (group.magnitude < 1) {
      rejected.push({
        contestKey: group.key,
        officeTitle: group.officeTitle,
        reason: 'invalid_magnitude',
        detail: `invalid seat count for ${group.officeTitle}`,
      });
      continue;
    }

    if (group.candidates.length === 0) {
      marginStates.set(group.key, 'uncontested_without_balloting');
      vacancies.push({
        state: 'NY',
        jurisdiction: group.county,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: options.electionDate,
        magnitude: group.magnitude,
        qualifiedCount: 0,
        unfilledSeats: group.magnitude,
        reason: 'no_qualified_candidates',
        sourceFormat: 'set-subtraction',
        sourceUrl: options.sourceUrl,
      });
      continue;
    }

    if (
      containsPii(group.officeTitle) ||
      containsPii(group.seat ?? '') ||
      group.candidates.some((c) => containsPii(c.name))
    ) {
      rejected.push({
        contestKey: group.key,
        officeTitle: group.officeTitle,
        reason: 'pii_detected',
        detail: 'personal contact or voter registration text detected in contest fields',
      });
      continue;
    }

    marginStates.set(group.key, 'uncontested_without_balloting');

    if (group.category === 'public_office') {
      for (const candidate of group.candidates) {
        publicOfficeNominations.push({
          county: group.county,
          party: group.party,
          officeTitle: group.officeTitle,
          seat: group.seat,
          electionDate: options.electionDate,
          candidateName: candidate.name,
          statutoryBasis: NY_ELECTION_LAW_6_160_BASIS,
          sourceUrl: options.sourceUrl,
          quote: `Uncontested primary designee for ${group.officeTitle}${group.seat ? ` (${group.seat})` : ''}; deemed nominated for general election without balloting under ${NY_ELECTION_LAW_6_160_BASIS}.`,
        });
      }
      continue;
    }

    // Party position: deemed elected without balloting under N.Y. Election Law § 6-160(2).
    for (const candidate of group.candidates) {
      const parsedName = holderName(candidate.name);
      partyWinners.push({
        path: 'set_subtraction',
        state: 'NY',
        jurisdiction: group.county,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: options.electionDate,
        candidateName: candidate.name,
        holder: parsedName,
        party: group.party === 'unknown' ? null : group.party,
        magnitude: group.magnitude,
        statusFlag: 'DEEMED_ELECTED_NY_6_160',
        sourceFormat: 'set-subtraction',
        statutoryBasis: NY_ELECTION_LAW_6_160_BASIS,
        sourceUrl: options.sourceUrl,
        quote: `${group.county} ${group.party} primary ${options.electionDate}: ${group.officeTitle}${group.seat ? ` (${group.seat})` : ''} uncontested (${String(group.candidates.length)}/${String(group.magnitude)}); deemed elected without balloting under ${NY_ELECTION_LAW_6_160_BASIS}.`,
      });
    }

    if (group.candidates.length < group.magnitude) {
      vacancies.push({
        state: 'NY',
        jurisdiction: group.county,
        officeTitle: group.officeTitle,
        seat: group.seat,
        electionDate: options.electionDate,
        magnitude: group.magnitude,
        qualifiedCount: group.candidates.length,
        unfilledSeats: group.magnitude - group.candidates.length,
        reason: 'underfilled_unopposed',
        sourceFormat: 'set-subtraction',
        sourceUrl: options.sourceUrl,
      });
    }
  }

  return {
    partyWinners,
    publicOfficeNominations,
    vacancies,
    rejected,
    marginStates,
    strippedPiiCount,
  };
}

/**
 * Converts parsed N.Y. Election Law § 6-160(2) results into `DirectoryRow` records strictly for
 * uncontested **party positions** (County Committee, State Committee, Judicial Convention
 * Delegates). Public-office primary nominations are NEVER emitted as seated officeholders.
 */
export function nyUncontestedPartyWinnersToDirectoryRows(
  parsed: NyUncontestedParseResult,
  readOn: string,
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  for (const winner of parsed.partyWinners) {
    if (classifyNyPrimaryContest(winner.officeTitle) !== 'party_position') {
      continue;
    }
    const rawJurisdiction = winner.jurisdiction?.trim() ?? '';
    if (rawJurisdiction === '') {
      continue;
    }
    const countyName = /\bcounty$/iu.test(rawJurisdiction)
      ? rawJurisdiction
      : `${rawJurisdiction} County`;
    const bareCounty = countyName.replace(/\s+County$/iu, '').trim();
    rows.push(
      directoryRow({
        directory: NY_UNCONTESTED_PARTY_POSITIONS.key,
        unit: {
          state: 'NY',
          kind: 'county',
          name: countyName,
          county: bareCounty,
        },
        officeTitle: winner.officeTitle,
        bodyName: winner.officeTitle,
        seat: winner.seat,
        holder: winner.holder,
        party: winner.party,
        asOf: winner.electionDate,
        sourceUrl: winner.sourceUrl,
        quote: winner.quote,
        readOn,
      }),
    );
  }
  return rows;
}

/**
 * Streams certified New York county BOE primary designation lists in memory, strips all personal
 * contact/voter-ID columns before parsing, and emits ONLY uncontested party positions deemed
 * elected without balloting under N.Y. Election Law § 6-160(2). Returns `deferred` when no
 * county target list is configured.
 */
export async function readNyUncontestedPartyPositions(
  ctx: RunContext,
  targets: readonly NyUncontestedTarget[] = [],
): Promise<DirectoryRead> {
  if (targets.length === 0) {
    return { kind: 'deferred', directory: NY_UNCONTESTED_PARTY_POSITIONS.key };
  }
  const rows: DirectoryRow[] = [];
  let documents = 0;
  for (const target of targets) {
    const chunks: Uint8Array[] = [];
    const streamed = await ctx.fetcher.stream(
      {
        url: target.url,
        state: 'NY',
        class: 'crawl',
        transientStream: true,
        maxBytes: MAX_UNCONTESTED_BYTES,
        followRedirect: () => false,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (streamed.kind !== 'streamed' || streamed.aborted || streamed.status !== 200) {
      continue;
    }
    documents += 1;
    const text = Buffer.concat(chunks).toString('utf8');
    const parsed = parseNyUncontestedList(text, {
      county: target.county,
      electionDate: target.electionDate,
      certificationDate: target.certificationDate,
      snapshotDate: ctx.today,
      sourceUrl: streamed.finalUrl,
      ...(target.contestedPrimaryContests === undefined
        ? {}
        : { contestedPrimaryContests: target.contestedPrimaryContests }),
      ...(target.delimiter === undefined ? {} : { delimiter: target.delimiter }),
    });
    rows.push(...nyUncontestedPartyWinnersToDirectoryRows(parsed, ctx.today));
  }
  if (documents === 0) {
    return { kind: 'deferred', directory: NY_UNCONTESTED_PARTY_POSITIONS.key };
  }
  return {
    kind: 'ok',
    directory: NY_UNCONTESTED_PARTY_POSITIONS.key,
    rows,
    counts: countsOf(rows, documents, 0, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
