// Idaho statewide District Judges (Judicial Districts 1 through 7) and county Magistrate Judges
// from the Idaho Supreme Court Judicial Directory (`isc.idaho.gov`).
//
// Parses only the structured judge `name`, `function`, `courts`, and `districts` entries embedded
// in the directory's `#__NUXT_DATA__` payload; addresses, phone numbers, faxes, and emails are
// never read or retained. Senior judges are excluded.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['id-isc-trial-judges'] as const;

export const ID_TRIAL_JUDGES_URL = 'https://isc.idaho.gov/about-the-courts/judicial-directory';

export const ID_TRIAL_JUDGES: DirectorySource = {
  key: 'id-isc-trial-judges',
  state: 'ID',
  name: 'Idaho Supreme Court Judicial Directory (District and Magistrate Judges)',
  publisher: 'Idaho Supreme Court',
  url: ID_TRIAL_JUDGES_URL,
  hosts: ['isc.idaho.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://idaho.gov/about-us/privacy-policy/',
    sentence:
      'The State of Idaho Privacy Policy linked from isc.idaho.gov governs visitor privacy under Idaho public records law with no restriction on reading published judicial directories.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Idaho Judicial Directory covering all 51 District Judges across Judicial Districts 1-7 and county Magistrate Judges. Reads only name, judicial function, county, and district from the embedded directory payload; skips Senior Judges and all contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();
const SINGLE_COUNTY_RE = /^[A-Za-z][A-Za-z .'-]{1,40} County$/u;

/** Verified resident magistrate judge seat counts for multi-seat Idaho counties (others have 1). */
export const ID_MULTI_SEAT_MAGISTRATE_COUNTIES: Readonly<Record<string, number>> = {
  'Ada County': 21,
  'Canyon County': 11,
  'Kootenai County': 9,
  'Bannock County': 5,
  'Bonneville County': 5,
  'Twin Falls County': 4,
  'Nez Perce County': 3,
  'Bonner County': 2,
  'Payette County': 2,
  'Elmore County': 2,
  'Cassia County': 2,
  'Jerome County': 2,
  'Bingham County': 2,
};

/** Returns the verified magistrate judge seat count for an Idaho county name. */
export function idMagistrateSeatCount(countyName: string): number {
  return ID_MULTI_SEAT_MAGISTRATE_COUNTIES[countyName] ?? 1;
}

/**
 * Extracts a magistrate's home (primary) county from the directory's `courts` value. When a
 * magistrate serves two counties (for example `Payette County, Washington County` or
 * `Payette County / Washington County`), returns only the first (home) county so the seat is
 * counted in the home county alone.
 */
export function primaryIdahoCounty(rawCourts: string): string | null {
  const cleaned = words(rawCourts);
  if (cleaned === '') return null;
  if (SINGLE_COUNTY_RE.test(cleaned)) return cleaned;
  const parts = cleaned
    .split(/\s*(?:,|\/|;|\band\b|&)\s*/iu)
    .map((part) => words(part))
    .filter((part) => part !== '');
  if (parts.length < 2) return null;
  const first = parts[0] ?? '';
  if (SINGLE_COUNTY_RE.test(first)) return first;
  if (
    /^[A-Za-z][A-Za-z .'-]{1,33}$/u.test(first) &&
    parts.slice(1).some((p) => /County$/u.test(p))
  ) {
    const candidate = `${first} County`;
    if (SINGLE_COUNTY_RE.test(candidate)) return candidate;
  }
  return null;
}

const DISTRICT_ORDINALS: Readonly<Record<string, string>> = {
  'FIRST JUDICIAL DISTRICT': 'First Judicial District',
  'SECOND JUDICIAL DISTRICT': 'Second Judicial District',
  'THIRD JUDICIAL DISTRICT': 'Third Judicial District',
  'FOURTH JUDICIAL DISTRICT': 'Fourth Judicial District',
  'FIFTH JUDICIAL DISTRICT': 'Fifth Judicial District',
  'SIXTH JUDICIAL DISTRICT': 'Sixth Judicial District',
  'SEVENTH JUDICIAL DISTRICT': 'Seventh Judicial District',
};

function deref(arr: readonly unknown[], value: unknown): unknown {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < arr.length
    ? arr[value]
    : value;
}

function stringField(arr: readonly unknown[], rawField: unknown): string {
  const obj = deref(arr, rawField);
  if (typeof obj === 'string') return words(obj);
  if (obj && typeof obj === 'object' && !Array.isArray(obj) && 'value' in obj) {
    const val = deref(arr, (obj as Record<string, unknown>).value);
    if (typeof val === 'string') return words(val);
  }
  return '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Parses the Idaho Judicial Directory HTML (`#__NUXT_DATA__` payload) into `DirectoryRow` rows. */
export function parseIdTrialJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rawPayload = $('#__NUXT_DATA__').html();
  if (!rawPayload) return null;

  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawPayload);
  } catch {
    return null;
  }
  if (!Array.isArray(parsedJson) || parsedJson.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const seenMagistrates = new Set<string>();
  const magistrateCountByCounty = new Map<string, number>();

  for (const item of parsedJson) {
    if (!isRecord(item) || !('name' in item) || !('function' in item) || !('districts' in item)) {
      continue;
    }
    const rawName = stringField(parsedJson, item.name);
    const fn = stringField(parsedJson, item.function);
    const rawCounty = stringField(parsedJson, item.courts);
    const districtUpper = stringField(parsedJson, item.districts).toUpperCase();

    if (rawName === '' || fn === '') continue;
    if (/\bsenior\b/iu.test(fn) || isBlockedJudgeText(rawName)) continue;

    const isDistrict = fn === 'District Judge' || fn === 'Administrative District Judge';
    const isMagistrate = fn === 'Magistrate Judge';
    if (!isDistrict && !isMagistrate) {
      unread.push(`${fn} | ${rawName}`);
      continue;
    }

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${fn} | ${rawName}`);
      continue;
    }

    if (isDistrict) {
      const districtTitle = DISTRICT_ORDINALS[districtUpper];
      if (!districtTitle) {
        unread.push(`${fn} | ${rawName} | ${districtUpper}`);
        continue;
      }
      const officeTitle = `Idaho District Judge, ${districtTitle}`;
      const key = `${officeTitle}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: ID_TRIAL_JUDGES.key,
          unit: { state: 'ID', name: 'Idaho', kind: null, county: null },
          officeTitle,
          holder,
          role: fn,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: `${officeTitle} | ${holder.full} | ${fn}`,
          readOn: source.readOn,
        }),
      );
      continue;
    }

    // Magistrate Judge (county-level retention election in Idaho). Count a magistrate serving
    // two counties in the home county only, never double-counting or exceeding seat capacity.
    const county = primaryIdahoCounty(rawCounty);
    if (county === null) {
      unread.push(`${fn} | ${rawName} | ${rawCounty}`);
      continue;
    }
    const magistrateKey = holder.full.toLowerCase();
    if (seenMagistrates.has(magistrateKey)) continue;
    const placedSoFar = magistrateCountByCounty.get(county) ?? 0;
    if (placedSoFar >= idMagistrateSeatCount(county)) {
      unread.push(`${fn} | ${rawName} | ${county} | over_seat_count`);
      continue;
    }
    seenMagistrates.add(magistrateKey);
    magistrateCountByCounty.set(county, placedSoFar + 1);

    const officeTitle = `${county} Magistrate Judge`;
    rows.push(
      directoryRow({
        directory: ID_TRIAL_JUDGES.key,
        unit: { state: 'ID', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        role: fn,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full} | ${districtUpper}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Idaho Supreme Court Judicial Directory through the fetcher. */
export async function readIdTrialJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_TRIAL_JUDGES.key;
  const file = await fetchBody(ctx, ID_TRIAL_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'ID',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseIdTrialJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 45) {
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
