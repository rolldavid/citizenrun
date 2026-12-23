// Wisconsin sitting judges from the official Wisconsin Court System website (`www.wicourts.gov`):
// - Wisconsin Supreme Court (`courts/supreme/justices/index.htm`): 7 sitting justices.
// - Wisconsin Circuit Courts (`contact/Circuit_Courts.html`): all 72 counties covering the 69
//   statutory circuit court benches (including the 3 two-county circuits: Buffalo/Pepin,
//   Florence/Forest, and Menominee/Shawano).
//
// Reads only county headings, judge names, and branch numbers. Courthouse addresses, telephone
// numbers, fax numbers, and court reporter / staff entries are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-courts-judges'] as const;

export const WI_SUPREME_URL = 'https://www.wicourts.gov/courts/supreme/justices/index.htm';
export const WI_CIRCUIT_URL = 'https://www.wicourts.gov/contact/Circuit_Courts.html';

export const WI_JUDGES: DirectorySource = {
  key: 'wi-courts-judges',
  state: 'WI',
  name: 'Wisconsin Court System: Supreme Court and Circuit Court Judges',
  publisher: 'Wisconsin Court System',
  url: WI_CIRCUIT_URL,
  hosts: ['www.wicourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.wicourts.gov/disclaimer.htm',
    sentence:
      'Wisconsin Court System disclaimer states no restriction on automated reading or civic reuse of published judicial directory pages.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Official Wisconsin Court System rosters for the Supreme Court and all 72 county circuit court benches. Parses only county headings, judge names, and branch numbers; addresses, phone/fax numbers, and court staff are omitted at parse.',
};

const MAX_HTML_BYTES = 1_500_000;
const MIN_EXPECTED_JUDGES = 220;
const IsoDateSchema = z.iso.date();

const TWO_COUNTY_CIRCUIT: Readonly<Record<string, string>> = {
  'buffalo county': 'Circuit Court Judge, Buffalo and Pepin Counties',
  'pepin county': 'Circuit Court Judge, Buffalo and Pepin Counties',
  'florence county': 'Circuit Court Judge, Florence and Forest Counties',
  'forest county': 'Circuit Court Judge, Florence and Forest Counties',
  'menominee county': 'Circuit Court Judge, Menominee and Shawano Counties',
  'shawano county': 'Circuit Court Judge, Menominee and Shawano Counties',
};

const COUNTY_SPELLING: Readonly<Record<string, string>> = {
  'fond du lac county': 'Fond du Lac County',
  'green lake county': 'Green Lake County',
  'eau claire county': 'Eau Claire County',
  'la crosse county': 'La Crosse County',
  'st. croix county': 'St. Croix County',
};

/** Maps a Wisconsin Circuit Courts county heading to its canonical `courts.yaml` office title. */
export function wiCircuitOfficeTitle(rawCounty: string): string | null {
  const county = words(rawCounty);
  if (!/^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u.test(county)) return null;
  const key = county.toLowerCase();
  const joint = TWO_COUNTY_CIRCUIT[key];
  if (joint !== undefined) return joint;
  const canonical = COUNTY_SPELLING[key] ?? county;
  return `Circuit Court Judge, ${canonical}`;
}

/** Parses `LAST[, JR.], HON. FIRST [M.] [Br N] [Rm ...]` from a Wisconsin Circuit Courts table cell. */
export function parseWiCircuitEntry(rawCell: string): {
  readonly name: string;
  readonly branch: string | null;
} | null {
  const text = words(rawCell);
  const match = /^([^,]+),\s*(?:(JR\.?|SR\.?|II|III|IV|V),\s*)?HON\.?\s+(.+)$/iu.exec(text);
  if (match === null) return null;
  const last = words(match[1] ?? '');
  const suffix = match[2] === undefined ? '' : ` ${words(match[2])}`;
  let rest = words(match[3] ?? '');
  if (last === '' || rest === '') return null;

  // Strip trailing room/courtroom/PO Box/phone/suffix annotations after Branch or standalone.
  let branch: string | null = null;
  const brMatch = /\bBr\.?\s*([1-9]\d*)\b/iu.exec(rest);
  if (brMatch !== null) {
    branch = `Branch ${brMatch[1] ?? ''}`;
    rest = words(rest.slice(0, brMatch.index));
  } else {
    rest = words(
      rest.replace(
        /\b(?:Rm|Room|Ste|Suite|Floor|Ctrm|Courtroom|Bldg|P\.?\s*O\.?\s*Box)\b.*$/iu,
        '',
      ),
    );
  }
  // Remove trailing dash notes (e.g. "- Chief Judge" or "- Presiding").
  rest = words(rest.replace(/\s*[-–—]\s*.*$/u, ''));
  if (rest === '') return null;
  return { name: `${last}${suffix}, ${rest}`, branch };
}

/** Parses the Wisconsin Supreme Court justices page into `DirectoryRow` records. */
export function parseWiSupremeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const candidates: string[] = [];
  $('.team').each((_, card) => {
    const alt = words($(card).find('img[alt]').first().attr('alt') ?? '');
    if (alt !== '') {
      candidates.push(alt);
      return;
    }
    const titleEl = $(card)
      .find('.team-title, .team-desc h3, .team-desc h4, .team-desc a')
      .first()
      .clone();
    titleEl.find('br').replaceWith(' ');
    const desc = words(titleEl.text());
    if (desc !== '') candidates.push(desc);
  });
  if (candidates.length === 0) {
    const container = $('main').length > 0 ? $('main') : $('body');
    container.find('h2, h3, h4, p, li, a').each((_, el) => {
      candidates.push(words($(el).text()));
    });
  }

  for (const text of candidates) {
    if (text === '' || text.length > 90) continue;
    const m = /^(Chief Justice|Justice)\s+([A-Z][\p{L}.'’ -]{3,70})$/u.exec(text);
    if (m === null) continue;
    const rawName = words(m[2] ?? '');
    if (rawName.split(' ').length < 2) continue;
    const role = m[1] ?? 'Justice';
    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(text);
      continue;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: WI_JUDGES.key,
        unit: { state: 'WI', name: 'Wisconsin', kind: null, county: null },
        officeTitle: 'Justice of the Wisconsin Supreme Court',
        bodyName: 'Wisconsin Supreme Court',
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: text,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Parses the Wisconsin Circuit Courts contact directory into `DirectoryRow` records. */
export function parseWiCircuitHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('a[id]').each((_, anchor) => {
    const heading = words($(anchor).children('h2').first().text());
    if (heading === '') return;
    const officeTitle = wiCircuitOfficeTitle(heading);
    if (officeTitle === null) return;

    let cur = $(anchor).next();
    while (cur.length > 0 && !(cur.is('a[id]') && cur.children('h2').length > 0)) {
      cur.find('table.group_contact_table tr').each((__, tr) => {
        const cellText = words($(tr).children('td').first().text());
        if (!/\bHON\.?\b/iu.test(cellText)) return;
        const entry = parseWiCircuitEntry(cellText);
        if (entry === null) {
          unread.push(`${heading} | ${cellText}`);
          return;
        }
        const holder = parseJudicialHolder(entry.name, { flipComma: true });
        if (holder === null) {
          unread.push(`${heading} | ${cellText}`);
          return;
        }
        const dedup = `${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(dedup)) return;
        seen.add(dedup);
        rows.push(
          directoryRow({
            directory: WI_JUDGES.key,
            unit: { state: 'WI', name: heading, kind: 'county', county: null },
            officeTitle,
            bodyName: 'Wisconsin Circuit Court',
            seat: entry.branch,
            holder,
            sourceUrl: source.sourceUrl,
            quote:
              entry.branch === null
                ? `${heading} | Hon. ${holder.full}`
                : `${heading} | Hon. ${holder.full} | ${entry.branch}`,
            readOn: source.readOn,
          }),
        );
      });
      cur = cur.next();
    }
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Wisconsin Supreme Court and Circuit Court directories. */
export async function readWiJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_JUDGES.key;
  const circuitFile = await fetchBody(ctx, WI_CIRCUIT_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'WI',
  });
  if (circuitFile.kind !== 'ok') return readFailure(directory, circuitFile);

  const circuitParsed = parseWiCircuitHtml(new TextDecoder('utf-8').decode(circuitFile.bytes), {
    sourceUrl: circuitFile.finalUrl,
    readOn: ctx.today,
  });
  if (circuitParsed === null) {
    return { kind: 'format', directory, url: circuitFile.finalUrl };
  }

  const allRows: DirectoryRow[] = [...circuitParsed.rows];
  const allUnread: string[] = [...circuitParsed.unread];
  let documents = 1;
  const failed: string[] = [];

  const supremeFile = await fetchBody(ctx, WI_SUPREME_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'WI',
  });
  if (supremeFile.kind === 'ok') {
    documents += 1;
    const supremeParsed = parseWiSupremeHtml(new TextDecoder('utf-8').decode(supremeFile.bytes), {
      sourceUrl: supremeFile.finalUrl,
      readOn: ctx.today,
    });
    if (supremeParsed !== null) {
      allRows.push(...supremeParsed.rows);
      allUnread.push(...supremeParsed.unread);
    } else {
      failed.push(WI_SUPREME_URL);
    }
  } else {
    failed.push(WI_SUPREME_URL);
  }

  const clean = cleanRows(allRows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: WI_CIRCUIT_URL };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, allUnread.length),
    refused: [],
    failed,
    unreadLines: allUnread,
  };
}
