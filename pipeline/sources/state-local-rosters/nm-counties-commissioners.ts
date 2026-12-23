// New Mexico County Commissioners from the New Mexico Counties Member Directory
// (`https://www.nmcounties.org/member-directory/?_sft_directory_position=commissioner`).
//
// Reads only each commissioner's name (`h3`), district/role line (first text segment of `<p>`),
// and county taxonomy badge (`span.type`) across paginated directory pages. All `tel:` and
// `mailto:` links are ignored at parse, and every emitted row passes `cleanRows`.
import { load } from 'cheerio';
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

export const NM_COUNTIES_ORIGIN = 'https://www.nmcounties.org';
export const NM_COUNTIES_COMMISSIONERS_URL = `${NM_COUNTIES_ORIGIN}/member-directory/?_sft_directory_position=commissioner`;

export const NM_COUNTIES_COMMISSIONERS: DirectorySource = {
  key: 'nm-counties-commissioners',
  state: 'NM',
  name: 'New Mexico Counties Member Directory (County Commissioners)',
  publisher: 'New Mexico Counties',
  url: NM_COUNTIES_COMMISSIONERS_URL,
  hosts: ['www.nmcounties.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'role', 'holder', 'selection'],
  notes:
    'Sitting elected New Mexico County Commissioners with district assignments across all 33 New Mexico counties from New Mexico Counties; telephone and email links are dropped at parse.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PAGES = 25;

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|elect|deputy|assistant|manager|clerk|attorney|none|n\/a|unknown)\b/iu;

const HONORIFIC_PREFIX = /^(?:Hon\.?|Commissioner|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

/** Normalizes a New Mexico county name from the directory badge into canonical `<Name> County`. */
export function normalizeNmCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '' || /^NMAC$/iu.test(cleaned)) return null;
  if (/^Dona\s+Ana$/iu.test(cleaned)) return 'Doña Ana County';
  if (/^DeBaca$/iu.test(cleaned)) return 'De Baca County';
  if (!/^[\p{L}][\p{L} .'-]{1,40}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Extracts a `District N` seat label and optional chair role from a commissioner subtitle line. */
export function parseNmCommissionerRole(rawLine: string): {
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  const line = words(rawLine);
  if (line === '' || !/\b(?:Commissioner|Councilor|Council\s+Member|Chair)/iu.test(line)) {
    return null;
  }
  if (NON_INCUMBENT.test(line)) return null;

  const distMatch = /\b(?:District|Dist\.?)\s*#?\s*(\d+)\b/iu.exec(line);
  const seat = distMatch?.[1] ? `District ${String(Number(distMatch[1]))}` : null;

  let role: string | null = null;
  if (/\bVice[-\s]?Chair(?:man|woman|person)?\b/iu.test(line)) role = 'Vice Chair';
  else if (/\bChair(?:man|woman|person)?\b/iu.test(line)) role = 'Chair';

  return { seat, role };
}

/** Parses one paginated New Mexico Counties commissioner page into `DirectoryRow` records. */
export function parseNmCountiesCommissionersPage(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly nextUrl: string | null;
} | null {
  const $ = load(html);
  const blocks = $('.directory-block');
  if (blocks.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  blocks.each((_, block) => {
    const nameRaw = words($(block).find('h3').first().text());
    if (nameRaw === '') {
      unread += 1;
      return;
    }

    // County name is rendered in the first `<span class="type">` matching a county.
    const types = $(block)
      .find('span.type')
      .toArray()
      .map((el) => words($(el).text()))
      .filter((t) => t !== '');

    const countyType = types.find((t) => /\bCounty$/iu.test(t));
    const county = countyType ? normalizeNmCounty(countyType) : null;
    if (county === null) {
      unread += 1;
      return;
    }

    // Read only the first text line before `<br>` inside the detail `<p>` — never touch `<a>` phone/email links.
    const detailP = $(block)
      .find('p')
      .toArray()
      .find((el) => $(el).find('span.type').length > 0);
    const rawDetailHtml = detailP ? ($(detailP).html() ?? '') : '';
    const firstSegmentHtml = rawDetailHtml.split(/<br\s*\/?>/iu)[0] ?? '';
    const roleLine = words(load(firstSegmentHtml).text());
    const parsedRole = parseNmCommissionerRole(roleLine);
    if (parsedRole === null) {
      unread += 1;
      return;
    }

    const strippedName = words(nameRaw.replace(HONORIFIC_PREFIX, ''));
    if (strippedName === '' || NON_INCUMBENT.test(strippedName)) {
      unread += 1;
      return;
    }

    const holder = holderName(strippedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(strippedName, holder)
    ) {
      unread += 1;
      return;
    }

    // Los Alamos County is a consolidated county governed by a 7-member County Council.
    const isLosAlamos = county === 'Los Alamos County';
    const bodyName = isLosAlamos ? 'County Council' : 'Board of County Commissioners';

    rawRows.push(
      directoryRow({
        directory: NM_COUNTIES_COMMISSIONERS.key,
        unit: { state: 'NM', name: county, kind: 'county', county: null },
        officeTitle: bodyName,
        bodyName,
        seat: parsedRole.seat,
        role: parsedRole.role,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${roleLine} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  });

  // Search & Filter Pro places the forward ">" link inside `.pagination .nav-previous a[href]`.
  let nextUrl: string | null = null;
  const nextHref = $('.pagination .nav-previous a[href]').first().attr('href');
  if (nextHref) {
    try {
      const resolved = new URL(nextHref, NM_COUNTIES_COMMISSIONERS_URL);
      if (
        resolved.origin === NM_COUNTIES_ORIGIN &&
        resolved.pathname.startsWith('/member-directory')
      ) {
        if (!resolved.searchParams.has('_sft_directory_position')) {
          resolved.searchParams.set('_sft_directory_position', 'commissioner');
        }
        nextUrl = resolved.toString();
      }
    } catch {
      nextUrl = null;
    }
  }

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread, nextUrl };
}

/** Fetches and parses all pages of sitting New Mexico County Commissioners. */
export async function readNmCountiesCommissioners(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NM_COUNTIES_COMMISSIONERS.key;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const visited = new Set<string>();
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;
  let nextUrl: string | null = NM_COUNTIES_COMMISSIONERS_URL;

  for (let page = 0; page < MAX_PAGES && nextUrl !== null; page += 1) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'NM',
    });
    if (file.kind !== 'ok') {
      if (documents === 0) return readFailure(directory, file);
      break;
    }

    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseNmCountiesCommissionersPage(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      if (documents === 1) return { kind: 'format', directory, url: file.finalUrl };
      break;
    }

    droppedContact += parsed.droppedContact;
    unread += parsed.unread;
    for (const row of parsed.rows) {
      const key = `${row.unit.name.toLowerCase()}|${(row.holder?.full ?? '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      rows.push(row);
    }
    nextUrl = parsed.nextUrl;
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: NM_COUNTIES_COMMISSIONERS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, documents, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
