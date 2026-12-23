// Oakland County, Michigan sitting elected Board of Commissioners across all 19 commissioner
// districts from the official Oakland County website
// (`https://www.oaklandcountymi.gov/government/board-of-commissioners/commissioners`).
//
// Under MCL § 46.401 et seq., the Oakland County Board of Commissioners consists of 19 members
// elected by single-member district. Reads only the commissioner district number and name from the
// embedded navigation model (`District <n> - <Name>`); zero contact data is parsed or retained.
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

export const SOURCE_IDS = ['mi-oakland-commission'] as const;

export const MI_OAKLAND_COMMISSION_URL =
  'https://www.oaklandcountymi.gov/government/board-of-commissioners/commissioners';
export const MI_OAKLAND_MIN_SEATS = 15;

export const MI_OAKLAND_COMMISSION: DirectorySource = {
  key: 'mi-oakland-commission',
  state: 'MI',
  name: 'Oakland County Board of Commissioners Roster',
  publisher: 'Oakland County, Michigan',
  url: MI_OAKLAND_COMMISSION_URL,
  hosts: ['www.oaklandcountymi.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.oaklandcountymi.gov/government/terms-of-use',
    sentence:
      'Official Oakland County government directory of elected commissioners; the Oakland County Open Data Terms of Use expressly allow retrieving, copying, and reusing published public records for any lawful purpose.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Official single-page roster of all 19 sitting elected Oakland County Board of Commissioners members by district. Contains no contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_TITLE_RE = /"Title"\s*:\s*"District\s+(\d{1,2})\s*[-–—]\s*([^"\\]{3,80})"/gu;
const ESCAPED_DISTRICT_TITLE_RE =
  /\\"Title\\"\s*:\s*\\"District\s+(\d{1,2})\s*[-–—]\s*([^"\\]{3,80})\\"/gu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|commissioner|district)\b/iu;

function decodeUnicodeEscapes(value: string): string {
  return value.replace(/\\u([0-9a-fA-F]{4})/gu, (_m, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
}

/**
 * Parses the Oakland County Board of Commissioners HTML into `DirectoryRow` entries.
 * Returns null if fewer than `minSeats` distinct districts parse cleanly.
 */
export function parseMiOaklandCommissionHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minSeats: number | null = MI_OAKLAND_MIN_SEATS,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;

  const byDistrict = new Map<number, string>();
  const unread: string[] = [];

  for (const re of [ESCAPED_DISTRICT_TITLE_RE, DISTRICT_TITLE_RE]) {
    re.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = re.exec(html)) !== null) {
      const distNum = Number(match[1]);
      if (!Number.isInteger(distNum) || distNum < 1 || distNum > 25) continue;
      if (byDistrict.has(distNum)) continue;
      const rawName = words(decodeUnicodeEscapes(match[2] ?? ''));
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        unread.push(`District ${String(distNum)} | ${rawName}`);
        continue;
      }
      byDistrict.set(distNum, rawName);
    }
  }

  const rawRows: DirectoryRow[] = [];
  for (const [distNum, rawName] of [...byDistrict.entries()].sort(([a], [b]) => a - b)) {
    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`District ${String(distNum)} | ${rawName}`);
      continue;
    }

    const seat = `District ${String(distNum)}`;
    rawRows.push(
      directoryRow({
        directory: MI_OAKLAND_COMMISSION.key,
        unit: { state: 'MI', name: 'Oakland County', kind: 'county', county: null },
        officeTitle: 'Commissioner',
        bodyName: 'Board of Commissioners',
        seat,
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `Oakland County Board of Commissioners | ${seat} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minSeats !== null && rawRows.length < minSeats) return null;

  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Oakland County Board of Commissioners roster. */
export async function readMiOaklandCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = MI_OAKLAND_COMMISSION.key;
  const page = await fetchBody(ctx, MI_OAKLAND_COMMISSION_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MI',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseMiOaklandCommissionHtml(html, {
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
