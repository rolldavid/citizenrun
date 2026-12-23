// Michigan County Clerk certified August 4, 2026 Primary Election Precinct Delegate rosters
// (MCL 168.623a, 2026-2028 term) for Oakland, Livingston, and Saginaw counties:
// 1-2. Oakland County Clerk — Official Democratic & Republican Delegate Results PDFs
// 3-4. Livingston County Clerk — Official Democratic & Republican Delegate Results PDFs
// 5-6. Saginaw County Clerk — Official 2026 Elected Democratic & Republican Delegate List PDFs
// Reads only jurisdiction/precinct and elected delegate name; drops all mailing addresses,
// phone numbers, email addresses, and withdrawn/unelected rows at parse time.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'mi-oakland-democratic-delegates',
  'mi-oakland-republican-delegates',
  'mi-livingston-democratic-delegates',
  'mi-livingston-republican-delegates',
  'mi-saginaw-democratic-delegates',
  'mi-saginaw-republican-delegates',
] as const;

const OAKLAND_PAGE =
  'https://elections.oaklandcountymi.gov/government/clerk-register-of-deeds/elections-voting';
const LIVINGSTON_PAGE = 'https://milivcounty.gov/elections/election-results/';
const SAGINAW_PAGE =
  'https://www.saginawcountymi.gov/departments/county-clerk/elections/political-party-chairpersons-official-2026-precinct-delegates/';

const MAX_HTML_BYTES = 2_000_000;
const MAX_PDF_BYTES = 4_000_000;
const SEP = ' … ';

export const MI_OAKLAND_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MI',
  name: 'Oakland County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Oakland County Clerk / Register of Deeds',
  url: OAKLAND_PAGE,
  hosts: ['elections.oaklandcountymi.gov', 'cdn.oaklandcountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oaklandcountymi.gov/government/terms-of-use',
    sentence: null,
    readOn: '2026-12-23',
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
    'bodyPage',
  ],
  notes:
    'Official August 4, 2026 Primary Election Results PDF for Democratic Delegates to County Convention (100% precincts reporting). Emits deterministic top-N winners with at least one vote per precinct; omits cutoff ties and zero-vote candidates. Source PDF contains zero personal contact fields.',
};

export const MI_OAKLAND_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'MI',
  name: 'Oakland County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Oakland County Clerk / Register of Deeds',
  url: OAKLAND_PAGE,
  hosts: ['elections.oaklandcountymi.gov', 'cdn.oaklandcountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oaklandcountymi.gov/government/terms-of-use',
    sentence: null,
    readOn: '2026-12-23',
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
    'bodyPage',
  ],
  notes:
    'Official August 4, 2026 Primary Election Results PDF for Republican Delegates to County Convention (100% precincts reporting). Emits deterministic top-N winners with at least one vote per precinct; omits cutoff ties and zero-vote candidates. Source PDF contains zero personal contact fields.',
};

export const MI_LIVINGSTON_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'MI',
  name: 'Livingston County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Livingston County Clerk',
  url: LIVINGSTON_PAGE,
  hosts: ['milivcounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://milivcounty.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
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
    'bodyPage',
  ],
  notes:
    'Official August 4, 2026 Primary Election Results PDF for Livingston County Democratic Delegates to County Convention (65 of 65 precincts reporting). Emits deterministic top-N winners with at least one vote per precinct; zero personal contact fields.',
};

export const MI_LIVINGSTON_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'MI',
  name: 'Livingston County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Livingston County Clerk',
  url: LIVINGSTON_PAGE,
  hosts: ['milivcounty.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: 'https://milivcounty.gov/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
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
    'bodyPage',
  ],
  notes:
    'Official August 4, 2026 Primary Election Results PDF for Livingston County Republican Delegates to County Convention (65 of 65 precincts reporting). Emits deterministic top-N winners with at least one vote per precinct; zero personal contact fields.',
};

export const MI_SAGINAW_DEMOCRATIC_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'MI',
  name: 'Saginaw County Democratic Precinct Delegates Elected August 4, 2026',
  publisher: 'Saginaw County Clerk',
  url: SAGINAW_PAGE,
  hosts: ['www.saginawcountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'bodyPage',
  ],
  notes:
    'Official Saginaw County Clerk PDF of Democratic Precinct Delegates elected at the August 4, 2026 Primary Election. Reads only jurisdiction, precinct, and delegate name column; drops street addresses, phone numbers, email addresses, and withdrawn rows at parse time.',
};

export const MI_SAGINAW_REPUBLICAN_DELEGATES: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'MI',
  name: 'Saginaw County Republican Precinct Delegates Elected August 4, 2026',
  publisher: 'Saginaw County Clerk',
  url: SAGINAW_PAGE,
  hosts: ['www.saginawcountymi.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'party',
    'selection',
    'termStart',
    'termEnd',
    'bodyPage',
  ],
  notes:
    'Official Saginaw County Clerk PDF of Republican Precinct Delegates elected at the August 4, 2026 Primary Election. Reads only jurisdiction, precinct, and delegate name column; drops street addresses, phone numbers, email addresses, and withdrawn rows at parse time.',
};

export const MI_PARTY_BATCH14_SOURCES: readonly DirectorySource[] = [
  MI_OAKLAND_DEMOCRATIC_DELEGATES,
  MI_OAKLAND_REPUBLICAN_DELEGATES,
  MI_LIVINGSTON_DEMOCRATIC_DELEGATES,
  MI_LIVINGSTON_REPUBLICAN_DELEGATES,
  MI_SAGINAW_DEMOCRATIC_DELEGATES,
  MI_SAGINAW_REPUBLICAN_DELEGATES,
] as const;

const NON_INCUMBENT =
  /\b(?:no candidates?|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|cast votes|undervotes|overvotes|invalid votes|ballots cast|registered voters|turnout|totals?|choice|party)\b/iu;

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function miPartyBatch14Period(day: string): boolean {
  return validDay(day) && day >= '2026-08-15' && day < '2028-09-01';
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/\s*\(W\)\s*$/iu, '')
      .replace(/^\*W-I\s*/iu, ''),
  );
  if (!cleaned || NON_INCUMBENT.test(cleaned)) return null;
  if (/@|https?:\/\/|\d{3}[-.)\s]\d{3}/iu.test(cleaned)) return null;
  const holder = holderName(cleaned);
  if (!holder || holder.full !== cleaned || !holder.first || !holder.last) return null;
  if (hasUnsafeComma(cleaned, holder)) return null;
  return holder;
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

type LineRow = { readonly y: number; readonly items: PdfItem[] };

function groupLines(items: readonly PdfItem[], tol = 3): LineRow[] {
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: LineRow[] = [];
  for (const item of sorted) {
    const existing = lines.find((l) => Math.abs(l.y - item.y) <= tol);
    if (existing) existing.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

function parseVotes(raw: string): number | null {
  const cleaned = raw.replace(/,/gu, '').trim();
  if (!/^\d+$/u.test(cleaned)) return null;
  return Number(cleaned);
}

type ContestCandidate = {
  readonly holder: HolderName;
  readonly votes: number;
};

/** Select deterministic top-N winners with >= 1 vote; exclude any ambiguous tie at the Nth cutoff. */
function selectWinners(
  candidates: readonly ContestCandidate[],
  voteFor: number,
): ContestCandidate[] {
  const eligible = [...candidates]
    .filter((c) => c.votes >= 1)
    .sort((a, b) => b.votes - a.votes || a.holder.full.localeCompare(b.holder.full));
  if (eligible.length === 0 || voteFor <= 0) return [];
  if (eligible.length <= voteFor) return eligible;
  const cutoffVotes = eligible[voteFor - 1]?.votes ?? 0;
  const nextVotes = eligible[voteFor]?.votes ?? 0;
  if (nextVotes < cutoffVotes) {
    return eligible.slice(0, voteFor);
  }
  // Tie at cutoff boundary: emit only strict winners above cutoffVotes (never guess tiebreaks).
  return eligible.filter((c) => c.votes > cutoffVotes);
}

// --- 1 & 2. Oakland County Certified August 4, 2026 Delegate Results ---

export function oaklandDelegatePdfUrl(
  html: string,
  party: 'democratic' | 'republican',
): string | null {
  const $ = load(html);
  const labelRe =
    party === 'democratic'
      ? /\bOfficial Democratic Delegate Results\b/iu
      : /\bOfficial Republican Delegate Results\b/iu;
  const links = $('a[href]')
    .toArray()
    .map((a) => ({ text: words($(a).text()), href: $(a).attr('href') ?? '' }))
    .filter((l) => labelRe.test(l.text) && /\.pdf(?:\?|$)/iu.test(l.href));
  if (links.length !== 1 || !links[0]) return null;
  const parsed = URL.parse(links[0].href, OAKLAND_PAGE);
  if (
    !parsed ||
    parsed.protocol !== 'https:' ||
    (parsed.hostname !== 'elections.oaklandcountymi.gov' &&
      parsed.hostname !== 'cdn.oaklandcountymi.gov')
  ) {
    return null;
  }
  return parsed.href;
}

export function parseOaklandDelegatePages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!miPartyBatch14Period(day) || pages.length === 0) return invalid;

  const contestRe = new RegExp(
    `^Delegate to County Convention\\s*-\\s*${partyLabel} Party\\s*-\\s*Vote for not more than\\s+(\\d+)$`,
    'iu',
  );

  // Aggregate candidate votes by precinct (handles precincts whose columns wrap across pages).
  const contests = new Map<
    string,
    { voteFor: number; candidates: Map<string, ContestCandidate> }
  >();
  let verifiedHeader = false;
  let unread = 0;

  for (const page of pages) {
    const lines = groupLines(page, 3);
    const pageText = lines.map((l) => l.items.map((i) => i.str).join(' ')).join(' ');
    if (
      /Oakland County,\s*Michigan/iu.test(pageText) &&
      /Official Results/iu.test(pageText) &&
      /August 4,\s*2026/iu.test(pageText)
    ) {
      verifiedHeader = true;
    }

    let voteFor = 0;
    let headerIdx = -1;
    let totalsIdx = -1;
    for (let idx = 0; idx < lines.length; idx++) {
      const text = words(lines[idx]?.items.map((i) => i.str).join(' ') ?? '');
      const cm = contestRe.exec(text);
      if (cm?.[1]) voteFor = Number(cm[1]);
      if (headerIdx < 0 && /^Precinct\b/u.test(text) && /\bCast Votes\b/u.test(text)) {
        headerIdx = idx;
      }
      if (headerIdx >= 0 && totalsIdx < 0 && /^Totals\b/u.test(text)) {
        totalsIdx = idx;
      }
    }
    if (voteFor <= 0 || headerIdx < 0 || totalsIdx <= headerIdx) continue;

    const headerLine = lines[headerIdx];
    const totalsLine = lines[totalsIdx];
    if (!headerLine || !totalsLine) continue;

    // Extract precinct name from lines between headerIdx and totalsIdx at x < 105.
    const precinctParts: string[] = [];
    for (let idx = headerIdx + 1; idx < totalsIdx; idx++) {
      const left = lines[idx]?.items
        .filter((i) => i.x < 105)
        .map((i) => i.str)
        .join(' ');
      if (left) precinctParts.push(words(left));
    }
    const seat = words(precinctParts.join(' '));
    if (!seat || !/\bPrecinct\b/iu.test(seat)) continue;

    // Candidate columns appear between "Precinct" and "Cast Votes" on headerLine.
    const castItem = headerLine.items.find((i) => words(i.str) === 'Cast Votes');
    if (!castItem) continue;

    const candCols = headerLine.items.filter(
      (i) => i.x >= 95 && i.x < castItem.x - 5 && words(i.str) !== 'Precinct',
    );
    if (candCols.length === 0) continue;

    let entry = contests.get(seat);
    if (!entry) {
      entry = { voteFor, candidates: new Map() };
      contests.set(seat, entry);
    }

    for (const col of candCols) {
      const holder = cleanPerson(col.str);
      if (!holder) {
        unread++;
        continue;
      }
      // Find closest numeric cell on totalsLine within +/- 18px of col.x.
      let bestVote: number | null = null;
      let bestDist = 18;
      for (const cell of totalsLine.items) {
        const dist = Math.abs(cell.x - col.x);
        if (dist <= bestDist) {
          const v = parseVotes(cell.str);
          if (v !== null) {
            bestDist = dist;
            bestVote = v;
          }
        }
      }
      if (bestVote === null) {
        unread++;
        continue;
      }
      const pid = personId(holder);
      const prev = entry.candidates.get(pid);
      if (!prev || bestVote > prev.votes) {
        entry.candidates.set(pid, { holder, votes: bestVote });
      }
    }
  }

  if (!verifiedHeader || contests.size === 0) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const winners: { readonly seat: string; readonly holder: HolderName; readonly votes: number }[] =
    [];

  for (const [seat, info] of contests.entries()) {
    const elected = selectWinners([...info.candidates.values()], info.voteFor);
    for (const w of elected) {
      const pid = personId(w.holder);
      if (seenPeople.has(pid)) duplicatePeople.add(pid);
      seenPeople.add(pid);
      winners.push({ seat, holder: w.holder, votes: w.votes });
    }
  }

  const unitName = `Oakland County ${partyLabel} Party`;
  const bodyName = `Oakland County ${partyLabel} County Convention Delegation`;
  const candidates: DirectoryRow[] = [];
  for (const w of winners) {
    if (duplicatePeople.has(personId(w.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'MI', kind: null, name: unitName, county: 'Oakland County' },
      officeTitle: `Precinct Delegate, ${w.seat}`,
      bodyName,
      seat: w.seat,
      holder: w.holder,
      party,
      selection: 'elected',
      termStart: '2026-08',
      termEnd: '2028-08',
      bodyPage: OAKLAND_PAGE,
      sourceUrl,
      quote: [
        `Oakland County Official Results Aug 4, 2026 (${partyLabel})`,
        w.seat,
        `${w.holder.full} (${String(w.votes)} votes)`,
      ].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 3 & 4. Livingston County Certified August 4, 2026 Delegate Results ---

export function livingstonDelegatePdfUrl(
  html: string,
  party: 'democratic' | 'republican',
): string | null {
  const $ = load(html);
  const hrefRe =
    party === 'democratic'
      ? /Delegates-to-County-Convention-Democratic-8-4-2026\.pdf$/iu
      : /Delegates-to-County-Convention-Republican-8-4-2026\.pdf$/iu;
  const links = $('a[href]')
    .toArray()
    .map((a) => $(a).attr('href') ?? '')
    .filter((href) => hrefRe.test(href));
  if (links.length !== 1 || !links[0]) return null;
  const parsed = URL.parse(links[0], LIVINGSTON_PAGE);
  if (!parsed || parsed.protocol !== 'https:' || parsed.hostname !== 'milivcounty.gov') return null;
  return parsed.href;
}

export function parseLivingstonDelegatePages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!miPartyBatch14Period(day) || pages.length === 0) return invalid;

  const contestRe = new RegExp(
    `^Delegate to County Convention\\s+(.+?)\\s*-\\s*${partyLabel}\\s*-\\s*Vote for not more than\\s+(\\d+)$`,
    'iu',
  );

  const contests = new Map<
    string,
    { voteFor: number; candidates: Map<string, ContestCandidate> }
  >();
  let verifiedHeader = false;
  let currentSeat: string | null = null;
  let inChoices = false;
  let unread = 0;

  for (const page of pages) {
    const lines = groupLines(page, 3);
    const pageText = lines.map((l) => l.items.map((i) => i.str).join(' ')).join(' ');
    if (
      /Livingston County,\s*Michigan/iu.test(pageText) &&
      /Official Results/iu.test(pageText) &&
      /August 4,\s*2026/iu.test(pageText)
    ) {
      verifiedHeader = true;
    }

    for (const line of lines) {
      const fullText = words(line.items.map((i) => i.str).join(' '));
      if (!fullText) continue;

      const cm = contestRe.exec(fullText);
      if (cm?.[1] && cm[2]) {
        currentSeat = words(cm[1]);
        const voteFor = Number(cm[2]);
        if (!contests.has(currentSeat)) {
          contests.set(currentSeat, { voteFor, candidates: new Map() });
        }
        inChoices = false;
        continue;
      }

      if (/^Choice\b/u.test(fullText) && /\bTotal\b/u.test(fullText)) {
        inChoices = true;
        continue;
      }

      if (
        /^(?:Cast Votes|Undervotes|Overvotes|Invalid Votes|Unresolved write-in|Page \d+|Run Time|Run Date|Delegates to County|Livingston County|Primary Election)/iu.test(
          fullText,
        )
      ) {
        if (/^Cast Votes/iu.test(fullText)) inChoices = false;
        continue;
      }

      if (!inChoices || !currentSeat) continue;

      const nameParts = line.items.filter((i) => i.x < 175).map((i) => i.str);
      const rawName = words(nameParts.join(' '));
      if (!rawName) continue;

      // Total votes appears in the rightmost numeric column (x >= 510) prior to percentage.
      const rightNums = line.items
        .filter((i) => i.x >= 500 && !i.str.includes('%'))
        .map((i) => parseVotes(i.str))
        .filter((v): v is number => v !== null);
      const totalVotes = rightNums[0] ?? null;
      if (totalVotes === null) continue;

      const holder = cleanPerson(rawName);
      if (!holder) {
        unread++;
        continue;
      }

      const entry = contests.get(currentSeat);
      if (!entry) continue;
      const pid = personId(holder);
      const prev = entry.candidates.get(pid);
      if (!prev || totalVotes > prev.votes) {
        entry.candidates.set(pid, { holder, votes: totalVotes });
      }
    }
  }

  if (!verifiedHeader || contests.size === 0) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const winners: { readonly seat: string; readonly holder: HolderName; readonly votes: number }[] =
    [];

  for (const [seat, info] of contests.entries()) {
    const elected = selectWinners([...info.candidates.values()], info.voteFor);
    for (const w of elected) {
      const pid = personId(w.holder);
      if (seenPeople.has(pid)) duplicatePeople.add(pid);
      seenPeople.add(pid);
      winners.push({ seat, holder: w.holder, votes: w.votes });
    }
  }

  const unitName = `Livingston County ${partyLabel} Party`;
  const bodyName = `Livingston County ${partyLabel} County Convention Delegation`;
  const candidates: DirectoryRow[] = [];
  for (const w of winners) {
    if (duplicatePeople.has(personId(w.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'MI', kind: null, name: unitName, county: 'Livingston County' },
      officeTitle: `Precinct Delegate, ${w.seat}`,
      bodyName,
      seat: w.seat,
      holder: w.holder,
      party,
      selection: 'elected',
      termStart: '2026-08',
      termEnd: '2028-08',
      bodyPage: LIVINGSTON_PAGE,
      sourceUrl,
      quote: [
        `Livingston County Official Results Aug 4, 2026 (${partyLabel})`,
        w.seat,
        `${w.holder.full} (${String(w.votes)} votes)`,
      ].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 5 & 6. Saginaw County Official 2026 Elected Delegate Lists ---

export function saginawDelegatePdfUrl(
  html: string,
  party: 'democratic' | 'republican',
): string | null {
  const $ = load(html);
  const labelRe =
    party === 'democratic'
      ? /\b2026 Official Saginaw County Democratic Delegates\b/iu
      : /\b2026 Official Saginaw County Republican Delegates\b/iu;
  const links = $('a[href]')
    .toArray()
    .map((a) => ({ text: words($(a).text()), href: $(a).attr('href') ?? '' }))
    .filter((l) => labelRe.test(l.text) && /\.pdf(?:\?|$)/iu.test(l.href));
  if (links.length !== 1 || !links[0]) return null;
  const parsed = URL.parse(links[0].href, SAGINAW_PAGE);
  if (!parsed || parsed.protocol !== 'https:' || parsed.hostname !== 'www.saginawcountymi.gov') {
    return null;
  }
  return parsed.href;
}

export function parseSaginawDelegatePages(
  pages: readonly (readonly PdfItem[])[],
  party: 'democratic' | 'republican',
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!miPartyBatch14Period(day) || pages.length === 0) return invalid;

  const expectedBanner = new RegExp(`${partyLabel} Delegate List`, 'iu');
  let verifiedBanner = false;
  let currentJurisdiction = '';
  let currentPrecinct = '';

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  const parsed: { readonly seat: string; readonly holder: HolderName; readonly quote: string }[] =
    [];
  let unread = 0;

  for (const page of pages) {
    const lines = groupLines(page, 3);
    const pageText = lines.map((l) => l.items.map((i) => i.str).join(' ')).join(' ');
    if (
      /Saginaw County/iu.test(pageText) &&
      /Official August 4th 2026/iu.test(pageText) &&
      expectedBanner.test(pageText)
    ) {
      verifiedBanner = true;
    }

    for (const line of lines) {
      const fullText = words(line.items.map((i) => i.str).join(' '));
      if (
        !fullText ||
        /^(?:Saginaw County|Official August 4th 2026|Democratic Delegate List|Republican Delegate List|Delegate to County Convention|Filing Date|Page \d+)/iu.test(
          fullText,
        )
      ) {
        continue;
      }

      const leftText = words(
        line.items
          .filter((i) => i.x < 55)
          .map((i) => i.str)
          .join(' '),
      );

      // Precinct line: "Precinct 1 | Vote for not more than N | 2 Year Term"
      if (/^Precinct\s+\d+/iu.test(leftText) && /\bVote for not more than\b/iu.test(fullText)) {
        const pm = /^(Precinct\s+[A-Za-z0-9-]+)/iu.exec(leftText);
        if (pm?.[1]) currentPrecinct = words(pm[1]);
        continue;
      }

      // Jurisdiction header line (e.g., "Albee Township", "City of Saginaw", "Bridgeport Township")
      if (
        leftText &&
        !/^\*W-I$/iu.test(leftText) &&
        line.items.every((i) => i.x < 200) &&
        /\b(?:Township|City|Village)\b/iu.test(leftText)
      ) {
        currentJurisdiction = leftText;
        currentPrecinct = '';
        continue;
      }

      // Delegate row: read ONLY name column (55 <= x < 195); skip if Withdrawal Date present (x >= 680).
      const hasWithdrawal = line.items.some((i) => i.x >= 680 && words(i.str).length > 0);
      if (hasWithdrawal) continue;

      const nameRaw = words(
        line.items
          .filter((i) => i.x >= 55 && i.x < 195)
          .map((i) => i.str)
          .join(' '),
      );
      if (!nameRaw || !currentJurisdiction || !currentPrecinct) continue;

      const holder = cleanPerson(nameRaw);
      if (!holder) {
        unread++;
        continue;
      }

      const pid = personId(holder);
      if (seenPeople.has(pid)) duplicatePeople.add(pid);
      seenPeople.add(pid);

      const seat = `${currentJurisdiction}, ${currentPrecinct}`;
      parsed.push({
        seat,
        holder,
        quote: [
          `Saginaw County Official August 4th 2026 ${partyLabel} Delegate List`,
          seat,
          holder.full,
        ].join(SEP),
      });
    }
  }

  if (!verifiedBanner || parsed.length === 0) return invalid;

  const unitName = `Saginaw County ${partyLabel} Party`;
  const bodyName = `Saginaw County ${partyLabel} County Convention Delegation`;
  const candidates: DirectoryRow[] = [];
  for (const item of parsed) {
    if (duplicatePeople.has(personId(item.holder))) continue;
    const row = directoryRow({
      directory: key,
      unit: { state: 'MI', kind: null, name: unitName, county: 'Saginaw County' },
      officeTitle: `Precinct Delegate, ${item.seat}`,
      bodyName,
      seat: item.seat,
      holder: item.holder,
      party,
      selection: 'elected',
      termStart: '2026-08',
      termEnd: '2028-08',
      bodyPage: SAGINAW_PAGE,
      sourceUrl,
      quote: item.quote,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pages.length + 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- Fetchers ---

async function fetchMiBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  allowedHosts: readonly string[],
): Promise<Buffer | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'MI',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (to) => {
        const u = URL.parse(to);
        return u?.protocol === 'https:' && allowedHosts.includes(u.hostname);
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > maxBytes) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  const finalParsed = URL.parse(result.finalUrl);
  if (
    result.aborted ||
    result.status !== 200 ||
    finalParsed?.protocol !== 'https:' ||
    !allowedHosts.includes(finalParsed.hostname)
  ) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts);
}

async function readOakland(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  if (!miPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: OAKLAND_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, key, OAKLAND_PAGE, MAX_HTML_BYTES, [
    'elections.oaklandcountymi.gov',
  ]);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = oaklandDelegatePdfUrl(htmlBytes.toString('utf8'), party);
  if (!pdfUrl) return { kind: 'format', directory: key, url: OAKLAND_PAGE };
  const pdfBytes = await fetchMiBytes(ctx, key, pdfUrl, MAX_PDF_BYTES, [
    'elections.oaklandcountymi.gov',
    'cdn.oaklandcountymi.gov',
  ]);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(new Uint8Array(pdfBytes));
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
  return parseOaklandDelegatePages(pages, party, pdfUrl, ctx.today);
}

export function readMiOaklandDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readOakland(ctx, 'democratic');
}

export function readMiOaklandRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readOakland(ctx, 'republican');
}

async function readLivingston(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[2] : SOURCE_IDS[3];
  if (!miPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: LIVINGSTON_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, key, LIVINGSTON_PAGE, MAX_HTML_BYTES, [
    'milivcounty.gov',
  ]);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = livingstonDelegatePdfUrl(htmlBytes.toString('utf8'), party);
  if (!pdfUrl) return { kind: 'format', directory: key, url: LIVINGSTON_PAGE };
  const pdfBytes = await fetchMiBytes(ctx, key, pdfUrl, MAX_PDF_BYTES, ['milivcounty.gov']);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(new Uint8Array(pdfBytes));
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
  return parseLivingstonDelegatePages(pages, party, pdfUrl, ctx.today);
}

export function readMiLivingstonDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readLivingston(ctx, 'democratic');
}

export function readMiLivingstonRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readLivingston(ctx, 'republican');
}

async function readSaginaw(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[4] : SOURCE_IDS[5];
  if (!miPartyBatch14Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: SAGINAW_PAGE };
  }
  const htmlBytes = await fetchMiBytes(ctx, key, SAGINAW_PAGE, MAX_HTML_BYTES, [
    'www.saginawcountymi.gov',
  ]);
  if (!Buffer.isBuffer(htmlBytes)) return htmlBytes;
  const pdfUrl = saginawDelegatePdfUrl(htmlBytes.toString('utf8'), party);
  if (!pdfUrl) return { kind: 'format', directory: key, url: SAGINAW_PAGE };
  const pdfBytes = await fetchMiBytes(ctx, key, pdfUrl, MAX_PDF_BYTES, ['www.saginawcountymi.gov']);
  if (!Buffer.isBuffer(pdfBytes)) return pdfBytes;
  let pages: PdfItem[][];
  try {
    pages = await pdfItems(new Uint8Array(pdfBytes));
  } catch {
    return { kind: 'format', directory: key, url: pdfUrl };
  }
  return parseSaginawDelegatePages(pages, party, pdfUrl, ctx.today);
}

export function readMiSaginawDemocraticDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readSaginaw(ctx, 'democratic');
}

export function readMiSaginawRepublicanDelegates(ctx: RunContext): Promise<DirectoryRead> {
  return readSaginaw(ctx, 'republican');
}
