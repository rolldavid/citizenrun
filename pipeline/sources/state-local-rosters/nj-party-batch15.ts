// Sitting New Jersey County Committee rosters (N.J.S.A. 19:5-3, 2026 cycle) for three counties:
// 1-2. Hunterdon County Board of Elections — Official SVRS Democratic & Republican County Committee PDFs
// 3. Burlington County Clerk — Official June 2, 2026 Final Primary Election Summary Report PDF (Democratic)
// 4. Camden County Clerk — Official June 2, 2026 Primary Canvasser Summary Results PDF (Republican)
// Reads only election district/municipality, sitting committee member name, and report date;
// drops voter IDs, gender flags, residential addresses, and mailing addresses by x-coordinate at parse time.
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
  'nj-hunterdon-democratic-committee',
  'nj-hunterdon-republican-committee',
  'nj-burlington-democratic-committee',
  'nj-camden-republican-committee',
] as const;

const HUNTERDON_PAGE = 'https://www.co.hunterdon.nj.us/2953/County-CommitteeBy-Laws';
const BURLINGTON_PAGE = 'https://www.burlingtoncountynj.gov/598/Election-Results';
const CAMDEN_PAGE = 'https://www.camdencounty.com/service/voting-and-elections/election-results/';

const MAX_HTML_BYTES = 2_500_000;
const MAX_PDF_BYTES = 6_000_000;
const SEP = ' … ';

export const NJ_HUNTERDON_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'NJ',
  name: 'Hunterdon County Democratic County Committee (2026)',
  publisher: 'Hunterdon County Board of Elections',
  url: HUNTERDON_PAGE,
  hosts: ['www.co.hunterdon.nj.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.co.hunterdon.nj.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'asOf', 'bodyPage'],
  notes:
    'Official Hunterdon County Board of Elections SVRS PDF of sitting Democratic County Committee members by municipality-ward-district. Drops voter ID, gender, residential address, and mailing address columns by x-coordinate at parse time.',
};

export const NJ_HUNTERDON_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'NJ',
  name: 'Hunterdon County Republican County Committee (2026)',
  publisher: 'Hunterdon County Board of Elections',
  url: HUNTERDON_PAGE,
  hosts: ['www.co.hunterdon.nj.us'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.co.hunterdon.nj.us/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'asOf', 'bodyPage'],
  notes:
    'Official Hunterdon County Board of Elections SVRS PDF of sitting Republican County Committee members by municipality-ward-district. Drops voter ID, gender, residential address, and mailing address columns by x-coordinate at parse time.',
};

export const NJ_BURLINGTON_DEMOCRATIC_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NJ',
  name: 'Burlington County Democratic County Committee Elected June 2, 2026',
  publisher: 'Burlington County Clerk',
  url: BURLINGTON_PAGE,
  hosts: ['www.burlingtoncountynj.gov'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.burlingtoncountynj.gov/site/copyright',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Official Burlington County Clerk June 2, 2026 Final Primary Election Summary Report PDF. Emits deterministic top-N Democratic County Committee winners outvoting write-ins and omitting cutoff ties; zero personal contact fields.',
};

export const NJ_CAMDEN_REPUBLICAN_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'NJ',
  name: 'Camden County Republican County Committee Elected June 2, 2026',
  publisher: 'Camden County Clerk',
  url: CAMDEN_PAGE,
  hosts: ['www.camdencounty.com'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.camdencounty.com/terms/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Official Camden County Clerk June 2, 2026 Primary Election Summary Results Report PDF. Emits deterministic top-N Republican County Committee winners outvoting write-in totals and omitting cutoff ties; zero personal contact fields.',
};

export const NJ_PARTY_BATCH15_SOURCES: readonly DirectorySource[] = [
  NJ_HUNTERDON_DEMOCRATIC_COMMITTEE,
  NJ_HUNTERDON_REPUBLICAN_COMMITTEE,
  NJ_BURLINGTON_DEMOCRATIC_COMMITTEE,
  NJ_CAMDEN_REPUBLICAN_COMMITTEE,
] as const;

const NON_INCUMBENT =
  /\b(?:no petition filed|no candidates?|vacan\w*|unfilled|none|open|pending|deceased|resigned|write[- ]?in|total votes|undervotes|overvotes|times cast|unresolved|withdrawn|contest totals|precincts reporting)\b/iu;

const SUFFIX_CANON: Readonly<Record<string, string>> = {
  'JR.': 'Jr.',
  JR: 'Jr.',
  'SR.': 'Sr.',
  SR: 'Sr.',
  II: 'II',
  III: 'III',
  IV: 'IV',
  V: 'V',
  VI: 'VI',
};

function validDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day)) return false;
  const t = Date.parse(day);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === day;
}

export function njPartyBatch15Period(day: string): boolean {
  return validDay(day) && day >= '2026-06-01' && day < '2028-07-01';
}

function parseUsDate(raw: string): string | null {
  const m = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(raw);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  const iso = `${m[3]}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  return validDay(iso) ? iso : null;
}

function titleCaseToken(token: string): string {
  const upper = token.toUpperCase();
  if (SUFFIX_CANON[upper]) return SUFFIX_CANON[upper];
  if (/^[A-Z]\.?$/u.test(token)) return token.toUpperCase();
  if (/^MC[A-Z]{2,}$/u.test(token)) {
    return 'Mc' + token.slice(2, 3) + token.slice(3).toLowerCase();
  }
  return token
    .split('-')
    .map((part) =>
      part
        .split("'")
        .map((sub) => (sub ? sub.slice(0, 1).toUpperCase() + sub.slice(1).toLowerCase() : ''))
        .join("'"),
    )
    .join('-');
}

function normalizeName(raw: string): string {
  const cleaned = words(
    raw.replaceAll('\u00a0', ' ').replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"'),
  );
  if (!cleaned) return '';
  if (cleaned === cleaned.toUpperCase()) {
    return cleaned
      .split(' ')
      .map((tok) => {
        const comma = tok.endsWith(',');
        const core = comma ? tok.slice(0, -1) : tok;
        return titleCaseToken(core) + (comma ? ',' : '');
      })
      .join(' ');
  }
  return cleaned;
}

function flipLastFirst(raw: string): string | null {
  const cleaned = words(raw);
  const comma = cleaned.indexOf(',');
  if (comma <= 0 || cleaned.indexOf(',', comma + 1) !== -1) return null;
  const last = words(cleaned.slice(0, comma));
  const rest = words(cleaned.slice(comma + 1));
  if (!last || !rest) return null;
  const suffixMatch = /\b(JR\.?|SR\.?|II|III|IV|V|VI)$/iu.exec(rest);
  if (suffixMatch?.[1]) {
    const firstPart = words(rest.slice(0, suffixMatch.index));
    if (!firstPart) return null;
    return words(`${firstPart} ${last}, ${suffixMatch[1]}`);
  }
  return words(`${rest} ${last}`);
}

function cleanPerson(raw: string): HolderName | null {
  const cleaned = normalizeName(raw);
  if (!cleaned || cleaned.includes('/') || NON_INCUMBENT.test(cleaned)) return null;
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

type VisualLine = {
  readonly y: number;
  readonly items: readonly PdfItem[];
};

function groupPdfLines(items: readonly PdfItem[], yTolerance = 2): VisualLine[] {
  const sorted = [...items]
    .filter((i) => words(i.str).length > 0)
    .sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; items: PdfItem[] }[] = [];
  for (const item of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - item.y) <= yTolerance) {
      last.items.push(item);
    } else {
      lines.push({ y: item.y, items: [item] });
    }
  }
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
  }
  return lines;
}

function lineText(line: VisualLine): string {
  return words(line.items.map((i) => i.str).join(' '));
}

function textInRange(line: VisualLine, minX: number, maxX: number): string {
  return words(
    line.items
      .filter((i) => i.x >= minX && i.x < maxX)
      .map((i) => i.str)
      .join(' '),
  );
}

type CandidateTally = {
  readonly holder: HolderName;
  readonly votes: number;
};

function pickDeterministicWinners(
  candidates: readonly CandidateTally[],
  seats: number,
  writeIns = 0,
): CandidateTally[] {
  if (seats <= 0) return [];
  const positive = candidates.filter((c) => c.votes > 0);
  if (!positive.length) return [];
  const sorted = [...positive].sort((a, b) => b.votes - a.votes);
  const cutoffVotes = sorted.length > seats ? (sorted[seats]?.votes ?? 0) : 0;
  return sorted
    .slice(0, seats)
    .filter((c) => c.votes > cutoffVotes && (writeIns <= 0 || c.votes > writeIns));
}

function makeCommitteeRow(input: {
  readonly key: string;
  readonly county: string;
  readonly party: 'democratic' | 'republican';
  readonly seat: string;
  readonly holder: HolderName;
  readonly selection: 'elected' | null;
  readonly sourceUrl: string;
  readonly bodyPage: string;
  readonly quote: string;
  readonly readOn: string;
  readonly asOf: string | null;
}): DirectoryRow {
  const partyLabel = input.party === 'democratic' ? 'Democratic' : 'Republican';
  return directoryRow({
    directory: input.key,
    unit: {
      state: 'NJ',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: 'County Committee Member',
    bodyName: `${input.county} County ${partyLabel} County Committee`,
    seat: input.seat,
    holder: input.holder,
    party: input.party,
    selection: input.selection,
    bodyPage: input.bodyPage,
    sourceUrl: input.sourceUrl,
    quote: input.quote,
    readOn: input.readOn,
    asOf: input.asOf,
  });
}

function finalizeRows(
  key: string,
  sourceUrl: string,
  candidates: readonly DirectoryRow[],
  pagesRead: number,
  vacant = 0,
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return { kind: 'format', directory: key, url: sourceUrl };
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, vacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 1-2. Hunterdon County, NJ (Official SVRS County Committee PDFs) ---

export function extractHunterdonPdfLinks(
  html: string,
): { readonly democratic: string; readonly republican: string } | null {
  const $ = load(html);
  let democratic: string | null = null;
  let republican: string | null = null;
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    const resolved = URL.parse(href, HUNTERDON_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://www.co.hunterdon.nj.us/DocumentCenter/View/')) continue;
    if (/democratic committee current members/iu.test(text)) {
      democratic = resolved;
    } else if (/republican committee current members/iu.test(text)) {
      republican = resolved;
    }
  }
  return democratic && republican ? { democratic, republican } : null;
}

export function parseHunterdonCommitteePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly party: 'democratic' | 'republican';
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, party, bodyPage, day } = input;
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: HUNTERDON_PAGE } as const;
  if (!njPartyBatch15Period(day) || !pages.length) return invalid;

  const partyCode = party === 'democratic' ? 'DEM' : 'REP';
  const partyLabel = party === 'democratic' ? 'Democratic' : 'Republican';
  const firstText = groupPdfLines(pages[0] ?? [])
    .map(lineText)
    .join('\n');
  if (!/County Committee/iu.test(firstText) || !/Hunterdon County/iu.test(firstText)) {
    return invalid;
  }

  const asOf = parseUsDate(firstText);
  if (!asOf || asOf < '2026-06-01' || asOf > day) return invalid;

  type MemberRec = {
    nameParts: string[];
    status: string;
    mwdParts: string[];
    district: string;
    party: string;
    role: string;
  };

  const records: MemberRec[] = [];
  let currentDistrict = '';

  for (const page of pages) {
    const lines = groupPdfLines(page, 2);
    let nameX = 85;
    let statusX = 165;
    let mwdX = 445;
    let partyX = 520;
    let roleX = 560;
    let active: MemberRec | null = null;

    const flush = () => {
      if (active) {
        records.push(active);
        active = null;
      }
    };

    for (const line of lines) {
      if (line.y >= 740) continue; // page header
      const text = lineText(line);

      // Update dynamic column boundaries on every table header line (each district section).
      if (/\bID\b/u.test(text) && /\bName\b/u.test(text) && /\bMWD\b/u.test(text)) {
        flush();
        for (const item of line.items) {
          const w = words(item.str);
          if (w === 'Name') nameX = item.x;
          else if (/^Status\b/u.test(w)) statusX = item.x;
          else if (w === 'MWD') mwdX = item.x;
          else if (w === 'CC/MC' && item.x > mwdX) roleX = item.x;
        }
        partyX = mwdX + 60;
        continue;
      }
      if (/^Party$/u.test(text) && line.items[0] && line.items[0].x > mwdX) {
        partyX = line.items[0].x;
        continue;
      }
      if (/^CC\/MC$/u.test(text)) continue;

      // District section banner at left margin (e.g. "Alexandria Township-00-01").
      const firstItem = line.items[0];
      if (line.items.length === 1 && firstItem && firstItem.x < 30 && /-\d{2}-\d{2}$/u.test(text)) {
        flush();
        currentDistrict = text.replace(/\s*-\s*/gu, '-');
        continue;
      }

      const idCell = textInRange(line, 0, nameX - 10);
      if (/^[A-Z]\d{8,}$/u.test(idCell)) {
        flush();
        active = {
          nameParts: [],
          status: '',
          mwdParts: [],
          district: currentDistrict,
          party: '',
          role: '',
        };
      }

      if (!active) continue;

      // Read ONLY Name, Status, MWD, Party, CC/MC; Gender, Res Addr, Mail Addr are NEVER read.
      const nameCell = textInRange(line, nameX - 5, statusX - 5);
      const statusCell = textInRange(line, statusX - 5, statusX + 20);
      const mwdCell = textInRange(line, mwdX - 8, partyX - 5);
      const partyCell = textInRange(line, partyX - 5, roleX - 5);
      const roleCell = textInRange(line, roleX - 5, 10_000);

      if (nameCell) active.nameParts.push(nameCell);
      if (statusCell && /^[A-Z]$/u.test(statusCell)) active.status = statusCell;
      if (mwdCell) active.mwdParts.push(mwdCell);
      if (partyCell && /^(?:DEM|REP)$/u.test(partyCell)) active.party = partyCell;
      if (roleCell && /^CC(?:\/MC)?$/u.test(roleCell)) active.role = roleCell;
    }
    flush();
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  for (const rec of records) {
    if (rec.status !== 'A' || rec.party !== partyCode || !/^CC(?:\/MC)?$/u.test(rec.role)) continue;
    const rawName = words(rec.nameParts.join(' '));
    const flipped = flipLastFirst(rawName);
    if (!flipped) continue;
    const holder = cleanPerson(flipped);
    if (!holder) continue;

    const rawMwd = words(rec.mwdParts.join(' ')).replace(/\s*-\s*/gu, '-');
    const mwd = /-\d{2}-\d{2}$/u.test(rawMwd) ? rawMwd : rec.district;
    if (!mwd || !/-\d{2}-\d{2}$/u.test(mwd)) continue;

    const dedupKey = `${mwd.toLowerCase()}|${personId(holder)}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    const row = makeCommitteeRow({
      key,
      county: 'Hunterdon',
      party,
      seat: mwd,
      holder,
      selection: null,
      sourceUrl: HUNTERDON_PAGE,
      bodyPage,
      quote: [`Hunterdon County ${partyLabel} County Committee`, mwd, holder.full, rec.role].join(
        SEP,
      ),
      readOn: day,
      asOf,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  }

  return finalizeRows(key, HUNTERDON_PAGE, rows, pages.length + 1);
}

// --- 3. Burlington County, NJ (June 2, 2026 Final Primary Election Summary Report PDF) ---

export function extractBurlingtonPdfLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const text = words($(a).text());
    const resolved = URL.parse(href, BURLINGTON_PAGE)?.href ?? '';
    if (!resolved.startsWith('https://www.burlingtoncountynj.gov/DocumentCenter/View/')) continue;
    if (/june 2,\s*2026 final primary election summary report/iu.test(text)) {
      return resolved;
    }
  }
  return null;
}

const BURLINGTON_CC_RE =
  /^(.+?)\s*-\s*County Committee\s*(?:\((Male|Female)\)\s*)?\(DEM\)\s*\(Vote for (\d+)\)$/iu;

export function parseBurlingtonCommitteePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, bodyPage, day } = input;
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: BURLINGTON_PAGE } as const;
  if (!njPartyBatch15Period(day) || !pages.length) return invalid;

  const firstText = groupPdfLines(pages[0] ?? [])
    .map(lineText)
    .join('\n');
  if (!/Election Summary Report/iu.test(firstText) || !/Burlington,\s*NJ/iu.test(firstText)) {
    return invalid;
  }
  const asOf = parseUsDate(firstText);
  if (!asOf || asOf < '2026-06-02' || asOf > day) return invalid;

  const allLines: VisualLine[] = [];
  for (const page of pages) {
    for (const line of groupPdfLines(page)) {
      const t = lineText(line);
      if (/^Page:\s*\d+\s+of\s+\d+/iu.test(t)) continue;
      allLines.push(line);
    }
  }

  type Contest = {
    readonly seat: string;
    readonly seats: number;
    readonly candidates: CandidateTally[];
    writeIns: number;
    inTable: boolean;
  };
  const contests: Contest[] = [];
  let active: Contest | null = null;

  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i];
    if (!line) continue;
    const text = lineText(line);
    const nextLine = allLines[i + 1];
    const nextText = nextLine ? lineText(nextLine) : '';
    const m1 = BURLINGTON_CC_RE.exec(text);
    const canJoin =
      !m1 &&
      !BURLINGTON_CC_RE.test(nextText) &&
      !/^(?:Total Votes|Write-in|Times Cast|Candidate|Mail-In|DEM|REP)\b/iu.test(text) &&
      !/\bWRITE-IN\b/u.test(text) &&
      !/\d+\.\d+%$/u.test(text);
    const m2 =
      canJoin && /County Committee/iu.test(`${text} ${nextText}`)
        ? BURLINGTON_CC_RE.exec(`${text} ${nextText}`)
        : null;
    const match = m1 ?? m2;
    if (match) {
      if (m2) i++;
      const district = words(match[1] ?? '');
      const gender = match[2] ? ` (${match[2]})` : '';
      active = {
        seat: `${district}${gender}`,
        seats: Number.parseInt(match[3] ?? '0', 10),
        candidates: [],
        writeIns: 0,
        inTable: false,
      };
      contests.push(active);
      continue;
    }

    if (/\((?:DEM|REP)\)\s*\(Vote for \d+\)$/iu.test(text)) {
      active = null;
      continue;
    }

    if (!active) continue;

    if (/^Candidate\b.*\bTotal\b/iu.test(text)) {
      active.inTable = true;
      continue;
    }

    if (/^Total Votes\b/iu.test(text)) {
      active.inTable = false;
      continue;
    }

    if (!active.inTable) continue;

    const namePart = textInRange(line, 0, 148);
    if (!namePart) continue;
    // Total column is right before the percentage (x >= 440).
    const totalBand = textInRange(line, 440, 10_000);
    const voteMatch = /\b(\d[\d,]*)(?:\s+\d+\.\d+%)?/u.exec(totalBand);
    if (!voteMatch?.[1]) continue;
    const votes = Number.parseInt(voteMatch[1].replaceAll(',', ''), 10);

    if (/^Write-in$/iu.test(namePart)) {
      active.writeIns = Math.max(active.writeIns, votes);
      continue;
    }

    const partyPart = textInRange(line, 148, 210);
    if (partyPart && partyPart !== 'DEM') continue;

    const holder = cleanPerson(namePart);
    if (!holder) continue;
    active.candidates.push({ holder, votes });
  }

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let vacant = 0;

  for (const contest of contests) {
    const winners = pickDeterministicWinners(contest.candidates, contest.seats, contest.writeIns);
    if (!winners.length) {
      vacant++;
      continue;
    }
    for (const w of winners) {
      const dedupKey = `${contest.seat.toLowerCase()}|${personId(w.holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const row = makeCommitteeRow({
        key,
        county: 'Burlington',
        party: 'democratic',
        seat: contest.seat,
        holder: w.holder,
        selection: 'elected',
        sourceUrl: BURLINGTON_PAGE,
        bodyPage,
        quote: [
          `${contest.seat} - County Committee (DEM)`,
          w.holder.full,
          `${String(w.votes)} votes`,
        ].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, BURLINGTON_PAGE, rows, pages.length + 1, vacant);
}

// --- 4. Camden County, NJ (June 2, 2026 Official Primary Canvasser PDF) ---

export function extractCamdenPdfLink(html: string): string | null {
  const $ = load(html);
  for (const a of $('a[href]').toArray()) {
    const href = $(a).attr('href')?.trim() ?? '';
    const resolved = URL.parse(href, CAMDEN_PAGE)?.href ?? '';
    if (
      resolved.startsWith('https://www.camdencounty.com/wp-content/elections/primary2026/') &&
      /2026_Primary_Canvasser\.pdf$/iu.test(resolved)
    ) {
      return resolved;
    }
  }
  return null;
}

const CAMDEN_REP_CC_RE =
  /^REP\s+(Male|Female)\s+Members?\s+of\s+County\s+Committee(?:\s+At-Large)?\s*-\s*(.+)$/iu;

export function parseCamdenCommitteePages(input: {
  readonly pages: readonly (readonly PdfItem[])[];
  readonly bodyPage: string;
  readonly day: string;
}): DirectoryRead {
  const { pages, bodyPage, day } = input;
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: CAMDEN_PAGE } as const;
  if (!njPartyBatch15Period(day) || !pages.length) return invalid;

  type Contest = {
    readonly seat: string;
    seats: number;
    readonly candidates: CandidateTally[];
    writeIns: number;
    inTable: boolean;
  };
  const contests: Contest[] = [];
  let active: Contest | null = null;
  let summaryPages = 0;
  let asOf: string | null = null;

  for (const page of pages) {
    const lines = groupPdfLines(page);
    const pageText = lines.map(lineText).join('\n');
    if (
      !/Summary Results Report/iu.test(pageText) ||
      !/OFFICIAL RESULTS/iu.test(pageText) ||
      !/2026 Primary Election/iu.test(pageText) ||
      !/Camden County,\s*New Jersey/iu.test(pageText)
    ) {
      continue;
    }
    summaryPages++;
    if (!asOf) {
      const m = /Primary Election Summary\s*-\s*(\d{2}\/\d{2}\/2026)/iu.exec(pageText);
      if (m?.[1]) asOf = parseUsDate(m[1]);
    }

    for (const line of lines) {
      if (line.y >= 705 || line.y <= 45) continue;
      const text = lineText(line);

      const m = CAMDEN_REP_CC_RE.exec(text);
      if (m?.[1]) {
        const gender = m[1];
        const muni = words(m[2] ?? '');
        active = {
          seat: `${muni} (${gender})`,
          seats: 0,
          candidates: [],
          writeIns: 0,
          inTable: false,
        };
        contests.push(active);
        continue;
      }

      if (/^(?:DEM|REP)\s+/u.test(text)) {
        active = null;
        continue;
      }

      if (!active) continue;

      const vf = /^Vote For (\d+)$/iu.exec(text);
      if (vf?.[1]) {
        active.seats = Number.parseInt(vf[1], 10);
        continue;
      }

      if (text === 'TOTAL') {
        active.inTable = true;
        continue;
      }

      if (/^Total Votes Cast\b/iu.test(text)) {
        active.inTable = false;
        continue;
      }

      if (!active.inTable) continue;

      const namePart = textInRange(line, 0, 165);
      const votePart = textInRange(line, 165, 10_000);
      const voteMatch = /\b(\d[\d,]*)\b/u.exec(votePart);
      if (!namePart || !voteMatch?.[1]) continue;
      const votes = Number.parseInt(voteMatch[1].replaceAll(',', ''), 10);

      if (/^Write-In Totals$/iu.test(namePart)) {
        active.writeIns = Math.max(active.writeIns, votes);
        continue;
      }
      if (/^NO PETITION FILED$/iu.test(namePart)) continue;

      const holder = cleanPerson(namePart);
      if (!holder) continue;
      active.candidates.push({ holder, votes });
    }
  }

  if (!summaryPages) return invalid;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  let vacant = 0;

  for (const contest of contests) {
    const winners = pickDeterministicWinners(contest.candidates, contest.seats, contest.writeIns);
    if (!winners.length) {
      vacant++;
      continue;
    }
    for (const w of winners) {
      const dedupKey = `${contest.seat.toLowerCase()}|${personId(w.holder)}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      const row = makeCommitteeRow({
        key,
        county: 'Camden',
        party: 'republican',
        seat: contest.seat,
        holder: w.holder,
        selection: 'elected',
        sourceUrl: CAMDEN_PAGE,
        bodyPage,
        quote: [
          `REP County Committee - ${contest.seat} (Vote For ${String(contest.seats)})`,
          w.holder.full,
          `${String(w.votes)} votes`,
        ].join(SEP),
        readOn: day,
        asOf,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  }

  return finalizeRows(key, CAMDEN_PAGE, rows, summaryPages + 1, vacant);
}

// --- Network Fetch Helpers & Readers ---

async function fetchStreamBytes(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
): Promise<{ readonly bytes: Buffer; readonly finalUrl: string } | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const host = new URL(url).hostname;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'NJ',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: (to) => {
        const target = URL.parse(to);
        return target !== null && target.protocol === 'https:' && target.hostname === host;
      },
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        total += chunk.byteLength;
        if (total > maxBytes) return 'abort';
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200) {
    return { kind: 'fetch_error', directory, url };
  }
  return { bytes: Buffer.concat(parts), finalUrl: result.finalUrl };
}

async function fetchHtml(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<string | DirectoryRead> {
  const res = await fetchStreamBytes(ctx, directory, url, MAX_HTML_BYTES);
  if ('kind' in res) return res;
  return new TextDecoder().decode(res.bytes);
}

async function fetchPdfPages(
  ctx: RunContext,
  directory: string,
  url: string,
): Promise<
  { readonly pages: readonly (readonly PdfItem[])[]; readonly finalUrl: string } | DirectoryRead
> {
  const res = await fetchStreamBytes(ctx, directory, url, MAX_PDF_BYTES);
  if ('kind' in res) return res;
  try {
    const pages = await pdfItems(new Uint8Array(res.bytes));
    return { pages, finalUrl: res.finalUrl };
  } catch {
    return { kind: 'format', directory, url };
  }
}

async function readHunterdonParty(
  ctx: RunContext,
  party: 'democratic' | 'republican',
): Promise<DirectoryRead> {
  const key = party === 'democratic' ? SOURCE_IDS[0] : SOURCE_IDS[1];
  const html = await fetchHtml(ctx, key, HUNTERDON_PAGE);
  if (typeof html !== 'string') return html;
  const links = extractHunterdonPdfLinks(html);
  if (!links) return { kind: 'format', directory: key, url: HUNTERDON_PAGE };
  const pdfUrl = party === 'democratic' ? links.democratic : links.republican;
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseHunterdonCommitteePages({
    pages: pdf.pages,
    party,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

export function readNjHunterdonDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readHunterdonParty(ctx, 'democratic');
}

export function readNjHunterdonRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  return readHunterdonParty(ctx, 'republican');
}

export async function readNjBurlingtonDemocraticCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  const html = await fetchHtml(ctx, key, BURLINGTON_PAGE);
  if (typeof html !== 'string') return html;
  const pdfUrl = extractBurlingtonPdfLink(html);
  if (!pdfUrl) return { kind: 'format', directory: key, url: BURLINGTON_PAGE };
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseBurlingtonCommitteePages({
    pages: pdf.pages,
    bodyPage: pdf.finalUrl,
    day: ctx.today,
  });
}

export async function readNjCamdenRepublicanCommittee(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  const html = await fetchHtml(ctx, key, CAMDEN_PAGE);
  if (typeof html !== 'string') return html;
  const pdfUrl = extractCamdenPdfLink(html);
  if (!pdfUrl) return { kind: 'format', directory: key, url: CAMDEN_PAGE };
  const pdf = await fetchPdfPages(ctx, key, pdfUrl);
  if ('kind' in pdf) return pdf;
  return parseCamdenCommitteePages({ pages: pdf.pages, bodyPage: pdf.finalUrl, day: ctx.today });
}
