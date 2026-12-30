// Plain-line governing-body block extractor, freshness proof evaluator, county-proof held-address
// gate, board-size inference, and server-level refusal/pacing guards for held town, council, and
// special-district websites. Pure, in-memory only; strips all contact PII before returning rows.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { holderName, words } from '../../../sources/state-local-rosters/types.ts';
import type { HolderName } from '../../../sources/state-local-rosters/types.ts';
import { hasStreetOrHomeAddress } from './page-router.ts';
import { seatLabelOf } from './members.ts';
import { termFromText } from './terms.ts';

export type HeldBlockLayout =
  | 'one_line'
  | 'two_line'
  | 'label_value'
  | 'heading_bio'
  | 'name_term'
  | 'table'
  | 'district_then_name'
  | 'under_heading'
  | 'sentence'
  | 'name_duty';

export type HeldBlockMember = {
  readonly name: HolderName;
  readonly role: string | null;
  readonly seat: string | null;
  readonly duty: string | null;
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly layout: HeldBlockLayout;
  readonly heading: string;
  readonly quote: string;
};

export type HeldBlockExtractOptions = {
  /** Expected governing-body seat count. When set, extraction accepts only an exact count match. */
  readonly expectedSeats?: number | null;
  /** Optional mayor seat included alongside council seats when the page prints Mayor & Council. */
  readonly allowMayorPlusCouncil?: boolean;
  /** Minimum members required when `expectedSeats` is unknown (default 3). */
  readonly minSeatsWhenUnknown?: number;
  /** Maximum members allowed when `expectedSeats` is unknown (default 15). */
  readonly maxSeatsWhenUnknown?: number;
};

export type HeldBlockExtractResult = {
  readonly status: 'ok' | 'size_mismatch' | 'empty';
  readonly heading: string | null;
  readonly members: readonly HeldBlockMember[];
  readonly layouts: readonly HeldBlockLayout[];
  readonly stoppedAtHeading: string | null;
};

export type BoardFreshnessVerdict =
  | {
      readonly status: 'proved_current';
      readonly proof: 'printed_term' | 'page_date' | 'minutes';
      readonly date: string;
    }
  | {
      readonly status: 'hold_expired';
      readonly proof: 'printed_term' | 'page_date';
      readonly date: string;
    }
  | { readonly status: 'unproved'; readonly proof: 'none'; readonly date: null };

export type BoardFreshnessInput = {
  readonly today: string;
  /** Most recent regular election or term-handover date (`YYYY-MM-DD`), when known. */
  readonly lastChangeDate?: string | null;
  /** Extracted members with optional parsed `termStart` / `termEnd`. */
  readonly members: readonly Pick<HeldBlockMember, 'name' | 'termStart' | 'termEnd'>[];
  /** Raw page HTML or visible text used to detect page modification dates. */
  readonly pageHtmlOrText: string;
  /** Optional newest minutes document date (`YYYY-MM-DD`) and surnames found in its roll call. */
  readonly newestMinutes?: {
    readonly date: string;
    readonly text: string;
  } | null;
};

const GOVERNING_HEADING_RE =
  /\b(?:board\s+of\s+(?:(?:county|city|town|village|township|borough|fire|water|school|district)\s+)?(?:supervisors|commissioners|trustees|directors|education|alder(?:m[ae]n|wom[ae]n|persons?)|select(?:m[ae]n|wom[ae]n|persons?))|(?:city|town|village|borough|township|county|common|municipal|governing)\s+(?:council|board|commission(?:ers)?|trustees|supervisors)|township\s+committee|school\s+(?:board|committee)|select\s?board|mayor\s*(?:and|&|\/)\s*(?:council|board|trustees|alder(?:m[ae]n|persons?))|(?:elected|town|city|village|township|borough|local)\s+officials|council\s+members|board\s+members|fire\s+commissioners)\b/iu;

const STOP_BODY_HEADING_RE =
  /\b(?:planning(?:\s+(?:board|commission))?|zoning(?:\s+(?:board|hearing|appeals))?|board\s+of\s+(?:appeals|adjustment|review)|parks?\s*(?:and|&)?\s*recreation|recreation\s+(?:board|commission)|library\s+board|historic(?:al)?\s+(?:preservation|commission)|advisory\s+(?:board|committee)|ethics\s+(?:board|commission)|housing\s+authority|sewer\s+authority|water\s+authority|municipal\s+authority|auditors?|board\s+of\s+auditors|tax\s+collector|elected\s+auditors|department\s+heads?|administrative\s+staff|office\s+staff|township\s+staff|city\s+staff|village\s+staff|employees|staff\s+directory|police\s+department|fire\s+department|public\s+works|appointed\s+(?:officials|boards?|positions?)|former\s+(?:members?|officials?)|past\s+(?:members?|officials?))\b/iu;

const ROLE_WORD_RE =
  /\b(?:mayor(?:\s+pro[- ]?tem(?:pore)?)?|(?:vice|deputy)\s+mayor|council\s*(?:member|man|woman|person|lor|or)|alder(?:man|woman|person)|supervisor|commissioner|trustee|select(?:man|woman|person)|board\s+member|director|chair(?:man|woman|person)?|vice\s+chair(?:man|woman|person)?|president|vice\s+president|member|secretary|treasurer)\b/iu;

const STAFF_ONLY_ROLE_RE =
  /\b(?:clerk(?:\s*[-/]\s*treasurer)?|secretary\s+to|recording\s+secretary|board\s+secretary|manager|administrator|solicitor|attorney|engineer|zoning\s+officer|code\s+enforcement|building\s+inspector|roadmaster|road\s+foreman|superintendent|chief|police|fire\s+chief|tax\s+collector|auditor|constable|assessor|librarian|accountant|bookkeeper|consultant|assistant|receptionist|planner|treasurer\s+only|staff)\b/iu;

const SEAT_LINE_RE =
  /^(?:(?:council|commissioner|supervisor|trustee|director|election|aldermanic|school|board)\s+)?(?:district|dist\.?|ward|wd\.?|seat|position|pos\.?|place|zone|division|area|precinct|sub-?district)\s*(?:#?\d+[a-z]?|[a-g]|at[- ]large)\b|^at[- ]large$/iu;

const DUTY_PHRASE_RE =
  /\b(?:roads?|bridges?|highways?|streets?|water|sewer|sanitation|parks?|recreation|finance|budget|police|fire|safety|public\s+works|buildings?|grounds?|cemetery|personnel|utilities|lighting|zoning|liaison|operations|equipment|maintenance|administration)\b/iu;

const EMAIL_OR_PHONE_RE =
  /(?:[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4})/iu;

const NON_PERSON_LINE_RE =
  /\b(?:vacant|vacancy|tbd|to\s+be\s+determined|none|open\s+seat|meetings?|agendas?|minutes|office\s+hours|monday|tuesday|wednesday|thursday|friday|saturday|sunday|copyright|all\s+rights\s+reserved|click\s+here|read\s+more|view\s+all|contact\s+us|township\s+building|city\s+hall|village\s+hall|borough\s+hall|p\.?o\.?\s+box)\b/iu;

const PRESENT_TERM_RE = /\b(20\d{2})\s*(?:-|–|—|to)\s*(?:present|current|incumbent)\b/iu;

function sanitizeLine(raw: string): string {
  const cleaned = words(raw).replace(EMAIL_OR_PHONE_RE, '').replace(/\s+/gu, ' ').trim();
  if (cleaned === '' || hasStreetOrHomeAddress(cleaned) || looksPersonal(cleaned)) {
    return '';
  }
  return cleaned;
}

function parseStrictPersonName(raw: string): HolderName | null {
  const cleaned = words(raw)
    .replace(/^(?:hon(?:orable)?\.?|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu, '')
    .replace(/^[•▪▸►*-]+\s*/u, '')
    .replace(/\s*\([^)]*\)\s*$/u, '')
    .trim();
  if (cleaned === '' || cleaned.length > 60 || /\d/u.test(cleaned)) return null;
  if (
    NON_PERSON_LINE_RE.test(cleaned) ||
    ROLE_WORD_RE.test(cleaned) ||
    STAFF_ONLY_ROLE_RE.test(cleaned)
  ) {
    return null;
  }
  const tokens = cleaned.split(/\s+/u);
  if (tokens.length < 2 || tokens.length > 4) return null;
  // Require capitalized first and last tokens and reject trailing single-letter truncation.
  const first = tokens[0] ?? '';
  const last = tokens[tokens.length - 1] ?? '';
  if (!/^[A-Z][a-zA-Z.'’-]+$/u.test(first) || !/^[A-Z][a-zA-Z'’-]{1,}$/u.test(last)) {
    return null;
  }
  const parsed = holderName(cleaned);
  if (parsed === null || parsed.first === null || parsed.last === null) return null;
  if (parsed.last.length < 2) return null;
  return parsed;
}

function parseTermBounds(text: string): {
  readonly termStart: string | null;
  readonly termEnd: string | null;
} {
  const parsed = termFromText(text);
  if (parsed !== null) {
    return { termStart: parsed.start, termEnd: parsed.end };
  }
  const presentMatch = PRESENT_TERM_RE.exec(text);
  if (presentMatch?.[1] !== undefined) {
    return { termStart: presentMatch[1], termEnd: null };
  }
  return { termStart: null, termEnd: null };
}

function isStaffOnlyRole(roleText: string): boolean {
  if (!STAFF_ONLY_ROLE_RE.test(roleText)) return false;
  // Keep combined elected-board roles such as "Supervisor / Roadmaster" or "Trustee / Treasurer".
  if (
    /\b(?:mayor|council\s*(?:member|man|woman|person|lor|or)|alder(?:man|woman|person)|supervisor|commissioner|trustee|select(?:man|woman|person)|board\s+member|director|chair(?:man|woman|person)?|president)\b/iu.test(
      roleText,
    )
  ) {
    return false;
  }
  return true;
}

function isGoverningRoleLine(line: string): boolean {
  if (line.length > 80 || isStaffOnlyRole(line)) return false;
  return ROLE_WORD_RE.test(line) || SEAT_LINE_RE.test(line);
}

type DomLine = {
  readonly text: string;
  readonly isHeading: boolean;
  readonly headingLevel: number;
  readonly cells?: readonly string[];
};

function extractDomLines(html: string): readonly DomLine[] {
  const $ = load(html);
  $(
    'script, style, noscript, nav, footer, aside, [role="navigation"], [aria-hidden="true"]',
  ).remove();
  const out: DomLine[] = [];

  const root = $('main, article, [role="main"], #content, .content, body').first();
  const selector = 'h1, h2, h3, h4, h5, p, li, tr, dt, dd';
  const nodes = root.length > 0 ? root.find(selector) : $(selector);

  nodes.each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const cells = $(el)
        .children('th, td')
        .toArray()
        .map((cell) => sanitizeLine($(cell).text()));
      if (cells.filter(Boolean).length >= 2) {
        out.push({
          text: cells.filter(Boolean).join(' | '),
          isHeading: false,
          headingLevel: 0,
          cells,
        });
      }
      return;
    }
    if ((tag === 'p' || tag === 'li') && $(el).closest('table').length > 0) return;
    if (tag === 'p' && $(el).closest('li').length > 0) return;

    // Split <br>-separated lines cleanly into individual plain lines.
    const rawHtml = $(el).html() ?? '';
    const pieces = rawHtml.includes('<br')
      ? rawHtml
          .split(/<br\s*\/?>/iu)
          .map((frag) => sanitizeLine(load(frag).text()))
          .filter(Boolean)
      : [sanitizeLine($(el).text())].filter(Boolean);

    const isHeading = /^h[1-5]$/u.test(tag);
    const headingLevel = isHeading ? Number(tag.slice(1)) : 0;
    for (const piece of pieces) {
      out.push({ text: piece, isHeading, headingLevel });
    }
  });

  return out;
}

function trySentenceMembers(line: string, heading: string): readonly HeldBlockMember[] {
  const m =
    /\b(?:board|council|commission|supervisors|trustees|members?)\s+(?:consists?\s+of|includes?|are|is\s+composed\s+of|currently\s+includes?)\s+([^.]+)\.?$/iu.exec(
      line,
    );
  const body = m?.[1];
  if (body === undefined) return [];
  const rawNames = body
    .split(/\s*,\s*|\s+and\s+/iu)
    .map((part) => part.replace(/^and\s+/iu, '').trim())
    .filter(Boolean);
  const members: HeldBlockMember[] = [];
  for (const part of rawNames) {
    const parsed = parseStrictPersonName(part);
    if (parsed === null) return [];
    members.push({
      name: parsed,
      role: 'Member',
      seat: null,
      duty: null,
      termStart: null,
      termEnd: null,
      layout: 'sentence',
      heading,
      quote: `${parsed.full} (${heading})`,
    });
  }
  return members.length >= 2 ? members : [];
}

function tryTableRow(cells: readonly string[], heading: string): HeldBlockMember | null {
  let person: HolderName | null = null;
  let role: string | null = null;
  let seat: string | null = null;
  let duty: string | null = null;
  let termStart: string | null = null;
  let termEnd: string | null = null;

  for (const cell of cells) {
    if (cell === '') continue;
    const term = parseTermBounds(cell);
    if (term.termStart !== null || term.termEnd !== null) {
      termStart = termStart ?? term.termStart;
      termEnd = termEnd ?? term.termEnd;
    }
    const maybeSeat = seatLabelOf(cell);
    if (maybeSeat !== null) seat = seat ?? maybeSeat;

    if (person === null) {
      const parsed = parseStrictPersonName(cell);
      if (parsed !== null) {
        person = parsed;
        continue;
      }
    }
    if (isStaffOnlyRole(cell)) return null;
    if (ROLE_WORD_RE.test(cell)) {
      role = role === null ? cell : `${role}, ${cell}`;
    } else if (DUTY_PHRASE_RE.test(cell) && cell.length <= 60) {
      duty = duty === null ? cell : `${duty}, ${cell}`;
    }
  }

  if (person === null) return null;
  if (
    role === null &&
    seat === null &&
    termStart === null &&
    termEnd === null &&
    !GOVERNING_HEADING_RE.test(heading)
  ) {
    return null;
  }
  return {
    name: person,
    role,
    seat,
    duty,
    termStart,
    termEnd,
    layout: 'table',
    heading,
    quote: words(
      [person.full, role, seat, termEnd ? `Term ends ${termEnd}` : null]
        .filter(Boolean)
        .join(' | '),
    ),
  };
}

function trySingleLineMember(line: string, heading: string): HeldBlockMember | null {
  if (line.length > 160) return null;

  // 1. Label: Value (`Chairman: Alice Rivera`, `District 2: Bob Chen`)
  const colonIdx = line.indexOf(':');
  if (colonIdx > 1 && colonIdx < 60) {
    const left = line.slice(0, colonIdx).trim();
    const right = line.slice(colonIdx + 1).trim();
    const term = parseTermBounds(right);
    const rightNameCandidate = right
      .replace(/\s*\([^)]*\)\s*$/u, '')
      .replace(/\s*(?:-|–|—|,)\s*(?:term|exp|20\d{2}).*$/iu, '')
      .trim();
    const rightPerson = parseStrictPersonName(rightNameCandidate);
    if (rightPerson !== null && (isGoverningRoleLine(left) || SEAT_LINE_RE.test(left))) {
      if (isStaffOnlyRole(left)) return null;
      return {
        name: rightPerson,
        role: ROLE_WORD_RE.test(left) ? left : null,
        seat: seatLabelOf(left),
        duty: null,
        termStart: term.termStart,
        termEnd: term.termEnd,
        layout: 'label_value',
        heading,
        quote: words(`${left}: ${rightPerson.full}`),
      };
    }
  }

  // 2. Name with inline parenthetical or separated term (`Alice Rivera (Term ends 2028)`)
  const term = parseTermBounds(line);
  const withoutTerm = line
    .replace(/\s*\([^)]*(?:20\d{2}|term|exp|present)[^)]*\)/giu, '')
    .replace(
      /\s*(?:-|–|—|,|\|)\s*(?:term(?:\s+ends?|\s+expires?)?|expires?|20\d{2}\s*(?:-|–|—|to)\s*(?:20\d{2}|present)).*$/iu,
      '',
    )
    .trim();

  if (term.termStart !== null || term.termEnd !== null) {
    const barePerson = parseStrictPersonName(withoutTerm);
    if (barePerson !== null && GOVERNING_HEADING_RE.test(heading)) {
      return {
        name: barePerson,
        role: null,
        seat: seatLabelOf(line),
        duty: null,
        termStart: term.termStart,
        termEnd: term.termEnd,
        layout: 'name_term',
        heading,
        quote: words(line),
      };
    }
  }

  // 3. Name and post/duty separated by dash, comma, or pipe (`Alice Rivera - Supervisor`, `Bob Chen — Roads and Bridges`)
  const sepMatch = /^([^,|–—-]+?)\s*(?:,|[-–—|])\s*(.+)$/u.exec(withoutTerm);
  if (sepMatch?.[1] !== undefined && sepMatch[2] !== undefined) {
    const partA = sepMatch[1].trim();
    const partB = sepMatch[2].trim();
    const personA = parseStrictPersonName(partA);
    const personB = parseStrictPersonName(partB);

    if (personA !== null && !isStaffOnlyRole(partB)) {
      if (ROLE_WORD_RE.test(partB) || SEAT_LINE_RE.test(partB)) {
        return {
          name: personA,
          role: ROLE_WORD_RE.test(partB) ? partB : null,
          seat: seatLabelOf(partB),
          duty: null,
          termStart: term.termStart,
          termEnd: term.termEnd,
          layout: 'one_line',
          heading,
          quote: words(line),
        };
      }
      if (GOVERNING_HEADING_RE.test(heading) && DUTY_PHRASE_RE.test(partB) && partB.length <= 60) {
        return {
          name: personA,
          role: null,
          seat: seatLabelOf(partB),
          duty: partB,
          termStart: term.termStart,
          termEnd: term.termEnd,
          layout: 'name_duty',
          heading,
          quote: words(line),
        };
      }
    }

    if (
      personB !== null &&
      !isStaffOnlyRole(partA) &&
      (ROLE_WORD_RE.test(partA) || SEAT_LINE_RE.test(partA))
    ) {
      return {
        name: personB,
        role: ROLE_WORD_RE.test(partA) ? partA : null,
        seat: seatLabelOf(partA),
        duty: null,
        termStart: term.termStart,
        termEnd: term.termEnd,
        layout: 'one_line',
        heading,
        quote: words(line),
      };
    }
  }

  return null;
}

/**
 * Rule 1: Extracts a governing-body roster block from plain-line HTML layouts:
 * - name and post on one line, on two lines, or as label and value
 * - name as heading followed by a biography paragraph
 * - name and term in one line
 * - multi-column HTML tables
 * - district/seat line followed by name
 * - bare names under a governing-body heading
 * - names listed in one sentence
 * - name and duty/portfolio in one line
 *
 * Stops immediately at the heading of another body or staff section so extra non-board names never
 * leak in, and accepts only when the extracted member count matches `expectedSeats` (when known).
 */
export function extractPlainLineBoardBlock(
  html: string,
  options: HeldBlockExtractOptions = {},
): HeldBlockExtractResult {
  const lines = extractDomLines(html);
  let activeHeading: string | null = null;
  let stoppedAtHeading: string | null = null;
  const members: HeldBlockMember[] = [];
  const seenKeys = new Set<string>();

  const addMember = (member: HeldBlockMember) => {
    const key =
      member.name.first !== null && member.name.last !== null
        ? (nameKey(member.name.first, member.name.last) ?? member.name.full.toLowerCase())
        : member.name.full.toLowerCase();
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    members.push(member);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const item = lines[i];
    if (item === undefined) continue;
    const text = item.text;

    const looksLikeSectionHeader =
      item.isHeading ||
      (text.length <= 65 &&
        !/[.!?]$/.test(text) &&
        (GOVERNING_HEADING_RE.test(text) || STOP_BODY_HEADING_RE.test(text)));

    if (looksLikeSectionHeader) {
      // Name styled as its own heading inside an active governing body (`### Alice Rivera` + bio).
      if (
        activeHeading !== null &&
        item.isHeading &&
        !GOVERNING_HEADING_RE.test(text) &&
        !STOP_BODY_HEADING_RE.test(text)
      ) {
        const headingPerson = parseStrictPersonName(text);
        if (headingPerson !== null) {
          const next = lines[i + 1];
          const nextText = next?.text ?? '';
          const nextTerm = parseTermBounds(nextText);
          const isBio = next !== undefined && !next.isHeading && nextText.length >= 25;
          const isRoleNext = next !== undefined && !next.isHeading && isGoverningRoleLine(nextText);
          addMember({
            name: headingPerson,
            role: isRoleNext ? nextText : null,
            seat: seatLabelOf(nextText),
            duty: null,
            termStart: nextTerm.termStart,
            termEnd: nextTerm.termEnd,
            layout: isBio && !isRoleNext ? 'heading_bio' : 'two_line',
            heading: activeHeading,
            quote: isRoleNext ? words(`${headingPerson.full} | ${nextText}`) : headingPerson.full,
          });
          if (isRoleNext) i += 1;
          continue;
        }
      }

      if (STOP_BODY_HEADING_RE.test(text) && !GOVERNING_HEADING_RE.test(text)) {
        if (members.length > 0) {
          stoppedAtHeading = text;
          break;
        }
        activeHeading = null;
        continue;
      }
      if (GOVERNING_HEADING_RE.test(text)) {
        activeHeading = text;
        continue;
      }
    }

    if (activeHeading === null) continue;

    // Multi-column HTML table row
    if (item.cells !== undefined) {
      const tableMember = tryTableRow(item.cells, activeHeading);
      if (tableMember !== null) addMember(tableMember);
      continue;
    }

    // Sentence list ("The Village Board consists of Alice Rivera, Bob Chen, and Carol Diaz.")
    if (
      text.length > 35 &&
      /\b(?:consists?\s+of|includes?|is\s+composed\s+of|are)\b/iu.test(text)
    ) {
      const sentenceMembers = trySentenceMembers(text, activeHeading);
      if (sentenceMembers.length > 0) {
        for (const m of sentenceMembers) addMember(m);
        continue;
      }
    }

    // Single-line patterns: label:value, name+term, name+role, name+duty
    const single = trySingleLineMember(text, activeHeading);
    if (single !== null) {
      addMember(single);
      continue;
    }

    // District/seat line followed by person name on next line (`District 2` \n `Alice Rivera`)
    if (SEAT_LINE_RE.test(text)) {
      const next = lines[i + 1];
      if (next !== undefined && !next.isHeading) {
        const nextTerm = parseTermBounds(next.text);
        const nameClean = next.text.replace(/\s*\([^)]*\)\s*$/u, '').trim();
        const nextPerson = parseStrictPersonName(nameClean);
        if (nextPerson !== null) {
          addMember({
            name: nextPerson,
            role: null,
            seat: seatLabelOf(text) ?? text,
            duty: null,
            termStart: nextTerm.termStart,
            termEnd: nextTerm.termEnd,
            layout: 'district_then_name',
            heading: activeHeading,
            quote: words(`${text} | ${nextPerson.full}`),
          });
          i += 1;
          continue;
        }
      }
    }

    // Role line followed by person name on next line (`Supervisor` \n `Alice Rivera`)
    if (isGoverningRoleLine(text)) {
      const next = lines[i + 1];
      if (next !== undefined && !next.isHeading) {
        const nextTerm = parseTermBounds(next.text);
        const nameClean = next.text.replace(/\s*\([^)]*\)\s*$/u, '').trim();
        const nextPerson = parseStrictPersonName(nameClean);
        if (nextPerson !== null) {
          addMember({
            name: nextPerson,
            role: ROLE_WORD_RE.test(text) ? text : null,
            seat: seatLabelOf(text),
            duty: null,
            termStart: nextTerm.termStart,
            termEnd: nextTerm.termEnd,
            layout: 'two_line',
            heading: activeHeading,
            quote: words(`${text} | ${nextPerson.full}`),
          });
          i += 1;
          continue;
        }
      }
    }

    // Person name on this line, optionally followed by role/seat/term on next line or bare under heading
    const barePerson = parseStrictPersonName(text);
    if (barePerson !== null) {
      const next = lines[i + 1];
      if (
        next !== undefined &&
        !next.isHeading &&
        (isGoverningRoleLine(next.text) || parseTermBounds(next.text).termEnd !== null)
      ) {
        const nextTerm = parseTermBounds(next.text);
        addMember({
          name: barePerson,
          role: ROLE_WORD_RE.test(next.text) ? next.text : null,
          seat: seatLabelOf(next.text),
          duty: null,
          termStart: nextTerm.termStart,
          termEnd: nextTerm.termEnd,
          layout: 'two_line',
          heading: activeHeading,
          quote: words(`${barePerson.full} | ${next.text}`),
        });
        i += 1;
        continue;
      }
      if (next !== undefined && !next.isHeading && isStaffOnlyRole(next.text)) {
        i += 1;
        continue;
      }
      addMember({
        name: barePerson,
        role: null,
        seat: null,
        duty: null,
        termStart: null,
        termEnd: null,
        layout: 'under_heading',
        heading: activeHeading,
        quote: words(`${barePerson.full} (${activeHeading})`),
      });
    }
  }

  if (members.length === 0) {
    return {
      status: 'empty',
      heading: activeHeading,
      members: [],
      layouts: [],
      stoppedAtHeading,
    };
  }

  const layouts = [...new Set(members.map((m) => m.layout))];
  const expected = options.expectedSeats ?? null;
  if (expected !== null) {
    const exactMatch = members.length === expected;
    const mayorPlusMatch =
      options.allowMayorPlusCouncil === true &&
      members.length === expected + 1 &&
      members.some((m) => /\bmayor\b/iu.test(m.role ?? ''));
    if (!exactMatch && !mayorPlusMatch) {
      return {
        status: 'size_mismatch',
        heading: activeHeading,
        members,
        layouts,
        stoppedAtHeading,
      };
    }
  } else {
    const min = options.minSeatsWhenUnknown ?? 3;
    const max = options.maxSeatsWhenUnknown ?? 15;
    if (members.length < min || members.length > max) {
      return {
        status: 'size_mismatch',
        heading: activeHeading,
        members,
        layouts,
        stoppedAtHeading,
      };
    }
  }

  return {
    status: 'ok',
    heading: activeHeading,
    members,
    layouts,
    stoppedAtHeading,
  };
}

// ---------------------------------------------------------------------------------------------
// Rule 2: Proof of the day (printed terms -> page date -> newest minutes)

const ISO_DATE_RE = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u;
const PAGE_DATE_META_RE =
  /(?:article:modified_time|last-modified|updated_time|dateModified)[^0-9]{0,20}(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))/iu;
const PAGE_UPDATED_TEXT_RE =
  /\b(?:last\s+updated|updated|revised|posted|as\s+of)\s*:?\s*(?:(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))|(\d{1,2})\/(\d{1,2})\/(20\d{2})|(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2}))\b/iu;

const MONTH_INDEX: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

function extractPageDate(htmlOrText: string): string | null {
  const meta = PAGE_DATE_META_RE.exec(htmlOrText);
  if (meta?.[1] !== undefined) return meta[1];
  const updated = PAGE_UPDATED_TEXT_RE.exec(htmlOrText);
  if (updated !== null) {
    if (updated[1] !== undefined) return updated[1];
    if (updated[2] !== undefined && updated[3] !== undefined && updated[4] !== undefined) {
      return `${updated[4]}-${updated[2].padStart(2, '0')}-${updated[3].padStart(2, '0')}`;
    }
    if (updated[5] !== undefined && updated[6] !== undefined && updated[7] !== undefined) {
      const mm = MONTH_INDEX[updated[5].toLowerCase()];
      if (mm !== undefined) return `${updated[7]}-${mm}-${updated[6].padStart(2, '0')}`;
    }
  }
  const timeTag = /<time[^>]*datetime=["'](20\d{2}-\d{2}-\d{2})/iu.exec(htmlOrText);
  if (timeTag?.[1] !== undefined && ISO_DATE_RE.test(timeTag[1])) return timeTag[1];
  return null;
}

function endDateForCompare(termEnd: string): string {
  if (/^\d{4}$/u.test(termEnd)) return `${termEnd}-12-31`;
  if (/^\d{4}-\d{2}$/u.test(termEnd)) return `${termEnd}-28`;
  return termEnd;
}

/**
 * Rule 2: Evaluates whether an extracted board page is proved current:
 * 1. Printed terms: any printed term that has ended before `today` holds the page (`hold_expired`);
 *    running printed terms (ending on/after `today`) prove currency (`printed_term`).
 * 2. Page date: a page modification/updated date on or after `lastChangeDate` proves currency
 *    (`page_date`); one older than `lastChangeDate` holds the page (`hold_expired`).
 * 3. Newest minutes: minutes dated on or after `lastChangeDate` naming at least two extracted
 *    members' surnames prove currency (`minutes`).
 */
export function evaluateBoardFreshness(input: BoardFreshnessInput): BoardFreshnessVerdict {
  const { today, lastChangeDate = null, members, pageHtmlOrText, newestMinutes = null } = input;

  // Priority 1: Printed terms on extracted members.
  const ends = members
    .map((m) => m.termEnd)
    .filter((v): v is string => v !== null && v.trim() !== '');
  if (ends.length > 0) {
    const expired = ends.filter((end) => endDateForCompare(end) < today).sort();
    if (expired.length > 0) {
      return { status: 'hold_expired', proof: 'printed_term', date: expired[0] ?? today };
    }
    const maxEnd = [...ends].sort().at(-1) ?? today;
    return { status: 'proved_current', proof: 'printed_term', date: maxEnd };
  }

  // Priority 1b: "YYYY - Present" start dates on or after the last change year.
  const starts = members
    .map((m) => m.termStart)
    .filter((v): v is string => v !== null && v.trim() !== '');
  if (starts.length > 0 && lastChangeDate !== null) {
    const changeYear = lastChangeDate.slice(0, 4);
    const currentStarts = starts.filter((s) => s.slice(0, 4) >= changeYear).sort();
    if (currentStarts.length > 0) {
      return {
        status: 'proved_current',
        proof: 'printed_term',
        date: currentStarts[currentStarts.length - 1] ?? today,
      };
    }
  }

  // Priority 2: Page modification or updated date.
  const pageDate = extractPageDate(pageHtmlOrText);
  if (pageDate !== null) {
    if (lastChangeDate !== null) {
      if (pageDate >= lastChangeDate) {
        return { status: 'proved_current', proof: 'page_date', date: pageDate };
      }
      return { status: 'hold_expired', proof: 'page_date', date: pageDate };
    }
    // Without a known change date, accept a page dated within the last 365 days.
    const floorYear = String(Number(today.slice(0, 4)) - 1) + today.slice(4);
    if (pageDate >= floorYear) {
      return { status: 'proved_current', proof: 'page_date', date: pageDate };
    }
    return { status: 'hold_expired', proof: 'page_date', date: pageDate };
  }

  // Priority 3: Newest minutes corroboration.
  if (newestMinutes !== null && ISO_DATE_RE.test(newestMinutes.date)) {
    const recentEnough = lastChangeDate === null || newestMinutes.date >= lastChangeDate;
    if (recentEnough) {
      const minutesLower = newestMinutes.text.toLowerCase();
      const surnames = new Set(
        members.map((m) => m.name.last?.toLowerCase() ?? '').filter((last) => last.length >= 3),
      );
      let matched = 0;
      for (const surname of surnames) {
        if (
          new RegExp(`\\b${surname.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}\\b`, 'u').test(
            minutesLower,
          )
        ) {
          matched += 1;
        }
      }
      const needed = Math.min(2, surnames.size);
      if (needed > 0 && matched >= needed) {
        return { status: 'proved_current', proof: 'minutes', date: newestMinutes.date };
      }
    }
  }

  return { status: 'unproved', proof: 'none', date: null };
}

// ---------------------------------------------------------------------------------------------
// Rule 3: Name-only held-address county proof gate

export type HeldAddressCandidate = {
  readonly url: string;
  readonly county: string | null;
  readonly matchedByNameOnly: boolean;
  readonly siteText: string;
};

/**
 * Rule 3: Holds back any held address matched by name only until the unit's county is proved on
 * the live site (for example "Crawford County" or "in Crawford County"). County-verified candidates
 * pass directly.
 */
export function hasHeldAddressCountyProof(candidate: HeldAddressCandidate): boolean {
  if (!candidate.matchedByNameOnly) return true;
  if (candidate.county === null || candidate.county.trim() === '') return false;
  const countyCore = words(candidate.county)
    .replace(/\s+(?:county|parish|borough)$/iu, '')
    .trim();
  if (countyCore.length < 3) return false;
  const escaped = countyCore.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
  return new RegExp(`\\b${escaped}\\s+(?:county|parish|co\\.)\\b`, 'iu').test(candidate.siteText);
}

// ---------------------------------------------------------------------------------------------
// Rule 5: Board size inference from a proved whole list + amusement-park refusal redirect + server pacing

/**
 * Rule 5a: Infers a body's board size from a complete, bounded, freshness-proved plain-line block
 * when the unit has no known board size. Returns null if the block is unproved, expired, or
 * outside `[3, 15]`.
 */
export function inferBoardSizeFromProvedBlock(
  block: HeldBlockExtractResult,
  freshness: BoardFreshnessVerdict,
): number | null {
  if (block.status !== 'ok') return null;
  if (freshness.status !== 'proved_current') return null;
  const count = block.members.length;
  if (count < 3 || count > 15) return null;
  return count;
}

const REFUSAL_REDIRECT_HOST_RE =
  /(?:kennywood|hersheypark|dorney|knoebels|sixflags|cedarpoint|disney|amusement|themepark|casino|gambling|betting|slots|poker|sedoparking|hugedomains|dan\.com|afternic|godaddy\.com\/forsale)/iu;

/**
 * Rule 5b: Detects servers that answer a crawl refusal with an off-domain redirect to an unrelated
 * commercial, amusement-park, gambling, or domain-parking site. Such redirects count as a refusal
 * and must never be stored as the unit's address.
 */
export function isRefusalRedirectUrl(requestedUrl: string, finalUrl: string): boolean {
  try {
    const req = new URL(requestedUrl);
    const fin = new URL(finalUrl);
    const reqHost = req.hostname.toLowerCase().replace(/^www\./u, '');
    const finHost = fin.hostname.toLowerCase().replace(/^www\./u, '');
    if (reqHost === finHost || finHost.endsWith(`.${reqHost}`)) return false;
    return REFUSAL_REDIRECT_HOST_RE.test(finHost) || REFUSAL_REDIRECT_HOST_RE.test(fin.pathname);
  } catch {
    return false;
  }
}

/**
 * Rule 5c: Server-keyed pacing and refusal-stop guard. Multiple municipal hosts often share one
 * underlying server IP (such as the four WordPress servers hosting 98 Pennsylvania townships).
 * Tracking refusals by server key stops the server for the run after two refusals.
 */
export class ServerPacingGuard {
  private readonly refusalsByServer = new Map<string, number>();
  private readonly maxRefusals: number;

  constructor(maxRefusals = 2) {
    this.maxRefusals = maxRefusals;
  }

  /** Records a refusal (including an off-domain refusal redirect) against `serverKey`. */
  recordRefusal(serverKey: string): number {
    const key = serverKey.trim().toLowerCase();
    const next = (this.refusalsByServer.get(key) ?? 0) + 1;
    this.refusalsByServer.set(key, next);
    return next;
  }

  /** True once `serverKey` has reached `maxRefusals` and must stop for the night. */
  isStopped(serverKey: string): boolean {
    return (this.refusalsByServer.get(serverKey.trim().toLowerCase()) ?? 0) >= this.maxRefusals;
  }

  refusalCount(serverKey: string): number {
    return this.refusalsByServer.get(serverKey.trim().toLowerCase()) ?? 0;
  }
}
