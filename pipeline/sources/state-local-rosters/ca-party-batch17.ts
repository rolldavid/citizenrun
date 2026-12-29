// Sitting California County Democratic Central Committee rosters (Cal. Elec. Code § 7200 et seq.):
// 1. San Diego County Democratic Central Committee — Public Ballot Members 2025-2026 (ADs 74-80)
// 2. San Mateo County Democratic Central Committee — Elected Members (Supervisorial Districts 1-5)
// Emits only voter-elected central committee members; excludes ex-officio officials, designated,
// lifetime, alternate, associate, and vacant entries; published pages contain zero personal contact fields.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  finalizePartyRead,
  partyPersonId,
  streamDocumentBytes,
  validIsoDay,
} from './ess-party-shared.ts';
import { directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = [
  'ca-san-diego-democratic-central-committee',
  'ca-san-mateo-democratic-central-committee',
] as const;

const SAN_DIEGO_URL = 'https://www.sddemocrats.org/cc.html';
const SAN_MATEO_URL = 'https://www.smcdems.org/members';
const MAX_HTML_BYTES = 2_000_000;

export const CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CA',
  name: 'Public Ballot Members — San Diego County Democratic Central Committee',
  publisher: 'San Diego County Democratic Party',
  url: SAN_DIEGO_URL,
  hosts: ['www.sddemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting voter-elected Public Ballot Members of the San Diego County Democratic Central Committee across Assembly Districts 74 through 80. Excludes Ex Officio, Designated, Lifetime, Standing Committee, and Vacant seats; page contains zero personal contact fields.',
};

export const CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'CA',
  name: 'Elected Members — San Mateo County Democratic Central Committee',
  publisher: 'San Mateo County Democratic Party',
  url: SAN_MATEO_URL,
  hosts: ['www.smcdems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection'],
  notes:
    'Sitting voter-elected members of the San Mateo County Democratic Central Committee across Supervisorial Districts 1 through 5. Excludes Ex Officio legislators and alternates; strips city suffixes cleanly and carries zero personal contact fields.',
};

export const CA_PARTY_BATCH17_SOURCES: readonly DirectorySource[] = [
  CA_SAN_DIEGO_DEMOCRATIC_CENTRAL_COMMITTEE,
  CA_SAN_MATEO_DEMOCRATIC_CENTRAL_COMMITTEE,
] as const;

export function caPartyBatch17Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-01-01' && day < '2028-09-01';
}

export type CaPartyCode =
  | 'democratic'
  | 'republican'
  | 'green'
  | 'peace_and_freedom'
  | 'american_independent'
  | 'libertarian';

const CA_PARTY_LABELS: Readonly<Record<CaPartyCode, string>> = {
  democratic: 'Democratic',
  republican: 'Republican',
  green: 'Green',
  peace_and_freedom: 'Peace And Freedom',
  american_independent: 'American Independent',
  libertarian: 'Libertarian',
};

export function makeCaCentralCommitteeRow(input: {
  readonly key: string;
  readonly county: string;
  readonly party?: CaPartyCode;
  readonly publisher: string;
  readonly seat: string;
  readonly holder: HolderName;
  readonly url: string;
  readonly bodyPage?: string;
  readonly termStart?: string;
  readonly termEnd?: string;
  readonly asOf?: string;
  readonly readOn: string;
}): DirectoryRow {
  const party: CaPartyCode = input.party ?? 'democratic';
  const partyLabel = CA_PARTY_LABELS[party];
  return directoryRow({
    directory: input.key,
    unit: {
      state: 'CA',
      kind: null,
      name: `${input.county} County ${partyLabel} Party`,
      county: `${input.county} County`,
    },
    officeTitle: 'County Central Committee Member',
    bodyName:
      party === 'green'
        ? `${input.county} County Green Party County Council`
        : `${input.county} County ${partyLabel} Central Committee`,
    seat: input.seat,
    holder: input.holder,
    party,
    selection: 'elected',
    ...(input.termStart ? { termStart: input.termStart } : {}),
    ...(input.termEnd ? { termEnd: input.termEnd } : {}),
    ...(input.asOf ? { asOf: input.asOf } : {}),
    bodyPage: input.bodyPage ?? input.url,
    sourceUrl: input.url,
    quote: [input.publisher, input.seat, input.holder.full].join(PARTY_SEP),
    readOn: input.readOn,
  });
}

// --- 1. San Diego County Democratic Central Committee ---

export function parseCaSanDiegoDemocraticHtml(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: SAN_DIEGO_URL } as const;
  if (!caPartyBatch17Period(day)) return invalid;

  const $ = load(html);
  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;

  $('.accordion__item').each((_, item) => {
    const titleRaw = words(
      $(item).find('.accordion__title').first().text().replaceAll('\u200b', ''),
    );
    const adMatch = /^Assembly District\s+(\d{1,2})$/iu.exec(titleRaw);
    if (!adMatch?.[1]) return;
    const seat = `Assembly District ${adMatch[1]}`;

    const contentEl = $(item).find('.accordion__content .paragraph').first();
    const rawHtml = contentEl.html();
    if (!rawHtml) return;

    const pieces = rawHtml
      .replace(/<br\s*\/?>/giu, '\n')
      .replace(/<[^>]+>/gu, '')
      .split('\n');

    for (const piece of pieces) {
      const text = words(
        piece
          .replace(/&#8203;|&ZeroWidthSpace;/giu, '')
          .replaceAll('\u200b', '')
          .replaceAll('&nbsp;', ' ')
          .replaceAll('&ntilde;', 'ñ')
          .replaceAll('&Ntilde;', 'Ñ')
          .replaceAll('&aacute;', 'á')
          .replaceAll('&eacute;', 'é')
          .replaceAll('&iacute;', 'í')
          .replaceAll('&oacute;', 'ó')
          .replaceAll('&uacute;', 'ú'),
      );
      if (!text) continue;
      if (/^\[?vacant\]?$/iu.test(text)) {
        vacant++;
        continue;
      }
      const holder = cleanPartyHolder(text);
      if (!holder) continue;
      records.push({ seat, holder });
    }
  });

  if (!records.length) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const rec of records) {
    const pid = partyPersonId(rec.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const rec of records) {
    if (duplicatePeople.has(partyPersonId(rec.holder))) continue;
    const row = makeCaCentralCommitteeRow({
      key,
      county: 'San Diego',
      publisher: 'San Diego County Democratic Party',
      seat: rec.seat,
      holder: rec.holder,
      url: SAN_DIEGO_URL,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, SAN_DIEGO_URL, candidates, vacant);
}

// --- 2. San Mateo County Democratic Central Committee ---

const ORDINAL_DISTRICT: Readonly<Record<string, string>> = {
  FIRST: 'Supervisorial District 1',
  SECOND: 'Supervisorial District 2',
  THIRD: 'Supervisorial District 3',
  FOURTH: 'Supervisorial District 4',
  FIFTH: 'Supervisorial District 5',
};

function parseSanMateoDistrictHeading(text: string): string | null {
  const m = /^(First|Second|Third|Fourth|Fifth)\s+Supervisorial\s+District$/iu.exec(words(text));
  if (!m?.[1]) return null;
  return ORDINAL_DISTRICT[m[1].toUpperCase()] ?? null;
}

export function parseCaSanMateoDemocraticHtml(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: SAN_MATEO_URL } as const;
  if (!caPartyBatch17Period(day)) return invalid;

  const $ = load(html);
  const electedH2 = $('h2')
    .filter((_, el) => /^Elected Members$/iu.test(words($(el).text())))
    .first();
  if (!electedH2.length) return invalid;

  const table = electedH2.nextAll('table').first();
  if (!table.length) return invalid;

  const records: { readonly seat: string; readonly holder: HolderName }[] = [];
  let vacant = 0;
  let leftSeat: string | null = null;
  let rightSeat: string | null = null;

  table.find('tr').each((_, tr) => {
    const cells = $(tr).children('td');
    const h3s = $(tr).find('h3');
    if (h3s.length > 0) {
      let colIndex = 0;
      cells.each((__, td) => {
        const span = Number($(td).attr('colspan') ?? '1') || 1;
        const h3Text = words($(td).find('h3').text());
        const parsedSeat = parseSanMateoDistrictHeading(h3Text);
        if (parsedSeat) {
          if (colIndex < 3) leftSeat = parsedSeat;
          else rightSeat = parsedSeat;
        }
        colIndex += span;
      });
      return;
    }

    let colIndex = 0;
    cells.each((__, td) => {
      const span = Number($(td).attr('colspan') ?? '1') || 1;
      const h4 = $(td).find('h4').first();
      if (h4.length > 0) {
        const seat = colIndex < 3 ? leftSeat : rightSeat;
        if (seat) {
          const raw = words(h4.text().replaceAll('\u00a0', ' '));
          // San Mateo formats entries as `Name, City` (or `Name` without city).
          const namePart = words((raw.split(',')[0] ?? '').trim());
          if (/^vacant$/iu.test(namePart)) {
            vacant++;
          } else {
            const holder = cleanPartyHolder(namePart);
            if (holder) records.push({ seat, holder });
          }
        }
      }
      colIndex += span;
    });
  });

  if (!records.length) return invalid;

  const seenPeople = new Set<string>();
  const duplicatePeople = new Set<string>();
  for (const rec of records) {
    const pid = partyPersonId(rec.holder);
    if (seenPeople.has(pid)) duplicatePeople.add(pid);
    seenPeople.add(pid);
  }

  const candidates: DirectoryRow[] = [];
  for (const rec of records) {
    if (duplicatePeople.has(partyPersonId(rec.holder))) continue;
    const row = makeCaCentralCommitteeRow({
      key,
      county: 'San Mateo',
      publisher: 'San Mateo County Democratic Party',
      seat: rec.seat,
      holder: rec.holder,
      url: SAN_MATEO_URL,
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  return finalizePartyRead(key, SAN_MATEO_URL, candidates, vacant);
}

// --- Live Readers ---

export async function readCaSanDiegoDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await streamDocumentBytes(
    ctx,
    SOURCE_IDS[0],
    'CA',
    SAN_DIEGO_URL,
    MAX_HTML_BYTES,
  );
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaSanDiegoDemocraticHtml(html, ctx.today);
}

export async function readCaSanMateoDemocraticCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const fetched = await streamDocumentBytes(
    ctx,
    SOURCE_IDS[1],
    'CA',
    SAN_MATEO_URL,
    MAX_HTML_BYTES,
  );
  if (!fetched.ok) return fetched.read;
  const html = new TextDecoder('utf-8', { fatal: false }).decode(fetched.bytes);
  return parseCaSanMateoDemocraticHtml(html, ctx.today);
}
