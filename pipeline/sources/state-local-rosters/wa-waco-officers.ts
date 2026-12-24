// Washington sitting elected county officers across all 39 Washington counties from the
// Washington Association of County Officials (WACO) online directory
// (`https://countyofficials.org/m/directory`).
//
// Covers the seven constitutional and statutory elected county offices represented by WACO
// (Wash. Const. art. XI, § 5; RCW 36.16.030): Assessor, Auditor, Clerk, Coroner, Prosecuting
// Attorney, Sheriff, and Treasurer. Reads only the official's name, canonical office title, and
// county department badge from each directory card; phone numbers, emails, and WACO staff cards
// are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['wa-waco-officers'] as const;

export const WA_WACO_DIRECTORY_URL = 'https://countyofficials.org/m/directory';
export const WA_WACO_MIN_ROWS = 200;

export const WA_WACO_OFFICERS: DirectorySource = {
  key: 'wa-waco-officers',
  state: 'WA',
  name: 'Washington Association of County Officials (WACO) County Officers Directory',
  publisher: 'Washington Association of County Officials',
  url: WA_WACO_DIRECTORY_URL,
  hosts: ['countyofficials.org'],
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
    'Public single-page directory of Washington sitting elected county Assessors, Auditors, Clerks, Coroners, Prosecuting Attorneys, Sheriffs, and Treasurers across all 39 Washington counties. Reads only name, office title, and county department badge; phones and emails are discarded at parse.',
};

const MAX_BYTES = 2_500_000;
const IsoDateSchema = z.iso.date();

const WA_COUNTIES: ReadonlySet<string> = new Set([
  'Adams County',
  'Asotin County',
  'Benton County',
  'Chelan County',
  'Clallam County',
  'Clark County',
  'Columbia County',
  'Cowlitz County',
  'Douglas County',
  'Ferry County',
  'Franklin County',
  'Garfield County',
  'Grant County',
  'Grays Harbor County',
  'Island County',
  'Jefferson County',
  'King County',
  'Kitsap County',
  'Kittitas County',
  'Klickitat County',
  'Lewis County',
  'Lincoln County',
  'Mason County',
  'Okanogan County',
  'Pacific County',
  'Pend Oreille County',
  'Pierce County',
  'San Juan County',
  'Skagit County',
  'Skamania County',
  'Snohomish County',
  'Spokane County',
  'Stevens County',
  'Thurston County',
  'Wahkiakum County',
  'Walla Walla County',
  'Whatcom County',
  'Whitman County',
  'Yakima County',
]);

const CANONICAL_ROLES: ReadonlyMap<string, string> = new Map([
  ['assessor', 'Assessor'],
  ['county assessor', 'Assessor'],
  ['assessor-treasurer', 'Assessor-Treasurer'],
  ['county assessor-treasurer', 'Assessor-Treasurer'],
  ['auditor', 'Auditor'],
  ['county auditor', 'Auditor'],
  ['clerk', 'Clerk'],
  ['county clerk', 'Clerk'],
  ['coroner', 'Coroner'],
  ['county coroner', 'Coroner'],
  ['prosecuting attorney', 'Prosecuting Attorney'],
  ['county prosecuting attorney', 'Prosecuting Attorney'],
  ['prosecutor', 'Prosecuting Attorney'],
  ['sheriff', 'Sheriff'],
  ['county sheriff', 'Sheriff'],
  ['treasurer', 'Treasurer'],
  ['county treasurer', 'Treasurer'],
]);

const ALLOWED_TITLES: ReadonlySet<string> = new Set(CANONICAL_ROLES.values());

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|staff|department|manager|director|coordinator|assistant|deputy|chief)\b/iu;

const HONORIFIC_RE = /^(?:Hon\.?|Honorable|Sheriff|Dr\.?)\s+/iu;
const CREDENTIAL_RE =
  /(?:,?\s+(?:D-ABMDI|F-ABMDI|ABMDI|CPA|CFE|JD|J\.D\.|Esq\.?|Ph\.?D\.?|MD|M\.D\.|MBA|MPA|CGA))+$/iu;

/** Maps a WACO county officer row to its canonical Washington template office title. */
export function waWacoOfficerTitle(unitName: string, role: string): string | null {
  if (!WA_COUNTIES.has(unitName)) return null;
  if (!ALLOWED_TITLES.has(role)) return null;
  return `${unitName} ${role}`;
}

function normalizeRole(raw: string): string | null {
  const cleaned = words(raw).toLowerCase();
  if (cleaned === '') return null;
  if (
    /\b(?:deputy|chief|assistant|director|manager|medical\s+examiner|staff|interim|acting)\b/iu.test(
      cleaned,
    )
  ) {
    return null;
  }
  return CANONICAL_ROLES.get(cleaned) ?? null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the WACO single-page directory HTML into canonical `DirectoryRow` entries.
 * Returns null when the HTML lacks the expected directory structure or falls below `minRows`.
 */
export function parseWaWacoOfficersHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minRows: number | null = WA_WACO_MIN_ROWS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('li.list-group-item').toArray();
  if (cards.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const $card = $(card);
    const nameLink = $card.find('a[href*="/m/directory/employee"]').first();
    if (nameLink.length === 0) continue;

    const rawName = words(nameLink.text())
      .replace(HONORIFIC_RE, '')
      .replace(CREDENTIAL_RE, '')
      .trim();
    const rawRole = words($card.find('.d-sm-block').first().text());

    // Find the county badge inside `ul.departments`. Cards listed only under a statewide
    // affiliate category (e.g., "County Treasurers") without a county badge are skipped.
    const deptTexts = $card
      .find('ul.departments a')
      .toArray()
      .map((a) => words($(a).text()));
    const county = deptTexts.find((text) => WA_COUNTIES.has(text)) ?? null;
    if (county === null) continue;

    const canonicalRole = normalizeRole(rawRole);
    if (canonicalRole === null) continue;

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${county} | ${canonicalRole} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${county} | ${canonicalRole} | ${rawName}`);
      continue;
    }

    const dedupKey = `${county.toLowerCase()}|${canonicalRole.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: WA_WACO_OFFICERS.key,
        unit: { state: 'WA', name: county, kind: 'county', county: null },
        officeTitle: canonicalRole,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${canonicalRole} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minRows !== null && rawRows.length < minRows) return null;

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the WACO Washington County Officers directory. */
export async function readWaWacoOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WA_WACO_OFFICERS.key;
  const page = await fetchBody(ctx, WA_WACO_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'WA',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseWaWacoOfficersHtml(html, {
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
