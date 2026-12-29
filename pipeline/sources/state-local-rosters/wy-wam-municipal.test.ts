import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import { cleanRows } from './types.ts';
import type { PdfItem } from './va.ts';
import {
  parseWyWamPages,
  readWyWamMunicipal,
  selectLatestWyWamDirectoryUrl,
  WY_WAM_DIRECTORY_INDEX_URL,
  WY_WAM_MUNICIPAL,
  WY_WAM_PDF_URL,
} from './wy-wam-municipal.ts';

function item(x: number, y: number, str: string, width = 40): PdfItem {
  return { x, y, width, str };
}

describe('wy-wam-municipal', () => {
  it('parses elected mayors and councilmembers while skipping key personnel and contact data', () => {
    const page: PdfItem[] = [
      item(41, 580, 'TOWN'),
      item(75, 580, 'OF'),
      item(41, 554, 'PINE'),
      item(95, 554, 'CREEK'),
      item(41, 532, '100 Main Street'),
      item(190, 532, 'Incorporation'),
      item(264, 532, 'May 1, 1920'),
      item(41, 496, 'Phone: (307) 555-0100'),
      item(190, 496, 'County'),
      item(264, 496, 'Pla'),
      item(280, 496, 'R'),
      item(288, 496, 'e'),
      item(41, 472, 'clerk@example.gov'),
      item(41, 460, 'www.townofpinecreek.gov'),
      item(190, 460, "Form of Gov't"),
      item(264, 460, 'Mayor Council'),
      item(190, 424, 'Meeting Time'),
      item(264, 424, '2nd T, 6:00 PM'),
      item(41, 364, 'ELEC TED'),
      item(87, 364, 'OFFICIALS'),
      item(41, 344, 'Posi'),
      item(57, 344, 'J'),
      item(63, 344, 'on'),
      item(153, 344, 'Name'),
      item(278, 344, 'Term'),
      item(300, 344, 'End'),
      item(41, 323, 'Mayor'),
      item(153, 323, 'Morgan Avery'),
      item(286, 323, '2028'),
      item(41, 305, 'Council Member'),
      item(153, 305, 'Jordan Ellis'),
      item(286, 305, '2026'),
      item(41, 287, 'Council Member'),
      item(153, 287, 'Vacant'),
      item(286, 287, '2028'),
      item(41, 227, 'KEY'),
      item(63, 227, 'PERSONNEL'),
      item(41, 184, 'Clerk/Treasurer'),
      item(153, 184, 'Taylor Brooks'),
    ];

    const parsed = parseWyWamPages([page], {
      sourceUrl: WY_WAM_MUNICIPAL.url,
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);

    const mayor = cleaned.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.unit).toEqual({
      state: 'WY',
      name: 'Pine Creek',
      kind: 'town',
      county: 'Platte',
    });
    expect(mayor?.holder?.full).toBe('Morgan Avery');
    expect(mayor?.termEnd).toBe('2028');
    expect(mayor?.unitSite).toBe('https://www.townofpinecreek.gov/');
    expect(mayor?.meetingSchedule).toBe('2nd T, 6:00 PM');
    expect(mayor?.formOfGovernment).toBe('Mayor Council');

    const council = cleaned.rows.find((r) => r.officeTitle === 'Council Member');
    expect(council?.holder?.full).toBe('Jordan Ellis');
    expect(council?.termEnd).toBe('2026');
  });

  it('rejects invalid dates and empty page lists', () => {
    expect(
      parseWyWamPages([], { sourceUrl: WY_WAM_MUNICIPAL.url, readOn: '2026-12-23' }),
    ).toBeNull();
    expect(
      parseWyWamPages([[]], { sourceUrl: WY_WAM_MUNICIPAL.url, readOn: 'bad-date' }),
    ).toBeNull();
  });

  it('discovers a newer directory PDF verbatim without guessing the upload folder', () => {
    const html = `
      <a href="https://wyomuni.org/wp-content/uploads/2026/02/WAM-Directory-2026-2.10.26.pdf">2026 Directory</a>
      <a href="https://wyomuni.org/wp-content/uploads/2026/02/WAM-Directory-2027-2.11.27.pdf">Download 2027 Municipal Directory</a>
      <a href="https://wyomuni.org/wp-content/uploads/2027/03/2027-Conference-Agenda.pdf">Agenda</a>
      <a href="https://example.invalid/WAM-Directory-2029.pdf">Off-host</a>
    `;
    expect(selectLatestWyWamDirectoryUrl(html)).toBe(
      'https://wyomuni.org/wp-content/uploads/2026/02/WAM-Directory-2027-2.11.27.pdf',
    );
    expect(
      selectLatestWyWamDirectoryUrl(
        '<a href="https://wyomuni.org/wp-content/uploads/2026/03/WAM-Directory-2026-rev.3.19.26.pdf">Download 2026 Municipal Directory</a>',
      ),
    ).toBe(WY_WAM_PDF_URL);
    expect(selectLatestWyWamDirectoryUrl('<p>No links</p>')).toBe(WY_WAM_PDF_URL);
  });

  it('fetches the discovered PDF from the membership directory page and falls back on index failure', async () => {
    const samplePage: PdfItem[] = [
      item(41, 580, 'TOWN'),
      item(75, 580, 'OF'),
      item(41, 554, 'PINE'),
      item(95, 554, 'CREEK'),
      item(41, 364, 'ELECTED'),
      item(87, 364, 'OFFICIALS'),
      item(41, 344, 'Position'),
      item(153, 344, 'Name'),
      item(278, 344, 'Term'),
      item(300, 344, 'End'),
      item(41, 323, 'Mayor'),
      item(153, 323, 'Morgan Avery'),
      item(286, 323, '2028'),
    ];
    const discoveredUrl =
      'https://wyomuni.org/wp-content/uploads/2026/02/WAM-Directory-2027-2.11.27.pdf';
    const fetchedUrls: string[] = [];

    const makeCtx = (indexOk: boolean): RunContext =>
      ({
        today: '2027-02-20',
        fetcher: {
          fetch: ({ url }: { readonly url: string }) => {
            fetchedUrls.push(url);
            if (url === WY_WAM_DIRECTORY_INDEX_URL) {
              return Promise.resolve(
                indexOk
                  ? { kind: 'ok', cacheKey: 'index', finalUrl: url }
                  : { kind: 'http_error', status: 503 },
              );
            }
            return Promise.resolve({ kind: 'ok', cacheKey: 'pdf', finalUrl: url });
          },
        },
        bucket: {
          getBytes: (key: string) =>
            Promise.resolve(
              key === 'index'
                ? new TextEncoder().encode(
                    `<a href="${discoveredUrl}">Download 2027 Municipal Directory</a>`,
                  )
                : new Uint8Array([0x25, 0x50, 0x44, 0x46]),
            ),
        },
      }) as unknown as RunContext;

    const okRes = await readWyWamMunicipal(makeCtx(true), {
      readPdf: () => Promise.resolve([samplePage]),
    });
    expect(okRes.kind).toBe('ok');
    if (okRes.kind === 'ok') {
      expect(okRes.rows[0]?.sourceUrl).toBe(discoveredUrl);
    }
    expect(fetchedUrls).toEqual([WY_WAM_DIRECTORY_INDEX_URL, discoveredUrl]);

    fetchedUrls.length = 0;
    const fallbackRes = await readWyWamMunicipal(makeCtx(false), {
      readPdf: () => Promise.resolve([samplePage]),
    });
    expect(fallbackRes.kind).toBe('ok');
    if (fallbackRes.kind === 'ok') {
      expect(fallbackRes.rows[0]?.sourceUrl).toBe(WY_WAM_PDF_URL);
    }
    expect(fetchedUrls).toEqual([WY_WAM_DIRECTORY_INDEX_URL, WY_WAM_PDF_URL]);
  });
});
