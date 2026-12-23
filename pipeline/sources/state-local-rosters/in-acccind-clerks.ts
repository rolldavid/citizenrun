// Indiana sitting elected Clerks of the Circuit Court across all 92 Indiana counties from the
// Association of Clerks of Circuit Courts of Indiana (ACCCIND) directory
// (`https://acccind.org/indiana-clerks/`).
//
// Under Ind. Const. art. 6, § 2, each Indiana county elects a Clerk of the Circuit Court for a
// four-year term. Reads only the official name (`span.contact-list-contact-name`), county custom
// field, and party affiliation from each `#all-contacts > li` card; emails, phones, faxes, and
// street addresses are never parsed or retained, and every emitted row passes `cleanRows`.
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

export const SOURCE_IDS = ['in-acccind-clerks'] as const;

export const IN_ACCCIND_CLERKS_URL = 'https://acccind.org/indiana-clerks/';
export const IN_ACCCIND_MIN_COUNTIES = 85;

export const IN_ACCCIND_CLERKS: DirectorySource = {
  key: 'in-acccind-clerks',
  state: 'IN',
  name: 'Association of Clerks of Circuit Courts of Indiana (ACCCIND) Directory',
  publisher: 'Association of Clerks of Circuit Courts of Indiana',
  url: IN_ACCCIND_CLERKS_URL,
  hosts: ['acccind.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://acccind.org/terms-conditions/',
    sentence:
      'Public directory of Indiana Clerks of the Circuit Court; the terms and conditions page states no restriction on automated reading or reuse of public official listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'party', 'selection'],
  notes:
    'Single-page directory of sitting elected Clerks of the Circuit Court across all 92 Indiana counties with party affiliation. Discards all emails, phone numbers, faxes, and street addresses at parse.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const COUNTY_CANONICAL_OVERRIDES: Readonly<Record<string, string>> = {
  dekalb: 'DeKalb County',
  laporte: 'LaPorte County',
  'la porte': 'LaPorte County',
  'st joseph': 'St. Joseph County',
  'st. joseph': 'St. Joseph County',
};

const COUNTY_NAME_RE = /^[A-Za-z][A-Za-z .'-]{1,40}\s+County$/u;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|county)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|JD|J\.D\.|CPA|MBA|MPA|Ph\.?D\.?))+$/iu;

function canonicalInCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .trim();
  if (cleaned === '') return null;
  const override = COUNTY_CANONICAL_OVERRIDES[cleaned.toLowerCase()];
  if (override !== undefined) return override;
  const full = `${cleaned} County`;
  return COUNTY_NAME_RE.test(full) ? full : null;
}

function normalizeParty(raw: string): string | null {
  const lower = words(raw).toLowerCase();
  if (lower === 'republican' || lower === 'r') return 'Republican';
  if (lower === 'democrat' || lower === 'democratic' || lower === 'd') return 'Democratic';
  if (lower === 'independent' || lower === 'i') return 'Independent';
  if (lower === 'libertarian' || lower === 'l') return 'Libertarian';
  return null;
}

/** Maps an Indiana ACCCIND clerk row to its canonical Indiana template office title. */
export function inAcccindClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of the Circuit Court') return null;
  if (!COUNTY_NAME_RE.test(unitName)) return null;
  return `${unitName} Clerk of the Circuit Court`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the ACCCIND Indiana Clerks directory HTML into `DirectoryRow` entries.
 * Returns null if `#all-contacts > li` is missing or fewer than `minCounties` counties parse.
 */
export function parseInAcccindClerksHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
  minCounties: number | null = IN_ACCCIND_MIN_COUNTIES,
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const items = $('#all-contacts > li').toArray();
  if (items.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const li of items) {
    const $li = $(li);
    const rawName = words($li.find('.contact-list-contact-name').first().text())
      .replace(CREDENTIAL_RE, '')
      .trim();

    let rawCounty = '';
    let rawParty = '';
    for (const field of $li.find('.contact-list-custom-fields-container > div').toArray()) {
      const $field = $(field);
      const label = words($field.find('strong').first().text()).toLowerCase();
      const value = words($field.clone().children('strong').remove().end().text());
      if (label === 'county') rawCounty = value;
      else if (label === 'party') rawParty = value;
    }

    const county = canonicalInCounty(rawCounty);
    if (county === null) {
      if (rawName !== '') unread.push(`${rawCounty} | ${rawName}`);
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

    const party = normalizeParty(rawParty);
    rawRows.push(
      directoryRow({
        directory: IN_ACCCIND_CLERKS.key,
        unit: { state: 'IN', name: county, kind: 'county', county: null },
        officeTitle: 'Clerk of the Circuit Court',
        holder,
        party,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: `${county} | Clerk of the Circuit Court | ${holder.full}${party ? ` (${party})` : ''}`,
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

/** Fetches and parses the ACCCIND Indiana Clerks of the Circuit Court directory. */
export async function readInAcccindClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = IN_ACCCIND_CLERKS.key;
  const page = await fetchBody(ctx, IN_ACCCIND_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'IN',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = Buffer.from(page.bytes).toString('utf8');
  const parsed = parseInAcccindClerksHtml(html, {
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
