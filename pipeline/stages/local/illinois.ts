import { isRosterReadKept } from './roster-retention.ts';
import type { BJurisdiction, BOffice, FieldMetaRow } from '@citizenrun/shared';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import {
  IsoDateSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  SlugSchema,
  nameKey,
  parseName,
} from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import type { RosterHolding } from '../s09-local.ts';
import {
  IllinoisOfficer,
  IL_UNITS,
  fiscalEvidence,
  fiscalUrl,
  ilCountyKey,
  ilUnitKey,
  validOfficer,
  officerText,
  illinoisOfficials,
  illinoisTitle,
  readIllinoisFile,
  sameIllinoisOfficer,
} from '../../sources/state-local-rosters/il-comptroller.ts';
import { holderName } from '../../sources/state-local-rosters/types.ts';

function byteOrder(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}
type Input = {
  units: readonly BJurisdiction[];
  refs: readonly OfficeRefRow[];
  records: ReadonlyMap<string, BOffice>;
};
export function illinoisTargets(input: Input) {
  const units = new Map(
    input.units
      .filter((r) => r.state === 'IL' && r.census_active === true)
      .map((u) => [u.source_key, u]),
  );
  const counties = new Map<string, string | null>();
  const targets = new Map<string, string | null>();
  const villagePresidents = new Set<string>();
  const regularTownOffices = new Set<string>();
  for (const r of input.refs) {
    const county = r.county_geoid;
    if (!county || !/^17\d{3}$/.test(county) || r.origin !== 's04-expand') continue;
    const unit = units.get(r.jurisdiction_key);
    if (!unit || unit.kind !== r.jurisdiction_kind) continue;
    if (
      unit.kind === 'county' &&
      unit.name.endsWith(' County') &&
      r.district_key === 'tiger:county:' + county
    ) {
      const key = ilCountyKey(unit.name.slice(0, -7));
      counties.set(key, counties.has(key) && counties.get(key) !== county ? null : county);
      continue;
    }
    const o = input.records.get(r.slug);
    if (unit.kind === 'special_district') {
      // 75 ILCS 16/30-40(b) requires the president to be a trustee.
      // The treasurer can be appointed from outside the board.
      if (
        !o ||
        o.placeholder ||
        o.slug !== r.slug ||
        o.source_key !== r.slug ||
        r.template_key !== 'library-trustees' ||
        r.office_type_id !== 'special-district-other' ||
        o.office_type_id !== r.office_type_id ||
        r.district_key !== 'county_approx:' + unit.source_key ||
        o.district_key !== r.district_key ||
        o.jurisdiction_key !== unit.source_key ||
        r.schedule !== 'il_consolidated' ||
        r.track_set !== 'il_consolidated_nonpartisan' ||
        r.party !== null ||
        r.stagger_group !== null ||
        r.seats !== 7 ||
        r.template_seats !== 7 ||
        r.body_size !== 7 ||
        o.body_size !== 7 ||
        o.seats !== 7 ||
        r.term_years !== 6 ||
        o.term_years !== 6 ||
        o.title !== unit.name + ' Board of Trustees' ||
        !unit.name.endsWith(' Public Library District') ||
        (unit.parent_key?.startsWith('tiger:county:') &&
          unit.parent_key !== 'tiger:county:' + county)
      )
        continue;
      const key = [county, 'public_library_district', ilUnitKey(unit.name), 'president'].join('|');
      targets.set(key, targets.has(key) ? null : r.slug);
      continue;
    }
    if (
      !o ||
      o.placeholder ||
      o.seats !== 1 ||
      r.seats !== 1 ||
      o.jurisdiction_key !== r.jurisdiction_key ||
      o.office_type_id !== r.office_type_id ||
      o.district_key !== r.district_key
    )
      continue;
    const township = unit.kind === 'township';
    if (
      township
        ? !/^tiger:cousub:17\d{8}$/.test(o.district_key) ||
          !o.district_key.startsWith('tiger:cousub:' + county)
        : unit.kind !== 'city' || !/^tiger:place:17\d{5}$/.test(o.district_key)
    )
      continue;
    const allowed = township
      ? { 'township-board': 'Supervisor', 'township-officer': 'Clerk' }
      : { mayor: unit.name.endsWith(' village') ? 'President' : 'Mayor', 'city-officer': 'Clerk' };
    if (
      township &&
      r.schedule === 'il_township' &&
      r.track_set === 'il_township_caucus' &&
      r.template_seats === 1 &&
      r.stagger_group === null &&
      !r.elected_in_part &&
      r.term_years === 4 &&
      o.term_years === 4 &&
      o.slug === r.slug &&
      o.source_key === r.slug &&
      ((r.template_key === 'township-supervisor' && r.office_type_id === 'township-board') ||
        (r.template_key === 'township-clerk' && r.office_type_id === 'township-officer'))
    )
      regularTownOffices.add(r.slug);
    const consolidated =
      unit.kind === 'city' &&
      o.slug === r.slug &&
      o.source_key === r.slug &&
      r.template_seats === 1 &&
      r.schedule === 'il_consolidated' &&
      r.track_set === 'il_consolidated_nonpartisan' &&
      r.stagger_group === null &&
      r.party === null;
    const treasurer =
      consolidated &&
      unit.name.endsWith(' city') &&
      r.template_key === 'city-treasurer' &&
      r.office_type_id === 'city-officer';
    const title = treasurer
      ? 'Treasurer'
      : Object.entries(allowed).find(([type]) => type === r.office_type_id)?.[1];
    if (!title || o.title !== unit.name + ' ' + title) continue;
    if (
      consolidated &&
      r.template_key === 'village-president' &&
      title === 'President' &&
      r.term_years === 4 &&
      o.term_years === 4
    )
      villagePresidents.add(r.slug);
    const kindSuffix = township
      ? ' township'
      : unit.name.endsWith(' village')
        ? ' village'
        : ' city';
    if (!unit.name.endsWith(kindSuffix)) continue;
    const unitStem = unit.name.slice(0, -kindSuffix.length);
    const key = [county, kindSuffix.trim(), ilUnitKey(unitStem), title.toLowerCase()].join('|');
    targets.set(key, targets.has(key) ? null : r.slug);
  }
  return (r: IllinoisOfficer) => {
    if (!validOfficer(r)) return null;
    const county = counties.get(ilCountyKey(r.county));
    const canonical = illinoisTitle(r.kind, r.title);
    const key =
      r.kind === 'Public Library District'
        ? [
            county,
            'public_library_district',
            ilUnitKey(
              / public library dist(?:rict|\.)?$/iu.test(r.unit) ? r.unit : r.unit + ' ' + r.kind,
            ),
            canonical.toLowerCase(),
          ].join('|')
        : [county, r.kind.toLowerCase(), ilUnitKey(r.unit), canonical.toLowerCase()].join('|');
    const office = county ? (targets.get(key) ?? null) : null;
    if (
      office &&
      r.kind === 'Township' &&
      (r.role === 'CEO') !== (canonical === 'Supervisor') &&
      !regularTownOffices.has(office)
    )
      return null;
    return office &&
      r.kind === 'Village' &&
      (r.title === 'Mayor' || r.title === 'Village Mayor') &&
      !villagePresidents.has(office)
      ? null
      : office;
  };
}

// This receipt checks a specific closed fiscal year, not a service date or
// government term. The name and title still have to recur in each new extract.
const Receipt = z.strictObject({
  checked: IsoInstantSchema,
  url: SafeUrlSchema,
  year: z.literal('2026'),
  quote: z.string().min(1).max(300),
});
const Lead = z.strictObject({
  office: SlugSchema,
  row: IllinoisOfficer,
  verify: z.literal('match_fy2026_officer'),
  tried: IsoDateSchema.nullable(),
  evidence: Receipt.nullable(),
});
type Lead = z.infer<typeof Lead>;
// The larger register shares its host and workflow with other readers.
// Allow a bounded group of serial fiscal requests per day across retries.
const maxChecks = 600;
const budgetMs = 30 * 60_000;
export const IllinoisState = z.strictObject({
  progress: z
    .strictObject({
      day: IsoDateSchema,
      requested: z.number().int().min(0).max(maxChecks),
      status: z.enum(['pending', 'finished', 'failed']),
    })
    .optional(),
  source: z.literal(IL_UNITS),
  provenance: z.literal('self_reported_registration_and_annual_reports'),
  leads: z.array(Lead).max(10000),
});
type IllinoisState = z.infer<typeof IllinoisState>;
type Lookup = ReturnType<typeof illinoisTargets>;

// FY 2026 follows the May 2025 municipal and township turnover. Reassess
// before the next consolidated election or when the fiscal edition changes.
export function inIllinoisPeriod(day: string) {
  return day >= '2026-12-20' && day < '2027-03-01';
}
function recent(lead: Lead, now: string) {
  const e = lead.evidence;
  if (
    !e ||
    e.url !== fiscalUrl(lead.row) ||
    !lead.tried ||
    e.checked.slice(0, 10) > lead.tried ||
    lead.tried > now.slice(0, 10) ||
    e.checked > now ||
    !inIllinoisPeriod(e.checked.slice(0, 10))
  )
    return false;
  const role = lead.row.role === 'CEO' ? 'Chief Executive Officer' : 'Chief Financial Officer';
  const parts = e.quote.split(' … ');
  return (
    parts.length === 4 &&
    parts[0]?.toLowerCase() === 'for fiscal year' &&
    parts[1] === '2026' &&
    parts[2]?.toLowerCase() === role.toLowerCase() &&
    parts[3] !== undefined &&
    sameIllinoisOfficer(lead.row, parts[3]) &&
    Date.parse(now) - Date.parse(e.checked) <= 45 * 86400000
  );
}

function spentChecks(today: string, previous: IllinoisState | null) {
  const legacy = new Set(previous?.leads.filter((l) => l.tried === today).map((l) => l.row.code));
  return Math.max(legacy.size, previous?.progress?.day === today ? previous.progress.requested : 0);
}
export function pendingIllinois(today: string, previous: IllinoisState) {
  if (previous.progress)
    return (
      previous.progress.day === today &&
      previous.progress.status === 'pending' &&
      spentChecks(today, previous) < maxChecks
    );
  // The original 100-request checkpoint predated explicit progress. Carry
  // its spent budget and its tried codes forward, including negative checks.
  return (
    spentChecks(today, previous) === 100 &&
    previous.leads.some((l) => l.tried === today && l.evidence?.checked.slice(0, 10) === today)
  );
}
export async function checkIllinois(
  ctx: Pick<RunContext, 'fetcher' | 'now' | 'today'>,
  lookup: Lookup,
  previous: IllinoisState | null,
  limit = maxChecks,
  controls: { save?: (state: IllinoisState) => Promise<void>; clock?: () => number } = {},
) {
  if (!inIllinoisPeriod(ctx.today)) return null;
  if (previous?.progress?.day === ctx.today && previous.progress.status === 'failed')
    return previous;
  const clock = controls.clock ?? (() => performance.now());
  const start = clock();
  const csv = await readIllinoisFile(ctx);
  if (csv === null) return null;
  const rows = illinoisOfficials(csv);
  // The public extract contains over 1,400 townships. An incomplete or
  // restructured report must not silently replace the prior batch.
  if (
    !rows ||
    rows.filter(
      (r) =>
        r.kind === 'Township' &&
        r.role === 'CEO' &&
        illinoisTitle(r.kind, r.title) === 'Supervisor',
    ).length < 700
  )
    return null;
  const prior = new Map(previous?.leads.map((l) => [l.office, l]));
  // Throttle by government code even if the current extract changes a name.
  // Only an exact officer match can independently keep its proof.
  const triedByCode = new Map<string, string>();
  for (const l of previous?.leads ?? []) {
    if (l.tried && l.tried <= ctx.today && l.tried > (triedByCode.get(l.row.code) ?? ''))
      triedByCode.set(l.row.code, l.tried);
  }
  const unique = new Map<string, Lead | null>();
  const now = ctx.now.toISOString();
  for (const row of rows) {
    const office = lookup(row);
    if (!office) continue;
    if (unique.has(office)) {
      unique.set(office, null);
      continue;
    }
    const old = prior.get(office);
    const same = old && old.row.role === row.role && officerText(old.row) === officerText(row);
    const evidence = same && recent(old, now) ? old.evidence : null;
    const tried = triedByCode.get(row.code) ?? null;
    unique.set(office, { office, row, evidence, tried, verify: 'match_fy2026_officer' });
  }
  const leads = [...unique.values()].filter((l) => l !== null);
  const groups = new Map<string, Lead[]>();
  for (const lead of leads) {
    const list = groups.get(lead.row.code) ?? [];
    list.push(lead);
    groups.set(lead.row.code, list);
  }
  // Resume oldest checks first. Prefer a page which can confirm both the
  // supervisor and clerk when two units have the same priority.
  const todo = [...groups.values()]
    .flatMap((group) => {
      const first = group[0];
      if (!first) return [];
      const oldest = group.map((l) => l.tried ?? '').sort()[0] ?? '';
      return [{ group, first, oldest }];
    })
    .sort(
      (a, b) =>
        byteOrder(a.oldest, b.oldest) ||
        b.group.length - a.group.length ||
        byteOrder(a.first.row.code, b.first.row.code),
    );
  const spent = spentChecks(ctx.today, previous);
  let requested = 0;
  const snapshot = (status: 'pending' | 'finished' | 'failed') =>
    IllinoisState.parse({
      source: IL_UNITS,
      provenance: 'self_reported_registration_and_annual_reports',
      leads,
      progress: { day: ctx.today, requested: Math.min(maxChecks, spent + requested), status },
    });
  for (const { first, group, oldest } of todo) {
    if (oldest && Date.parse(ctx.today) - Date.parse(oldest) < 7 * 86400000) break;
    if (spent + requested >= maxChecks) break;
    if (requested >= limit || clock() - start >= budgetMs) return snapshot('pending');
    requested++;
    const html = await readIllinoisFile(ctx, first.row).catch(() => null);
    if (html === null) {
      // Stop the host on a failed request, but let the next run continue
      // with another unit. The date of any prior receipt stays unchanged.
      for (const lead of group) lead.tried = ctx.today;
      return snapshot('failed');
    }
    for (const lead of group) {
      const proof = fiscalEvidence(html, lead.row);
      lead.tried = ctx.today;
      lead.evidence = proof
        ? { checked: now, url: fiscalUrl(lead.row), year: '2026', quote: proof.quote }
        : null;
    }
    if (controls.save && requested % 25 === 0) await controls.save(snapshot('pending'));
  }
  return snapshot('finished');
}

export function illinoisHoldings(
  state: IllinoisState,
  lookup: Lookup,
  checkedAt: string,
  now: string,
  blocked: ReadonlySet<string>,
) {
  const result: RosterHolding[] = [];
  if (
    !inIllinoisPeriod(now.slice(0, 10)) ||
    !inIllinoisPeriod(checkedAt.slice(0, 10)) ||
    checkedAt > now ||
    !isRosterReadKept(checkedAt.slice(0, 10), now.slice(0, 10))
  )
    return result;
  const seen = new Set<string>(),
    duplicates = new Set<string>();
  for (const lead of state.leads) {
    if (seen.has(lead.office)) duplicates.add(lead.office);
    seen.add(lead.office);
  }
  for (const lead of state.leads) {
    const { office, row } = lead;
    if (
      !validOfficer(row) ||
      duplicates.has(office) ||
      lookup(row) !== office ||
      blocked.has(office) ||
      !recent(lead, checkedAt) ||
      !recent(lead, now)
    )
      continue;
    const fullName = row.first + ' ' + row.last;
    const parsed = holderName(fullName);
    result.push({
      kind: 'directory',
      ...(checkedAt.slice(0, 10) < now.slice(0, 10) ? { carried: true as const } : {}),
      officeKey: office,
      name: fullName,
      first: parsed?.first ?? row.first,
      last: parsed?.last ?? row.last,
      middle: parsed?.middle ?? null,
      suffix: parsed?.suffix ?? null,
      seatLabel: null,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: IL_UNITS,
        quote: officerText(row),
        checked_at: checkedAt,
        confidence: 'medium',
      },
    });
  }
  return result;
}

const IL_COUNTY_TOWNSHIP_YEARBOOKS: ReadonlySet<string> = new Set([
  'il-dekalb-townships',
  'il-whiteside-townships',
]);

/** True when a directory key belongs to an Illinois county township yearbook/roster. */
export function isIllinoisTownshipYearbookDirectory(directory: string | undefined): boolean {
  if (directory === undefined) return false;
  return IL_COUNTY_TOWNSHIP_YEARBOOKS.has(directory) || /^il-\d{5}-townships$/u.test(directory);
}

/** True when an office ref is a single-seat Illinois township supervisor office. */
export function isIllinoisTownshipSupervisorRef(ref: OfficeRefRow | undefined): boolean {
  return (
    ref !== undefined &&
    ref.jurisdiction_kind === 'township' &&
    ref.office_type_id === 'township-board' &&
    ref.seats === 1
  );
}

function holdingNameKey(holding: Pick<RosterHolding, 'first' | 'last' | 'name'>): string | null {
  if (holding.first !== null || holding.last !== null) {
    return nameKey(holding.first, holding.last);
  }
  const parts = parseName(holding.name, 'auto');
  return nameKey(parts.first, parts.last);
}

function withConflictEntries(proof: FieldMetaRow, dropped: readonly RosterHolding[]): FieldMetaRow {
  const added = dropped.map((item) => ({
    value: item.name.slice(0, 500),
    source_url: item.proof.source_url,
    quote: item.proof.quote,
    checked_at: item.proof.checked_at,
  }));
  if (added.length === 0) return proof;
  const merged = [...(proof.conflict ?? []), ...added].slice(0, 5);
  return { ...proof, conflict: merged };
}

/**
 * Reconciles Illinois Comptroller supervisor rows with county township yearbook rows on single-seat
 * township supervisor offices. When both sources name different people, keeps the currently shown
 * person (falling back to the state file over an older county yearbook when none is shown yet) and
 * records the superseded source in `proof.conflict`.
 */
export function reconcileIllinoisSupervisors(input: {
  readonly holdings: readonly RosterHolding[];
  readonly stateHoldings: readonly RosterHolding[];
  readonly refs: ReadonlyMap<string, OfficeRefRow>;
  readonly shownToday?: ReadonlyMap<string, string>;
}): {
  readonly holdings: RosterHolding[];
  readonly addedStateCount: number;
  readonly conflicts: number;
} {
  const existingByOffice = new Map<string, RosterHolding[]>();
  for (const holding of input.holdings) {
    const list = existingByOffice.get(holding.officeKey);
    if (list === undefined) existingByOffice.set(holding.officeKey, [holding]);
    else list.push(holding);
  }

  const replacements = new Map<string, RosterHolding[]>();
  const appended: RosterHolding[] = [];
  let addedStateCount = 0;
  let conflicts = 0;

  for (const stateHolding of input.stateHoldings) {
    const officeKey = stateHolding.officeKey;
    const existing = existingByOffice.get(officeKey);
    if (existing === undefined || existing.length === 0) {
      appended.push(stateHolding);
      addedStateCount += 1;
      continue;
    }
    const ref = input.refs.get(officeKey);
    const allYearbooks =
      isIllinoisTownshipSupervisorRef(ref) &&
      existing.every(
        (h) => h.kind === 'directory' && isIllinoisTownshipYearbookDirectory(h.directory),
      );
    if (!allYearbooks) {
      continue;
    }

    const stateKey = holdingNameKey(stateHolding);
    const differing = existing.filter((h) => holdingNameKey(h) !== stateKey);
    if (differing.length === 0) {
      continue;
    }

    conflicts += 1;
    const shown = input.shownToday?.get(officeKey) ?? null;
    const matchingYearbook =
      shown === null ? undefined : existing.find((h) => holdingNameKey(h) === shown);
    if (matchingYearbook !== undefined) {
      replacements.set(
        officeKey,
        existing.map((h) =>
          h === matchingYearbook
            ? { ...h, proof: withConflictEntries(h.proof, [stateHolding]) }
            : h,
        ),
      );
    } else {
      replacements.set(officeKey, [
        { ...stateHolding, proof: withConflictEntries(stateHolding.proof, differing) },
      ]);
      addedStateCount += 1;
    }
  }

  const out: RosterHolding[] = [];
  const emittedReplaced = new Set<string>();
  for (const holding of input.holdings) {
    const replaced = replacements.get(holding.officeKey);
    if (replaced === undefined) {
      out.push(holding);
    } else if (!emittedReplaced.has(holding.officeKey)) {
      emittedReplaced.add(holding.officeKey);
      out.push(...replaced);
    }
  }
  out.push(...appended);
  return { holdings: out, addedStateCount, conflicts };
}
