// Direct reader stage for verified Colorado Title 32 special-district board pages.
// Matches verified census keys only inside the existing elected-board inventory, deduplicates
// HTTP reads across shared multi-district sites, enforces county/number/capacity/expiry/PII
// guards, and emits RosterHolding rows in the exact shape of coNoticeHoldings.
import { CO_DISTRICT_REGULAR } from '@citizenrun/rules/states/co/special-districts';
import {
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  looksPersonal,
  type BJurisdiction,
  type BOffice,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_DISTRICT_SITES,
  type CoDistrictSiteEntry,
} from '../../sources/state-local-rosters/co-district-sites-data.ts';
import {
  SiteBoardEvidence,
  coSiteSeatHold,
  discoverBoardLinks,
  parseCoDistrictSitePage,
  parseSiteDirectorName,
  readCoDistrictSitePage,
  siteBoardQuote,
  type CoSiteFetchResult,
} from '../../sources/state-local-rosters/co-district-sites.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { readRosterState, writeRosterState } from './state.ts';

// https://www2.census.gov/geo/docs/reference/codes2020/cou/st08_co_cou2020.txt
const countyNames = new Map<string, string>([
  ['08001', 'Adams'],
  ['08003', 'Alamosa'],
  ['08005', 'Arapahoe'],
  ['08007', 'Archuleta'],
  ['08009', 'Baca'],
  ['08011', 'Bent'],
  ['08013', 'Boulder'],
  ['08014', 'Broomfield'],
  ['08015', 'Chaffee'],
  ['08017', 'Cheyenne'],
  ['08019', 'Clear Creek'],
  ['08021', 'Conejos'],
  ['08023', 'Costilla'],
  ['08025', 'Crowley'],
  ['08027', 'Custer'],
  ['08029', 'Delta'],
  ['08031', 'Denver'],
  ['08033', 'Dolores'],
  ['08035', 'Douglas'],
  ['08037', 'Eagle'],
  ['08039', 'Elbert'],
  ['08041', 'El Paso'],
  ['08043', 'Fremont'],
  ['08045', 'Garfield'],
  ['08047', 'Gilpin'],
  ['08049', 'Grand'],
  ['08051', 'Gunnison'],
  ['08053', 'Hinsdale'],
  ['08055', 'Huerfano'],
  ['08057', 'Jackson'],
  ['08059', 'Jefferson'],
  ['08061', 'Kiowa'],
  ['08063', 'Kit Carson'],
  ['08065', 'Lake'],
  ['08067', 'La Plata'],
  ['08069', 'Larimer'],
  ['08071', 'Las Animas'],
  ['08073', 'Lincoln'],
  ['08075', 'Logan'],
  ['08077', 'Mesa'],
  ['08079', 'Mineral'],
  ['08081', 'Moffat'],
  ['08083', 'Montezuma'],
  ['08085', 'Montrose'],
  ['08087', 'Morgan'],
  ['08089', 'Otero'],
  ['08091', 'Ouray'],
  ['08093', 'Park'],
  ['08095', 'Phillips'],
  ['08097', 'Pitkin'],
  ['08099', 'Prowers'],
  ['08101', 'Pueblo'],
  ['08103', 'Rio Blanco'],
  ['08105', 'Rio Grande'],
  ['08107', 'Routt'],
  ['08109', 'Saguache'],
  ['08111', 'San Juan'],
  ['08113', 'San Miguel'],
  ['08115', 'Sedgwick'],
  ['08117', 'Summit'],
  ['08119', 'Teller'],
  ['08121', 'Washington'],
  ['08123', 'Weld'],
  ['08125', 'Yuma'],
]);

const templates = new Map<string, string>([
  ['metropolitan-district-board', 'special-district-other'],
  ['ambulance-district-board', 'special-district-other'],
  ['park-and-recreation-district-board', 'special-district-other'],
  ['fire-protection-district-board', 'fire-district-board'],
  ['health-service-district-board', 'hospital-district-board'],
  ['water-district-board', 'water-district-board'],
  ['sanitation-district-board', 'water-district-board'],
  ['water-and-sanitation-district-board', 'water-district-board'],
]);

export type CoDistrictSitesInput = {
  readonly units: readonly BJurisdiction[];
  readonly refs: readonly OfficeRefRow[];
  readonly offices: readonly BOffice[];
  readonly blocked: ReadonlySet<string>;
  /** Census-inactive unit keys reactivated by DOLA Active status in stage 4. */
  readonly reactivated?: ReadonlySet<string>;
};

export type CoDistrictSiteTarget = {
  readonly office: string;
  readonly county: string;
  readonly unit: `census:${string}`;
  readonly name: string;
  readonly seats: number;
  readonly site: CoDistrictSiteEntry;
};

function unique<T>(items: readonly T[], key: (item: T) => string) {
  const index = new Map<string, T | null>();
  for (const item of items) {
    const k = key(item);
    index.set(k, index.has(k) ? null : item);
  }
  return index;
}

/**
 * Matches verified Colorado district site entries to the existing Title 32 elected-board inventory
 * strictly by `census:\d{6}` unit key, verifying county, template, regular schedule, and board size.
 */
export function coloradoDistrictSiteTargets(
  input: CoDistrictSitesInput,
  sites: readonly CoDistrictSiteEntry[] = CO_DISTRICT_SITES,
): ReadonlyMap<string, CoDistrictSiteTarget> {
  const districts = input.units.filter((u) => u.kind === 'special_district' && u.state === 'CO');
  const units = unique(input.units, (u) => u.source_key);
  const refs = unique(input.refs, (r) => r.jurisdiction_key);
  const slugs = unique(input.refs, (r) => r.slug);
  const offices = unique(input.offices, (o) => o.jurisdiction_key);
  const records = unique(input.offices, (o) => o.source_key);
  const siteByUnit = unique(sites, (s) => s.censusKey);
  const targets = new Map<string, CoDistrictSiteTarget>();

  for (const d of districts) {
    const unit = d.source_key;
    const site = siteByUnit.get(unit);
    const r = refs.get(unit);
    const o = offices.get(unit);
    if (
      !site ||
      !r ||
      !o ||
      units.get(unit) !== d ||
      !/^census:\d{6}$/u.test(unit) ||
      (!d.census_active && input.reactivated?.has(unit) !== true) ||
      !r.county_geoid ||
      o.source_key !== r.slug ||
      o.slug !== r.slug ||
      o.placeholder ||
      records.get(r.slug) !== o ||
      slugs.get(r.slug) !== r ||
      input.blocked.has(r.slug) ||
      r.origin !== 's04-expand' ||
      r.jurisdiction_kind !== 'special_district' ||
      r.district_key !== 'county_approx:' + unit ||
      o.district_key !== r.district_key ||
      !r.template_key ||
      templates.get(r.template_key) !== o.office_type_id ||
      r.office_type_id !== o.office_type_id ||
      r.schedule !== CO_DISTRICT_REGULAR ||
      r.elected_in_part !== true ||
      (r.seats !== 5 && r.seats !== 7) ||
      o.seats !== r.seats ||
      o.body_size !== r.seats ||
      o.title !== d.name + ' Board of Directors'
    ) {
      continue;
    }
    const county = countyNames.get(r.county_geoid);
    if (
      !county ||
      county.toLowerCase() !== site.county.toLowerCase() ||
      (d.parent_key?.startsWith('tiger:county:') &&
        d.parent_key !== 'tiger:county:' + r.county_geoid)
    ) {
      continue;
    }
    targets.set(unit, {
      office: r.slug,
      unit: unit as `census:${string}`,
      county,
      name: d.name,
      seats: Math.min(o.seats, site.seats),
      site,
    });
  }
  return targets;
}

const state = 'CO';
const source = 'co_district_sites';

const StoredEntrySchema = z.strictObject({
  office: SlugSchema,
  unit: z.string().regex(/^census:\d{6}$/u),
  url: SafeUrlSchema,
  checked: IsoInstantSchema,
  evidence: SiteBoardEvidence.nullable(),
});
type StoredEntry = z.infer<typeof StoredEntrySchema>;

const StoredStateSchema = z
  .strictObject({
    version: z.literal(1),
    entries: z.array(StoredEntrySchema).max(2000),
  })
  .refine(
    (r) =>
      new Set(r.entries.map((e) => e.unit)).size === r.entries.length &&
      new Set(r.entries.map((e) => e.office)).size === r.entries.length,
  );

const DAY = 86_400_000;
export const CO_DISTRICT_SITE_BATCH = 250;
const BUDGET_MS = 30 * 60_000;
const CHECKPOINT = 20;

function matches(target: CoDistrictSiteTarget, row: StoredEntry, day: string): boolean {
  return (
    row.office === target.office &&
    row.unit === target.unit &&
    row.url === target.site.url &&
    row.checked.slice(0, 10) <= day
  );
}

/**
 * Converts one cached district-site board read into RosterHolding records on `day`,
 * dropping expired seats, applying the 60-day post-election hold, and enforcing board capacity
 * and zero-PII checks.
 */
export function coDistrictSiteHoldings(
  target: CoDistrictSiteTarget,
  row: StoredEntry,
  day: string,
): RosterHolding[] {
  const evidence = row.evidence;
  const read = row.checked.slice(0, 10);
  if (
    !evidence ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 30 * DAY ||
    looksPersonal(row.url) ||
    evidence.members.length > target.seats
  ) {
    return [];
  }

  const out: RosterHolding[] = [];
  for (const member of evidence.members) {
    const p = parseSiteDirectorName(member.name);
    const quote = siteBoardQuote(evidence, member);
    if (!p || looksPersonal(quote) || looksPersonal(p.full)) return [];
    const hold = coSiteSeatHold(member.termEnd, day);
    if (hold.status === 'expired') continue;
    const proof = {
      source_url: row.url,
      quote,
      confidence: 'medium' as const,
      checked_at: row.checked,
    };
    out.push({
      kind: 'special_district',
      officeKey: target.office,
      name: p.full,
      first: p.first,
      last: p.last,
      middle: p.middle,
      suffix: p.suffix,
      seatLabel: member.seatLabel,
      since: null,
      termEnd: member.termEnd,
      ...(hold.status === 'held' ? { termEndedOn: hold.termEndedOn, termEndedProof: proof } : {}),
      website: null,
      sinceProof: null,
      termEndProof: member.termEnd === null ? null : proof,
      proof,
    });
  }
  return out.length <= target.seats ? out : [];
}

/**
 * Reads verified Colorado Title 32 special-district board pages on a weekly per-site cadence,
 * deduplicating shared-site fetches across all districts on the same URL.
 */
export async function coloradoDistrictSites(
  ctx: RunContext,
  input: CoDistrictSitesInput,
  dryRun: boolean,
  read: (ctx: RunContext, url: string) => Promise<CoSiteFetchResult> = readCoDistrictSitePage,
  clock: () => number = Date.now,
  sites: readonly CoDistrictSiteEntry[] = CO_DISTRICT_SITES,
) {
  const targets = coloradoDistrictSiteTargets(input, sites);
  const counts = {
    targets: targets.size,
    urls: 0,
    attempted: 0,
    checked: 0,
    missing: 0,
    stopped: 0,
    suspicious: 0,
    scope: 0,
    county: 0,
    capacity: 0,
    conflict: 0,
    expired: 0,
    empty: 0,
    secondHop: 0,
    ok: 0,
    prior: 0,
    offices: 0,
    holders: 0,
  };
  const holdings: RosterHolding[] = [];
  if (targets.size === 0) return { counts, holdings };

  const previous = await readRosterState(ctx, state, source, StoredStateSchema);
  const old = new Map<string, StoredEntry>();
  const now = ctx.now.toISOString();
  if (
    previous &&
    previous.source === source &&
    previous.state === state &&
    previous.read_at <= now
  ) {
    for (const r of previous.payload.entries) {
      const target = targets.get(r.unit);
      if (target && matches(target, r, ctx.today) && r.checked <= previous.read_at) {
        old.set(r.unit, r);
      }
    }
  }

  const active = new Map<string, StoredEntry>();
  const save = async () => {
    if (!dryRun) {
      await writeRosterState(
        ctx,
        {
          source,
          state,
          read_on: ctx.today,
          read_at: now,
          payload: {
            version: 1 as const,
            entries: [...active.values()].sort((a, b) => a.office.localeCompare(b.office)),
          },
        },
        StoredStateSchema,
      );
    }
  };

  // Group targets by board URL so shared multi-district sites are fetched ONCE.
  const byUrl = new Map<string, { targets: CoDistrictSiteTarget[]; last: string }>();
  for (const target of targets.values()) {
    const prior = old.get(target.unit);
    if (prior) active.set(target.unit, prior);
    const due = !prior || Date.parse(ctx.today) - Date.parse(prior.checked.slice(0, 10)) >= 7 * DAY;
    if (!due) continue;
    const group = byUrl.get(target.site.url);
    const checked = prior?.checked ?? '';
    if (group === undefined) {
      byUrl.set(target.site.url, { targets: [target], last: checked });
    } else {
      group.targets.push(target);
      if (checked < group.last) group.last = checked;
    }
  }

  counts.urls = byUrl.size;
  const queue = [...byUrl.entries()].sort(
    (a, b) => (a[1].last || '9999').localeCompare(b[1].last || '9999') || a[0].localeCompare(b[0]),
  );

  const started = clock();
  for (const [url, group] of queue.slice(0, CO_DISTRICT_SITE_BATCH)) {
    if (clock() - started >= BUDGET_MS) break;
    counts.attempted += 1;
    const fetched = await read(ctx, url);
    if (fetched.kind === 'stop') {
      // Transient host failure: preserve any prior dated evidence rather than wiping it.
      counts.stopped += 1;
      continue;
    }
    counts.checked += 1;
    if (fetched.kind === 'missing') {
      counts.missing += group.targets.length;
      for (const target of group.targets) {
        const prior = active.get(target.unit);
        // Preserve previously supported rows within the staleness window instead of wiping them.
        if (prior?.evidence !== undefined && prior.evidence !== null) continue;
        active.set(target.unit, {
          office: target.office,
          unit: target.unit,
          url,
          checked: now,
          evidence: null,
        });
      }
    } else {
      // Bounded one-hop board link cache per normalized URL for targets whose root page yields empty.
      const hopCache = new Map<string, CoSiteFetchResult>();
      const hopUrl = discoverBoardLinks(fetched.html, fetched.finalUrl, 1)[0];
      for (const target of group.targets) {
        let parsed = parseCoDistrictSitePage(fetched.html, target.site, ctx.today, target.seats);
        if (parsed.kind === 'empty' && hopUrl !== undefined) {
          let hopFetched = hopCache.get(hopUrl);
          if (hopFetched === undefined) {
            counts.secondHop += 1;
            hopFetched = await read(ctx, hopUrl);
            hopCache.set(hopUrl, hopFetched);
          }
          if (hopFetched.kind === 'ok') {
            const hopParsed = parseCoDistrictSitePage(
              hopFetched.html,
              target.site,
              ctx.today,
              target.seats,
            );
            if (hopParsed.kind !== 'empty') parsed = hopParsed;
          }
        }
        counts[parsed.kind] += 1;
        if (parsed.kind === 'conflict') {
          ctx.log.warn('local.co_district_site_conflict', {
            office: target.office,
            unit: target.unit,
          });
        }
        if (parsed.kind === 'ok') {
          active.set(target.unit, {
            office: target.office,
            unit: target.unit,
            url,
            checked: now,
            evidence: parsed.data,
          });
        } else {
          const prior = active.get(target.unit);
          // Preserve prior good evidence on empty/transient misses; clear on conflict/capacity/expired/suspicious/scope/county.
          if (parsed.kind === 'empty' && prior?.evidence !== undefined && prior.evidence !== null) {
            continue;
          }
          active.set(target.unit, {
            office: target.office,
            unit: target.unit,
            url,
            checked: now,
            evidence: null,
          });
        }
      }
    }
    if (counts.checked % CHECKPOINT === 0) await save();
  }
  await save();

  for (const row of active.values()) {
    const target = targets.get(row.unit);
    if (!target) continue;
    const members = coDistrictSiteHoldings(target, row, ctx.today);
    if (members.length === 0) continue;
    counts.offices += 1;
    if (row.checked !== now) counts.prior += 1;
    holdings.push(...members);
  }
  counts.holders = holdings.length;
  return { counts, holdings };
}
