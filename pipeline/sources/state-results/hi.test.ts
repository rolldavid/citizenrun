import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scriptedRun } from '../dataset.fixtures.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  SOURCE,
  SOURCE_IDS,
  decodeMedia,
  hiChoice,
  hiElectionOf,
  hiMediaUrls,
  hiPrimaryDate,
  hiResults,
  parseHiText,
} from './hi.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally } from './types.ts';

const DIR = join(import.meta.dirname, '../__fixtures__/state-results-2/hi');

async function sample(file: string): Promise<{ bytes: Uint8Array; url: string }> {
  const { bytes, meta } = await readSavedSample(join(DIR, file));
  return { bytes, url: meta.url };
}

function find(list: readonly ContestTally[], name: string): ContestTally {
  const found = list.find((t) => t.contestName === name);
  if (found === undefined) throw new Error(`no contest ${name}`);
  return found;
}

function votes(t: ContestTally): [string, number, string | null][] {
  return t.candidates.map((c) => [c.name, c.votes, c.partyText]);
}

describe('hi-oe-results parse', () => {
  it('reads the 2018 primary: a party’s contest by its title, a county’s by its own', async () => {
    const list = await hiResults.parse(
      (await sample('media-2018-primary.txt')).bytes,
      '2018-08-11',
    );
    // Hand-checked against the file: absentee, early and election-day votes summed over precincts.
    expect(list).toHaveLength(2);
    expect(find(list, 'U.S. Senator')).toMatchObject({
      partyText: 'D',
      jurisdictionText: null,
      magnitude: null,
    });
    expect(votes(find(list, 'U.S. Senator'))).toEqual([['HIRONO, Mazie K.', 201679, null]]);
    const mayor = find(list, 'Mayor, County of Kauai');
    expect(mayor.partyText).toBeNull();
    expect(votes(mayor)).toEqual([
      ['KAWAKAMI, Derek S.K.', 9073, null],
      ['KEKAUALUA, Debra', 171, null],
      ['MO DES, Ana', 96, null],
      ['RAPOZO, Lenny', 1042, null],
      ['RAPOZO, Mel', 4147, null],
      ['YAGO, Clint A., Sr.', 133, null],
      ['YUKIMURA, JoAnn A.', 3727, null],
    ]);
  });

  it('reads the UTF-16 files of 2022 and 2024, with and without a byte order mark', async () => {
    const twentyTwo = await sample('media-2022-general.txt');
    expect(twentyTwo.bytes[0]).not.toBe(0xff);
    expect(votes(find(await hiResults.parse(twentyTwo.bytes, '2022-11-08'), 'Mayor'))).toEqual([
      ['KAWAKAMI, Derek S.K.', 18249, null],
      ['POAI, Michael Roven', 5267, null],
    ]);
    const twentyFour = await sample('media-2024-general.txt');
    expect([twentyFour.bytes[0], twentyFour.bytes[1]]).toEqual([0xff, 0xfe]);
    const list = await hiResults.parse(twentyFour.bytes, '2024-11-05');
    // The ballot question (YES and NO) is no candidate contest.
    expect(list.map((t) => t.contestName)).toEqual(['Mayor', 'President and Vice President']);
    expect(votes(find(list, 'Mayor'))).toEqual([
      ['ALAMEDA, C. Kimo', 44165, null],
      ['ROTH, Mitch', 35560, null],
    ]);
    expect(votes(find(list, 'President and Vice President'))).toEqual([
      ['DE LA CRUZ, Claudia / GARCIA, Karina', 54, 'SL'],
      ['HARRIS, Kamala D. / WALZ, Tim', 7398, 'D'],
      ['OLIVER, Chase / TER MAAT, Mike', 73, 'L'],
      ['SONSKI, Peter / ONAK, Lauren', 17, 'S'],
      ['STEIN, Jill / WARE, Rudolph', 144, 'G'],
      ['TRUMP, Donald J. / VANCE, JD', 3272, 'R'],
    ]);
  });

  it('reads the tab-delimited file of 2026', async () => {
    const list = await hiResults.parse(
      (await sample('media-2026-general.txt')).bytes,
      '2026-11-03',
    );
    expect(list.map((t) => t.contestName)).toEqual(['Governor and Lieutenant Governor', 'Mayor']);
    expect(votes(find(list, 'Governor and Lieutenant Governor'))).toEqual([
      ['CORDERY, Gary / ANTHONY, Daniel', 1752, 'R'],
      ['GREEN, Josh / KAWAKAMI, Derek S.K.', 6524, 'D'],
    ]);
    expect(votes(find(list, 'Mayor'))).toEqual([
      ['BISSEN, Richard T., Jr.', 27771, null],
      ['SUGIMURA, Yuki Lei Kashiwa', 21528, null],
    ]);
  });

  it('a ticket’s lines become one choice', () => {
    expect(
      hiChoice(
        '(D) GREEN, Josh\r\nFor GOVERNOR\r\nKAWAKAMI, Derek S.K.\r\nFor LIEUTENANT GOVERNOR',
      ),
    ).toEqual({
      name: 'GREEN, Josh / KAWAKAMI, Derek S.K.',
      party: 'D',
    });
    expect(hiChoice('(D) BIDEN / HARRIS')).toEqual({ name: 'BIDEN / HARRIS', party: 'D' });
    expect(hiChoice('ZAHND, Laurent R.B. (L)')).toEqual({
      name: 'ZAHND, Laurent R.B. (L)',
      party: null,
    });
  });

  it('an unknown header fails', async () => {
    const text = decodeMedia((await sample('media-2018-primary.txt')).bytes).replace(
      '"Contest_title"',
      '"Race"',
    );
    expect(() => parseHiText(text)).toThrow(ResultsFormatError);
    expect(() => parseHiText('Something else\r\n"Precinct_Name"\r\n')).toThrow(ResultsFormatError);
  });

  it('reads the files as published, with CRLF line ends', async () => {
    for (const file of ['media-2018-primary.txt', 'media-2026-general.txt']) {
      const text = decodeMedia((await sample(file)).bytes);
      expect(parseHiText(text.replaceAll('\n', '\r\n'))).toEqual(parseHiText(text));
    }
  });

  it('malformed file', async () => {
    const text = decodeMedia((await sample('media-2018-primary.txt')).bytes);
    const cut = text.slice(0, text.indexOf('\n', 2000) + 30);
    await expect(hiResults.parse(new TextEncoder().encode(cut), '2018-08-11')).rejects.toThrow(
      ResultsFormatError,
    );
  });
});

describe('hi-oe-results dates and downloads', () => {
  it('the primary is the rules module’s; other dates are no media file’s', () => {
    expect(hiPrimaryDate(2018)).toBe('2018-08-11');
    expect(hiPrimaryDate(2024)).toBe('2024-08-10');
    expect(hiElectionOf('2024-11-05')).toBe('general');
    expect(hiElectionOf('2022-08-13')).toBe('primary');
    expect(hiElectionOf('2022-08-14')).toBeNull();
    expect(hiElectionOf('2016-11-08')).toBeNull();
  });

  it('the saved files came from the two folders', async () => {
    expect(hiMediaUrls('2024-11-05', 'general')[0]).toBe(
      (await sample('media-2024-general.txt')).url,
    );
    expect(hiMediaUrls('2018-08-11', 'primary')[1]).toBe(
      (await sample('media-2018-primary.txt')).url,
    );
    expect(hiMediaUrls('2022-11-08', 'general')[1]).toBe(
      (await sample('media-2022-general.txt')).url,
    );
  });

  it('downloads a date from the first folder that has it', async () => {
    const older = await sample('media-2022-general.txt');
    const { ctx, fetcher } = scriptedRun((url) =>
      url === older.url
        ? { kind: 'body', contentType: 'text/plain', body: older.bytes }
        : undefined,
    );
    expect(await hiResults.fetchDate(ctx, '2022-11-08', null)).toMatchObject({ url: older.url });
    expect(fetcher.requests.map((r) => r.url)).toEqual(hiMediaUrls('2022-11-08', 'general'));
    expect(await hiResults.fetchDate(ctx, '2022-11-09', null)).toBeNull();
    expect(fetcher.requests).toHaveLength(2);
    expect(await hiResults.listDates(ctx)).toEqual([
      '2018-08-11',
      '2018-11-06',
      '2020-08-08',
      '2020-11-03',
      '2022-08-13',
      '2022-11-08',
      '2024-08-10',
      '2024-11-05',
      '2026-08-08',
      '2026-11-03',
    ]);
  });

  it('is Hawaii’s source, refused by its terms, read through the inventory', () => {
    expect(SOURCE).toBe(hiResults);
    expect(SOURCE_IDS).toEqual([SOURCE.id]);
    expect(SOURCE).toMatchObject({
      id: 'hi-oe-results',
      state: 'HI',
      status: 'terms',
      resolver: 'inventory',
      certifiedLabel: null,
    });
  });
});
