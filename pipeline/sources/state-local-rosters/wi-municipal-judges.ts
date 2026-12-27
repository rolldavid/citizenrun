// Wisconsin sitting municipal judges from the Wisconsin Ethics Commission's Statement of Economic
// Interests filing status workbook (`ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx`).
//
// Reads only the four published columns (Filer Name, 2027 SEI Filing Date, Incumbent/Challenger,
// and Post Description). Never reads or retains any contact details or non-public fields.
// Rows marked `C` (challenger) are tracked as candidate signals and NEVER emitted as seated
// officeholders. Courts listing two incumbents (`I`) are held as ambiguous so certified election
// results decide who sits. The non-elected `Municipal Court Reserve Judge` entry is skipped.
//
// Refreshed daily from January 2 through January 12 (around Wisconsin's spring nomination filing
// deadline) and on the normal weekly cadence for the remainder of the year.
import { Readable } from 'node:stream';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import type { XlsxValue } from '../../lib/xlsx.ts';
import { byteOrder, parseJudicialHolder } from './judicial-helpers.ts';
import { cleanRows, countsOf, directoryRow, fetchBody, readFailure, words } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['wi-ethics-municipal-judges'] as const;

export const WI_MUNICIPAL_JUDGES_URL =
  'https://ethics.wi.gov/Documents/Municipal%20Judge%20SEI%20Filing%20Status.xlsx';

export const WI_MUNICIPAL_JUDGES: DirectorySource = {
  key: 'wi-ethics-municipal-judges',
  state: 'WI',
  name: 'Wisconsin Ethics Commission: Municipal Judge SEI Filing Status',
  publisher: 'Wisconsin Ethics Commission',
  url: WI_MUNICIPAL_JUDGES_URL,
  hosts: ['ethics.wi.gov'],
  form: 'xlsx',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ethics.wi.gov/Pages/Home.aspx',
    sentence:
      'Public government publication of the Wisconsin Ethics Commission listing municipal judge Statement of Economic Interests filing status with no restriction on civic reuse.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'asOf'],
  notes:
    'Official Wisconsin Ethics Commission municipal judge SEI filing status workbook. Refreshed daily from January 2 through January 12 and weekly thereafter. Seats unambiguous incumbents (I) only; challengers (C) are tracked separately and never seated as holders.',
};

const MAX_XLSX_BYTES = 1_500_000;
const MIN_EXPECTED_INCUMBENTS = 180;
const IsoDateSchema = z.iso.date();

/**
 * Daily refresh window from January 2 through January 12 (inclusive), matching Wisconsin's spring
 * municipal judge nomination-paper filing deadline (first Tuesday in January, Wis. Stat. 8.10(2)).
 * Outside this window, returns false so the normal weekly directory cadence applies.
 */
export function isWiMunicipalJudgesDailyRefreshDue(
  checkedAt: string | undefined,
  today: string,
): boolean {
  if (!IsoDateSchema.safeParse(today).success) return false;
  const mmdd = today.slice(5);
  if (mmdd < '01-02' || mmdd > '01-12') return false;
  if (checkedAt === undefined || checkedAt === '') return true;
  return checkedAt.slice(0, 10) < today;
}

const SINGLE_PLACE_ALIASES: Readonly<Record<string, string>> = {
  'fontana village': 'Fontana-on-Geneva Lake village',
  'lacrosse city': 'La Crosse city',
  'saint croix falls city': 'St. Croix Falls city',
};

// Three single-municipality town courts share a town name with towns in other Wisconsin counties.
const DISAMBIGUATED_TOWN_COUNTY: Readonly<Record<string, string>> = {
  'dunn town': 'Dane County',
  'oakland town': 'Jefferson County',
  'wheatland town': 'Kenosha County',
};

/** Maps normalized Ethics Commission joint-court Post Descriptions to canonical `courts.yaml` titles. */
const JOINT_COURT_TITLES: Readonly<Record<string, string>> = {
  'barron county (villages of turtle lake & almena, town of almena)':
    'Municipal Judge, Turtle Lake and Almena Joint Municipal Court',
  'brown and oconto counties (village and town of suamico, town of chase)':
    'Municipal Judge, Suamico Area Joint Municipal Court',
  'brown county (city of de pere and town of ledgeview)':
    'Municipal Judge, De Pere and Ledgeview Joint Municipal Court',
  'brown county (towns of hobart and lawrence)':
    'Municipal Judge, Hobart and Lawrence Joint Municipal Court',
  'brown county (towns of holland, glenmore, eaton, green bay, humboldt, morrison, new denmark, scott, and wrightstown)':
    'Municipal Judge, Brown County Joint Municipal Court',
  'brown county (village of pulaski and town of pittsfield)':
    'Municipal Judge, Pulaski and Pittsfield Joint Municipal Court',
  'calumet and manitowoc counties (city of brillion and village of reedsville)':
    'Municipal Judge, Brillion and Reedsville Joint Municipal Court',
  'city of portage/village of endeavor':
    'Municipal Judge, Portage and Endeavor Joint Municipal Court',
  'columbia county (city of lodi, villages of arlington, cambria, fall river, friesland, pardeeville, poynette, randolph, rio and wyocena, towns of columbus, dekorra, lodi)':
    'Municipal Judge, Eastern Columbia County Joint Municipal Court',
  'columbia county and marquette county (city of portage and village of endeavor)':
    'Municipal Judge, Portage and Endeavor Joint Municipal Court',
  'dane county (town and village of oregon)': 'Municipal Judge, Oregon Joint Municipal Court',
  'dane county (towns of dunkirk, rutland, pleasant springs, and city of stoughton)':
    'Municipal Judge, Stoughton Area Joint Municipal Court',
  'dane county (towns of middleton and verona)':
    'Municipal Judge, Towns of Middleton and Verona Joint Municipal Court',
  'dane county (towns of primrose, perry, springdale, vermont and village of mount horeb)':
    'Municipal Judge, Mount Horeb Joint Municipal Court',
  'dane county (village of black earth, village of mazomanie)':
    'Municipal Judge, Black Earth and Mazomanie Joint Municipal Court',
  'dane county (village of dane, towns of blooming grove, bristol, burke and sun prairie)':
    'Municipal Judge, Northeast Community Joint Municipal Court',
  'dane county (villages of cambridge, deerfield, and rockdale)':
    'Municipal Judge, Eastern Dane County Joint Municipal Court',
  'dane county (villages of deforest and windsor)':
    'Municipal Judge, DeForest and Windsor Joint Municipal Court',
  'dodge county (city and town of beaver dam, cities of mayville and waupun, village of neosho, towns of ashippun, rubicon.':
    'Municipal Judge, Beaver Dam Joint Municipal Court',
  'dodge county (city of fox lake, villages of brownsville, iron ridge, and lomira)':
    'Municipal Judge, Fox Lake Area Joint Municipal Court',
  'dodge county (city of horicon, village of hustisford)':
    'Municipal Judge, Horicon and Hustisford Joint Municipal Court',
  'eau claire county (city of augusta and town of bridge creek)':
    'Municipal Judge, Augusta and Bridge Creek Joint Municipal Court',
  'green county (town and village of albany)': 'Municipal Judge, Albany Joint Municipal Court',
  'jefferson county (city and town of lake mills)':
    'Municipal Judge, Lake Mills Joint Municipal Court',
  'juneau county (cities of mauston and new lisbon, town of germantown, town and villages of lyndon station, necedah)':
    'Municipal Judge, Mauston Area Joint Municipal Court',
  'juneau county (villages of union center, wonewoc, ontario and cities of elroy and hillsboro)':
    'Municipal Judge, Regional Center Joint Municipal Court',
  'kenosha county (village of twin lakes and town of randall)':
    'Municipal Judge, Twin Lakes and Randall Joint Municipal Court',
  'la crosse county (towns of shelby & campbell; villages of west salem, holmen, rockland & bangor; city of onalaska)':
    'Municipal Judge, Coulee Region Joint Municipal Court',
  'lakeside municipal court -- fond du lac co. (c of fond du lac, ripon; v of brandon, campbellsport, fairwater, n. fond du lac, oakfield, st. cloud; t of auburn, calumet, empire, fond du lac, friendship, oakfield, osceola, ripon, taycheedah); green lake co.(c of berlin, green lake, markesan, princeton); sheboygan co. (t of wilson); waushara co. (c of berlin)':
    'Municipal Judge, Lakeside Municipal Court',
  'lincoln county (city of merrill and city of tomahawk)':
    'Municipal Judge, Merrill and Tomahawk Joint Municipal Court',
  'manitowoc and calumet counties (city of kiel and town of schleswig)':
    'Municipal Judge, Kiel and Schleswig Joint Municipal Court',
  'manitowoc county (city of two rivers and village of mishicot)':
    'Municipal Judge, Two Rivers and Mishicot Joint Municipal Court',
  'marathon county (villages of rothschild, marathon city, weston, and edgar, town of weston, city of schofield)':
    'Municipal Judge, Everest Metro Joint Municipal Court',
  'marinette county (city and town of peshtigo; town of grover; town of porterfield)':
    'Municipal Judge, Peshtigo Joint Municipal Court',
  'marinette county (near north municipal court, towns of stephenson, middle inlet, lake and silver cliff, village of wausaukee)':
    'Municipal Judge, Near North Municipal Court',
  'marinette county (northern marinette co joint municipal court - towns of beecher, dunbar, pembine)':
    'Municipal Judge, Northern Marinette County Joint Municipal Court',
  'marquette county (marquette communities joint municipal court - city of montello, villages of neshkoro, oxford & westfield)':
    'Municipal Judge, Marquette Communities Joint Municipal Court',
  'milwaukee county (north shore municipal court - city of glendale and village of brown deer)':
    'Municipal Judge, North Shore Municipal Court',
  'municipal judge barron county (town of stanley and village of cameron)':
    'Municipal Judge, Stanley and Cameron Joint Municipal Court',
  'oconto and shawano counties (oconto - c of gillett, towns of breed, doty, gillett, lakewood, mountain, riverview, townsend, underhill; shawano t of green valley)':
    'Municipal Judge, Gillett Area Joint Municipal Court',
  'outagamie county (villages of bear creak, black creek and nichols)':
    'Municipal Judge, Bear Creek, Black Creek, and Nichols Joint Municipal Court',
  'polk county (city of amery, village and town of clear lake)':
    'Municipal Judge, Amery Area Joint Municipal Court',
  'polk county (villages of osceola and dresser)':
    'Municipal Judge, Osceola and Dresser Joint Municipal Court',
  'portage county (city of stevens point and village of plover)':
    'Municipal Judge, Stevens Point and Plover Joint Municipal Court',
  'racine county (town of dover, village of yorkville)':
    'Municipal Judge, Dover and Yorkville Joint Municipal Court',
  'racine county (villages of mt. pleasant & elmwood park)':
    'Municipal Judge, Mount Pleasant and Elmwood Park Joint Municipal Court',
  'racine county (villages of north bay and wind point)':
    'Municipal Judge, North Bay and Wind Point Joint Municipal Court',
  'richland county (villages of viola and readstown)':
    'Municipal Judge, Kickapoo River Joint Municipal Court',
  'rock county (city of evansville and town of union)':
    'Municipal Judge, Evansville and Union Joint Municipal Court',
  'rock county (towns of albion and fulton and city of edgerton)':
    'Municipal Judge, Edgerton Joint Municipal Court',
  'rock county (towns of harmony, lima, and milton)':
    'Municipal Judge, Milton Joint Municipal Court',
  'rock county (village of clinton, towns of bradford and clinton)':
    'Municipal Judge, Clinton and Bradford Joint Municipal Court',
  'sauk county (city of reedsburg, village of loganville and town of la valle)':
    'Municipal Judge, Reedsburg Area Joint Municipal Court',
  'sauk county (villages of spring green and plain)':
    'Municipal Judge, River Valley Joint Municipal Court',
  'shawano county (city of shawano and village of bonduel)':
    'Municipal Judge, Shawano and Bonduel Joint Municipal Court',
  'sheboygan county (city of sheboygan and village of kohler)':
    'Municipal Judge, Sheboygan Area Joint Municipal Court',
  'sheboygan county (villages of elkhart lake and howards grove; town of rhine)':
    'Municipal Judge, Northern Moraine Joint Municipal Court',
  'vernon county (hidden valleys municipal court - city of westby and villages of cashton and lafarge)':
    'Municipal Judge, Hidden Valleys Municipal Court',
  'villages of coleman and pound, town of pound':
    'Municipal Judge, Coleman and Pound Joint Municipal Court',
  'walworth county (town and village of bloomfield)':
    'Municipal Judge, Bloomfield Joint Municipal Court',
  'washington county (mid-morraine; c cedarburg, hartford, mequon, port washington, west bend; v fredonia, germantown, grafton, jackson, kewaskum, newburg, saukville, slinger, thiensville; t hartford, trenton)':
    'Municipal Judge, Mid-Moraine Municipal Court',
  'waukesha co. (v of big bend, v of waukesha': 'Municipal Judge, Big Bend Joint Municipal Court',
  'waukesha county (lake country - c oconomowoc; v chenequa, dousman, hartland, johnson creek, lac la belle, merton, nashotah, oconomowoc lake, sullivan, summit, sussex, t delafield, erin, ixonia, lisbon, merton, oconomowoc, ottowa, sullivan)':
    'Municipal Judge, Lake Country Municipal Court',
  'waukesha county (towns of eagle & mukwonago, and villages of eagle, north prairie, vernon)':
    'Municipal Judge, North Prairie Joint Municipal Court',
  'waupaca and outagamie counties (city of new london and city of weyauwega)':
    'Municipal Judge, New London and Weyauwega Joint Municipal Court',
  'waupaca county (cities of clintonville, manawa & marion and village of iola)':
    'Municipal Judge, Clintonville Area Joint Municipal Court',
  'waushara county (city of wautoma, villages of hancock and wild rose joint court)':
    'Municipal Judge, Wautoma Area Joint Municipal Court',
  'winnebago county (cities of neenah and menasha)':
    'Municipal Judge, Neenah and Menasha Joint Municipal Court',
  'winnebago county (village of winneconne, towns of clayton, neenah, winchester, winneconne & vinland)':
    'Municipal Judge, Winneconne Joint Municipal Court',
  'wood and marathon counties (city of marshfield and village of spencer)':
    'Municipal Judge, Marshfield and Spencer Joint Municipal Court',
  'wood county (towns of grand rapids and saratoga)':
    'Municipal Judge, Grand Rapids and Saratoga Joint Municipal Court',
};

export type ParsedWiMunicipalPost =
  | { readonly kind: 'reserve' }
  | {
      readonly kind: 'single';
      readonly unitName: string;
      readonly unitKind: 'city' | 'township';
      readonly county: string | null;
      readonly officeTitle: string;
      readonly seat: string | null;
    }
  | {
      readonly kind: 'joint';
      readonly officeTitle: string;
    };

function unescapeBasicEntities(raw: string): string {
  return raw.replace(/&amp;/giu, '&');
}

/** Maps a Wisconsin Ethics Commission `Post Description` string to its canonical office target. */
export function parseWiMunicipalJudgePost(rawPost: string): ParsedWiMunicipalPost | null {
  const cleaned = words(unescapeBasicEntities(rawPost));
  if (cleaned === '') return null;
  const lower = cleaned.toLowerCase();
  if (lower === 'municipal court reserve judge') {
    return { kind: 'reserve' };
  }

  const jointTitle = JOINT_COURT_TITLES[lower];
  if (jointTitle !== undefined) {
    return { kind: 'joint', officeTitle: jointTitle };
  }

  const mkeBranch = /^Milwaukee,\s*City\s+of--Branch\s+([1-9]\d*)$/iu.exec(cleaned);
  if (mkeBranch?.[1] !== undefined) {
    const branch = mkeBranch[1];
    return {
      kind: 'single',
      unitName: 'Milwaukee city',
      unitKind: 'city',
      county: null,
      officeTitle: `Milwaukee city Municipal Judge, Branch ${branch}`,
      seat: `Branch ${branch}`,
    };
  }

  const suffixMatch = /^([^(),/]+),\s*(City|Village|Town)\s+of$/iu.exec(cleaned);
  const prefixMatch = /^(City|Village|Town)\s+of\s+([^(),/]+)$/iu.exec(cleaned);
  const rawName = suffixMatch?.[1] ?? prefixMatch?.[2];
  const rawKind = suffixMatch?.[2] ?? prefixMatch?.[1];
  if (rawName !== undefined && rawKind !== undefined) {
    const kindWord = rawKind.toLowerCase() as 'city' | 'village' | 'town';
    const baseName = `${words(rawName)} ${kindWord}`;
    const canonicalUnit = SINGLE_PLACE_ALIASES[baseName.toLowerCase()] ?? baseName;
    const unitKind: 'city' | 'township' = kindWord === 'town' ? 'township' : 'city';
    const county =
      unitKind === 'township'
        ? (DISAMBIGUATED_TOWN_COUNTY[canonicalUnit.toLowerCase()] ?? null)
        : null;
    return {
      kind: 'single',
      unitName: canonicalUnit,
      unitKind,
      county,
      officeTitle: `${canonicalUnit} Municipal Judge`,
      seat: null,
    };
  }

  return null;
}

/** Converts an Excel serial date or `M/D/YYYY` / `YYYY-MM-DD` string to an ISO date. */
export function parseSeiDate(value: XlsxValue): string | null {
  if (value === null || value === false || value === true) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 30_000 || value > 80_000) return null;
    // Excel epoch: 1899-12-30 UTC (accounts for Excel's 1900 leap-year bug).
    const ms = Date.UTC(1899, 11, 30) + Math.round(value) * 86_400_000;
    const iso = new Date(ms).toISOString().slice(0, 10);
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  const text = words(value);
  if (text === '') return null;
  if (/^\d{5}$/u.test(text)) {
    return parseSeiDate(Number(text));
  }
  if (IsoDateSchema.safeParse(text).success) return text;
  const mdy = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (mdy !== null) {
    const iso = `${mdy[3] ?? ''}-${(mdy[1] ?? '').padStart(2, '0')}-${(mdy[2] ?? '').padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function parseUpdatedHeader(values: readonly XlsxValue[]): string | null {
  for (const val of values) {
    if (typeof val !== 'string') continue;
    const m = /Updated:\s*(\d{1,2}\/\d{1,2}\/\d{4}|\d{4}-\d{2}-\d{2})/iu.exec(val);
    if (m?.[1] !== undefined) {
      return parseSeiDate(m[1]);
    }
  }
  return null;
}

export type WiMunicipalJudgeChallenger = {
  readonly officeTitle: string;
  readonly name: string;
  readonly filingDate: string | null;
};

export type WiMunicipalJudgesParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly challengers: readonly WiMunicipalJudgeChallenger[];
  readonly ambiguousCourts: readonly string[];
  readonly unread: readonly string[];
  readonly asOf: string | null;
  readonly filingDateCount: number;
  readonly totalDataRows: number;
};

type CandidateEntry = {
  readonly post: Exclude<ParsedWiMunicipalPost, { readonly kind: 'reserve' }>;
  readonly rawPost: string;
  readonly rawName: string;
  readonly status: 'I' | 'C';
  readonly filingDate: string | null;
};

function normalizeFilerName(rawName: string): string {
  // Normalize a trailing single lowercase middle initial (e.g. "Negley, Ricky l" -> "Negley, Ricky L.").
  return rawName.replace(/\s+([a-z])$/u, (_, ch: string) => ` ${ch.toUpperCase()}.`);
}

function courtGroupKey(post: Exclude<ParsedWiMunicipalPost, { readonly kind: 'reserve' }>): string {
  return post.kind === 'joint'
    ? `joint|${post.officeTitle.toLowerCase()}`
    : `single|${post.unitKind}|${post.unitName.toLowerCase()}|${post.officeTitle.toLowerCase()}`;
}

/**
 * Parses rows from the Wisconsin Ethics Commission municipal judge SEI status workbook.
 * Seats unambiguous incumbents (`I`) only; challengers (`C`) are counted and returned separately,
 * and courts with two incumbents are held as ambiguous so certified results resolve them.
 */
export function parseWiMunicipalJudgesRows(
  sheetRows: readonly (readonly XlsxValue[])[],
  source: { readonly sourceUrl: string; readonly readOn: string },
): WiMunicipalJudgesParseResult | null {
  if (!IsoDateSchema.safeParse(source.readOn).success) return null;

  let headerIndex = -1;
  let nameCol = -1;
  let filingCol = -1;
  let statusCol = -1;
  let postCol = -1;
  let asOf: string | null = null;

  for (let i = 0; i < Math.min(sheetRows.length, 20); i += 1) {
    const row = sheetRows[i] ?? [];
    if (asOf === null) {
      asOf = parseUpdatedHeader(row);
    }
    const lower = row.map((v) => (typeof v === 'string' ? words(v).toLowerCase() : ''));
    const ni = lower.findIndex((c) => c === 'filer name');
    const si = lower.findIndex((c) => c.includes('incumbent') && c.includes('challenger'));
    const pi = lower.findIndex((c) => c === 'post description');
    if (ni >= 0 && si >= 0 && pi >= 0) {
      headerIndex = i;
      nameCol = ni;
      filingCol = lower.findIndex(
        (c) => c.includes('sei filing date') || c.includes('filing date'),
      );
      statusCol = si;
      postCol = pi;
      break;
    }
  }

  if (headerIndex < 0) return null;

  const grouped = new Map<string, CandidateEntry[]>();
  const unread: string[] = [];
  let filingDateCount = 0;
  let totalDataRows = 0;

  for (let i = headerIndex + 1; i < sheetRows.length; i += 1) {
    const row = sheetRows[i] ?? [];
    const rawName = typeof row[nameCol] === 'string' ? words(row[nameCol]) : '';
    const rawStatus = typeof row[statusCol] === 'string' ? words(row[statusCol]).toUpperCase() : '';
    const rawPost = typeof row[postCol] === 'string' ? words(row[postCol]) : '';
    if (rawName === '' && rawPost === '' && rawStatus === '') continue;

    totalDataRows += 1;
    const filingDate = filingCol >= 0 ? parseSeiDate(row[filingCol] ?? null) : null;
    if (filingDate !== null) filingDateCount += 1;

    if (rawName === '' || rawPost === '' || (rawStatus !== 'I' && rawStatus !== 'C')) {
      unread.push(`${rawPost} | ${rawName} | ${rawStatus}`);
      continue;
    }

    const parsedPost = parseWiMunicipalJudgePost(rawPost);
    if (parsedPost === null) {
      unread.push(`${rawPost} | ${rawName}`);
      continue;
    }
    if (parsedPost.kind === 'reserve') continue;

    const key = courtGroupKey(parsedPost);
    const list = grouped.get(key) ?? [];
    list.push({
      post: parsedPost,
      rawPost,
      rawName,
      status: rawStatus,
      filingDate,
    });
    grouped.set(key, list);
  }

  const rows: DirectoryRow[] = [];
  const challengers: WiMunicipalJudgeChallenger[] = [];
  const ambiguousCourts: string[] = [];

  for (const entries of grouped.values()) {
    const incumbents = entries.filter((e) => e.status === 'I');
    const courtChallengers = entries.filter((e) => e.status === 'C');

    for (const c of courtChallengers) {
      const holder = parseJudicialHolder(normalizeFilerName(c.rawName), { flipComma: true });
      challengers.push({
        officeTitle: c.post.officeTitle,
        name: holder?.full ?? c.rawName,
        filingDate: c.filingDate,
      });
    }

    if (incumbents.length === 0) continue;
    if (incumbents.length > 1) {
      const title = incumbents[0]?.post.officeTitle ?? '';
      ambiguousCourts.push(title);
      unread.push(`ambiguous incumbents (${String(incumbents.length)}): ${title}`);
      continue;
    }

    const inc = incumbents[0];
    if (inc === undefined) continue;
    const holder = parseJudicialHolder(normalizeFilerName(inc.rawName), { flipComma: true });
    if (holder === null) {
      unread.push(`${inc.rawPost} | ${inc.rawName}`);
      continue;
    }

    const unit =
      inc.post.kind === 'joint'
        ? { state: 'WI', name: 'Wisconsin', kind: null, county: null }
        : {
            state: 'WI',
            name: inc.post.unitName,
            kind: inc.post.unitKind,
            county: inc.post.county,
          };

    const quoteParts = [
      inc.post.officeTitle,
      holder.full,
      'Incumbent (I)',
      ...(inc.filingDate !== null ? [`SEI filed ${inc.filingDate}`] : []),
    ];

    rows.push(
      directoryRow({
        directory: WI_MUNICIPAL_JUDGES.key,
        unit,
        officeTitle: inc.post.officeTitle,
        bodyName: 'Wisconsin Municipal Court',
        seat: inc.post.kind === 'single' ? inc.post.seat : null,
        holder,
        asOf,
        sourceUrl: source.sourceUrl,
        quote: quoteParts.join(' | '),
        readOn: source.readOn,
      }),
    );
  }

  if (rows.length === 0) return null;

  rows.sort((a, b) =>
    byteOrder(
      `${a.officeTitle ?? ''}|${a.holder?.full ?? ''}`,
      `${b.officeTitle ?? ''}|${b.holder?.full ?? ''}`,
    ),
  );
  challengers.sort((a, b) => byteOrder(`${a.officeTitle}|${a.name}`, `${b.officeTitle}|${b.name}`));
  ambiguousCourts.sort(byteOrder);

  return {
    rows,
    challengers,
    ambiguousCourts,
    unread,
    asOf,
    filingDateCount,
    totalDataRows,
  };
}

/** Streams and parses an `.xlsx` byte buffer from the Wisconsin Ethics Commission. */
export async function parseWiMunicipalJudgesXlsx(
  bytes: Uint8Array,
  source: { readonly sourceUrl: string; readonly readOn: string },
): Promise<WiMunicipalJudgesParseResult | null> {
  const sheetRows: (readonly XlsxValue[])[] = [];
  let firstSheet: string | null = null;
  try {
    for await (const row of readXlsxSheets(Readable.from([bytes]), {})) {
      if (firstSheet === null) firstSheet = row.sheet;
      if (row.sheet !== firstSheet) break;
      sheetRows.push(row.values);
    }
  } catch {
    return null;
  }
  return parseWiMunicipalJudgesRows(sheetRows, source);
}

/** Fetches and parses the Wisconsin Ethics Commission municipal judge SEI status workbook. */
export async function readWiMunicipalJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = WI_MUNICIPAL_JUDGES.key;
  const fetched = await fetchBody(ctx, WI_MUNICIPAL_JUDGES_URL, {
    class: 'adapter',
    maxBytes: MAX_XLSX_BYTES,
    state: 'WI',
  });
  if (fetched.kind !== 'ok') return readFailure(directory, fetched);

  const parsed = await parseWiMunicipalJudgesXlsx(fetched.bytes, {
    sourceUrl: WI_MUNICIPAL_JUDGES_URL,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length < MIN_EXPECTED_INCUMBENTS) {
    return {
      kind: 'format',
      directory,
      reason:
        parsed === null
          ? 'Wisconsin municipal judge SEI workbook had no readable table'
          : `Wisconsin municipal judge SEI workbook returned ${String(parsed.rows.length)} unambiguous incumbents (expected at least ${String(MIN_EXPECTED_INCUMBENTS)})`,
      readOn: ctx.today,
    };
  }

  const cleaned = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: cleaned.rows,
    unread: parsed.unread,
    counts: countsOf(1, cleaned.rows, cleaned.droppedContact),
    readOn: ctx.today,
  };
}
