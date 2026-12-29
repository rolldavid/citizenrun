// Match a district only inside the existing elected-board inventory.
// Never derive a local boundary, vacancy, term or elected status from this directory.
import { CO_DISTRICT_REGULAR } from '@citizenrun/rules/states/co/special-districts';
import {
  IsoInstantSchema,
  SlugSchema,
  looksPersonal,
  type BJurisdiction,
  type BOffice,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { Fact } from '../../lib/facts.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  NoticeEvidence,
  NoticeLink,
  isCurrentNotice,
  noticeElectionDates,
  noticeName,
  noticeQuote,
  noticeSeatHold,
  noticeSeatTermEnd,
  noticeSigningDay,
  noticeUrl,
  parseCoNotice,
  parseCoNoticeLinks,
  personOf,
  readCoPage,
} from '../../sources/state-local-rosters/co-notices.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { readRosterState, writeRosterState } from './state.ts';

// https://www2.census.gov/geo/docs/reference/codes2020/cou/st08_co_cou2020.txt
// County codes include both consolidated cities, absent from the county office list.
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
type Input = {
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  offices: readonly BOffice[];
  blocked: ReadonlySet<string>;
  /** Census-inactive unit keys reactivated by DOLA Active status in stage 4. */
  reactivated?: ReadonlySet<string>;
};
type Target = { office: string; county: string; unit: string; name: string };
function unique<T>(items: readonly T[], key: (item: T) => string) {
  const index = new Map<string, T | null>();
  for (const item of items) {
    const k = key(item);
    index.set(k, index.has(k) ? null : item);
  }
  return index;
}
export function coloradoTargets(input: Input) {
  const districts = input.units.filter((u) => u.kind === 'special_district' && u.state === 'CO');
  const labels = unique(districts, (u) => noticeName(u.name));
  const units = unique(input.units, (u) => u.source_key);
  const refs = unique(input.refs, (r) => r.jurisdiction_key);
  const slugs = unique(input.refs, (r) => r.slug);
  const offices = unique(input.offices, (o) => o.jurisdiction_key);
  const records = unique(input.offices, (o) => o.source_key);
  const targets = new Map<string, Target>();
  for (const d of districts) {
    const unit = d.source_key,
      label = noticeName(d.name),
      r = refs.get(unit),
      o = offices.get(unit);
    if (
      !r ||
      !o ||
      !label ||
      units.get(unit) !== d ||
      labels.get(label) !== d ||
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
      // The five elected directors serve staggered terms. Only the notice
      // can identify which of those seats are on the upcoming ballot.
      r.elected_in_part !== true ||
      r.seats !== 5 ||
      o.seats !== 5 ||
      o.body_size !== 5 ||
      o.title !== d.name + ' Board of Directors'
    )
      continue;
    const county = countyNames.get(r.county_geoid);
    if (
      !county ||
      (d.parent_key?.startsWith('tiger:county:') &&
        d.parent_key !== 'tiger:county:' + r.county_geoid)
    )
      continue;
    targets.set(label, { office: r.slug, unit, county, name: d.name });
  }
  return targets;
}

const state = 'CO',
  source = 'co_notices';
const entry = z.strictObject({
  link: NoticeLink,
  office: SlugSchema,
  unit: z.string().regex(/^census:\d{6}$/u),
  checked: IsoInstantSchema,
  evidenceChecked: IsoInstantSchema.optional(),
  contentDay: z.iso.date().nullable().optional(),
  evidence: NoticeEvidence.nullable(),
});
type Entry = z.infer<typeof entry>;
const saved = z
  .strictObject({
    version: z.literal(1),
    entries: z.array(entry).max(5000),
    stopped: z.boolean().optional(),
    unread: z.array(NoticeLink.shape.id).max(5000).optional(),
    lastRefusals: z.int().nonnegative().optional(),
  })
  .refine(
    (r) =>
      new Set(r.entries.map((e) => e.link.id)).size === r.entries.length &&
      new Set(r.entries.map((e) => e.office)).size === r.entries.length,
  );

const DAY = 86400000;
export const CO_NOTICE_BATCH = 900;
const BUDGET_MS = 42 * 60_000;
const CHECKPOINT = 20;
function matches(target: Target, row: Entry, day: string) {
  return (
    row.office === target.office &&
    row.unit === target.unit &&
    noticeName(row.link.name) === noticeName(target.name) &&
    row.checked.slice(0, 10) <= day
  );
}

export function coNoticeHoldings(target: Target, row: Entry, day: string): RosterHolding[] {
  const n = row.evidence;
  const read = row.checked.slice(0, 10);
  const evidenceChecked = row.evidenceChecked ?? row.checked;
  const evidenceRead = evidenceChecked.slice(0, 10);
  if (
    !n ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 10 * DAY ||
    !isCurrentNotice(n, row.link, target.county, evidenceRead) ||
    !isCurrentNotice(n, row.link, target.county, day)
  )
    return [];
  const dates = noticeElectionDates(n);
  const out: RosterHolding[] = [];
  const url = noticeUrl(row.link.id);
  for (const member of n.members) {
    const p = personOf(member.name),
      quote = noticeQuote(n, member);
    if (!p || looksPersonal(quote) || looksPersonal(url)) return [];
    const hold = noticeSeatHold(n, member, day);
    if (hold.status === 'expired') continue;
    const proof = {
      source_url: url,
      quote,
      confidence: 'medium' as const,
      checked_at: evidenceChecked,
    };
    const termEnd = noticeSeatTermEnd(n, member);
    const beforeStatedElection = dates !== null && day <= dates.election;
    out.push({
      kind: 'special_district',
      officeKey: target.office,
      name: p.full,
      first: p.first,
      last: p.last,
      middle: p.middle,
      suffix: p.suffix,
      seatLabel: null,
      since: null,
      termEnd,
      ...(hold.status === 'held' ? { termEndedOn: hold.termEndedOn, termEndedProof: proof } : {}),
      website: null,
      sinceProof: null,
      termEndProof: termEnd === null ? null : proof,
      ...(member.up === null || !beforeStatedElection ? {} : { seatUpNext: member.up }),
      proof,
    });
  }
  return out;
}

export function coNoticeMeetingFact(target: Target, row: Entry, day: string): Fact | null {
  const n = row.evidence;
  const read = row.checked.slice(0, 10);
  const evidenceChecked = row.evidenceChecked ?? row.checked;
  const evidenceRead = evidenceChecked.slice(0, 10);
  if (
    !n?.meetingSchedule ||
    !n.meetingTimes ||
    n.meetingTimes.length === 0 ||
    !matches(target, row, day) ||
    Date.parse(day) - Date.parse(read) >= 10 * DAY ||
    !isCurrentNotice(n, row.link, target.county, evidenceRead) ||
    !isCurrentNotice(n, row.link, target.county, day)
  ) {
    return null;
  }
  const url = noticeUrl(row.link.id);
  const quote = [n.district, n.meetingSchedule, n.dated].join(' … ');
  if (looksPersonal(quote) || looksPersonal(url)) return null;
  const value = [...n.meetingTimes];
  return {
    table: 'offices',
    key: target.office,
    field: 'meeting_times',
    value,
    evidence: {
      kind: 'page',
      value,
      rule_citation: null,
      source_url: url,
      quote,
      checked_at: evidenceChecked,
    },
    origin: 's09-local',
  };
}

// Two bounded serial passes can cover the 1,744 matched districts.
// Keep the weekly per-notice cadence and each notice's own checked_at.
// Interrupted runs reuse completed checkpoints, including negative reads.
export async function coloradoNotices(
  ctx: RunContext,
  input: Input,
  dryRun: boolean,
  read: typeof readCoPage = readCoPage,
  clock: () => number = Date.now,
) {
  const targets = coloradoTargets(input);
  const counts = {
    targets: targets.size,
    directory: 0,
    matched: 0,
    attempted: 0,
    cooling: 0,
    remaining: 0,
    checked: 0,
    missing: 0,
    identity: 0,
    scope: 0,
    board: 0,
    layout: 0,
    dates: 0,
    ok: 0,
    stopped: 0,
    prior: 0,
    preserved: 0,
    skippedSeats: 0,
    refusals: 0,
    refusalAlarm: false,
    offices: 0,
    holders: 0,
    next: 0,
    meetings: 0,
  };
  const holdings: RosterHolding[] = [];
  const facts: Fact[] = [];
  if (!targets.size) return { counts, holdings, facts };
  const previous = await readRosterState(ctx, state, source, saved);
  const old = new Map<string, Entry>();
  const unread = new Set<string>();
  let stopped = false;
  let priorRefusals = 0;
  const now = ctx.now.toISOString();
  if (
    previous &&
    previous.source === source &&
    previous.state === state &&
    previous.read_at <= now
  ) {
    priorRefusals = previous.payload.lastRefusals ?? 0;
    if (previous.read_on === ctx.today) {
      stopped = previous.payload.stopped === true;
      for (const id of previous.payload.unread ?? []) unread.add(id);
    }
    for (const r of previous.payload.entries) {
      const target = targets.get(noticeName(r.link.name));
      if (target && matches(target, r, ctx.today) && r.checked <= previous.read_at)
        old.set(r.link.id, r);
    }
  }
  const active = new Map<string, Entry>();
  const save = async () => {
    if (!dryRun)
      await writeRosterState(
        ctx,
        {
          source,
          state,
          read_on: ctx.today,
          read_at: now,
          payload: {
            version: 1 as const,
            stopped,
            unread: [...unread].sort(),
            lastRefusals: counts.refusals,
            entries: [...active.values()].sort((a, b) => a.office.localeCompare(b.office)),
          },
        },
        saved,
      );
  };
  // A second pass the same day may continue a bounded batch, but must
  // not immediately retry a host refusal or a failed layout.
  const page = stopped ? { kind: 'stop' as const } : await read(ctx);
  const links = page.kind === 'ok' ? parseCoNoticeLinks(page.html) : [];
  counts.directory = links.length;
  // An empty login shell or truncated index cannot validate any new notice.
  if (links.length < 1000 || links.length > 5000) {
    counts.stopped++;
    for (const [k, r] of old) active.set(k, r);
    if (!stopped) {
      stopped = true;
      await save();
    }
  } else {
    const queue: { target: Target; link: NoticeLink; last: string }[] = [];
    for (const link of links) {
      const target = targets.get(noticeName(link.name));
      if (!target) continue;
      counts.matched++;
      const cached = old.get(link.id);
      const prior = cached && matches(target, cached, ctx.today) ? cached : undefined;
      if (prior) active.set(link.id, prior);
      if (unread.has(link.id)) {
        counts.cooling++;
        continue;
      }
      if (!prior || Date.parse(ctx.today) - Date.parse(prior.checked.slice(0, 10)) >= 7 * DAY)
        queue.push({ target, link, last: prior?.checked ?? '' });
    }
    // Service overdue boards before unseen ones, then rotate in stable order.
    queue.sort(
      (a, b) =>
        (a.last || '9999').localeCompare(b.last || '9999') ||
        a.target.office.localeCompare(b.target.office),
    );
    const started = clock();
    let layoutFailures = 0;
    for (const { link, target } of queue.slice(0, CO_NOTICE_BATCH)) {
      if (clock() - started >= BUDGET_MS) break;
      counts.attempted++;
      const body = await read(ctx, link.id);
      if (body.kind === 'stop') {
        stopped = true;
        counts.stopped++;
        break;
      }
      const result =
        body.kind === 'ok' ? parseCoNotice(body.html, link, target.county, ctx.today) : body;
      counts[result.kind]++;
      // A redesigned site or challenge returning HTTP 200 must not wipe
      // prior dated evidence. Stop after three consecutive unreadable pages.
      if (result.kind === 'layout') {
        unread.add(link.id);
        if (++layoutFailures >= 3) {
          stopped = true;
          counts.stopped++;
          break;
        }
        continue;
      }
      layoutFailures = 0;
      counts.checked++;
      if (result.kind === 'ok') {
        counts.skippedSeats += result.data.skippedSeats ?? 0;
        active.set(link.id, {
          link,
          unit: target.unit,
          office: target.office,
          checked: now,
          evidenceChecked: now,
          contentDay: noticeSigningDay(result.data),
          evidence: result.data,
        });
      } else if (result.kind === 'missing') {
        active.set(link.id, {
          link,
          unit: target.unit,
          office: target.office,
          checked: now,
          contentDay: null,
          evidence: null,
        });
      } else {
        counts.refusals++;
        const prior = active.get(link.id);
        // Never overwrite a valid earlier board with null when a renewed notice
        // cannot be parsed; keep the last good board until it expires by rule.
        if (
          prior?.evidence &&
          isCurrentNotice(prior.evidence, prior.link, target.county, ctx.today)
        ) {
          counts.preserved++;
          active.set(link.id, {
            link,
            unit: target.unit,
            office: target.office,
            checked: now,
            evidenceChecked: prior.evidenceChecked ?? prior.checked,
            contentDay: prior.contentDay ?? noticeSigningDay(prior.evidence),
            evidence: prior.evidence,
          });
        } else {
          active.set(link.id, {
            link,
            unit: target.unit,
            office: target.office,
            checked: now,
            contentDay: null,
            evidence: null,
          });
        }
      }
      if (counts.checked % CHECKPOINT === 0) await save();
    }
    counts.refusalAlarm = counts.refusals - priorRefusals >= 20;
    counts.remaining = queue.length - counts.attempted;
    // Entries for dropped, changed, competing or now-ineligible links leave
    // the active set, including when a fully refreshed list requires no reads.
    await save();
  }
  for (const row of active.values()) {
    const target = targets.get(noticeName(row.link.name));
    if (!target) continue;
    const members = coNoticeHoldings(target, row, ctx.today);
    if (!members.length) continue;
    counts.offices++;
    if ((row.evidenceChecked ?? row.checked) !== now) counts.prior++;
    counts.next += members.filter((m) => m.seatUpNext !== undefined).length;
    const meetingFact = coNoticeMeetingFact(target, row, ctx.today);
    if (meetingFact) {
      counts.meetings++;
      facts.push(meetingFact);
    }
    holdings.push(...members);
  }
  counts.holders = holdings.length;
  return { counts, holdings, facts };
}
