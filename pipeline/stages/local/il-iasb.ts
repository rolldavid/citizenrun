// Illinois school boards: pace the association's public directory over a week.
// Daily refreshes retain each district's own evidence time, never the menu's.
import { IsoDateSchema, IsoInstantSchema, SlugSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import { z } from 'zod';
import { schoolSites } from '../../crawl/bodies-discover.ts';
import { readStageMeta, type RunContext } from '../../lib/runner.ts';
import { baseSchoolAgencies, type SchoolAgencies } from '../../sources/school-agencies.ts';
import {
  District,
  IasbBoard,
  iasbBoard,
  iasbIndex,
  iasbKey,
  iasbUrl,
  readIasbPage,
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
    .regex(/^[a-z0-9.-]+$/),
  tried: IsoDateSchema,
  evidence: z.strictObject({ at: IsoInstantSchema, members: IasbBoard }).nullable(),
});
type Entry = z.infer<typeof Attempt>;
type Target = Omit<Entry, 'tried' | 'evidence'>;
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

function unique<T>(items: Iterable<T>, key: (r: T) => string) {
  const m = new Map<string, T | null>();
  for (const r of items) {
    const k = key(r);
    m.set(k, m.has(k) ? null : r);
  }
  return m;
}

export function iasbTargets(input: Input, agencies: SchoolAgencies, districts: readonly string[]) {
  const sites = schoolSites(agencies);
  const menu = unique(districts, iasbKey);
  // Census may spell out what CCD abbreviates. An alias belongs only
  // to its crosswalk LEA, even when another board is outside the queue.
  const labels = new Map<string, string | null>();
  function note(name: string, lea: string | null) {
    const k = iasbKey(name);
    labels.set(k, labels.has(k) && labels.get(k) !== lea ? null : lea);
  }
  for (const a of agencies.directory.values()) if (a.fips === '17') note(a.name, a.leaid);
  for (const u of input.units.values())
    if (u?.kind === 'school_district' && u.state === 'IL')
      note(u.name, u.census_id ? (agencies.byPid6.get(u.census_id)?.leaid ?? null) : null);
  const boards = input.refs.filter((r) => r.office_type_id === 'school-board');
  const byUnit = unique(boards, (r) => r.jurisdiction_key);
  const byGeo = unique(boards, (r) => r.district_key.slice(-7));
  const targets: Target[] = [];
  for (const r of boards) {
    const u = input.units.get(r.jurisdiction_key);
    if (
      !u?.census_id ||
      u.source_key !== 'census:' + u.census_id ||
      byUnit.get(u.source_key) !== r ||
      !schoolBoardOffice('IL', r, input.records.get(r.slug), u) ||
      r.schedule !== 'il_consolidated' ||
      r.track_set !== 'il_consolidated_nonpartisan' ||
      r.partisan === true ||
      input.records.get(r.slug)?.partisan === true
    )
      continue;
    const site = sites.get(u.census_id);
    const agency = agencies.byPid6.get(u.census_id);
    if (!site || !agency || byGeo.get(agency.leaid) !== r) continue;
    const keys = [...new Set([iasbKey(site.name), iasbKey(u.name)])];
    if (keys.some((k) => labels.get(k) !== agency.leaid || menu.get(k) === null)) continue;
    const names = keys.map((k) => menu.get(k)).filter((s) => !!s);
    const district = names[0];
    if (names.length !== 1 || !district) continue;
    const number = (s: string) =>
      iasbKey(s)
        .match(/\d+(?:[.]\d+)?[a-z]?/g)
        ?.join('|');
    if ([site.name, u.name].some((n) => number(n) && number(n) !== number(district))) continue;
    targets.push({ slug: r.slug, district, lea: agency.leaid, host: site.host });
  }
  return targets;
}

function aligned(target: Target, r: Entry) {
  return (
    r.slug === target.slug &&
    r.lea === target.lea &&
    r.district === target.district &&
    r.host === target.host
  );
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
    const members = page.kind === 'ok' ? iasbBoard(page.html, t.district, t.host) : null;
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
  const agencies = await baseSchoolAgencies(ctx, await readStageMeta(ctx.bucket, 's01-base', 'IL'));
  if (!agencies) return null;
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
  let targets = iasbTargets(input, agencies, prior?.entries.map((r) => r.district) ?? []);
  if (stored?.read_on !== today || pendingIasb(today, prior)) {
    const index = await readIasbPage(ctx);
    const labels = index.kind === 'ok' ? iasbIndex(index.html) : null;
    if (labels) {
      targets = iasbTargets(input, agencies, labels);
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
