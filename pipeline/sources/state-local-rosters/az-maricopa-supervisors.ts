// Maricopa County, Arizona Board of Supervisors sitting members from the official Maricopa County
// Board of Supervisors page (`https://www.maricopa.gov/224/Board-of-Supervisors`).
//
// Reads only the 5 district supervisor cards (`District 1` through `District 5`) with their printed
// name and board role (`Chair`, `Vice Chair`, `Supervisor`). Zero contact text is extracted.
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

export const MARICOPA_SUPERVISORS_URL = 'https://www.maricopa.gov/224/Board-of-Supervisors';

export const AZ_MARICOPA_SUPERVISORS: DirectorySource = {
  key: 'az-maricopa-supervisors',
  state: 'AZ',
  publisher: 'Maricopa County, Arizona',
  name: 'Maricopa County Board of Supervisors',
  url: MARICOPA_SUPERVISORS_URL,
  hosts: ['www.maricopa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.maricopa.gov/124/Privacy-Policy',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Sitting Maricopa County Board of Supervisors (Districts 1-5) from the official county website; robots.txt allows the page and the Site Terms are a standard accuracy disclaimer.',
};

const MARICOPA_UNIT: DirectoryUnit = {
  name: 'Maricopa County',
  kind: 'county',
  state: 'AZ',
  county: 'Maricopa',
};

const MAX_PAGE_BYTES = 1_500_000;
const ROLE_DISTRICT_RE =
  /^(Chair(?:man|woman|person)?|Vice\s+Chair(?:man|woman|person)?|Supervisor)\s*,\s*District\s+([1-5])$/iu;
const NON_SITTING = /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled)\b/iu;

export function parseMaricopaSupervisors(
  html: string,
  day: string,
  sourceUrl: string = MARICOPA_SUPERVISORS_URL,
): DirectoryRead {
  const directory = AZ_MARICOPA_SUPERVISORS.key;
  const invalid = { kind: 'format', directory, url: sourceUrl } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const $ = load(html);
  const items = $('li.widgetItem.GraphicLinks a.fancyButton');
  if (items.length === 0) return invalid;

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const candidates: DirectoryRow[] = [];
  let matched = 0;
  let skipped = 0;

  for (const el of items.toArray()) {
    const rawName = words($(el).find('span.textStyle1').first().text());
    const rawRoleDistrict = words($(el).find('span.textStyle2').first().text());
    if (!rawName || !rawRoleDistrict) continue;

    const match = ROLE_DISTRICT_RE.exec(rawRoleDistrict);
    if (!match?.[1] || !match[2]) continue;
    matched += 1;

    const seat = `District ${match[2]}`;
    if (seenSeats.has(seat)) return invalid;
    seenSeats.add(seat);

    if (NON_SITTING.test(rawName)) {
      skipped += 1;
      continue;
    }
    const holder = holderName(rawName);
    if (!holder) continue;

    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return invalid;
    seenNames.add(identity);

    const printedRole = words(match[1]);
    const role = printedRole.toLowerCase() === 'supervisor' ? null : printedRole;

    candidates.push(
      directoryRow({
        directory,
        unit: MARICOPA_UNIT,
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        sourceUrl,
        readOn: day,
        quote: `${holder.full} … ${rawRoleDistrict}`,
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

export async function readMaricopaSupervisors(ctx: RunContext): Promise<DirectoryRead> {
  const directory = AZ_MARICOPA_SUPERVISORS.key;
  const res = await fetchBody(ctx, MARICOPA_SUPERVISORS_URL, {
    class: 'adapter',
    state: 'AZ',
    maxBytes: MAX_PAGE_BYTES,
  });
  if (res.kind !== 'ok') return readFailure(directory, res);
  try {
    return parseMaricopaSupervisors(
      new TextDecoder('utf-8', { fatal: true }).decode(res.bytes),
      ctx.today,
    );
  } catch {
    return { kind: 'format', directory, url: MARICOPA_SUPERVISORS_URL };
  }
}
