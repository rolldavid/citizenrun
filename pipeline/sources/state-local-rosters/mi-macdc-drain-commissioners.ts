// Michigan sitting elected County Drain Commissioners (and Public Works / Water Resources
// Commissioners exercising statutory Drain Commissioner duties under MCL 280.21) across all 83
// Michigan counties from the Michigan Association of County Drain Commissioners interactive
// directory (`macdc.us/members/contact-your-drain-commissioner/`).
//
// Reads ONLY the county name and the first person/title line from the embedded `data-mapdata`
// JSON on the single directory page; phone numbers, fax numbers, emails, and street addresses are
// never parsed or retained, and every output row passes `cleanRows`.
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

export const SOURCE_IDS = ['mi-macdc-drain-commissioners'] as const;

export const MI_MACDC_URL = 'https://macdc.us/members/contact-your-drain-commissioner/';
export const MI_COUNTY_COUNT = 83;

export const MI_MACDC_DRAIN_COMMISSIONERS: DirectorySource = {
  key: 'mi-macdc-drain-commissioners',
  state: 'MI',
  name: 'Michigan Association of County Drain Commissioners Directory',
  publisher: 'Michigan Association of County Drain Commissioners',
  url: MI_MACDC_URL,
  hosts: ['macdc.us'],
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
    'Single-page directory covering all 83 Michigan counties from the embedded Mapplic county JSON on macdc.us. Extracts only the county name and sitting County Drain Commissioner / Water Resources Commissioner name; strips all phone, fax, email, and street address lines.',
};

const MAX_BYTES = 1_500_000;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|tbd|tba|unknown|open|unfilled|none|n\/a|interim|acting|pending|office|county|drain|commissioner|public\s+works|water\s+resources|road\s+commission|board\s+of|contact|phone)\b/iu;

const IsoDateSchema = z.iso.date();

const MapLocationSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
});

const MapDataSchema = z.object({
  levels: z
    .array(
      z.object({
        locations: z.array(MapLocationSchema).optional(),
      }),
    )
    .optional(),
});

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Resolves the canonical Michigan County Drain Commissioner title for `exactTitles` in `s09-local`. */
export function miMacdcDrainTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (seat !== null || words(role) !== 'Drain Commissioner') return null;
  return `${words(unitName)} Drain Commissioner`;
}

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw).replace(/\s+County$/iu, '');
  if (cleaned === '' || /\d/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

function extractNameFromDescription(descHtml: string): string | null {
  // Replace block/break tags with newlines, then inspect the first non-empty text lines.
  const withBreaks = descHtml
    .replace(/<br\s*\/?>/giu, '\n')
    .replace(/<\/(?:p|div|li|h[1-6])>/giu, '\n');
  const lines = load(`<div>${withBreaks}</div>`)
    .text()
    .split('\n')
    .map((line) => words(line))
    .filter((line) => line !== '');

  for (const line of lines.slice(0, 3)) {
    // Skip lines that are clearly phone numbers, street addresses, or county headers.
    if (
      /^(?:\(?\d{3}\)?|\d+\s+[A-Z]|P\.?\s*O\.?\s*Box|http|www\.|mailto:|Phone|Fax|Email)/iu.test(
        line,
      )
    ) {
      continue;
    }
    if (line.includes('@')) continue;

    // Skip counties where an appointed Road Commission, County Engineer, or Managing Director
    // exercises drain authority rather than an elected County Drain Commissioner.
    if (
      /\b(?:road\s+commisss?ion(?:er)?s?|county\s+engineer|superintendent|managing\s+director|director\s+of\s+public\s+services|administrator|manager)\b/iu.test(
        line,
      ) &&
      !/\b(?:drain|water\s+resources|public\s+works)\s+commissioner\b/iu.test(line)
    ) {
      return null;
    }

    // Typical MACDC format: `Mike Hard, County Drain Commissioner` or `Jim Nash, Water Resources Commissioner`.
    const namePart = line
      .split(
        /,?\s*(?:(?:County\s+)?(?:Drain\s+Commissioner|Water\s+Resources\s+Commissioner|Public\s+Works\s+Commissioner|Commissioner\s+of\s+Public\s+Works|Deputy\s+Drain|Interim|Acting|Office\s+of)|Commissioner$)/iu,
      )[0]
      ?.trim();
    if (!namePart) continue;

    // Strip any trailing role or professional credential (e.g. `, P.E.`, `- Drain Commissioner`).
    const clean = words(namePart)
      .replace(/\s*[-–—:]\s*.*$/u, '')
      .replace(/^(?:Hon\.?|Dr\.?)\s+/iu, '')
      .replace(/,?\s*\b(?:P\.?E\.?|P\.?S\.?|Esq\.?|CPA|PE)\b\.?/giu, '')
      .replace(/,\s*$/u, '')
      .trim();
    if (clean !== '') return clean;
  }

  return null;
}

/** Parses the MACDC directory HTML (`data-mapdata`) into `DirectoryRow` records. */
export function parseMiMacdcHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rawJson = $('[data-mapdata]').first().attr('data-mapdata');
  if (!rawJson) return null;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawJson);
  } catch {
    return null;
  }

  const data = MapDataSchema.safeParse(parsedJson);
  if (!data.success) return null;

  const locations = (data.data.levels ?? []).flatMap((lvl) => lvl.locations ?? []);
  if (locations.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenCounties = new Set<string>();

  for (const loc of locations) {
    const countyName = normalizeCountyName(loc.title ?? '');
    if (!countyName) continue;
    const key = countyName.toLowerCase();
    if (seenCounties.has(key)) continue;

    const desc = loc.description ?? '';
    if (desc === '') continue;

    // Skip counties whose entry explicitly lists a Board of Road Commissioners or vacant office
    // rather than an individual sitting elected Drain Commissioner.
    if (/\b(?:vacant|road\s+commission\s+handles|no\s+drain\s+commissioner)\b/iu.test(desc)) {
      continue;
    }

    const rawName = extractNameFromDescription(desc);
    if (rawName === null) continue;
    if (BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${countyName} | ${rawName}`);
      continue;
    }

    seenCounties.add(key);
    rows.push(
      directoryRow({
        directory: MI_MACDC_DRAIN_COMMISSIONERS.key,
        unit: { state: 'MI', name: countyName, kind: 'county', county: null },
        officeTitle: 'Drain Commissioner',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${countyName} — Drain Commissioner: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Fetches and parses the Michigan Association of County Drain Commissioners directory. */
export async function readMiMacdcDrainCommissioners(
  ctx: RunContext,
  opts?: { readonly url?: string },
): Promise<DirectoryRead> {
  const url = opts?.url ?? MI_MACDC_URL;
  const body = await fetchBody(ctx, url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (body.kind !== 'ok') {
    return readFailure(MI_MACDC_DRAIN_COMMISSIONERS.key, body);
  }

  const html = new TextDecoder().decode(body.bytes);
  const parsed = parseMiMacdcHtml(html, {
    sourceUrl: body.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) {
    return { kind: 'format', directory: MI_MACDC_DRAIN_COMMISSIONERS.key, url };
  }

  const cleaned = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory: MI_MACDC_DRAIN_COMMISSIONERS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
