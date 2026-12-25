// Certified 2026 county primary party-office rosters extracted from official
// non-Clarity county clerk and board of elections PDF reports across four states:
// 1. Calhoun County, MI — August 4, 2026 Primary Official Statement of Votes Cast
//    (certified August 13, 2026, Democratic & Republican Precinct Delegates, MCL 168.623a)
// 2. Clatsop County, OR — May 19, 2026 Primary Official Precinct Committee Person Summary
//    (Democratic & Republican PCPs, ORS 248.015)
// 3. Sweetwater County, WY — August 18, 2026 Primary Official Election Summary
//    (Democratic & Republican Precinct Committeemen & Committeewomen, W.S. 22-4-101)
// 4. Snyder County, PA — May 19, 2026 Primary Official Precinct Summary
//    (Democratic County Committee, 25 P.S. § 2837)
// 5. Elk County, PA — May 19, 2026 Primary Official Precinct Summary
//    (Democratic County Committee, 25 P.S. § 2837)
// 6. Susquehanna County, PA — May 19, 2026 Primary Official Canvass Report
//    (Democratic & Republican County Committee, 25 P.S. § 2837)
// Strictly rejects unofficial reports; emits only deterministic ballot-listed winners
// strictly exceeding cutoff ties and write-in totals; zero personal contact fields.
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  parseEssSummaryLines,
  parseUsDate,
  partyPersonId,
  pdfPagesToLines,
  pickDeterministicWinners,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import type { CandidateTally } from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-calhoun-precinct-delegates',
  'or-clatsop-pcp',
  'wy-sweetwater-precinct-committee',
  'pa-snyder-democratic-committee',
  'pa-elk-democratic-committee',
  'pa-susquehanna-county-committee',
] as const;

const MI_CALHOUN_PDF = 'https://elections.calhouncountymi.gov/August2026/docs/SOV_Offical.pdf';
const OR_CLATSOP_PDF =
  'https://www.clatsopcounty.gov/DocumentCenter/View/4394/May-19-2026-Primary-Election---Precinct-Committeeperson-Result-Summary';
const WY_SWEETWATER_PDF =
  'https://cms7files.revize.com/sweetwaterwy24/2026%20Primary%20Official%20Election%20Summary.pdf';
const PA_SNYDER_PDF =
  'https://www.snydercounty.org/wp-content/uploads/2026/06/Snyder-County-Official-Precinct-Summary-6.2.2026.pdf';
const PA_ELK_PDF = 'https://countyofelkpa.gov/wp-content/uploads/2026_PPrecinct.pdf';
const PA_SUSQUEHANNA_PDF =
  'https://www.susqco.com/getmedia/5227690b-109d-4533-b0d8-61a6bf243605/2026-Primary-Official-Canvass-Report.pdf';

const PARTY_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'termStart',
  'termEnd',
  'asOf',
  'bodyPage',
] as const;

const PA_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'party',
  'selection',
  'asOf',
  'bodyPage',
] as const;

type MajorParty = 'democratic' | 'republican';

export const MI_CALHOUN_PRECINCT_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Calhoun County Democratic and Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Calhoun County Clerk',
  url: MI_CALHOUN_PDF,
  hosts: ['elections.calhouncountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Calhoun County Clerk August 4, 2026 Primary Statement of Votes Cast PDF (OFFICIAL RESULTS, certified August 13, 2026). Emits deterministic Democratic and Republican Precinct Delegate winners strictly outvoting cutoff ties and unresolved write-in totals; zero personal contact fields.',
};

export const OR_CLATSOP_PCP: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'OR',
  name: 'Clatsop County Democratic and Republican Precinct Committeepersons Elected May 19, 2026',
  publisher: 'Clatsop County Clerk & Elections',
  url: OR_CLATSOP_PDF,
  hosts: ['www.clatsopcounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Clatsop County May 19, 2026 Primary Election Precinct Committee Person Summary PDF (OFFICIAL RESULTS, certified June 15, 2026). Emits deterministic Democratic and Republican PCP winners strictly outvoting cutoff ties and write-in totals; zero personal contact fields.',
};

export const WY_SWEETWATER_PRECINCT_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'WY',
  name: 'Sweetwater County Democratic and Republican Precinct Committeemen and Committeewomen Elected August 18, 2026',
  publisher: 'Sweetwater County Clerk',
  url: WY_SWEETWATER_PDF,
  hosts: ['cms7files.revize.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Sweetwater County Clerk August 18, 2026 Primary Election Summary PDF (OFFICIAL RESULTS, certified August 31, 2026). Emits deterministic Democratic and Republican Precinct Committeeman and Committeewoman winners strictly outvoting cutoff ties and write-in totals; zero personal contact fields.',
};

export const PA_SNYDER_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'PA',
  name: 'Snyder County Democratic County Committee Elected May 19, 2026',
  publisher: 'Snyder County Bureau of Elections',
  url: PA_SNYDER_PDF,
  hosts: ['www.snydercounty.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Snyder County May 19, 2026 General Primary Official Precinct Summary PDF (OFFICIAL RESULTS, certified June 2, 2026). Emits deterministic Democratic County Committee winners strictly outvoting cutoff ties and write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_ELK_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'PA',
  name: 'Elk County Democratic County Committee Elected May 19, 2026',
  publisher: 'Elk County Elections & Voter Registration',
  url: PA_ELK_PDF,
  hosts: ['countyofelkpa.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Elk County May 19, 2026 General Primary Official Precinct Summary PDF (OFFICIAL RESULTS, certified May 27, 2026). Emits deterministic Democratic County Committee Member winners strictly outvoting cutoff ties and write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const PA_SUSQUEHANNA_COUNTY_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'PA',
  name: 'Susquehanna County Democratic and Republican County Committee Elected May 19, 2026',
  publisher: 'Susquehanna County Board of Elections',
  url: PA_SUSQUEHANNA_PDF,
  hosts: ['www.susqco.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PA_FIELDS],
  notes:
    'Official Susquehanna County May 19, 2026 Primary Official Canvass Report PDF (CERTIFICATION OF COMPUTATION, OFFICIAL, June 8, 2026). Emits deterministic ballot-listed Democratic and Republican County Committee winners strictly outvoting cutoff ties and write-in totals; excludes State Committee contests and carries zero personal contact fields.',
};

export const COUNTY_PRIMARY_PARTY_BATCH23_SOURCES: readonly DirectorySource[] = [
  MI_CALHOUN_PRECINCT_DELEGATES,
  OR_CLATSOP_PCP,
  WY_SWEETWATER_PRECINCT_COMMITTEE,
  PA_SNYDER_DEMOCRATIC_COMMITTEE,
  PA_ELK_DEMOCRATIC_COMMITTEE,
  PA_SUSQUEHANNA_COUNTY_COMMITTEE,
] as const;

export function countyPrimaryBatch23Period(state: string, day: string): boolean {
  if (!validIsoDay(day)) return false;
  if (state === 'MI') return day >= '2026-08-15' && day < '2028-09-01';
  if (state === 'OR') return day >= '2026-06-01' && day < '2028-06-01';
  if (state === 'WY') return day >= '2026-08-25' && day < '2028-09-01';
  if (state === 'PA') return day >= '2026-06-01' && day < '2030-06-01';
  return false;
}

function parseCount(raw: string): number {
  return Number(raw.replaceAll(',', ''));
}

function dedupeByPartyPerson<
  T extends { readonly party: MajorParty; readonly winner: CandidateTally },
>(winners: readonly T[]): T[] {
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const w of winners) {
    const pid = `${w.party}|${partyPersonId(w.winner.holder)}`;
    if (seen.has(pid)) duplicates.add(pid);
    seen.add(pid);
  }
  return winners.filter((w) => !duplicates.has(`${w.party}|${partyPersonId(w.winner.holder)}`));
}

// ============================================================================
// 1. Calhoun County, MI — Dominion Statement of Votes Cast PDF (OFFICIAL)
// ============================================================================

export function parseMiCalhounSovPages(
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: MI_CALHOUN_PDF } as const;
  if (!countyPrimaryBatch23Period('MI', day)) return invalid;

  const firstPageLines = pdfPagesToLines(pages.slice(0, 2));
  if (
    !firstPageLines.some((l) => /\bOFFICIAL RESULTS\b/u.test(l)) ||
    firstPageLines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!firstPageLines.some((l) => /August\s+0?4,\s+2026/iu.test(l))) return invalid;

  let asOf = '2026-08-04';
  for (const l of firstPageLines) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (const page of pages) {
    const lines = pdfPagesToLines([page]);
    const titleLine = lines.find((l) =>
      /^(.+?)\s+Delegate\s+\((DEM|REP)\)\s+\(Vote for\s+(\d+)\)$/iu.test(l),
    );
    if (!titleLine) continue;
    const tm = /^(.+?)\s+Delegate\s+\((DEM|REP)\)\s+\(Vote for\s+(\d+)\)$/iu.exec(titleLine);
    if (!tm?.[1] || !tm[2] || !tm[3]) continue;

    const seat = titleCasePlace(words(tm[1].replace(/,\s*/gu, ' ')));
    const party: MajorParty = tm[2].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    const voteFor = Number(tm[3]);
    if (!seat || voteFor <= 0) continue;

    // Extract candidate names in x-order from the column header band (where "(DEM)" or "(REP)" sits).
    const partyTag = party === 'democratic' ? '(DEM)' : '(REP)';
    const headerCandidates: { readonly name: string; readonly x: number }[] = [];
    const tagItems = page
      .filter((it) => words(it.str).toUpperCase() === partyTag && it.x >= 260)
      .sort((a, b) => a.x - b.x);

    const firstTag = tagItems[0];
    if (!firstTag) {
      vacant++;
      continue;
    }

    const headerY = firstTag.y;
    const bandItems = page
      .filter((it) => Math.abs(it.y - headerY) <= 8 && it.x >= 280)
      .sort((a, b) => a.x - b.x);

    const totalVotesItem = bandItems.find((it) => /^Total\s+Votes$/iu.test(words(it.str)));
    const writeInItem = bandItems.find((it) => /^(?:Unresolved|Write-In)$/iu.test(words(it.str)));
    if (!totalVotesItem) continue;

    // Group tokens between previous marker and each "(DEM)"/"(REP)" tag.
    let leftBound = 280;
    const regVoters = bandItems.find((it) => /^Voters$/iu.test(words(it.str)));
    if (regVoters && regVoters.x < firstTag.x) leftBound = regVoters.x + 1;

    for (const tag of tagItems) {
      const nameParts = bandItems
        .filter((it) => it.x > leftBound && it.x < tag.x)
        .map((it) => words(it.str))
        .filter((s) => s && !/^(?:Registered|Voters|Times|Cast|Precinct|County)$/iu.test(s));
      const fullName = words(nameParts.join(' '));
      if (fullName) {
        headerCandidates.push({ name: fullName, x: tag.x });
      }
      leftBound = tag.x + 1;
    }
    if (!headerCandidates.length) {
      vacant++;
      continue;
    }

    // Find the right-hand "County - Total" row (x >= 200) for vote totals.
    const totalLabel = page.find(
      (it) => /^County\s*-\s*Total$/iu.test(words(it.str)) && it.x >= 200,
    );
    if (!totalLabel) continue;
    const totalNums = page
      .filter((it) => Math.abs(it.y - totalLabel.y) <= 4 && it.x > totalLabel.x + 10)
      .sort((a, b) => a.x - b.x)
      .map((it) => ({ x: it.x, raw: words(it.str) }))
      .filter((o) => /^\d[\d,]*$/u.test(o.raw));

    const expectedCols = headerCandidates.length + (writeInItem ? 2 : 1);
    if (totalNums.length < headerCandidates.length + 1 || totalNums.length > expectedCols + 1) {
      continue;
    }

    // Verify sum of candidate votes matches Total Votes column as a strict alignment guard.
    const candVotes = totalNums.slice(0, headerCandidates.length).map((n) => parseCount(n.raw));
    const totalNum = totalNums[headerCandidates.length];
    if (!totalNum) continue;
    const reportedTotal = parseCount(totalNum.raw);
    const candSum = candVotes.reduce((a, b) => a + b, 0);
    if (candSum !== reportedTotal) continue;

    const writeInNum = totalNums[headerCandidates.length + 1];
    const writeInCeiling = writeInItem && writeInNum ? parseCount(writeInNum.raw) : 0;

    const tallies: CandidateTally[] = [];
    for (let idx = 0; idx < headerCandidates.length; idx++) {
      const cand = headerCandidates[idx];
      const votes = candVotes[idx];
      if (!cand || votes === undefined) continue;
      const holder = cleanPartyHolder(cand.name);
      if (!holder) continue;
      tallies.push({ holder, votes, rawName: cand.name });
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: titleLine, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'MI',
        kind: null,
        name: `Calhoun County ${partyLabel} Party`,
        county: 'Calhoun County',
      },
      officeTitle: 'Precinct Delegate',
      bodyName: `Calhoun County ${partyLabel} Convention`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: '2026-08-04',
      termEnd: '2028-08-08',
      bodyPage: MI_CALHOUN_PDF,
      sourceUrl: MI_CALHOUN_PDF,
      quote: ['Calhoun County Clerk', item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, MI_CALHOUN_PDF, candidates, vacant);
}

// ============================================================================
// 2. Clatsop County, OR — Official Precinct Committee Person Summary PDF
// ============================================================================

const CLATSOP_SKIP =
  /^(?:Precinct Committee Person Summary|Clatsop County|May 19, 2026|TOTAL|Overvotes|Undervotes|Contest Totals|Not Assigned|Page \d+|Election Summary|Report generated)/iu;

export function parseOrClatsopLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: OR_CLATSOP_PDF } as const;
  if (!countyPrimaryBatch23Period('OR', day)) return invalid;
  if (
    !lines.some((l) => /\bOFFICIAL RESULTS\b/u.test(l)) ||
    lines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /May 19, 2026/iu.test(l))) return invalid;

  let asOf = '2026-05-19';
  for (const l of lines) {
    const d = parseUsDate(l);
    if (d) {
      asOf = d;
      break;
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (let i = 1; i < lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(lines[i - 1] ?? '');
    const tm =
      /^(DEM|REP)\s+Precinct\s+Committee\s+Person\s*-\s*(?:Democrat|Republican)\s+(.+)$/iu.exec(
        title,
      );
    if (!tm?.[1] || !tm[2]) continue;

    const party: MajorParty = tm[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    const seat = titleCasePlace(words(tm[2]));
    const voteFor = Number(vf[1]);
    if (!seat || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j] ?? '';
      if (/^Vote For\s+\d+$/iu.test(line)) break;
      if (/^(?:DEM|REP)\s+Precinct\s+Committee\s+Person\b/iu.test(line)) break;
      if (/^Overvotes\b|^Contest Totals\b/iu.test(line)) break;
      if (CLATSOP_SKIP.test(line)) continue;

      const wiM = /^Write-In Totals\s+(\d[\d,]*)$/iu.exec(line);
      if (wiM?.[1]) {
        writeInCeiling = Math.max(writeInCeiling, parseCount(wiM[1]));
        continue;
      }
      const candM = /^(.+?)\s+(\d[\d,]*)$/u.exec(line);
      if (!candM?.[1] || !candM[2]) continue;
      if (/^Write-In:/iu.test(candM[1])) continue;
      const holder = cleanPartyHolder(candM[1]);
      if (!holder) continue;
      tallies.push({ holder, votes: parseCount(candM[2]), rawName: candM[1] });
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: title, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OR',
        kind: null,
        name: `Clatsop County ${partyLabel} Party`,
        county: 'Clatsop County',
      },
      officeTitle: `Precinct Committeeperson, Precinct ${item.seat}`,
      bodyName: `Clatsop County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: '2026-05-19',
      termEnd: '2028-05-16',
      bodyPage: OR_CLATSOP_PDF,
      sourceUrl: OR_CLATSOP_PDF,
      quote: ['Clatsop County Clerk & Elections', item.rawTitle, item.winner.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, OR_CLATSOP_PDF, candidates, vacant);
}

// ============================================================================
// 3. Sweetwater County, WY — Official Primary Election Summary PDF
// ============================================================================

const SWEETWATER_SKIP =
  /^(?:Sweetwater County|Primary 2026|August 18, 2026|TOTAL\b|Overvotes|Undervotes|Contest Totals|Not Assigned|Election Summary|Page \d+|Report generated|Statistics)/iu;

export function parseWySweetwaterLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: WY_SWEETWATER_PDF } as const;
  if (!countyPrimaryBatch23Period('WY', day)) return invalid;
  if (
    !lines.some((l) => /\bOFFICIAL RESULTS\b/u.test(l)) ||
    lines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }
  if (!lines.some((l) => /August 18, 2026/iu.test(l))) return invalid;

  let asOf = '2026-08-18';
  for (const l of lines) {
    if (/Election Summary/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly roleLabel: 'Precinct Committeeman' | 'Precinct Committeewoman';
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (let i = 1; i < lines.length; i++) {
    const vf = /^Vote For\s+(\d+)$/iu.exec(lines[i] ?? '');
    if (!vf?.[1]) continue;
    const title = words(lines[i - 1] ?? '');
    const tm = /^(DEM|REP)\s+PRECINCT\s+COMMITTEE(MAN|WOMAN)\s+(.+)$/iu.exec(title);
    if (!tm?.[1] || !tm[2] || !tm[3]) continue;

    const party: MajorParty = tm[1].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    const roleLabel =
      tm[2].toUpperCase() === 'MAN' ? 'Precinct Committeeman' : 'Precinct Committeewoman';
    const seat = words(tm[3]);
    const voteFor = Number(vf[1]);
    if (!seat || voteFor <= 0) continue;

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j] ?? '';
      if (/^Vote For\s+\d+$/iu.test(line)) break;
      if (/^(?:DEM|REP)\s+PRECINCT\s+COMMITTEE/iu.test(line)) break;
      if (/^Overvotes\b|^Contest Totals\b/iu.test(line)) break;
      if (SWEETWATER_SKIP.test(line)) continue;

      const wiM = /^Write-In Totals\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/iu.exec(line);
      if (wiM?.[1]) {
        writeInCeiling = Math.max(writeInCeiling, parseCount(wiM[1]));
        continue;
      }
      const candM = /^(.+?)\s+(\d[\d,]*)\s+\d+(?:\.\d+)?%$/u.exec(line);
      if (!candM?.[1] || !candM[2]) continue;
      if (/^Write-In:/iu.test(candM[1])) continue;
      const holder = cleanPartyHolder(candM[1]);
      if (!holder) continue;
      tallies.push({ holder, votes: parseCount(candM[2]), rawName: candM[1] });
    }

    const picked = pickDeterministicWinners(tallies, voteFor, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, roleLabel, rawTitle: title, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'WY',
        kind: null,
        name: `Sweetwater County ${partyLabel} Party`,
        county: 'Sweetwater County',
      },
      officeTitle: `${item.roleLabel}, Precinct ${item.seat}`,
      bodyName: `Sweetwater County ${partyLabel} Central Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      termStart: '2026-08-18',
      termEnd: '2028-08-22',
      bodyPage: WY_SWEETWATER_PDF,
      sourceUrl: WY_SWEETWATER_PDF,
      quote: ['Sweetwater County Clerk', item.rawTitle, item.winner.holder.full].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, WY_SWEETWATER_PDF, candidates, vacant);
}

// ============================================================================
// 4 & 5. Snyder County, PA and Elk County, PA — Official ES&S Precinct Summaries
// ============================================================================

export function parsePaSnyderLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: PA_SNYDER_PDF } as const;
  if (!countyPrimaryBatch23Period('PA', day)) return invalid;
  if (
    !lines.some((l) => /May 19, 2026/iu.test(l)) ||
    !lines.some((l) => /SNYDER COUNTY/iu.test(l))
  ) {
    return invalid;
  }

  const parsed = parseEssSummaryLines(lines);
  if (!parsed.official) return invalid;

  let asOf = parsed.asOf ?? '2026-05-19';
  for (const l of lines) {
    if (/Precinct Summary/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  // In Snyder County's Electionware precinct report, each precinct runs its Democratic
  // ballot section (starting with DEM GOVERNOR / DEM LIEUTENANT GOVERNOR) followed by
  // COUNTY COMMITTEE <PRECINCT> and then REP GOVERNOR. Track party explicitly.
  let currentParty: MajorParty | null = null;
  for (const contest of parsed.contests) {
    if (/^DEM\s+/u.test(contest.title)) currentParty = 'democratic';
    else if (/^REP\s+/u.test(contest.title)) currentParty = 'republican';

    const m = /^COUNTY\s+COMMITTEE\s+(.+)$/iu.exec(contest.title);
    if (!m?.[1] || currentParty !== 'democratic') continue;

    const seat = titleCasePlace(words(m[1]));
    if (!seat) continue;

    const tallies: CandidateTally[] = [];
    for (const ch of contest.candidates) {
      const holder = cleanPartyHolder(ch.name);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.name });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, contest.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party: 'democratic', seat, rawTitle: contest.title, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Snyder County Democratic Party',
        county: 'Snyder County',
      },
      officeTitle: `County Committee Member, Precinct ${item.seat}`,
      bodyName: 'Snyder County Democratic Committee',
      seat: item.seat,
      holder: item.winner.holder,
      party: 'democratic',
      selection: 'elected',
      bodyPage: PA_SNYDER_PDF,
      sourceUrl: PA_SNYDER_PDF,
      quote: ['Snyder County Bureau of Elections', item.rawTitle, item.winner.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, PA_SNYDER_PDF, candidates, vacant);
}

export function parsePaElkLines(lines: readonly string[], day: string): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: PA_ELK_PDF } as const;
  if (!countyPrimaryBatch23Period('PA', day)) return invalid;
  if (!lines.some((l) => /May 19, 2026/iu.test(l)) || !lines.some((l) => /\bElk\b/u.test(l))) {
    return invalid;
  }

  const parsed = parseEssSummaryLines(lines);
  if (!parsed.official) return invalid;

  let asOf = parsed.asOf ?? '2026-05-19';
  for (const l of lines) {
    if (/Precinct Summary/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (const contest of parsed.contests) {
    const m = /^DEM\s+ELK\s+COUNTY\s+DEMOCRATIC\s+COMMITTEE\s+MEMBER\s+(.+)$/iu.exec(contest.title);
    if (!m?.[1]) continue;

    const seat = titleCasePlace(words(m[1]));
    if (!seat) continue;

    const tallies: CandidateTally[] = [];
    for (const ch of contest.candidates) {
      const holder = cleanPartyHolder(ch.name);
      if (!holder) continue;
      tallies.push({ holder, votes: ch.totalVotes, rawName: ch.name });
    }
    const picked = pickDeterministicWinners(tallies, contest.voteFor, contest.writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party: 'democratic', seat, rawTitle: contest.title, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: 'Elk County Democratic Party',
        county: 'Elk County',
      },
      officeTitle: `County Committee Member, Precinct ${item.seat}`,
      bodyName: 'Elk County Democratic Committee',
      seat: item.seat,
      holder: item.winner.holder,
      party: 'democratic',
      selection: 'elected',
      bodyPage: PA_ELK_PDF,
      sourceUrl: PA_ELK_PDF,
      quote: [
        'Elk County Elections & Voter Registration',
        item.rawTitle,
        item.winner.holder.full,
      ].join(PARTY_SEP),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, PA_ELK_PDF, candidates, vacant);
}

// ============================================================================
// 6. Susquehanna County, PA — Official Statement of Votes Cast Canvass PDF
// ============================================================================

export function parsePaSusquehannaPages(
  pages: readonly (readonly PdfItem[])[],
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[5];
  const invalid = { kind: 'format', directory: key, url: PA_SUSQUEHANNA_PDF } as const;
  if (!countyPrimaryBatch23Period('PA', day)) return invalid;

  const allIntroLines = pdfPagesToLines(pages.slice(0, 3));
  if (
    !allIntroLines.some((l) => /CERTIFICATION OF COMPUTATION|\bOFFICIAL\b/u.test(l)) ||
    allIntroLines.some((l) => /\bUNOFFICIAL\b/iu.test(l))
  ) {
    return invalid;
  }

  let asOf = '2026-05-19';
  const allSample = pdfPagesToLines(pages.slice(0, 80));
  if (!allSample.some((l) => /MAY 19,\s*2026/iu.test(l))) return invalid;
  for (const l of allSample) {
    if (/^Date:/iu.test(l)) {
      const d = parseUsDate(l);
      if (d) {
        asOf = d;
        break;
      }
    }
  }

  type Winner = {
    readonly party: MajorParty;
    readonly seat: string;
    readonly rawTitle: string;
    readonly winner: CandidateTally;
  };
  const winners: Winner[] = [];
  let vacant = 0;

  for (const page of pages) {
    const lines = pdfPagesToLines([page]);
    if (!lines.some((l) => /^OFFICIAL$/u.test(l))) continue;
    const titleLine = lines.find((l) => /^(.+?)\s+MBR\s+(DEM|REP)\s+COMMITTEE$/iu.test(l));
    if (!titleLine) continue;
    const tm = /^(.+?)\s+MBR\s+(DEM|REP)\s+COMMITTEE$/iu.exec(titleLine);
    if (!tm?.[1] || !tm[2]) continue;

    const seat = titleCasePlace(words(tm[1]));
    const party: MajorParty = tm[2].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    if (!seat) continue;

    // Locate the column divider row ("Voters I Votes I ... Write-in") and "Jurisdiction Wide".
    const jurisItem = page.find((it) => /^Jurisdiction\s+Wide$/iu.test(words(it.str)));
    const votersItem = page.find((it) => /^Voters$/iu.test(words(it.str)));
    const writeInItem = page.find((it) => /^Write-in$/iu.test(words(it.str)));
    if (!jurisItem || !votersItem || !writeInItem) continue;

    // Candidate column headers sit between votersItem.y - 3 and the party line "(DEMOCRATIC)/(REPUBLICAN)".
    const partyItem = page.find((it) => /^\((?:DEMOCRATIC|REPUBLICAN)\)$/iu.test(words(it.str)));
    if (!partyItem) continue;

    // Pipe separators "|" (rendered as "I" in this font) mark column boundaries along votersItem.y.
    const pipes = page
      .filter(
        (it) =>
          Math.abs(it.y - votersItem.y) <= 3 && (words(it.str) === 'I' || words(it.str) === '|'),
      )
      .map((it) => it.x)
      .sort((a, b) => a - b);

    // Expect at least 2 pipes (after Voters, after Votes) and then 1 pipe per candidate before Write-in.
    if (pipes.length < 3) {
      vacant++;
      continue;
    }

    const candSpans: { readonly left: number; readonly right: number; readonly name: string }[] =
      [];
    for (let p = 1; p < pipes.length; p++) {
      const left = pipes[p];
      if (left === undefined) continue;
      const nextPipe = pipes[p + 1];
      const right = nextPipe !== undefined ? nextPipe : writeInItem.x - 4;
      if (right - left < 12) continue;
      const headerPieces = page
        .filter(
          (it) =>
            it.y < partyItem.y - 2 &&
            it.y >= votersItem.y - 2 &&
            it.x > left + 1 &&
            it.x < right - 1,
        )
        .sort((a, b) => (Math.abs(a.y - b.y) > 3 ? b.y - a.y : a.x - b.x))
        .map((it) => words(it.str))
        .filter(
          (s) =>
            s && s !== 'I' && s !== '|' && !/^(?:Reg\.|Total|Voters|Votes|Write-in)$/iu.test(s),
        );

      // Rejoin split surname fragments (e.g., "DOMASIEWIC" + "Z") only after >= 2 tokens
      // so single-letter middle initials ("CYNTHIA G") are never fused into the first name.
      const joinedTokens: string[] = [];
      for (const piece of headerPieces) {
        const sub = piece.split(' ');
        for (const tok of sub) {
          const prev = joinedTokens[joinedTokens.length - 1];
          if (
            joinedTokens.length >= 2 &&
            prev !== undefined &&
            /^[A-Z]{1,2}$/u.test(tok) &&
            !/^(?:JR|SR|II|IV|VI)$/u.test(tok) &&
            /^[A-Z]{5,}$/u.test(prev)
          ) {
            joinedTokens[joinedTokens.length - 1] = `${prev}${tok}`;
          } else {
            joinedTokens.push(tok);
          }
        }
      }
      const rawName = words(joinedTokens.join(' '));
      if (!rawName) continue;
      candSpans.push({ left, right, name: rawName });
    }

    if (!candSpans.length) {
      vacant++;
      continue;
    }

    // Find the last "Total" row (grand total for the single-precinct contest).
    const totalLabels = page
      .filter((it) => /^Total$/u.test(words(it.str)) && it.y < jurisItem.y)
      .sort((a, b) => a.y - b.y);
    const grandTotalLabel = totalLabels[0];
    const votesBoundary = pipes[1];
    if (!grandTotalLabel || votesBoundary === undefined) continue;

    // Vote numbers sit on the line immediately above or at grandTotalLabel.y (within +-10pt below Provisional).
    const totalRowItems = page
      .filter((it) => Math.abs(it.y - grandTotalLabel.y) <= 10 && it.x > votesBoundary)
      .sort((a, b) => a.x - b.x);

    const tallies: CandidateTally[] = [];
    let writeInCeiling = 0;

    for (const span of candSpans) {
      const voteItem = totalRowItems.find(
        (it) =>
          it.x >= span.left - 4 && it.x <= span.right + 4 && /^\d[\d,]*$/u.test(words(it.str)),
      );
      const votes = voteItem ? parseCount(words(voteItem.str)) : 0;
      if (/\(WI\)/iu.test(span.name)) {
        writeInCeiling += votes;
        continue;
      }
      const holder = cleanPartyHolder(span.name);
      if (!holder) continue;
      tallies.push({ holder, votes, rawName: span.name });
    }

    const wiVoteItem = totalRowItems.find(
      (it) => it.x >= writeInItem.x - 10 && /^\d[\d,]*$/u.test(words(it.str)),
    );
    if (wiVoteItem) writeInCeiling += parseCount(words(wiVoteItem.str));

    // PA County Committee elects 2 members per precinct (25 P.S. § 2837 / Susquehanna bylaws).
    const picked = pickDeterministicWinners(tallies, 2, writeInCeiling);
    if (!picked.length) {
      vacant++;
      continue;
    }
    for (const w of picked) {
      winners.push({ party, seat, rawTitle: titleLine, winner: w });
    }
  }

  const uniqueWinners = dedupeByPartyPerson(winners);
  const candidates: DirectoryRow[] = [];
  for (const item of uniqueWinners) {
    const partyLabel = item.party === 'democratic' ? 'Democratic' : 'Republican';
    const row = directoryRow({
      directory: key,
      unit: {
        state: 'PA',
        kind: null,
        name: `Susquehanna County ${partyLabel} Party`,
        county: 'Susquehanna County',
      },
      officeTitle: `County Committee Member, Precinct ${item.seat}`,
      bodyName: `Susquehanna County ${partyLabel} Committee`,
      seat: item.seat,
      holder: item.winner.holder,
      party: item.party,
      selection: 'elected',
      bodyPage: PA_SUSQUEHANNA_PDF,
      sourceUrl: PA_SUSQUEHANNA_PDF,
      quote: ['Susquehanna County Board of Elections', item.rawTitle, item.winner.holder.full].join(
        PARTY_SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, PA_SUSQUEHANNA_PDF, candidates, vacant);
}

// ============================================================================
// Live Readers
// ============================================================================

export async function readMiCalhounPrecinctDelegates(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!countyPrimaryBatch23Period('MI', ctx.today)) {
    return { kind: 'not_found', directory: key, url: MI_CALHOUN_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'MI', MI_CALHOUN_PDF);
  if (!fetched.ok) return fetched.read;
  return parseMiCalhounSovPages(fetched.pages, ctx.today);
}

export async function readOrClatsopPcp(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!countyPrimaryBatch23Period('OR', ctx.today)) {
    return { kind: 'not_found', directory: key, url: OR_CLATSOP_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'OR', OR_CLATSOP_PDF);
  if (!fetched.ok) return fetched.read;
  return parseOrClatsopLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readWySweetwaterPrecinctCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!countyPrimaryBatch23Period('WY', ctx.today)) {
    return { kind: 'not_found', directory: key, url: WY_SWEETWATER_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'WY', WY_SWEETWATER_PDF);
  if (!fetched.ok) return fetched.read;
  return parseWySweetwaterLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaSnyderDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  if (!countyPrimaryBatch23Period('PA', ctx.today)) {
    return { kind: 'not_found', directory: key, url: PA_SNYDER_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'PA', PA_SNYDER_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaSnyderLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaElkDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  if (!countyPrimaryBatch23Period('PA', ctx.today)) {
    return { kind: 'not_found', directory: key, url: PA_ELK_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'PA', PA_ELK_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaElkLines(pdfPagesToLines(fetched.pages), ctx.today);
}

export async function readPaSusquehannaCountyCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[5];
  if (!countyPrimaryBatch23Period('PA', ctx.today)) {
    return { kind: 'not_found', directory: key, url: PA_SUSQUEHANNA_PDF };
  }
  const fetched = await fetchPdfPages(ctx, key, 'PA', PA_SUSQUEHANNA_PDF);
  if (!fetched.ok) return fetched.read;
  return parsePaSusquehannaPages(fetched.pages, ctx.today);
}
