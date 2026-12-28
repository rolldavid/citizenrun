import type { NameProof, OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { renderStructuredData } from '../inject.ts';
import {
  candidateFixture,
  fixtureProof,
  holderFixture,
  officeDetailFixture,
  officeRefFixture,
  personDetailFixture,
  personSummaryFixture,
} from './__fixtures__/details.ts';
import { officeStructuredData, personStructuredData } from './structured-data.ts';

// The structured data in the head of the public pages of offices and people (03e section 10.2).
const NOW = new Date('2027-05-01T12:00:00.000Z');
const ORIGIN = 'https://app.example.test';
const OFFICE_URL = `${ORIGIN}/office/fixture-county-clerk`;
const PERSON_URL = `${ORIGIN}/c/fixture-person`;
const GOVERNMENT = {
  '@type': 'GovernmentOrganization',
  name: 'Fixture County',
  areaServed: { '@type': 'AdministrativeArea', name: 'Fixture County, ZZ' },
};

type Holder = OfficeDetail['officeholders'][number];
type Seat = PersonDetail['seats'][number];

const PROOF: NameProof = {
  sourceUrl: 'https://example.test/fixture-roster',
  confidence: 'high',
  checkedAt: '2027-01-15T10:00:00.000Z',
  stale: false,
  derivedRule: null,
  cadence: null,
  sourceWithheld: false,
  disputed: false,
  statedOn: null,
  statedBy: null,
};

/** A holder in the middle of a term with every date proved. */
const HOLDER: Holder = {
  ...holderFixture(personSummaryFixture),
  since: '2024-12-02',
  termEnd: '2028-12-04',
  fieldMeta: { since: fixtureProof('high'), termEnd: fixtureProof('medium') },
  nameProof: PROOF,
  roles: [],
};
const SEAT: Seat = {
  office: officeRefFixture,
  jurisdictionKind: 'county',
  seatLabel: null,
  since: '2024-12-02',
  until: null,
  termEnd: '2028-12-04',
  timezone: 'America/Chicago',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: { since: fixtureProof('high'), termEnd: fixtureProof('medium') },
  nameProof: PROOF,
  roles: [],
  current: true,
  partyLabel: personSummaryFixture.partyLabel,
};

function office(over: Partial<OfficeDetail>): object | null {
  return officeStructuredData(
    { ...officeDetailFixture, ...over },
    { url: OFFICE_URL, origin: ORIGIN, now: NOW },
  );
}
function person(over: Partial<PersonDetail>): object | null {
  return personStructuredData(
    { ...personDetailFixture, ...over },
    { url: PERSON_URL, origin: ORIGIN, now: NOW },
  );
}

describe('officeStructuredData', () => {
  it('names the office, its place and who holds it, with the dates and their sources', () => {
    expect(office({ officeholders: [HOLDER] })).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: OFFICE_URL,
      isBasedOn: [
        'https://example.test/fixture-roster',
        'https://www.example.test/fixture-calendar',
      ],
      mainEntity: {
        ...GOVERNMENT,
        member: [
          {
            '@type': 'OrganizationRole',
            roleName: 'County Clerk',
            // The page states the year a term began, and the day it ends.
            startDate: '2024',
            endDate: '2028-12-04',
            member: { '@type': 'Person', name: 'Fixture Person', url: PERSON_URL },
          },
        ],
      },
    });
  });

  it('leaves out every property that is not known', () => {
    expect(office({})).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: OFFICE_URL,
      mainEntity: {
        ...GOVERNMENT,
        member: [{ '@type': 'OrganizationRole', roleName: 'County Clerk' }],
      },
    });
    expect(office({ officeholders: [holderFixture(personSummaryFixture)] })).toMatchObject({
      mainEntity: {
        member: [
          {
            '@type': 'OrganizationRole',
            roleName: 'County Clerk',
            member: { '@type': 'Person', name: 'Fixture Person', url: PERSON_URL },
          },
        ],
      },
    });
    expect(
      JSON.stringify(office({ officeholders: [holderFixture(personSummaryFixture)] })),
    ).not.toMatch(/null|Date|isBasedOn/u);
  });

  const NOBODY = [{ '@type': 'OrganizationRole', roleName: 'County Clerk' }];
  it.each<[string, Partial<Holder>]>([
    ['whose term has run out', { termEnd: '2027-04-30' }],
    [
      'whose term has run out by a day nobody states',
      {
        termEnd: '2027-04-30',
        fieldMeta: { termEnd: { ...fixtureProof('low'), sourceUrl: null, quote: null } },
      },
    ],
    ['whose term ended', { termEndedOn: '2027-04-30' }],
    ['whose government ended', { until: '2027-04-30' }],
    [
      'whose own page is retired',
      { person: { ...personSummaryFixture, retiredAt: '2027-01-01T00:00:00.000Z' } },
    ],
    ['another source disputes', { nameProof: { ...PROOF, disputed: true } }],
    ['worked out from a result', { nameProof: { ...PROOF, derivedRule: 'result_winner' } }],
    ['nobody is sure of', { nameProof: { ...PROOF, confidence: 'low' } }],
  ])('says nothing of a holder %s', (_what, over) => {
    expect(office({ officeholders: [{ ...HOLDER, ...over }] })).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: OFFICE_URL,
      mainEntity: { ...GOVERNMENT, member: NOBODY },
    });
  });

  it('counts the last day of a term as held, by the calendar of the office', () => {
    // 02:00 on May 1 in UTC is still April 30 in the office's zone.
    const read = (now: string): unknown =>
      officeStructuredData(
        { ...officeDetailFixture, officeholders: [{ ...HOLDER, termEnd: '2027-04-30' }] },
        { url: OFFICE_URL, origin: ORIGIN, now: new Date(now) },
      );
    expect(JSON.stringify(read('2027-05-01T02:00:00.000Z'))).toContain('Fixture Person');
    expect(JSON.stringify(read('2027-05-01T06:00:00.000Z'))).not.toContain('Fixture Person');
  });

  it.each<[string, Holder['fieldMeta']['since']]>([
    ['with no proof', undefined],
    ['worked out', { ...fixtureProof('high'), derived: { rule: 'term_count', inputCount: 1 } }],
    ['nobody is sure of', fixtureProof('low')],
    [
      'two sources differ on',
      {
        ...fixtureProof('high'),
        conflict: [{ value: '2025-01-06', sourceUrl: null, checkedAt: '2027-01-15T10:00:00.000Z' }],
      },
    ],
  ])('leaves out a day %s', (_what, meta) => {
    const text = JSON.stringify(
      office({
        officeholders: [
          { ...HOLDER, fieldMeta: meta === undefined ? {} : { since: meta, termEnd: meta } },
        ],
      }),
    );
    expect(text).toContain('Fixture Person');
    expect(text).not.toMatch(/startDate|endDate|fixture-calendar/u);
  });

  it('keeps a day whose source is not to be named, and names no address that is no safe link', () => {
    const withheld = { ...fixtureProof('high'), sourceUrl: null, sourceWithheld: true as const };
    const kept = JSON.stringify(
      office({
        officeholders: [
          {
            ...HOLDER,
            fieldMeta: { since: withheld },
            nameProof: { ...PROOF, sourceUrl: 'javascript:alert(1)' },
          },
        ],
      }),
    );
    expect(kept).toContain('"startDate":"2024"');
    expect(kept).not.toMatch(/isBasedOn|javascript/u);
  });

  it.each([
    ['coop', 'Organization'],
    ['party', 'Organization'],
    ['nation', 'GovernmentOrganization'],
    ['state', 'GovernmentOrganization'],
    ['county', 'GovernmentOrganization'],
    ['city', 'GovernmentOrganization'],
    ['township', 'GovernmentOrganization'],
    ['school_district', 'GovernmentOrganization'],
    ['special_district', 'GovernmentOrganization'],
  ] as const)("calls the body of an office of kind %s by schema.org's %s", (kind, type) => {
    const jurisdiction = { ...officeDetailFixture.jurisdiction, kind };
    expect(office({ jurisdiction })).toMatchObject({ mainEntity: { '@type': type } });
  });

  it('gives a person with no page of their own no address', () => {
    const text = JSON.stringify(
      office({
        officeholders: [{ ...HOLDER, person: { ...personSummaryFixture, rosterOnly: true } }],
      }),
    );
    expect(text).toContain('Fixture Person');
    expect(text).not.toContain('/c/');
  });

  it('is nothing for an office that is retired, ended or not described yet', () => {
    expect(office({ retiredAt: '2027-01-01T00:00:00.000Z' })).toBeNull();
    expect(office({ endedOn: '2027-01-01' })).toBeNull();
    expect(office({ placeholder: true })).toBeNull();
  });

  it('holds no contact data, no candidate and no user', () => {
    const text = JSON.stringify(
      office({
        officeholders: [HOLDER],
        contactUrl: 'https://example.test/fixture-contact',
        whereToFile: '1 Fixture Street',
        candidates: [
          candidateFixture({ ...personSummaryFixture, name: 'Fixture Candidate' }, 'filed'),
        ],
      }),
    );
    expect(text).not.toMatch(/fixture-contact|Street|Fixture Candidate|test_marker|Marker/u);
  });
});

describe('personStructuredData', () => {
  it('names the person and the office they hold, with its place, dates and sources', () => {
    expect(person({ seats: [SEAT] })).toEqual({
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: PERSON_URL,
      isBasedOn: [
        'https://example.test/fixture-roster',
        'https://www.example.test/fixture-calendar',
      ],
      mainEntity: {
        '@type': 'Person',
        name: 'Fixture Person',
        memberOf: [
          {
            '@type': 'OrganizationRole',
            roleName: 'County Clerk',
            url: OFFICE_URL,
            startDate: '2024',
            endDate: '2028-12-04',
            memberOf: GOVERNMENT,
          },
        ],
      },
    });
  });

  const NAME_ONLY = {
    '@context': 'https://schema.org',
    '@type': 'WebPage',
    url: PERSON_URL,
    mainEntity: { '@type': 'Person', name: 'Fixture Person' },
  };

  it.each<[string, Partial<Seat>]>([
    ['whose term has run out', { termEnd: '2027-04-30' }],
    ['whose term ended', { termEndedOn: '2027-04-30' }],
    ['they have left', { until: '2027-04-30' }],
    ['that is not said to be theirs now', { current: false }],
    ['whose government ended', { governmentEndedOn: '2027-04-30' }],
    ['that is retired', { office: { ...officeRefFixture, retiredAt: '2027-01-01T00:00:00.000Z' } }],
    ['another source gives to somebody else', { nameProof: { ...PROOF, disputed: true } }],
  ])('says nothing of a seat %s', (_what, over) => {
    expect(person({ seats: [{ ...SEAT, ...over }] })).toEqual(NAME_ONLY);
  });

  it('says of a candidate no more than the name', () => {
    expect(
      person({
        candidacies: [{ ...candidateFixture(personSummaryFixture, 'won'), resultOnFile: true }],
        website: 'https://example.test/fixture-campaign',
      }),
    ).toEqual(NAME_ONLY);
  });

  it.each([
    ['coop', 'Organization'],
    ['party', 'Organization'],
    ['special_district', 'GovernmentOrganization'],
  ] as const)(
    "calls the body of a seat of kind %s by schema.org's %s",
    (jurisdictionKind, type) => {
      expect(person({ seats: [{ ...SEAT, jurisdictionKind }] })).toMatchObject({
        mainEntity: { memberOf: [{ memberOf: { '@type': type, name: 'Fixture County' } }] },
      });
    },
  );

  it('is nothing for a person whose page is retired', () => {
    expect(person({ seats: [SEAT], retiredAt: '2027-01-01T00:00:00.000Z' })).toBeNull();
  });
});

describe('renderStructuredData', () => {
  it('is a data block that no name or title can close', () => {
    const hostile = '</script><script>alert(1)</script><!--\u2028\u2029&"\'$&$`';
    const blocks = [
      office({
        title: hostile,
        jurisdiction: { ...officeDetailFixture.jurisdiction, name: hostile },
        officeholders: [{ ...HOLDER, person: { ...personSummaryFixture, name: hostile } }],
      }),
      person({
        name: hostile,
        seats: [{ ...SEAT, office: { ...officeRefFixture, title: hostile } }],
      }),
    ];
    for (const block of blocks) {
      const html = renderStructuredData(block ?? {});
      const inner = /^<script type="application\/ld\+json">(.*)<\/script>$/su.exec(html)?.[1] ?? '';
      expect(inner).not.toMatch(/[<>&\u2028\u2029]/u);
      expect(JSON.parse(inner)).toEqual(block);
      expect(JSON.stringify(JSON.parse(inner))).toContain('alert(1)');
    }
  });
});
