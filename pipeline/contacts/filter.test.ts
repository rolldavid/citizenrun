import { describe, expect, it } from 'vitest';
import { filterContactPoints } from './filter.ts';
import type { ContactFilterEdition } from './filter.ts';
import { buildContactPoint, contactBodyKey } from './schema.ts';
import type { ContactPointInput } from './schema.ts';

function fixtureEdition(): ContactFilterEdition {
  return {
    today: '2026-12-25',
    jurisdictions: [
      {
        source_key: 'census:370001',
        name: 'Fixture County',
        kind: 'county',
        state: 'NC',
        parent_key: null,
        website: 'https://www.fixturecounty.gov/',
      },
      {
        source_key: 'census:370100',
        name: 'Town of Fixture',
        kind: 'city',
        state: 'NC',
        parent_key: 'census:370001',
        website: 'https://www.fixturetown.gov/',
      },
      {
        source_key: 'census:370200',
        name: 'Town of Neighbor',
        kind: 'city',
        state: 'NC',
        parent_key: 'census:370001',
        website: 'https://www.neighbortown.gov/',
      },
    ],
    offices: [
      {
        source_key: 'fixture-town-mayor',
        slug: 'fixture-town-mayor',
        jurisdiction_key: 'census:370100',
        office_type_id: 'mayor',
        title: 'Mayor',
      },
      {
        source_key: 'fixture-county-judge',
        slug: 'fixture-county-judge',
        jurisdiction_key: 'census:370001',
        office_type_id: 'trial-judge',
        title: 'District Court Judge',
      },
      {
        source_key: 'fixture-town-attorney',
        slug: 'fixture-town-attorney',
        jurisdiction_key: 'census:370100',
        office_type_id: 'town-attorney',
        title: 'Town Corporation Counsel',
      },
    ],
    people: [{ source_key: 'person:marina', name: 'Marina Wells' }],
    officeholders: [{ office_key: 'fixture-town-mayor', person_key: 'person:marina' }],
    results: [
      {
        office_key: 'fixture-town-mayor',
        candidates: [{ name: 'Dale Tibbets', party: null, votes: 120, winner: false }],
      },
    ],
    electorContests: [],
    officeTypeIds: new Set(['mayor', 'city-council', 'trial-judge', 'town-attorney']),
  };
}

function point(overrides: Partial<ContactPointInput> = {}) {
  return buildContactPoint({
    owner_kind: 'unit',
    owner_key: 'census:370100',
    official_role: null,
    kind: 'phone',
    value: '(336) 555-2368',
    label: 'Main office',
    source_id: 'unit-homepage',
    source_url: 'https://www.fixturetown.gov/contact',
    quote: 'Main Office (336) 555-2368',
    checked_at: '2026-12-24',
    confirmation: 'single_source',
    agreeing_sources: ['unit-homepage'],
    recipient_title: null,
    ...overrides,
  });
}

describe('filterContactPoints (contactPointSet pre-write filter)', () => {
  it("takes a row of the .gov name registered to the unit's county, and none of another county's", () => {
    const edition = fixtureEdition();
    const at = (host: string, value: string) =>
      point({ value, quote: `Main Office ${value}`, source_url: `https://www.${host}/districts` });
    const own = at('wrencounty.gov', '(336) 555-2371');
    const other = at('ferncounty.gov', '(336) 555-2372');
    const withSite = {
      ...edition,
      jurisdictions: edition.jurisdictions.map((unit) => ({
        ...unit,
        parent_key: null,
        county_gov_site: 'https://wrencounty.gov/',
      })),
    };
    expect(filterContactPoints([own, other], withSite)).toMatchObject({
      kept: [own],
      refusedByReason: { source_not_official: 1 },
    });
    expect(filterContactPoints([own, other], edition).kept).toEqual([]);
  });

  it('keeps valid unit, body, and office contact points and verifies countyWebsite and places', () => {
    const edition = fixtureEdition();
    const validRows = [
      point(),
      point({
        kind: 'postal_address',
        value: 'Town Hall, 14 Elm Street, Fixture, NC 27000',
        label: 'street address',
        quote: 'Town Hall\n14 Elm Street, Fixture, NC 27000',
      }),
      point({
        kind: 'office_mailbox',
        value: 'clerk@fixturetown.gov',
        label: 'office mailbox',
        quote: 'Town clerk office email clerk@fixturetown.gov',
      }),
      point({
        owner_kind: 'body',
        owner_key: contactBodyKey('census:370100', 'city-council'),
        kind: 'phone',
        value: '(336) 555-2370',
        label: 'City council',
        source_url: 'https://www.fixturecounty.gov/towns',
        quote: 'City Council (336) 555-2370',
      }),
      point({
        owner_kind: 'office',
        owner_key: 'fixture-town-mayor',
        kind: 'phone',
        value: '(336) 555-2371',
        label: 'Mayor',
        source_url: 'https://www.fixturetown.gov/contact',
        quote: "Mayor's Office (336) 555-2371",
      }),
    ];

    const filtered = filterContactPoints(validRows, edition);
    expect(filtered.refusedCount).toBe(0);
    expect(filtered.refusedByReason).toEqual({});
    expect(filtered.kept).toHaveLength(5);
  });

  it('drops refused rows across privacy, campaign, person, withheld-office, street, link, mailbox, and schema rules with reason-only counts', () => {
    const edition = fixtureEdition();
    const candidates: unknown[] = [
      // 1. Valid baseline phone.
      point(),
      // 2. Private joined word -> home_line.
      point({ value: '(336) 555-2399', quote: 'Home336-555-2399' }),
      // 3. Campaign word -> campaign.
      point({
        value: '(336) 555-2398',
        quote: 'Committee to Elect Mayor (336) 555-2398',
      }),
      // 4. Candidate name from results -> person_named.
      point({
        value: '(336) 555-2397',
        quote: 'Tibbets (336) 555-2397',
      }),
      // 5. Officeholder name from officeholders -> person_named.
      point({
        value: '(336) 555-2396',
        quote: 'Mayor Wells (336) 555-2396',
      }),
      // 6. Withheld trial-judge office -> office_withheld.
      point({
        owner_kind: 'office',
        owner_key: 'fixture-county-judge',
        value: '(336) 555-2395',
        source_url: 'https://www.fixturecounty.gov/contact',
        quote: 'Court Office (336) 555-2395',
      }),
      // 7. Withheld corporation counsel office -> office_withheld.
      point({
        owner_kind: 'office',
        owner_key: 'fixture-town-attorney',
        value: '(336) 555-2394',
        quote: 'Office (336) 555-2394',
      }),
      // 8. Withheld prosecutor on unit owner -> office_withheld.
      point({
        owner_kind: 'unit',
        value: '(336) 555-2393',
        label: 'District Attorney',
        quote: 'District Attorney (336) 555-2393',
      }),
      // 9. Street without public building -> no_public_building.
      point({
        kind: 'postal_address',
        value: '44 Oak Lane, Fixture, NC 27000',
        label: 'street address',
        quote: 'Town Hall: 44 Oak Lane, Fixture, NC 27000',
      }),
      // 10. Non-role mailbox -> mailbox_not_official.
      point({
        kind: 'office_mailbox',
        value: 'clerk2@fixturetown.gov',
        label: 'office mailbox',
        quote: 'clerk2@fixturetown.gov',
      }),
      // 11. Vendor meeting link -> link_not_official.
      point({
        kind: 'meeting_link',
        value: 'https://fixture.legistar.com/Calendar.aspx',
        label: 'meetings and agendas',
        quote: 'Meetings',
      }),
      // 12. Invalid held row -> row_not_valid.
      { ...point(), confirmation: 'held' },
      // 13. Missing owner -> owner_not_found.
      point({ owner_key: 'census:999999' }),
    ];

    const filtered = filterContactPoints(candidates, edition);
    expect(filtered.kept).toHaveLength(1);
    expect(filtered.kept[0]?.value).toBe('(336) 555-2368');
    expect(filtered.refusedCount).toBe(12);
    expect(filtered.refusedByReason).toEqual({
      campaign: 1,
      home_line: 1,
      link_not_official: 1,
      mailbox_not_official: 1,
      no_public_building: 1,
      office_withheld: 3,
      owner_not_found: 1,
      person_named: 2,
      row_not_valid: 1,
    });

    // Reason summary must never leak any value, label, quote, or person name.
    const serialized = JSON.stringify(filtered.refusedByReason);
    expect(serialized).not.toMatch(/336|555|Tibbets|Wells|clerk2|legistar|Oak Lane/i);
  });

  it('refuses streets shared by two units and taints values proven private in any unit row', () => {
    const edition = fixtureEdition();
    const candidates = [
      // Same street used by two different units -> both refused as shared_street.
      point({
        owner_key: 'census:370100',
        kind: 'postal_address',
        value: 'Town Hall, 99 Shared Street, Fixture, NC 27000',
        label: 'street address',
        quote: 'Town Hall, 99 Shared Street, Fixture, NC 27000',
      }),
      point({
        owner_key: 'census:370200',
        kind: 'postal_address',
        value: 'Town Hall, 99 Shared Street, Fixture, NC 27000',
        label: 'street address',
        source_url: 'https://www.neighbortown.gov/contact',
        quote: 'Town Hall, 99 Shared Street, Fixture, NC 27000',
      }),
      // One row marks (336) 555-8888 as home_line -> another row of the same unit with that number is tainted too.
      point({
        owner_kind: 'unit',
        owner_key: 'census:370100',
        value: '(336) 555-8888',
        label: 'Main office',
        quote: 'Main Office (336) 555-8888',
      }),
      point({
        owner_kind: 'body',
        owner_key: contactBodyKey('census:370100', 'city-council'),
        value: '(336) 555-8888',
        label: 'City council',
        quote: 'Home phone (336) 555-8888',
      }),
    ];

    const filtered = filterContactPoints(candidates, edition);
    expect(filtered.kept).toHaveLength(0);
    expect(filtered.refusedByReason).toEqual({
      home_line: 2,
      shared_street: 2,
    });
  });

  it('accepts a 7-digit phone quote only when another row of the unit proves the area code', () => {
    const edition = fixtureEdition();
    const sevenDigitOnly = point({
      value: '(336) 555-7000',
      label: 'Water department',
      quote: 'Water Department 555-7000',
    });

    const alone = filterContactPoints([sevenDigitOnly], edition);
    expect(alone.kept).toHaveLength(0);
    expect(alone.refusedByReason).toEqual({ quote_without_value: 1 });

    const withAreaProof = filterContactPoints([sevenDigitOnly, point()], edition);
    expect(withAreaProof.kept).toHaveLength(2);
    expect(withAreaProof.refusedCount).toBe(0);
  });
});
