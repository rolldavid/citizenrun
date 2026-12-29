// Florida County Election Night Reporting (enr.electionsfl.org) party committee roster reader.
// Reads August 2024 primary State Executive Committee and Precinct Committee contests across
// verified Florida county summary pages supporting both HTML layouts published on the platform:
// 1. Standard table layout (`<td class="ChoiceColumn">` + `TotalVotes` + `Vote For N`).
// 2. ResultsRow card layout (`<div class="row ResultsRow">` + `ChoiceColumn` + `ResultsColumn`).
//
// Under Fla. Stat. § 103.091(4), Florida party committee terms run four years commencing
// December 1 following the presidential general election (2024-12-01 through 2028-11-30; next
// election August 2028). A committee title with zero parsed candidates fails the county
// explicitly rather than returning silent emptiness. On layout 2 where `Vote For N` is omitted,
// multi-seat precinct contests are held until seat counts are confirmed.
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['fl-enr-party-rosters'] as const;

export const FL_ENR_HOST = 'enr.electionsfl.org';
const MAX_PAGE_BYTES = 8_000_000;

export type FlEnrCountyPage = {
  readonly code: string;
  readonly county: string;
  readonly url: string;
  readonly expectedLayout: 'first' | 'second';
};

/** Verified August 2024 Florida primary summary pages with party committee contests (25 counties). */
export const FL_ENR_PRIMARY_2024_PAGES: readonly FlEnrCountyPage[] = [
  {
    code: 'ALA',
    county: 'Alachua County',
    url: 'https://enr.electionsfl.org/ALA/3617/Summary/',
    expectedLayout: 'second',
  },
  {
    code: 'BRE',
    county: 'Brevard County',
    url: 'https://enr.electionsfl.org/BRE/3618/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'BRO',
    county: 'Broward County',
    url: 'https://enr.electionsfl.org/BRO/3669/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'CIT',
    county: 'Citrus County',
    url: 'https://enr.electionsfl.org/CIT/Summary/3641/',
    expectedLayout: 'first',
  },
  {
    code: 'CLA',
    county: 'Clay County',
    url: 'https://enr.electionsfl.org/CLA/Summary/3634/',
    expectedLayout: 'first',
  },
  {
    code: 'CLL',
    county: 'Collier County',
    url: 'https://enr.electionsfl.org/CLL/3652/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'CLM',
    county: 'Columbia County',
    url: 'https://enr.electionsfl.org/CLM/Summary/3611/',
    expectedLayout: 'first',
  },
  {
    code: 'DUV',
    county: 'Duval County',
    url: 'https://enr.electionsfl.org/DUV/3614/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'ESC',
    county: 'Escambia County',
    url: 'https://enr.electionsfl.org/ESC/3590/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'FRA',
    county: 'Franklin County',
    url: 'https://enr.electionsfl.org/FRA/3661/Summary/',
    expectedLayout: 'second',
  },
  {
    code: 'HIL',
    county: 'Hillsborough County',
    url: 'https://enr.electionsfl.org/HIL/Summary/3604/',
    expectedLayout: 'first',
  },
  {
    code: 'IND',
    county: 'Indian River County',
    url: 'https://enr.electionsfl.org/IND/3644/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'LEE',
    county: 'Lee County',
    url: 'https://enr.electionsfl.org/LEE/3673/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'MAN',
    county: 'Manatee County',
    url: 'https://enr.electionsfl.org/MAN/3671/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'MON',
    county: 'Monroe County',
    url: 'https://enr.electionsfl.org/MON/3636/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'MRN',
    county: 'Marion County',
    url: 'https://enr.electionsfl.org/MRN/3627/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'OKA',
    county: 'Okaloosa County',
    url: 'https://enr.electionsfl.org/OKA/3660/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'ORA',
    county: 'Orange County',
    url: 'https://enr.electionsfl.org/ORA/3643/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'PAL',
    county: 'Palm Beach County',
    url: 'https://enr.electionsfl.org/PAL/3630/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'PAS',
    county: 'Pasco County',
    url: 'https://enr.electionsfl.org/PAS/3626/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'SAN',
    county: 'Santa Rosa County',
    url: 'https://enr.electionsfl.org/SAN/3647/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'SAR',
    county: 'Sarasota County',
    url: 'https://enr.electionsfl.org/SAR/3659/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'STL',
    county: 'St. Lucie County',
    url: 'https://enr.electionsfl.org/STL/3653/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'TAY',
    county: 'Taylor County',
    url: 'https://enr.electionsfl.org/TAY/3600/Summary/',
    expectedLayout: 'first',
  },
  {
    code: 'VOL',
    county: 'Volusia County',
    url: 'https://enr.electionsfl.org/VOL/3609/Summary/',
    expectedLayout: 'first',
  },
];

export const FL_ENR_PARTY_ROSTERS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida County ENR Primary Party Committee Results (25 Counties)',
  publisher: 'Florida Supervisors of Elections (VR Systems ENR)',
  url: 'https://enr.electionsfl.org/SAR/3659/Summary/',
  hosts: [FL_ENR_HOST],
  form: 'html',
  cadence: 'on_publication',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'termYears',
    'asOf',
  ],
  notes:
    'Reads August 2024 Florida county ENR primary summary pages across 25 verified counties supporting both table and ResultsRow layouts. Terms run four years under F.S. 103.091(4) from December 1, 2024 through November 30, 2028. Fails explicitly when a committee title carries no candidates; holds ties, zero-vote contests, and layout-2 precinct contests lacking a printed Vote For count.',
};

/** August 2024 committee members serve four-year terms commencing December 1, 2024 through November 30, 2028 (Fla. Stat. § 103.091(4)). */
export function flEnrPartyPeriod(day: string): boolean {
  return validIsoDay(day) && day >= '2024-12-01' && day < '2028-12-01';
}

export type FlEnrCandidate = {
  readonly name: string;
  readonly party: string | null;
  readonly votes: number;
};

export type FlEnrContest = {
  readonly title: string;
  readonly seats: number | null;
  readonly layout: 'first' | 'second';
  readonly isStateCommittee: boolean;
  readonly candidates: readonly FlEnrCandidate[];
};

export type FlEnrCountyParseOutcome =
  | {
      readonly kind: 'ok';
      readonly county: FlEnrCountyPage;
      readonly rows: readonly DirectoryRow[];
      readonly contests: readonly FlEnrContest[];
      readonly heldContests: number;
      readonly droppedContact: number;
      readonly contentHash: string;
    }
  | {
      readonly kind: 'format';
      readonly county: FlEnrCountyPage;
      readonly reason: string;
    };

const HTML_ENTITIES: Readonly<Record<string, string>> = Object.freeze({
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
});

function decodeEntities(raw: string): string {
  return raw
    .replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39);/giu, (m) => HTML_ENTITIES[m.toLowerCase()] ?? m)
    .replace(/&#(\d+);/gu, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/giu, (_, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
}

function stripTags(raw: string): string {
  return words(decodeEntities(raw.replace(/<[^>]*>/gu, ' ')));
}

function normalizePartyCode(
  code: string | null,
  contestTitle: string,
): { readonly key: string; readonly label: string } | null {
  const token = (code ?? '').trim().toUpperCase();
  if (token === 'REP' || token === 'R') return { key: 'republican', label: 'Republican' };
  if (token === 'DEM' || token === 'D') return { key: 'democratic', label: 'Democratic' };
  if (token === 'LPF') return { key: 'libertarian', label: 'Libertarian' };
  if (token === 'GRE') return { key: 'green', label: 'Green' };
  if (/\b(?:republican|rep)\b/iu.test(contestTitle)) {
    return { key: 'republican', label: 'Republican' };
  }
  if (/\b(?:democratic|democrat|dem)\b/iu.test(contestTitle)) {
    return { key: 'democratic', label: 'Democratic' };
  }
  if (/\blibertarian\b/iu.test(contestTitle)) return { key: 'libertarian', label: 'Libertarian' };
  if (/\bgreen\b/iu.test(contestTitle)) return { key: 'green', label: 'Green' };
  return null;
}

function parseCandidateNameAndParty(rawName: string): {
  readonly name: string;
  readonly partyCode: string | null;
} {
  const cleaned = words(decodeEntities(rawName));
  const partyMatch = /\((REP|DEM|LPF|GRE)\)\s*$/u.exec(cleaned);
  const partyCode = partyMatch?.[1] ?? null;
  const name = words(cleaned.replace(/\s*\((?:REP|DEM|LPF|GRE)\)\s*$/u, ''));
  return { name, partyCode };
}

function parseFirstLayoutCandidates(block: string): FlEnrCandidate[] {
  const out: FlEnrCandidate[] = [];
  const rowRe = /<td\s+class="ChoiceColumn">([\s\S]*?)<\/tr>/giu;
  for (let m = rowRe.exec(block); m !== null; m = rowRe.exec(block)) {
    const rowHtml = m[1] ?? '';
    const beforeDiv = rowHtml.split('<div', 1)[0] ?? '';
    const rawName = stripTags(beforeDiv);
    const votesMatch = /TotalVotes">\s*([\d,]+)/u.exec(rowHtml);
    if (rawName === '' || votesMatch?.[1] === undefined) continue;
    const { name, partyCode } = parseCandidateNameAndParty(rawName);
    const votes = Number(votesMatch[1].replaceAll(',', ''));
    if (name !== '' && Number.isInteger(votes) && votes >= 0) {
      out.push({ name, party: partyCode, votes });
    }
  }
  return out;
}

function parseSecondLayoutCandidates(block: string): FlEnrCandidate[] {
  const out: FlEnrCandidate[] = [];
  const rowRe =
    /<div\s+class="row\s+ResultsRow">([\s\S]*?)(?=<div\s+class="row\s+ResultsRow">|<div\s+class="TotalColumn|$)/giu;
  for (let m = rowRe.exec(block); m !== null; m = rowRe.exec(block)) {
    const rowHtml = m[1] ?? '';
    const nameMatch = /class="ChoiceColumn[^"]*">\s*([^<]+)/iu.exec(rowHtml);
    const votesMatch = /class="ResultsColumn[^"]*"[^>]*>\s*([\d,]+)\s*</iu.exec(rowHtml);
    if (nameMatch?.[1] === undefined || votesMatch?.[1] === undefined) continue;
    const { name, partyCode } = parseCandidateNameAndParty(nameMatch[1]);
    const votes = Number(votesMatch[1].replaceAll(',', ''));
    if (name !== '' && Number.isInteger(votes) && votes >= 0) {
      out.push({ name, party: partyCode, votes });
    }
  }
  return out;
}

/**
 * Selects top-N winners strictly by votes: drops write-ins and zero-vote rows, and leaves tied
 * seats at the cutoff empty (excluding all candidates tied at the boundary).
 */
export function selectFlEnrWinners(
  seats: number,
  candidates: readonly FlEnrCandidate[],
): readonly FlEnrCandidate[] {
  if (!Number.isInteger(seats) || seats <= 0) return [];
  const eligible = candidates
    .filter((c) => !/\bwrite[\s-]*in\b/iu.test(c.name) && c.votes > 0)
    .sort((a, b) => b.votes - a.votes || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));

  if (eligible.length === 0) return [];
  if (eligible.length > seats) {
    const cutoff = eligible[seats - 1];
    const next = eligible[seats];
    if (cutoff !== undefined && next !== undefined && cutoff.votes === next.votes) {
      return eligible.filter((c) => c.votes > next.votes);
    }
  }
  return eligible.slice(0, seats);
}

function extractSeatFromTitle(title: string, isStateCommittee: boolean): string | null {
  if (isStateCommittee) {
    if (/\bcommitteewom[ae]n\b/iu.test(title)) return 'State Committeewoman';
    if (/\bcommitteem[ae]n\b/iu.test(title)) return 'State Committeeman';
    return 'State Committee';
  }
  const stripped = title.replace(
    /\bprecinct\s+committee(?:wo)?m[ae]n\b|\bprecinct\s+committeepersons?\b/giu,
    '',
  );
  const pct = /\b(?:precinct|pct\.?)\s*#?\s*([A-Za-z0-9-]+)\b/iu.exec(stripped);
  if (pct?.[1]) return `Precinct ${pct[1].toUpperCase()}`;
  const dist = /\b(?:district|dist\.?)\s*#?\s*([A-Za-z0-9-]+)\b/iu.exec(stripped);
  if (dist?.[1]) return `District ${dist[1].toUpperCase()}`;
  // Handles titles where the precinct code follows `Precinct Committeeman/Committeewoman` directly
  // or in parentheses (e.g. Broward `Precinct Committeeman X018`, Volusia `REP Precinct Committeeman 305`,
  // St. Lucie `Precinct Committeeman (36)`).
  const trailingCode =
    /\bprecinct\s+committee(?:wo)?m[ae]n\s*(?:[-,:]\s*)?\(?([A-Z]?\d{1,5}[A-Z]?)\)?\b/iu.exec(
      title,
    );
  if (trailingCode?.[1]) return `Precinct ${trailingCode[1].toUpperCase()}`;
  return null;
}

function canonicalOfficeTitle(title: string, isStateCommittee: boolean): string {
  if (isStateCommittee) {
    if (/\bcommitteewom[ae]n\b/iu.test(title)) return 'State Committeewoman';
    if (/\bcommitteem[ae]n\b/iu.test(title)) return 'State Committeeman';
    return 'State Executive Committee Member';
  }
  if (/\bcommitteewom[ae]n\b/iu.test(title)) return 'Precinct Committeewoman';
  if (/\bcommitteem[ae]n\b/iu.test(title)) return 'Precinct Committeeman';
  return 'Precinct Committeeperson';
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one Florida ENR county summary HTML document across both verified layouts.
 * Fails the county explicitly (`kind: 'format'`) whenever a committee contest title yields zero
 * candidates under both layouts, preventing silent empty-page regressions.
 */
export function parseFlEnrCountyPage(
  html: string,
  county: FlEnrCountyPage,
  readOn: string,
): FlEnrCountyParseOutcome {
  if (!flEnrPartyPeriod(readOn)) {
    return { kind: 'format', county, reason: 'outside_term_period' };
  }

  const labelRe = /<label>\s*([^<]*[Cc]ommittee[^<]*?)\s*<\/label>/gu;
  const committeeMarks: { readonly start: number; readonly title: string }[] = [];
  for (let m = labelRe.exec(html); m !== null; m = labelRe.exec(html)) {
    const title = words(decodeEntities(m[1] ?? ''));
    if (title !== '') committeeMarks.push({ start: m.index, title });
  }

  // Boundaries for layout 1 (`<label>...</label></label>`) and layout 2 (`class="Race row"`).
  const firstBoundaries: number[] = [];
  const allLabelRe = /<label>\s*[^<]+<\/label>\s*<\/label>/gu;
  for (let m = allLabelRe.exec(html); m !== null; m = allLabelRe.exec(html)) {
    firstBoundaries.push(m.index);
  }
  firstBoundaries.push(html.length);

  const raceRowBoundaries: number[] = [];
  const raceRowRe = /class="Race\s+row"/giu;
  for (let m = raceRowRe.exec(html); m !== null; m = raceRowRe.exec(html)) {
    raceRowBoundaries.push(m.index);
  }
  raceRowBoundaries.push(html.length);

  const seenTitles = new Set<string>();
  const contests: FlEnrContest[] = [];
  const rawRows: DirectoryRow[] = [];
  let heldContests = 0;

  for (const mark of committeeMarks) {
    if (seenTitles.has(mark.title)) continue;
    seenTitles.add(mark.title);

    const firstEnd = firstBoundaries.find((idx) => idx > mark.start) ?? html.length;
    const secondEnd = raceRowBoundaries.find((idx) => idx > mark.start) ?? html.length;

    const firstBlock = html.slice(mark.start, firstEnd);
    const secondBlock = html.slice(mark.start, secondEnd);

    const voteForMatch = /Vote\s+For\s+(\d+)/iu.exec(firstBlock.slice(0, 600));
    const parsedVoteFor = voteForMatch?.[1] !== undefined ? Number(voteForMatch[1]) : null;
    const isStateCommittee = /\bstate\s+comm/iu.test(mark.title);

    let layout: 'first' | 'second' = 'first';
    let candidates = parseFirstLayoutCandidates(firstBlock);
    if (candidates.length === 0) {
      const secondCandidates = parseSecondLayoutCandidates(secondBlock);
      if (secondCandidates.length > 0) {
        layout = 'second';
        candidates = secondCandidates;
      }
    }

    // Checked invariant: a committee contest title with no parsed candidates must fail the county.
    if (candidates.length === 0) {
      return {
        kind: 'format',
        county,
        reason: `committee_title_without_candidates:${mark.title}`,
      };
    }

    const seats =
      parsedVoteFor !== null ? parsedVoteFor : layout === 'first' ? 1 : isStateCommittee ? 1 : null;

    contests.push({
      title: mark.title,
      seats,
      layout,
      isStateCommittee,
      candidates,
    });

    // Layout 2 omits "Vote For N": hold multi-seat precinct contests until seat count is confirmed.
    if (seats === null) {
      heldContests += 1;
      continue;
    }

    const winners = selectFlEnrWinners(seats, candidates);
    if (winners.length === 0) {
      heldContests += 1;
      continue;
    }

    const officeTitle = canonicalOfficeTitle(mark.title, isStateCommittee);
    const seat = extractSeatFromTitle(mark.title, isStateCommittee);

    for (const winner of winners) {
      if (looksPersonal(winner.name) || looksPersonal(mark.title)) continue;
      const holder = cleanPartyHolder(winner.name);
      if (holder === null) continue;
      const party = normalizePartyCode(winner.party, mark.title);
      if (party === null) continue;

      const unitName = `${county.county} ${party.label} Party`;
      const bodyName = isStateCommittee
        ? `${party.label} State Executive Committee`
        : `${county.county} ${party.label} Executive Committee`;
      const quote = `${county.county} | ${mark.title} | ${holder.full} (${party.label}) | ${String(winner.votes)} votes`;

      rawRows.push(
        directoryRow({
          directory: FL_ENR_PARTY_ROSTERS.key,
          unit: { state: 'FL', name: unitName, kind: null, county: county.county },
          officeTitle,
          bodyName,
          seat,
          holder,
          party: party.key,
          selection: 'elected',
          termStart: '2024-12-01',
          termEnd: '2028-11-30',
          termYears: 4,
          sourceUrl: county.url,
          quote,
          readOn,
          asOf: '2024-08-20',
        }),
      );
    }
  }

  const cleaned = cleanRows(rawRows);
  const sorted = [...cleaned.rows].sort((a, b) =>
    byteOrder(
      `${a.unit.county ?? ''}|${a.party ?? ''}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.county ?? ''}|${b.party ?? ''}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  const contentHash = createHash('sha256')
    .update(
      JSON.stringify(
        contests.map((c) => [
          c.title,
          c.seats,
          c.layout,
          c.candidates.map((cand) => [cand.name, cand.party, cand.votes]),
        ]),
      ),
    )
    .digest('hex');

  return {
    kind: 'ok',
    county,
    rows: sorted,
    contests,
    heldContests,
    droppedContact: cleaned.droppedContact,
    contentHash,
  };
}

export type FlEnrMultiCountyReadResult = DirectoryRead & {
  readonly hashesByCounty?: Readonly<Record<string, string>>;
  readonly preservedCounties?: readonly string[];
};

/**
 * Fetches verified Florida county ENR primary pages, preserving last-good rows per county when a
 * county fetch or layout check fails and returning per-county SHA-256 digests for change detection.
 */
export async function readFlEnrPartyRosters(
  ctx: RunContext,
  opts: {
    readonly pages?: readonly FlEnrCountyPage[];
    readonly previousRowsByCounty?: Readonly<Record<string, readonly DirectoryRow[]>>;
  } = {},
): Promise<FlEnrMultiCountyReadResult> {
  const pages = opts.pages ?? FL_ENR_PRIMARY_2024_PAGES;
  const previousByCounty = opts.previousRowsByCounty ?? {};

  if (!flEnrPartyPeriod(ctx.today)) {
    return {
      kind: 'format',
      directory: FL_ENR_PARTY_ROSTERS.key,
      url: FL_ENR_PARTY_ROSTERS.url,
    };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const unreadLines: string[] = [];
  const preservedCounties: string[] = [];
  const hashesByCounty: Record<string, string> = {};
  let documents = 0;
  let droppedContact = 0;

  for (const page of pages) {
    const res = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_PAGE_BYTES,
      state: 'FL',
    });

    if (res.kind !== 'ok') {
      if (res.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      const fallback = previousByCounty[page.code];
      if (fallback !== undefined && fallback.length > 0) {
        allRows.push(...fallback);
        preservedCounties.push(page.code);
      }
      continue;
    }

    documents += 1;
    const html = Buffer.from(res.bytes).toString('utf8');
    const parsed = parseFlEnrCountyPage(html, page, ctx.today);
    if (parsed.kind !== 'ok') {
      failed.push(page.url);
      unreadLines.push(`${page.code}: ${parsed.reason}`);
      const fallback = previousByCounty[page.code];
      if (fallback !== undefined && fallback.length > 0) {
        allRows.push(...fallback);
        preservedCounties.push(page.code);
      }
      continue;
    }

    hashesByCounty[page.code] = parsed.contentHash;
    droppedContact += parsed.droppedContact;
    allRows.push(...parsed.rows);
    if (parsed.heldContests > 0) {
      unreadLines.push(`${page.code}: ${String(parsed.heldContests)} contests held`);
    }
  }

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length === 0 && documents === 0) {
    return {
      kind: 'fetch_error',
      directory: FL_ENR_PARTY_ROSTERS.key,
      url: pages[0]?.url ?? FL_ENR_PARTY_ROSTERS.url,
    };
  }

  const sorted = [...cleaned.rows].sort((a, b) =>
    byteOrder(
      `${a.unit.county ?? ''}|${a.party ?? ''}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.county ?? ''}|${b.party ?? ''}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );

  return {
    kind: 'ok',
    directory: FL_ENR_PARTY_ROSTERS.key,
    rows: sorted,
    counts: countsOf(
      sorted,
      documents,
      droppedContact + cleaned.droppedContact,
      unreadLines.length,
    ),
    refused,
    failed,
    unreadLines,
    hashesByCounty,
    preservedCounties,
  };
}
