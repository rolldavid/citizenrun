// North Dakota sitting elected County Commissioners across all 53 counties from the North Dakota
// Association of Counties (NDACo) County Officials Directory (`www.ndaco.org`).
//
// Under N.D.C.C. ch. 11-11, each North Dakota county is governed by an elected Board of County
// Commissioners (3 or 5 members). Single-office elected county officers (Auditor, Recorder,
// Sheriff, State's Attorney, Treasurer) are already read by `nd-courts.ts`; this adapter reads
// only current County Commissioners (Commission Chair, Commission Vice Chair, Commissioner).
// Street addresses, PO boxes, phone numbers, and email addresses are dropped at parse (D-084).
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

export const SOURCE_IDS = ['nd-ndaco-commissioners'] as const;

export const ND_NDACO_COMMISSIONERS_URL =
  'https://www.ndaco.org/?id=682&form_id=31&view_id=15&12%5Bcomparator%5D=like-contains&12%5Bvalue%5D=Commission&16%5Bcomparator%5D=LIKE&16%5Bvalue%5D=Current&action=Update+Parameters';

export const ND_NDACO_COMMISSIONERS: DirectorySource = {
  key: 'nd-ndaco-commissioners',
  state: 'ND',
  name: 'North Dakota Association of Counties County Commissioners Directory',
  publisher: 'North Dakota Association of Counties (NDACo)',
  url: ND_NDACO_COMMISSIONERS_URL,
  hosts: ['www.ndaco.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ndaco.org/disclaimer/',
    sentence:
      'The NDACo disclaimer states no restriction on automated reading or reuse of published public official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Single-request NDACo County Officials Directory listing current County Commissioners (Chair, Vice Chair, Commissioner) across all 53 North Dakota counties. Street addresses, PO boxes, phones, and emails are dropped at parse.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,35}) County$/u;
const ALLOWED_POSITION_RE = /^(?:Commission\s+Chair|Commission\s+Vice\s+Chair|Commissioner)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|open|unfilled|tbd|pending|unknown|none|n\/a|interim|acting|commissioner|county)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function roleOf(position: string): string | null {
  const lower = words(position).toLowerCase();
  if (lower === 'commission chair') return 'Chair';
  if (lower === 'commission vice chair') return 'Vice Chair';
  return null;
}

/**
 * Parses the NDACo County Officials Directory HTML (filtered to Current Commissioners) into
 * `DirectoryRow` entries. Returns null if no county blocks are found or `readOn` is invalid.
 */
export function parseNdNdacoCommissionersHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  let countiesSeen = 0;

  // Each county section has an <h3 data="show_county">Adams County</h3> followed by a sibling
  // <div class="deptinfo"> containing one <div class="eblock"> per sitting commissioner.
  for (const headingEl of $('h3[data="show_county"]').toArray()) {
    const countyName = words($(headingEl).text());
    if (!COUNTY_HEADING_RE.test(countyName)) continue;
    countiesSeen++;

    const container = $(headingEl).next('.deptinfo');
    if (container.length === 0) continue;

    for (const blockEl of container.find('.eblock').toArray()) {
      const block = $(blockEl);
      const position = words(block.attr('data-position') ?? block.find('.position').first().text());
      if (!ALLOWED_POSITION_RE.test(position)) continue;

      const rawName = words(block.find('.cpname').first().text().replace(/""+/gu, ' '));
      if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
        if (rawName !== '') unread.push(`${countyName} | ${position} | ${rawName}`);
        continue;
      }

      const holder = holderName(rawName);
      if (holder === null || hasUnsafeComma(rawName, holder)) {
        unread.push(`${countyName} | ${position} | ${rawName}`);
        continue;
      }

      const dedupeKey = `${countyName.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const role = roleOf(position);
      rows.push(
        directoryRow({
          directory: ND_NDACO_COMMISSIONERS.key,
          unit: { state: 'ND', name: countyName, kind: 'county', county: null },
          officeTitle: 'County Commissioner',
          bodyName: 'Board of County Commissioners',
          holder,
          role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${countyName} | ${position} | ${holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  }

  if (countiesSeen === 0 || rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.unit.name.toLowerCase()}|${a.holder?.full.toLowerCase() ?? ''}`,
      `${b.unit.name.toLowerCase()}|${b.holder?.full.toLowerCase() ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads the NDACo County Commissioners directory page through the fetcher. */
export async function readNdNdacoCommissioners(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ND_NDACO_COMMISSIONERS.key;
  const file = await fetchBody(ctx, ND_NDACO_COMMISSIONERS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ND',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseNdNdacoCommissionersHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
