import { describe, expect, it } from 'vitest';
import {
  loadOfficialSiteTables,
  officialSiteTableCandidatesForState,
} from '../../lib/official-site-tables.ts';
import {
  SD_CHARLES_MIX_URL,
  buildDakotaTownshipWatches,
  parseCharlesMixTownshipsHtml,
  reassembleWrappedRoadRows,
  reconcileNdRoadMilesCrosswalk,
  validateOfficialSiteStateConflicts,
  type DakotaCountyRouteRecord,
  type KnownDakotaUnit,
} from './dakota-township-routing.ts';
import { rowCarriesContact } from './types.ts';

describe('CR-73: Dakota township routing, road crosswalk, official-site state repair, and Charles Mix', () => {
  it('verifies data/official-site-tables.json repaired Fawn River (MI) and Texarkana (AR) state keys', () => {
    const index = loadOfficialSiteTables();
    // Fawn River Township census:167288 belongs to Michigan, NOT North Dakota.
    expect(officialSiteTableCandidatesForState('ND', index).has('census:167288')).toBe(false);
    expect(officialSiteTableCandidatesForState('MI', index).get('census:167288')?.[0]?.url).toBe(
      'https://www.fawnrivertownship.org/',
    );
    // Texarkana AR census:100413 belongs to Arkansas, NOT Texas.
    expect(officialSiteTableCandidatesForState('TX', index).has('census:100413')).toBe(false);
    expect(officialSiteTableCandidatesForState('AR', index).get('census:100413')?.[0]?.url).toBe(
      'https://texarkanaar.gov/',
    );
  });

  it('holds cross-state official-site-table conflicts before permitting transfers', () => {
    const registry = new Map<string, string>([
      ['census:167288', 'MI'],
      ['census:100413', 'AR'],
      ['census:209545', 'TX'],
      ['census:171322', 'ND'],
    ]);
    const check = validateOfficialSiteStateConflicts(
      [
        ['ND', 'census:167288', 'https://www.fawnrivertownship.org/', 0],
        ['TX', 'census:100413', 'https://texarkanaar.gov/', 0],
        ['ND', 'census:171322', 'https://www.dividecountynd.org/', 0],
        ['TX', 'census:209545', 'https://www.texarkanatexas.gov/', 0],
      ],
      registry,
    );
    expect(check.conflicts).toHaveLength(2);
    expect(check.conflicts.map((c) => [c.seedState, c.expectedState, c.unitKey])).toEqual([
      ['ND', 'MI', 'census:167288'],
      ['TX', 'AR', 'census:100413'],
    ]);
    expect(check.admitted).toHaveLength(2);
  });

  it('keeps access-held, owner-edition, and paused county routes held without substitute retries', () => {
    const routes = new Map<string, DakotaCountyRouteRecord>([
      [
        '38015',
        {
          fips: '38015',
          county: 'Burleigh County',
          state: 'ND',
          units: 38,
          groups: 152,
          structuralSeats: 228,
          kind: 'configured_directory',
          reader: 'nd-burleigh-townships-directory',
          entryUrl:
            'https://www.burleigh.gov/media/rfdpywc2/township-officer-information-2025-11-17.pdf',
        },
      ],
      [
        '38001',
        {
          fips: '38001',
          county: 'Adams County',
          state: 'ND',
          units: 17,
          groups: 68,
          structuralSeats: 102,
          kind: 'configured_directory_access_hold',
          reader: 'nd-adams-townships-directory',
          entryUrl: null,
        },
      ],
      [
        '46103',
        {
          fips: '46103',
          county: 'Pennington County',
          state: 'SD',
          units: 20,
          groups: 60,
          structuralSeats: 100,
          kind: 'configured_owner',
          reader: 'sd-pennington-township-officers',
          entryUrl: null,
        },
      ],
      [
        '38041',
        {
          fips: '38041',
          county: 'Hettinger County',
          state: 'ND',
          units: 30,
          groups: 120,
          structuralSeats: 180,
          kind: 'part9_missing',
          reader: null,
          entryUrl: null,
          paused: true,
        },
      ],
    ]);

    const res = buildDakotaTownshipWatches({
      groups: [
        {
          slug: 'nd-apple-creek-supervisors',
          state: 'ND',
          countyFips: '38015',
          unitKey: 'census:1',
        },
        { slug: 'nd-beisigl-supervisors', state: 'ND', countyFips: '38001', unitKey: 'census:2' },
        { slug: 'sd-cedar-supervisors', state: 'SD', countyFips: '46103', unitKey: 'census:3' },
        {
          slug: 'nd-odessa-hettinger-supervisors',
          state: 'ND',
          countyFips: '38041',
          unitKey: 'census:4',
        },
      ],
      routesByFips: routes,
    });

    expect(res.counts).toEqual({
      total: 4,
      activeRoute: 1,
      heldAccess: 1,
      heldOwner: 1,
      heldPaused: 1,
      discoveryNeeded: 0,
    });
    expect(new Set(res.watches.map((w) => w.retryRefusedHost))).toEqual(new Set([false]));
    expect(res.watches.find((w) => w.countyFips === '38041')?.status).toBe('held_paused');
  });

  it('reassembles wrapped road rows, never dissolves on zero miles, and separates Hettinger/Ramsey/SD Odessa units', () => {
    const wrapped = reassembleWrappedRoadRows([
      { county: 'Cavalier', printedLabel: 'South', page: 12, miles: null },
      {
        county: 'Cavalier',
        printedLabel: 'Olga',
        page: 13,
        miles: 36.2,
        wrappedContinuation: true,
      },
    ]);
    expect(wrapped).toEqual([
      { county: 'Cavalier', printedLabel: 'South Olga', page: 12, miles: 36.2 },
    ]);

    const knownUnits: KnownDakotaUnit[] = [
      {
        state: 'ND',
        countyFips: '38073',
        county: 'Ransom',
        unitKey: 'census:101',
        name: 'Northland township',
        supervisorSlug: 'nd-northland-supervisors',
      },
      {
        state: 'ND',
        countyFips: '38041',
        county: 'Hettinger',
        unitKey: 'census:102',
        name: 'Odessa township',
        supervisorSlug: 'nd-odessa-hettinger-supervisors',
      },
      {
        state: 'ND',
        countyFips: '38071',
        county: 'Ramsey',
        unitKey: 'census:103',
        name: 'Odessa township',
        supervisorSlug: 'nd-odessa-ramsey-supervisors',
      },
      {
        state: 'SD',
        countyFips: '46045',
        county: 'Edmunds',
        unitKey: 'census:104',
        name: 'Odessa township',
        supervisorSlug: 'sd-odessa-supervisors',
      },
      {
        state: 'ND',
        countyFips: '38019',
        county: 'Cavalier',
        unitKey: 'census:105',
        name: 'South Olga township',
        supervisorSlug: 'nd-south-olga-supervisors',
      },
      {
        state: 'ND',
        countyFips: '38001',
        county: 'Adams',
        unitKey: 'census:106',
        name: 'Unprinted Old township',
        supervisorSlug: 'nd-unprinted-old-supervisors',
      },
    ];

    const crosswalk = reconcileNdRoadMilesCrosswalk({
      julyRows: [
        { county: 'Ransom', printedLabel: 'Northland', page: 47, miles: 0 },
        { county: 'Hettinger', printedLabel: 'Odessa', page: 22, miles: 0 },
        { county: 'Ramsey', printedLabel: 'Odessa', page: 44, miles: 28.5 },
        { county: 'Cavalier', printedLabel: 'South', page: 12, miles: null },
        {
          county: 'Cavalier',
          printedLabel: 'Olga',
          page: 13,
          miles: 36.2,
          wrappedContinuation: true,
        },
        { county: 'Adams', printedLabel: 'Whetstone', page: 1, miles: 0 },
      ],
      octoberRows: [
        { county: 'Ransom', printedLabel: 'Northland', page: 47, miles: 14.0 },
        { county: 'Hettinger', printedLabel: 'Odessa', page: 22, miles: 0 },
        { county: 'Ramsey', printedLabel: 'Odessa', page: 44, miles: 28.5 },
        { county: 'Cavalier', printedLabel: 'South Olga', page: 12, miles: 36.2 },
        { county: 'Adams', printedLabel: 'Whetstone', page: 1, miles: 0 },
      ],
      knownUnits,
    });

    // Zero miles -> positive in October (Ransom Northland) is recovered, never dissolved!
    expect(crosswalk.recoveredFromZeroUnits.map((e) => e.printedLabel)).toEqual(['Northland']);
    // Persistent zero (Hettinger Odessa) stays review-only with autoDissolve: false,
    // while Ramsey Odessa stays matched_positive and SD Odessa is untouched!
    expect(crosswalk.persistentZeroUnits.map((e) => [e.county, e.unitKey, e.autoDissolve])).toEqual(
      [['Hettinger', 'census:102', false]],
    );
    const ramseyOdessa = crosswalk.entries.find((e) => e.unitKey === 'census:103');
    expect(ramseyOdessa?.disposition).toBe('matched_positive');
    expect(crosswalk.unmatchedFiscalLabels.map((e) => e.printedLabel)).toEqual(['Whetstone']);
    expect(crosswalk.missingOlderUnits.map((u) => u.unitKey)).toEqual(['census:106']);
  });

  it('DN-167: parses Charles Mix County SD paragraphs by splitting on ampersand before contact filtering, omitting county-service blocks, and leaving 3rd seat unknown', () => {
    const ph = (last4: string) => ['555', '555', last4].join('-');
    const html = `
      <div>
        <p><strong>Bryan Township</strong><br>Alex Mercer ${ph('0101')} &amp; Jordan Vale ${ph('0102')}</p>
        <p><strong>County Highway Department</strong><br>Taylor Brooks ${ph('0103')} &amp; Morgan Ellis</p>
        <p><strong>Unorganized County Service</strong><br>Casey Bennett ${ph('0104')}</p>
        <p><strong>Choteau Creek</strong><br>Riley Hayes, PO Box 14, Sample SD 57356 &amp; Quinn Foster, 100 Oak Rd</p>
      </div>
    `;
    const audit = parseCharlesMixTownshipsHtml(html, SD_CHARLES_MIX_URL, '2026-12-30');
    expect(audit.skippedCountyServiceLabels).toEqual([
      'County Highway Department',
      'Unorganized County Service',
    ]);
    expect(audit.townshipsParsed).toBe(2);
    expect(audit.unresolvedThirdSeats).toBe(2);
    expect(audit.rows).toHaveLength(4);
    expect(audit.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(audit.rows.every((r) => r.termStart === null && r.termEnd === null)).toBe(true);
    expect(audit.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Bryan', 'Supervisor', 'Alex Mercer'],
      ['Bryan', 'Supervisor', 'Jordan Vale'],
      ['Choteau Creek', 'Supervisor', 'Riley Hayes'],
      ['Choteau Creek', 'Supervisor', 'Quinn Foster'],
    ]);
  });
});
