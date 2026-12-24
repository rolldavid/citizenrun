// Florida Sixth Judicial Circuit (Pasco and Pinellas Counties) sitting elected Circuit Judges
// and County Court Judges from the official Sixth Judicial Circuit Judges Directory
// (`https://www.jud6.org/judges/`).
//
// Under Fla. Const. art. V, §§ 10-11, Sixth Judicial Circuit Judges and Pasco/Pinellas County
// Court Judges are elected in nonpartisan elections to six-year terms. Reads only each
// `.uagb-loop-post` card's judge name (`h3.uagb-heading-text`), judge type (`Circuit Judge` or
// `County Judge`), and courthouse name (to assign Pasco vs Pinellas for County Court Judges);
// judicial assistant names, telephone numbers, and street addresses are discarded at parse.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-6cir-judges'] as const;

export const FL_6CIR_JUDGES_URL = 'https://www.jud6.org/judges/';

export const FL_6CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida Sixth Judicial Circuit Judges Directory (Pasco & Pinellas Counties)',
  publisher: 'Sixth Judicial Circuit of Florida',
  url: FL_6CIR_JUDGES_URL,
  hosts: ['www.jud6.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Official Sixth Judicial Circuit of Florida directory of sitting elected Circuit Judges and Pasco/Pinellas County Court Judges. Reads only judge name, judge type, and courthouse county indicator; judicial assistant names, phone numbers, and street addresses are discarded at parse.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const PASCO_COURTHOUSE_RE =
  /\b(?:Pasco|Dade\s+City|New\s+Port\s+Richey|Robert\s+D\.?\s+Sumner)\b/iu;
const PINELLAS_COURTHOUSE_RE =
  /\b(?:Pinellas|Clearwater|St\.?\s*Petersburg|North\s+County\s+Traffic|South\s+County\s+Traffic|Old\s+Courthouse|Justice\s+Center|Criminal\s+Justice)\b/iu;

/** Parses the Sixth Judicial Circuit judges directory HTML into `DirectoryRow` entries. */
export function parseFl6CirJudgesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const cards = $('.uagb-loop-post').toArray();
  if (cards.length === 0) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const rawName = words($(card).find('h3.uagb-heading-text').first().text());
    const paragraphs = $(card)
      .find('p.uagb-heading-text')
      .toArray()
      .map((el) => words($(el).text()))
      .filter(Boolean);
    if (rawName === '' || paragraphs.length === 0) continue;

    const typeLine = paragraphs[0] ?? '';
    const isCircuit = /\bCircuit\s+Judge\b/iu.test(typeLine);
    const isCounty = /\bCounty\s+(?:Court\s+)?Judge\b/iu.test(typeLine);
    if (!isCircuit && !isCounty) continue;

    const normalizedRaw = rawName.replace(
      /^([^,]+),\s*(Jr\.?|Sr\.?|II|III|IV|V),\s*(.+)$/iu,
      '$3 $1 $2',
    );
    const holder = parseJudgeName(flipLastFirst(normalizedRaw));
    if (holder === null) {
      unread.push(`${rawName} | ${typeLine}`);
      continue;
    }

    let officeTitle: string;
    let unit: {
      readonly state: string;
      readonly name: string;
      readonly kind: 'county' | null;
      readonly county: null;
    };

    if (isCircuit) {
      officeTitle = 'Circuit Judge, Judicial Circuit 6';
      unit = { state: 'FL', name: 'Florida', kind: null, county: null };
    } else {
      // Find the Courthouse label's value in the card paragraphs.
      const chIdx = paragraphs.findIndex((p) => /^Courthouse:?$/iu.test(p));
      const chValue = chIdx >= 0 ? (paragraphs[chIdx + 1] ?? '') : paragraphs.join(' ');
      let countyName: string | null = null;
      if (PASCO_COURTHOUSE_RE.test(chValue)) countyName = 'Pasco County';
      else if (PINELLAS_COURTHOUSE_RE.test(chValue)) countyName = 'Pinellas County';
      if (countyName === null) {
        unread.push(`county | ${rawName} (${chValue})`);
        continue;
      }
      officeTitle = `County Court Judge, ${countyName}`;
      unit = { state: 'FL', name: countyName, kind: 'county', county: null };
    }

    const key = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const role = /\bChief\s+Judge\b/iu.test(typeLine)
      ? 'Chief Judge'
      : isCircuit
        ? 'Circuit Judge'
        : 'County Court Judge';

    rows.push(
      directoryRow({
        directory: FL_6CIR_JUDGES.key,
        unit,
        officeTitle,
        holder,
        role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Florida Sixth Judicial Circuit judges directory through the fetcher. */
export async function readFl6CirJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_6CIR_JUDGES.key;
  const file = await fetchBody(ctx, FL_6CIR_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const html = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseFl6CirJudgesHtml(html, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 45 || parsed.rows.length > 90) {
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
