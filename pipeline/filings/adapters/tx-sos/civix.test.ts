import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { DataBucket } from '../../../lib/bucket.ts';
import type { BrowserPath, FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFetchError } from '../../types.ts';
import type { AdapterContext } from '../../types.ts';
import { UnmappedStatusError } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { txParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import { txSos } from './adapter.ts';
import {
  TX_SOS_LIST_URL,
  combineTxParts,
  fetchTxLists,
  parseTxLists,
  readElections,
  txCandidatesPartUrl,
  txCandidatesQuery,
  txElectionsUrl,
} from './civix.ts';
import { txSosParty, txSosStatus } from './status-map.ts';

type Fixture = {
  readonly elections: readonly unknown[];
  readonly candidates: Readonly<Record<string, readonly Record<string, unknown>[]>>;
};

const FIXTURE: Fixture = JSON.parse(
  readFileSync(join(import.meta.dirname, '__fixtures__', 'tx-sos-civix-2026-12-06.json'), 'utf8'),
) as Fixture;
const AT = '2026-12-06T18:00:00.000Z';

function bytes(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/** The fixture's answers as the fetch keeps them: the year's elections, then each election's list. */
function parts(): RawPart[] {
  return [
    { url: txElectionsUrl(2026), label: null, fetchedAt: AT, body: bytes(FIXTURE.elections) },
    ...Object.entries(FIXTURE.candidates).map(([id, list]) => ({
      url: txCandidatesPartUrl(Number(id)),
      label: `election ${id}`,
      fetchedAt: AT,
      body: bytes(list),
    })),
  ];
}

function rowsOf(name: string, date?: string) {
  const result = parseTxLists(combineTxParts(parts()), txParseContext);
  return result.rows.filter(
    (filing) =>
      filing.row.name === name && (date === undefined || filing.row.election_date === date),
  );
}

describe('the Texas candidate-information interface', () => {
  it('asks for one election the way the application page does', () => {
    expect(JSON.parse(Buffer.from(txCandidatesQuery(2026, 53815)).toString('utf8'))).toEqual({
      electionYear: 2026,
      electionId: 53815,
      party: null,
      officeId: null,
      officeType: null,
      status: null,
      countyId: null,
    });
    expect(txElectionsUrl(2026)).toBe(
      'https://goelect.txelections.civixapps.com/api-ivis-cbp/api/cbp/getElectionsByYear/2026',
    );
  });

  it('reads the year of elections with their dates and types', () => {
    const elections = readElections(bytes(FIXTURE.elections));
    expect(elections).toHaveLength(10);
    expect(elections.find((e) => e.id === 53815)).toEqual({
      id: 53815,
      name: '2026 NOVEMBER GENERAL ELECTION',
      date: '2026-11-03',
      type: 'GE',
    });
    // A trailing tab in the application's own name is not part of it.
    expect(elections.find((e) => e.id === 54612)?.name).toBe(
      '2026 SPECIAL RUNOFF ELECTION CONGRESSIONAL DISTRICT 18',
    );
    expect(() => readElections(bytes({ not: 'a list' }))).toThrow(FilingFormatError);
  });

  it('combines the same parts into the same bytes, whatever their order', () => {
    const forward = combineTxParts(parts());
    const backward = combineTxParts([...parts()].reverse());
    expect(Buffer.from(forward).equals(Buffer.from(backward))).toBe(true);
    const lines = Buffer.from(forward).toString('utf8').trim().split('\n');
    expect(lines).toHaveLength(17);
  });

  it('refuses parts with no list, an election no part names, or another address', () => {
    expect(() => combineTxParts(parts().slice(0, 1))).toThrow(FilingFormatError);
    expect(() => combineTxParts(parts().slice(1))).toThrow(FilingFormatError);
    const other = {
      ...parts()[0],
      url: 'https://goelect.txelections.civixapps.com/api/other',
    } as RawPart;
    expect(() => combineTxParts([other, ...parts().slice(1)])).toThrow(FilingFormatError);
  });

  it('gives allow-listed rows only, citing the application page', () => {
    const result = txSos.parse(combineTxParts(parts()), txParseContext);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toBe(TX_SOS_LIST_URL);
      expect(JSON.stringify(filing.row)).not.toContain('Fixture St');
      expect(JSON.stringify(filing.row)).not.toContain('example.test');
      expect(JSON.stringify(filing.row)).not.toContain('FIXTURE OCCUPATION');
    }
    expectNoPersonalData(result.rows);
    // The deceased candidate has no status that is true of them; the general list's duplicate record is one filing.
    expect(result.errors).toBe(0);
    expect(result.unstated).toEqual([
      {
        electionDate: '2026-11-03',
        officeText: expect.any(String) as unknown,
        rawName: 'DAVID PRZERACKI',
        reason: 'deceased',
      },
    ]);
    expect(result.rows).toHaveLength(15);
    expect(result.partyLabels).toEqual(['D', 'G', 'R', 'W']);
  });

  it('dates each row by its election and reads its kind and party from the election name', () => {
    const [moran] = rowsOf('NATHANIEL MORAN');
    expect(moran?.row.election_date).toBe('2026-03-03');
    expect(moran?.electionKind).toBe('primary');
    expect(moran?.row.party).toBe('republican');
    expect(moran?.row.status).toBe('on_ballot');
    expect(moran?.row.first_name).toBe('NATHANIEL');
    expect(moran?.row.last_name).toBe('MORAN');
    const [prince] = rowsOf('YOLANDA R. PRINCE');
    expect(prince?.electionKind).toBe('primary_runoff');
    expect(prince?.row.election_date).toBe('2026-05-26');
    expect(prince?.row.status).toBe('on_ballot');
    const [lomick] = rowsOf('ERICKA LOMICK');
    expect(lomick?.electionKind).toBe('special');
    expect(lomick?.row.status).toBe('qualified');
  });

  it('maps each status code by its meaning on its own list', () => {
    expect(rowsOf('DANIEL ALDERS')[0]?.row.status).toBe('advanced');
    expect(rowsOf('MANUEL J. BARRAZA')[0]?.row.status).toBe('advanced');
    expect(rowsOf('HECTOR CABILDO')[0]?.row.status).toBe('filed');
    expect(rowsOf('STEVEN R. LAXTON')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('ALFRED MOLISON JR.')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('APRIL WILLIAMS MOORE')[0]?.row.status).toBe('disqualified');
    expect(rowsOf('ALFONSO O. SALAZAR')[0]?.row.status).toBe('on_ballot');
    expect(rowsOf('SEAN HUFFMAN')[0]?.row.status).toBe('on_ballot');
    expect(rowsOf('DAVID PRZERACKI')).toHaveLength(0);
    expect(() => txSosStatus('D', 'A', 'general')).toThrow(UnmappedStatusError);
    expect(() => txSosStatus('IP', 'XX', 'primary')).toThrow(UnmappedStatusError);
    expect(txSosStatus(null, null, 'general')).toBe('filed');
  });

  describe('of records the application writes in other ways', () => {
    const [sample] = FIXTURE.candidates['53813'] ?? [];
    /** The primary's list with these records alone, each the first of the fixture with other values. */
    const read = (...records: readonly Record<string, unknown>[]) =>
      parseTxLists(
        combineTxParts([
          ...parts().slice(0, 1),
          {
            url: txCandidatesPartUrl(53813),
            label: 'primary',
            fetchedAt: AT,
            body: bytes(records.map((record) => ({ ...sample, ...record }))),
          },
        ]),
        txParseContext,
      );
    const rejected = {
      idCandidate: 1,
      txFullNameBallot: 'FIXTURE TESTCASE',
      cdFilingStatus: null,
      cdDeclarationStatus: 'R',
      dtFiled: '2025-11-11',
    };
    const accepted = {
      ...rejected,
      idCandidate: 2,
      cdFilingStatus: 'IP',
      cdDeclarationStatus: 'A',
      dtFiled: '2025-12-02',
    };

    it('takes the filing that stands of someone who filed twice, else the later one', () => {
      // A second filing that was refused does not take off someone whose first one stands.
      const refusedLater = { ...rejected, idCandidate: 9, dtFiled: '2025-12-08' };
      for (const list of [
        [rejected, accepted],
        [accepted, refusedLater],
      ]) {
        const result = read(...list);
        expect(result.errors).toBe(0);
        expect(result.rows.map((filing) => filing.row.status)).toEqual(['on_ballot']);
      }
      const withdrew = { ...refusedLater, cdDeclarationStatus: 'WDE' };
      expect(read(rejected, withdrew).rows.map((filing) => filing.row.status)).toEqual([
        'withdrawn',
      ]);
      // Of one day, the record made later.
      const lost = { ...accepted, cdFilingStatus: 'LP' };
      expect(
        read(accepted, { ...lost, idCandidate: 3 }).rows.map((filing) => filing.row.status),
      ).toEqual(['filed']);
    });

    it('takes the name on the ballot from its two parts when the whole is not given', () => {
      const result = read({
        ...accepted,
        txFullNameBallot: '',
        txFirstNameBallot: 'FIXTURE Q. ',
        txLastNameBallot: 'TESTCASE',
      });
      expect(result.errors).toBe(0);
      expect(result.rows.map((filing) => filing.row.name)).toEqual(['FIXTURE Q. TESTCASE']);
      expect(
        read({ ...accepted, txFullNameBallot: '', txFirstNameBallot: '', txLastNameBallot: 'X' })
          .errors,
      ).toBe(1);
    });

    it('counts a deceased candidate as read and gives them no status', () => {
      const result = read(accepted, {
        ...accepted,
        idCandidate: 3,
        cdDeclarationStatus: 'D',
        dtFiled: '2025-12-03',
      });
      expect(result).toMatchObject({ rows: [], errors: 0 });
      expect(result.unstated?.map(({ rawName, reason }) => [rawName, reason])).toEqual([
        ['FIXTURE TESTCASE', 'deceased'],
      ]);
      // Whichever of the two records is the later one.
      const died = { ...accepted, cdDeclarationStatus: 'D', dtFiled: '2025-11-01' };
      expect(read(died, accepted)).toMatchObject({ rows: [], errors: 0 });
      // A code the tables lack is still an error.
      expect(read({ ...accepted, cdFilingStatus: 'XX' })).toMatchObject({ rows: [], errors: 1 });
    });
  });

  it('reads the application party codes, a write-in naming no party', () => {
    expect(txSosParty('D')).toBe('democratic');
    expect(txSosParty('R')).toBe('republican');
    expect(txSosParty('L')).toBe('libertarian');
    expect(txSosParty('G')).toBe('green');
    expect(txSosParty('W')).toBeNull();
    expect(rowsOf('JADE SIMMONS')[0]?.row.party).toBeNull();
  });

  it('places county, statewide and party offices through the Texas office rules', () => {
    const [judge] = rowsOf('ORLANDO SANCHEZ');
    expect(judge?.row.jurisdiction_text).toBe('HARRIS');
    expect(judge?.officeHint).toBe('tx-harris-county-judge');
    expect(rowsOf('JADE SIMMONS')[0]?.officeHint).toBe('tx-texas-u-s-senator-class-2');
    // Anderson County is not in the excerpted context, so its precinct chair keeps no hint.
    expect(rowsOf('WANDA LAMBERTH')[0]?.officeHint).toBeNull();
  });

  it('refuses a body that is a page or not the combined lines', () => {
    expect(() => parseTxLists(new TextEncoder().encode('<html></html>'), txParseContext)).toThrow(
      FilingFormatError,
    );
    expect(() => parseTxLists(new TextEncoder().encode('{"x":1}\n'), txParseContext)).toThrow(
      FilingFormatError,
    );
  });
});

/** A fetcher that answers the interface from the fixture and records each request; `challenge` answers every request so. */
function fakeFetcher(challenge: boolean): Fetcher & { requests: FetchRequest[] } {
  const requests: FetchRequest[] = [];
  const answer = (req: FetchRequest): unknown => {
    if (req.url.includes('/getElectionsByYear/2026')) {
      return FIXTURE.elections;
    }
    if (req.url.includes('/getElectionsByYear/')) {
      return [];
    }
    const query = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
      electionId: number;
    };
    return FIXTURE.candidates[String(query.electionId)] ?? [];
  };
  return {
    requests,
    fetch: () => Promise.reject(new Error('the adapter never uses fetch')),
    download: () => Promise.reject(new Error('the adapter never uses download')),
    async stream(req, consume): Promise<StreamResult> {
      requests.push(req);
      if (challenge) {
        return { kind: 'challenge', status: 403 };
      }
      const body = Buffer.from(JSON.stringify(answer(req)));
      await consume(Readable.from([body]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: body.length,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: body.length,
        aborted: false,
      };
    },
  };
}

function adapterContext(fetcher: Fetcher, now: string): AdapterContext {
  const bucket = memoryBucket();
  const run = { ...filingsRunContext({ bucket, now }), fetcher };
  return { run, parse: txParseContext, previous: null };
}

describe('the Texas adapter fetch', () => {
  it('reads this year and the next, then each election from 60 days back, and keeps the combined body', async () => {
    const fetcher = fakeFetcher(false);
    const ctx = adapterContext(fetcher, '2026-12-06T18:00:00.000Z');
    const snapshot = await fetchTxLists(ctx);
    // 2026 and 2027 elections, then the three November 3 elections (the general, HD 93 and SD 22); the earlier ones are past.
    expect(
      fetcher.requests.map(
        (r) => `${r.method ?? 'GET'} ${r.url.slice(r.url.lastIndexOf('/') + 1)}`,
      ),
    ).toEqual([
      'GET 2026',
      'GET 2027',
      'POST findQualifiedCandidates',
      'POST findQualifiedCandidates',
      'POST findQualifiedCandidates',
    ]);
    for (const request of fetcher.requests) {
      expect(request.class).toBe('adapter');
      expect(request.purpose).toBe('snapshot:tx-sos');
    }
    expect(snapshot.bodyKey).toBe('raw/filings/TX/2026-12-06/tx-sos/180000Z.txt');
    const sidecar = await ctx.run.bucket.getJson(
      snapshot.bodyKey.replace(/\.txt$/u, '.json'),
      FilingSidecarSchema,
    );
    expect(sidecar?.parts).toHaveLength(5);
    const body = await ctx.run.bucket.getBytes(snapshot.bodyKey);
    const rows = parseTxLists(body ?? new Uint8Array(), txParseContext).rows;
    expect(new Set(rows.map((filing) => filing.row.election_date))).toEqual(
      new Set(['2026-11-03']),
    );
  });

  it('a challenge ends the fetch as a challenge, after one request', async () => {
    const fetcher = fakeFetcher(true);
    const ctx = adapterContext(fetcher, '2026-12-06T18:00:00.000Z');
    await expect(fetchTxLists(ctx)).rejects.toThrow(FilingFetchError);
    await expect(
      fetchTxLists(adapterContext(fetcher, '2026-12-06T18:00:00.000Z')),
    ).rejects.toMatchObject({
      reason: 'challenge',
    });
    expect(fetcher.requests).toHaveLength(2);
  });
});

/** A browser path that answers the interface from the fixture through page requests and records each call. */
function fakePath(
  bucket: DataBucket,
  opts: { challengePage?: boolean; challengeRequest?: boolean } = {},
): BrowserPath & { calls: string[] } {
  const calls: string[] = [];
  const answer = (req: FetchRequest): unknown => {
    if (req.url.includes('/getElectionsByYear/2026')) {
      return FIXTURE.elections;
    }
    if (req.url.includes('/getElectionsByYear/')) {
      return [];
    }
    const query = JSON.parse(Buffer.from(req.body ?? new Uint8Array()).toString('utf8')) as {
      electionId: number;
    };
    return FIXTURE.candidates[String(query.electionId)] ?? [];
  };
  return {
    calls,
    render(req) {
      calls.push(`render ${req.url}`);
      if (opts.challengePage === true) {
        return Promise.resolve({ kind: 'challenge', status: 403, marker: 'incapsula' });
      }
      return Promise.resolve({
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'text/html',
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: 0,
        cacheKey: `cache/raw/${'0'.repeat(64)}.html`,
        via: 'browser',
      });
    },
    async download(req, key) {
      const name = req.url.slice(req.url.lastIndexOf('/') + 1);
      calls.push(`${req.from ?? 'navigation'} ${req.method ?? 'GET'} ${name}`);
      if (opts.challengeRequest === true) {
        return { kind: 'challenge', status: 403, marker: 'akamai' };
      }
      const body = new Uint8Array(Buffer.from(JSON.stringify(answer(req))));
      await bucket.putBytes(key, body, 'application/json');
      return {
        kind: 'ok',
        finalUrl: req.url,
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: body.byteLength,
        cacheKey: key,
        via: 'browser',
      };
    },
    form: () => Promise.reject(new Error('not used')),
    close: () => Promise.resolve(),
  };
}

async function rawKeys(bucket: DataBucket): Promise<string[]> {
  const keys: string[] = [];
  for await (const object of bucket.list('raw/filings/')) {
    keys.push(object.key);
  }
  return keys.sort();
}

describe('the Texas adapter through the browser path', () => {
  const browserMode = () => Promise.resolve('browser' as const);
  const httpMode = () => Promise.resolve('http' as const);
  const AT_RUN = '2026-12-06T18:00:00.000Z';

  it('with the host browser, makes the same requests from the application page and parses the same list', async () => {
    const http = adapterContext(fakeFetcher(false), AT_RUN);
    const viaHttp = await fetchTxLists(http, { modeOf: httpMode, browser: null });
    const fetcher = fakeFetcher(false);
    const ctx = adapterContext(fetcher, AT_RUN);
    const path = fakePath(ctx.run.bucket);
    const snapshot = await fetchTxLists(ctx, {
      modeOf: browserMode,
      browser: () => Promise.resolve(path),
    });
    expect(fetcher.requests).toEqual([]);
    expect(path.calls).toEqual([
      `render ${TX_SOS_LIST_URL}`,
      'page_request GET 2026',
      'page_request GET 2027',
      'page_request POST findQualifiedCandidates',
      'page_request POST findQualifiedCandidates',
      'page_request POST findQualifiedCandidates',
    ]);
    const viaBrowser = (await ctx.run.bucket.getBytes(snapshot.bodyKey)) ?? new Uint8Array();
    const before = (await http.run.bucket.getBytes(viaHttp.bodyKey)) ?? new Uint8Array();
    expect(viaBrowser.byteLength).toBeGreaterThan(0);
    expect(Buffer.from(viaBrowser).equals(Buffer.from(before))).toBe(true);
    expect(parseTxLists(viaBrowser, txParseContext)).toEqual(parseTxLists(before, txParseContext));
    // The held answers are gone: only the snapshot and its sidecar remain under raw/filings/.
    expect(await rawKeys(ctx.run.bucket)).toEqual([
      'raw/filings/TX/2026-12-06/tx-sos/180000Z.json',
      'raw/filings/TX/2026-12-06/tx-sos/180000Z.txt',
    ]);
  });

  it('a challenge to the application page is reported as a challenge, with no request', async () => {
    const fetcher = fakeFetcher(false);
    const ctx = adapterContext(fetcher, AT_RUN);
    const path = fakePath(ctx.run.bucket, { challengePage: true });
    await expect(
      fetchTxLists(ctx, { modeOf: browserMode, browser: () => Promise.resolve(path) }),
    ).rejects.toMatchObject({ reason: 'challenge' });
    expect(path.calls).toEqual([`render ${TX_SOS_LIST_URL}`]);
    expect(fetcher.requests).toEqual([]);
  });

  it('a challenge to a page request is reported as a challenge', async () => {
    const ctx = adapterContext(fakeFetcher(false), AT_RUN);
    const path = fakePath(ctx.run.bucket, { challengeRequest: true });
    await expect(
      fetchTxLists(ctx, { modeOf: browserMode, browser: () => Promise.resolve(path) }),
    ).rejects.toMatchObject({ reason: 'challenge' });
    expect(path.calls).toHaveLength(2);
    expect(await rawKeys(ctx.run.bucket)).toEqual([]);
  });

  it('with the host http, or with no browser in the job, keeps the HTTP path', async () => {
    const fetcher = fakeFetcher(false);
    const ctx = adapterContext(fetcher, AT_RUN);
    const path = fakePath(ctx.run.bucket);
    await fetchTxLists(ctx, { modeOf: httpMode, browser: () => Promise.resolve(path) });
    await fetchTxLists(adapterContext(fetcher, AT_RUN), { modeOf: browserMode, browser: null });
    expect(path.calls).toEqual([]);
    expect(fetcher.requests).toHaveLength(10);
  });
});
