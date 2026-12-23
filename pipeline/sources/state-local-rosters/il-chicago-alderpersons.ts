// Chicago sitting elected City Council Alderpersons (Wards 1–50) from the City of Chicago Open
// Data Portal Socrata dataset `Ward Offices` (`data.cityofchicago.org/resource/htai-wnw4.json`).
//
// Under 65 ILCS 20/21-22(a), the City of Chicago elects one Alderperson from each of its 50 wards
// to a four-year term. Queries ONLY `$select=ward,alderman` so ward office addresses, phone
// numbers, fax numbers, email addresses, and personal websites are never requested or read.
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

export const SOURCE_IDS = ['il-chicago-alderpersons'] as const;

export const IL_CHICAGO_WARDS_PAGE_URL =
  'https://data.cityofchicago.org/Administration-Finance/Ward-Offices/htai-wnw4';
export const IL_CHICAGO_WARDS_API_URL =
  'https://data.cityofchicago.org/resource/htai-wnw4.json?$select=ward,alderman&$limit=100';
export const IL_CHICAGO_MIN_WARDS = 45;

export const IL_CHICAGO_ALDERPERSONS: DirectorySource = {
  key: 'il-chicago-alderpersons',
  state: 'IL',
  name: 'City of Chicago Data Portal Ward Offices (Alderpersons)',
  publisher: 'City of Chicago',
  url: IL_CHICAGO_WARDS_PAGE_URL,
  hosts: ['data.cityofchicago.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.chicago.gov/city/en/narr/foia/data_disclaimer.html',
    sentence:
      'City of Chicago open data portal terms provide free public access and reuse of municipal open datasets with attribution and standard liability disclaimers.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official City of Chicago Socrata open-data dataset (htai-wnw4) listing all 50 sitting elected Alderpersons for Wards 1-50. Requests only ward and alderman columns via $select so addresses, phones, faxes, and emails are never fetched.',
};

const MAX_JSON_BYTES = 250_000;
const IsoDateSchema = z.iso.date();

const RowSchema = z.object({
  ward: z.union([z.string(), z.number()]).optional(),
  alderman: z.string().optional(),
});

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|open|unfilled|none|n\/a|unknown)\b/iu;

/** Converts `Last, First Middle` (with optional generational suffix) into `First Middle Last`. */
export function normalizeLastFirstName(raw: string): string {
  const cleaned = words(raw);
  if (!cleaned.includes(',')) {
    return cleaned.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.');
  }
  const parts = cleaned.split(',').map((p) => words(p));
  const last = parts[0] ?? '';
  const rest = parts.slice(1).join(' ');
  const suffixMatch = /\b(Jr\.?|Sr\.?|II|III|IV|V)(?=$|\s|,)/u.exec(rest);
  if (suffixMatch?.[1]) {
    const firstMid = words(rest.replace(suffixMatch[0], ''));
    const stdSuffix = /^(?:Jr|Sr)\.?$/u.test(suffixMatch[1])
      ? `${suffixMatch[1].replace(/\.$/u, '')}.`
      : suffixMatch[1];
    return `${firstMid} ${last}, ${stdSuffix}`;
  }
  return words(`${rest} ${last}`);
}

/** Canonical Chicago Alderperson template title (`Chicago city Alderperson, Ward <1..50>`). */
export function ilChicagoAlderpersonTitle(
  unitName: string,
  role: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Chicago city' || role !== 'Alderperson' || seat === null) return null;
  if (!/^Ward (?:[1-9]|[1-4]\d|50)$/u.test(seat)) return null;
  return `Chicago city Alderperson, ${seat}`;
}

/** Parses the City of Chicago Socrata Ward Offices JSON response into `DirectoryRow` entries. */
export function parseIlChicagoAlderpersonsJson(
  jsonText: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || parsed.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seenWards = new Set<number>();

  for (const raw of parsed) {
    const item = RowSchema.safeParse(raw);
    if (!item.success) {
      unread.push('invalid_schema');
      continue;
    }
    const wardNum = Number(String(item.data.ward ?? '').trim());
    if (!Number.isInteger(wardNum) || wardNum < 1 || wardNum > 50) {
      unread.push(`invalid_ward:${String(item.data.ward ?? '')}`);
      continue;
    }
    if (seenWards.has(wardNum)) continue;

    const rawName = words(item.data.alderman ?? '');
    if (rawName === '' || NON_INCUMBENT.test(rawName)) {
      unread.push(`Ward ${String(wardNum)} | non_sitting`);
      continue;
    }

    const formatted = normalizeLastFirstName(rawName);
    const holder = holderName(formatted);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(formatted, holder)
    ) {
      unread.push(`Ward ${String(wardNum)} | invalid_name:${formatted}`);
      continue;
    }

    seenWards.add(wardNum);
    const seat = `Ward ${String(wardNum)}`;
    rows.push(
      directoryRow({
        directory: IL_CHICAGO_ALDERPERSONS.key,
        unit: { state: 'IL', name: 'Chicago city', kind: 'city', county: 'Cook County' },
        officeTitle: 'Alderperson',
        bodyName: 'City Council',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Chicago city | Alderperson, ${seat} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  rows.sort((a, b) => {
    const na = Number((a.seat ?? '').replace(/\D+/gu, ''));
    const nb = Number((b.seat ?? '').replace(/\D+/gu, ''));
    return na - nb;
  });

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all 50 sitting Chicago Alderpersons from the Chicago Data Portal. */
export async function readIlChicagoAlderpersons(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IL_CHICAGO_ALDERPERSONS.key;
  const file = await fetchBody(ctx, IL_CHICAGO_WARDS_API_URL, {
    class: 'adapter',
    maxBytes: MAX_JSON_BYTES,
    state: 'IL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const text = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIlChicagoAlderpersonsJson(text, {
    sourceUrl: IL_CHICAGO_WARDS_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const cleaned = cleanRows(parsed.rows);
  if (cleaned.rows.length < IL_CHICAGO_MIN_WARDS) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
