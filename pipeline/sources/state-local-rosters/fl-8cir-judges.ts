// Florida Eighth Judicial Circuit sitting Circuit and County Court Judges from the official
// Eighth Judicial Circuit website (`circuit8.org/circuit-judges/` and the six county judiciary
// pages for Alachua, Baker, Bradford, Gilchrist, Levy, and Union Counties; s. 26.021(8), F.S.).
//
// Reads only judge name headings (`h2`, `h3`, `h4`); any telephone directory entries, judicial
// assistant names, or courtroom locations are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-8cir-judges'] as const;

export const FL_8CIR_CIRCUIT_URL = 'https://circuit8.org/circuit-judges/';

export const FL_8CIR_COUNTY_PAGES = [
  {
    county: 'Alachua County',
    url: 'https://circuit8.org/courts-judges/alachua-county/alachua-county-judiciary/',
  },
  {
    county: 'Baker County',
    url: 'https://circuit8.org/courts-judges/baker-county/baker-county-judiciary/',
  },
  {
    county: 'Bradford County',
    url: 'https://circuit8.org/courts-judges/bradford-county/bradford-county-judiciary/',
  },
  {
    county: 'Gilchrist County',
    url: 'https://circuit8.org/courts-judges/gilchrist-county/gilchrist-county-judiciary/',
  },
  {
    county: 'Levy County',
    url: 'https://circuit8.org/courts-judges/levy-county/levy-county-judiciary/',
  },
  {
    county: 'Union County',
    url: 'https://circuit8.org/courts-judges/union-county/union-county-judiciary/',
  },
] as const;

export const FL_8CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Eighth Judicial Circuit Judiciary Directories',
  publisher: 'Eighth Judicial Circuit of Florida',
  url: FL_8CIR_CIRCUIT_URL,
  hosts: ['circuit8.org'],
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
    'Official Eighth Judicial Circuit pages listing all 14 sitting Circuit Judges and all sitting County Court Judges across Alachua, Baker, Bradford, Gilchrist, Levy, and Union Counties. Reads only judge headings.',
};

const MAX_BYTES = 1_500_000;
const CIRCUIT_OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 8';
const JUDGE_HEADING_RE = /^Judge\s+(.+)$/iu;
const IsoDateSchema = z.iso.date();

/** Extracts unique sitting judge headings (`Judge <Name>`) from an Eighth Circuit page. */
export function extractFl8CirJudgeHeadings(html: string): readonly string[] {
  const $ = load(html);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const el of $('h2, h3, h4').toArray()) {
    const text = words($(el).text());
    if (!JUDGE_HEADING_RE.test(text)) continue;
    if (isBlockedJudgeText(text)) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
  }
  return out;
}

/**
 * Parses the Eighth Judicial Circuit's Circuit Judges page and county judiciary pages into
 * sitting `DirectoryRow` entries. County court judges are identified by excluding judges who
 * appear on the Circuit Judges roster.
 */
export function parseFl8CirHtml(
  input: {
    readonly circuitHtml: string;
    readonly circuitUrl: string;
    readonly countyPages: readonly {
      readonly county: string;
      readonly url: string;
      readonly html: string;
    }[];
  },
  readOn: string,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;

  const circuitHeadings = extractFl8CirJudgeHeadings(input.circuitHtml);
  if (circuitHeadings.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const circuitNameKeys = new Set<string>();

  for (const heading of circuitHeadings) {
    const holder = parseJudgeName(heading);
    if (holder === null) {
      unread.push(`Circuit | ${heading}`);
      continue;
    }
    const key = holder.full.toLowerCase();
    if (circuitNameKeys.has(key)) continue;
    circuitNameKeys.add(key);

    rows.push(
      directoryRow({
        directory: FL_8CIR_JUDGES.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle: CIRCUIT_OFFICE_TITLE,
        holder,
        selection: 'elected',
        sourceUrl: input.circuitUrl,
        quote: words(`${CIRCUIT_OFFICE_TITLE} | ${heading}`),
        readOn,
      }),
    );
  }

  for (const page of input.countyPages) {
    const seenCounty = new Set<string>();
    const headings = extractFl8CirJudgeHeadings(page.html);
    for (const heading of headings) {
      const holder = parseJudgeName(heading);
      if (holder === null) {
        unread.push(`${page.county} | ${heading}`);
        continue;
      }
      const key = holder.full.toLowerCase();
      if (circuitNameKeys.has(key) || seenCounty.has(key)) continue;
      seenCounty.add(key);

      const officeTitle = `County Court Judge, ${page.county}`;
      rows.push(
        directoryRow({
          directory: FL_8CIR_JUDGES.key,
          unit: { state: 'FL', name: page.county, kind: 'county', county: null },
          officeTitle,
          holder,
          selection: 'elected',
          sourceUrl: page.url,
          quote: words(`${officeTitle} | ${heading}`),
          readOn,
        }),
      );
    }
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads the Eighth Judicial Circuit's Circuit and County Court judges through the fetcher. */
export async function readFl8CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_8CIR_JUDGES.key;
  const circuitFile = await fetchBody(ctx, FL_8CIR_CIRCUIT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (circuitFile.kind !== 'ok') return readFailure(directory, circuitFile);

  const countyPages: { readonly county: string; readonly url: string; readonly html: string }[] =
    [];
  for (const target of FL_8CIR_COUNTY_PAGES) {
    const file = await fetchBody(ctx, target.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'FL',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    countyPages.push({
      county: target.county,
      url: file.finalUrl,
      html: new TextDecoder('utf-8').decode(file.bytes),
    });
  }

  const parsed = parseFl8CirHtml(
    {
      circuitHtml: new TextDecoder('utf-8').decode(circuitFile.bytes),
      circuitUrl: circuitFile.finalUrl,
      countyPages,
    },
    ctx.today,
  );
  if (parsed === null) {
    return { kind: 'format', directory, url: circuitFile.finalUrl };
  }
  const circuitCount = parsed.rows.filter((r) => r.officeTitle === CIRCUIT_OFFICE_TITLE).length;
  if (circuitCount < 10 || circuitCount > 14) {
    return { kind: 'format', directory, url: circuitFile.finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      1 + countyPages.length,
      clean.droppedContact,
      parsed.unread.length,
    ),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
