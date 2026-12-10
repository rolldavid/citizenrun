import { describe, expect, it } from 'vitest';
import { fixtureFilingRow } from '../../../testing/filings.ts';
import type { ContestOffice, ParseContext } from '../../types.ts';
import { mdNameKey } from '../md-sbe-common/contest.ts';
import { mdLocalParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { MD_LOCAL_RULES, resolveOffice } from './contest-map.ts';

const ctx = mdLocalParseContext;

/** A row of the 2026 general with the list's texts; every other field a fixture value. */
function row(officeText: string, districtText: string | null, jurisdictionText: string) {
  return fixtureFilingRow({
    office_text: officeText,
    district_text: districtText,
    jurisdiction_text: jurisdictionText,
    election_date: '2026-11-03',
  });
}

/** An office of the city of Cumberland, written for this test: the saved context holds none. */
function cumberland(slug: string, title: string, officeTypeId: string): ContestOffice {
  return {
    slug,
    title,
    jurisdictionKey: 'census:193455',
    districtKey: 'tiger:place:2421325',
    officeTypeId,
    seats: 1,
    placeholder: false,
  };
}

/** The fixture context with Cumberland's jurisdiction (stage 1's row) and a mayor and council written for the test. */
const withCumberland: ParseContext = {
  ...ctx,
  jurisdictions: [
    ...ctx.jurisdictions,
    { key: 'census:193455', kind: 'city', name: 'Cumberland city', parentKey: null },
  ],
  offices: [
    ...ctx.offices,
    cumberland('md-cumberland-mayor-fixture', 'Cumberland city Mayor', 'mayor'),
    cumberland('md-cumberland-council-fixture', 'Cumberland city Council', 'city-council'),
  ],
};

/** One case per rule: the texts of a row as the adapter writes them and the slug it places. */
const CASES: readonly { rule: string; texts: [string, string | null, string]; slug: string }[] = [
  {
    rule: 'county-executive',
    texts: ["County Executive, Prince George's County", null, "Prince George's County"],
    slug: 'md-prince-george-s-county-executive',
  },
  {
    rule: 'county-council-at-large',
    texts: ['County Council At Large, Frederick County', null, 'Frederick County'],
    slug: 'md-frederick-county-council-at-large',
  },
  {
    rule: 'county-council-president',
    texts: ['President of the County Council, Harford County', null, 'Harford County'],
    slug: 'md-president-of-the-harford-county-council',
  },
  {
    rule: 'county-council',
    texts: [
      'County Council, Councilmanic District 2, Montgomery County',
      'Councilmanic District 2',
      'Montgomery County',
    ],
    slug: 'md-montgomery-county-council-district-2',
  },
  {
    rule: 'county-commissioner-at-large',
    texts: ['County Commissioner At Large, Calvert County', null, 'Calvert County'],
    slug: 'md-calvert-county-board-of-county-commissioners-at-large',
  },
  {
    rule: 'county-commissioner-president',
    texts: ["County Commissioner President, Saint Mary's County", null, "Saint Mary's County"],
    slug: 'md-president-of-the-st-mary-s-county-county-commissioners',
  },
  {
    rule: 'county-commissioner',
    texts: [
      'County Commissioner, Commissioner District 4, Charles County',
      'Commissioner District 4',
      'Charles County',
    ],
    slug: 'md-charles-county-county-commissioners-district-4',
  },
  {
    rule: 'board-of-education-at-large',
    texts: ['Board of Education At Large, Baltimore City', null, 'Baltimore City'],
    slug: 'md-baltimore-city-public-schools-board-of-school-commissioners',
  },
  {
    rule: 'board-of-education',
    texts: [
      'Board of Education, Board of Education District 1, Baltimore County',
      'Board of Education District 1',
      'Baltimore County',
    ],
    slug: 'md-baltimore-county-public-schools-board-of-education-district-1',
  },
  {
    rule: 'sheriff',
    texts: ['Sheriff, Allegany County', null, 'Allegany County'],
    slug: 'md-sheriff-of-allegany-county',
  },
  {
    rule: 'states-attorney',
    texts: ["State's Attorney, Allegany County", null, 'Allegany County'],
    slug: 'md-state-s-attorney-for-allegany-county',
  },
  {
    rule: 'clerk-of-the-circuit-court',
    texts: ['Clerk of the Circuit Court, Harford County', null, 'Harford County'],
    slug: 'md-clerk-of-the-circuit-court-for-harford-county',
  },
  {
    rule: 'register-of-wills',
    texts: ['Register of Wills, Allegany County', null, 'Allegany County'],
    slug: 'md-register-of-wills-for-allegany-county',
  },
  {
    rule: 'orphans-court-judge',
    texts: ["Judge of the Orphans' Court, Carroll County", null, 'Carroll County'],
    slug: 'md-judge-of-the-orphans-court-for-carroll-county',
  },
  {
    rule: 'county-treasurer',
    texts: ["Treasurer, Saint Mary's County", null, "Saint Mary's County"],
    slug: 'md-st-mary-s-county-treasurer',
  },
  {
    rule: 'municipal-mayor',
    texts: [
      'Mayor - City of Cumberland, Municipality Cumberland Cu, Allegany County',
      'Municipality Cumberland Cu',
      'Allegany County',
    ],
    slug: 'md-cumberland-mayor-fixture',
  },
  {
    rule: 'municipal-council',
    texts: [
      'Council - City of Cumberland, Municipality Cumberland Cu, Allegany County',
      'Municipality Cumberland Cu',
      'Allegany County',
    ],
    slug: 'md-cumberland-council-fixture',
  },
];

describe('the Maryland local contest map', () => {
  it('has one case per rule', () => {
    expect(CASES.map((c) => c.rule)).toEqual(MD_LOCAL_RULES.map((rule) => rule.id));
  });

  for (const c of CASES) {
    it(`contest map: ${c.rule}`, () => {
      expect(resolveOffice(row(...c.texts), withCumberland)).toBe(c.slug);
    });
  }

  it('two offices match gives null', () => {
    const sheriff = ctx.offices.find((office) => office.slug === 'md-sheriff-of-allegany-county');
    if (sheriff === undefined) {
      throw new Error('the fixture context has no Allegany sheriff');
    }
    const twice: ParseContext = {
      ...ctx,
      offices: [...ctx.offices, { ...sheriff, slug: 'md-second-sheriff-fixture' }],
      elections: ctx.elections.filter((election) => election.officeSlug !== sheriff.slug),
    };
    expect(
      resolveOffice(row('Sheriff, Allegany County', null, 'Allegany County'), twice),
    ).toBeNull();
  });

  it('a body the template holds as one office takes every district seat of its board', () => {
    // Allegany's board of education is one office of five members.
    expect(
      resolveOffice(
        row(
          'Board of Education, Commissioner District 2, Allegany County',
          'Commissioner District 2',
          'Allegany County',
        ),
        ctx,
      ),
    ).toBe('md-allegany-county-public-schools-board-of-education');
  });

  it("a row that names no seat of a board with only seat offices takes the one elected on the row's date", () => {
    // Howard's board: two members at large and five by district, elected in different years. The
    // offices and elections below are written for this test; the county and school system are the
    // fixture context's shapes with Howard's names.
    const board = (slug: string, title: string): ContestOffice => ({
      slug,
      title,
      jurisdictionKey: 'census:fixture-howard-schools',
      districtKey: 'tiger:unsd:fixture-howard',
      officeTypeId: 'school-board',
      seats: 1,
      placeholder: false,
    });
    const atLarge = 'md-howard-county-public-schools-board-of-education-at-large';
    const district1 = 'md-howard-county-public-schools-board-of-education-district-1';
    const howard: ParseContext = {
      ...ctx,
      jurisdictions: [
        ...ctx.jurisdictions,
        { key: 'census:fixture-howard', kind: 'county', name: 'Howard County', parentKey: null },
        {
          key: 'census:fixture-howard-schools',
          kind: 'school_district',
          name: 'Howard County Public Schools',
          parentKey: 'census:fixture-howard',
        },
      ],
      offices: [
        ...ctx.offices,
        board(atLarge, 'Howard County Public Schools Board of Education, At Large'),
        board(district1, 'Howard County Public Schools Board of Education, District 1'),
      ],
      elections: [
        ...ctx.elections,
        {
          key: 'fixture-at-large',
          officeSlug: atLarge,
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
        {
          key: 'fixture-district-1',
          officeSlug: district1,
          date: '2028-11-07',
          kind: 'general',
          party: null,
        },
      ],
    };
    const text = row('Board of Education, Howard County', null, 'Howard County');
    expect(resolveOffice(text, howard)).toBe(atLarge);
    // With both seats elected on the row's date, the row fits two offices.
    const both: ParseContext = {
      ...howard,
      elections: [
        ...howard.elections,
        {
          key: 'fixture-district-1-2026',
          officeSlug: district1,
          date: '2026-11-03',
          kind: 'general',
          party: null,
        },
      ],
    };
    expect(resolveOffice(text, both)).toBeNull();
  });

  it("Harford's board seats are placed by the councilmanic district's letter", () => {
    // § 3-6A-01(d)(1)(i): one member from each of the six councilmanic districts, which the list
    // letters A to F, as the template's seat labels do.
    const placed = ['A', 'B', 'C', 'D', 'E', 'F'].map((letter) =>
      resolveOffice(
        row(
          `Board of Education, Councilmanic District ${letter}, Harford County`,
          `Councilmanic District ${letter}`,
          'Harford County',
        ),
        ctx,
      ),
    );
    expect(placed).toEqual([
      'md-harford-county-public-schools-board-of-education-district-a',
      'md-harford-county-public-schools-board-of-education-district-b',
      'md-harford-county-public-schools-board-of-education-district-c',
      'md-harford-county-public-schools-board-of-education-district-d',
      'md-harford-county-public-schools-board-of-education-district-e',
      'md-harford-county-public-schools-board-of-education-district-f',
    ]);
  });

  it('a district the board does not have, an unknown county and an office outside the rules give null', () => {
    // Harford has six councilmanic districts, A to F.
    expect(
      resolveOffice(
        row(
          'Board of Education, Councilmanic District G, Harford County',
          'Councilmanic District G',
          'Harford County',
        ),
        ctx,
      ),
    ).toBeNull();
    // A numbered district names none of Harford's lettered seats.
    expect(
      resolveOffice(
        row(
          'Board of Education, Councilmanic District 1, Harford County',
          'Councilmanic District 1',
          'Harford County',
        ),
        ctx,
      ),
    ).toBeNull();
    expect(resolveOffice(row('Sheriff, Fixture County', null, 'Fixture County'), ctx)).toBeNull();
    expect(
      resolveOffice(row('Surveyor, Allegany County', null, 'Allegany County'), ctx),
    ).toBeNull();
    // The town is not in the context.
    expect(
      resolveOffice(
        row('Mayor - Town of Fixtureville, Allegany County', null, 'Allegany County'),
        withCumberland,
      ),
    ).toBeNull();
  });

  it('compares county names without Saint, periods or apostrophes', () => {
    expect(mdNameKey("Saint Mary's County")).toBe(mdNameKey("St. Mary's County"));
    expect(mdNameKey('Baltimore City')).toBe(mdNameKey('Baltimore city'));
    expect(mdNameKey("Queen Anne's County")).toBe('queen annes county');
  });
});
