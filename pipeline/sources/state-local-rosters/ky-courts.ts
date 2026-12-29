// Kentucky Court of Justice Judges Master List (`ky-courts`). One SharePoint Atom XML GET returns
// all Circuit, Family, and District judges plus all 120 county Circuit Court Clerks with per-row
// `Modified` timestamps. Reads only judicial/clerk role, court, bench number, division, counties
// served, person name, and `Modified`; never retains street addresses, phones, faxes, or emails.
import { nameKey } from '@citizenrun/shared';
import { load } from 'cheerio';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { kyCounties, kyStream } from './ky.ts';
import {
  countsOf,
  directoryRow,
  hasUnsafeComma,
  holderName,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
} from './types.ts';

const countyPageRoot = 'https://www.kycourts.gov/Courts/County-Information/Pages/';

/** Single-request SharePoint Atom XML feed for Kentucky Court of Justice judges and clerks. */
export const KY_COURTS_MASTER_URL =
  "https://www.kycourts.gov/_api/web/lists/getbytitle('Judges%20Master%20List')/items?" +
  '$select=Id,FirstName,MiddleName,Last_x0020_Name,Suffix,Modified,' +
  'Circuit_x0020_Court_x0020_Circui,Circuit_x0020_Court_x0020_Divisi,Circuit_x0020_Court_x0020_Job_x0,' +
  'Family_x0020_Court_x0020_Circuit,Family_x0020_Court_x0020_Divisio,Family_x0020_Court_x0020_Title,' +
  'District_x0020_Court_x0020_Distr,District_x0020_Court_x0020_Divis,District_x0020_Court_x0020_Title,' +
  'Circuit_x0020_Court_x0020_Clerk_,Counties_x0020_Served/Title' +
  '&$expand=Counties_x0020_Served&$top=1000';

/** Minimum expected feed entries before treating the master list as truncated and keeping prior rows. */
export const KY_COURTS_MIN_ENTRIES = 390;

export const KY_COURTS = { key: 'ky-courts', url: KY_COURTS_MASTER_URL };

// Kentucky Constitution §§ 97, 119: district judges serve 4-year terms (2023-2026 ended
// January 3, 2027; 2027-2030 runs through January 2031), while circuit judges (8-year terms,
// elected 2022) and circuit court clerks (6-year terms, elected 2024) also serve until January 2031.
export const KY_DISTRICT_TERM_END = '2027-01-03';
export const KY_DISTRICT_NEW_TERM_START = '2027-01-04';
export const KY_DISTRICT_HOLD_DAYS = 60;
export const KY_COURT_END = '2031-01-06';
const KY_DISTRICT_BASELINE_KEY = 'pipeline-state/local-rosters/KY/ky-district-baseline.json';

const KyDistrictBaselineSchema = z.strictObject({
  seats: z.record(z.string(), z.string().min(1).max(200)),
});
const IsoDateTimeSchema = z.iso.datetime();
const IsoDateSchema = z.iso.date();

export type KyCourtKind = 'circuit' | 'district' | 'clerk';
export function kyCourtPeriod(day: string, kind?: KyCourtKind): boolean {
  if (day < '2026-12-20') return false;
  const end = kind === 'district' ? KY_COURT_END : KY_COURT_END;
  return day < end;
}

export type KyDistrictHoldStatus =
  | { readonly status: 'current' }
  | { readonly status: 'held'; readonly termEndedOn: string }
  | { readonly status: 'expired' };

export type KyDistrictHandoverEvidence = {
  /** ISO date (`YYYY-MM-DD`) when the master list row was last modified, when available. */
  readonly modifiedOn?: string | null;
  /** True when the printed district judge name changed relative to the pre-handover sitting judge. */
  readonly nameChanged?: boolean;
  /** True when the printed district judge matches the certified November winner from KY results. */
  readonly matchesCertifiedWinner?: boolean;
};

/**
 * Evaluates a Kentucky district judge observation across the January 4, 2027 term handover.
 * Reading a page on or after January 4, 2027 does NOT prove the new term on its own because
 * unedited rows still carry pre-handover incumbents. Keep the `2027-01-03` term-ended hold until
 * the row's `Modified` date is on/after January 4, 2027, the printed judge matches the certified
 * November 2026 winner, or the printed name changed on a post-handover read — or until the 60-day
 * hold expires.
 */
export function kyDistrictHoldStatus(
  readDay: string,
  nowDay: string,
  evidence?: KyDistrictHandoverEvidence,
  holdDays = KY_DISTRICT_HOLD_DAYS,
): KyDistrictHoldStatus {
  if (nowDay < KY_DISTRICT_NEW_TERM_START) {
    return { status: 'current' };
  }
  const modifiedOn = evidence?.modifiedOn ?? null;
  if (
    evidence?.matchesCertifiedWinner === true ||
    (modifiedOn !== null &&
      IsoDateSchema.safeParse(modifiedOn).success &&
      modifiedOn >= KY_DISTRICT_NEW_TERM_START &&
      modifiedOn <= nowDay) ||
    (readDay >= KY_DISTRICT_NEW_TERM_START && evidence?.nameChanged === true)
  ) {
    return { status: 'current' };
  }
  const elapsed =
    (Date.parse(`${nowDay}T00:00:00.000Z`) - Date.parse(`${KY_DISTRICT_TERM_END}T00:00:00.000Z`)) /
    86_400_000;
  if (Number.isFinite(elapsed) && elapsed >= 0 && elapsed <= holdDays) {
    return { status: 'held', termEndedOn: KY_DISTRICT_TERM_END };
  }
  return { status: 'expired' };
}

function bucketOf(ctx: RunContext): RunContext['bucket'] | undefined {
  return (ctx as Partial<RunContext>).bucket;
}

/** Loads the persisted pre-handover Kentucky district judge name keys by seat label. */
export async function loadKyDistrictBaseline(ctx: RunContext): Promise<Map<string, string>> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined) return new Map();
  const data = await bucket
    .getJson(KY_DISTRICT_BASELINE_KEY, KyDistrictBaselineSchema)
    .catch(() => null);
  return new Map(Object.entries(data?.seats ?? {}));
}

async function saveKyDistrictBaseline(
  ctx: RunContext,
  rows: readonly DirectoryRow[],
): Promise<void> {
  const bucket = bucketOf(ctx);
  if (bucket === undefined || ctx.today >= KY_DISTRICT_NEW_TERM_START) return;
  const seats: Record<string, string> = {};
  for (const row of rows) {
    if (!row.seat || !row.holder?.first || !row.holder.last) continue;
    const pos = kyPosition(row.seat);
    if (!pos?.area.startsWith('court-district-')) continue;
    const key = nameKey(row.holder.first, row.holder.last);
    if (key) seats[row.seat] = key;
  }
  if (Object.keys(seats).length === 0) return;
  await bucket
    .putJson(KY_DISTRICT_BASELINE_KEY, { seats }, KyDistrictBaselineSchema)
    .catch(() => undefined);
}

/** All 120 Kentucky counties in FIPS order, including Fayette (21067) and Jefferson (21111). */
export const kyAllCounties = kyCounties.map((n, i) => {
  const label = n === 'Larue' ? 'LaRue' : n;
  return {
    county: n + ' County',
    label,
    fips: String(21001 + 2 * i),
    url: countyPageRoot + label + '.aspx',
  };
});
export type KyCountyEntry = (typeof kyAllCounties)[number];

const countyByLowerLabel = new Map<string, KyCountyEntry>(
  kyAllCounties.map((c) => [c.label.toLowerCase(), c]),
);
const countyByLowerName = new Map<string, KyCountyEntry>(
  kyAllCounties.map((c) => [c.county.toLowerCase(), c]),
);
export const kyAllCountyFips: ReadonlySet<string> = new Set(kyAllCounties.map((c) => c.fips));

/** Look up a Kentucky county entry by bare label (`LaRue`, `Fayette`) or `<Name> County`. */
export function kyCountyByName(raw: string): KyCountyEntry | null {
  const cleaned = words(raw)
    .replace(/\s+County$/iu, '')
    .toLowerCase();
  if (cleaned === '') return null;
  return countyByLowerLabel.get(cleaned) ?? countyByLowerName.get(cleaned + ' county') ?? null;
}

/** Non-consolidated Kentucky county pages (retained for legacy replay compatibility). */
export const kyPages = kyAllCounties.filter((p) => p.fips !== '21067' && p.fips !== '21111');
export type KyPage = (typeof kyPages)[number];

export function kyOrdinal(n: number): string {
  const mod100 = n % 100;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  return String(n) + suffix;
}

export function kyPosition(place: string) {
  const match =
    /^([1-9]\d?)(st|nd|rd|th) Judicial (Circuit|District)(?: Division ([1-9]\d?))?$/.exec(place);
  if (!match) return null;
  const n = Number(match[1]);
  const suffix = n >= 11 && n <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th');
  if (suffix !== match[2]) return null;
  const kind = match[3] === 'Circuit' ? 'circuit' : 'district';
  return { area: 'court-' + kind + '-' + String(n), division: match[4] ? Number(match[4]) : null };
}

const BLOCKED_NAME_WORDS =
  /\b(?:elect|vacan\w*|deputy|clerk|judge|chief|justice|staff|acting|interim|retir\w*|resigned|deceased|former|pending|office|unknown|unfilled|not|available|tbd|unavailable|contact|open|or|and|senior|assigned|court|temporary|appointed|honorable)\b/iu;

const VALID_NAME_CHARS = /^[\p{L} .’'"“”-]+(?:, (?:Jr\.?|Sr\.?|II|III|IV|V))?$/iu;

function validateJudgeOrClerkTitle(kind: KyCourtKind, title: string, court: string): boolean {
  if (kind === 'clerk') {
    return court === '' && title === 'Circuit Court Clerk';
  }
  const circuit = kind === 'circuit';
  if (circuit ? !['Family Court', 'Circuit Court'].includes(court) : court !== 'District Court') {
    return false;
  }
  return (
    title === 'Judge' ||
    (title === 'Chief Judge' && court === 'Family Court') ||
    (circuit
      ? /^(?:Vice[- ])?Chief (?:Regional )?Circuit Judge$/u
      : /^(?:Vice[- ])?Chief (?:Regional )?District Judge$/u
    ).test(title)
  );
}

function parseValidatedCourtPerson(full: string) {
  const p = holderName(full);
  if (
    !p?.first ||
    !p.last ||
    p.full !== full ||
    hasUnsafeComma(full, p) ||
    !nameKey(p.first, p.last) ||
    !VALID_NAME_CHARS.test(full) ||
    BLOCKED_NAME_WORDS.test(full)
  ) {
    return null;
  }
  return p;
}

/**
 * Validates and constructs a `DirectoryRow` from one Kentucky Court of Justice Judges Master List
 * entry (either a Circuit/Family/District judge or a county Circuit Court Clerk). Used both while
 * parsing the live Atom XML feed and when replaying stored rows during placement.
 */
export function kyMasterFact(input: {
  readonly full: string;
  readonly title: string;
  readonly court: string;
  readonly place: string;
  readonly county?: KyCountyEntry | null;
  readonly modifiedDate: string;
  readonly day: string;
  readonly sourceUrl?: string;
}): DirectoryRow | null {
  const { full, title, court, place, modifiedDate, day } = input;
  const sourceUrl = input.sourceUrl ?? KY_COURTS.url;
  if (!IsoDateSchema.safeParse(modifiedDate).success) return null;
  if (modifiedDate < '2020-01-01' || modifiedDate > day) return null;

  const clerk = place === 'Circuit Court Clerk';
  let kind: KyCourtKind;
  let unit: DirectoryRow['unit'];
  let quote: string;

  if (clerk) {
    kind = 'clerk';
    const county = input.county ?? null;
    if (!county || !kyCourtPeriod(day, kind) || !validateJudgeOrClerkTitle(kind, title, court)) {
      return null;
    }
    unit = { kind: 'county', state: 'KY', name: county.county, county: null };
    quote = [county.label, full, 'Circuit Court Clerk', modifiedDate].join(' … ');
  } else {
    const match = kyPosition(place);
    if (!match) return null;
    kind = match.area.startsWith('court-circuit-') ? 'circuit' : 'district';
    if (!kyCourtPeriod(day, kind) || !validateJudgeOrClerkTitle(kind, title, court)) {
      return null;
    }
    unit = { kind: null, state: 'KY', name: 'Kentucky', county: null };
    quote = [full, title, court, place, modifiedDate].join(' … ');
  }

  const person = parseValidatedCourtPerson(full);
  if (!person) return null;

  const row = directoryRow({
    directory: KY_COURTS.key,
    unit,
    officeTitle: title,
    bodyName: court || null,
    seat: clerk ? null : place,
    holder: person,
    sourceUrl,
    readOn: day,
    asOf: modifiedDate,
    quote,
  });
  return rowCarriesContact(row) ? null : row;
}

function parsePositiveInt(raw: string, max: number): number | null {
  if (!/^[1-9]\d?$/u.test(raw)) return null;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
}

function buildMasterFullName(
  firstName: string,
  middleName: string,
  lastName: string,
  suffix: string,
): string {
  const base = [firstName, middleName, lastName]
    .map((part) => words(part))
    .filter((part) => part !== '')
    .join(' ');
  const cleanSuffix = words(suffix);
  return cleanSuffix !== '' ? `${base}, ${cleanSuffix}` : base;
}

export type KyMasterListParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly totalEntries: number;
  readonly skipped: number;
};

/**
 * Parses the Kentucky Court of Justice Judges Master List Atom XML feed into `DirectoryRow`
 * records covering Circuit/Family judges, District judges, and county Circuit Court Clerks.
 * Supreme Court and Court of Appeals rows are skipped (handled by `ky-appellate-judges`).
 * Blank and vacant entries are skipped cleanly without invalidating the remaining bench.
 * Contact fields (`Street`, `Phone`, `Fax`, `WorkCity`, `Zip`, `Facility`) are never read.
 */
export function kyMasterListRows(
  xml: string,
  day: string,
  sourceUrl: string = KY_COURTS.url,
): KyMasterListParseResult | null {
  if (!kyCourtPeriod(day)) return null;
  const $ = load(xml, { xmlMode: true });
  const feed = $('feed').first();
  if (feed.length !== 1) return null;

  const entries = feed.children('entry').toArray();
  if (entries.length === 0) return null;

  const rows: DirectoryRow[] = [];
  let skipped = 0;

  for (const entryEl of entries) {
    const entry = $(entryEl);
    const propsEl = entry.children('content').first().children().first();
    if (propsEl.length !== 1) {
      skipped += 1;
      continue;
    }

    const props = new Map<string, string>();
    for (const child of propsEl.children().toArray()) {
      const tag = child.tagName.split(':').at(-1) ?? '';
      if (tag === '') continue;
      // Ignore nested structures (e.g. Counties_x0020_ServedId) and never read contact fields.
      if (
        tag === 'Street' ||
        tag === 'Phone' ||
        tag === 'Fax' ||
        tag === 'WorkCity' ||
        tag === 'Zip' ||
        tag === 'Facility' ||
        tag === 'Email'
      ) {
        continue;
      }
      if ($(child).children().length > 0) continue;
      const val = words($(child).text());
      if (val !== '') props.set(tag, val);
    }

    const rawModified = props.get('Modified') ?? '';
    if (!IsoDateTimeSchema.safeParse(rawModified).success) {
      skipped += 1;
      continue;
    }
    const modifiedDate = rawModified.slice(0, 10);

    // Skip Supreme Court and Court of Appeals entries (covered by ky-appellate-judges).
    if (props.has('District') || props.has('Appellate_x0020_District')) {
      continue;
    }

    const firstName = props.get('FirstName') ?? '';
    const middleName = props.get('MiddleName') ?? '';
    const lastName = props.get('Last_x0020_Name') ?? '';
    const suffix = props.get('Suffix') ?? '';

    // Skip blank or vacant seats cleanly without poisoning the bench.
    if (
      firstName === '' ||
      lastName === '' ||
      /\bvacan/iu.test(firstName) ||
      /\bvacan/iu.test(lastName)
    ) {
      skipped += 1;
      continue;
    }

    const full = buildMasterFullName(firstName, middleName, lastName, suffix);

    const circuitNumRaw = props.get('Circuit_x0020_Court_x0020_Circui') ?? '';
    const familyNumRaw = props.get('Family_x0020_Court_x0020_Circuit') ?? '';
    const districtNumRaw = props.get('District_x0020_Court_x0020_Distr') ?? '';
    const clerkRole = props.get('Circuit_x0020_Court_x0020_Clerk_') ?? '';

    const kindFlags = [
      circuitNumRaw !== '',
      familyNumRaw !== '',
      districtNumRaw !== '',
      clerkRole !== '',
    ].filter(Boolean).length;
    if (kindFlags !== 1) {
      skipped += 1;
      continue;
    }

    let row: DirectoryRow | null = null;
    if (circuitNumRaw !== '') {
      const n = parsePositiveInt(circuitNumRaw, 57);
      const divRaw = props.get('Circuit_x0020_Court_x0020_Divisi') ?? '';
      const div = divRaw === '' ? null : parsePositiveInt(divRaw, 30);
      const title = props.get('Circuit_x0020_Court_x0020_Job_x0') ?? '';
      if (n !== null && (divRaw === '' || div !== null)) {
        const place =
          kyOrdinal(n) + ' Judicial Circuit' + (div !== null ? ' Division ' + String(div) : '');
        row = kyMasterFact({
          full,
          title,
          court: 'Circuit Court',
          place,
          modifiedDate,
          day,
          sourceUrl,
        });
      }
    } else if (familyNumRaw !== '') {
      const n = parsePositiveInt(familyNumRaw, 57);
      const divRaw = props.get('Family_x0020_Court_x0020_Divisio') ?? '';
      const div = divRaw === '' ? null : parsePositiveInt(divRaw, 30);
      const title = props.get('Family_x0020_Court_x0020_Title') ?? '';
      if (n !== null && (divRaw === '' || div !== null)) {
        const place =
          kyOrdinal(n) + ' Judicial Circuit' + (div !== null ? ' Division ' + String(div) : '');
        row = kyMasterFact({
          full,
          title,
          court: 'Family Court',
          place,
          modifiedDate,
          day,
          sourceUrl,
        });
      }
    } else if (districtNumRaw !== '') {
      const n = parsePositiveInt(districtNumRaw, 59);
      const divRaw = props.get('District_x0020_Court_x0020_Divis') ?? '';
      const div = divRaw === '' ? null : parsePositiveInt(divRaw, 30);
      const title = props.get('District_x0020_Court_x0020_Title') ?? '';
      if (n !== null && (divRaw === '' || div !== null)) {
        const place =
          kyOrdinal(n) + ' Judicial District' + (div !== null ? ' Division ' + String(div) : '');
        row = kyMasterFact({
          full,
          title,
          court: 'District Court',
          place,
          modifiedDate,
          day,
          sourceUrl,
        });
      }
    } else if (clerkRole === 'Circuit Court Clerk') {
      const servedCounties: string[] = [];
      for (const linkEl of entry.children('link').toArray()) {
        if ($(linkEl).attr('title') !== 'Counties_x0020_Served') continue;
        for (const inlineEntry of $(linkEl).find('entry').toArray()) {
          const inlineProps = $(inlineEntry).children('content').first().children().first();
          for (const c of inlineProps.children().toArray()) {
            const tag = c.tagName.split(':').at(-1) ?? '';
            if (tag === 'Title') {
              const name = words($(c).text());
              if (name !== '') servedCounties.push(name);
            }
          }
        }
      }
      if (servedCounties.length === 1) {
        const county = kyCountyByName(servedCounties[0] ?? '');
        if (county !== null) {
          row = kyMasterFact({
            full,
            title: 'Circuit Court Clerk',
            court: '',
            place: 'Circuit Court Clerk',
            county,
            modifiedDate,
            day,
            sourceUrl,
          });
        }
      }
    }

    if (row !== null) {
      rows.push(row);
    } else {
      skipped += 1;
    }
  }

  return { rows, totalEntries: entries.length, skipped };
}

/** Legacy county-page card validator (retained for replaying previously stored county-page reads). */
export function kyCourtFact(
  page: KyPage,
  full: string,
  title: string,
  court: string,
  place: string,
  day: string,
) {
  const clerk = place === 'Circuit Court Clerk';
  let kind: KyCourtKind;
  if (clerk) {
    kind = 'clerk';
    if (!kyCourtPeriod(day, kind) || !validateJudgeOrClerkTitle(kind, title, court)) return null;
  } else {
    const match = kyPosition(place);
    if (!match) return null;
    const circuit = match.area.startsWith('court-circuit-');
    kind = circuit ? 'circuit' : 'district';
    if (!kyCourtPeriod(day, kind) || !validateJudgeOrClerkTitle(kind, title, court)) return null;
  }
  const p = parseValidatedCourtPerson(full);
  if (!p) return null;
  const row = directoryRow({
    directory: KY_COURTS.key,
    unit: { kind: 'county', state: 'KY', name: page.county, county: null },
    officeTitle: title,
    bodyName: court || null,
    seat: clerk ? null : place,
    holder: p,
    sourceUrl: page.url,
    readOn: day,
    quote: [page.label, full, title, ...(clerk ? [] : [court, place])].join(' … '),
  });
  return rowCarriesContact(row) ? null : row;
}

/** Legacy county-page card parser (retained for replaying stored county-page fixtures). */
export function kyCourtRows(html: string, page: KyPage, day: string) {
  const $ = load(html, { sourceCodeLocationInfo: true }),
    list = $('.card-row');
  if (
    !kyCourtPeriod(day) ||
    $('h1').length !== 1 ||
    words($('h1').text()) !== page.label ||
    list.length !== 1 ||
    !list[0]?.sourceCodeLocation?.endTag ||
    list.find('[hidden],[aria-hidden=true]').length
  )
    return null;
  const rows: DirectoryRow[] = [],
    bad = new Set<string>();
  for (const card of list.find('.media-body').toArray()) {
    const el = $(card),
      h = el.children('h4'),
      name = el.children('h3'),
      location = el.children('p');
    const place = words(location.text()),
      court = words(h.children('.court-name').text()),
      clerk = place === 'Circuit Court Clerk';
    if (court === 'Court of Appeals' || court === 'Supreme Court') continue;
    const area = clerk ? 'clerk' : kyPosition(place)?.area;
    if (
      !area ||
      name.length !== 1 ||
      location.length !== 1 ||
      (clerk ? h.length !== 0 : h.length !== 1) ||
      h.children('.court-name').length !== (clerk ? 0 : 1)
    )
      return null;
    const kind: KyCourtKind = clerk
      ? 'clerk'
      : area.startsWith('court-circuit-')
        ? 'circuit'
        : 'district';
    if (!kyCourtPeriod(day, kind)) continue;
    const title = clerk ? place : words(h.clone().children().remove().end().text());
    const row = kyCourtFact(page, words(name.text()), title, court, place, day);
    if (row) rows.push(row);
    else bad.add(area);
  }
  // A vacancy or ambiguous service on one card invalidates its whole bench.
  return rows.filter((r) => !bad.has(r.seat ? (kyPosition(r.seat)?.area ?? '') : 'clerk'));
}

export async function readKyCourts(ctx: RunContext): Promise<DirectoryRead> {
  const { key: directory, url } = KY_COURTS;
  if (!kyCourtPeriod(ctx.today)) return { kind: 'not_found', directory, url };
  const bytes = await kyStream(ctx, url, 5_000_000);
  if (!Buffer.isBuffer(bytes)) return readFailure(directory, bytes);
  const parsed = kyMasterListRows(bytes.toString('utf8'), ctx.today, url);
  if (parsed === null || parsed.totalEntries < KY_COURTS_MIN_ENTRIES || parsed.rows.length < 300) {
    return { kind: 'format', directory, url };
  }
  await saveKyDistrictBaseline(ctx, parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, 0, parsed.skipped),
    failed: [],
    refused: [],
    unreadLines: [],
  };
}
