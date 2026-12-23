// Dallas County, Texas Commissioners Court sitting members from the official Dallas County
// Commissioners Court page (`https://www.dallascounty.org/government/comcrt/`).
//
// Dallas County elects a County Judge countywide and four County Commissioners (Districts 1-4).
// Streams the HTML without caching and reads ONLY the Commissioners Court submenu member links,
// excluding appointed staff such as the County Administrator.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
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
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const SOURCE_IDS = ['tx-dallas-commission'] as const;

export const TX_DALLAS_COMMISSION_URL = 'https://www.dallascounty.org/government/comcrt/';

export const TX_DALLAS_COMMISSION: DirectorySource = {
  key: 'tx-dallas-commission',
  state: 'TX',
  name: 'Dallas County Commissioners Court Roster',
  publisher: 'Dallas County, Texas',
  url: TX_DALLAS_COMMISSION_URL,
  hosts: ['www.dallascounty.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.dallascounty.org/about-us/privacy-policy/',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'selection'],
  notes:
    'Sitting Dallas County Commissioners Court (County Judge and Districts 1-4) streamed without caching from www.dallascounty.org; excludes appointed County Administrator and retains zero contact data.',
};

const DALLAS_UNIT: DirectoryUnit = {
  state: 'TX',
  name: 'Dallas County',
  kind: 'county',
  county: 'Dallas',
};

const MAX_BYTES = 1_000_000;
const DISTRICT_HREF_RE = /\/government\/comcrt\/district([1-4])\/?$/iu;
const JUDGE_TEXT_RE = /^(?:County\s+)?Judge\s+(.+)$/iu;
const HONORIFIC_RE = /^(?:Dr\.?|Hon\.?|Rev\.?|Commissioner)\s+/iu;
const GENERIC_LINK_RE = /^Commissioner\s+District\s+[1-4]$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Parses the Dallas County Commissioners Court HTML submenu links into DirectoryRows. */
export function parseDallasCommission(
  html: string,
  day: string,
  sourceUrl: string = TX_DALLAS_COMMISSION_URL,
): DirectoryRead {
  const directory = TX_DALLAS_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const links = $('a[href*="/government/comcrt/"]').toArray();
  if (links.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of links) {
    const href = words($(el).attr('href') ?? '');
    const text = words($(el).text());
    if (!href || !text || GENERIC_LINK_RE.test(text)) continue;

    const distMatch = DISTRICT_HREF_RE.exec(href);
    const judgeMatch = distMatch === null ? JUDGE_TEXT_RE.exec(text) : null;
    if (!distMatch?.[1] && !judgeMatch?.[1]) continue;

    const isJudge = Boolean(judgeMatch?.[1]);
    const seatKey = isJudge ? 'judge' : `District ${distMatch?.[1] ?? ''}`;
    if (seenSeats.has(seatKey)) continue;
    seenSeats.add(seatKey);
    matched += 1;

    const rawName = words((isJudge ? (judgeMatch?.[1] ?? '') : text).replace(HONORIFIC_RE, ''));
    if (!rawName || NON_SITTING.test(rawName)) {
      skipped += 1;
      continue;
    }

    const holder = holderName(rawName);
    if (holder === null || hasUnsafeComma(rawName, holder)) {
      skipped += 1;
      continue;
    }

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    candidates.push(
      directoryRow({
        directory,
        unit: DALLAS_UNIT,
        officeTitle: isJudge ? 'County Judge' : 'County Commissioner',
        bodyName: 'Commissioners Court',
        seat: isJudge ? null : seatKey,
        holder,
        selection: 'elected',
        sourceUrl,
        quote: isJudge ? `County Judge | ${holder.full}` : `${seatKey} | ${holder.full}`,
        readOn: day,
      }),
    );
  }

  if (matched === 0) return invalid;
  candidates.sort((a, b) => (a.seat ?? '').localeCompare(b.seat ?? ''));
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

/** Streams the Dallas County Commissioners Court page without caching. */
export async function readDallasCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_DALLAS_COMMISSION.key;
  const chunks: Uint8Array[] = [];
  const result = await ctx.fetcher.stream(
    {
      url: TX_DALLAS_COMMISSION_URL,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_BYTES,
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
    return readFailure(directory, failureOf(TX_DALLAS_COMMISSION_URL, result));
  }
  if (result.finalUrl !== TX_DALLAS_COMMISSION_URL || result.status !== 200 || result.aborted) {
    return { kind: 'format', directory, url: TX_DALLAS_COMMISSION_URL };
  }
  return parseDallasCommission(new TextDecoder().decode(Buffer.concat(chunks)), ctx.today);
}
