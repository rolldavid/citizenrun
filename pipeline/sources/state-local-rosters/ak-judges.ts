// Alaska sitting appellate justices and judges from the official Alaska Court System directory
// (`courts.alaska.gov/judges/index.htm`):
// - Alaska Supreme Court: 5 sitting justices.
// - Alaska Court of Appeals: 4 sitting judges.
//
// Reads only the Supreme Court and Court of Appeals `table.judges-table` entries under Current
// Judges by Court; skips Senior Judges and omits all contact info.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ak-courts-judges'] as const;

export const AK_JUDGES_URL = 'https://courts.alaska.gov/judges/index.htm';

export const AK_JUDGES: DirectorySource = {
  key: 'ak-courts-judges',
  state: 'AK',
  name: 'Alaska Court System: Supreme Court Justices and Court of Appeals Judges',
  publisher: 'Alaska Court System',
  url: AK_JUDGES_URL,
  hosts: ['courts.alaska.gov'],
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
    'Official Alaska Court System directory for current Supreme Court justices (5) and Court of Appeals judges (4). Skips Senior Judges and omits all contact details.',
};

const MAX_HTML_BYTES = 500_000;
const MIN_EXPECTED_JUDGES = 7;
const IsoDateSchema = z.iso.date();

/** Parses the Alaska Court System judges directory page for current appellate benches. */
export function parseAkJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  let currentCourt: { readonly officeTitle: string; readonly bodyName: string } | null = null;
  let seenSupreme = false;
  let seenAppeals = false;

  $('h2, h3, h4, table.judges-table').each((_, el) => {
    const node = $(el);
    if (!node.is('table')) {
      const heading = words(node.text());
      if (/^Supreme Court Justices$/iu.test(heading) && !seenSupreme) {
        currentCourt = {
          officeTitle: 'Justice of the Alaska Supreme Court',
          bodyName: 'Alaska Supreme Court',
        };
      } else if (/^Court of Appeals Judges$/iu.test(heading) && !seenAppeals) {
        currentCourt = {
          officeTitle: 'Judge of the Alaska Court of Appeals',
          bodyName: 'Alaska Court of Appeals',
        };
      } else if (/\b(?:Trial Court|Superior|District|Magistrate|Senior)\b/iu.test(heading)) {
        currentCourt = null;
      }
      return;
    }

    if (currentCourt === null) return;
    const court = currentCourt;
    if (court.bodyName === 'Alaska Supreme Court') seenSupreme = true;
    if (court.bodyName === 'Alaska Court of Appeals') seenAppeals = true;
    currentCourt = null;
    node.find('tbody tr').each((__, tr) => {
      const rawName = words($(tr).children('td').first().text());
      if (rawName === '' || isNonSittingJudicial(rawName)) return;

      const role = /^Chief Justice\b/iu.test(rawName)
        ? 'Chief Justice'
        : /^Chief Judge\b/iu.test(rawName)
          ? 'Chief Judge'
          : court.bodyName.includes('Supreme')
            ? 'Justice'
            : 'Judge';

      const holder = parseJudicialHolder(rawName);
      if (holder === null) {
        unread.push(`${court.bodyName} | ${rawName}`);
        return;
      }
      const key = `${court.officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);

      rows.push(
        directoryRow({
          directory: AK_JUDGES.key,
          unit: { state: 'AK', name: 'Alaska', kind: null, county: null },
          officeTitle: court.officeTitle,
          bodyName: court.bodyName,
          holder,
          role,
          sourceUrl: source.sourceUrl,
          quote: `${court.bodyName} | ${rawName}`,
          readOn: source.readOn,
        }),
      );
    });
  });

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Fetches and parses the Alaska Court System appellate judge roster. */
export async function readAkJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AK_JUDGES.key;
  const file = await fetchBody(ctx, AK_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'AK',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const parsed = parseAkJudgesHtml(new TextDecoder('utf-8').decode(file.bytes), {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const clean = cleanRows(parsed.rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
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
