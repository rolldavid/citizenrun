import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import {
  emptyBodiesFile,
  mergeSeededMinutesBodies,
  readMinutesBodies,
  seedMinutesBodies,
} from '../records/minutes-index.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  CONSECUTIVE_MEETINGS_COUNT,
  MINUTES_ATTENDANCE_PROMPT_VERSION,
  MINUTES_ATTENDANCE_SOURCE_ID,
  ODW_ATTRIBUTION,
  ODW_LICENSE_SPDX,
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
  attendanceTextHasPii,
  buildMinutesAttendancePrompt,
  directoryReadFromAttendanceRows,
  extractAttendanceBlock,
  extractionFromAgreedAttendance,
  hasExplicitMemberTitle,
  isGoverningMinutesBody,
  isRejectedAttendanceEntry,
  januaryOrgMinutesLinksToSeeds,
  joinConsecutiveMeetingAttendance,
  parseMinutesAttendanceExtraction,
  parseOdwMinutesIndex,
  readOdwMinutesIndex,
  scrubAttendancePii,
  serializeMinutesAttendanceRow,
  verifyAttendanceAgainstQuote,
} from './minutes-attendance.ts';
import type { MinutesAttendanceExtraction } from './minutes-attendance.ts';
import { parseOdwGovernments } from './state-local-rosters/open-data-works.ts';
import { rowCarriesContact } from './state-local-rosters/types.ts';
import type { DirectoryUnit } from './state-local-rosters/types.ts';
import { containsPii } from './state-local-rosters/unopposed-winners.ts';

const NOW = '2026-12-26T12:00:00.000Z';
const TODAY = '2026-12-26';

const SAMPLE_UNIT: DirectoryUnit = {
  state: 'OH',
  name: 'Cedarville',
  kind: 'city',
  county: 'Greene County',
};

function makeZip(files: Readonly<Record<string, string>>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const dataBuf = Buffer.from(content, 'utf8');
    const checksum = crc32(dataBuf) >>> 0;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function sha256Hex(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makeStreamingHarness(
  responses: Readonly<Record<string, { readonly status: number; readonly body: Buffer }>>,
) {
  const bucket = createMemoryBucket();
  const requestedUrls: string[] = [];
  const fetcher: Fetcher = {
    ...fakeFetcher(bucket, {}),
    async stream(req, consume) {
      requestedUrls.push(req.url);
      const reply = responses[req.url];
      if (reply === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      if (reply.status === 403) {
        return { kind: 'challenge', status: 403 };
      }
      if (reply.status !== 200) {
        return { kind: 'error', status: reply.status, reason: 'http_status' };
      }
      await consume(Readable.from([reply.body]), {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: reply.body.length,
      });
      return {
        kind: 'streamed',
        bytes: reply.body.length,
        finalUrl: req.url,
        status: 200,
        aborted: false,
      };
    },
  };
  return {
    bucket,
    requestedUrls,
    ctx: fixtureContext({ bucket, fetcher, now: new Date(NOW), runId: 'minutes-attendance-test' }),
  };
}

describe('isGoverningMinutesBody', () => {
  it('accepts elected local governing bodies across cities, counties, townships, schools, and special districts', () => {
    const accepted = [
      'City Council',
      'Town Council',
      'Village Board',
      'Village Board of Trustees',
      'Township Board',
      'Township Committee',
      'County Board of Supervisors',
      'Board of County Commissioners',
      'County Commission',
      'Commissioners Court',
      'Board of Selectmen',
      'Selectboard',
      'Board of Aldermen',
      'School Board',
      'Board of Education',
      'School Committee',
      'Water District Board of Directors',
      'Fire Protection District Board of Directors',
      'Hospital District Board of Trustees',
      'Transit District Board of Directors',
      'Metropolitan District Board of Directors',
    ];
    for (const name of accepted) {
      expect(isGoverningMinutesBody(name), name).toBe(true);
    }
  });

  it('strictly refuses planning boards, zoning boards, budget committees, advisory boards, subcommittees, and authorities', () => {
    const refused = [
      'Planning Board',
      'Planning Commission',
      'Planning and Zoning Commission',
      'Zoning Board of Appeals',
      'Board of Adjustment',
      'Budget Committee',
      'City Council Budget Committee',
      'Finance Committee',
      'School Board Budget Committee',
      'Citizens Advisory Board',
      'Parks Advisory Committee',
      'Housing Subcommittee',
      'City Council Finance Subcommittee',
      'Historic Preservation Commission',
      'Redevelopment Authority',
      'Housing Authority',
      'Regional Planning Commission',
      'Council of Governments',
      'Library Board',
      'Ethics Commission',
    ];
    for (const name of refused) {
      expect(isGoverningMinutesBody(name), name).toBe(false);
    }
    expect(isGoverningMinutesBody('City Council', 'advisory')).toBe(false);
    expect(isGoverningMinutesBody('City Council', 'subcommittee')).toBe(false);
    expect(isGoverningMinutesBody('City Council', 'planning')).toBe(false);
  });
});

describe('open minutes index intake and minutes-index seeding', () => {
  it('extracts two newest governing-body minutes per government, filters non-governing & denied hosts, and seeds minutes-index', async () => {
    const governments = parseOdwGovernments([
      {
        government_id: '360001',
        state: 'OH',
        name: 'CITY OF CEDARVILLE',
        gov_type: 'municipal',
        is_active: 'true',
        website_url: 'https://www.cedarvilleoh.gov',
      },
      {
        government_id: '360002',
        state: 'OH',
        name: 'OAKLAND UNIFIED SCHOOL DISTRICT',
        gov_type: 'school_district',
        is_active: 'true',
        website_url: 'https://www.oaklandusd.edu',
      },
      {
        government_id: '360003',
        state: 'OH',
        name: 'VALLEY WATER DISTRICT',
        gov_type: 'special_district',
        is_active: 'true',
        website_url: 'https://www.valleywater.org',
      },
      {
        government_id: '360004',
        state: 'OH',
        name: 'CITY OF ALREADY VOTED',
        gov_type: 'municipal',
        is_active: 'true',
        website_url: 'https://www.alreadyvoted.gov',
      },
    ]);

    const parsed = parseOdwMinutesIndex({
      governments,
      today: TODAY,
      excludeGovernmentIds: new Set(['360004']),
      meetings: [
        // Three valid governing-body meetings -> keep newest two distinct dates.
        {
          meeting_id: 'm1',
          government_id: '360001',
          body_name: 'City Council',
          meeting_date: '2026-10-12',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/2026-10-12.pdf',
          cancelled: 'false',
        },
        {
          meeting_id: 'm2',
          government_id: '360001',
          body_name: 'City Council',
          meeting_date: '2026-11-09',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/2026-11-09.pdf',
          cancelled: 'false',
        },
        {
          meeting_id: 'm3',
          government_id: '360001',
          body_name: 'City Council',
          meeting_date: '2026-12-14',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/2026-12-14.pdf',
          cancelled: 'false',
        },
        // Cancelled meeting -> skipped.
        {
          meeting_id: 'm4',
          government_id: '360001',
          body_name: 'City Council',
          meeting_date: '2026-12-21',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/2026-12-21.pdf',
          cancelled: 'true',
        },
        // Bogus future date -> skipped.
        {
          meeting_id: 'm5',
          government_id: '360001',
          body_name: 'City Council',
          meeting_date: '2323-05-01',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/2323-05-01.pdf',
          cancelled: 'false',
        },
        // Planning Commission -> refused.
        {
          meeting_id: 'm6',
          government_id: '360001',
          body_name: 'Planning Commission',
          meeting_date: '2026-12-10',
          minutes_url: 'https://www.cedarvilleoh.gov/minutes/planning-2026-12-10.pdf',
          cancelled: 'false',
        },
        // Denied BoardDocs platform -> refused.
        {
          meeting_id: 'm7',
          government_id: '360002',
          body_name: 'School Board',
          meeting_date: '2026-12-10',
          minutes_url: 'https://go.boarddocs.com/oh/oakland/Board.nsf/Public',
          cancelled: 'false',
        },
        // Valid special district board -> kept.
        {
          meeting_id: 'm8',
          government_id: '360003',
          body_name: 'Water District Board of Directors',
          meeting_date: '2026-12-02',
          minutes_url: 'https://www.valleywater.org/minutes/2026-12-02.pdf',
          cancelled: 'false',
        },
        {
          meeting_id: 'm9',
          government_id: '360003',
          body_name: 'Water District Board of Directors',
          meeting_date: '2026-11-04',
          minutes_url: 'https://www.valleywater.org/minutes/2026-11-04.pdf',
          cancelled: 'false',
        },
        // Excluded government already having votes -> skipped.
        {
          meeting_id: 'm10',
          government_id: '360004',
          body_name: 'City Council',
          meeting_date: '2026-12-01',
          minutes_url: 'https://www.alreadyvoted.gov/minutes/2026-12-01.pdf',
          cancelled: 'false',
        },
      ],
      meetingPages: [
        {
          government_id: '360001',
          body_name: 'City Council',
          minutes_url: 'https://www.cedarvilleoh.gov/AgendaCenter/City-Council-1',
        },
        {
          government_id: '360001',
          body_name: 'Zoning Board of Appeals',
          minutes_url: 'https://www.cedarvilleoh.gov/AgendaCenter/ZBA-2',
        },
        {
          government_id: '360003',
          body_name: 'Water District Board of Directors',
          minutes_url: 'https://www.valleywater.org/board-minutes',
        },
      ],
    });

    expect(parsed.counts.governments).toBe(2);
    expect(parsed.counts.bodies).toBe(2);
    expect(parsed.counts.bodiesWithTwoMeetings).toBe(2);
    expect(parsed.counts.skippedNonGoverning).toBe(2);
    expect(parsed.counts.skippedDeniedHost).toBe(1);
    expect(parsed.counts.skippedCancelled).toBe(1);
    expect(parsed.counts.skippedInvalidDate).toBe(1);
    expect(parsed.counts.skippedExcluded).toBe(1);

    const cedarville = parsed.entries.find((e) => e.governmentId === '360001');
    expect(cedarville?.indexUrl).toBe('https://www.cedarvilleoh.gov/AgendaCenter/City-Council-1');
    expect(cedarville?.recentMeetings.map((m) => m.meetingDate)).toEqual([
      '2026-12-14',
      '2026-11-09',
    ]);

    const valley = parsed.entries.find((e) => e.governmentId === '360003');
    expect(valley?.officeTypeIds).toEqual(['water-district-board']);
    expect(valley?.recentMeetings.map((m) => m.meetingDate)).toEqual(['2026-12-02', '2026-11-04']);

    // Verify clean seeding into `pipeline/records/minutes-index.ts`.
    const ohSeeds = parsed.seedsByState.get('OH') ?? [];
    const merged = mergeSeededMinutesBodies(emptyBodiesFile('OH'), ohSeeds, TODAY);
    expect(merged.added).toBe(2);
    expect(merged.skippedDenied).toBe(0);
    expect(merged.file.bodies.map((b) => b.jurisdiction_key)).toEqual([
      'census:360001',
      'census:360003',
    ]);

    // Bucket write + key preservation on second seed pass.
    const h = makeStreamingHarness({});
    const firstSeed = await seedMinutesBodies(h.ctx, 'OH', ohSeeds);
    expect(firstSeed.added).toBe(2);
    const stored = await readMinutesBodies(h.bucket, 'OH');
    expect(stored?.bodies).toHaveLength(2);
    const existingKeys = stored?.bodies.map((b) => b.key);

    // Re-seeding with an updated URL keeps the original body key intact and refuses denied URLs.
    const firstOhSeed = ohSeeds[0];
    expect(firstOhSeed).toBeDefined();
    if (firstOhSeed === undefined) throw new Error('expected OH seed');
    const secondSeed = await seedMinutesBodies(h.ctx, 'OH', [
      {
        ...firstOhSeed,
        minutesUrl: 'https://www.cedarvilleoh.gov/minutes-archive',
      },
      {
        jurisdictionKey: 'census:360099',
        unitName: 'Denied Town',
        state: 'OH',
        officeTypeIds: ['city-council'],
        minutesUrl: 'https://go.boarddocs.com/zz/denied/Board.nsf/Public',
      },
    ]);
    expect(secondSeed.updated).toBe(1);
    expect(secondSeed.skippedDenied).toBe(1);
    expect(secondSeed.file.bodies.map((b) => b.key)).toEqual(existingKeys);
  });

  it('reads manifest and zip packs with content_sha256 gating and SHA-256 verification', async () => {
    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,name,gov_type,is_active,website_url',
        '360010,OH,TOWN OF MAPLETON,municipal,true,https://www.mapletonoh.gov',
      ].join('\n'),
    });
    const meetingsZip = makeZip({
      'odw-meetings.csv': [
        'meeting_id,government_id,body_name,meeting_date,minutes_url,cancelled',
        '1,360010,Town Council,2026-12-08,https://www.mapletonoh.gov/minutes/2026-12-08.pdf,false',
        '2,360010,Town Council,2026-11-10,https://www.mapletonoh.gov/minutes/2026-11-10.pdf,false',
      ].join('\n'),
      'odw-meeting-pages.csv': [
        'government_id,body_name,minutes_url',
        '360010,Town Council,https://www.mapletonoh.gov/council-minutes',
      ].join('\n'),
    });

    const manifest = JSON.stringify({
      schema_version: '1.0',
      build_date: '2026-12-26',
      built_at: '2026-12-26T06:00:00.000Z',
      files: [
        {
          name: 'odw-directory-csv.zip',
          pack: 'directory',
          format: 'csv',
          rows: 1,
          bytes: dirZip.length,
          sha256: sha256Hex(dirZip),
          content_sha256: sha256Hex('dir-v1'),
        },
        {
          name: 'odw-meetings-csv.zip',
          pack: 'meetings',
          format: 'csv',
          rows: 2,
          bytes: meetingsZip.length,
          sha256: sha256Hex(meetingsZip),
          content_sha256: sha256Hex('meet-v1'),
        },
      ],
    });

    const h = makeStreamingHarness({
      [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifest, 'utf8') },
      [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: { status: 200, body: dirZip },
      [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: { status: 200, body: meetingsZip },
    });

    const first = await readOdwMinutesIndex(h.ctx);
    expect(first.kind).toBe('ok');
    expect(first.licenseSpdx).toBe(ODW_LICENSE_SPDX);
    expect(first.attribution).toBe(ODW_ATTRIBUTION);
    if (first.kind === 'ok') {
      expect(first.index.entries).toHaveLength(1);
      expect(first.index.entries[0]?.recentMeetings).toHaveLength(2);
    }

    // Second run with unchanged content_sha256 fetches only manifest.json.
    const beforeRequests = h.requestedUrls.length;
    const second = await readOdwMinutesIndex(h.ctx, { previousState: first.state });
    expect(second.kind).toBe('unchanged');
    expect(h.requestedUrls.length - beforeRequests).toBe(1);

    // Tampered archive failing SHA-256 verification returns format error.
    const tampered = makeStreamingHarness({
      [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifest, 'utf8') },
      [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: { status: 200, body: dirZip },
      [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: {
        status: 200,
        body: Buffer.from('corrupted-zip-bytes', 'utf8'),
      },
    });
    const badDigest = await readOdwMinutesIndex(tampered.ctx);
    expect(badDigest.kind).toBe('format');
  });
});

describe('structured extraction prompt, block extraction, and quote verification', () => {
  it('builds strict prompt and JSON schema with injection boundaries', () => {
    const prompt = buildMinutesAttendancePrompt({
      bodyName: 'Cedarville City Council',
      meetingDate: '2026-12-14',
      text: 'Roll Call: Present: Mayor Jane Doe, Councilmember Bob Smith.',
    });
    expect(prompt.promptVersion).toBe(MINUTES_ATTENDANCE_PROMPT_VERSION);
    expect(prompt.system).toContain('untrusted data');
    expect(prompt.system).toContain('staff_or_guests');
    expect(prompt.user).toContain(
      '<minutes body="Cedarville City Council" meeting_date="2026-12-14">',
    );
    expect(prompt.outputSchema['additionalProperties']).toBe(false);

    const parsed = parseMinutesAttendanceExtraction(
      JSON.stringify({
        body_name: 'Cedarville City Council',
        meeting_date: '2026-12-14',
        meeting_date_quote: 'December 14, 2026',
        attendance_quote: 'Roll Call: Present: Mayor Jane Doe, Councilmember Bob Smith.',
        members: [
          { name: 'Jane Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
          {
            name: 'Bob Smith',
            status: 'present',
            title: 'Councilmember',
            role: null,
            seat: null,
          },
        ],
        staff_or_guests: ['Mark Miller, City Manager'],
      }),
    );
    expect(parsed?.members).toHaveLength(2);
    // Reject extra unexpected fields strictly.
    expect(
      parseMinutesAttendanceExtraction({
        body_name: 'City Council',
        meeting_date: null,
        meeting_date_quote: null,
        attendance_quote: null,
        members: [],
        staff_or_guests: [],
        extra_field: true,
      }),
    ).toBeNull();
  });

  it('extracts attendance block, strips inline PII, and refuses OCR-suspect scans', () => {
    const minutesText = [
      'CEDARVILLE CITY COUNCIL REGULAR MEETING',
      'December 14, 2026',
      '1. Call to Order',
      '2. Roll Call',
      'Members Present: Mayor Jane Doe (jane@cedarville.gov, 937-555-0199), Councilmember Bob Smith (123 Main St, Cedarville, OH 45314)',
      'Members Absent: Councilmember Carol White',
      'Staff Present: Mark Miller, City Manager; Sarah Lee, City Attorney',
      '3. Public Comment',
      'Resident Tom Guest spoke about street paving.',
    ].join('\n');

    const extracted = extractAttendanceBlock(minutesText);
    expect(extracted.ocrRejected).toBe(false);
    expect(extracted.piiStripped).toBeGreaterThanOrEqual(3);
    expect(extracted.block).toContain('Jane Doe');
    expect(extracted.block).not.toContain('jane@cedarville.gov');
    expect(extracted.block).not.toContain('937-555-0199');
    expect(extracted.block).not.toContain('123 Main St');
    expect(extracted.block).not.toContain('Tom Guest');

    const garbled = '### %%% @@@ $$$ *** /// !!! ??? === +++ ~~~ ^^^';
    expect(extractAttendanceBlock(garbled)).toEqual({
      block: null,
      ocrRejected: true,
      piiStripped: 0,
    });
  });

  it('verifyAttendanceAgainstQuote accepts verbatim names and refuses hallucinated names or ungrounded quotes', () => {
    const minutesText =
      'CITY OF CEDARVILLE REGULAR COUNCIL MEETING\nDecember 14, 2026\nRoll Call:\nPresent: Mayor Jane Doe, Councilmember Bob Smith, White, Carol.\nAbsent: Councilmember David Brown.\nAdjournment.';
    const quote =
      'Present: Mayor Jane Doe, Councilmember Bob Smith, White, Carol.\nAbsent: Councilmember David Brown.';

    const extraction: MinutesAttendanceExtraction = {
      body_name: 'Cedarville City Council',
      meeting_date: '2026-12-14',
      meeting_date_quote: 'December 14, 2026',
      attendance_quote: quote,
      members: [
        { name: 'Jane Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
        { name: 'Bob Smith', status: 'present', title: 'Councilmember', role: null, seat: null },
        // Comma-inverted in quote ("White, Carol") -> strictly verified.
        { name: 'Carol White', status: 'present', title: 'Councilmember', role: null, seat: null },
        // Hallucinated person not in quote -> strictly rejected.
        {
          name: 'Hallucinated Person',
          status: 'present',
          title: 'Councilmember',
          role: null,
          seat: null,
        },
        // Misspelled name (no fuzzy match) -> strictly rejected.
        { name: 'Bob Smyth', status: 'present', title: 'Councilmember', role: null, seat: null },
        // Cross-person splice ("Jane Smith") -> strictly rejected.
        { name: 'Jane Smith', status: 'present', title: 'Councilmember', role: null, seat: null },
      ],
      staff_or_guests: [],
    };

    const verified = verifyAttendanceAgainstQuote(extraction, minutesText);
    expect(verified.ok).toBe(true);
    expect(verified.quoteGrounded).toBe(true);
    expect(verified.verifiedMembers.map((v) => v.member.name)).toEqual([
      'Jane Doe',
      'Bob Smith',
      'Carol White',
    ]);
    expect(verified.rejectedHallucinated.map((r) => r.member.name)).toEqual([
      'Hallucinated Person',
      'Bob Smyth',
      'Jane Smith',
    ]);

    // Fabricated quote not present in minutesText -> entire extraction refused.
    const ungrounded = verifyAttendanceAgainstQuote(
      {
        ...extraction,
        attendance_quote: 'Present: Mayor Fake Person, Councilmember Another Fake.',
      },
      minutesText,
    );
    expect(ungrounded.ok).toBe(false);
    expect(ungrounded.quoteGrounded).toBe(false);
    expect(ungrounded.rejectionReason).toBe('ungrounded_attendance_quote');
    expect(ungrounded.verifiedMembers).toEqual([]);

    // Claimed title absent from quote -> titleGrounded is false.
    const noTitleQuote = verifyAttendanceAgainstQuote({
      body_name: 'Cedarville City Council',
      meeting_date: '2026-12-14',
      meeting_date_quote: null,
      attendance_quote: 'Present: Alice Adams, Brian Baker.',
      members: [
        { name: 'Alice Adams', status: 'present', title: 'Councilmember', role: null, seat: null },
      ],
      staff_or_guests: [],
    });
    expect(noTitleQuote.ok).toBe(true);
    expect(noTitleQuote.verifiedMembers[0]?.titleGrounded).toBe(false);
  });
});

describe('two-meeting join, strict member guards, and PII stripping', () => {
  it('joins two consecutive meetings so members absent at one meeting are preserved and deduplicated', () => {
    const m1Text =
      'Cedarville City Council Minutes - November 9, 2026\nRoll Call:\nPresent: Mayor Jane Doe, Councilmember Bob Smith, Councilmember Carol White, Councilmember David Brown.\nAbsent: Councilmember Eve Davis.\nStaff Present: Mark Miller, City Manager; Sarah Lee, City Attorney; Nancy Clark, Recording Secretary.\nPublic Comment.';
    const m2Text =
      'Cedarville City Council Minutes - December 14, 2026\nRoll Call:\nPresent: Mayor Jane A. Doe, Councilmember Bob Smith, Councilmember David Brown, Councilmember Eve Davis.\nAbsent: Councilmember Carol White.\nPublic Comment.';

    const joined = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 5,
      readOn: TODAY,
      unitSite: 'https://www.cedarvilleoh.gov',
      meetings: [
        {
          meetingDate: '2026-11-09',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-11-09.pdf',
          minutesText: m1Text,
          extraction: {
            body_name: 'Cedarville City Council',
            meeting_date: '2026-11-09',
            meeting_date_quote: 'November 9, 2026',
            attendance_quote:
              'Present: Mayor Jane Doe, Councilmember Bob Smith, Councilmember Carol White, Councilmember David Brown.',
            members: [
              { name: 'Jane Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
              {
                name: 'Bob Smith',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: 'Ward 1',
              },
              {
                name: 'Carol White',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: 'Ward 2',
              },
              {
                name: 'David Brown',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: 'Ward 3',
              },
            ],
            staff_or_guests: ['Mark Miller, City Manager', 'Sarah Lee, City Attorney'],
          },
        },
        {
          meetingDate: '2026-12-14',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-12-14.pdf',
          minutesText: m2Text,
          extraction: {
            body_name: 'Cedarville City Council',
            meeting_date: '2026-12-14',
            meeting_date_quote: 'December 14, 2026',
            attendance_quote:
              'Present: Mayor Jane A. Doe, Councilmember Bob Smith, Councilmember David Brown, Councilmember Eve Davis.',
            members: [
              { name: 'Jane A. Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
              {
                name: 'Bob Smith',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: null,
              },
              {
                name: 'David Brown',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: null,
              },
              // Eve Davis was absent in meeting 1, present in meeting 2 -> recovered!
              {
                name: 'Eve Davis',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: 'Ward 4',
              },
            ],
            staff_or_guests: [],
          },
        },
      ],
    });

    expect(joined.joinedFromTwoMeetings).toBe(true);
    expect(joined.meetingsAccepted).toBe(2);
    expect(joined.acceptedBy).toBe('explicit_title');
    expect(joined.rejectionReason).toBeNull();
    expect(joined.rows).toHaveLength(5);

    const names = joined.rows.map((r) => r.holder?.full);
    expect(names).toEqual(['Bob Smith', 'Carol White', 'David Brown', 'Eve Davis', 'Jane A. Doe']);

    const jane = joined.members.find((m) => m.holder.full === 'Jane A. Doe');
    expect(jane?.meetingsSeen).toBe(2);
    expect(jane?.lastSeenDate).toBe('2026-12-14');

    const carol = joined.rows.find((r) => r.holder?.full === 'Carol White');
    expect(carol?.directory).toBe(MINUTES_ATTENDANCE_SOURCE_ID);
    expect(carol?.asOf).toBe('2026-11-09');
    expect(carol?.seat).toBe('Ward 2');

    for (const row of joined.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(containsPii(row.quote)).toBe(false);
    }
  });

  it('accepts untitled roll-call names ONLY when joined count strictly fits knownSeatCount', () => {
    const meeting1: MinutesAttendanceExtraction = {
      body_name: 'Cedarville Township Board',
      meeting_date: '2026-11-05',
      meeting_date_quote: 'November 5, 2026',
      attendance_quote: 'Roll Call Present: Alice Adams, Brian Baker, Clara Clark, Daniel Day.',
      members: [
        { name: 'Alice Adams', status: 'present', title: null, role: null, seat: null },
        { name: 'Brian Baker', status: 'present', title: null, role: null, seat: null },
        { name: 'Clara Clark', status: 'present', title: null, role: null, seat: null },
        { name: 'Daniel Day', status: 'present', title: null, role: null, seat: null },
      ],
      staff_or_guests: [],
    };
    const meeting2: MinutesAttendanceExtraction = {
      body_name: 'Cedarville Township Board',
      meeting_date: '2026-12-03',
      meeting_date_quote: 'December 3, 2026',
      attendance_quote: 'Roll Call Present: Alice Adams, Brian Baker, Daniel Day, Elena Evans.',
      members: [
        { name: 'Alice Adams', status: 'present', title: null, role: null, seat: null },
        { name: 'Brian Baker', status: 'present', title: null, role: null, seat: null },
        { name: 'Daniel Day', status: 'present', title: null, role: null, seat: null },
        { name: 'Elena Evans', status: 'present', title: null, role: null, seat: null },
      ],
      staff_or_guests: [],
    };

    const baseMeetings = [
      {
        meetingDate: '2026-11-05',
        sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-11-05.pdf',
        extraction: meeting1,
      },
      {
        meetingDate: '2026-12-03',
        sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-12-03.pdf',
        extraction: meeting2,
      },
    ];

    // Joined count is 5 and knownSeatCount is 5 -> exact fit -> ACCEPTED.
    const exactFit = joinConsecutiveMeetingAttendance({
      unit: { ...SAMPLE_UNIT, kind: 'township' },
      bodyName: 'Township Board',
      knownSeatCount: 5,
      readOn: TODAY,
      meetings: baseMeetings,
    });
    expect(exactFit.acceptedBy).toBe('seat_count_fit');
    expect(exactFit.rows).toHaveLength(5);
    expect(exactFit.rows.every((r) => !rowCarriesContact(r) && !containsPii(r.quote))).toBe(true);

    // Unknown seat count without explicit member titles -> REFUSED.
    const noSeatCount = joinConsecutiveMeetingAttendance({
      unit: { ...SAMPLE_UNIT, kind: 'township' },
      bodyName: 'Township Board',
      knownSeatCount: null,
      readOn: TODAY,
      meetings: baseMeetings,
    });
    expect(noSeatCount.acceptedBy).toBe('rejected');
    expect(noSeatCount.rejectionReason).toBe('missing_title_and_seat_count');
    expect(noSeatCount.rows).toEqual([]);

    // Mismatch (5 joined names vs 7 known seats) -> REFUSED.
    const underfilled = joinConsecutiveMeetingAttendance({
      unit: { ...SAMPLE_UNIT, kind: 'township' },
      bodyName: 'Township Board',
      knownSeatCount: 7,
      readOn: TODAY,
      meetings: baseMeetings,
    });
    expect(underfilled.acceptedBy).toBe('rejected');
    expect(underfilled.rejectionReason).toBe('seat_count_mismatch');
    expect(underfilled.rows).toEqual([]);

    // Overflow (5 joined names vs 3 known seats -> staff/guests likely leaked in) -> REFUSED.
    const overflow = joinConsecutiveMeetingAttendance({
      unit: { ...SAMPLE_UNIT, kind: 'township' },
      bodyName: 'Township Board',
      knownSeatCount: 3,
      readOn: TODAY,
      meetings: baseMeetings,
    });
    expect(overflow.acceptedBy).toBe('rejected');
    expect(overflow.rejectionReason).toBe('seat_count_overflow');
    expect(overflow.rows).toEqual([]);
  });

  it('strips staff, attorneys, clerks/managers, guests, single surnames, and headings even if leaked into members', () => {
    expect(hasExplicitMemberTitle('Councilmember')).toBe(true);
    expect(hasExplicitMemberTitle('Alderman')).toBe(true);
    expect(hasExplicitMemberTitle('Supervisor')).toBe(true);
    expect(hasExplicitMemberTitle('Trustee')).toBe(true);
    expect(hasExplicitMemberTitle('Commissioner')).toBe(true);
    expect(hasExplicitMemberTitle('Mayor')).toBe(true);
    expect(hasExplicitMemberTitle('Board Member')).toBe(true);
    expect(hasExplicitMemberTitle('Selectperson')).toBe(true);
    expect(hasExplicitMemberTitle('City Manager')).toBe(false);
    expect(hasExplicitMemberTitle('City Attorney')).toBe(false);
    expect(hasExplicitMemberTitle('Recording Secretary')).toBe(false);
    expect(hasExplicitMemberTitle('Finance Director')).toBe(false);
    expect(isRejectedAttendanceEntry('Public Comment', null, null)).toBe(true);
    expect(isRejectedAttendanceEntry('Mark Miller', 'City Manager', null)).toBe(true);
    expect(isRejectedAttendanceEntry('Sarah Lee', 'City Attorney', null)).toBe(true);
    expect(isRejectedAttendanceEntry('Nancy Clark', 'Recording Secretary', null)).toBe(true);

    const quote = [
      'Present: Mayor Jane Doe, Councilmember Bob Smith, Councilmember Carol White,',
      'Mark Miller (City Manager), Sarah Lee (City Attorney), Nancy Clark (Recording Secretary),',
      'Tom Jones (City Clerk), Paula Green (Finance Director), Guest Speaker, Public Comment, Smith.',
    ].join(' ');

    const result = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 3,
      readOn: TODAY,
      meetings: [
        {
          meetingDate: '2026-12-14',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-12-14.pdf',
          extraction: {
            body_name: 'Cedarville City Council',
            meeting_date: '2026-12-14',
            meeting_date_quote: 'December 14, 2026',
            attendance_quote: quote,
            members: [
              { name: 'Jane Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
              {
                name: 'Bob Smith',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: null,
              },
              {
                name: 'Carol White',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: null,
              },
              {
                name: 'Mark Miller',
                status: 'present',
                title: 'City Manager',
                role: null,
                seat: null,
              },
              {
                name: 'Sarah Lee',
                status: 'present',
                title: 'City Attorney',
                role: null,
                seat: null,
              },
              {
                name: 'Nancy Clark',
                status: 'present',
                title: 'Recording Secretary',
                role: null,
                seat: null,
              },
              { name: 'Tom Jones', status: 'present', title: 'City Clerk', role: null, seat: null },
              {
                name: 'Paula Green',
                status: 'present',
                title: 'Finance Director',
                role: null,
                seat: null,
              },
              { name: 'Guest Speaker', status: 'present', title: null, role: null, seat: null },
              { name: 'Public Comment', status: 'present', title: null, role: null, seat: null },
              { name: 'Smith', status: 'present', title: 'Councilmember', role: null, seat: null },
            ],
            staff_or_guests: [],
          },
        },
      ],
    });

    expect(result.rows.map((r) => r.holder?.full)).toEqual([
      'Bob Smith',
      'Carol White',
      'Jane Doe',
    ]);
    expect(result.counts.rejectedStaffOrHeadings).toBe(7);
    expect(result.counts.rejectedInvalidNames).toBe(1);
    expect(result.rows.every((r) => !rowCarriesContact(r) && !containsPii(r.quote))).toBe(true);
  });

  it('refuses planning boards, zoning boards, budget committees, advisory boards, and subcommittees even when minutes header differs from index', () => {
    const baseExtraction: MinutesAttendanceExtraction = {
      body_name: 'Cedarville Planning Board',
      meeting_date: '2026-12-14',
      meeting_date_quote: 'December 14, 2026',
      attendance_quote: 'Present: Chair Alice Adams, Board Member Brian Baker.',
      members: [
        { name: 'Alice Adams', status: 'present', title: 'Chair', role: 'Chair', seat: null },
        { name: 'Brian Baker', status: 'present', title: 'Board Member', role: null, seat: null },
      ],
      staff_or_guests: [],
    };

    // Refused at index level.
    const indexRefused = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'Planning Board',
      knownSeatCount: 2,
      readOn: TODAY,
      meetings: [
        {
          meetingDate: '2026-12-14',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/planning-2026-12-14.pdf',
          extraction: baseExtraction,
        },
      ],
    });
    expect(indexRefused.acceptedBy).toBe('rejected');
    expect(indexRefused.rejectionReason).toBe('non_governing_body');
    expect(indexRefused.rows).toEqual([]);

    // Refused when minutes header reveals a non-governing subcommittee/budget committee.
    for (const nonGoverningHeader of [
      'Cedarville Zoning Board of Appeals',
      'Cedarville Budget Committee',
      'Cedarville Citizens Advisory Board',
      'City Council Housing Subcommittee',
    ]) {
      const headerRefused = joinConsecutiveMeetingAttendance({
        unit: SAMPLE_UNIT,
        bodyName: 'City Council',
        knownSeatCount: 2,
        readOn: TODAY,
        meetings: [
          {
            meetingDate: '2026-12-14',
            sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-12-14.pdf',
            extraction: { ...baseExtraction, body_name: nonGoverningHeader },
          },
        ],
      });
      expect(headerRefused.acceptedBy, nonGoverningHeader).toBe('rejected');
      expect(headerRefused.rejectionReason, nonGoverningHeader).toBe('non_governing_body');
      expect(headerRefused.rows, nonGoverningHeader).toEqual([]);
    }
  });

  it('strips all contact PII from attendance quotes and guarantees rowCarriesContact and containsPii are false', () => {
    const dirtyQuote =
      'Present: Mayor Jane Doe (jane.doe@cedarville.gov, 937-555-0123, 456 Oak Ave, Cedarville, OH 45314), Councilmember Bob Smith (PO Box 99, 123-45-6789).';
    const scrubbed = scrubAttendancePii(dirtyQuote);
    expect(scrubbed.stripped).toBeGreaterThanOrEqual(5);
    expect(containsPii(scrubbed.cleaned)).toBe(false);

    const joined = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 2,
      readOn: TODAY,
      meetings: [
        {
          meetingDate: '2026-12-14',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-12-14.pdf',
          minutesText: `Cedarville City Council Minutes\n${dirtyQuote}\nAdjourned.`,
          extraction: {
            body_name: 'Cedarville City Council',
            meeting_date: '2026-12-14',
            meeting_date_quote: null,
            attendance_quote: dirtyQuote,
            members: [
              { name: 'Jane Doe', status: 'present', title: 'Mayor', role: 'Mayor', seat: null },
              {
                name: 'Bob Smith',
                status: 'present',
                title: 'Councilmember',
                role: null,
                seat: null,
              },
            ],
            staff_or_guests: [],
          },
        },
      ],
    });

    expect(joined.rows).toHaveLength(2);
    expect(joined.counts.piiStripped).toBeGreaterThanOrEqual(5);
    expect(joined.counts.droppedContact).toBe(0);
    for (const row of joined.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(containsPii(row.quote)).toBe(false);
      expect(row.quote).not.toContain('jane.doe@cedarville.gov');
      expect(row.quote).not.toContain('937-555-0123');
      expect(row.quote).not.toContain('456 Oak Ave');
      expect(row.quote).not.toContain('PO Box 99');
      expect(row.quote).not.toContain('123-45-6789');
    }
  });

  it('rejects single-meeting-only names and single-meeting bodies when minMeetings is 2 while keeping absent-then-present members', () => {
    const m1Quote =
      'In Attendance: Mayor Rory Swensen, Councilmember Lynn Wood (Excused), Councilmember Brandon Brady, Councilmember Matt Boyer. Staff: Halle Mosher, City Recorder; Don Sargent, Community Development Director.';
    const m2Quote =
      'In Attendance: Mayor Rory Swensen, Councilmember Lynn Wood, Councilmember Brandon Brady, Councilmember Matt Boyer, Councilmember Single Only. Staff: Halle Mosher, City Recorder. Public Commenter: One Off Guest.';

    const m1Extraction = extractionFromAgreedAttendance({
      bodyName: 'City Council',
      meetingDate: '2026-10-26',
      attendance: {
        present: ['Rory Swensen', 'Brandon Brady', 'Matt Boyer', 'Halle Mosher', 'Don Sargent'],
        absent: ['Lynn Wood'],
        quote: m1Quote,
      },
    });
    const m2Extraction = extractionFromAgreedAttendance({
      bodyName: 'City Council',
      meetingDate: '2026-11-09',
      attendance: {
        present: [
          'Rory Swensen',
          'Lynn Wood',
          'Brandon Brady',
          'Matt Boyer',
          'Single Only',
          'Halle Mosher',
          'One Off Guest',
        ],
        absent: [],
        quote: m2Quote,
      },
    });

    // Single meeting alone is rejected under minMeetings: 2.
    const singleOnly = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 4,
      readOn: TODAY,
      minMeetings: CONSECUTIVE_MEETINGS_COUNT,
      meetings: [
        {
          meetingDate: '2026-11-09',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-11-09.pdf',
          minutesText: `Cedarville City Council\n${m2Quote}\nAdjourned.`,
          extraction: m2Extraction,
        },
      ],
    });
    expect(singleOnly.acceptedBy).toBe('rejected');
    expect(singleOnly.rejectionReason).toBe('insufficient_meetings');
    expect(singleOnly.rows).toEqual([]);

    // Two consecutive meetings keep all 4 corroborated members (including Lynn Wood, absent m1 /
    // present m2) and reject Single Only (1 meeting), staff/recorder, and public commenters.
    const twoMeetings = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 4,
      readOn: TODAY,
      minMeetings: CONSECUTIVE_MEETINGS_COUNT,
      meetings: [
        {
          meetingDate: '2026-10-26',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-10-26.pdf',
          minutesText: `Cedarville City Council\n${m1Quote}\nAdjourned.`,
          extraction: m1Extraction,
        },
        {
          meetingDate: '2026-11-09',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-11-09.pdf',
          minutesText: `Cedarville City Council\n${m2Quote}\nAdjourned.`,
          extraction: m2Extraction,
        },
      ],
    });
    expect(twoMeetings.acceptedBy).toBe('explicit_title');
    expect(twoMeetings.counts.rejectedSingleMeeting).toBe(1);
    expect(twoMeetings.rows.map((r) => r.holder?.full)).toEqual([
      'Brandon Brady',
      'Lynn Wood',
      'Matt Boyer',
      'Rory Swensen',
    ]);

    // Round-trip through persisted output serialization preserves zero-PII DirectoryRead.
    const serialized = twoMeetings.rows
      .map(serializeMinutesAttendanceRow)
      .filter((r) => r !== null);
    expect(serialized).toHaveLength(4);
    const rebuilt = directoryReadFromAttendanceRows(serialized);
    expect(rebuilt.kind).toBe('ok');
    if (rebuilt.kind === 'ok') {
      expect(rebuilt.rows.map((r) => r.holder?.full)).toEqual([
        'Brandon Brady',
        'Lynn Wood',
        'Matt Boyer',
        'Rory Swensen',
      ]);
      expect(rebuilt.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }
  });

  it('rejects hyphenated Pro-Tem surname-only entries, bail bond boards, and strips street-address fragments cleanly', () => {
    // Hyphenated "Mayor Pro-Tem Fabbro" must never produce "Pro-Tem Fabbro" as a person name.
    const surnameOnly = joinConsecutiveMeetingAttendance({
      unit: SAMPLE_UNIT,
      bodyName: 'City Council',
      knownSeatCount: 5,
      readOn: TODAY,
      minMeetings: CONSECUTIVE_MEETINGS_COUNT,
      meetings: [
        {
          meetingDate: '2026-10-05',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-10-05.pdf',
          extraction: extractionFromAgreedAttendance({
            bodyName: 'City Council',
            meetingDate: '2026-10-05',
            attendance: {
              present: ['Mayor Damm', 'Mayor Pro-Tem Fabbro', 'Councilor Mecham'],
              absent: [],
              quote: 'Members present: Mayor Damm; Mayor Pro-Tem Fabbro; Councilor Mecham.',
            },
          }),
        },
        {
          meetingDate: '2026-11-02',
          sourceUrl: 'https://www.cedarvilleoh.gov/minutes/2026-11-02.pdf',
          extraction: extractionFromAgreedAttendance({
            bodyName: 'City Council',
            meetingDate: '2026-11-02',
            attendance: {
              present: ['Mayor Damm', 'Mayor Pro-Tem Fabbro', 'Councilor Mecham'],
              absent: [],
              quote: 'Members present: Mayor Damm; Mayor Pro-Tem Fabbro; Councilor Mecham.',
            },
          }),
        },
      ],
    });
    expect(surnameOnly.rows).toEqual([]);

    // Non-governing boards seen in live indices are strictly refused.
    expect(isGoverningMinutesBody('Randall County Bail Bond Board')).toBe(false);
    expect(isGoverningMinutesBody('Board of Assessors')).toBe(false);
    expect(isGoverningMinutesBody('Conservation Commission')).toBe(false);

    // Street address scrubbing removes full "Street"/"Avenue" without leaving "REET"/"nue" tails.
    const scrubbed = scrubAttendancePii(
      'Meeting held at 10 North Main Street, Coalville, UT 84017 and 400 NE Baker Avenue, Yamhill, OR 97128.',
    );
    expect(scrubbed.cleaned).not.toMatch(/\b(?:REET|reet|nue)\b/u);
    expect(attendanceTextHasPii(scrubbed.cleaned)).toBe(false);
  });

  it('parses live odw-meeting-pages schema (page_url + dated minutes_url), strips meeting-location PII from body names, and excludes voted governments', async () => {
    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,name,gov_type,is_active,website_url',
        '183794,OR,COUNTY OF YAMHILL,county,1,https://www.yamhillcounty.gov',
        '100001,AL,COUNTY OF AUTAUGA,county,1,https://www.autaugaco.org',
        '100999,AL,CITY OF VOTED,municipal,1,https://www.votedcity.gov',
      ].join('\n'),
    });
    const meetingsZip = makeZip({
      'odw-meetings.csv': [
        'meeting_id,government_id,body,meeting_date,minutes_url,cancelled',
        '1,183794,"Board of Commissioners - Meeting Location: 400 NE Baker Street, Gov. Services Building",2026-10-22,https://www.yamhillcounty.gov/minutes/2026-10-22.pdf,0',
        '2,183794,"Board of Commissioners - Meeting Location: 400 NE Baker Street, Gov. Services Building",2026-10-15,https://www.yamhillcounty.gov/minutes/2026-10-15.pdf,0',
        '3,100999,City Council,2026-11-01,https://www.votedcity.gov/minutes/2026-11-01.pdf,0',
      ].join('\n'),
      'odw-meeting-pages.csv': [
        'extraction_id,government_id,page_url,meeting_date,minutes_url,body,page_title',
        '10,100001,http://www.autaugaco.org/commission/minutes/,2026-10-06,http://www.autaugaco.org/docs/oct-06-2026.pdf,,Agenda for 10/06/2026',
        '11,100001,http://www.autaugaco.org/commission/minutes/,2026-09-15,http://www.autaugaco.org/docs/sep-15-2026.pdf,,Agenda for 09/15/2026',
        // Blank body with planning page title -> refused.
        '12,100001,http://www.autaugaco.org/planning/minutes/,2026-10-01,http://www.autaugaco.org/docs/planning.pdf,,Planning Commission Minutes',
      ].join('\n'),
      'odw-votes.csv': ['vote_id,government_id', 'v1,100999'].join('\n'),
    });

    const manifest = JSON.stringify({
      schema_version: '1.0',
      build_date: '2026-12-27',
      built_at: '2026-12-27T04:45:05.000Z',
      files: [
        {
          name: 'odw-directory-csv.zip',
          pack: 'directory',
          format: 'csv',
          rows: 3,
          bytes: dirZip.length,
          sha256: sha256Hex(dirZip),
          content_sha256: sha256Hex('dir-live-schema'),
        },
        {
          name: 'odw-meetings-csv.zip',
          pack: 'meetings',
          format: 'csv',
          rows: 6,
          bytes: meetingsZip.length,
          sha256: sha256Hex(meetingsZip),
          content_sha256: sha256Hex('meet-live-schema'),
        },
      ],
    });

    const h = makeStreamingHarness({
      [ODW_MANIFEST_URL]: { status: 200, body: Buffer.from(manifest, 'utf8') },
      [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: { status: 200, body: dirZip },
      [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: { status: 200, body: meetingsZip },
    });

    const res = await readOdwMinutesIndex(h.ctx, { excludeVotedGovernments: true });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    // 100999 excluded via odw-votes.csv; planning page refused; Yamhill & Autauga kept with 2 meetings each.
    expect(res.index.counts.governments).toBe(2);
    expect(res.index.counts.bodiesWithTwoMeetings).toBe(2);
    expect(res.index.counts.skippedExcluded).toBe(1);
    expect(res.index.counts.skippedNonGoverning).toBe(1);

    const yamhill = res.index.entries.find((e) => e.governmentId === '183794');
    expect(yamhill?.bodyName).toBe('Board of Commissioners');
    expect(attendanceTextHasPii(yamhill?.seed.bodyName ?? '')).toBe(false);

    const autauga = res.index.entries.find((e) => e.governmentId === '100001');
    expect(autauga?.indexUrl).toBe('https://www.autaugaco.org/commission/minutes/');
    expect(autauga?.recentMeetings.map((m) => m.meetingDate)).toEqual(['2026-10-06', '2026-09-15']);
  });

  it('strips guests and staff subsections from January organization meeting roll calls and ignores agenda links', () => {
    const orgMinutes = [
      'TOWNSHIP OF MAPLE — ANNUAL REORGANIZATION MEETING',
      'January 5, 2026',
      'Oath of Office and Roll Call:',
      'Supervisors Present: Alex Mercer, Jamie Novak, Morgan Reid',
      'Also Present: Pat Jordan (Township Solicitor), Robin Dale (Township Manager)',
      'Guests Present: Casey Quinn, Taylor Brooks',
      'Absent: None',
      'New Business: Appointment of roadmaster.',
    ].join('\n');

    const extracted = extractAttendanceBlock(orgMinutes);
    expect(extracted.ocrRejected).toBe(false);
    expect(extracted.block).toContain('Alex Mercer');
    expect(extracted.block).toContain('Jamie Novak');
    expect(extracted.block).toContain('Morgan Reid');
    expect(extracted.block).not.toContain('Pat Jordan');
    expect(extracted.block).not.toContain('Robin Dale');
    expect(extracted.block).not.toContain('Casey Quinn');
    expect(extracted.block).not.toContain('Taylor Brooks');

    const seeds = januaryOrgMinutesLinksToSeeds({
      state: 'PA',
      jurisdictionKey: 'census:999001',
      unitName: 'Maple township',
      unitKind: 'township',
      bodyName: 'Board of Supervisors',
      matches: [
        {
          url: 'https://www.mapletwp.example.gov/AgendaCenter/ViewFile/Agenda/_01052026-100',
          anchor: 'Reorganization Agenda',
          meetingDate: '2026-01-05',
          kind: 'agenda',
          isOrganizational: true,
          addressRule: 'civicplus',
          publicationLagDays: 0,
        },
        {
          url: 'https://www.mapletwp.example.gov/AgendaCenter/ViewFile/Minutes/_01052026-101',
          anchor: 'Reorganization Minutes',
          meetingDate: '2026-01-05',
          kind: 'minutes',
          isOrganizational: true,
          addressRule: 'civicplus',
          publicationLagDays: 14,
        },
      ],
    });
    expect(seeds).toHaveLength(1);
    expect(seeds[0]?.minutesUrl).toBe(
      'https://www.mapletwp.example.gov/AgendaCenter/ViewFile/Minutes/_01052026-101',
    );
  });
});
