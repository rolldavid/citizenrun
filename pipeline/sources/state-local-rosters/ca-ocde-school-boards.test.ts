import { describe, expect, it } from 'vitest';
import {
  CA_OCDE_SCHOOL_BOARDS,
  CA_OCDE_SCHOOL_BOARDS_URL,
  SOURCE_IDS,
  parseCaOcdeSchoolBoardsJson,
} from './ca-ocde-school-boards.ts';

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
});
