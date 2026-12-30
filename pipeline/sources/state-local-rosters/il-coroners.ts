// Illinois sitting elected County Coroners from the Illinois Coroners & Medical Examiners
// Association public roster (`https://coronersillinois.org/roster/`).
//
// Format: a line with the person's name followed by `<County> County Coroner` (skipping
// `District N Member`, street addresses, phone numbers, and emails — private home addresses
// and contact fields are never stored). Under Ill. Const. art. VII, § 4(c), 101 of Illinois's
// 102 counties elect a County Coroner (Cook County appoints a Medical Examiner and is excluded).
// Source kind is association (undated): a county page or certified election result always wins.
import { load } from 'cheerio';
import { z } from 'zod';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { normalizeIlCounty } from './il-isa-sheriffs.ts';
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

export const SOURCE_IDS = ['il-icmea-coroners'] as const;

export const IL_CORONERS_ROSTER_URL = 'https://coronersillinois.org/roster/';
export const IL_CORONERS_HOST = 'coronersillinois.org';
/** Alarm threshold: refuse truncated roster pages naming fewer than 85 counties. */
export const IL_CORONERS_MIN_COUNTIES = 85;

export const IL_CORONERS_ROSTER: DirectorySource = {
  key: 'il-icmea-coroners',
  state: 'IL',
  name: 'Illinois Coroners and Medical Examiners Association Roster',
  publisher: 'Illinois Coroners and Medical Examiners Association',
  url: IL_CORONERS_ROSTER_URL,
  hosts: [IL_CORONERS_HOST],
  form: 'html',
  cadence: 'monthly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public association roster of Illinois county coroners. Reads only the coroner name and `<County> County Coroner` title line; street addresses (which may be private homes), phone numbers, emails, and District Member lines are strictly discarded. County pages and election results take precedence.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CORONER_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County\s+Coroner$/iu;
const SKIP_LINE_RE =
  /^(?:District\s+\d+\s+Member|President|Vice\s+President|Secretary|Treasurer|Board\s+of\s+Directors|Past\s+President|Executive\s+Board|Medical\s+Examiner|Roster|Members?)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacan\w*|unknown|unfilled|interim|acting|pending|none|tbd|open|office|coroner|county|deputy|chief|medical\s+examiner|district|member|association)\b/iu;
const STREET_OR_PHONE_RE =
  /\b(?:\d{3}[-.)\s]+\d{3}[-.\s]+\d{4}|p\.?\s*o\.?\s*box|\d+\s+[A-Za-z]+\s+(?:st|street|ave|avenue|rd|road|dr|drive|blvd|ln|lane|ct|court|way|hwy|route)\b|il\s+\d{5})\b|@/iu;

/** Canonical Illinois County Coroner template title (`<County> County Coroner`). */
export function ilCoronerTitle(unitName: string, role: string): string | null {
  if (role !== 'Coroner') return null;
  if (unitName === 'Cook County') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} County$/u.test(unitName)) return null;
  return `${unitName} Coroner`;
}

function extractRosterLines(html: string): string[] {
  const $ = load(html);
  $('nav, header, footer, aside, script, style, noscript, template').remove();
  $('br').replaceWith('\n');
  const root = $('main, article, .entry-content, .page-content, body').first();
  const blocks: string[] = [];
  root.find('h1, h2, h3, h4, p, li, td, div').each((_, el) => {
    const node = $(el);
    if (node.is('div') && node.children('p, li, td, div, h1, h2, h3, h4').length > 0) return;
    for (const part of node.text().split(/\r?\n/u)) {
      const cleaned = words(part);
      if (cleaned !== '') blocks.push(cleaned);
    }
  });
  return blocks;
}

/**
 * Parses the Illinois Coroners Association roster HTML into verified `<County> County` rows.
 * - Reads strictly `<Name>` followed by `<County> County Coroner`.
 * - Drops Cook County (appointed Medical Examiner), addresses/phones/emails, and `District N Member`.
 * - Refuses any county claimed by two different names (`duplicate_county`).
 */
export function parseIlCoronersRosterHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly countyCount: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const lines = extractRosterLines(html);
  if (lines.length === 0) return null;

  const byCounty = new Map<
    string,
    { readonly name: string; readonly titleLine: string } | 'conflict'
  >();
  const unread: string[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const countyMatch = COUNTY_CORONER_RE.exec(line);
    if (countyMatch?.[1] === undefined) continue;

    const county = normalizeIlCounty(countyMatch[1]);
    if (county === null || county === 'Cook County') continue;

    // Look back up to 2 lines for the coroner's name (skipping blank/role decoration lines).
    let rawName = '';
    for (let back = 1; back <= 2 && i - back >= 0; back += 1) {
      const prev = lines[i - back] ?? '';
      if (
        prev === '' ||
        SKIP_LINE_RE.test(prev) ||
        COUNTY_CORONER_RE.test(prev) ||
        STREET_OR_PHONE_RE.test(prev) ||
        looksPersonal(prev)
      ) {
        continue;
      }
      rawName = prev.replace(/^(?:Coroner|Hon(?:orable)?\.?|Dr\.?)\s+/iu, '').trim();
      break;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName) || STREET_OR_PHONE_RE.test(rawName)) {
      unread.push(`${county} | non_sitting_or_missing_name`);
      continue;
    }
    const holder = holderName(rawName);
    if (holder === null || !holder.first || !holder.last || hasUnsafeComma(rawName, holder)) {
      unread.push(`${county} | invalid_name:${rawName}`);
      continue;
    }

    const existing = byCounty.get(county);
    if (existing === undefined) {
      byCounty.set(county, { name: holder.full, titleLine: line });
    } else if (
      existing !== 'conflict' &&
      existing.name.toLowerCase() !== holder.full.toLowerCase()
    ) {
      byCounty.set(county, 'conflict');
      unread.push(`${county} | duplicate_county_conflict`);
    }
  }

  const rows: DirectoryRow[] = [];
  for (const [county, entry] of [...byCounty.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (entry === 'conflict') continue;
    const holder = holderName(entry.name);
    if (holder === null) continue;
    rows.push(
      directoryRow({
        directory: IL_CORONERS_ROSTER.key,
        unit: { state: 'IL', name: county, kind: 'county', county: null },
        officeTitle: 'Coroner',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${entry.name} | ${entry.titleLine}`,
        readOn: source.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unread: withoutContact(unread),
    countyCount: cleaned.rows.length,
  };
}

/** Reads the Illinois Coroners Association roster through the fetcher. */
export async function readIlCoronersRoster(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_CORONERS_ROSTER.key;
  const page = await fetchBody(ctx, IL_CORONERS_ROSTER_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IL',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const parsed = parseIlCoronersRosterHtml(new TextDecoder('utf-8').decode(page.bytes), {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.countyCount < IL_CORONERS_MIN_COUNTIES) {
    return { kind: 'format', directory, url: page.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
