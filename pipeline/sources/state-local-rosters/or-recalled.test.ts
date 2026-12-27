import { describe, expect, it } from 'vitest';
import { parseOrBlueBookCitiesJson } from './or-cities.ts';
import { parseOrOgecCsv } from './or-ogec-officials.ts';
import { isOrRecalledOfficial } from './or-recalled.ts';

describe('or-recalled', () => {
  it('matches verified Oregon recalled officials and leaves successors and other seats untouched', () => {
    expect(
      isOrRecalledOfficial({
        unitName: 'Prairie City',
        unitKind: 'city',
        officeTitle: 'Mayor',
        first: 'Ed',
        last: 'Clark',
        readOn: '2026-12-27',
      }),
    ).toBe(true);
    expect(
      isOrRecalledOfficial({
        unitName: 'Prairie City',
        unitKind: 'city',
        officeTitle: 'Mayor',
        first: 'Colby',
        last: 'Bradford',
        readOn: '2026-12-27',
      }),
    ).toBe(false);
    expect(
      isOrRecalledOfficial({
        unitName: 'Lake County School District 7',
        unitKind: 'school_district',
        officeTitle: 'School Board Member',
        first: 'Amanda',
        last: "O'Bryan",
        readOn: '2026-12-27',
      }),
    ).toBe(true);
    expect(
      isOrRecalledOfficial({
        unitName: 'Lake County School District #7',
        unitKind: 'school_district',
        officeTitle: 'Director, Position 2',
        first: 'Jordan',
        last: 'Ellis',
        readOn: '2026-12-27',
      }),
    ).toBe(false);
  });

  it('omits recalled Prairie City mayor from Blue Book JSON while accepting a successor', () => {
    const recalledJson = JSON.stringify({
      value: [
        {
          Title: 'Incorporated Cities: Prairie City',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/prairie-city.aspx' },
          Half_x0020_Column_x0020_1: '<p>County: Grant<br>Mayor: Ed Clark<br></p>',
        },
      ],
    });
    const recalled = parseOrBlueBookCitiesJson(recalledJson, '2026-12-27');
    expect(recalled?.rows).toHaveLength(0);

    const successorJson = JSON.stringify({
      value: [
        {
          Title: 'Incorporated Cities: Prairie City',
          File: { ServerRelativeUrl: '/blue-book/government/Pages/prairie-city.aspx' },
          Half_x0020_Column_x0020_1: '<p>County: Grant<br>Mayor: Colby Bradford<br></p>',
        },
      ],
    });
    const successor = parseOrBlueBookCitiesJson(successorJson, '2026-12-27');
    expect(successor?.rows).toHaveLength(1);
    expect(successor?.rows[0]?.holder?.full).toBe('Colby Bradford');
  });

  it('omits recalled Lake County School District 7 director from OGEC SEI CSV while keeping other directors', () => {
    const csv = ['FilingYear,FirstName,LastName', "2026,Amanda,O'Bryan", '2026,Morgan,Reed'].join(
      '\n',
    );
    const parsed = parseOrOgecCsv(
      csv,
      {
        categoryId: '1',
        categoryName: 'School District',
        jurisdictionId: '10',
        jurisdictionName: 'Lake County School District 7',
        officeId: '20',
        officeName: 'School Board Member',
        unitKind: 'school_district',
        normalizedUnitName: 'Lake County School District 7',
        normalizedOfficeTitle: 'School Board Member',
        bodyName: 'School Board',
        maxSeats: 7,
      },
      {
        filingYear: 2026,
        sourceUrl: 'https://apps.oregon.gov/OGEC/EFS/Records',
        readOn: '2026-12-27',
      },
    );
    expect(parsed?.rows).toHaveLength(1);
    expect(parsed?.rows[0]?.holder?.full).toBe('Morgan Reed');
  });
});
