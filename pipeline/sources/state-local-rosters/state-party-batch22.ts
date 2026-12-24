// Official sitting state party central-committee, county-chair, and state-officer rosters:
// 1. Iowa Democratic Party — State Central Committee (iowademocrats.org HTML)
// 2. Iowa Democratic Party — County Party Chairs across all 99 counties (iowademocrats.org HTML)
// 3. Ohio Democratic Party — State Party Officers (ohiodems.org HTML)
// Strips all email links, phone numbers, and non-party public-officeholder listings at parse time.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import { cleanPartyHolder, partyPersonId, validIsoDay } from './clarity-party-shared.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = [
  'ia-democratic-state-central-committee',
  'ia-democratic-county-chairs',
  'oh-democratic-officers',
] as const;

const SEP = ' … ';
const MAX_HTML_BYTES = 4_000_000;

const IA_DEM_SCC_URL = 'https://iowademocrats.org/state-central-committee/';
const IA_DEM_COUNTIES_URL = 'https://iowademocrats.org/county-parties/';
const OH_DEM_OFFICERS_URL = 'https://ohiodems.org/party-leadership/';

const PARTY_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
] as const;

export const IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IA',
  name: 'Iowa Democratic Party — State Central Committee',
  publisher: 'Iowa Democratic Party',
  url: IA_DEM_SCC_URL,
  hosts: ['iowademocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Iowa Democratic Party State Central Committee member roster (state officers, congressional district representatives, DNC members, and constituency caucus chairs). Reads only member name and committee role fields; carries zero personal contact fields.',
};

export const IA_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'IA',
  name: 'Iowa Democratic Party — County Party Chairs',
  publisher: 'Iowa Democratic Party',
  url: IA_DEM_COUNTIES_URL,
  hosts: ['iowademocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Iowa Democratic Party directory of sitting county party chairs and co-chairs across Iowa counties. Reads only county name and chair name fields; removes all mailto links and social links at parse time.',
};

export const OH_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'OH',
  name: 'Ohio Democratic Party — State Party Officers',
  publisher: 'Ohio Democratic Party',
  url: OH_DEM_OFFICERS_URL,
  hosts: ['ohiodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: [...PARTY_FIELDS],
  notes:
    'Official Ohio Democratic Party leadership page filtered strictly to sitting state party officers (Chairwoman, Vice Chair, Secretary, Treasurer), excluding public officeholders and candidates; carries zero personal contact fields.',
};

export const STATE_PARTY_BATCH22_SOURCES: readonly DirectorySource[] = [
  IA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  IA_DEMOCRATIC_COUNTY_CHAIRS,
  OH_DEMOCRATIC_OFFICERS,
] as const;

function finalizeRows(
  directory: string,
  url: string,
  candidates: readonly DirectoryRow[],
): DirectoryRead {
  const { rows, droppedContact } = cleanRows(candidates);
  const sorted = [...rows].sort((a, b) => {
    const ka = `${a.unit.name}|${a.officeTitle ?? ''}|${a.seat ?? ''}|${a.role ?? ''}|${a.holder?.full ?? ''}`;
    const kb = `${b.unit.name}|${b.officeTitle ?? ''}|${b.seat ?? ''}|${b.role ?? ''}|${b.holder?.full ?? ''}`;
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  if (sorted.length === 0) return { kind: 'format', directory, url };
  return {
    kind: 'ok',
    directory,
    rows: sorted,
    counts: countsOf(sorted, 1, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// --- 1. Iowa Democratic Party — State Central Committee ---

export function parseIaDemSccHtml(html: string, sourceUrl: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  $('a[href^="mailto:"], a[href^="tel:"]').remove();

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  $('.jet-listing-grid__item').each((_, el) => {
    const fields = $(el)
      .find('.jet-listing-dynamic-field__content')
      .toArray()
      .map((f) => words($(f).text()))
      .filter(Boolean);
    if (fields.length < 2) return;
    const rawName = fields[0] ?? '';
    const rawRole = fields[1] ?? '';
    if (!rawName || !rawRole || /vacant/iu.test(rawName)) return;

    const holder = cleanPartyHolder(rawName);
    if (!holder) return;

    const isDistrict = /^CD\s*\d+/iu.test(rawRole) || /District\s+\d+/iu.test(rawRole);
    const officeTitle = isDistrict ? 'State Central Committee Member' : rawRole;
    const seat = rawRole;

    const dedupe = `${partyPersonId(holder)}|${rawRole.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'IA',
        kind: null,
        name: 'Iowa Democratic Party',
        county: null,
      },
      officeTitle,
      bodyName: 'Iowa Democratic State Central Committee',
      seat,
      holder,
      role: rawRole,
      party: 'democratic',
      selection: 'elected',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Iowa Democratic Party', rawRole, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  });

  return finalizeRows(key, sourceUrl, rows);
}

export async function readIaDemocraticStateCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, IA_DEM_SCC_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IA',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[0], res);
  return parseIaDemSccHtml(Buffer.from(res.bytes).toString('utf8'), res.finalUrl, ctx.today);
}

// --- 2. Iowa Democratic Party — County Party Chairs ---

export function parseIaDemCountyChairsHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  $('a[href^="mailto:"], a[href^="tel:"]').remove();

  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  $('.jet-listing-grid__item').each((_, el) => {
    const fields = $(el)
      .find('.jet-listing-dynamic-field__content')
      .toArray()
      .map((f) => words($(f).text()))
      .filter(Boolean);
    if (fields.length < 2) return;
    const rawCounty = fields[0] ?? '';
    const rawChairs = fields[1] ?? '';
    if (!rawCounty || !rawChairs || /vacant|tbd|open/iu.test(rawChairs)) return;

    const countyName = /County$/iu.test(rawCounty) ? rawCounty : `${rawCounty} County`;
    const parts = rawChairs
      .split(/\s*(?:&|\/|\band\b|,)\s*/iu)
      .map((p) => words(p.replace(/\s*\([^)]*\)\s*/gu, ' ')))
      .filter(Boolean);
    const isCoChair = parts.length > 1;
    const roleLabel = isCoChair ? 'Co-Chair' : 'Chair';

    for (const part of parts) {
      const holder = cleanPartyHolder(part);
      if (!holder) continue;
      const dedupe = `${countyName.toLowerCase()}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'IA',
          kind: null,
          name: `${countyName} Democratic Party`,
          county: countyName,
        },
        officeTitle: 'County Party Chair',
        bodyName: `${countyName} Democratic Central Committee`,
        seat: countyName,
        holder,
        role: roleLabel,
        party: 'democratic',
        selection: 'elected',
        bodyPage: sourceUrl,
        sourceUrl,
        quote: ['Iowa Democratic Party', `${countyName} ${roleLabel}`, holder.full].join(SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) rows.push(row);
    }
  });

  return finalizeRows(key, sourceUrl, rows);
}

export async function readIaDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, IA_DEM_COUNTIES_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'IA',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[1], res);
  return parseIaDemCountyChairsHtml(
    Buffer.from(res.bytes).toString('utf8'),
    res.finalUrl,
    ctx.today,
  );
}

// --- 3. Ohio Democratic Party — State Party Officers ---

const OH_PARTY_OFFICER_RE =
  /^(?:Chair(?:woman|man|person)?|Vice\s+Chair(?:woman|man|person)?|Secretary|Treasurer)$/iu;

export function parseOhDemOfficersHtml(
  html: string,
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!validIsoDay(day)) return invalid;

  const $ = load(html);
  const seen = new Set<string>();
  const rows: DirectoryRow[] = [];

  $('h4').each((_, h4) => {
    const nextH6 = $(h4).next('h6');
    if (nextH6.length === 0) return;
    const roleRaw = words(nextH6.text());
    if (!OH_PARTY_OFFICER_RE.test(roleRaw)) return;

    // Replace <br> tags with space before extracting text so "Kathleen<br />Clyde" stays separated.
    const clone = $(h4).clone();
    clone.find('br').replaceWith(' ');
    const nameRaw = words(clone.text());
    const holder = cleanPartyHolder(nameRaw);
    if (!holder) return;

    const dedupe = `${partyPersonId(holder)}|${roleRaw.toLowerCase()}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'OH',
        kind: null,
        name: 'Ohio Democratic Party',
        county: null,
      },
      officeTitle: roleRaw,
      bodyName: 'Ohio Democratic Party Executive Committee',
      seat: roleRaw,
      holder,
      role: roleRaw,
      party: 'democratic',
      selection: 'elected',
      bodyPage: sourceUrl,
      sourceUrl,
      quote: ['Ohio Democratic Party', roleRaw, holder.full].join(SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  });

  return finalizeRows(key, sourceUrl, rows);
}

export async function readOhDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const res = await fetchBody(ctx, OH_DEM_OFFICERS_URL, {
    class: 'adapter',
    maxBytes: MAX_HTML_BYTES,
    state: 'OH',
  });
  if (res.kind !== 'ok') return readFailure(SOURCE_IDS[2], res);
  return parseOhDemOfficersHtml(Buffer.from(res.bytes).toString('utf8'), res.finalUrl, ctx.today);
}
