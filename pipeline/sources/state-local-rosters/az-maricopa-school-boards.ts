// Maricopa County public school district governing board links from the Maricopa County School
// Superintendent Governing Board Directory (`https://schoolsup.org/governing-board-directory`).
//
// Reads each district card (`li.gb-card`), taking only the district name, district type subtitle,
// and the `Governing Board` (`a.gb-btn.primary`) and `District website` (`a.gb-site`) URLs so
// governing-body discovery can pass the governing board page straight to the body page reader.
// Agenda vendor links (BoardDocs, Diligent) and any contact data are ignored, and every emitted
// row passes `cleanRows`.
import { load } from 'cheerio';
import { z } from 'zod';
import { forbiddenPlatformOf } from '../../crawl/registry-schema.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['az-maricopa-school-boards'] as const;

export const AZ_MARICOPA_SCHOOL_BOARDS_URL = 'https://schoolsup.org/governing-board-directory';

export const AZ_MARICOPA_SCHOOL_BOARDS: DirectorySource = {
  key: 'az-maricopa-school-boards',
  state: 'AZ',
  name: 'Maricopa County School Superintendent — Governing Board Directory',
  publisher: 'Maricopa County School Superintendent',
  url: AZ_MARICOPA_SCHOOL_BOARDS_URL,
  hosts: ['schoolsup.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-26',
  },
  fields: ['unitSite', 'bodyPage'],
  notes:
    'Official Maricopa County School Superintendent directory linking the governing board page and district website of all 57 Maricopa County public school districts. Discards agenda-vendor links and any contact details.',
};

const MAX_BYTES = 1_500_000;
const MIN_EXPECTED_ROWS = 40;
const IsoDateSchema = z.iso.date();

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'schoolsup.org',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
  'youtu.be',
  'google.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function isDisallowedHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (forbiddenPlatformOf(lower) !== null) return true;
  for (const blocked of BLOCKED_HOSTS) {
    if (lower === blocked || lower.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function validatedBoardUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  if (isDisallowedHost(parsed.hostname)) return null;
  return url;
}

function validatedSiteOrigin(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const parsed = new URL(url);
  if (isDisallowedHost(parsed.hostname)) return null;
  return `${parsed.origin}/`;
}

/**
 * Builds the Census-compatible Arizona school district name from a Maricopa directory card's
 * heading (`h3.gb-name`), subtitle (`p.gb-sub`), and card type (`data-type`).
 */
export function normalizeMaricopaSchoolName(
  rawName: string,
  rawSub: string,
  dataType: string,
): string | null {
  const name = words(rawName)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .trim();
  const sub = words(rawSub);
  if (name === '') return null;

  const type = dataType.toLowerCase();
  if (type === 'cted' || /career\s*(?:&|and)\s*technical/iu.test(sub)) {
    if (/^east valley institute of technology$/iu.test(name)) {
      return 'East Valley Institute of Technology District';
    }
    return name;
  }
  if (type === 'elem' || /^elementary\s+school\s+district\b/iu.test(sub)) {
    return /\belementary\b/iu.test(name) ? name : `${name} Elementary School District`;
  }
  if (type === 'hs' || /^high\s+school\s+district\b/iu.test(sub)) {
    return /\bhigh\s+school\b/iu.test(name) ? name : `${name} High School District`;
  }
  if (type === 'unif' || /^unified\s+school\s+district\b/iu.test(sub)) {
    return /\bunified\b/iu.test(name) ? name : `${name} Unified School District`;
  }
  return name;
}

/** Parses the Maricopa County Governing Board Directory HTML into school district link rows. */
export function parseAzMaricopaSchoolBoardsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('li.gb-card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const dataType = words(card.attr('data-type') ?? '');
    const rawName = words(card.find('h3.gb-name').first().text());
    const rawSub = words(card.find('p.gb-sub').first().text());
    const districtName = normalizeMaricopaSchoolName(rawName, rawSub, dataType);
    if (districtName === null) {
      unread.push('missing_district_name');
      continue;
    }

    const dedupKey = districtName.toLowerCase();
    if (seen.has(dedupKey)) continue;

    const boardHref = card.find('a.gb-btn.primary').first().attr('href');
    const siteHref = card.find('a.gb-site').first().attr('href');
    const bodyPage = validatedBoardUrl(boardHref);
    const unitSite =
      bodyPage !== null ? `${new URL(bodyPage).origin}/` : validatedSiteOrigin(siteHref);

    if (unitSite === null) {
      unread.push(`${districtName} | no_allowed_url`);
      continue;
    }

    seen.add(dedupKey);
    rows.push(
      directoryRow({
        directory: AZ_MARICOPA_SCHOOL_BOARDS.key,
        unit: { state: 'AZ', name: districtName, kind: 'school_district', county: 'Maricopa' },
        unitSite,
        bodyPage,
        sourceUrl: source.sourceUrl,
        quote:
          bodyPage !== null
            ? `${districtName} | Governing Board: ${bodyPage}`
            : `${districtName} | District website: ${unitSite}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

/** Reads the Maricopa County School Superintendent Governing Board Directory through the fetcher. */
export async function readAzMaricopaSchoolBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_MARICOPA_SCHOOL_BOARDS.key;
  const file = await fetchBody(ctx, AZ_MARICOPA_SCHOOL_BOARDS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AZ',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAzMaricopaSchoolBoardsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < MIN_EXPECTED_ROWS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length < MIN_EXPECTED_ROWS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
