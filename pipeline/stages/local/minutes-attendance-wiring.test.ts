// End-to-end caller wiring tests for Open Data Works minutes-index seeding, two-meeting
// quote-verified attendance extraction in `s13-records-minutes`, and fallback-only roster intake
// into `s09-local`.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { crc32 } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import type { BJurisdiction, BOfficeholder, BPerson } from '@citizenrun/shared/kinds';
import { s09Context, scriptFetcher } from '../../__fixtures__/s09/zz-s09.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { runStage } from '../../lib/runner.ts';
import { localFiles } from '../../records/__fixtures__/local/zz-local.ts';
import {
  answer,
  documentHtml,
  minutesText,
  writeFindings,
} from '../../records/__fixtures__/minutes/zz-minutes.ts';
import { readMinutesBodies } from '../../records/minutes-index.ts';
import {
  readMinutesAttendanceDirectory,
  readMinutesOutput,
  runRecordsMinutes,
  seedMinutesBodiesFromOdw,
} from '../../records/minutes.ts';
import {
  MINUTES_ATTENDANCE_SOURCE_ID,
  ODW_MANIFEST_URL,
  ODW_PACK_BASE_URL,
} from '../../sources/minutes-attendance.ts';
import { OPEN_DATA_WORKS_OFFICIALS } from '../../sources/state-local-rosters/open-data-works.ts';
import { rowCarriesContact } from '../../sources/state-local-rosters/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  LOCAL_ROSTERS,
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../s09-local.ts';
import type { BodyOffice, RosterHolding } from '../s09-local.ts';

const NOW = '2026-12-27T12:00:00.000Z';
const TODAY = '2026-12-27';
const HTML = 'text/html; charset=utf-8';
const SITE = 'https://www.cedarvilleoh.example';
const INDEX_URL = `${SITE}/council/minutes`;
const M1_URL = `${SITE}/minutes/2026-11-09.html`;
const M2_URL = `${SITE}/minutes/2026-12-14.html`;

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
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(dataBuf.length, 18);
    localHeader.writeUInt32LE(dataBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localParts.push(localHeader, nameBuf, dataBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(dataBuf.length, 20);
    centralHeader.writeUInt32LE(dataBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt32LE(offset, 42);
    centralParts.push(centralHeader, nameBuf);

    offset += localHeader.length + nameBuf.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, centralDir, eocd]);
}

function sha256Hex(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function makePrimaryHolding(
  officeKey: string,
  name: string,
  first: string,
  last: string,
  checkedAt: string,
  sourceUrl: string,
  seatLabel: string | null = null,
): RosterHolding {
  return {
    officeKey,
    seatLabel,
    name,
    first,
    middle: null,
    last,
    suffix: null,
    website: null,
    since: null,
    sinceProof: null,
    termEnd: null,
    termEndProof: null,
    kind: 'body_page',
    proof: {
      source_url: sourceUrl,
      checked_at: checkedAt,
      confidence: 'high',
      quote: `Official roster: ${name}`,
    },
  };
}

describe('minutes-attendance caller wiring end-to-end', () => {
  it('seeds minutes-bodies from ODW, extracts two-meeting verified attendance in s13-records-minutes, and reads it in LOCAL_ROSTERS.directories', async () => {
    const bucket = createMemoryBucket();
    const dirZip = makeZip({
      'odw-governments.csv': [
        'government_id,state,name,gov_type,is_active,website_url',
        `360001,ZZ,CITY OF CEDARVILLE,municipal,1,${SITE}`,
      ].join('\n'),
    });
    const meetingsZip = makeZip({
      'odw-meetings.csv': [
        'meeting_id,government_id,body,meeting_date,minutes_url,cancelled',
        `1,360001,City Council,2026-12-14,${M2_URL},0`,
        `2,360001,City Council,2026-11-09,${M1_URL},0`,
        // Planning Commission must be refused and never seeded.
        `3,360001,Planning Commission,2026-12-10,${SITE}/minutes/planning.html,0`,
      ].join('\n'),
      'odw-meeting-pages.csv': [
        'extraction_id,government_id,page_url,meeting_date,minutes_url,body,page_title',
        `10,360001,${INDEX_URL},2026-12-14,${M2_URL},City Council,City Council Minutes`,
        `11,360001,${INDEX_URL},2026-11-09,${M1_URL},City Council,City Council Minutes`,
      ].join('\n'),
    });
    const manifest = Buffer.from(
      JSON.stringify({
        schema_version: '1.0',
        build_date: TODAY,
        built_at: NOW,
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
            rows: 3,
            bytes: meetingsZip.length,
            sha256: sha256Hex(meetingsZip),
            content_sha256: sha256Hex('meet-v1'),
          },
        ],
      }),
      'utf8',
    );

    const m1AttendanceQuote =
      'Roll Call: Present: Councilmember Alice Adams, Councilmember Brian Baker, Councilmember Carol Clark. Absent: Councilmember David Day. Staff Present: Mark Miller, City Clerk.';
    const m2AttendanceQuote =
      'Roll Call: Present: Councilmember Alice Adams, Councilmember Brian Baker, Councilmember David Day, Councilmember One Off Guest. Absent: Councilmember Carol Clark. Staff Present: Mark Miller, City Clerk. Public Comment: Resident Pat Speaker.';

    const m1BodyText = minutesText([m1AttendanceQuote, 'Meeting adjourned.']);
    const m2BodyText = minutesText([m2AttendanceQuote, 'Meeting adjourned.']);

    const indexPageHtml = `<!doctype html><html><head><title>City Council Minutes</title></head><body>
      <a href="${M2_URL}">City Council Minutes December 14, 2026</a>
      <a href="${M1_URL}">City Council Minutes November 9, 2026</a>
    </body></html>`;

    const baseFetcher = scriptFetcher(bucket, (req) => {
      if (req.url === INDEX_URL) return { body: indexPageHtml, contentType: HTML };
      if (req.url === M1_URL) return { body: documentHtml(m1BodyText), contentType: HTML };
      if (req.url === M2_URL) return { body: documentHtml(m2BodyText), contentType: HTML };
      return undefined;
    });
    const streamReplies: Readonly<Record<string, Buffer>> = {
      [ODW_MANIFEST_URL]: manifest,
      [`${ODW_PACK_BASE_URL}odw-directory-csv.zip`]: dirZip,
      [`${ODW_PACK_BASE_URL}odw-meetings-csv.zip`]: meetingsZip,
    };
    const fetcher: Fetcher = {
      ...baseFetcher,
      async stream(req, consume) {
        const body = streamReplies[req.url];
        if (body === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
        await consume(Readable.from([body]), {
          status: 200,
          contentType: 'application/octet-stream',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.length,
        });
        return {
          kind: 'streamed',
          bytes: body.length,
          finalUrl: req.url,
          status: 200,
          aborted: false,
        };
      },
    };

    const ctx = s09Context(bucket, fetcher, { now: NOW });

    // Seed stage-1 jurisdiction row so `runRecordsMinutes` resolves Cedarville's unit metadata.
    await runStage(
      {
        id: 's01-base',
        milestone: 2,
        blockingChecks: [],
        states: () => Promise.resolve(['ZZ']),
        async run(_ctx, _state, opts) {
          const file = await opts.out.writeRows('jurisdictions', [
            {
              source_key: 'census:360001',
              kind: 'city',
              name: 'Cedarville',
              state: 'ZZ',
              population: 8500,
              website: SITE,
            },
          ]);
          return { files: [file], checks: [], datasets: {} };
        },
      },
      ctx,
      ['ZZ'],
      { dryRun: false },
    );

    // 1. Seed `minutes-bodies/ZZ.json` from Open Data Works via the wired caller.
    const seeded = await seedMinutesBodiesFromOdw(ctx, { states: ['ZZ'] });
    expect(seeded.status).toBe('seeded');
    expect(seeded.statesSeeded).toBe(1);
    expect(seeded.added).toBe(1);
    expect(seeded.bodiesWithTwoMeetings).toBe(1);

    const bodiesFile = await readMinutesBodies(bucket, 'ZZ');
    expect(bodiesFile?.bodies).toHaveLength(1);
    const body = bodiesFile?.bodies[0];
    expect(body?.jurisdiction_key).toBe('census:360001');
    expect(body?.minutes_url).toBe(INDEX_URL);
    if (body === undefined) throw new Error('expected seeded minutes body');

    // 2. First `runRecordsMinutes` pass fetches both minutes documents and stores their text.
    const files = localFiles();
    const run1 = await runRecordsMinutes(ctx, { states: ['ZZ'], files });
    expect(run1.checks[0]?.passed).toBe(true);

    // Collect stored text hashes from the minutes index so we can write two-pass findings.
    const out1 = await readMinutesOutput(ctx, 'ZZ');
    expect(out1?.attendanceRows).toEqual([]);

    // Read actual cached text hashes directly from the written minutes index.
    const indexKey = 'pipeline-state/records/minutes-index/ZZ.ndjson.gz';
    expect(await bucket.getBytes(indexKey)).not.toBeNull();
    const { readMinutesIndex } = await import('../../records/minutes-index.ts');
    const idx = await readMinutesIndex(bucket, 'ZZ');
    const docs = idx.get(body.key)?.documents ?? [];
    expect(docs).toHaveLength(2);
    const doc1 = docs.find((d) => d.url === M1_URL);
    const doc2 = docs.find((d) => d.url === M2_URL);
    const sha1 = doc1?.text_sha256[0];
    const sha2 = doc2?.text_sha256[0];
    if (sha1 === undefined || sha2 === undefined) throw new Error('expected text hashes');

    // Write agreed two-pass findings that include:
    // - 4 corroborated councilmembers (Carol Clark absent in m2, David Day absent in m1 -> both seen in 2 meetings!)
    // - 1 single-meeting-only guest ("One Off Guest") -> MUST be rejected
    // - 1 ungrounded hallucinated name ("Hallucinated Phantom") -> MUST be rejected
    // - 1 staff clerk ("Mark Miller") and 1 public commenter ("Pat Speaker") -> MUST be rejected
    const pass1 = answer([], {
      meeting_date: '2026-11-09',
      meeting_date_quote: null,
      attendance: {
        present: [
          'Alice Adams',
          'Brian Baker',
          'Carol Clark',
          'Mark Miller',
          'Hallucinated Phantom',
        ],
        absent: ['David Day'],
        quote: m1AttendanceQuote,
      },
    });
    const pass2 = answer([], {
      meeting_date: '2026-12-14',
      meeting_date_quote: null,
      attendance: {
        present: [
          'Alice Adams',
          'Brian Baker',
          'David Day',
          'One Off Guest',
          'Mark Miller',
          'Pat Speaker',
          'Hallucinated Phantom',
        ],
        absent: ['Carol Clark'],
        quote: m2AttendanceQuote,
      },
    });
    await writeFindings(bucket, sha1, body.key, pass1, pass1);
    await writeFindings(bucket, sha2, body.key, pass2, pass2);

    // 3. Second `runRecordsMinutes` pass assembles two-meeting quote-verified attendance rows!
    const run2 = await runRecordsMinutes(ctx, { states: ['ZZ'], files });
    expect(run2.checks[0]?.passed).toBe(true);

    const out2 = await readMinutesOutput(ctx, 'ZZ');
    expect(out2?.attendanceRows.map((r) => r.holder_name)).toEqual([
      'Alice Adams',
      'Brian Baker',
      'Carol Clark',
      'David Day',
    ]);

    // 4. `readMinutesAttendanceDirectory` and `LOCAL_ROSTERS.directories` both expose the rows!
    const dirRead = await readMinutesAttendanceDirectory(ctx, 'ZZ');
    expect(dirRead?.kind).toBe('ok');
    if (dirRead?.kind !== 'ok') throw new Error('expected ok DirectoryRead');
    expect(dirRead.directory).toBe(MINUTES_ATTENDANCE_SOURCE_ID);
    expect(dirRead.rows.map((r) => r.holder?.full)).toEqual([
      'Alice Adams',
      'Brian Baker',
      'Carol Clark',
      'David Day',
    ]);
    expect(dirRead.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Invoke the wired `LOCAL_ROSTERS.directories` caller (skipping ODW officials so only minutes
    // attendance is read from bucket state with zero extra HTTP calls).
    const rosterReads = await LOCAL_ROSTERS.directories(
      ctx,
      'ZZ',
      new Set([OPEN_DATA_WORKS_OFFICIALS.key]),
    );
    const minutesRead = rosterReads.find((r) => r.directory === MINUTES_ATTENDANCE_SOURCE_ID);
    expect(minutesRead?.kind).toBe('ok');
    if (minutesRead?.kind === 'ok') {
      expect(minutesRead.rows.map((r) => r.holder?.full)).toEqual([
        'Alice Adams',
        'Brian Baker',
        'Carol Clark',
        'David Day',
      ]);
    }
  });
});

describe('minutes-attendance fallback-only precedence in mergeRosterHolders', () => {
  const unit: BJurisdiction = {
    source_key: 'census:360001',
    slug: 'cedarville-oh',
    name: 'Cedarville',
    kind: 'city',
    state: 'OH',
    population: 8500,
    website: SITE,
    origin: { created_by: 'bundle', key: 'census:360001', datasets: ['census'] },
  };
  const COUNCIL_OFFICE_SLUG = 'oh-cedarville-city-council';
  const councilOffice: BodyOffice = {
    slug: COUNCIL_OFFICE_SLUG,
    jurisdictionKey: 'census:360001',
    officeTypeId: 'city-council',
    title: 'Cedarville City Council Member',
    seats: 4,
    label: null,
  };

  function placeAttendanceHoldings(names: readonly string[], readOn: string): RosterHolding[] {
    const rows = names
      .map((full) =>
        directoryHolderOf({
          directory: MINUTES_ATTENDANCE_SOURCE_ID,
          unit: { state: 'OH', name: 'Cedarville', kind: 'city', county: null },
          officeTitle: 'Councilmember',
          bodyName: 'City Council',
          seat: null,
          holder: {
            full,
            first: full.split(' ')[0] ?? null,
            middle: null,
            last: full.split(' ').at(-1) ?? null,
            suffix: null,
            nickname: null,
          },
          role: null,
          party: null,
          termStart: null,
          termEnd: null,
          termYears: null,
          staggered: null,
          selection: 'elected',
          electionMonth: null,
          electionYears: [],
          seatsByYear: null,
          electionMethod: null,
          electedFrom: null,
          formOfGovernment: null,
          bodySize: null,
          meetingSchedule: null,
          unitSite: SITE,
          bodyPage: null,
          officePage: null,
          sourceUrl: M2_URL,
          quote: `Roll Call Present: ${names.join(', ')}.`,
          readOn,
          asOf: readOn,
        }),
      )
      .filter((r) => r !== null);

    return placeDirectoryRows({
      rows,
      units: [unit],
      offices: [councilOffice],
      checkedAt: `${readOn}T12:00:00.000Z`,
      today: readOn,
    }).holdings;
  }

  it('fills empty seats when no primary roster exists', () => {
    const holdings = placeAttendanceHoldings(
      ['Alice Adams', 'Brian Baker', 'Carol Clark', 'David Day'],
      TODAY,
    );
    expect(holdings).toHaveLength(4);

    const merged = mergeRosterHolders({
      people: [] as BPerson[],
      officeholders: [] as BOfficeholder[],
      derived: [],
      holdings,
      seats: new Map([[councilOffice.slug, 4]]),
    });
    expect(merged.officeholders).toHaveLength(4);
    expect(merged.people.map((p) => p.name).sort()).toEqual([
      'Alice Adams',
      'Brian Baker',
      'Carol Clark',
      'David Day',
    ]);
  });

  it('NEVER displaces primary official roster holders or triggers a two-list wipe even with a newer read date', () => {
    const primaryHoldings: RosterHolding[] = [
      makePrimaryHolding(
        councilOffice.slug,
        'Primary One',
        'Primary',
        'One',
        '2026-10-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
      makePrimaryHolding(
        councilOffice.slug,
        'Primary Two',
        'Primary',
        'Two',
        '2026-10-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
      makePrimaryHolding(
        councilOffice.slug,
        'Primary Three',
        'Primary',
        'Three',
        '2026-10-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
      makePrimaryHolding(
        councilOffice.slug,
        'Primary Four',
        'Primary',
        'Four',
        '2026-10-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
    ];
    // Minutes attendance has a NEWER read date (2026-12-27 vs 2026-10-01) and completely different names.
    const minutesHoldings = placeAttendanceHoldings(
      ['Minutes Alpha', 'Minutes Bravo', 'Minutes Charlie', 'Minutes Delta'],
      TODAY,
    );

    const merged = mergeRosterHolders({
      people: [] as BPerson[],
      officeholders: [] as BOfficeholder[],
      derived: [],
      holdings: [...minutesHoldings, ...primaryHoldings],
      seats: new Map([[councilOffice.slug, 4]]),
    });

    // All 4 primary official holders stay intact; 0 minutes-attendance names displace them!
    expect(merged.officeholders).toHaveLength(4);
    expect(merged.people.map((p) => p.name).sort()).toEqual([
      'Primary Four',
      'Primary One',
      'Primary Three',
      'Primary Two',
    ]);
    expect(merged.counts['roster_fallback_superseded']).toBe(4);
  });

  it('NEVER overwrites an explicitly vacant seat and yields on conflicting overflow', () => {
    const primaryHoldings: RosterHolding[] = [
      makePrimaryHolding(
        councilOffice.slug,
        'Primary One',
        'Primary',
        'One',
        '2026-11-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
      makePrimaryHolding(
        councilOffice.slug,
        'Primary Two',
        'Primary',
        'Two',
        '2026-11-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
      makePrimaryHolding(
        councilOffice.slug,
        'Primary Three',
        'Primary',
        'Three',
        '2026-11-01T12:00:00.000Z',
        `${SITE}/official-council`,
      ),
    ];
    // 4th seat is explicitly vacant -> maxNamedSeats = 3; minutes-attendance must not fill it.
    const minutesHoldings = placeAttendanceHoldings(
      ['Primary One', 'Primary Two', 'Primary Three', 'Should Not Fill Vacancy'],
      TODAY,
    );

    const mergedWithVacancy = mergeRosterHolders({
      people: [] as BPerson[],
      officeholders: [] as BOfficeholder[],
      derived: [],
      vacancies: [
        {
          source_key: `${COUNCIL_OFFICE_SLUG}|vacant|1`,
          office_key: COUNCIL_OFFICE_SLUG,
          seat_label: null,
          vacant_since: '2026-11-15',
          reason: 'resigned',
          source_url: `${SITE}/official-council`,
          checked_at: NOW,
        },
      ],
      holdings: [...primaryHoldings, ...minutesHoldings],
      seats: new Map([[councilOffice.slug, 4]]),
    });
    expect(mergedWithVacancy.officeholders).toHaveLength(3);
    expect(mergedWithVacancy.people.map((p) => p.name).sort()).toEqual([
      'Primary One',
      'Primary Three',
      'Primary Two',
    ]);
    expect(mergedWithVacancy.counts['roster_confirmed']).toBe(3);
    expect(mergedWithVacancy.counts['roster_fallback_superseded']).toBe(1);

    // Without vacancy (1 empty seat), if minutes-attendance presents 2 conflicting non-matching
    // names for 1 open seat, it yields cleanly instead of arbitrarily picking one!
    const conflictingMinutes = placeAttendanceHoldings(
      ['Primary One', 'Primary Two', 'Conflict Alpha', 'Conflict Bravo'],
      TODAY,
    );
    const mergedConflict = mergeRosterHolders({
      people: [] as BPerson[],
      officeholders: [] as BOfficeholder[],
      derived: [],
      holdings: [...primaryHoldings, ...conflictingMinutes],
      seats: new Map([[councilOffice.slug, 4]]),
    });
    expect(mergedConflict.officeholders).toHaveLength(3);
    expect(mergedConflict.people.map((p) => p.name).sort()).toEqual([
      'Primary One',
      'Primary Three',
      'Primary Two',
    ]);
  });
});
