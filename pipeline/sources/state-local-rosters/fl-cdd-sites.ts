// Florida Community Development District (CDD) board of supervisors and SchoolStatus meetings
// reader. Handles the five common FL CDD site layouts where seat numbers and term expiration
// dates appear AFTER each supervisor's name (shared host `/about.php`, SchoolStatus `/contacts`,
// SDS `/contact/`, GMS home pages, and `SEAT N Name` listings).
//
// Enforces voter-seat isolation (landowner seats are never published as voter seats), expired-term
// holds (seats whose term ended before `readOn` are held pending page update or county result),
// and in-memory PII stripping (never keeps addresses, phones, or emails).
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import { cleanRows, directoryRow, holderName, words } from './types.ts';
import type { DirectoryRow, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['fl-cdd-sites'] as const;
export const FL_CDD_SITES_KEY = 'fl-cdd-sites';

const IsoDateSchema = z.iso.date();

const BLOCK_TAGS: ReadonlySet<string> = new Set([
  'p',
  'div',
  'li',
  'tr',
  'td',
  'th',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'br',
  'ul',
  'ol',
  'table',
  'section',
  'article',
  'dt',
  'dd',
  'a',
  'button',
  'strong',
  'header',
  'main',
  'figure',
  'figcaption',
]);

const SKIP_TAGS: ReadonlySet<string> = new Set([
  'script',
  'style',
  'noscript',
  'svg',
  'nav',
  'select',
  'template',
]);

const TITLE_SRC =
  '(?:(?:1st|2nd|first|second|asst\\.?|assistant|vice)[ -]*)*(?:chair(?:man|woman|person)?|secretary|treasurer|supervisor|board member)(?: ?(?:/|&|and) ?(?:asst\\.?|assistant|vice)? ?(?:secretary|treasurer|chair\\w*))*';

const ROLE_RE = new RegExp(`^(?:title:? *)?(${TITLE_SRC})\\.?(?: *[-–] *seat.*)?$`, 'i');
const SAME_LINE_RE = new RegExp(
  `^(.{4,45}?) ?(?:,|-|–|\\||(?<=[a-z.]) (?=[ACVST])) ?(${TITLE_SRC})\\.?$`,
  'i',
);
const STOP_RE =
  /^(?:district (?:staff|services|contacts?|manage\w*|counsel|engineer|attorney)|district$|staff\b|(?:management|other) services|hoa\b|property owners|home ?owners|contact info|meeting dates|supervisor correspondence|management services|amenity)/i;
const NAME_RE =
  /^(?:(?:Mr|Mrs|Ms|Dr|Hon)\.? )?[A-Z][\w.’'“”"()-]*(?: (?:[A-Z][\w.,’'“”"()-]*|de|la|del|van|von|der)){1,5}$/;
const BAD_NAME_RE =
  /\d|\b(?:street|drive|road|suite|avenue|court|lane|circle|place|way|district|community|development|llc|inc|management|services|florida|fl|cdd|board|supervisors|seat|email|expires|term|company|associates|vacant|secretary|assistant|chairman|treasurer)\b/i;
const APPOINTED_RE = /\bappointed\b/i;

const HONORIFIC_RE = /^(?:Mr|Mrs|Ms|Dr|Hon)\.?\s+/i;

const MONTH_INDEX: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  oct: '10',
  nov: '11',
  dec: '12',
});

export type FlCddSupervisorRecord = {
  readonly name: string;
  readonly title: string | null;
  readonly seat: number | null;
  readonly termEndYear: number | null;
  readonly termEnd: string | null;
  readonly appointed: boolean;
};

export type FlCddParseOptions = {
  readonly districtName: string;
  readonly county: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  /**
   * Set of 1..5 seat numbers proven to be voter-elected for this district. When provided, seats
   * not in this set are held (landowner seats), and un-numbered supervisors are placed ONLY when
   * all five seats (1..5) are voter seats.
   */
  readonly voterSeats?: ReadonlySet<number>;
};

export type FlCddParseResult = {
  readonly supervisors: readonly FlCddSupervisorRecord[];
  readonly rows: readonly DirectoryRow[];
  readonly vacantCount: number;
  readonly heldLandownerCount: number;
  readonly heldExpiredCount: number;
  readonly droppedContact: number;
};

type DomLikeNode = {
  readonly type: string;
  readonly data?: string;
  readonly name?: string;
  readonly children?: readonly DomLikeNode[];
};

function extractBlockLines(html: string, breakOnSpan = false): string[] {
  const $ = load(html);
  const parts: string[] = [];

  const walk = (node: DomLikeNode): void => {
    if (node.type === 'text') {
      parts.push((node.data ?? '').replace(/\s+/g, ' '));
      return;
    }
    if (node.type !== 'tag' && node.type !== 'root') return;
    const tag = node.type === 'tag' ? (node.name ?? '').toLowerCase() : '';
    if (SKIP_TAGS.has(tag)) return;
    const isBlock = BLOCK_TAGS.has(tag) || (breakOnSpan && tag === 'span');
    if (isBlock) parts.push('\n');
    for (const child of node.children ?? []) {
      walk(child);
    }
    if (isBlock) parts.push('\n');
  };

  const root = $.root()[0] as unknown as DomLikeNode | undefined;
  if (root !== undefined) walk(root);

  const joined = parts
    .join('')
    .replace(/[\u200b\u00ad\ufeff]/g, '')
    .replace(/\u00a0/g, ' ');
  return joined
    .split('\n')
    .map((line) => line.replace(/ +/g, ' ').replace(/^[ •|]+|[ •|]+$/g, ''))
    .filter((line) => line !== '');
}

function isSupervisorName(value: string): boolean {
  return (
    NAME_RE.test(value) && !BAD_NAME_RE.test(value) && value.length < 45 && !looksPersonal(value)
  );
}

function parseTermEnd(line: string): { readonly year: number; readonly iso: string } | null {
  // Match "Expires: 11/2028", "Term Expiration: November 2028", "11/24 to 11/28", "Ends 11/30/2028"
  const m =
    /(?:expir\w*|ends?|\d{1,2}\/\d{2}(?:\d{2})?\s+to)\W*(?:(?<monName>[A-Za-z]+)\.?\s*(?:\d{1,2},?\s*)?|(?<monNum>\d{1,2})[/-](?:\d{1,2}[/-])?)?(?<yr>20\d{2}|\d{2})\b/i.exec(
      line,
    );
  if (m?.groups?.['yr'] === undefined) return null;
  const rawYr = m.groups['yr'];
  const year = rawYr.length === 4 ? Number(rawYr) : 2000 + Number(rawYr);
  if (year < 2000 || year > 2099) return null;

  let month: string | null = null;
  if (m.groups['monName']) {
    month = MONTH_INDEX[m.groups['monName'].slice(0, 3).toLowerCase()] ?? null;
  } else if (m.groups['monNum']) {
    const n = Number(m.groups['monNum']);
    if (n >= 1 && n <= 12) month = String(n).padStart(2, '0');
  }
  return { year, iso: month !== null ? `${String(year)}-${month}` : String(year) };
}

function isExpiredTerm(termEnd: string | null, readOn: string): boolean {
  if (termEnd === null) return false;
  if (/^\d{4}-\d{2}$/.test(termEnd)) {
    return termEnd < readOn.slice(0, 7);
  }
  if (/^\d{4}$/.test(termEnd)) {
    return Number(termEnd) < Number(readOn.slice(0, 4));
  }
  return false;
}

/**
 * Extracts raw Florida CDD supervisors (name, title, seat 1..5, term end) across all five common
 * district layouts, associating post-name seat and expiration lines with the preceding supervisor.
 */
export function extractFlCddSupervisors(html: string): {
  readonly supervisors: readonly FlCddSupervisorRecord[];
  readonly vacantCount: number;
} {
  const lines = extractBlockLines(html);
  let starts = lines
    .map((line, i) =>
      /board of supervisors|^supervisors$|board members/i.test(line) && line.length < 60 ? i : -1,
    )
    .filter((i) => i >= 0);

  if (starts.length === 0) {
    const seat1Idx = lines.findIndex((line) => line.startsWith('SEAT 1'));
    if (seat1Idx !== -1) {
      starts = [seat1Idx];
    } else if (lines.some((line) => line.includes('Term Expires'))) {
      starts = [0];
    }
  }

  const firstSeatIdx = lines.findIndex((line) =>
    /^seat *#? *\d|seat #\d|^(?:term )?expires/i.test(line),
  );
  if (firstSeatIdx !== -1) {
    starts = [...starts, Math.max(0, firstSeatIdx - 9)];
  }
  const inlineSeatIdx = lines.findIndex((line) => /^SEAT \d /.test(line));
  if (inlineSeatIdx !== -1 && starts.length > 0) {
    starts = [inlineSeatIdx];
  }

  type MutableRec = {
    name?: string;
    title: string | null;
    seat: number | null;
    termEndYear: number | null;
    termEnd: string | null;
    appointed: boolean;
  };

  let bestRecs: FlCddSupervisorRecord[] = [];
  let bestScore = 0;
  let bestVacant = 0;

  for (const startIdx of starts) {
    const recs: MutableRec[] = [];
    let cur: MutableRec | null = null;
    let preSeat: number | null = null;
    let vac = 0;

    const firstLine = lines[startIdx] ?? '';
    const loopStart =
      firstLine.startsWith('SEAT') || !/supervisors|members/i.test(firstLine)
        ? startIdx
        : startIdx + 1;
    const loopEnd = Math.min(lines.length, startIdx + 120);

    for (let i = loopStart; i < loopEnd; i += 1) {
      const line = lines[i] ?? '';
      if ((recs.length > 0 || vac > 0) && STOP_RE.test(line)) break;

      const inlineSeat = /^SEAT (\d) +(\S.+)$/.exec(line);
      if (inlineSeat !== null) {
        const seatNum = Number(inlineSeat[1]);
        const rest = (inlineSeat[2] ?? '').trim();
        if (/vacan/i.test(rest)) {
          vac += 1;
          cur = { title: null, seat: null, termEndYear: null, termEnd: null, appointed: false };
          continue;
        }
        cur = {
          name: rest,
          title: null,
          seat: seatNum >= 1 && seatNum <= 5 ? seatNum : null,
          termEndYear: null,
          termEnd: null,
          appointed: APPOINTED_RE.test(rest),
        };
        recs.push(cur);
        continue;
      }

      if (/^[1-5]$/.test(line)) {
        preSeat = Number(line);
        continue;
      }

      if (/^vacan/i.test(line)) {
        vac += 1;
        cur = { title: null, seat: preSeat, termEndYear: null, termEnd: null, appointed: false };
        preSeat = null;
        continue;
      }

      const same = SAME_LINE_RE.exec(line);
      if (same !== null && isSupervisorName((same[1] ?? '').trim())) {
        cur = {
          name: (same[1] ?? '').trim(),
          title: (same[2] ?? '').trim(),
          seat: preSeat,
          termEndYear: null,
          termEnd: null,
          appointed: APPOINTED_RE.test(line),
        };
        preSeat = null;
        recs.push(cur);
        continue;
      }

      const nextTwo = lines.slice(i + 1, i + 3);
      const nextFour = lines.slice(i + 1, i + 5);
      if (
        isSupervisorName(line) &&
        (nextTwo.some((x) => ROLE_RE.test(x)) ||
          nextFour.some((x) => /^(?:term )?expires|seat *#? *\d/i.test(x)))
      ) {
        const nextRole = nextTwo.find((x) => ROLE_RE.test(x)) ?? null;
        cur = {
          name: line,
          title: nextRole,
          seat: preSeat,
          termEndYear: null,
          termEnd: null,
          appointed: false,
        };
        preSeat = null;
        recs.push(cur);
        continue;
      }

      if (cur === null) continue;

      if (APPOINTED_RE.test(line)) {
        cur.appointed = true;
      }
      if (ROLE_RE.test(line) && cur.name !== undefined && cur.title === null) {
        cur.title = line;
      }
      const seatMatch = /\bseat *#? *([1-5])\b/i.exec(line);
      if (seatMatch !== null && cur.seat === null) {
        cur.seat = Number(seatMatch[1]);
      }
      const term = parseTermEnd(line);
      if (term !== null && cur.termEnd === null) {
        cur.termEndYear = term.year;
        cur.termEnd = term.iso;
      }
    }

    const score = recs.length + vac;
    if (score > bestScore) {
      bestScore = score;
      bestVacant = vac;
      bestRecs = recs
        .filter((r): r is MutableRec & { name: string } => typeof r.name === 'string')
        .map((r) => ({
          name: r.name,
          title: r.title,
          seat: r.seat,
          termEndYear: r.termEndYear,
          termEnd: r.termEnd,
          appointed: r.appointed,
        }));
    }
  }

  if (bestRecs.length < 1 || bestRecs.length > 5) {
    return { supervisors: [], vacantCount: bestVacant };
  }
  return { supervisors: bestRecs, vacantCount: bestVacant };
}

/**
 * Parses a Florida CDD board-of-supervisors HTML page into verified `DirectoryRow` records,
 * enforcing voter-seat isolation, expired-term holding, and PII removal.
 */
export function parseFlCddBoardHtml(html: string, opts: FlCddParseOptions): FlCddParseResult {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    throw new Error(`Invalid readOn date: ${opts.readOn}`);
  }
  const { supervisors, vacantCount } = extractFlCddSupervisors(html);
  const unit: DirectoryUnit = {
    state: 'FL',
    kind: 'special_district',
    name: words(opts.districtName),
    county: opts.county ? words(opts.county) : null,
  };

  const allFiveVoter =
    opts.voterSeats !== undefined &&
    [1, 2, 3, 4, 5].every((seatNum) => opts.voterSeats?.has(seatNum) === true);

  const rawRows: DirectoryRow[] = [];
  let heldLandownerCount = 0;
  let heldExpiredCount = 0;

  for (const sup of supervisors) {
    if (opts.voterSeats !== undefined) {
      if (sup.seat !== null) {
        if (!opts.voterSeats.has(sup.seat)) {
          heldLandownerCount += 1;
          continue;
        }
      } else if (!allFiveVoter) {
        heldLandownerCount += 1;
        continue;
      }
    }

    if (isExpiredTerm(sup.termEnd, opts.readOn)) {
      heldExpiredCount += 1;
      continue;
    }

    const cleanedName = words(sup.name).replace(HONORIFIC_RE, '').trim();
    const holder = holderName(cleanedName);
    if (holder === null || holder.first === null || holder.last === null) continue;

    const seatLabel = sup.seat !== null ? `Seat ${String(sup.seat)}` : null;
    const quoteParts = [
      holder.full,
      sup.title,
      seatLabel,
      sup.termEnd ? `Expires ${sup.termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    rawRows.push(
      directoryRow({
        directory: FL_CDD_SITES_KEY,
        unit,
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: seatLabel,
        holder,
        role: sup.title,
        termEnd: sup.termEnd,
        selection: sup.appointed ? 'appointed' : 'elected',
        sourceUrl: opts.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: opts.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    supervisors,
    rows: cleaned.rows,
    vacantCount,
    heldLandownerCount,
    heldExpiredCount,
    droppedContact: cleaned.droppedContact,
  };
}

export type FlCddMeetingRecord = {
  readonly date: string;
  readonly title: string;
  readonly location: string | null;
  readonly time: string | null;
  readonly sourceUrl: string;
};

const MEETING_MONTH_RE =
  /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?$/i;
const MEETING_TIME_RE = /\b\d{1,2}:\d{2}\s*(?:a\.?m\.?|p\.?m\.?)\b/i;
const CANCELLED_RE = /\bcancell?ed\b/i;

/**
 * Parses SchoolStatus `/meetings` pages ("Upcoming Meetings" fixed sequence: month, day, title,
 * place, time). Preserves budget workshops with their title and drops cancelled meetings.
 */
export function parseFlCddMeetingsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly defaultYear: number },
): readonly FlCddMeetingRecord[] {
  const lines = extractBlockLines(html, true);
  const startIdx = lines.findIndex((line) => /upcoming meetings/i.test(line));
  const slice = startIdx !== -1 ? lines.slice(startIdx + 1) : lines;

  const meetings: FlCddMeetingRecord[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < slice.length; i += 1) {
    const line = slice[i] ?? '';
    let monthNum: string | null = null;
    let dayNum: number | null = null;
    let yearNum: number = opts.defaultYear;
    let offset = 1;

    // Pattern A: separate Month line + Day line ("Jan", "14", optional "2027")
    const monMatch = MEETING_MONTH_RE.exec(line);
    if (monMatch !== null) {
      const next = slice[i + 1] ?? '';
      const dayMatch = /^(\d{1,2})(?:,\s*(20\d{2}))?$/.exec(next);
      if (dayMatch !== null) {
        monthNum = MONTH_INDEX[(monMatch[1] ?? '').slice(0, 3).toLowerCase()] ?? null;
        dayNum = Number(dayMatch[1]);
        if (dayMatch[2]) yearNum = Number(dayMatch[2]);
        offset = 2;
        if (/^20\d{2}$/.test(slice[i + 2] ?? '')) {
          yearNum = Number(slice[i + 2]);
          offset = 3;
        }
      }
    } else {
      // Pattern B: combined "January 14, 2027" or "Jan 14"
      const combined =
        /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:,?\s*(20\d{2}))?$/i.exec(
          line,
        );
      if (combined !== null) {
        monthNum = MONTH_INDEX[(combined[1] ?? '').slice(0, 3).toLowerCase()] ?? null;
        dayNum = Number(combined[2]);
        if (combined[3]) yearNum = Number(combined[3]);
        offset = 1;
      }
    }

    if (monthNum === null || dayNum === null || dayNum < 1 || dayNum > 31) continue;

    const title = words(slice[i + offset] ?? '');
    if (title === '' || CANCELLED_RE.test(title)) continue;
    if (MEETING_MONTH_RE.test(title)) continue;

    const field1 = words(slice[i + offset + 1] ?? '');
    const field2 = words(slice[i + offset + 2] ?? '');

    let location: string | null = null;
    let time: string | null = null;

    if (CANCELLED_RE.test(field1) || CANCELLED_RE.test(field2)) continue;

    if (MEETING_TIME_RE.test(field1)) {
      time = field1;
      if (field2 !== '' && !MEETING_MONTH_RE.test(field2) && !looksPersonal(field2)) {
        location = field2;
      }
    } else {
      if (field1 !== '' && !MEETING_MONTH_RE.test(field1) && !looksPersonal(field1)) {
        location = field1;
      }
      if (MEETING_TIME_RE.test(field2)) {
        time = field2;
      }
    }

    const isoDate = `${String(yearNum)}-${monthNum}-${String(dayNum).padStart(2, '0')}`;
    const dedupeKey = `${isoDate}|${title.toLowerCase()}|${(time ?? '').toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    meetings.push({
      date: isoDate,
      title,
      location,
      time,
      sourceUrl: opts.sourceUrl,
    });
  }

  return meetings;
}
