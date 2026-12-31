import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  UT_PMN_DISTRICT_ENTITIES_URL,
  UT_PMN_ELECTED_DISTRICT_TARGETS,
  UT_PMN_MINUTES,
  UT_PMN_MUNICIPAL_ENTITIES_URL,
  UT_PMN_OPEN_TOWN_TARGETS,
  extractMinutesMeetingDate,
  parseUtahPmnEntityList,
  parseUtahPmnMinutesLinks,
  parseUtahPmnMinutesRollCall,
  readUtPmnMinutes,
  utPmnPublicBodiesUrl,
  utPmnPublicBodyPageUrl,
} from './ut-pmn-minutes.ts';
import type { UtPmnTargetBody } from './ut-pmn-minutes.ts';

const SAMPLE_TOWN_TARGET: UtPmnTargetBody = {
  unitKey: 'census:176507',
  name: 'Henefer',
  kind: 'town',
  county: 'Summit',
  expectedCouncilSeats: 4,
  hasMayor: true,
  elected: true,
};

const SAMPLE_DISTRICT_TARGET: UtPmnTargetBody = {
  unitKey: 'census:187819',
  name: 'Johnson Water Improvement District',
  kind: 'special_district',
  county: 'Uintah',
  expectedCouncilSeats: 5,
  hasMayor: false,
  elected: true,
};

describe('ut-pmn-minutes', () => {
  it('registers all 39 open Utah towns and elected special district targets', () => {
    expect(UT_PMN_OPEN_TOWN_TARGETS).toHaveLength(39);
    expect(UT_PMN_ELECTED_DISTRICT_TARGETS.length).toBeGreaterThanOrEqual(10);
    expect(UT_PMN_MINUTES.key).toBe('ut-pmn-minutes');
    expect(UT_PMN_MINUTES.hosts).toEqual(['www.utah.gov']);
  });

  it('parses PMN entity lists and strictly selects (Meeting Minutes) links without crossing anchor tags', () => {
    const entitiesHtml = `
      <ul>
        <li><a href="#" id="101">Henefer</a></li>
        <li><a href="#" id="102">Lewiston</a></li>
        <li><a href="#" id="bad">Ignored</a></li>
      </ul>
    `;
    expect(parseUtahPmnEntityList(entitiesHtml)).toEqual([
      { id: 101, name: 'Henefer' },
      { id: 102, name: 'Lewiston' },
    ]);

    const bodyHtml = `
      <div>
        <a href="/pmn/files/1001.pdf">November 2026 Agenda</a> (Meeting Agenda)
        <a href="/pmn/files/1002.pdf">November 3, 2026 Council Minutes</a> <span>(Meeting Minutes)</span>
        <a href="/pmn/files/1003.pdf">Public Hearing Notice</a> (Notice)
        <a href="/pmn/files/1004.pdf">October 6, 2026 Council Minutes</a> (Meeting Minutes)
      </div>
    `;
    expect(parseUtahPmnMinutesLinks(bodyHtml)).toEqual([
      { url: 'https://www.utah.gov/pmn/files/1002.pdf', label: 'November 3, 2026 Council Minutes' },
      { url: 'https://www.utah.gov/pmn/files/1004.pdf', label: 'October 6, 2026 Council Minutes' },
    ]);
  });

  it('extracts full-name mayor and council roll call with meeting date while excluding staff, guests, and contact PII', () => {
    const minutes = `
      HENEFER TOWN COUNCIL MEETING MINUTES
      November 3, 2026
      Location: 123 Main St, Henefer, UT 84033

      ROLL CALL / ATTENDANCE
      Mayor: Avery Sample
      Council Members Present: Jordan Sample, Morgan Sample, Taylor Sample
      Excused: Casey Sample
      Staff Present: Town Clerk Riley Clerk (555-0142, clerk@example.invalid), Town Attorney Pat Counsel
      Public Present: Chris Visitor, Dana Resident

      1. Call to Order
      Mayor Avery Sample called the meeting to order at 7:00 p.m.
    `;

    expect(extractMinutesMeetingDate(minutes)).toBe('2026-11-03');
    const parsed = parseUtahPmnMinutesRollCall(minutes, {
      target: SAMPLE_TOWN_TARGET,
      sourceUrl: 'https://www.utah.gov/pmn/files/1002.pdf',
      readOn: '2026-12-29',
    });
    expect(parsed.status).toBe('ok');
    if (parsed.status !== 'ok') return;
    expect(parsed.meetingDate).toBe('2026-11-03');
    expect(parsed.rows.map((r) => [r.officeTitle, r.holder?.full, r.asOf])).toEqual([
      ['Mayor', 'Avery Sample', '2026-11-03'],
      ['Council Member', 'Jordan Sample', '2026-11-03'],
      ['Council Member', 'Morgan Sample', '2026-11-03'],
      ['Council Member', 'Taylor Sample', '2026-11-03'],
      ['Council Member', 'Casey Sample', '2026-11-03'],
    ]);
    // Staff, attorney, guests, and contact info must never appear
    const joined = JSON.stringify(parsed.rows);
    expect(joined).not.toContain('Riley Clerk');
    expect(joined).not.toContain('Pat Counsel');
    expect(joined).not.toContain('Chris Visitor');
    expect(joined).not.toContain('555-0142');
    expect(joined).not.toContain('clerk@example.invalid');
    expect(joined).not.toContain('123 Main St');
  });

  it('holds surname-only (Lewiston) and first-name-only (Elmo) roll calls, appointed districts, and over-sized roll calls', () => {
    const lewistonSurnameOnly = `
      LEWISTON CITY COUNCIL MINUTES
      November 17, 2026
      Roll Call:
      Mayor: Sample
      Councilmembers: Councilmember Jensen, Councilmember Miller, Councilmember Carter, Councilmember Brooks
      City Recorder: Dana Recorder
    `;
    const lewistonRes = parseUtahPmnMinutesRollCall(lewistonSurnameOnly, {
      target: {
        unitKey: 'census:176456',
        name: 'Lewiston',
        kind: 'city',
        county: 'Cache',
        expectedCouncilSeats: 5,
        hasMayor: true,
        elected: true,
      },
      sourceUrl: 'https://www.utah.gov/pmn/files/2001.pdf',
      readOn: '2026-12-29',
    });
    expect(lewistonRes).toMatchObject({
      status: 'held',
      reason: 'surname_only_roll_call',
      rows: [],
    });

    const elmoFirstNameOnly = `
      ELMO TOWN COUNCIL MINUTES
      November 12, 2026
      Present:
      Council Members: Alex, Jordan, Morgan, Casey
      Clerk: Sam Clerk
    `;
    const elmoRes = parseUtahPmnMinutesRollCall(elmoFirstNameOnly, {
      target: {
        unitKey: 'census:176475',
        name: 'Elmo',
        kind: 'town',
        county: 'Emery',
        expectedCouncilSeats: 4,
        hasMayor: true,
        elected: true,
      },
      sourceUrl: 'https://www.utah.gov/pmn/files/2002.pdf',
      readOn: '2026-12-29',
    });
    expect(elmoRes).toMatchObject({
      status: 'held',
      reason: 'first_name_only_roll_call',
      rows: [],
    });

    // Appointed district must never emit holders
    const appointedRes = parseUtahPmnMinutesRollCall(
      `BOARD MINUTES\nNovember 10, 2026\nRoll Call:\nBoard of Trustees: Avery Sample, Jordan Sample`,
      {
        target: { ...SAMPLE_DISTRICT_TARGET, elected: false },
        sourceUrl: 'https://www.utah.gov/pmn/files/2003.pdf',
        readOn: '2026-12-29',
      },
    );
    expect(appointedRes).toMatchObject({
      status: 'held',
      reason: 'appointed_district_excluded',
      rows: [],
    });

    // Over-size roll call (6 council members on a 4-seat town) must be held
    const overSize = `
      HENEFER TOWN COUNCIL MINUTES
      November 3, 2026
      Roll Call:
      Mayor: Avery Sample
      Council Members: Jordan Sample, Morgan Sample, Taylor Sample, Casey Sample, Riley Sample, Jamie Sample
    `;
    const overSizeRes = parseUtahPmnMinutesRollCall(overSize, {
      target: SAMPLE_TOWN_TARGET,
      sourceUrl: 'https://www.utah.gov/pmn/files/2004.pdf',
      readOn: '2026-12-29',
    });
    expect(overSizeRes).toMatchObject({ status: 'held', reason: 'exceeds_board_size', rows: [] });
  });

  it('extracts elected special district trustees and runs readUtPmnMinutes end-to-end across towns and districts', async () => {
    const pages = new Map<string, string>([
      [UT_PMN_MUNICIPAL_ENTITIES_URL, `<a id="301">Henefer</a>`],
      [UT_PMN_DISTRICT_ENTITIES_URL, `<a id="501">Johnson Water Improvement District</a>`],
      [
        utPmnPublicBodiesUrl(301),
        `<a id="3011">Planning Commission</a><a id="3012">Henefer Town Council</a>`,
      ],
      [utPmnPublicBodiesUrl(501), `<a id="5011">Board of Trustees</a>`],
      [
        utPmnPublicBodyPageUrl(3012),
        `<a href="/pmn/files/3012-agenda.txt">Agenda</a> (Meeting Agenda)
         <a href="/pmn/files/3012-minutes.txt">Nov 3 Minutes</a> (Meeting Minutes)`,
      ],
      [
        utPmnPublicBodyPageUrl(5011),
        `<a href="/pmn/files/5011-minutes.txt">Nov 19 Minutes</a> (Meeting Minutes)`,
      ],
      [
        'https://www.utah.gov/pmn/files/3012-minutes.txt',
        `HENEFER TOWN COUNCIL MINUTES\nNovember 3, 2026\nRoll Call:\nMayor: Avery Sample\nCouncil Members: Jordan Sample, Morgan Sample\nTown Clerk: Dana Clerk`,
      ],
      [
        'https://www.utah.gov/pmn/files/5011-minutes.txt',
        `JOHNSON WATER IMPROVEMENT DISTRICT MINUTES\nNovember 19, 2026\nBoard of Trustees Present:\nChair: Robin Sample\nTrustees: Quinn Sample, Skyler Sample\nDistrict Manager: Pat Manager`,
      ],
    ]);

    const cache = new Map<string, Uint8Array>();
    const fakeCtx = {
      today: '2026-12-29',
      now: new Date('2026-12-29T00:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(cache.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          const body = pages.get(req.url);
          if (body === undefined) {
            return Promise.resolve({
              kind: 'error' as const,
              status: 404,
              reason: 'http_status' as const,
            });
          }
          const bytes = new TextEncoder().encode(body);
          cache.set(req.url, bytes);
          return Promise.resolve({
            kind: 'ok' as const,
            finalUrl: req.url,
            status: 200,
            contentType: 'text/html',
            etag: null,
            lastModified: null,
            sha256: '0'.repeat(64),
            bytes: bytes.byteLength,
            cacheKey: req.url,
          });
        },
      },
    } as unknown as RunContext;

    const result = await readUtPmnMinutes(fakeCtx, {
      targets: [SAMPLE_TOWN_TARGET, SAMPLE_DISTRICT_TARGET],
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(
      result.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.role, r.asOf]),
    ).toEqual([
      ['Henefer', 'Mayor', 'Avery Sample', null, '2026-11-03'],
      ['Henefer', 'Council Member', 'Jordan Sample', null, '2026-11-03'],
      ['Henefer', 'Council Member', 'Morgan Sample', null, '2026-11-03'],
      [
        'Johnson Water Improvement District',
        'Board of Trustees',
        'Robin Sample',
        'Chair',
        '2026-11-19',
      ],
      [
        'Johnson Water Improvement District',
        'Board of Trustees',
        'Quinn Sample',
        null,
        '2026-11-19',
      ],
      [
        'Johnson Water Improvement District',
        'Board of Trustees',
        'Skyler Sample',
        null,
        '2026-11-19',
      ],
    ]);
  });
});
