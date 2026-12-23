// Virginia sitting elected Clerks of the Circuit Court from the Virginia Court Clerks'
// Association (VCCA) public directory (`vccaonline.org/?page_id=708`). Under Va. Const.
// art. VII, § 4 and Va. Code § 24.2-217, Virginia counties and independent cities elect a
// Clerk of the Circuit Court for an eight-year term (joint or shared courts are skipped).
//
// Reads only the clerk name (`.wpm_6310_team_style_7_title`) and court designation
// (`.wpm_6310_team_style_7_designation`) from each card; street addresses, phone numbers,
// and email addresses in `.wpm-custom-fields-7` are never parsed or retained.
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
import { vaCircuitUnits } from './va-circuit.ts';

export const SOURCE_IDS = ['va-vcca-clerks'] as const;

export const VA_VCCA_CLERKS_URL = 'https://vccaonline.org/?page_id=708';
export const VA_VCCA_MIN_CLERKS = 95;

export const VA_VCCA_CLERKS: DirectorySource = {
  key: 'va-vcca-clerks',
  state: 'VA',
  name: "Virginia Court Clerks' Association Directory",
  publisher: "Virginia Court Clerks' Association",
  url: VA_VCCA_CLERKS_URL,
  hosts: ['vccaonline.org'],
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
    'Single-page public directory of sitting elected Virginia Circuit Court Clerks across counties and independent cities. Reads only the clerk name and court label from each card; skips joint courts and interim clerks; never parses addresses, phones, or emails.',
};

const MAX_BYTES = 1_500_000;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|appointed|pending|none|tbd|open|office|clerk|deputy)\b/iu;
const CREDENTIAL_RE = /(?:,?\s+(?:Esq\.?|Esquire|Jr\.?|Sr\.?|II|III|IV|V))+$/iu;

const IsoDateSchema = z.iso.date();

type VaUnit = { readonly name: string; readonly kind: 'county' | 'city' };

const VA_UNIT_LOOKUP: ReadonlyMap<string, VaUnit> = new Map(
  vaCircuitUnits.flatMap(([label, name, , place]) => {
    const unit: VaUnit = { name, kind: place !== undefined ? 'city' : 'county' };
    const keys = [label.toLowerCase(), name.toLowerCase()];
    if (unit.kind === 'city') {
      keys.push(name.replace(/ city$/iu, '').toLowerCase());
    }
    return keys.map((k) => [k, unit] as const);
  }),
);

// Explicit aliases for Virginia jurisdictions that share a stem between a county and an
// independent city (e.g. Bedford, Fairfax, Franklin, Richmond, Roanoke).
const VA_EXPLICIT_DESIGNATIONS: ReadonlyMap<string, VaUnit> = new Map([
  ['bedford', { name: 'Bedford County', kind: 'county' }],
  ['charles city', { name: 'Charles City County', kind: 'county' }],
  ['craig county clerk', { name: 'Craig County', kind: 'county' }],
  ['fairfax', { name: 'Fairfax County', kind: 'county' }],
  ['franklin', { name: 'Franklin County', kind: 'county' }],
  ['henry county', { name: 'Henry County', kind: 'county' }],
  ['james city', { name: 'James City County', kind: 'county' }],
  ['king and queen', { name: 'King and Queen County', kind: 'county' }],
  ['king & queen', { name: 'King and Queen County', kind: 'county' }],
  ['richmond city', { name: 'Richmond city', kind: 'city' }],
  ['richmond county', { name: 'Richmond County', kind: 'county' }],
  ['roanoke city', { name: 'Roanoke city', kind: 'city' }],
  ['roanoke county', { name: 'Roanoke County', kind: 'county' }],
]);

/** Canonical Virginia Clerk of the Circuit Court template title. */
export function vaVccaClerkTitle(unitName: string, role: string): string | null {
  if (role !== 'Clerk of the Circuit Court') return null;
  if (!/^[A-Za-z][A-Za-z .'-]{1,40} (?:County|city)$/u.test(unitName)) return null;
  return `${unitName} Clerk of the Circuit Court`;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Resolves a VCCA designation string to a verified single Virginia county or independent city. */
export function resolveVaCircuitUnit(designation: string): VaUnit | null {
  const cleaned = words(designation);
  if (cleaned === '' || /[/–—]/u.test(cleaned) || /\s-\s/u.test(cleaned)) {
    return null;
  }
  const stripped = words(
    cleaned
      .replace(/\s+Circuit\s+Court(?:\s+Clerk)?$/iu, '')
      .replace(/\s+Clerk(?:\s+of\s+(?:the\s+)?Circuit\s+Court)?$/iu, ''),
  );
  const lower = stripped.toLowerCase();
  const explicit = VA_EXPLICIT_DESIGNATIONS.get(lower);
  if (explicit !== undefined) return explicit;
  const direct = VA_UNIT_LOOKUP.get(lower);
  if (direct !== undefined) return direct;
  if (!lower.endsWith(' county') && !lower.endsWith(' city')) {
    const asCounty = VA_UNIT_LOOKUP.get(`${lower} county`);
    const asCity = VA_UNIT_LOOKUP.get(`${lower} city`);
    if (asCounty !== undefined && asCity === undefined) return asCounty;
    if (asCity !== undefined && asCounty === undefined) return asCity;
  }
  return null;
}

/** Parses the VCCA Contact A Clerk directory HTML into `DirectoryRow` entries. */
export function parseVaVccaClerksHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titleEls = $('div.wpm_6310_team_style_7_title').toArray();
  if (titleEls.length === 0) return null;

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titleEls) {
    const titleNode = $(el);
    const rawName = words(titleNode.text());
    const designation = words(
      titleNode.siblings('div.wpm_6310_team_style_7_designation').first().text(),
    );
    if (designation === '') {
      unread.push(`missing_designation:${rawName}`);
      continue;
    }
    const unit = resolveVaCircuitUnit(designation);
    if (unit === null) {
      unread.push(`unmatched_court:${designation}`);
      continue;
    }

    if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
      unread.push(`${unit.name} | non_sitting`);
      continue;
    }
    const cleanedName = words(rawName.replace(/,?\s+Esq\.?$/iu, '').replace(/\.([“"])/gu, '. $1'));
    const checkBase = cleanedName.replace(CREDENTIAL_RE, '').trim();
    if (checkBase === '' || BLOCKED_NAME_RE.test(checkBase)) {
      unread.push(`${unit.name} | non_sitting`);
      continue;
    }
    const holder = holderName(cleanedName);
    if (holder === null || hasUnsafeComma(cleanedName, holder)) {
      unread.push(`${unit.name} | invalid_name:${cleanedName}`);
      continue;
    }

    const key = `${unit.kind}:${unit.name.toLowerCase()}`;
    if (seen.has(key)) {
      unread.push(`duplicate_unit:${unit.name}`);
      continue;
    }
    seen.add(key);

    rows.push(
      directoryRow({
        directory: VA_VCCA_CLERKS.key,
        unit: { state: 'VA', name: unit.name, kind: unit.kind, county: null },
        officeTitle: 'Clerk of the Circuit Court',
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${designation} | Clerk of the Circuit Court: ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()));
  return { rows, unread };
}

/** Reads the VCCA Contact A Clerk directory through the fetcher. */
export async function readVaVccaClerks(ctx: RunContext): Promise<DirectoryRead> {
  const directory = VA_VCCA_CLERKS.key;
  const file = await fetchBody(ctx, VA_VCCA_CLERKS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'VA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseVaVccaClerksHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < VA_VCCA_MIN_CLERKS) {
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
    unreadLines: withoutContact(parsed.unread),
  };
}
