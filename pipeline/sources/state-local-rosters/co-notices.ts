// Colorado special districts file public transparency notices with SDA. The
// directory is only a lead. The dated notice must identify the same district
// and county, give a complete board and point to the coming regular election.
import { regularSpecialDistrictElection } from '@citizenrun/rules/states/co/special-districts';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import { meetingClassesOf } from '../../crawlers/parsers/bodies/sentences.ts';
import type { RunContext } from '../../lib/runner.ts';
import { holderName, words } from './types.ts';

const root = 'https://www.sdaco.org';
export const CO_NOTICE_INDEX = root + '/find-your-district';
export const CO_NOTICE_SOURCE = 'co-sda-transparency';
const detail = '/transparency-notice?notice=';
const id = z.string().regex(/^[a-zA-Z0-9]{18}$/u);
export function noticeUrl(notice: string) {
  return root + detail + id.parse(notice);
}
export const NoticeLink = z.strictObject({
  id,
  name: z
    .string()
    .min(3)
    .max(200)
    .refine((v) => !looksPersonal(v)),
});
export type NoticeLink = z.infer<typeof NoticeLink>;

const NO_NOTICE_ON_FILE_RE = /\bno\s+notice(?:\s+(?:is\s+)?on\s+file|\s+filed)?\b/iu;

/** True when a directory entry states that no transparency notice is on file. */
export function isNoNoticeOnFile(raw: string): boolean {
  return NO_NOTICE_ON_FILE_RE.test(raw);
}

// Normalize Colorado district names for joining against SDA transparency notices.
// Drop leading "The" and parenthetical qualifiers, expand common abbreviations
// (Ctr, Metro, San, Rec, FPD, St/Mt/Ft), and treat hyphens as spaces while preserving
// decimals, suffixes, and number order. Never normalize a "no notice on file" entry.
export function noticeName(s: string) {
  if (isNoNoticeOnFile(s)) return '';
  return words(
    s
      .normalize('NFKC')
      .replace(/[\u2018\u2019]/gu, "'")
      .replace(/\s*\([^)]*\)/gu, ' ')
      .replace(/-/gu, ' '),
  )
    .toLowerCase()
    .replace(/^the\s+/u, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/\bft\.?\s+/gu, 'fort ')
    .replace(/(?:\b(?:no\.?|number)\s*|#\s*)(?=\d)/gu, '')
    .replace(/\s*&\s*/gu, ' and ')
    .replace(/\bctr\.?(?=\s|$)/gu, 'center')
    .replace(/\bmetro\.?(?=\s|$)/gu, 'metropolitan')
    .replace(/\bsan\.?(?=\s|$)/gu, 'sanitation')
    .replace(/\brec\.?(?=\s|$)/gu, 'recreation')
    .replace(/\bfpd\b/gu, 'fire protection district')
    .replace(/\bdist\.?(?=(?: \d+)?$)/u, 'district')
    .replace(/\s+/gu, ' ')
    .trim();
}

export function parseCoNoticeLinks(html: string): NoticeLink[] {
  const $ = load(html);
  if ($('h1').length !== 1 || words($('h1').text()) !== 'Find Your District') return [];
  const rows: NoticeLink[] = [];
  const names = new Set<string>(),
    ids = new Map<string, string>(),
    repeated = new Set<string>();
  for (const row of $('.SDACO-Directory_row').toArray()) {
    const links = $(row).find('a[href]');
    const name = words(links.first().text());
    const path = links.first().attr('href');
    if (!path?.startsWith(detail) || isNoNoticeOnFile(name)) continue;
    const parsed = NoticeLink.safeParse({ id: path.slice(detail.length), name });
    if (!parsed.success) continue;
    const key = noticeName(name);
    if (!key) continue;
    if (
      ids.has(parsed.data.id) ||
      names.has(key) ||
      links.length !== 1 ||
      name !== words($(row).text())
    )
      repeated.add(key);
    const prior = ids.get(parsed.data.id);
    if (prior !== undefined) repeated.add(prior);
    ids.set(parsed.data.id, key);
    names.add(key);
    rows.push(parsed.data);
  }
  return rows.filter((r) => !repeated.has(noticeName(r.name)));
}

function dateOf(s: string) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(20\d\d)$/u.exec(s);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  return (
    z.iso.date().safeParse(m[3] + '-' + m[1].padStart(2, '0') + '-' + m[2].padStart(2, '0')).data ??
    null
  );
}

export function nextRegular(day: string) {
  const year = Number(day.slice(0, 4));
  const odd = year + (year % 2 === 0 ? 1 : 0);
  const at = regularSpecialDistrictElection(odd);
  return at < day ? regularSpecialDistrictElection(odd + 2) : at;
}
const elected = 'Yes, this office will be on the next regular election ballot';
const continuing = 'No, this office will not be on the next regular election ballot';
const line = z.strictObject({
  name: z
    .string()
    .min(3)
    .max(140)
    .refine((v) => personOf(v) !== null),
  up: z.boolean().nullable(),
});
const MeetingClassSchema = z.enum(['daytime', 'evenings', 'weekends']);
const NON_SCHEDULE_RE =
  /\b(?:tbd|to be determined|to be announced|tba|no regular meetings?|none|n\/?a|not applicable|as needed|on call|upon call|by call|varies|variable|special meetings? only|unknown)\b/iu;

export type CoNoticeMeeting = {
  readonly schedule: string;
  readonly classes: readonly z.infer<typeof MeetingClassSchema>[];
};

/**
 * Extracts and classifies the regular board meeting schedule from a Colorado SDA transparency
 * notice HTML document, dropping placeholders like "TBD", "no regular meetings", and "as needed".
 */
export function extractCoNoticeMeeting($: ReturnType<typeof load>): CoNoticeMeeting | null {
  const cards = $('.SDACO-Notice_card').filter((_, el) =>
    /regular.*meeting|meeting.*schedule|board\s+meetings?/iu.test(
      words($(el).children('h2').text()),
    ),
  );
  if (cards.length === 0) return null;
  const parts: string[] = [];
  for (const cardEl of cards.toArray()) {
    for (const rowEl of $(cardEl).find('.SDACO-Notice_row').toArray()) {
      const label = words($(rowEl).children('.SDACO-Notice_label').text());
      const val = words($(rowEl).children('.SDACO-Notice_value').text());
      if (!val || looksPersonal(val)) continue;
      if (
        /^(?:day|days|day\(s\)|date|dates|date\(s\)|time|times|time\(s\)|day\s*(?:and|&|\/)\s*time|date\s*(?:and|&|\/)\s*time|schedule|regular\s+meetings?|when)$/iu.test(
          label,
        )
      ) {
        parts.push(val);
      }
    }
  }
  if (parts.length === 0) return null;
  const schedule = parts.join(', ').replace(/\s+/gu, ' ').trim();
  if (
    schedule.length < 3 ||
    schedule.length > 240 ||
    NON_SCHEDULE_RE.test(schedule) ||
    looksPersonal(schedule)
  ) {
    return null;
  }
  const classified = meetingClassesOf(schedule);
  if (!('classes' in classified)) return null;
  const classes = classified.classes
    .split(',')
    .map((c) => c.trim())
    .filter(
      (c): c is z.infer<typeof MeetingClassSchema> => MeetingClassSchema.safeParse(c).success,
    );
  return classes.length > 0 ? { schedule, classes } : null;
}

export const NoticeEvidence = z
  .strictObject({
    district: NoticeLink.shape.name,
    county: z
      .string()
      .min(2)
      .max(240)
      .regex(/^[A-Za-z ,.&/-]+$/u),
    dated: z
      .string()
      .max(10)
      .refine((v) => dateOf(v) !== null),
    signedOn: z.iso.date().optional(),
    datedUnsure: z.boolean().optional(),
    election: z
      .string()
      .max(10)
      .refine((v) => dateOf(v) !== null),
    boardSize: z.union([z.literal(1), z.literal(5), z.literal(7)]).optional(),
    members: z.array(line).min(1).max(7),
    vacancies: z.int().min(0).max(6),
    vacanciesUpNext: z.int().min(0).max(6).optional(),
    skippedSeats: z.int().min(0).max(6).optional(),
    meetingSchedule: z
      .string()
      .min(3)
      .max(240)
      .refine((v) => !looksPersonal(v))
      .optional(),
    meetingTimes: z.array(MeetingClassSchema).min(1).max(3).optional(),
  })
  .refine((n) => {
    const total = n.members.length + n.vacancies + (n.skippedSeats ?? 0);
    return (
      (total === 1 || total === 5 || total === 7) &&
      (n.boardSize === undefined || n.boardSize === total) &&
      new Set(n.members.map((r) => personOf(r.name)?.key)).size === n.members.length
    );
  });
export type NoticeEvidence = z.infer<typeof NoticeEvidence>;

/** Returns the ISO signing date (`YYYY-MM-DD`) of a Colorado SDA notice, or null when unsure. */
export function noticeSigningDay(n: NoticeEvidence): string | null {
  if (n.datedUnsure === true) return null;
  return n.signedOn ?? dateOf(n.dated);
}

const CO_VACANT_RE =
  /^(?:vacant(?:\s+(?:seat|position))?|vacancy|open(?:\s+(?:seat|position))?|unfilled(?:\s+(?:seat|position))?|unoccupied|unassigned|no\s+officer|seat\s+vacant|position\s+vacant|to\s+be\s+(?:appointed|filled|determined)|tbd|none|n\/?a|not\s+applicable)$/iu;

const CO_TEMPLATE_PLACEHOLDER_RE =
  /^(?:name\s*,\s*(?:position|title|office|role)|director\s+name|board\s+member\s+name|insert\s+name|enter\s+name|first\s+last)$/iu;

/** Returns true when a Colorado disclosure board cell contains a literal form template placeholder. */
export function isCoNoticeTemplatePlaceholder(raw: string): boolean {
  return CO_TEMPLATE_PLACEHOLDER_RE.test(words(raw));
}

// Some districts append an explicit board title in the Name field. Keep
// the whole field in the stored notice and quotation, and parse only the
// person's name for the holder. Never reverse or split comma names.
const boardTitle =
  /^(?:(?:Board\s+)?(?:(?:Vice[- ])?(?:President|Chair(?:man|woman|person)?)|Director|Member)|(?:(?:Assistant|Asst\.?)\s+)?(?:Secretary(?:\s*(?:[/-]|&|and)\s*Treasurer)?|Treasurer(?:\s*(?:[/-]|&|and)\s*Secretary)?|Sec\.?(?:\s*(?:[/-]|&|and)\s*Treas\.?)?|Treas\.?(?:\s*(?:[/-]|&|and)\s*Sec\.?)?)|Asst\.?)$/iu;
export function personOf(raw: string) {
  if (looksPersonal(raw)) return null;
  const ending = /(?:, ([A-Za-z /&.-]+)| \(([A-Za-z /&.-]+)\)| [-–—] ([A-Za-z /&.-]+))$/u.exec(raw);
  const roleToken = ending?.[1] ?? ending?.[2] ?? ending?.[3] ?? '';
  const name = ending && boardTitle.test(roleToken) ? raw.slice(0, ending.index) : raw;
  const comma = name.includes(',');
  if (
    (comma && !/^[^,]+, (?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(name)) ||
    ((name !== raw || comma) &&
      (!/^[\p{L} .’'"“”,-]+$/u.test(name) ||
        /\b(?:deceased|acting|retired|temporary|assistant|elect|former|deputy|vice|also|and|or|appointed|alternate|representative)\b/iu.test(
          name,
        ))) ||
    /\b(?:vacan\w*|no|officer|board|position|not|seat|unoccupied|unassigned|unavailable|interim|unopposed|will|director|chair\w*|appointment|to be|member|pending|resigned|office|expired|unknown|none|open|unfilled|applicable|secretary|president|treasurer|district|candidate|tbd|assistant)\b/iu.test(
      name,
    )
  )
    return null;
  const p = holderName(name);
  if (!p?.first || !p.last || p.full !== name || (comma && !p.suffix)) return null;
  const key = nameKey(p.first, p.last);
  return key ? { ...p, key } : null;
}

/** Shared 60-day turnover hold after a Colorado special district regular election. */
export const CO_NOTICE_HOLD_DAYS = 60;

export type NoticeSeatHold =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

/**
 * Resolves the notice's filing date, upcoming regular election date, and the following biennial
 * regular election date (two years later, e.g. 2027-05-04 -> 2029-05-08), or null when invalid.
 *
 * Also recognizes a January typed-old-year slip (e.g. clerk signs in January 2026 and types
 * `01/14/2025` while correctly naming the next regular election `05/04/2027`): returns the
 * valid election dates with `datedUnsure: true` so the board names are kept without trusting
 * the printed signing year.
 */
export function noticeElectionDates(n: NoticeEvidence): {
  readonly written: string;
  readonly election: string;
  readonly followingElection: string;
  readonly datedUnsure: boolean;
} | null {
  const written = dateOf(n.dated);
  const election = dateOf(n.election);
  if (!written || !election) return null;
  const electionYear = Number(election.slice(0, 4));
  if (electionYear % 2 !== 1 || regularSpecialDistrictElection(electionYear) !== election) {
    return null;
  }
  const followingElection = regularSpecialDistrictElection(electionYear + 2);
  if (nextRegular(written) === election) {
    return { written, election, followingElection, datedUnsure: n.datedUnsure === true };
  }
  if (written.slice(5, 7) === '01') {
    const writtenPlusOne = `${String(Number(written.slice(0, 4)) + 1)}${written.slice(4)}`;
    if (nextRegular(writtenPlusOne) === election) {
      return { written, election, followingElection, datedUnsure: true };
    }
  }
  return null;
}

/**
 * Exact statutory regular-election term end for one board member on a Colorado SDA notice:
 * seats marked up on the next ballot end on `election` (e.g. 2027-05-04), seats marked not up
 * run to the following regular election (e.g. 2029-05-08), and unmarked seats stay null.
 */
export function noticeSeatTermEnd(
  n: NoticeEvidence,
  member: NoticeEvidence['members'][number],
): string | null {
  const dates = noticeElectionDates(n);
  if (!dates) return null;
  if (member.up === true) return dates.election;
  if (member.up === false) return dates.followingElection;
  return null;
}

/**
 * Evaluates whether a single Colorado SDA board seat is current, within the 60-day turnover hold
 * following its regular election, or expired on `day`. Seats marked `No` (not up on the stated
 * election ballot) remain current until the following regular election (e.g. 2029-05-08).
 */
export function noticeSeatHold(
  n: NoticeEvidence,
  member: NoticeEvidence['members'][number],
  day: string,
  holdDays: number = CO_NOTICE_HOLD_DAYS,
): NoticeSeatHold {
  const dates = noticeElectionDates(n);
  if (!dates || dates.written > day) return { status: 'expired' };
  if (member.up === false) {
    return day <= dates.followingElection ? { status: 'current' } : { status: 'expired' };
  }
  if (day <= dates.election) return { status: 'current' };
  const elapsed =
    (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${dates.election}T00:00:00.000Z`)) /
    86_400_000;
  return elapsed <= holdDays
    ? { status: 'held', termEndedOn: dates.election }
    : { status: 'expired' };
}

export function isCurrentNotice(n: NoticeEvidence, link: NoticeLink, county: string, day: string) {
  const dates = noticeElectionDates(n);
  if (!dates || dates.written > day) return false;
  // A January typed-old-year slip only applies to a current/upcoming election cycle (or its
  // 60-day turnover hold); notices pointing to a past election cycle (e.g. May 2023 or May 2025)
  // are truly old and must not be accepted via the year-slip rule.
  if (dates.datedUnsure && nextRegular(dates.written) !== dates.election && day > dates.election) {
    const elapsed =
      (Date.parse(`${day}T00:00:00.000Z`) - Date.parse(`${dates.election}T00:00:00.000Z`)) /
      86_400_000;
    if (elapsed > CO_NOTICE_HOLD_DAYS) return false;
  }
  if (!n.members.some((member) => noticeSeatHold(n, member, day).status !== 'expired')) {
    return false;
  }
  const named = n.county
    .replace(/\bCity and County of /giu, '')
    .split(/\s*(?:,|&|\/|\band\b)\s*/iu)
    .map((c) =>
      c
        .replace(/^(?:Counties|County) of\s+/giu, '')
        .replace(/ (Counties|County)$/giu, '')
        .trim()
        .toLowerCase(),
    );
  return noticeName(n.district) === noticeName(link.name) && named.includes(county.toLowerCase());
}

const TRAILING_EMPTY_SEAT_RE = /^(?:n\/?a|not applicable|none|-+)?$/iu;

export type NoticeResult =
  | { kind: 'ok'; data: NoticeEvidence }
  | { kind: 'layout' | 'scope' | 'board' | 'dates' | 'identity' };
export function parseCoNotice(
  html: string,
  link: NoticeLink,
  county: string,
  day: string,
): NoticeResult {
  const $ = load(html);
  const title = $('h1.SDACO-Notice_title');
  if (title.length !== 1) return { kind: 'layout' };
  const district = words(title.text());
  if (noticeName(district) !== noticeName(link.name)) return { kind: 'scope' };
  const card = (name: string) =>
    $('.SDACO-Notice_card').filter((_, e) => words($(e).children('h2').text()) === name);
  const value = (section: ReturnType<typeof card>, label: string) => {
    const matches = section
      .find('.SDACO-Notice_row')
      .filter((_, e) => words($(e).children('.SDACO-Notice_label').text()) === label);
    const cell = matches.children('.SDACO-Notice_value');
    return section.length === 1 && matches.length === 1 && cell.length === 1
      ? words(cell.text())
      : null;
  };
  const location = value(card("District's Physical Location"), 'Counties');
  const dated = value(card('Notice Completed By'), 'Dated');
  const election = value(card('Date of Next Regular Election'), 'Date');
  if (!location || !dated || !election) return { kind: 'layout' };
  const roster = card('Names of District Board Members');
  const seats = roster.find('.SDACO-Notice_seat');
  const seatCount = seats.length;
  if (
    roster.length !== 1 ||
    (seatCount !== 1 && (seatCount < 5 || seatCount > 20)) ||
    seatCount !== $('.SDACO-Notice_seat').length
  )
    return { kind: 'board' };

  const parsedSeats: { readonly name: string; readonly choice: string | null }[] = [];
  for (const [i, seat] of seats.toArray().entries()) {
    const heading = words($(seat).children('h3').text());
    const name = value($(seat), 'Name');
    const choice = value($(seat), 'Election');
    if (
      name === null ||
      heading !== (i === 0 ? 'Board President' : 'Board Member ' + String(i + 1))
    )
      return { kind: 'board' };
    parsedSeats.push({ name, choice });
  }

  // Determine the form's board size: 1-seat, 5-seat, or 7-seat.
  // Empty trailing fields are common in the public form. Never truncate a larger board,
  // accept a 6-seat form, infer that a blank is vacant, or publish a numeric seat label.
  let boardSize: 1 | 5 | 7;
  if (seatCount === 1) {
    boardSize = 1;
  } else {
    const hasSeat6 =
      parsedSeats[5] !== undefined && !TRAILING_EMPTY_SEAT_RE.test(parsedSeats[5].name);
    const hasSeat7 =
      parsedSeats[6] !== undefined && !TRAILING_EMPTY_SEAT_RE.test(parsedSeats[6].name);
    if (seatCount >= 7 && (hasSeat6 || hasSeat7)) {
      boardSize = 7;
    } else {
      boardSize = 5;
    }
  }

  const members: NoticeEvidence['members'] = [];
  const seenKeys = new Set<string>();
  let vacancies = 0;
  let vacanciesUpNext = 0;
  let skippedSeats = 0;
  for (const [i, seat] of parsedSeats.entries()) {
    if (i >= boardSize) {
      if (!TRAILING_EMPTY_SEAT_RE.test(seat.name)) return { kind: 'board' };
      continue;
    }
    // Literal template placeholders ("Name, Position") are blank inputs, not holders or vacancies.
    if (isCoNoticeTemplatePlaceholder(seat.name)) {
      skippedSeats++;
      continue;
    }
    if (CO_VACANT_RE.test(seat.name)) {
      vacancies++;
      if (seat.choice === elected) vacanciesUpNext++;
      continue;
    }
    // Read seat by seat: refuse an unreadable seat or duplicate person without
    // discarding the remaining valid seats on the board.
    const person = personOf(seat.name);
    if (!person || seenKeys.has(person.key)) {
      skippedSeats++;
      continue;
    }
    seenKeys.add(person.key);
    members.push({
      name: seat.name,
      up: seat.choice === elected ? true : seat.choice === continuing ? false : null,
    });
  }
  if (members.length === 0) return { kind: 'identity' };
  const signedOn = dateOf(dated);
  const electionDay = dateOf(election);
  const isJanuaryOldYearSlip =
    signedOn !== null &&
    electionDay !== null &&
    nextRegular(signedOn) !== electionDay &&
    signedOn.slice(5, 7) === '01' &&
    nextRegular(`${String(Number(signedOn.slice(0, 4)) + 1)}${signedOn.slice(4)}`) === electionDay;
  const meeting = extractCoNoticeMeeting($);
  const row = NoticeEvidence.safeParse({
    district,
    county: location,
    dated,
    ...(signedOn && !isJanuaryOldYearSlip ? { signedOn } : {}),
    ...(isJanuaryOldYearSlip ? { datedUnsure: true } : {}),
    election,
    ...(boardSize !== 5 ? { boardSize } : {}),
    members,
    vacancies,
    ...(vacanciesUpNext > 0 ? { vacanciesUpNext } : {}),
    ...(skippedSeats > 0 ? { skippedSeats } : {}),
    ...(meeting ? { meetingSchedule: meeting.schedule, meetingTimes: [...meeting.classes] } : {}),
  });
  if (!row.success) return { kind: 'identity' };
  if (!isCurrentNotice(row.data, link, county, day)) return { kind: 'dates' };
  return { kind: 'ok', data: row.data };
}

export function noticeQuote(n: NoticeEvidence, member: NoticeEvidence['members'][number]) {
  return [
    n.district,
    n.county,
    n.election,
    member.name,
    ...(member.up === null ? [] : [member.up ? elected : continuing]),
    n.dated,
  ].join(' … ');
}

export type CoDisclosureBoardEntry = {
  readonly kind: 'member' | 'vacancy';
  readonly name: string | null;
  readonly printedTermEndYear: number | null;
  readonly hasNextBallotMarker: boolean;
  /**
   * True when an explicit vacancy (or appointed fill) carries a later regular-election year
   * (e.g. 2029) together with an asterisk/next-ballot marker requiring an earlier unexpired-term
   * ballot check (e.g. May 2027).
   */
  readonly needsEarlyUnexpiredBallotCheck: boolean;
};

/**
 * Repairs split 4-digit election years on a single PDF baseline (e.g. `202 9` -> `2029`)
 * and parses C.R.S. § 32-1-809 disclosure board lines with leading or trailing `*` ballot
 * markers while rejecting literal template placeholders such as `Name, Position`.
 */
export function parseCoDisclosureBoardLines(
  lines: readonly string[],
  nextRegularElectionYear: number,
): readonly CoDisclosureBoardEntry[] {
  const out: CoDisclosureBoardEntry[] = [];
  for (const rawLine of lines) {
    // Rejoin baseline-split four-digit years like "May 202 9" -> "May 2029".
    const normalized = words(rawLine).replace(/\b(20\d)\s+(\d)\b/gu, '$1$2');
    if (normalized === '') continue;

    const hasLeadingStar = /^\*/u.test(normalized);
    const hasTrailingStar =
      /\*(?:\s*\([^)]*\))?$/u.test(normalized) || /\s\*(?:\s|$)/u.test(normalized);
    const hasNextBallotMarker = hasLeadingStar || hasTrailingStar;

    const yearMatch = /\b(20\d{2})\b/u.exec(normalized);
    const printedTermEndYear = yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null;

    // Strip leading/trailing ballot stars and trailing term-expiration clauses to isolate the cell label.
    const stripped = words(
      normalized
        .replace(/^\*+\s*/u, '')
        .replace(/\s*\*+$/u, '')
        .replace(
          /(?:[-–—|:]\s*)?(?:term(?:\s+(?:expires?|ending|ends?))?\s*:?\s*)?(?:may\s+)?20\d{2}\b.*$/iu,
          '',
        )
        .replace(/\*+/gu, '')
        .replace(/[-–—|:,]+$/u, ''),
    );

    if (stripped === '' || isCoNoticeTemplatePlaceholder(stripped)) continue;

    if (CO_VACANT_RE.test(stripped)) {
      out.push({
        kind: 'vacancy',
        name: null,
        printedTermEndYear,
        hasNextBallotMarker,
        needsEarlyUnexpiredBallotCheck:
          hasNextBallotMarker &&
          printedTermEndYear !== null &&
          printedTermEndYear > nextRegularElectionYear,
      });
      continue;
    }

    const person = personOf(stripped);
    if (person === null) continue;

    out.push({
      kind: 'member',
      name: person.full,
      printedTermEndYear,
      hasNextBallotMarker,
      needsEarlyUnexpiredBallotCheck:
        hasNextBallotMarker &&
        printedTermEndYear !== null &&
        printedTermEndYear > nextRegularElectionYear,
    });
  }
  return out;
}

/** Contact-free citation quote for explicit printed vacant seats on a Colorado transparency notice. */
export function noticeVacancyQuote(n: NoticeEvidence) {
  const chairLabel =
    n.vacancies === 1 ? '1 vacant seat printed' : `${String(n.vacancies)} vacant seats printed`;
  return [n.district, n.county, n.election, chairLabel, n.dated].join(' … ');
}

// No raw cache, backup, local retry queue or contact fields. A challenge,
// host stop or transport failure ends this pass. The next pass resumes.
export async function readCoPage(ctx: RunContext, notice?: string) {
  const url = notice === undefined ? CO_NOTICE_INDEX : noticeUrl(notice);
  const chunks: Uint8Array[] = [];
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'CO',
      class: 'crawl',
      transientStream: true,
      maxBytes: notice === undefined ? 2_000_000 : 350_000,
      followRedirect: () => false,
    },
    async (body, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind === 'error' && r.status === 404) return { kind: 'missing' } as const;
  if (r.kind !== 'streamed' || r.status !== 200 || r.finalUrl !== url || r.aborted)
    return { kind: 'stop' } as const;
  return { kind: 'ok', html: Buffer.concat(chunks).toString('utf8') } as const;
}
