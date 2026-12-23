// Rhode Island sitting elected municipal Mayors, City/Town Council members, and School Committee
// members from the Rhode Island Department of State Open Government Directory of Government
// Officials (`opengov.sos.ri.gov/GOVDirectoryPublic/OfficialSearch?topmenuId=105&page=IdxMuni`).
// Covers all 39 Rhode Island municipalities (8 cities and 31 towns; sovereign tribal governments
// listed on the index are excluded).
//
// Reads ONLY column 0 (`td.left:first-child`) of the `Administration` (Mayor only), `Council`, and
// `School Committee` summary tables on each municipality page; phone numbers (column 1), email
// addresses (column 2), street addresses, and appointed administrative staff are never parsed or
// retained.
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnit,
  DirectoryUnitKind,
} from './types.ts';

export const SOURCE_IDS = ['ri-sos-municipal-officials'] as const;

export const RI_SOS_MUNI_INDEX_URL =
  'https://opengov.sos.ri.gov/GOVDirectoryPublic/OfficialSearch?topmenuId=105&page=IdxMuni';
export const RI_SOS_MUNI_DETAIL_BASE =
  'https://opengov.sos.ri.gov/GOVDirectoryPublic/GOVDirectoryMeetingDetails?EntityID=';
export const RI_MUNI_MIN = 37;

export const RI_SOS_MUNICIPAL_OFFICIALS: DirectorySource = {
  key: 'ri-sos-municipal-officials',
  state: 'RI',
  name: 'Rhode Island Department of State Municipal Officials Directory',
  publisher: 'Rhode Island Department of State',
  url: RI_SOS_MUNI_INDEX_URL,
  hosts: ['opengov.sos.ri.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection'],
  notes:
    'Official Rhode Island Department of State Open Government directory covering all 39 Rhode Island cities and towns. Extracts sitting elected Mayors, City/Town Council members, and School Committee members from column 0 of each municipality summary table; phone numbers, emails, addresses, and appointed staff are never parsed or retained.',
};

const MAX_BYTES = 1_000_000;
const ONCLICK_RE = /GOVDirectoryMeetingInfo\(\s*(\d+)\s*,\s*(\d+)\s*\)/u;
const MUNI_LABEL_RE = /^([A-Za-z][A-Za-z .'-]{1,35}),\s*(City|Town)\s+of$/iu;
const MAYOR_ROW_RE = /^Mayor\s*,\s*(.+)$/iu;
const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|interim|acting|pending|none|tbd|open|office|council|committee|mayor|clerk|manager)\b/iu;

const IsoDateSchema = z.iso.date();

export type RiMuniEntry = {
  readonly entityId: string;
  readonly name: string;
  readonly kind: Extract<DirectoryUnitKind, 'city' | 'town'>;
  readonly url: string;
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function cleanPersonName(raw: string): string {
  return words(raw)
    .replace(/\s+\./gu, '.')
    .replace(/^(?:Hon\.?|Dr\.?|Rev\.?)\s+/iu, '')
    .replace(/,?\s*\b(?:Esq\.?|Ph\.?D\.?|M\.?D\.?|J\.?D\.?)\b\.?/giu, '')
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();
}

function normalizeInitials(raw: string): string {
  return words(raw)
    .split(' ')
    .map((token, idx, arr) =>
      idx > 0 && idx < arr.length - 1 && /^[A-Z]$/u.test(token) ? `${token}.` : token,
    )
    .join(' ');
}

/**
 * Parses the RI OpenGov Cities & Towns index page into municipality entries (excluding non-city/
 * non-town entities such as sovereign tribal governments).
 */
export function parseRiMuniIndexHtml(html: string): readonly RiMuniEntry[] {
  const $ = load(html);
  const seen = new Set<string>();
  const entries: RiMuniEntry[] = [];

  $('a[onclick*="GOVDirectoryMeetingInfo"]').each((_, el) => {
    const label = words($(el).text());
    const m = MUNI_LABEL_RE.exec(label);
    if (m === null) return;

    const onclick = $(el).attr('onclick') ?? '';
    const om = ONCLICK_RE.exec(onclick);
    if (om === null) return;

    const entityId = om[1] ?? '';
    if (entityId === '' || seen.has(entityId)) return;
    seen.add(entityId);

    const name = words(m[1] ?? '');
    const kind: 'city' | 'town' = (m[2] ?? '').toLowerCase() === 'city' ? 'city' : 'town';
    entries.push({
      entityId,
      name,
      kind,
      url: `${RI_SOS_MUNI_DETAIL_BASE}${entityId}`,
    });
  });

  entries.sort((a, b) => byteOrder(a.name.toLowerCase(), b.name.toLowerCase()));
  return entries;
}

/**
 * Parses one Rhode Island municipality detail page into `DirectoryRow` entries for its elected
 * Mayor (if any), City/Town Council members, and School Committee members.
 */
export function parseRiMuniDetailHtml(
  html: string,
  muni: Pick<RiMuniEntry, 'name' | 'kind'>,
  source: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unread: readonly string[] } | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);
  const tables = $('table.Summary').toArray();
  if (tables.length === 0) return null;

  const muniUnit: DirectoryUnit = {
    state: 'RI',
    name: muni.name,
    kind: muni.kind,
    county: null,
  };
  const schoolUnit: DirectoryUnit = {
    state: 'RI',
    name: `${muni.name} School Department`,
    kind: 'school_district',
    county: null,
  };
  const councilBodyName = muni.kind === 'city' ? 'City Council' : 'Town Council';

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];

  for (const table of tables) {
    const heading = words($(table).find('thead th').first().text());
    const isAdmin = /^Administration$/iu.test(heading);
    const isCouncil = /^Council$/iu.test(heading);
    const isSchool = /^School\s+Committee$/iu.test(heading);
    if (!isAdmin && !isCouncil && !isSchool) continue;

    $(table)
      .find('tbody tr')
      .each((_, tr) => {
        const cellText = words($(tr).find('td').first().text());
        if (cellText === '') return;

        let officeTitle: string;
        let bodyName: string | null;
        let unit: DirectoryUnit;
        let rawName: string;

        if (isAdmin) {
          const mayorMatch = MAYOR_ROW_RE.exec(cellText);
          if (mayorMatch === null) return;
          officeTitle = 'Mayor';
          bodyName = null;
          unit = muniUnit;
          rawName = cleanPersonName(mayorMatch[1] ?? '');
        } else if (isCouncil) {
          officeTitle = muni.kind === 'city' ? 'City Councilor' : 'Town Councilor';
          bodyName = councilBodyName;
          unit = muniUnit;
          rawName = cleanPersonName(cellText);
        } else {
          officeTitle = 'School Committee Member';
          bodyName = 'School Committee';
          unit = schoolUnit;
          rawName = cleanPersonName(cellText);
        }

        if (rawName === '' || BLOCKED_NAME_RE.test(rawName)) {
          unread.push(`${muni.name} ${officeTitle} | ${cellText}`);
          return;
        }

        const normalized = normalizeInitials(rawName);
        const holder = holderName(normalized);
        if (holder === null || hasUnsafeComma(normalized, holder)) {
          unread.push(`${muni.name} ${officeTitle} | ${cellText}`);
          return;
        }

        const dedupeKey = `${officeTitle.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupeKey)) return;
        seen.add(dedupeKey);

        rows.push(
          directoryRow({
            directory: RI_SOS_MUNICIPAL_OFFICIALS.key,
            unit,
            officeTitle,
            bodyName,
            holder,
            selection: 'elected',
            sourceUrl: source.sourceUrl,
            quote: `${muni.name} (${muni.kind}) — ${officeTitle}: ${holder.full}`,
            readOn: source.readOn,
          }),
        );
      });
  }

  return { rows, unread };
}

/** Reads all 39 Rhode Island municipality pages from the RI Department of State OpenGov directory. */
export async function readRiSosMunicipalOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = RI_SOS_MUNICIPAL_OFFICIALS.key;
  const indexFile = await fetchBody(ctx, RI_SOS_MUNI_INDEX_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'RI',
  });
  if (indexFile.kind !== 'ok') return readFailure(directory, indexFile);

  const indexHtml = new TextDecoder('utf-8').decode(indexFile.bytes);
  const munis = parseRiMuniIndexHtml(indexHtml);
  if (munis.length < RI_MUNI_MIN) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  const allRows: DirectoryRow[] = [];
  const allUnread: string[] = [];
  const failed: { url: string; reason: string }[] = [];
  let fetched = 1;
  let parsedMunis = 0;

  for (const muni of munis) {
    const file = await fetchBody(ctx, muni.url, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'RI',
    });
    if (file.kind !== 'ok') {
      failed.push({ url: muni.url, reason: file.kind });
      continue;
    }
    fetched += 1;

    const html = new TextDecoder('utf-8').decode(file.bytes);
    const parsed = parseRiMuniDetailHtml(html, muni, {
      sourceUrl: file.finalUrl,
      readOn: ctx.today,
    });
    if (parsed === null || parsed.rows.length === 0) {
      failed.push({ url: file.finalUrl, reason: 'format' });
      continue;
    }
    parsedMunis += 1;
    allRows.push(...parsed.rows);
    allUnread.push(...parsed.unread);
  }

  if (parsedMunis < RI_MUNI_MIN || allRows.length === 0) {
    return { kind: 'format', directory, url: indexFile.finalUrl };
  }

  allRows.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.officeTitle ?? '').toLowerCase(), (b.officeTitle ?? '').toLowerCase()) ||
      byteOrder((a.holder?.full ?? '').toLowerCase(), (b.holder?.full ?? '').toLowerCase()),
  );
  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, fetched, clean.droppedContact, allUnread.length),
    refused: [],
    failed,
    unreadLines: allUnread,
  };
}
