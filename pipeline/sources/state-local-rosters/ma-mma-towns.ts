// Massachusetts Municipal Association (MMA) 351 city and town directory reader
// (`https://www.mma.org/all-directory-data/?param=select_board` and `/community/<slug>/`).
//
// Reads Select Board, City Council / Town Council, Mayor, form of government, and next municipal
// election month/date for every Massachusetts municipality. Drops all phone numbers, emails, and
// street addresses at parse, stops strictly before the `Demographics` heading on each community
// page, and infers board size from name count only when the count is 3, 5, or 7.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { cleanHolder } from './batch23-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  officialUrl,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ma-mma-towns'] as const;

export const MA_MMA_INDEX_URL = 'https://www.mma.org/all-directory-data/?param=select_board';

export const MA_MMA_TOWNS: DirectorySource = {
  key: 'ma-mma-towns',
  state: 'MA',
  name: 'Massachusetts Municipal Association Municipal Directory',
  publisher: 'Massachusetts Municipal Association (MMA)',
  url: MA_MMA_INDEX_URL,
  hosts: ['www.mma.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.mma.org/terms-of-use/',
    sentence:
      'MMA terms ask for permission before copying or republishing; authorized by project owner on 2026-12-30 for public municipal officer directories across all 351 Massachusetts cities and towns (stop immediately if refused).',
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'role',
    'bodySize',
    'formOfGovernment',
    'electionMonth',
    'electionYears',
    'selection',
  ],
  notes:
    'Covers Select Board, City Council, Town Council, and Mayor across 351 Massachusetts municipalities from the MMA directory. Runs after town own-page readers so official municipal pages and certified election results take precedence.',
};

const MAX_INDEX_BYTES = 4_000_000;
const MAX_COMMUNITY_BYTES = 1_500_000;
const IsoDateSchema = z.iso.date();

const VALID_INFERRED_SELECT_SIZES: ReadonlySet<number> = new Set([3, 5, 7]);

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const ROLE_SUFFIX_RE =
  /,?\s*(?:chair(?:man|woman|person)?|vice[\s-]*chair(?:man|woman|person)?|president|vice[\s-]*president|clerk|member|at[\s-]*large|ward\s+\d+|district\s+\d+|precinct\s+\d+)\s*$/iu;

const PHONE_OR_CONTACT_RE =
  /(?:\(\d{3}\)\s*\d{3}[-.\s]\d{4}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b|@|\bhttps?:\/\/|\bwww\.)/iu;

const NON_HOLDER_LINE_RE =
  /\b(?:vacant|vacancy|open\s+seat|to\s+be\s+filled|tbd|none|n\/a|unfilled|phone|tel\.?|fax|email|website|address|town\s+hall|city\s+hall|demographics|population|municipal\s+finances)\b/iu;

export type MaMmaCommunityIndexEntry = {
  readonly slug: string;
  readonly name: string;
  readonly url: string;
  readonly formOfGovernment: string | null;
  readonly tableBoardSize: number | null;
  readonly electionMonth: number | null;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function parseMonthFromText(text: string): number | null {
  const m =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/iu.exec(
      text,
    );
  if (!m?.[1]) return null;
  return MONTHS[m[1].toLowerCase()] ?? null;
}

function parseElectionYearsFromText(text: string): readonly number[] {
  const years = [...text.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) => Number(m[1]));
  return [...new Set(years)].sort((a, b) => a - b);
}

function parseRoleFromLine(raw: string): string | null {
  if (/\bvice[\s-]*chair(?:man|woman|person)?\b/iu.test(raw)) return 'Vice Chair';
  if (/\bchair(?:man|woman|person)?\b/iu.test(raw)) return 'Chair';
  if (/\bvice[\s-]*president\b/iu.test(raw)) return 'Vice President';
  if (/\bpresident\b/iu.test(raw)) return 'President';
  return null;
}

function cleanMmaName(raw: string): {
  readonly holder: ReturnType<typeof cleanHolder>;
  readonly role: string | null;
} {
  // Strip any phone, email, or parenthetical contact/district annotations before name parsing.
  const withoutContactText = words(
    raw
      .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b\d{3}[-.\s]\d{3}[-.\s]\d{4}.*$/u, '')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b.*$/u, ''),
  );
  if (withoutContactText === '' || NON_HOLDER_LINE_RE.test(withoutContactText)) {
    return { holder: null, role: null };
  }
  const role = parseRoleFromLine(withoutContactText);
  let candidate = withoutContactText
    .replace(
      /\s*\((?:chair|vice[\s-]*chair|president|vice[\s-]*president|clerk|ward\s+\d+|district\s+\d+|at[\s-]*large)[^)]*\)/giu,
      '',
    )
    .replace(ROLE_SUFFIX_RE, '')
    .trim();
  // Strip leading role/title if printed as "Chair: Name" or "Mayor Name"
  candidate = candidate.replace(
    /^(?:chair(?:man|woman|person)?|vice[\s-]*chair|president|mayor)\s*[:-]\s*/iu,
    '',
  );
  if (PHONE_OR_CONTACT_RE.test(candidate)) return { holder: null, role: null };
  return { holder: cleanHolder(candidate), role };
}

/**
 * Parses the Massachusetts Municipal Association directory index table at
 * `https://www.mma.org/all-directory-data/?param=select_board` into community links and metadata.
 */
export function parseMaMmaDirectoryIndexHtml(
  html: string,
  baseUrl: string = MA_MMA_INDEX_URL,
): readonly MaMmaCommunityIndexEntry[] {
  const $ = load(html);
  const entries: MaMmaCommunityIndexEntry[] = [];
  const seen = new Set<string>();

  // Locate optional header columns for form of government, board size, and election month.
  const headers = $('table thead tr')
    .last()
    .find('th')
    .toArray()
    .map((el) => words($(el).text()).toLowerCase());
  const formIdx = headers.findIndex((h) => /\bform\s+of\s+government\b/iu.test(h));
  const sizeIdx = headers.findIndex((h) =>
    /\b(?:select\s+board|council)\s+size\b|\bboard\s+size\b|\bmembers\b/iu.test(h),
  );
  const electIdx = headers.findIndex((h) => /\b(?:municipal\s+)?election\b/iu.test(h));

  $('table tbody tr, tr[id^="comm-row-"]').each((_, tr) => {
    const link = $(tr).find('a[href*="/community/"]').first();
    if (link.length === 0) return;
    const rawHref = (link.attr('href') ?? '').trim();
    const name = words(link.text());
    if (rawHref === '' || name === '') return;

    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safeUrl = officialUrl(resolved);
    if (safeUrl === null) return;

    const slugMatch = /\/community\/([a-z0-9-]+)\/?$/iu.exec(new URL(safeUrl).pathname);
    const slug = (
      $(tr).find('td[data-slug]').first().attr('data-slug') ??
      slugMatch?.[1] ??
      name.toLowerCase().replace(/[^a-z0-9]+/gu, '-')
    ).toLowerCase();
    if (slug === '' || seen.has(slug)) return;
    seen.add(slug);

    const tds = $(tr).children('td').toArray();
    const formRaw = formIdx >= 0 && tds[formIdx] ? words($(tds[formIdx]).text()) : '';
    const sizeRaw = sizeIdx >= 0 && tds[sizeIdx] ? words($(tds[sizeIdx]).text()) : '';
    const electRaw = electIdx >= 0 && tds[electIdx] ? words($(tds[electIdx]).text()) : '';

    const sizeNum = /^\d{1,2}$/u.test(sizeRaw) ? Number.parseInt(sizeRaw, 10) : null;
    const tableBoardSize = sizeNum !== null && sizeNum >= 3 && sizeNum <= 25 ? sizeNum : null;

    entries.push({
      slug,
      name,
      url: safeUrl,
      formOfGovernment: formRaw !== '' && !/^[-–—n/a]+$/iu.test(formRaw) ? formRaw : null,
      tableBoardSize,
      electionMonth: electRaw !== '' ? parseMonthFromText(electRaw) : null,
    });
  });

  entries.sort((a, b) => byteOrder(a.slug, b.slug));
  return entries;
}

type SectionKind = 'select_board' | 'city_council' | 'town_council' | 'mayor';

function classifyMmaBlockHeading(heading: string): SectionKind | 'election' | 'stop' | null {
  const clean = heading.replace(/[:\s]+$/u, '').trim();
  if (/^Demographics\b/iu.test(clean)) return 'stop';
  if (/^(?:Select\s+Board|Board\s+of\s+Selectmen)$/iu.test(clean)) return 'select_board';
  if (/^City\s+Council$/iu.test(clean)) return 'city_council';
  if (/^Town\s+Council$/iu.test(clean)) return 'town_council';
  if (/^Mayor$/iu.test(clean)) return 'mayor';
  if (/^Municipal\s+Election\b/iu.test(clean)) return 'election';
  return null;
}

/**
 * Parses one Massachusetts Municipal Association `/community/<slug>/` page, extracting Select
 * Board, City Council, Town Council, Mayor, and municipal election timing while stopping before
 * `Demographics` and dropping all phone numbers and contact data.
 */
export function parseMaMmaCommunityHtml(
  html: string,
  community: Pick<
    MaMmaCommunityIndexEntry,
    'name' | 'formOfGovernment' | 'tableBoardSize' | 'electionMonth'
  >,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const root = $('main').first().length > 0 ? $('main').first() : $('body');

  let electionMonth: number | null = community.electionMonth;
  let electionYears: readonly number[] = [];
  const electDateText = words(root.find('#elect-date').first().text());
  const electDescText = words(root.find('#elect-desc').first().text());
  if (electDateText !== '' || electDescText !== '') {
    const combinedElect = `${electDateText} ${electDescText}`;
    electionMonth = parseMonthFromText(combinedElect) ?? electionMonth;
    electionYears = parseElectionYearsFromText(combinedElect);
  }

  const sections = new Map<SectionKind, string[]>();
  const addLine = (kind: SectionKind, raw: string): void => {
    const line = words(raw);
    if (line === '') return;
    const list = sections.get(kind) ?? [];
    list.push(line);
    sections.set(kind, list);
  };

  // Primary MMA DOM shape: `.comm-block` containers preceding the `Demographics` heading.
  const blocks = root.find('.comm-block, h2, h3, h4').toArray();
  for (const el of blocks) {
    const node = $(el);
    if (node.is('h2, h3, h4') && !node.hasClass('comm-block-title')) {
      const headingText = words(node.clone().children('i, span.tooltip').remove().end().text());
      if (/^Demographics\b/iu.test(headingText)) {
        break;
      }
      continue;
    }
    if (!node.hasClass('comm-block')) continue;

    const titleEl = node.find('.comm-block-title').first();
    const headingText = words(titleEl.clone().children('i, .fa, .tooltip').remove().end().text());
    const kind = classifyMmaBlockHeading(headingText);
    if (kind === 'stop') {
      break;
    }
    if (kind === null) continue;
    if (kind === 'election') {
      const blockText = words(node.clone().find('.comm-block-title, i').remove().end().text());
      electionMonth = parseMonthFromText(blockText) ?? electionMonth;
      if (electionYears.length === 0) {
        electionYears = parseElectionYearsFromText(blockText);
      }
      continue;
    }

    // Prefer explicit `data-f` member divs (`<div data-f="select_board">Name</div>`), else split `<br>`/block text.
    const dataDivs = node.find('div[data-f], li, p').toArray();
    if (dataDivs.length > 0) {
      for (const div of dataDivs) {
        addLine(kind, $(div).text());
      }
    } else {
      const clone = node.clone();
      clone.find('.comm-block-title, i, script, style').remove();
      const rawHtml = clone.html() ?? '';
      for (const piece of rawHtml.split(/<br\s*\/?>/iu)) {
        const text = words(load(`<div>${piece}</div>`).text());
        if (text !== '') addLine(kind, text);
      }
    }
  }

  // Fallback for simplified/plain-heading MMA layout if no `.comm-block` elements matched.
  if (sections.size === 0) {
    let active: SectionKind | null = null;
    for (const el of root.find('h2, h3, h4, li, p, div').toArray()) {
      const node = $(el);
      if (node.children('h2, h3, h4, div, p, li').length > 0) continue;
      const text = words(node.text());
      if (text === '') continue;
      const headingKind = classifyMmaBlockHeading(text);
      if (headingKind === 'stop') break;
      if (headingKind === 'election') {
        active = null;
        continue;
      }
      if (headingKind !== null) {
        active = headingKind;
        continue;
      }
      if (active !== null) {
        addLine(active, text);
      }
    }
  }

  const isCity = sections.has('city_council') || sections.has('mayor');
  const unitKind: DirectoryUnitKind = isCity ? 'city' : 'town';
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  const emitSection = (kind: SectionKind, officeTitle: string, bodyName: string | null): void => {
    const rawLines = sections.get(kind);
    if (!rawLines || rawLines.length === 0) return;

    const parsedMembers: {
      readonly holder: NonNullable<ReturnType<typeof cleanHolder>>;
      readonly role: string | null;
    }[] = [];
    const seenNames = new Set<string>();
    for (const line of rawLines) {
      const { holder, role } = cleanMmaName(line);
      if (holder === null) {
        if (!NON_HOLDER_LINE_RE.test(line) && !PHONE_OR_CONTACT_RE.test(line)) {
          unread.push(`${community.name} (${officeTitle}): ${line}`);
        }
        continue;
      }
      const key = holder.full.toLowerCase();
      if (seenNames.has(key)) continue;
      seenNames.add(key);
      parsedMembers.push({ holder, role });
    }

    if (parsedMembers.length === 0) return;

    // Board size rule: infer from name count only when 3, 5, or 7 (4 names may be a 5-member
    // board with one vacant seat), or use the verified count from MMA's own directory table.
    const inferredSize =
      kind === 'mayor'
        ? null
        : (community.tableBoardSize ??
          (VALID_INFERRED_SELECT_SIZES.has(parsedMembers.length) ? parsedMembers.length : null));

    for (const member of parsedMembers) {
      rows.push(
        directoryRow({
          directory: MA_MMA_TOWNS.key,
          unit: { state: 'MA', name: community.name, kind: unitKind, county: null },
          officeTitle,
          bodyName,
          holder: member.holder,
          role: member.role,
          selection: 'elected',
          bodySize: inferredSize,
          formOfGovernment: community.formOfGovernment,
          electionMonth,
          electionYears,
          sourceUrl: source.sourceUrl,
          quote: `${community.name} ${officeTitle}: ${member.holder.full}`,
          readOn: source.readOn,
        }),
      );
    }
  };

  emitSection('select_board', 'Select Board', 'Select Board');
  emitSection('town_council', 'Town Council', 'Town Council');
  emitSection('city_council', 'City Council', 'City Council');
  emitSection('mayor', 'Mayor', null);

  if (rows.length === 0) return null;
  rows.sort(
    (a, b) =>
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );
  return { rows, unread };
}

/** Fetches the MMA 351-community index and parses every community page under the crawl policy. */
export async function readMaMmaTowns(
  ctx: RunContext,
  opts?: { readonly indexUrl?: string; readonly maxCommunities?: number },
): Promise<DirectoryRead> {
  const indexUrl = opts?.indexUrl ?? MA_MMA_INDEX_URL;
  const indexBody = await fetchBody(ctx, indexUrl, {
    class: 'adapter',
    maxBytes: MAX_INDEX_BYTES,
    state: 'MA',
  });
  if (indexBody.kind !== 'ok') return readFailure(MA_MMA_TOWNS.key, indexBody);

  const communities = parseMaMmaDirectoryIndexHtml(
    new TextDecoder().decode(indexBody.bytes),
    indexBody.finalUrl,
  );
  if (communities.length === 0) {
    return { kind: 'format', directory: MA_MMA_TOWNS.key, url: indexBody.finalUrl };
  }

  const targets =
    opts?.maxCommunities !== undefined ? communities.slice(0, opts.maxCommunities) : communities;
  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 1;

  for (const community of targets) {
    const page = await fetchBody(ctx, community.url, {
      class: 'adapter',
      maxBytes: MAX_COMMUNITY_BYTES,
      state: 'MA',
    });
    if (page.kind === 'refused') {
      refused.push(community.url);
      // Stop immediately if the host begins refusing requests.
      break;
    }
    if (page.kind !== 'ok') {
      failed.push(community.url);
      continue;
    }
    documents += 1;
    const parsed = parseMaMmaCommunityHtml(new TextDecoder().decode(page.bytes), community, {
      sourceUrl: page.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null) {
      failed.push(community.url);
      continue;
    }
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (allRows.length === 0) {
    if (refused.length > 0) {
      return {
        kind: 'refused',
        directory: MA_MMA_TOWNS.key,
        url: refused[0] ?? indexUrl,
        status: null,
      };
    }
    return { kind: 'format', directory: MA_MMA_TOWNS.key, url: indexUrl };
  }

  const cleaned = cleanRows(allRows);
  const unreadLines = withoutContact(allUnread);
  return {
    kind: 'ok',
    directory: MA_MMA_TOWNS.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, unreadLines.length),
    refused,
    failed,
    unreadLines,
  };
}
