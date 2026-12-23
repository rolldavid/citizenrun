// Texas sitting appellate justices and judges from the official Texas Judicial Branch website
// (`www.txcourts.gov`):
// - Supreme Court of Texas (Chief Justice + Places 2–9)
// - Court of Criminal Appeals (Presiding Judge + Places 2–9)
// - First through Fifteenth Courts of Appeals (Chief Justice + Places 2–N)
//
// Reads only each court's justice/judge roster heading and Place label; biographies, clerk
// contacts, and chambers addresses are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['tx-appellate-judges'] as const;

export type TxAppellateCourtPage = {
  readonly url: string;
  readonly bodyName: string;
  readonly chiefTitle: string;
  readonly seatTitlePrefix: string;
  readonly chiefPattern: RegExp;
};

const COA_ORDINALS: readonly (readonly [string, string])[] = [
  ['1stcoa', 'First'],
  ['2ndcoa', 'Second'],
  ['3rdcoa', 'Third'],
  ['4thcoa', 'Fourth'],
  ['5thcoa', 'Fifth'],
  ['6thcoa', 'Sixth'],
  ['7thcoa', 'Seventh'],
  ['8thcoa', 'Eighth'],
  ['9thcoa', 'Ninth'],
  ['10thcoa', 'Tenth'],
  ['11thcoa', 'Eleventh'],
  ['12thcoa', 'Twelfth'],
  ['13thcoa', 'Thirteenth'],
  ['14thcoa', 'Fourteenth'],
  ['15thcoa', 'Fifteenth'],
];

/** All 17 Texas appellate court roster pages matching `data/templates/tx/courts.yaml`. */
export const TX_APPELLATE_PAGES: readonly TxAppellateCourtPage[] = [
  {
    url: 'https://www.txcourts.gov/supreme/about-the-court/justices/',
    bodyName: 'Supreme Court of Texas',
    chiefTitle: 'Chief Justice, Supreme Court',
    seatTitlePrefix: 'Justice, Supreme Court',
    chiefPattern: /^Chief Justice\b/iu,
  },
  {
    url: 'https://www.txcourts.gov/cca/about-the-court/judges/',
    bodyName: 'Texas Court of Criminal Appeals',
    chiefTitle: 'Presiding Judge, Court of Criminal Appeals',
    seatTitlePrefix: 'Judge, Court of Criminal Appeals',
    chiefPattern: /^Presiding Judge\b/iu,
  },
  ...COA_ORDINALS.map(([slug, ordinal]): TxAppellateCourtPage => ({
    url: `https://www.txcourts.gov/${slug}/about-the-court/justices/`,
    bodyName: `${ordinal} Court of Appeals`,
    chiefTitle: `Chief Justice, ${ordinal} Court of Appeals`,
    seatTitlePrefix: `Justice, ${ordinal} Court of Appeals`,
    chiefPattern: /^Chief Justice\b/iu,
  })),
];

export const TX_APPELLATE_JUDGES: DirectorySource = {
  key: 'tx-appellate-judges',
  state: 'TX',
  name: 'Texas Judicial Branch: Supreme Court, Court of Criminal Appeals, and Courts of Appeals',
  publisher: 'Texas Office of Court Administration',
  url: TX_APPELLATE_PAGES[0]?.url ?? 'https://www.txcourts.gov/supreme/about-the-court/justices/',
  hosts: ['www.txcourts.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.txcourts.gov/site-policies/',
    sentence:
      'Texas Judicial Branch site policies state no limit on automated reading or reuse of published judicial directory listings.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Official Texas Judicial Branch appellate court rosters covering the Supreme Court (9), Court of Criminal Appeals (9), and all 15 Courts of Appeals (83) by Place number. Reads only headings and Place labels; omits biographies and contact details.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 80;
const IsoDateSchema = z.iso.date();

/** Parses one Texas appellate court justices/judges HTML page into `DirectoryRow` records. */
export function parseTxAppellatePage(
  html: string,
  page: TxAppellateCourtPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  // Each appellate bio card wraps `h2` (name with title) and an optional `h3`/`p` "Place N" label.
  const cards = $('.bioSummary, .row-fluid:has(.bioImageSpan)');
  const nodes = cards.length > 0 ? cards.toArray() : $('h2:has(a)').toArray();

  for (const node of nodes) {
    const el = $(node);
    const headingEl = el.is('h2') ? el : el.find('h2').first();
    const heading = words(headingEl.text());
    if (heading === '' || isNonSittingJudicial(heading)) continue;
    if (!/^(?:Chief Justice|Presiding Judge|Justice|Judge)\s+/iu.test(heading)) continue;

    // Look for "Place N" in the heading's immediately following element or card subheadings.
    const nextText = words(headingEl.next().text());
    const scopeText = el.is('h2')
      ? words(`${heading} ${nextText}`)
      : words(`${heading} ${nextText} ${el.find('h3, h4, strong').text()}`);
    const placeMatch = /\bPlace\s+([1-9]\d?)\b/iu.exec(scopeText);
    const isChief = page.chiefPattern.test(heading);

    let officeTitle: string | null = null;
    let seat: string | null = null;
    let role: string | null = null;

    if (isChief) {
      officeTitle = page.chiefTitle;
      seat = placeMatch !== null ? `Place ${placeMatch[1] ?? ''}` : 'Place 1';
      role = page.bodyName.includes('Criminal') ? 'Presiding Judge' : 'Chief Justice';
    } else if (placeMatch !== null) {
      const placeNum = Number(placeMatch[1]);
      if (placeNum >= 2 && placeNum <= 15) {
        officeTitle = `${page.seatTitlePrefix}, Place ${String(placeNum)}`;
        seat = `Place ${String(placeNum)}`;
        role = page.bodyName.includes('Criminal') ? 'Judge' : 'Justice';
      }
    }
    if (officeTitle === null) continue;

    // Strip any inline "Place N" suffix from the heading before parsing the judge's name.
    const cleanHeading = words(heading.replace(/\s*,?\s*Place\s+\d+\b.*$/iu, ''));
    const holder = parseJudicialHolder(cleanHeading);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${heading}`);
      continue;
    }

    const dedup = officeTitle.toLowerCase();
    if (seen.has(dedup)) continue;
    seen.add(dedup);

    rows.push(
      directoryRow({
        directory: TX_APPELLATE_JUDGES.key,
        unit: { state: 'TX', name: 'Texas', kind: null, county: null },
        officeTitle,
        bodyName: page.bodyName,
        seat,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote:
          seat === null
            ? `${page.bodyName} | ${cleanHeading}`
            : `${page.bodyName} | ${cleanHeading} | ${seat}`,
        readOn: source.readOn,
      }),
    );
  }

  rows.sort((a, b) => byteOrder(a.officeTitle ?? '', b.officeTitle ?? ''));
  return { rows, unread };
}

/** Fetches and parses all 17 Texas appellate court roster pages. */
export async function readTxAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_APPELLATE_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of TX_APPELLATE_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'TX',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseTxAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: TX_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: TX_APPELLATE_JUDGES.url };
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
