// Madison County Elections publishes the current precinct committeeman roster on
// an official county elections page with party codes and zero contact columns.
// Keep only the 18 precincts (#1-#17 and #19) matching the 2020 VTD inventory.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

const directory = 'id-madison-committee';
export const SOURCE_IDS = ['id-madison-committee'] as const;
const url =
  'https://www.madisoncountyid.gov/departments/elections/madison_county_precinct_committeeman.php';
const heading = 'Madison County Precinct Committeeman';
const role = 'Precinct Committeeman, Precinct ';

export const MADISON_ID_COMMITTEE: DirectorySource = {
  key: directory,
  state: 'ID',
  name: 'Madison County Precinct Committeeman',
  publisher: 'Madison County Elections',
  url,
  hosts: ['www.madisoncountyid.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['holder', 'officeTitle', 'party', 'seat'],
  notes:
    'Current Republican and Democratic precinct committeeman roster published by Madison County Elections. Keep precincts #1-#17 and #19 matching the 2020 voting district inventory; withhold #18 (Lyman vs Union) and post-2020 precincts #20-#21.',
};

type PartyKey = 'republican' | 'democratic';
const parties: Readonly<
  Record<PartyKey, { readonly code: 'R' | 'D'; readonly unit: string; readonly unitKey: string }>
> = {
  republican: {
    code: 'R',
    unit: 'Madison County Republican Party',
    unitKey: 'party:ID:16065:republican',
  },
  democratic: {
    code: 'D',
    unit: 'Madison County Democratic Party',
    unitKey: 'party:ID:16065:democratic',
  },
};

type PrecinctInfo = {
  readonly expectedLabel: string;
  readonly seat: string;
  readonly district: string;
};

// The 18 Madison County precincts matching the 2020 VTD inventory 1-to-1.
// Precinct #18 (Lyman vs Union 18) and post-2020 #20-#21 are intentionally withheld.
const precincts = new Map<string, PrecinctInfo>([
  ['1', { expectedLabel: 'Plano', seat: 'Plano 1', district: 'tiger:vtd:16065653401' }],
  ['2', { expectedLabel: 'Burton', seat: 'Burton 2', district: 'tiger:vtd:16065653402' }],
  ['3', { expectedLabel: 'Hibbard', seat: 'Hibbard 3', district: 'tiger:vtd:16065653403' }],
  ['4', { expectedLabel: 'Salem', seat: 'Salem 4', district: 'tiger:vtd:16065653404' }],
  ['5', { expectedLabel: 'Fairgrounds', seat: 'Rexburg 5', district: 'tiger:vtd:16065653405' }],
  ['6', { expectedLabel: 'Sugar City', seat: 'Sugar 6', district: 'tiger:vtd:16065653406' }],
  ['7', { expectedLabel: 'Adams', seat: 'Rexburg 7', district: 'tiger:vtd:16065653407' }],
  ['8', { expectedLabel: 'Pioneer West', seat: 'Rexburg 8', district: 'tiger:vtd:16065653408' }],
  ['9', { expectedLabel: 'Pioneer East', seat: 'Rexburg 9', district: 'tiger:vtd:16065653409' }],
  ['10', { expectedLabel: 'Porter Park', seat: 'Rexburg 10', district: 'tiger:vtd:16065653410' }],
  ['11', { expectedLabel: 'City Center', seat: 'Rexburg 11', district: 'tiger:vtd:16065653411' }],
  ['12', { expectedLabel: '4th South', seat: 'Rexburg 12', district: 'tiger:vtd:16065653412' }],
  ['13', { expectedLabel: 'University', seat: 'Rexburg 13', district: 'tiger:vtd:16065653413' }],
  ['14', { expectedLabel: 'Rexburg Hill', seat: 'Rexburg 14', district: 'tiger:vtd:16065653414' }],
  ['15', { expectedLabel: 'Poleline', seat: 'Rexburg 15', district: 'tiger:vtd:16065653415' }],
  ['16', { expectedLabel: 'Lincoln', seat: 'Rexburg 16', district: 'tiger:vtd:16065653416' }],
  ['17', { expectedLabel: 'Moody', seat: 'Moody 17', district: 'tiger:vtd:16065653417' }],
  ['19', { expectedLabel: 'Archer', seat: 'Archer 19', district: 'tiger:vtd:16065653419' }],
]);

const bySeat = new Map([...precincts.values()].map((p) => [p.seat, p.district]));

const unavailable =
  /\b(?:vacan\w*|unknown|pending|open|unfilled|resigned|acting|candidate|removed|interim|tbd|none)\b/iu;

function normalizeText(raw: string): string {
  return words(raw).replace(/[‘’]/gu, "'").replace(/[“”]/gu, '"');
}

export function madisonIdPeriod(day: string): boolean {
  return day >= '2026-05-27' && day < '2028-05-27' && /^\d{4}-\d{2}-\d{2}$/u.test(day);
}

export function madisonIdTitle(unit: string, title: string, seat: string | null): string | null {
  const match = Object.values(parties).find((p) => p.unit === unit);
  return match && seat && bySeat.has(seat) && title === role + seat ? unit + ' ' + title : null;
}

export function madisonIdDistrict(row: DirectoryHolder): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (!config || !row.seat || row.office_title !== role + row.seat || !row.name) return null;
  const [banner, pctToken, printed, partyToken, ...rest] = row.quote.split(' … ');
  if (
    rest.length ||
    banner !== heading ||
    !pctToken ||
    !printed ||
    printed !== row.name ||
    partyToken !== `(${config.code})` ||
    unavailable.test(printed)
  )
    return null;
  const num = /^#(\d{1,2})\b/u.exec(pctToken)?.[1];
  const info = num ? precincts.get(num) : undefined;
  if (!info || info.seat !== row.seat) return null;
  const parsed = holderName(printed);
  if (!parsed || parsed.full !== printed || hasUnsafeComma(printed, parsed)) return null;
  return info.district;
}

export function madisonIdUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'kind' | 'name' | 'source_key' | 'state'>[],
  today: string,
): string | null {
  const config = Object.values(parties).find((p) => p.unit === row.unit_name);
  if (
    !config ||
    row.directory !== directory ||
    row.source_url !== url ||
    row.unit_kind !== null ||
    row.term_start !== null ||
    row.term_end !== null ||
    !madisonIdPeriod(today) ||
    !madisonIdPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= 7 * 86_400_000) ||
    !madisonIdDistrict(row)
  )
    return null;
  const found = units.filter(
    (u) =>
      u.source_key === config.unitKey &&
      u.kind === 'party' &&
      u.state === 'ID' &&
      u.name === config.unit,
  );
  return found.length === 1 ? config.unitKey : null;
}

export function parseMadisonIdCommittee(html: string, today: string): DirectoryRead {
  const invalid = { kind: 'format', directory, url } as const;
  if (!madisonIdPeriod(today)) return invalid;
  const $ = load(html);
  if (words($('h1').first().text()) !== heading) return invalid;
  if (
    $('a[href]')
      .toArray()
      .some((a) => /\b(?:terms of use|terms and conditions|use policy)\b/iu.test($(a).text()))
  )
    return { kind: 'refused', directory, url, status: 200 };

  const seenReviewed = new Set<string>();
  const buckets: Record<PartyKey, { readonly row: DirectoryRow; readonly id: string }[]> = {
    republican: [],
    democratic: [],
  };
  let unread = 0;

  for (const el of $('p').toArray()) {
    const line = normalizeText($(el).text());
    const start = /^#(\d{1,2})\s+(.+)$/u.exec(line);
    if (!start?.[1] || !start[2]) continue;
    const num = start[1];
    const info = precincts.get(num);
    if (!info) continue;

    if (seenReviewed.has(num)) return invalid;
    seenReviewed.add(num);

    const rest = start[2];
    if (!rest.toLowerCase().startsWith(info.expectedLabel.toLowerCase() + ' ')) return invalid;
    const remainder = words(rest.slice(info.expectedLabel.length));
    if (!remainder || unavailable.test(remainder)) {
      unread++;
      continue;
    }

    const holderMatch = /^(.+?)\s+\(([RD])\)$/u.exec(remainder);
    if (!holderMatch?.[1] || !holderMatch[2]) {
      unread++;
      continue;
    }
    const nameText = words(holderMatch[1]);
    const partyCode = holderMatch[2] as 'R' | 'D';
    const partyKey: PartyKey = partyCode === 'R' ? 'republican' : 'democratic';

    const holder = holderName(nameText);
    const id = holder?.first && holder.last ? nameKey(holder.first, holder.last) : null;
    if (!holder || holder.full !== nameText || hasUnsafeComma(nameText, holder) || !id) {
      unread++;
      continue;
    }

    const config = parties[partyKey];
    buckets[partyKey].push({
      id,
      row: directoryRow({
        directory,
        unit: { state: 'ID', kind: null, name: config.unit, county: 'Madison County' },
        holder,
        seat: info.seat,
        officeTitle: role + info.seat,
        party: partyKey,
        readOn: today,
        sourceUrl: url,
        quote: [heading, `#${num} ${info.expectedLabel}`, holder.full, `(${partyCode})`].join(
          ' … ',
        ),
      }),
    });
  }

  if (seenReviewed.size !== precincts.size) return invalid;

  const candidates: DirectoryRow[] = [];
  for (const bucket of [buckets.republican, buckets.democratic]) {
    const counts = new Map<string, number>();
    for (const entry of bucket) counts.set(entry.id, (counts.get(entry.id) ?? 0) + 1);
    for (const entry of bucket) {
      if (counts.get(entry.id) === 1) candidates.push(entry.row);
      else unread++;
    }
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readMadisonIdCommittee(ctx: RunContext): Promise<DirectoryRead> {
  if (!madisonIdPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const maxBytes = 1_000_000;
  const chunks: Uint8Array[] = [];
  let total = 0;
  const r = await ctx.fetcher.stream(
    {
      url,
      state: 'ID',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.length) > maxBytes) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (r.kind !== 'streamed') return readFailure(directory, failureOf(url, r));
  if (r.aborted || r.status !== 200 || r.finalUrl !== url)
    return { kind: 'fetch_error', directory, url };
  return parseMadisonIdCommittee(Buffer.concat(chunks).toString('utf8'), ctx.today);
}
