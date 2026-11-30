import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { textSha256 } from '../crawlers/text-store.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  BillTextUnavailable,
  billTextUrl,
  billXmlToText,
  loadBillText,
  sessionOfDate,
} from './govinfo-text.ts';

const DIR = join(import.meta.dirname, '__fixtures__', 'govinfo');

afterEach(async () => {
  await removeStateDirs();
});

async function sample(name: string): Promise<string> {
  return Buffer.from((await readSavedSample(join(DIR, name))).bytes).toString('utf8');
}

const FIXTURE_BILL = `<?xml version="1.0"?>
<bill><metadata><dublinCore><dc:title>Fixture metadata</dc:title></dublinCore></metadata>
<form><official-title>To make fixture appropriations.</official-title></form>
<legis-body>
<division><enum>A</enum><header>Fixture Agriculture Appropriations</header>
<title><enum>I</enum><header>Fixture Programs</header>
<section><enum>101.</enum><text>Fixture text one.</text></section></title>
<title><enum>II</enum><header>Fixture Services</header>
<section><enum>201.</enum><text>Fixture   text
two.</text></section></title></division>
<division><enum>B</enum><header>Fixture Defense Appropriations</header>
<section><enum>101.</enum><text>Fixture text three, inserting:</text>
<quoted-block><title><enum>IX</enum><header>Fixture Quoted Title</header>
<section><enum>901.</enum><text>Quoted fixture text.</text></section></title></quoted-block></section>
</division>
</legis-body></bill>`;

describe('GovInfo bill text', () => {
  it('bill XML becomes text with block breaks', async () => {
    const xml = await sample('BILLS-119hr1834eh.xml');
    const { text, divisions, titleHeadings } = billXmlToText(xml);
    expect(text).not.toMatch(/<[a-z/!?]/i);
    expect(text).toBe(text.normalize('NFC'));
    expect(text).not.toContain('\n\n');
    expect(text).toContain('To advance policy priorities that will break the gridlock.');
    expect(text).toContain('Extension of enhanced premium tax credit');
    // At least one line per section.
    const sections = (xml.match(/<section\b/g) ?? []).length;
    expect(sections).toBeGreaterThan(0);
    expect(text.split('\n').length).toBeGreaterThanOrEqual(sections);
    // Inline elements stay inside their line, with single spaces.
    expect(text).toContain(
      'in the heading, by striking through 2025 and inserting through 2028, and',
    );
    expect(text).not.toContain('Pursuant to Title 17');
    expect(divisions).toEqual([]);
    expect(titleHeadings).toBe(0);
  });

  it('division headings are written as lines', () => {
    const { text, divisions } = billXmlToText(FIXTURE_BILL);
    const lines = text.split('\n');
    expect(lines).toContain('DIVISION A\u2014Fixture Agriculture Appropriations');
    expect(lines).toContain('DIVISION B\u2014Fixture Defense Appropriations');
    expect(divisions.map((division) => division.heading)).toEqual([
      'DIVISION A\u2014Fixture Agriculture Appropriations',
      'DIVISION B\u2014Fixture Defense Appropriations',
    ]);
    expect(divisions[0]?.text.startsWith('DIVISION A\u2014')).toBe(true);
    expect(divisions[0]?.text).toContain('Fixture text two.');
    expect(divisions[0]?.text).not.toContain('Fixture text three');
    expect(divisions[1]?.text).toContain('Quoted fixture text.');
    expect(text).not.toContain('Fixture metadata');
    expect(lines[0]).toBe('To make fixture appropriations.');
  });

  it('title headings are counted', () => {
    const plain = billXmlToText(
      `<bill><legis-body><title><enum>I</enum><header>Fixture One</header><section><text>a</text></section></title>` +
        `<title><enum>II</enum><header>Fixture Two</header><section><text>b</text></section></title></legis-body></bill>`,
    );
    expect(plain.titleHeadings).toBe(2);
    expect(plain.text.split('\n')).toEqual([
      'TITLE I\u2014Fixture One',
      'a',
      'TITLE II\u2014Fixture Two',
      'b',
    ]);
    // Titles inside a division or a quoted block are not counted.
    const fixture = billXmlToText(FIXTURE_BILL);
    expect(fixture.titleHeadings).toBe(0);
    expect(fixture.text).toContain('TITLE IX\u2014Fixture Quoted Title');
  });

  it('the enrolled continuing resolution has four divisions', async () => {
    const { divisions, text } = billXmlToText(await sample('BILLS-119hr6500enr.xml'));
    expect(divisions.map((division) => division.heading)).toEqual([
      'DIVISION A\u2014CONTINUING APPROPRIATIONS ACT, 2027',
      'DIVISION B\u2014Authorizing extensions',
      'DIVISION C\u2014Surface Transportation Extension Act of 2026',
      'DIVISION D\u2014Department of Veterans Affairs extenders',
    ]);
    // The table of contents names the divisions too, but only the division elements split.
    expect(text).toContain('Division A\u2014Continuing Appropriations Act, 2027');
    expect(divisions.map((division) => division.text).join('\n').length).toBeLessThan(text.length);
    expect(text).not.toMatch(/<[a-z/!?]/i);
  });

  it('sessionOfDate', () => {
    expect(sessionOfDate(118, '2023-11-02')).toBe(1);
    expect(sessionOfDate(118, '2024-03-01')).toBe(2);
    expect(sessionOfDate(119, '2025-01-03')).toBe(1);
    expect(sessionOfDate(119, '2026-01-08')).toBe(2);
  });

  it('loadBillText fetches the version, stores the text and returns its hash', async () => {
    const xml = await sample('BILLS-119hr1834eh.xml');
    const url = billTextUrl(119, 2, 'hr', 1834, 'eh');
    expect(url).toBe('https://www.govinfo.gov/bulkdata/BILLS/119/2/hr/BILLS-119hr1834eh.xml');
    const bucket = createMemoryBucket();
    const { fetcher, transport } = await makeFetcher({
      bucket,
      handler: (_req, target) =>
        target.pathname === '/robots.txt'
          ? robotsAnswer(target)
          : target.href === url
            ? { status: 200, headers: { 'content-type': 'text/xml' }, body: xml }
            : { status: 404, body: 'none' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-11-30T12:00:00.000Z') });
    const loaded = await loadBillText(ctx, {
      congress: 119,
      type: 'hr',
      number: 1834,
      code: 'eh',
      versionDate: '2026-01-08',
    });
    expect(loaded.url).toBe(url);
    expect(loaded.textSha256).toBe(textSha256(loaded.text));
    const stored = await bucket.getBytes(bucketKeys.textCache(loaded.textSha256));
    expect(stored).not.toBeNull();
    expect(gunzipSync(stored ?? new Uint8Array()).toString('utf8')).toBe(loaded.text);
    expect(transport.pages().map((req) => req.path)).toEqual([
      '/bulkdata/BILLS/119/2/hr/BILLS-119hr1834eh.xml',
    ]);

    await expect(
      loadBillText(ctx, {
        congress: 119,
        type: 'hr',
        number: 1,
        code: 'enr',
        versionDate: '2025-07-04',
      }),
    ).rejects.toThrow(BillTextUnavailable);
  });
});
