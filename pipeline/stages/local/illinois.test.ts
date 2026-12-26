import { Readable } from 'node:stream';
import { describe, it, expect } from 'vitest';
import { jurisdiction, office, officeRef } from '../../bundle/testing/rows.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fakeFetcher } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  IL_UNITS,
  illinoisOfficials,
  fiscalEvidence,
  fiscalUrl,
} from '../../sources/state-local-rosters/il-comptroller.ts';
import type { IllinoisOfficer } from '../../sources/state-local-rosters/il-comptroller.ts';
import {
  checkIllinois,
  illinoisHoldings,
  illinoisTargets,
  pendingIllinois,
  reconcileIllinoisSupervisors,
  IllinoisState,
} from './illinois.ts';

const sample: IllinoisOfficer = {
  county: 'Fixture',
  unit: 'Example',
  code: '001/010/01',
  kind: 'Township',
  title: 'Supervisor',
  role: 'CEO',
  first: 'Taylor',
  last: 'Sample',
};
const clerk: IllinoisOfficer = {
  ...sample,
  first: 'River',
  last: 'Example',
  role: 'CFO',
  title: 'Clerk',
};
const other: IllinoisOfficer = { ...sample, code: '001/020/01', unit: 'Second' };
const day = '2026-12-20',
  at = day + 'T00:00:00.000Z';
const header = Array.from({ length: 70 }, (_, i) => 'Ignored' + String(i));
header.splice(0, 4, 'County', 'UnitName', 'Description', 'Code');
header.splice(8, 3, 'FirstName', 'LastName', 'Title');
for (const [index, prefix] of ['CEO', 'CFO', 'PA', 'TIF', 'FOIA'].entries())
  header.splice(15 + 11 * index, 3, prefix + 'FName', prefix + 'LName', prefix + 'Title');
function fields(lead: IllinoisOfficer, extra: Record<string, string> = {}) {
  const values: Record<string, string> = {
    County: lead.county,
    UnitName: lead.unit,
    Description: lead.kind,
    Code: lead.code,
    CEOFName: lead.first,
    CEOLName: lead.last,
    CEOTitle: lead.title,
    ...extra,
  };
  return header.map((k) => values[k] ?? 'Private contact').join(',');
}
function csv(...rows: string[]) {
  return [header.join(','), ...rows].join('\r\n');
}
const paired = { CFOFName: clerk.first, CFOLName: clerk.last, CFOTitle: clerk.title };
function detail(r = sample) {
  return (
    '<h1>' +
    r.unit +
    ' - A ' +
    r.kind +
    ' in ' +
    r.county +
    ' County</h1><input type="hidden" name="Code" value="' +
    r.code +
    '"><table><tr><td>For Fiscal Year</td><td>2026</td></tr><tr><td>Chief Executive Officer</td><td>' +
    r.first +
    ' ' +
    r.last +
    '</td></tr><tr><td>Chief Financial Officer</td><td>River Example</td></tr></table>'
  );
}

function model() {
  const county = jurisdiction('census:990001', {
    kind: 'county',
    name: 'Fixture County',
    state: 'IL',
    census_active: true,
  });
  const unit = jurisdiction('census:990002', {
    kind: 'township',
    name: 'Example township',
    state: 'IL',
    census_active: true,
  });
  const target = office('il-fixture-supervisor', {
    jurisdiction_key: unit.source_key,
    district_key: 'tiger:cousub:1700100001',
    office_type_id: 'township-board',
    title: 'Example township Supervisor',
    seats: 1,
  });
  const refs = [
    officeRef('il-fixture-county', {
      jurisdiction_key: county.source_key,
      jurisdiction_kind: 'county',
      county_geoid: '17001',
      district_key: 'tiger:county:17001',
    }),
    officeRef(target.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'township',
      district_key: target.district_key,
      county_geoid: '17001',
      office_type_id: target.office_type_id,
      seats: 1,
    }),
  ];
  return { units: [county, unit], refs, records: new Map([[target.slug, target]]) };
}

const filler = Array.from({ length: 700 }, (_, i) =>
  fields({ ...sample, unit: 'Other', code: '002/' + String(i).padStart(3, '0') + '/01' }),
);
function context(
  today = day,
  change: Partial<IllinoisOfficer> = {},
  fail = false,
  cfo: Record<string, string> = paired,
) {
  const requested: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(createMemoryBucket(), {}),
    async stream(req, consume) {
      requested.push(req.url);
      expect(req.followRedirect?.('https://example.org/')).toBe(false);
      const directory = req.url === IL_UNITS;
      const content = directory
        ? csv(fields({ ...sample, ...change }, cfo), fields(other), ...filler)
        : req.url === fiscalUrl(sample)
          ? detail()
          : detail(other);
      if (!directory && fail) throw new Error('unavailable');
      const bytes = Buffer.from(content);
      await consume(Readable.from([bytes]), {
        status: 200,
        contentLength: bytes.length,
        contentRange: null,
        contentType: directory ? 'text/csv' : 'text/html',
        lastModified: null,
        etag: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: bytes.length,
        aborted: false,
      };
    },
  };
  return { today, now: new Date(today + 'T00:00:00.000Z'), fetcher, requested };
}
function lookup(row: IllinoisOfficer) {
  if (row.code === other.code) return 'il-second';
  if (row.code === sample.code) return row.role === 'CFO' ? 'il-clerk' : 'il-supervisor';
  return null;
}

describe('Illinois local officers', () => {
  it('keeps only named officers with exact titles and consistent identities', async () => {
    const sources = await loadSources();
    expect(sources.find((s) => s.id === 'il-comptroller-local-officers')).toMatchObject({
      url: IL_UNITS,
      state: 'IL',
    });
    expect(illinoisOfficials(csv(fields(sample, paired)))).toEqual([sample, clerk]);
    expect(illinoisOfficials(csv(fields(sample), fields(sample)))).toEqual([]);
    expect(illinoisOfficials(csv(fields(sample) + ',Other'))).toEqual([]);
    expect(illinoisOfficials(csv(fields(sample)).replace('CEOTitle', 'Other'))).toBeNull();
    for (const overrides of [
      { first: 'Vacant' },
      { unit: 'Private 123' },
      { first: 'Taylor, Jr' },
      { code: '001/010/30' },
      { title: 'President' },
    ] as const)
      expect(illinoisOfficials(csv(fields({ ...sample, ...overrides })))).toEqual([]);
    expect(
      illinoisOfficials(
        csv(fields(sample, { Title: 'Supervisor', FirstName: 'Different', LastName: 'Sample' })),
      ),
    ).toEqual([]);
  });
  it('requires a separate FY2026 table for this government and exact officer', () => {
    const page = detail();
    expect(fiscalEvidence(page, sample)?.year).toBe('2026');
    expect(fiscalEvidence(page, clerk)?.year).toBe('2026');
    for (const [from, to] of [
      ['Taylor', 'Other'],
      ['2026', '2025'],
      ['Chief Executive', 'Chief Financial'],
      [sample.code, other.code],
      ['Fixture', 'Different'],
      [
        '<tr><td>For Fiscal Year',
        '<tr><td>For Fiscal Year</td><td>2026</td></tr><tr><td>For Fiscal Year',
      ],
    ] as const)
      expect(fiscalEvidence(page.replace(from, to), sample)).toBeNull();
  });
  it('requires one active office and a verified county and subdivision', () => {
    const m = model();
    expect(illinoisTargets(m)(sample)).toBe('il-fixture-supervisor');
    expect(illinoisTargets(m)(other)).toBeNull();
    expect(illinoisTargets(m)(clerk)).toBeNull();
    expect(illinoisTargets(m)({ ...sample, county: 'Different' })).toBeNull();
    for (const refs of [
      m.refs.slice(1),
      m.refs.concat(m.refs),
      m.refs.map((r) => ({ ...r, seats: 3 })),
      m.refs.map((r) => ({ ...r, county_geoid: '17003' })),
    ])
      expect(illinoisTargets({ ...m, refs })(sample)).toBeNull();
  });
  it('keeps city mayors and village presidents distinct even for the same place name', () => {
    const m = model();
    const unit = m.units[1];
    const countyRef = m.refs[0];
    if (!unit || !countyRef) throw Error('fixture');
    for (const [kind, title, end] of [
      ['City', 'Mayor', '30'],
      ['Village', 'President', '32'],
    ] as const) {
      const row = { ...sample, kind, title, code: '001/020/' + end };
      const city = { ...unit, kind: 'city' as const, name: 'Example ' + kind.toLowerCase() };
      const o = office('il-example', {
        title: city.name + ' ' + title,
        jurisdiction_key: city.source_key,
        district_key: 'tiger:place:1700001',
        seats: 1,
        office_type_id: 'mayor',
      });
      const ref = officeRef(o.slug, {
        jurisdiction_key: city.source_key,
        jurisdiction_kind: 'city',
        district_key: o.district_key,
        county_geoid: '17001',
        seats: 1,
        office_type_id: 'mayor',
      });
      const find = illinoisTargets({
        units: [...m.units.slice(0, 1), city],
        refs: [countyRef, ref],
        records: new Map([[o.slug, o]]),
      });
      expect(illinoisOfficials(csv(fields(row)))).toEqual([row]);
      expect(find(row)).toBe(o.slug);
      expect(find({ ...row, kind: 'Township' })).toBeNull();
      expect(find({ ...row, title: 'Clerk' })).toBeNull();
      expect(fiscalEvidence(detail(row), row)?.year).toBe('2026');
    }
  });
  it('maps a village mayor only to the statutory president and retains the reported title', () => {
    const m = model(),
      unit = jurisdiction('census:990006', {
        kind: 'city',
        name: 'Example village',
        state: 'IL',
        census_active: true,
      });
    const seat = office('il-village-president', {
      title: 'Example village President',
      jurisdiction_key: unit.source_key,
      district_key: 'tiger:place:1700001',
      seats: 1,
      term_years: 4,
      office_type_id: 'mayor',
    });
    const ref = officeRef(seat.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'city',
      county_geoid: '17001',
      district_key: seat.district_key,
      seats: 1,
      template_seats: 1,
      term_years: 4,
      office_type_id: 'mayor',
      template_key: 'village-president',
      track_set: 'il_consolidated_nonpartisan',
      schedule: 'il_consolidated',
    });
    const lookup = (item: typeof ref) =>
      illinoisTargets({
        units: [...m.units, unit],
        refs: [...m.refs, item],
        records: new Map([[seat.slug, seat]]),
      });
    const mayor: IllinoisOfficer = {
      ...sample,
      kind: 'Village',
      code: '001/002/32',
      title: 'Mayor',
    };
    expect(illinoisOfficials(csv(fields(mayor)))).toEqual([mayor]);
    expect(lookup(ref)(mayor)).toBe(seat.slug);
    expect(lookup(ref)({ ...mayor, title: 'President' })).toBe(seat.slug);
    expect(lookup({ ...ref, template_key: 'mayor' })(mayor)).toBeNull();
    expect(lookup(ref)({ ...mayor, kind: 'City', code: '001/002/30' })).toBeNull();
    expect(lookup(ref)({ ...mayor, role: 'CFO' })).toBeNull();
    expect(
      illinoisOfficials(
        csv(fields(mayor, { Title: 'President', FirstName: 'Other', LastName: 'Fixture' })),
      ),
    ).toEqual([]);
    expect(
      illinoisOfficials(
        csv(
          fields(
            { ...mayor, title: 'President' },
            { Title: 'Mayor', FirstName: 'Other', LastName: 'Fixture' },
          ),
        ),
      ),
    ).toEqual([]);
    const proof = fiscalEvidence(detail(mayor), mayor);
    if (!proof) throw Error('fixture');
    const state = IllinoisState.parse({
      source: IL_UNITS,
      provenance: 'self_reported_registration_and_annual_reports',
      leads: [
        {
          office: seat.slug,
          row: mayor,
          tried: day,
          verify: 'match_fy2026_officer',
          evidence: { ...proof, url: fiscalUrl(mayor), checked: at },
        },
      ],
    });
    expect(illinoisHoldings(state, lookup(ref), at, at, new Set())[0]?.proof.quote).toContain(
      'Mayor',
    );
    expect(illinoisHoldings(state, lookup(ref), at, at, new Set([seat.slug]))).toEqual([]);
  });
  it('keeps a city treasurer separate from a clerk and requires a fiscal match as CFO', () => {
    const m = model(),
      unit = jurisdiction('census:990007', {
        kind: 'city',
        name: 'Example city',
        state: 'IL',
        census_active: true,
      });
    const seat = office('il-city-treasurer', {
      title: 'Example city Treasurer',
      jurisdiction_key: unit.source_key,
      district_key: 'tiger:place:1700002',
      seats: 1,
      office_type_id: 'city-officer',
    });
    const ref = officeRef(seat.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'city',
      county_geoid: '17001',
      district_key: seat.district_key,
      seats: 1,
      template_seats: 1,
      office_type_id: 'city-officer',
      template_key: 'city-treasurer',
      track_set: 'il_consolidated_nonpartisan',
      schedule: 'il_consolidated',
    });
    const find = illinoisTargets({
      units: [...m.units, unit],
      refs: [...m.refs, ref],
      records: new Map([[seat.slug, seat]]),
    });
    const city: IllinoisOfficer = { ...sample, kind: 'City', code: '001/002/30', title: 'Mayor' };
    const row: IllinoisOfficer = {
      ...city,
      role: 'CFO',
      title: 'Treasurer',
      first: clerk.first,
      last: clerk.last,
    };
    expect(illinoisOfficials(csv(fields(city, { ...paired, CFOTitle: 'Treasurer' })))).toEqual([
      city,
      row,
    ]);
    expect(find(row)).toBe(seat.slug);
    expect(find({ ...row, title: 'Clerk' })).toBeNull();
    expect(find({ ...row, role: 'CEO' })).toBeNull();
    expect(fiscalEvidence(detail(city), row)?.year).toBe('2026');
    expect(fiscalEvidence(detail(city).replace('River', 'Other'), row)).toBeNull();
  });
  it('admits only a library district president on an exact seven-trustee board', () => {
    const m = model(),
      unit = jurisdiction('census:990008', {
        kind: 'special_district',
        name: 'Example Public Library District',
        state: 'IL',
        census_active: true,
        parent_key: null,
      });
    const seat = office('il-library-trustees', {
      title: unit.name + ' Board of Trustees',
      jurisdiction_key: unit.source_key,
      district_key: 'county_approx:' + unit.source_key,
      seats: 7,
      body_size: 7,
      term_years: 6,
      office_type_id: 'special-district-other',
    });
    const ref = officeRef(seat.slug, {
      jurisdiction_key: unit.source_key,
      jurisdiction_kind: 'special_district',
      county_geoid: '17001',
      district_key: seat.district_key,
      seats: 7,
      template_seats: 7,
      body_size: 7,
      term_years: 6,
      office_type_id: 'special-district-other',
      template_key: 'library-trustees',
      track_set: 'il_consolidated_nonpartisan',
      schedule: 'il_consolidated',
    });
    const lookup = (item: typeof ref) =>
      illinoisTargets({
        units: [...m.units, unit],
        refs: [...m.refs, item],
        records: new Map([[seat.slug, seat]]),
      });
    const library: IllinoisOfficer = {
      ...sample,
      kind: 'Public Library District',
      code: '001/002/10',
      title: 'President',
    };
    expect(illinoisOfficials(csv(fields(library, { ...paired, CFOTitle: 'Treasurer' })))).toEqual([
      library,
    ]);
    expect(lookup(ref)(library)).toBe(seat.slug);
    expect(lookup(ref)({ ...library, unit: unit.name })).toBe(seat.slug);
    expect(lookup(ref)({ ...library, role: 'CFO', title: 'Treasurer' })).toBeNull();
    expect(lookup(ref)({ ...library, county: 'Different' })).toBeNull();
    expect(lookup({ ...ref, template_key: 'park-commissioners' })(library)).toBeNull();
    expect(lookup({ ...ref, body_size: 5 })(library)).toBeNull();
    expect(illinoisOfficials(csv(fields({ ...library, code: '001/002/12' })))).toEqual([]);
    expect(fiscalEvidence(detail(library), library)?.year).toBe('2026');
  });
  it('binds township office by the printed title, preserving one receipt if the fiscal columns repeat it', () => {
    const repeated = { CFOFName: sample.first, CFOLName: sample.last, CFOTitle: 'Supervisor' };
    expect(illinoisOfficials(csv(fields(sample, repeated)))).toEqual([sample]);
    expect(illinoisOfficials(csv(fields(clerk, paired)))).toEqual([clerk]);
    expect(illinoisOfficials(csv(fields(sample, { ...repeated, CFOFName: 'Different' })))).toEqual(
      [],
    );
    expect(illinoisOfficials(csv(fields(sample, { ...repeated, CFOTitle: 'Clerk' })))).toEqual([]);
    expect(illinoisOfficials(csv(fields(sample, { ...paired, CFOTitle: 'Acting Clerk' })))).toEqual(
      [sample],
    );
    const finance: IllinoisOfficer = { ...sample, role: 'CFO' };
    const m = model(),
      base = m.refs[1],
      old = m.records.get('il-fixture-supervisor');
    if (!base || !old) throw Error('missing office');
    const records = new Map([[old.slug, { ...old, term_years: 4 }]]);
    const ref = officeRef(old.slug, {
      ...base,
      template_key: 'township-supervisor',
      schedule: 'il_township',
      track_set: 'il_township_caucus',
      term_years: 4,
      template_seats: 1,
    });
    const find = (r: typeof ref) =>
      illinoisTargets({ ...m, records, refs: [...m.refs.slice(0, 1), r] });
    expect(find(ref)(finance)).toBe(old.slug);
    expect(find({ ...ref, template_key: 'township-clerk' })(finance)).toBeNull();
    expect(find({ ...ref, term_years: 2 })(finance)).toBeNull();
    expect(find({ ...ref, template_seats: 2 })(finance)).toBeNull();
    expect(find({ ...ref, county_geoid: '17003' })(finance)).toBeNull();
    expect(find({ ...ref, schedule: 'il_consolidated' })(finance)).toBeNull();
  });
  it('requires the exact FY2026 fiscal line for each alternate township role and never double charges a unit', async () => {
    const ctx = context(day, { title: 'Clerk' }, false, { ...paired, CFOTitle: 'Supervisor' });
    const find = (r: IllinoisOfficer) =>
      r.code === sample.code ? (r.title === 'Clerk' ? 'il-clerk' : 'il-supervisor') : null;
    const snapshot = await checkIllinois(ctx, find, null, 1);
    if (!snapshot) throw Error('missing register');
    expect(ctx.requested).toEqual([IL_UNITS, fiscalUrl(sample)]);
    expect(snapshot.leads).toHaveLength(2);
    expect(snapshot.leads.map((l) => [l.office, l.row.role, l.evidence?.year])).toEqual([
      ['il-clerk', 'CEO', '2026'],
      ['il-supervisor', 'CFO', '2026'],
    ]);
    const holdings = illinoisHoldings(snapshot, find, at, at, new Set());
    expect(holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['il-clerk', 'Taylor Sample'],
      ['il-supervisor', 'River Example'],
    ]);
    expect(illinoisHoldings(snapshot, find, at, at, new Set(['il-clerk']))).toHaveLength(1);
    for (const lead of snapshot.leads) {
      const swapped = {
        ...lead.row,
        role: lead.row.role === 'CEO' ? ('CFO' as const) : ('CEO' as const),
      };
      expect(fiscalEvidence(detail(), swapped)).toBeNull();
      expect(
        illinoisHoldings(
          { ...snapshot, leads: [{ ...lead, row: swapped }] },
          find,
          at,
          at,
          new Set(),
        ),
      ).toHaveLength(0);
    }
    const next = context('2026-12-21');
    const reversed = await checkIllinois(next, find, snapshot, 1);
    expect(next.requested).toEqual([IL_UNITS]);
    expect(reversed?.leads.every((l) => !l.evidence)).toBe(true);
  });
  it('paces and resumes, binding receipts to the officer, year, office and evidence time', async () => {
    const first = context();
    const state = await checkIllinois(first, lookup, null, 1);
    if (!state) throw Error('missing register');
    expect(first.requested).toEqual([IL_UNITS, fiscalUrl(sample)]);
    expect(state.leads).toHaveLength(3);
    expect(JSON.stringify(state)).not.toContain('Private');
    const rows = illinoisHoldings(state, lookup, at, at, new Set());
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      since: null,
      termEnd: null,
      proof: { source_url: IL_UNITS, checked_at: at },
    });
    expect(illinoisHoldings(state, lookup, at, at, new Set(['il-supervisor']))).toHaveLength(1);
    // Past day 7 within the active Illinois period stays carried with its original checked_at.
    expect(illinoisHoldings(state, lookup, at, '2026-12-28T00:00:00.000Z', new Set())).toHaveLength(
      2,
    );
    expect(
      illinoisHoldings(state, lookup, at, '2026-12-21T00:00:00.000Z', new Set())[0]?.carried,
    ).toBe(true);
    const altered = {
      ...state,
      leads: state.leads.map((l) => ({
        ...l,
        evidence: l.evidence ? { ...l.evidence, quote: 'Different' } : null,
      })),
    };
    expect(illinoisHoldings(altered, lookup, at, at, new Set())).toHaveLength(0);
    const next = context('2026-12-21');
    const resumed = await checkIllinois(next, lookup, state, 1);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
    expect(resumed?.leads.filter((l) => l.evidence)).toHaveLength(3);
    expect(resumed?.leads[0]?.evidence?.checked).toBe(at);
    const changed = await checkIllinois(
      context('2026-12-22', { first: 'Different' }),
      lookup,
      resumed,
      0,
    );
    expect(changed?.leads[0]?.evidence).toBeNull();
    const expired = await checkIllinois(context('2027-02-06'), lookup, resumed, 0);
    expect(expired?.leads.every((l) => l.evidence === null)).toBe(true);
    expect(await checkIllinois(context('2027-03-01'), lookup, resumed)).toBeNull();
  });
  it('checkpoints by government and spends only the remaining daily allowance on resume', async () => {
    const all = (r: IllinoisOfficer) => lookup(r) ?? 'illinois-unit-' + r.code.replaceAll('/', '-');
    const saved: NonNullable<Awaited<ReturnType<typeof checkIllinois>>>[] = [];
    const first = context();
    const partial = await checkIllinois(first, all, null, 50, {
      save: (state) => {
        saved.push(state);
        return Promise.resolve();
      },
    });
    if (!partial) throw Error('missing register');
    expect(saved.map((s) => s.progress?.requested)).toEqual([25, 50]);
    expect(pendingIllinois(day, partial)).toBe(true);
    expect(partial.leads.filter((l) => l.tried === day)).toHaveLength(51);
    const legacy = IllinoisState.parse({
      ...partial,
      progress: undefined,
      leads: partial.leads.map((lead, i) => ({ ...lead, tried: i < 101 ? day : null })),
    });
    expect(pendingIllinois(day, legacy)).toBe(true);
    expect(pendingIllinois('2026-12-21', legacy)).toBe(false);
    expect(
      pendingIllinois(day, { ...legacy, progress: { day, status: 'failed', requested: 100 } }),
    ).toBe(false);
    const next = context();
    const done = await checkIllinois(next, all, {
      ...partial,
      progress: { day, status: 'pending', requested: 598 },
    });
    expect(next.requested).toHaveLength(3);
    expect(next.requested.slice(1).some((url) => first.requested.includes(url))).toBe(false);
    expect(done?.progress).toEqual({ day, status: 'finished', requested: 600 });
    expect(JSON.stringify(saved)).not.toContain('Private');
  });
  it('resumes a deadline checkpoint without rechecking fresh units', async () => {
    const first = context();
    let ticks = 0;
    const partial = await checkIllinois(first, lookup, null, undefined, {
      clock: () => ticks++ * 15 * 60_000,
    });
    if (!partial) throw Error('missing register');
    expect(pendingIllinois(day, partial)).toBe(true);
    expect(first.requested).toEqual([IL_UNITS, fiscalUrl(sample)]);
    const next = context();
    const done = await checkIllinois(next, lookup, partial);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
    expect(done?.progress).toEqual({ day, status: 'finished', requested: 2 });
  });
  it('stops after an interrupted report without letting that unit block the queue', async () => {
    const fail = context(day, {}, true);
    const state = await checkIllinois(fail, lookup, null);
    expect(fail.requested).toHaveLength(2);
    expect(state?.leads.filter((l) => l.evidence)).toHaveLength(0);
    if (!state) throw Error('missing register');
    expect(pendingIllinois(day, state)).toBe(false);
    const retry = context();
    await checkIllinois(retry, lookup, state);
    expect(retry.requested).toEqual([]);
    const next = context('2026-12-21', { first: 'Changed' });
    await checkIllinois(next, lookup, state);
    expect(next.requested).toEqual([IL_UNITS, fiscalUrl(other)]);
  });
  it('accepts unambiguous unit-prefixed titles, case variants and county/unit punctuation variants', () => {
    const prefixed = {
      ...sample,
      title: 'Township Supervisor' as const,
    };
    const prefixedClerk = {
      ...clerk,
      title: 'Township Clerk' as const,
    };
    expect(
      illinoisOfficials(
        csv(
          fields(
            { ...sample, title: 'SUPERVISOR' as unknown as IllinoisOfficer['title'] },
            { ...paired, CFOTitle: 'Township Clerk' },
          ),
        ),
      ),
    ).toEqual([sample, prefixedClerk]);
    expect(illinoisOfficials(csv(fields(prefixed)))).toEqual([prefixed]);
    // Cross-kind prefixed title is still rejected.
    expect(illinoisOfficials(csv(fields({ ...sample, title: 'City Clerk' })))).toEqual([]);
    // Conflict detection compares canonical titles across bare and prefixed forms.
    expect(
      illinoisOfficials(
        csv(fields(prefixed, { Title: 'Supervisor', FirstName: 'Different', LastName: 'Sample' })),
      ),
    ).toEqual([]);
    // County spacing/period and unit punctuation/abbreviation variants resolve uniquely.
    const county = jurisdiction('census:990101', {
      kind: 'county',
      name: 'DeWitt County',
      state: 'IL',
      census_active: true,
    });
    const stClair = jurisdiction('census:990102', {
      kind: 'county',
      name: 'St. Clair County',
      state: 'IL',
      census_active: true,
    });
    const city = jurisdiction('census:990103', {
      kind: 'city',
      name: "O'Fallon city",
      state: 'IL',
      census_active: true,
    });
    const village = jurisdiction('census:990104', {
      kind: 'city',
      name: 'St. Charles village',
      state: 'IL',
      census_active: true,
    });
    const library = jurisdiction('census:990105', {
      kind: 'special_district',
      name: 'Mt. Vernon Public Library District',
      state: 'IL',
      census_active: true,
      parent_key: null,
    });
    const cityMayor = office('il-ofallon-mayor', {
      title: "O'Fallon city Mayor",
      jurisdiction_key: city.source_key,
      district_key: 'tiger:place:1700101',
      seats: 1,
      office_type_id: 'mayor',
    });
    const vilPres = office('il-stcharles-pres', {
      title: 'St. Charles village President',
      jurisdiction_key: village.source_key,
      district_key: 'tiger:place:1700102',
      seats: 1,
      term_years: 4,
      office_type_id: 'mayor',
    });
    const libBoard = office('il-mtvernon-lib', {
      title: library.name + ' Board of Trustees',
      jurisdiction_key: library.source_key,
      district_key: 'county_approx:' + library.source_key,
      seats: 7,
      body_size: 7,
      term_years: 6,
      office_type_id: 'special-district-other',
    });
    const find = illinoisTargets({
      units: [county, stClair, city, village, library],
      refs: [
        officeRef('il-dewitt-county', {
          jurisdiction_key: county.source_key,
          jurisdiction_kind: 'county',
          county_geoid: '17039',
          district_key: 'tiger:county:17039',
        }),
        officeRef('il-stclair-county', {
          jurisdiction_key: stClair.source_key,
          jurisdiction_kind: 'county',
          county_geoid: '17163',
          district_key: 'tiger:county:17163',
        }),
        officeRef(cityMayor.slug, {
          jurisdiction_key: city.source_key,
          jurisdiction_kind: 'city',
          county_geoid: '17163',
          district_key: cityMayor.district_key,
          seats: 1,
          office_type_id: 'mayor',
        }),
        officeRef(vilPres.slug, {
          jurisdiction_key: village.source_key,
          jurisdiction_kind: 'city',
          county_geoid: '17039',
          district_key: vilPres.district_key,
          seats: 1,
          template_seats: 1,
          term_years: 4,
          office_type_id: 'mayor',
          template_key: 'village-president',
          track_set: 'il_consolidated_nonpartisan',
          schedule: 'il_consolidated',
        }),
        officeRef(libBoard.slug, {
          jurisdiction_key: library.source_key,
          jurisdiction_kind: 'special_district',
          county_geoid: '17039',
          district_key: libBoard.district_key,
          seats: 7,
          template_seats: 7,
          body_size: 7,
          term_years: 6,
          office_type_id: 'special-district-other',
          template_key: 'library-trustees',
          track_set: 'il_consolidated_nonpartisan',
          schedule: 'il_consolidated',
        }),
      ],
      records: new Map([
        [cityMayor.slug, cityMayor],
        [vilPres.slug, vilPres],
        [libBoard.slug, libBoard],
      ]),
    });
    expect(
      find({
        ...sample,
        county: 'St Clair',
        unit: 'OFallon',
        kind: 'City',
        code: '082/001/30',
        title: 'City Mayor',
      }),
    ).toBe(cityMayor.slug);
    expect(
      find({
        ...sample,
        county: 'De Witt',
        unit: 'Saint Charles',
        kind: 'Village',
        code: '020/001/32',
        title: 'Village Mayor',
      }),
    ).toBe(vilPres.slug);
    expect(
      find({
        ...sample,
        county: 'De Witt',
        unit: 'Mount Vernon Public Library Dist.',
        kind: 'Public Library District',
        code: '020/002/10',
        title: 'Board President',
      }),
    ).toBe(libBoard.slug);
  });
  it('confirms middle-initial, honorific, suffix, th-cell and normalized heading variants while rejecting mismatches', () => {
    const withMiddle: IllinoisOfficer = { ...sample, first: 'Taylor A.' };
    const withSuffix: IllinoisOfficer = { ...sample, last: 'Sample Jr.' };
    expect(illinoisOfficials(csv(fields(withMiddle)))).toEqual([withMiddle]);
    expect(illinoisOfficials(csv(fields(withSuffix)))).toEqual([withSuffix]);
    // Same officer listed with middle initial in primary contact column is not a conflict.
    expect(
      illinoisOfficials(
        csv(fields(sample, { Title: 'Supervisor', FirstName: 'Taylor A.', LastName: 'Sample' })),
      ),
    ).toEqual([sample]);
    // Conflicting middle initial in another column is still rejected.
    expect(
      illinoisOfficials(
        csv(
          fields(withMiddle, {
            Title: 'Supervisor',
            FirstName: 'Taylor B.',
            LastName: 'Sample',
          }),
        ),
      ),
    ).toEqual([]);
    // Single-letter surname is still rejected.
    expect(illinoisOfficials(csv(fields({ ...sample, last: 'S.' })))).toEqual([]);

    // FY2026 AFR page with middle initial, honorific, th labels and trailing colons confirms.
    const thPage =
      '<h1>Example – A Township in Fixture County</h1><input type="hidden" name="Code" value="001/010/01"><table><tr><th>For Fiscal Year:</th><td>2026</td></tr><tr><th>Chief Executive Officer:</th><td>Mr. Taylor A. Sample</td></tr></table>';
    const proof = fiscalEvidence(thPage, sample);
    expect(proof).toEqual({
      year: '2026',
      quote: 'For Fiscal Year … 2026 … Chief Executive Officer … Mr. Taylor A. Sample',
    });
    expect(fiscalEvidence(thPage, withMiddle)?.year).toBe('2026');
    // Suffix matches across comma formatting; missing or mismatched suffix is rejected (father/son guard).
    const jrPage = detail(sample).replace('Taylor Sample', 'Taylor Sample, Jr.');
    expect(fiscalEvidence(jrPage, withSuffix)?.year).toBe('2026');
    expect(fiscalEvidence(jrPage, sample)).toBeNull();
    expect(
      fiscalEvidence(detail(sample).replace('Taylor Sample', 'Taylor Sample Sr.'), withSuffix),
    ).toBeNull();
    // Conflicting middle initial is rejected.
    expect(
      fiscalEvidence(detail(sample).replace('Taylor Sample', 'Taylor B. Sample'), withMiddle),
    ).toBeNull();

    // Normalized h1 heading matches punctuation/spacing variants when code and kind match.
    const punctuated: IllinoisOfficer = {
      ...sample,
      county: 'St Clair',
      unit: 'OFallon',
      kind: 'City',
      code: '082/001/30',
      title: 'Mayor',
    };
    const punctuatedPage =
      '<h1>O\'Fallon - A City in St. Clair County</h1><input type="hidden" name="Code" value="082/001/30"><table><tr><td>For Fiscal Year</td><td>2026</td></tr><tr><td>Chief Executive Officer</td><td>Taylor A. Sample</td></tr></table>';
    expect(fiscalEvidence(punctuatedPage, punctuated)?.year).toBe('2026');

    // `recent` and `illinoisHoldings` accept verified middle-initial proof and populate name parts.
    const state = IllinoisState.parse({
      source: IL_UNITS,
      provenance: 'self_reported_registration_and_annual_reports',
      leads: [
        {
          office: 'il-supervisor',
          row: withMiddle,
          tried: day,
          verify: 'match_fy2026_officer',
          evidence: {
            checked: at,
            url: fiscalUrl(withMiddle),
            year: '2026',
            quote: 'For Fiscal Year … 2026 … Chief Executive Officer … Mr. Taylor A. Sample',
          },
        },
      ],
    });
    const holdings = illinoisHoldings(state, lookup, at, at, new Set());
    expect(holdings).toHaveLength(1);
    expect(holdings[0]).toMatchObject({
      name: 'Taylor A. Sample',
      first: 'Taylor',
      middle: 'A.',
      last: 'Sample',
      suffix: null,
    });

    // Space-split Illinois place names (De Kalb / DeKalb, La Salle / LaSalle) match uniquely.
    const county = jurisdiction('census:990201', {
      kind: 'county',
      name: 'DeKalb County',
      state: 'IL',
      census_active: true,
    });
    const city = jurisdiction('census:990202', {
      kind: 'city',
      name: 'DeKalb city',
      state: 'IL',
      census_active: true,
    });
    const cityMayor = office('il-dekalb-mayor', {
      title: 'DeKalb city Mayor',
      jurisdiction_key: city.source_key,
      district_key: 'tiger:place:1719161',
      seats: 1,
      office_type_id: 'mayor',
    });
    const findDeKalb = illinoisTargets({
      units: [county, city],
      refs: [
        officeRef('il-dekalb-county', {
          jurisdiction_key: county.source_key,
          jurisdiction_kind: 'county',
          county_geoid: '17037',
          district_key: 'tiger:county:17037',
        }),
        officeRef(cityMayor.slug, {
          jurisdiction_key: city.source_key,
          jurisdiction_kind: 'city',
          county_geoid: '17037',
          district_key: cityMayor.district_key,
          seats: 1,
          office_type_id: 'mayor',
        }),
      ],
      records: new Map([[cityMayor.slug, cityMayor]]),
    });
    expect(
      findDeKalb({
        ...sample,
        county: 'De Kalb',
        unit: 'De Kalb',
        kind: 'City',
        code: '019/001/30',
        title: 'Mayor',
      }),
    ).toBe(cityMayor.slug);
    // Cross-kind still rejected even on normalized unit stem.
    expect(
      findDeKalb({
        ...sample,
        county: 'De Kalb',
        unit: 'De Kalb',
        kind: 'Village',
        code: '019/001/32',
        title: 'President',
      }),
    ).toBeNull();
  });

  it('reconciles conflicting Illinois supervisor names between state file and county yearbook by keeping the shown holder and recording a conflict', () => {
    const slug = 'il-dekalb-south-grove-township-supervisor';
    const ref = officeRef(slug, {
      jurisdiction_key: 'census:170371',
      jurisdiction_kind: 'township',
      county_geoid: '17037',
      district_key: 'tiger:cousub:1703771000',
      seats: 1,
      office_type_id: 'township-board',
    });
    const refs = new Map([[slug, ref]]);
    const yearbookHolding = {
      kind: 'directory' as const,
      directory: 'il-dekalb-townships',
      officeKey: slug,
      name: 'Alex Yearbook',
      first: 'Alex',
      middle: null,
      last: 'Yearbook',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: '2029-05-01',
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url:
          'https://dekalbcountyclerkil.gov/wp-content/uploads/2025/11/2025-2026_Yearbook_Web.pdf',
        quote: 'South Grove Township Supervisor: Alex Yearbook',
        checked_at: at,
        confidence: 'medium' as const,
      },
    };
    const stateHolding = {
      kind: 'directory' as const,
      officeKey: slug,
      name: 'Jordan Statefile',
      first: 'Jordan',
      middle: null,
      last: 'Statefile',
      suffix: null,
      seatLabel: null,
      since: null,
      termEnd: null,
      sinceProof: null,
      termEndProof: null,
      website: null,
      proof: {
        source_url: IL_UNITS,
        quote: 'South Grove Township Supervisor Jordan Statefile',
        checked_at: at,
        confidence: 'medium' as const,
      },
    };

    // When the state file holder is shown today (or no prior holder is shown), state file stays and
    // yearbook is recorded in proof.conflict.
    const keepState = reconcileIllinoisSupervisors({
      holdings: [yearbookHolding],
      stateHoldings: [stateHolding],
      refs,
      shownToday: new Map([[slug, 'jordan statefile']]),
    });
    expect(keepState.conflicts).toBe(1);
    expect(keepState.holdings).toHaveLength(1);
    expect(keepState.holdings[0]?.name).toBe('Jordan Statefile');
    expect(keepState.holdings[0]?.proof.conflict).toEqual([
      {
        value: 'Alex Yearbook',
        source_url: yearbookHolding.proof.source_url,
        quote: yearbookHolding.proof.quote,
        checked_at: at,
      },
    ]);

    // When the yearbook holder is shown today, yearbook stays and state file is recorded in conflict.
    const keepYearbook = reconcileIllinoisSupervisors({
      holdings: [yearbookHolding],
      stateHoldings: [stateHolding],
      refs,
      shownToday: new Map([[slug, 'alex yearbook']]),
    });
    expect(keepYearbook.conflicts).toBe(1);
    expect(keepYearbook.holdings).toHaveLength(1);
    expect(keepYearbook.holdings[0]?.name).toBe('Alex Yearbook');
    expect(keepYearbook.holdings[0]?.proof.conflict).toEqual([
      {
        value: 'Jordan Statefile',
        source_url: IL_UNITS,
        quote: stateHolding.proof.quote,
        checked_at: at,
      },
    ]);

    // When both sources name the same person, no conflict is recorded.
    const agreed = reconcileIllinoisSupervisors({
      holdings: [yearbookHolding],
      stateHoldings: [{ ...stateHolding, name: 'Alex Yearbook', first: 'Alex', last: 'Yearbook' }],
      refs,
    });
    expect(agreed.conflicts).toBe(0);
    expect(agreed.holdings).toHaveLength(1);
    expect(agreed.holdings[0]?.proof.conflict).toBeUndefined();
  });
});
