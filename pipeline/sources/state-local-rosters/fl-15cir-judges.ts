// Florida Fifteenth Judicial Circuit (Palm Beach County) sitting elected Circuit Judges and
// County Court Judges from the official Fifteenth Judicial Circuit website
// (`https://15thcircuit.com/judges-by-division?field_court_value=0` for Circuit Court and
// `https://15thcircuit.com/judges-by-division?field_court_value=1` for County Court).
//
// Under Fla. Const. art. V, §§ 10-11, Palm Beach County's 35 Circuit Judges and 20 County Court
// Judges are elected in nonpartisan elections to six-year terms. Reads only `.judge-listing-name`
// headings and Chief Judge division tags, deduplicating judges assigned to multiple divisions;
// judicial assistant names, phone numbers, and courthouse addresses are never parsed.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-15cir-judges'] as const;

export const FL_15CIR_CIRCUIT_URL =
  'https://15thcircuit.com/judges-by-division?field_court_value=0';
export const FL_15CIR_COUNTY_URL = 'https://15thcircuit.com/judges-by-division?field_court_value=1';

export const FL_15CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Fifteenth Judicial Circuit Judges Directory (Palm Beach County)',
  publisher: 'Fifteenth Judicial Circuit of Florida',
  url: FL_15CIR_CIRCUIT_URL,
  hosts: ['15thcircuit.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Fifteenth Judicial Circuit of Florida (Palm Beach County) directories of sitting elected Circuit Judges and County Court Judges. Deduplicates multi-division listings and discards judicial assistant, phone, and courthouse contact details at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

/** Parses one 15th Circuit judges-by-division HTML page (Circuit or County Court). */
export function parseFl15JudgesHtml(
  html: string,
  court: 'circuit' | 'county',
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.judge-box').toArray();
  if (cards.length === 0) return null;

  const officeTitle =
    court === 'circuit'
      ? 'Circuit Judge, Judicial Circuit 15'
      : 'County Court Judge, Palm Beach County';
  const unit =
    court === 'county'
      ? { state: 'FL', name: 'Palm Beach County', kind: 'county' as const, county: null }
      : { state: 'FL', name: 'Florida', kind: null, county: null };

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('h3.judge-listing-name').first().text());
    if (rawName === '') continue;

    const divText = words($(card).find('.views-field-field-judge-division').text());
    if (/\b(?:Senior|Magistrate|Hearing\s+Officer)\b/iu.test(divText)) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      if (!/\b(?:vacant|senior)\b/iu.test(rawName)) {
        unread.push(`${court} | ${rawName}`);
      }
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bChief\s+Judge\b/iu.test(divText)
      ? 'Chief Judge'
      : court === 'circuit'
        ? 'Circuit Judge'
        : 'County Court Judge';

    rows.push(
      directoryRow({
        directory: FL_15CIR_JUDGES.key,
        unit,
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads both 15th Judicial Circuit judge court pages (Circuit and County) through the fetcher. */
export async function readFl15CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_15CIR_JUDGES.key;
  const circuitFile = await fetchBody(ctx, FL_15CIR_CIRCUIT_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (circuitFile.kind !== 'ok') return readFailure(directory, circuitFile);

  const countyFile = await fetchBody(ctx, FL_15CIR_COUNTY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (countyFile.kind !== 'ok') return readFailure(directory, countyFile);

  const circuitParsed = parseFl15JudgesHtml(
    new TextDecoder('utf-8').decode(circuitFile.bytes),
    'circuit',
    { sourceUrl: circuitFile.finalUrl, readOn: ctx.today },
  );
  const countyParsed = parseFl15JudgesHtml(
    new TextDecoder('utf-8').decode(countyFile.bytes),
    'county',
    { sourceUrl: countyFile.finalUrl, readOn: ctx.today },
  );
  if (circuitParsed === null || countyParsed === null) {
    return { kind: 'format', directory, url: FL_15CIR_CIRCUIT_URL };
  }

  const allRows = [...circuitParsed.rows, ...countyParsed.rows];
  if (allRows.length < 40 || allRows.length > 80) {
    return { kind: 'format', directory, url: FL_15CIR_CIRCUIT_URL };
  }
  allRows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(
      clean.rows,
      2,
      clean.droppedContact,
      circuitParsed.unread.length + countyParsed.unread.length,
    ),
    refused: [],
    failed: [],
    unreadLines: [...circuitParsed.unread, ...countyParsed.unread],
  };
}
