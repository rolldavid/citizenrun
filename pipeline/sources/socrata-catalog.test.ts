// The council-vote catalog search, on one saved catalog page (the `council votes` search, cut to
// seven results with only the fields the client reads; it names datasets, not people).
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { s09Context } from '../__fixtures__/s09/zz-s09.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { CatalogError } from './pay/socrata-catalog.ts';
import type { CatalogColumn } from './pay/socrata-catalog.ts';
import {
  SOURCE_IDS,
  VOTE_SET_QUERIES,
  governmentBasis,
  governmentLabels,
  searchVoteSets,
  voteSetRoles,
} from './socrata-catalog.ts';

const PAGE = join(
  import.meta.dirname,
  '__fixtures__',
  'socrata-catalog',
  'council-votes-2026-12-15.json',
);
const EMPTY = JSON.stringify({ results: [], resultSetSize: 0 });

/** A fetcher whose `stream` answers each catalog request from `answer(q, offset)`. */
function catalogFetcher(answer: (q: string, offset: number) => string | StreamResult): {
  fetcher: Fetcher;
  requests: FetchRequest[];
} {
  const requests: FetchRequest[] = [];
  const fail = (): never => {
    throw new Error('only stream is used');
  };
  const fetcher: Fetcher = {
    fetch: fail,
    download: fail,
    async stream(req, consume) {
      requests.push(req);
      const url = new URL(req.url);
      const body = answer(url.searchParams.get('q') ?? '', Number(url.searchParams.get('offset')));
      if (typeof body !== 'string') {
        return body;
      }
      await consume(Readable.from([Buffer.from(body)]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: null,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: Buffer.byteLength(body),
        aborted: false,
      };
    },
  };
  return { fetcher, requests };
}

async function savedPage(): Promise<string> {
  const { bytes } = await readSavedSample(PAGE);
  return Buffer.from(bytes).toString('utf8');
}

/** The saved page for the first page of `council votes`, an empty page for everything else. */
async function harness() {
  const page = await savedPage();
  const { fetcher, requests } = catalogFetcher((q, offset) =>
    q === 'council votes' && offset === 0 ? page : EMPTY,
  );
  return { ctx: s09Context(createMemoryBucket(), fetcher), requests };
}

function columns(...fields: string[]): CatalogColumn[] {
  return fields.map((field) => ({ name: field, field, datatype: null }));
}

describe('the council-vote catalog search', () => {
  it('declares its register entry', () => {
    expect(SOURCE_IDS).toEqual(['socrata-vote-catalog']);
  });

  it('a candidate needs member, vote and date columns', async () => {
    expect(voteSetRoles(columns('voter_name', 'vote_cast', 'meeting_date'))).toEqual({
      member: ['voter_name'],
      vote: ['voter_name', 'vote_cast'],
      date: ['meeting_date'],
    });
    // One field cannot fill two roles, and Socrata's system fields are not read.
    expect(voteSetRoles(columns('member', 'vote_date'))).toBeNull();
    expect(voteSetRoles(columns('member', 'vote', ':updated_date'))).toBeNull();
    expect(voteSetRoles(columns('council member', 'ballot', 'date'))).not.toBeNull();
    expect(voteSetRoles(columns('person_id', 'vote', 'date'))).not.toBeNull();

    const { ctx } = await harness();
    const found = await searchVoteSets(ctx, { governmentLabels: new Set() });
    const ids = found.map((candidate) => candidate.datasetId);
    // New York's legislation list (.us) has no vote column; King County's election results
    // (.gov) have no member or date column.
    expect(ids).not.toContain('6ctv-n46c');
    expect(ids).not.toContain('4h7u-3cfs');
    expect(ids).toEqual(['43xr-6qqz', '3c89-i35a']);
    const austin = found[1];
    expect(austin).toMatchObject({
      domain: 'datahub.austintexas.gov',
      name: 'City of Austin Council Voting Record',
      licence: 'Public Domain',
      resourceUrl: 'https://datahub.austintexas.gov/resource/3c89-i35a.json',
      roles: {
        member: ['voter_name'],
        vote: ['vote_id', 'voter_name', 'voter_district', 'voter_title', 'vote_cast'],
        date: ['meeting_date'],
      },
      government: 'gov',
      queries: ['council votes'],
      listed: true,
    });
    expect(found[0]).toMatchObject({ domain: 'data.cambridgema.gov', listed: false });
  });

  it('a non-government domain is left out', async () => {
    expect(governmentBasis('data.seattle.gov', new Set())).toBe('gov');
    expect(governmentBasis('data.cityofnewyork.us', new Set())).toBe('us');
    expect(governmentBasis('data.winnipeg.ca', new Set(['winnipeg']))).toBe('census_website');
    expect(governmentBasis('www.example.com', new Set(['dallas']))).toBeNull();
    expect(
      governmentLabels(['https://www.dallasopendata.com/', null, 'not a web address']),
    ).toEqual(new Set(['dallasopendata']));

    // Winnipeg's set (.ca) is never a government's here; Dallas's open-data domain is one only
    // when a government's Census web address carries its label.
    const { ctx } = await harness();
    const plain = await searchVoteSets(ctx, { governmentLabels: new Set(['dallascityhall']) });
    expect(plain.map((candidate) => candidate.domain)).toEqual([
      'data.cambridgema.gov',
      'datahub.austintexas.gov',
    ]);
    const labelled = await searchVoteSets(ctx, { governmentLabels: new Set(['dallasopendata']) });
    expect(labelled.map((candidate) => candidate.domain)).toEqual([
      'data.cambridgema.gov',
      'datahub.austintexas.gov',
      'www.dallasopendata.com',
    ]);
    expect(labelled[2]).toMatchObject({
      datasetId: 'ts5d-gdq6',
      government: 'census_website',
      listed: true,
    });
  });

  it('without a stored listing only .gov and .us domains count', async () => {
    const { ctx } = await harness();
    const found = await searchVoteSets(ctx);
    expect(found.map((candidate) => candidate.datasetId)).toEqual(['43xr-6qqz', '3c89-i35a']);
  });

  it('pages each search until a page is empty and merges repeats', async () => {
    const page = await savedPage();
    const { fetcher, requests } = catalogFetcher((q, offset) =>
      (q === 'council votes' || q === 'voting record') && offset === 0 ? page : EMPTY,
    );
    const found = await searchVoteSets(s09Context(createMemoryBucket(), fetcher), {
      governmentLabels: new Set(),
    });
    expect(found).toHaveLength(2);
    expect(found[0]?.queries).toEqual(['council votes', 'voting record']);
    const asked = requests.map((req) => {
      const url = new URL(req.url);
      return [url.searchParams.get('q'), url.searchParams.get('offset')];
    });
    expect(asked).toEqual([
      ['council votes', '0'],
      ['council votes', '100'],
      ['roll call votes', '0'],
      ['board votes', '0'],
      ['voting record', '0'],
      ['voting record', '100'],
    ]);
    for (const req of requests) {
      expect(req.class).toBe('api');
      const url = new URL(req.url);
      expect(`${url.origin}${url.pathname}`).toBe('https://api.us.socrata.com/api/catalog/v1');
      expect(url.searchParams.get('only')).toBe('datasets');
      expect(url.searchParams.get('limit')).toBe('100');
    }
    expect(VOTE_SET_QUERIES).toHaveLength(4);
  });

  it('stops at the page limit and throws on a refused request', async () => {
    const page = await savedPage();
    const always = catalogFetcher(() => page);
    await searchVoteSets(s09Context(createMemoryBucket(), always.fetcher), {
      governmentLabels: new Set(),
      maxPages: 2,
    });
    expect(always.requests).toHaveLength(8);

    const refused = catalogFetcher(() => ({ kind: 'disallowed', reason: 'daily_cap' }));
    await expect(
      searchVoteSets(s09Context(createMemoryBucket(), refused.fetcher), {
        governmentLabels: new Set(),
      }),
    ).rejects.toBeInstanceOf(CatalogError);
  });
});
