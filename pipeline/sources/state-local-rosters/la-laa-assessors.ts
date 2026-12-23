// Louisiana sitting elected Parish Assessors across all 64 Louisiana parishes from the Louisiana
// Assessors' Association (LAA) directory (`https://www.louisianaassessors.org/about-assessors/`).
//
// Under La. Const. art. VII, § 24, each Louisiana parish elects an Assessor for a four-year term.
// Reads only the parish heading (`<h3>`) and assessor line (`<h4>`, ending in `- Assessor`) from
// each `.et_pb_text_inner` block; street addresses, P.O. boxes, phones, faxes, emails, and chief
// deputy lines are never parsed or retained, and every emitted row passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['la-laa-assessors'] as const;

export const LA_LAA_ASSESSORS_URL = 'https://www.louisianaassessors.org/about-assessors/';
export const LA_LAA_MIN_PARISHES = 60;

export const LA_LAA_ASSESSORS: DirectorySource = {
  key: 'la-laa-assessors',
  state: 'LA',
  name: "Louisiana Assessors' Association (LAA) Parish Assessors Directory",
  publisher: "Louisiana Assessors' Association",
  url: LA_LAA_ASSESSORS_URL,
  hosts: ['www.louisianaassessors.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public single-page directory of sitting elected Parish Assessors across all 64 Louisiana parishes. Reads only parish headings and assessor names; addresses, phones, faxes, emails, and chief deputies are discarded at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const PARISH_CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  desoto: 'De Soto Parish',
  'de soto': 'De Soto Parish',
  'de soto parish': 'De Soto Parish',
  'desoto parish': 'De Soto Parish',
  'east baton rouge parish': 'East Baton Rouge Parish',
  'east carroll parish': 'East Carroll Parish',
  'east feliciana parish': 'East Feliciana Parish',
  'jefferson davis parish': 'Jefferson Davis Parish',
  'la salle parish': 'LaSalle Parish',
  'lasalle parish': 'LaSalle Parish',
  'red river parish': 'Red River Parish',
  'st bernard parish': 'St. Bernard Parish',
  'st. bernard parish': 'St. Bernard Parish',
  'st charles parish': 'St. Charles Parish',
  'st. charles parish': 'St. Charles Parish',
  'st helena parish': 'St. Helena Parish',
  'st. helena parish': 'St. Helena Parish',
  'st james parish': 'St. James Parish',
  'st. james parish': 'St. James Parish',
  'st john the baptist parish': 'St. John the Baptist Parish',
  'st. john the baptist parish': 'St. John the Baptist Parish',
  'st landry parish': 'St. Landry Parish',
  'st. landry parish': 'St. Landry Parish',
  'st martin parish': 'St. Martin Parish',
  'st. martin parish': 'St. Martin Parish',
  'st mary parish': 'St. Mary Parish',
  'st. mary parish': 'St. Mary Parish',
  'st tammany parish': 'St. Tammany Parish',
  'st. tammany parish': 'St. Tammany Parish',
  'west baton rouge parish': 'West Baton Rouge Parish',
  'west carroll parish': 'West Carroll Parish',
  'west feliciana parish': 'West Feliciana Parish',
};

const PARISH_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+Parish$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|assessor|parish|deputy|chief)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CLA|CLDA|CPA|CFE|CAE|MBA|MPA|JD|Esq\.?))+$/iu;

function canonicalLaParish(raw: string): string | null {
  const cleaned = words(raw);
  const override = PARISH_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  if (!/\bParish$/iu.test(cleaned)) return null;
  return PARISH_NAME_RE.test(cleaned) ? cleaned : null;
}

/** Maps a Louisiana LAA Parish Assessor row to its canonical Louisiana template title. */
export function laLaaAssessorTitle(unitName: string, role: string): string | null {
  if (role !== 'Assessor') return null;
  if (!PARISH_NAME_RE.test(unitName)) return null;
  return `${unitName} Assessor`;
}

function cleanAssessorName(rawHeading: string): string | null {
  // Normalize doubled single-quotes (`''Jimbo''`) used for nicknames in LAA directory entries.
  const normalized = words(rawHeading)
    .replace(/''([^']+)''/gu, '"$1"')
    .replace(/\s*[-–—]\s*(?:Parish\s+)?Assessor.*$/iu, '')
    .replace(CREDENTIAL_RE, '')
    .trim();
  if (normalized === '' || BLOCKED_NAME_RE.test(normalized)) return null;
  return normalized;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the Louisiana Assessors' Association directory HTML into `DirectoryRow` entries.
 * Returns null if parish blocks are absent or fewer than `minParishes` parishes parse cleanly.
 */
export function parseLaLaaAssessorsHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minParishes: number | null = LA_LAA_MIN_PARISHES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const headings = $('h3').toArray();
  if (headings.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const h3 of headings) {
    const parish = canonicalLaParish($(h3).text());
    if (parish === null) continue;

    // Look for the immediately following `<h4>` (or sibling within the same `.et_pb_text_inner`).
    let rawAssessor = '';
    const nextH4 = $(h3).nextAll('h4').first();
    if (nextH4.length > 0) {
      rawAssessor = words(nextH4.text());
    } else {
      const parentH4 = $(h3).parent().find('h4').first();
      if (parentH4.length > 0) rawAssessor = words(parentH4.text());
    }

    const cleanedName = cleanAssessorName(rawAssessor);
    if (cleanedName === null) {
      unread.push(`${parish} | ${rawAssessor}`);
      continue;
    }

    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${parish} | ${cleanedName}`);
      continue;
    }

    const dedupKey = parish.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: LA_LAA_ASSESSORS.key,
        unit: { state: 'LA', name: parish, kind: 'county', county: null },
        officeTitle: 'Assessor',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${parish} | Assessor | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minParishes !== null && rawRows.length < minParishes) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Louisiana Assessors' Association Parish Assessors directory. */
export async function readLaLaaAssessors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = LA_LAA_ASSESSORS.key;
  const page = await fetchBody(ctx, LA_LAA_ASSESSORS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'LA',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseLaLaaAssessorsHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
