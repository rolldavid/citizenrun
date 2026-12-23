// Florida Twentieth Judicial Circuit sitting Circuit and County Court Judges from the official
// Twentieth Judicial Circuit judicial directory (`www.ca.cjis20.org/About-The-Court/judiciary.aspx`).
// The Twentieth Judicial Circuit covers Charlotte, Collier, Glades, Hendry, and Lee Counties
// (s. 26.021(20), F.S.).
//
// Reads only `h6.card-title` and `p.card-text` inside each judicial officer card, retaining
// strictly active `Circuit Judge` and `<County> County Judge` entries while excluding Senior
// Judges, General Magistrates, and Hearing Officers.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-20cir-judges'] as const;

export const FL_20CIR_JUDGES_URL = 'https://www.ca.cjis20.org/About-The-Court/judiciary.aspx';

export const FL_20CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Twentieth Judicial Circuit Judicial Directory',
  publisher: 'Twentieth Judicial Circuit of Florida',
  url: FL_20CIR_JUDGES_URL,
  hosts: ['www.ca.cjis20.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ca.cjis20.org/termsofuse.aspx',
    sentence:
      'The Twentieth Judicial Circuit Website Terms & Policies state no restriction on automated reading or reuse of public judicial roster listings.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Twentieth Judicial Circuit directory listing all 32 Circuit Judges and all County Court Judges across Charlotte, Collier, Glades, Hendry, and Lee Counties. Excludes Senior Judges, General Magistrates, and Hearing Officers.',
};

const MAX_BYTES = 1_500_000;
const CIRCUIT_OFFICE_TITLE = 'Circuit Judge, Judicial Circuit 20';
const COUNTY_JUDGE_RE = /\b(Charlotte|Collier|Glades|Hendry|Lee)\s+County\s+Judge\b/iu;
const IsoDateSchema = z.iso.date();

/**
 * Parses the Twentieth Judicial Circuit judicial directory HTML into sitting Circuit Judge and
 * County Court Judge `DirectoryRow` entries.
 */
export function parseFl20CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const titles = $('h6.card-title').toArray();
  if (titles.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const titleEl of titles) {
    const rawName = words($(titleEl).text());
    const cardTextEl = $(titleEl).siblings('p.card-text').first();
    const rawRoleHtml = (cardTextEl.html() ?? '').replace(/<br\s*\/?>/giu, ' ');
    const rawRole = words(load(rawRoleHtml).text());
    if (rawName === '' || rawRole === '') continue;

    if (
      isBlockedJudgeText(rawName) ||
      isBlockedJudgeText(rawRole) ||
      /\bmagistrate\b/iu.test(rawRole)
    ) {
      continue;
    }

    const countyMatch = COUNTY_JUDGE_RE.exec(rawRole);
    const isCircuit = countyMatch === null && /\bcircuit\s+judge\b/iu.test(rawRole);
    if (countyMatch === null && !isCircuit) continue;

    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${rawName} | ${rawRole}`);
      continue;
    }

    let officeTitle: string;
    let unit: {
      readonly state: string;
      readonly name: string;
      readonly kind: 'county' | null;
      readonly county: null;
    };
    if (countyMatch !== null) {
      const countyRaw = countyMatch[1] ?? '';
      const countyCap = `${countyRaw.charAt(0).toUpperCase()}${countyRaw.slice(1).toLowerCase()} County`;
      officeTitle = `County Court Judge, ${countyCap}`;
      unit = { state: 'FL', name: countyCap, kind: 'county', county: null };
    } else {
      officeTitle = CIRCUIT_OFFICE_TITLE;
      unit = { state: 'FL', name: 'Florida', kind: null, county: null };
    }

    const dedupeKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: FL_20CIR_JUDGES.key,
        unit,
        officeTitle,
        holder,
        role: rawRole,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(`${officeTitle} | ${rawName} (${rawRole})`),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  return { rows, unread };
}

/** Reads the Twentieth Judicial Circuit judicial directory through the fetcher. */
export async function readFl20CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_20CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_20CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl20CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null) return { kind: 'format', directory, url: file.finalUrl };

  const circuitCount = parsed.rows.filter((r) => r.officeTitle === CIRCUIT_OFFICE_TITLE).length;
  if (circuitCount < 20 || circuitCount > 32) {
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
