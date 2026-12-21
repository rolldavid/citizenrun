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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const NYC_COUNCIL: DirectorySource = {
  key: 'nyc-council',
  state: 'NY',
  publisher: 'New York City Council',
  name: 'Council Members & Districts',
  url: 'https://council.nyc.gov/districts/',
  hosts: ['council.nyc.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nyc.gov/main/terms-of-use',
    sentence: null,
    readOn: '2026-12-18',
  },
  fields: ['officeTitle', 'seat', 'holder', 'party'],
  notes:
    'Current council directory. Keep only district, member and stated party. The page does not date individual service.',
};

const { key: directory, url } = NYC_COUNCIL;
const districts = 51;
const invalid = { kind: 'format', directory, url } as const;
const vacancy =
  /\b(?:vacan(?:t|cy)|open|unfilled|district office|office of|pending|unknown|resigned|deceased|former|elect|acting|interim|staff)\b/iu;

export function parseNycCouncil(html: string, day: string): DirectoryRead {
  if (
    !/^20\d\d-\d\d-\d\d$/u.test(day) ||
    !Number.isFinite(Date.parse(day)) ||
    new Date(day).toISOString().slice(0, 10) !== day
  )
    return invalid;
  const $ = load(html);
  const table = $('table.full-width');
  const entries = table.children('tbody').children('tr');
  const headings = table
    .find('thead th')
    .toArray()
    .map((e) => words($(e).text()));
  if (
    words($('title').text()) !== 'Council Members & Districts - New York City Council' ||
    !$('h1')
      .toArray()
      .some((h) => words($(h).text()) === NYC_COUNCIL.name) ||
    $('a')
      .toArray()
      .some((a) => /\b(?:terms|conditions|use policy)\b/iu.test(words($(a).text()))) ||
    table.length !== 1 ||
    headings.join('|') !== 'No.|Member|Borough|Party|Neighborhoods|Email' ||
    entries.length !== districts
  )
    return invalid;

  const seen = new Set<string>();
  const names = new Set<string>();
  const candidates: DirectoryRow[] = [];
  for (const entry of entries.toArray()) {
    const cells = $(entry).children('td');
    const district = cells.eq(0),
      member = cells.eq(1),
      partyCell = cells.eq(4);
    const number = words(district.text());
    const official = 'https://council.nyc.gov/district-' + number + '/';
    if (
      cells.length !== 7 ||
      !district.hasClass('sort-district') ||
      !member.hasClass('sort-member') ||
      !partyCell.hasClass('sort-party') ||
      !/^(?:[1-9]|[1-4]\d|5[01])$/u.test(number) ||
      seen.has(number) ||
      district.children('a').length !== 1 ||
      words(district.children('a').text()) !== number ||
      district.children('a').attr('href') !== official
    )
      return invalid;
    seen.add(number);
    const name = words(member.text());
    if (!name || vacancy.test(name)) continue;
    if (
      member.children('a').length !== 1 ||
      member.children('a').attr('href') !== official ||
      words(member.children('a').text()) !== name ||
      district.add(member).add(partyCell).find('a a,script,style,br,[hidden]').length > 0
    )
      return invalid;
    const holder = holderName(name);
    if (!holder || holder.full !== name) continue;
    const identity = name.toLowerCase();
    if (names.has(identity)) return invalid;
    names.add(identity);
    const printed = words(partyCell.text());
    const party =
      printed === 'Democrat' ? 'democratic' : printed === 'Republican' ? 'republican' : null;
    candidates.push(
      directoryRow({
        directory,
        unit: { name: 'New York city', kind: 'city', state: 'NY', county: null },
        seat: 'District ' + number,
        officeTitle: 'Council Member',
        holder,
        party,
        sourceUrl: url,
        readOn: day,
        quote: number + ' … ' + name + (party === null ? '' : ' … ' + printed),
      }),
    );
  }
  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, entries.length - candidates.length),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// Other columns contain contact information. Keep the source bytes out of the cache.
export async function readNycCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    { url, class: 'adapter', state: 'NY', maxBytes: 3_000_000, followRedirect: () => false },
    async (stream, meta) => {
      if (meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html') return 'abort';
      for await (const chunk of stream) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.finalUrl !== url || result.status !== 200 || result.aborted) return invalid;
  return parseNycCouncil(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
