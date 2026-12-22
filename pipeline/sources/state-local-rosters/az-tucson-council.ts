// City of Tucson, Arizona Mayor and Council Members from the official City of Tucson directory
// (`https://www.tucsonaz.gov/Government/Mayor-Council-and-City-Manager`).
//
// Streams the HTML without caching because each card includes phone and email contact details.
// Reads ONLY `article > header h2.list-item-title` for the Mayor and Wards 1 through 6, explicitly
// excluding the appointed City Manager and any vacant/interim seat.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const TUCSON_COUNCIL_URL =
  'https://www.tucsonaz.gov/Government/Mayor-Council-and-City-Manager';

export const AZ_TUCSON_COUNCIL: DirectorySource = {
  key: 'az-tucson-council',
  state: 'AZ',
  publisher: 'City of Tucson',
  name: 'City of Tucson Mayor and Council',
  url: TUCSON_COUNCIL_URL,
  hosts: ['www.tucsonaz.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tucsonaz.gov/Government/City-Information/Web-Policies',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder'],
  notes:
    'Sitting City of Tucson Mayor and Ward 1-6 Council Members from the official city page; appointed City Manager and sibling phone/email details are never retained and the page is streamed without caching.',
};

const TUCSON_UNIT: DirectoryUnit = {
  name: 'Tucson city',
  kind: 'city',
  state: 'AZ',
  county: null,
};

const MAX_PAGE_BYTES = 1_500_000;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;
const MAYOR_RE = /^(?:Office\s+of\s+the\s+)?Mayor\s*(?:[-–—]\s*|\s+)(.+)$/iu;
const WARD_RE =
  /^Ward\s+([1-6])\s+(?:Council\s*Member|Councilwoman|Councilman|Councilperson)\s*(?:[-–—]\s*|\s+)(.+)$/iu;

export function parseTucsonCouncil(
  html: string,
  day: string,
  sourceUrl: string = TUCSON_COUNCIL_URL,
): DirectoryRead {
  const directory = AZ_TUCSON_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const headings = $('article header h2.list-item-title');
  if (headings.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of headings.toArray()) {
    const title = words($(el).text());
    if (!title || /\bcity\s+manager\b/iu.test(title)) continue;

    const mayorMatch = MAYOR_RE.exec(title);
    if (mayorMatch?.[1]) {
      matched += 1;
      if (seenSeats.has('mayor')) return invalid;
      seenSeats.add('mayor');
      const rawName = words(mayorMatch[1]);
      if (NON_SITTING.test(rawName)) {
        skipped += 1;
        continue;
      }
      const holder = holderName(rawName);
      if (!holder) continue;
      const identity = holder.full.toLowerCase();
      if (seenNames.has(identity)) return invalid;
      seenNames.add(identity);
      candidates.push(
        directoryRow({
          directory,
          unit: TUCSON_UNIT,
          officeTitle: 'Mayor',
          holder,
          sourceUrl,
          readOn: day,
          quote: `Mayor … ${holder.full}`,
        }),
      );
      continue;
    }

    const wardMatch = WARD_RE.exec(title);
    if (wardMatch?.[1] && wardMatch[2]) {
      matched += 1;
      const seat = `Ward ${wardMatch[1]}`;
      if (seenSeats.has(seat)) return invalid;
      seenSeats.add(seat);
      const rawName = words(wardMatch[2]);
      if (NON_SITTING.test(rawName)) {
        skipped += 1;
        continue;
      }
      const holder = holderName(rawName);
      if (!holder) continue;
      const identity = holder.full.toLowerCase();
      if (seenNames.has(identity)) return invalid;
      seenNames.add(identity);
      candidates.push(
        directoryRow({
          directory,
          unit: TUCSON_UNIT,
          officeTitle: 'Council Member',
          bodyName: 'City Council',
          seat,
          holder,
          sourceUrl,
          readOn: day,
          quote: `${seat} Council Member … ${holder.full}`,
        }),
      );
    }
  }

  if (matched === 0) return invalid;
  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, skipped),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// Each card contains phone and email links; stream so source bytes never enter the cache.
export async function readTucsonCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_TUCSON_COUNCIL.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: TUCSON_COUNCIL_URL,
      class: 'adapter',
      state: 'AZ',
      maxBytes: MAX_PAGE_BYTES,
      followRedirect: () => false,
    },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed')
    return readFailure(directory, failureOf(TUCSON_COUNCIL_URL, result));
  if (result.finalUrl !== TUCSON_COUNCIL_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: TUCSON_COUNCIL_URL };
  }
  return parseTucsonCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
