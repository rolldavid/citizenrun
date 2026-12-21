// The current member list identifies numbered positions omitted from the Open States CSV.
// Only a corroborated position is used. Neither an election result nor dates of service follow.
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { RunContext } from '../lib/runner.ts';
import { isCurrentRole } from './openstates-executive.ts';
import type { LegislatorRoles } from './openstates-legislature.ts';
import type { OpenStatesPerson } from './openstates.ts';

export const SOURCE_IDS = ['wa-leg'] as const;
export const WA_HOUSE_URL = 'https://leg.wa.gov/legislators?activeView=MemberList';

export type WaHouseSeat = {
  readonly district: string;
  readonly position: 1 | 2;
  readonly name: string;
  readonly party: 'Democratic' | 'Republican';
  readonly quote: string;
};

function words(s: string) {
  return s.trim().replace(/\s+/gu, ' ');
}

export function waHouseNameKey(name: string): string {
  return words(name).normalize('NFC').replace(/’/gu, "'").toLowerCase();
}

export function parseWaHouse(html: string, today: string): readonly WaHouseSeat[] | null {
  const $ = load(html, { sourceCodeLocationInfo: true });
  const table = $('table.data');
  const headers = table
    .find('thead th')
    .toArray()
    .map((th) => words($(th).text()));
  const roster = table.find('tbody tr');
  // Members-YYYY-MM-DD is the server's export filename, not a member's term date.
  // The Washington page can still be on the previous calendar day at UTC midnight.
  const links = $('a.excel-export');
  const date = /'Members-(\d{4}-\d\d-\d\d)',\s*'MemberList'/u.exec(
    links.attr('onclick') ?? '',
  )?.[1];
  if (
    words($('h1').text()) !== 'Legislators' ||
    table.length !== 1 ||
    !table[0]?.sourceCodeLocation?.endTag ||
    roster.length > 147 ||
    headers.join('|') !== 'Name|District|Position|Room|Phone|Email member|Chamber' ||
    links.length !== 1 ||
    !date ||
    !IsoDateSchema.safeParse(date).success ||
    !IsoDateSchema.safeParse(today).success ||
    date > today ||
    Date.parse(today) - Date.parse(date) > 86400000
  )
    return null;
  const seats: WaHouseSeat[] = [];
  const districts = new Set<string>();
  const rejected = new Set<string>();
  const seen = new Set<string>();
  const names = new Map<string, string>();
  for (const tr of roster.toArray()) {
    const cells = $(tr).children('td');
    if (
      !tr.sourceCodeLocation?.endTag ||
      cells.length !== 7 ||
      !cells.eq(0).hasClass('name-column') ||
      !cells.eq(1).hasClass('district-column') ||
      !cells.eq(2).hasClass('position-column') ||
      !cells.eq(6).hasClass('chamber-column')
    )
      return null;
    const district = words(cells.eq(1).text());
    const slot = words(cells.eq(2).text());
    const chamber = words(cells.eq(6).text());
    if (!/^(?:[1-9]|[1-4]\d)$/u.test(district)) return null;
    districts.add(district);
    if (chamber === 'S' && slot === '') continue;
    if (chamber !== 'H' || (slot !== '1' && slot !== '2')) return null;
    const key = district + ':' + slot;
    if (seen.has(key)) rejected.add(district);
    seen.add(key);
    const printed = words(cells.eq(0).text());
    const [, family, given, letter] =
      /^([\p{L} .’'-]+), ([\p{L} .’'-]+) \(([DR])\)$/u.exec(printed) ?? [];
    if (
      !family ||
      !given ||
      looksPersonal(printed) ||
      /\b(?:vacant|unfilled|elect|pending|resigned|unknown)\b/iu.test(printed)
    ) {
      rejected.add(district);
      continue;
    }
    // Resolve name conflicts before discarding partial districts. A duplicate
    // on a district with a vacancy must not turn into a unique match elsewhere.
    const name = given + ' ' + family;
    const identity = waHouseNameKey(name);
    const prior = names.get(identity);
    if (prior) {
      rejected.add(prior);
      rejected.add(district);
    }
    names.set(identity, district);
    seats.push({
      district,
      position: slot === '1' ? 1 : 2,
      name,
      party: letter === 'D' ? 'Democratic' : 'Republican',
      quote: [printed, district, slot, chamber].join(' … '),
    });
  }
  // A statewide list must still account for every district. A missing Senate
  // member is immaterial. Keep only complete, uncontested House pairs.
  if (districts.size !== 49) return null;
  const pairs = seats.filter(
    ({ district }) =>
      !rejected.has(district) && seen.has(district + ':1') && seen.has(district + ':2'),
  );
  return pairs.length ? pairs : null;
}

/** A stream avoids storing the three columns containing contact information. */
export async function readWaHouse(ctx: RunContext): Promise<readonly WaHouseSeat[] | null> {
  const chunks: Uint8Array[] = [];
  try {
    const result = await ctx.fetcher.stream(
      {
        url: WA_HOUSE_URL,
        state: 'WA',
        class: 'adapter',
        maxBytes: 2000000,
        followRedirect: () => false,
      },
      async (body, meta) => {
        if (
          meta.status !== 200 ||
          meta.contentType?.split(';')[0]?.trim().toLowerCase() !== 'text/html'
        )
          return 'abort';
        for await (const chunk of body) {
          if (!(chunk instanceof Uint8Array)) return 'abort';
          chunks.push(chunk);
        }
        return 'done';
      },
    );
    if (
      result.kind !== 'streamed' ||
      result.aborted ||
      result.status !== 200 ||
      result.finalUrl !== WA_HOUSE_URL
    )
      return null;
    return parseWaHouse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)),
      ctx.today,
    );
  } catch {
    return null;
  }
}

export function waHouseNameMatches(
  name: string,
  person: OpenStatesPerson,
  archive: LegislatorRoles | undefined,
  today: string,
): boolean {
  const key = waHouseNameKey(name);
  if (!key) return false;
  if (key === waHouseNameKey(person.name)) return true;
  if (
    !archive ||
    archive.id !== person.id ||
    archive.state !== 'WA' ||
    person.currentChamber !== 'lower' ||
    !IsoDateSchema.safeParse(today).success ||
    !/^[\p{L}’'-]{2,}(?: [\p{L}’'-]{2,})+$/u.test(key) ||
    !archive.otherNames?.some((alias) => waHouseNameKey(alias) === key)
  )
    return false;
  const active = archive.roles.filter((role) => isCurrentRole(role, today));
  const role = active[0];
  return (
    active.length === 1 &&
    role?.type === 'lower' &&
    role.district === person.currentDistrict &&
    (role.startDate === null || IsoDateSchema.safeParse(role.startDate).success) &&
    (role.endDate === null || IsoDateSchema.safeParse(role.endDate).success)
  );
}

/** Call with this state's whole Open States CSV. No surname, initials, or order fallback. */
export function matchWaHouse(
  rows: readonly WaHouseSeat[],
  people: readonly OpenStatesPerson[],
  archive?: { roles: ReadonlyMap<string, LegislatorRoles>; today: string },
): ReadonlyMap<string, WaHouseSeat> {
  const matched = new Map<string, WaHouseSeat>();
  // A name in another member's file still conflicts even when that member's
  // chamber or party would otherwise remove them from the candidate pool.
  const ids = new Map<string, Set<string>>();
  function record(label: string, id: string) {
    const name = waHouseNameKey(label);
    const set = ids.get(name) ?? new Set<string>();
    set.add(id);
    ids.set(name, set);
  }
  for (const person of people) record(person.name, person.id);
  for (const [id, member] of archive?.roles ?? []) {
    if (member.state !== 'WA') continue;
    for (const alias of member.otherNames ?? []) record(alias, id);
  }
  const repeated = new Set<string>();
  for (const row of rows) {
    const name = waHouseNameKey(row.name);
    const unique = rows.filter(
      (r) =>
        waHouseNameKey(r.name) === name ||
        (r.position === row.position && r.district === row.district),
    );
    const candidates = ids.get(name);
    if (!name || unique.length !== 1 || candidates?.size !== 1) continue;
    const found = people.filter((person) => candidates.has(person.id));
    const person = found[0];
    if (
      !person?.id ||
      found.length !== 1 ||
      person.currentChamber !== 'lower' ||
      person.currentDistrict !== row.district ||
      person.currentParty !== row.party ||
      !waHouseNameMatches(row.name, person, archive?.roles.get(person.id), archive?.today ?? '')
    )
      continue;
    if (matched.has(person.id)) repeated.add(person.id);
    matched.set(person.id, row);
  }
  for (const id of repeated) matched.delete(id);
  return matched;
}
