// San Mateo County Superior Court sitting judges from the Superior Court of California, County
// of San Mateo Directory of Judges (`sanmateo.courts.ca.gov/general-information/judges/directory-judges`).
//
// Reads only the bold/linked judicial officer name from column 1 and verifies a sitting Judge
// assignment in column 3 (excluding Commissioners); courthouse addresses, telephone numbers, and
// department emails below the name line are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-sanmateo-judges'] as const;

export const CA_SANMATEO_JUDGES_URL =
  'https://sanmateo.courts.ca.gov/general-information/judges/directory-judges';
export const CA_SANMATEO_MAX_JUDGES = 28;

export const CA_SANMATEO_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Superior Court of California, County of San Mateo Directory of Judges',
  publisher: 'Superior Court of California, County of San Mateo',
  url: CA_SANMATEO_JUDGES_URL,
  hosts: ['sanmateo.courts.ca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://sanmateo.courts.ca.gov/administrative/privacy-policy',
    sentence:
      'The San Mateo Superior Court privacy policy covers server logs and visitor privacy with no restriction on reading or reusing public judicial directory listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'asOf', 'selection'],
  notes:
    'Official San Mateo County Superior Court Directory of Judges. Filters strictly to sitting Judges (excluding appointed Court Commissioners); courthouse street addresses, phone numbers, and department emails are never retained.',
};

const MAX_BYTES = 1_500_000;
const OFFICE_TITLE = 'San Mateo County Superior Court Judge';
const EFFECTIVE_DATE_RE =
  /Effective\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(\d{4})/iu;
const MONTHS: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

const IsoDateSchema = z.iso.date();

function parseEffectiveDate(text: string): string | null {
  const m = EFFECTIVE_DATE_RE.exec(text);
  if (m === null) return null;
  const mm = MONTHS[(m[1] ?? '').toLowerCase()];
  const dd = (m[2] ?? '').padStart(2, '0');
  const yyyy = m[3] ?? '';
  if (!mm) return null;
  const candidate = `${yyyy}-${mm}-${dd}`;
  return IsoDateSchema.safeParse(candidate).success ? candidate : null;
}

/**
 * Parses the San Mateo County Superior Court Directory of Judges HTML into sitting Judge
 * `DirectoryRow` entries.
 */
export function parseCaSanMateoJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const trs = $('table tbody tr').toArray();
  if (trs.length === 0) return null;

  const asOf = parseEffectiveDate(words($.root().text()));
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const trEl of trs) {
    const tds = $(trEl).find('td').toArray();
    if (tds.length < 3) continue;

    const firstCell = $(tds[0]);
    const roleText = words($(tds[2]).text());
    if (roleText === '') continue;

    // Retain strictly sitting Judges; exclude appointed Commissioners. Note that a supervising
    // judge of commissioners holds a Judge title in addition to supervising commissioners.
    if (!/\bjudge\b/iu.test(roleText)) continue;

    const rawName = words(
      firstCell.find('strong').first().text() ||
        firstCell.find('a').not('[href^="mailto:"]').first().text(),
    );
    if (rawName === '') {
      unread.push(`San Mateo | ${roleText.slice(0, 60)}`);
      continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${roleText.slice(0, 60)}`);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: CA_SANMATEO_JUDGES.key,
        unit: { state: 'CA', name: 'San Mateo County', kind: 'county', county: null },
        officeTitle: OFFICE_TITLE,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${OFFICE_TITLE} | ${rawName}`),
        readOn: source.readOn,
        asOf,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SANMATEO_MAX_JUDGES) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads San Mateo County Superior Court sitting judges through the fetcher. */
export async function readCaSanMateoJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SANMATEO_JUDGES.key;
  const file = await fetchBody(ctx, CA_SANMATEO_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSanMateoJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 15) {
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
