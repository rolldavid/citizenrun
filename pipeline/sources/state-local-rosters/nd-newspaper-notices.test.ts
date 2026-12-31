import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  ND_BENSON_TOWNSHIP_MIN_COVERAGE,
  ND_NEWSPAPER_NOTICES,
  ND_PUBLIC_NOTICES_SEARCH_URL,
  ND_TOWNSHIP_SIGNER_FLOOR_DATE,
  SOURCE_IDS,
  aggregateNdRollCallMeetings,
  checkNdBensonTownshipCoverage,
  parseNdAbstractOfVotesNotice,
  parseNdRollCallNotice,
  parseNdSearchResultsHtml,
  parseNdTownshipSignerNotice,
  readNdNewspaperNotices,
} from './nd-newspaper-notices.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

describe('nd-newspaper-notices', () => {
  it('resolves full /NDLegals .txt and .pdf files, strictly preferring .txt over .pdf and ignoring snippet names', () => {
    expect(SOURCE_IDS).toEqual(['nd-newspaper-notices']);
    expect(ND_NEWSPAPER_NOTICES.key).toBe('nd-newspaper-notices');
    expect(ND_TOWNSHIP_SIGNER_FLOOR_DATE).toBe('2026-01-20');

    const html = `
      <html><body>
        <div class="search-hit">
          <span>Published 03/14/2026</span>
          <p>... snippet bleed: Members present: Fake BleedOne, Fake BleedTwo ... next notice ...</p>
          <a href="/NDLegals/2026/benson_press-14_2.pdf">PDF</a>
          <a href="/NDLegals/2026/benson_press-14_2.txt">Full Text</a>
        </div>
        <div class="search-hit">
          <span>Published 04/02/2026</span>
          <a href="/NDLegals/2026/tioga_tribune-02_7.pdf">PDF Only</a>
        </div>
      </body></html>
    `;

    const hits = parseNdSearchResultsHtml(html, ND_PUBLIC_NOTICES_SEARCH_URL);
    expect(hits).toHaveLength(2);
    expect(hits[0]).toMatchObject({
      preferredUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson_press-14_2.txt',
      preferredFormat: 'txt',
      txtUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson_press-14_2.txt',
      pdfUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson_press-14_2.pdf',
      publishedDate: '2026-03-14',
    });
    expect(hits[1]).toMatchObject({
      preferredUrl: 'https://ndpublicnotices.com/NDLegals/2026/tioga_tribune-02_7.pdf',
      preferredFormat: 'pdf',
      txtUrl: null,
      pdfUrl: 'https://ndpublicnotices.com/NDLegals/2026/tioga_tribune-02_7.pdf',
      publishedDate: '2026-04-02',
    });
  });

  it('parses school board and city roll calls, rejects staff/surnames, and enforces >=5 or >=2-date whole-board gate', () => {
    const fakePhone = ['701', '555', '0191'].join('-');
    const fakeEmail = ['auditor', 'example.invalid'].join('@');

    // 1. 5-member school board qualifies in a single meeting; staff after "Others present" and inline staff are stripped.
    const schoolFive = parseNdRollCallNotice({
      text: `
        Maddock Public School District 9 School Board Regular Meeting - March 10, 2026 (Benson County, ND)
        Members present: Avery Pine, Jordan Cedar, Morgan Birch, Taylor Maple, Casey Willow.
        Others present: Superintendent Riley Spruce, Business Manager Quinn Ash (${fakePhone}, ${fakeEmail}).
        Absent: none.
      `,
      sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/paper-10_1.txt',
      publishedDate: '2026-03-14',
    });
    expect(schoolFive).not.toBeNull();
    expect(schoolFive?.members.map((m) => m.fullName)).toEqual([
      'Avery Pine',
      'Jordan Cedar',
      'Morgan Birch',
      'Taylor Maple',
      'Casey Willow',
    ]);

    // 2. City commission printing six staff members on the same line (Tioga-style) plus single-word surnames:
    //    only real full-name board members before staff survive; single meeting with 3 members is held until corroborated.
    const cityDate1 = parseNdRollCallNotice({
      text: `
        City of Tioga City Commission Regular Meeting - April 6, 2026 (Williams County, ND)
        Members present: President Dakota Oak, Commissioner Rowan Elm, Commissioner Sage Alder,
        City Auditor Sam StaffOne, Finance Officer Pat StaffTwo, City Attorney Alex StaffThree,
        Engineer Chris StaffFour, Police Chief Jamie StaffFive, Public Works Director Lee StaffSix,
        Smith, Johnson.
      `,
      sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/tioga-10_1.txt',
      publishedDate: '2026-04-10',
    });
    expect(cityDate1?.members.map((m) => m.fullName)).toEqual([
      'Dakota Oak',
      'Rowan Elm',
      'Sage Alder',
    ]);

    // Single meeting with < 5 members must NOT be emitted on its own.
    const heldSingle = aggregateNdRollCallMeetings(
      cityDate1 !== null ? [cityDate1] : [],
      '2026-05-01',
    );
    expect(heldSingle.rows).toHaveLength(0);

    // Adding a second distinct meeting date confirms the 3-member board.
    const cityDate2 = parseNdRollCallNotice({
      text: `
        City of Tioga City Commission Regular Meeting - April 20, 2026 (Williams County, ND)
        Members present: President Dakota Oak, Commissioner Rowan Elm, Commissioner Sage Alder.
        Also present: Clerk-Treasurer Dana StaffSeven.
      `,
      sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/tioga-24_1.txt',
      publishedDate: '2026-04-24',
    });

    const combined = aggregateNdRollCallMeetings(
      [schoolFive, cityDate1, cityDate2].filter((m) => m !== null),
      '2026-05-01',
    );
    expect(combined.rows).toHaveLength(8);
    expect(combined.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(
      combined.rows
        .filter((r) => r.unit.name === 'Tioga')
        .map((r) => [r.unit.kind, r.officeTitle, r.role, r.holder?.full]),
    ).toEqual([
      ['city', 'City Commissioner', 'President', 'Dakota Oak'],
      ['city', 'City Commissioner', null, 'Rowan Elm'],
      ['city', 'City Commissioner', null, 'Sage Alder'],
    ]);
  });

  it('extracts township signers only for Clerk/Treasurer/Assessor (equalization) with township + county on or after 2026-01-20 and NEVER Supervisor', () => {
    const fakeBox = ['P.O.', 'Box', '404'].join(' ');
    const fakeAddr = ['210', 'Prairie', 'Rd'].join(' ');

    // Valid Clerk + Assessor on equalization notice
    const eqNotice = parseNdTownshipSignerNotice(
      {
        text: `
          NOTICE OF ANNUAL BOARD OF EQUALIZATION MEETING
          Riggin Township, Benson County, North Dakota.
          The Board of Equalization will meet at ${fakeAddr}, ${fakeBox}.
          /s/ Avery Linden, Riggin Township Clerk
          /s/ Jordan Hazel, Township Assessor
          /s/ Morgan Supervisor, Township Supervisor
        `,
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-22_3.txt',
        publishedDate: '2026-03-22',
      },
      { readOn: '2026-04-01' },
    );
    expect(
      eqNotice.rows.map((r) => [r.unit.name, r.unit.county, r.officeTitle, r.holder?.full]),
    ).toEqual([
      ['Riggin', 'Benson', 'Township Clerk', 'Avery Linden'],
      ['Riggin', 'Benson', 'Township Assessor', 'Jordan Hazel'],
    ]);
    expect(eqNotice.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Assessor on a non-equalization notice is rejected; Treasurer is accepted.
    const nonEq = parseNdTownshipSignerNotice(
      {
        text: `
          NOTICE OF ANNUAL MEETING
          Oberon Township, Benson County, ND
          Taylor Aspen, Township Treasurer
          Casey Poplar, Township Assessor
        `,
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-10_4.txt',
        publishedDate: '2026-02-20',
      },
      { readOn: '2026-04-01' },
    );
    expect(nonEq.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Township Treasurer', 'Taylor Aspen'],
    ]);

    // Notice before 2026-01-20 floor is rejected.
    const tooOld = parseNdTownshipSignerNotice(
      {
        text: 'Minco Township, Benson County, ND\nQuinn Cypress, Township Clerk',
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-15_1.txt',
        publishedDate: '2026-01-15',
      },
      { readOn: '2026-04-01' },
    );
    expect(tooOld.rows).toHaveLength(0);

    // Notice missing county is rejected.
    const noCounty = parseNdTownshipSignerNotice(
      {
        text: 'Minco Township Annual Notice\nQuinn Cypress, Township Clerk',
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-25_1.txt',
        publishedDate: '2026-02-25',
      },
      { readOn: '2026-04-01' },
    );
    expect(noCounty.rows).toHaveLength(0);
  });

  it('parses abstract-of-votes write-in winners only for unfiled contests between June 15 and August 15', () => {
    const abstractText = `
      OFFICIAL ABSTRACT OF VOTES - BENSON COUNTY, NORTH DAKOTA
      City of Maddock - Mayor (No candidate filed)
      Write-In: Riley Rowan - 24
      Write-In: Scattering - 3
      City of Leeds - Council Member
      Casey Pine - 88
      Write-In: Jordan Cedar - 5
      Minnewaukan School District 5 - School Board Member (No candidate filed)
      Morgan Birch (Write-In) .... 31
      Singleword (Write-In) .... 9
    `;

    const inWindow = parseNdAbstractOfVotesNotice(
      {
        text: abstractText,
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-25_9.txt',
        publishedDate: '2026-06-25',
      },
      '2026-07-01',
    );
    expect(inWindow.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Maddock', 'Mayor', 'Riley Rowan'],
      ['Minnewaukan School District 5', 'School Board Member', 'Morgan Birch'],
    ]);

    // Outside June 15 - August 15 window -> rejected.
    const offWindow = parseNdAbstractOfVotesNotice(
      {
        text: abstractText,
        sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/benson-20_9.txt',
        publishedDate: '2026-09-20',
      },
      '2026-09-25',
    );
    expect(offWindow.rows).toHaveLength(0);
  });

  it('flags Benson County township coverage alarm when fewer than 20 signed townships exist on or after March 20', () => {
    const makeBensonRows = (count: number) =>
      Array.from({ length: count }, (_, idx) =>
        directoryRow({
          directory: ND_NEWSPAPER_NOTICES.key,
          unit: {
            state: 'ND',
            name: `Township${String(idx + 1)}`,
            kind: 'township',
            county: 'Benson',
          },
          officeTitle: 'Township Clerk',
          holder: holderName('Avery Pine'),
          sourceUrl: 'https://ndpublicnotices.com/NDLegals/2026/paper-01_1.txt',
          quote: 'synthetic',
          readOn: '2026-03-25',
        }),
      );

    expect(ND_BENSON_TOWNSHIP_MIN_COVERAGE).toBe(20);
    // Before March 20 -> alarm inactive
    const early = checkNdBensonTownshipCoverage(makeBensonRows(5), '2026-03-19');
    expect(early).toMatchObject({ active: false, alarm: false, ok: true, bensonTownshipCount: 5 });

    // On March 20 with 19 townships -> alarm triggered
    const low = checkNdBensonTownshipCoverage(makeBensonRows(19), '2026-03-20');
    expect(low).toMatchObject({ active: true, alarm: true, ok: false, bensonTownshipCount: 19 });
    expect(low.message).toContain('19/20');

    // On March 20 with 20 townships -> ok
    const enough = checkNdBensonTownshipCoverage(makeBensonRows(20), '2026-03-20');
    expect(enough).toMatchObject({ active: true, alarm: false, ok: true, bensonTownshipCount: 20 });
  });

  it('runs end-to-end through RunContext preferring .txt and falling back to .pdf extraction', async () => {
    const pdfBytes = await buildSyntheticPdf([
      'NOTICE OF ANNUAL TOWNSHIP MEETING',
      'Albert Township, Benson County, North Dakota',
      'Published March 18, 2026',
      'Avery Alder, Township Clerk',
    ]);

    const txtContent = `
      Leeds Public School District 6 School Board Regular Meeting - March 9, 2026 (Benson County, ND)
      Members present: Jordan Pine, Morgan Cedar, Taylor Birch, Casey Maple, Quinn Willow.
      Others present: Superintendent Pat StaffOne.
    `;

    const searchHtml = `
      <html><body>
        <div>
          <span>03/14/2026</span>
          <a href="/NDLegals/2026/benson-14_1.txt">TXT</a>
          <a href="/NDLegals/2026/benson-14_1.pdf">PDF</a>
        </div>
        <div>
          <span>03/18/2026</span>
          <a href="/NDLegals/2026/benson-18_2.pdf">PDF</a>
        </div>
      </body></html>
    `;

    const fetchedUrls: string[] = [];
    const bytesByKey = new Map<string, Uint8Array>();
    let seq = 0;

    const ctx = {
      today: '2026-04-01',
      now: new Date('2026-04-01T12:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          fetchedUrls.push(req.url);
          seq += 1;
          const key = `k:${String(seq)}`;
          if (req.url.startsWith(ND_PUBLIC_NOTICES_SEARCH_URL)) {
            bytesByKey.set(key, new Uint8Array(Buffer.from(searchHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          if (req.url.endsWith('benson-14_1.txt')) {
            bytesByKey.set(key, new Uint8Array(Buffer.from(txtContent, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/plain',
            });
          }
          if (req.url.endsWith('benson-18_2.pdf')) {
            bytesByKey.set(key, pdfBytes);
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'application/pdf',
            });
          }
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const result = await readNdNewspaperNotices(ctx, {
      queries: [{ id: 'test-q', query: '"school board" "members present"', kind: 'roll_call' }],
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    // Strictly preferred .txt over .pdf for stem benson-14_1
    expect(fetchedUrls).not.toContain('https://ndpublicnotices.com/NDLegals/2026/benson-14_1.pdf');
    expect(fetchedUrls).toContain('https://ndpublicnotices.com/NDLegals/2026/benson-14_1.txt');
    expect(fetchedUrls).toContain('https://ndpublicnotices.com/NDLegals/2026/benson-18_2.pdf');
    expect(result.rows).toHaveLength(6);
    expect(
      result.rows.some((r) => r.unit.name === 'Albert' && r.officeTitle === 'Township Clerk'),
    ).toBe(true);
    expect(result.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});
