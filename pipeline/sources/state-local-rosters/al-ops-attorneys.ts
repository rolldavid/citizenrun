// Alabama sitting elected District Attorneys from the Alabama Office of Prosecution Services
// (`ops.alabama.gov/find-my-district-attorney/`). Under Ala. Code § 12-17-180, Alabama elects
// one District Attorney in each of its 42 Judicial Circuits (covering all 67 counties) for a
// six-year term.
//
// Reads only the county heading, District Attorney name, circuit number, and optional office
// website from each accordion panel; P.O. boxes, street addresses, phones, and faxes are never
// retained. Deduplicates multi-county judicial circuits into one canonical row per circuit.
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
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['al-ops-attorneys'] as const;

export const AL_OPS_DIRECTORY_URL = 'https://ops.alabama.gov/find-my-district-attorney/';
export const AL_CIRCUIT_COUNT = 42;

export const AL_OPS_ATTORNEYS: DirectorySource = {
  key: 'al-ops-attorneys',
  state: 'AL',
  name: 'Alabama Office of Prosecution Services District Attorney Directory',
  publisher: 'Alabama Office of Prosecution Services',
  url: AL_OPS_DIRECTORY_URL,
  hosts: ['ops.alabama.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: AL_OPS_DIRECTORY_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'officePage', 'selection'],
  notes:
    'Official .gov directory of sitting elected District Attorneys across all 42 Alabama Judicial Circuits (covering all 67 counties). Street addresses, P.O. boxes, phones, and faxes are dropped at parse.',
};

const MAX_BYTES = 1_500_000;

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|district\s+attorney|circuit|n\/a)\b/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ops.alabama.gov',
  'facebook.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

/** Formats a positive integer as an English ordinal (`1` -> `1st`, `2` -> `2nd`, `19` -> `19th`). */
export function ordinal(n: number): string {
  const s = String(n);
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${s}th`;
  switch (n % 10) {
    case 1:
      return `${s}st`;
    case 2:
      return `${s}nd`;
    case 3:
      return `${s}rd`;
    default:
      return `${s}th`;
  }
}

/** Canonical Alabama Judicial Circuit District Attorney title matching Alabama court templates. */
export function alOpsAttorneyTitle(_unitName: string, role: string): string | null {
  if (/^District Attorney, \d+(?:st|nd|rd|th) Judicial Circuit$/u.test(role)) return role;
  return null;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/**
 * Parses the Alabama Office of Prosecution Services county accordion directory HTML into one
 * canonical `DirectoryRow` per Judicial Circuit.
 */
export function parseAlOpsAttorneysHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
  minCircuits = 35,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const panels = $('div.sow-accordion-panel').toArray();
  if (panels.length === 0) return null;

  const byCircuit = new Map<
    number,
    {
      readonly name: string;
      readonly counties: Set<string>;
      readonly officePage: string | null;
    }
  >();
  const unread: string[] = [];

  for (const panel of panels) {
    const rawCounty = words($(panel).find('.sow-accordion-title').first().text());
    if (!/\bCounty\b/iu.test(rawCounty)) continue;

    const border = $(panel).find('.sow-accordion-panel-border').first();
    if (border.length === 0) continue;

    // Find the first text heading (`<h2>`, `<h3>`, `<strong>`) that is not just an image wrapper.
    const headings = border
      .find('h2, h3, h4')
      .toArray()
      .map((el) => words($(el).text()))
      .filter((t) => t !== '');

    const rawName = (headings[0] ?? '')
      .replace(/^(?:hon\.?|honorable|district\s+attorney)\s+/iu, '')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/,\s*(II|III|IV|V|VI)\.$/u, ', $1')
      .replace(/\s+,/gu, ',')
      .trim();

    const bodyText = words(border.text());
    const circuitMatch =
      /\bCircuit\s+(\d{1,2})\b/iu.exec(bodyText) ??
      /\b(\d{1,2})(?:st|nd|rd|th)\s+Judicial\s+Circuit\b/iu.exec(bodyText);
    if (circuitMatch === null) {
      unread.push(`missing_circuit:${rawCounty}`);
      continue;
    }
    const circuitNum = Number(circuitMatch[1]);
    if (!Number.isInteger(circuitNum) || circuitNum < 1 || circuitNum > 60) continue;

    if (rawName === '' || BLOCKED_NAME.test(rawName)) continue;
    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`Circuit ${String(circuitNum)} (${rawCounty}) | ${rawName}`);
      continue;
    }

    let officePage: string | null = null;
    for (const a of border.find('a[href]').toArray()) {
      const candidate = validatedOfficeUrl($(a).attr('href'));
      if (candidate !== null) {
        officePage = candidate;
        break;
      }
    }

    const countyClean = rawCounty
      .replace(/\s*[-–]\s*Bessemer\s+Division$/iu, '')
      .replace(/\s+County$/iu, '')
      .trim();
    const existing = byCircuit.get(circuitNum);
    if (existing === undefined) {
      byCircuit.set(circuitNum, {
        name: holder.full,
        counties: new Set([countyClean]),
        officePage,
      });
    } else {
      existing.counties.add(countyClean);
    }
  }

  if (byCircuit.size < minCircuits) return null;

  const rows: DirectoryRow[] = [];
  for (const [circuitNum, info] of [...byCircuit.entries()].sort(([a], [b]) => a - b)) {
    const holder = holderName(info.name);
    if (holder === null) continue;
    const circuitLabel = `${ordinal(circuitNum)} Judicial Circuit`;
    const officeTitle = `District Attorney, ${circuitLabel}`;
    const countiesList = [...info.counties].sort().join(', ');

    rows.push(
      directoryRow({
        directory: AL_OPS_ATTORNEYS.key,
        unit: { state: 'AL', name: circuitLabel, kind: 'special_district', county: null },
        officeTitle,
        holder,
        officePage: info.officePage,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${officeTitle} (${countiesList}) | ${holder.full}`),
        readOn: source.readOn,
      }),
    );
  }

  return { rows, unread: withoutContact(unread) };
}

/** Reads the Alabama Office of Prosecution Services District Attorney directory through the fetcher. */
export async function readAlOpsAttorneys(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AL_OPS_ATTORNEYS.key;
  const file = await fetchBody(ctx, AL_OPS_DIRECTORY_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'AL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseAlOpsAttorneysHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
