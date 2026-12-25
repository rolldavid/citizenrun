// Missouri county Recorders of Deeds and combined Circuit Clerk & Ex-Officio Recorders of Deeds
// from the Recorders' Association of Missouri directory (`https://www.morecorders.com/`).
//
// Lists 111 Missouri counties (96 standalone recorders and 15 combined circuit clerks & ex-officio
// recorders). The directory is undated, so rows carry no `as_of` date and are intended to be
// compared against the December 31 roster snapshot during turnover windows. Reads only county
// name, office role, and sitting official name; never retains personal contact fields.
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

export const SOURCE_IDS = ['mo-recorders'] as const;

export const MO_RECORDERS_URL = 'https://www.morecorders.com/';
export const MO_RECORDERS_MIN_COUNTIES = 95;

export const MO_RECORDERS: DirectorySource = {
  key: 'mo-recorders',
  state: 'MO',
  name: "Recorders' Association of Missouri Directory",
  publisher: "Recorders' Association of Missouri",
  url: MO_RECORDERS_URL,
  hosts: ['www.morecorders.com', 'morecorders.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Undated directory of 111 Missouri county recorders (96 standalone Recorders of Deeds and 15 combined Circuit Clerk & Ex-Officio Recorders). Compare against snapshot before seating during turnover. Reads only county, office title, and official name; no contact fields retained.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const HONORIFIC_RE = /^(?:hon\.?|the\s+honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:CPA|MPA|JD|Esq\.?))+$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|recorder|clerk|county|courthouse|address|phone|fax|email)\b/iu;
const COMBINED_ROLE_RE = /\b(?:circuit\s+clerk|ex[-\s]?officio|combined)\b/iu;

const MO_COUNTY_SPECIAL: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb County',
  'de kalb': 'DeKalb County',
  'st charles': 'St. Charles County',
  'st. charles': 'St. Charles County',
  'st clair': 'St. Clair County',
  'st. clair': 'St. Clair County',
  'st francois': 'St. Francois County',
  'st. francois': 'St. Francois County',
  'ste genevieve': 'Ste. Genevieve County',
  'ste. genevieve': 'Ste. Genevieve County',
  'st louis': 'St. Louis County',
  'st. louis': 'St. Louis County',
  'st louis city': 'St. Louis city',
  'st. louis city': 'St. Louis city',
  'city of st louis': 'St. Louis city',
  'city of st. louis': 'St. Louis city',
};

function normalizeMoCounty(
  raw: string,
): { readonly name: string; readonly kind: 'county' | 'city' } | null {
  const cleaned = words(raw)
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/[:,-]+$/u, '')
    .trim();
  if (cleaned === '' || cleaned.length > 50) return null;
  const lower = cleaned
    .toLowerCase()
    .replace(/\s+county$/u, '')
    .trim();
  const special = MO_COUNTY_SPECIAL[lower];
  if (special !== undefined) {
    return { name: special, kind: special.endsWith('city') ? 'city' : 'county' };
  }
  const stem = cleaned.replace(/\s+county$/iu, '').trim();
  if (!/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(stem)) return null;
  if (/^(?:county|state|missouri|recorder|office|name|title)$/iu.test(stem)) return null;
  return { name: `${stem} County`, kind: 'county' };
}

/** Maps a Missouri recorder directory role to its canonical Missouri office title. */
export function moRecorderTitle(unitName: string, role: string): string | null {
  if (!unitName.endsWith('County') && !unitName.endsWith('city')) return null;
  if (role === 'Recorder of Deeds') return `${unitName} Recorder of Deeds`;
  if (role === 'Circuit Clerk & Ex-Officio Recorder of Deeds') {
    return `${unitName} Circuit Clerk and Ex-Officio Recorder of Deeds`;
  }
  return null;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type ParsedMoRecorders = {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
  readonly standalone: number;
  readonly combined: number;
};

/**
 * Parses `morecorders.com` HTML (table or directory cards) into undated `DirectoryRow` entries.
 * Returns null if no entries parse cleanly or fewer than `minCounties` counties are parsed.
 */
export function parseMoRecordersHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = MO_RECORDERS_MIN_COUNTIES,
): ParsedMoRecorders | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);

  type RawEntry = {
    readonly rawCounty: string;
    readonly rawName: string;
    readonly rawTitle: string;
  };
  const extracted: RawEntry[] = [];

  // 1. HTML tables (County | Name | Title or County | Recorder).
  $('table').each((_, table) => {
    const headerCells = $(table)
      .find('tr')
      .first()
      .find('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const countyIdx = headerCells.findIndex((h) => /\bcounty\b/u.test(h));
    const nameIdx = headerCells.findIndex((h) => /\b(?:recorder|name|official)\b/u.test(h));
    const titleIdx = headerCells.findIndex((h) => /\b(?:title|office|position|type)\b/u.test(h));
    if (countyIdx < 0 || nameIdx < 0 || countyIdx === nameIdx) return;

    $(table)
      .find('tr')
      .slice(1)
      .each((__, tr) => {
        const cols = $(tr).children('th, td').toArray();
        const rawCounty = words($(cols[countyIdx]).text());
        const rawName = words($(cols[nameIdx]).text());
        const rawTitle = titleIdx >= 0 ? words($(cols[titleIdx]).text()) : '';
        if (rawCounty && rawName) {
          extracted.push({ rawCounty, rawName, rawTitle });
        }
      });
  });

  // 2. Directory cards / list items when not structured as a table.
  if (extracted.length === 0) {
    $('.recorder-card, .county-card, .directory-item, .entry, article, li.county').each((_, el) => {
      const node = $(el);
      const rawCounty = words(node.find('.county, h2, h3, h4, strong').first().text());
      const rawName = words(node.find('.name, .recorder, .official').first().text());
      const rawTitle = words(node.find('.title, .role, .office').first().text());
      if (rawCounty && rawName) {
        extracted.push({ rawCounty, rawName, rawTitle });
      }
    });
  }

  if (extracted.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let standalone = 0;
  let combined = 0;

  for (const item of extracted) {
    const unit = normalizeMoCounty(item.rawCounty);
    if (unit === null) {
      unread.push(`${item.rawCounty} | ${item.rawName}`);
      continue;
    }
    const combinedRole =
      COMBINED_ROLE_RE.test(item.rawTitle) || COMBINED_ROLE_RE.test(item.rawName);
    const officeTitle = combinedRole
      ? 'Circuit Clerk & Ex-Officio Recorder of Deeds'
      : 'Recorder of Deeds';

    const cleanedName = item.rawName
      .replace(/\s*[-–—,]\s*(?:circuit\s+clerk.*|ex[-\s]?officio.*|recorder\s+of\s+deeds.*)$/iu, '')
      .replace(HONORIFIC_RE, '')
      .replace(CREDENTIAL_RE, '')
      .trim();

    if (cleanedName === '' || BLOCKED_NAME_RE.test(cleanedName)) {
      unread.push(`${unit.name} | ${item.rawName}`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(cleanedName, holder)
    ) {
      unread.push(`${unit.name} | ${cleanedName}`);
      continue;
    }
    const dedupKey = unit.name.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    if (combinedRole) combined += 1;
    else standalone += 1;

    rawRows.push(
      directoryRow({
        directory: MO_RECORDERS.key,
        unit: { state: 'MO', name: unit.name, kind: unit.kind, county: null },
        officeTitle,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${unit.name} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
        // Undated directory: asOf intentionally omitted (null) for turnover snapshot comparison.
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minCounties !== null && rawRows.length < minCounties) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
    standalone,
    combined,
  };
}

/** Fetches and parses the Recorders' Association of Missouri directory. */
export async function readMoRecorders(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MO_RECORDERS.key;
  const page = await fetchBody(ctx, MO_RECORDERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseMoRecordersHtml(html, {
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
