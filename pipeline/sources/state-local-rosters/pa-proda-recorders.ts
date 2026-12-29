// Pennsylvania sitting elected County Recorders of Deeds (including statutory combined offices in
// sixth-, seventh-, and eighth-class counties) and official office websites from the Pennsylvania
// Recorders of Deeds Association (PRODA) directory (`https://padeeds.com/county-officials`).
//
// Under 16 Pa.C.S. §§ 12301, 14102 (including preserved local-law exceptions under § 14102(g), (h)),
// 59 Pennsylvania counties elect a Recorder of Deeds either standalone (28 counties, including
// Carbon, McKean, and Somerset), combined with Register of Wills and Clerk of Orphans' Court
// (27 counties, including Montour and Potter), or combined with Prothonotary, Clerk of Courts,
// Clerk of Orphans' Court, and Register of Wills (4 eighth-class counties). Home-rule / charter
// counties whose recording official is appointed or structured outside those offices are excluded.
//
// Reads only the card's `.name`, `.county`, and validated official county website link; courthouse
// street addresses, phone numbers, and emails inside the detail modal are never parsed or retained.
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
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['pa-proda-recorders'] as const;

export const PA_PRODA_URL = 'https://padeeds.com/county-officials';
export const PA_PRODA_MIN_COUNTIES = 50;

export const PA_PRODA_RECORDERS: DirectorySource = {
  key: 'pa-proda-recorders',
  state: 'PA',
  name: 'Pennsylvania Recorders of Deeds Association County Officials Directory',
  publisher: 'Pennsylvania Recorders of Deeds Association',
  url: PA_PRODA_URL,
  hosts: ['padeeds.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'selection', 'officePage'],
  notes:
    'Public statewide directory of sitting elected Pennsylvania county Recorders of Deeds (including statutory combined Register/Recorder and eighth-class combined row offices) and validated official office websites from PRODA. Home-rule/charter counties with appointed recording officials are excluded; addresses, phones, and emails are discarded at parse.',
};

const MAX_HTML_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

/** 29 PA counties with a standalone elected Recorder of Deeds office (including Lackawanna County). */
const STANDALONE_RECORDER_COUNTIES: ReadonlySet<string> = new Set([
  'adams county',
  'beaver county',
  'berks county',
  'blair county',
  'bucks county',
  'butler county',
  'cambria county',
  'carbon county',
  'centre county',
  'chester county',
  'cumberland county',
  'dauphin county',
  'fayette county',
  'franklin county',
  'lackawanna county',
  'lancaster county',
  'lawrence county',
  'lebanon county',
  'lycoming county',
  'mckean county',
  'mercer county',
  'monroe county',
  'montgomery county',
  'northumberland county',
  'schuylkill county',
  'somerset county',
  'washington county',
  'westmoreland county',
  'york county',
]);

/** 27 PA counties with combined Register of Wills, Recorder of Deeds and Clerk of Orphans' Court. */
const REGISTER_AND_RECORDER_COUNTIES: ReadonlySet<string> = new Set([
  'armstrong county',
  'bedford county',
  'bradford county',
  'clarion county',
  'clearfield county',
  'clinton county',
  'columbia county',
  'crawford county',
  'elk county',
  'greene county',
  'huntingdon county',
  'indiana county',
  'jefferson county',
  'juniata county',
  'mifflin county',
  'montour county',
  'perry county',
  'pike county',
  'potter county',
  'snyder county',
  'susquehanna county',
  'tioga county',
  'union county',
  'venango county',
  'warren county',
  'wayne county',
  'wyoming county',
]);

/** 4 eighth-class PA counties with combined five-office Prothonotary/Clerk/Register/Recorder row office. */
const EIGHTH_CLASS_COMBINED_COUNTIES: ReadonlySet<string> = new Set([
  'cameron county',
  'forest county',
  'fulton county',
  'sullivan county',
]);

const BLOCKED_SITE_HOSTS: ReadonlySet<string> = new Set([
  'padeeds.com',
  'facebook.com',
  'fb.com',
  'twitter.com',
  'x.com',
  'instagram.com',
  'linkedin.com',
  'youtube.com',
]);

const COUNTY_RE = /^([A-Za-z][A-Za-z .'-]{1,35})\s+County$/iu;
const HONORIFIC_RE = /^(?:Hon(?:orable)?\.?|Dr\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu;
const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|deputy|director|office|none|n\/a|unknown)\b/iu;

function normalizeGenerationalSuffix(name: string): string {
  return name.replace(/,?\s+(Jr|Sr)\.?\s*$/u, ', $1.').replace(/\s+,/gu, ',');
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function validatedOfficeUrl(raw: string | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  for (const blocked of BLOCKED_SITE_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return null;
  }
  return url;
}

/** Normalizes a Pennsylvania county name into canonical `<Name> County` form. */
export function normalizePaCounty(raw: string): string | null {
  const m = COUNTY_RE.exec(words(raw));
  if (!m?.[1]) return null;
  const base = words(m[1]);
  if (/^mc\s*kean$/iu.test(base)) return 'McKean County';
  return `${base} County`;
}

/** Returns the exact statutory PA county office suffix for an elected Recorder county, or null if excluded. */
export function paRecorderOfficeSuffix(countyName: string): string | null {
  const key = countyName.toLowerCase();
  if (STANDALONE_RECORDER_COUNTIES.has(key)) return 'Recorder of Deeds';
  if (REGISTER_AND_RECORDER_COUNTIES.has(key)) {
    return "Register of Wills, Recorder of Deeds and Clerk of Orphans' Court";
  }
  if (EIGHTH_CLASS_COMBINED_COUNTIES.has(key)) {
    return "Prothonotary, Clerk of Courts, Clerk of Orphans' Court, Register of Wills and Recorder of Deeds";
  }
  return null;
}

/** Maps a PA PRODA Recorder row to its exact canonical `pa/counties.yaml` template title. */
export function paProdaRecorderTitle(unitName: string, role: string): string | null {
  const suffix = paRecorderOfficeSuffix(unitName);
  if (suffix === null || role !== suffix) return null;
  return `${unitName} ${suffix}`;
}

/** Parses the PRODA County Officials HTML page into `DirectoryRow` entries. */
export function parsePaProdaHtml(
  html: string,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  const cards = $('div.cards div.card, div.card').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const el of cards) {
    const card = $(el);
    const data = card.find('div.data').first();
    if (data.length === 0) continue;

    const countyRaw = words(data.find('span.county').first().text());
    const nameRaw = words(data.find('span.name').first().text());
    const county = normalizePaCounty(countyRaw);
    if (county === null) continue;

    const officeTitle = paRecorderOfficeSuffix(county);
    if (officeTitle === null) continue;

    const key = county.toLowerCase();
    if (seen.has(key)) continue;

    const stripped = normalizeGenerationalSuffix(words(nameRaw.replace(HONORIFIC_RE, '')));
    if (stripped === '' || NON_INCUMBENT.test(stripped)) {
      unread.push(`${county} | non_sitting`);
      continue;
    }

    const holder = holderName(stripped);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(stripped, holder)
    ) {
      unread.push(`${county} | invalid_name:${stripped}`);
      continue;
    }

    // Extract only the "Visit website" external link from the modal, never reading address/phone/email.
    let officePage: string | null = null;
    for (const a of card.find('div.modal a[href]').toArray()) {
      const href = ($(a).attr('href') ?? '').trim();
      const label = words($(a).text());
      if (/^mailto:|^tel:/iu.test(href)) continue;
      if (/website/iu.test(label) || /^https?:\/\//iu.test(href)) {
        const safe = validatedOfficeUrl(href);
        if (safe !== null) {
          officePage = safe;
          break;
        }
      }
    }

    seen.add(key);
    rows.push(
      directoryRow({
        directory: PA_PRODA_RECORDERS.key,
        unit: { state: 'PA', name: county, kind: 'county', county: null },
        officeTitle,
        holder,
        selection: 'elected',
        officePage,
        sourceUrl: opts.sourceUrl,
        quote: `${county} | ${officeTitle} | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  return rows.length === 0 ? null : { rows, unread };
}

/** Fetches and parses all sitting elected Pennsylvania Recorders of Deeds from PRODA. */
export async function readPaProdaRecorders(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PRODA_RECORDERS.key;
  const file = await fetchBody(ctx, PA_PRODA_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'PA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parsePaProdaHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const sorted = [...parsed.rows].sort((a, b) =>
    byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()),
  );
  const cleaned = cleanRows(sorted);
  if (cleaned.rows.length < PA_PRODA_MIN_COUNTIES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, 1, cleaned.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: parsed.unread,
  };
}
