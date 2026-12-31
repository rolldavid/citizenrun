// Florida District Courts of Appeal sitting judges (`fl-dca-judges`), reading the six official
// District Court of Appeal pages (`https://1dca.flcourts.gov/Judges` through `6dca.flcourts.gov/Judges`).
//
// Each page is a Next.js shell whose judge list lives inside `<script id="__NEXT_DATA__">`.
// Extracts ONLY direct judge links matching `/Judges/Judge-<name>` or `/Judges/Chief-Judge-<name>`,
// strictly excluding any subtree or path under `former-judges`, `previous-judges`, `senior-judges`,
// `all-judges`, or `judges-page-section`. Drops all contact fields in memory.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, parseJudgeName } from './judicial-helpers-batch2.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['fl-dca-judges'] as const;

export const FL_DCA_DISTRICTS = [
  { district: 1, ordinal: 'First', url: 'https://1dca.flcourts.gov/Judges', seats: 13 },
  { district: 2, ordinal: 'Second', url: 'https://2dca.flcourts.gov/Judges', seats: 15 },
  { district: 3, ordinal: 'Third', url: 'https://3dca.flcourts.gov/Judges', seats: 10 },
  { district: 4, ordinal: 'Fourth', url: 'https://4dca.flcourts.gov/Judges', seats: 12 },
  { district: 5, ordinal: 'Fifth', url: 'https://5dca.flcourts.gov/Judges', seats: 12 },
  { district: 6, ordinal: 'Sixth', url: 'https://6dca.flcourts.gov/Judges', seats: 11 },
] as const;

export const FL_DCA_JUDGES: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'FL',
  name: 'Florida District Courts of Appeal Sitting Judges (Districts 1-6)',
  publisher: 'Florida District Courts of Appeal',
  url: FL_DCA_DISTRICTS[0].url,
  hosts: [
    '1dca.flcourts.gov',
    '2dca.flcourts.gov',
    '3dca.flcourts.gov',
    '4dca.flcourts.gov',
    '5dca.flcourts.gov',
    '6dca.flcourts.gov',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: ['officeTitle', 'holder', 'role', 'selection'],
  notes:
    'Reads sitting judges across all six Florida District Courts of Appeal from __NEXT_DATA__ JSON on 1dca..6dca.flcourts.gov/Judges. Strictly excludes former-judges, previous-judges, senior-judges, all-judges, and judges-page-section subtrees.',
};

const MAX_BYTES = 2_500_000;
const IsoDateSchema = z.iso.date();

const EXCLUDED_SUBTREE_RE =
  /\b(?:former[-_ ]?judges?|previous[-_ ]?judges?|senior[-_ ]?judges?|all[-_ ]?judges?|judges[-_ ]?page[-_ ]?section|retired|deceased)\b/iu;

const DIRECT_JUDGE_HREF_RE =
  /^(?:https?:\/\/[1-6]dca\.flcourts\.gov)?\/Judges\/(Chief-Judge|Judge)-([A-Za-z0-9._'-]+)\/?$/i;

function slugToDisplayName(slug: string): string {
  return words(
    slug
      .replace(/-/gu, ' ')
      .replace(/\b([a-z])([a-z']*)/gu, (_, a: string, b: string) => `${a.toUpperCase()}${b}`),
  );
}

type ExtractedDcaJudge = {
  readonly name: string;
  readonly isChief: boolean;
  readonly href: string;
};

/**
 * Walks a Next.js `__NEXT_DATA__` object for direct `/Judges/Judge-*` and `/Judges/Chief-Judge-*`
 * links, refusing any object/array branch whose path, key, title, or URL references former,
 * previous, senior, all-judges, or `judges-page-section`.
 */
export function extractFlDcaJudgesFromNextData(nextData: unknown): readonly ExtractedDcaJudge[] {
  const out: ExtractedDcaJudge[] = [];
  const seen = new Set<string>();

  const walk = (node: unknown, blocked: boolean): void => {
    if (blocked || node === null || node === undefined) return;
    if (typeof node === 'string') {
      const m = DIRECT_JUDGE_HREF_RE.exec(node.trim());
      if (m !== null && !EXCLUDED_SUBTREE_RE.test(node)) {
        const isChief = (m[1] ?? '').toLowerCase() === 'chief-judge';
        const slug = m[2] ?? '';
        const name = slugToDisplayName(slug);
        const key = name.toLowerCase();
        if (name !== '' && !seen.has(key)) {
          seen.add(key);
          out.push({ name, isChief, href: node.trim() });
        }
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) walk(item, false);
      return;
    }
    if (typeof node === 'object') {
      const rec = node as Record<string, unknown>;
      // Check if this object itself marks an excluded section (former/previous/senior/all-judges).
      for (const checkKey of [
        'url',
        'href',
        'path',
        'slug',
        'id',
        'name',
        'title',
        'label',
        'text',
      ]) {
        const val = rec[checkKey];
        if (typeof val === 'string' && EXCLUDED_SUBTREE_RE.test(val)) {
          return;
        }
      }

      // Check if this node is a link object with a direct `/Judges/(Chief-)?Judge-*` URL.
      const candidateHref =
        typeof rec['url'] === 'string'
          ? rec['url']
          : typeof rec['href'] === 'string'
            ? rec['href']
            : typeof rec['path'] === 'string'
              ? rec['path']
              : null;
      if (candidateHref !== null) {
        const m = DIRECT_JUDGE_HREF_RE.exec(candidateHref.trim());
        if (m !== null) {
          const isChief = (m[1] ?? '').toLowerCase() === 'chief-judge';
          const label =
            typeof rec['name'] === 'string' && rec['name'].trim() !== ''
              ? words(rec['name'])
              : typeof rec['title'] === 'string' && rec['title'].trim() !== ''
                ? words(rec['title'])
                : typeof rec['text'] === 'string' && rec['text'].trim() !== ''
                  ? words(rec['text'])
                  : slugToDisplayName(m[2] ?? '');
          // Reject entries carrying historical service ranges such as `(2018-2026)` or `Former`.
          if (label !== '' && !/\b20\d{2}\s*[-–—]\s*20\d{2}\b/u.test(label)) {
            const key = label.toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              out.push({ name: label, isChief, href: candidateHref.trim() });
            }
          }
          return;
        }
      }

      for (const [k, v] of Object.entries(rec)) {
        if (EXCLUDED_SUBTREE_RE.test(k)) continue;
        walk(v, false);
      }
    }
  };

  walk(nextData, false);
  return out;
}

/** Parses one Florida DCA `/Judges` HTML document into `DirectoryRow` records. */
export function parseFlDcaJudgesHtml(
  html: string,
  source: {
    readonly district: 1 | 2 | 3 | 4 | 5 | 6;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const spec = FL_DCA_DISTRICTS.find((d) => d.district === source.district);
  if (spec === undefined) return null;

  const $ = load(html);
  const nextScript = $('script#__NEXT_DATA__').first().text().trim();
  if (nextScript === '') return null;

  let nextData: unknown;
  try {
    nextData = JSON.parse(nextScript);
  } catch {
    return null;
  }

  const extracted = extractFlDcaJudgesFromNextData(nextData);
  if (extracted.length === 0) return null;

  const officeTitle = `Judge of the District Court of Appeal, ${spec.ordinal} District`;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const item of extracted) {
    const holder = parseJudgeName(item.name);
    if (holder === null) {
      unread.push(item.name);
      continue;
    }
    const key = holder.full.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(
      directoryRow({
        directory: FL_DCA_JUDGES.key,
        unit: { state: 'FL', name: 'Florida', kind: null, county: null },
        officeTitle,
        holder,
        role: item.isChief ? 'Chief Judge' : 'Judge',
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${officeTitle} | ${item.isChief ? 'Chief Judge' : 'Judge'} ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0 || rows.length > spec.seats) return null;
  rows.sort((a, b) => byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''));
  return { rows, unread };
}

/** Reads all six Florida District Courts of Appeal `/Judges` pages through the fetcher. */
export async function readFlDcaJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = FL_DCA_JUDGES.key;
  const allRows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const spec of FL_DCA_DISTRICTS) {
    const file = await fetchBody(ctx, spec.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'FL',
    });
    if (file.kind !== 'ok') {
      const outcome = readFailure(directory, file);
      if (outcome.kind === 'refused') refused.push(spec.url);
      else failed.push(spec.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseFlDcaJudgesHtml(html, {
      district: spec.district,
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(spec.url);
      continue;
    }
    allRows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: FL_DCA_JUDGES.url, status: null };
    }
    return { kind: 'fetch_error', directory, url: FL_DCA_JUDGES.url };
  }
  if (allRows.length === 0) {
    return { kind: 'format', directory, url: FL_DCA_JUDGES.url };
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unread.length),
    refused,
    failed,
    unreadLines: unread,
  };
}
