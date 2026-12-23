// Tennessee Municipal Mayors from the University of Tennessee Municipal Technical
// Advisory Service (MTAS) directory (`https://www.mtas.tennessee.edu/mayors`).
//
// Reads only the municipality heading and the card-front official name and position
// (`.card-profile__name`, `.card-profile__position`) across all paginated views.
// Modal `<dialog>` contact blocks (phone, email, address) are never parsed, and every
// emitted row passes `cleanRows`.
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

export const TN_MTAS_ORIGIN = 'https://www.mtas.tennessee.edu';
export const TN_MTAS_MAYORS_URL = `${TN_MTAS_ORIGIN}/mayors`;

export const TN_MTAS_MAYORS: DirectorySource = {
  key: 'tn-mtas-mayors',
  state: 'TN',
  name: 'Tennessee MTAS Municipal Mayors Directory',
  publisher: 'University of Tennessee Municipal Technical Advisory Service',
  url: TN_MTAS_MAYORS_URL,
  hosts: ['www.mtas.tennessee.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mtas.tennessee.edu/disclaimer',
    sentence:
      'State university public service directory; the disclaimer and privacy statement state no restriction on automated reading or reuse of public municipal listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Sitting elected Tennessee municipal mayors across all Tennessee cities and towns from UT MTAS; modal contact blocks (phones, emails, addresses) are never read.',
};

const MAX_HTML_BYTES = 2_000_000;
const MAX_PAGES = 10;

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|pro[-\s]?tem|vice\s+mayor|deputy|assistant|tbd|pending|retired|former|resigned|deceased|elect|none|n\/a|unknown)\b/iu;

const HONORIFIC_PREFIX = /^(?:Hon\.?|Mayor|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;

/** Extracts the Drupal Views next-page URL from an MTAS directory page. */
export function nextMtasPageUrl(html: string, baseUrl: string): string | null {
  const $ = load(html);
  const href = $('nav.pager li.pager__item--next a[href], a[rel="next"]').first().attr('href');
  if (!href) return null;
  try {
    const resolved = new URL(href, baseUrl);
    if (resolved.origin !== TN_MTAS_ORIGIN) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/** Parses one paginated MTAS Mayors HTML view into `DirectoryRow` entries. */
export function parseTnMtasMayorsPage(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
  readonly nextUrl: string | null;
} | null {
  const $ = load(html);
  const sections = $('div.aggregate__items.official-items');
  if (sections.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  sections.each((_, section) => {
    const cityHeading = words($(section).children('h2').first().text());
    if (cityHeading === '') return;

    $(section)
      .find('.card-profile')
      .each((__, card) => {
        const nameRaw = words($(card).find('.card-profile__name').first().text());
        const posRaw = words($(card).find('.card-profile__position').first().text());
        if (nameRaw === '' || posRaw === '') {
          unread += 1;
          return;
        }

        // Only keep sitting regular Mayors (e.g. "Mayor, Alamo" or "City Mayor, ...").
        const rolePart = words(posRaw.split(',')[0] ?? '');
        if (!/^(?:City\s+|Town\s+|Metro\s+)?Mayor$/iu.test(rolePart)) {
          unread += 1;
          return;
        }

        const stripped = words(nameRaw.replace(HONORIFIC_PREFIX, ''));
        if (stripped === '' || NON_INCUMBENT.test(stripped) || NON_INCUMBENT.test(posRaw)) {
          unread += 1;
          return;
        }

        const holder = holderName(stripped);
        if (
          holder === null ||
          holder.first === null ||
          holder.last === null ||
          hasUnsafeComma(stripped, holder)
        ) {
          unread += 1;
          return;
        }

        rawRows.push(
          directoryRow({
            directory: TN_MTAS_MAYORS.key,
            unit: { state: 'TN', name: cityHeading, kind: 'municipality', county: null },
            officeTitle: 'Mayor',
            holder,
            selection: 'elected',
            sourceUrl: opts.sourceUrl,
            quote: `${cityHeading} | ${posRaw} | ${holder.full}`,
            readOn: opts.readOn,
          }),
        );
      });
  });

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    nextUrl: nextMtasPageUrl(html, opts.sourceUrl),
  };
}

/** Fetches and parses all pages of sitting Tennessee Municipal Mayors from UT MTAS. */
export async function readTnMtasMayors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_MTAS_MAYORS.key;
  const rows: DirectoryRow[] = [];
  const seenCities = new Set<string>();
  const visited = new Set<string>();
  let documents = 0;
  let droppedContact = 0;
  let unread = 0;
  let nextUrl: string | null = TN_MTAS_MAYORS_URL;

  for (let page = 0; page < MAX_PAGES && nextUrl !== null; page += 1) {
    if (visited.has(nextUrl)) break;
    visited.add(nextUrl);

    const file = await fetchBody(ctx, nextUrl, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'TN',
    });
    if (file.kind !== 'ok') {
      if (documents === 0) return readFailure(directory, file);
      break;
    }

    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseTnMtasMayorsPage(html, {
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
      const key = row.unit.name.toLowerCase();
      if (seenCities.has(key)) continue;
      seenCities.add(key);
      rows.push(row);
    }
    nextUrl = parsed.nextUrl;
  }

  if (rows.length === 0) {
    return { kind: 'format', directory, url: TN_MTAS_MAYORS_URL };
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
