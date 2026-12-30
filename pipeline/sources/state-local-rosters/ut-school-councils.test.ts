import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { Fetcher, FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import { classifyDirectoryRole, matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  UT_SCC_BASE_URL,
  UT_SCHOOL_COMMUNITY_COUNCILS,
  parseUtPublicDistricts,
  parseUtSchoolCouncilReport,
  parseUtSubmittedSchools,
  readUtSchoolCommunityCouncils,
  utElectedCouncilSize,
  utSccAddedUnitEntry,
  utSchoolYearEnd,
} from './ut-school-councils.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

const FIXTURES_DIR = join(import.meta.dirname, '__fixtures__', 'ut-school-councils');

function mockRunContext(
  responses: ReadonlyMap<string, { readonly bytes: Uint8Array; readonly contentType: string }>,
  today = '2026-12-27',
) {
  const bucket = createMemoryBucket();
  const fetcher: Fetcher = {
    fetch() {
      return Promise.reject(new Error('fetch must not be called; use transientStream'));
    },
    download() {
      return Promise.reject(new Error('download must not be called; use transientStream'));
    },
    async stream(
      req: FetchRequest,
      consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
    ): Promise<StreamResult> {
      expect(req.transientStream).toBe(true);
      const entry = responses.get(req.url);
      if (entry === undefined) {
        return { kind: 'error', status: 404, url: req.url, message: 'not found' };
      }
      const meta: StreamMeta = {
        status: 200,
        contentType: entry.contentType,
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: entry.bytes.byteLength,
      };
      const outcome = await consume(Readable.from([entry.bytes]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: entry.bytes.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return fixtureContext({
    bucket,
    fetcher,
    now: new Date(`${today}T12:00:00Z`),
  });
}

describe('ut-school-councils', () => {
  it('filters /api/districtsonly to the 44 public school districts, excluding charter and test entries', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'districts.json'));
    const raw = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown[];
    const withTest = [
      ...raw,
      { id: 999999, code: 'TT', name: 'Test District Sandbox', agencyType: 1, ncesAgencyID: '' },
    ];

    const districts = parseUtPublicDistricts(withTest);
    expect(districts).not.toBeNull();
    expect(districts).toHaveLength(44);
    expect(districts?.some((d) => d.name === 'Alpine District')).toBe(true);
    expect(districts?.some((d) => /Academy for Math/i.test(d.name))).toBe(false);
    expect(districts?.some((d) => /Test District/i.test(d.name))).toBe(false);
  });

  it('filters /api/schools/bydistrict to submitted open schools only', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'bydistrict-122-sample.json'));
    const raw = JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>[];
    const mixed = [
      ...raw,
      {
        fallRequirementsStatus: 'NOT_STARTED',
        school: { id: 888001, name: 'Unfiled Elementary', dateClosed: '9999-06-30T00:00:00' },
      },
      {
        fallRequirementsStatus: 'SUBMITTED',
        school: { id: 888002, name: 'Closed Elementary', dateClosed: '2025-06-30T00:00:00' },
      },
      {
        fallRequirementsStatus: 'SUBMITTED',
        school: { id: 888003, name: 'Test School Entry', dateClosed: '9999-06-30T00:00:00' },
      },
    ];

    const schools = parseUtSubmittedSchools(
      mixed,
      { id: 122, name: 'Alpine District' },
      '2026-12-27',
    );
    expect(schools).toHaveLength(5);
    expect(schools?.some((s) => s.id === 888001)).toBe(false);
    expect(schools?.some((s) => s.id === 888002)).toBe(false);
    expect(schools?.some((s) => s.id === 888003)).toBe(false);
  });

  it('computes verified elected size as parents + schoolEmployees (not totalCouncilSize - 1) and extracts sltInfoUrl', async () => {
    const { bytes } = await readSavedSample(join(FIXTURES_DIR, 'public-reports-sample.json'));
    const reports = JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown[];

    // Report 1 has nonVoting = 1, parents = 4, schoolEmployees = 1, totalCouncilSize = 7.
    // Verified elected size MUST be 4 + 1 = 5 (not 7 - 1 = 6).
    const r1 = parseUtSchoolCouncilReport(reports[0], {
      schoolId: 110796,
      schoolName: 'Alpine Online School',
      districtName: 'Alpine District',
      sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/110796/2027`,
      readOn: '2026-12-27',
    });
    expect(r1).not.toBeNull();
    expect(r1?.electedBodySize).toBe(5);
    expect(r1?.bodyPage).toBe(
      'https://alpineonline.alpineschools.org/o/alpine-online/page/school-community-council',
    );
    expect(r1?.electedCount).toBe(0);
    expect(r1?.appointedCount).toBe(4);
    expect(r1?.principalCount).toBe(1);
    // All seats were appointed -> preserves unit-level size & URL via holder: null row.
    expect(r1?.rows).toHaveLength(1);
    expect(r1?.rows[0]?.holder).toBeNull();
    expect(r1?.rows[0]?.bodySize).toBe(5);

    // Report 2 has http:// sltInfoUrl which normalizes to https:// and 5 elected members.
    const r2 = parseUtSchoolCouncilReport(reports[1], {
      schoolId: 123,
      schoolName: 'Alpine School',
      districtName: 'Alpine District',
      sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/123/2027`,
      readOn: '2026-12-27',
    });
    expect(r2?.electedBodySize).toBe(6);
    expect(r2?.bodyPage).toBe('https://alpine.alpineschools.org');
    expect(r2?.electedCount).toBe(5);
    expect(r2?.principalCount).toBe(1);
    expect(r2?.rows).toHaveLength(5);
    expect(r2?.rows.every((r) => r.selection === 'elected')).toBe(true);
    expect(
      r2?.rows.every((r) => r.officeTitle === 'School Community Council Member (Advisory)'),
    ).toBe(true);

    // Report 3 has parents = 7, schoolEmployees = 4 -> elected size 11.
    const r3 = parseUtSchoolCouncilReport(reports[2], {
      schoolId: 124,
      schoolName: 'American Fork High',
      districtName: 'Alpine District',
      sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/124/2027`,
      readOn: '2026-12-27',
    });
    expect(r3?.electedBodySize).toBe(11);
    expect(r3?.electedCount).toBe(7);

    expect(
      utElectedCouncilSize({
        parents: 4,
        schoolEmployees: 2,
        nonVoting: 3,
        totalCouncilSize: 10,
      }),
    ).toBe(6);
  });

  it('drops phone, email, and submittedBy PII at parse time, excludes appointed/principal/charter rows', () => {
    const payloadWithPii = {
      status: 'Submitted',
      submittedDate: '2026-10-15T09:00:00',
      submittedBy: 'Principal Secret Person <secret@example.test>',
      schoolType: 'DISTRICT',
      plannedSize: { parents: 4, schoolEmployees: 2, nonVoting: 1, totalCouncilSize: 8 },
      sltInfoUrl: 'https://example.utah.gov/scc',
      councilMembers: [
        {
          category: 'Principal',
          memberType: 'Principal',
          name: 'Alex Principal',
          phone: '801-555-0100',
          email: 'principal@example.test',
          isChair: false,
          isViceChair: false,
          termStatus: 'Non-expiring term',
        },
        {
          category: 'Parent',
          memberType: 'Parent',
          name: 'Jordan Elected',
          phone: '801-555-0101',
          email: 'jordan@example.test',
          isChair: true,
          isViceChair: false,
          termStatus: 'Elected (1st Year)',
        },
        {
          category: 'Parent',
          memberType: 'Parent',
          name: 'Casey Appointed',
          phone: '801-555-0102',
          email: 'casey@example.test',
          isChair: false,
          isViceChair: false,
          termStatus: 'Appointed (1st Year)',
        },
        {
          category: 'School Employee',
          memberType: 'School Employee',
          name: 'Morgan Teacher',
          phone: '801-555-0103',
          email: 'morgan@example.test',
          isChair: false,
          isViceChair: true,
          termStatus: 'Elected (2nd Year)',
        },
        {
          category: 'Non-Voting Member',
          memberType: 'Non-Voting Member',
          name: 'Taylor Guest',
          phone: '801-555-0104',
          email: 'taylor@example.test',
          isChair: false,
          isViceChair: false,
          termStatus: null,
        },
      ],
    };

    const parsed = parseUtSchoolCouncilReport(payloadWithPii, {
      schoolId: 500,
      schoolName: 'Summit Elementary',
      districtName: 'Alpine District',
      sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/500/2027`,
      readOn: '2026-12-27',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.electedCount).toBe(2);
    expect(parsed?.appointedCount).toBe(1);
    expect(parsed?.principalCount).toBe(1);
    expect(parsed?.nonVotingCount).toBe(1);
    expect(parsed?.rows).toHaveLength(2);
    expect(parsed?.rows.map((r) => [r.holder?.full, r.role, r.selection])).toEqual([
      ['Jordan Elected', 'Parent (Chair)', 'elected'],
      ['Morgan Teacher', 'School Employee (Vice Chair)', 'elected'],
    ]);

    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('555-01');
    expect(serialized).not.toContain('Principal Secret');
    for (const row of parsed?.rows ?? []) {
      expect(rowCarriesContact(row)).toBe(false);
    }

    // Charter school reports must be skipped.
    const charter = parseUtSchoolCouncilReport(
      { ...payloadWithPii, schoolType: 'CHARTER' },
      {
        schoolId: 501,
        schoolName: 'Charter Academy',
        districtName: 'Charter Academy',
        sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/501/2027`,
        readOn: '2026-12-27',
      },
    );
    expect(charter?.skippedCharter).toBe(true);
    expect(charter?.rows).toEqual([]);
  });

  it('reads end-to-end through RunContext, handles 404 unfiled schools, and preserves last-good rows', async () => {
    const { bytes: repBytes } = await readSavedSample(
      join(FIXTURES_DIR, 'public-reports-sample.json'),
    );
    const reports = JSON.parse(Buffer.from(repBytes).toString('utf8')) as unknown[];

    const distPayload = [
      { id: 122, name: 'Alpine District', agencyType: 1, ncesAgencyID: '4900030' },
    ];
    const byDistPayload = [
      {
        fallRequirementsStatus: 'SUBMITTED',
        school: { id: 123, name: 'Alpine School', dateClosed: '9999-06-30T00:00:00' },
      },
      {
        fallRequirementsStatus: 'SUBMITTED',
        school: { id: 404, name: 'Unfiled Report School', dateClosed: '9999-06-30T00:00:00' },
      },
    ];

    const ctx = mockRunContext(
      new Map([
        [
          `${UT_SCC_BASE_URL}/districtsonly`,
          { bytes: Buffer.from(JSON.stringify(distPayload)), contentType: 'application/json' },
        ],
        [
          `${UT_SCC_BASE_URL}/schools/bydistrict?districtId=122`,
          { bytes: Buffer.from(JSON.stringify(byDistPayload)), contentType: 'application/json' },
        ],
        [
          `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/123/2027`,
          { bytes: Buffer.from(JSON.stringify(reports[1])), contentType: 'application/json' },
        ],
      ]),
    );

    const read = await readUtSchoolCommunityCouncils(ctx, { minDistricts: 1 });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(5);
    expect(read.failed).toEqual([
      `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/404/2027`,
    ]);

    // Fetch failure preserves last-good rows.
    const saved = [
      directoryRow({
        directory: UT_SCHOOL_COMMUNITY_COUNCILS.key,
        unit: {
          state: 'UT',
          name: 'Alpine School School Community Council',
          kind: 'special_district',
          county: null,
        },
        officeTitle: 'School Community Council Member (Advisory)',
        holder: holderName('Jordan Elected'),
        selection: 'elected',
        bodySize: 6,
        sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/123/2027`,
        quote: 'Alpine District | Jordan Elected',
        readOn: '2026-12-20',
      }),
    ];
    const preserved = await readUtSchoolCommunityCouncils(mockRunContext(new Map()), {
      lastGood: saved,
    });
    expect(preserved.kind).toBe('ok');
    if (preserved.kind === 'ok') {
      expect(preserved.rows).toEqual(saved);
    }
  });

  it('computes dynamic Utah school years and builds validated added-units entries', () => {
    expect(utSchoolYearEnd('2026-12-27')).toBe(2027);
    expect(utSchoolYearEnd('2027-02-15')).toBe(2027);
    expect(utSchoolYearEnd('2027-08-15')).toBe(2028);

    const unit = utSccAddedUnitEntry(
      { id: 110796, name: 'Alpine Online School', districtName: 'Alpine District' },
      { verifiedOn: '2026-12-27' },
    );
    expect(unit).toMatchObject({
      key: 'ut-school:110796',
      name: 'Alpine Online School School Community Council',
      kind: 'special_district',
      state: 'UT',
      class: 'school-community-council-advisory',
    });
  });

  it('carries ut-school:<id> unit key so identically named Utah school councils match uniquely', () => {
    const units = [
      {
        source_key: 'ut-school:101',
        kind: 'special_district' as const,
        name: 'Oakridge Elementary School Community Council',
        state: 'UT',
        parent_key: 'state:UT',
        county: null,
      },
      {
        source_key: 'ut-school:202',
        kind: 'special_district' as const,
        name: 'Oakridge Elementary School Community Council',
        state: 'UT',
        parent_key: 'state:UT',
        county: null,
      },
    ];
    const parsed = parseUtSchoolCouncilReport(
      {
        schoolName: 'Oakridge Elementary',
        sltInfoUrl: 'https://oakridge.example.gov/scc',
        submittedDate: '2026-10-15T00:00:00',
        councilMembers: [
          {
            name: 'Morgan Sample',
            role: 'Parent',
            termStatus: 'Elected',
            email: 'morgan@example.test',
            phone: '801-555-0100',
          },
        ],
      },
      {
        schoolId: 202,
        schoolName: 'Oakridge Elementary',
        districtName: 'Granite District',
        sourceUrl: `${UT_SCC_BASE_URL}/fallrequirementspublicreport/public-report/202/2027`,
        readOn: '2026-12-27',
      },
    );
    expect(parsed?.rows).toHaveLength(1);
    const row = parsed?.rows[0];
    expect(row?.unit.key).toBe('ut-school:202');
    expect(
      matchDirectoryUnit(
        {
          unit_key: row?.unit.key ?? null,
          unit_name: row?.unit.name ?? '',
          unit_kind: row?.unit.kind ?? null,
          unit_county: row?.unit.county ?? null,
        },
        units,
      ),
    ).toBe('ut-school:202');
    expect(
      classifyDirectoryRole(
        {
          office_title: row?.officeTitle ?? null,
          body_name: row?.bodyName ?? null,
          role: row?.role ?? null,
          unit_kind: row?.unit.kind ?? null,
        },
        'special_district',
        'UT',
      ),
    ).toBe('member');
  });
});
