// Colorado special district management-firm annual C.R.S. 32-1-809 disclosure notices reader
// (`co-management-notices`).
//
// Reads annual disclosure notice PDFs published via WordPress media feeds on district websites
// administered by Colorado special-district management and legal counsel firms. Each disclosure
// prints a five-to-seven-line board roster (name, optional role, term year, and `*` for seats up
// on the next regular election ballot).
//
// Strict acceptance rules:
// - Take the district name from the PDF heading, never from the filename.
// - Require the next regular election date printed on the notice to be exactly `2027-05-04`
//   (`May 4, 2027` / `4 May 2027`); reject stale notices printing older election dates.
// - Join two-line section or table column headings before counting seats, and allow boards of 5
//   to 7 members (filled seats + vacant/blank lines in 5..7).
// - Strictly reject blank form placeholder lines (`Name, Position`, `Vacant`, `TBD`, etc.) so no
//   placeholder text ever becomes a person.
// - Use the media feed publication date (`YYYY-MM-DD`) as `filedOn` / `asOf` when the PDF prints
//   no explicit completion date, and retain the last valid board without a 10-day expiration drop.
import { createHash } from 'node:crypto';
import { looksPersonal, nameKey, type Suffix } from '@citizenrun/shared';
import { getDocumentProxy } from 'unpdf';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { noticeName, personOf } from './co-notices.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  readFailure,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['co-management-notices'] as const;

export const CO_MANAGEMENT_REQUIRED_NEXT_ELECTION = '2027-05-04';
export const CO_MANAGEMENT_FOLLOWING_ELECTION = '2029-05-08';

/** Open WordPress media-feed hosts publishing annual C.R.S. 32-1-809 district disclosure PDFs. */
export const CO_MANAGEMENT_FIRM_HOSTS: readonly string[] = Object.freeze([
  'transportmetrodistrict.com',
  'resortareadevelopmentmd.com',
  'gatewaytofrederickmetrodistrict.org',
  'mountainareamd.com',
  'senacsouthmetrodistrict.com',
  'easternhillsmetrodist.org',
  'trailsatcrowfootmetrodistrict.com',
  'promontorymetrodistricts.com',
  'santafeparkmetro.com',
  'bennettranchmetrodistrict.com',
  'bigskymetrodistrict.com',
  'coalcreekmetrodistrict.org',
  'eaglesnestmetro.org',
  'highlandsmetrodistrict1.com',
  'walnutpeacemakermd.com',
  'wheatlymetropolitandistrict.com',
  'buffalohighlandsmetrodistricts.org',
  'denmoremetrodistricts.org',
  'e-470commercialmetrodistrict.com',
  'wsdistricts.co',
]);

export const CO_MANAGEMENT_NOTICES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CO',
  name: 'Colorado Special District Management Firm C.R.S. 32-1-809 Transparency Notices',
  publisher: 'Colorado Special Districts (via District Management Websites)',
  url: 'https://resortareadevelopmentmd.com/wp-json/wp/v2/media?search=Disclosure&per_page=100&_fields=date,source_url',
  hosts: CO_MANAGEMENT_FIRM_HOSTS,
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://resortareadevelopmentmd.com/',
    sentence:
      'Public statutory C.R.S. 32-1-809 special district annual transparency notices published on official district websites with no restriction on reading public board rosters.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'bodySize', 'asOf'],
  notes:
    'Reads five-line C.R.S. 32-1-809 annual disclosure notice PDFs from open district WordPress media feeds, requiring next regular election date 2027-05-04, rejecting form placeholder blanks, and dropping all contact details.',
};

export type WpMediaFeedItem = {
  readonly date: string;
  readonly source_url: string;
};

const WpMediaFeedSchema = z.array(
  z.object({
    date: z.string(),
    source_url: z.string(),
  }),
);

export type CoManagementSeatLine =
  | {
      readonly kind: 'member';
      readonly rawLine: string;
      readonly name: string;
      readonly first: string;
      readonly last: string;
      readonly middle: string | null;
      readonly suffix: Suffix | null;
      readonly role: string | null;
      readonly termYear: number | null;
      readonly termEnd: string | null;
      readonly upOnNextBallot: boolean;
    }
  | {
      readonly kind: 'empty';
      readonly rawLine: string;
      readonly reason: 'blank_placeholder' | 'vacant';
      readonly upOnNextBallot: boolean;
    };

export type CoManagementNoticeParseResult =
  | {
      readonly ok: true;
      readonly districtName: string;
      readonly normalizedDistrict: string;
      readonly nextElectionDate: string;
      readonly filedOn: string;
      readonly sourceUrl: string;
      readonly lines: readonly CoManagementSeatLine[];
      readonly members: readonly Extract<CoManagementSeatLine, { kind: 'member' }>[];
      readonly emptySeats: number;
    }
  | {
      readonly ok: false;
      readonly reason:
        | 'missing_district_heading'
        | 'missing_election_date'
        | 'stale_election_date'
        | 'invalid_seat_count'
        | 'no_valid_members'
        | 'duplicate_member';
      readonly detail: string;
    };

/** Builds the WordPress media-feed query URL for a district host's C.R.S. 32-1-809 disclosure PDFs. */
export function coManagementMediaFeedUrl(host: string): string {
  const clean = host
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//u, '')
    .replace(/\/.*$/u, '');
  return `https://${clean}/wp-json/wp/v2/media?search=Disclosure&per_page=100&_fields=date,source_url`;
}

/** Filters WordPress media feed items to C.R.S. 32-1-809 / Disclosure PDFs with valid ISO feed dates. */
export function filterCoManagementNoticeMedia(
  items: readonly WpMediaFeedItem[],
): readonly { readonly filedOn: string; readonly url: string }[] {
  const out: { filedOn: string; url: string }[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const url = item.source_url.trim();
    if (!/^https:\/\/.+\.pdf(?:\?.*)?$/iu.test(url)) continue;
    if (!/(?:32-1-809|disclosure|transparency[-_ ]?notice)/iu.test(url)) continue;
    const filedOn = /^\d{4}-\d{2}-\d{2}/u.exec(item.date.trim())?.[0];
    if (filedOn === undefined) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({ filedOn, url });
  }
  return out.sort((a, b) => b.filedOn.localeCompare(a.filedOn) || a.url.localeCompare(b.url));
}

const BLANK_FORM_PLACEHOLDER_RE =
  /^(?:\*?\s*)?(?:name(?:\s*[,/–—-]\s*(?:position|title|office|role|term))?|position|title|insert\s+name|\[?\s*name\s*\]?|\[?\s*director\s*(?:name)?\s*\]?|board\s+member\s*\d*|director\s*\d*|seat\s*\d*|_+|-+|n\/?a|not\s+applicable|none|tbd|to\s+be\s+(?:determined|appointed|filled)|candidate\s+no\s+longer\s+eligible)(?:\s*\*|\s*\(?\s*(?:may\s+)?20\d{2}\s*\)?)*$/iu;

const VACANT_LINE_RE =
  /^(?:\*?\s*)?(?:vacan(?:t|cy)(?:\s+(?:seat|position|office|director))?|open(?:\s+(?:seat|position))?|unfilled(?:\s+(?:seat|position))?|no\s+(?:candidate|officer|director))(?:\s*[,/–—-]\s*(?:position|title|director|member|may\s+20\d{2}|20\d{2}|\*))*$/iu;

/**
 * Strictly identifies blank C.R.S. 32-1-809 form placeholder lines (such as `"Name, Position"`)
 * and explicit vacancy lines so no placeholder text can ever become a person.
 */
export function classifyCoManagementEmptyLine(
  rawLine: string,
): 'blank_placeholder' | 'vacant' | null {
  const cleaned = words(rawLine)
    .replace(/^\d+\s*[.)]\s*/u, '')
    .replace(/^\*\s*/u, '')
    .replace(/\s*\*$/u, '')
    .replace(
      /\s*(?:[,–—-]\s*)?(?:term\s+(?:expires?|ending|end)\s*:?\s*)?(?:may\s+)?20\d{2}\s*\*?$/iu,
      '',
    )
    .trim();
  if (cleaned === '') return 'blank_placeholder';
  if (VACANT_LINE_RE.test(cleaned)) return 'vacant';
  if (BLANK_FORM_PLACEHOLDER_RE.test(cleaned)) return 'blank_placeholder';
  if (/\bname\s*[,/–—-]\s*position\b/iu.test(cleaned)) return 'blank_placeholder';
  if (/\bcandidate\s+no\s+longer\s+eligible\b/iu.test(cleaned)) return 'blank_placeholder';
  return null;
}

const MONTH_MAP: Readonly<Record<string, string>> = Object.freeze({
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
});

/** Extracts the stated "Next Regular Election" ISO date (`YYYY-MM-DD`) from notice text. */
export function extractCoManagementNextElectionDate(text: string): string | null {
  const patterns: readonly RegExp[] = [
    /(?:date\s+of\s+(?:the\s+)?next\s+regular\s+(?:special\s+district\s+)?election|next\s+regular\s+election(?:\s+date)?)[^.\n]{0,80}?(\d{4}-\d{2}-\d{2})/iu,
    /(?:date\s+of\s+(?:the\s+)?next\s+regular\s+(?:special\s+district\s+)?election|next\s+regular\s+election(?:\s+date)?)[^.\n]{0,80}?(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),?\s+(20\d{2})/iu,
    /(?:date\s+of\s+(?:the\s+)?next\s+regular\s+(?:special\s+district\s+)?election|next\s+regular\s+election(?:\s+date)?)[^.\n]{0,80}?(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December),?\s+(20\d{2})/iu,
    /(?:date\s+of\s+(?:the\s+)?next\s+regular\s+(?:special\s+district\s+)?election|next\s+regular\s+election(?:\s+date)?)[^.\n]{0,80}?(\d{1,2})\/(\d{1,2})\/(20\d{2})/iu,
  ];
  for (let idx = 0; idx < patterns.length; idx += 1) {
    const match = patterns[idx]?.exec(text);
    if (!match) continue;
    if (idx === 0 && match[1] !== undefined) {
      return z.iso.date().safeParse(match[1]).data ?? null;
    }
    if (idx === 1 && match[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
      const mm = MONTH_MAP[match[1].toLowerCase()];
      if (mm !== undefined) {
        return (
          z.iso.date().safeParse(`${match[3]}-${mm}-${match[2].padStart(2, '0')}`).data ?? null
        );
      }
    }
    if (idx === 2 && match[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
      const mm = MONTH_MAP[match[2].toLowerCase()];
      if (mm !== undefined) {
        return (
          z.iso.date().safeParse(`${match[3]}-${mm}-${match[1].padStart(2, '0')}`).data ?? null
        );
      }
    }
    if (idx === 3 && match[1] !== undefined && match[2] !== undefined && match[3] !== undefined) {
      return (
        z.iso
          .date()
          .safeParse(`${match[3]}-${match[1].padStart(2, '0')}-${match[2].padStart(2, '0')}`)
          .data ?? null
      );
    }
  }
  return null;
}

const DISTRICT_HEADING_RE =
  /\b([A-Z][A-Za-z0-9 .&'’/-]{2,110}?(?:Metropolitan|Metro\.?|Water\s+and\s+Sanitation|Water|Sanitation|Fire\s+Protection|Park\s+and\s+Recreation|Hospital|Health\s+Service|Ambulance|Special)\s+District(?:\s+(?:No\.?\s*|Number\s*|#\s*)?\d+[A-Za-z]?)?)\b/u;

/** Extracts the district name from the notice PDF heading (never the filename). */
export function extractCoManagementDistrictHeading(lines: readonly string[]): string | null {
  for (const raw of lines.slice(0, 20)) {
    const cleaned = words(raw);
    if (cleaned === '' || looksPersonal(cleaned)) continue;
    const namedField = /^(?:name\s+of\s+district|district\s+name)\s*[:–—-]\s*(.+)$/iu.exec(cleaned);
    if (namedField?.[1] !== undefined) {
      const candidate = words(namedField[1]);
      if (candidate.length >= 4 && !looksPersonal(candidate)) return candidate;
    }
    const match = DISTRICT_HEADING_RE.exec(cleaned);
    if (match?.[1] !== undefined) {
      const candidate = words(match[1]);
      if (
        !/^(?:special\s+district|metropolitan\s+district)$/iu.test(candidate) &&
        !looksPersonal(candidate)
      ) {
        return candidate;
      }
    }
  }
  return null;
}

const BOARD_SECTION_START_RE =
  /^(?:names?\s+(?:and\s+terms?\s+)?of\s+(?:the\s+)?(?:district\s+)?board\s+(?:of\s+directors|members)|board\s+of\s+directors(?:\s+members)?|board\s+members?\s+and\s+re-?election\s+status|directors\s+and\s+terms?)\b/iu;

const BOARD_HEADING_CONTINUATION_RE =
  /^(?:of\s+directors(?:\s+members)?|members?(?:\s+and\s+(?:terms?|re-?election\s+status))?|and\s+(?:terms?|re-?election\s+status|office|positions?)|\(?\s*(?:and\s+)?(?:whether\s+office|check\s+if|re-?election\s+status|term\s+expir(?:es|ation)|next\s+regular\s+election)[^)]*\)?)$/iu;

const BOARD_COLUMN_HEADER_TOKENS_RE =
  /^(?:name|names|board|member|members|director|directors|position|positions|title|titles|office|offices|role|roles|term|terms|current|expir(?:es|ation|ing)?|end|ends|ending|date|year|re-?election|election|status|ballot|next|contact|information|check|if|up|for|of|and|the|or|in|on|is|will|be|at|\*|\(|\)|\/|,|:|-|–|—|\s)+$/iu;

const BOARD_COLUMN_TERM_WORD_RE =
  /\b(?:term|terms|expir(?:es|ation|ing)?|re-?election|election|ballot|status|end(?:s|ing)?|current)\b/iu;

const BOARD_COLUMN_NAME_WORD_RE = /\b(?:names?|board\s+members?|directors?)\b/iu;

function isBoardTableColumnHeader(line: string): boolean {
  const cleaned = words(line);
  if (cleaned === '' || /\d/u.test(cleaned)) return false;
  if (!BOARD_COLUMN_HEADER_TOKENS_RE.test(cleaned)) return false;
  return BOARD_COLUMN_NAME_WORD_RE.test(cleaned) && BOARD_COLUMN_TERM_WORD_RE.test(cleaned);
}

function isBoardColumnSecondLine(line: string): boolean {
  const cleaned = words(line);
  if (cleaned === '' || /\d/u.test(cleaned)) return false;
  if (!BOARD_COLUMN_HEADER_TOKENS_RE.test(cleaned)) return false;
  return BOARD_COLUMN_TERM_WORD_RE.test(cleaned) || BOARD_HEADING_CONTINUATION_RE.test(cleaned);
}

const BOARD_SECTION_END_RE =
  /^(?:\*?\s*this\s+office\s+will\s+be\s+on\s+the\s+next|date\s+of\s+(?:the\s+)?next\s+regular|regular\s+(?:board\s+)?meetings?(?:\s+schedule)?|meeting\s+schedule|contact(?:\s+(?:information|person|office|us|details))?(?:\s*[:–—-]|$)|office(?:\s+(?:address|location|hours|contact|information|phone))?(?:\s*[:–—-]|$)|principal\s+office|business\s+office|district\s+manager|legal\s+counsel|self-?nomination|research\s+and\s+mill\s+levy|mill\s+levy|total\s+ad\s+valorem|district\s+contact|office\s+contact|posted\s+on|for\s+information\s+regarding)/iu;

const ROLE_PAT =
  /(?:Board\s+)?(?:Vice[- ]?President|President|Chair(?:man|woman|person)?|Assistant\s+Secretary(?:\/Treasurer)?|Secretary\s*(?:\/|&|and)\s*Treasurer|Treasurer\s*(?:\/|&|and)\s*Secretary|Secretary|Treasurer|Director|Member)/iu;

function parseSingleSeatLine(rawLine: string): CoManagementSeatLine | null {
  const trimmed = words(rawLine);
  if (trimmed === '') return null;
  const upOnNextBallot = trimmed.includes('*');

  const emptyKind = classifyCoManagementEmptyLine(trimmed);
  if (emptyKind !== null) {
    return {
      kind: 'empty',
      rawLine: trimmed,
      reason: emptyKind,
      upOnNextBallot,
    };
  }

  let body = trimmed
    .replace(/^\d+\s*[.)]\s*/u, '')
    .replace(/\*/gu, '')
    .replace(/\s+/gu, ' ')
    .trim();

  // Extract trailing term year (e.g. "May 2027", "Term Expires May 2029", "2027").
  let termYear: number | null = null;
  const yearMatch =
    /(?:[,–—-]\s*|\s+)(?:(?:term\s+(?:expires?|ends?|ending)\s*:?\s*)?(?:may\s+)?(202[5-9]|203[0-5]))$/iu.exec(
      body,
    );
  if (yearMatch?.[1] !== undefined) {
    termYear = Number(yearMatch[1]);
    body = body
      .slice(0, yearMatch.index)
      .replace(/[,–—\s-]+$/u, '')
      .trim();
  }

  // Extract optional role separated by comma, dash, or parentheses.
  let role: string | null = null;
  const roleEnding = new RegExp(
    String.raw`^(?<name>.+?)(?:,\s*|\s+[-–—]\s*|\s*\()(?<role>${ROLE_PAT.source})\)?$`,
    'iu',
  ).exec(body);
  if (roleEnding?.groups?.['name'] !== undefined && roleEnding.groups['role'] !== undefined) {
    role = words(roleEnding.groups['role']);
    body = words(roleEnding.groups['name']);
  }

  // Re-check placeholder after stripping role/year (e.g. "Name, President, May 2027").
  const postEmpty = classifyCoManagementEmptyLine(body);
  if (postEmpty !== null) {
    return {
      kind: 'empty',
      rawLine: trimmed,
      reason: postEmpty,
      upOnNextBallot,
    };
  }

  const person = personOf(body);
  if (person === null || person.first === null || person.last === null) {
    return null;
  }

  const effectiveUp = upOnNextBallot || termYear === 2027;
  const termEnd =
    termYear === 2027
      ? CO_MANAGEMENT_REQUIRED_NEXT_ELECTION
      : termYear === 2029
        ? CO_MANAGEMENT_FOLLOWING_ELECTION
        : effectiveUp
          ? CO_MANAGEMENT_REQUIRED_NEXT_ELECTION
          : CO_MANAGEMENT_FOLLOWING_ELECTION;

  return {
    kind: 'member',
    rawLine: trimmed,
    name: person.full,
    first: person.first,
    last: person.last,
    middle: person.middle,
    suffix: person.suffix,
    role,
    termYear,
    termEnd,
    upOnNextBallot: effectiveUp,
  };
}

/**
 * Parses a Colorado management-firm C.R.S. 32-1-809 annual transparency notice text into five to
 * seven structured board lines. Accepts a board ONLY when:
 * 1. The district heading is present in the PDF text.
 * 2. The printed next regular election date is exactly `2027-05-04`.
 * 3. Between 5 and 7 board lines are parsed (members + blank/vacant seats in 5..7) after joining
 *    any wrapped two-line section or column headings, with >= 1 valid member and zero duplicate
 *    people.
 */
export function parseCoManagementNoticeText(
  text: string,
  meta: {
    readonly sourceUrl: string;
    readonly filedOn: string;
    readonly requiredNextElection?: string | undefined;
  },
): CoManagementNoticeParseResult {
  const requiredElection = meta.requiredNextElection ?? CO_MANAGEMENT_REQUIRED_NEXT_ELECTION;
  const rawLines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  const districtName = extractCoManagementDistrictHeading(rawLines);
  if (districtName === null) {
    return {
      ok: false,
      reason: 'missing_district_heading',
      detail: 'notice text lacks a recognizable Colorado special district heading',
    };
  }

  const nextElectionDate = extractCoManagementNextElectionDate(rawLines.join('\n'));
  if (nextElectionDate === null) {
    return {
      ok: false,
      reason: 'missing_election_date',
      detail: 'notice text prints no next regular election date',
    };
  }
  if (nextElectionDate !== requiredElection) {
    return {
      ok: false,
      reason: 'stale_election_date',
      detail: `expected next regular election ${requiredElection}, found ${nextElectionDate}`,
    };
  }

  let startIdx = rawLines.findIndex((line) => BOARD_SECTION_START_RE.test(line));
  if (startIdx === -1) {
    for (let i = 0; i + 1 < rawLines.length; i += 1) {
      const joined = words(`${rawLines[i] ?? ''} ${rawLines[i + 1] ?? ''}`);
      if (BOARD_SECTION_START_RE.test(joined)) {
        startIdx = i + 1;
        break;
      }
    }
  }
  if (startIdx === -1) {
    return {
      ok: false,
      reason: 'invalid_seat_count',
      detail: 'board of directors section heading not found',
    };
  }

  const candidateLines: string[] = [];
  for (let i = startIdx + 1; i < rawLines.length; i += 1) {
    const line = rawLines[i];
    if (line === undefined) break;
    if (BOARD_SECTION_END_RE.test(line)) break;

    if (candidateLines.length === 0) {
      if (BOARD_HEADING_CONTINUATION_RE.test(line)) {
        continue;
      }
      const nextLine = rawLines[i + 1];
      if (
        nextLine !== undefined &&
        !BOARD_SECTION_END_RE.test(nextLine) &&
        isBoardColumnSecondLine(nextLine) &&
        isBoardTableColumnHeader(words(`${line} ${nextLine}`))
      ) {
        i += 1;
        continue;
      }
      if (isBoardTableColumnHeader(line)) {
        continue;
      }
    }
    candidateLines.push(line);
  }

  if (candidateLines.length < 5 || candidateLines.length > 7) {
    return {
      ok: false,
      reason: 'invalid_seat_count',
      detail: `expected 5 to 7 board lines, found ${String(candidateLines.length)}`,
    };
  }

  const parsedLines: CoManagementSeatLine[] = [];
  const members: Extract<CoManagementSeatLine, { kind: 'member' }>[] = [];
  const seenKeys = new Set<string>();
  let emptySeats = 0;

  for (const line of candidateLines) {
    const parsed = parseSingleSeatLine(line);
    if (parsed === null) {
      return {
        ok: false,
        reason: 'invalid_seat_count',
        detail: `unreadable board line: ${line}`,
      };
    }
    if (parsed.kind === 'empty') {
      emptySeats += 1;
      parsedLines.push(parsed);
      continue;
    }
    const key = nameKey(parsed.first, parsed.last);
    if (key === null || seenKeys.has(key)) {
      return {
        ok: false,
        reason: 'duplicate_member',
        detail: `duplicate or invalid board member key on ${districtName}`,
      };
    }
    seenKeys.add(key);
    members.push(parsed);
    parsedLines.push(parsed);
  }

  if (members.length === 0) {
    return {
      ok: false,
      reason: 'no_valid_members',
      detail: 'all five board lines are blank or vacant',
    };
  }

  return {
    ok: true,
    districtName,
    normalizedDistrict: noticeName(districtName),
    nextElectionDate,
    filedOn: meta.filedOn,
    sourceUrl: meta.sourceUrl,
    lines: parsedLines,
    members,
    emptySeats,
  };
}

/** Converts a parsed C.R.S. 32-1-809 management-firm notice into zero-PII `DirectoryRow` entries. */
export function coManagementNoticeToRows(
  parsed: Extract<CoManagementNoticeParseResult, { ok: true }>,
  readOn: string,
): DirectoryRow[] {
  const raw: DirectoryRow[] = [];
  for (const member of parsed.members) {
    const quote = [
      parsed.districtName,
      `Next Regular Election: ${parsed.nextElectionDate}`,
      member.name,
      ...(member.role !== null ? [member.role] : []),
      ...(member.termEnd !== null ? [`Term ends ${member.termEnd}`] : []),
      ...(member.upOnNextBallot ? ['* next ballot'] : []),
    ].join(' … ');
    if (looksPersonal(quote) || looksPersonal(parsed.sourceUrl)) continue;
    raw.push(
      directoryRow({
        directory: CO_MANAGEMENT_NOTICES.key,
        unit: {
          state: 'CO',
          kind: 'special_district',
          name: parsed.districtName,
          county: null,
        },
        officeTitle: 'Board of Directors',
        bodyName: `${parsed.districtName} Board of Directors`,
        bodySize: parsed.lines.length,
        holder: {
          full: member.name,
          first: member.first,
          last: member.last,
          middle: member.middle,
          suffix: member.suffix,
          nickname: null,
        },
        role: member.role,
        termEnd: member.termEnd,
        asOf: parsed.filedOn,
        selection: 'elected',
        sourceUrl: parsed.sourceUrl,
        quote,
        readOn,
      }),
    );
  }
  return cleanRows(raw).rows;
}

/** Extracts plain text lines from a PDF byte buffer for C.R.S. 32-1-809 notice parsing. */
export async function extractCoManagementNoticePdfText(raw: Uint8Array): Promise<string> {
  const doc = await getDocumentProxy(new Uint8Array(raw), { verbosity: 0 });
  const lines: string[] = [];
  for (let p = 1; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const rows: { y: number; items: { x: number; str: string }[] }[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const x: unknown = item.transform[4];
      const y: unknown = item.transform[5];
      if (typeof x !== 'number' || typeof y !== 'number') continue;
      const str = words(item.str);
      if (str === '') continue;
      const row = rows.find((r) => Math.abs(r.y - y) <= 2.5);
      if (row === undefined) rows.push({ y, items: [{ x, str }] });
      else row.items.push({ x, str });
    }
    for (const row of rows.sort((a, b) => b.y - a.y)) {
      const line = row.items
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' ')
        .replace(/\s+/gu, ' ')
        .trim();
      if (line !== '') lines.push(line);
    }
  }
  return lines.join('\n');
}

/** SHA-256 hex digest of a downloaded notice payload for cross-district collision detection. */
export function coNoticePayloadSha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

const URL_DISTRICT_NUM_RE =
  /(?:district|metro(?:politan)?[-_ ]?dist(?:rict)?|md)[-_ .]*(?:no\.?[-_ .]*|#)?(\d{1,3})\b/giu;

const HEADING_DISTRICT_NUM_RE = /\b(?:no\.?\s*|number\s*|#\s*)?(\d{1,3})[a-z]?\b/giu;

/**
 * Detects when a management-firm notice URL explicitly names a different district number or
 * district family than the PDF's own internal district heading (for example, an Eastern Hills
 * No. 4 PDF uploaded under a District No. 5 filename, or Mead Place No. 4 linked on a Gunnison
 * Rising host).
 */
export function isMislabeledCoManagementNoticeUrl(url: string, pdfDistrictName: string): boolean {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return false;
  }
  const normalizedPdf = noticeName(pdfDistrictName);
  if (normalizedPdf === '') return false;

  const pdfNums = new Set<string>();
  for (const m of normalizedPdf.matchAll(HEADING_DISTRICT_NUM_RE)) {
    if (m[1] !== undefined) pdfNums.add(String(Number(m[1])));
  }

  const decodedPath = decodeURIComponent(parsedUrl.pathname).replace(/[-_+]+/gu, ' ');
  const urlNums = new Set<string>();
  for (const m of decodedPath.matchAll(URL_DISTRICT_NUM_RE)) {
    if (m[1] !== undefined) urlNums.add(String(Number(m[1])));
  }
  // If the URL filename names a single specific district number (e.g. "No 5") and the PDF heading
  // names a different district number (e.g. "No 4"), treat the attachment as mislabeled.
  if (urlNums.size === 1 && pdfNums.size >= 1) {
    const [onlyUrlNum] = urlNums;
    if (onlyUrlNum !== undefined && !pdfNums.has(onlyUrlNum)) {
      return true;
    }
  }

  // Check dedicated single-district hostnames (e.g. `gunnisonmetrodistrict.com` hosting a
  // `Mead Place Metropolitan District No. 4` PDF). Shared counsel/management portal domains
  // (`wsdistricts.co`, etc.) are exempt because they legitimately host multiple districts.
  const hostBase = parsedUrl.hostname.toLowerCase().replace(/^www\./u, '');
  const hostPrefix = hostBase.split('.')[0] ?? '';
  const strippedHost = hostPrefix.replace(
    /(?:metropolitan|metro|special|water|sanitation|fire|park|rec|recreation)?(?:districts?|mds?|dist|co)\d*$/u,
    '',
  );
  if (
    strippedHost.length >= 6 &&
    !/^(?:ws|sd|special|colorado|co|portal|docs|files)$/u.test(strippedHost)
  ) {
    const pdfLetters = normalizedPdf.replace(/[^a-z]/gu, '');
    if (!pdfLetters.includes(strippedHost) && !strippedHost.includes(pdfLetters.slice(0, 8))) {
      // Confirm none of the distinctive words (>=4 letters) of the PDF district appear in the host.
      const pdfWords = normalizedPdf
        .split(/\s+/u)
        .filter(
          (w) =>
            w.length >= 4 &&
            !/^(?:metropolitan|district|special|water|sanitation|fire|protection|park|recreation|hospital|health|service|ambulance|north|south|east|west)$/.test(
              w,
            ),
        );
      if (pdfWords.length > 0 && !pdfWords.some((w) => hostPrefix.includes(w))) {
        return true;
      }
    }
  }

  return false;
}

export type CoSha256Attachment = {
  readonly sha256: string;
  readonly districtKey: string;
  readonly sourceKey: string;
};

/**
 * Identical-SHA-256 cross-district attachment rejection guard: rejects every attachment whose
 * SHA-256 payload digest is shared across two or more distinct districts/targets (for example,
 * a Mead Place No. 4 PDF linked under Gunnison Rising, or an Eastern Hills No. 4 PDF linked
 * under Eastern Hills No. 5).
 */
export function filterCrossDistrictSha256Collisions<T extends CoSha256Attachment>(
  items: readonly T[],
): {
  readonly accepted: readonly T[];
  readonly rejected: readonly T[];
  readonly collidingHashes: ReadonlySet<string>;
} {
  const districtsByHash = new Map<string, Set<string>>();
  for (const item of items) {
    const set = districtsByHash.get(item.sha256) ?? new Set<string>();
    set.add(item.districtKey);
    districtsByHash.set(item.sha256, set);
  }
  const collidingHashes = new Set<string>();
  for (const [hash, keys] of districtsByHash) {
    if (keys.size > 1) collidingHashes.add(hash);
  }
  const accepted: T[] = [];
  const rejected: T[] = [];
  for (const item of items) {
    if (collidingHashes.has(item.sha256)) rejected.push(item);
    else accepted.push(item);
  }
  return { accepted, rejected, collidingHashes };
}

/**
 * Live reader for Colorado management-firm C.R.S. 32-1-809 transparency notices across open
 * district WordPress media feeds. Streams every JSON and PDF in memory (`transientStream: true`),
 * rejects mislabeled cross-district PDFs and identical-SHA-256 cross-district attachments,
 * and keeps zero personal contact data.
 */
export async function readCoManagementNotices(
  ctx: RunContext,
  hosts: readonly string[] = CO_MANAGEMENT_FIRM_HOSTS,
): Promise<DirectoryRead> {
  const failedUrls: string[] = [];
  let fetchedFeeds = 0;

  type ParsedAttachment = {
    readonly sha256: string;
    readonly districtKey: string;
    readonly sourceKey: string;
    readonly parsed: Extract<CoManagementNoticeParseResult, { ok: true }>;
  };
  const candidates: ParsedAttachment[] = [];

  for (const host of hosts) {
    const feedUrl = coManagementMediaFeedUrl(host);
    const feedChunks: Uint8Array[] = [];
    const feedRes = await ctx.fetcher.stream(
      {
        url: feedUrl,
        state: 'CO',
        class: 'crawl',
        transientStream: true,
        maxBytes: 1_500_000,
      },
      async (body) => {
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          feedChunks.push(chunk);
        }
        return 'done';
      },
    );
    if (feedRes.kind !== 'streamed' || feedRes.status !== 200 || feedRes.aborted) {
      failedUrls.push(feedUrl);
      continue;
    }
    fetchedFeeds += 1;
    let feedItems: WpMediaFeedItem[] = [];
    try {
      const parsedJson: unknown = JSON.parse(Buffer.concat(feedChunks).toString('utf8'));
      const validated = WpMediaFeedSchema.safeParse(parsedJson);
      if (validated.success) feedItems = validated.data;
    } catch {
      continue;
    }

    const notices = filterCoManagementNoticeMedia(feedItems);
    for (const notice of notices) {
      const pdfChunks: Uint8Array[] = [];
      const pdfRes = await ctx.fetcher.stream(
        {
          url: notice.url,
          state: 'CO',
          class: 'crawl',
          transientStream: true,
          maxBytes: 4_000_000,
        },
        async (body) => {
          for await (const chunk of body) {
            if (!(chunk instanceof Uint8Array)) return 'abort';
            pdfChunks.push(chunk);
          }
          return 'done';
        },
      );
      if (pdfRes.kind !== 'streamed' || pdfRes.status !== 200 || pdfRes.aborted) {
        failedUrls.push(notice.url);
        continue;
      }
      try {
        const pdfBytes = new Uint8Array(Buffer.concat(pdfChunks));
        const sha256 = coNoticePayloadSha256(pdfBytes);
        const text = await extractCoManagementNoticePdfText(pdfBytes);
        const parsed = parseCoManagementNoticeText(text, {
          sourceUrl: notice.url,
          filedOn: notice.filedOn,
        });
        if (!parsed.ok) {
          continue;
        }
        if (isMislabeledCoManagementNoticeUrl(notice.url, parsed.districtName)) {
          continue;
        }
        // Key cross-district collision detection by host + URL-claimed district identity so an
        // identical PDF uploaded under two different district hosts/paths is caught and rejected.
        const urlDistrictKey = `${host.toLowerCase()}|${parsed.normalizedDistrict}`;
        candidates.push({
          sha256,
          districtKey: urlDistrictKey,
          sourceKey: notice.url,
          parsed,
        });
      } catch {
        failedUrls.push(notice.url);
      }
    }
  }

  if (fetchedFeeds === 0 && failedUrls.length > 0) {
    return readFailure(CO_MANAGEMENT_NOTICES.key, {
      kind: 'fetch_error',
      url: failedUrls[0] ?? CO_MANAGEMENT_NOTICES.url,
    });
  }

  const { accepted } = filterCrossDistrictSha256Collisions(candidates);
  const rows: DirectoryRow[] = [];
  for (const item of accepted) {
    rows.push(...coManagementNoticeToRows(item.parsed, ctx.today));
  }

  const cleaned = cleanRows(rows);
  return {
    kind: 'ok',
    directory: CO_MANAGEMENT_NOTICES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, fetchedFeeds, cleaned.droppedContact, 0),
    refused: [],
    failed: failedUrls,
    unreadLines: [],
  };
}
