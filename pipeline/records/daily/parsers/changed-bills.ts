// Single-page changed-bill index parsers for states whose per-bill vote pages would otherwise
// exceed the 300-request daily budget (HI, MS, WY, ID, AK), plus the Alaska journal roll-call
// boundary fix (stopping member extraction cleanly at "and so" rather than dropping trailing names).
import { load } from 'cheerio';
import { isoDay, namedMonthDate, squash, usDate } from './native/common.ts';

export type ChangedBillEntry = {
  readonly state: 'HI' | 'MS' | 'WY' | 'ID' | 'AK';
  readonly bill: string;
  readonly lastActionDate: string;
  readonly lastAction: string;
  readonly chamber?: 'lower' | 'upper';
  readonly journalPage?: number;
  readonly url?: string;
};

function parseAnyDate(raw: string): string | null {
  const clean = squash(raw);
  const iso = /(?:^|[^0-9])(\d{4})-(\d{2})-(\d{2})(?:[^0-9]|$)/u.exec(clean);
  if (iso !== null) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const us = /\b(\d{1,2}\/\d{1,2}\/\d{4})\b/u.exec(clean);
  if (us?.[1] !== undefined) return usDate(us[1]);
  const shortUs = /\b(\d{1,2})\/(\d{1,2})\/(\d{2})\b/u.exec(clean);
  if (shortUs !== null) {
    return isoDay(2000 + Number(shortUs[3]), Number(shortUs[1]), Number(shortUs[2]));
  }
  return namedMonthDate(clean);
}

function normalizeBillCode(raw: string): string | null {
  const match = /\b([A-Z]{1,4})\s*0*(\d+)\b/u.exec(squash(raw).toUpperCase());
  if (match?.[1] === undefined || match[2] === undefined) return null;
  return `${match[1]} ${match[2]}`;
}

/** Filters changed-bill rows to those modified on or after `sinceDate`, newest first. */
export function filterChangedBillsSince(
  entries: readonly ChangedBillEntry[],
  sinceDate: string,
  maxBills = 250,
): ChangedBillEntry[] {
  const deduped = new Map<string, ChangedBillEntry>();
  for (const entry of entries) {
    if (entry.lastActionDate < sinceDate) continue;
    const key = `${entry.state}|${entry.bill}`;
    const existing = deduped.get(key);
    if (existing === undefined || entry.lastActionDate > existing.lastActionDate) {
      deduped.set(key, entry);
    }
  }
  return [...deduped.values()]
    .sort(
      (a, b) => b.lastActionDate.localeCompare(a.lastActionDate) || a.bill.localeCompare(b.bill),
    )
    .slice(0, maxBills);
}

/** Parses Hawaii's single-page `advreport.aspx` active measures report HTML. */
export function parseHiChangedBills(html: string): ChangedBillEntry[] {
  const $ = load(html);
  const out: ChangedBillEntry[] = [];
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => squash($(td).text()));
    if (cells.length < 3) return;
    const bill = normalizeBillCode(cells[0] ?? '');
    if (bill === null) return;
    const href = $(tr).find('a[href*="measure_indiv"]').first().attr('href') ?? '';
    const joined = cells.slice(1).join(' ');
    const date = parseAnyDate(joined);
    if (date === null) return;
    out.push({
      state: 'HI',
      bill,
      lastActionDate: date,
      lastAction: cells.at(-1) ?? '',
      ...(href !== ''
        ? {
            url: href.startsWith('http')
              ? href
              : `https://data.capitol.hawaii.gov/session/${href.replace(/^\/+/u, '')}`,
          }
        : {}),
    });
  });
  return out;
}

/** Parses Mississippi's single-file `allmsrs.xml` measure status index. */
export function parseMsChangedBills(xml: string): ChangedBillEntry[] {
  const out: ChangedBillEntry[] = [];
  const blockRe = /<(?:MSR|MEASURE|BILL)\b[^>]*>([\s\S]*?)<\/(?:MSR|MEASURE|BILL)>/giu;
  for (const match of xml.matchAll(blockRe)) {
    const body = match[1] ?? '';
    const numRaw = /<(?:NUM|MEASURE_NUM|ID)>([\s\S]*?)<\/(?:NUM|MEASURE_NUM|ID)>/iu.exec(body)?.[1];
    const dateRaw =
      /<(?:LAST_ACTION_DATE|ACTION_DATE|DATE)>([\s\S]*?)<\/(?:LAST_ACTION_DATE|ACTION_DATE|DATE)>/iu.exec(
        body,
      )?.[1];
    const actionRaw =
      /<(?:LAST_ACTION|ACTION|STATUS)>([\s\S]*?)<\/(?:LAST_ACTION|ACTION|STATUS)>/iu.exec(
        body,
      )?.[1];
    const bill = normalizeBillCode(numRaw ?? '');
    const date = parseAnyDate(dateRaw ?? '');
    if (bill === null || date === null) continue;
    out.push({
      state: 'MS',
      bill,
      lastActionDate: date,
      lastAction: squash(actionRaw ?? ''),
    });
  }
  return out;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
}

/** Parses Wyoming's `LsoService/api/BillInformation/{year}` JSON list. */
export function parseWyChangedBills(jsonText: string): ChangedBillEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: ChangedBillEntry[] = [];
  for (const item of raw) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const bill = normalizeBillCode(asString(rec['billNum'] ?? rec['billNumber']));
    const date = parseAnyDate(asString(rec['lastActionDate'] ?? rec['actionDate']));
    if (bill === null || date === null) continue;
    out.push({
      state: 'WY',
      bill,
      lastActionDate: date,
      lastAction: squash(asString(rec['lastAction'])),
    });
  }
  return out;
}

/** Parses Idaho's compact `minidata` JSON bill-status index. */
export function parseIdChangedBills(jsonText: string): ChangedBillEntry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return [];
  }
  const rows = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { bills?: unknown }).bills)
      ? (raw as { bills: readonly unknown[] }).bills
      : [];
  const out: ChangedBillEntry[] = [];
  for (const item of rows) {
    if (typeof item !== 'object' || item === null) continue;
    const rec = item as Record<string, unknown>;
    const bill = normalizeBillCode(asString(rec['bill'] ?? rec['number'] ?? rec['BillNumber']));
    const date = parseAnyDate(
      asString(rec['lastActionDate'] ?? rec['date'] ?? rec['LastActionDate']),
    );
    if (bill === null || date === null) continue;
    out.push({
      state: 'ID',
      bill,
      lastActionDate: date,
      lastAction: squash(asString(rec['lastAction'] ?? rec['action'] ?? rec['LastAction'])),
    });
  }
  return out;
}

/**
 * Parses Alaska's single-day `basis/Bill/Actions?Date=M/D/YYYY&type=all&chamber=h|s` page,
 * returning each bill action along with its journal page number when printed.
 */
export function parseAkDailyActions(
  html: string,
  actionDate: string,
  chamber: 'lower' | 'upper',
): ChangedBillEntry[] {
  const $ = load(html);
  const out: ChangedBillEntry[] = [];
  $('tr').each((_, tr) => {
    const cells = $(tr)
      .find('td')
      .toArray()
      .map((td) => squash($(td).text()));
    if (cells.length < 2) return;
    const bill = normalizeBillCode(cells[0] ?? '');
    if (bill === null) return;
    const rowText = cells.slice(1).join(' ');
    const pageMatch = /\b(?:journal\s+page|pg\.?|p\.)\s*(\d{1,5})\b/iu.exec(rowText);
    const journalPage = pageMatch?.[1] !== undefined ? Number(pageMatch[1]) : undefined;
    out.push({
      state: 'AK',
      bill,
      lastActionDate: actionDate,
      lastAction: rowText,
      chamber,
      ...(journalPage !== undefined && Number.isInteger(journalPage) ? { journalPage } : {}),
    });
  });
  return out;
}

export type AkJournalParsedRollCall = {
  readonly yeas: readonly string[];
  readonly nays: readonly string[];
  readonly excused: readonly string[];
  readonly absent: readonly string[];
  readonly statedYeas: number | null;
  readonly statedNays: number | null;
  readonly statedExcused: number | null;
  readonly statedAbsent: number | null;
};

/**
 * Extracts member names from an Alaska House or Senate journal roll-call block, stopping cleanly
 * at `"And so"` (instead of truncating on lowercase words mid-block, which previously dropped
 * senators whose names preceded lowercase notes).
 */
export function parseAkJournalRollCall(text: string): AkJournalParsedRollCall {
  const stopIdx = text.search(/\bAnd\s+so\b/iu);
  const block = stopIdx >= 0 ? text.slice(0, stopIdx) : text;

  const extractSection = (
    headingRe: RegExp,
  ): { readonly stated: number | null; readonly names: string[] } => {
    const match = headingRe.exec(block);
    if (match === null) return { stated: null, names: [] };
    const stated = match[1] !== undefined ? Number(match[1]) : null;
    const start = match.index + match[0].length;
    const rest = block.slice(start);
    const nextHeading = /\b(?:Yeas|Nays|Excused|Absent)\s*:\s*\d+/iu.exec(rest);
    const body = nextHeading !== null ? rest.slice(0, nextHeading.index) : rest;
    const names = body
      .replace(/\r?\n/gu, ' ')
      .split(/[,;]+/u)
      .map((part) => squash(part.replace(/\.+$/u, '')))
      .filter((part) => part !== '' && !/^none$/iu.test(part));
    return { stated, names };
  };

  const yeas = extractSection(/\bYeas\s*:\s*(\d+)/iu);
  const nays = extractSection(/\bNays\s*:\s*(\d+)/iu);
  const excused = extractSection(/\bExcused\s*:\s*(\d+)/iu);
  const absent = extractSection(/\bAbsent\s*:\s*(\d+)/iu);

  return {
    yeas: yeas.names,
    nays: nays.names,
    excused: excused.names,
    absent: absent.names,
    statedYeas: yeas.stated,
    statedNays: nays.stated,
    statedExcused: excused.stated,
    statedAbsent: absent.stated,
  };
}
