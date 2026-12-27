import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MT_CARTER_SCHOOLS,
  MT_CARTER_SCHOOLS_URL,
  MT_MISSOULA_SCHOOLS,
  MT_MISSOULA_SCHOOLS_URL,
  SOURCE_IDS,
  normalizeMissoulaSchoolDistrict,
  parseMissoulaTrusteeLine,
  parseMtCarterSchoolsHtml,
  parseMtMissoulaSchoolDirectoryPages,
  readMtCarterSchools,
} from './mt-missoula-schools.ts';
import type { PdfItem } from './va.ts';

function makePage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    x: 72,
    y: 740 - idx * 14,
    width: 0,
    str,
  }));
}

function makeFakeFetcher(body: string, status = 200): Fetcher {
  return {
    fetch: () => Promise.reject(new Error('unused')),
    download: () => Promise.reject(new Error('unused')),
    async stream(req, consume) {
      const encoder = new TextEncoder();
      const chunks = [encoder.encode(body)];
      const bytes = Buffer.byteLength(body);
      const result = await consume(Readable.from(chunks), {
        status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        bytes,
        aborted: result === 'abort',
      };
    },
  };
}

describe('Montana Missoula County and Carter County school directories', () => {
  it('declares both source ids matching their DirectorySource keys', () => {
    expect(SOURCE_IDS).toEqual(['mt-missoula-schools', 'mt-carter-schools']);
    expect(MT_MISSOULA_SCHOOLS.key).toBe('mt-missoula-schools');
    expect(MT_CARTER_SCHOOLS.key).toBe('mt-carter-schools');
  });

  it('normalizes Missoula County school headings to canonical district names', () => {
    expect(normalizeMissoulaSchoolDistrict('DeSMET ELEMENTARY SCHOOL')).toEqual({
      name: 'DeSmet Elementary School District',
      maxSeats: 5,
    });
    expect(normalizeMissoulaSchoolDistrict('LOLO SCHOOL DISTRICT #7')).toEqual({
      name: 'Lolo Elementary School District',
      maxSeats: 5,
    });
    expect(normalizeMissoulaSchoolDistrict('MISSOULA COUNTY PUBLIC SCHOOLS')).toEqual({
      name: 'Missoula County Public Schools',
      maxSeats: 11,
    });
    expect(normalizeMissoulaSchoolDistrict('FRENCHTOWN PUBLIC SCHOOLS')).toEqual({
      name: 'Frenchtown K-12 Schools',
      maxSeats: 7,
    });
    expect(normalizeMissoulaSchoolDistrict('MISSOULA AREA EDUCATION COOPERATIVE')).toBeNull();
  });

  it('strips emails, phones, dot leaders, role suffixes, seat tags, and date notes from trustee lines', () => {
    expect(
      parseMissoulaTrusteeLine('Alex Mercer, Chair .................................... 555-0101'),
    ).toMatchObject({ holder: { full: 'Alex Mercer' }, role: 'Chair' });

    expect(
      parseMissoulaTrusteeLine('Jordan Ellis V. Chair…………………………… 406 -555-0102'),
    ).toMatchObject({ holder: { full: 'Jordan Ellis' }, role: 'Vice Chair' });

    expect(
      parseMissoulaTrusteeLine('Morgan Vance (HS), Chair ………………….. mvance@example.org'),
    ).toMatchObject({ holder: { full: 'Morgan Vance' }, role: 'Chair' });

    expect(
      parseMissoulaTrusteeLine('Casey Nolan (E), Vice ………………….. cnolan@example.org (406) 555-0103'),
    ).toMatchObject({ holder: { full: 'Casey Nolan' }, role: 'Vice Chair' });

    expect(
      parseMissoulaTrusteeLine('Taylor Brooks,9/30/2026 ........................ (406) 555-0104'),
    ).toMatchObject({ holder: { full: 'Taylor Brooks' }, role: null });

    expect(parseMissoulaTrusteeLine('Vacant Seat ........................ 555-0199')).toBeNull();
  });

  it('parses multi-district Missoula PDF pages, skips cooperative pages, and strips all PII', () => {
    const pages: PdfItem[][] = [
      makePage(['2026-2027', 'Missoula County', 'School Directory', '1']),
      makePage([
        'MISSOULA AREA EDUCATION COOPERATIVE',
        'MANAGEMENT COUNCIL',
        'Robin Lee, Chair ....................... 406-555-0100',
      ]),
      makePage([
        'DeSMET ELEMENTARY SCHOOL',
        'http://www.desmetschool.org',
        'District #20',
        '100 Example Lane',
        'Missoula, MT 59808',
        '555-0110',
        'BOARD OF TRUSTEES',
        'Dana Shaw, Chair ...................................... 406-555-0111',
        'Evan Cole V. Chair .................................... 406-555-0112',
        'Riley Hart ............................................ 406-555-0113',
        'Quinn Meyer ........................................... 406-555-0114',
        'Avery Dunn ............................................ 406-555-0115',
        'CLERK',
        'Sam Clerkson .......................................... 406-555-0116',
        'sclerk@example.org',
      ]),
      makePage([
        'SUNSET ELEMENTARY SCHOOL',
        'District #30',
        '200 Ridge Road',
        'BOARD OF TRUSTEES',
        'Laura Parker-Stone, Chair ............................. 555-0121',
        'Drew Abbott ........................................... 555-0122',
        'Claire Ortiz .......................................... 555-0123',
        'CLERK',
        'Pat Clerk ............................................. 555-0124',
      ]),
      makePage([
        'MISSOULA COUNTY PUBLIC SCHOOLS',
        'www.mcpsmt.org',
        'BOARD OF TRUSTEES',
        'Alice Reed (HS), Chair ................... areed@example.org',
        'Ben Frost (E), Vice ...................... bfrost@example.org',
        'Cara Lane (HS) ........................... clane@example.org',
        'Devon Cruz ............................... dcruz@example.org',
        'Elena Moss ............................... emoss@example.org',
        'Frank Hale ............................... fhale@example.org',
        'Grace Bell (HS) .......................... gbell@example.org',
        'Henry Ward (HS) .......................... hward@example.org',
        'Iris Long ................................ ilong@example.org',
        'Jack Park ................................ jpark@example.org',
        'Kate Ross ................................ kross@example.org',
        'ADMINISTRATION',
        'Owen Super Superintendent ................ osuper@example.org',
      ]),
    ];

    const res = parseMtMissoulaSchoolDirectoryPages(pages, {
      sourceUrl: MT_MISSOULA_SCHOOLS_URL,
      readOn: '2026-12-26',
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    // 5 (DeSmet) + 3 (Sunset) + 11 (Missoula County Public Schools) = 19 trustees; clerks/staff excluded.
    expect(res.rows).toHaveLength(19);
    expect(res.counts.droppedContact).toBe(0);

    const desmet = res.rows.filter((r) => r.unit.name === 'DeSmet Elementary School District');
    expect(desmet).toHaveLength(5);
    expect(desmet[0]?.unitSite).toBe('https://www.desmetschool.org/');
    expect(desmet[0]?.asOf).toBe('2026-09-01');
    expect(desmet[0]?.unit.county).toBe('Missoula County');

    const mcps = res.rows.filter((r) => r.unit.name === 'Missoula County Public Schools');
    expect(mcps).toHaveLength(11);
    expect(mcps.find((r) => r.holder?.full === 'Alice Reed')?.role).toBe('Chair');
    expect(mcps.find((r) => r.holder?.full === 'Ben Frost')?.role).toBe('Vice Chair');

    // Verify no email, phone, or clerk leaked into any row or quote.
    for (const row of res.rows) {
      expect(row.quote).not.toMatch(/@|555-|406|Clerkson|Super/i);
      expect(row.holder?.full).not.toMatch(/Clerkson|Super/i);
    }
  });

  it('rejects an expired school-year directory after May 15 of the closing year', () => {
    const pages: PdfItem[][] = [
      makePage(['2025-2026', 'Missoula County', 'School Directory']),
      makePage([
        'SUNSET ELEMENTARY SCHOOL',
        'BOARD OF TRUSTEES',
        'Laura Parker, Chair ........................... 555-0121',
        'Drew Abbott ................................... 555-0122',
        'Claire Ortiz .................................. 555-0123',
      ]),
    ];

    const res = parseMtMissoulaSchoolDirectoryPages(pages, {
      sourceUrl: MT_MISSOULA_SCHOOLS_URL,
      readOn: '2026-12-26',
    });
    expect(res.kind).toBe('format');
  });

  it('holds any Missoula district whose extracted trustee count exceeds its board cap', () => {
    const pages: PdfItem[][] = [
      makePage(['2026-2027', 'Missoula County', 'School Directory']),
      makePage([
        'SUNSET ELEMENTARY SCHOOL',
        'BOARD OF TRUSTEES',
        'Alpha One',
        'Beta Two',
        'Gamma Three',
        'Delta Four',
      ]),
      makePage([
        'WOODMAN ELEMENTARY SCHOOL',
        'BOARD OF TRUSTEES',
        'Nora Grant, Chair',
        'Liam Doyle',
        'Mina Park',
      ]),
    ];

    const res = parseMtMissoulaSchoolDirectoryPages(pages, {
      sourceUrl: MT_MISSOULA_SCHOOLS_URL,
      readOn: '2026-12-26',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => r.unit.name)).toEqual([
      'Woodman Elementary School District',
      'Woodman Elementary School District',
      'Woodman Elementary School District',
    ]);
    expect(res.unreadLines.some((l) => l.includes('held oversized board'))).toBe(true);
  });

  it('parses Carter County Hawks Home trustees while excluding teachers, clerks, and contact info', () => {
    const html = `
      <html><body>
        <div class="rz-row-block">
          <div class="rz-column-block">
            <h2 class="rz-section-header-title">District #1 - Hawks Home</h2>
            <div class="rz-rte-element">
              <ul>
                <li>Hawks Home School - Alice Teacher, teacher</li>
                <li>Hammond School - Bob Instructor, teacher</li>
                <li>Board of Trustees:
                  <ul>
                    <li>Morgan Fields (406) 555-0181</li>
                    <li>Jamie Cooper jcooper@example.org</li>
                    <li>Robin West</li>
                    <li>Casey Clerk - Clerk</li>
                  </ul>
                </li>
              </ul>
            </div>
          </div>
        </div>
        <div class="rz-row-block">
          <div class="rz-column-block">
            <h2 class="rz-section-header-title">District #2 - Alzada</h2>
            <div class="rz-rte-element">
              <ul><li>Alzada School - Pat Educator, teacher</li></ul>
            </div>
          </div>
        </div>
      </body></html>
    `;

    const res = parseMtCarterSchoolsHtml(html, {
      sourceUrl: MT_CARTER_SCHOOLS_URL,
      readOn: '2026-12-26',
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.rows).toHaveLength(3);
    expect(res.rows.map((r) => r.holder?.full)).toEqual([
      'Jamie Cooper',
      'Morgan Fields',
      'Robin West',
    ]);
    for (const row of res.rows) {
      expect(row.unit).toEqual({
        state: 'MT',
        name: 'Hawks Home Elementary School District',
        kind: 'school_district',
        county: 'Carter County',
      });
      expect(row.officeTitle).toBe('School Trustee');
      expect(row.quote).not.toMatch(/@|555-|Clerk|Teacher/i);
    }
  });

  it('streams Carter County HTML through readMtCarterSchools in memory', async () => {
    const html = `
      <div class="rz-row-block">
        <h2>District #1 - Hawks Home</h2>
        <ul>
          <li>Board of Trustees:
            <ul>
              <li>Morgan Fields</li>
              <li>Jamie Cooper</li>
              <li>Robin West</li>
              <li>Casey Clerk - Clerk</li>
            </ul>
          </li>
        </ul>
      </div>
    `;
    const ctx = createRunContext({
      env: {
        DATA_BUCKET: 'test',
        DATA_ENDPOINT: 'http://localhost:8333',
        DATA_REGION: 'us-east-1',
        DATA_ACCESS_KEY_ID: 'k',
        DATA_SECRET_ACCESS_KEY: 's',
        S3_FORCE_PATH_STYLE: true,
        LOG_LEVEL: 'error',
        PIPELINE_RUN_ID: 'test-run',
        FEC_API_KEY: null,
        PIPELINE_SCRATCH_URL: null,
        ANTHROPIC_API_KEY: null,
        AI_BUDGET_USD: null,
        AI_LABELS_BUDGET_USD: null,
        isCi: false,
      },
      now: new Date('2026-12-26T12:00:00Z'),
      bucket: createMemoryBucket(),
      fetcher: makeFakeFetcher(html),
      log: captureLogger().log,
    });

    const read = await readMtCarterSchools(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.directory).toBe('mt-carter-schools');
    expect(read.rows).toHaveLength(3);
  });
});
