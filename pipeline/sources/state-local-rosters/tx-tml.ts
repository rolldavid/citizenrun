// Texas sitting municipal elected officials (Mayors, Mayors Pro Tem, Council Members, Aldermen,
// City Commissioners, and City Representatives) across Texas cities, towns, and villages from the
// Texas Municipal League City Officials Directory
// (`https://members.tml.org/Online/Directories/TML-Directory-Officials.aspx`).
//
// The public directory opens without sign-in and supports multi-title filtering over ASP.NET
// WebForms postbacks (500 rows per page, sorted by the unique record column so pages do not
// repeat). Only municipality name, elected office title, optional seat label/role, and incumbent
// name are kept; appointed staff (City Manager, City Secretary, Police Chief, City Attorney,
// Finance Director, etc.), vacant seats, and every email, phone, fax, and street address field
// are stripped immediately in memory and every output row passes `cleanRows`.
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type {
  DirectoryRead,
  DirectoryRow,
  DirectorySource,
  DirectoryUnitKind,
  FetchFailure,
} from './types.ts';

export const SOURCE_IDS = ['tx-tml-municipal-officials'] as const;

export const TX_TML_URL = 'https://members.tml.org/Online/Directories/TML-Directory-Officials.aspx';

/** Title codes in the TML Official Title filter corresponding to elected municipal offices. */
export const TX_TML_ELECTED_TITLE_CODES = [
  'AAAA', // Mayor
  'AB01', // Mayor Pro Tem
  'AB02', // Deputy Mayor Pro Tem
  'ABAB', // Alderman
  'ABAC', // Commissioner
  'ABAD', // Council Member
  'ABRN', // City Representative
] as const;

export const TX_TML_MUNICIPAL: DirectorySource = {
  key: 'tx-tml-municipal-officials',
  state: 'TX',
  name: 'Texas Municipal League City Officials Directory',
  publisher: 'Texas Municipal League',
  url: TX_TML_URL,
  hosts: ['members.tml.org'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.tml.org/124/Privacy-Policy',
    sentence:
      'Public municipal officials directory opens without sign-in; robots.txt allows /Online/Directories and only municipality name, elected title, and official name are retained.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role', 'selection'],
  notes:
    'Texas Municipal League public directory filtered to elected municipal offices (Mayor, Mayor Pro Tem, Deputy Mayor Pro Tem, Council Member, Alderman, Commissioner, City Representative) across Texas municipalities. Appointed staff, vacancies, and all contact columns are dropped immediately in memory.',
};

const MAX_PAGE_BYTES = 12_000_000;
const MAX_PAGES = 30;
const IsoDateSchema = z.iso.date();

const NON_INCUMBENT_RE =
  /\b(?:vacan\w*|unfilled|open\s+seat|open|tbd|tba|pending|none|n\/a|unknown|to\s+be\s+(?:determined|announced|filled)|position\s+vacant|seat\s+vacant|utility\s+board|no\s+incumbent|retired|former|resigned|deceased)\b/iu;

const STAFF_OR_APPOINTED_TITLE_RE =
  /\b(?:city\s+manager|assistant\s+city\s+manager|deputy\s+city\s+manager|city\s+administrator|assistant\s+administrator|city\s+secretary|deputy\s+city\s+secretary|assistant\s+city\s+secretary|city\s+clerk|deputy\s+clerk|city\s+attorney|assistant\s+city\s+attorney|city\s+prosecutor|police\s+chief|chief\s+of\s+police|fire\s+chief|fire\s+marshal|finance\s+director|chief\s+financial\s+officer|cfo|public\s+works|municipal\s+(?:court\s+)?judge|associate\s+judge|presiding\s+judge|court\s+clerk|court\s+administrator|human\s+resources|hr\s+director|planning\s+(?:and\s+zoning\s+)?(?:director|commissioner|member)|zoning\s+commissioner|economic\s+development|parks\s+(?:and\s+recreation\s+)?director|library\s+director|city\s+engineer|building\s+official|building\s+inspector|code\s+enforcement|utility\s+(?:board|director|manager)|water\s+(?:board|director|superintendent)|tax\s+assessor|city\s+marshal|city\s+treasurer|city\s+controller|city\s+auditor|emergency\s+management|communications\s+director|it\s+director|information\s+technology|director|manager|administrator|secretary|attorney|counsel|police|sheriff|constable|firefighter|engineer|inspector|coordinator|superintendent|supervisor|analyst|specialist|technician|planner|staff|employee|assistant\s+to\s+the\s+mayor|mayor'?s\s+office)\b/iu;

const NON_MUNICIPAL_ORG_RE =
  /\b(?:utility\s+board|water\s+(?:district|supply|authority)|municipal\s+utility\s+district|mud\b|independent\s+school\s+district|\bisd\b|county\s+of\b|regional\s+council|council\s+of\s+governments|economic\s+development\s+corp|housing\s+authority|hospital\s+district)\b/iu;

const SEAT_RE =
  /\b(At[- ]Large(?:\s+(?:Place|Position|Seat)\s+[0-9A-Za-z]+)?|Place\s+[0-9A-Za-z]+|District\s+[0-9A-Za-z]+|Ward\s+[0-9A-Za-z]+|Position\s+[0-9A-Za-z]+|Seat\s+[0-9A-Za-z]+|Precinct\s+[0-9A-Za-z]+)\b/iu;

const CONTACT_HEADER_RE =
  /\b(?:email|e-mail|mail|phone|tel|telephone|cell|mobile|fax|address|street|po\s*box|p\.o\.|zip|postal|web\s*site|url|contact)\b/iu;

export type ClassifiedTmlTitle = {
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly seat: string | null;
  readonly role: string | null;
};

/**
 * Classifies a TML directory official title. Returns the normalized elected office metadata for
 * elected municipal offices (Mayor, Mayor Pro Tem, Deputy Mayor Pro Tem, Council Member, Alderman,
 * Commissioner, City Representative), or null for appointed/staff titles and unknown roles.
 */
export function classifyTmlTitle(rawTitle: string): ClassifiedTmlTitle | null {
  const title = words(rawTitle);
  if (title === '' || looksPersonal(title)) return null;
  if (NON_INCUMBENT_RE.test(title) || STAFF_OR_APPOINTED_TITLE_RE.test(title)) return null;

  const seatMatch = SEAT_RE.exec(title);
  const seat = seatMatch?.[1] ? words(seatMatch[1]).replace(/\bAt-Large\b/iu, 'At-Large') : null;

  if (/\bDeputy\s+Mayor\s+Pro[- ]?Tem\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Deputy Mayor Pro Tem',
    };
  }

  if (/\bMayor\s+Pro[- ]?Tem\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Mayor Pro Tem',
    };
  }

  if (/\bVice[- ]?Mayor\b/iu.test(title)) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: 'Vice Mayor',
    };
  }

  if (/^(?:City\s+)?Mayor(?:\s*[,/-]\s*(?:At[- ]Large|Place\s+\S+))?$/iu.test(title)) {
    return {
      officeTitle: 'Mayor',
      bodyName: 'City Council',
      seat: null,
      role: null,
    };
  }

  if (
    /\b(?:City\s+)?Council\s*Member\b|\bCouncilmember\b|\bCouncilperson\b|\bCouncilman\b|\bCouncilwoman\b|\bCouncil\s+Place\b|\bCity\s+Council\b/iu.test(
      title,
    )
  ) {
    return {
      officeTitle: 'Council Member',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  if (/\b(?:Alderman|Alderwoman|Alderperson)\b/iu.test(title)) {
    return {
      officeTitle: 'Alderman',
      bodyName: 'Board of Aldermen',
      seat,
      role: null,
    };
  }

  if (/^(?:City\s+)?Commissioner\b/iu.test(title)) {
    return {
      officeTitle: 'Commissioner',
      bodyName: 'City Commission',
      seat,
      role: null,
    };
  }

  if (/^(?:City\s+)?Representative\b/iu.test(title)) {
    return {
      officeTitle: 'City Representative',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  return null;
}

/** Normalizes a TML municipality label into unit name and kind, rejecting non-municipal bodies. */
export function normalizeTmlCity(rawCity: string): {
  readonly name: string;
  readonly kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'village'>;
} | null {
  let text = words(rawCity)
    .replace(/,\s*(?:TX|Texas)(?:\s+\d{5}(?:-\d{4})?)?$/iu, '')
    .trim();
  if (text === '' || looksPersonal(text) || /\d|@/u.test(text) || NON_MUNICIPAL_ORG_RE.test(text)) {
    return null;
  }

  let kind: Extract<DirectoryUnitKind, 'city' | 'town' | 'village'> = 'city';
  const prefixMatch = /^(City|Town|Village)\s+of\s+(.+)$/iu.exec(text);
  if (prefixMatch?.[1] && prefixMatch[2]) {
    kind = prefixMatch[1].toLowerCase() as Extract<DirectoryUnitKind, 'city' | 'town' | 'village'>;
    text = words(prefixMatch[2]);
  } else {
    const suffixMatch = /^(.+?),\s*(City|Town|Village)\s+of$/iu.exec(text);
    if (suffixMatch?.[1] && suffixMatch[2]) {
      kind = suffixMatch[2].toLowerCase() as Extract<
        DirectoryUnitKind,
        'city' | 'town' | 'village'
      >;
      text = words(suffixMatch[1]);
    } else {
      const trailingKind = /^(.+?)\s+(City|Town|Village)$/iu.exec(text);
      if (
        trailingKind?.[1] &&
        trailingKind[2] &&
        !/^(?:Bay|Big|Bridge|Center|Copperas|Garden|Iowa|Junction|League|Lumber|Missouri|Morgan|New|Oil|Port|Prairie|Rio|River|Royse|Star|Sun|Temple|Texas|Trophy|Universal|Waskom|West|White|Wood)$/iu.test(
          trailingKind[1],
        )
      ) {
        const suffixKind = trailingKind[2].toLowerCase();
        if (suffixKind === 'town' || suffixKind === 'village') {
          kind = suffixKind;
          text = words(trailingKind[1]);
        }
      }
    }
  }

  if (text === '' || !/^[\p{L}][\p{L}.'& -]{0,80}$/u.test(text)) return null;
  return { name: text, kind };
}

function cleanTmlName(rawName: string): string | null {
  let cleaned = words(rawName)
    .replace(
      /^(?:Hon\.?|Honorable|Mayor|Councilmember|Council\s+Member|Alderman|Commissioner|Dr\.?|Rev\.?|Mr\.?|Mrs\.?|Ms\.?)\s+/iu,
      '',
    )
    .replace(/\s+,/gu, ',')
    .replace(/,\s*$/u, '')
    .trim();

  if (cleaned === '' || looksPersonal(cleaned) || /\d|@/u.test(cleaned)) return null;
  if (NON_INCUMBENT_RE.test(cleaned)) return null;

  // Handle "Last, First Middle" format when not a generational suffix (e.g. "Rivera, Alex").
  const commaParts = cleaned.split(',').map((p) => words(p));
  if (
    commaParts.length === 2 &&
    commaParts[0] &&
    commaParts[1] &&
    !/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(commaParts[1])
  ) {
    cleaned = `${commaParts[1]} ${commaParts[0]}`;
  }

  return cleaned;
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

export type TmlWebFormState = {
  readonly actionUrl: string;
  readonly hiddenFields: Readonly<Record<string, string>>;
  readonly titleSelectName: string | null;
  readonly findButtonName: string | null;
  readonly findButtonValue: string;
  readonly sortPostback: { readonly target: string; readonly argument: string } | null;
  readonly nextPagePostback: { readonly target: string; readonly argument: string } | null;
  readonly totalCount: number | null;
};

const POSTBACK_RE = /__doPostBack\(\s*['"]([^'"]+)['"]\s*,\s*['"]([^'"]*)['"]\s*\)/u;

/** Extracts ASP.NET WebForms hidden fields, title filter select, sort link, and pager link. */
export function extractTmlWebForm(
  html: string,
  baseUrl: string = TX_TML_URL,
): TmlWebFormState | null {
  const $ = load(html);
  const form = $('form').first();
  if (form.length === 0) return null;

  const actionAttr = form.attr('action');
  let actionUrl = baseUrl;
  if (actionAttr) {
    try {
      actionUrl = new URL(actionAttr, baseUrl).toString();
    } catch {
      return null;
    }
  }

  const hiddenFields: Record<string, string> = {};
  for (const input of form.find('input[type="hidden"][name]').toArray()) {
    const name = $(input).attr('name');
    if (!name) continue;
    hiddenFields[name] = $(input).attr('value') ?? '';
  }

  // Locate the multi-select Official Title box containing the elected title codes.
  let titleSelectName: string | null = null;
  for (const sel of form.find('select[name]').toArray()) {
    const name = $(sel).attr('name') ?? '';
    const optionValues = new Set(
      $(sel)
        .find('option')
        .toArray()
        .map((opt) => ($(opt).attr('value') ?? '').trim().toUpperCase()),
    );
    if (
      optionValues.has('AAAA') ||
      optionValues.has('ABAD') ||
      /title/iu.test(name) ||
      /title/iu.test($(sel).attr('id') ?? '')
    ) {
      titleSelectName = name;
      break;
    }
  }

  // Locate the Find submit control.
  let findButtonName: string | null = null;
  let findButtonValue = 'Find';
  const findBtn = form
    .find('input[type="submit"][name], button[type="submit"][name]')
    .toArray()
    .find((el) => {
      const val = words($(el).attr('value') ?? $(el).text());
      const name = $(el).attr('name') ?? '';
      return /\bfind\b|\bsearch\b/iu.test(val) || /submit|find|search/iu.test(name);
    });
  if (findBtn) {
    findButtonName = $(findBtn).attr('name') ?? null;
    findButtonValue = words($(findBtn).attr('value') ?? $(findBtn).text()) || 'Find';
  }

  // Locate the Hidden column sort link (`__doPostBack(...)`).
  let sortPostback: { readonly target: string; readonly argument: string } | null = null;
  for (const link of form.find('th a, thead a').toArray()) {
    const text = words($(link).text());
    const href = $(link).attr('href') ?? $(link).attr('onclick') ?? '';
    if (!/^hidden$/iu.test(text) && !/\b(?:id|record)\b/iu.test(text)) continue;
    const match = POSTBACK_RE.exec(href);
    if (match?.[1]) {
      sortPostback = { target: match[1], argument: match[2] ?? '' };
      break;
    }
  }

  // Locate the Next Page control (link or submit button).
  let nextPagePostback: { readonly target: string; readonly argument: string } | null = null;
  for (const el of form.find('a, input[type="submit"], button').toArray()) {
    const label = words(
      $(el).attr('title') ?? $(el).attr('alt') ?? $(el).attr('value') ?? $(el).text(),
    );
    if (!/\bnext\s+page\b|^next$|^>$/iu.test(label)) continue;
    if ($(el).is('[disabled]') || /\bdisabled\b/iu.test($(el).attr('class') ?? '')) continue;
    const href = $(el).attr('href') ?? $(el).attr('onclick') ?? '';
    const match = POSTBACK_RE.exec(href);
    if (match?.[1]) {
      nextPagePostback = { target: match[1], argument: match[2] ?? '' };
      break;
    }
    const name = $(el).attr('name');
    if (name) {
      nextPagePostback = { target: name, argument: '' };
      break;
    }
  }

  const bodyText = words($.text());
  const totalMatch =
    /\b(?:of|total(?:\s+records?)?:?)\s+([0-9,]{1,7})\s*(?:results?|records?|items?|officials?)?\b/iu.exec(
      bodyText,
    );
  const totalCount = totalMatch?.[1] ? Number(totalMatch[1].replace(/,/gu, '')) : null;

  return {
    actionUrl,
    hiddenFields,
    titleSelectName,
    findButtonName,
    findButtonValue,
    sortPostback,
    nextPagePostback,
    totalCount: Number.isFinite(totalCount) ? totalCount : null,
  };
}

/** Builds a URL-encoded WebForms POST payload from hidden fields plus requested control values. */
export function buildTmlPostBody(
  form: TmlWebFormState,
  opts: {
    readonly titleCodes?: readonly string[];
    readonly clickFind?: boolean;
    readonly postback?: { readonly target: string; readonly argument: string } | null;
  },
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(form.hiddenFields)) {
    params.set(k, v);
  }
  if (opts.titleCodes && form.titleSelectName) {
    params.delete(form.titleSelectName);
    for (const code of opts.titleCodes) {
      params.append(form.titleSelectName, code);
    }
  }
  if (opts.postback) {
    params.set('__EVENTTARGET', opts.postback.target);
    params.set('__EVENTARGUMENT', opts.postback.argument);
  } else if (opts.clickFind && form.findButtonName) {
    params.set(form.findButtonName, form.findButtonValue);
  }
  return params.toString();
}

export type ParsedTmlPage = {
  readonly rows: readonly DirectoryRow[];
  readonly recordIds: readonly string[];
  readonly skippedStaff: number;
  readonly skippedVacant: number;
  readonly unread: readonly string[];
  readonly foundTable: boolean;
};

type ColumnMap = {
  readonly nameIdx: number;
  readonly titleIdx: number;
  readonly cityIdx: number;
  readonly countyIdx: number;
  readonly idIdx: number;
};

function detectColumns(headers: readonly string[]): ColumnMap | null {
  let nameIdx = -1;
  let titleIdx = -1;
  let cityIdx = -1;
  let countyIdx = -1;
  let idIdx = -1;

  for (let i = 0; i < headers.length; i += 1) {
    const h = headers[i] ?? '';
    if (CONTACT_HEADER_RE.test(h)) continue;
    if (idIdx < 0 && /^(?:hidden|record(?:\s*id)?|id)$/iu.test(h)) {
      idIdx = i;
    } else if (
      nameIdx < 0 &&
      /^(?:full\s+name|official(?:\s+name)?|name|member(?:\s+name)?)$/iu.test(h)
    ) {
      nameIdx = i;
    } else if (titleIdx < 0 && /^(?:official\s+title|title|office|position)$/iu.test(h)) {
      titleIdx = i;
    } else if (
      cityIdx < 0 &&
      /^(?:city|municipality|city\s*\/\s*town|organization|company|jurisdiction)$/iu.test(h)
    ) {
      cityIdx = i;
    } else if (countyIdx < 0 && /^county$/iu.test(h)) {
      countyIdx = i;
    }
  }

  if (nameIdx < 0 || titleIdx < 0 || cityIdx < 0) return null;
  return { nameIdx, titleIdx, cityIdx, countyIdx, idIdx };
}

/**
 * Parses one HTML page from the Texas Municipal League City Officials Directory.
 * Strips all contact columns and PII immediately in memory; retains only municipality name,
 * elected municipal title, optional seat/role, and official name.
 */
export function parseTmlOfficialsPage(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): ParsedTmlPage {
  if (!IsoDateSchema.safeParse(source.readOn).success) {
    return {
      rows: [],
      recordIds: [],
      skippedStaff: 0,
      skippedVacant: 0,
      unread: [],
      foundTable: false,
    };
  }

  const $ = load(html);
  const rows: DirectoryRow[] = [];
  const recordIds: string[] = [];
  const unread: string[] = [];
  let skippedStaff = 0;
  let skippedVacant = 0;
  let foundTable = false;

  for (const table of $('table').toArray()) {
    const trList = $(table).find('tr').toArray();
    let cols: ColumnMap | null = null;

    for (const tr of trList) {
      const ths = $(tr).children('th').toArray();
      if (ths.length >= 3) {
        const headers = ths.map((cell) => words($(cell).text()));
        const detected = detectColumns(headers);
        if (detected !== null) {
          cols = detected;
          foundTable = true;
          continue;
        }
      }

      const tds = $(tr).children('td').toArray();
      if (tds.length < 3) continue;

      if (cols === null) {
        const candidateHeaders = tds.map((cell) => words($(cell).text()));
        const detected = detectColumns(candidateHeaders);
        if (detected !== null) {
          cols = detected;
          foundTable = true;
          continue;
        }
        continue;
      }

      const cellText = (idx: number): string => {
        const el = idx >= 0 ? tds[idx] : undefined;
        return el ? words($(el).text()) : '';
      };
      const rawName = cellText(cols.nameIdx);
      const rawTitle = cellText(cols.titleIdx);
      const rawCity = cellText(cols.cityIdx);
      const rawCounty = cellText(cols.countyIdx).replace(/\s+County$/iu, '');
      const rawId = cellText(cols.idIdx);

      if (rawName === '' && rawTitle === '' && rawCity === '') continue;

      if (rawId !== '' && /^\d{1,12}$/u.test(rawId)) {
        recordIds.push(rawId);
      }

      if (NON_INCUMBENT_RE.test(rawName) || NON_INCUMBENT_RE.test(rawTitle)) {
        skippedVacant += 1;
        continue;
      }

      if (STAFF_OR_APPOINTED_TITLE_RE.test(rawTitle)) {
        skippedStaff += 1;
        continue;
      }

      const classified = classifyTmlTitle(rawTitle);
      if (classified === null) {
        if (rawTitle !== '' && !looksPersonal(rawTitle) && !looksPersonal(rawCity)) {
          unread.push(`${rawCity} | ${rawTitle}`);
        }
        continue;
      }

      const unit = normalizeTmlCity(rawCity);
      if (unit === null) {
        if (rawCity !== '' && !looksPersonal(rawCity)) {
          unread.push(`${rawCity} | ${classified.officeTitle}`);
        }
        continue;
      }

      const cleanedName = cleanTmlName(rawName);
      if (cleanedName === null) {
        skippedVacant += 1;
        continue;
      }

      const parsedHolder = holderName(cleanedName);
      if (parsedHolder === null || hasUnsafeComma(cleanedName, parsedHolder)) {
        if (!looksPersonal(rawCity)) {
          unread.push(`${unit.name} | ${classified.officeTitle}`);
        }
        continue;
      }

      const county =
        rawCounty !== '' &&
        !looksPersonal(rawCounty) &&
        /^[\p{L}][\p{L}.' -]{1,35}$/u.test(rawCounty)
          ? rawCounty
          : null;

      const quoteParts = [
        `${unit.kind === 'town' ? 'Town' : unit.kind === 'village' ? 'Village' : 'City'} of ${unit.name}`,
        classified.role ?? classified.officeTitle,
        ...(classified.seat ? [classified.seat] : []),
        parsedHolder.full,
      ];

      rows.push(
        directoryRow({
          directory: TX_TML_MUNICIPAL.key,
          unit: {
            state: 'TX',
            name: unit.name,
            kind: unit.kind,
            county,
          },
          officeTitle: classified.officeTitle,
          bodyName: classified.bodyName,
          seat: classified.seat,
          holder: parsedHolder,
          role: classified.role,
          selection: 'elected',
          sourceUrl: source.sourceUrl,
          quote: quoteParts.join(' — '),
          readOn: source.readOn,
        }),
      );
    }
  }

  return { rows, recordIds, skippedStaff, skippedVacant, unread, foundTable };
}

/** Merges, deduplicates, and cleans rows across all fetched pages of the TML directory. */
export function parseTmlOfficialsPages(
  pages: readonly string[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): DirectoryRead {
  if (pages.length === 0 || !IsoDateSchema.safeParse(source.readOn).success) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: source.sourceUrl };
  }

  const deduped: DirectoryRow[] = [];
  const seenKeys = new Set<string>();
  const allUnread: string[] = [];
  let foundAnyTable = false;

  for (const html of pages) {
    const parsed = parseTmlOfficialsPage(html, source);
    if (parsed.foundTable) foundAnyTable = true;
    allUnread.push(...parsed.unread);
    for (const row of parsed.rows) {
      const holder = row.holder;
      const personKey = holder ? nameKey(holder.first, holder.last) : null;
      const key = [
        row.unit.kind ?? 'city',
        row.unit.name.toLowerCase(),
        (row.unit.county ?? '').toLowerCase(),
        (row.officeTitle ?? '').toLowerCase(),
        (row.seat ?? '').toLowerCase(),
        personKey ?? holder?.full.toLowerCase() ?? '',
      ].join('|');
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      deduped.push(row);
    }
  }

  if (!foundAnyTable || deduped.length === 0) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: source.sourceUrl };
  }

  deduped.sort(
    (a, b) =>
      byteOrder(a.unit.name.toLowerCase(), b.unit.name.toLowerCase()) ||
      byteOrder((a.unit.county ?? '').toLowerCase(), (b.unit.county ?? '').toLowerCase()) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full.toLowerCase() ?? '', b.holder?.full.toLowerCase() ?? ''),
  );

  const cleaned = cleanRows(deduped);
  const unreadLines = withoutContact(allUnread);
  if (cleaned.rows.length === 0) {
    return { kind: 'format', directory: TX_TML_MUNICIPAL.key, url: source.sourceUrl };
  }

  return {
    kind: 'ok',
    directory: TX_TML_MUNICIPAL.key,
    rows: cleaned.rows,
    counts: countsOf(cleaned.rows, pages.length, cleaned.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}

export type TmlHtmlFetch = (
  url: string,
  formBody?: string,
) => Promise<
  { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string } | FetchFailure
>;

async function fetchTmlHtmlViaFetcher(
  ctx: RunContext,
  url: string,
  formBody?: string,
): Promise<
  { readonly kind: 'ok'; readonly html: string; readonly finalUrl: string } | FetchFailure
> {
  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url,
      class: 'adapter',
      state: 'TX',
      maxBytes: MAX_PAGE_BYTES,
      transientStream: true,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody),
          }
        : {}),
    },
    async (body, meta) => {
      const ct = meta.contentType?.toLowerCase() ?? '';
      if (ct !== '' && !ct.includes('text/html') && !ct.includes('application/xhtml')) {
        return 'abort';
      }
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );
  if (res.kind !== 'streamed') return failureOf(url, res);
  if (res.status !== 200 || res.aborted) return { kind: 'fetch_error', url };
  return { kind: 'ok', html: Buffer.concat(chunks).toString('utf8'), finalUrl: res.finalUrl };
}

/**
 * Fetches and parses the Texas Municipal League City Officials Directory across all pages
 * filtered to elected municipal titles.
 */
export async function readTexasTmlMunicipal(
  ctx: RunContext,
  opts?: {
    readonly url?: string;
    readonly fetchHtml?: TmlHtmlFetch;
    readonly maxPages?: number;
  },
): Promise<DirectoryRead> {
  const url = opts?.url ?? TX_TML_URL;
  const fetchHtml: TmlHtmlFetch =
    opts?.fetchHtml ?? ((target, body) => fetchTmlHtmlViaFetcher(ctx, target, body));
  const maxPages = Math.min(opts?.maxPages ?? MAX_PAGES, MAX_PAGES);

  const initial = await fetchHtml(url);
  if (initial.kind !== 'ok') return readFailure(TX_TML_MUNICIPAL.key, initial);

  const initialForm = extractTmlWebForm(initial.html, initial.finalUrl);
  // If the page already renders a direct table without a WebForms search step, parse it directly.
  if (
    initialForm === null ||
    (initialForm.titleSelectName === null && initialForm.findButtonName === null)
  ) {
    return parseTmlOfficialsPages([initial.html], {
      sourceUrl: initial.finalUrl,
      readOn: ctx.today,
    });
  }

  let currentHtml = initial.html;
  let currentUrl = initial.finalUrl;
  let currentForm: TmlWebFormState | null = initialForm;

  // Step 2: Filter to the 7 elected municipal title codes via the Find button.
  if (currentForm.titleSelectName !== null && currentForm.findButtonName !== null) {
    const findBody = buildTmlPostBody(currentForm, {
      titleCodes: TX_TML_ELECTED_TITLE_CODES,
      clickFind: true,
    });
    const searched = await fetchHtml(currentForm.actionUrl, findBody);
    if (searched.kind !== 'ok') return readFailure(TX_TML_MUNICIPAL.key, searched);
    currentHtml = searched.html;
    currentUrl = searched.finalUrl;
    currentForm = extractTmlWebForm(currentHtml, currentUrl);
  }

  // Step 3: Sort by the unique record-number ("Hidden") column so pagination does not repeat rows.
  if (currentForm?.sortPostback) {
    const sortBody = buildTmlPostBody(currentForm, { postback: currentForm.sortPostback });
    const sorted = await fetchHtml(currentForm.actionUrl, sortBody);
    if (sorted.kind !== 'ok') return readFailure(TX_TML_MUNICIPAL.key, sorted);
    currentHtml = sorted.html;
    currentUrl = sorted.finalUrl;
    currentForm = extractTmlWebForm(currentHtml, currentUrl);
  }

  // Step 4: Collect page 1 and advance Next Page while new pages/records arrive.
  const pages: string[] = [currentHtml];
  const seenSignatures = new Set<string>([
    parseTmlOfficialsPage(currentHtml, { sourceUrl: currentUrl, readOn: ctx.today }).recordIds.join(
      ',',
    ),
  ]);

  for (let pageIndex = 1; pageIndex < maxPages; pageIndex += 1) {
    if (!currentForm?.nextPagePostback) break;
    const nextBody = buildTmlPostBody(currentForm, { postback: currentForm.nextPagePostback });
    const next = await fetchHtml(currentForm.actionUrl, nextBody);
    if (next.kind !== 'ok') break;

    const nextIds = parseTmlOfficialsPage(next.html, {
      sourceUrl: next.finalUrl,
      readOn: ctx.today,
    }).recordIds.join(',');
    if (nextIds !== '' && seenSignatures.has(nextIds)) break;
    if (nextIds !== '') seenSignatures.add(nextIds);

    pages.push(next.html);
    currentHtml = next.html;
    currentUrl = next.finalUrl;
    currentForm = extractTmlWebForm(currentHtml, currentUrl);
  }

  return parseTmlOfficialsPages(pages, { sourceUrl: url, readOn: ctx.today });
}
