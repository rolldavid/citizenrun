import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_EDCOUNSEL_DISTRICTS,
  MO_EDCOUNSEL_SCHOOL_BOARDS,
  edcounselPolicyUrl,
  edcounselSlugCandidates,
  extractEdcounselHandbookUrls,
  parseAdoptionDate,
  parseEdcounselHandbookG100S,
  readMoEdcounselSchoolBoards,
} from './mo-edcounsel-school-boards.ts';
import { rowCarriesContact } from './types.ts';

function mockContext(
  pages: Record<string, { readonly status: number; readonly body: string | Uint8Array }>,
  today = '2026-12-26',
): RunContext {
  const store = new Map<string, Uint8Array>();
  for (const [url, entry] of Object.entries(pages)) {
    store.set(
      url,
      typeof entry.body === 'string' ? new TextEncoder().encode(entry.body) : entry.body,
    );
  }
  return {
    today,
    now: new Date(`${today}T12:00:00.000Z`),
    bucket: {
      getBytes: (key: string) => Promise.resolve(store.get(key) ?? new Uint8Array()),
    },
    fetcher: {
      fetch: (req: { readonly url: string }) => {
        const hit = pages[req.url];
        if (!hit || hit.status >= 400) {
          return Promise.resolve({
            kind: 'http_error',
            status: hit?.status ?? 404,
            url: req.url,
            finalUrl: req.url,
          });
        }
        return Promise.resolve({
          kind: 'ok',
          status: hit.status,
          url: req.url,
          finalUrl: req.url,
          cacheKey: req.url,
          contentType: typeof hit.body === 'string' ? 'text/html' : 'application/pdf',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Missouri EdCounsel G-100-S school board handbook reader', () => {
  it('registers at least 30 verified Missouri school districts with unique slugs and names', () => {
    expect(MO_EDCOUNSEL_DISTRICTS.length).toBeGreaterThanOrEqual(30);
    const slugs = new Set(MO_EDCOUNSEL_DISTRICTS.map((d) => d.slug));
    const names = new Set(MO_EDCOUNSEL_DISTRICTS.map((d) => d.districtName));
    expect(slugs.size).toBe(MO_EDCOUNSEL_DISTRICTS.length);
    expect(names.size).toBe(MO_EDCOUNSEL_DISTRICTS.length);
    expect(MO_EDCOUNSEL_DISTRICTS.every((d) => d.seats === 7)).toBe(true);
  });

  it('handles Missouri district slug variations including Roman/Arabic numerals and Co./County', () => {
    expect(edcounselSlugCandidates('Jackson R-II School District')[0]).toBe(
      'jackson-r-2-school-district-policies',
    );
    expect(edcounselSlugCandidates('Cole County R-I School District')[0]).toBe(
      'cole-co-r-1-school-district-policies',
    );
    expect(edcounselSlugCandidates('Clinton County R-III School District')[0]).toBe(
      'clinton-county-r-3-school-district-policies',
    );
    expect(edcounselSlugCandidates('Osborn R-O School District')[0]).toBe(
      'osborn-r-o-school-district-policies',
    );
    expect(edcounselSlugCandidates('West Platte R-II School District')[0]).toBe(
      'west-platte-school-district-policies',
    );
    // Unlisted Roman-numeral district generates both Roman and Arabic slug candidates.
    const generic = edcounselSlugCandidates('Sample County R-IV School District');
    expect(generic).toContain('sample-county-r-iv-school-district-policies');
    expect(generic).toContain('sample-county-r-4-school-district-policies');
    expect(generic).toContain('sample-co-r-4-school-district-policies');
  });

  it('ranks current Student/Parent Handbooks and skips policies, staff manuals, and stale uploads', () => {
    const html = `
      <a href="https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+District+Policies+%28BOE+adopted%29.pdf">Policies</a>
      <a href="https://irp.cdn-website.com/dc754019/files/uploaded/2025-07-15+Sample+Student+Parent+Handbook+2025-2026.pdf">Old Handbook</a>
      <a href="https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+Preschool+Handbook+%28BOE+adopted%29.pdf">Preschool</a>
      <a href="https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+HS+Student+Parent+Handbook+%28BOE+adopted%29.pdf">HS Handbook</a>
      <a href="https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+Employee+Handbook+%28BOE+adopted%29.pdf">Employee</a>
    `;
    const urls = extractEdcounselHandbookUrls(
      html,
      'https://egs.edcounsel.law/sample-r-i-school-district-policies',
      '2026-12-26',
    );
    expect(urls).toEqual([
      'https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+HS+Student+Parent+Handbook+%28BOE+adopted%29.pdf',
      'https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+Sample+Preschool+Handbook+%28BOE+adopted%29.pdf',
    ]);
  });

  it('parses cover adoption dates in slash and written formats', () => {
    expect(parseAdoptionDate('Adopted by the Board of Education: 6/25/26\n')).toBe('2026-06-25');
    expect(parseAdoptionDate('Adopted by the Board of Education: July 22, 2026\n')).toBe(
      '2026-07-22',
    );
  });

  it('excludes appointed non-member Board Treasurer/Secretary on 8-name lists', () => {
    const text = `
Sample R-I School District
Student/Parent Handbook
2026 -2027
Adopted by the Board of Education: 6/25/26
Contents
School Board Members G-100-S 6

School Board Members G-100-S
Avery Sample- President
Casey Example - Vice President
Jordan Fixture - Member
Remy Example - Member
Skyler Sample - Member
Lee Fixture - Member
Parker Test - Member
Appointed Board Treasurer/Secretary:
Morgan Baker
The role of the District’s Board is to govern the community’s public schools by making
the major decisions for the District as a whole.
District Administrative Offices
Taylor Admin Superintendent
`;
    const parsed = parseEdcounselHandbookG100S(text, { today: '2026-12-26', seats: 7 });
    expect(parsed.status).toBe('ok');
    expect(parsed.adoptionDate).toBe('2026-06-25');
    expect(parsed.skippedNonMemberStaff).toBe(1);
    expect(parsed.members.map((m) => [m.name, m.role])).toEqual([
      ['Avery Sample', 'President'],
      ['Casey Example', 'Vice President'],
      ['Jordan Fixture', 'Member'],
      ['Remy Example', 'Member'],
      ['Skyler Sample', 'Member'],
      ['Lee Fixture', 'Member'],
      ['Parker Test', 'Member'],
    ]);
  });

  it('rejects expired terms and termless non-member secretary in term-table G-100-S lists', () => {
    const text = `
Sample R-V School District
Student Parent Handbook
Adopted by the Board of Education: June 17, 2026
Contents
School Board Members G-100-S ....... 5

School Board Members G-100-S
Name Office Term
Avery Sample (2017) President 2027
Casey Example (2014) Member 2026
Jordan Fixture (2023) Treasurer 2026
Remy Example (2020) Vice President 2027\f© Copyright 2020 EdCounsel, LLC6
Skyler Sample (2016) Member 2028
Lee Fixture (2025) Member 2028
Parker Test (2023) Member 2026
Morgan Baker Secretary
The role of the District’s Board is to govern the community’s public schools.
`;
    const parsed = parseEdcounselHandbookG100S(text, { today: '2026-12-26', seats: 7 });
    expect(parsed.status).toBe('ok');
    expect(parsed.skippedNonMemberStaff).toBe(1);
    expect(parsed.skippedExpired).toBe(3);
    expect(parsed.members.map((m) => [m.name, m.role, m.termStart, m.termEnd])).toEqual([
      ['Avery Sample', 'President', '2017', '2027'],
      ['Remy Example', 'Vice President', '2020', '2027'],
      ['Skyler Sample', 'Member', '2016', '2028'],
      ['Lee Fixture', 'Member', '2025', '2028'],
    ]);
  });

  it('skips TBD vacant seats and handles ambiguous 8-name secretary/treasurer boards conservatively', () => {
    const stoutlandShape = `
Sample R-II School District
Student/Parent Handbook
2026-2027
Adopted by the Board of Education: July 1, 2026

School Board Members G-100-S
Avery Sample, President\f© Copyright 2020 EdCounsel6
Casey Example, Vice President
Jordan Fixture, Secretary
Remy Example, Treasurer
Skyler Sample, Member
Lee Fixture, Member
TBD, Member
The role of the District’s Board is to govern the community’s public schools.
`;
    const parsedVacant = parseEdcounselHandbookG100S(stoutlandShape, {
      today: '2026-12-26',
      seats: 7,
    });
    expect(parsedVacant.status).toBe('ok');
    expect(parsedVacant.skippedVacant).toBe(1);
    expect(parsedVacant.members).toHaveLength(6);
    expect(parsedVacant.members.some((m) => /tbd/iu.test(m.name))).toBe(false);

    const ambiguousEight = `
Sample R-II School District
Student/Parent Handbook
Adopted by the Board of Education: July 1, 2026

School Board Members G-100-S
Avery Sample, President
Casey Example, Vice President
Jordan Fixture, Treasurer
Remy Example, Secretary
Skyler Sample, Member
Lee Fixture, Member
Parker Test, Member
Robin Example, Member
The role of the District’s Board is to govern the community’s public schools.
`;
    const parsedEight = parseEdcounselHandbookG100S(ambiguousEight, {
      today: '2026-12-26',
      seats: 7,
    });
    expect(parsedEight.status).toBe('ok');
    expect(parsedEight.skippedNonMemberStaff).toBe(2);
    expect(parsedEight.members).toHaveLength(6);
    expect(parsedEight.members.map((m) => m.name)).toEqual([
      'Avery Sample',
      'Casey Example',
      'Skyler Sample',
      'Lee Fixture',
      'Parker Test',
      'Robin Example',
    ]);
  });

  it('handles two-column honorific rows, post-boilerplate tables, wrapped ALL-CAPS, and concatenated names', () => {
    const twoCol = `
Sample R-II School District
Adopted by the Board of Education: August 19, 2026
School Board Members G-100-S
Mr. Avery Sample President Mr. Casey Example Member
Mrs. Jordan Fixture Vice-President Mr. Remy Example Member
Mr. Skyler Sample Member Mr. Lee Fixture Member
Mrs. Parker Test Member Mrs. Morgan Baker Secretary
Mrs. Taylor Reed Treasurer
The role of the District’s Board is to govern the community’s public schools.
`;
    const parsedTwoCol = parseEdcounselHandbookG100S(twoCol, { today: '2026-12-26', seats: 7 });
    expect(parsedTwoCol.status).toBe('ok');
    expect(parsedTwoCol.skippedNonMemberStaff).toBe(2);
    expect(parsedTwoCol.members).toHaveLength(7);

    const postBoilerplate = `
Sample R-IV School District
2026-2027
Adopted by the Board of Education: July 1, 2026
School Board Members G-100-S
The role of the District’s Board is to govern the community’s public schools.
BOARD MEMBERS POSITION
Avery Sample President
Casey Example Vice-President
Jordan Fixture Treasurer
Remy Example Secretary
Skyler Sample Member
Lee Fixture Member
Parker Test Member
Administrative Officers
Taylor Admin Superintendent
`;
    const parsedPost = parseEdcounselHandbookG100S(postBoilerplate, {
      today: '2026-12-26',
      seats: 7,
    });
    expect(parsedPost.status).toBe('ok');
    expect(parsedPost.members).toHaveLength(7);
    expect(parsedPost.members[1]).toMatchObject({ name: 'Casey Example', role: 'Vice President' });

    const allCaps = `
Sample R-VI School District
2026-2027
School Board Members G-100-S
SAMPLE, AVERY PRESIDENT
EXAMPLE,
CASEY
VICE
PRESIDENT
FIXTURE, JORDAN
EXAMPLE,
REMY
SAMPLE, SKYLER
FIXTURE, LEE
TEST,
PARKER
The role of the District's Board is to govern the community's public schools.
`;
    const parsedCaps = parseEdcounselHandbookG100S(allCaps, { today: '2026-12-26', seats: 7 });
    expect(parsedCaps.status).toBe('ok');
    expect(parsedCaps.members.map((m) => [m.name, m.role])).toEqual([
      ['Avery Sample', 'President'],
      ['Casey Example', 'Vice President'],
      ['Jordan Fixture', 'Member'],
      ['Remy Example', 'Member'],
      ['Skyler Sample', 'Member'],
      ['Lee Fixture', 'Member'],
      ['Parker Test', 'Member'],
    ]);
  });

  it('rejects stale 2024-25 / 2025-26 handbooks and skips districts with no list in G-100-S', () => {
    const stale2025 = `
Sample R-I School District
Student/Parent Handbook
2025-2026
Adopted by the Board of Education: July 15, 2025
School Board Members G-100-S
Avery Sample, President
Casey Example, Vice President
Jordan Fixture, Member
The role of the District’s Board is to govern the community’s public schools.
`;
    expect(parseEdcounselHandbookG100S(stale2025, { today: '2026-12-26', seats: 7 }).status).toBe(
      'stale',
    );
    expect(
      parseEdcounselHandbookG100S(stale2025.replace('2025-2026', '2024-25'), {
        today: '2026-12-26',
        seats: 7,
      }).status,
    ).toBe('stale');

    const noList = `
Sample R-V School District
Student/Parent Handbook
2026-2027
Adopted by the Board of Education: July 15, 2026
School Board Members G-100-S
The list of Board Members is included on the District’s website here.
The role of the District’s Board is to govern the community’s public schools.
`;
    expect(parseEdcounselHandbookG100S(noList, { today: '2026-12-26', seats: 7 })).toMatchObject({
      status: 'no_list',
      members: [],
    });
  });

  it('reads districts end-to-end through readMoEdcounselSchoolBoards with zero contact leakage', async () => {
    const portalA = edcounselPolicyUrl('sample-a-r-i-school-district-policies');
    const portalB = edcounselPolicyUrl('sample-b-r-ii-school-district-policies');
    const pdfA1 =
      'https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+SampleA+HS+Student+Parent+Handbook+%28BOE+adopted%29.pdf';
    const pdfA2 =
      'https://irp.cdn-website.com/dc754019/files/uploaded/2026-07-21+SampleA+Elementary+Student+Parent+Handbook+%28BOE+adopted%29.pdf';
    const pdfB =
      'https://irp.cdn-website.com/dc754019/files/uploaded/2026-08-01+SampleB+Student+Parent+Handbook+%28BOE+adopted%29.pdf';

    const ctx = mockContext({
      [portalA]: {
        status: 200,
        body: `<a href="${pdfA1}">HS</a><a href="${pdfA2}">Elem</a>`,
      },
      [portalB]: {
        status: 200,
        body: `<a href="${pdfB}">HB</a>`,
      },
      [pdfA1]: { status: 200, body: new Uint8Array([1]) },
      [pdfA2]: { status: 200, body: new Uint8Array([2]) },
      [pdfB]: { status: 200, body: new Uint8Array([3]) },
    });

    const pdfTexts = new Map<string, string>([
      [pdfA1, 'Sample A 2026-2027\nWelcome\nNo G-100-S here'],
      [
        pdfA2,
        `Sample A R-I School District
2026-2027
Adopted by the Board of Education: July 21, 2026
School Board Members G-100-S
Avery Sample, President
123 Oak Street, Sample, MO 65706
(417) 555-0199
Casey Example, Vice President
Jordan Fixture, Member
Remy Example, Member
Skyler Sample, Member
Lee Fixture, Member
Parker Test, Member
Morgan Baker, Board Secretary
The role of the District’s Board is to govern the community’s public schools.`,
      ],
      [
        pdfB,
        `Sample B R-II School District
2026-2027
School Board Members G-100-S
The list of Board Members is included on the District’s website here.
The role of the District’s Board is to govern the community’s public schools.`,
      ],
    ]);

    const res = await readMoEdcounselSchoolBoards(ctx, {
      districts: [
        {
          slug: 'sample-a-r-i-school-district-policies',
          districtName: 'Sample A R-I School District',
          county: 'Webster County',
          seats: 7,
        },
        {
          slug: 'sample-b-r-ii-school-district-policies',
          districtName: 'Sample B R-II School District',
          county: 'Stone County',
          seats: 7,
        },
      ],
      extractPdf: (_bytes, url) => Promise.resolve({ text: pdfTexts.get(url ?? '') ?? '' }),
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MO_EDCOUNSEL_SCHOOL_BOARDS.key);
    expect(res.rows).toHaveLength(7);
    expect(res.counts.documents).toBe(1);
    expect(res.counts.holders).toBe(7);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.unreadLines).toContain('Sample B R-II School District | no_g100s_list');
    expect(res.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(JSON.stringify(res.rows)).not.toMatch(/123 Oak|417|555|Morgan Baker/iu);
    expect(res.rows[0]?.asOf).toBe('2026-07-21');
  });
});
