// Idaho sitting elected county sheriffs from the Idaho Sheriffs' Association statewide directory
// (`idahosheriffs.org/contact-your-sheriff/`). Under Idaho Constitution Article XVIII, Section 6,
// each of Idaho's 44 counties elects a Sheriff to a four-year term.
//
// Reads only `.sheriff-card__county` and `.sheriff-card__name` inside each `.sheriff-card`;
// street addresses, phone numbers, and website links inside detail divs are never parsed or retained.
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

export const SOURCE_IDS = ['id-isa-sheriffs'] as const;

export const ID_ISA_SHERIFFS_URL = 'https://idahosheriffs.org/contact-your-sheriff/';
export const ID_ISA_MIN_COUNTIES = 35;
export const ID_ISA_MAX_COUNTIES = 44;

export const ID_ISA_SHERIFFS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'ID',
  name: "Idaho Sheriffs' Association County Sheriff Directory",
  publisher: "Idaho Sheriffs' Association",
  url: ID_ISA_SHERIFFS_URL,
  hosts: ['idahosheriffs.org'],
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
    'Statewide directory of sitting Idaho county sheriffs across all 44 counties. Reads only county name and sheriff name; office addresses and phone numbers are never retained.',
};

const MAX_BYTES = 1_500_000;
const COUNTY_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/u;
const SHERIFF_PREFIX_RE = /^(?:County\s+)?Sheriff\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|chief\s+deputy|under\s*sheriff)\b/iu;

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Maps an Idaho Sheriffs' Association row to its canonical Idaho county template title. */
export function idIsaSheriffTitle(unitName: string, role: string): string | null {
  if (role !== 'Sheriff') return null;
  if (!COUNTY_RE.test(unitName)) return null;
  return `${unitName} Sheriff`;
}

/**
 * Parses the Idaho Sheriffs' Association directory HTML into sitting County Sheriff `DirectoryRow`
 * entries. Returns null if `.sheriff-card` entries are missing or a county appears twice.
 */
export function parseIdIsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.sheriff-card').toArray();
  if (cards.length === 0) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of cards) {
    const card = $(el);
    const rawCounty = words(
      card.find('.sheriff-card__county').first().text() ||
        card.find('.sheriff-card__heading h3').first().text(),
    );
    const rawNameLine = words(card.find('.sheriff-card__name').first().text());
    if (rawCounty === '' && rawNameLine === '') continue;

    const countyMatch = COUNTY_RE.exec(rawCounty);
    if (countyMatch === null) {
      unread.push(`${rawCounty} | ${rawNameLine}`);
      continue;
    }
    const countyName = `${words(countyMatch[1] ?? '')} County`;
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) return null;
    seenCounties.add(countyKey);

    if (rawNameLine === '' || BLOCKED_NAME.test(rawNameLine)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    const stripped = words(rawNameLine.replace(SHERIFF_PREFIX_RE, ''));
    if (stripped === '' || BLOCKED_NAME.test(stripped)) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${countyName} | ${rawNameLine}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: ID_ISA_SHERIFFS.key,
        unit: { state: 'ID', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${countyName} Sheriff | ${stripped}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > ID_ISA_MAX_COUNTIES) return null;
  rows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  return { rows, unread };
}

/** Reads Idaho sitting county sheriffs through the fetcher. */
export async function readIdIsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_ISA_SHERIFFS.key;
  const file = await fetchBody(ctx, ID_ISA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIdIsaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < ID_ISA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
