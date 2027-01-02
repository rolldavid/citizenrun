// Tennessee county canvass PDF parser for August 2026 and later county general election papers.
// Supports the four Tennessee vendor layouts:
// - Old ES&S (`VOTE FOR n`, `VOTES= x <Title>`, then `E A W TOTAL % Name`)
// - MicroVote totals (`1 Name - Party votes`, `Total Votes n`) and MicroVote precinct columns (`Totals:`)
//   while preventing the first candidate from leaking into the contest title and propagating active
//   municipal/town section headers onto bare contests (so bare `School Board` under Etowah or Athens
//   resolves to that city school board instead of the county board)
// - Hart (`Cast Votes` blocks) with page-header stripping and multi-precinct accumulation
// - Electionware summary reports with column-header word stripping
//
// Also enforces strict refusal of unofficial/election-night papers, provides a clean OCR fallback
// hook for image-only county scans, and supports versioned archival snapshots for Hawkins County
// (whose live URL overwrites on each election).
import { createHash } from 'node:crypto';
import {
  cleanCanvassContestTitle,
  evaluateCanvassCertification,
  extractCanvassPdfLines,
  extractContestFlags,
  normalizePartyCode,
  parseCountyCanvassLines,
  parseVoteFor,
  stripVoteForClause,
  type CanvassCertificationCheck,
  type CanvassContestRecord,
  type WithheldCanvassContest,
} from './county-canvass-pdf.ts';
import { ContestAccumulator, cleanCell, sortTallies } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource, StoredExport } from './types.ts';

export const TN_COUNTY_CANVASS_SOURCE_ID = 'tn-county-canvass' as const;
export const SOURCE_IDS = [TN_COUNTY_CANVASS_SOURCE_ID] as const;

export const HAWKINS_COUNTY_RESULTS_URL =
  'https://hawkinscountytn.gov/pdfs/elections/election_results.pdf';

export type TnCanvassLayout =
  'old_ess' | 'microvote_totals' | 'microvote_precinct' | 'hart' | 'electionware' | 'unknown';

export type TnCountyCanvassOcrFn = (
  raw: Uint8Array,
) => Promise<readonly string[]> | readonly string[];

export type TnCountyCanvassOptions = {
  readonly sourceId?: string | undefined;
  readonly countyName: string;
  readonly sourceUrl?: string | undefined;
  readonly fileName?: string | undefined;
  readonly electionDate?: string | undefined;
  readonly electionLabel?: string | null | undefined;
  readonly requireExplicitCertification?: boolean | undefined;
  readonly ocrExtractLines?: TnCountyCanvassOcrFn | undefined;
};

export type TnCountyCanvassParseResult = {
  readonly layout: TnCanvassLayout;
  readonly certification: CanvassCertificationCheck;
  readonly needsOcr: boolean;
  readonly usedOcr: boolean;
  readonly tallies: readonly ContestTally[];
  readonly contests: readonly CanvassContestRecord[];
  readonly withheld: readonly WithheldCanvassContest[];
  readonly unplacedReasons: readonly { readonly contestName: string; readonly reason: string }[];
};

const UNOFFICIAL_META_RE =
  /\b(?:unofficial|semi[-_ ]?official|preliminary|election[-_ ]?night|draft|test[-_ ]?deck)\b/iu;

const VOTE_COUNT_RE = /^\d{1,3}(?:,\d{3})*$|^\d+$/u;
const PCT_RE = /^\d{1,3}(?:\.\d+)?%?$/u;

const TN_PAGE_HEADER_RE =
  /^(?:State\s+(?:and\s+Federal\s+)?Primary(?:\s+and\s+County\s+General)?|County\s+General(?:\s+Election)?|August\s+\d{1,2},?\s+20\d{2}|November\s+\d{1,2},?\s+20\d{2}|Cumulative\s+Results(?:\s+Report)?|Official\s+(?:Precinct|Summary|Cumulative|Certified)?\s*Results|Certified\s+(?:Official\s+)?Results|Precinct\s+Results(?:\s+Report)?|Summary\s+Results\s+Report|Run\s+(?:Date|Time).*|Printed\s+on.*|Page\s*:?\s*\d+(?:\s+of\s+\d+)?|[A-Za-z .'-]+\s+County,?\s+(?:Tennessee|TN)(?:\s+Election\s+Commission)?|Election\s+Commission|Canvass\s+Report|Final\s+Results|Official\s+Canvass|Total\s+Registered\s+Voters.*|Ballots\s+Cast.*|Voter\s+Turnout.*|Precincts\s+Reporting.*|\d{1,2}\/\d{1,2}\/\d{2,4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:AM|PM)?)$/iu;

const ELECTIONWARE_COL_HEADER_RE =
  /\b(?:Candidate|Choice|Party|TOTAL|Total\s+Votes|VOTE\s*%|Vote\s*%|Election\s+Day(?:\s+Voting)?|Early\s+Voting|Early|Absentee(?:\s+Voting)?|Provisional|Mail(?:-In)?)\b/giu;

const PURE_ELECTIONWARE_COL_LINE_RE =
  /^(?:(?:Candidate|Choice|Party|TOTAL|Total(?:\s+Votes)?|VOTE\s*%|Vote\s*%|Pct\.?|%|Election\s+Day(?:\s+Voting)?|Early(?:\s+Voting)?|Absentee(?:\s+Voting)?|Provisional|Mail(?:-In)?|Votes)\s*)+$/iu;

const MUNICIPAL_SECTION_HEADER_RE =
  /^(?:CITY\s+OF\s+(?<city>[A-Za-z][A-Za-z .'-]{1,40})|TOWN\s+OF\s+(?<town>[A-Za-z][A-Za-z .'-]{1,40})|(?<named>[A-Za-z][A-Za-z .'-]{1,40})\s+(?:CITY|TOWN)\s+(?:GENERAL\s+)?ELECTION(?:\s+RESULTS)?|MUNICIPAL\s+ELECTION\s*[-–—:]\s*(?<muni>[A-Za-z][A-Za-z .'-]{1,40}))$/iu;

const COUNTY_SECTION_RESET_RE =
  /^(?:COUNTY\s+GENERAL(?:\s+ELECTION)?|STATE\s+(?:PRIMARY|GENERAL)|FEDERAL\s+PRIMARY|[A-Za-z .'-]+\s+COUNTY\s+(?:GENERAL|OFFICES|RACES))$/iu;

const BARE_MUNICIPAL_OR_SCHOOL_RE =
  /^(?:School\s+Board(?:\s+Member)?|Board\s+of\s+Education(?:\s+Member)?|Mayor|Alderm(?:an|en)|Council(?:m(?:an|en|ember))?|City\s+Council|Town\s+Council|City\s+Commission(?:er)?|City\s+Judge|Municipal\s+Judge|Town\s+Judge)(?:\s+(?:Ward|District|Zone|Seat|Position)\s+[A-Za-z0-9-]+)?(?:\s*\([^)]*\))?$/iu;

const BALLOT_QUESTION_CHOICES: ReadonlySet<string> = new Set([
  'YES',
  'NO',
  'FOR',
  'AGAINST',
  'RETAIN',
  'REPLACE',
  'APPROVE',
  'REJECT',
]);

function parseIntSafe(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

/**
 * Strips leaked Electionware / Hart column header tokens and running page banners out of a
 * Tennessee contest heading.
 */
export function cleanTnContestTitle(raw: string): string {
  let cleaned = cleanCanvassContestTitle(stripVoteForClause(raw));
  // Strip trailing or embedded multi-word column header clusters (e.g. "School Board District 1 TOTAL VOTE % Election Day Early Absentee").
  cleaned = cleaned
    .replace(
      /\s+(?:Candidate|Choice)\s+(?:Party\s+)?(?:TOTAL|Total|Vote\s*%|Election\s+Day|Early|Absentee|Provisional).*$/iu,
      '',
    )
    .replace(
      /\s+(?:TOTAL|Total\s+Votes)\s+(?:VOTE\s*%|Vote\s*%|Election\s+Day|Early|Absentee|Provisional).*$/iu,
      '',
    )
    .replace(
      /\s+(?:Election\s+Day|Early(?:\s+Voting)?|Absentee|Provisional)(?:\s+(?:Election\s+Day|Early(?:\s+Voting)?|Absentee|Provisional|TOTAL|VOTE\s*%))+$/iu,
      '',
    )
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned !== '' && PURE_ELECTIONWARE_COL_LINE_RE.test(cleaned)) {
    return '';
  }
  // If stripping column words leaves nothing substantial, reject as pure furniture.
  const withoutCols = cleaned.replace(ELECTIONWARE_COL_HEADER_RE, '').replace(/\s+/gu, ' ').trim();
  if (withoutCols === '') return '';
  return cleaned;
}

/**
 * Checks both PDF text and source filename/URL for unofficial or election-night markers.
 * Unofficial Tennessee county papers are strictly refused regardless of layout.
 */
export function evaluateTnCanvassCertification(
  text: string,
  options: {
    readonly sourceUrl?: string | undefined;
    readonly fileName?: string | undefined;
    readonly requireExplicitCertification?: boolean | undefined;
  } = {},
): CanvassCertificationCheck {
  const meta = `${options.fileName ?? ''} ${options.sourceUrl ?? ''}`;
  if (UNOFFICIAL_META_RE.test(meta)) {
    return { accepted: false, certified: false, reason: 'rejected_unofficial' };
  }
  const base = evaluateCanvassCertification(text, {
    requireExplicitCertification: options.requireExplicitCertification,
  });
  if (!base.accepted) return base;
  // Filename explicitly stating "Official" satisfies explicit certification when unmarked in body.
  if (!base.certified && /\bofficial\b/iu.test(meta) && !UNOFFICIAL_META_RE.test(meta)) {
    return { accepted: true, certified: true, reason: 'certified_official' };
  }
  return base;
}

/** Detects which Tennessee county canvass layout a set of extracted text lines matches. */
export function detectTnCanvassLayout(lines: readonly string[]): TnCanvassLayout {
  const sample = lines.slice(0, 300).join('\n');
  if (/\bVOTES\s*=\s*[\d,]+/iu.test(sample) && /\bVOTE\s+FOR\s+\d+/iu.test(sample)) {
    return 'old_ess';
  }
  if (
    /^\s*\d{1,2}\s+[A-Z][A-Za-z.'", -]+?\s*(?:-\s*[A-Za-z]+\s+)?[\d,]+\s*$/mu.test(sample) &&
    /\bTotal\s+Votes\s+[\d,]+/iu.test(sample)
  ) {
    return 'microvote_totals';
  }
  if (/\bTotals\s*:/iu.test(sample) && /\bPrecinct\b/iu.test(sample)) {
    return 'microvote_precinct';
  }
  if (
    /\bCast\s+Votes\b/iu.test(sample) ||
    /\bHart\s+InterCivic\b/iu.test(sample) ||
    /\bVerity\b/iu.test(sample)
  ) {
    return 'hart';
  }
  if (
    /\bElectionware\b/iu.test(sample) ||
    /\bContest\s+Totals\b/iu.test(sample) ||
    /\bTotal\s+Votes\s+Cast\b/iu.test(sample)
  ) {
    return 'electionware';
  }
  return 'unknown';
}

function applyTownSectionScope(
  rawTitle: string,
  activeTown: string | null,
  countyName: string,
): { readonly contestName: string; readonly jurisdictionText: string } {
  const cleaned = cleanTnContestTitle(rawTitle);
  if (activeTown === null || cleaned === '') {
    return { contestName: cleaned, jurisdictionText: countyName };
  }
  const lower = cleaned.toLowerCase();
  if (lower.includes(activeTown.toLowerCase()) || lower.includes('county')) {
    return { contestName: cleaned, jurisdictionText: countyName };
  }
  if (/^(?:school\s+board|board\s+of\s+education)\b/iu.test(cleaned)) {
    return {
      contestName: `${activeTown} City ${cleaned}`,
      jurisdictionText: activeTown,
    };
  }
  if (BARE_MUNICIPAL_OR_SCHOOL_RE.test(cleaned)) {
    return {
      contestName: `${cleaned} - ${activeTown}`,
      jurisdictionText: activeTown,
    };
  }
  return { contestName: cleaned, jurisdictionText: countyName };
}

function detectMunicipalSection(line: string): string | null {
  const match = MUNICIPAL_SECTION_HEADER_RE.exec(line.trim());
  const raw =
    match?.groups?.['city'] ??
    match?.groups?.['town'] ??
    match?.groups?.['named'] ??
    match?.groups?.['muni'];
  if (raw === undefined) return null;
  const trimmed = raw.replace(/\s+/gu, ' ').trim();
  if (trimmed === '' || /\bcounty\b/iu.test(trimmed)) return null;
  return trimmed
    .split(' ')
    .map((w) => (w.length > 0 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ');
}

function isBallotQuestionContest(candidates: readonly { readonly name: string }[]): boolean {
  return (
    candidates.length > 0 &&
    candidates.every((c) => BALLOT_QUESTION_CHOICES.has(c.name.trim().toUpperCase()))
  );
}

function buildRecord(input: {
  readonly sourceId: string;
  readonly rawTitle: string;
  readonly contestName: string;
  readonly jurisdictionText: string;
  readonly electionLabel: string | null;
  readonly magnitude: number | null;
  readonly candidates: readonly {
    readonly name: string;
    readonly partyText: string | null;
    readonly votes: number;
    readonly writeIn: boolean;
  }[];
  readonly writeInTotal: number;
  readonly printedTotalVotes: number | null;
}): { readonly record?: CanvassContestRecord; readonly withheld?: WithheldCanvassContest } {
  const flags = extractContestFlags(input.rawTitle);
  const acc = new ContestAccumulator(input.contestName, {
    districtText: null,
    partyText: null,
    electionLabel: input.electionLabel,
  });
  if (input.magnitude !== null && input.magnitude > 0) {
    acc.magnitudes.add(input.magnitude);
  }
  for (const c of input.candidates) {
    acc.add({
      choice: c.name,
      namedWriteIn: c.writeIn ? c.name : null,
      partyText: c.partyText,
      votes: c.votes,
      place: input.jurisdictionText,
      magnitude: input.magnitude,
    });
  }
  acc.writeInTotal += input.writeInTotal;
  const tally = acc.tally(input.sourceId, input.jurisdictionText);
  const computedTotalVotes =
    tally.candidates.reduce((sum, c) => sum + c.votes, 0) + tally.writeInTotal;

  if (input.contestName === '') {
    return {
      withheld: {
        contestName: input.rawTitle,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: input.printedTotalVotes,
        computedTotalVotes,
        delta:
          input.printedTotalVotes === null ? null : computedTotalVotes - input.printedTotalVotes,
        verification: 'withheld_empty_title',
        tally,
      },
    };
  }
  if (input.printedTotalVotes !== null && computedTotalVotes !== input.printedTotalVotes) {
    return {
      withheld: {
        contestName: tally.contestName,
        districtText: tally.districtText,
        partyText: tally.partyText,
        flags,
        printedTotalVotes: input.printedTotalVotes,
        computedTotalVotes,
        delta: computedTotalVotes - input.printedTotalVotes,
        verification: 'withheld_arithmetic_mismatch',
        tally,
      },
    };
  }
  return {
    record: {
      tally,
      flags,
      printedTotalVotes: input.printedTotalVotes,
      computedTotalVotes,
      verification: input.printedTotalVotes !== null ? 'verified' : 'unverified_no_total',
    },
  };
}

// --- 1. Old ES&S Layout (`VOTE FOR n`, `VOTES= x <Title>`, then `E A W TOTAL % Name`) -------------

const OLD_ESS_VOTE_FOR_RE = /^VOTE\s+FOR\s+(\d{1,2})\b/iu;
const OLD_ESS_VOTES_TITLE_RE = /^VOTES\s*=\s*([\d,]+)\s*(.*)$/iu;
const OLD_ESS_CAND_ROW_RE =
  /^(?:(?<e>[\d,]+)\s+(?<a>[\d,]+)\s+(?<w>[\d,]+)\s+)?(?<total>[\d,]+)\s+(?<pct>\d{1,3}(?:\.\d+)?%?)\s+(?<name>.+)$/u;
const OLD_ESS_HEADER_ROW_RE = /^(?:E\s+A\s+W\s+TOTAL\s+%.*|EARLY\s+ABSENTEE\s+.*TOTAL\s+%.*)$/iu;

function parseOldEssLines(
  lines: readonly string[],
  opts: {
    readonly sourceId: string;
    readonly countyName: string;
    readonly electionLabel: string | null;
  },
): { readonly contests: CanvassContestRecord[]; readonly withheld: WithheldCanvassContest[] } {
  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];

  type Draft = {
    rawTitle: string;
    magnitude: number | null;
    printedTotalVotes: number | null;
    activeTown: string | null;
    candidates: { name: string; partyText: string | null; votes: number; writeIn: boolean }[];
    writeInTotal: number;
  };

  let pendingVoteFor: number | null = null;
  let activeTown: string | null = null;
  let current: Draft | null = null;

  const flush = (): void => {
    if (current === null) return;
    const draft = current;
    current = null;
    if (draft.candidates.length === 0 && draft.writeInTotal === 0) return;
    if (isBallotQuestionContest(draft.candidates)) return;
    const scoped = applyTownSectionScope(draft.rawTitle, draft.activeTown, opts.countyName);
    const built = buildRecord({
      sourceId: opts.sourceId,
      rawTitle: draft.rawTitle,
      contestName: scoped.contestName,
      jurisdictionText: scoped.jurisdictionText,
      electionLabel: opts.electionLabel,
      magnitude: draft.magnitude,
      candidates: draft.candidates,
      writeInTotal: draft.writeInTotal,
      printedTotalVotes: draft.printedTotalVotes,
    });
    if (built.record !== undefined) contests.push(built.record);
    if (built.withheld !== undefined) withheld.push(built.withheld);
  };

  for (const rawLine of lines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '' || TN_PAGE_HEADER_RE.test(line) || OLD_ESS_HEADER_ROW_RE.test(line)) continue;

    if (COUNTY_SECTION_RESET_RE.test(line)) {
      flush();
      activeTown = null;
      continue;
    }
    const maybeTown = detectMunicipalSection(line);
    if (maybeTown !== null) {
      flush();
      activeTown = maybeTown;
      continue;
    }

    const vf = OLD_ESS_VOTE_FOR_RE.exec(line);
    if (vf?.[1] !== undefined) {
      flush();
      pendingVoteFor = Number(vf[1]);
      continue;
    }

    const vt = OLD_ESS_VOTES_TITLE_RE.exec(line);
    if (vt?.[1] !== undefined) {
      flush();
      current = {
        rawTitle: (vt[2] ?? '').trim(),
        magnitude: pendingVoteFor,
        printedTotalVotes: parseIntSafe(vt[1]),
        activeTown,
        candidates: [],
        writeInTotal: 0,
      };
      pendingVoteFor = null;
      continue;
    }

    if (current !== null) {
      const cand = OLD_ESS_CAND_ROW_RE.exec(line);
      if (cand?.groups?.['total'] !== undefined && cand.groups['name'] !== undefined) {
        const votes = parseIntSafe(cand.groups['total']);
        const rawName = cand.groups['name'].trim();
        if (/^WRITE[- ]?INS?(?:\s+TOTALS?)?$/iu.test(rawName)) {
          current.writeInTotal += votes;
          continue;
        }
        const partyMatch = /^(?<nm>.+?)\s*(?:\((?<p>[A-Za-z]{1,4})\)|-\s*(?<p2>[A-Za-z]+))$/u.exec(
          rawName,
        );
        const name = (partyMatch?.groups?.['nm'] ?? rawName).trim();
        const partyText = normalizePartyCode(
          partyMatch?.groups?.['p'] ?? partyMatch?.groups?.['p2'],
        );
        current.candidates.push({ name, partyText, votes, writeIn: false });
        continue;
      }
      // Continuation of contest title before the first candidate appears.
      if (current.candidates.length === 0 && current.writeInTotal === 0) {
        current.rawTitle = `${current.rawTitle} ${line}`.trim();
      }
    }
  }
  flush();
  return { contests, withheld };
}

// --- 2. MicroVote Totals (`1 Name - Party votes`, `Total Votes n`) & Precinct Columns ------------

const MICROVOTE_CAND_RE =
  /^(?<ord>\d{1,2})\s+(?<bodyName>.+?)\s+(?<votes>\d{1,3}(?:,\d{3})*|\d+)(?:\s+(?<pct>\d{1,3}(?:\.\d+)?%))?$/u;
const MICROVOTE_TOTAL_RE = /^Total\s+Votes\s*:?\s*([\d,]+)$/iu;
const MICROVOTE_PRECINCT_TOTAL_RE =
  /^(?<name>.+?)\s+Totals?\s*:\s*(?<votes>\d{1,3}(?:,\d{3})*|\d+)$/iu;

function parseMicroVoteCandidateLabel(raw: string): {
  readonly name: string;
  readonly partyText: string | null;
  readonly isWriteIn: boolean;
} {
  const trimmed = raw.trim();
  if (/^WRITE[- ]?INS?$/iu.test(trimmed)) {
    return { name: trimmed, partyText: null, isWriteIn: true };
  }
  const dashParty =
    /^(?<nm>.+?)\s*[-–—]\s*(?<p>REP|DEM|IND|LIB|GRN|NP|Republican|Democratic|Democrat|Independent|Nonpartisan|R|D|I)$/iu.exec(
      trimmed,
    );
  if (dashParty?.groups?.['nm'] !== undefined && dashParty.groups['p'] !== undefined) {
    return {
      name: dashParty.groups['nm'].trim(),
      partyText: normalizePartyCode(dashParty.groups['p']),
      isWriteIn: false,
    };
  }
  const parenParty = /^(?<nm>.+?)\s*\((?<p>[A-Za-z]+)\)$/u.exec(trimmed);
  if (parenParty?.groups?.['nm'] !== undefined && parenParty.groups['p'] !== undefined) {
    const p = normalizePartyCode(parenParty.groups['p']);
    if (p !== null) {
      return { name: parenParty.groups['nm'].trim(), partyText: p, isWriteIn: false };
    }
  }
  return { name: trimmed, partyText: null, isWriteIn: false };
}

function parseMicroVoteLines(
  lines: readonly string[],
  layout: 'microvote_totals' | 'microvote_precinct',
  opts: {
    readonly sourceId: string;
    readonly countyName: string;
    readonly electionLabel: string | null;
  },
): { readonly contests: CanvassContestRecord[]; readonly withheld: WithheldCanvassContest[] } {
  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [];

  let activeTown: string | null = null;
  let headingLines: string[] = [];
  let pendingVoteFor: number | null = null;
  let candidates: { name: string; partyText: string | null; votes: number; writeIn: boolean }[] =
    [];
  let writeInTotal = 0;
  let printedTotal: number | null = null;

  const flush = (): void => {
    if (candidates.length === 0 && writeInTotal === 0) {
      headingLines = [];
      pendingVoteFor = null;
      printedTotal = null;
      return;
    }
    const rawTitle = headingLines.join(' ').trim();
    const magnitude = pendingVoteFor ?? parseVoteFor(rawTitle);
    if (!isBallotQuestionContest(candidates)) {
      const scoped = applyTownSectionScope(rawTitle, activeTown, opts.countyName);
      const built = buildRecord({
        sourceId: opts.sourceId,
        rawTitle,
        contestName: scoped.contestName,
        jurisdictionText: scoped.jurisdictionText,
        electionLabel: opts.electionLabel,
        magnitude,
        candidates,
        writeInTotal,
        printedTotalVotes: printedTotal,
      });
      if (built.record !== undefined) contests.push(built.record);
      if (built.withheld !== undefined) withheld.push(built.withheld);
    }
    headingLines = [];
    pendingVoteFor = null;
    candidates = [];
    writeInTotal = 0;
    printedTotal = null;
  };

  for (const rawLine of lines) {
    const line = cleanCell(rawLine).replace(/\s+/gu, ' ').trim();
    if (line === '' || TN_PAGE_HEADER_RE.test(line) || PURE_ELECTIONWARE_COL_LINE_RE.test(line)) {
      continue;
    }
    if (COUNTY_SECTION_RESET_RE.test(line)) {
      flush();
      activeTown = null;
      continue;
    }
    const maybeTown = detectMunicipalSection(line);
    if (maybeTown !== null) {
      flush();
      activeTown = maybeTown;
      continue;
    }

    const totMatch = MICROVOTE_TOTAL_RE.exec(line);
    if (totMatch?.[1] !== undefined) {
      printedTotal = parseIntSafe(totMatch[1]);
      flush();
      continue;
    }

    if (layout === 'microvote_totals') {
      const candMatch = MICROVOTE_CAND_RE.exec(line);
      if (
        candMatch?.groups?.['bodyName'] !== undefined &&
        candMatch.groups['votes'] !== undefined
      ) {
        const parsed = parseMicroVoteCandidateLabel(candMatch.groups['bodyName']);
        const votes = parseIntSafe(candMatch.groups['votes']);
        if (parsed.isWriteIn) {
          writeInTotal += votes;
        } else {
          candidates.push({
            name: parsed.name,
            partyText: parsed.partyText,
            votes,
            writeIn: false,
          });
        }
        continue;
      }
    } else {
      const precMatch = MICROVOTE_PRECINCT_TOTAL_RE.exec(line);
      if (precMatch?.groups?.['name'] !== undefined && precMatch.groups['votes'] !== undefined) {
        const parsed = parseMicroVoteCandidateLabel(precMatch.groups['name']);
        const votes = parseIntSafe(precMatch.groups['votes']);
        if (parsed.isWriteIn) {
          writeInTotal += votes;
        } else {
          candidates.push({
            name: parsed.name,
            partyText: parsed.partyText,
            votes,
            writeIn: false,
          });
        }
        continue;
      }
      if (/^Precinct\b/iu.test(line)) continue;
    }

    // Standalone Vote For N line.
    const vf = parseVoteFor(line);
    if (vf !== null && stripVoteForClause(line) === '') {
      if (candidates.length > 0 || writeInTotal > 0) flush();
      pendingVoteFor = vf;
      continue;
    }

    // New non-candidate heading line closes any already-populated contest.
    if (candidates.length > 0 || writeInTotal > 0) {
      flush();
    }
    headingLines.push(line);
  }
  flush();
  return { contests, withheld };
}

// --- 3. Hart & Electionware Cleanup Wrapper ------------------------------------------------------

function filterTnHeaderNoise(lines: readonly string[]): readonly string[] {
  return lines
    .map((raw) => cleanCell(raw).replace(/\s+/gu, ' ').trim())
    .filter(
      (line) =>
        line !== '' &&
        !TN_PAGE_HEADER_RE.test(line) &&
        !PURE_ELECTIONWARE_COL_LINE_RE.test(line) &&
        !(VOTE_COUNT_RE.test(line) || PCT_RE.test(line)),
    );
}

/**
 * Parses extracted lines from a Tennessee county canvass paper across Old ES&S, MicroVote,
 * Hart, and Electionware layouts, strictly refusing unofficial/election-night files.
 */
export function parseTnCountyCanvassLines(
  lines: readonly string[],
  options: TnCountyCanvassOptions,
): TnCountyCanvassParseResult {
  const sourceId = options.sourceId ?? TN_COUNTY_CANVASS_SOURCE_ID;
  const joined = lines.join('\n');
  const certification = evaluateTnCanvassCertification(joined, {
    sourceUrl: options.sourceUrl,
    fileName: options.fileName,
    requireExplicitCertification: options.requireExplicitCertification,
  });
  const layout = detectTnCanvassLayout(lines);

  if (!certification.accepted) {
    return {
      layout,
      certification,
      needsOcr: false,
      usedOcr: false,
      tallies: [],
      contests: [],
      withheld: [],
      unplacedReasons: [{ contestName: '*', reason: certification.reason }],
    };
  }

  if (layout === 'old_ess') {
    const parsed = parseOldEssLines(lines, {
      sourceId,
      countyName: options.countyName,
      electionLabel: options.electionLabel ?? null,
    });
    return {
      layout,
      certification,
      needsOcr: false,
      usedOcr: false,
      tallies: sortTallies(parsed.contests.map((c) => c.tally)),
      contests: parsed.contests,
      withheld: parsed.withheld,
      unplacedReasons: parsed.withheld.map((w) => ({
        contestName: w.contestName,
        reason: w.verification,
      })),
    };
  }

  if (layout === 'microvote_totals' || layout === 'microvote_precinct') {
    const parsed = parseMicroVoteLines(lines, layout, {
      sourceId,
      countyName: options.countyName,
      electionLabel: options.electionLabel ?? null,
    });
    return {
      layout,
      certification,
      needsOcr: false,
      usedOcr: false,
      tallies: sortTallies(parsed.contests.map((c) => c.tally)),
      contests: parsed.contests,
      withheld: parsed.withheld,
      unplacedReasons: parsed.withheld.map((w) => ({
        contestName: w.contestName,
        reason: w.verification,
      })),
    };
  }

  // Hart & Electionware delegate to the universal county canvass parser after stripping
  // Tennessee running page headers and column-header lines, then normalize titles.
  const prefiltered = filterTnHeaderNoise(lines);
  const base = parseCountyCanvassLines(prefiltered, {
    sourceId,
    jurisdictionText: options.countyName,
    electionLabel: options.electionLabel ?? null,
    requireExplicitCertification: false,
  });

  const contests: CanvassContestRecord[] = [];
  const withheld: WithheldCanvassContest[] = [...base.withheld];

  for (const record of base.contests) {
    const cleanTitle = cleanTnContestTitle(record.tally.contestName);
    if (cleanTitle === '') {
      withheld.push({
        contestName: record.tally.contestName,
        districtText: record.tally.districtText,
        partyText: record.tally.partyText,
        flags: record.flags,
        printedTotalVotes: record.printedTotalVotes,
        computedTotalVotes: record.computedTotalVotes,
        delta:
          record.printedTotalVotes === null
            ? null
            : record.computedTotalVotes - record.printedTotalVotes,
        verification: 'withheld_empty_title',
        tally: record.tally,
      });
      continue;
    }
    contests.push({
      ...record,
      tally: { ...record.tally, contestName: cleanTitle },
    });
  }

  return {
    layout,
    certification,
    needsOcr: false,
    usedOcr: false,
    tallies: sortTallies(contests.map((c) => c.tally)),
    contests,
    withheld,
    unplacedReasons: withheld.map((w) => ({
      contestName: w.contestName,
      reason: w.verification,
    })),
  };
}

const MIN_TEXT_CHARS_FOR_NON_SCAN = 40;

/**
 * Extracts text from a Tennessee county canvass PDF and parses it. If the PDF is an image-only
 * scan (no searchable text layer), invokes `options.ocrExtractLines` when provided; otherwise
 * returns `needsOcr: true` with zero guessed results so the 24 scan counties queue cleanly for OCR.
 */
export async function parseTnCountyCanvassPdf(
  raw: Uint8Array,
  options: TnCountyCanvassOptions,
): Promise<TnCountyCanvassParseResult> {
  let lines = await extractCanvassPdfLines(raw, {
    sourceId: options.sourceId ?? TN_COUNTY_CANVASS_SOURCE_ID,
  });
  const totalChars = lines.reduce((sum, l) => sum + l.trim().length, 0);
  if (totalChars < MIN_TEXT_CHARS_FOR_NON_SCAN) {
    if (options.ocrExtractLines === undefined) {
      return {
        layout: 'unknown',
        certification: { accepted: false, certified: false, reason: 'rejected_unmarked' },
        needsOcr: true,
        usedOcr: false,
        tallies: [],
        contests: [],
        withheld: [],
        unplacedReasons: [{ contestName: '*', reason: 'needs_ocr' }],
      };
    }
    lines = await options.ocrExtractLines(raw);
    const parsed = parseTnCountyCanvassLines(lines, options);
    return { ...parsed, usedOcr: true };
  }
  return parseTnCountyCanvassLines(lines, options);
}

// --- Hawkins County Versioned Archival Snapshot Helper -------------------------------------------

export type ArchivalSnapshotRecord = {
  readonly countyFips: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly retrievedOn: string;
  readonly sha256: string;
  readonly objectKey: string;
  readonly overwrittenFromPriorSha256: string | null;
};

/**
 * Builds an immutable versioned archive snapshot descriptor for county URLs like Hawkins County
 * (`https://hawkinscountytn.gov/pdfs/elections/election_results.pdf`) that overwrite the same
 * live URL on each new election. Keyed by `(countyFips, electionDate, retrievedOn, sha256Prefix)`
 * so an August 6, 2026 certified PDF is never silently clobbered by a later election.
 */
export function buildVersionedCountySnapshot(input: {
  readonly countyFips: string;
  readonly sourceUrl: string;
  readonly electionDate: string;
  readonly retrievedOn: string;
  readonly bytes: Uint8Array;
  readonly previousSha256?: string | null | undefined;
}): ArchivalSnapshotRecord {
  const sha256 = createHash('sha256').update(input.bytes).digest('hex');
  const shortHash = sha256.slice(0, 12);
  const objectKey = `datasets/tn-county-canvass/${input.countyFips}/${input.electionDate}/${input.retrievedOn}-${shortHash}.pdf`;
  const overwrittenFromPriorSha256 =
    input.previousSha256 !== undefined &&
    input.previousSha256 !== null &&
    input.previousSha256 !== sha256
      ? input.previousSha256
      : null;
  return {
    countyFips: input.countyFips,
    sourceUrl: input.sourceUrl,
    electionDate: input.electionDate,
    retrievedOn: input.retrievedOn,
    sha256,
    objectKey,
    overwrittenFromPriorSha256,
  };
}

function countyNameFromStoredExport(stored: StoredExport): string {
  const leaf = stored.objectKey.split('/').at(-1) ?? '';
  const clean = leaf
    .replace(/\.[a-z0-9]+$/iu, '')
    .replace(/[-_]+/gu, ' ')
    .replace(/\b(?:official|canvass|results|summary|general|primary|20\d{2})\b/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (clean === '') return 'Tennessee County';
  return /\bcounty$/iu.test(clean) ? clean : `${clean} County`;
}

/**
 * Registered Tennessee county canvass results source (`tn-county-canvass`).
 * Reads archived official county canvass PDFs (Old ES&S, MicroVote, Hart, Electionware),
 * strictly refusing unofficial/election-night files and image-only scans awaiting OCR.
 */
export const tnCountyCanvassResults: StateResultsSource = {
  id: TN_COUNTY_CANVASS_SOURCE_ID,
  state: 'TN',
  name: 'Tennessee County Election Commission Certified Canvass PDFs',
  severalPerDate: true,

  listDates(): Promise<readonly string[] | null> {
    return Promise.resolve(['2026-08-06', '2026-11-03']);
  },

  fetchDate(): Promise<StoredExport | null> {
    return Promise.resolve(null);
  },

  async parseStored(stored: StoredExport, raw: Uint8Array): Promise<readonly ContestTally[]> {
    const countyName = countyNameFromStoredExport(stored);
    const parsed = await parseTnCountyCanvassPdf(raw, {
      sourceId: TN_COUNTY_CANVASS_SOURCE_ID,
      countyName,
      sourceUrl: stored.url,
      fileName: stored.objectKey,
      electionDate: stored.date,
    });
    if (parsed.needsOcr) {
      throw new ResultsFormatError(
        TN_COUNTY_CANVASS_SOURCE_ID,
        `Tennessee county canvass ${stored.objectKey} is an image-only scan requiring OCR`,
      );
    }
    if (!parsed.certification.accepted || parsed.tallies.length === 0) {
      throw new ResultsFormatError(
        TN_COUNTY_CANVASS_SOURCE_ID,
        `Tennessee county canvass ${stored.objectKey} rejected (${parsed.certification.reason})`,
      );
    }
    return parsed.tallies;
  },

  async parse(raw: Uint8Array): Promise<readonly ContestTally[]> {
    const parsed = await parseTnCountyCanvassPdf(raw, {
      sourceId: TN_COUNTY_CANVASS_SOURCE_ID,
      countyName: 'Tennessee County',
    });
    if (parsed.needsOcr || !parsed.certification.accepted || parsed.tallies.length === 0) {
      throw new ResultsFormatError(
        TN_COUNTY_CANVASS_SOURCE_ID,
        `Tennessee county canvass rejected (${parsed.needsOcr ? 'needs_ocr' : parsed.certification.reason})`,
      );
    }
    return parsed.tallies;
  },

  async certifiedStored(stored: StoredExport, raw: Uint8Array): Promise<boolean> {
    try {
      const parsed = await parseTnCountyCanvassPdf(raw, {
        sourceId: TN_COUNTY_CANVASS_SOURCE_ID,
        countyName: countyNameFromStoredExport(stored),
        sourceUrl: stored.url,
        fileName: stored.objectKey,
        electionDate: stored.date,
      });
      return !parsed.needsOcr && parsed.certification.accepted && parsed.tallies.length > 0;
    } catch {
      return false;
    }
  },
};

export const SOURCE: StateResultsSource = tnCountyCanvassResults;
