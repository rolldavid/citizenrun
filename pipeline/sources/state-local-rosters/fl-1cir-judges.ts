// Florida First Judicial Circuit (Escambia, Okaloosa, Santa Rosa, and Walton Counties) sitting
// elected Circuit Court Judges and County Court Judges from the official First Judicial Circuit
// static directory JSON (`www.firstjudicialcircuit.org/page-data/legal-professionals/judges/page-data.json`).
//
// Reads ONLY each judge's slug and name from the judges index JSON and `judge_type`, `county_upper`,
// and `divisions` from each judge's detail JSON. Excludes magistrates, hearing officers, assistants,
// phones, faxes, and office addresses.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isBlockedJudgeText, parseJudgeName } from './judicial-helpers-batch2.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-1cir-judges'] as const;

export const FL_1CIR_INDEX_URL =
  'https://www.firstjudicialcircuit.org/page-data/legal-professionals/judges/page-data.json';
const FL_1CIR_ORIGIN = 'https://www.firstjudicialcircuit.org';

export const FL_1CIR_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'First Judicial Circuit of Florida Judicial Directory',
  publisher: 'First Judicial Circuit of Florida',
  url: FL_1CIR_INDEX_URL,
  hosts: ['www.firstjudicialcircuit.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official First Judicial Circuit static JSON judicial directory covering sitting elected Circuit Judges (Judicial Circuit 1) and County Court Judges in Escambia, Okaloosa, Santa Rosa, and Walton Counties. Skips magistrates, hearing officers, judicial assistants, and all contact fields.',
};

const MAX_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const VALID_COUNTIES: Readonly<Record<string, string>> = Object.freeze({
  'escambia county': 'Escambia County',
  'okaloosa county': 'Okaloosa County',
  'santa rosa county': 'Santa Rosa County',
  'walton county': 'Walton County',
});

const JudgeIndexSchema = z.object({
  result: z.object({
    data: z.object({
      judges: z.object({
        group: z.array(
          z.object({
            fieldValue: z.string(),
            nodes: z.array(
              z.object({
                title: z.string(),
                county_upper: z.string().optional().nullable(),
                slug: z.object({ current: z.string() }),
              }),
            ),
          }),
        ),
      }),
    }),
  }),
});

const JudgeDetailSchema = z.object({
  result: z.object({
    data: z.object({
      judge: z
        .object({
          title: z.string().optional().nullable(),
          judge_type: z.string().optional().nullable(),
          county_upper: z.string().optional().nullable(),
          divisions: z.string().optional().nullable(),
        })
        .optional()
        .nullable(),
    }),
  }),
});

export type Fl1CirIndexEntry = {
  readonly slug: string;
  readonly rawTitle: string;
  readonly county: string;
  readonly detailUrl: string;
};

/** Parses the First Judicial Circuit Gatsby index JSON into unique judge entries. */
export function parseFl1CirIndexJson(jsonText: string): readonly Fl1CirIndexEntry[] | null {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const parsed = JudgeIndexSchema.safeParse(raw);
  if (!parsed.success) return null;

  const entries: Fl1CirIndexEntry[] = [];
  const seen = new Set<string>();
  for (const grp of parsed.data.result.data.judges.group) {
    const groupCounty = VALID_COUNTIES[words(grp.fieldValue).toLowerCase()];
    for (const node of grp.nodes) {
      const slug = words(node.slug.current);
      if (!/^[a-z0-9-]+$/u.test(slug) || seen.has(slug)) continue;
      const county = VALID_COUNTIES[words(node.county_upper ?? '').toLowerCase()] ?? groupCounty;
      if (!county) continue;
      seen.add(slug);
      entries.push({
        slug,
        rawTitle: words(node.title),
        county,
        detailUrl: `${FL_1CIR_ORIGIN}/page-data/legal-professionals/judges/${slug}/page-data.json`,
      });
    }
  }
  entries.sort((a, b) => byteOrder(a.slug, b.slug));
  return entries.length === 0 ? null : entries;
}

/** Parses one First Judicial Circuit judge detail JSON into a `DirectoryRow` (or null if non-sitting). */
export function parseFl1CirDetailJson(
  jsonText: string,
  entry: Fl1CirIndexEntry,
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRow | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const parsed = JudgeDetailSchema.safeParse(raw);
  if (!parsed.success) return null;
  const judge = parsed.data.result.data.judge;
  if (!judge) return null;

  const judgeType = words(judge.judge_type ?? '').toLowerCase();
  if (judgeType !== 'circuit' && judgeType !== 'county') return null;

  const titleStr = words(judge.title ?? entry.rawTitle);
  if (titleStr === '' || isBlockedJudgeText(titleStr)) return null;

  let role: string | null = null;
  let namePart = titleStr;
  const roleMatch = /,\s*((?:Chief|Administrative)\s+Judge)$/iu.exec(titleStr);
  if (roleMatch?.[1]) {
    role = words(roleMatch[1]);
    namePart = titleStr.slice(0, roleMatch.index).trim();
  }

  const holder = parseJudgeName(namePart);
  if (holder === null) return null;

  const county = VALID_COUNTIES[words(judge.county_upper ?? '').toLowerCase()] ?? entry.county;
  const isCircuit = judgeType === 'circuit';
  const officeTitle = isCircuit
    ? 'Circuit Judge, Judicial Circuit 1'
    : `County Court Judge, ${county}`;
  const bodyName = isCircuit ? 'First Judicial Circuit Court of Florida' : `${county} Court`;
  const unit = isCircuit
    ? { state: 'FL' as const, name: 'Florida', kind: null, county: null }
    : { state: 'FL' as const, name: county, kind: 'county' as const, county: null };

  const divRaw = words(judge.divisions ?? '');
  const seatMatch = /^([A-Z0-9-]{1,10})\b/u.exec(divRaw);
  const seat = seatMatch?.[1] ? `Division ${seatMatch[1]}` : null;

  return directoryRow({
    directory: FL_1CIR_JUDGES.key,
    unit,
    officeTitle,
    bodyName,
    seat,
    holder,
    role,
    selection: 'elected',
    sourceUrl: `${FL_1CIR_ORIGIN}/legal-professionals/judges/${entry.slug}/`,
    quote: `${officeTitle}${seat ? ` (${seat})` : ''}: ${holder.full}${role ? `, ${role}` : ''}`,
    readOn: source.readOn,
  });
}

/** Fetches the First Judicial Circuit judges index and detail JSON files. */
export async function readFl1CirJudges(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? FL_1CIR_INDEX_URL;
  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'FL',
  });
  if (indexBody.kind !== 'ok') {
    return readFailure(FL_1CIR_JUDGES.key, indexBody);
  }

  const entries = parseFl1CirIndexJson(new TextDecoder().decode(indexBody.bytes));
  if (entries === null) {
    return { kind: 'format', directory: FL_1CIR_JUDGES.key, url: indexUrl };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const seen = new Set<string>();
  let documents = 1;

  for (const entry of entries) {
    const body = await fetchBody(ctx, entry.detailUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'FL',
    });
    if (body.kind !== 'ok') {
      if (body.kind === 'refused') refused.push(entry.detailUrl);
      else failed.push(entry.detailUrl);
      continue;
    }
    documents += 1;
    const row = parseFl1CirDetailJson(new TextDecoder().decode(body.bytes), entry, {
      sourceUrl: body.finalUrl,
      readOn: ctx.today,
    });
    if (row === null) {
      unread.push(`${entry.county} | ${entry.rawTitle}`);
      continue;
    }
    const key = `${row.officeTitle ?? ''}|${row.holder?.full.toLowerCase() ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(row);
  }

  if (rows.length === 0) {
    return { kind: 'format', directory: FL_1CIR_JUDGES.key, url: indexUrl };
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  const cleaned = cleanRows(rows);
  const unreadLines = withoutContact(unread);
  return {
    kind: 'ok',
    directory: FL_1CIR_JUDGES.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
