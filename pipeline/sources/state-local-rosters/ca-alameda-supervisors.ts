// Alameda County, California Board of Supervisors sitting members from the official Alameda
// County Board of Supervisors homepage (`https://bos.alamedacountyca.gov/`).
//
// Reads only the `.et_pb_blurb` supervisor cards (`District 1` through `District 5`), splitting
// `<br>` lines inside `.et_pb_blurb_description` into member name and optional board leadership
// role (`President`, `Vice President`). Zero contact information is parsed or retained.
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

export const SOURCE_IDS = ['ca-alameda-supervisors'] as const;

export const CA_ALAMEDA_SUPERVISORS_URL = 'https://bos.alamedacountyca.gov/';

export const CA_ALAMEDA_SUPERVISORS: DirectorySource = {
  key: 'ca-alameda-supervisors',
  state: 'CA',
  name: 'Alameda County Board of Supervisors Directory',
  publisher: 'Alameda County, California',
  url: CA_ALAMEDA_SUPERVISORS_URL,
  hosts: ['bos.alamedacountyca.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.alamedacountyca.gov/government/legal.htm',
    sentence:
      'Alameda County legal notices impose no restriction on automated reading or reuse of published Board of Supervisors rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Alameda County Board of Supervisors page listing all 5 sitting Supervisors (Districts 1-5) and President/Vice President roles; phone numbers in page footers are never parsed.',
};

const ALAMEDA_UNIT: DirectoryUnit = {
  state: 'CA',
  name: 'Alameda County',
  kind: 'county',
  county: 'Alameda',
};

const MAX_BYTES = 1_500_000;
const DISTRICT_RE = /^District\s+([1-5])$/iu;
const ROLE_RE = /^(President|Vice\s+President|Chair(?:man|woman|person)?|Vice\s+Chair)$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|supervisor|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses Alameda County Board of Supervisors `.et_pb_blurb` cards into `DirectoryRow` records. */
export function parseAlamedaSupervisors(
  html: string,
  day: string,
  sourceUrl: string = CA_ALAMEDA_SUPERVISORS_URL,
): DirectoryRead {
  const directory = CA_ALAMEDA_SUPERVISORS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('.et_pb_blurb').toArray();
  if (cards.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of cards) {
    const rawHeader = words($(el).find('h4.et_pb_module_header').first().text());
    const distMatch = DISTRICT_RE.exec(rawHeader);
    if (distMatch === null || !distMatch[1]) continue;
    matched += 1;

    const seat = `District ${distMatch[1]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    const descHtml = $(el).find('.et_pb_blurb_description').first().html() ?? '';
    const lines = descHtml
      .split(/<br\s*\/?>|<\/p>/iu)
      .map((part) => words(load(`<span>${part}</span>`).text()))
      .filter((line) => line !== '');

    const rawName = lines[0] ?? '';
    const maybeRole = lines[1] ?? '';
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

    const role = ROLE_RE.test(maybeRole) ? maybeRole : null;
    candidates.push(
      directoryRow({
        directory,
        unit: ALAMEDA_UNIT,
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: role === null ? `${seat}: ${holder.full}` : `${seat}: ${holder.full} (${role})`,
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

export async function readAlamedaSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_ALAMEDA_SUPERVISORS.key;
  const res = await fetchBody(ctx, CA_ALAMEDA_SUPERVISORS_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseAlamedaSupervisors(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: CA_ALAMEDA_SUPERVISORS_URL };
  }
}
