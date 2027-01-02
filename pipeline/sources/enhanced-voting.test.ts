import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import type { DataBucket } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { createRunContext } from '../lib/runner.ts';
import {
  dataApiUrl,
  electionApiUrl,
  enhancedVotingSite,
  parseEnhancedVotingClient,
  parseEnhancedVotingData,
  parseEnhancedVotingElection,
  parseEnhancedVotingSeatCount,
  readEnhancedVotingData,
  readEnhancedVotingElection,
} from './enhanced-voting.ts';
import { TalliesFileSchema } from './state-results/store.ts';
import { ResultsFetchError, ResultsFormatError } from './state-results/types.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'enhanced-voting');
const fixture = (name: string): Uint8Array => readFileSync(join(FIXTURES, name));

/** Two certified answers cut to a few contests (Sacramento County 2022, Volusia County 2026). */
const SACRAMENTO = fixture('sacramento-county-ca-2022-General-data-cut.json');
const VOLUSIA = fixture('volusia-county-fl-2026GeneralElection-data-cut.json');
/** An answer that does not state its results official (Shoshone County 2026, cut). */
const UNCERTIFIED = fixture('shoshone-county-id-nov2026-data-cut.json');

const SAC_SITE =
  'https://results.saccounty.gov/results/public/sacramento-county-ca/elections/2022-General';

describe('Enhanced Voting sites', () => {
  it('reads a site on its own host or a county host, with or without elections/', () => {
    expect(enhancedVotingSite(`${SAC_SITE}/?tab=summary#top`)).toEqual({
      siteUrl: SAC_SITE,
      key: 'sacramento-county-ca/2022-General',
      origin: 'https://results.saccounty.gov',
      client: 'sacramento-county-ca',
      election: '2022-General',
      state: 'CA',
      place: 'sacramento-county',
    });
    expect(
      enhancedVotingSite(
        'http://results.saccounty.gov/results/public/sacramento-county-ca/2020-PRESIDENTIAL-PRIMARY',
      ),
    ).toMatchObject({
      siteUrl:
        'https://results.saccounty.gov/results/public/sacramento-county-ca/elections/2020-PRESIDENTIAL-PRIMARY',
      election: '2020-PRESIDENTIAL-PRIMARY',
    });
    expect(
      enhancedVotingSite('https://app.enhancedvoting.com/results/public/id/elections/nov2026'),
    ).toMatchObject({ client: 'id', state: 'ID', place: null });
    // Statewide full state-name slugs (capitalized, lower-case, multi-word) and county slugs.
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/Arizona/elections/2024General',
      ),
    ).toEqual({
      siteUrl: 'https://app.enhancedvoting.com/results/public/Arizona/elections/2024General',
      key: 'arizona/2024General',
      origin: 'https://app.enhancedvoting.com',
      client: 'Arizona',
      election: '2024General',
      state: 'AZ',
      place: null,
    });
    expect(
      enhancedVotingSite('https://results.arizona.vote/results/public/arizona/2024General'),
    ).toEqual({
      siteUrl: 'https://results.arizona.vote/results/public/arizona/elections/2024General',
      key: 'arizona/2024General',
      origin: 'https://results.arizona.vote',
      client: 'arizona',
      election: '2024General',
      state: 'AZ',
      place: null,
    });
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/new-mexico/elections/2024General',
      ),
    ).toMatchObject({ client: 'new-mexico', state: 'NM', place: null });
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/NorthDakota/elections/2024General',
      ),
    ).toMatchObject({ client: 'NorthDakota', state: 'ND', place: null });
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/district-of-columbia/elections/2024General',
      ),
    ).toMatchObject({ client: 'district-of-columbia', state: 'DC', place: null });
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/2024General',
      ),
    ).toEqual({
      siteUrl:
        'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/2024General',
      key: 'cuyahoga-county-oh/2024General',
      origin: 'https://app.enhancedvoting.com',
      client: 'cuyahoga-county-oh',
      election: '2024General',
      state: 'OH',
      place: 'cuyahoga-county',
    });
    expect(parseEnhancedVotingClient('Cuyahoga-County-OH')).toEqual({
      state: 'OH',
      place: 'cuyahoga-county',
    });
    expect(parseEnhancedVotingClient('washington-county-pa')).toEqual({
      state: 'PA',
      place: 'washington-county',
    });
    expect(parseEnhancedVotingClient('st.-joseph-county-mi')).toEqual({
      state: 'MI',
      place: 'st.-joseph-county',
    });
    expect(
      enhancedVotingSite(
        'https://app.enhancedvoting.com/results/public/st.-joseph-county-mi/elections/11052024',
      ),
    ).toEqual({
      siteUrl:
        'https://app.enhancedvoting.com/results/public/st.-joseph-county-mi/elections/11052024',
      key: 'st.-joseph-county-mi/11052024',
      origin: 'https://app.enhancedvoting.com',
      client: 'st.-joseph-county-mi',
      election: '11052024',
      state: 'MI',
      place: 'st.-joseph-county',
    });
    expect(parseEnhancedVotingClient('notastate')).toBeNull();
    expect(parseEnhancedVotingClient('st..-joseph-county-mi')).toBeNull();
  });

  it('refuses paths that are not an election site', () => {
    for (const href of [
      'https://results.saccounty.gov/results/public/api/elections/sacramento-county-ca/2022-General',
      'https://results.saccounty.gov/results/public/main-4UDKLPLS.js',
      'https://results.saccounty.gov/results/public/sacramento-county-ca',
      'https://app.enhancedvoting.com/results/public/Arizona',
      'https://app.enhancedvoting.com/results/public/Arizona/elections',
      'https://app.enhancedvoting.com/results/public/cuyahoga-county-oh/elections/',
      'https://app.enhancedvoting.com/results/public/notastate/elections/x',
      'https://results.saccounty.gov/results/public/sacramento-county-zz/elections/x',
      'https://results.saccounty.gov/results/public/sacramento-county-ca/elections/a/b',
      'ftp://results.saccounty.gov/results/public/sacramento-county-ca/elections/x',
      'not a url',
    ]) {
      expect(enhancedVotingSite(href), href).toBeNull();
    }
  });

  it('asks the endpoints the page itself calls', () => {
    const site = enhancedVotingSite(SAC_SITE);
    expect(site).not.toBeNull();
    if (site === null) return;
    expect(electionApiUrl(site)).toBe(
      'https://results.saccounty.gov/results/public/api/elections/sacramento-county-ca/2022-General',
    );
    expect(dataApiUrl(site)).toBe(`${electionApiUrl(site)}/data`);
  });
});

describe('the Enhanced Voting reader', () => {
  it('reads a certified export: contests, choices, votes, seats and the certified flag', () => {
    const read = parseEnhancedVotingData(SACRAMENTO, 'county');
    expect(read).toMatchObject({
      name: '11/08/2022 General',
      electionDate: '2022-11-08',
      certified: true,
      jurisdictionName: 'Sacramento County',
    });
    expect(read.tallies.map((t) => t.contestName)).toEqual([
      'Board Of Supervisors District 5',
      'Center Jt Unif Sch Dist Gov Bd Mbr (3)',
      'Chief Justice Of The Supreme Court (Guerrero)',
      'Governor',
    ]);
    const governor = read.tallies.find((t) => t.contestName === 'Governor');
    expect(governor).toEqual({
      contestName: 'Governor',
      jurisdictionText: 'Sacramento County',
      districtText: null,
      partyText: null,
      electionLabel: '11/08/2022 General',
      magnitude: null,
      candidates: [
        { name: 'BRIAN DAHLE', partyText: 'REP', votes: 202933, writeIn: false },
        { name: 'GAVIN NEWSOM', partyText: 'DEM', votes: 274680, writeIn: false },
      ],
      writeInTotal: 0,
    });
    // A write-in line the export does not mark as one is still an aggregate write-in line.
    const board = read.tallies.find((t) => t.contestName === 'Board Of Supervisors District 5');
    expect(board?.candidates.map((c) => c.name)).toEqual(['JACLYN MORENO', 'PAT HUME']);
    const measure = read.tallies.find((t) => t.contestName.startsWith('Chief Justice'));
    expect(measure?.candidates).toEqual([
      { name: 'NO', partyText: null, votes: 114979, writeIn: false },
      { name: 'YES', partyText: null, votes: 294072, writeIn: false },
    ]);
  });

  it('reads the seats a contest states and the unnamed write-in line', () => {
    const read = parseEnhancedVotingData(VOLUSIA, 'county');
    expect(read).toMatchObject({
      name: '2026 General Election',
      electionDate: '2026-11-03',
      certified: true,
      jurisdictionName: 'Volusia County',
    });
    const house = read.tallies.find(
      (t) => t.contestName === 'Representative in Congress District 6',
    );
    expect(house).toMatchObject({
      magnitude: 1,
      writeInTotal: 123,
      candidates: [
        { name: 'DEM Eric Yonce', partyText: 'DEM', votes: 48866, writeIn: false },
        { name: 'LPF Andrew Parrott', partyText: 'LPF', votes: 1198, writeIn: false },
        { name: 'REP Randy Fine', partyText: 'REP', votes: 54293, writeIn: false },
      ],
    });
    expect(read.tallies.every((t) => t.magnitude === 1)).toBe(true);
  });

  it('reads an uncertified export as not certified, with its named write-in', () => {
    const read = parseEnhancedVotingData(UNCERTIFIED, 'county');
    expect(read).toMatchObject({
      name: 'General Election - November 3, 2026',
      electionDate: '2026-11-03',
      certified: false,
      jurisdictionName: 'Shoshone County',
    });
    const commissioner = read.tallies.find(
      (t) => t.contestName === 'County Commissioner District 2',
    );
    expect(commissioner).toMatchObject({
      jurisdictionText: 'Shoshone County',
      // `2 Year Term` states no seat count.
      magnitude: null,
      writeInTotal: 0,
      candidates: [
        { name: 'Jay L. Huber', partyText: 'DEM', votes: 1816, writeIn: false },
        { name: 'Sabrina Hyndman', partyText: 'IND', votes: 3, writeIn: true },
        { name: 'Tami Atkins', partyText: 'REP', votes: 2749, writeIn: false },
      ],
    });
    expect(read.tallies.find((t) => t.contestName === 'United States Senator')).toMatchObject({
      magnitude: 1,
      candidates: expect.arrayContaining([
        { name: 'Jim Risch', partyText: 'REP', votes: 2943, writeIn: false },
      ]) as unknown,
    });
  });

  it('reads a blank contest party name as no party, so the tallies pass the store schema', () => {
    const texts = (text: string) => [{ languageId: 'en', text }];
    const item = (name: string, partyName: string | null) => ({
      name: texts(name),
      voteFor: texts('Vote for 1'),
      contestType: null,
      partyName,
      summaryResults: {
        ballotOptions: [
          {
            name: texts('Pat Fixture'),
            voteCount: 10,
            party: { abbreviation: '' },
            isWriteIn: false,
            isQualifiedWriteIn: false,
          },
        ],
      },
    });
    const answer = {
      jurisdiction: { name: texts('Fixture County') },
      election: {
        name: texts('Fixture Primary'),
        electionDate: '2026-08-04',
        isOfficialResults: true,
      },
      ballotItems: [
        item('Fixtureville Council', ''),
        item('Fixture Port Commissioner', '   '),
        item('Fixture Precinct Committee Officer', ' Fixture Party '),
        item('Fixture Water Commissioner', null),
      ],
    };
    const read = parseEnhancedVotingData(Buffer.from(JSON.stringify(answer)), 'county');
    expect(read.tallies.map((t) => [t.contestName, t.partyText])).toEqual([
      ['Fixture Port Commissioner', null],
      ['Fixture Precinct Committee Officer', 'Fixture Party'],
      ['Fixture Water Commissioner', null],
      ['Fixtureville Council', null],
    ]);
    expect(read.tallies.every((t) => t.candidates.every((c) => c.partyText === null))).toBe(true);
    const stored = {
      source_id: 'enhanced-voting',
      object_key: 'datasets/enhanced-voting-20260804/2026-12-15/99001-20260804-data.json',
      source_sha256: 'a'.repeat(64),
      parser_version: 1,
      certified_stated: true,
      tallies: read.tallies,
    };
    expect(TalliesFileSchema.safeParse({ exports: [stored] }).success).toBe(true);
  });

  it("places a statewide site's contests in no county", () => {
    const read = parseEnhancedVotingData(UNCERTIFIED, 'statewide');
    expect(read.tallies).toHaveLength(3);
    expect(read.tallies.every((t) => t.jurisdictionText === null)).toBe(true);
  });

  it('splits joint Governor / Lieutenant Governor ticket options including line breaks and refuses malformed tickets', () => {
    const texts = (text: string) => [{ languageId: 'en', text }];
    const payload = {
      jurisdiction: { name: texts('Fixture State') },
      election: {
        name: texts('2026 General Election'),
        electionDate: '2026-11-03T00:00:00',
        isOfficialResults: true,
      },
      ballotItems: [
        {
          name: texts('Governor / Lieutenant Governor'),
          voteFor: texts('Vote for 1'),
          contestType: null,
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: texts('Jared Polis / Dianne Primavera'),
                voteCount: 15000,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: texts('Heidi Ganahl\nDanny Moore'),
                voteCount: 11000,
                party: { abbreviation: 'REP' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
              {
                name: texts('Kevin Ruskusky<br/>Michele Poague'),
                voteCount: 500,
                party: { abbreviation: 'LIB' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
        {
          name: texts('Governor and Lt. Governor (Malformed)'),
          voteFor: texts('Vote for 1'),
          contestType: null,
          partyName: null,
          summaryResults: {
            ballotOptions: [
              {
                name: texts('Smith / Jones'),
                voteCount: 900,
                party: { abbreviation: 'DEM' },
                isWriteIn: false,
                isQualifiedWriteIn: false,
              },
            ],
          },
        },
      ],
    };
    const read = parseEnhancedVotingData(Buffer.from(JSON.stringify(payload)), 'statewide');
    expect(read.tallies.map((t) => t.contestName)).toEqual([
      'Governor / Lieutenant Governor',
      'Lieutenant Governor',
    ]);
    expect(read.tallies[0]?.candidates.map((c) => [c.name, c.votes, c.partyText])).toEqual([
      ['Heidi Ganahl', 11000, 'REP'],
      ['Jared Polis', 15000, 'DEM'],
      ['Kevin Ruskusky', 500, 'LIB'],
    ]);
    expect(read.tallies[1]?.candidates.map((c) => [c.name, c.votes, c.partyText])).toEqual([
      ['Danny Moore', 11000, 'REP'],
      ['Dianne Primavera', 15000, 'DEM'],
      ['Michele Poague', 500, 'LIB'],
    ]);
  });

  it('reads the election answer alone', () => {
    expect(
      parseEnhancedVotingElection(
        Buffer.from(
          JSON.stringify({
            name: [
              { languageId: '1', text: 'Elección General 2026' },
              { languageId: 'en', text: ' 2026  General Election ' },
            ],
            electionDate: '2026-11-03T00:00:00',
            isOfficialResults: null,
          }),
        ),
      ),
    ).toEqual({ name: '2026 General Election', electionDate: '2026-11-03', certified: false });
  });

  it('extracts seat count from digits, number words, and contest title while rejecting term lengths', () => {
    const texts = (text: string) => [{ languageId: 'en', text }];
    // Digits in voteFor
    expect(parseEnhancedVotingSeatCount(texts('Vote for 3'), 'Council')).toBe(3);
    expect(parseEnhancedVotingSeatCount(texts('Vote for up to 2'), 'Council')).toBe(2);
    expect(parseEnhancedVotingSeatCount(texts('Vote for not more than 4'), 'Council')).toBe(4);
    expect(parseEnhancedVotingSeatCount(texts('Elect 5'), 'Council')).toBe(5);
    expect(parseEnhancedVotingSeatCount(texts('2'), 'Council')).toBe(2);
    // Number words in voteFor
    expect(parseEnhancedVotingSeatCount(texts('Vote for Two'), 'Council')).toBe(2);
    expect(parseEnhancedVotingSeatCount(texts('Elect three'), 'Council')).toBe(3);
    expect(parseEnhancedVotingSeatCount(texts('Vote for not more than four'), 'Council')).toBe(4);
    expect(parseEnhancedVotingSeatCount(texts('Three'), 'Council')).toBe(3);
    // Contest title fallback when voteFor is blank or non-count text
    expect(parseEnhancedVotingSeatCount([], 'Center Jt Unif Sch Dist Gov Bd Mbr (3)')).toBe(3);
    expect(parseEnhancedVotingSeatCount([], 'Village Trustee - Vote for 2')).toBe(2);
    expect(parseEnhancedVotingSeatCount([], 'School Board (Elect Three)')).toBe(3);
    expect(parseEnhancedVotingSeatCount([], 'City Council - 4 Seats')).toBe(4);
    expect(parseEnhancedVotingSeatCount(texts('2 Year Term'), 'Council (Vote for Two)')).toBe(2);
    // Term lengths and district/ward numbers are never treated as seat counts
    expect(
      parseEnhancedVotingSeatCount(texts('2 Year Term'), 'County Commissioner District 2'),
    ).toBeNull();
    expect(parseEnhancedVotingSeatCount([], 'Board Of Supervisors District 5')).toBeNull();
    expect(parseEnhancedVotingSeatCount([], 'Alderman Ward (3)')).toBeNull();
    // Sacramento fixture extracts (3) from Center Jt Unif Sch Dist title
    const read = parseEnhancedVotingData(SACRAMENTO, 'county');
    expect(
      read.tallies.find((t) => t.contestName === 'Center Jt Unif Sch Dist Gov Bd Mbr (3)')
        ?.magnitude,
    ).toBe(3);
  });

  it('refuses an answer that is not an Enhanced Voting export', () => {
    expect(() => parseEnhancedVotingData(Buffer.from('<html></html>'), 'county')).toThrow(
      ResultsFormatError,
    );
    expect(() =>
      parseEnhancedVotingData(Buffer.from(JSON.stringify({ election: {} })), 'county'),
    ).toThrow(ResultsFormatError);
    const negative = JSON.parse(Buffer.from(VOLUSIA).toString('utf8')) as {
      ballotItems: { summaryResults: { ballotOptions: { voteCount: number }[] } }[];
    };
    const [first] = negative.ballotItems;
    const [option] = first?.summaryResults.ballotOptions ?? [];
    if (option !== undefined) option.voteCount = -5;
    expect(() => parseEnhancedVotingData(Buffer.from(JSON.stringify(negative)), 'county')).toThrow(
      ResultsFormatError,
    );
  });
});

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function answering(
  bucket: DataBucket,
  answers: Readonly<Record<string, Uint8Array | FetchResult>>,
): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  return {
    requests,
    async fetch(req) {
      requests.push(req);
      const answer = answers[req.url];
      if (answer === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
      if (!(answer instanceof Uint8Array)) return answer;
      const key = `cache/raw/fixture-${String(requests.length)}.json`;
      const written = await bucket.putBytes(key, answer, 'application/json');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        sha256: written.sha256,
        bytes: written.bytes,
        cacheKey: key,
      };
    },
    download: () => Promise.reject(new Error('the reader downloads nothing')),
    stream: () => Promise.reject(new Error('the reader streams nothing')),
  };
}

describe('reading through the fetcher', () => {
  const site = enhancedVotingSite(SAC_SITE);
  if (site === null) throw new Error('fixture site');

  function runOf(answers: Readonly<Record<string, Uint8Array | FetchResult>>) {
    const bucket = createMemoryBucket();
    const fetcher = answering(bucket, answers);
    const ctx = createRunContext({
      env: ENV,
      now: new Date('2026-12-14T12:00:00.000Z'),
      bucket,
      fetcher,
      log: captureLogger().log,
    });
    return { ctx, fetcher };
  }

  it('reads a listed site with the adapter class in its state', async () => {
    const { ctx, fetcher } = runOf({ [dataApiUrl(site)]: SACRAMENTO });
    const read = await readEnhancedVotingData(ctx, site);
    expect(read?.certified).toBe(true);
    expect(read?.tallies).toHaveLength(4);
    expect(fetcher.requests).toMatchObject([
      { url: dataApiUrl(site), class: 'adapter', state: 'CA' },
    ]);
    expect(await readEnhancedVotingElection(ctx, site)).toBeNull();
  });

  it('stops on a challenge or a refusal', async () => {
    const { ctx } = runOf({
      [dataApiUrl(site)]: { kind: 'challenge', status: 403 },
      [electionApiUrl(site)]: { kind: 'disallowed', reason: 'terms_unread' },
    });
    await expect(readEnhancedVotingData(ctx, site)).rejects.toThrow(ResultsFetchError);
    await expect(readEnhancedVotingElection(ctx, site)).rejects.toThrow(ResultsFetchError);
  });

  it('sums NY cross-endorsed fusion lines and routes qualified-flagged Scattering to writeInTotal', () => {
    const payload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: [{ languageId: 'en', text: 'Sullivan County' }] },
        election: {
          name: [{ languageId: 'en', text: '2026 General Election' }],
          electionDate: '2026-11-03T00:00:00',
          isOfficialResults: true,
        },
        ballotItems: [
          {
            name: [{ languageId: 'en', text: 'Town of Bethel Supervisor' }],
            voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
            contestType: 'Candidate',
            partyName: '',
            summaryResults: {
              ballotOptions: [
                {
                  name: [{ languageId: 'en', text: 'Fixture Candidate' }],
                  voteCount: 1055,
                  party: { abbreviation: 'DEM' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: [{ languageId: 'en', text: 'Fixture Candidate' }],
                  voteCount: 196,
                  party: { abbreviation: 'POP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
                {
                  name: [{ languageId: 'en', text: 'Scattering' }],
                  voteCount: 36,
                  party: { abbreviation: null },
                  isWriteIn: true,
                  isQualifiedWriteIn: true,
                },
              ],
            },
          },
        ],
      }),
    );
    const parsed = parseEnhancedVotingData(payload, 'county');
    expect(parsed.certified).toBe(true);
    expect(parsed.tallies).toEqual([
      {
        contestName: 'Town of Bethel Supervisor',
        jurisdictionText: 'Sullivan County',
        districtText: null,
        partyText: null,
        electionLabel: '2026 General Election',
        magnitude: 1,
        candidates: [
          {
            name: 'Fixture Candidate',
            partyText: null,
            votes: 1251,
            writeIn: false,
          },
        ],
        writeInTotal: 36,
      },
    ]);
  });

  it('captures contestGroups headings onto contestGroupText for county exports such as Ontario 2023', () => {
    const payload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: [{ languageId: 'en', text: 'Ontario County' }] },
        election: {
          name: [{ languageId: 'en', text: '2023 General Election' }],
          electionDate: '2023-11-07',
          isOfficialResults: true,
        },
        contestGroups: [
          {
            id: 'grp-bristol',
            name: [{ languageId: 'en', text: 'Town of Bristol' }],
          },
        ],
        ballotItems: [
          {
            name: [{ languageId: 'en', text: 'Town Supervisor' }],
            voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
            contestType: 'Candidate',
            contestGroupId: 'grp-bristol',
            summaryResults: {
              ballotOptions: [
                {
                  name: [{ languageId: 'en', text: 'Alex Sample' }],
                  voteCount: 512,
                  party: { abbreviation: 'REP' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
        ],
      }),
    );
    const parsed = parseEnhancedVotingData(payload, 'county');
    expect(parsed.tallies[0]?.contestGroupText).toBe('Town of Bristol');
  });

  it('replaces inline HTML <br> tags with spaces in Cuyahoga-style contest titles', () => {
    const payload = Buffer.from(
      JSON.stringify({
        jurisdiction: { name: [{ languageId: 'en', text: 'Cuyahoga County' }] },
        election: {
          name: [{ languageId: 'en', text: '2026 General Election' }],
          electionDate: '2026-11-03',
          isOfficialResults: true,
        },
        ballotItems: [
          {
            name: [
              {
                languageId: 'en',
                text: 'Member of County Council<br>District 7<br/>(Full Term)',
              },
            ],
            voteFor: [{ languageId: 'en', text: 'Vote for 1' }],
            contestType: 'Candidate',
            summaryResults: {
              ballotOptions: [
                {
                  name: [{ languageId: 'en', text: 'Taylor Maple' }],
                  voteCount: 9410,
                  party: { abbreviation: 'DEM' },
                  isWriteIn: false,
                  isQualifiedWriteIn: false,
                },
              ],
            },
          },
        ],
      }),
    );
    const parsed = parseEnhancedVotingData(payload, 'county');
    expect(parsed.tallies[0]?.contestName).toBe('Member of County Council District 7 (Full Term)');
  });
});
