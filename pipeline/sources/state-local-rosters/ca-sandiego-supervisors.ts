// San Diego County, California Board of Supervisors sitting members from the official San Diego
// County Board of Supervisors page (`https://www.sandiegocounty.gov/content/sdc/bos.html`).
//
// Reads only the `.cosd-card__body` supervisor cards (`District 1` through `District 5`) with each
// supervisor's name (`h2`) and district/role line (`p`, e.g., `District 3 / Chair`, `District 4 /
// Vice Chair`, `District 1 / Chair Pro Tem`). Zero contact information is parsed or retained.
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

export const SOURCE_IDS = ['ca-sandiego-supervisors'] as const;

export const CA_SANDIEGO_SUPERVISORS_URL = 'https://www.sandiegocounty.gov/content/sdc/bos.html';

export const CA_SANDIEGO_SUPERVISORS: DirectorySource = {
  key: 'ca-sandiego-supervisors',
  state: 'CA',
  name: 'San Diego County Board of Supervisors Directory',
  publisher: 'County of San Diego',
  url: CA_SANDIEGO_SUPERVISORS_URL,
  hosts: ['www.sandiegocounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sandiegocounty.gov/security-and-privacy-policies/',
    sentence:
      'County of San Diego website security and privacy policies impose no restriction on automated reading or reuse of published Board of Supervisors rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official County of San Diego Board of Supervisors page listing all 5 sitting Supervisors (Districts 1-5) and board leadership roles (Chair, Vice Chair, Chair Pro Tem); zero contact data.',
};

const SANDIEGO_UNIT: DirectoryUnit = {
  state: 'CA',
  name: 'San Diego County',
  kind: 'county',
  county: 'San Diego',
};

const MAX_BYTES = 1_500_000;
const SEAT_ROLE_RE =
  /^District\s+([1-5])(?:\s*[/,–-]\s*(Chair\s+Pro\s+Tem|Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?))?$/iu;
const BLOCKED_NAME =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|supervisor|district)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Parses San Diego County Board of Supervisors cards into `DirectoryRow` records. */
export function parseSanDiegoSupervisors(
  html: string,
  day: string,
  sourceUrl: string = CA_SANDIEGO_SUPERVISORS_URL,
): DirectoryRead {
  const directory = CA_SANDIEGO_SUPERVISORS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const cards = $('.cosd-card__body').toArray();
  if (cards.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  const unread: string[] = [];
  let matched = 0;

  for (const el of cards) {
    const rawName = words($(el).find('h2').first().text());
    const rawSeatRole = words($(el).find('p').first().text());
    if (rawSeatRole === '') continue;

    const match = SEAT_ROLE_RE.exec(rawSeatRole);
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

    const role = match[2] ? words(match[2]) : null;
    candidates.push(
      directoryRow({
        directory,
        unit: SANDIEGO_UNIT,
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        selection: 'elected',
        sourceUrl,
        quote: `${holder.full} — ${rawSeatRole}`,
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

export async function readSanDiegoSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_SANDIEGO_SUPERVISORS.key;
  const res = await fetchBody(ctx, CA_SANDIEGO_SUPERVISORS_URL, {
    class: 'adapter',
    state: 'CA',
    maxBytes: MAX_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseSanDiegoSupervisors(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: CA_SANDIEGO_SUPERVISORS_URL };
  }
}
