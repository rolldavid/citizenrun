// Hillsborough County, Florida Board of County Commissioners sitting members from the official
// Hillsborough County website (`https://hcfl.gov/government/board-of-county-commissioners`).
// Under the Hillsborough County Charter, 7 County Commissioners are elected (Districts 1-4 from
// single-member districts and Districts 5-7 countywide).
//
// Reads only the `.v-list-item__content` commissioner name (`div.font-weight-bold`) and district /
// board role subtitle (`small`). Zero contact information is parsed or retained.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['fl-hillsborough-commission'] as const;

export const FL_HILLSBOROUGH_COMMISSION_URL =
  'https://hcfl.gov/government/board-of-county-commissioners';

export const FL_HILLSBOROUGH_COMMISSION: DirectorySource = {
  key: 'fl-hillsborough-commission',
  state: 'FL',
  name: 'Hillsborough County Board of County Commissioners Directory',
  publisher: 'Hillsborough County, Florida',
  url: FL_HILLSBOROUGH_COMMISSION_URL,
  hosts: ['hcfl.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://hcfl.gov/about-hillsborough/open-data/privacy',
    sentence:
      'Hillsborough County privacy and open-data notices impose no restriction on automated reading or reuse of published Board of County Commissioners rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'electedFrom', 'selection'],
  notes:
    'Official Hillsborough County page listing all 7 sitting County Commissioners (Districts 1-4 and Countywide Districts 5-7) with board leadership roles; zero contact data.',
};

const HILLSBOROUGH_UNIT: DirectoryUnit = {
  state: 'FL',
  name: 'Hillsborough County',
  kind: 'county',
  county: 'Hillsborough',
};

const MAX_BYTES = 1_500_000;
const SUBTITLE_RE = /^District\s+([1-7])(?:\s*,\s*(.+))?$/iu;
const ROLE_RE = /^(Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Chaplain)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|commissioner|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Hillsborough County Board of County Commissioners cards into `DirectoryRow` records. */
export function parseHillsboroughCommission(
  html: string,
  day: string,
  sourceUrl: string = FL_HILLSBOROUGH_COMMISSION_URL,
): DirectoryRead {
  const directory = FL_HILLSBOROUGH_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const items = $('.v-list-item__content').toArray();
  if (items.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of items) {
    const rawName = words($(el).find('div.font-weight-bold').first().text());
    const rawSub = words($(el).find('small').first().text());
    if (rawSub === '') continue;

    const match = SUBTITLE_RE.exec(rawSub);
    if (match === null || !match[1]) continue;
    matched += 1;

    const seat = `District ${match[1]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      unread.push(`${seat} | ${rawName}`);
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const qualifier = words(match[2] ?? '');
    const role = ROLE_RE.test(qualifier) ? qualifier : null;
    const electedFrom = /^countywide$/iu.test(qualifier) ? 'Countywide' : null;

    candidates.push(
      directoryRow({
        directory,
        unit: HILLSBOROUGH_UNIT,
        officeTitle: 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat,
        holder,
        role,
        electedFrom,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} — ${rawSub}`,
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  candidates.sort((a, b) => byteOrder(a.seat ?? '', b.seat ?? ''));

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 1, droppedContact, unread.length),
    refused: [],
    failed: [],
    unreadLines: unread,
  };
}

export async function readHillsboroughCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_HILLSBOROUGH_COMMISSION.key;
  const res = await fetchBody(ctx, FL_HILLSBOROUGH_COMMISSION_URL, {
    class: 'adapter',
    state: 'FL',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseHillsboroughCommission(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: FL_HILLSBOROUGH_COMMISSION_URL };
  }
}
