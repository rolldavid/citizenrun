// Pennsylvania certified elected Constables from the Pennsylvania Commission on Crime and
// Delinquency (PCCD) public Constable Finder (`www.pccdcis.pa.gov/Public/ConstableFinder.aspx`).
//
// Under 44 Pa.C.S. §§ 7111–7114 and § 7142, Pennsylvania boroughs, townships, and city wards
// elect constables to six-year terms, and active constables who perform judicial duties maintain
// state certification through PCCD.
//
// Scope & safety guards:
// - Streams both the initial WebForms GET and the blank-filter search POST strictly in memory
//   (`transientStream: true`) so raw HTML and any contact fields never touch cache or disk.
// - Strictly filters OUT all deputy constables, appointed deputies, and inactive/revoked records,
//   keeping ONLY active elected certified Constables.
// - Excludes Philadelphia County (no elected constables under 44 Pa.C.S. § 7111).
// - Strips all address, phone, email, ZIP, and badge/certification contact columns on parse and
//   verifies every output row through `cleanRows`.
// - Enforces per-municipality/ward 1-seat caps (dropping over-subscribed seats into `unread`
//   without discarding other valid municipalities or counties).
import { load } from 'cheerio';
import { nameKey } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { byteOrder, flipLastFirst, normalizeCasing } from './judicial-helpers-batch2.ts';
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
  HolderName,
} from './types.ts';

export const SOURCE_IDS = ['pa-pccd-constables'] as const;

export const PA_PCCD_CONSTABLES_URL = 'https://www.pccdcis.pa.gov/Public/ConstableFinder.aspx';

export const PA_PCCD_CONSTABLES: DirectorySource = {
  key: 'pa-pccd-constables',
  state: 'PA',
  name: 'Pennsylvania Commission on Crime and Delinquency Certified Constables Finder',
  publisher: 'Pennsylvania Commission on Crime and Delinquency',
  url: PA_PCCD_CONSTABLES_URL,
  hosts: ['www.pccdcis.pa.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'seat', 'holder', 'selection'],
  notes:
    'Streams the PCCD public Constable Finder statewide listing in memory (transientStream), strictly filtering out deputy constables and inactive records to retain only elected certified constables, stripping all contact details, and enforcing municipality/ward seat guards.',
};

const MAX_HTML_BYTES = 10_000_000;
const MAX_CONSTABLES_PER_COUNTY = 120;
const IsoDateSchema = z.iso.date();

/** Pennsylvania's 66 non-Philadelphia counties eligible for elected constables. */
export const PA_ELIGIBLE_CONSTABLE_COUNTIES: ReadonlySet<string> = new Set([
  'adams',
  'allegheny',
  'armstrong',
  'beaver',
  'bedford',
  'berks',
  'blair',
  'bradford',
  'bucks',
  'butler',
  'cambria',
  'cameron',
  'carbon',
  'centre',
  'chester',
  'clarion',
  'clearfield',
  'clinton',
  'columbia',
  'crawford',
  'cumberland',
  'dauphin',
  'delaware',
  'elk',
  'erie',
  'fayette',
  'forest',
  'franklin',
  'fulton',
  'greene',
  'huntingdon',
  'indiana',
  'jefferson',
  'juniata',
  'lackawanna',
  'lancaster',
  'lawrence',
  'lebanon',
  'lehigh',
  'luzerne',
  'lycoming',
  'mckean',
  'mercer',
  'mifflin',
  'monroe',
  'montgomery',
  'montour',
  'northampton',
  'northumberland',
  'perry',
  'pike',
  'potter',
  'schuylkill',
  'snyder',
  'somerset',
  'sullivan',
  'susquehanna',
  'tioga',
  'union',
  'venango',
  'warren',
  'washington',
  'wayne',
  'westmoreland',
  'wyoming',
  'york',
]);

const DEPUTY_OR_EXCLUDED_ROLE_RE =
  /\b(?:deputy|dep\.?|appointed|assistant|asst\.?|interim|acting|special|reserve|auxiliary|trainee|inactive|revoked|suspended|expired|deceased|resigned|retired|pending|terminated|decertified)\b/iu;

const BLOCKED_NAME_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|tbd|open|constable|deputy|county|borough|township|municipality|office|department|pccd|pennsylvania)\b/iu;

const LEADING_CONSTABLE_TITLE_RE = /^(?:(?:chief|elected)\s+)?constable\s+/iu;

const COUNTY_DISPLAY_SPECIAL: Readonly<Record<string, string>> = Object.freeze({
  mckean: 'McKean',
});

function titleCaseCounty(raw: string): string | null {
  const cleaned = words(raw)
    .replace(/\s+county$/iu, '')
    .trim();
  const lower = cleaned.toLowerCase();
  if (!PA_ELIGIBLE_CONSTABLE_COUNTIES.has(lower)) return null;
  const special = COUNTY_DISPLAY_SPECIAL[lower];
  if (special !== undefined) return special;
  return lower
    .split(' ')
    .filter(Boolean)
    .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
    .join(' ');
}

function parseConstableName(raw: string): HolderName | null {
  const cleaned = words(raw).replace(LEADING_CONSTABLE_TITLE_RE, '').trim();
  if (cleaned === '' || BLOCKED_NAME_RE.test(cleaned)) return null;
  const normalized = cleaned.includes(',') ? flipLastFirst(cleaned) : normalizeCasing(cleaned);
  const holder = holderName(normalized);
  if (
    holder === null ||
    holder.first === null ||
    holder.last === null ||
    hasUnsafeComma(normalized, holder) ||
    !nameKey(holder.first, holder.last)
  ) {
    return null;
  }
  return holder;
}

function parseMunicipalityUnit(
  rawPlace: string,
  rawWard: string,
  countyDisplay: string,
): {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
  readonly seat: string | null;
} | null {
  const cleaned = words(rawPlace);
  if (cleaned === '' || /^(?:n\/a|none|all|countywide|-)$/iu.test(cleaned)) return null;

  let placeText = cleaned;
  let seat: string | null = null;

  const inlineWard = /\b(Ward\s+[0-9A-Za-z-]+(?:\s+District\s+[0-9A-Za-z-]+)?)\b/iu.exec(placeText);
  if (inlineWard?.[1] !== undefined) {
    seat = words(inlineWard[1]);
    placeText = words(placeText.replace(inlineWard[0], '').replace(/[,\-–\s]+$/u, ''));
  }

  const extraWard = words(rawWard);
  if (seat === null && extraWard !== '' && !/^(?:n\/a|none|-)$/iu.test(extraWard)) {
    seat = /^ward\b/iu.test(extraWard) ? extraWard : `Ward ${extraWard}`;
  }

  let kind: DirectoryUnitKind = 'municipality';
  if (/\bborough$/iu.test(placeText) || /\bboro\.?$/iu.test(placeText)) {
    kind = 'borough';
    placeText = words(placeText.replace(/\s+(?:borough|boro\.?)$/iu, ''));
  } else if (/\btownship$/iu.test(placeText) || /\btwp\.?$/iu.test(placeText)) {
    kind = 'township';
    placeText = words(placeText.replace(/\s+(?:township|twp\.?)$/iu, ''));
  } else if (/\bcity$/iu.test(placeText) || /^city\s+of\s+/iu.test(placeText)) {
    kind = 'city';
    placeText = words(placeText.replace(/^city\s+of\s+/iu, '').replace(/\s+city$/iu, ''));
  } else if (/\btown$/iu.test(placeText)) {
    kind = 'town';
    placeText = words(placeText.replace(/\s+town$/iu, ''));
  }

  if (placeText === '' || placeText.toLowerCase() === countyDisplay.toLowerCase()) return null;
  return { name: normalizeCasing(placeText), kind, seat };
}

/**
 * Extracts ASP.NET WebForms hidden inputs and the search button parameter from the PCCD
 * Constable Finder page so the reader can replay a blank-filter statewide search POST.
 */
export function buildPccdSearchPostBody(html: string): string | null {
  const $ = load(html);
  const form = $('form').first();
  if (form.length === 0) return null;

  const params = new URLSearchParams();

  form.find('input[type="hidden"][name]').each((_, el) => {
    const name = $(el).attr('name');
    if (!name) return;
    const value = $(el).attr('value') ?? '';
    params.set(name, value);
  });

  if (!params.has('__VIEWSTATE')) return null;

  const submitBtn = form
    .find('input[type="submit"][name], button[type="submit"][name]')
    .filter((_, el) => {
      const label = `${$(el).attr('value') ?? ''} ${$(el).text()} ${$(el).attr('name') ?? ''}`;
      return /\b(?:search|find|submit|go|lookup)\b/iu.test(label);
    })
    .first();

  if (submitBtn.length > 0) {
    const btnName = submitBtn.attr('name');
    if (btnName) {
      params.set(btnName, submitBtn.attr('value') ?? 'Search');
    }
  }

  return params.toString();
}

type ColumnMap = {
  readonly county: number;
  readonly fullName: number;
  readonly firstName: number;
  readonly middleName: number;
  readonly lastName: number;
  readonly role: number;
  readonly status: number;
  readonly municipality: number;
  readonly ward: number;
};

function detectColumns(headers: readonly string[]): ColumnMap | null {
  const normalized = headers.map((h) => words(h).toLowerCase());
  const find = (re: RegExp): number => normalized.findIndex((h) => re.test(h));

  const county = find(/\bcounty\b/u);
  const lastName = find(/\blast\s*name\b|\bsurname\b/u);
  const firstName = find(/\bfirst\s*name\b|\bgiven\s*name\b/u);
  const middleName = find(/\bmiddle\b/u);
  const fullName =
    lastName >= 0 && firstName >= 0 ? -1 : find(/\b(?:constable\s*name|full\s*name|name)\b/u);

  if (county < 0 || (fullName < 0 && (firstName < 0 || lastName < 0))) return null;

  return {
    county,
    fullName,
    firstName,
    middleName,
    lastName,
    role: find(/\b(?:type|title|position|role|class|classification|office|elected|deputy)\b/u),
    status: find(/\b(?:status|cert(?:ification)?\s*status|active)\b/u),
    municipality: find(/\b(?:municipality|muni|borough|township|city|jurisdiction|district)\b/u),
    ward: find(/\b(?:ward|precinct)\b/u),
  };
}

/**
 * Parses the PCCD Constable Finder results HTML into elected certified Constable `DirectoryRow`
 * entries. Strictly drops deputy constables, inactive/revoked entries, Philadelphia, and any
 * contact PII, and enforces municipality/ward 1-seat caps and county sanity ceilings.
 */
export function parsePaPccdConstablesHtml(
  html: string,
  source: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
  readonly skippedDeputies: number;
} | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;
  const $ = load(html);

  let matchedTable: ReturnType<typeof $> | null = null;
  let cols: ColumnMap | null = null;

  for (const table of $('table').toArray()) {
    const $table = $(table);
    const headerRow = $table.find('tr').first();
    const headerCells = headerRow
      .find('th, td')
      .toArray()
      .map((cell) => words($(cell).text()));
    const detected = detectColumns(headerCells);
    if (detected !== null) {
      matchedTable = $table;
      cols = detected;
      break;
    }
  }

  if (matchedTable === null || cols === null) return null;

  const dataRows = matchedTable.find('tr').slice(1).toArray();
  const unread: string[] = [];
  let skippedDeputies = 0;

  type CandidateEntry = {
    readonly countyDisplay: string;
    readonly placeKey: string | null;
    readonly row: DirectoryRow;
    readonly personKey: string;
  };

  const candidates: CandidateEntry[] = [];
  const seenKeys = new Set<string>();

  for (const tr of dataRows) {
    const cells = $(tr)
      .children('td')
      .toArray()
      .map((td) => words($(td).text()));
    if (cells.length <= cols.county) continue;

    const rawCounty = cells[cols.county] ?? '';
    if (rawCounty === '' || /^county$/iu.test(rawCounty)) continue;

    // Exclude Philadelphia and non-Pennsylvania / malformed county labels.
    if (/^philadelphia(?:\s+county)?$/iu.test(rawCounty)) continue;
    const countyDisplay = titleCaseCounty(rawCounty);
    if (countyDisplay === null) {
      unread.push(`unknown_county:${rawCounty}`);
      continue;
    }

    const roleText = cols.role >= 0 ? (cells[cols.role] ?? '') : '';
    const statusText = cols.status >= 0 ? (cells[cols.status] ?? '') : '';
    const combinedRoleStatus = `${roleText} ${statusText}`;

    // Strictly exclude deputy constables and non-active / revoked / suspended entries.
    if (DEPUTY_OR_EXCLUDED_ROLE_RE.test(combinedRoleStatus)) {
      if (/\b(?:deputy|dep\.?)\b/iu.test(combinedRoleStatus)) {
        skippedDeputies += 1;
      }
      continue;
    }

    const rawName =
      cols.fullName >= 0
        ? (cells[cols.fullName] ?? '')
        : words(
            [
              cells[cols.firstName] ?? '',
              cols.middleName >= 0 ? (cells[cols.middleName] ?? '') : '',
              cells[cols.lastName] ?? '',
            ].join(' '),
          );

    if (/\b(?:deputy|dep\.?)\b/iu.test(rawName)) {
      skippedDeputies += 1;
      continue;
    }

    const holder = parseConstableName(rawName);
    if (holder === null) {
      if (rawName !== '') unread.push(`${countyDisplay} County | ${rawName}`);
      continue;
    }

    const personKey = nameKey(holder.first, holder.last);
    if (!personKey) continue;

    const rawPlace = cols.municipality >= 0 ? (cells[cols.municipality] ?? '') : '';
    const rawWard = cols.ward >= 0 ? (cells[cols.ward] ?? '') : '';
    const parsedPlace = parseMunicipalityUnit(rawPlace, rawWard, countyDisplay);

    const dedupeKey = parsedPlace
      ? `${countyDisplay.toLowerCase()}|${parsedPlace.name.toLowerCase()}|${(parsedPlace.seat ?? '').toLowerCase()}|${personKey}`
      : `${countyDisplay.toLowerCase()}|county|${personKey}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const unit =
      parsedPlace !== null
        ? {
            state: 'PA',
            name: parsedPlace.name,
            kind: parsedPlace.kind,
            county: countyDisplay,
          }
        : {
            state: 'PA',
            name: `${countyDisplay} County`,
            kind: 'county' as const,
            county: null,
          };

    const placeSeatKey =
      parsedPlace !== null
        ? `${countyDisplay.toLowerCase()}|${parsedPlace.kind}|${parsedPlace.name.toLowerCase()}|${(parsedPlace.seat ?? '').toLowerCase()}`
        : null;

    const quoteParts = [
      `${countyDisplay} County`,
      ...(parsedPlace ? [parsedPlace.name] : []),
      ...(parsedPlace?.seat ? [parsedPlace.seat] : []),
      'Constable',
      holder.full,
    ];

    candidates.push({
      countyDisplay,
      placeKey: placeSeatKey,
      personKey,
      row: directoryRow({
        directory: PA_PCCD_CONSTABLES.key,
        unit,
        officeTitle: 'Constable',
        seat: parsedPlace?.seat ?? null,
        holder,
        selection: 'elected',
        sourceUrl: source.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: source.readOn,
      }),
    });
  }

  // Enforce municipality/ward 1-seat cap (44 Pa.C.S. §§ 7111-7114): drop only over-subscribed
  // municipality/ward seats into unread without discarding valid seats elsewhere.
  const byPlaceSeat = new Map<string, CandidateEntry[]>();
  const countyLevel: CandidateEntry[] = [];
  for (const entry of candidates) {
    if (entry.placeKey !== null) {
      const bucket = byPlaceSeat.get(entry.placeKey);
      if (bucket === undefined) byPlaceSeat.set(entry.placeKey, [entry]);
      else bucket.push(entry);
    } else {
      countyLevel.push(entry);
    }
  }

  const kept: CandidateEntry[] = [];
  for (const [seatKey, group] of byPlaceSeat.entries()) {
    if (group.length > 1) {
      unread.push(`oversubscribed_constable_seat:${seatKey}:${String(group.length)}`);
      continue;
    }
    const only = group[0];
    if (only !== undefined) kept.push(only);
  }
  kept.push(...countyLevel);

  // Enforce per-county sanity ceiling without dropping other counties.
  const byCounty = new Map<string, CandidateEntry[]>();
  for (const entry of kept) {
    const key = entry.countyDisplay.toLowerCase();
    const bucket = byCounty.get(key);
    if (bucket === undefined) byCounty.set(key, [entry]);
    else bucket.push(entry);
  }

  const rows: DirectoryRow[] = [];
  for (const [countyKey, group] of byCounty.entries()) {
    if (group.length > MAX_CONSTABLES_PER_COUNTY) {
      unread.push(`county_cap_exceeded:${countyKey}:${String(group.length)}`);
      continue;
    }
    for (const entry of group) {
      rows.push(entry.row);
    }
  }

  rows.sort((a, b) =>
    byteOrder(
      `${(a.unit.county ?? a.unit.name).toLowerCase()}|${a.unit.name.toLowerCase()}|${(a.seat ?? '').toLowerCase()}|${(a.holder?.full ?? '').toLowerCase()}`,
      `${(b.unit.county ?? b.unit.name).toLowerCase()}|${b.unit.name.toLowerCase()}|${(b.seat ?? '').toLowerCase()}|${(b.holder?.full ?? '').toLowerCase()}`,
    ),
  );

  return { rows, unread, skippedDeputies };
}

async function streamHtml(
  ctx: RunContext,
  req: {
    readonly url: string;
    readonly method?: 'GET' | 'POST';
    readonly body?: Uint8Array;
    readonly headers?: Readonly<Record<string, string>>;
  },
): Promise<{ readonly html: string; readonly finalUrl: string } | FetchFailure> {
  const chunks: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url: req.url,
      class: 'adapter',
      state: 'PA',
      transientStream: true,
      maxBytes: MAX_HTML_BYTES,
      ...(req.method ? { method: req.method } : {}),
      ...(req.body ? { body: req.body } : {}),
      ...(req.headers ? { headers: req.headers } : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || total + chunk.length > MAX_HTML_BYTES) return 'abort';
        chunks.push(chunk);
        total += chunk.length;
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return failureOf(req.url, result);
  if (result.aborted || result.status !== 200) return { kind: 'fetch_error', url: req.url };
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return { html: new TextDecoder('utf-8').decode(merged), finalUrl: result.finalUrl };
}

/**
 * Streams the PCCD Constable Finder search form and statewide results table in memory
 * (`transientStream: true`) and returns elected certified constables with zero contact PII.
 */
export async function readPaPccdConstables(ctx: RunContext): Promise<DirectoryRead> {
  const directory = PA_PCCD_CONSTABLES.key;
  const initial = await streamHtml(ctx, { url: PA_PCCD_CONSTABLES_URL, method: 'GET' });
  if (!('html' in initial)) return readFailure(directory, initial);

  let resultsHtml = initial.html;
  let finalUrl = initial.finalUrl;
  let documents = 1;

  // If the initial GET renders the WebForms search page rather than the results table, replay a
  // blank-filter POST to retrieve the full statewide certified constable listing.
  const directParsed = parsePaPccdConstablesHtml(initial.html, {
    sourceUrl: initial.finalUrl,
    readOn: ctx.today,
  });

  if (directParsed === null) {
    const postBody = buildPccdSearchPostBody(initial.html);
    if (postBody === null) return { kind: 'format', directory, url: initial.finalUrl };
    const posted = await streamHtml(ctx, {
      url: initial.finalUrl,
      method: 'POST',
      body: new TextEncoder().encode(postBody),
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    if (!('html' in posted)) return readFailure(directory, posted);
    resultsHtml = posted.html;
    finalUrl = posted.finalUrl;
    documents = 2;
  }

  const parsed =
    directParsed ??
    parsePaPccdConstablesHtml(resultsHtml, {
      sourceUrl: finalUrl,
      readOn: ctx.today,
    });

  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: finalUrl };
  }

  const clean = cleanRows(parsed.rows);
  const unreadLines = withoutContact(parsed.unread);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, documents, clean.droppedContact, unreadLines.length),
    refused: [],
    failed: [],
    unreadLines,
  };
}
