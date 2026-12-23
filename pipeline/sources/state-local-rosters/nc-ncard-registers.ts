// North Carolina sitting elected Registers of Deeds, official Register of Deeds office websites,
// and County Commissioners from the North Carolina Association of Registers of Deeds (NCARD)
// public WordPress REST directory (`www.ncard.us/wp-json/wp/v2/pages`).
//
// Under N.C. Gen. Stat. § 161-2 and § 153A-26, each of North Carolina's 100 counties elects a
// Register of Deeds and a Board of County Commissioners. Reads only the county title, Register of
// Deeds heading, office website link, and County Commissioners list; mailing/street addresses,
// phone numbers, fax numbers, and email addresses are never retained.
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

export const SOURCE_IDS = ['nc-ncard-registers'] as const;

export const NC_NCARD_DIRECTORY_URL = 'https://www.ncard.us/find-your-register-of-deeds/';
export const NC_NCARD_PAGES_API_1 =
  'https://www.ncard.us/wp-json/wp/v2/pages?per_page=100&page=1&_fields=slug,title,link,content';
export const NC_NCARD_PAGES_API_2 =
  'https://www.ncard.us/wp-json/wp/v2/pages?per_page=100&page=2&_fields=slug,title,link,content';
export const NC_COUNTY_COUNT = 100;

export const NC_NCARD_REGISTERS: DirectorySource = {
  key: 'nc-ncard-registers',
  state: 'NC',
  name: 'North Carolina Association of Registers of Deeds County Directory',
  publisher: 'North Carolina Association of Registers of Deeds (NCARD)',
  url: NC_NCARD_DIRECTORY_URL,
  hosts: ['www.ncard.us'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: NC_NCARD_DIRECTORY_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'officePage', 'selection'],
  notes:
    'Public directory of all 100 North Carolina counties published via WordPress REST pages on www.ncard.us. Emits sitting Registers of Deeds with validated office websites and sitting County Commissioners; addresses, phones, faxes, and emails are dropped at parse.',
};

const MAX_BYTES = 2_000_000;

const WpPageSchema = z.object({
  slug: z.string(),
  link: z.string(),
  title: z.object({ rendered: z.string() }),
  content: z.object({ rendered: z.string() }),
});

const WpPageListSchema = z.array(WpPageSchema);

const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|register|deeds|county|commissioner|n\/a)\b/iu;

const HONORIFIC_PREFIX = /^(?:hon\.?|honorable|mr\.?|mrs\.?|ms\.?|dr\.?)\s+/iu;

const BLOCKED_HOSTS: ReadonlySet<string> = new Set([
  'ncard.us',
  'permitium.com',
  'cotthosting.com',
  'facebook.com',
  'twitter.com',
  'x.com',
  'google.com',
]);

const IsoDateSchema = z.iso.date();

const SPECIAL_NC_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  MCDOWELL: 'McDowell',
  'NEW HANOVER': 'New Hanover',
});

/** Normalizes a North Carolina county page title into canonical `<Name> County` form. */
export function normalizeNcCountyName(raw: string): string | null {
  const plain = words(load(`<span>${raw}</span>`).text())
    .replace(/\s+County$/iu, '')
    .trim();
  if (plain === '' || !/^[A-Za-z][A-Za-z .'-]{1,35}$/u.test(plain)) return null;
  const special = SPECIAL_NC_COUNTIES[plain.toUpperCase()];
  if (special !== undefined) return `${special} County`;
  return `${plain} County`;
}

/** Maps a North Carolina NCARD Register of Deeds row to its canonical template title. */
export function ncNcardRegisterTitle(unitName: string, role: string): string | null {
  if (!/^[A-Za-z][A-Za-z .'-]{1,35} County$/u.test(unitName)) return null;
  if (role === 'Register of Deeds') return `${unitName} Register of Deeds`;
  return null;
}

function isBlockedHost(host: string): boolean {
  for (const blocked of BLOCKED_HOSTS) {
    if (host === blocked || host.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

function validatedOfficeUrl(raw: string | null | undefined): string | null {
  const url = officialUrl(raw);
  if (url === null) return null;
  const host = new URL(url).hostname.toLowerCase();
  if (isBlockedHost(host)) return null;
  return url;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanPersonName(raw: string): string {
  return words(raw)
    .replace(HONORIFIC_PREFIX, '')
    .replace(/\s*\([^)]*\)\s*/gu, ' ')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*(?:CLG|CGC|NCC|JD|Esq\.?|Ph\.?D\.?)$/iu, '')
    .trim();
}

function extractCommissioners(
  html: string,
): { readonly role: string | null; readonly seat: string | null; readonly name: string }[] {
  const match =
    /<strong>\s*County\s+Commissioners\s*<\/strong>([\s\S]*?)(?:<strong>\s*(?:Sheriff|District\s+Attorney|Clerk|Tax|Coroner|County\s+Attorney|Register)|<\/aside>|$)/iu.exec(
      html,
    );
  if (match === null) return [];
  const section = match[1] ?? '';
  const results: {
    readonly role: string | null;
    readonly seat: string | null;
    readonly name: string;
  }[] = [];
  const lines = section.split(/<br\s*\/?>|\n/iu);
  for (const line of lines) {
    const $line = load(`<div>${line}</div>`);
    const label = words($line('span.name').first().text());
    $line('span.name').remove();
    let remainder = words($line('div').text()).replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}.*$/u, '');
    let seat: string | null = null;
    const seatMatch = /,\s*(District\s+\d+|At[\s-]?Large)$/iu.exec(remainder);
    if (seatMatch !== null) {
      seat = words(seatMatch[1] ?? '');
      remainder = remainder.slice(0, seatMatch.index).trim();
    }
    const candidate = cleanPersonName(remainder);
    if (candidate === '' || BLOCKED_NAME.test(candidate)) continue;
    const role =
      /^(?:chair|chairman|chairwoman|chairperson|vice[\s-]?chair(?:man|woman|person)?)$/iu.test(
        label,
      )
        ? label
        : null;
    results.push({ role, seat, name: candidate });
  }
  return results;
}

/**
 * Parses NCARD WordPress REST page objects into sitting Register of Deeds (with office page URL)
 * and County Commissioner `DirectoryRow` entries.
 */
export function parseNcNcardPages(
  pagesJson: readonly unknown[],
  readOn: string,
  minCounties = 85,
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(readOn).success) return null;
  const parsed = WpPageListSchema.safeParse(pagesJson);
  if (!parsed.success) return null;

  const countyPages = parsed.data.filter(
    (p) => /-county$/iu.test(p.slug) && p.link.includes('/find-your-register-of-deeds/'),
  );
  if (countyPages.length < minCounties) return null;

  const seenCounties = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const page of countyPages) {
    const countyName = normalizeNcCountyName(page.title.rendered);
    if (countyName === null) {
      unread.push(`invalid_county:${page.slug}`);
      continue;
    }
    const countyKey = countyName.toLowerCase();
    if (seenCounties.has(countyKey)) continue;
    seenCounties.add(countyKey);

    const html = page.content.rendered;
    const $ = load(html);
    const sourceUrl = officialUrl(page.link) ?? NC_NCARD_DIRECTORY_URL;

    // Extract official Register of Deeds website from the `Website:` label in `.county-info`.
    let rodPage: string | null = null;
    for (const strong of $('.county-info strong').toArray()) {
      if (/^Website:?$/iu.test(words($(strong).text()))) {
        const nextLink = $(strong).next('a').attr('href');
        rodPage = validatedOfficeUrl(nextLink);
        break;
      }
    }

    // Extract sitting Register of Deeds from the primary `<h2>` heading.
    const rawRod = cleanPersonName($('h2').first().text());
    if (rawRod !== '' && !BLOCKED_NAME.test(rawRod)) {
      const holder = holderName(rawRod);
      if (holder !== null && !hasUnsafeComma(rawRod, holder)) {
        rows.push(
          directoryRow({
            directory: NC_NCARD_REGISTERS.key,
            unit: { state: 'NC', name: countyName, kind: 'county', county: null },
            officeTitle: 'Register of Deeds',
            holder,
            officePage: rodPage,
            selection: 'elected',
            sourceUrl,
            quote: words(`${countyName} | Register of Deeds | ${rawRod}`),
            readOn,
          }),
        );
      } else {
        unread.push(`${countyName} | Register of Deeds | ${rawRod}`);
      }
    }

    // Extract sitting County Commissioners from the right-hand sidebar.
    const seenComm = new Set<string>();
    for (const comm of extractCommissioners(html)) {
      const holder = holderName(comm.name);
      if (holder === null || hasUnsafeComma(comm.name, holder)) {
        unread.push(`${countyName} | County Commissioner | ${comm.name}`);
        continue;
      }
      const key = holder.full.toLowerCase();
      if (seenComm.has(key)) continue;
      seenComm.add(key);
      rows.push(
        directoryRow({
          directory: NC_NCARD_REGISTERS.key,
          unit: { state: 'NC', name: countyName, kind: 'county', county: null },
          officeTitle: 'Board of Commissioners',
          bodyName: 'Board of Commissioners',
          seat: comm.seat,
          holder,
          role: comm.role,
          selection: 'elected',
          sourceUrl,
          quote: words(
            `${countyName} | County Commissioners | ${comm.role ?? 'Commissioner'} ${comm.name}`,
          ),
          readOn,
        }),
      );
    }
  }

  if (seenCounties.size < minCounties) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  return { rows, unread: withoutContact(unread) };
}

/** Reads the NCARD North Carolina county directory across both WordPress REST pages. */
export async function readNcNcardRegisters(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NC_NCARD_REGISTERS.key;
  const allPages: unknown[] = [];

  for (const url of [NC_NCARD_PAGES_API_1, NC_NCARD_PAGES_API_2]) {
    const file = await fetchBody(ctx, url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'NC',
    });
    if (file.kind !== 'ok') return readFailure(directory, file);
    let parsed: unknown;
    try {
      parsed = JSON.parse(new TextDecoder('utf-8').decode(file.bytes));
    } catch {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    const items = z.array(z.unknown()).safeParse(parsed);
    if (!items.success) {
      return { kind: 'format', directory, url: file.finalUrl };
    }
    allPages.push(...items.data);
  }

  const result = parseNcNcardPages(allPages, ctx.today);
  if (result === null || result.rows.length === 0) {
    return { kind: 'format', directory, url: NC_NCARD_DIRECTORY_URL };
  }

  const clean = cleanRows(result.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, result.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...result.unread],
  };
}
