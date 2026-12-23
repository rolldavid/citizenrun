// South Dakota sitting Circuit Court Judges from the official South Dakota Unified Judicial
// System (`ujs.sd.gov`) circuit contact directories covering all seven Judicial Circuits.
//
// Reads only the first column of each `.profile-feed__row` (name and judicial title). Skips
// court administrators, court services officers, clerks, and magistrate judges, and never reads
// courthouse addresses, phone numbers, or fax numbers.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sd-ujs-circuit-judges'] as const;

export type SdCircuitPage = {
  readonly ordinal: string;
  readonly url: string;
  readonly officeTitle: string;
  readonly bodyName: string;
};

/** All 7 official South Dakota Judicial Circuit contact pages matching `data/templates/sd/courts.yaml`. */
export const SD_CIRCUIT_PAGES: readonly SdCircuitPage[] = [
  {
    ordinal: 'First',
    url: 'https://ujs.sd.gov/court-finder/first-judicial-circuit/circuit-contacts-first-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, First Circuit',
    bodyName: 'First Judicial Circuit',
  },
  {
    ordinal: 'Second',
    url: 'https://ujs.sd.gov/court-finder/second-judicial-circuit/circuit-contacts-second-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Second Circuit',
    bodyName: 'Second Judicial Circuit',
  },
  {
    ordinal: 'Third',
    url: 'https://ujs.sd.gov/court-finder/third-judicial-circuit/circuit-contacts-third-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Third Circuit',
    bodyName: 'Third Judicial Circuit',
  },
  {
    ordinal: 'Fourth',
    url: 'https://ujs.sd.gov/court-finder/fourth-judicial-circuit/circuit-contacts-fourth-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Fourth Circuit',
    bodyName: 'Fourth Judicial Circuit',
  },
  {
    ordinal: 'Fifth',
    url: 'https://ujs.sd.gov/court-finder/fifth-judicial-circuit/circuit-contacts-fifth-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Fifth Circuit',
    bodyName: 'Fifth Judicial Circuit',
  },
  {
    ordinal: 'Sixth',
    url: 'https://ujs.sd.gov/court-finder/sixth-judicial-circuit/court-contacts-sixth-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Sixth Circuit',
    bodyName: 'Sixth Judicial Circuit',
  },
  {
    ordinal: 'Seventh',
    url: 'https://ujs.sd.gov/court-finder/seventh-judicial-circuit/circuit-contacts-seventh-judicial-circuit/',
    officeTitle: 'South Dakota Circuit Court Judge, Seventh Circuit',
    bodyName: 'Seventh Judicial Circuit',
  },
];

export const SD_JUDGES: DirectorySource = {
  key: 'sd-ujs-circuit-judges',
  state: 'SD',
  name: 'South Dakota Unified Judicial System: Circuit Court Judges',
  publisher: 'South Dakota Unified Judicial System',
  url: SD_CIRCUIT_PAGES[0]?.url ?? 'https://ujs.sd.gov/',
  hosts: ['ujs.sd.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official South Dakota Unified Judicial System directory covering all 7 Judicial Circuits. Parses only the name and title column of Circuit Judge and Presiding Circuit Judge rows; skips magistrate judges, staff, and all addresses/phones.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 35;
const IsoDateSchema = z.iso.date();

const CIRCUIT_JUDGE_ROLE = /^(?:Presiding\s+)?Circuit\s+(?:Court\s+)?Judge$/iu;

/** Parses one South Dakota Judicial Circuit contacts page into sitting Circuit Judge rows. */
export function parseSdCircuitPage(
  html: string,
  page: SdCircuitPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('.profile-feed__row').each((_, rowEl) => {
    const firstCol = $(rowEl).children('.profile-feed__col').first();
    if (firstCol.length === 0) return;
    const rawName = words(firstCol.find('strong').first().text());
    if (rawName === '') return;

    const roleClone = firstCol.clone();
    roleClone.find('strong').remove();
    const roleText = words(roleClone.text());
    if (!CIRCUIT_JUDGE_ROLE.test(roleText)) return;
    if (isNonSittingJudicial(rawName)) return;

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${rawName} | ${roleText}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: SD_JUDGES.key,
        unit: { state: 'SD', name: 'South Dakota', kind: null, county: null },
        officeTitle: page.officeTitle,
        bodyName: page.bodyName,
        holder,
        role: roleText,
        sourceUrl: source.sourceUrl,
        quote: `${page.bodyName} | ${rawName} | ${roleText}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 7 South Dakota Judicial Circuit directories. */
export async function readSdJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = SD_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of SD_CIRCUIT_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'SD',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseSdCircuitPage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: SD_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: SD_JUDGES.url };
  }
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
