import { Readable } from 'node:stream';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { textSha256 } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { toTempFile } from '../lib/zip.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import type { FakeAnswer } from './__fixtures__/zz-fake-fetcher.ts';
import {
  extractIndianaSectionText,
  groundIndianaCodeItems,
  groundIndianaCodeItemsFromZip,
  indexIndianaCodeZip,
  indianaCodeZipCandidateUrls,
  isIndianaCodeUrl,
  normalizeCodeSegment,
  parseIndianaCodeCitations,
  parseIndianaCodeUrl,
  parseIndianaCodeZipEntryName,
} from './in-code-zip.ts';
import type { IndianaGroundItem } from './in-code-zip.ts';

const CHECKED_AT = '2026-12-25T00:00:00.000Z';

function buildFixtureZip(): Uint8Array {
  return storedZip([
    {
      name: '2026-Indiana-Code-html/Title_36/Article_3/Chapter_3.html',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h1>Title 36. Local Government — Article 3. Government of Indianapolis and Marion County — Chapter 3. Executive</h1>
          <div class="section">
            <h2>IC 36-3-3-2 Executive; election; qualifications; term of office</h2>
            <p>Sec. 2. (a) A mayor, who is the executive of both the consolidated city and the county, shall be elected under IC 3-10-6 by the voters of the whole county.</p>
            <p>(c) The term of office of an executive is four (4) years, beginning at noon on January 1 after election and continuing until a successor is elected and qualified.</p>
          </div>
          <div class="section">
            <h2>IC 36-3-3-3 Executive; residency; vacancy</h2>
            <p>Sec. 3. The executive must reside in the consolidated city for at least one (1) year before taking office.</p>
          </div>
        </body></html>`,
      ),
    },
    {
      name: '2026-Indiana-Code-html/Title_36/Article_7.5/Chapter_2.html',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h2>IC 36-7.5-2-3 Development board; membership</h2>
          <p>Sec. 3. (a) The development authority is governed by the development board appointed under this section.</p>
          <p>(b) Except as provided in subsection (e), the development board is composed of the following members: (1) Two (2) members appointed by the governor.</p>
        </body></html>`,
      ),
    },
    {
      name: '2026-Indiana-Code-html/Title_20/Article_23/Chapter_4.html',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h2>IC 20-23-4-27 Governing body; number of members</h2>
          <p>Sec. 27. A community school corporation governing body must consist of: (A) three (3); (B) five (5); or (C) seven (7) members.</p>
        </body></html>`,
      ),
    },
    {
      name: '2026-Indiana-Code-html/Title_8/Article_1/Chapter_2.2.htm',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h2>IC 8-1-2.2-8 Joint agency; creation</h2>
          <p>Sec. 8. (a) The governing bodies of two (2) or more municipalities may, by resolution or ordinance, determine that it is in their best interests to create a joint agency.</p>
        </body></html>`,
      ),
    },
    {
      name: '2026-Indiana-Code-html/Title_14/Article_33/Chapter_5.html',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h2>IC 14-33-5-2 Election of directors</h2>
          <p>Sec. 2. (a) Except as provided in subsection (c), to be elected an individual must receive a plurality of the votes of the freeholders of the district who are present and voting.</p>
        </body></html>`,
      ),
    },
    {
      name: 'IC_36-5-2-4.2.html',
      data: Buffer.from(
        `<!doctype html><html><body>
          <h2>IC 36-5-2-4.2 Town legislative body; number of members</h2>
          <p>Sec. 4.2. A town legislative body must have at least three (3) and not more than seven (7) members.</p>
        </body></html>`,
      ),
    },
    {
      name: 'README.txt',
      data: Buffer.from('Indiana Code HTML Archive'),
    },
  ]);
}

function makeItem(
  path: string,
  source_url: string,
  citation: string,
  quote: string,
): IndianaGroundItem {
  return { path, node: { source_url, citation, quote } };
}

describe('in-code-zip: URL, citation, and entry parsing', () => {
  it('normalizes numeric and decimal code segments without losing precision', () => {
    expect(normalizeCodeSegment('05')).toBe('5');
    expect(normalizeCodeSegment('07.5')).toBe('7.5');
    expect(normalizeCodeSegment('36')).toBe('36');
    expect(normalizeCodeSegment('00')).toBe('0');
  });

  it('recognizes iga.in.gov portal shell URLs and direct HTML ZIP URLs, and ignores PDFs', () => {
    expect(parseIndianaCodeUrl('https://iga.in.gov/laws/2026/ic/titles/36')).toEqual({
      kind: 'portal',
      year: 2026,
      title: '36',
      article: null,
      chapter: null,
      section: null,
    });
    expect(
      parseIndianaCodeUrl(
        'https://iga.in.gov/laws/2026/ic/titles/36/articles/3/chapters/3/sections/2',
      ),
    ).toEqual({
      kind: 'portal',
      year: 2026,
      title: '36',
      article: '3',
      chapter: '3',
      section: '2',
    });
    expect(parseIndianaCodeUrl('https://iga.in.gov/laws/2026/ic/titles/36#36-3-3-2')).toEqual({
      kind: 'portal',
      year: 2026,
      title: '36',
      article: '3',
      chapter: '3',
      section: '2',
    });
    expect(parseIndianaCodeUrl('https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip')).toEqual({
      kind: 'zip',
      year: 2026,
      title: null,
      article: null,
      chapter: null,
      section: null,
    });
    expect(isIndianaCodeUrl('https://iga.in.gov/ic/2026/Title_4/Article_2/Chapter_1.pdf')).toBe(
      false,
    );
    expect(isIndianaCodeUrl('https://www.in.gov/sos/elections/files/guide.pdf')).toBe(false);
    expect(isIndianaCodeUrl('http://iga.in.gov/laws/2026/ic/titles/36')).toBe(false);
  });

  it('parses IC and Ind. Code citations including decimal articles, chapters, and sections', () => {
    expect(parseIndianaCodeCitations('IC 36-3-3-2(c)')).toEqual([
      { title: '36', article: '3', chapter: '3', section: '2', normalized: 'IC 36-3-3-2' },
    ]);
    expect(parseIndianaCodeCitations('IC 36-7.5-2-3(a)')).toEqual([
      { title: '36', article: '7.5', chapter: '2', section: '3', normalized: 'IC 36-7.5-2-3' },
    ]);
    expect(parseIndianaCodeCitations('IC 8-1-2.2-8(a)')).toEqual([
      { title: '8', article: '1', chapter: '2.2', section: '8', normalized: 'IC 8-1-2.2-8' },
    ]);
    expect(parseIndianaCodeCitations('Ind. Code § 36-5-2-4.2')).toEqual([
      { title: '36', article: '5', chapter: '2', section: '4.2', normalized: 'IC 36-5-2-4.2' },
    ]);
    expect(parseIndianaCodeCitations('IC 05-01-04-02; Ind. Code § 20-23-4-27')).toEqual([
      { title: '5', article: '1', chapter: '4', section: '2', normalized: 'IC 5-1-4-2' },
      { title: '20', article: '23', chapter: '4', section: '27', normalized: 'IC 20-23-4-27' },
    ]);
  });

  it('tries year + 1 from June onward before falling back to the cited year', () => {
    expect(
      indianaCodeZipCandidateUrls(
        'https://iga.in.gov/laws/2026/ic/titles/36',
        new Date('2026-04-15T00:00:00.000Z'),
      ),
    ).toEqual(['https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip']);

    expect(
      indianaCodeZipCandidateUrls(
        'https://iga.in.gov/laws/2026/ic/titles/36',
        new Date('2026-07-01T00:00:00.000Z'),
      ),
    ).toEqual([
      'https://iga.in.gov/ic/2027/2027-Indiana-Code-html.zip',
      'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip',
    ]);
  });

  it('parses hierarchical and flat ZIP entry paths cleanly', () => {
    expect(
      parseIndianaCodeZipEntryName('2026-Indiana-Code-html/Title_36/Article_7.5/Chapter_2.html'),
    ).toEqual({
      name: '2026-Indiana-Code-html/Title_36/Article_7.5/Chapter_2.html',
      title: '36',
      article: '7.5',
      chapter: '2',
      section: null,
    });
    expect(parseIndianaCodeZipEntryName('Title_05/Article_01/Chapter_04/Section_2.htm')).toEqual({
      name: 'Title_05/Article_01/Chapter_04/Section_2.htm',
      title: '5',
      article: '1',
      chapter: '4',
      section: '2',
    });
    expect(parseIndianaCodeZipEntryName('IC_36-5-2-4.2.html')).toEqual({
      name: 'IC_36-5-2-4.2.html',
      title: '36',
      article: '5',
      chapter: '2',
      section: '4.2',
    });
    expect(parseIndianaCodeZipEntryName('36.html')).toEqual({
      name: '36.html',
      title: '36',
      article: null,
      chapter: null,
      section: null,
    });
    expect(parseIndianaCodeZipEntryName('2026-Indiana-Code-html/03.html')).toEqual({
      name: '2026-Indiana-Code-html/03.html',
      title: '3',
      article: null,
      chapter: null,
      section: null,
    });
    expect(parseIndianaCodeZipEntryName('README.txt')).toBeNull();
  });

  it('isolates a single cited section inside a chapter extract', () => {
    const chapter = [
      'IC 36-3-3-2 Executive',
      'Sec. 2. (c) The term of office of an executive is four (4) years.',
      'IC 36-3-3-3 Residency',
      'Sec. 3. The executive must reside in the consolidated city.',
    ].join('\n');
    const sec2 = extractIndianaSectionText(chapter, {
      title: '36',
      article: '3',
      chapter: '3',
      section: '2',
      normalized: 'IC 36-3-3-2',
    });
    expect(sec2).toContain('four (4) years');
    expect(sec2).not.toContain('must reside');
  });
});

describe('in-code-zip: streaming ZIP indexing and grounding', () => {
  it('grounds quotes across hierarchical, decimal, flat, and title-only citations and stores text', async () => {
    const zipBytes = buildFixtureZip();
    const temp = await toTempFile(Readable.from([Buffer.from(zipBytes)]), '.zip');
    const bucket = createMemoryBucket();
    try {
      const index = await indexIndianaCodeZip(temp.path);
      expect(index.allHtmlEntries).toHaveLength(6);
      expect(index.byChapter.get('36-3-3')).toEqual([
        '2026-Indiana-Code-html/Title_36/Article_3/Chapter_3.html',
      ]);
      expect(index.bySection.get('36-5-2-4.2')).toEqual(['IC_36-5-2-4.2.html']);

      const items: IndianaGroundItem[] = [
        makeItem(
          'municipal.mayor.term_years',
          'https://iga.in.gov/laws/2026/ic/titles/36',
          'IC 36-3-3-2(c)',
          'The term of office of an executive is four (4) years, beginning at noon on January 1 after election and continuing until a successor is elected and qualified.',
        ),
        makeItem(
          'special.dev_board.enabling',
          'https://iga.in.gov/laws/2026/ic/titles/36',
          'IC 36-7.5-2-3(a)',
          'The development authority is governed by the development board appointed under this section.',
        ),
        makeItem(
          'schools.board.legal_sizes',
          'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip',
          'Ind. Code § 20-23-4-27',
          '(A) three (3); (B) five (5); or (C) seven (7)',
        ),
        makeItem(
          'special.joint_agency.enabling',
          'https://iga.in.gov/laws/2026/ic/titles/8',
          'IC 8-1-2.2-8(a)',
          'The governing bodies of two (2) or more municipalities may, by resolution or ordinance, determine that it is in their best interests to create a joint agency.',
        ),
        makeItem(
          'municipal.town.legal_sizes',
          'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip',
          'Ind. Code § 36-5-2-4.2',
          'at least three (3) and not more than seven (7)',
        ),
        // Missing citation falls back to scanning Title 14 from the URL
        makeItem(
          'special.conservancy.elected',
          'https://iga.in.gov/laws/2026/ic/titles/14',
          '',
          'Except as provided in subsection (c), to be elected an individual must receive a plurality of the votes of the freeholders of the district',
        ),
        // Wrong quote does not ground
        makeItem(
          'municipal.mayor.wrong_quote',
          'https://iga.in.gov/laws/2026/ic/titles/36',
          'IC 36-3-3-2(c)',
          'The term of office of an executive is six (6) years.',
        ),
      ];

      const marks = await groundIndianaCodeItemsFromZip(temp.path, items, {
        checkedAt: CHECKED_AT,
        bucket,
      });

      expect(marks['municipal.mayor.term_years']).toMatchObject({
        grounded: true,
        checked_at: CHECKED_AT,
        reason: 'grounded',
      });
      expect(marks['special.dev_board.enabling']?.grounded).toBe(true);
      expect(marks['schools.board.legal_sizes']?.grounded).toBe(true);
      expect(marks['special.joint_agency.enabling']?.grounded).toBe(true);
      expect(marks['municipal.town.legal_sizes']?.grounded).toBe(true);
      expect(marks['special.conservancy.elected']?.grounded).toBe(true);
      expect(marks['municipal.mayor.wrong_quote']).toMatchObject({
        grounded: false,
        checked_at: CHECKED_AT,
        reason: 'not_found',
      });

      // Grounded text was stored in the bucket's text cache and matches its sha256
      const sha = marks['municipal.mayor.term_years']?.text_sha256;
      expect(sha).toMatch(/^[0-9a-f]{64}$/);
      if (sha !== null && sha !== undefined) {
        const stored = await bucket.getBytes(bucketKeys.textCache(sha));
        expect(stored).not.toBeNull();
        if (stored !== null) {
          const decoded = gunzipSync(stored).toString('utf8');
          expect(textSha256(decoded)).toBe(sha);
          expect(decoded).toContain('four (4) years');
        }
      }
    } finally {
      await temp.remove();
    }
  });
});

describe('in-code-zip: RunContext integration', () => {
  it('fetches the official ZIP once per run, falls back from year + 1 on 404, and preserves citizen URLs', async () => {
    const zipBytes = buildFixtureZip();
    const answers: Record<string, FakeAnswer> = {
      'https://iga.in.gov/ic/2027/2027-Indiana-Code-html.zip': {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      },
      'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip': {
        body: zipBytes,
        contentType: 'application/zip',
      },
    };
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, answers);
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-07-15T12:00:00.000Z'),
    });

    const items: IndianaGroundItem[] = [
      makeItem(
        'mayor.term',
        'https://iga.in.gov/laws/2026/ic/titles/36',
        'IC 36-3-3-2(c)',
        'The term of office of an executive is four (4) years, beginning at noon on January 1 after election and continuing until a successor is elected and qualified.',
      ),
      makeItem(
        'schools.sizes',
        'https://iga.in.gov/laws/2026/ic/titles/20',
        'Ind. Code § 20-23-4-27',
        '(A) three (3); (B) five (5); or (C) seven (7)',
      ),
    ];

    const marks = await groundIndianaCodeItems(ctx, items, { state: 'IN' });
    expect(marks['mayor.term']?.grounded).toBe(true);
    expect(marks['schools.sizes']?.grounded).toBe(true);
    // Tried 2027 first (July >= June), fell back to 2026, fetched only once for both titles.
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      'https://iga.in.gov/ic/2027/2027-Indiana-Code-html.zip',
      'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip',
    ]);

    // Second invocation in the same RunContext reuses the cached ZIP with zero extra fetches.
    const firstItem = items[0];
    if (firstItem === undefined) throw new Error('expected first item');
    const secondMarks = await groundIndianaCodeItems(ctx, [firstItem], { state: 'IN' });
    expect(secondMarks['mayor.term']?.grounded).toBe(true);
    expect(fetcher.requests).toHaveLength(2);
  });

  it('reports refusal or unsupported content type without throwing', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      'https://iga.in.gov/ic/2026/2026-Indiana-Code-html.zip': {
        kind: 'disallowed',
        reason: 'blocked_host',
      },
    });
    const ctx = fixtureContext({
      bucket,
      fetcher,
      now: new Date('2026-03-01T00:00:00.000Z'),
    });

    const marks = await groundIndianaCodeItems(ctx, [
      makeItem(
        'mayor.term',
        'https://iga.in.gov/laws/2026/ic/titles/36',
        'IC 36-3-3-2(c)',
        'four (4) years',
      ),
    ]);
    expect(marks['mayor.term']).toEqual({
      grounded: false,
      checked_at: null,
      text_sha256: null,
      reason: 'refused',
    });
  });

  it('grounds quotes from single-title HTML entries and treats a titleless archive as a fetch error', async () => {
    const singleTitleZip = storedZip([
      {
        name: '36.html',
        data: Buffer.from(
          `<!doctype html><html><body>
            <h2>IC 36-3-3-2 Executive; term</h2>
            <p>Sec. 2. (c) The term of office of an executive is four (4) years.</p>
          </body></html>`,
        ),
      },
    ]);
    const singleTemp = await toTempFile(Readable.from([Buffer.from(singleTitleZip)]), '.zip');
    try {
      const marks = await groundIndianaCodeItemsFromZip(
        singleTemp.path,
        [
          makeItem(
            'mayor.term',
            'https://iga.in.gov/laws/2026/ic/titles/36',
            'IC 36-3-3-2(c)',
            'The term of office of an executive is four (4) years.',
          ),
        ],
        { checkedAt: CHECKED_AT },
      );
      expect(marks['mayor.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    } finally {
      await singleTemp.remove();
    }

    const emptyTitleZip = storedZip([{ name: 'README.txt', data: Buffer.from('empty archive') }]);
    const emptyTemp = await toTempFile(Readable.from([Buffer.from(emptyTitleZip)]), '.zip');
    try {
      const marks = await groundIndianaCodeItemsFromZip(
        emptyTemp.path,
        [
          makeItem(
            'mayor.term',
            'https://iga.in.gov/laws/2026/ic/titles/36',
            'IC 36-3-3-2(c)',
            'The term of office of an executive is four (4) years.',
          ),
        ],
        { checkedAt: CHECKED_AT },
      );
      expect(marks['mayor.term']).toEqual({
        grounded: false,
        checked_at: null,
        text_sha256: null,
        reason: 'fetch_error',
      });
    } finally {
      await emptyTemp.remove();
    }
  });
});
