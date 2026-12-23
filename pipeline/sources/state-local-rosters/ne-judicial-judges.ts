// Nebraska sitting retention-elected judges across all five statutory court tiers from the
// Nebraska Judicial Branch directories (`https://nebraskajudicial.gov/directories/...`):
// Supreme Court Justices, Court of Appeals Judges, District Court Judges (Districts 1-12),
// County Court Judges (Districts 1-12), and Separate Juvenile Court Judges (Douglas, Lancaster,
// and Sarpy Counties). Under Neb. Const. art. V, § 21, Nebraska judges stand for periodic
// nonpartisan retention elections.
//
// Reads only `.views-grouping-header`, `.views-field-title`, `.views-field-field-district`, and
// `.views-field-field-county` fields; courthouse addresses, P.O. boxes, phones, and faxes are
// never parsed or retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, isNonSittingJudicial, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ne-judicial-judges'] as const;

export type NeCourtTier = 'supreme' | 'appeals' | 'district' | 'county' | 'juvenile';

export type NeJudicialPage = {
  readonly tier: NeCourtTier;
  readonly url: string;
  readonly bodyName: string;
};

export const NE_JUDICIAL_PAGES: readonly NeJudicialPage[] = [
  {
    tier: 'supreme',
    url: 'https://nebraskajudicial.gov/directories/supreme-court-justices',
    bodyName: 'Nebraska Supreme Court',
  },
  {
    tier: 'appeals',
    url: 'https://nebraskajudicial.gov/directories/court-appeals-judges',
    bodyName: 'Nebraska Court of Appeals',
  },
  {
    tier: 'district',
    url: 'https://nebraskajudicial.gov/directories/district-court-judges',
    bodyName: 'Nebraska District Court',
  },
  {
    tier: 'county',
    url: 'https://nebraskajudicial.gov/directories/county-court-judges',
    bodyName: 'Nebraska County Court',
  },
  {
    tier: 'juvenile',
    url: 'https://nebraskajudicial.gov/directories/separate-juvenile-court-judges',
    bodyName: 'Nebraska Separate Juvenile Court',
  },
];

export const NE_JUDICIAL_JUDGES: DirectorySource = {
  key: 'ne-judicial-judges',
  state: 'NE',
  name: 'Nebraska Judicial Branch: Judges and Justices Directories',
  publisher: 'Nebraska Judicial Branch',
  url: 'https://nebraskajudicial.gov/directories',
  hosts: ['nebraskajudicial.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nebraska.gov/privacypol.html',
    sentence:
      'Official Nebraska Judicial Branch directories published for public access; only judge names, judicial districts, and court titles are extracted, with zero addresses or phones retained.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Official Nebraska Judicial Branch directories covering Supreme Court Justices, Court of Appeals Judges, District Court Judges (12 districts), County Court Judges (12 districts), and Separate Juvenile Court Judges (Douglas, Lancaster, Sarpy). Zero contact info retained.',
};

const MAX_BYTES = 1_500_000;
const MIN_EXPECTED_JUDGES = 120;
const DISTRICT_NUM_RE = /District\s*:?\s*(\d{1,2})\b/iu;
const JUVENILE_COUNTIES: ReadonlySet<string> = new Set(['douglas', 'lancaster', 'sarpy']);
const IsoDateSchema = z.iso.date();

function extractDistrictNumber(text: string): number | null {
  const m = DISTRICT_NUM_RE.exec(text);
  return m?.[1] !== undefined ? Number(m[1]) : null;
}

function resolveOfficeTitle(
  tier: NeCourtTier,
  rawTitle: string,
  districtNum: number | null,
  countyRaw: string,
): {
  readonly officeTitle: string;
  readonly seat: string | null;
  readonly role: string | null;
} | null {
  if (tier === 'supreme') {
    if (/\bChief\s+Justice\b/iu.test(rawTitle)) {
      return {
        officeTitle: 'Chief Justice of the Nebraska Supreme Court',
        seat: 'At-Large',
        role: 'Chief Justice',
      };
    }
    if (districtNum !== null && districtNum >= 1 && districtNum <= 6) {
      const d = String(districtNum);
      return {
        officeTitle: `Judge of the Nebraska Supreme Court, Supreme Court Judicial District ${d}`,
        seat: `Supreme Court Judicial District ${d}`,
        role: 'Justice',
      };
    }
    return null;
  }

  if (tier === 'appeals') {
    if (districtNum !== null && districtNum >= 1 && districtNum <= 6) {
      const d = String(districtNum);
      return {
        officeTitle: `Judge of the Nebraska Court of Appeals, Supreme Court Judicial District ${d}`,
        seat: `Supreme Court Judicial District ${d}`,
        role: /\bChief\s+Judge\b/iu.test(rawTitle) ? 'Chief Judge' : 'Judge',
      };
    }
    return null;
  }

  if (tier === 'district') {
    if (districtNum !== null && districtNum >= 1 && districtNum <= 12) {
      const d = String(districtNum);
      return {
        officeTitle: `Judge of the District Court, Judicial District No. ${d}`,
        seat: `Judicial District No. ${d}`,
        role: 'District Judge',
      };
    }
    return null;
  }

  if (tier === 'county') {
    if (districtNum !== null && districtNum >= 1 && districtNum <= 12) {
      const d = String(districtNum);
      return {
        officeTitle: `Judge of the County Court, County Judge District No. ${d}`,
        seat: `County Judge District No. ${d}`,
        role: 'County Judge',
      };
    }
    return null;
  }

  const cleanCounty = words(countyRaw).replace(/\s+County$/iu, '');
  const countyKey = cleanCounty.toLowerCase();
  if (JUVENILE_COUNTIES.has(countyKey)) {
    const proper = `${countyKey[0]?.toUpperCase() ?? ''}${countyKey.slice(1)} County`;
    return {
      officeTitle: `Judge of the Separate Juvenile Court of ${proper}`,
      seat: proper,
      role: 'Juvenile Judge',
    };
  }
  return null;
}

/** Parses one Nebraska Judicial Branch judge directory page into sitting judge `DirectoryRow`s. */
export function parseNeJudicialPageHtml(
  html: string,
  page: NeJudicialPage,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } {
  if (!IsoDateSchema.safeParse(source.readOn).success) return { rows: [], unread: [] };
  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  const processRow = (rowEl: Parameters<typeof $>[0], groupDistrict: number | null) => {
    const rawTitle = words($(rowEl).find('.views-field-title .field-content').first().text());
    if (rawTitle === '') return;

    const rowDistText = words(
      $(rowEl)
        .find('.views-field-field-district, .views-field-field-judicial-district')
        .first()
        .text(),
    );
    const rowCounty = words(
      $(rowEl).find('.views-field-field-county .field-content').first().text(),
    );
    const districtNum = extractDistrictNumber(rowDistText) ?? groupDistrict;

    if (isNonSittingJudicial(rawTitle)) {
      unread.push(`${page.bodyName} | ${rawTitle}`);
      return;
    }

    const mapped = resolveOfficeTitle(page.tier, rawTitle, districtNum, rowCounty);
    if (mapped === null) {
      unread.push(`${page.bodyName} | unmapped_seat | ${rawTitle}`);
      return;
    }

    const holder = parseJudicialHolder(rawTitle);
    if (holder === null) {
      unread.push(`${page.bodyName} | ${rawTitle}`);
      return;
    }

    const dedupeKey = `${mapped.officeTitle}|${holder.full}`.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    rows.push(
      directoryRow({
        directory: NE_JUDICIAL_JUDGES.key,
        unit: { state: 'NE', name: 'Nebraska', kind: null, county: null },
        officeTitle: mapped.officeTitle,
        bodyName: page.bodyName,
        seat: mapped.seat,
        holder,
        role: mapped.role,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: `${mapped.officeTitle} | ${holder.full}`,
        readOn: source.readOn,
      }),
    );
  };

  const groupings = $('.views-grouping').toArray();
  if (groupings.length > 0) {
    for (const grp of groupings) {
      const header = words($(grp).find('.views-grouping-header').first().text());
      const groupDist = extractDistrictNumber(header);
      $(grp)
        .find('.views-row')
        .each((_, rowEl) => {
          processRow(rowEl, groupDist);
        });
    }
  } else {
    $('.views-row').each((_, rowEl) => {
      processRow(rowEl, null);
    });
  }

  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`.toLowerCase(),
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`.toLowerCase(),
    ),
  );
  return { rows, unread };
}

/** Fetches and parses all 5 Nebraska Judicial Branch judge directories. */
export async function readNeJudicialJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = NE_JUDICIAL_JUDGES.key;
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  for (const page of NE_JUDICIAL_PAGES) {
    const file = await fetchBody(ctx, page.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'NE',
    });
    if (file.kind !== 'ok') {
      if (documents === 0 && file.kind === 'deferred') return readFailure(directory, file);
      if (file.kind === 'refused') refused.push(page.url);
      else failed.push(page.url);
      continue;
    }
    documents += 1;
    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseNeJudicialPageHtml(html, page, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed.rows.length === 0) failed.push(page.url);
    else rows.push(...parsed.rows);
    unread.push(...parsed.unread);
  }

  if (documents === 0) return { kind: 'fetch_error', directory, url: NE_JUDICIAL_JUDGES.url };
  const clean = cleanRows(rows);
  if (clean.rows.length < MIN_EXPECTED_JUDGES) {
    return { kind: 'format', directory, url: NE_JUDICIAL_JUDGES.url };
  }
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
