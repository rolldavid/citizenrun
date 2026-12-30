// Forest County, Wisconsin Board of Supervisors page reader
// (`https://co.forest.wi.gov/county-board-supervisors`, 21 supervisory districts).
//
// CRITICAL GUARDS:
// - Reads visible text/card/table content ONLY and explicitly strips `<img>` tags (ignoring `alt`,
//   `title`, and `<figcaption>` text, which on the live Forest County page repeat wrong names!).
// - Strips all home street addresses, phone numbers, and email addresses at parse time.
// - Records vacant districts (e.g. Districts 14, 16, and 18) separately as `vacantDistricts` and
//   NEVER emits "Vacant" as a person holder.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import {
  directoryRow,
  holderName,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['wi-forest-supervisors'] as const;

export const WI_FOREST_SUPERVISORS_URL = 'https://co.forest.wi.gov/county-board-supervisors';
export const WI_FOREST_SEAT_COUNT = 21;
export const WI_FOREST_TERM_END = '2028-04';

export const WI_FOREST_SUPERVISORS = {
  key: SOURCE_IDS[0],
  county: 'Forest',
  countyGeoid: '55041',
  url: WI_FOREST_SUPERVISORS_URL,
  seatCount: WI_FOREST_SEAT_COUNT,
} as const;

const VACANT_RE = /^(?:vacant|vacancy|open|unfilled|none|tbd|no\s+supervisor|pending)$/iu;
const DISTRICT_RE = /\b(?:supervisory\s+)?(?:district|dist\.?)\s*(?:no\.?\s*|#)?(\d{1,2})\b/iu;
const ADDRESS_OR_CONTACT_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|[NSEW]\d{1,5}\s|p\.?o\.?\s*box|\(?\d{3}\)?[\s.-]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|email|fax)/iu;

export type ForestSupervisorsParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly vacantDistricts: readonly number[];
  readonly unreadLines: readonly string[];
};

function cleanSupervisorName(raw: string): {
  readonly holder: HolderName | null;
  readonly role: string | null;
} {
  let role: string | null = null;
  let text = words(raw);
  if (/\bvice[\s-]*chair(?:man|person)?\b/iu.test(text)) {
    role = 'Vice Chair';
    text = words(text.replace(/\s*[-–—,(]?\s*vice[\s-]*chair(?:man|person)?\s*\)?/giu, ' '));
  } else if (/\bchair(?:man|person)?\b/iu.test(text)) {
    role = 'Chair';
    text = words(text.replace(/\s*[-–—,(]?\s*chair(?:man|person)?\s*\)?/giu, ' '));
  }

  // Strip district label and any trailing street/phone fragments.
  text = words(
    text
      .replace(DISTRICT_RE, ' ')
      .split(
        /\s+\d{1,6}\s+[A-Za-z]|\s+[NSEW]\d{1,5}\s|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu,
      )[0] ?? '',
  )
    .replace(/^(?:Supervisor|Mr\.|Mrs\.|Ms\.|Dr\.)\s+/iu, '')
    .replace(/[,:;/-]+$/u, '')
    .trim();

  if (text === '' || VACANT_RE.test(text) || ADDRESS_OR_CONTACT_RE.test(text) || /\d/u.test(text)) {
    return { holder: null, role };
  }
  if (text === text.toUpperCase() && /[A-Z]{2}/u.test(text)) {
    text = normalizeCase(text);
  }
  const holder = cleanHolder(text) ?? holderName(text);
  if (holder === null || holder.first === null || holder.last === null) {
    return { holder: null, role };
  }
  if (VACANT_RE.test(holder.full)) return { holder: null, role };
  return { holder, role };
}

/**
 * Parses Forest County Board of Supervisors HTML strictly from visible text/table/card elements,
 * ignoring `<img>` alt/title attributes and `<figcaption>` elements that repeat wrong names.
 * Drops all home addresses and phones and tracks vacant districts separately.
 */
export function parseWiForestSupervisorsHtml(
  html: string,
  options: { readonly sourceUrl?: string; readonly readOn: string },
): ForestSupervisorsParseResult {
  const sourceUrl = options.sourceUrl ?? WI_FOREST_SUPERVISORS_URL;
  const $ = load(html);

  // Strip navigation, scripts, styles, and ALL images/captions so alt texts can NEVER pollute names.
  $('nav, header, footer, aside, script, style, img, picture, figure figcaption, svg').remove();

  const byDistrict = new Map<number, DirectoryRow>();
  const vacantSet = new Set<number>();
  const unreadLines: string[] = [];

  const recordDistrict = (districtNum: number, rawName: string) => {
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > WI_FOREST_SEAT_COUNT) {
      return;
    }
    if (byDistrict.has(districtNum) || vacantSet.has(districtNum)) return;

    if (VACANT_RE.test(words(rawName))) {
      vacantSet.add(districtNum);
      return;
    }

    const { holder, role } = cleanSupervisorName(rawName);
    if (holder === null) {
      unreadLines.push(`District ${String(districtNum)}: unreadable`);
      return;
    }

    const seat = `District ${String(districtNum)}`;
    const row = directoryRow({
      directory: WI_FOREST_SUPERVISORS.key,
      unit: { state: 'WI', name: 'Forest County', kind: 'county', county: 'Forest' },
      officeTitle: 'County Board Supervisor',
      bodyName: 'Board of Supervisors',
      seat,
      role,
      holder,
      selection: 'elected',
      termEnd: WI_FOREST_TERM_END,
      sourceUrl,
      quote: words(
        `Forest County Board of Supervisors | ${seat}${role ? ` | ${role}` : ''} | ${holder.full}`,
      ),
      readOn: options.readOn,
    });
    if (rowCarriesContact(row)) return;
    byDistrict.set(districtNum, row);
  };

  // 1. Parse table rows (`District N` + name cell).
  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => words($(c).text()));
    if (cells.length < 2) return;
    const rowText = cells.join(' ');
    const distMatch = DISTRICT_RE.exec(rowText);
    if (!distMatch?.[1]) return;
    const distNum = Number(distMatch[1]);
    const nonDistCells = cells.filter(
      (c) =>
        c !== '' &&
        !ADDRESS_OR_CONTACT_RE.test(c) &&
        !/^(?:district|supervisory\s+district)\s*(?:no\.?\s*|#)?\d{1,2}$/iu.test(c),
    );
    const nameCandidate = nonDistCells[0] ?? '';
    if (nameCandidate !== '') {
      recordDistrict(distNum, nameCandidate);
    }
  });

  // 2. Parse card blocks (headline = supervisor name, card body = address + `District N`).
  if (byDistrict.size === 0 && vacantSet.size === 0) {
    const cardSelectors =
      '.supervisor-card, .card, .views-row, article, .et_pb_blurb, .wp-block-column, .member-card, li';
    $(cardSelectors).each((_idx, el) => {
      const card = $(el);
      // Avoid outer wrapper elements that contain multiple districts.
      const cardText = words(card.text());
      const matches = [
        ...cardText.matchAll(/\b(?:district|dist\.?)\s*(?:no\.?\s*|#)?(\d{1,2})\b/giu),
      ];
      if (matches.length !== 1 || !matches[0]?.[1]) return;
      const distNum = Number(matches[0][1]);
      const headline = words(card.find('h1,h2,h3,h4,h5,h6,strong,.name,.title').first().text());
      if (headline !== '') {
        recordDistrict(distNum, headline);
      }
    });
  }

  const rows = [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row);
  const vacantDistricts = [...vacantSet].sort((a, b) => a - b);

  return { rows, vacantDistricts, unreadLines: withoutContact(unreadLines) };
}

/** Networked reader for the Forest County Board of Supervisors page. */
export async function readWiForestSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const directory = WI_FOREST_SUPERVISORS.key;

  const fetched = await streamTransient(ctx, WI_FOREST_SUPERVISORS_URL, 'WI', 2_000_000);
  if (fetched.kind !== 'ok') return readFailure(directory, fetched);

  const parsed = parseWiForestSupervisorsHtml(fetched.bytes.toString('utf8'), {
    sourceUrl: fetched.finalUrl,
    readOn,
  });

  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: fetched.finalUrl };
  }

  return finalizeDirectoryRead(directory, fetched.finalUrl, parsed.rows, 1, parsed.unreadLines);
}
