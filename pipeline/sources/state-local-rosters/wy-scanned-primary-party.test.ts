import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { crawlRegistriesDir, TermsDecisionsFileSchema } from '../../crawl/registry-schema.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { readYamlFile } from '../../lib/yaml.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  SOURCE_IDS,
  WY_ALBANY_PRECINCT_COMMITTEE,
  WY_SCANNED_PRIMARY_PARTY_SOURCES,
  WY_TERMS_REFUSED_COUNTIES,
  parseAlbanyWyPrimaryLines,
  parseFremontWyPrimaryLines,
  parseHotSpringsWyPrimaryLines,
  parseWashakieWyPrimaryLines,
  parseWestonWyPrimaryLines,
  readWyAlbanyPrecinctCommittee,
  wyScannedPrimaryPeriod,
} from './wy-scanned-primary-party.ts';

const DAY = '2026-12-27';

afterEach(removeStateDirs);

describe('Wyoming scanned August 2026 primary precinct committee readers', () => {
  it('registers SOURCE_IDS, enforces W.S. 22-4-101(e) period bounds, and honors Big Horn terms refusal', async () => {
    expect(WY_SCANNED_PRIMARY_PARTY_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(WY_TERMS_REFUSED_COUNTIES).toContain('Big Horn');
    expect(wyScannedPrimaryPeriod('2026-08-25')).toBe(true);
    expect(wyScannedPrimaryPeriod('2026-12-27')).toBe(true);
    expect(wyScannedPrimaryPeriod('2026-08-18')).toBe(false);
    expect(wyScannedPrimaryPeriod('2029-01-02')).toBe(false);

    const decisions = await readYamlFile(
      join(crawlRegistriesDir(), 'terms-decisions.yaml'),
      TermsDecisionsFileSchema,
    );
    expect(decisions.find((d) => d.host === 'www.bighorncountywy.gov')?.decision).toBe('refuse');
  });

  it('parses Albany OCR fixture, skips Candidate Withdrew, and holds incomplete missing-vote contests open', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wy-albany-precinct-committee.txt'),
    );
    const read = parseAlbanyWyPrimaryLines(
      new TextDecoder().decode(bytes).split('\n'),
      meta.url,
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.counts.unread).toBe(1);
    expect(
      read.rows.map((r) => [
        r.party,
        r.seat,
        r.officeTitle,
        r.holder?.full,
        r.termStart,
        r.termEnd,
      ]),
    ).toEqual([
      [
        'republican',
        'Precinct 13-2',
        'Precinct Committeeman',
        'Alex Example',
        '2027-01-04',
        '2029-01-01',
      ],
      [
        'republican',
        'Precinct 14-0',
        'Precinct Committeeman',
        'Casey Winner',
        '2027-01-04',
        '2029-01-01',
      ],
      [
        'republican',
        'Precinct 14-0',
        'Precinct Committeeman',
        'Jordan Sample',
        '2027-01-04',
        '2029-01-01',
      ],
    ]);
    expect(JSON.stringify(read.rows)).not.toContain('Withdrew');
    expect(JSON.stringify(read.rows)).not.toContain('Droppedvotes');
  });

  it('parses Fremont OCR fixture with PCT CM/CW headings and clerk checkmarks after percentages', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wy-fremont-precinct-committee.txt'),
    );
    const read = parseFremontWyPrimaryLines(
      new TextDecoder().decode(bytes).split('\n'),
      meta.url,
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.party, r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['democratic', 'Precinct 3-1', 'Precinct Committeeman', 'Taylor Sample'],
      ['republican', 'Precinct 1-1', 'Precinct Committeewoman', 'Karen Example'],
    ]);
  });

  it('parses Washakie OCR fixture for top-N Vote For 2 and holds write-in-only contests open', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wy-washakie-precinct-committee.txt'),
    );
    const read = parseWashakieWyPrimaryLines(
      new TextDecoder().decode(bytes).split('\n'),
      meta.url,
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.unread).toBe(1);
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Precinct 5-1', 'Gary Sample'],
      ['Precinct 5-1', 'Roger Example'],
    ]);
  });

  it('parses Hot Springs OCR fixture for PCM/PCW headings and stops before trailing nonpartisan contests', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wy-hot-springs-precinct-committee.txt'),
    );
    const read = parseHotSpringsWyPrimaryLines(
      new TextDecoder().decode(bytes).split('\n'),
      meta.url,
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.party, r.seat, r.officeTitle, r.holder?.full])).toEqual([
      ['democratic', 'Precinct 1-2', 'Precinct Committeewoman', 'Dana Demwinner'],
      ['republican', 'Precinct 1-1', 'Precinct Committeeman', 'Chuck Sample'],
      ['republican', 'Precinct 1-1', 'Precinct Committeeman', 'Jerry Example'],
    ]);
    expect(JSON.stringify(read.rows)).not.toContain('Towncouncillor');
  });

  it('parses structured Weston vision-OCR fixture and rejects scrambled rotated horizontal OCR', async () => {
    const { bytes, meta } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wy-weston-precinct-committee.txt'),
    );
    const read = parseWestonWyPrimaryLines(
      new TextDecoder().decode(bytes).split('\n'),
      meta.url,
      DAY,
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Precinct 1-1', 'Alex Example'],
      ['Precinct 1-1', 'Jordan Sample'],
    ]);

    const scrambled = parseWestonWyPrimaryLines(
      [
        '2026 - Primary Election Precinct Summary',
        'Weston County',
        'August 18, 2026',
        'REP PCT COMMITTEEMAN REPUBLICAN 1-1',
        'VOTE FOR 2',
        'TED ERTMAN B HOFFMAN KENNETH (KEN) 12',
        'Totals 166',
      ],
      meta.url,
      DAY,
    );
    expect(scrambled.kind).toBe('format');
  });

  it('streams scanned PDFs transiently and delegates to ocrLines while returning format when image-only without OCR', async () => {
    const pdfStub = Buffer.from('%PDF-1.4\n%%EOF\n', 'ascii');
    const { bucket, fetcher } = await makeFetcher({
      handler(_req, target) {
        if (target.pathname === '/robots.txt') return robotsAnswer(target);
        return { status: 200, headers: { 'content-type': 'application/pdf' }, body: pdfStub };
      },
    });
    try {
      const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
      const withOcr = await readWyAlbanyPrecinctCommittee(ctx, {
        ocrLines: () =>
          Promise.resolve([
            'Summary Results Report OFFICIAL RESULTS',
            'August 18, 2026 Albany County, Wyoming',
            'REP PRECINCT COMMITTEEMAN 13-2',
            'Vote For 1',
            'ALEX EXAMPLE 40 53.33%',
            'Write-In Totals 2 2.67%',
            'Contest Totals 75 100.00%',
          ]),
      });
      expect(withOcr.kind).toBe('ok');
      if (withOcr.kind === 'ok') {
        expect(withOcr.rows).toHaveLength(1);
        expect(withOcr.rows[0]?.directory).toBe(WY_ALBANY_PRECINCT_COMMITTEE.key);
      }

      const withoutOcr = await readWyAlbanyPrecinctCommittee(ctx, {
        pdfItems: () => Promise.resolve([[]]),
      });
      expect(withoutOcr.kind).toBe('format');
    } finally {
      await fetcher.close();
    }
  });
});
