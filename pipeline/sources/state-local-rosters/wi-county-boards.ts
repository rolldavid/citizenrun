// Wisconsin county board of supervisors readers for counties whose official supervisor rosters
// live on dedicated county board web pages or April 2026 election canvass files rather than
// general municipal directory books.
//
// All HTML and PDF documents are streamed transiently in memory (`streamTransient`). Home street
// addresses, phone numbers, and email addresses (such as those printed on Douglas, Barron, and
// Price county board pages) are discarded at parse time and verified with `rowCarriesContact`.
// Explicitly vacant seats (such as Iron and Dunn counties) are emitted with `holder: null` and
// `Vacant` in the quote so vacancies remain visible rather than dropped or misparsed as names.
import { load } from 'cheerio';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  directoryRow,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const WI_COUNTY_BOARD_IDS = [
  'wi-barron-county-board',
  'wi-crawford-county-board',
  'wi-douglas-county-board',
  'wi-dunn-county-board',
  'wi-eau-claire-county-board',
  'wi-green-county-board',
  'wi-iron-county-board',
  'wi-langlade-county-board',
  'wi-lincoln-county-board',
  'wi-marinette-county-board',
  'wi-marquette-county-board',
  'wi-menominee-county-board',
  'wi-milwaukee-county-board',
  'wi-rock-county-board',
  'wi-sawyer-county-board',
  'wi-vilas-county-board',
  'wi-walworth-county-board',
] as const;

export type WiCountyBoardId = (typeof WI_COUNTY_BOARD_IDS)[number];

const WI_COUNTY_BOARD_SET: ReadonlySet<string> = new Set(WI_COUNTY_BOARD_IDS);

export function isWiCountyBoardDirectory(directory: string): boolean {
  return WI_COUNTY_BOARD_SET.has(directory);
}

const VACANT_RE = /^(?:vacant|vacancy|open|unfilled|tbd|seat\s+vacant)(?:\b.*)?$/iu;
const WRITE_IN_RE = /^(?:write[- ]?in|scattering|over\s*votes?|under\s*votes?|totals?|total)$/iu;

const CONTACT_LINE_RE =
  /^(?:\d{1,5}\s+[NSEW]?\s*[A-Za-z]|p\.?o\.?\s*box|\(\d{3}\)|\d{3}[-.\s]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|tel|fax|email|address|mailing)/iu;

const ROLE_SUFFIX_RE =
  /,?\s*\b(County\s+Board\s+Chair(?:person|man|woman)?|Board\s+Chair(?:person|man|woman)?|Chair(?:person|man|woman)?|Vice[- ]?Chair(?:person|man|woman)?|1st\s+Vice[- ]?Chair|2nd\s+Vice[- ]?Chair|Second\s+Vice[- ]?Chair|Member|Supervisor)\s*$/iu;

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const comma = /^([^,]+),\s*(.+)$/u.exec(cleaned);
  if (!comma?.[1] || !comma[2]) return cleaned;
  const last = words(comma[1]);
  const first = words(comma[2]);
  if (/^(?:jr\.?|sr\.?|ii|iii|iv|v)$/iu.test(first)) return cleaned;
  return `${first} ${last}`;
}

function stripTrailingContact(raw: string): string {
  return words(
    raw
      .replace(/\b\S+@\S+\b/gu, '')
      .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b(?:p\.?o\.?\s*box|po\s+box)\b.*$/iu, '')
      .replace(/\s+\d{1,5}\s+[NSEW]?\s*[A-Za-z].*$/u, ''),
  );
}

function parseSupervisorCandidate(
  raw: string,
  nameOrder: 'first_last' | 'last_first',
): { holder: HolderName | null; role: string | null; vacant: boolean } {
  const stripped = stripTrailingContact(raw)
    .replace(/\s*\((?:NONPARTISAN|NP|R|D|I)\)\s*$/iu, '')
    .trim();
  if (stripped === '') return { holder: null, role: null, vacant: false };
  if (VACANT_RE.test(stripped)) return { holder: null, role: null, vacant: true };

  let role: string | null = null;
  let candidate = stripped;
  const roleMatch = ROLE_SUFFIX_RE.exec(candidate);
  if (roleMatch?.[1]) {
    const rawRole = words(roleMatch[1]);
    if (!/^(?:member|supervisor)$/iu.test(rawRole)) {
      role = normalizeCase(rawRole);
    }
    candidate = words(candidate.slice(0, roleMatch.index))
      .replace(/[,;:\-–—]+$/u, '')
      .trim();
  }
  if (VACANT_RE.test(candidate)) return { holder: null, role: null, vacant: true };

  if (nameOrder === 'last_first' && candidate.includes(',')) {
    candidate = flipLastFirst(candidate);
  }
  const holder = cleanHolder(candidate);
  return { holder, role, vacant: false };
}

function makeSupervisorRow(input: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly seat: string;
  readonly holder: HolderName | null;
  readonly role?: string | null;
  readonly vacant?: boolean;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly note?: string | null;
}): DirectoryRow | null {
  const {
    entry,
    seat,
    holder,
    role = null,
    vacant = false,
    sourceUrl,
    readOn,
    note = null,
  } = input;
  const termEnd = entry.county_board?.term_end ?? '2028-04';
  const quoteParts = [
    `${entry.county} County Board of Supervisors`,
    seat,
    role,
    vacant ? 'Vacant' : (holder?.full ?? null),
    note,
    `term ends ${termEnd}`,
  ].filter((part): part is string => part !== null && part !== '');

  const row = directoryRow({
    directory: entry.directory,
    unit: {
      state: 'WI',
      name: `${entry.county} County`,
      kind: 'county',
      county: entry.county,
    },
    officeTitle: 'County Board Supervisor',
    bodyName: 'Board of Supervisors',
    seat,
    holder: vacant ? null : holder,
    role: vacant ? null : role,
    termEnd,
    selection: 'elected',
    sourceUrl,
    quote: words(quoteParts.join(' | ')),
    readOn,
    asOf: entry.edition_date,
  });
  return rowCarriesContact(row) ? null : row;
}

export type WiCountyBoardParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly expectedDistricts: number;
  readonly capturedDistricts: number;
  readonly vacantDistricts: number;
  readonly accepted: boolean;
  readonly unreadLines: readonly string[];
};

function finalizeBoardResult(
  entry: CountyLocalDirectoryEntry,
  bySeat: Map<string, DirectoryRow>,
  unread: string[],
): WiCountyBoardParseResult {
  const expectedDistricts = entry.county_board?.expected_districts ?? 0;
  const rows = [...bySeat.values()].sort((a, b) => {
    const na = /(\d+)/u.exec(a.seat ?? '')?.[1];
    const nb = /(\d+)/u.exec(b.seat ?? '')?.[1];
    if (na !== undefined && nb !== undefined && Number(na) !== Number(nb)) {
      return Number(na) - Number(nb);
    }
    return (a.seat ?? '').localeCompare(b.seat ?? '');
  });
  const capturedDistricts = rows.length;
  const vacantDistricts = rows.filter((r) => r.holder === null).length;
  const accepted =
    expectedDistricts > 0
      ? capturedDistricts >= Math.ceil(expectedDistricts * 0.8) &&
        capturedDistricts <= expectedDistricts + 1
      : capturedDistricts > 0;
  return {
    rows: accepted ? rows : [],
    expectedDistricts,
    capturedDistricts,
    vacantDistricts,
    accepted,
    unreadLines: withoutContact(unread),
  };
}

function htmlTextLines(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg').remove();
  $('br').replaceWith('\n');
  $('p, div, li, tr, h1, h2, h3, h4, h5, h6, dt, dd, section, article').each((_, el) => {
    $(el).prepend('\n').append('\n');
  });
  return $.root()
    .text()
    .split(/\r?\n/u)
    .map((ln) => words(ln))
    .filter(Boolean);
}

// --- 1. Tabular HTML pages (Douglas, Barron) — read ONLY district & name cells, never contact cells ---

export function parseWiCountyBoardTableHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const $ = load(html);
  const expected = entry.county_board?.expected_districts ?? 40;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('th, td')
      .map((__, cell) => words($(cell).text()))
      .get()
      .filter((c) => c !== '');
    if (cells.length < 2) return;

    // Identify district number from cell 0 (`1st District`, `District 1`, `01`, `1`)
    const distMatch =
      /^(?:(?:supervisory\s+)?district\s*#?\s*(\d{1,2})|(\d{1,2})(?:st|nd|rd|th)?\s+district|0?(\d{1,2}))\b/iu.exec(
        cells[0] ?? '',
      );
    const numStr = distMatch?.[1] ?? distMatch?.[2] ?? distMatch?.[3];
    if (!numStr) return;
    const distNum = Number(numStr);
    if (!Number.isInteger(distNum) || distNum < 1 || distNum > expected) return;

    const seat = `District ${String(distNum)}`;
    if (bySeat.has(seat)) return;

    // Pick supervisor name from cell 1 or cell 2 (skipping municipal/map descriptions in Barron's col 1)
    let picked: { holder: HolderName | null; role: string | null; vacant: boolean } | null = null;
    for (const candCell of cells.slice(1, 4)) {
      if (
        /\b(?:town\s+of|city\s+of|village\s+of|ward\s+\d|district\s+map|@|\(\d{3}\)|\d{3}[-.]\d{3})\b/iu.test(
          candCell,
        ) ||
        CONTACT_LINE_RE.test(candCell)
      ) {
        continue;
      }
      const parsed = parseSupervisorCandidate(candCell, entry.name_order);
      if (parsed.vacant || parsed.holder !== null) {
        picked = parsed;
        break;
      }
    }

    if (picked === null) {
      unread.push(`${entry.county} ${seat}`);
      return;
    }

    const row = makeSupervisorRow({
      entry,
      seat,
      holder: picked.holder,
      role: picked.role,
      vacant: picked.vacant,
      sourceUrl,
      readOn,
    });
    if (row !== null) bySeat.set(seat, row);
  });

  return finalizeBoardResult(entry, bySeat, unread);
}

// --- 2. Last, First inline software (Langlade, Lincoln, Menominee) and First Last - District N (Marinette) ---

export function parseWiCountyBoardInlineHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const lines = htmlTextLines(html);
  const expected = entry.county_board?.expected_districts ?? 40;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  for (const line of lines) {
    // Menominee: `Last, First - Ward #3` or `Last, First - Ward At Large`
    if (entry.directory === 'wi-menominee-county-board') {
      const mWard = /^(.+?)\s*[-–—]\s*Ward\s*(?:#?\s*(\d{1,2})|(At[- ]?Large))\b/iu.exec(line);
      if (mWard?.[1]) {
        const seat = mWard[2] ? `Ward ${mWard[2]}` : 'Ward At Large';
        if (bySeat.has(seat)) continue;
        const parsed = parseSupervisorCandidate(mWard[1], 'last_first');
        if (parsed.vacant || parsed.holder !== null) {
          const row = makeSupervisorRow({
            entry,
            seat,
            holder: parsed.holder,
            role: parsed.role,
            vacant: parsed.vacant,
            sourceUrl,
            readOn,
          });
          if (row !== null) bySeat.set(seat, row);
        } else {
          unread.push(seat);
        }
      }
      continue;
    }

    // `Name - District # N ...` or `Name - District N`
    const mNameDist = /^(.+?)\s*[-–—|]\s*(?:Supervisory\s+)?District\s*#?\s*(\d{1,2})\b/iu.exec(
      line,
    );
    if (mNameDist?.[1] && mNameDist[2]) {
      const distNum = Number(mNameDist[2]);
      if (distNum < 1 || distNum > expected) continue;
      const seat = `District ${String(distNum)}`;
      if (bySeat.has(seat)) continue;
      const parsed = parseSupervisorCandidate(mNameDist[1], entry.name_order);
      if (parsed.vacant || parsed.holder !== null) {
        const row = makeSupervisorRow({
          entry,
          seat,
          holder: parsed.holder,
          role: parsed.role,
          vacant: parsed.vacant,
          sourceUrl,
          readOn,
        });
        if (row !== null) bySeat.set(seat, row);
      } else {
        unread.push(seat);
      }
      continue;
    }

    // `District N: Name` or `District N - Name` (Eau Claire)
    const mDistName = /^(?:Supervisory\s+)?District\s*#?\s*(\d{1,2})\s*[:\-–—]\s*(.+)$/iu.exec(
      line,
    );
    if (mDistName?.[1] && mDistName[2]) {
      const distNum = Number(mDistName[1]);
      if (distNum < 1 || distNum > expected) continue;
      const seat = `District ${String(distNum)}`;
      if (bySeat.has(seat)) continue;
      const cand = mDistName[2];
      if (/\b(?:town\s+of|city\s+of|village\s+of|ward\s+\d|map|description)\b/iu.test(cand)) {
        continue;
      }
      const parsed = parseSupervisorCandidate(cand, entry.name_order);
      if (parsed.vacant || parsed.holder !== null) {
        const row = makeSupervisorRow({
          entry,
          seat,
          holder: parsed.holder,
          role: parsed.role,
          vacant: parsed.vacant,
          sourceUrl,
          readOn,
        });
        if (row !== null) bySeat.set(seat, row);
      }
    }
  }

  return finalizeBoardResult(entry, bySeat, unread);
}

// --- 3. Iron County Board HTML (`Members` list with explicit `VACANT, Member`) ---

export function parseWiIronCountyBoardHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const lines = htmlTextLines(html);
  const expected = entry.county_board?.expected_districts ?? 15;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  let inMembers = false;
  let seatIndex = 0;

  for (const line of lines) {
    if (/^(?:Members|County\s+Board\s+Members)$/iu.test(line)) {
      inMembers = true;
      continue;
    }
    if (!inMembers) continue;
    if (
      /^(?:Agendas?|Minutes|Committees?|Contact|Quick\s+Links|Helpful\s+Links|Meetings?)\b/iu.test(
        line,
      )
    ) {
      break;
    }
    if (CONTACT_LINE_RE.test(line)) continue;

    // Match explicit `District N` prefix if present, otherwise `Name, Member|Chair|Vice Chair` or `VACANT, Member`
    const distPrefix = /^(?:District\s*#?\s*(\d{1,2})\s*[:\-–—]\s*)(.+)$/iu.exec(line);
    const body = distPrefix?.[2] ?? line;
    const isMemberLine =
      distPrefix !== null ||
      /,\s*(?:Member|County\s+Board\s+Chair|Board\s+Chair|Chair(?:person)?|Vice[- ]?Chair)\s*$/iu.test(
        body,
      ) ||
      VACANT_RE.test(body);
    if (!isMemberLine) continue;

    seatIndex += 1;
    const distNum = distPrefix?.[1] ? Number(distPrefix[1]) : seatIndex;
    if (distNum < 1 || distNum > expected) continue;
    const seat = `District ${String(distNum)}`;
    if (bySeat.has(seat)) continue;

    const parsed = parseSupervisorCandidate(body, 'first_last');
    if (parsed.vacant || parsed.holder !== null) {
      const row = makeSupervisorRow({
        entry,
        seat,
        holder: parsed.holder,
        role: parsed.role,
        vacant: parsed.vacant,
        sourceUrl,
        readOn,
      });
      if (row !== null) bySeat.set(seat, row);
    } else {
      unread.push(seat);
    }
  }

  return finalizeBoardResult(entry, bySeat, unread);
}

// --- 4. Block/Card HTML pages (Crawford, Dunn, Marquette, Vilas) ---

export function parseWiCountyBoardBlocksHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const lines = htmlTextLines(html);
  const expected = entry.county_board?.expected_districts ?? 40;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  let currentDistrict: number | null = null;
  let linesSinceDistrict = 0;

  for (const line of lines) {
    // Check inline `District N: Name` first
    const inline = /^(?:Supervisory\s+)?District\s*#?\s*(\d{1,2})\s*[:\-–—]\s*(.+)$/iu.exec(line);
    if (inline?.[1] && inline[2]) {
      const distNum = Number(inline[1]);
      if (distNum >= 1 && distNum <= expected) {
        const rest = inline[2];
        const isGeography =
          /\b(?:town\s+of|city\s+of|village\s+of|ward\s+\d|wards?\s+\d|precinct|map)\b/iu.test(
            rest,
          );
        if (!isGeography) {
          const seat = `District ${String(distNum)}`;
          if (!bySeat.has(seat)) {
            const parsed = parseSupervisorCandidate(rest, entry.name_order);
            if (parsed.vacant || parsed.holder !== null) {
              const row = makeSupervisorRow({
                entry,
                seat,
                holder: parsed.holder,
                role: parsed.role,
                vacant: parsed.vacant,
                sourceUrl,
                readOn,
              });
              if (row !== null) {
                bySeat.set(seat, row);
                currentDistrict = null;
                continue;
              }
            }
          }
        }
        currentDistrict = distNum;
        linesSinceDistrict = 0;
        continue;
      }
    }

    // Standalone `District N` heading
    const heading = /^(?:Supervisory\s+)?District\s*#?\s*(\d{1,2})\s*[:\-–—]?$/iu.exec(line);
    if (heading?.[1]) {
      const distNum = Number(heading[1]);
      if (distNum >= 1 && distNum <= expected) {
        currentDistrict = distNum;
        linesSinceDistrict = 0;
        continue;
      }
    }

    if (currentDistrict === null) continue;
    linesSinceDistrict += 1;
    if (linesSinceDistrict > 8) {
      currentDistrict = null;
      continue;
    }

    if (
      CONTACT_LINE_RE.test(line) ||
      /^(?:county\s+board\s+supervisor|supervisory\s+district|district\s+map|email|view\s+map|bio|profile|committee|term|town\s+of|city\s+of|village\s+of|ward\s+\d)/iu.test(
        line,
      )
    ) {
      continue;
    }

    const seat = `District ${String(currentDistrict)}`;
    if (bySeat.has(seat)) {
      currentDistrict = null;
      continue;
    }

    const parsed = parseSupervisorCandidate(line, entry.name_order);
    if (parsed.vacant || parsed.holder !== null) {
      const row = makeSupervisorRow({
        entry,
        seat,
        holder: parsed.holder,
        role: parsed.role,
        vacant: parsed.vacant,
        sourceUrl,
        readOn,
      });
      if (row !== null) {
        bySeat.set(seat, row);
        currentDistrict = null;
      }
    }
  }

  return finalizeBoardResult(entry, bySeat, unread);
}

// --- 5. Milwaukee County Board HTML (member profile links `<Name>-<Nth>-District`) ---

export function parseWiMilwaukeeCountyBoardHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const $ = load(html);
  const expected = entry.county_board?.expected_districts ?? 18;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  $('a[href]').each((_, a) => {
    const href = $(a).attr('href') ?? '';
    const linkText = words($(a).text());
    const mHref = /\/Board-Members\/([A-Za-z0-9._-]+)-(\d{1,2})(?:st|nd|rd|th)-District\/?$/iu.exec(
      href,
    );
    if (mHref?.[1] && mHref[2]) {
      const distNum = Number(mHref[2]);
      if (distNum < 1 || distNum > expected) return;
      const seat = `District ${String(distNum)}`;
      if (bySeat.has(seat)) return;
      const fromText =
        linkText !== '' && !/^(?:read\s+more|view|bio|profile|district\s+\d+)$/iu.test(linkText)
          ? linkText.replace(
              /\s*[-–—|,]?\s*(?:District\s*#?\s*\d+|\d+(?:st|nd|rd|th)\s+District).*$/iu,
              '',
            )
          : mHref[1].replace(/-/gu, ' ');
      const parsed = parseSupervisorCandidate(fromText, 'first_last');
      if (parsed.vacant || parsed.holder !== null) {
        const row = makeSupervisorRow({
          entry,
          seat,
          holder: parsed.holder,
          role: parsed.role,
          vacant: parsed.vacant,
          sourceUrl,
          readOn,
        });
        if (row !== null) bySeat.set(seat, row);
      } else {
        unread.push(seat);
      }
    }
  });

  if (bySeat.size < Math.ceil(expected * 0.8)) {
    return parseWiCountyBoardBlocksHtml(html, entry, sourceUrl, readOn);
  }
  return finalizeBoardResult(entry, bySeat, unread);
}

// --- 6. April 2026 Canvass HTML/PDF (Rock, Green, Sawyer, Walworth) ---

function pickSingleWinner(
  candidates: readonly { readonly name: string; readonly votes: number }[],
): { readonly name: string; readonly votes: number } | null {
  const filtered = candidates.filter((c) => c.votes > 0 && !WRITE_IN_RE.test(c.name));
  if (filtered.length === 0) return null;
  const sorted = [...filtered].sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name));
  const top = sorted[0];
  const second = sorted[1];
  if (!top) return null;
  if (second !== undefined && second.votes === top.votes) return null; // tie: hold
  return top;
}

/** Parses Rock County April 7, 2026 official HTML election results for County Supervisor districts. */
export function parseWiRockCanvassHtml(
  html: string,
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const lines = htmlTextLines(html);
  const expected = entry.county_board?.expected_districts ?? 29;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];

  let curDistrict: number | null = null;
  let curCandidates: { name: string; votes: number }[] = [];
  let pendingName: string | null = null;

  const flush = (): void => {
    if (curDistrict === null) return;
    const seat = `District ${String(curDistrict)}`;
    if (!bySeat.has(seat)) {
      const winner = pickSingleWinner(curCandidates);
      if (winner !== null) {
        const parsed = parseSupervisorCandidate(winner.name, 'first_last');
        if (parsed.holder !== null) {
          const row = makeSupervisorRow({
            entry,
            seat,
            holder: parsed.holder,
            sourceUrl,
            readOn,
            note: `April 2026 canvass (${String(winner.votes)} votes)`,
          });
          if (row !== null) bySeat.set(seat, row);
        }
      }
    }
    curDistrict = null;
    curCandidates = [];
    pendingName = null;
  };

  for (const line of lines) {
    const mHead = /^(?:County\s+)?Supervisor\s+District\s*#?\s*(\d{1,2})$/iu.exec(line);
    if (mHead?.[1]) {
      flush();
      const n = Number(mHead[1]);
      if (n >= 1 && n <= expected) {
        curDistrict = n;
        curCandidates = [];
        pendingName = null;
      }
      continue;
    }
    if (curDistrict === null) continue;
    if (/^(?:Precincts\s+Reporting|Expand\/Collapse|Totals\s+by\s+Precinct)/iu.test(line)) {
      flush();
      continue;
    }
    if (/^(?:Vote\s+For|Votes|Total\s+Votes|Cast\s+Votes|Registered|Ballots)/iu.test(line)) {
      continue;
    }

    const mCand = /^(.+?)\s*\(NONPARTISAN\)$/iu.exec(line);
    if (mCand?.[1]) {
      pendingName = words(mCand[1]).replace(/:$/u, '').trim();
      continue;
    }
    if (pendingName !== null) {
      if (/^\d+(?:\.\d+)?%$/u.test(line)) continue;
      if (/^\d[\d,]*$/u.test(line)) {
        curCandidates.push({ name: pendingName, votes: Number(line.replaceAll(',', '')) });
        pendingName = null;
      }
    }
  }
  flush();

  return finalizeBoardResult(entry, bySeat, unread);
}

/** Parses April 2026 PDF canvass/summary reports for Sawyer, Green, and Walworth County Supervisors. */
export function parseWiCountyCanvassPdf(
  pages: readonly (readonly PdfLine[])[],
  entry: CountyLocalDirectoryEntry,
  sourceUrl: string,
  readOn: string,
): WiCountyBoardParseResult {
  const lines = pages.flatMap((p) =>
    p.map((ln) => words(ln.map((i) => i.str).join(' '))).filter(Boolean),
  );
  const expected = entry.county_board?.expected_districts ?? 35;
  const bySeat = new Map<string, DirectoryRow>();
  const unread: string[] = [];
  const noteSuffix =
    entry.directory === 'wi-walworth-county-board'
      ? 'April 2026 unofficial night report'
      : 'April 2026 canvass';

  // 1. Sawyer single-line table format: `County Supervisor District 1 Supervisor <Name> <Votes>`
  const sawyerBuckets = new Map<number, { name: string; votes: number }[]>();
  for (const line of lines) {
    const mSawyer =
      /^County\s+Supervisor\s+District\s*#?\s*(\d{1,2})\s+Supervisor\s+(.+?)\s+(\d[\d,]*)$/iu.exec(
        line,
      );
    if (mSawyer?.[1] && mSawyer[2] && mSawyer[3]) {
      const distNum = Number(mSawyer[1]);
      if (distNum >= 1 && distNum <= expected) {
        const list = sawyerBuckets.get(distNum) ?? [];
        list.push({ name: words(mSawyer[2]), votes: Number(mSawyer[3].replaceAll(',', '')) });
        sawyerBuckets.set(distNum, list);
      }
    }
  }
  if (sawyerBuckets.size >= Math.ceil(expected * 0.8)) {
    for (const [distNum, cands] of sawyerBuckets) {
      const winner = pickSingleWinner(cands);
      if (!winner) continue;
      const parsed = parseSupervisorCandidate(winner.name, 'first_last');
      if (parsed.holder !== null) {
        const seat = `District ${String(distNum)}`;
        const row = makeSupervisorRow({
          entry,
          seat,
          holder: parsed.holder,
          sourceUrl,
          readOn,
          note: `${noteSuffix} (${String(winner.votes)} votes)`,
        });
        if (row !== null) bySeat.set(seat, row);
      }
    }
    return finalizeBoardResult(entry, bySeat, unread);
  }

  // 2. Green & Walworth multi-line contest blocks (`[Green] County Supervisor District N`)
  let curDistrict: number | null = null;
  let headerCandidates: string[] = [];
  let pendingTotalNumbers: number[] = [];
  let inTotalRow = false;
  let directCandidates: { name: string; votes: number }[] = [];

  const flush = (): void => {
    if (curDistrict === null) return;
    const seat = `District ${String(curDistrict)}`;
    if (!bySeat.has(seat)) {
      const cands: { name: string; votes: number }[] = [...directCandidates];
      if (cands.length === 0 && headerCandidates.length > 0 && pendingTotalNumbers.length > 0) {
        for (let i = 0; i < Math.min(headerCandidates.length, pendingTotalNumbers.length); i += 1) {
          const name = headerCandidates[i];
          const votes = pendingTotalNumbers[i];
          if (name !== undefined && votes !== undefined) {
            cands.push({ name, votes });
          }
        }
      }
      const winner = pickSingleWinner(cands);
      if (winner !== null) {
        const parsed = parseSupervisorCandidate(winner.name, 'first_last');
        if (parsed.holder !== null) {
          const row = makeSupervisorRow({
            entry,
            seat,
            holder: parsed.holder,
            sourceUrl,
            readOn,
            note: `${noteSuffix} (${String(winner.votes)} votes)`,
          });
          if (row !== null) bySeat.set(seat, row);
        }
      }
    }
    curDistrict = null;
    headerCandidates = [];
    pendingTotalNumbers = [];
    inTotalRow = false;
    directCandidates = [];
  };

  for (const line of lines) {
    const mHead =
      /^(?:(?:Green|Walworth|Sawyer|Rock)\s+)?County\s+Supervisor\s*,?\s*District\s*#?\s*(\d{1,2})\b/iu.exec(
        line,
      );
    if (mHead?.[1]) {
      flush();
      const n = Number(mHead[1]);
      if (n >= 1 && n <= expected) {
        curDistrict = n;
      }
      continue;
    }
    if (curDistrict === null) continue;

    // Stop if another non-county-supervisor contest starts
    if (
      /^(?:Court\s+of\s+Appeals|Circuit\s+Court|Municipal|City\s+of|Village\s+of|Town\s+of|School\s+District|Referendum|Alderperson|Mayor)\b/iu.test(
        line,
      ) &&
      !/^(?:City\s+of|Village\s+of|Town\s+of)\s+[A-Z]+$/u.test(line)
    ) {
      if (directCandidates.length > 0 || pendingTotalNumbers.length > 0) {
        flush();
        continue;
      }
    }

    // Walworth Election Summary Report line: `<Name> <Votes> <Pct>%` or `<Name> <Votes>`
    const mDirect = /^([A-Za-z][A-Za-z.'’\- ]+?)\s+(\d[\d,]*)(?:\s+\d+(?:\.\d+)?%)?$/u.exec(line);
    if (
      mDirect?.[1] &&
      mDirect[2] &&
      !/^(?:Precincts|Registered|Ballots|Total|Times|Undervotes|Overvotes|Cast|Unresolved|Page|April|Report|Ward|City|Town|Village)\b/iu.test(
        mDirect[1],
      )
    ) {
      directCandidates.push({
        name: words(mDirect[1]),
        votes: Number(mDirect[2].replaceAll(',', '')),
      });
      continue;
    }

    // Green tabular column-header candidates before first Ward/Town/City reporting unit
    if (/^Total$/iu.test(line) || /^Total\s+\d/iu.test(line)) {
      inTotalRow = true;
      const nums = line.match(/\d[\d,]*/gu) ?? [];
      for (const n of nums) pendingTotalNumbers.push(Number(n.replaceAll(',', '')));
      continue;
    }
    if (inTotalRow) {
      if (/^\d[\d,]*$/u.test(line)) {
        pendingTotalNumbers.push(Number(line.replaceAll(',', '')));
        continue;
      }
      if (pendingTotalNumbers.length > 0) {
        flush();
        continue;
      }
    }
    if (
      headerCandidates.length < 8 &&
      directCandidates.length === 0 &&
      !/^(?:Municipality|Reporting|Unit|Ward|City\s+of|Town\s+of|Village\s+of|Report|Page|GREEN\s+COUNTY|2026|\d)/iu.test(
        line,
      ) &&
      (/^[A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,3}$/u.test(line) ||
        /^SCATTERING$/iu.test(line))
    ) {
      headerCandidates.push(line);
    }
  }
  flush();

  return finalizeBoardResult(entry, bySeat, unread);
}

// --- Networked Dispatcher ---

export async function readWiCountyBoard(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return { kind: 'deferred', directory: entry.directory };
  }

  const targetUrl = entry.edition_link.direct_url;
  const fetched = await streamTransient(ctx, targetUrl, 'WI');
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);

  let parsed: WiCountyBoardParseResult;
  if (entry.format === 'pdf' || isPdfBytes(fetched.bytes)) {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    parsed = parseWiCountyCanvassPdf(pages, entry, fetched.finalUrl, readOn);
  } else {
    const html = fetched.bytes.toString('utf8');
    switch (entry.directory) {
      case 'wi-barron-county-board':
      case 'wi-douglas-county-board':
        parsed = parseWiCountyBoardTableHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-langlade-county-board':
      case 'wi-lincoln-county-board':
      case 'wi-marinette-county-board':
      case 'wi-menominee-county-board':
      case 'wi-eau-claire-county-board':
        parsed = parseWiCountyBoardInlineHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-iron-county-board':
        parsed = parseWiIronCountyBoardHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-milwaukee-county-board':
        parsed = parseWiMilwaukeeCountyBoardHtml(html, entry, fetched.finalUrl, readOn);
        break;
      case 'wi-rock-county-board':
        parsed = parseWiRockCanvassHtml(html, entry, fetched.finalUrl, readOn);
        break;
      default:
        parsed = parseWiCountyBoardBlocksHtml(html, entry, fetched.finalUrl, readOn);
        break;
    }
  }

  if (!parsed.accepted || parsed.rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    parsed.rows,
    1,
    parsed.unreadLines,
  );
}
