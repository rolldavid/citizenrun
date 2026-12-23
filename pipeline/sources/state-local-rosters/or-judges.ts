// Oregon statewide sitting judges (Supreme Court, Court of Appeals, Tax Court Regular Division,
// and all 27 Circuit Court judicial districts) from the Oregon Judicial Department's public
// SharePoint Judges list API (`www.courts.oregon.gov`).
//
// Requests only non-contact fields via `$select` (`Title`, `FirstName`, `Middle_x0020_Initial`,
// `Suffix`, `Category`, `Job_x0020_Title`, `Judicial_x0020_District`, `Position`,
// `Term_x0020_Expires`). Appointed Tax Court Magistrates are skipped.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  byteOrder,
  fetchBodyWithHeaders,
  isBlockedJudgeText,
  isoDatePrefix,
  parseJudgeName,
} from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['or-ojd-judges'] as const;

const SELECT_FIELDS = [
  'Title',
  'FirstName',
  'Middle_x0020_Initial',
  'Suffix',
  'Category',
  'Job_x0020_Title',
  'Judicial_x0020_District',
  'Position',
  'Term_x0020_Expires',
].join(',');

export const OR_JUDGES_API_URL = `https://www.courts.oregon.gov/courts/_api/web/lists/getbytitle('Judges')/items?$select=${SELECT_FIELDS}&$top=500`;
export const OR_JUDGES_PAGE_URL = 'https://www.courts.oregon.gov/courts/Pages/judges.aspx';

export const OR_JUDGES: DirectorySource = {
  key: 'or-ojd-judges',
  state: 'OR',
  name: 'Oregon Judicial Department Statewide Judges Directory',
  publisher: 'Oregon Judicial Department',
  url: OR_JUDGES_API_URL,
  hosts: ['www.courts.oregon.gov'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.courts.oregon.gov/Pages/privacy.aspx',
    sentence:
      'The Oregon Judicial Department Privacy page addresses website visitor privacy and Oregon Public Records Law without restricting reading or reuse of published judicial rosters.',
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'holder', 'role', 'seat', 'termEnd', 'selection'],
  notes:
    'Public SharePoint list backing the Oregon Judicial Department statewide Judges directory. Covers the Supreme Court, Court of Appeals, Tax Court Regular Division, and all 27 Circuit Court judicial districts; excludes appointed Tax Court Magistrates and never requests contact columns.',
};

const MAX_BYTES = 1_000_000;
const IsoDateSchema = z.iso.date();

const DISTRICT_ORDINALS: Readonly<Record<number, string>> = {
  1: 'First',
  2: 'Second',
  3: 'Third',
  4: 'Fourth',
  5: 'Fifth',
  6: 'Sixth',
  7: 'Seventh',
  8: 'Eighth',
  9: 'Ninth',
  10: 'Tenth',
  11: 'Eleventh',
  12: 'Twelfth',
  13: 'Thirteenth',
  14: 'Fourteenth',
  15: 'Fifteenth',
  16: 'Sixteenth',
  17: 'Seventeenth',
  18: 'Eighteenth',
  19: 'Nineteenth',
  20: 'Twentieth',
  21: 'Twenty-First',
  22: 'Twenty-Second',
  23: 'Twenty-Third',
  24: 'Twenty-Fourth',
  25: 'Twenty-Fifth',
  26: 'Twenty-Sixth',
  27: 'Twenty-Seventh',
};

const OrJudgeItemSchema = z.object({
  Title: z.string().nullable().optional(),
  FirstName: z.string().nullable().optional(),
  Middle_x0020_Initial: z.string().nullable().optional(),
  Suffix: z.string().nullable().optional(),
  Category: z.string().nullable().optional(),
  Job_x0020_Title: z.string().nullable().optional(),
  Judicial_x0020_District: z.union([z.string(), z.number()]).nullable().optional(),
  Position: z.union([z.string(), z.number()]).nullable().optional(),
  Term_x0020_Expires: z.string().nullable().optional(),
});

const OrJudgesResponseSchema = z.object({
  value: z.array(OrJudgeItemSchema).min(1),
});

function canonicalOrTitle(
  category: string,
  jobTitle: string,
  districtRaw: string | number | null | undefined,
): string | null {
  if (category === 'Supreme') return 'Justice of the Oregon Supreme Court';
  if (category === 'COA') return 'Judge of the Oregon Court of Appeals';
  if (category === 'Tax') {
    if (/\bmagistrate\b/iu.test(jobTitle)) return null;
    return 'Judge of the Oregon Tax Court';
  }
  if (category === 'Circuit Court') {
    const num = Number(String(districtRaw ?? '').trim());
    const ordinal = Number.isInteger(num) ? DISTRICT_ORDINALS[num] : undefined;
    if (!ordinal) return null;
    return `Judge of the Circuit Court, ${ordinal} Judicial District`;
  }
  return null;
}

function buildName(item: z.infer<typeof OrJudgeItemSchema>): string {
  const first = words(item.FirstName ?? '');
  const midRaw = words(item.Middle_x0020_Initial ?? '').replace(/\.+$/u, '');
  const mid = midRaw.length === 1 ? `${midRaw}.` : midRaw;
  const last = words(item.Title ?? '');
  const suffix = words(item.Suffix ?? '');
  const base = [first, mid, last].filter(Boolean).join(' ');
  return suffix ? `${base}, ${suffix}` : base;
}

/** Parses the Oregon Judicial Department SharePoint JSON payload into `DirectoryRow` records. */
export function parseOrJudgesJson(
  jsonText: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(jsonText);
  } catch {
    return null;
  }
  const checked = OrJudgesResponseSchema.safeParse(parsedJson);
  if (!checked.success) return null;

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const item of checked.data.value) {
    const category = words(item.Category ?? '');
    const jobTitle = words(item.Job_x0020_Title ?? '');
    if (category === 'Tax' && /\bmagistrate\b/iu.test(jobTitle)) continue;

    const officeTitle = canonicalOrTitle(category, jobTitle, item.Judicial_x0020_District);
    if (officeTitle === null) {
      unread.push(`${category} | ${jobTitle}`);
      continue;
    }

    const rawName = buildName(item);
    if (isBlockedJudgeText(rawName)) continue;
    const holder = parseJudgeName(rawName);
    if (holder === null) {
      unread.push(`${officeTitle} | ${rawName}`);
      continue;
    }

    const dedupeKey = `${officeTitle}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const position =
      item.Position !== null && item.Position !== undefined && words(String(item.Position)) !== ''
        ? `Position ${words(String(item.Position))}`
        : null;
    const termEnd = isoDatePrefix(item.Term_x0020_Expires);

    const quoteParts = [officeTitle, holder.full];
    if (jobTitle) quoteParts.push(jobTitle);
    if (position) quoteParts.push(position);
    if (termEnd) quoteParts.push(`Term expires ${termEnd}`);

    rows.push(
      directoryRow({
        directory: OR_JUDGES.key,
        unit: { state: 'OR', name: 'Oregon', kind: null, county: null },
        officeTitle,
        seat: position,
        holder,
        role: jobTitle || null,
        termEnd,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  return { rows, unread };
}

/** Reads the Oregon Judicial Department statewide Judges API through the fetcher. */
export async function readOrJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = OR_JUDGES.key;
  const file = await fetchBodyWithHeaders(ctx, OR_JUDGES_API_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'OR',
    headers: { Accept: 'application/json;odata=nometadata' },
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  const jsonText = new TextDecoder('utf-8').decode(file.bytes);
  const parsed = parseOrJudgesJson(jsonText, {
    sourceUrl: OR_JUDGES_PAGE_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < 150) {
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
