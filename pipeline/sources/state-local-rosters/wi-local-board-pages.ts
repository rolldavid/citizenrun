// Readers for Wisconsin Florence County town municipality pages (3 towns on the county site)
// and Wisconsin Type A Spring Election 2027 notices / non-standard-path local board pages.
//
// Enforces Wisconsin's April 20, 2027 municipal/town turnover hold (towns and villages vote
// April 6, 2027 and take office the 3rd Tuesday in April, Wis. Stat. §§ 60.30, 61.23) and gives
// dated Type A Spring Election notices precedence over undated town pages when names disagree.
// Strips all home addresses, phone numbers, and email addresses at parse time.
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
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export const SOURCE_IDS = ['wi-florence-town-pages'] as const;

export const WI_MUNICIPAL_TURNOVER_HOLD_ON = '2027-04-20';

export const WI_FLORENCE_TOWN_PAGES = {
  key: SOURCE_IDS[0],
  county: 'Florence',
  countyGeoid: '55037',
  towns: [
    {
      name: 'Aurora',
      censusKey: 'census:202832',
      url: 'https://www.florencecountywi.com/government/municipalities/?i=37b8c1a8fd8a',
    },
    {
      name: 'Commonwealth',
      censusKey: 'census:177432',
      url: 'https://www.florencecountywi.com/government/municipalities/?i=bc93992f6b36',
    },
    {
      name: 'Homestead',
      censusKey: 'census:136666',
      url: 'https://www.florencecountywi.com/government/municipalities/?i=177963234346',
    },
  ],
} as const;

const VACANT_RE = /^(?:vacant|vacancy|open|unfilled|none|n\/a|tbd|pending)$/iu;
const CONTACT_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|[NSEW]\d{1,5}\s|p\.?o\.?\s*box|\(?\d{3}\)?[\s.-]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|fax|email)/iu;

function cleanWiLocalPerson(raw: string): HolderName | null {
  const trimmed = words(
    raw.split(
      /\s+\d{1,6}\s+[A-Za-z]|\s+[NSEW]\d{1,5}\s|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu,
    )[0] ?? '',
  )
    .replace(/^(?:Mr\.|Mrs\.|Ms\.|Dr\.|Hon\.)\s+/iu, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/[,:;/-]+$/u, '')
    .trim();
  if (
    trimmed === '' ||
    VACANT_RE.test(trimmed) ||
    CONTACT_RE.test(trimmed) ||
    /\d/u.test(trimmed)
  ) {
    return null;
  }
  const normalized =
    trimmed === trimmed.toUpperCase() && /[A-Z]{2}/u.test(trimmed)
      ? normalizeCase(trimmed)
      : trimmed;
  const holder = cleanHolder(normalized) ?? holderName(normalized);
  if (holder === null || holder.first === null || holder.last === null) return null;
  if (VACANT_RE.test(holder.full)) return null;
  return holder;
}

function classifyWiTownOffice(rawTitle: string): {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly role: string | null;
} | null {
  const text = words(rawTitle);
  if (text === '') return null;
  if (
    /\b(?:clerk|treasurer|assessor|constable|appointed|building|zoning|attorney|fire|road)\b/iu.test(
      text,
    )
  ) {
    return null;
  }
  if (/\b(?:town\s+)?chair(?:man|person)?\b/iu.test(text)) {
    return { officeTitle: 'Town Board Chair', bodyName: 'Town Board', role: 'Chair' };
  }
  if (/\bsupervisor(?:\s*#?\d+)?\b/iu.test(text)) {
    return { officeTitle: 'Supervisor', bodyName: 'Town Board', role: null };
  }
  return null;
}

/**
 * Parses one Florence County municipality HTML page (Aurora, Commonwealth, or Homestead) for its
 * 3-member town board (Chair + 2 Supervisors), enforcing the April 20, 2027 turnover hold and
 * stripping all home addresses, phone numbers, and email addresses.
 */
export function parseWiFlorenceTownPageHtml(
  html: string,
  options: {
    readonly townName: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly editionDate?: string | null;
  },
): readonly DirectoryRow[] {
  if (
    options.readOn >= WI_MUNICIPAL_TURNOVER_HOLD_ON &&
    (options.editionDate == null || options.editionDate < WI_MUNICIPAL_TURNOVER_HOLD_ON)
  ) {
    return [];
  }

  const $ = load(html);
  $('nav, header, footer, aside, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();

  const record = (rawOffice: string, rawName: string) => {
    const classified = classifyWiTownOffice(rawOffice);
    if (classified === null) return;
    const holder = cleanWiLocalPerson(rawName);
    if (holder === null) return;
    const key = `${classified.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key) || rows.length >= 5) return;

    const row = directoryRow({
      directory: WI_FLORENCE_TOWN_PAGES.key,
      unit: {
        state: 'WI',
        name: options.townName,
        kind: 'town',
        county: WI_FLORENCE_TOWN_PAGES.county,
      },
      officeTitle: classified.officeTitle,
      bodyName: classified.bodyName,
      role: classified.role,
      holder,
      selection: 'elected',
      asOf: options.editionDate ?? null,
      sourceUrl: options.sourceUrl,
      quote: words(
        `Florence County Municipalities | Town of ${options.townName} | ${classified.officeTitle} | ${holder.full}`,
      ),
      readOn: options.readOn,
    });
    if (rowCarriesContact(row)) return;
    seen.add(key);
    rows.push(row);
  };

  $('table tr').each((_idx, tr) => {
    const cells = $(tr)
      .children('td,th')
      .toArray()
      .map((c) => {
        const clone = $(c).clone();
        clone.find('br').replaceWith('\n');
        return words(clone.text().replace(/\bPhone\b[\s\S]*$/iu, ''));
      });
    if (cells.length >= 2) {
      record(cells[0] ?? '', cells[1] ?? '');
    }
  });

  if (rows.length === 0) {
    const lines = $.root()
      .text()
      .split('\n')
      .map((l) => words(l))
      .filter((l) => l !== '' && !CONTACT_RE.test(l));
    for (const line of lines) {
      const m = /^([^:–—-]{3,40})\s*[:–—-]\s*(.+)$/u.exec(line);
      if (m?.[1] && m[2]) {
        record(m[1], m[2]);
      }
    }
  }

  return rows;
}

/**
 * Parses a Wisconsin Type A Spring Election Notice (listing incumbents beside each office up for
 * election on April 6, 2027) into sitting `DirectoryRow` entries, holding on April 20, 2027.
 */
export function parseWiTypeANoticeText(
  text: string,
  options: {
    readonly directory: string;
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly county: string;
    readonly noticeDate: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): readonly DirectoryRow[] {
  if (
    options.readOn >= WI_MUNICIPAL_TURNOVER_HOLD_ON &&
    options.noticeDate < WI_MUNICIPAL_TURNOVER_HOLD_ON
  ) {
    return [];
  }

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  const lines = text
    .split(/\r?\n/u)
    .map((l) => words(l))
    .filter((l) => l !== '');

  for (const line of lines) {
    const m =
      /^(Town\s+Board\s+Chair(?:man|person)?|Town\s+Chair(?:man|person)?|Town\s+Board\s+Supervisor(?:\s*#?\d+)?|Supervisor(?:\s*#?\d+)?|Village\s+President|Village\s+Trustee)\s+(?:[-–—:|]\s*)?(.+)$/iu.exec(
        line,
      );
    if (!m?.[1] || !m[2]) continue;

    const rawOffice = words(m[1]);
    const rawIncumbent = words(m[2].replace(/^incumbent\s*[:\-–—]?\s*/iu, ''));
    const holder = cleanWiLocalPerson(rawIncumbent);
    if (holder === null) continue;

    const isChair = /chair/iu.test(rawOffice);
    const isPresident = /president/iu.test(rawOffice);
    const isTrustee = /trustee/iu.test(rawOffice);
    const officeTitle = isChair
      ? 'Town Board Chair'
      : isPresident
        ? 'Village President'
        : isTrustee
          ? 'Trustee'
          : 'Supervisor';
    const bodyName = isPresident || isTrustee ? 'Village Board' : 'Town Board';
    const role = isChair ? 'Chair' : isPresident ? 'President' : null;
    const key = `${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;

    const row = directoryRow({
      directory: options.directory,
      unit: {
        state: 'WI',
        name: options.unitName,
        kind: options.unitKind,
        county: options.county,
      },
      officeTitle,
      bodyName,
      role,
      holder,
      selection: 'elected',
      termEnd: '2027-04-20',
      asOf: options.noticeDate,
      sourceUrl: options.sourceUrl,
      quote: words(
        `Type A Notice (${options.noticeDate}) | ${options.unitName} | ${officeTitle} | ${holder.full}`,
      ),
      readOn: options.readOn,
    });
    if (rowCarriesContact(row)) continue;
    seen.add(key);
    rows.push(row);
  }

  return rows;
}

/**
 * Resolves undated Wisconsin town-page rows against a dated Type A Spring Election notice:
 * whenever the dated Type A notice names an incumbent for the same office/unit, the dated notice
 * takes precedence over the undated page row.
 */
export function preferDatedWiNoticeRows(
  undatedPageRows: readonly DirectoryRow[],
  datedNoticeRows: readonly DirectoryRow[],
): readonly DirectoryRow[] {
  const noticeOffices = new Set(
    datedNoticeRows.map(
      (r) =>
        `${r.unit.name.toLowerCase()}|${(r.officeTitle ?? '').toLowerCase()}|${(r.seat ?? '').toLowerCase()}`,
    ),
  );
  const keptPageRows = undatedPageRows.filter((r) => {
    const key = `${r.unit.name.toLowerCase()}|${(r.officeTitle ?? '').toLowerCase()}|${(r.seat ?? '').toLowerCase()}`;
    return !noticeOffices.has(key);
  });
  return [...datedNoticeRows, ...keptPageRows];
}

/** Networked reader for the 3 Florence County town pages (Aurora, Commonwealth, Homestead). */
export async function readWiFlorenceTownPages(ctx: RunContext): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  const directory = WI_FLORENCE_TOWN_PAGES.key;

  if (readOn >= WI_MUNICIPAL_TURNOVER_HOLD_ON) {
    return { kind: 'deferred', directory };
  }

  const allRows: DirectoryRow[] = [];
  let documents = 0;

  for (const town of WI_FLORENCE_TOWN_PAGES.towns) {
    const fetched = await streamTransient(ctx, town.url, 'WI', 2_000_000);
    if (fetched.kind !== 'ok') return readFailure(directory, fetched);
    documents += 1;
    allRows.push(
      ...parseWiFlorenceTownPageHtml(fetched.bytes.toString('utf8'), {
        townName: town.name,
        sourceUrl: fetched.finalUrl,
        readOn,
      }),
    );
  }

  return finalizeDirectoryRead(
    directory,
    WI_FLORENCE_TOWN_PAGES.towns[0].url,
    allRows,
    documents,
    withoutContact([]),
  );
}
