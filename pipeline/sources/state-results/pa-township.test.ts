import { describe, expect, it } from 'vitest';
import type { ParseContext } from '../../filings/types.ts';
import type { InventoryResolveContext } from './contest.ts';
import { resolvePaTownship } from './pa-township.ts';
import type { ContestTally } from './types.ts';

const general = '2025-11-04';
const primary = '2025-05-20';
const url =
  'https://results.enr.clarityelections.com/PA/Allegheny/124195/123/reports/detailxml.zip';
const ballot = url.replace('124195', '123625');
const unit = {
  key: 'census:900010',
  kind: 'township' as const,
  name: 'Fixture township',
  folded: 'fixture township',
  countyGeoids: ['42003'],
  active: true,
};
const office = {
  slug: 'fixture-tax',
  officeTypeId: 'township-officer',
  jurisdictionKey: unit.key,
  districtKey: 'tiger:cousub:4200300001',
  title: 'Fixture township Tax Collector',
  seats: 1,
  placeholder: false,
};
const ref = {
  slug: office.slug,
  identity: unit.key + '|township-tax-collector|' + office.districtKey,
  jurisdiction_key: unit.key,
  office_type_id: office.officeTypeId,
  district_key: office.districtKey,
};
const inventory: InventoryResolveContext = { units: [unit], offices: [ref], rules: [] };
const parse: ParseContext = {
  state: 'PA',
  today: '2026-12-01',
  checkedAt: '2026-12-01T01:00:00.000Z',
  offices: [office],
  elections: [],
  tracks: [],
  officeholders: [],
  jurisdictions: [],
  districts: [],
};
const choice = { name: 'Fixture Candidate', partyText: 'DEM', votes: 5, writeIn: false };
const tally: ContestTally = {
  contestName: 'Tax Collector Fixture',
  districtText: null,
  jurisdictionText: 'Allegheny',
  partyText: null,
  electionLabel: '2025 General',
  magnitude: 1,
  candidates: [choice],
  writeInTotal: 0,
};
const dem = {
  ...tally,
  contestName: 'DEM Tax Collector Fixture',
  partyText: 'DEM',
  electionLabel: '2025 Primary',
};
function place(ctx = parse, inv = inventory) {
  return resolvePaTownship(tally, general, url, ctx, inv);
}
describe('Allegheny township tax collectors', () => {
  it('keeps distinct party contests and uses only a matching calendar entry', () => {
    const officeSlug = office.slug;
    expect(place()).toEqual({ officeSlug, kind: 'general', party: null, electionKey: null });
    const election = {
      officeSlug,
      date: primary,
      kind: 'primary' as const,
      party: 'democratic',
      key: 'fixture-dem',
    };
    const other = { ...election, party: 'republican', key: 'fixture-rep' };
    const ctx = { ...parse, elections: [election, other] };
    expect(resolvePaTownship(dem, primary, ballot, ctx, inventory)).toEqual({
      officeSlug,
      kind: 'primary',
      party: 'democratic',
      electionKey: election.key,
    });
    const rep = {
      ...dem,
      contestName: 'REP Tax Collector Fixture',
      partyText: 'REP',
      candidates: [{ ...choice, partyText: 'REP' }],
    };
    expect(resolvePaTownship(rep, primary, ballot, ctx, inventory)?.electionKey).toBe(other.key);
    for (const elections of [
      [other],
      [election, election],
      [election, { ...other, party: null }],
      [{ ...election, kind: 'special' as const }],
    ]) {
      expect(
        resolvePaTownship(dem, primary, ballot, { ...parse, elections }, inventory),
      ).toBeNull();
    }
  });
  it('requires the registered county export, date and consistent office and ballot labels', () => {
    for (const bad of [
      url.replace('Allegheny', 'Delaware'),
      url.replace('.com/', '.com.example/'),
      ballot,
      url + '?v=2',
    ]) {
      expect(resolvePaTownship(tally, general, bad, parse, inventory)).toBeNull();
    }
    expect(resolvePaTownship(tally, '2023-11-07', url, parse, inventory)).toBeNull();
    expect(place({ ...parse, today: '2025-11-03' })).toBeNull();
    expect(place({ ...parse, state: 'NJ' })).toBeNull();
    for (const patch of [
      { electionLabel: '2025 Special' },
      { jurisdictionText: 'Delaware' },
      { districtText: 'Ward 1' },
      { partyText: 'REP' },
      { magnitude: 2 },
      { contestName: 'Tax Collector Fixture (2 Year Term)' },
      { contestName: 'Auditor Fixture' },
      { candidates: [] },
      { writeInTotal: 5 },
      { candidates: [{ ...choice, votes: 0 }] },
      { candidates: [{ ...choice, writeIn: true }] },
    ]) {
      expect(resolvePaTownship({ ...tally, ...patch }, general, url, parse, inventory)).toBeNull();
    }
    for (const patch of [
      { partyText: null },
      { partyText: 'REP' },
      { candidates: [{ ...choice, partyText: 'REP' }] },
    ]) {
      expect(resolvePaTownship({ ...dem, ...patch }, primary, ballot, parse, inventory)).toBeNull();
    }
  });
  it('rejects a conflicting borough, uncertain geography or a stale office identity', () => {
    const city = {
      ...unit,
      key: 'census:900011',
      kind: 'city' as const,
      name: 'Fixture borough',
      folded: 'fixture borough',
    };
    for (const units of [
      [unit, city],
      [unit, { ...city, countyGeoids: [] }],
      [{ ...unit, active: false }],
      [{ ...unit, countyGeoids: ['42045'] }],
      [{ ...unit, countyGeoids: ['42003', '42045'] }],
    ]) {
      expect(place(parse, { ...inventory, units })).toBeNull();
    }
    expect(
      place(parse, { ...inventory, units: [unit, { ...city, countyGeoids: ['42045'] }] }),
    ).not.toBeNull();
    expect(
      place(parse, { ...inventory, offices: [{ ...ref, identity: 'contest:fixture' }] }),
    ).toBeNull();
    for (const patch of [
      { placeholder: true },
      { seats: 2 },
      { title: 'Fixture township Auditor' },
      { officeTypeId: 'city-officer' },
      { districtKey: 'tiger:cousub:4204500001' },
    ]) {
      expect(place({ ...parse, offices: [{ ...office, ...patch }] })).toBeNull();
    }
    expect(place({ ...parse, offices: [office, { ...office, slug: 'duplicate' }] })).toBeNull();
  });

  it('places Township suffix tax collectors, 2023/2025 township auditors, and Allegheny Common Pleas judges', () => {
    const url2023 = url.replace('124195', '118632');
    const primary2023 = url.replace('124195', '117758');
    const auditorOffice = {
      slug: 'fixture-auditor',
      officeTypeId: 'township-officer',
      jurisdictionKey: unit.key,
      districtKey: 'tiger:cousub:4200300001',
      title: 'Fixture township Auditor',
      seats: 3,
      placeholder: false,
    };
    const auditorRef = {
      slug: auditorOffice.slug,
      identity: unit.key + '|township-auditors|' + auditorOffice.districtKey,
      jurisdiction_key: unit.key,
      office_type_id: auditorOffice.officeTypeId,
      district_key: auditorOffice.districtKey,
    };
    const courtOffice = {
      slug: 'pa-allegheny-common-pleas',
      officeTypeId: 'trial-judge',
      jurisdictionKey: 'state:PA',
      districtKey: 'union:pa:court-district-5',
      title: 'Judge of the Court of Common Pleas of Allegheny County',
      seats: 43,
      placeholder: false,
    };
    const ctx = { ...parse, offices: [office, auditorOffice, courtOffice] };
    const inv = { ...inventory, offices: [ref, auditorRef] };

    expect(
      resolvePaTownship(
        { ...tally, contestName: 'Tax Collector Fixture Township' },
        general,
        url,
        ctx,
        inv,
      ),
    ).toEqual({ officeSlug: office.slug, kind: 'general', party: null, electionKey: null });
    expect(
      resolvePaTownship(
        { ...tally, contestName: 'Auditor Fixture', electionLabel: '2023 General' },
        '2023-11-07',
        url2023,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: auditorOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        { ...tally, contestName: 'Auditor Fixture (2 Year Term)', electionLabel: '2023 General' },
        '2023-11-07',
        url2023,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: auditorOffice.slug,
      kind: 'special',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Dem Auditor Fixture',
          electionLabel: '2023 Primary',
        },
        '2023-05-16',
        primary2023,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: auditorOffice.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...tally,
          contestName: 'Judge of the Court of Common Pleas',
          magnitude: 8,
        },
        general,
        url,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: courtOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'DEM Judge of the Court of Common Pleas',
          magnitude: 8,
        },
        primary,
        ballot,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: courtOffice.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });

    const cityUnit = {
      key: 'census:900020',
      kind: 'city' as const,
      name: 'Duquesne city',
      folded: 'duquesne city',
      countyGeoids: ['42003'],
      active: true,
    };
    const controllerOffice = {
      slug: 'pa-duquesne-controller',
      officeTypeId: 'city-officer',
      jurisdictionKey: cityUnit.key,
      districtKey: 'tiger:place:4220432',
      title: 'Duquesne city Controller',
      seats: 1,
      placeholder: false,
    };
    const treasurerOffice = {
      slug: 'pa-duquesne-treasurer',
      officeTypeId: 'city-officer',
      jurisdictionKey: cityUnit.key,
      districtKey: 'tiger:place:4220432',
      title: 'Duquesne city Treasurer',
      seats: 1,
      placeholder: false,
    };
    const cityCtx = { ...ctx, offices: [...ctx.offices, controllerOffice, treasurerOffice] };
    const cityInv = { ...inv, units: [...inv.units, cityUnit] };
    expect(
      resolvePaTownship(
        { ...tally, contestName: 'Controller Duquesne' },
        general,
        url,
        cityCtx,
        cityInv,
      ),
    ).toEqual({
      officeSlug: controllerOffice.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        { ...dem, contestName: 'DEM Treasurer Duquesne' },
        primary,
        ballot,
        cityCtx,
        cityInv,
      ),
    ).toEqual({
      officeSlug: treasurerOffice.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Dem Tax Collector Fixture',
          partyText: 'Dem',
          electionLabel: '2023 Primary',
          candidates: [{ ...choice, name: 'Alex Fixture', partyText: 'Dem' }],
        },
        '2023-05-16',
        primary2023,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: office.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Dem Judge of the Court of Common Pleas',
          partyText: 'Dem',
          electionLabel: '2023 Primary',
          magnitude: 8,
          candidates: [{ ...choice, name: 'Blair Fixture', partyText: 'Dem' }],
        },
        '2023-05-16',
        primary2023,
        ctx,
        inv,
      ),
    ).toEqual({
      officeSlug: courtOffice.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
  });

  it('places Erie and Delaware registered exports and mixed-case PA primary headings', () => {
    const erieUrl =
      'https://results.enr.clarityelections.com/PA/Erie/126273/99/reports/detailxml.zip';
    const delawareUrl =
      'https://results.enr.clarityelections.com/PA/Delaware/127482/99/reports/detailxml.zip';
    const erieCourt = {
      slug: 'pa-erie-common-pleas',
      officeTypeId: 'trial-judge',
      jurisdictionKey: 'state:PA',
      districtKey: 'union:pa:court-district-6',
      title: 'Judge of the Court of Common Pleas of Erie County',
      seats: 9,
      placeholder: false,
    };
    const delawareCourt = {
      slug: 'pa-delaware-common-pleas',
      officeTypeId: 'trial-judge',
      jurisdictionKey: 'state:PA',
      districtKey: 'union:pa:court-district-32',
      title: 'Judge of the Court of Common Pleas of Delaware County',
      seats: 21,
      placeholder: false,
    };
    const ctx = { ...parse, offices: [office, erieCourt, delawareCourt] };
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Judge of the Court of Common Pleas - DEM',
          jurisdictionText: 'Erie',
          electionLabel: '2026 General Primary Election',
        },
        '2026-05-19',
        erieUrl,
        ctx,
        inventory,
      ),
    ).toEqual({
      officeSlug: erieCourt.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...tally,
          contestName: 'Judge of the Court of Common Pleas',
          jurisdictionText: 'Delaware',
          electionLabel: '2026 General Election',
          magnitude: 2,
        },
        '2026-11-03',
        delawareUrl,
        ctx,
        inventory,
      ),
    ).toEqual({
      officeSlug: delawareCourt.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Dem Tax Collector Fixture',
        },
        primary,
        ballot,
        parse,
        inventory,
      ),
    ).toEqual({
      officeSlug: office.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    // Hyphen/comma separators, Twp abbreviation, 4 Year / Full Term, Vote for N, and (D)/(DEM) markers.
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'DEM - Tax Collector - Fixture Twp (4 Year Term) (Vote for 1)',
        },
        primary,
        ballot,
        parse,
        inventory,
      ),
    ).toEqual({
      officeSlug: office.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...tally,
          contestName: 'Tax Collector, Township of Fixture (Full Term)',
        },
        general,
        url,
        parse,
        inventory,
      ),
    ).toEqual({
      officeSlug: office.slug,
      kind: 'general',
      party: null,
      electionKey: null,
    });
    expect(
      resolvePaTownship(
        {
          ...dem,
          contestName: 'Judge of the Court of Common Pleas (10 Year Term) (Vote for 2) (DEM)',
          jurisdictionText: 'Erie',
          electionLabel: '2026 General Primary Election',
        },
        '2026-05-19',
        erieUrl,
        ctx,
        inventory,
      ),
    ).toEqual({
      officeSlug: erieCourt.slug,
      kind: 'primary',
      party: 'democratic',
      electionKey: null,
    });
  });
});
