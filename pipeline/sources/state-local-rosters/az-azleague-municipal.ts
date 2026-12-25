// Arizona sitting elected municipal Mayors, Vice Mayors, and Council Members from the League of
// Arizona Cities and Towns Local Government Directory (`https://lgd.azleague.org/`).
//
// Reads the two title-filtered public directory search pages (`?post_type=gov&s=Mayor` and
// `?post_type=gov&s=Councilmember`), covering all 91 incorporated Arizona cities and towns.
// Extracts only the official's name, municipal title/role, municipality name, and optional term
// expiration year (`YYYY`). Email addresses and contact links are never parsed or retained, and
// every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['az-azleague-municipal'] as const;

export const AZ_LGD_ORIGIN = 'https://lgd.azleague.org';
export const AZ_LGD_MAYORS_URL = `${AZ_LGD_ORIGIN}/?post_type=gov&s=Mayor`;
export const AZ_LGD_COUNCIL_URL = `${AZ_LGD_ORIGIN}/?post_type=gov&s=Councilmember`;
export const AZ_LGD_MIN_ROWS = 400;

export const AZ_AZLEAGUE_MUNICIPAL: DirectorySource = {
  key: 'az-azleague-municipal',
  state: 'AZ',
  name: 'League of Arizona Cities and Towns Local Government Directory',
  publisher: 'League of Arizona Cities and Towns',
  url: `${AZ_LGD_ORIGIN}/`,
  hosts: ['lgd.azleague.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'termEnd', 'selection'],
  notes:
    'Public statewide directory of sitting elected mayors, vice mayors, and council members across all 91 incorporated Arizona cities and towns from the League of Arizona Cities and Towns. Reads only official name, title, municipality, and term expiration year; mailto links are discarded at parse.',
};

const MAX_HTML_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:The\s+Hon(?:orable)?\.?|Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Jr\.?|Sr\.?|II|III|IV|V))$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|temporary|pending|none|tbd|open|office|position|mayor|council|seat)\b/iu;

const TITLE_OF_MUNI_RE =
  /^(Mayor|Vice\s+Mayor|Council\s*member|Council\s+Member|Councilman|Councilwoman|Councilperson)\s+of\s+([A-Za-z][A-Za-z .'-]{1,45})$/iu;
const TERM_EXPIRES_RE = /\bTerm\s+Expires:\s*(20\d\d)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one League of Arizona Cities and Towns Local Government Directory search-results page
 * (`?post_type=gov&s=Mayor` or `?post_type=gov&s=Councilmember`) into `DirectoryRow` entries.
 */
export function parseAzLeaguePageHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const items = $('div.titleResults div.title').toArray();
  if (items.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of items) {
    const card = $(el);
    const rawNameLine = words(card.find('div.name strong, div.name').first().text());
    if (rawNameLine === '') {
      unread.push('missing_name');
      continue;
    }

    // Clone the card, remove name block and all links (mailto emails) so only the role & term lines remain.
    const clone = card.clone();
    clone.find('div.name, a, script, style').remove();
    const bodyHtml = clone.html() ?? '';
    const lines = bodyHtml
      .split(/<br\s*\/?>|<hr\s*\/?>/iu)
      .map((seg) => words(load(`<span>${seg}</span>`).text()))
      .filter((line) => line !== '');

    const titleLine = lines.find((line) => TITLE_OF_MUNI_RE.test(line));
    if (titleLine === undefined) {
      unread.push(`unrecognized_title:${rawNameLine}`);
      continue;
    }

    const titleMatch = TITLE_OF_MUNI_RE.exec(titleLine);
    const rawPos = titleMatch?.[1];
    const rawMuni = titleMatch?.[2];
    if (rawPos === undefined || rawMuni === undefined) {
      unread.push(`unparseable_title:${titleLine}`);
      continue;
    }

    const municipality = words(rawMuni).replace(/^Builhead\s+City$/iu, 'Bullhead City');
    const strippedName = normalizeGenerationalSuffix(words(rawNameLine.replace(HONORIFIC_RE, '')));
    const checkBase = strippedName.replace(CREDENTIAL_RE, '').trim();
    if (checkBase === '' || BLOCKED_NAME_RE.test(checkBase)) {
      unread.push(`${municipality} | non_sitting`);
      continue;
    }

    const holder = holderName(strippedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(strippedName, holder)
    ) {
      unread.push(`${municipality} | invalid_name:${strippedName}`);
      continue;
    }

    const termLine = lines.find((line) => TERM_EXPIRES_RE.test(line));
    const termYear = termLine ? (TERM_EXPIRES_RE.exec(termLine)?.[1] ?? null) : null;

    const isMayor = /^Mayor$/iu.test(rawPos);
    const isViceMayor = /^Vice\s+Mayor$/iu.test(rawPos);
    const officeTitle = isMayor ? 'Mayor' : 'Council Member';
    const bodyName = isMayor ? null : 'City Council';
    const role = isViceMayor ? 'Vice Mayor' : null;
    const quoteParts = [municipality, words(rawPos), holder.full];
    if (termYear !== null) quoteParts.push(`Term Expires: ${termYear}`);

    rows.push(
      directoryRow({
        directory: AZ_AZLEAGUE_MUNICIPAL.key,
        unit: { state: 'AZ', name: municipality, kind: 'municipality', county: null },
        officeTitle,
        bodyName,
        holder,
        role,
        termEnd: termYear,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread };
}

/** Fetches and parses all sitting Arizona municipal mayors, vice mayors, and council members. */
export async function readAzAzleagueMunicipal(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_AZLEAGUE_MUNICIPAL.key;
  const pageUrls = [AZ_LGD_MAYORS_URL, AZ_LGD_COUNCIL_URL] as const;
  const allRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  for (const pageUrl of pageUrls) {
    const file = await fetchBody(ctx, pageUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'AZ',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseAzLeaguePageHtml(html, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    unread += parsed.unread.length;
    for (const row of parsed.rows) {
      const dedupKey = `${row.unit.name.toLowerCase()}|${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
      if (seen.has(dedupKey)) continue;
      seen.add(dedupKey);
      allRows.push(row);
    }
  }

  allRows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.officeTitle ?? ''}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.officeTitle ?? ''}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );

  const cleaned = cleanRows(allRows);
  if (cleaned.rows.length < AZ_LGD_MIN_ROWS) {
    return { kind: 'format', directory, url: AZ_LGD_MAYORS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pageUrls.length, cleaned.droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
