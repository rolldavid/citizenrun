// Illinois school boards: pace the association's public directory over a week.
// Daily refreshes retain each district's own evidence time, never the menu's.
import { IsoDateSchema, IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { z } from 'zod';
import { schoolSites } from '../../crawl/bodies-discover.ts';
import { readStageMeta, type RunContext } from '../../lib/runner.ts';
import { LISTING_DATASET, readParsedListing } from '../../sources/census-gus.ts';
import { baseSchoolAgencies, type SchoolAgencies } from '../../sources/school-agencies.ts';
import {
  District,
  IasbBoard,
  iasbBoard,
  iasbDistrictNumber,
  iasbDivisionEntries,
  iasbDivisions,
  iasbIndex,
  iasbKey,
  iasbUrl,
  readIasbDivision,
  readIasbPage,
  type IasbDirectoryEntry,
} from '../../sources/state-local-rosters/il-iasb.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { schoolBoardOffice } from './school-boards.ts';
import { readRosterState, writeRosterState } from './state.ts';

// A complete approved district menu has at most 900 entries. Requests
// stay serial through the usual host lock. Weekly eligibility, explicit
// refusals and the per-run deadline can each reduce this maximum.
const maxDistricts = 900;
const sweepMs = 40 * 60 * 1000;
const Attempt = z.strictObject({
  slug: SlugSchema,
  district: District,
  lea: z.string().regex(/^17\d{5}$/),
  host: z
    .string()
    .max(254)
    .regex(/^[a-z0-9.-]+$/)
    .nullable(),
  city: z.string().min(1).max(80).nullable().optional(),
  zip5: z
    .string()
    .regex(/^\d{5}$/)
    .nullable()
    .optional(),
  tried: IsoDateSchema,
  evidence: z.strictObject({ at: IsoInstantSchema, members: IasbBoard }).nullable(),
});
type Entry = z.infer<typeof Attempt>;
type Target = Omit<Entry, 'tried' | 'evidence'>;
export type UnitLocation = { readonly city: string | null; readonly zip: string | null };
export const IasbState = z
  .strictObject({
    index: IsoDateSchema.nullable(),
    stopped: z.boolean(),
    complete: z.boolean(),
    sweep: z.literal(true).optional(),
    entries: z.array(Attempt).max(maxDistricts),
  })
  .refine((s) => new Set(s.entries.map((r) => r.slug)).size === s.entries.length);
type State = z.infer<typeof IasbState>;
type Input = {
  units: ReadonlyMap<string, BJurisdiction | undefined>;
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
  blocked: ReadonlySet<string>;
};
const days = (until: string, since: string) => (Date.parse(until) - Date.parse(since)) / 86400000;
// Recheck after the next consolidated election before handling new terms.
// https://www.iasb.com/memberships-and-divisions/school-board-elections
const inScope = (day: string) => day >= '2026-12-20' && day < '2027-04-06';

// Verified aliases for irregular IASB menu names whose Census/CCD spellings,
// numbering punctuation, or municipal post offices differ from the directory.
export const IASB_DISTRICT_ALIASES: ReadonlyMap<string, string> = new Map([
  ['A-C Central CUSD 262', '1700105'],
  ['Bismarck Henning CUSD 1', '1706390'],
  ['CCSD 89', '1740500'],
  ['Community HSD 117', '1703870'],
  ['Cook County SD 130', '1706510'],
  ['Cook County SD 154', '1738910'],
  ['Glenbrook High School District 225', '1729010'],
  ['Harlem SD 122', '1718240'],
  ['Kell CCSD C2', '1720910'],
  ['Kenilworth SD 38 (The Joseph Sears School)', '1720970'],
  ['Mazon-Verona-Kinsman ESD 2C', '1725190'],
  ['Park Ridge-Niles SD 64', '1730840'],
  ['Salt Fork SD 512', '1701418'],
  ['School District U-46', '1713710'],
  ['SD 45, DuPage County', '1740350'],
  ['Vienna HSD 13-3', '1740290'],
  ['Washington SD 50', '1741010'],
  ['Wheaton Warrenville CUSD 200', '1742180'],
]);

function unique<T>(items: Iterable<T>, key: (r: T) => string) {
  const m = new Map<string, T | null>();
  for (const r of items) {
    const k = key(r);
    m.set(k, m.has(k) ? null : r);
  }
  return m;
}

function normCity(city: string | null | undefined) {
  return (city ?? '')
    .toLowerCase()
    .replace(/\bst\.?\b/g, 'saint')
    .replace(/\bmt\.?\b/g, 'mount')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function unitStrictNumber(unitName: string, agencyName: string | null): string | null {
  const nums = [
    iasbDistrictNumber(unitName),
    agencyName ? iasbDistrictNumber(agencyName) : null,
  ].filter((n): n is string => n !== null);
  if (!nums.length) return null;
  const first = nums[0];
  return first && nums.every((n) => n === first) ? first : null;
}

function strictNumbersAgree(district: string, unitName: string, agencyName: string) {
  const dn = iasbDistrictNumber(district);
  if (!dn) return false;
  return unitStrictNumber(unitName, agencyName) === dn;
}

type NormalizedEntry = {
  readonly district: string;
  readonly city: string | null;
  readonly zip5: string | null;
  readonly host: string | null;
  readonly fromDirectory: boolean;
};

export function iasbTargets(
  input: Input,
  agencies: SchoolAgencies,
  districts: readonly (string | IasbDirectoryEntry)[],
  locations?: ReadonlyMap<string, UnitLocation>,
) {
  const sites = schoolSites(agencies);
  const entries: NormalizedEntry[] = districts.map((d) =>
    typeof d === 'string'
      ? { district: d, city: null, zip5: null, host: null, fromDirectory: false }
      : {
          district: d.district,
          city: d.city,
          zip5: d.zip5,
          host: d.host,
          fromDirectory: true,
        },
  );
  const menu = unique(entries, (e) => iasbKey(e.district));
  const menuByDistrict = unique(entries, (e) => e.district);
  // Census may spell out what CCD abbreviates. An alias belongs only
  // to its crosswalk LEA, even when another board is outside the queue.
  const labels = new Map<string, string | null>();
  function note(name: string, lea: string | null) {
    const k = iasbKey(name);
    labels.set(k, labels.has(k) && labels.get(k) !== lea ? null : lea);
  }
  for (const a of agencies.directory.values()) if (a.fips === '17') note(a.name, a.leaid);
  const unitByNumZip = new Map<string, string | null>();
  const unitByNumCity = new Map<string, string | null>();
  function noteGeo(map: Map<string, string | null>, k: string, lea: string | null) {
    map.set(k, map.has(k) && map.get(k) !== lea ? null : lea);
  }
  for (const u of input.units.values()) {
    if (u?.kind !== 'school_district' || u.state !== 'IL') continue;
    const a = u.census_id ? agencies.byPid6.get(u.census_id) : undefined;
    const lea = a?.leaid ?? null;
    note(u.name, lea);
    const num = unitStrictNumber(u.name, a?.name ?? null);
    const loc = u.census_id ? locations?.get(u.census_id) : undefined;
    if (num && loc?.zip) noteGeo(unitByNumZip, `${num}|${loc.zip}`, lea);
    const city = normCity(loc?.city);
    if (num && city) noteGeo(unitByNumCity, `${num}|${city}`, lea);
  }
  const menuByNumZip = unique(
    entries.filter((e) => iasbDistrictNumber(e.district) !== null && e.zip5 !== null),
    (e) => `${iasbDistrictNumber(e.district) ?? ''}|${e.zip5 ?? ''}`,
  );
  const menuByNumCity = unique(
    entries.filter((e) => iasbDistrictNumber(e.district) !== null && normCity(e.city) !== ''),
    (e) => `${iasbDistrictNumber(e.district) ?? ''}|${normCity(e.city)}`,
  );

  const boards = input.refs.filter((r) => r.office_type_id === 'school-board');
  const byUnit = unique(boards, (r) => r.jurisdiction_key);
  const byGeo = unique(boards, (r) => r.district_key.slice(-7));
  type Eligible = {
    readonly slug: string;
    readonly lea: string;
    readonly censusId: string;
    readonly unitName: string;
    readonly agencyName: string;
    readonly siteHost: string | null;
    readonly zip: string | null;
    readonly city: string | null;
  };
  const eligible: Eligible[] = [];
  const eligibleByLea = new Map<string, Eligible>();
  for (const r of boards) {
    const u = input.units.get(r.jurisdiction_key);
    if (
      !u?.census_id ||
      u.source_key !== 'census:' + u.census_id ||
      byUnit.get(u.source_key) !== r ||
      r.seats !== 7 ||
      r.body_size !== 7 ||
      !schoolBoardOffice('IL', r, input.records.get(r.slug), u) ||
      r.schedule !== 'il_consolidated' ||
      r.track_set !== 'il_consolidated_nonpartisan' ||
      r.partisan === true ||
      input.records.get(r.slug)?.partisan === true
    )
      continue;
    const agency = agencies.byPid6.get(u.census_id);
    if (!agency || byGeo.get(agency.leaid) !== r) continue;
    const site = sites.get(u.census_id);
    const loc = locations?.get(u.census_id);
    const item: Eligible = {
      slug: r.slug,
      lea: agency.leaid,
      censusId: u.census_id,
      unitName: u.name,
      agencyName: agency.name,
      siteHost: site?.host ?? null,
      zip: loc?.zip ?? null,
      city: loc?.city ?? null,
    };
    eligible.push(item);
    eligibleByLea.set(item.lea, item);
  }

  const targets: Target[] = [];
  const usedLeas = new Set<string>();
  const usedDistricts = new Set<string>();
  function accept(item: Eligible, entry: NormalizedEntry) {
    if (usedLeas.has(item.lea) || usedDistricts.has(entry.district)) return;
    usedLeas.add(item.lea);
    usedDistricts.add(entry.district);
    const host =
      item.siteHost !== null && (!entry.fromDirectory || entry.host === item.siteHost)
        ? item.siteHost
        : null;
    targets.push({
      slug: item.slug,
      district: entry.district,
      lea: item.lea,
      host,
      ...(entry.fromDirectory ? { city: entry.city, zip5: entry.zip5 } : {}),
    });
  }

  // Step 1: exact normalized district name (unique on both sides, matching district number).
  for (const item of eligible) {
    const keys = [...new Set([iasbKey(item.agencyName), iasbKey(item.unitName)])];
    if (keys.some((k) => labels.get(k) !== item.lea || menu.get(k) === null)) continue;
    const matches = keys
      .map((k) => menu.get(k))
      .filter((e): e is NormalizedEntry => e !== null && e !== undefined);
    const uniqueMatches = [...new Map(matches.map((e) => [e.district, e])).values()];
    const entry = uniqueMatches[0];
    if (uniqueMatches.length !== 1 || !entry) continue;
    if (!strictNumbersAgree(entry.district, item.unitName, item.agencyName)) continue;
    accept(item, entry);
  }

  // Step 2: district number + 5-digit ZIP (strictly unique on both sides).
  for (const item of eligible) {
    if (usedLeas.has(item.lea) || !item.zip) continue;
    const num = unitStrictNumber(item.unitName, item.agencyName);
    if (!num) continue;
    const key = `${num}|${item.zip}`;
    if (unitByNumZip.get(key) !== item.lea) continue;
    const entry = menuByNumZip.get(key);
    if (!entry || usedDistricts.has(entry.district)) continue;
    if (!strictNumbersAgree(entry.district, item.unitName, item.agencyName)) continue;
    accept(item, entry);
  }

  // Step 3: district number + city (strictly unique on both sides).
  for (const item of eligible) {
    if (usedLeas.has(item.lea)) continue;
    const num = unitStrictNumber(item.unitName, item.agencyName);
    const city = normCity(item.city);
    if (!num || !city) continue;
    const key = `${num}|${city}`;
    if (unitByNumCity.get(key) !== item.lea) continue;
    const entry = menuByNumCity.get(key);
    if (!entry || usedDistricts.has(entry.district)) continue;
    if (!strictNumbersAgree(entry.district, item.unitName, item.agencyName)) continue;
    accept(item, entry);
  }

  // Step 4: verified alias table for irregular menu names, still requiring
  // exact district-number confirmation on at least one federal name.
  for (const [aliasDistrict, lea] of IASB_DISTRICT_ALIASES) {
    if (usedLeas.has(lea) || usedDistricts.has(aliasDistrict)) continue;
    const entry = menuByDistrict.get(aliasDistrict);
    const item = eligibleByLea.get(lea);
    if (!entry || !item) continue;
    const dn = iasbDistrictNumber(entry.district);
    if (
      !dn ||
      (iasbDistrictNumber(item.unitName) !== dn && iasbDistrictNumber(item.agencyName) !== dn)
    )
      continue;
    accept(item, entry);
  }

  return targets;
}

function aligned(target: Target, r: Entry) {
  if (
    r.slug !== target.slug ||
    r.lea !== target.lea ||
    r.district !== target.district ||
    r.host !== target.host
  )
    return false;
  const targetZip = target.zip5 ?? null;
  const entryZip = r.zip5 ?? null;
  if (target.host === null) return entryZip === targetZip;
  return entryZip === null || targetZip === null || entryZip === targetZip;
}

export function iasbQueue(
  today: string,
  targets: readonly Target[],
  entries: ReadonlyMap<string, Entry>,
  blocked: ReadonlySet<string>,
) {
  const active = targets.filter((t) => !blocked.has(t.slug));
  const due: Target[] = [],
    fresh: Target[] = [];
  for (const t of active) {
    const old = entries.get(t.slug);
    if (!old) fresh.push(t);
    // A network failure can retain a fresh receipt without advancing its
    // date. Allow another try the next day, before the proof times out.
    else if (
      old.tried < today &&
      days(today, old.evidence?.at.slice(0, 10) ?? old.tried) >= (old.evidence ? 6 : 7)
    )
      due.push(t);
  }
  const order = (a: Target, b: Target) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0);
  due.sort(
    (a, b) =>
      (entries.get(a.slug)?.tried ?? '').localeCompare(entries.get(b.slug)?.tried ?? '') ||
      order(a, b),
  );
  fresh.sort(order);
  const queue: Target[] = [];
  for (let i = 0; i < Math.max(due.length, fresh.length); i++) {
    const a = due[i],
      b = fresh[i];
    if (a) queue.push(a);
    if (b) queue.push(b);
  }
  const spent = [...entries.values()].filter((e) => e.tried === today).length;
  return queue.slice(0, Math.max(0, maxDistricts - spent));
}

export function iasbHoldings(
  state: State,
  targets: readonly Target[],
  blocked: ReadonlySet<string>,
  now: string,
) {
  const today = now.slice(0, 10);
  if (
    !inScope(today) ||
    state.stopped ||
    !state.index ||
    days(today, state.index) < 0 ||
    days(today, state.index) > 7
  )
    return [];
  const offices = unique(targets, (t) => t.slug);
  const out: RosterHolding[] = [];
  for (const r of state.entries) {
    const t = offices.get(r.slug),
      e = r.evidence;
    if (
      !t ||
      !aligned(t, r) ||
      blocked.has(r.slug) ||
      !e ||
      Date.parse(e.at) > Date.parse(now) ||
      !inScope(e.at.slice(0, 10)) ||
      e.at.slice(0, 10) > r.tried ||
      r.tried > state.index ||
      days(today, e.at.slice(0, 10)) > 7
    )
      continue;
    for (const m of e.members) {
      const p = holderName(m.name);
      if (!p) continue;
      out.push({
        kind: 'directory',
        officeKey: r.slug,
        name: p.full,
        first: p.first,
        last: p.last,
        middle: p.middle,
        suffix: p.suffix,
        seatLabel: null,
        since: null,
        termEnd: null,
        website: null,
        sinceProof: null,
        termEndProof: null,
        proof: {
          source_url: iasbUrl(r.district),
          quote: m.name + ' ' + m.position,
          confidence: 'medium',
          checked_at: e.at,
        },
      });
    }
  }
  return out;
}

// Before statewide sweeps, reaching the first 140 was marked complete.
// Reopen only that capped pass, never a refusal or failed index read.
export function pendingIasb(today: string, state: State | null) {
  if (!state) return true;
  if (state.stopped) return false;
  return (
    !state.complete ||
    (!state.sweep &&
      state.index === today &&
      state.entries.filter((r) => r.tried === today).length === 140)
  );
}

export async function rotateIasb(options: {
  today: string;
  at: string;
  previous: State | null;
  targets: readonly Target[];
  blocked: ReadonlySet<string>;
  page: (district: string) => ReturnType<typeof readIasbPage>;
  save: (state: State) => Promise<void>;
  clock?: () => number;
}) {
  const { today, at, previous, targets, blocked, save } = options;
  const entries = new Map<string, Entry>();
  const old = unique(previous?.entries ?? [], (r) => r.slug);
  const clock = options.clock ?? (() => performance.now());
  const started = clock();
  for (const t of targets) {
    const r = old.get(t.slug);
    if (r && aligned(t, r)) entries.set(t.slug, r);
  }
  const queue = iasbQueue(today, targets, entries, blocked);
  let attempted = 0,
    temporary = 0,
    missing = 0,
    timedOut = false,
    stopped = false;
  const snapshot = (complete: boolean) => ({
    complete,
    sweep: true as const,
    entries: [...entries.values()],
    index: today,
    stopped,
  });
  for (const t of queue) {
    if (clock() - started >= sweepMs) {
      timedOut = true;
      break;
    }
    const page = await options.page(t.district);
    if (page.kind === 'hold') {
      stopped = true;
      break;
    }
    const members =
      page.kind === 'ok'
        ? iasbBoard(page.html, t.district, { host: t.host, zip5: t.zip5 ?? null })
        : null;
    // An actual incomplete, changed or missing list withdraws the old names.
    // Transport failures alone can keep a still-fresh observation.
    const prior = entries.get(t.slug)?.evidence;
    const evidence = members
      ? { at, members }
      : page.kind === 'temporary' && prior && days(today, prior.at.slice(0, 10)) <= 7
        ? prior
        : null;
    entries.set(t.slug, { ...t, tried: today, evidence });
    attempted++;
    if (page.kind === 'temporary') temporary++;
    else if (!members) missing++;
    if (attempted % 10 === 0 && attempted < queue.length) await save(snapshot(false));
    if (temporary >= 3) break;
  }
  // Only a time limit can reopen this run's final checkpoint today.
  // A transport circuit break or a host refusal must not be retried.
  const state = snapshot(!timedOut);
  await save(state);
  return { state, attempted, temporary, missing };
}

async function readUnitLocations(ctx: RunContext, listingEdition: string | undefined) {
  const locations = new Map<string, UnitLocation>();
  if (!listingEdition) return locations;
  for await (const row of readParsedListing(ctx, listingEdition)) {
    if (row.fips_state === '17' && row.tab === 'School District') {
      locations.set(row.pid6, { city: row.city, zip: row.zip });
    }
  }
  return locations;
}

async function readDirectoryEntries(
  ctx: RunContext,
  labels: readonly string[],
  divisions: readonly string[] | null,
  priorEntries: readonly Entry[] = [],
): Promise<{ kind: 'ok'; entries: (string | IasbDirectoryEntry)[] } | { kind: 'hold' }> {
  const byDistrict = new Map<string, IasbDirectoryEntry>();
  const labelSet = new Set(labels);
  let temporary = 0;
  if (divisions) {
    for (const division of divisions) {
      const page = await readIasbDivision(ctx, division);
      if (page.kind === 'hold') return { kind: 'hold' };
      if (page.kind === 'temporary') {
        temporary++;
        if (temporary >= 3) break;
        continue;
      }
      if (page.kind !== 'ok') continue;
      const parsed = iasbDivisionEntries(page.html, division);
      if (!parsed) continue;
      for (const entry of parsed) {
        if (!labelSet.has(entry.district)) continue;
        const prior = byDistrict.get(entry.district);
        if (
          prior &&
          (prior.city !== entry.city || prior.zip5 !== entry.zip5 || prior.host !== entry.host)
        ) {
          byDistrict.set(entry.district, {
            district: entry.district,
            city: null,
            zip5: null,
            host: null,
          });
        } else {
          byDistrict.set(entry.district, entry);
        }
      }
    }
  }
  const priorByDistrict = unique(priorEntries, (r) => r.district);
  return {
    kind: 'ok',
    entries: labels.map((district) => {
      const found = byDistrict.get(district);
      if (found) return found;
      const prior = priorByDistrict.get(district);
      if (prior && (prior.city !== undefined || prior.zip5 !== undefined)) {
        return {
          district: prior.district,
          city: prior.city ?? null,
          zip5: prior.zip5 ?? null,
          host: prior.host,
        };
      }
      return district;
    }),
  };
}

export async function checkIasb(ctx: RunContext, input: Input, dryRun: boolean) {
  const { today } = ctx;
  if (!inScope(today) || !input.refs.some((r) => r.office_type_id === 'school-board')) return null;
  const stored = await readRosterState(ctx, 'IL', 'il_iasb', IasbState);
  const at = ctx.now.toISOString();
  if (
    stored &&
    (stored.state !== 'IL' ||
      stored.source !== 'il_iasb' ||
      Date.parse(stored.read_at) > Date.parse(at))
  )
    return null;
  const prior = stored?.payload ?? null;
  const base = await readStageMeta(ctx.bucket, 's01-base', 'IL');
  const agencies = await baseSchoolAgencies(ctx, base);
  if (!agencies) return null;
  const locations = await readUnitLocations(ctx, base?.datasets[LISTING_DATASET]?.edition);
  const save = async (payload: State) => {
    if (!dryRun)
      await writeRosterState(
        ctx,
        { state: 'IL', source: 'il_iasb', read_on: today, read_at: at, payload },
        IasbState,
      );
  };
  let state = prior,
    attempted = 0,
    temporary = 0,
    missing = 0;
  const priorDirectory: (string | IasbDirectoryEntry)[] = (prior?.entries ?? []).map((r) =>
    r.city === undefined && r.zip5 === undefined
      ? r.district
      : {
          district: r.district,
          city: r.city ?? null,
          zip5: r.zip5 ?? null,
          host: r.host,
        },
  );
  let targets = iasbTargets(input, agencies, priorDirectory, locations);
  if (stored?.read_on !== today || pendingIasb(today, prior)) {
    const index = await readIasbPage(ctx);
    const labels = index.kind === 'ok' ? iasbIndex(index.html) : null;
    const divisions = index.kind === 'ok' ? iasbDivisions(index.html) : null;
    if (labels) {
      const directory = await readDirectoryEntries(ctx, labels, divisions, prior?.entries ?? []);
      if (directory.kind === 'hold') {
        state = {
          complete: true,
          sweep: true,
          index: prior?.index ?? null,
          entries: prior?.entries ?? [],
          stopped: true,
        };
        await save(state);
      } else {
        targets = iasbTargets(input, agencies, directory.entries, locations);
        if (!targets.length) return null;
        ({ state, attempted, temporary, missing } = await rotateIasb({
          today,
          at,
          previous: prior,
          targets,
          blocked: input.blocked,
          page: (district) => readIasbPage(ctx, district),
          save,
        }));
      }
    } else {
      state = {
        complete: true,
        sweep: true,
        index: prior?.index ?? null,
        entries: prior?.entries ?? [],
        stopped: index.kind !== 'temporary' || !!prior?.stopped,
      };
      await save(state);
    }
  }
  if (!state) return null;
  const holdings = iasbHoldings(state, targets, input.blocked, at);
  return {
    holdings,
    index: state.index,
    counts: {
      attempted,
      temporary,
      missing,
      stopped: Number(state.stopped),
      tracked: state.entries.length,
      unfinished: Number(!state.complete),
      placed: holdings.length,
    },
  };
}
