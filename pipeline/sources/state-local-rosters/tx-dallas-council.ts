// Dallas sitting elected Mayor and City Council Members from the City of Dallas official
// Government directory (`https://dallascityhall.com/government/Pages/default.aspx`).
// Under the Dallas City Charter, Dallas elects a Mayor citywide and 14 single-member district
// City Council Members (Districts 1-14).
//
// Reads only the Mayor bio heading (verified by adjacent Mayor of Dallas text) and each
// `.member-card` name, `.member-district`, and `.member-badge` (`Mayor Pro Tem`, `Deputy Mayor
// Pro Tem`). Zero contact information is parsed or retained.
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

export const SOURCE_IDS = ['tx-dallas-council'] as const;

export const TX_DALLAS_COUNCIL_URL = 'https://dallascityhall.com/government/Pages/default.aspx';

export const TX_DALLAS_COUNCIL: DirectorySource = {
  key: 'tx-dallas-council',
  state: 'TX',
  name: 'City of Dallas Mayor and City Council Directory',
  publisher: 'City of Dallas',
  url: TX_DALLAS_COUNCIL_URL,
  hosts: ['dallascityhall.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: TX_DALLAS_COUNCIL_URL,
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official City of Dallas Government page listing the sitting Mayor and all 14 District City Council Members (Districts 1-14) with leadership roles; zero contact data.',
};

const DALLAS_UNIT: DirectoryUnit = {
  state: 'TX',
  name: 'Dallas',
  kind: 'city',
  county: 'Dallas',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /^District\s+([1-9]|1[0-4])$/iu;
const ROLE_RE = /^(Mayor\s+Pro\s+Tem|Deputy\s+Mayor\s+Pro\s+Tem)$/iu;
const MAYOR_BIO_RE = /\bMayor\s+of\s+Dallas\b/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|council|district|dallas)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses the City of Dallas Government page HTML into sitting Mayor and Council Member rows. */
export function parseDallasCouncil(
  html: string,
  day: string,
  sourceUrl: string = TX_DALLAS_COUNCIL_URL,
): DirectoryRead {
  const directory = TX_DALLAS_COUNCIL.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('.member-card').toArray();
  if (cards.length === 0) return invalid;

  const seenDistricts = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];

  // Optional Mayor block verified by adjacent bio paragraph referencing Mayor of Dallas.
  let mayorFound = false;
  for (const h2 of $('h2').toArray()) {
    const rawMayor = words($(h2).text());
    const nextText = words($(h2).next('p').text());
    if (rawMayor === '' || !MAYOR_BIO_RE.test(nextText)) continue;
    if (mayorFound) return invalid;
    mayorFound = true;
    if (!BLOCKED_NAME.test(rawMayor)) {
      const holder = holderName(rawMayor);
      if (holder !== null && !hasUnsafeComma(rawMayor, holder)) {
        seenNames.add(holder.full.toLowerCase());
        candidates.push(
          directoryRow({
            directory,
            unit: DALLAS_UNIT,
            officeTitle: 'Mayor',
            bodyName: 'City Council',
            seat: null,
            holder,
            role: 'Mayor',
            selection: 'elected',
            sourceUrl,
            quote: `Mayor of Dallas: ${holder.full}`,
            readOn: day,
          }),
        );
      } else {
        unread.push(`Mayor | ${rawMayor}`);
      }
    }
  }

  let matchedCards = 0;
  for (const el of cards) {
    const card = $(el);
    const rawName = words(card.find('.member-name').first().text());
    const rawDistrict = words(card.find('.member-district').first().text());
    const rawBadge = words(card.find('.member-badge').first().text());
    if (rawDistrict === '') continue;

    const match = DISTRICT_RE.exec(rawDistrict);
    if (match === null || !match[1]) continue;
    matchedCards += 1;

    const seat = `District ${match[1]}`;
    if (seenDistricts.has(seat)) return invalid;
    seenDistricts.add(seat);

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

    const role = ROLE_RE.test(rawBadge) ? rawBadge : null;
    const quoteParts = [seat, holder.full];
    if (role !== null) quoteParts.push(role);

    candidates.push(
      directoryRow({
        directory,
        unit: DALLAS_UNIT,
        officeTitle: 'City Council Member',
        bodyName: 'City Council',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: quoteParts.join(' — '),
        readOn: day,
      }),
    );
  }

  if (matchedCards === 0) return invalid;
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

export async function readDallasCouncil(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_DALLAS_COUNCIL.key;
  const res = await fetchBody(ctx, TX_DALLAS_COUNCIL_URL, {
    class: 'adapter',
    state: 'TX',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseDallasCouncil(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: TX_DALLAS_COUNCIL_URL };
  }
}
