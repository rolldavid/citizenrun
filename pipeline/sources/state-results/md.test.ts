import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  MD_LAYOUTS,
  MD_SOURCES,
  SOURCE,
  SOURCE_IDS,
  mdDataPageUrls,
  mdPartDate,
  mdPartLink,
  mdPrimaryDate,
  parseMdText,
} from './md.ts';
import { decodeText } from './read.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StateResultsSource } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-2/md');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string, district: string | null = null) {
  const found = list.find((t) => t.contestName === name && t.districtText === district);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, number, boolean][] {
  return t.candidates.map((c) => [c.name, c.votes, c.writeIn]);
}

function part(id: string): StateResultsSource {
  const found = MD_SOURCES.find((source) => source.id === id);
  if (found === undefined) throw new Error(`no part ${id}`);
  return found;
}

const GENERAL = part('md-sbe-results');
const DEMOCRATIC = part('md-sbe-results-dem');
const NONPARTISAN = part('md-sbe-results-np');

describe('md-sbe-results parse', () => {
  it('reads the 2022 general: county contests, and a statewide contest joined over its counties', async () => {
    const list = await GENERAL.parse((await sample('GG22_AllPrecincts.csv')).bytes, '2022-11-08');
    // Hand-checked against the file: every precinct's five vote columns summed.
    expect(list.map((t) => t.contestName)).toEqual([
      'Board of Education',
      'County Commissioner',
      'Governor / Lt. Governor',
      'Mayor of Cumberland',
    ]);
    const governor = find(list, 'Governor / Lt. Governor');
    // Allegany's and Caroline's rows name the same candidates, so they are one contest.
    expect(governor).toMatchObject({ jurisdictionText: null, partyText: null, writeInTotal: 41 });
    expect(votes(governor)).toEqual([
      ['Dan Cox and Gordana Schifanelli', 21014, false],
      ['David Harding and Cathy White', 431, false],
      ['David Lashar and Christiana Logansmith', 480, false],
      ['Kyle Sefcik and Katie Lee', 4, true],
      ['Nancy Wallace and Patrick Elder', 213, false],
      ['Wes Moore and Aruna Miller', 10243, false],
    ]);
    const board = find(list, 'Board of Education');
    expect(board).toMatchObject({
      jurisdictionText: 'Allegany County',
      magnitude: null,
      writeInTotal: 123,
    });
    expect(votes(board)).toEqual([
      ['Bob Farrell', 9230, false],
      ['David A. Bohn', 9678, false],
      ['Janet Heavner', 7488, false],
      ['Linda M. Widmyer', 7837, false],
      ['Lori D. Lepley', 8569, false],
      ['Meggin Miller', 4874, false],
    ]);
    expect(votes(find(list, 'Mayor of Cumberland'))).toEqual([['Raymond M. Morriss', 4250, false]]);
    expect(
      find(list, 'County Commissioner').candidates.find((c) => c.name === 'Dave Caporale'),
    ).toMatchObject({ votes: 15325, partyText: 'REP' });
  });

  it('a retention vote, with votes against, is no candidate contest', async () => {
    const { bytes } = await sample('GG22_AllPrecincts.csv');
    expect(decodeText(bytes)).toContain('"Judge Spec Appeal at Lg"');
    const list = parseMdText(decodeText(bytes), 'general');
    expect(list.some((t) => t.contestName === 'Judge Spec Appeal at Lg')).toBe(false);
  });

  it('reads the file as published, with CRLF line ends and a space after each line', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes);
    // The saved file's lines end `" ` before the line end, as the published file's do.
    expect(text.split('\n', 1)[0]).toMatch(/" $/u);
    expect(parseMdText(text.replaceAll('\n', '\r\n'), 'general')).toEqual(
      parseMdText(text, 'general'),
    );
  });

  it('reads a party primary with its party', async () => {
    const list = await DEMOCRATIC.parse(
      (await sample('GP22_AllPrecinctsDemocratic.csv')).bytes,
      '2022-07-19',
    );
    expect(list).toHaveLength(2);
    const commissioner = find(list, 'County Commissioner', '01');
    expect(commissioner).toMatchObject({
      jurisdictionText: 'Allegany County',
      partyText: 'Democratic',
    });
    expect(votes(commissioner)).toEqual([['Anthony M. Joseph', 2286, false]]);
    const governor = find(list, 'Governor / Lt. Governor');
    expect(governor.candidates).toHaveLength(10);
    expect(governor.candidates.find((c) => c.name === 'Wes Moore and Aruna Miller')?.votes).toBe(
      520,
    );
  });

  it('reads the non-partisan primary ballot without a party', async () => {
    const list = await NONPARTISAN.parse(
      (await sample('GP22_AllPrecinctsNon-partisian.csv')).bytes,
      '2022-07-19',
    );
    const board = find(list, 'Board of Education');
    expect(board.partyText).toBeNull();
    expect(board.candidates.map((c) => [c.name, c.votes])).toContainEqual([
      'Keesha Marie McClellan',
      1351,
    ]);
  });

  it('reads the 2020 general by its total column, the county named from its code', async () => {
    const list = await GENERAL.parse(
      (await sample('All_By_Precinct_2020_General.csv')).bytes,
      '2020-11-03',
    );
    const president = find(list, 'President - Vice Pres');
    expect(president).toMatchObject({ jurisdictionText: 'Allegany County', writeInTotal: 94 });
    expect(votes(president).filter(([, , writeIn]) => !writeIn)).toEqual([
      ['Donald J. Trump', 20886, false],
      ['Howie Gresham Hawkins', 120, false],
      ['Jerome M. Segal', 39, false],
      ['Jo Jorgensen', 308, false],
      ['Joe Biden', 9158, false],
    ]);
    expect(president.candidates.find((c) => c.name === 'Albert Raley')).toMatchObject({
      votes: 18,
      writeIn: true,
    });
    expect(find(list, 'Board of Education').writeInTotal).toBe(273);
  });

  it('an unknown header fails', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes).replace(
      '"Office Name"',
      '"Contest"',
    );
    expect(() => parseMdText(text, 'general')).toThrow(ResultsFormatError);
  });

  it('malformed file', async () => {
    const text = decodeText((await sample('GG22_AllPrecincts.csv')).bytes);
    await expect(
      GENERAL.parse(new TextEncoder().encode(text.slice(0, 5000)), '2022-11-08'),
    ).rejects.toThrow(ResultsFormatError);
  });

  it('the layouts are the saved files’ headers', async () => {
    const headers = await Promise.all(
      [
        'GG22_AllPrecincts.csv',
        'GP22_AllPrecinctsDemocratic.csv',
        'All_By_Precinct_2020_General.csv',
      ].map(async (file) => {
        const [line] = decodeText((await sample(file)).bytes).split('\n');
        return (line ?? '').trim().replaceAll('"', '').split(',');
      }),
    );
    expect(headers).toEqual(MD_LAYOUTS.map((layout) => layout.header));
  });
});

describe('md-sbe-results data pages', () => {
  it('each part has its file on the year’s data page', async () => {
    const page = await sample('election_data-2022.html');
    const html = decodeText(page.bytes);
    expect(page.url).toBe(mdDataPageUrls(2022)[0]);
    expect(mdPartLink(html, page.url, 'general')).toBe((await sample('GG22_AllPrecincts.csv')).url);
    expect(mdPartLink(html, page.url, 'democratic')).toBe(
      (await sample('GP22_AllPrecinctsDemocratic.csv')).url,
    );
    expect(mdPartLink(html, page.url, 'nonpartisan')).toBe(
      (await sample('GP22_AllPrecinctsNon-partisian.csv')).url,
    );
    expect(mdPartLink(html, page.url, 'republican')).toMatch(/GP22_AllPrecinctsRepublican\.csv$/u);
    expect(mdPartLink('<html><body></body></html>', page.url, 'general')).toBeNull();
  });

  it('the primary is the rules module’s, and the parts read from 2020 on', () => {
    expect(mdPrimaryDate(2022)).toBe('2022-07-19');
    expect(mdPrimaryDate(2020)).toBe('2020-06-02');
    expect(mdPartDate('general', 2024)).toBe('2024-11-05');
    expect(mdPartDate('democratic', 2024)).toBe('2024-05-14');
    expect(mdPartDate('general', 2018)).toBeNull();
    expect(mdPartDate('general', 2023)).toBeNull();
  });

  it('downloads a part through the fetch layer, the data page read once', async () => {
    const page = await sample('election_data-2022.html');
    const general = await sample('GG22_AllPrecincts.csv');
    const democratic = await sample('GP22_AllPrecinctsDemocratic.csv');
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === page.url) return { kind: 'body', contentType: 'text/html', body: page.bytes };
      if (url === general.url)
        return { kind: 'body', contentType: 'text/csv', body: general.bytes };
      if (url === democratic.url) {
        return { kind: 'body', contentType: 'text/csv', body: democratic.bytes };
      }
      return undefined;
    }, new Date('2026-12-14T12:00:00.000Z'));
    expect(await GENERAL.listDates(ctx)).toEqual([
      '2020-11-03',
      '2022-11-08',
      '2024-11-05',
      '2026-11-03',
    ]);
    expect(await GENERAL.fetchDate(ctx, '2022-11-08', null)).toMatchObject({
      date: '2022-11-08',
      url: general.url,
    });
    expect(await DEMOCRATIC.fetchDate(ctx, '2022-07-19', null)).toMatchObject({
      url: democratic.url,
    });
    // A date that is not the part's asks for nothing.
    expect(await DEMOCRATIC.fetchDate(ctx, '2022-11-08', null)).toBeNull();
    expect(await GENERAL.fetchDate(ctx, '2022-02-01', null)).toBeNull();
    expect(fetcher.requests.map((r) => [r.mode, r.url])).toEqual([
      ['fetch', page.url],
      ['download', general.url],
      ['download', democratic.url],
    ]);
  });

  it('is Maryland’s export, in four parts read through the inventory', () => {
    expect(SOURCE).toBe(GENERAL);
    expect(MD_SOURCES.map((source) => source.id)).toEqual([...SOURCE_IDS]);
    for (const source of MD_SOURCES) {
      expect(source).toMatchObject({
        state: 'MD',
        status: 'export',
        resolver: 'inventory',
        certifiedLabel: null,
      });
    }
  });
});
