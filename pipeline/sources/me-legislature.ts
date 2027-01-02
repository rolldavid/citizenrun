// Official daily member lists for both chambers of the Maine Legislature:
// - House of Representatives (`legislature.maine.gov/house/house/MemberProfiles/List?sort=district`)
// - Senate (`legislature.maine.gov/senate/district-listing/9526`)
//
// Streams each chamber page strictly in memory so email addresses and any other contact columns
// are never cached or retained. Excludes non-district tribal representatives by district, party,
// and tribal nation name (never by title alone, since one tribal row prints "State Representative").
import { IsoDateSchema, SOURCE_URL_MAX, looksPersonal, parseSafeUrl } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { rememberEditionRecord } from './dataset.ts';
import type { LegislatorRoles } from './openstates-legislature.ts';
import type { OpenStatesChamber, OpenStatesPerson } from './openstates.ts';

export const SOURCE_IDS = ['me-legislature-members'] as const;

export const ME_LEGISLATURE_HOST = 'legislature.maine.gov';
export const ME_HOUSE_URL =
  'https://legislature.maine.gov/house/house/MemberProfiles/List?sort=district';
export const ME_SENATE_URL = 'https://legislature.maine.gov/senate/district-listing/9526';

export const ME_HOUSE_DISTRICTS = 151;
export const ME_SENATE_DISTRICTS = 35;
export const ME_HOUSE_MIN_MEMBERS = 145;
export const ME_SENATE_MIN_MEMBERS = 33;

const MAX_HTML_BYTES = 2_000_000;
const NO_PHOTO_RE = /_NoPhotoHolder\.(?:jpg|jpeg|png|webp)$/iu;
const TRIBAL_RESIDENCE_RE =
  /\b(?:nation|tribe|band|mi['’]?kmaq|maliseet|penobscot|passamaquoddy)\b/iu;
const TRIBAL_TITLE_RE = /\btribal\b/iu;
const VACANT_RE = /\b(?:vacant|vacancy|unfilled|open\s+seat)\b/iu;
const GENERATIONAL_SUFFIX_RE = /^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu;

export type MeParty = 'Democratic' | 'Republican' | 'Independent' | 'Unenrolled';

export type MeChamberSeat = {
  readonly chamber: Extract<OpenStatesChamber, 'lower' | 'upper'>;
  readonly district: string;
  readonly vacant: boolean;
  readonly name: string | null;
  readonly party: MeParty | null;
  /** Town/city of legal residence (House) or county (Senate); never a street address. */
  readonly locality: string | null;
  readonly photoUrl: string | null;
  readonly profileUrl: string | null;
  readonly sourceUrl: string;
  readonly quote: string;
};

export type MeLegislatureRoster = {
  readonly house: readonly MeChamberSeat[];
  readonly senate: readonly MeChamberSeat[];
  readonly checkedAt: string;
  readonly houseUrl: string;
  readonly senateUrl: string;
  readonly alarm: string | null;
};

function words(value: string): string {
  return value
    .replace(/\u00a0/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

function mapParty(raw: string): MeParty | null {
  const code = words(raw).toUpperCase();
  if (code === 'D' || code === 'DEM' || code === 'DEMOCRAT' || code === 'DEMOCRATIC') {
    return 'Democratic';
  }
  if (code === 'R' || code === 'REP' || code === 'REPUBLICAN') {
    return 'Republican';
  }
  if (code === 'I' || code === 'IND' || code === 'INDEPENDENT') {
    return 'Independent';
  }
  if (code === 'U' || code === 'UNENROLLED') {
    return 'Unenrolled';
  }
  return null;
}

function resolveMaineUrl(href: string | undefined, baseUrl: string): string | null {
  const raw = (href ?? '').trim();
  if (raw === '' || raw.includes('@') || /^mailto:/iu.test(raw)) return null;
  let resolved: URL;
  try {
    resolved = new URL(raw, baseUrl);
  } catch {
    return null;
  }
  if (resolved.protocol !== 'https:' || resolved.hostname.toLowerCase() !== ME_LEGISLATURE_HOST) {
    return null;
  }
  const safe = parseSafeUrl(resolved.href, SOURCE_URL_MAX);
  return safe?.url ?? null;
}

function formatLastFirstName(raw: string): string | null {
  const cleaned = words(raw);
  if (cleaned === '' || looksPersonal(cleaned) || VACANT_RE.test(cleaned)) return null;
  const parts = cleaned
    .split(',')
    .map((p) => words(p))
    .filter(Boolean);
  if (parts.length === 1) {
    return cleaned;
  }
  if (parts.length === 2) {
    const [last, first] = parts;
    if (!last || !first) return null;
    if (GENERATIONAL_SUFFIX_RE.test(first)) {
      return `${last}, ${first}`;
    }
    return words(`${first} ${last}`);
  }
  if (parts.length === 3) {
    const [last, first, third] = parts;
    if (!last || !first || !third) return null;
    if (GENERATIONAL_SUFFIX_RE.test(third)) {
      return words(`${first} ${last}, ${third}`);
    }
    if (GENERATIONAL_SUFFIX_RE.test(first)) {
      return words(`${third} ${last}, ${first}`);
    }
  }
  return null;
}

function normalizeSenateName(raw: string): string | null {
  let cleaned = words(raw).replace(/^Senator\s+/iu, '');
  // Repair occasional missing space after a middle initial dot (e.g. "Rick G.Mason" -> "Rick G. Mason")
  // while leaving compound initials like "E.L." intact.
  cleaned = cleaned.replace(/(^|\s)([A-Z]\.)([A-Z][a-z])/gu, '$1$2 $3');
  cleaned = words(cleaned);
  if (cleaned === '' || looksPersonal(cleaned) || VACANT_RE.test(cleaned)) return null;
  return cleaned;
}

/**
 * Parses the Maine House of Representatives member directory table (`MemberProfiles/List`).
 * Reads only photo, name, party, district, and town; skips email, committees, and seat columns.
 * Excludes tribal representative rows by empty/non-numeric district, party `T`, or tribal nation.
 * Returns null if required headers are missing, duplicate districts appear, or fewer than
 * `ME_HOUSE_MIN_MEMBERS` seated representatives are found.
 */
export function parseMeHouse(
  html: string,
  sourceUrl: string = ME_HOUSE_URL,
): readonly MeChamberSeat[] | null {
  const $ = load(html);
  const tables = $('table').toArray();
  const targetTable = tables.find((table) => {
    const headers = $(table)
      .find('thead th, tr:first-child th')
      .toArray()
      .map((th) => words($(th).text()).toLowerCase());
    return headers.includes('name') && headers.includes('party') && headers.includes('district');
  });
  if (targetTable === undefined) return null;

  const headerCells = $(targetTable)
    .find('thead th, tr:first-child th')
    .toArray()
    .map((th) => words($(th).text()).toLowerCase());
  const photoIdx = headerCells.indexOf('photo');
  const nameIdx = headerCells.indexOf('name');
  const partyIdx = headerCells.indexOf('party');
  const districtIdx = headerCells.indexOf('district');
  const townIdx = headerCells.findIndex((h) => h.includes('residence') || h === 'town');
  if (nameIdx < 0 || partyIdx < 0 || districtIdx < 0) return null;

  const bodyRows = $(targetTable).find('tbody tr').toArray();
  const rowsToScan = bodyRows.length > 0 ? bodyRows : $(targetTable).find('tr').toArray().slice(1);

  const seats: MeChamberSeat[] = [];
  const seenDistricts = new Set<string>();
  let seatedCount = 0;

  for (const tr of rowsToScan) {
    const cells = $(tr).children('td');
    if (cells.length <= Math.max(nameIdx, partyIdx, districtIdx)) continue;

    const rawParty = words(cells.eq(partyIdx).text());
    const rawDistrict = words(cells.eq(districtIdx).text());
    const rawResidence = townIdx >= 0 ? words(cells.eq(townIdx).text()) : '';
    const nameCell = cells.eq(nameIdx);
    const smallTitle = words(nameCell.find('small').text());

    // Exclude non-district tribal representatives by party T, empty district, or tribal nation.
    if (
      rawParty.toUpperCase() === 'T' ||
      TRIBAL_RESIDENCE_RE.test(rawResidence) ||
      TRIBAL_TITLE_RE.test(smallTitle)
    ) {
      continue;
    }

    if (!/^\d{1,3}$/u.test(rawDistrict)) continue;
    const districtNum = Number(rawDistrict);
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > ME_HOUSE_DISTRICTS) {
      return null;
    }
    const district = String(districtNum);
    if (seenDistricts.has(district)) return null;
    seenDistricts.add(district);

    const locality = rawResidence !== '' && !looksPersonal(rawResidence) ? rawResidence : null;
    const anchor = nameCell.find('a').first();
    const rawName = words(anchor.length > 0 ? anchor.text() : (nameCell.attr('data-order') ?? ''));
    const profileUrl = anchor.length > 0 ? resolveMaineUrl(anchor.attr('href'), sourceUrl) : null;

    if (rawName === '' || VACANT_RE.test(rawName)) {
      seats.push({
        chamber: 'lower',
        district,
        vacant: true,
        name: null,
        party: null,
        locality,
        photoUrl: null,
        profileUrl,
        sourceUrl,
        quote: `Maine House District ${district} | Vacant`,
      });
      continue;
    }

    const name = formatLastFirstName(rawName);
    if (name === null) continue;
    const party = mapParty(rawParty);

    let photoUrl: string | null = null;
    if (photoIdx >= 0) {
      const imgSrc = cells.eq(photoIdx).find('img').first().attr('src');
      if (imgSrc && !NO_PHOTO_RE.test(imgSrc)) {
        photoUrl = resolveMaineUrl(imgSrc, sourceUrl);
      }
    }

    seatedCount += 1;
    seats.push({
      chamber: 'lower',
      district,
      vacant: false,
      name,
      party,
      locality,
      photoUrl,
      profileUrl,
      sourceUrl,
      quote: [
        `Maine House District ${district}`,
        name,
        party ?? rawParty,
        ...(locality !== null ? [locality] : []),
      ].join(' | '),
    });
  }

  if (seatedCount < ME_HOUSE_MIN_MEMBERS) return null;
  seats.sort((a, b) => Number(a.district) - Number(b.district));
  return seats;
}

const SENATE_DISTRICT_LINE_RE =
  /^District\s+(\d{1,2})\s*(?:\(Map\))?\s*[-–—]\s*(.+?)\s*\(([^()]+)\)\s*$/iu;

/**
 * Parses the Maine Senate district listing page (`senate/district-listing/9526`).
 * Extracts all 35 Senate districts, preserving explicit `Vacant` entries (such as District 29).
 * Returns null if duplicate districts appear or fewer than `ME_SENATE_MIN_MEMBERS` seated
 * senators are found.
 */
export function parseMeSenate(
  html: string,
  sourceUrl: string = ME_SENATE_URL,
): readonly MeChamberSeat[] | null {
  const $ = load(html);
  const seats: MeChamberSeat[] = [];
  const seenDistricts = new Set<string>();
  let seatedCount = 0;

  $('p, li').each((_, el) => {
    const text = words($(el).text());
    const match = SENATE_DISTRICT_LINE_RE.exec(text);
    if (match === null) return;

    const districtNum = Number(match[1]);
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > ME_SENATE_DISTRICTS) {
      return;
    }
    const district = String(districtNum);
    if (seenDistricts.has(district)) {
      seenDistricts.add(`dup:${district}`);
      return;
    }
    seenDistricts.add(district);

    const memberText = words(match[2] ?? '');
    const metaText = words(match[3] ?? '');
    const links = $(el)
      .find('a[href]')
      .toArray()
      .map((a) => $(a).attr('href') ?? '')
      .filter((href) => !/\.png$|\.jpg$|\.pdf$/iu.test(href));
    const profileUrl = links[0] ? resolveMaineUrl(links[0], sourceUrl) : null;

    if (VACANT_RE.test(memberText)) {
      const county = metaText !== '' && !looksPersonal(metaText) ? metaText : null;
      seats.push({
        chamber: 'upper',
        district,
        vacant: true,
        name: null,
        party: null,
        locality: county,
        photoUrl: null,
        profileUrl,
        sourceUrl,
        quote: `Maine Senate District ${district} | Vacant${county !== null ? ` (${county})` : ''}`,
      });
      return;
    }

    const name = normalizeSenateName(memberText);
    if (name === null) return;

    let party: MeParty | null = null;
    let county: string | null = null;
    const partyCounty = /^([DRIU])\s*-\s*(.+)$/iu.exec(metaText);
    if (partyCounty !== null) {
      party = mapParty(partyCounty[1] ?? '');
      const rawCounty = words(partyCounty[2] ?? '');
      county = rawCounty !== '' && !looksPersonal(rawCounty) ? rawCounty : null;
    } else if (metaText !== '' && !looksPersonal(metaText)) {
      county = metaText;
    }

    seatedCount += 1;
    seats.push({
      chamber: 'upper',
      district,
      vacant: false,
      name,
      party,
      locality: county,
      photoUrl: null,
      profileUrl,
      sourceUrl,
      quote: [
        `Maine Senate District ${district}`,
        name,
        ...(party !== null ? [party] : []),
        ...(county !== null ? [county] : []),
      ].join(' | '),
    });
  });

  if ([...seenDistricts].some((key) => key.startsWith('dup:'))) return null;
  if (seatedCount < ME_SENATE_MIN_MEMBERS) return null;
  seats.sort((a, b) => Number(a.district) - Number(b.district));
  return seats;
}

async function streamMainePage(
  ctx: RunContext,
  url: string,
): Promise<{ readonly html: string; readonly finalUrl: string } | null> {
  const chunks: Uint8Array[] = [];
  try {
    const result = await ctx.fetcher.stream(
      {
        url,
        state: 'ME',
        class: 'adapter',
        maxBytes: MAX_HTML_BYTES,
      },
      async (body, meta) => {
        if (
          meta.status !== 200 ||
          meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html'
        ) {
          return 'abort';
        }
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (result.kind !== 'streamed' || result.aborted || result.status !== 200) {
      return null;
    }
    const finalParsed = new URL(result.finalUrl);
    if (
      finalParsed.protocol !== 'https:' ||
      finalParsed.hostname.toLowerCase() !== ME_LEGISLATURE_HOST
    ) {
      return null;
    }
    return {
      html: new TextDecoder('utf-8', { fatal: false }).decode(Buffer.concat(chunks)),
      finalUrl: result.finalUrl,
    };
  } catch {
    return null;
  }
}

/**
 * Fetches and parses both official Maine legislative chamber member pages in memory.
 * Returns null if either chamber fails to fetch or drops below its minimum member threshold.
 */
export async function readMeLegislature(
  ctx: RunContext,
  urls: { readonly houseUrl?: string; readonly senateUrl?: string } = {},
): Promise<MeLegislatureRoster | null> {
  if (!IsoDateSchema.safeParse(ctx.today).success) return null;
  const houseUrl = urls.houseUrl ?? ME_HOUSE_URL;
  const senateUrl = urls.senateUrl ?? ME_SENATE_URL;

  const [housePage, senatePage] = await Promise.all([
    streamMainePage(ctx, houseUrl),
    streamMainePage(ctx, senateUrl),
  ]);
  if (housePage === null || senatePage === null) return null;

  const house = parseMeHouse(housePage.html, housePage.finalUrl);
  const senate = parseMeSenate(senatePage.html, senatePage.finalUrl);
  if (house === null || senate === null) return null;

  rememberEditionRecord(ctx, {
    dataset: 'me-legislature-members',
    edition: ctx.today,
    downloaded_on: ctx.today,
    source_url: housePage.finalUrl,
    seeded: false,
    files: [],
  });

  return {
    house,
    senate,
    checkedAt: ctx.now.toISOString(),
    houseUrl: housePage.finalUrl,
    senateUrl: senatePage.finalUrl,
    alarm: null,
  };
}

/**
 * Retains the previous verified Maine legislative roster with its original check date when a
 * daily read fails or returns below-threshold counts, raising an explicit alarm string.
 */
export function retainMeLegislatureOnFailure(
  next: MeLegislatureRoster | null,
  previous: MeLegislatureRoster | null,
): {
  readonly roster: MeLegislatureRoster | null;
  readonly retained: boolean;
  readonly alarm: string | null;
} {
  if (next !== null) {
    return { roster: next, retained: false, alarm: null };
  }
  if (previous !== null) {
    return {
      roster: { ...previous, alarm: 'retained_previous_roster' },
      retained: true,
      alarm: 'retained_previous_roster',
    };
  }
  return { roster: null, retained: false, alarm: 'me_legislature_unavailable' };
}

function normalizeNameTokens(raw: string): readonly string[] {
  return raw
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/["“”'’()]/gu, ' ')
    .replace(/-/gu, ' ')
    .replace(/\b(?:jr|sr|ii|iii|iv|v|vi)\b\.?/giu, '')
    .replace(/\./gu, ' ')
    .toLowerCase()
    .split(/\s+/u)
    .filter((t) => t.length > 0);
}

function surnameTokens(raw: string): readonly string[] {
  const tokens = normalizeNameTokens(raw).filter((t) => t.length > 1);
  if (tokens.length === 0) return [];
  return tokens.slice(1);
}

/**
 * True when a Maine chamber-list member matches an Open States legislator sitting in the same
 * `(chamber, district)`. Joins by district first, ignores hyphens in double last names, checks
 * archive aliases, and matches a same-district member whose last name changed while keeping the
 * same given name (so a defeated incumbent with a different first and last name never matches).
 */
export function meChamberSeatMatchesPerson(
  seat: MeChamberSeat,
  person: Pick<OpenStatesPerson, 'name' | 'givenName' | 'familyName'>,
  archive?: Pick<LegislatorRoles, 'otherNames'>,
): boolean {
  if (seat.vacant || seat.name === null) return false;

  const seatTokens = normalizeNameTokens(seat.name);
  const seatNonInitial = seatTokens.filter((t) => t.length > 1);
  const seatFirst = seatNonInitial[0] ?? '';
  const seatLastSet = new Set(surnameTokens(seat.name));

  const candidateNames = [person.name, ...(archive?.otherNames ?? [])];
  for (const candidate of candidateNames) {
    const candTokens = normalizeNameTokens(candidate);
    const candNonInitial = candTokens.filter((t) => t.length > 1);
    if (candNonInitial.length === 0 || seatNonInitial.length === 0) continue;

    // 1. Exact full-name token match (ignoring middle initials, hyphens, quotes, suffixes).
    if (candNonInitial.join(' ') === seatNonInitial.join(' ')) return true;

    const candFirst = candNonInitial[0] ?? '';
    const candLastTokens = surnameTokens(candidate);
    const sharesSurname = candLastTokens.some((t) => seatLastSet.has(t));

    // 2. Shared surname token (ignoring hyphens) + matching first name or initial.
    if (
      sharesSurname &&
      candFirst !== '' &&
      seatFirst !== '' &&
      (candFirst === seatFirst || candFirst[0] === seatFirst[0])
    ) {
      return true;
    }

    // 3. Same-district last-name change: identical given name (at least 3 letters).
    if (candFirst.length >= 3 && candFirst === seatFirst) {
      return true;
    }
  }

  return false;
}

export type MeLegislatureIndex = {
  readonly bySeat: ReadonlyMap<string, MeChamberSeat>;
  readonly vacantSeats: ReadonlySet<string>;
  readonly checkedAt: string;
};

/** Indexes a Maine legislative roster by `<chamber>|<district>` for Stage 2 holder verification. */
export function indexMeLegislature(roster: MeLegislatureRoster): MeLegislatureIndex {
  const bySeat = new Map<string, MeChamberSeat>();
  const vacantSeats = new Set<string>();
  for (const seat of [...roster.house, ...roster.senate]) {
    const key = `${seat.chamber}|${seat.district}`;
    bySeat.set(key, seat);
    if (seat.vacant) vacantSeats.add(key);
  }
  return { bySeat, vacantSeats, checkedAt: roster.checkedAt };
}
