// Clarion County, Pennsylvania Association of Township Officials (CCATO) directory reader
// (`pa-clarion-townships`): discovers and reads the 22 Clarion County township officer pages at
// `https://www.clarioncountyato.org/`.
//
// Privacy & accuracy guards:
// - Pages print home street addresses and phone numbers beside officers; streams strictly in
//   memory (`transientStream: true`) so raw HTML never touches disk storage, strips all addresses,
//   PO boxes, phones, and emails before parsing, and verifies zero PII via `cleanRows` and
//   `withoutContact`.
// - Holds/drops ended terms (e.g., 2023, 2024, or terms beyond the reader floor via
//   `isTermEndBeyondReaderFloor`).
// - Recognizes `Vacant` explicitly (tracks vacancy counts and records a clean diagnostic without
//   ever emitting "Vacant" as a holder).
// - Always attaches `county: 'Clarion County'` on every row's `unit` so namesake townships
//   (Redbank, Washington, Monroe, Perry, Richland, Limestone, Madison, Porter, etc.) never collide
//   with other Pennsylvania counties.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { streamTransient } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  isTermEndBeyondReaderFloor,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-clarion-townships'] as const;

export const PA_CLARION_TOWNSHIPS_URL = 'https://www.clarioncountyato.org/';

export const PA_CLARION_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'PA',
  name: 'Clarion County Association of Township Officials Directory',
  publisher: 'Clarion County Association of Township Officials',
  url: PA_CLARION_TOWNSHIPS_URL,
  hosts: ['www.clarioncountyato.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-31',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termStart', 'termEnd', 'selection'],
  notes:
    'Streams the 22 Clarion County township officer pages strictly in memory, strips home addresses and phone numbers before parsing, drops ended terms via the reader floor, tracks vacancies explicitly, and qualifies every row with Clarion County.',
};

const MAX_HTML_BYTES = 1_500_000;

/** All 22 townships of Clarion County, Pennsylvania (canonical names without "Township"). */
export const CLARION_COUNTY_TOWNSHIPS = [
  'Ashland',
  'Beaver',
  'Brady',
  'Clarion',
  'Elk',
  'Farmington',
  'Highland',
  'Knox',
  'Licking',
  'Limestone',
  'Madison',
  'Millcreek',
  'Monroe',
  'Paint',
  'Perry',
  'Piney',
  'Porter',
  'Redbank',
  'Richland',
  'Salem',
  'Toby',
  'Washington',
] as const;

const CLARION_TOWNSHIP_BY_KEY: ReadonlyMap<string, string> = new Map(
  CLARION_COUNTY_TOWNSHIPS.map((name) => [name.toLowerCase(), name]),
);

type OfficeSpec = {
  readonly officeTitle: 'Supervisor' | 'Auditor' | 'Tax Collector' | 'Constable';
  readonly bodyName: string | null;
};

const ELECTED_OFFICE_SPECS: readonly { readonly re: RegExp; readonly spec: OfficeSpec }[] = [
  {
    re: /^(?:board\s+of\s+)?supervisors?(?:\s*[:–—-].*)?$/iu,
    spec: { officeTitle: 'Supervisor', bodyName: 'Board of Supervisors' },
  },
  {
    re: /^(?:board\s+of\s+)?auditors?(?:\s*[:–—-].*)?$/iu,
    spec: { officeTitle: 'Auditor', bodyName: 'Board of Auditors' },
  },
  {
    re: /^tax\s+collector(?:\s*[:–—-].*)?$/iu,
    spec: { officeTitle: 'Tax Collector', bodyName: null },
  },
  {
    re: /^constables?(?:\s*[:–—-].*)?$/iu,
    spec: { officeTitle: 'Constable', bodyName: null },
  },
];

const NON_ELECTED_HEADING_RE =
  /^(?:secretary|treasurer|secretary\s*[/&-]\s*treasurer|solicitor|engineer|road\s*master|zoning|sewage|code\s+enforcement|emergency\s+management|planning|meeting|office\s+hours|township\s+(?:building|office|hall)|contact\s+us|population|deputy\s+constable)\b/iu;

const CITY_STATE_ZIP_LINE_RE =
  /^[A-Za-z][A-Za-z .'-]{1,40},?\s+(?:PA|Pennsylvania)\s+\d{5}(?:-\d{4})?(?:\s|$)/iu;

const ADDRESS_OR_CITY_LINE_RE =
  /(?:^\d{1,6}\s+[A-Za-z]|^\s*P\.?\s*O\.?\s*Box\b|^\s*R\.?\s*D\.?\s*#?\d|\bPA\s+\d{5}(?:-\d{4})?\b|\bPennsylvania\s+\d{5}\b|^\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b|\b(?:phone|tel|cell|fax|home|office|work)\s*[:#]?\s*\(?\d{3}\)?|\S+@\S+)/iu;

const INLINE_CONTACT_RE =
  /(?:\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{3}[-.]\d{4}\b|\S+@\S+|\bP\.?\s*O\.?\s*Box\s+\d+[^|;]*|\b\d{1,6}\s+[A-Za-z0-9.'-]+\s+(?:Rd|Road|St|Street|Ave|Avenue|Ln|Lane|Dr|Drive|Way|Ct|Court|Rt|Route|Hwy|Highway|Pike|Blvd|Trail|Trl|Cir|Circle|Ext)\b\.?[^|;]*|\bPA\s+\d{5}(?:-\d{4})?\b)/giu;

const TERM_RANGE_RE =
  /(?:term(?:\s+(?:expires?|ends?|dates?|years?))?\s*[:#-]?\s*)?\b(20\d{2})\s*(?:[-–—]|to)\s*(20\d{2})\b/iu;

const TERM_SINGLE_END_RE = /\bterm(?:\s+(?:expires?|ends?))?\s*[:#-]?\s*(20\d{2})\b/iu;

const ROLE_SUFFIX_RE =
  /(?:\s*[,–—-]\s*|\s*\()(chair(?:man|woman|person)?|vice[- ]?chair(?:man|woman|person)?|president|vice[- ]?president)\)?$/iu;

const HONORIFIC_RE = /^(?:(?:Dr|Mr|Mrs|Ms|Miss|Hon|Rev)\.?\s+)+/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a Clarion County township label or URL slug into one of the 22 canonical township names. */
export function canonicalClarionTownshipName(raw: string): string | null {
  const cleaned = words(raw)
    .toLowerCase()
    .replace(/^https?:\/\/[^/]+\//u, '')
    .replace(/\.html?$/iu, '')
    .replace(/[-_/]+/gu, ' ')
    .replace(/\b(?:township|twp\.?|clarion\s+county|officers?|officials?|page)\b/gu, ' ')
    .replace(/[^a-z\s]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
  if (cleaned === '') return null;
  const exact = CLARION_TOWNSHIP_BY_KEY.get(cleaned);
  if (exact !== undefined) return exact;
  const firstWord = cleaned.split(' ')[0] ?? '';
  if (cleaned === firstWord) return CLARION_TOWNSHIP_BY_KEY.get(firstWord) ?? null;
  return null;
}

export type ClarionTownshipLink = {
  readonly townshipName: string;
  readonly url: string;
};

/** Discovers the 22 Clarion County township officer page links from the CCATO index page. */
export function extractClarionTownshipLinks(
  html: string,
  baseUrl: string = PA_CLARION_TOWNSHIPS_URL,
): readonly ClarionTownshipLink[] {
  const $ = load(html);
  const byTownship = new Map<string, string>();

  $('a[href]').each((_idx, el) => {
    const href = $(el).attr('href')?.trim();
    if (!href || href.startsWith('#') || /^(?:mailto:|tel:|javascript:)/iu.test(href)) return;
    let resolved: string;
    try {
      resolved = new URL(href, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null) return;
    const parsedUrl = new URL(safe);
    const host = parsedUrl.hostname.toLowerCase();
    if (host !== 'www.clarioncountyato.org' && host !== 'clarioncountyato.org') return;
    const canonicalHostUrl =
      host === 'clarioncountyato.org'
        ? `https://www.clarioncountyato.org${parsedUrl.pathname}${parsedUrl.search}`
        : safe;

    const linkText = words($(el).text());
    const townshipName =
      canonicalClarionTownshipName(linkText) ?? canonicalClarionTownshipName(parsedUrl.pathname);
    if (townshipName === null) return;
    if (!byTownship.has(townshipName)) {
      byTownship.set(townshipName, canonicalHostUrl);
    }
  });

  return [...byTownship.entries()]
    .sort((a, b) => byteOrder(a[0], b[0]))
    .map(([townshipName, url]) => ({ townshipName, url }));
}

/** Strips phones, emails, street addresses, PO boxes, and PA ZIP codes from a raw line in memory. */
export function stripContactFromLine(raw: string): string {
  return words(
    raw
      .replace(INLINE_CONTACT_RE, ' ')
      .replace(/\(\s*\)/gu, ' ')
      .replace(/\s*[,;|•:–—-]+\s*$/u, '')
      .replace(/^\s*[,;|•:–—-]+\s*/u, ''),
  );
}

/** Parses a two-year term line (`2022 - 2027`, `Term: 2020–2025`) into `{ termStart, termEnd }`. */
export function parseClarionTermRange(
  raw: string,
): { readonly termStart: string | null; readonly termEnd: string } | null {
  const range = TERM_RANGE_RE.exec(raw);
  if (range?.[1] !== undefined && range[2] !== undefined) {
    const startYear = Number(range[1]);
    const endYear = Number(range[2]);
    if (startYear >= 2000 && endYear >= startYear && endYear <= 2045) {
      return { termStart: String(startYear), termEnd: String(endYear) };
    }
  }
  const single = TERM_SINGLE_END_RE.exec(raw);
  if (single?.[1] !== undefined) {
    const endYear = Number(single[1]);
    if (endYear >= 2000 && endYear <= 2045) {
      return { termStart: null, termEnd: String(endYear) };
    }
  }
  return null;
}

function matchOfficeHeading(line: string): {
  readonly spec: OfficeSpec;
  readonly remainder: string;
} | null {
  const cleaned = words(line).replace(/^[•*-]\s*/u, '');
  if (cleaned === '' || NON_ELECTED_HEADING_RE.test(cleaned)) return null;
  for (const entry of ELECTED_OFFICE_SPECS) {
    if (!entry.re.test(cleaned)) continue;
    const colonIdx = cleaned.search(/[:–—-]/u);
    const remainder = colonIdx >= 0 ? words(cleaned.slice(colonIdx + 1)) : '';
    return { spec: entry.spec, remainder };
  }
  return null;
}

function extractLinesFromHtml(html: string): string[] {
  const $ = load(html);
  $('script, style, noscript, svg, nav, header, footer').remove();
  $('br').replaceWith('\n');
  $('h1, h2, h3, h4, h5, h6, p, li, tr, div, dt, dd, section, article').each((_idx, el) => {
    $(el).prepend('\n');
    $(el).append('\n');
  });
  $('td, th').each((_idx, el) => {
    $(el).append(' | ');
  });
  const root = $('main, article, #content, .content, body').first();
  const rawText = root.length > 0 ? root.text() : $.root().text();
  return rawText
    .split(/\r?\n/u)
    .map((line) =>
      words(line)
        .replace(/\|\s*$/u, '')
        .trim(),
    )
    .filter((line) => line !== '');
}

type PendingOfficer = {
  readonly spec: OfficeSpec;
  readonly rawName: string;
  readonly role: string | null;
  readonly vacant: boolean;
  termStart: string | null;
  termEnd: string | null;
};

export type ParseClarionTownshipResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly vacancies: number;
  readonly droppedEndedTerms: number;
  readonly droppedContact: number;
};

/**
 * Parses one Clarion County township officer page strictly in memory, stripping all home addresses
 * and phone numbers before emitting rows, dropping ended terms via `isTermEndBeyondReaderFloor`,
 * tracking explicit `Vacant` slots without emitting "Vacant" as a holder, and qualifying every row
 * with `county: 'Clarion County'`.
 */
export function parsePaClarionTownshipHtml(
  html: string,
  opts: {
    readonly townshipName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string | null;
  },
): ParseClarionTownshipResult {
  const canonicalTownship =
    canonicalClarionTownshipName(opts.townshipName) ?? words(opts.townshipName);
  const lines = extractLinesFromHtml(html);

  const pending: PendingOfficer[] = [];
  let currentOffice: OfficeSpec | null = null;
  let activePendingIndex = -1;

  const attachTermToActive = (term: {
    readonly termStart: string | null;
    readonly termEnd: string;
  }) => {
    const active = activePendingIndex >= 0 ? pending[activePendingIndex] : undefined;
    if (active !== undefined && active.termEnd === null) {
      active.termStart = term.termStart;
      active.termEnd = term.termEnd;
    }
  };

  const pushCandidateSegment = (spec: OfficeSpec, segment: string) => {
    const term = parseClarionTermRange(segment);
    const withoutTerm = words(
      segment
        .replace(TERM_RANGE_RE, ' ')
        .replace(TERM_SINGLE_END_RE, ' ')
        .replace(/\bterm\s*[:#-]?\s*$/iu, ' '),
    );
    const contactFree = stripContactFromLine(withoutTerm);

    // Pure term line belonging to the immediately preceding officer entry.
    if (contactFree === '' && term !== null) {
      attachTermToActive(term);
      return;
    }

    if (contactFree === '') return;

    // Recognize explicit vacancy (e.g. `Vacant`, `Vacant Seat`, `Vacant - Term: 2022-2027`).
    const vacancyProbe = contactFree.replace(/^[,;:–—-]+\s*|\s*[,;:–—-]+$/gu, '');
    if (isExplicitVacancyText(vacancyProbe) || /^vacant\b/iu.test(vacancyProbe)) {
      const entry: PendingOfficer = {
        spec,
        rawName: 'Vacant',
        role: null,
        vacant: true,
        termStart: term?.termStart ?? null,
        termEnd: term?.termEnd ?? null,
      };
      pending.push(entry);
      activePendingIndex = pending.length - 1;
      return;
    }

    if (ADDRESS_OR_CITY_LINE_RE.test(segment) && looksPersonal(segment) && !term) {
      // Pure street address / phone / email line following a person's name: drop completely.
      const probe = stripContactFromLine(segment);
      if (probe === '' || holderName(probe) === null) return;
    }

    let role: string | null = null;
    let nameCandidate = contactFree;
    const roleMatch = ROLE_SUFFIX_RE.exec(nameCandidate);
    if (roleMatch?.[1] !== undefined) {
      role = words(roleMatch[1]);
      nameCandidate = words(nameCandidate.slice(0, roleMatch.index));
    }
    nameCandidate = words(nameCandidate.replace(HONORIFIC_RE, ''));
    if (nameCandidate === '' || looksPersonal(nameCandidate)) return;

    const parsedName = holderName(nameCandidate);
    if (parsedName === null || hasUnsafeComma(nameCandidate, parsedName)) return;

    const entry: PendingOfficer = {
      spec,
      rawName: parsedName.full,
      role,
      vacant: false,
      termStart: term?.termStart ?? null,
      termEnd: term?.termEnd ?? null,
    };
    pending.push(entry);
    activePendingIndex = pending.length - 1;
  };

  for (const rawLine of lines) {
    const segments = rawLine
      .split('|')
      .map((s) => words(s))
      .filter((s) => s !== '');

    for (const seg of segments) {
      if (NON_ELECTED_HEADING_RE.test(seg)) {
        currentOffice = null;
        activePendingIndex = -1;
        continue;
      }

      const officeHit = matchOfficeHeading(seg);
      if (officeHit !== null) {
        currentOffice = officeHit.spec;
        activePendingIndex = -1;
        if (officeHit.remainder !== '') {
          pushCandidateSegment(currentOffice, officeHit.remainder);
        }
        continue;
      }

      if (currentOffice === null) continue;

      const pureTerm = parseClarionTermRange(seg);
      if (
        pureTerm !== null &&
        stripContactFromLine(
          seg
            .replace(TERM_RANGE_RE, ' ')
            .replace(TERM_SINGLE_END_RE, ' ')
            .replace(/\bterm\s*[:#-]?\s*/giu, ''),
        ) === ''
      ) {
        attachTermToActive(pureTerm);
        continue;
      }

      // Drop pure address/phone/email/city-state-ZIP lines immediately without ever copying them into memory rows.
      if (CITY_STATE_ZIP_LINE_RE.test(seg)) {
        if (pureTerm !== null) {
          attachTermToActive(pureTerm);
        }
        continue;
      }

      if (ADDRESS_OR_CITY_LINE_RE.test(seg)) {
        const stripped = stripContactFromLine(seg);
        if (stripped === '' || parseClarionTermRange(stripped) !== null) {
          if (pureTerm !== null) {
            attachTermToActive(pureTerm);
          }
          continue;
        }
        // Only proceed if a valid person name precedes inline contact info on the same line.
        const headBeforeContact = words(seg.replace(INLINE_CONTACT_RE, ' | ').split('|')[0] ?? '');
        if (headBeforeContact !== '' && !looksPersonal(headBeforeContact)) {
          pushCandidateSegment(currentOffice, headBeforeContact);
          if (pureTerm !== null) {
            attachTermToActive(pureTerm);
          }
        }
        continue;
      }

      pushCandidateSegment(currentOffice, seg);
    }
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let vacancies = 0;
  let droppedEndedTerms = 0;

  for (const item of pending) {
    if (item.vacant) {
      vacancies += 1;
      const termLabel =
        item.termStart !== null && item.termEnd !== null
          ? ` (Term ${item.termStart}-${item.termEnd})`
          : item.termEnd !== null
            ? ` (Term ends ${item.termEnd})`
            : '';
      unread.push(
        `Clarion County ${canonicalTownship} Township ${item.spec.officeTitle}: Vacant${termLabel}`,
      );
      continue;
    }

    if (item.termEnd !== null && isTermEndBeyondReaderFloor(item.termEnd, opts.readOn)) {
      droppedEndedTerms += 1;
      unread.push(
        `Clarion County ${canonicalTownship} Township ${item.spec.officeTitle}: dropped ended term ${item.termStart ?? '?'}-${item.termEnd}`,
      );
      continue;
    }

    const holder = holderName(item.rawName);
    if (holder === null || holder.first === null || holder.last === null) continue;
    const personId = nameKey(holder.first, holder.last) ?? holder.full.toLowerCase();
    const dedupeKey = `${canonicalTownship.toLowerCase()}|${item.spec.officeTitle}|${personId}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const termText =
      item.termStart !== null && item.termEnd !== null
        ? `Term ${item.termStart}-${item.termEnd}`
        : item.termEnd !== null
          ? `Term ends ${item.termEnd}`
          : null;
    const quoteParts = [
      `${canonicalTownship} Township (Clarion County)`,
      item.spec.officeTitle,
      item.role,
      holder.full,
      termText,
    ].filter((part): part is string => part !== null && part !== '');

    rows.push(
      directoryRow({
        directory: PA_CLARION_TOWNSHIPS.key,
        unit: {
          state: 'PA',
          name: canonicalTownship,
          kind: 'township',
          county: 'Clarion County',
        },
        officeTitle: item.spec.officeTitle,
        bodyName: item.spec.bodyName,
        holder,
        role: item.role,
        termStart: item.termStart,
        termEnd: item.termEnd,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
        asOf: opts.asOf ?? null,
      }),
    );
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name}|${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.unit.name}|${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    vacancies,
    droppedEndedTerms,
    droppedContact: cleaned.droppedContact,
  };
}

/**
 * Reads all discovered Clarion County township officer pages strictly in memory (`transientStream: true`),
 * stripping personal addresses and phone numbers before any row is emitted.
 */
export async function readPaClarionTownships(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_CLARION_TOWNSHIPS.key;
  const indexRes = await streamTransient(ctx, PA_CLARION_TOWNSHIPS_URL, 'PA', MAX_HTML_BYTES);
  if (indexRes.kind !== 'ok') {
    return readFailure(directory, indexRes);
  }

  const indexHtml = indexRes.bytes.toString('utf8');
  const links = extractClarionTownshipLinks(indexHtml, indexRes.finalUrl);
  if (links.length === 0) {
    return { kind: 'not_found', directory, url: PA_CLARION_TOWNSHIPS_URL };
  }

  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;
  let droppedContact = 0;

  for (const link of links) {
    const pageRes = await streamTransient(ctx, link.url, 'PA', MAX_HTML_BYTES);
    if (pageRes.kind !== 'ok') {
      if (pageRes.kind === 'refused') refused.push(link.url);
      else failed.push(link.url);
      continue;
    }
    documents += 1;
    const parsed = parsePaClarionTownshipHtml(pageRes.bytes.toString('utf8'), {
      townshipName: link.townshipName,
      sourceUrl: pageRes.finalUrl,
      readOn: ctx.today,
    });
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
    droppedContact += parsed.droppedContact;
  }

  const cleaned = cleanRows(allRows);
  droppedContact += cleaned.droppedContact;
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory, url: PA_CLARION_TOWNSHIPS_URL };
  }

  const cleanUnread = withoutContact(unread);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, droppedContact, cleanUnread.length),
    refused,
    failed,
    unreadLines: cleanUnread,
  };
}
