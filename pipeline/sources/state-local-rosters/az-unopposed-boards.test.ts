import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_DESTINY_COUNTY_IDS,
  AZ_UNOPPOSED_BOARDS,
  SOURCE_IDS,
  azUnopposedRowsFromNotice,
  destinyHostedCountyId,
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

    // Don Wood appears on BOTH Ash Fork Volunteer Fire District and Ash Fork Sanitary District.
    const donRows = read.rows.filter((r) => r.holder?.full === 'Don Wood');
    expect(donRows.map((r) => r.unit.name).sort()).toEqual([
      'Ash Fork Sanitary District',
      'Ash Fork Volunteer Fire District',
    ]);
    // JosephHolyoak split cleanly into Joseph Holyoak with 2028-12-31 term end.
    expect(read.rows.find((r) => r.holder?.full === 'Joseph Holyoak')).toMatchObject({
      unit: { county: 'Navajo', name: 'Clay Springs-Pinedale Fire District' },
      termEnd: '2028-12-31',
    });
    // Graham memo rows parsed with EAC 6-year term (2032-12-31) and Safford Rural Fire 4-year term (2030-12-31).
    expect(read.rows.find((r) => r.holder?.full === 'Lois Ann Moody')).toMatchObject({
      unit: { county: 'Graham', name: 'Eastern Arizona College' },
      seat: 'District 2',
      termEnd: '2032-12-31',
    });
    expect(read.rows.find((r) => r.holder?.full === 'Bill Brandau')).toMatchObject({
      unit: { county: 'Graham', name: 'Safford Rural Fire District' },
      termEnd: '2030-12-31',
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
});
