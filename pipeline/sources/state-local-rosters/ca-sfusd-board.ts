// Sitting elected members of the San Francisco Unified School District Board of Education
// (7 at-large elected Commissioners) from the official SFUSD Board of Education page
// (`www.sfusd.edu/about-sfusd/board-education`).
//
// Reads only commissioner cards whose title begins with `Board President`, `Board Vice President`,
// or `Commissioner`, strictly excluding non-voting Student Delegates and resource cards.
import { load } from 'cheerio';
import { z } from 'zod';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ca-sfusd-board'] as const;

export const CA_SFUSD_BOARD_URL = 'https://www.sfusd.edu/about-sfusd/board-education';
export const CA_SFUSD_SEAT_COUNT = 7;

export const CA_SFUSD_BOARD: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'San Francisco Unified School District Board of Education Directory',
  publisher: 'San Francisco Unified School District',
  url: CA_SFUSD_BOARD_URL,
  hosts: ['www.sfusd.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sfusd.edu/privacy-policy',
    sentence:
      'The SFUSD privacy policy covers standard server logs and student privacy with no restriction on reading or reusing public Board of Education commissioner listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'role', 'selection'],
  notes:
    'Official SFUSD Board of Education directory covering all 7 at-large elected Commissioners. Strictly excludes Student Delegates and non-member cards.',
};

const MAX_BYTES = 500_000;
const COMMISSIONER_RE = /^(Board\s+President|Board\s+Vice\s+President|Commissioner)\s+(.+)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|student|delegate)\b/iu;
const IsoDateSchema = z.iso.date();

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Parses the SFUSD Board of Education HTML into sitting elected Commissioner `DirectoryRow`
 * entries.
 */
export function parseCaSfusdBoardHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('h3.card__title').toArray();
  if (titles.length === 0) return null;

  const seenHolders = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const el of titles) {
    const label = words($(el).text());
    const match = COMMISSIONER_RE.exec(label);
    if (match === null) continue;

    const roleRaw = words(match[1] ?? '');
    const rawName = words(match[2] ?? '');
    if (rawName === '' || BLOCKED_NAME.test(rawName)) {
      unread.push(label);
      continue;
    }

    const holder = holderName(rawName);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawName, holder)
    ) {
      unread.push(label);
      continue;
    }

    const key = holder.full.toLowerCase();
    if (seenHolders.has(key)) return null;
    seenHolders.add(key);

    const role = /^Commissioner$/iu.test(roleRaw) ? null : roleRaw;

    rows.push(
      directoryRow({
        directory: CA_SFUSD_BOARD.key,
        unit: {
          state: 'CA',
          name: 'San Francisco Unified School District',
          kind: 'school_district',
          county: 'San Francisco',
        },
        officeTitle: 'Board Member',
        bodyName: 'Board of Education',
        seat: null,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`SFUSD Board of Education | ${label}`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > CA_SFUSD_SEAT_COUNT) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads SFUSD Board of Education sitting commissioners through the fetcher. */
export async function readCaSfusdBoard(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SFUSD_BOARD.key;
  const file = await fetchBody(ctx, CA_SFUSD_BOARD_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CA',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseCaSfusdBoardHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 4) {
    return { kind: 'format', directory, url: file.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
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
