import { describe, expect, it } from 'vitest';
import { jurisdiction, officeRef } from '../../bundle/testing/rows.ts';
import type { BodyOffice } from '../../stages/local/bodies.ts';
import { directoryHolderOf, placeDirectoryRows } from '../../stages/s09-local.ts';
import {
  CA_OCDE_2024_TERM_END,
  CA_OCDE_SCHOOL_BOARDS,
  CA_OCDE_SCHOOL_BOARDS_URL,
  SOURCE_IDS,
  corroborateCaOcdeSchoolBoardRows,
  parseCaOcdeSchoolBoardsJson,
} from './ca-ocde-school-boards.ts';
import { directoryRow, holderName } from './types.ts';

const SAMPLE_PAGES = [
  {
    id: 1,
    slug: 'cypress-unified-school-district',
    link: 'https://directory.ocde.us/cypress-unified-school-district/',
    modified: '2026-12-10T10:00:00',
    title: { rendered: 'Oakview Unified School District' },
    content: {
      rendered: `
        <h2 class="wp-block-heading">Board of Education</h2>
        <figure class="wp-block-table"><table><tbody>
          <tr><td>Dr. Elena Brooks, Ph.D.<br>(President)</td><td>100 Civic Way, Irvine, CA 92602</td><td>714-555-0101</td></tr>
          <tr><td>Marcus Chen<br>(Vice President)</td><td>100 Civic Way, Irvine, CA 92602</td><td>714-555-0102</td></tr>
          <tr><td>VACANT<br>(Clerk)</td><td>100 Civic Way, Irvine, CA 92602</td><td>714-555-0103</td></tr>
          <tr><td>Riley Park<br>(Student Representative)</td><td>100 Civic Way, Irvine, CA 92602</td><td>714-555-0104</td></tr>
          <tr><td>Hannah Diaz<br>(Member)</td><td>100 Civic Way, Irvine, CA 92602</td><td>714-555-0105</td></tr>
        </tbody></table></figure>
      `,
    },
  },
  {
    id: 2,
    slug: 'coastal-community-college-district',
    link: 'https://directory.ocde.us/coastal-community-college-district/',
    modified: '2026-09-11T10:00:00',
    title: { rendered: 'Coastal Community College District' },
    content: {
      rendered: `
        <h2><strong>Board of Trustees</strong></h2>
        <figure class="wp-block-table"><table><tbody>
          <tr><td>David Morales, Ed.D.<br>(Board Clerk)</td><td>200 College Dr, Costa Mesa, CA 92626</td><td>714-555-0200</td></tr>
        </tbody></table></figure>
      `,
    },
  },
  {
    id: 3,
    slug: 'orange-county-board-of-education',
    link: 'https://directory.ocde.us/orange-county-board-of-education/',
    modified: '2026-09-09T10:00:00',
    title: { rendered: 'Orange County Board of Education' },
    content: {
      rendered: `
        <figure class="wp-block-table"><table><tbody>
          <tr><td>Nora\u200B Patel, Esq.</td><td>1st District</td></tr>
          <tr><td>Victor Alvarez, Jr., D.O.</td><td>2nd District</td></tr>
        </tbody></table></figure>
      `,
    },
  },
];

describe('ca-ocde-school-boards', () => {
  it('declares matching SOURCE_IDS and directory metadata', () => {
    expect(SOURCE_IDS).toEqual(['ca-ocde-school-boards']);
    expect(CA_OCDE_SCHOOL_BOARDS.key).toBe('ca-ocde-school-boards');
    expect(CA_OCDE_SCHOOL_BOARDS.state).toBe('CA');
  });

  it('parses K-12, community college, and county board tables without retaining contact data', () => {
    const parsed = parseCaOcdeSchoolBoardsJson(JSON.stringify(SAMPLE_PAGES), {
      sourceUrl: CA_OCDE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-23',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;
    expect(parsed.unread).toHaveLength(1);
    expect(parsed.rows).toHaveLength(6);
    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.seat, r.holder?.full, r.role]),
    ).toEqual([
      [
        'school_district',
        'Coastal Community College District',
        null,
        'David Morales',
        'Board Clerk',
      ],
      ['school_district', 'Oakview Unified School District', null, 'Elena Brooks', 'President'],
      ['school_district', 'Oakview Unified School District', null, 'Hannah Diaz', null],
      ['school_district', 'Oakview Unified School District', null, 'Marcus Chen', 'Vice President'],
      ['county', 'Orange', 'District 1', 'Nora Patel', null],
      ['county', 'Orange', 'District 2', 'Victor Alvarez, Jr.', null],
    ]);
    for (const row of parsed.rows) {
      expect(row.quote).not.toMatch(/555-|Civic Way|College Dr/u);
    }
  });

  it('returns null on invalid JSON or empty payloads', () => {
    expect(
      parseCaOcdeSchoolBoardsJson('{bad', {
        sourceUrl: CA_OCDE_SCHOOL_BOARDS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
    expect(
      parseCaOcdeSchoolBoardsJson('[]', {
        sourceUrl: CA_OCDE_SCHOOL_BOARDS_URL,
        readOn: '2026-12-23',
      }),
    ).toBeNull();
  });

  it('keeps pre-handover OCDE members corroborated by 2024 winners or 2024 unopposed seats and holds uncorroborated members until refreshed', () => {
    const parsed = parseCaOcdeSchoolBoardsJson(JSON.stringify(SAMPLE_PAGES), {
      sourceUrl: CA_OCDE_SCHOOL_BOARDS_URL,
      readOn: '2026-12-29',
    });
    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    const ocdeHolders = parsed.rows.map(directoryHolderOf).filter((r) => r !== null);
    // Elena Brooks won Oakview USD in November 2024 (CEDA); Marcus Chen was seated unopposed in 2024;
    // Hannah Diaz has no 2024 corroboration (seat up in 2026 -> must be held on old 2026-12-10 page).
    const elenaHolder = holderName('Elena Brooks');
    const marcusHolder = holderName('Marcus Chen');
    if (elenaHolder === null || marcusHolder === null) throw new Error('Invalid fixture names');
    const ceda2024Winner = directoryHolderOf(
      directoryRow({
        directory: 'ca-ceda-2024-winners',
        unit: {
          state: 'CA',
          name: 'Oakview Unified School District',
          kind: 'school_district',
          county: 'Orange',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Board of Education',
        seat: 'Trustee Area 1',
        holder: elenaHolder,
        termEnd: CA_OCDE_2024_TERM_END,
        selection: 'elected',
        sourceUrl: 'https://www.sos.ca.gov/ceda-2024.pdf',
        asOf: '2024-11-05',
        quote:
          'Orange County | Oakview Unified School District | Full | Elena Brooks | Elected: Yes (2024-11-05)',
        readOn: '2026-12-29',
      }),
    );
    const unopposed2024 = directoryHolderOf(
      directoryRow({
        directory: 'ca-cfmr009-unopposed',
        unit: {
          state: 'CA',
          name: 'Oakview Unified School District',
          kind: 'school_district',
          county: 'Orange',
        },
        officeTitle: 'Governing Board Member',
        bodyName: 'Board of Education',
        seat: 'Trustee Area 2',
        holder: marcusHolder,
        termEnd: CA_OCDE_2024_TERM_END,
        selection: 'elected',
        sourceUrl: 'https://ocagendaext.oc.gov/2024-cert.pdf',
        asOf: '2024-11-05',
        quote:
          'Orange County (2024-11-05) | Oakview Unified School District | Marcus Chen | Appointed in Lieu',
        readOn: '2026-12-29',
      }),
    );
    if (ceda2024Winner === null || unopposed2024 === null) {
      throw new Error('Missing corroboration holder fixtures');
    }

    const result = corroborateCaOcdeSchoolBoardRows(
      [...ocdeHolders, ceda2024Winner, unopposed2024],
      [
        {
          boardName: 'Coastal Community College District',
          first: 'David',
          last: 'Morales',
        },
      ],
    );
    expect(result.corroborated).toBe(3);

    const oakviewOcde = result.rows.filter(
      (r) =>
        r.directory === CA_OCDE_SCHOOL_BOARDS.key &&
        r.unit_name === 'Oakview Unified School District',
    );
    expect(oakviewOcde.map((r) => [r.name, r.term_end, r.seat])).toEqual([
      ['Elena Brooks', CA_OCDE_2024_TERM_END, 'Trustee Area 1'],
      ['Hannah Diaz', null, null],
      ['Marcus Chen', CA_OCDE_2024_TERM_END, 'Trustee Area 2'],
    ]);

    // Verify end-to-end placement in s09-local: corroborated 2024 winners seat on 2026-12-29,
    // while uncorroborated Hannah Diaz on the pre-Dec-11 page is held.
    const orangeCounty = jurisdiction('county:06059', {
      state: 'CA',
      kind: 'county',
      name: 'Orange County',
      census_active: true,
    });
    const oakUnit = jurisdiction('census:069901', {
      state: 'CA',
      kind: 'school_district',
      name: 'Oakview Unified School District',
      parent_key: 'county:06059',
      census_active: true,
    });
    const offices: BodyOffice[] = [
      {
        slug: 'ca-oakview-usd-area-1',
        jurisdictionKey: 'census:069901',
        officeTypeId: 'school-board',
        label: 'Trustee Area 1',
        seats: 1,
      },
      {
        slug: 'ca-oakview-usd-area-2',
        jurisdictionKey: 'census:069901',
        officeTypeId: 'school-board',
        label: 'Trustee Area 2',
        seats: 1,
      },
      {
        slug: 'ca-oakview-usd-at-large',
        jurisdictionKey: 'census:069901',
        officeTypeId: 'school-board',
        label: null,
        seats: 5,
      },
    ];
    const refs = offices.map((o) =>
      officeRef(o.slug, {
        jurisdiction_key: 'census:069901',
        county_geoid: '06059',
      }),
    );
    const records = new Map(
      offices.map((o) => [
        o.slug,
        {
          title: `Oakview Unified School District Board Member${o.label ? ` ${o.label}` : ''}`,
          placeholder: false,
          seat_count_known: true,
        },
      ]),
    );

    const placed = placeDirectoryRows({
      rows: [
        ...ocdeHolders.filter((r) => r.unit_name === 'Oakview Unified School District'),
        ceda2024Winner,
        unopposed2024,
      ],
      units: [orangeCounty, oakUnit],
      offices,
      refs,
      records,
      outcomes: {
        'ca-ocde-school-boards': 'ok',
        'ca-ceda-2024-winners': 'ok',
        'ca-cfmr009-unopposed': 'ok',
      },
      checkedAt: '2026-12-29T12:00:00.000Z',
      today: '2026-12-29',
    });

    const ocdePlaced = placed.holdings.filter((h) => h.directory === CA_OCDE_SCHOOL_BOARDS.key);
    expect(ocdePlaced.map((h) => h.name).sort()).toEqual(['Elena Brooks', 'Marcus Chen']);
    expect(placed.holdings.some((h) => h.name === 'Hannah Diaz')).toBe(false);
  });
});
