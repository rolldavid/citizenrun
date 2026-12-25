// Georgia State Ethics Commission (PeachFile): Local Filings Personal Financial
// Disclosure Statement (PFDS) public CSV grid reader.
//
// Reads the public PeachFile local filings CSV export via HTTP POST:
// `https://api-peachfile.ethics.ga.gov/api/PublicGridDownload/DownloadPublicGridData`
// (public portal: `https://peachfile.ethics.ga.gov/`).
//
// Under O.C.G.A. §§ 21-5-3(22)(G) and 21-5-50(a)(3.1), elected municipal officials
// file annual Personal Financial Disclosure Statements with their city clerk, who
// forwards them to the Ethics Commission. This reader streams the CSV strictly in
// memory (`transientStream: true`), never opens individual disclosure forms, and
// strips any contact or address columns at parse time.
//
// Guards:
// - Keeps only Personal Financial Disclosure Statements received in the target filing year.
// - Cross-checks and holds any filer who filed a Declaration of Intent in the same year
//   so non-incumbent candidates are never seated as sitting officeholders.
// - Normalizes known clerk spelling variants and county-filed Georgia municipalities.
// - Excludes appointed staff, authorities, and county row offices, and holds oversized boards.
import { nameKey } from '@citizenrun/shared';
import { parse } from 'csv-parse/sync';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnitKind } from './types.ts';

export const SOURCE_IDS = ['ga-ethics-local-filings'] as const;

export const GA_PEACHFILE_PORTAL_URL = 'https://peachfile.ethics.ga.gov/';
export const GA_PEACHFILE_LOCAL_GRID_URL =
  'https://api-peachfile.ethics.ga.gov/api/PublicGridDownload/DownloadPublicGridData';

export const GA_ETHICS_LOCAL_FILINGS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'GA',
  name: 'Georgia Ethics Commission PeachFile Local Filings Directory',
  publisher: 'Georgia State Ethics Commission',
  url: GA_PEACHFILE_LOCAL_GRID_URL,
  hosts: ['api-peachfile.ethics.ga.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ethics.ga.gov/privacy-security/',
    sentence:
      'Public financial disclosure filing index offered by the Georgia State Ethics Commission via PeachFile; its privacy and security policy states no limit on reading or public reuse.',
    readOn: '2026-12-24',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Streams the PeachFile LocalFilingsPublicGrid CSV strictly in memory (`transientStream: true`), seating sitting municipal officials with current-year Personal Financial Disclosure Statements while holding Declaration of Intent filers, never opening individual disclosure PDFs, and discarding any address or contact columns.',
};

const MAX_CSV_BYTES = 20_000_000;

/** Known municipal clerk spelling variants in PeachFile local filing office names. */
export const GA_CLERK_CITY_ALIASES: Readonly<Record<string, string>> = {
  'warner robbins': 'Warner Robins',
  lincolton: 'Lincolnton',
  camilia: 'Camilla',
  woosley: 'Woolsey',
  'east elijay': 'East Ellijay',
  'peachtree city': 'Peachtree City',
  'st marys': 'St. Marys',
  'st. marys': 'St. Marys',
  'ft oglethorpe': 'Fort Oglethorpe',
  'ft valley': 'Fort Valley',
  'mt airy': 'Mount Airy',
  'mt vernon': 'Mount Vernon',
  'mt zion': 'Mount Zion',
};

/** Cities whose municipal PFDS filings are routinely forwarded through county offices. */
const GA_COUNTY_FILED_CITIES: ReadonlySet<string> = new Set([
  'arabi',
  'baxley',
  'glennville',
  'graham',
  'surrency',
]);

const VACANT_OR_PLACEHOLDER_RE =
  /\b(?:vacant|vacancy|unknown|unfilled|none|tbd|open|acting|interim|pending|resigned|deceased|former|committee|friends\s+of|citizens\s+for|elect\s+|campaign)\b/iu;

const NON_MUNICIPAL_OR_APPOINTED_RE =
  /\b(?:sheriff|tax\s+commissioner|coroner|probate\s+judge|magistrate|clerk\s+of\s+superior\s+court|district\s+attorney|solicitor|surveyor|county\s+commission|board\s+of\s+commissioners|city\s+manager|town\s+manager|city\s+clerk|town\s+clerk|city\s+attorney|municipal\s+judge|police\s+chief|fire\s+chief|planning\s+commission|zoning\s+board|housing\s+authority|development\s+authority|hospital\s+authority|water\s+authority|airport\s+authority|downtown\s+development|superintendent)\b/iu;

const PFDS_DOCUMENT_RE = /\b(?:Personal\s+Financial\s+Disclosure\s+Statement|PFDS)\b/iu;

const DECLARATION_OF_INTENT_RE = /\b(?:Declaration\s+of\s+Intent|DOI)\b/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Builds the PeachFile LocalFilingsPublicGrid CSV download POST payload. */
export function buildGaLocalFilingsPayload(): Readonly<Record<string, unknown>> {
  return {
    publicGridName: 'LocalFilingsPublicGrid',
    localFilingDetailsSearch: {
      pageNumber: 1,
      pageSize: 10,
      sortBy: 'Date Received',
      sortType: 'desc',
      filerName: null,
      documentName: null,
      documentTypeCode: null,
      localFilingOffice: null,
    },
    fileName: 'LocalFilingsDownload',
    type: 'CSV',
  };
}

function parseDateToIso(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '') return null;
  const iso = /^(\d{4}-\d{2}-\d{2})/u.exec(cleaned);
  if (iso?.[1]) return iso[1];
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/u.exec(cleaned);
  if (mdy?.[1] && mdy[2] && mdy[3]) {
    const out = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    const d = new Date(`${out}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== out ? null : out;
  }
  return null;
}

function flipLastFirst(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx < 0) return cleaned;
  const before = words(cleaned.slice(0, commaIdx));
  const after = words(cleaned.slice(commaIdx + 1));
  if (/^(?:Jr\.?|Junior|Sr\.?|Senior|II|III|IV|V|VI)$/iu.test(after)) {
    return cleaned;
  }
  if (before === '' || after === '') return cleaned;
  return `${after} ${before}`;
}

function titleCaseCity(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/\b([a-z])/gu, (_, ch: string) => ch.toUpperCase())
    .replace(/\bOf\b/gu, 'of')
    .replace(/\bSt\b\.?/gu, 'St.');
}

type ResolvedGaPlace = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string;
  readonly maxSeats: number;
};

const NON_MUNICIPAL_OFFICE_RE =
  /\b(?:housing\s+authority|development\s+authority|hospital\s+authority|water\s+authority|airport\s+authority|downtown\s+development)\b/iu;

/**
 * Resolves a PeachFile `Local Filing Office` (and optional office/title column) to a
 * Georgia municipal or city school board target, normalizing clerk spelling aliases.
 */
export function resolveGaLocalFilingOffice(
  rawFilingOffice: string,
  rawOfficeTitle: string = '',
): ResolvedGaPlace | null {
  const officeStr = words(rawFilingOffice);
  const titleStr = words(rawOfficeTitle);
  const combined = `${officeStr} ${titleStr}`;

  if (
    officeStr === '' ||
    NON_MUNICIPAL_OFFICE_RE.test(officeStr) ||
    (titleStr !== '' && NON_MUNICIPAL_OR_APPOINTED_RE.test(titleStr))
  ) {
    return null;
  }

  // City school boards filed at the municipal clerk.
  const isCitySchool =
    /\b(?:City\s+Schools?|City\s+Board\s+of\s+Education|Independent\s+School\s+System)\b/iu.test(
      combined,
    ) ||
    (/\b(?:City\s+of|Town\s+of)\b/iu.test(officeStr) &&
      /\b(?:School\s+Board|Board\s+of\s+Education)\b/iu.test(combined));

  // Extract municipal name from `City of X`, `Town of X`, `X City Clerk`, or county-filed city notes.
  let rawCity: string | null = null;
  let unitKind: DirectoryUnitKind = 'city';

  const cityOf =
    /\bCity\s+of\s+([A-Za-z .'-]+?)(?:\s+(?:Clerk|City\s+Clerk|Municipal|Board\s+of\s+Education|Schools?|Elections?)|,|\s*-|\s*$)/iu.exec(
      officeStr,
    );
  const townOf =
    /\bTown\s+of\s+([A-Za-z .'-]+?)(?:\s+(?:Clerk|Town\s+Clerk|Municipal|Elections?)|,|\s*-|\s*$)/iu.exec(
      officeStr,
    );
  const trailingClerk =
    /^([A-Za-z .'-]+?)\s+(?:City|Town)\s+(?:Clerk|Council|Hall|Schools?)\b/iu.exec(officeStr);

  if (cityOf?.[1]) {
    rawCity = words(cityOf[1]);
    unitKind = 'city';
  } else if (townOf?.[1]) {
    rawCity = words(townOf[1]);
    unitKind = 'town';
  } else if (trailingClerk?.[1]) {
    rawCity = words(trailingClerk[1]);
    unitKind = /\bTown\b/iu.test(officeStr) ? 'town' : 'city';
  } else {
    // Check known county-filed city names mentioned in county office rows.
    for (const countyCity of GA_COUNTY_FILED_CITIES) {
      if (new RegExp(`\\b${countyCity}\\b`, 'iu').test(combined)) {
        rawCity = countyCity;
        unitKind = 'city';
        break;
      }
    }
  }

  if (rawCity === null) return null;

  // Exclude bare county offices that did not name a city.
  if (/\bCounty\b/iu.test(rawCity)) return null;

  const alias = GA_CLERK_CITY_ALIASES[rawCity.toLowerCase()];
  const unitName = alias ?? titleCaseCity(rawCity);
  if (unitName === '' || !/^[A-Za-z][A-Za-z .'-]{1,45}$/u.test(unitName)) return null;

  if (isCitySchool) {
    return {
      unitName: `${unitName} City Schools`,
      unitKind: 'school_district',
      officeTitle: 'School Board Member',
      bodyName: 'Board of Education',
      maxSeats: 9,
    };
  }

  if (/\bMayor\b/iu.test(titleStr) && !/\bMayor\s+Pro\s+Tem\b/iu.test(titleStr)) {
    return {
      unitName,
      unitKind,
      officeTitle: 'Mayor',
      bodyName: 'Office of the Mayor',
      maxSeats: 1,
    };
  }

  return {
    unitName,
    unitKind,
    officeTitle: 'City Council Member',
    bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
    maxSeats: 15,
  };
}

function pickColumn(record: Record<string, string>, candidates: readonly string[]): string {
  const entries = Object.entries(record);
  for (const want of candidates) {
    const wantLow = want.toLowerCase();
    for (const [k, v] of entries) {
      if (k.trim().toLowerCase() === wantLow) {
        const cleaned = words(v);
        if (cleaned !== '') return cleaned;
      }
    }
  }
  return '';
}

export type ParseGaLocalFilingsOptions = {
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly filingYear: number;
};

export type ParsedGaLocalFilings = {
  readonly rows: readonly DirectoryRow[];
  readonly unread: readonly string[];
};

/**
 * Parses the Georgia PeachFile LocalFilingsPublicGrid CSV strictly in memory,
 * keeping current-year PFDS filers, holding Declaration of Intent candidates,
 * deduplicating amended filings, and enforcing per-body seat caps.
 */
export function parseGaLocalFilingsCsv(
  csvText: string,
  opts: ParseGaLocalFilingsOptions,
): ParsedGaLocalFilings | null {
  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(csvText, {
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
      trim: true,
    });
  } catch {
    return null;
  }

  if (records.length === 0) return { rows: [], unread: [] };

  const targetYearStr = String(opts.filingYear);

  type NormalizedFiling = {
    readonly place: ResolvedGaPlace;
    readonly filerName: string;
    readonly personKey: string;
    readonly docType: string;
    readonly receivedIso: string;
  };

  // Pass 1: identify every (cityKey, personKey) with a Declaration of Intent in the target year.
  const doiHoldKeys = new Set<string>();
  const pfdsFilings: NormalizedFiling[] = [];

  for (const rec of records) {
    const rawFiler = pickColumn(rec, ['Filer Name', 'FilerName', 'Name', 'Official Name']);
    const rawDoc = pickColumn(rec, [
      'Document Name',
      'DocumentName',
      'Document Type',
      'DocumentType',
      'Form Type',
      'Report Type',
    ]);
    const rawDocCode = pickColumn(rec, ['Document Type Code', 'DocumentTypeCode']);
    const rawFilingOffice = pickColumn(rec, [
      'Local Filing Office',
      'LocalFilingOffice',
      'Filing Office',
      'Jurisdiction',
      'Local Office',
    ]);
    const rawOfficeTitle = pickColumn(rec, ['Office', 'Office Held', 'Office Sought', 'Title']);
    const rawReceived = pickColumn(rec, [
      'Date Received',
      'DateReceived',
      'Received Date',
      'Filed Date',
      'Filing Date',
    ]);

    if (rawFiler === '' || rawFilingOffice === '' || rawReceived === '') continue;
    const receivedIso = parseDateToIso(rawReceived);
    if (receivedIso === null || !receivedIso.startsWith(`${targetYearStr}-`)) continue;

    const place = resolveGaLocalFilingOffice(rawFilingOffice, rawOfficeTitle);
    if (place === null) continue;

    const candidateName = flipLastFirst(rawFiler)
      .replace(
        /^(?:Hon\.?|Mayor|Councilmember|Councilman|Councilwoman|Dr\.|Mr\.|Mrs\.|Ms\.)\s+/iu,
        '',
      )
      .trim();
    if (candidateName === '' || VACANT_OR_PLACEHOLDER_RE.test(candidateName)) continue;
    const parsedHolder = holderName(candidateName);
    if (parsedHolder === null || hasUnsafeComma(candidateName, parsedHolder)) continue;

    const personKey =
      nameKey(parsedHolder.first, parsedHolder.last) ?? parsedHolder.full.toLowerCase();

    const docCombined = `${rawDoc} ${rawDocCode}`;
    const cityPersonKey = `${place.unitName.toLowerCase()}|${personKey}`;

    if (DECLARATION_OF_INTENT_RE.test(docCombined)) {
      doiHoldKeys.add(cityPersonKey);
      continue;
    }

    if (PFDS_DOCUMENT_RE.test(docCombined)) {
      pfdsFilings.push({
        place,
        filerName: parsedHolder.full,
        personKey,
        docType: rawDoc || rawDocCode,
        receivedIso,
      });
    }
  }

  // Pass 2: group PFDS filers by (unitName, officeTitle), skipping DOI holders and deduplicating
  // amended filings by keeping the most recent receipt date.
  const grouped = new Map<
    string,
    {
      readonly place: ResolvedGaPlace;
      readonly members: Map<string, { readonly full: string; readonly asOf: string }>;
    }
  >();
  const unread: string[] = [];

  for (const filing of pfdsFilings) {
    const cityPersonKey = `${filing.place.unitName.toLowerCase()}|${filing.personKey}`;
    if (doiHoldKeys.has(cityPersonKey)) {
      unread.push(
        `GA PeachFile ${filing.place.unitName}: held filer with ${targetYearStr} Declaration of Intent`,
      );
      continue;
    }

    const groupKey = `${filing.place.unitKind}|${filing.place.unitName.toLowerCase()}|${filing.place.officeTitle.toLowerCase()}`;
    let group = grouped.get(groupKey);
    if (group === undefined) {
      group = { place: filing.place, members: new Map() };
      grouped.set(groupKey, group);
    }

    const existing = group.members.get(filing.personKey);
    if (existing === undefined || filing.receivedIso > existing.asOf) {
      group.members.set(filing.personKey, {
        full: filing.filerName,
        asOf: filing.receivedIso,
      });
    }
  }

  const rows: DirectoryRow[] = [];
  const sortedGroups = [...grouped.entries()].sort(([a], [b]) => byteOrder(a, b));

  for (const [, group] of sortedGroups) {
    if (group.members.size > group.place.maxSeats) {
      unread.push(
        `GA PeachFile ${group.place.unitName} ${group.place.officeTitle}: held oversized roster (${String(group.members.size)} > ${String(group.place.maxSeats)})`,
      );
      continue;
    }

    const sortedMembers = [...group.members.values()].sort((a, b) => byteOrder(a.full, b.full));
    for (const member of sortedMembers) {
      const parsedHolder = holderName(member.full);
      if (parsedHolder === null) continue;
      rows.push(
        directoryRow({
          directory: GA_ETHICS_LOCAL_FILINGS.key,
          unit: {
            state: 'GA',
            name: group.place.unitName,
            kind: group.place.unitKind,
            county: null,
          },
          officeTitle: group.place.officeTitle,
          bodyName: group.place.bodyName,
          holder: parsedHolder,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: `${group.place.unitName} | ${group.place.officeTitle} | ${parsedHolder.full}`,
          readOn: opts.readOn,
          asOf: member.asOf,
        }),
      );
    }
  }

  return { rows, unread };
}

export const FILING_YEAR_ROLLOVER_MIN_SHARE = 0.8;

/** Returns true when the prior filing year should be retained because the new year has fewer than 80% as many filers. */
export function shouldKeepPriorFilingYear(currentCount: number, priorCount: number): boolean {
  return priorCount > 0 && currentCount < priorCount * FILING_YEAR_ROLLOVER_MIN_SHARE;
}

export type GaLocalFilingsOptions = {
  readonly filingYear?: number;
};

/**
 * Streams the Georgia Ethics Commission PeachFile LocalFilingsPublicGrid CSV strictly
 * in memory via HTTP POST and emits verified sitting municipal PFDS filers.
 */
export async function readGaEthicsLocalFilings(
  ctx: RunContext,
  options: GaLocalFilingsOptions = {},
): Promise<DirectoryRead> {
  const directory = GA_ETHICS_LOCAL_FILINGS.key;
  const currentYear = options.filingYear ?? Number(ctx.today.slice(0, 4));
  const payloadBytes = new TextEncoder().encode(JSON.stringify(buildGaLocalFilingsPayload()));

  const chunks: Uint8Array[] = [];
  const res = await ctx.fetcher.stream(
    {
      url: GA_PEACHFILE_LOCAL_GRID_URL,
      class: 'adapter',
      state: 'GA',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'text/csv, */*',
      },
      body: payloadBytes,
      maxBytes: MAX_CSV_BYTES,
      transientStream: true,
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array)) return 'abort';
        chunks.push(chunk);
      }
      return 'done';
    },
  );

  if (res.kind !== 'streamed') {
    return readFailure(directory, failureOf(GA_PEACHFILE_LOCAL_GRID_URL, res));
  }
  if (res.aborted || res.status !== 200) {
    return { kind: 'fetch_error', directory, url: GA_PEACHFILE_LOCAL_GRID_URL };
  }

  const csvText = Buffer.concat(chunks).toString('utf8');
  const primary = parseGaLocalFilingsCsv(csvText, {
    sourceUrl: GA_PEACHFILE_PORTAL_URL,
    readOn: ctx.today,
    filingYear: currentYear,
  });
  if (primary === null) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  let chosenParsed = primary;
  let chosenCleaned = cleanRows(primary.rows);

  // On calendar rollover, keep reading the prior filing year until the new year has at least 80% as many filers.
  if (options.filingYear === undefined) {
    const prior = parseGaLocalFilingsCsv(csvText, {
      sourceUrl: GA_PEACHFILE_PORTAL_URL,
      readOn: ctx.today,
      filingYear: currentYear - 1,
    });
    if (prior !== null) {
      const priorCleaned = cleanRows(prior.rows);
      if (shouldKeepPriorFilingYear(chosenCleaned.rows.length, priorCleaned.rows.length)) {
        chosenParsed = prior;
        chosenCleaned = priorCleaned;
      }
    }
  }

  if (chosenCleaned.rows.length === 0) {
    return { kind: 'format', directory, url: res.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: chosenCleaned.rows,
    counts: countsOf(
      chosenCleaned.rows,
      1,
      chosenCleaned.droppedContact,
      chosenParsed.unread.length,
    ),
    refused: [],
    failed: [],
    unreadLines: chosenParsed.unread,
  };
}
