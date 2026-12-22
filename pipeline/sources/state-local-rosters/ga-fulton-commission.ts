// Fulton County, Georgia Board of Commissioners sitting members from the official Fulton County
// Commissioners page (`https://www.fultoncountyga.gov/commissioners`).
//
// Reads only the `.bio-card__name` and `.bio-card__position` pairs (`Chairman` at-large and
// `District 1` through `District 6`). Strips leading role prefixes (`Vice Chair`, `Chairman`,
// `Commissioner`) before parsing personal names, excludes vacant seats, and retains zero contact
// data.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const FULTON_COMMISSION_URL = 'https://www.fultoncountyga.gov/commissioners';

export const GA_FULTON_COMMISSION: DirectorySource = {
  key: 'ga-fulton-commission',
  state: 'GA',
  publisher: 'Fulton County, Georgia',
  name: 'Fulton County Board of Commissioners',
  url: FULTON_COMMISSION_URL,
  hosts: ['www.fultoncountyga.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.fultoncountyga.gov/Privacy-Statement',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Sitting Fulton County Board of Commissioners (Chairman At-Large and Districts 1-6) from the official county website.',
};

const FULTON_UNIT: DirectoryUnit = {
  name: 'Fulton County',
  kind: 'county',
  state: 'GA',
  county: 'Fulton',
};

const MAX_PAGE_BYTES = 1_500_000;
const DISTRICT_RE = /^District\s+([1-6])$/iu;
const CHAIRMAN_RE = /^Chair(?:man|woman|person)?$/iu;
const NAME_PREFIX_RE =
  /^(?:Vice\s+Chair(?:man|woman|person)?|Chair(?:man|woman|person)?|Commissioner)\s+/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

/** Exact office title in `data/templates/ga/counties.yaml` for rows from this roster. */
export function fultonCommissionOfficeTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  if (unitName !== 'Fulton County') return null;
  if (officeTitle === 'Chairman') return 'Fulton County Board of Commissioners, Chairman';
  if (officeTitle === 'Commissioner' && seat !== null && DISTRICT_RE.test(seat)) {
    return `Fulton County Board of Commissioners, ${seat}`;
  }
  return null;
}

export function parseFultonCommission(
  html: string,
  day: string,
  sourceUrl: string = FULTON_COMMISSION_URL,
): DirectoryRead {
  const directory = GA_FULTON_COMMISSION.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const nameNodes = $('.bio-card__name');
  if (nameNodes.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of nameNodes.toArray()) {
    const printedName = words($(el).text());
    const position = words($(el).nextAll('.bio-card__position').first().text());
    if (!printedName || !position) continue;

    const isChair = CHAIRMAN_RE.test(position);
    const distMatch = DISTRICT_RE.exec(position);
    if (!isChair && !distMatch?.[1]) continue;

    matched += 1;
    const seatKey = isChair ? 'Chairman' : `District ${distMatch?.[1] ?? ''}`;
    if (seenSeats.has(seatKey)) return invalid;
    seenSeats.add(seatKey);

    const rolePrefix = NAME_PREFIX_RE.exec(printedName)?.[0]?.trim() ?? null;
    const strippedName = words(printedName.replace(NAME_PREFIX_RE, ''));
    if (!strippedName || NON_SITTING.test(strippedName)) {
      skipped += 1;
      continue;
    }
    const holder = holderName(strippedName);
    if (!holder) continue;

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    candidates.push(
      directoryRow({
        directory,
        unit: FULTON_UNIT,
        officeTitle: isChair ? 'Chairman' : 'Commissioner',
        bodyName: 'Board of Commissioners',
        seat: isChair ? null : seatKey,
        holder,
        role: isChair ? 'Chairman' : rolePrefix,
        sourceUrl,
        readOn: day,
        quote: `${printedName} … ${position}`,
      }),
    );
  }

  if (matched === 0) return invalid;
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

export async function readFultonCommission(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_FULTON_COMMISSION.key;
  const res = await fetchBody(ctx, FULTON_COMMISSION_URL, {
    class: 'adapter',
    state: 'GA',
    maxBytes: MAX_PAGE_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseFultonCommission(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: FULTON_COMMISSION_URL };
  }
}
