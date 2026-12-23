// Tennessee sitting elected Circuit Court Clerks across all 95 Tennessee counties from the
// University of Tennessee County Technical Assistance Service (CTAS) directory
// (`https://www.ctas.tennessee.edu/circuit-court-clerks`).
//
// Under Tenn. Const. art. VI, § 13, each Tennessee county elects a Circuit Court Clerk for a
// four-year term. Reads only the County (`td.views-field-field-county`) and Official Name
// (`td.views-field-title`) columns; addresses, telephone numbers, and email addresses are never
// parsed or retained, and every emitted row passes `cleanRows`.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tn-ctas-circuit-clerks'] as const;

export const TN_CTAS_CIRCUIT_CLERKS_URL = 'https://www.ctas.tennessee.edu/circuit-court-clerks';
export const TN_CTAS_MIN_COUNTIES = 90;

export const TN_CTAS_CIRCUIT_CLERKS: DirectorySource = {
  key: 'tn-ctas-circuit-clerks',
  state: 'TN',
  name: 'Tennessee CTAS Circuit Court Clerks Directory',
  publisher: 'University of Tennessee County Technical Assistance Service',
  url: TN_CTAS_CIRCUIT_CLERKS_URL,
  hosts: ['www.ctas.tennessee.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ctas.tennessee.edu/privacy-statement',
    sentence:
      'Official public directory of sitting Tennessee Circuit Court Clerks published by the University of Tennessee County Technical Assistance Service; the privacy statement places no limit on automated reading or reuse of public official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection'],
  notes:
    'Public single-page directory of sitting elected Circuit Court Clerks across all 95 Tennessee counties. Reads only county and official name columns; street addresses, phones, and emails are discarded at parse.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb County',
  mcminn: 'McMinn County',
  mcnairy: 'McNairy County',
  'van buren': 'Van Buren County',
};

const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county)\b/iu;
const HONORIFIC_RE = /^(?:Hon\.?|Honorable)\s+/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|JD|J\.D\.|CPA|MBA|MPA|Ph\.?D\.?))+$/iu;

function canonicalTnCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const override = COUNTY_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  const full = `${cleaned} County`;
  return COUNTY_NAME_RE.test(full) ? full : null;
}

/** Maps a Tennessee CTAS Circuit Court Clerk row to its canonical Tennessee template title. */
export function tnCtasCircuitClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Circuit Court Clerk') return null;
  if (unitName === 'Davidson County' || unitName === 'Nashville-Davidson metropolitan government') {
    return `${unitName} Circuit Court Clerk`;
  }
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Circuit Court Clerk`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the CTAS Circuit Court Clerks table HTML into `DirectoryRow` entries.
 * Returns null if the table is missing or yields fewer than `minCounties` rows.
 */
export function parseTnCtasCircuitClerksHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = TN_CTAS_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const trs = $('tbody tr').toArray();
  if (trs.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const tr of trs) {
    const $tr = $(tr);
    const rawCounty = words($tr.find('td.views-field-field-county').text());
    const rawName = words($tr.find('td.views-field-title').text())
      .replace(HONORIFIC_RE, '')
      .replace(CREDENTIAL_RE, '')
      .trim();
    if (rawCounty === '') continue;

    const county = canonicalTnCounty(rawCounty);
    if (county === null) {
      unread.push(`${rawCounty} | ${rawName}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(`${county} | ${rawName}`);
      continue;
    }

    const dedupKey = county.toLowerCase();
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: TN_CTAS_CIRCUIT_CLERKS.key,
        unit: { state: 'TN', name: county, kind: 'county', county: null },
        officeTitle: 'Circuit Court Clerk',
        holder,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | Circuit Court Clerk | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  if (minCounties !== null && rawRows.length < minCounties) return null;

  rawRows.sort((a, b) => byteOrder(a.unit.name, b.unit.name));
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Tennessee CTAS Circuit Court Clerks directory. */
export async function readTnCtasCircuitClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TN_CTAS_CIRCUIT_CLERKS.key;
  const page = await fetchBody(ctx, TN_CTAS_CIRCUIT_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'TN',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseTnCtasCircuitClerksHtml(html, {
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
