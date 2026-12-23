// Nebraska sitting elected County Sheriffs from the Nebraska Sheriffs' Association (NSA)
// statewide directory (`www.nebraskasheriffsassociation.com/sheriffs-1`). Under Neb. Rev. Stat.
// § 32-520, each of Nebraska's 93 counties elects a County Sheriff for a four-year term.
//
// Reads only the `<h3>` county-and-sheriff headings (`<County> Sheriff <Name>`); sibling `<p>`
// elements containing street addresses, phone/fax numbers, and email addresses are never parsed
// or retained.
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

export const SOURCE_IDS = ['ne-nsa-sheriffs'] as const;

export const NE_NSA_SHERIFFS_URL = 'https://www.nebraskasheriffsassociation.com/sheriffs-1';
export const NE_SHERIFF_MIN = 88;

export const NE_NSA_SHERIFFS: DirectorySource = {
  key: 'ne-nsa-sheriffs',
  state: 'NE',
  name: "Nebraska Sheriffs' Association County Sheriffs Directory",
  publisher: "Nebraska Sheriffs' Association",
  url: NE_NSA_SHERIFFS_URL,
  hosts: ['www.nebraskasheriffsassociation.com'],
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
    'Single-page statewide directory of sitting elected Nebraska County Sheriffs across all 93 counties published by NSA. Reads only county/sheriff headings; sibling address, phone, fax, and email paragraphs are never parsed or retained.',
};

const MAX_BYTES = 1_500_000;
const HEADING_RE = /^([A-Za-z][A-Za-z .'-]{1,35}?)(?:\s+County)?\s+Sheriff\s+(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|sheriff|county|chief|deputy)\b/iu;

const SMALL_PARTICLES: ReadonlySet<string> = new Set([
  'de',
  'del',
  'della',
  'der',
  'di',
  'du',
  'da',
  'la',
  'le',
  'van',
  'von',
]);
const ROMAN_SUFFIXES: ReadonlySet<string> = new Set(['II', 'III', 'IV', 'V', 'VI']);

const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normalizeNameCasing(raw: string): string {
  const tokens = words(raw).split(' ');
  return tokens
    .map((token, idx) => {
      const trailingComma = token.endsWith(',') ? ',' : '';
      const core = trailingComma ? token.slice(0, -1) : token;
      if (core === '') return token;
      // Preserve mixed-case tokens (e.g. McDonald, O'Brien, DeSoto); fix ALL-CAPS or all-lower.
      const isAllUpper = core === core.toUpperCase() && /[A-Z]/u.test(core);
      const isAllLower = core === core.toLowerCase() && /[a-z]/u.test(core);
      if (!isAllUpper && !isAllLower) return token;

      const upper = core.toUpperCase();
      if (ROMAN_SUFFIXES.has(upper)) return `${upper}${trailingComma}`;
      if (/^(?:JR|SR)\.?$/u.test(upper)) {
        return `${upper.startsWith('JR') ? 'Jr.' : 'Sr.'}${trailingComma}`;
      }
      if (/^[A-Z]\.?$/u.test(upper)) {
        return `${upper.endsWith('.') ? upper : `${upper}.`}${trailingComma}`;
      }
      const lower = core.toLowerCase();
      if (idx > 0 && SMALL_PARTICLES.has(lower)) return `${lower}${trailingComma}`;

      const formatted = lower
        .split('-')
        .map((part) => {
          if (/^(?:o|d)['’][a-z]/u.test(part)) {
            return `${part.slice(0, 1).toUpperCase()}'${part.slice(2, 3).toUpperCase()}${part.slice(3)}`;
          }
          if (/^mc[a-z]{2,}/u.test(part)) {
            return `Mc${part.slice(2, 3).toUpperCase()}${part.slice(3)}`;
          }
          return `${part.slice(0, 1).toUpperCase()}${part.slice(1)}`;
        })
        .join('-');
      return `${formatted}${trailingComma}`;
    })
    .join(' ');
}

/**
 * Parses the Nebraska Sheriffs' Association directory HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minExpected` counties are parsed or duplicate counties appear.
 */
export function parseNeNsaSheriffsHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minExpected: number = NE_SHERIFF_MIN,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const headings = $('h3').toArray();
  if (headings.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of headings) {
    const text = words($(el).text());
    const match = HEADING_RE.exec(text);
    if (match === null) continue;

    const rawCounty = words(match[1] ?? '');
    const countyName = `${rawCounty} County`;
    const key = countyName.toLowerCase();
    if (seen.has(key)) return null;
    seen.add(key);

    const rawName = words(match[2] ?? '');
    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const normalizedName = normalizeNameCasing(rawName);
    const holder = holderName(normalizedName);
    if (holder === null || hasUnsafeComma(normalizedName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    rows.push(
      directoryRow({
        directory: NE_NSA_SHERIFFS.key,
        unit: { state: 'NE', name: countyName, kind: 'county', county: null },
        officeTitle: 'Sheriff',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — Sheriff: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length < minExpected) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the Nebraska Sheriffs' Association directory through the fetcher. */
export async function readNeNsaSheriffs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_NSA_SHERIFFS.key;
  const file = await fetchBody(ctx, NE_NSA_SHERIFFS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'NE',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNeNsaSheriffsHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
