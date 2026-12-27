// Mississippi constitutional levee board commissioners from the two boards'
// own public commissioner pages:
//   1. Board of Mississippi Levee Commissioners (7 elected seats across Bolivar,
//      Washington, Issaquena, Sharkey and Humphreys counties; Miss. Const. art. 11, § 229).
//   2. Yazoo-Mississippi Delta Levee District (12 seats across Coahoma, Tunica,
//      DeSoto, Holmes, Humphreys, Leflore, Quitman, Sunflower, Tallahatchie and
//      Yazoo counties; Miss. Const. art. 11, § 229).
//
// Commissioners marked appointed (for example "Appointed in 2026") and staff entries
// are excluded so only elected sitting commissioners enter directory rows.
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
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ms-levee-boards'] as const;

export const MS_LEVEE_URL = 'https://www.msleveeboard.com/index.php/about/board-of-commissioners';
export const YMD_LEVEE_URL = 'https://www.leveeboard.org/commissioners2.html';

export const MS_LEVEE_BOARDS: DirectorySource = {
  key: 'ms-levee-boards',
  state: 'MS',
  name: 'Mississippi Levee District and Yazoo-Mississippi Delta Levee District Commissioners',
  publisher: 'Board of Mississippi Levee Commissioners; Yazoo-Mississippi Delta Levee District',
  url: MS_LEVEE_URL,
  hosts: ['www.msleveeboard.com', 'www.leveeboard.org'],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: MS_LEVEE_URL,
    sentence: null,
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Reads elected commissioners from the two Mississippi constitutional levee board pages. Excludes staff and any commissioner marked appointed.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const MS_LEVEE_COUNTIES: ReadonlyMap<string, string> = new Map([
  ['bolivar', 'Bolivar County'],
  ['humphreys', 'Humphreys County'],
  ['issaquena', 'Issaquena County'],
  ['sharkey', 'Sharkey County'],
  ['washington', 'Washington County'],
]);

const YMD_LEVEE_COUNTIES: ReadonlyMap<string, string> = new Map([
  ['coahoma', 'Coahoma County'],
  ['desoto', 'DeSoto County'],
  ['de soto', 'DeSoto County'],
  ['holmes', 'Holmes County'],
  ['humphreys', 'Humphreys County'],
  ['leflore', 'Leflore County'],
  ['quitman', 'Quitman County'],
  ['sunflower', 'Sunflower County'],
  ['tallahatchie', 'Tallahatchie County'],
  ['tunica', 'Tunica County'],
  ['yazoo', 'Yazoo County'],
]);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|staff|engineer|attorney|treasurer|secretary|superintendent)\b/iu;

const APPOINTED_RE = /\bappointed\b/iu;
const OFFICER_ROLE_RE =
  /^(?:president|vice[- ]?president|chair(?:man|woman|person)?|secretary|treasurer)$/iu;

function normalizeLeveeCounty(raw: string, allowed: ReadonlyMap<string, string>): string | null {
  const cleaned = words(raw)
    .replace(/,\s*MS$/iu, '')
    .replace(/\s+County$/iu, '')
    .trim()
    .toLowerCase();
  return allowed.get(cleaned) ?? null;
}

/**
 * Parses the Board of Mississippi Levee Commissioners page (`msleveeboard.com`).
 * Reads only the Board Members slideset section (ignoring Staff) and excludes
 * any card marked appointed or vacant.
 */
export function parseMississippiLeveeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const heading = $('h2')
    .toArray()
    .find((el) => /^board members$/iu.test(words($(el).text())));
  if (!heading) return null;

  const container = $(heading).parent();
  const cards = container.find('article.wk-content').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  for (const card of cards) {
    const cardText = words($(card).text());
    if (APPOINTED_RE.test(cardText)) continue;

    const rawName = words($(card).find('h1, h2, h3').first().text());
    const paragraphs = $(card)
      .find('p')
      .toArray()
      .map((p) => words($(p).text()))
      .filter((t) => t !== '');
    if (rawName === '' || paragraphs.length === 0) continue;

    let county: string | null = null;
    let role: string | null = null;
    for (const p of paragraphs) {
      const matchedCounty = normalizeLeveeCounty(p, MS_LEVEE_COUNTIES);
      if (matchedCounty !== null) {
        county = matchedCounty;
      } else if (OFFICER_ROLE_RE.test(p)) {
        role = p;
      }
    }
    if (county === null) {
      unread.push(`${rawName} | ${paragraphs.join(' / ')}`);
      continue;
    }
    if (BLOCKED_NAME.test(rawName)) continue;
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }
    const dedupeKey = `${county}|${holder.full.toLowerCase()}`;
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: MS_LEVEE_BOARDS.key,
        unit: {
          state: 'MS',
          name: 'Mississippi River Levee District',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Commissioner',
        bodyName: 'Board of Mississippi Levee Commissioners',
        seat: county,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          ['Mississippi River Levee District', county, role ?? 'Commissioner', holder.full].join(
            ' | ',
          ),
        ),
        readOn: source.readOn,
      }),
    );
  }

  return rows.length >= 5 ? { rows, unread: withoutContact(unread) } : null;
}

/**
 * Parses the Yazoo-Mississippi Delta Levee District commissioners page (`leveeboard.org`).
 * Reads commissioner cells only (excluding staff) and leaves out every member marked
 * appointed (such as "Appointed in 2026").
 */
export function parseYazooDeltaLeveeHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  if (!/yazoo[- ]mississippi delta levee district/iu.test($.text())) return null;

  const cells = $('td').toArray();
  if (cells.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenNames = new Set<string>();

  for (const td of cells) {
    const cellHtml = $(td).html() ?? '';
    if (!/\bCounty\b/iu.test(cellHtml)) continue;
    const lines = cellHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<\/p>|<p[^>]*>|<\/div>|<div[^>]*>/giu, '\n')
      .split('\n')
      .map((part) => words(load(part).text()))
      .filter((line) => line !== '');
    if (lines.length < 2) continue;

    // Leave out any commissioner marked appointed (e.g. "Appointed in 2026").
    if (lines.some((line) => APPOINTED_RE.test(line))) continue;

    const countyIdx = lines.findIndex(
      (line) => normalizeLeveeCounty(line, YMD_LEVEE_COUNTIES) !== null,
    );
    if (countyIdx <= 0) continue;

    const county = normalizeLeveeCounty(lines[countyIdx] ?? '', YMD_LEVEE_COUNTIES);
    if (county === null) continue;

    const rawName = lines[0] ?? '';
    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    let role: string | null = null;
    for (let i = 1; i < countyIdx; i++) {
      const maybeRole = lines[i] ?? '';
      if (OFFICER_ROLE_RE.test(maybeRole)) role = maybeRole;
    }

    const electedLine = lines.slice(countyIdx + 1).find((line) => /\belected\b/iu.test(line));
    if (!electedLine) continue;

    const dedupeKey = `${county}|${holder.full.toLowerCase()}`;
    if (seenNames.has(dedupeKey)) continue;
    seenNames.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: MS_LEVEE_BOARDS.key,
        unit: {
          state: 'MS',
          name: 'Yazoo-Mississippi Delta Levee District',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'Commissioner',
        bodyName: 'Yazoo-Mississippi Delta Levee District',
        seat: county,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(
          [
            'Yazoo-Mississippi Delta Levee District',
            county,
            role ?? 'Commissioner',
            holder.full,
            electedLine,
          ].join(' | '),
        ),
        readOn: source.readOn,
      }),
    );
  }

  return rows.length >= 6 ? { rows, unread: withoutContact(unread) } : null;
}

/** Reads both Mississippi levee board commissioner pages through the fetcher. */
export async function readMsLeveeBoards(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MS_LEVEE_BOARDS.key;
  const [msFile, ymdFile] = await Promise.all([
    fetchBody(ctx, MS_LEVEE_URL, { class: 'adapter', maxBytes: MAX_BYTES, state: 'MS' }),
    fetchBody(ctx, YMD_LEVEE_URL, { class: 'adapter', maxBytes: MAX_BYTES, state: 'MS' }),
  ]);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: { readonly url: string; readonly reason: string }[] = [];
  let documents = 0;

  if (msFile.kind === 'ok') {
    const html = new TextDecoder('utf-8').decode(msFile.bytes);
    const parsed = parseMississippiLeveeHtml(html, {
      sourceUrl: msFile.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      rows.push(...parsed.rows);
      unread.push(...parsed.unread);
      documents++;
    } else {
      failed.push({ url: msFile.finalUrl, reason: 'format' });
    }
  } else {
    const failure = readFailure(directory, msFile);
    if (failure.kind === 'refused' || failure.kind === 'failed') {
      failed.push({ url: MS_LEVEE_URL, reason: failure.kind });
    }
  }

  if (ymdFile.kind === 'ok') {
    const html = new TextDecoder('utf-8').decode(ymdFile.bytes);
    const parsed = parseYazooDeltaLeveeHtml(html, {
      sourceUrl: ymdFile.finalUrl,
      readOn: ctx.today,
    });
    if (parsed !== null) {
      rows.push(...parsed.rows);
      unread.push(...parsed.unread);
      documents++;
    } else {
      failed.push({ url: ymdFile.finalUrl, reason: 'format' });
    }
  } else {
    const failure = readFailure(directory, ymdFile);
    if (failure.kind === 'refused' || failure.kind === 'failed') {
      failed.push({ url: YMD_LEVEE_URL, reason: failure.kind });
    }
  }

  if (documents === 0) {
    if (msFile.kind !== 'ok') return readFailure(directory, msFile);
    if (ymdFile.kind !== 'ok') return readFailure(directory, ymdFile);
    return { kind: 'format', directory, url: MS_LEVEE_URL };
  }

  const clean = cleanRows(rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused: [],
    failed: failed.map((f) => `${f.url} (${f.reason})`),
    unreadLines: [...unread],
  };
}
