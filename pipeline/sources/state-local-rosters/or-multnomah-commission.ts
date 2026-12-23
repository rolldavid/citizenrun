// Multnomah County, Oregon Board of County Commissioners sitting members from the official
// Multnomah County Board page (`https://multco.us/elected/board-county-commissioners`).
// Under the Multnomah County Home Rule Charter, the Board has 5 elected members: a County Chair
// elected countywide and 4 District Commissioners (Districts 1-4).
//
// Reads only the `.profile__card` heading (`.card__heading`) and subheading (`.card__subheading`),
// stripping leading `Chair` / `Commissioner` title prefixes before name parsing. Zero contact
// information is parsed or retained.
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

export const SOURCE_IDS = ['or-multnomah-commission'] as const;

export const OR_MULTNOMAH_COMMISSION_URL = 'https://multco.us/elected/board-county-commissioners';

export const OR_MULTNOMAH_COMMISSION: DirectorySource = {
  key: 'or-multnomah-commission',
  state: 'OR',
  name: 'Multnomah County Board of County Commissioners Directory',
  publisher: 'Multnomah County, Oregon',
  url: OR_MULTNOMAH_COMMISSION_URL,
  hosts: ['multco.us'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://multco.us/info/multnomah-county-website-terms',
    sentence:
      'Multnomah County website terms state standard disclaimers with no restriction on automated reading or reuse of published Board of County Commissioners rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Multnomah County Board page listing the sitting County Chair and Districts 1-4 County Commissioners; street address, email, and phone blocks are never parsed.',
};

const MULTNOMAH_UNIT: DirectoryUnit = {
  state: 'OR',
  name: 'Multnomah County',
  kind: 'county',
  county: 'Multnomah',
};

const MAX_BYTES = 1_500_000;
const CHAIR_SUB_RE = /^Multnomah\s+County\s+Chair$/iu;
const DISTRICT_SUB_RE = /^District\s+([1-4])\s+Commissioner$/iu;
const NAME_PREFIX_RE = /^(?:County\s+Chair|Chair|Commissioner)\s+/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|commissioner|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Multnomah County Board of County Commissioners `.profile__card` elements. */
export function parseMultnomahCommission(
  html: string,
  day: string,
  sourceUrl: string = OR_MULTNOMAH_COMMISSION_URL,
): DirectoryRead {
  const directory = OR_MULTNOMAH_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('.profile__card').toArray();
  if (cards.length === 0) return invalid;

  const seenSlots = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of cards) {
    const rawHeading = words($(el).find('.card__heading').first().text());
    const rawSub = words($(el).find('.card__subheading').first().text());
    if (rawSub === '') continue;

    const isChair = CHAIR_SUB_RE.test(rawSub);
    const distMatch = DISTRICT_SUB_RE.exec(rawSub);
    if (!isChair && (distMatch === null || !distMatch[1])) continue;
    matched += 1;

    const slotKey = isChair ? 'Chair' : `District ${distMatch?.[1] ?? ''}`;
    if (seenSlots.has(slotKey)) return invalid;
    seenSlots.add(slotKey);

    const strippedName = words(rawHeading.replace(NAME_PREFIX_RE, ''));
    if (strippedName === '' || BLOCKED_NAME.test(strippedName)) {
      unread.push(`${slotKey} | ${rawHeading}`);
      continue;
    }

    const holder = holderName(strippedName);
    if (holder === null || hasUnsafeComma(strippedName, holder)) {
      unread.push(`${slotKey} | ${rawHeading}`);
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    candidates.push(
      directoryRow({
        directory,
        unit: MULTNOMAH_UNIT,
        officeTitle: isChair ? 'County Chair' : 'County Commissioner',
        bodyName: 'Board of County Commissioners',
        seat: isChair ? null : slotKey,
        holder,
        role: isChair ? 'Chair' : null,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} — ${rawSub}`,
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  candidates.sort((a, b) =>
    byteOrder(`${a.officeTitle ?? ''}|${a.seat ?? ''}`, `${b.officeTitle ?? ''}|${b.seat ?? ''}`),
  );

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

export async function readMultnomahCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_MULTNOMAH_COMMISSION.key;
  const res = await fetchBody(ctx, OR_MULTNOMAH_COMMISSION_URL, {
    class: 'adapter',
    state: 'OR',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseMultnomahCommission(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: OR_MULTNOMAH_COMMISSION_URL };
  }
}
