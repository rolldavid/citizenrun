import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_DESTINY_COUNTY_IDS,
  AZ_UNOPPOSED_AGENDA_ITEMS,
  AZ_UNOPPOSED_BOARDS,
  SOURCE_IDS,
  azUnopposedRowsFromNotice,
  computeTermDates,
  destinyHostedCountyId,
  normalizeAzDistrictUnit,
  parseDestinyAgendaItems,
  parseDestinyArchiveSearchHtml,
  parseDestinyAttachmentPaths,
  parseDestinyMonthAgendaLinks,
  readAzUnopposedBoards,
} from './az-unopposed-boards.ts';
import type { AzAgendaPlanItem } from './az-unopposed-boards.ts';
import { containsPii } from './unopposed-winners.ts';

function makeMockCtx(
  pages: ReadonlyMap<string, { readonly contentType: string; readonly body: string | Uint8Array }>,
): RunContext {
  return {
    now: new Date('2026-12-27T08:00:00Z'),
    today: '2026-12-27',
    bucket: {
      getJson: () => Promise.resolve(null),
      putJson: () => Promise.resolve(),
      getBytes: () => Promise.resolve(null),
    },
    log: { info: () => {}, warn: () => {}, error: () => {} },
    fetcher: {
      fetch: () =>
        Promise.reject(new Error('fetch() must not be called; expected transient stream')),
      stream: async (
        req: { readonly url: string; readonly transientStream?: boolean },
        onBody: (
          body: AsyncIterable<Uint8Array>,
          meta: {
            readonly status: number;
            readonly finalUrl: string;
            readonly contentType: string | null;
          },
        ) => Promise<'done' | 'abort'>,
      ) => {
        if (req.transientStream !== true) {
          throw new Error('Expected transientStream: true for AZ unopposed boards');
        }
        const hit = pages.get(req.url);
        if (hit === undefined) {
          return { kind: 'error', status: 404, message: 'not found' };
        }
        const buf =
          typeof hit.body === 'string' ? Buffer.from(hit.body, 'utf8') : Buffer.from(hit.body);
        const decision = await onBody(Readable.from([buf]), {
          status: 200,
          finalUrl: req.url,
          contentType: hit.contentType,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: req.url,
          aborted: decision === 'abort',
          bytes: buf.byteLength,
        };
      },
    },
  } as unknown as RunContext;
}

describe('az-unopposed-boards', () => {
  it('registers SOURCE_IDS and computes phone-keypad DestinyHosted county IDs', () => {
    expect(SOURCE_IDS).toEqual(['az-unopposed-boards']);
    expect(AZ_UNOPPOSED_BOARDS.key).toBe('az-unopposed-boards');
    expect(destinyHostedCountyId('GRAHA')).toBe('47242');
    expect(destinyHostedCountyId('PINAL')).toBe('74625');
    expect(destinyHostedCountyId('YAVAP')).toBe('92827');
    expect(destinyHostedCountyId('NAVAJ')).toBe('62825');
    expect(destinyHostedCountyId('COCHI')).toBe('26244');
    expect(destinyHostedCountyId('YUMAC')).toBe('98622');
    expect(destinyHostedCountyId('GILAC')).toBe('44522');
    expect(AZ_DESTINY_COUNTY_IDS).toMatchObject({
      Graham: '47242',
      Navajo: '62825',
      Yavapai: '92827',
    });
  });

  it('parses month list, agenda items, attachment popup paths, and archive search rows', () => {
    const monthHtml = `
      <a href="/agenda_publish.cfm?id=92827&amp;mt=ALL&amp;dsp=ag&amp;get_year=2026&amp;seq=2038">Aug 5, 2026</a>
      <a href="/agenda_publish.cfm?id=92827&amp;mt=ALL&amp;dsp=ag&amp;get_year=2026&amp;seq=2039">Aug 19, 2026</a>
    `;
    expect(parseDestinyMonthAgendaLinks(monthHtml).map((a) => a.seq)).toEqual(['2038', '2039']);

    const agendaHtml = `
      <a href="/agenda_publish.cfm&#x3f;id&#x3d;92827&amp;dsp&#x3d;agm&amp;seq&#x3d;20727&amp;ag&#x3d;2039&amp;ln&#x3d;43316">Approve Resolution Nos. 2178 and 2179</a>
    `;
    const items = parseDestinyAgendaItems(agendaHtml);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ seq: '20727', ag: '2039', ln: '43316' });

    const itemHtml = `
      <a href="#" onclick="popupAttachments('/yavapdocs/2026&#x2f;BOS&#x2f;20727_Res_2178.pdf','ATTACHMENTS')">Res 2178</a>
      <a href="#" onclick="popupAttachments('/yavapdocs/2026&#x2f;BOS&#x2f;20727_Res_2179.pdf','ATTACHMENTS')">Res 2179</a>
    `;
    expect(parseDestinyAttachmentPaths(itemHtml)).toEqual([
      'https://public.destinyhosted.com/yavapdocs/2026/BOS/20727_Res_2178.pdf',
      'https://public.destinyhosted.com/yavapdocs/2026/BOS/20727_Res_2179.pdf',
    ]);

    const searchHtml = `
      <table>
        <tr><td>09/03/2024 / BOS</td><td>Cancel Uncontested Special District Races</td></tr>
        <tr><td><a href="/agenda_publish.cfm?dsp=agm&amp;seq=508&amp;id=47242">View Item</a></td></tr>
        <tr><td>09/21/2026 / BOS</td><td>Cancel Uncontested District Races</td></tr>
        <tr><td><a href="/agenda_publish.cfm?dsp=agm&amp;seq=1396&amp;id=47242">View Item</a></td></tr>
      </table>
    `;
    expect(parseDestinyArchiveSearchHtml(searchHtml)).toEqual([
      {
        meetingDate: '09/03/2024',
        board: 'BOS',
        title: 'Cancel Uncontested Special District Races',
        seq: 508,
        href: 'https://public.destinyhosted.com/agenda_publish.cfm?dsp=agm&seq=508&id=47242',
      },
      {
        meetingDate: '09/21/2026',
        board: 'BOS',
        title: 'Cancel Uncontested District Races',
        seq: 1396,
        href: 'https://public.destinyhosted.com/agenda_publish.cfm?dsp=agm&seq=1396&id=47242',
      },
    ]);
  });

  it('excludes expired 2024 two-year seats, keeps 4-year/6-year terms through 2028/2030, and rejects write-in labels and PII', () => {
    const yavapai2024Letter = [
      'Yavapai County Education Service Agency',
      '100 Example Dr., Prescott AZ 86301',
      'Phone 555-555-0101',
      'clerk@example.test',
      'In accordance with A.R.S. §15-424, I respectfully request the Yavapai County Board of Supervisors cancel the following school district elections.',
      'School District\tSeats\tTerm\tCandidates',
      'Bagdad USD\t2\t2 Year\tYady Carpenter',
      '4 Year\tAmanda Armstrong',
      'Yavapai College Dist. 3\t1\t6 Year\tAlton Payne',
      'Sincerely,',
    ].join('\n');

    const res = azUnopposedRowsFromNotice(yavapai2024Letter, {
      county: 'Yavapai',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/yavapdocs/2024/18587.pdf',
      readOn: '2026-12-27',
    });

    expect(res.skippedExpired).toBe(1);
    expect(
      res.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['Bagdad Unified School District', null, 'Amanda Armstrong', '2025-01-01', '2028-12-31'],
      ['Yavapai College', 'District 3', 'Alton Payne', '2025-01-01', '2030-12-31'],
    ]);
    for (const r of res.rows) {
      expect(containsPii(r.quote)).toBe(false);
      expect(r.quote).not.toContain('555-555-0101');
      expect(r.quote).not.toContain('clerk@example.test');
    }
  });

  it('reads Yavapai, Navajo, and Graham items end-to-end, preserving dual-seat holders, holding overfills, and skipping scanned packets', async () => {
    const agendaUrl =
      'https://public.destinyhosted.com/agenda_publish.cfm?mt=ALL&id=92827&dsp=ag&get_year=2026&seq=2039';
    const yavItemUrl =
      'https://public.destinyhosted.com/agenda_publish.cfm?id=92827&dsp=agm&seq=20727&ag=2039&ln=43316';
    const navItemUrl =
      'https://public.destinyhosted.com/agenda_publish.cfm?dsp=agm&seq=4185&rev=0&id=62825&form_type=AG_MEMO&beg_meetmth=1&beg_meetyr=2024&end_meetmth=12&end_meetyr=2024&mt=ALL&sstr=cancel&dept=ALL&hartkeywords=&sortby=f.form_num%2C+f.rev_num&fp=ADVSRCH&StartRow=1';
    const graMemoUrl =
      'https://public.destinyhosted.com/agenda_publish.cfm?dsp=agm&seq=1396&rev=0&id=47242&form_type=AG_MEMO&beg_meetmth=1&beg_meetyr=2026&end_meetmth=12&end_meetyr=2026&mt=ALL&sstr=cancel&dept=ALL&hartkeywords=&sortby=f.form_num%2C+f.rev_num&fp=ADVSRCH&StartRow=1';
    const graScanUrl =
      'https://public.destinyhosted.com/agenda_publish.cfm?dsp=agm&seq=1380&rev=0&id=47242&form_type=AG_MEMO&beg_meetmth=1&beg_meetyr=2026&end_meetmth=12&end_meetyr=2026&mt=ALL&sstr=cancel&dept=ALL&hartkeywords=&sortby=f.form_num%2C+f.rev_num&fp=ADVSRCH&StartRow=1';

    const pdf2178 = 'https://public.destinyhosted.com/yavapdocs/2026/res2178.pdf';
    const pdf2179 = 'https://public.destinyhosted.com/yavapdocs/2026/res2179.pdf';
    const pdfNav = 'https://public.destinyhosted.com/navajdocs/2024/4185.pdf';
    const pdfScan = 'https://public.destinyhosted.com/grahadocs/2026/1380_scan.pdf';

    const pdfTexts = new Map<string, string>([
      [
        'PDF_2178',
        [
          'YAVAPAI COUNTY BOARD OF SUPERVISORS RESOLUTION NO. 2178',
          'WHEREAS, A.R.S. § 16-410(A) applies.',
          'NOW, THEREFORE, BE IT RESOLVED that elections are canceled and the following persons are appointed:',
          'Ash Fork Volunteer Fire District – Don Wood',
        ].join('\n'),
      ],
      [
        'PDF_2179',
        [
          'YAVAPAI COUNTY BOARD OF SUPERVISORS RESOLUTION NO. 2179',
          'WHEREAS, A.R.S. § 16-410(A) applies.',
          'NOW, THEREFORE, BE IT RESOLVED that elections are canceled and the following persons are appointed:',
          'Ash Fork Sanitary District – Don Wood',
        ].join('\n'),
      ],
      [
        'PDF_NAV',
        [
          'A RESOLUTION OF THE NAVAJO COUNTY BOARD OF SUPERVISORS CANCELLING ELECTIONS PURSUANT TO ARS § 48-802 (D)(4)',
          'Exhibit A',
          'Clay Springs-Pinedale Fire Dist.\t(2 Position Available)',
          'Jason Spear\t4 year term',
          'JosephHolyoak\t4 year term',
        ].join('\n'),
      ],
      ['PDF_SCAN', '=== PAGE 1 ===\n'],
    ]);

    const pages = new Map<
      string,
      { readonly contentType: string; readonly body: string | Uint8Array }
    >([
      [
        agendaUrl,
        { contentType: 'text/html', body: `<a href="${yavItemUrl}">Res 2178 & 2179</a>` },
      ],
      [
        yavItemUrl,
        {
          contentType: 'text/html',
          body: `<a onclick="popupAttachments('${pdf2178}','A')">1</a><a onclick="popupAttachments('${pdf2179}','A')">2</a>`,
        },
      ],
      [
        navItemUrl,
        { contentType: 'text/html', body: `<a onclick="popupAttachments('${pdfNav}','A')">1</a>` },
      ],
      [
        graMemoUrl,
        {
          contentType: 'text/html',
          body: '<html><body>Description of Request: D/A Approval to cancel and appoint additional uncontested district races pursuant to A.R.S. §16-410 History/Background: EAC Dist 2 - Lois Ann Moody Safford Rural Fire - Bill Brandau Source of Funds:</body></html>',
        },
      ],
      [
        graScanUrl,
        { contentType: 'text/html', body: `<a onclick="popupAttachments('${pdfScan}','A')">1</a>` },
      ],
      [pdf2178, { contentType: 'application/pdf', body: new TextEncoder().encode('PDF_2178') }],
      [pdf2179, { contentType: 'application/pdf', body: new TextEncoder().encode('PDF_2179') }],
      [pdfNav, { contentType: 'application/pdf', body: new TextEncoder().encode('PDF_NAV') }],
      [pdfScan, { contentType: 'application/pdf', body: new TextEncoder().encode('PDF_SCAN') }],
    ]);

    const testPlan: readonly AzAgendaPlanItem[] = [
      {
        county: 'Yavapai',
        clientId: '92827',
        electionDate: '2026-11-03',
        agendaSeq: '2039',
        itemSeq: '20727',
        month: 8,
        year: 2026,
        label: 'Yavapai 2026',
      },
      {
        county: 'Navajo',
        clientId: '62825',
        electionDate: '2024-11-05',
        agendaSeq: null,
        itemSeq: '4185',
        month: 8,
        year: 2024,
        label: 'Navajo Fire 2024',
      },
      {
        county: 'Graham',
        clientId: '47242',
        electionDate: '2026-11-03',
        agendaSeq: null,
        itemSeq: '1396',
        month: 9,
        year: 2026,
        label: 'Graham Memo',
        allowMemoFallback: true,
      },
      {
        county: 'Graham',
        clientId: '47242',
        electionDate: '2026-11-03',
        agendaSeq: null,
        itemSeq: '1380',
        month: 9,
        year: 2026,
        label: 'Graham Scan',
      },
    ];

    const ctx = makeMockCtx(pages);
    const read = await readAzUnopposedBoards(ctx, {
      items: testPlan,
      extractPdf: (bytes) => Promise.resolve(pdfTexts.get(new TextDecoder().decode(bytes)) ?? ''),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    // Don Wood appears on BOTH Ash Fork Volunteer Fire District (Dec 1 start) and Ash Fork Sanitary District (open start).
    const donRows = read.rows.filter((r) => r.holder?.full === 'Don Wood');
    expect(donRows.map((r) => [r.unit.name, r.termStart, r.termEnd]).sort()).toEqual([
      ['Ash Fork Sanitary District', null, null],
      ['Ash Fork Volunteer Fire District', '2026-12-01', '2030-11-30'],
    ]);
    // JosephHolyoak split cleanly into Joseph Holyoak with A.R.S. 48-803(G) fire term (2024-12-01..2028-11-30).
    expect(read.rows.find((r) => r.holder?.full === 'Joseph Holyoak')).toMatchObject({
      unit: { county: 'Navajo', name: 'Clay Springs-Pinedale Fire District' },
      termStart: '2024-12-01',
      termEnd: '2028-11-30',
    });
    // Graham memo rows parsed with EAC 6-year term (2032-12-31) and Safford Rural Fire 4-year term (2026-12-01..2030-11-30).
    expect(read.rows.find((r) => r.holder?.full === 'Lois Ann Moody')).toMatchObject({
      unit: { county: 'Graham', name: 'Eastern Arizona College' },
      seat: 'District 2',
      termStart: '2027-01-01',
      termEnd: '2032-12-31',
    });
    expect(read.rows.find((r) => r.holder?.full === 'Bill Brandau')).toMatchObject({
      unit: { county: 'Graham', name: 'Safford Rural Fire District' },
      termStart: '2026-12-01',
      termEnd: '2030-11-30',
    });
    // Scanned image PDF noted in unreadLines cleanly without crashing.
    expect(read.unreadLines.some((l) => l.includes('scanned_image_pdf'))).toBe(true);
  });

  it('falls back to previous active snapshot rows when fetch fails', async () => {
    const emptyCtx = makeMockCtx(new Map());
    const previous = azUnopposedRowsFromNotice(
      [
        'YAVAPAI COUNTY BOARD OF SUPERVISORS RESOLUTION NO. 2178',
        'WHEREAS, A.R.S. § 16-410(A) applies.',
        'NOW, THEREFORE, BE IT RESOLVED that elections are canceled and the following persons are appointed:',
        'Crown King Fire District – Eric VanCleave',
      ].join('\n'),
      {
        county: 'Yavapai',
        electionDate: '2026-11-03',
        sourceUrl: 'https://public.destinyhosted.com/yavapdocs/2026/res2178.pdf',
        readOn: '2026-12-27',
      },
    ).rows;

    const read = await readAzUnopposedBoards(emptyCtx, { previousRows: previous });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]?.holder?.full).toBe('Eric VanCleave');
  });

  it('includes Cochise, Yuma, and Pinal agenda items in AZ_UNOPPOSED_AGENDA_ITEMS', () => {
    const counties = new Set(AZ_UNOPPOSED_AGENDA_ITEMS.map((i) => i.county));
    expect(counties).toEqual(new Set(['Yavapai', 'Navajo', 'Graham', 'Cochise', 'Yuma', 'Pinal']));
    expect(
      AZ_UNOPPOSED_AGENDA_ITEMS.some((i) => i.county === 'Pinal' && i.itemSeq === '2300'),
    ).toBe(true);
  });

  it('parses Cochise schools Layout A, Cochise districts Layout B, and Yuma 2-column grid Layout C while leaving unfilled seats open', () => {
    const cochiseSchools = [
      'RESOLUTION NO. 26-30',
      'BOARD OF SUPERVISORS OF COCHISE COUNTY CANCELLING SCHOOL BOARD ELECTIONS',
      'WHEREAS, pursuant to A.R.S. § 15-424, elections are cancelled.',
      'Ash Creek Elementary School District #53',
      'Mercer, Avery',
      'Halstead, Quinn',
      'Bisbee Unified School District #2',
      'Dawson, Clara',
      '1 position remains',
      'Apache Elementary School District #42 - 2 positions remain',
      'PASSED AND ADOPTED August 25, 2026',
    ].join('\n');

    const schoolRes = azUnopposedRowsFromNotice(cochiseSchools, {
      county: 'Cochise',
      electionDate: '2026-11-03',
      sourceUrl: 'https://public.destinyhosted.com/cochidocs/2026/res26-30.pdf',
      readOn: '2026-12-29',
    });
    expect(
      schoolRes.rows.map((r) => [r.unit.name, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['Ash Creek Elementary School District', 'Avery Mercer', '2027-01-01', '2030-12-31'],
      ['Ash Creek Elementary School District', 'Quinn Halstead', '2027-01-01', '2030-12-31'],
      ['Bisbee Unified School District', 'Clara Dawson', '2027-01-01', '2030-12-31'],
    ]);
    // Open/unfilled seats recorded as vacancies, never invented as holders!
    expect(schoolRes.vacancies.reduce((sum, v) => sum + v.unfilledSeats, 0)).toBe(3);

    const cochiseDistricts = [
      'RESOLUTION NO. 26-29',
      'CANCELLING SPECIAL TAXING DISTRICT ELECTIONS PURSUANT TO A.R.S. § 16-410',
      'Elfrida Fire District (3 Seats)',
      'Rowan Sutton',
      'Nora Vance',
      'Cochise College Precinct 1 (1 Seat)',
      'Owen Brooks',
      'Naco Sanitary District (3 Seats)',
      'Sloane Ellis',
      'Pomerene Fire District (2 Seats)',
      'No Candidates Filed',
      'PASSED AND ADOPTED August 11, 2026',
    ].join('\n');

    const distRes = azUnopposedRowsFromNotice(cochiseDistricts, {
      county: 'Cochise',
      electionDate: '2026-11-03',
      sourceUrl: 'https://public.destinyhosted.com/cochidocs/2026/res26-29.pdf',
      readOn: '2026-12-29',
    });
    expect(
      distRes.rows.map((r) => [r.unit.name, r.seat, r.holder?.full, r.termStart, r.termEnd]),
    ).toEqual([
      ['Elfrida Fire District', null, 'Rowan Sutton', '2026-12-01', '2030-11-30'],
      ['Elfrida Fire District', null, 'Nora Vance', '2026-12-01', '2030-11-30'],
      [
        'Cochise County Community College District',
        'Precinct 1',
        'Owen Brooks',
        '2027-01-01',
        '2032-12-31',
      ],
      ['Naco Sanitary District', null, 'Sloane Ellis', null, null],
    ]);
    // 1 unfilled Elfrida + 2 unfilled Naco Sanitary + 2 unfilled Pomerene Fire = 5 unfilled seats
    expect(distRes.vacancies.reduce((sum, v) => sum + v.unfilledSeats, 0)).toBe(5);

    const yumaGrid = [
      'YUMA COUNTY CANCELLED SCHOOL BOARD ELECTIONS PURSUANT TO A.R.S. § 15-424',
      'School District    4-Year Term    2-Year Term',
      'Crane Elementary School District [FULL] Morgan Calder [2-YEAR] Tessa Reed',
      'Mohawk Valley Elementary School District [FULL] Jonah Sterling [2-YEAR] No Candidates',
    ].join('\n');

    const yuma2024 = azUnopposedRowsFromNotice(yumaGrid, {
      county: 'Yuma',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/yumacdocs/2024/exhibitA.pdf',
      readOn: '2026-12-29',
    });
    // 2024 2-year seat (Tessa Reed, ending 2026-12-31) dropped as expired!
    expect(yuma2024.skippedExpired).toBe(1);
    expect(yuma2024.rows.map((r) => [r.unit.name, r.holder?.full, r.termEnd])).toEqual([
      ['Crane Elementary School District', 'Morgan Calder', '2028-12-31'],
      ['Mohawk Valley Elementary School District', 'Jonah Sterling', '2028-12-31'],
    ]);
    expect(yuma2024.vacancies).toHaveLength(1);

    const yuma2026 = azUnopposedRowsFromNotice(yumaGrid, {
      county: 'Yuma',
      electionDate: '2026-11-03',
      sourceUrl: 'https://public.destinyhosted.com/yumacdocs/2026/schools.pdf',
      readOn: '2026-12-29',
    });
    expect(yuma2026.rows.map((r) => [r.holder?.full, r.termYears, r.termEnd])).toEqual([
      ['Morgan Calder', 4, '2030-12-31'],
      ['Tessa Reed', 2, '2028-12-31'],
      ['Jonah Sterling', 4, '2030-12-31'],
    ]);
  });

  it('enforces A.R.S. 48-803(G) Dec 1 start for fire boards and uses printed or open dates for sanitary/road/hospital boards', () => {
    expect(
      computeTermDates('2026-11-03', 4, {
        unitName: 'Mayer Fire District',
        unitKind: 'special_district',
      }),
    ).toEqual({ termStart: '2026-12-01', termEnd: '2030-11-30' });

    // Unprinted sanitary/hospital/road stays open (null)
    expect(
      computeTermDates('2026-11-03', 4, {
        unitName: 'San Pedro Valley Hospital District',
        unitKind: 'special_district',
      }),
    ).toEqual({ termStart: null, termEnd: null });

    // Printed sanitary/hospital/road uses the printed date
    const printedSanitary = [
      'RESOLUTION NO. 24-22',
      'CANCELLING SPECIAL TAXING DISTRICT ELECTIONS PURSUANT TO A.R.S. § 16-410',
      'Terms beginning December 1, 2024 through November 30, 2028.',
      'Naco Sanitary District (2 Seats)',
      'Avery Brooks',
      'Clara Mercer',
    ].join('\n');
    const sanRes = azUnopposedRowsFromNotice(printedSanitary, {
      county: 'Cochise',
      electionDate: '2024-11-05',
      sourceUrl: 'https://public.destinyhosted.com/cochidocs/2024/res24-22.pdf',
      readOn: '2026-12-29',
    });
    expect(sanRes.rows).toHaveLength(2);
    expect(sanRes.rows[0]?.termStart).toBe('2024-12-01');
    expect(sanRes.rows[0]?.termEnd).toBe('2028-11-30');
  });

  it('strips Governing Board and trailing seat text from Pinal Resolution 082626-ED-01 so all 77 winners normalize cleanly with Dec 1 fire terms', () => {
    const fixtureText = readFileSync(
      join(import.meta.dirname, '__fixtures__/pinal-2026-08-26-ed01.txt'),
      'utf8',
    );
    const res = azUnopposedRowsFromNotice(fixtureText, {
      county: 'Pinal',
      electionDate: '2026-11-03',
      sourceUrl:
        'https://public.destinyhosted.com/pinaldocs/2026/BOS/20260826_233/2300_RESOLUTION%20NO%20082626-ED-01.pdf',
      readOn: '2026-12-29',
    });
    expect(res.rows.length).toBe(77);
    expect(res.vacancies.reduce((sum, v) => sum + v.unfilledSeats, 0)).toBe(9);
    for (const row of res.rows) {
      expect(row.unit.name).not.toMatch(/governing board/iu);
      if (/\bfire\b/iu.test(row.unit.name)) {
        expect(row.termStart).toBe('2026-12-01');
      }
    }
    expect(
      normalizeAzDistrictUnit(
        'STANFIELD ELEMENTARY SCHOOL DISTRICT Governing Board',
        null,
        'Pinal',
      ),
    ).toMatchObject({
      unitName: 'Stanfield Elementary School District',
      unitKind: 'school_district',
    });
    expect(
      normalizeAzDistrictUnit(
        'PINAL COUNTY COMMUNITY COLLEGE DISTRICT Governing Board, District 2',
        'District 2',
        'Pinal',
      ),
    ).toMatchObject({
      unitName: 'Pinal County Community College District',
      unitKind: 'school_district',
      seat: 'District 2',
    });
  });
});
