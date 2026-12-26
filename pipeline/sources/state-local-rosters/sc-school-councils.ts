// South Carolina School Improvement Council (SC-SIC) public network directory reader.
// Crawls `pub_districts.asp` -> `pub_schools.asp?did=N` -> `pub_members.asp?sid=S&did=N` on
// `sic.ed.sc.edu`. Keeps only the `Elected Members` table (excluding `Appointed` and `Ex-officio`
// members) and holds rows marked with CSS class `tblErrorRow` ("Not Yet Updated" for the current
// school year).
import { createHash } from 'node:crypto';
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
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['sc-sic-school-councils'] as const;

export const SC_SIC_KEY = 'sc-sic-school-councils';
export const SC_SIC_DISTRICTS_URL = 'https://sic.ed.sc.edu/network/pub_districts.asp';

const MAX_HTML_BYTES = 2_000_000;

export const SC_SIC_SCHOOL_COUNCILS: DirectorySource = {
  key: SC_SIC_KEY,
  state: 'SC',
  name: 'South Carolina School Improvement Council Network Directory',
  publisher: 'South Carolina School Improvement Council',
  url: SC_SIC_DISTRICTS_URL,
  hosts: ['sic.ed.sc.edu'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: SC_SIC_DISTRICTS_URL,
    sentence:
      'Public read-only school council directory published by the statutory South Carolina School Improvement Council network.',
    readOn: '2026-12-25',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Crawls public SC-SIC district, school, and member pages on sic.ed.sc.edu, keeping only current-year Elected Members rows and holding tblErrorRow entries.',
};

export type ScSicDistrictLink = {
  readonly districtId: number;
  readonly name: string;
  readonly url: string;
};

export type ScSicSchoolLink = {
  readonly schoolId: number;
  readonly districtId: number;
  readonly schoolName: string;
  readonly bedsCode: string | null;
  readonly url: string;
};

export type ScSicMemberRecord = {
  readonly section: 'Elected' | 'Appointed' | 'Ex-officio';
  readonly name: string;
  readonly memberType: string;
  readonly isChair: boolean;
  readonly notUpdatedThisYear: boolean;
};

export type ScSicParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly electedCount: number;
  readonly heldNotUpdatedCount: number;
  readonly skippedNonElectedCount: number;
};

/** Parses `pub_districts.asp` into sorted South Carolina school district links. */
export function parseScSicDistrictIndex(html: string): ScSicDistrictLink[] {
  const $ = load(html);
  const byId = new Map<number, ScSicDistrictLink>();
  $('a[href*="pub_schools.asp"]').each((_, el) => {
    const href = $(el).attr('href') ?? '';
    const match = /pub_schools\.asp\?did=(-?\d+)/iu.exec(href);
    if (match?.[1] === undefined) return;
    const districtId = Number(match[1]);
    if (!Number.isInteger(districtId)) return;
    const name = words($(el).text());
    if (name === '' || byId.has(districtId)) return;
    byId.set(districtId, {
      districtId,
      name,
      url: `https://sic.ed.sc.edu/network/pub_schools.asp?did=${String(districtId)}`,
    });
  });
  return [...byId.values()].sort((a, b) => a.districtId - b.districtId);
}

/** Parses `pub_schools.asp?did=N` into school member-page links and BEDS codes. */
export function parseScSicSchoolIndex(html: string): ScSicSchoolLink[] {
  const $ = load(html);
  const byKey = new Map<string, ScSicSchoolLink>();
  $('tr').each((_, tr) => {
    const link = $(tr).find('a[href*="pub_members.asp"]').first();
    const href = link.attr('href') ?? '';
    const match = /pub_members\.asp\?sid=(\d+)&(?:amp;)?did=(-?\d+)/iu.exec(href);
    if (match?.[1] === undefined || match[2] === undefined) return;
    const schoolId = Number(match[1]);
    const districtId = Number(match[2]);
    const key = `${String(schoolId)}:${String(districtId)}`;
    if (byKey.has(key)) return;
    const schoolName = words(link.text());
    const rowText = words($(tr).text());
    const bedsMatch = /\b(\d{7})\b/u.exec(rowText);
    byKey.set(key, {
      schoolId,
      districtId,
      schoolName,
      bedsCode: bedsMatch?.[1] ?? null,
      url: `https://sic.ed.sc.edu/network/pub_members.asp?sid=${String(schoolId)}&did=${String(districtId)}`,
    });
  });
  return [...byKey.values()].sort((a, b) => a.schoolId - b.schoolId || a.districtId - b.districtId);
}

function flipLastFirst(raw: string): string {
  const clean = words(raw);
  const comma = /^([^,]+),\s*(.+)$/u.exec(clean);
  return comma !== null ? words(`${comma[2] ?? ''} ${comma[1] ?? ''}`) : clean;
}

/** Extracts raw Elected, Appointed, and Ex-officio council rows from a `pub_members.asp` page. */
export function extractScSicMembers(html: string): ScSicMemberRecord[] {
  const uncommented = html.replace(/<!--[\s\S]*?-->/gu, '');
  const parts = uncommented.split(/(Elected|Appointed|Ex-officio)\s+Members/u);
  const out: ScSicMemberRecord[] = [];

  for (let i = 1; i + 1 < parts.length; i += 2) {
    const section = parts[i] as 'Elected' | 'Appointed' | 'Ex-officio';
    const body = parts[i + 1] ?? '';
    const $ = load(`<table>${body}</table>`);
    $('tr').each((_, tr) => {
      const cells = $(tr)
        .find('td,th')
        .toArray()
        .map((cell) => words($(cell).text()))
        .filter((txt) => txt !== '');
      if (cells.length < 3) return;
      if (!/^\d+\.$/u.test(cells[0] ?? '')) return;
      const rawName = cells[1] ?? '';
      const rawType = cells[2] ?? '';
      const isChair = /\(Chair\)/iu.test(rawType);
      const memberType = words(rawType.replace(/\s*\(Chair\)/giu, ''));
      const classAttr = $(tr).attr('class') ?? '';
      const notUpdatedThisYear = /\btblErrorRow\b/u.test(classAttr);
      out.push({
        section,
        name: flipLastFirst(rawName),
        memberType,
        isChair,
        notUpdatedThisYear,
      });
    });
  }

  return out;
}

/**
 * Parses a South Carolina School Improvement Council member page into normalized `DirectoryRow`
 * records, retaining only current-year elected members and holding rows flagged as not yet updated.
 */
export function parseScSicMembersPage(
  html: string,
  meta: {
    readonly districtName: string;
    readonly schoolName: string;
    readonly bedsCode: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ScSicParseResult {
  const members = extractScSicMembers(html);
  const rows: DirectoryRow[] = [];
  let heldNotUpdatedCount = 0;
  let skippedNonElectedCount = 0;

  for (const m of members) {
    if (m.section !== 'Elected') {
      skippedNonElectedCount += 1;
      continue;
    }
    if (m.notUpdatedThisYear) {
      heldNotUpdatedCount += 1;
      continue;
    }
    const holder = holderName(m.name);
    if (holder === null) continue;
    const unitLabel = meta.bedsCode
      ? `${meta.schoolName} (${meta.districtName}, BEDS ${meta.bedsCode})`
      : `${meta.schoolName} (${meta.districtName})`;

    rows.push(
      directoryRow({
        directory: SC_SIC_KEY,
        unit: {
          state: 'SC',
          name: unitLabel,
          kind: 'school_district',
          county: null,
        },
        officeTitle: `School Improvement Council Member (${m.memberType})`,
        bodyName: `${meta.schoolName} School Improvement Council`,
        seat: m.memberType,
        holder,
        role: m.isChair ? 'Chair' : null,
        selection: 'elected',
        sourceUrl: meta.sourceUrl,
        quote: `Elected Members | ${m.name} | ${m.memberType}${m.isChair ? ' (Chair)' : ''}`,
        readOn: meta.readOn,
      }),
    );
  }

  const cleaned = cleanRows(rows).rows;
  return {
    rows: cleaned,
    electedCount: cleaned.length,
    heldNotUpdatedCount,
    skippedNonElectedCount,
  };
}

export type ReadScSicOptions = {
  readonly maxDistricts?: number;
  readonly maxSchools?: number;
  readonly previousSha256?: string | null;
};

/**
 * Live orchestrator for the South Carolina School Improvement Council (SC-SIC) public network
 * directory. Uses `ctx.fetcher` (with ETag/Last-Modified caching), keeps only current-year
 * Elected Members rows, drops any personal contact data through `cleanRows`, and returns failure
 * kinds cleanly so stage 9 retains last good rows on outage.
 */
export async function readScSchoolCouncils(
  ctx: RunContext,
  opts: ReadScSicOptions = {},
): Promise<DirectoryRead> {
  const directory = SC_SIC_SCHOOL_COUNCILS.key;
  const indexRes = await fetchBody(ctx, SC_SIC_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'SC',
  });
  if (indexRes.kind !== 'ok') return readFailure(directory, indexRes);

  const districtsHtml = Buffer.from(indexRes.bytes).toString('utf8');
  const districts = parseScSicDistrictIndex(districtsHtml);
  if (districts.length === 0) {
    return { kind: 'not_found', directory, url: indexRes.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  const refused: string[] = [];
  const failed: string[] = [];
  const hasher = createHash('sha256');
  hasher.update(indexRes.bytes);

  let documents = 1;
  let heldNotUpdated = 0;
  let skippedNonElected = 0;
  let schoolsProcessed = 0;
  let deferred = false;

  const districtLimit = opts.maxDistricts ?? districts.length;
  for (const district of districts.slice(0, districtLimit)) {
    if (deferred) break;
    if (opts.maxSchools !== undefined && schoolsProcessed >= opts.maxSchools) break;

    const schoolsRes = await fetchBody(ctx, district.url, {
      class: 'adapter',
      maxBytes: MAX_HTML_BYTES,
      state: 'SC',
    });
    if (schoolsRes.kind !== 'ok') {
      if (schoolsRes.kind === 'refused') refused.push(schoolsRes.url);
      else if (schoolsRes.kind === 'deferred') {
        deferred = true;
        break;
      } else failed.push(schoolsRes.url);
      continue;
    }
    documents += 1;
    hasher.update(schoolsRes.bytes);

    const schools = parseScSicSchoolIndex(Buffer.from(schoolsRes.bytes).toString('utf8'));
    for (const school of schools) {
      if (opts.maxSchools !== undefined && schoolsProcessed >= opts.maxSchools) break;
      schoolsProcessed += 1;

      const membersRes = await fetchBody(ctx, school.url, {
        class: 'adapter',
        maxBytes: MAX_HTML_BYTES,
        state: 'SC',
      });
      if (membersRes.kind !== 'ok') {
        if (membersRes.kind === 'refused') refused.push(membersRes.url);
        else if (membersRes.kind === 'deferred') {
          deferred = true;
          break;
        } else failed.push(membersRes.url);
        continue;
      }
      documents += 1;
      hasher.update(membersRes.bytes);

      const parsed = parseScSicMembersPage(Buffer.from(membersRes.bytes).toString('utf8'), {
        districtName: district.name,
        schoolName: school.schoolName,
        bedsCode: school.bedsCode,
        sourceUrl: membersRes.finalUrl,
        readOn: ctx.today,
      });
      allRows.push(...parsed.rows);
      heldNotUpdated += parsed.heldNotUpdatedCount;
      skippedNonElected += parsed.skippedNonElectedCount;
    }
  }

  const digest = hasher.digest('hex');
  const cleaned = cleanRows(allRows);

  ctx.log.info('sc_school_councils.read', {
    districts: Math.min(districts.length, districtLimit),
    schools: schoolsProcessed,
    documents,
    rows: cleaned.rows.length,
    held_not_updated: heldNotUpdated,
    skipped_non_elected: skippedNonElected,
    unchanged: opts.previousSha256 === digest,
  });

  if (cleaned.rows.length === 0) {
    if (deferred) return { kind: 'deferred', directory };
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: SC_SIC_DISTRICTS_URL, status: null };
    }
    return { kind: 'format', directory, url: SC_SIC_DISTRICTS_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, documents, cleaned.droppedContact, 0),
    refused,
    failed,
    unreadLines: [],
  };
}
