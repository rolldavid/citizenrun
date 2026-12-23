// New Mexico sitting elected County Assessors, Sheriffs, Treasurers, and Probate Judges from the
// New Mexico Counties Member Directory (`https://www.nmcounties.org/member-directory/`).
//
// Reads the four position-filtered directory views (`assessor`, `sheriff`, `treasurer`,
// `probate-judge`) across all 33 New Mexico counties, complementing County Commissioners and
// County Clerks read by existing directories. Extracts only each official's name (`h3`), position
// text, and county badge (`span.type`); telephone and email links are ignored at parse, and every
// emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['nm-counties-officers'] as const;

export const NM_COUNTIES_OFFICERS_ORIGIN = 'https://www.nmcounties.org';
export const NM_COUNTIES_OFFICERS_BASE = `${NM_COUNTIES_OFFICERS_ORIGIN}/member-directory/`;
export const NM_COUNTIES_OFFICERS_MIN_ROWS = 100;

export const NM_COUNTIES_OFFICERS: DirectorySource = {
  key: 'nm-counties-officers',
  state: 'NM',
  name: 'New Mexico Counties Member Directory (County Officers)',
  publisher: 'New Mexico Counties',
  url: NM_COUNTIES_OFFICERS_BASE,
  hosts: ['www.nmcounties.org'],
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
    'Sitting elected New Mexico County Assessors, Sheriffs, Treasurers, and Probate Judges across all 33 New Mexico counties from New Mexico Counties; telephone and email links are discarded at parse.',
};

type NmOfficerOffice = 'Assessor' | 'Sheriff' | 'Treasurer' | 'Probate Judge';

const POSITION_SPECS: readonly {
  readonly slug: string;
  readonly officeTitle: NmOfficerOffice;
  readonly acceptRe: RegExp;
  readonly rejectRe: RegExp;
}[] = [
  {
    slug: 'assessor',
    officeTitle: 'Assessor',
    acceptRe: /\bAssessor\b/iu,
    rejectRe: /\b(?:Chief\s+Deputy|Deputy|Assistant|Appraiser|Staff|Interim|Acting)\b/iu,
  },
  {
    slug: 'sheriff',
    officeTitle: 'Sheriff',
    acceptRe: /\bSheriff\b/iu,
    rejectRe:
      /\b(?:Undersheriff|Chief\s+Deputy|Deputy|Assistant|Captain|Lieutenant|Interim|Acting)\b/iu,
  },
  {
    slug: 'treasurer',
    officeTitle: 'Treasurer',
    acceptRe: /\bTreasurer\b/iu,
    rejectRe: /\b(?:Chief\s+Deputy|Deputy|Assistant|Staff|Interim|Acting)\b/iu,
  },
  {
    slug: 'probate-judge',
    officeTitle: 'Probate Judge',
    acceptRe: /\bProbate\s+Judge\b/iu,
    rejectRe: /\b(?:Deputy|Clerk|Assistant|Interim|Acting)\b/iu,
  },
];

const MAX_HTML_BYTES = 2_000_000;
const MAX_PAGES_PER_POSITION = 10;
const IsoDateSchema = z.iso.date();

const HONORIFIC_PREFIX = /^(?:Hon(?:orable)?\.?|Sheriff|Judge|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|elect|none|n\/a|unknown|office)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Normalizes a New Mexico county badge into canonical `<Name> County`. */
export function normalizeNmOfficerCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || /^NMAC$/iu.test(cleaned)) return null;
  if (/^Do[nñ]a\s+Ana$/iu.test(cleaned)) return 'Doña Ana County';
  if (/^De\s*Baca$/iu.test(cleaned)) return 'De Baca County';
  if (!/^[\p{L}][\p{L} .'-]{1,40}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Maps a New Mexico county officer row to its exact canonical template title. */
export function nmCountiesOfficerTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith(' County')) return null;
  if (
    role === 'Assessor' ||
    role === 'Sheriff' ||
    role === 'Treasurer' ||
    role === 'Probate Judge'
  ) {
    return `${unitName} ${role}`;
  }
  return null;
}

/** Parses one paginated New Mexico Counties position-filtered HTML page. */
export function parseNmCountiesOfficersPage(
  html: string,
  officeTitle: NmOfficerOffice,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly nextUrl: string | null;
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const spec = POSITION_SPECS.find((s) => s.officeTitle === officeTitle);
  if (spec === undefined) return null;

  const $ = load(html);
  const blocks = $('.directory-block').toArray();
  if (blocks.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const block of blocks) {
    const nameRaw = words($(block).find('h3').first().text());
    if (nameRaw === '') {
      unread.push('missing_name');
      continue;
    }

    const types = $(block)
      .find('span.type')
      .toArray()
      .map((el) => words($(el).text()))
      .filter((t) => t !== '');
    const countyBadge = types.find((t) => /\bCounty$/iu.test(t));
    const county = countyBadge ? normalizeNmOfficerCounty(countyBadge) : null;
    if (county === null) {
      unread.push(`missing_county:${nameRaw}`);
      continue;
    }

    // Read only the first text line before `<br>` inside the detail `<p>`, ignoring tel/mailto links.
    const detailP = $(block)
      .find('p')
      .toArray()
      .find((el) => $(el).find('span.type').length > 0);
    const rawDetailHtml = detailP ? ($(detailP).html() ?? '') : '';
    const firstSegmentHtml = rawDetailHtml.split(/<br\s*\/?>/iu)[0] ?? '';
    const roleLine = words(load(`<span>${firstSegmentHtml}</span>`).text());

    if (roleLine !== '' && (spec.rejectRe.test(roleLine) || !spec.acceptRe.test(roleLine))) {
      unread.push(`${county} | excluded_role:${roleLine}`);
      continue;
    }

    const strippedName = normalizeGenerationalSuffix(words(nameRaw.replace(HONORIFIC_PREFIX, '')));
    if (strippedName === '' || NON_INCUMBENT.test(strippedName)) {
      unread.push(`${county} | non_sitting`);
      continue;
    }

    const holder = holderName(strippedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(strippedName, holder)
    ) {
      unread.push(`${county} | invalid_name:${strippedName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: NM_COUNTIES_OFFICERS.key,
        unit: { state: 'NM', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  let nextUrl: string | null = null;
  const nextHref = $('.pagination .nav-previous a[href]').first().attr('href');
  if (nextHref) {
    try {
      const resolved = new URL(nextHref, NM_COUNTIES_OFFICERS_BASE);
      if (resolved.origin === NM_COUNTIES_OFFICERS_ORIGIN) {
        nextUrl = resolved.href;
      }
    } catch {
      nextUrl = null;
    }
  }

  return { rows, unread, nextUrl };
}

/** Fetches and parses all sitting New Mexico Assessors, Sheriffs, Treasurers, and Probate Judges. */
export async function readNmCountiesOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NM_COUNTIES_OFFICERS.key;
  const allRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let documents = 0;
  let unread = 0;

  for (const spec of POSITION_SPECS) {
    let url: string | null = `${NM_COUNTIES_OFFICERS_BASE}?_sft_directory_position=${spec.slug}`;
    const visited = new Set<string>();
    let pageCount = 0;

    while (url !== null && pageCount < MAX_PAGES_PER_POSITION) {
      if (visited.has(url)) break;
      visited.add(url);
      pageCount += 1;
      documents += 1;

      const file = await fetchBody(ctx, url, {
        class: 'adapter',
        maxBytes: MAX_HTML_BYTES,
        state: 'NM',
      });
      if (file.kind !== 'ok') return readFailure(directory, file);
      const html = new TextDecoder('utf-8').decode(file.bytes);
      const parsed = parseNmCountiesOfficersPage(html, spec.officeTitle, {
        sourceUrl: file.finalUrl,
        readOn: ctx.today,
      });
      if (parsed === null) {
        return { kind: 'format', directory, url: file.finalUrl };
      }

      unread += parsed.unread.length;
      for (const row of parsed.rows) {
        const key = `${row.unit.name.toLowerCase()}|${row.officeTitle ?? ''}`;
        if (seen.has(key)) continue;
        seen.add(key);
        allRows.push(row);
      }

      url = parsed.nextUrl;
    }
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}`,
    ),
  );

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length < NM_COUNTIES_OFFICERS_MIN_ROWS) {
    return { kind: 'format', directory, url: NM_COUNTIES_OFFICERS_BASE };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
