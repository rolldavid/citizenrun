// Alabama sitting county Probate Judges and Circuit Clerks from the Alabama Secretary of State's
// County Official Lookup (`https://www.sos.alabama.gov/city-county-lookup/probate-judges` and
// `https://www.sos.alabama.gov/city-county-lookup/circuit-clerk`).
//
// Only the county name, office label, and incumbent name are read; physical addresses, mailing
// addresses, and phone numbers are ignored at parse and every row passes `cleanRows`. Counties
// listing more than one distinct officeholder for a single office (such as multi-division
// Jefferson County) are skipped rather than guessed.
import { load } from 'cheerio';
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

export const AL_PROBATE_URL = 'https://www.sos.alabama.gov/city-county-lookup/probate-judges';
export const AL_CIRCUIT_URL = 'https://www.sos.alabama.gov/city-county-lookup/circuit-clerk';

export const AL_COUNTY_OFFICERS: DirectorySource = {
  key: 'al-sos-county-officers',
  state: 'AL',
  name: 'Alabama Secretary of State County Official Lookup (Probate Judges and Circuit Clerks)',
  publisher: 'Alabama Secretary of State',
  url: AL_PROBATE_URL,
  hosts: ['www.sos.alabama.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: AL_PROBATE_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder'],
  notes:
    'Reads sitting county Probate Judges and Circuit Clerks from the Alabama Secretary of State lookup pages in two requests; addresses and phone numbers are dropped at parse and multi-division counties are skipped.',
};

const MAX_PAGE_BYTES = 2_000_000;

export type AlabamaOfficeKind = 'Probate Judge' | 'Circuit Clerk';

const NON_INCUMBENT_WORDS =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deputy|assistant|chief\s+clerk|office|none|n\/a)\b/iu;

const EXPECTED_LABEL: Readonly<Record<AlabamaOfficeKind, RegExp>> = {
  'Probate Judge': /^judge\s+of\s+probate$/iu,
  'Circuit Clerk': /^circuit\s+clerk$/iu,
};

function normalizeCountyName(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  if (!/^[A-Za-z][A-Za-z.' -]{1,35}$/u.test(cleaned)) return null;
  return `${cleaned} County`;
}

/** Canonical Alabama county office title for exact placement against Alabama templates. */
export function alabamaOfficerTitle(unitName: string, role: string): string | null {
  if (!/^[A-Z][A-Za-z.' -]{1,35} County$/u.test(unitName)) return null;
  if (role !== 'Probate Judge' && role !== 'Circuit Clerk') return null;
  return `${unitName} ${role}`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses one Alabama Secretary of State county official lookup HTML page (`probate-judges` or
 * `circuit-clerk`). Returns null if the page does not contain the expected `.official-info`
 * structure.
 */
export function parseAlabamaOfficialPage(
  html: string,
  office: AlabamaOfficeKind,
  sourceUrl: string,
  readOn: string,
): {
  readonly rows: readonly DirectoryRow[];
  readonly skipped: number;
  readonly droppedContact: number;
} | null {
  const $ = load(html);
  const cards = $('div.official-info').toArray();
  if (cards.length === 0) return null;

  const labelRe = EXPECTED_LABEL[office];
  const byCounty = new Map<string, Set<string>>();
  let matchedCards = 0;
  let skipped = 0;

  for (const card of cards) {
    const headings = $(card)
      .find('h3')
      .toArray()
      .map((el) => words($(el).text()));
    const countyLabelIdx = headings.findIndex((text) => /^county:?$/iu.test(text));
    const rawCounty = countyLabelIdx >= 0 ? (headings[countyLabelIdx + 1] ?? '') : '';
    const countyName = normalizeCountyName(rawCounty);

    let rawName = '';
    for (const labelEl of $(card).find('p.label').toArray()) {
      const labelText = words($(labelEl).text()).replace(/:$/u, '').trim();
      if (!labelRe.test(labelText)) continue;
      const valueEl = $(labelEl).next('p.address');
      if (valueEl.length > 0) {
        rawName = words(valueEl.text()).replace(/\s+,/gu, ',');
        break;
      }
    }

    if (countyName === null || rawName === '') {
      skipped += 1;
      continue;
    }
    matchedCards += 1;

    if (NON_INCUMBENT_WORDS.test(rawName)) {
      skipped += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(holder.full, holder)
    ) {
      skipped += 1;
      continue;
    }

    const names = byCounty.get(countyName) ?? new Set<string>();
    names.add(holder.full);
    byCounty.set(countyName, names);
  }

  if (matchedCards === 0) return null;

  const rawRows: DirectoryRow[] = [];
  for (const [countyName, names] of [...byCounty.entries()].sort(([a], [b]) => byteOrder(a, b))) {
    // Skip counties with more than one distinct sitting officer (e.g., multi-division offices).
    if (names.size !== 1) {
      skipped += names.size;
      continue;
    }
    const [onlyName] = names;
    if (onlyName === undefined) continue;
    const holder = holderName(onlyName);
    if (holder === null) {
      skipped += 1;
      continue;
    }
    rawRows.push(
      directoryRow({
        directory: AL_COUNTY_OFFICERS.key,
        unit: { state: 'AL', name: countyName, kind: 'county', county: null },
        officeTitle: office,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: `${countyName} — ${office}: ${holder.full}`,
        readOn,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    skipped,
    droppedContact: cleaned.droppedContact,
  };
}

/** Parses both Alabama SOS county official lookup pages into a single `DirectoryRead`. */
export function parseAlabamaCountyOfficers(
  probateHtml: string,
  circuitHtml: string,
  readOn: string,
): DirectoryRead {
  const probate = parseAlabamaOfficialPage(probateHtml, 'Probate Judge', AL_PROBATE_URL, readOn);
  const circuit = parseAlabamaOfficialPage(circuitHtml, 'Circuit Clerk', AL_CIRCUIT_URL, readOn);
  if (probate === null || circuit === null) {
    return {
      kind: 'format',
      directory: AL_COUNTY_OFFICERS.key,
      url: probate === null ? AL_PROBATE_URL : AL_CIRCUIT_URL,
    };
  }
  const rows = [...probate.rows, ...circuit.rows].sort(
    (a, b) =>
      byteOrder(a.unit.name, b.unit.name) || byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''),
  );
  if (rows.length === 0) {
    return { kind: 'format', directory: AL_COUNTY_OFFICERS.key, url: AL_PROBATE_URL };
  }
  return {
    kind: 'ok',
    directory: AL_COUNTY_OFFICERS.key,
    rows,
    counts: countsOf(
      rows,
      2,
      probate.droppedContact + circuit.droppedContact,
      probate.skipped + circuit.skipped,
    ),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Fetches both Alabama Secretary of State county official lookup pages through the fetcher. */
export async function readAlabamaCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const probateRes = await fetchBody(ctx, AL_PROBATE_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'AL',
  });
  if (probateRes.kind !== 'ok') return readFailure(AL_COUNTY_OFFICERS.key, probateRes);

  const circuitRes = await fetchBody(ctx, AL_CIRCUIT_URL, {
    class: 'adapter',
    maxBytes: MAX_PAGE_BYTES,
    state: 'AL',
  });
  if (circuitRes.kind !== 'ok') return readFailure(AL_COUNTY_OFFICERS.key, circuitRes);

  const probateHtml = Buffer.from(probateRes.bytes).toString('utf8');
  const circuitHtml = Buffer.from(circuitRes.bytes).toString('utf8');
  return parseAlabamaCountyOfficers(probateHtml, circuitHtml, ctx.today);
}
