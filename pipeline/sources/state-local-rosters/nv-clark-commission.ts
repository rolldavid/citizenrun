// Clark County, Nevada Board of County Commissioners sitting members from the official Clark County
// page (`https://www.clarkcountynv.gov/government/board_of_county_commissioners/`).
//
// Streams the HTML without caching because sibling divs contain phone and email links. Reads ONLY
// each commissioner's name, district letter (`District A` through `District G`), and board role.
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

export const CLARK_COMMISSION_URL =
  'https://www.clarkcountynv.gov/government/board_of_county_commissioners/';

export const NV_CLARK_COMMISSION: DirectorySource = {
  key: 'nv-clark-commission',
  state: 'NV',
  publisher: 'Clark County, Nevada',
  name: 'Clark County Board of County Commissioners',
  url: CLARK_COMMISSION_URL,
  hosts: ['www.clarkcountynv.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Sitting Clark County Commissioners (Districts A-G) from www.clarkcountynv.gov; robots.txt allows all paths, contact divs are ignored, and the page is streamed without caching.',
};

const CLARK_UNIT: DirectoryUnit = {
  name: 'Clark County',
  kind: 'county',
  state: 'NV',
  county: 'Clark',
};

const MAX_PAGE_BYTES = 1_000_000;
const DISTRICT_RE = /^District\s+([A-G])$/u;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

export function parseClarkCommission(
  html: string,
  day: string,
  sourceUrl: string = CLARK_COMMISSION_URL,
): DirectoryRead {
  const directory = NV_CLARK_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  $('div').each((_, el) => {
    const children = $(el).children('div');
    if (children.length < 4) return;
    const districtIdx = children
      .toArray()
      .findIndex((child) => DISTRICT_RE.test(words($(child).text())));
    if (districtIdx < 1) return;

    const districtText = words(children.eq(districtIdx).text());
    const districtMatch = DISTRICT_RE.exec(districtText);
    if (!districtMatch?.[1]) return;

    const rawName = words(children.eq(districtIdx - 1).text());
    const rawRole = words(children.eq(districtIdx + 1).text());
    if (!rawName) return;

    matched += 1;
    const seat = `District ${districtMatch[1]}`;
    if (seenSeats.has(seat)) {
      seenSeats.add('__dup__');
      return;
    }
    seenSeats.add(seat);

    if (NON_SITTING.test(rawName)) {
      skipped += 1;
      return;
    }
    const holder = holderName(rawName);
    if (!holder) return;

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) {
      seenSeats.add('__dup__');
      return;
    }
    seenNames.add(identity);

    const role = rawRole !== '' && rawRole.toLowerCase() !== 'county commissioner' ? rawRole : null;

    candidates.push(
      directoryRow({
        directory,
        unit: CLARK_UNIT,
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat,
        holder,
        role,
        sourceUrl,
        readOn: day,
        quote: `${holder.full} … ${seat} … ${rawRole || 'County Commissioner'}`,
      }),
    );
  });

  if (matched === 0 || seenSeats.has('__dup__')) return invalid;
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

// Sibling divs hold phone/email links; stream so raw bytes never enter the cache.
export async function readClarkCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NV_CLARK_COMMISSION.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: CLARK_COMMISSION_URL,
      class: 'adapter',
      state: 'NV',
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
  if (result.kind !== 'streamed') {
    return readFailure(directory, failureOf(CLARK_COMMISSION_URL, result));
  }
  if (result.finalUrl !== CLARK_COMMISSION_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: CLARK_COMMISSION_URL };
  }
  return parseClarkCommission(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
