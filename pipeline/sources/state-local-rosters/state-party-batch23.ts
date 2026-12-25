// Official sitting state party central committees, state officers, DNC/RNC members,
// and county party chair directories across seven states:
// 1. Louisiana Democratic Party — Democratic State Central Committee (DSCC PDF, La. R.S. 18:443)
// 2. Texas Democratic Party — State Democratic Executive Committee (SDEC) & DNC Members
// 3. North Carolina Democratic Party — State Officers & DNC Members
// 4. North Carolina Republican Party — State Party Officers & RNC Members
// 5. Colorado Democratic Party — County Party Chairs (64 counties)
// 6. Colorado Democratic Party — State Officers, Appointed Officers & DNC Members (excludes staff)
// 7. Democratic Party of New Mexico — County Party Chairs & Vice Chairs
// 8. New Hampshire Democratic Party — State Party Officers & DNC Members (excludes staff)
// Streams every document transiently (`transientStream: true`), strips contact columns
// by x-coordinate on PDFs and strips emails/phones/links at parse time on HTML, and
// verifies zero contact leakage via `rowCarriesContact`.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  PARTY_SEP,
  cleanPartyHolder,
  fetchPdfPages,
  finalizePartyRead,
  partyPersonId,
  streamDocumentBytes,
  titleCasePlace,
  validIsoDay,
} from './ess-party-shared.ts';
import { cleanRows, countsOf, directoryRow, rowCarriesContact, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = [
  'la-democratic-state-central-committee',
  'tx-democratic-state-executive-committee',
  'nc-democratic-officers',
  'nc-republican-officers',
  'co-democratic-county-chairs',
  'co-democratic-officers',
  'nm-democratic-county-officers',
  'nh-democratic-officers',
] as const;

const LA_DSCC_PAGE = 'https://louisianadems.org/dscc/';
const TX_SDEC_URL = 'https://www.texasdemocrats.org/governing-board';
const NC_DEM_OFFICERS_URL = 'https://www.ncdp.org/leaders/ncdp/';
const NC_DEM_DNC_URL = 'https://www.ncdp.org/leaders/dnc-members/';
const NC_GOP_OFFICERS_URL = 'https://www.nc.gop/party_officers';
const CO_DEM_COUNTIES_URL = 'https://www.coloradodems.org/ourcounties';
const CO_DEM_PEOPLE_URL = 'https://www.coloradodems.org/ourpeople';
const NM_DEM_COUNTIES_URL = 'https://www.nmdemocrats.org/about';
const NH_DEM_OFFICERS_URL = 'https://nhdp.org/officers-staff/';

const HTML_FIELDS = [
  'officeTitle',
  'bodyName',
  'seat',
  'holder',
  'role',
  'party',
  'selection',
  'bodyPage',
] as const;

export const LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'LA',
  name: 'Louisiana Democratic Party — Democratic State Central Committee (DSCC)',
  publisher: 'Louisiana Democratic Party',
  url: LA_DSCC_PAGE,
  hosts: ['louisianadems.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-23' },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'party', 'selection', 'asOf', 'bodyPage'],
  notes:
    'Official Louisiana Democratic Party Democratic State Central Committee membership PDF linked from louisianadems.org/dscc/ (elected under La. R.S. 18:443). Streams transiently and strips the EMAIL column by x-coordinate before assembling any text; zero personal contact fields.',
};

export const TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'TX',
  name: 'Texas Democratic Party — State Democratic Executive Committee (SDEC) and DNC Members',
  publisher: 'Texas Democratic Party',
  url: TX_SDEC_URL,
  hosts: ['www.texasdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.texasdemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official Texas Democratic Party Governing Board roster listing sitting State Democratic Executive Committee (SDEC) district and caucus representatives plus Texas DNC Members. Reads only member name and seat/role; zero personal contact fields.',
};

export const NC_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[2],
  state: 'NC',
  name: 'North Carolina Democratic Party — State Officers and DNC Members',
  publisher: 'North Carolina Democratic Party',
  url: NC_DEM_OFFICERS_URL,
  hosts: ['www.ncdp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.ncdp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official North Carolina Democratic Party elected State Officers and Democratic National Committee members directory. Reads only officer titles and names; drops all mailto links and staff rosters.',
};

export const NC_REPUBLICAN_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[3],
  state: 'NC',
  name: 'North Carolina Republican Party — State Party Officers and RNC Members',
  publisher: 'North Carolina Republican Party',
  url: NC_GOP_OFFICERS_URL,
  hosts: ['www.nc.gop'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nc.gop/privacy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official North Carolina Republican Party State Party Officers and Republican National Committee members directory. Reads only officer titles and member names; zero personal contact fields.',
};

export const CO_DEMOCRATIC_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[4],
  state: 'CO',
  name: 'Colorado Democratic Party — County Party Chairs',
  publisher: 'Colorado Democratic Party',
  url: CO_DEM_COUNTIES_URL,
  hosts: ['www.coloradodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.coloradodems.org/rules-and-policies',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official Colorado Democratic Party county directory listing sitting county chairs and co-chairs across Colorado counties. Omits vacant placeholder entries and carries zero personal contact fields.',
};

export const CO_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[5],
  state: 'CO',
  name: 'Colorado Democratic Party — State Officers, Appointed Officers, and DNC Members',
  publisher: 'Colorado Democratic Party',
  url: CO_DEM_PEOPLE_URL,
  hosts: ['www.coloradodems.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.coloradodems.org/rules-and-policies',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official Colorado Democratic Party State Officers, Appointed Officers, and DNC Members directory. Excludes paid CDP Staff entries and carries zero personal contact fields.',
};

export const NM_DEMOCRATIC_COUNTY_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[6],
  state: 'NM',
  name: 'Democratic Party of New Mexico — County Party Chairs and Vice Chairs',
  publisher: 'Democratic Party of New Mexico',
  url: NM_DEM_COUNTIES_URL,
  hosts: ['www.nmdemocrats.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.nmdemocrats.org/privacy-policy',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official Democratic Party of New Mexico county party directory listing sitting chairs and vice chairs across all 33 counties. Streams transiently and strips all email links, obfuscated email tokens, and phone numbers at parse time.',
};

export const NH_DEMOCRATIC_OFFICERS: DirectorySource = {
  key: SOURCE_IDS[7],
  state: 'NH',
  name: 'New Hampshire Democratic Party — State Party Officers and DNC Members',
  publisher: 'New Hampshire Democratic Party',
  url: NH_DEM_OFFICERS_URL,
  hosts: ['nhdp.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://nhdp.org/privacy-policy/',
    sentence: null,
    readOn: '2026-12-23',
  },
  fields: [...HTML_FIELDS],
  notes:
    'Official New Hampshire Democratic Party State Officers and DNC Members directory. Reads only the OUR OFFICERS section and excludes paid NHDP staff; zero personal contact fields.',
};

export const STATE_PARTY_BATCH23_SOURCES: readonly DirectorySource[] = [
  LA_DEMOCRATIC_STATE_CENTRAL_COMMITTEE,
  TX_DEMOCRATIC_STATE_EXECUTIVE_COMMITTEE,
  NC_DEMOCRATIC_OFFICERS,
  NC_REPUBLICAN_OFFICERS,
  CO_DEMOCRATIC_COUNTY_CHAIRS,
  CO_DEMOCRATIC_OFFICERS,
  NM_DEMOCRATIC_COUNTY_OFFICERS,
  NH_DEMOCRATIC_OFFICERS,
] as const;

export function statePartyBatch23Period(day: string): boolean {
  return validIsoDay(day) && day >= '2026-01-01' && day < '2029-01-01';
}

function stripContactText(raw: string): string {
  return words(
    raw
      .replace(/\[email\s+protected\]/giu, ' ')
      .replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/gu, ' ')
      .replace(/https?:\/\/\S+|www\.\S+/giu, ' ')
      .replace(/\b[a-z0-9-]+\.(?:org|com|net|us|gov)\b/giu, ' ')
      .replace(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/gu, ' ')
      .replace(/\b\d{10}\b/gu, ' '),
  );
}

// ============================================================================
// 1. Louisiana Democratic State Central Committee (DSCC PDF)
// ============================================================================

export function findLaDsccPdfUrl(html: string): string | null {
  const $ = load(html);
  for (const el of $('a[href]').toArray()) {
    const href = $(el).attr('href') ?? '';
    if (!/\.pdf(?:\?|$)/iu.test(href)) continue;
    if (/DSCC/iu.test(href) || /DSCC/iu.test($(el).text())) {
      try {
        const resolved = new URL(href, LA_DSCC_PAGE).toString();
        if (new URL(resolved).hostname === 'louisianadems.org') return resolved;
      } catch {
        continue;
      }
    }
  }
  return null;
}

export function parseLaDsccPdfPages(
  pages: readonly (readonly PdfItem[])[],
  sourceUrl: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[0];
  const invalid = { kind: 'format', directory: key, url: sourceUrl } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const firstPage = pages[0] ?? [];
  const emailHeader = firstPage.find((it) => /^EMAIL$/iu.test(words(it.str)));
  const lastHeader = firstPage.find((it) => /^LAST$/iu.test(words(it.str)));
  const firstHeader = firstPage.find((it) => /^FIRST$/iu.test(words(it.str)));
  const cdHeader = firstPage.find((it) => /^CD$/iu.test(words(it.str)));
  if (!emailHeader || !lastHeader || !firstHeader || !cdHeader) return invalid;

  const emailCutoffX = Math.min(emailHeader.x - 50, lastHeader.x + 85);
  const nameStartX = Math.max(cdHeader.x + 15, firstHeader.x - 40);

  let asOf: string | null = null;
  const urlDateM = /(\d{1,2})-(\d{1,2})-(\d{2})\.pdf/iu.exec(sourceUrl);
  if (urlDateM?.[1] && urlDateM[2] && urlDateM[3]) {
    const iso = `20${urlDateM[3]}-${urlDateM[1].padStart(2, '0')}-${urlDateM[2].padStart(2, '0')}`;
    if (validIsoDay(iso)) asOf = iso;
  }

  const candidates: DirectoryRow[] = [];
  const seenKey = new Set<string>();
  let vacant = 0;

  for (const page of pages) {
    const safeItems = page.filter((it) => it.x < emailCutoffX);
    const rows: { y: number; items: PdfItem[] }[] = [];
    for (const item of safeItems) {
      if (!words(item.str)) continue;
      let bucket = rows.find((r) => Math.abs(r.y - item.y) <= 2.5);
      if (!bucket) {
        bucket = { y: item.y, items: [] };
        rows.push(bucket);
      }
      bucket.items.push(item);
    }
    rows.sort((a, b) => b.y - a.y);

    for (const row of rows) {
      row.items.sort((a, b) => a.x - b.x);
      const leftText = words(
        row.items
          .filter((it) => it.x < cdHeader.x - 8)
          .map((it) => it.str)
          .join(' '),
      );
      const posM = /^(\d{3}[A-Z])\s+(.+)$/u.exec(leftText);
      if (!posM?.[1] || !posM[2]) continue;

      const seat = posM[1].toUpperCase();
      const parish = titleCasePlace(words(posM[2]));
      const nameRaw = words(
        row.items
          .filter((it) => it.x >= nameStartX && it.x < emailCutoffX)
          .map((it) => words(it.str))
          .filter((s) => s && !s.includes('@'))
          .join(' '),
      );
      if (!nameRaw || /^vacant$/iu.test(nameRaw)) {
        vacant++;
        continue;
      }
      const holder = cleanPartyHolder(nameRaw);
      if (!holder) continue;

      const dedupe = `${seat}|${partyPersonId(holder)}`;
      if (seenKey.has(dedupe)) continue;
      seenKey.add(dedupe);

      const rowObj = directoryRow({
        directory: key,
        unit: {
          state: 'LA',
          kind: null,
          name: 'Louisiana Democratic Party',
          county: parish ? `${parish} Parish` : null,
        },
        officeTitle: `Democratic State Central Committee Member, District ${seat}`,
        bodyName: 'Louisiana Democratic State Central Committee',
        seat,
        holder,
        party: 'democratic',
        selection: 'elected',
        bodyPage: LA_DSCC_PAGE,
        sourceUrl,
        quote: ['Louisiana Democratic Party', `DSCC ${seat} (${parish} Parish)`, holder.full].join(
          PARTY_SEP,
        ),
        readOn: day,
        asOf: asOf ?? day,
      });
      if (!rowCarriesContact(rowObj)) candidates.push(rowObj);
    }
  }

  return finalizePartyRead(key, sourceUrl, candidates, vacant);
}

// ============================================================================
// 2. Texas Democratic State Executive Committee (SDEC) & DNC Members
// ============================================================================

const TX_SEAT_PATTERN =
  /^(?:Congressional\s+District\s+\d+|DNC\s+Member|(?:Texas|House|Senate|Black|Hispanic|Labor|Rural|Indigenous|County\s+Chairs)\b.+(?:Caucus|Democrats|Women|Veterans|Association|Disabilities)|(?:State\s+)?(?:Party\s+)?(?:Chair|Vice\s+Chair|Secretary|Treasurer|Parliamentarian).*)$/iu;

export function parseTxDemocraticSdec(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[1];
  const invalid = { kind: 'format', directory: key, url: TX_SDEC_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  $('script, style, nav, header, footer').remove();

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let inRoster = false;
  let pendingName: string | null = null;

  $('h2, h3, h4, h5, h6, p').each((_, el) => {
    if ($(el).children('h2, h3, h4, h5, h6, p').length > 0) return;
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) return;

    if (tag !== 'p') {
      if (/SDEC\s+and\s+DNC\s+Members/iu.test(text)) {
        inRoster = true;
        pendingName = null;
      } else if (/Meeting\s+Materials|Public\s+Records/iu.test(text)) {
        inRoster = false;
        pendingName = null;
      }
      return;
    }

    if (!inRoster) return;
    if (text.length > 90) {
      pendingName = null;
      return;
    }

    if (TX_SEAT_PATTERN.test(text) && pendingName) {
      const holder = cleanPartyHolder(stripContactText(pendingName));
      pendingName = null;
      if (!holder) return;

      const isDnc = /^DNC\s+Member$/iu.test(text);
      const seat = text;
      const officeTitle = isDnc
        ? 'DNC Member'
        : `State Democratic Executive Committee Member, ${seat}`;
      const role = isDnc ? 'DNC Member' : 'SDEC Member';
      const dedupe = `${seat}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) return;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: { state: 'TX', kind: null, name: 'Texas Democratic Party', county: null },
        officeTitle,
        bodyName: 'Texas State Democratic Executive Committee',
        seat,
        holder,
        role,
        party: 'democratic',
        selection: 'elected',
        bodyPage: TX_SDEC_URL,
        sourceUrl: TX_SDEC_URL,
        quote: ['Texas Democratic Party', seat, holder.full].join(PARTY_SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
      return;
    }

    pendingName = text;
  });

  return finalizePartyRead(key, TX_SDEC_URL, candidates, 0);
}

// ============================================================================
// 3. North Carolina Democratic State Officers & DNC Members
// ============================================================================

const NC_OFFICER_PREFIXES = [
  'Assoc. of County Chairs President',
  'Association of County Chairs President',
  'First Vice Chair',
  'Second Vice Chair',
  'Third Vice Chair',
  'Fourth Vice Chair',
  'Vice Chair',
  'Chair',
  'Secretary',
  'Treasurer',
] as const;

export function parseNcDemocraticOfficers(
  officersHtml: string,
  dncHtml: string,
  day: string,
): DirectoryRead {
  const key = SOURCE_IDS[2];
  const invalid = { kind: 'format', directory: key, url: NC_DEM_OFFICERS_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  const $off = load(officersHtml);
  $off('h4').each((_, el) => {
    const raw = words($off(el).text());
    const prefix = NC_OFFICER_PREFIXES.find((p) =>
      raw.toLowerCase().startsWith(p.toLowerCase() + ' '),
    );
    if (!prefix) return;
    const nameRaw = words(raw.slice(prefix.length));
    const holder = cleanPartyHolder(nameRaw);
    if (!holder) return;
    const dedupe = `${prefix}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: { state: 'NC', kind: null, name: 'North Carolina Democratic Party', county: null },
      officeTitle: prefix,
      bodyName: 'North Carolina Democratic Party State Executive Committee',
      seat: prefix,
      holder,
      role: prefix,
      party: 'democratic',
      selection: 'elected',
      bodyPage: NC_DEM_OFFICERS_URL,
      sourceUrl: NC_DEM_OFFICERS_URL,
      quote: ['North Carolina Democratic Party', prefix, holder.full].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  const $dnc = load(dncHtml);
  $dnc('h5').each((_, el) => {
    const holder = cleanPartyHolder(words($dnc(el).text()));
    if (!holder) return;
    const dedupe = `DNC Member|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: { state: 'NC', kind: null, name: 'North Carolina Democratic Party', county: null },
      officeTitle: 'DNC Member',
      bodyName: 'North Carolina Democratic Party State Executive Committee',
      seat: 'Democratic National Committee',
      holder,
      role: 'DNC Member',
      party: 'democratic',
      selection: 'elected',
      bodyPage: NC_DEM_DNC_URL,
      sourceUrl: NC_DEM_DNC_URL,
      quote: ['North Carolina Democratic Party', 'DNC Member', holder.full].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;
  return {
    kind: 'ok',
    directory: key,
    rows,
    counts: countsOf(rows, 2, droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

// ============================================================================
// 4. North Carolina Republican State Party Officers & RNC Members
// ============================================================================

export function parseNcRepublicanOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[3];
  const invalid = { kind: 'format', directory: key, url: NC_GOP_OFFICERS_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  $('h4.directory-card-name').each((_, el) => {
    const rawName = words($(el).text());
    const normalizedName = rawName === rawName.toLowerCase() ? rawName.toUpperCase() : rawName;
    const holder = cleanPartyHolder(normalizedName);
    if (!holder) return;

    const card = $(el).closest('[class*="directory-card"]').parent();
    const cardText = words(card.text()).replace(rawName, '').trim();
    const titleM =
      /(Chairman|Chairwoman|Chair|Vice\s+Chair(?:man|woman)?|National\s+Committee\s*(?:man|woman)|Secretary|Treasurer)/iu.exec(
        cardText,
      );
    const role = titleM?.[1]
      ? words(titleM[1]).replace(/Committee\s+Woman/iu, 'Committeewoman')
      : 'State Party Officer';
    const dedupe = `${role}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: { state: 'NC', kind: null, name: 'North Carolina Republican Party', county: null },
      officeTitle: role,
      bodyName: 'North Carolina Republican Party Executive Committee',
      seat: role,
      holder,
      role,
      party: 'republican',
      selection: 'elected',
      bodyPage: NC_GOP_OFFICERS_URL,
      sourceUrl: NC_GOP_OFFICERS_URL,
      quote: ['North Carolina Republican Party', role, holder.full].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  return finalizePartyRead(key, NC_GOP_OFFICERS_URL, candidates, 0);
}

// ============================================================================
// 5. Colorado Democratic County Chairs (coloradodems.org/ourcounties)
// ============================================================================

function splitCoChairNames(raw: string): string[] {
  const cleaned = stripContactText(raw).replace(/^[-–—:\s]+|[-–—:\s]+$/gu, '');
  if (!cleaned || /^[-–—]+$/u.test(cleaned)) return [];
  const sharedM = /^([A-Z][a-z]+)\s+(?:and|&)\s+([A-Z][a-z]+)\s+([A-Z][A-Za-z'-]+)$/u.exec(cleaned);
  if (sharedM?.[1] && sharedM[2] && sharedM[3]) {
    return [`${sharedM[1]} ${sharedM[3]}`, `${sharedM[2]} ${sharedM[3]}`];
  }
  return cleaned
    .split(/\s*(?:,|\/|\band\b|&)\s*/iu)
    .map((s) => words(s))
    .filter(Boolean);
}

export function parseCoDemocraticCountyChairs(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[4];
  const invalid = { kind: 'format', directory: key, url: CO_DEM_COUNTIES_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let vacant = 0;

  let currentCounty: string | null = null;
  $('p.sqsrte-large, p.sqsrte-small').each((_, el) => {
    const cls = $(el).attr('class') ?? '';
    const text = words($(el).text());
    if (!text) return;

    if (cls.includes('sqsrte-large')) {
      if (
        /^(?:OUR COUNTIES|Contact Us|Rules|Click on|Donate|About|Take Action)/iu.test(text) ||
        text.length > 35
      ) {
        currentCounty = null;
        return;
      }
      currentCounty = titleCasePlace(text.replace(/\s+County$/iu, ''));
      return;
    }

    if (!currentCounty) return;
    const cm = /^(Co-?Chairs?|Chairs?)\s*:\s*(.*)$/iu.exec(text);
    if (!cm?.[1]) return;
    const roleLabel = /^co-?/iu.test(cm[1]) ? 'Co-Chair' : 'Chair';
    const names = splitCoChairNames(cm[2] ?? '');
    if (!names.length) {
      vacant++;
      return;
    }

    for (const rawName of names) {
      const holder = cleanPartyHolder(rawName);
      if (!holder) continue;
      const dedupe = `${currentCounty}|${partyPersonId(holder)}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);

      const row = directoryRow({
        directory: key,
        unit: {
          state: 'CO',
          kind: null,
          name: `${currentCounty} County Democratic Party`,
          county: `${currentCounty} County`,
        },
        officeTitle: 'County Democratic Party Chair',
        bodyName: `${currentCounty} County Democratic Party`,
        seat: `${currentCounty} County`,
        holder,
        role: roleLabel,
        party: 'democratic',
        selection: 'elected',
        bodyPage: CO_DEM_COUNTIES_URL,
        sourceUrl: CO_DEM_COUNTIES_URL,
        quote: [
          'Colorado Democratic Party',
          `${currentCounty} County ${roleLabel}`,
          holder.full,
        ].join(PARTY_SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  });

  return finalizePartyRead(key, CO_DEM_COUNTIES_URL, candidates, vacant);
}

// ============================================================================
// 6. Colorado Democratic State Officers, Appointed Officers & DNC Members
// ============================================================================

export function parseCoDemocraticOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[5];
  const invalid = { kind: 'format', directory: key, url: CO_DEM_PEOPLE_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  type Section = 'officers' | 'appointed' | 'dnc' | 'staff' | null;
  const state: { section: Section; pendingName: string | null } = {
    section: null,
    pendingName: null,
  };

  const flushDnc = (name: string, subtitle?: string) => {
    const holder = cleanPartyHolder(name);
    if (!holder) return;
    const role = subtitle ? titleCasePlace(subtitle) : 'DNC Member';
    const pid = partyPersonId(holder);
    if (seen.has(`person|${pid}`)) return;
    seen.add(`person|${pid}`);
    const row = directoryRow({
      directory: key,
      unit: { state: 'CO', kind: null, name: 'Colorado Democratic Party', county: null },
      officeTitle: 'DNC Member',
      bodyName: 'Colorado Democratic Party State Central Committee',
      seat: 'Democratic National Committee',
      holder,
      role,
      party: 'democratic',
      selection: 'elected',
      bodyPage: CO_DEM_PEOPLE_URL,
      sourceUrl: CO_DEM_PEOPLE_URL,
      quote: ['Colorado Democratic Party', 'DNC Member', holder.full].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  };

  $('p, h2.list-item-content__title, h2').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const cls = $(el).attr('class') ?? '';
    const text = words($(el).text());
    if (!text) return;

    if (tag === 'p' && /^State Officers$/iu.test(text)) {
      state.pendingName = null;
      state.section = 'officers';
      return;
    }
    if (tag === 'p' && /^APPOINTED OFFICERS$/iu.test(text)) {
      state.pendingName = null;
      state.section = 'appointed';
      return;
    }
    if (tag === 'p' && /^CDP Staff$/iu.test(text)) {
      state.pendingName = null;
      state.section = 'staff';
      return;
    }
    if (tag === 'p' && /^DNC Members$/iu.test(text)) {
      state.pendingName = null;
      state.section = 'dnc';
      return;
    }
    if (tag === 'h2' && !cls.includes('list-item-content__title')) {
      if (state.section === 'dnc' && state.pendingName) flushDnc(state.pendingName);
      state.pendingName = null;
      state.section = null;
      return;
    }

    if (state.section === 'staff' || state.section === null) return;

    if (cls.includes('list-item-content__title')) {
      if (state.section === 'dnc' && state.pendingName) {
        flushDnc(state.pendingName);
      }
      state.pendingName = text;
      return;
    }

    if (tag === 'p' && state.pendingName) {
      if (state.section === 'dnc') {
        flushDnc(state.pendingName, text);
        state.pendingName = null;
        return;
      }
      const holder = cleanPartyHolder(state.pendingName);
      state.pendingName = null;
      if (!holder) return;
      const role = titleCasePlace(text);
      const pid = partyPersonId(holder);
      if (seen.has(`${role}|${pid}`)) return;
      seen.add(`${role}|${pid}`);
      seen.add(`person|${pid}`);

      const row = directoryRow({
        directory: key,
        unit: { state: 'CO', kind: null, name: 'Colorado Democratic Party', county: null },
        officeTitle: role,
        bodyName: 'Colorado Democratic Party State Central Committee',
        seat: role,
        holder,
        role,
        party: 'democratic',
        selection: state.section === 'appointed' ? 'appointed' : 'elected',
        bodyPage: CO_DEM_PEOPLE_URL,
        sourceUrl: CO_DEM_PEOPLE_URL,
        quote: ['Colorado Democratic Party', role, holder.full].join(PARTY_SEP),
        readOn: day,
      });
      if (!rowCarriesContact(row)) candidates.push(row);
    }
  });
  if (state.section === 'dnc' && state.pendingName) flushDnc(state.pendingName);

  return finalizePartyRead(key, CO_DEM_PEOPLE_URL, candidates, 0);
}

// ============================================================================
// 7. Democratic Party of New Mexico — County Chairs & Vice Chairs
// ============================================================================

export function parseNmDemocraticCountyOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[6];
  const invalid = { kind: 'format', directory: key, url: NM_DEM_COUNTIES_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  $('a[href^="mailto:"], a[href^="tel:"], span.__cf_email__, a[href*="email-protection"]').remove();

  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentCounty: string | null = null;
  let currentRole: 'Chair' | 'Vice Chair' = 'Chair';

  $('h2, p').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const raw = words($(el).text());
    if (!raw) return;

    if (tag === 'h2') {
      const cm = /^(.+?)\s+County$/iu.exec(raw);
      if (cm?.[1]) {
        currentCounty = titleCasePlace(cm[1]);
        currentRole = 'Chair';
      } else {
        currentCounty = null;
      }
      return;
    }

    if (!currentCounty) return;
    const stripped = stripContactText(raw).replace(/^[,;:\-–—\s]+|[,;:\-–—\s]+$/gu, '');
    if (!stripped) return;

    if (/^Chair$/iu.test(stripped)) {
      currentRole = 'Chair';
      return;
    }
    if (/^Vice\s+Chair$/iu.test(stripped)) {
      currentRole = 'Vice Chair';
      return;
    }

    let role = currentRole;
    let nameCandidate = stripped;
    const prefM = /^(Vice\s+Chair|Chair)\s*[:\-–—]?\s+(.+)$/iu.exec(stripped);
    if (prefM?.[1] && prefM[2]) {
      role = /vice/iu.test(prefM[1]) ? 'Vice Chair' : 'Chair';
      nameCandidate = words(prefM[2]);
    }

    if (
      nameCandidate.split(' ').length > 5 ||
      /County|Check out|enable JavaScript/iu.test(nameCandidate)
    ) {
      return;
    }
    const holder = cleanPartyHolder(nameCandidate);
    if (!holder) return;

    const dedupe = `${currentCounty}|${role}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: {
        state: 'NM',
        kind: null,
        name: `${currentCounty} County Democratic Party`,
        county: `${currentCounty} County`,
      },
      officeTitle: `County Democratic Party ${role}`,
      bodyName: `${currentCounty} County Democratic Party`,
      seat: `${currentCounty} County — ${role}`,
      holder,
      role,
      party: 'democratic',
      selection: 'elected',
      bodyPage: NM_DEM_COUNTIES_URL,
      sourceUrl: NM_DEM_COUNTIES_URL,
      quote: [
        'Democratic Party of New Mexico',
        `${currentCounty} County ${role}`,
        holder.full,
      ].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  return finalizePartyRead(key, NM_DEM_COUNTIES_URL, candidates, 0);
}

// ============================================================================
// 8. New Hampshire Democratic Party — State Officers & DNC Members
// ============================================================================

export function parseNhDemocraticOfficers(html: string, day: string): DirectoryRead {
  const key = SOURCE_IDS[7];
  const invalid = { kind: 'format', directory: key, url: NH_DEM_OFFICERS_URL } as const;
  if (!statePartyBatch23Period(day)) return invalid;

  const $ = load(html);
  const candidates: DirectoryRow[] = [];
  const seen = new Set<string>();

  let inOfficers = false;
  let pendingName: string | null = null;

  $('h2, h3').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    const text = words($(el).text());
    if (!text) return;

    if (tag === 'h2') {
      if (/^OUR OFFICERS$/iu.test(text)) {
        inOfficers = true;
        pendingName = null;
      } else if (/STAFF/iu.test(text)) {
        inOfficers = false;
        pendingName = null;
      }
      return;
    }

    if (!inOfficers) return;
    if (!pendingName) {
      pendingName = text;
      return;
    }

    const holder = cleanPartyHolder(pendingName);
    const role = titleCasePlace(text).replace(/\b(Dnc|Rnc)\b/gu, (m) => m.toUpperCase());
    pendingName = null;
    if (!holder || !role) return;

    const dedupe = `${role}|${partyPersonId(holder)}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const row = directoryRow({
      directory: key,
      unit: { state: 'NH', kind: null, name: 'New Hampshire Democratic Party', county: null },
      officeTitle: role,
      bodyName: 'New Hampshire Democratic Party State Committee',
      seat: role,
      holder,
      role,
      party: 'democratic',
      selection: 'elected',
      bodyPage: NH_DEM_OFFICERS_URL,
      sourceUrl: NH_DEM_OFFICERS_URL,
      quote: ['New Hampshire Democratic Party', role, holder.full].join(PARTY_SEP),
      readOn: day,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  });

  return finalizePartyRead(key, NH_DEM_OFFICERS_URL, candidates, 0);
}

// ============================================================================
// Live Readers (all transientStream: true via streamDocumentBytes / fetchPdfPages)
// ============================================================================

async function fetchHtml(
  ctx: RunContext,
  key: (typeof SOURCE_IDS)[number],
  state: string,
  url: string,
): Promise<
  | { readonly ok: true; readonly html: string }
  | { readonly ok: false; readonly read: DirectoryRead }
> {
  const res = await streamDocumentBytes(ctx, key, state, url, 4_000_000);
  if (!res.ok) return res;
  return { ok: true, html: new TextDecoder().decode(res.bytes) };
}

export async function readLaDemocraticStateCentralCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[0];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: LA_DSCC_PAGE };
  }
  const landing = await fetchHtml(ctx, key, 'LA', LA_DSCC_PAGE);
  if (!landing.ok) return landing.read;
  const pdfUrl = findLaDsccPdfUrl(landing.html);
  if (!pdfUrl) return { kind: 'not_found', directory: key, url: LA_DSCC_PAGE };
  const pdf = await fetchPdfPages(ctx, key, 'LA', pdfUrl);
  if (!pdf.ok) return pdf.read;
  return parseLaDsccPdfPages(pdf.pages, pdfUrl, ctx.today);
}

export async function readTxDemocraticStateExecutiveCommittee(
  ctx: RunContext,
): Promise<DirectoryRead> {
  const key = SOURCE_IDS[1];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: TX_SDEC_URL };
  }
  const res = await fetchHtml(ctx, key, 'TX', TX_SDEC_URL);
  if (!res.ok) return res.read;
  return parseTxDemocraticSdec(res.html, ctx.today);
}

export async function readNcDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[2];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NC_DEM_OFFICERS_URL };
  }
  const off = await fetchHtml(ctx, key, 'NC', NC_DEM_OFFICERS_URL);
  if (!off.ok) return off.read;
  const dnc = await fetchHtml(ctx, key, 'NC', NC_DEM_DNC_URL);
  if (!dnc.ok) return dnc.read;
  return parseNcDemocraticOfficers(off.html, dnc.html, ctx.today);
}

export async function readNcRepublicanOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[3];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NC_GOP_OFFICERS_URL };
  }
  const res = await fetchHtml(ctx, key, 'NC', NC_GOP_OFFICERS_URL);
  if (!res.ok) return res.read;
  return parseNcRepublicanOfficers(res.html, ctx.today);
}

export async function readCoDemocraticCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[4];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CO_DEM_COUNTIES_URL };
  }
  const res = await fetchHtml(ctx, key, 'CO', CO_DEM_COUNTIES_URL);
  if (!res.ok) return res.read;
  return parseCoDemocraticCountyChairs(res.html, ctx.today);
}

export async function readCoDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[5];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: CO_DEM_PEOPLE_URL };
  }
  const res = await fetchHtml(ctx, key, 'CO', CO_DEM_PEOPLE_URL);
  if (!res.ok) return res.read;
  return parseCoDemocraticOfficers(res.html, ctx.today);
}

export async function readNmDemocraticCountyOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[6];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NM_DEM_COUNTIES_URL };
  }
  const res = await fetchHtml(ctx, key, 'NM', NM_DEM_COUNTIES_URL);
  if (!res.ok) return res.read;
  return parseNmDemocraticCountyOfficers(res.html, ctx.today);
}

export async function readNhDemocraticOfficers(ctx: RunContext): Promise<DirectoryRead> {
  const key = SOURCE_IDS[7];
  if (!statePartyBatch23Period(ctx.today)) {
    return { kind: 'not_found', directory: key, url: NH_DEM_OFFICERS_URL };
  }
  const res = await fetchHtml(ctx, key, 'NH', NH_DEM_OFFICERS_URL);
  if (!res.ok) return res.read;
  return parseNhDemocraticOfficers(res.html, ctx.today);
}
