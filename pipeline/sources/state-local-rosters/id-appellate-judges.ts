// Idaho sitting appellate justices and judges from the official Idaho Supreme Court website
// (`isc.idaho.gov`):
// - Idaho Supreme Court (`/about-the-courts/sc-justices`): 5 justices.
// - Idaho Court of Appeals (`/about-the-courts/ica-judges`): 4 judges.
//
// Reads only `.profile__info h2` headings naming sitting justices and judges; biographies and
// contact info are never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['id-courts-appellate'] as const;

export const ID_SUPREME_URL = 'https://isc.idaho.gov/about-the-courts/sc-justices';
export const ID_COA_URL = 'https://isc.idaho.gov/about-the-courts/ica-judges';

export const ID_APPELLATE_JUDGES: DirectorySource = {
  key: 'id-courts-appellate',
  state: 'ID',
  name: 'Idaho Supreme Court and Court of Appeals Justices and Judges',
  publisher: 'Idaho Supreme Court',
  url: ID_SUPREME_URL,
  hosts: ['isc.idaho.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://idaho.gov/about-us/privacy-policy/',
    sentence:
      'State of Idaho privacy policy places no restriction on automated reading of published judicial rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role'],
  notes:
    'Official Idaho Judicial Branch rosters for the Supreme Court (5 justices) and Court of Appeals (4 judges). Reads only .profile__info name headings; omits biographies and contact details.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 7;
const IsoDateSchema = z.iso.date();

/** Parses one Idaho appellate court roster page into `DirectoryRow` records. */
export function parseIdAppellatePage(
  html: string,
  court: { readonly officeTitle: string; readonly bodyName: string; readonly defaultRole: string },
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  $('.profile__info h2, .profile__info h3').each((_, el) => {
    const heading = words($(el).text());
    if (heading === '' || isNonSittingJudicial(heading)) return;
    const match = /^(Chief Justice|Justice|Chief Judge|Judge)\s+(.+)$/iu.exec(heading);
    if (match === null) return;
    const role = words(match[1] ?? court.defaultRole);
    const rawName = words(match[2] ?? '');

    const holder = parseJudicialHolder(rawName);
    if (holder === null) {
      unread.push(`${court.bodyName} | ${heading}`);
      return;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    rows.push(
      directoryRow({
        directory: ID_APPELLATE_JUDGES.key,
        unit: { state: 'ID', name: 'Idaho', kind: null, county: null },
        officeTitle: court.officeTitle,
        bodyName: court.bodyName,
        holder,
        role,
        sourceUrl: source.sourceUrl,
        quote: `${court.bodyName} | ${heading}`,
        readOn: source.readOn,
      }),
    );
  });

  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Fetches and parses the Idaho Supreme Court and Court of Appeals pages. */
export async function readIdAppellateJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = ID_APPELLATE_JUDGES.key;
  const pages = [
    {
      url: ID_SUPREME_URL,
      officeTitle: 'Justice of the Idaho Supreme Court',
      bodyName: 'Idaho Supreme Court',
      defaultRole: 'Justice',
    },
    {
      url: ID_COA_URL,
      officeTitle: 'Judge of the Idaho Court of Appeals',
      bodyName: 'Idaho Court of Appeals',
      defaultRole: 'Judge',
    },
  ];
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const failed: string[] = [];
  const refused: string[] = [];
  let documents = 0;

  for (const page of pages) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'ID',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const parsed = parseIdAppellatePage(new TextDecoder('utf-8').decode(file.bytes), page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: ID_APPELLATE_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: ID_APPELLATE_JUDGES.url };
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
