import { describe, expect, it } from 'vitest';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { s09Context, saved, scriptFetcher } from '../__fixtures__/s09/zz-s09.ts';
import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import {
  WikidataQidError,
  WikidataQueryError,
  currentHolders,
  holdersQuery,
  parsePastHoldings,
  parsePersonLabels,
  parsePersonMedia,
  pastHolderRows,
  pastHoldings,
  pastHoldingsQuery,
  personLabels,
  personLabelsQuery,
  personMedia,
  personMediaQuery,
  statementReference,
} from './wikidata.ts';

const ENTITY = 'http://www.wikidata.org/entity/';
const GOVERNOR = 'Q999000100'; // a made-up governor position
const CHECKED = '2026-12-14T03:00:00.000Z';

type PastFields = {
  st?: string;
  person: string;
  label: string;
  start?: string;
  startPrecision?: string;
  end?: string;
  endPrecision?: string;
  article?: string;
  refUrl?: string;
  statedIn?: string;
};

/** A made-up answer to `pastHoldingsQuery`. */
function pastAnswer(rows: readonly PastFields[]): unknown {
  const literal = (value: string) => ({ type: 'literal', value });
  return {
    head: { vars: [] },
    results: {
      bindings: rows.map((row) => ({
        ...(row.st === undefined
          ? {}
          : { st: { type: 'uri', value: `${ENTITY}statement/${row.st}` } }),
        person: { type: 'uri', value: `${ENTITY}${row.person}` },
        personLabel: literal(row.label),
        ...(row.article === undefined ? {} : { article: { type: 'uri', value: row.article } }),
        ...(row.start === undefined
          ? {}
          : { start: literal(row.start), startPrecision: literal(row.startPrecision ?? '11') }),
        ...(row.end === undefined
          ? {}
          : { end: literal(row.end), endPrecision: literal(row.endPrecision ?? '11') }),
        ...(row.refUrl === undefined ? {} : { refUrl: { type: 'uri', value: row.refUrl } }),
        ...(row.statedIn === undefined ? {} : { statedIn: { type: 'uri', value: row.statedIn } }),
      })),
    },
  };
}

const GOVERNORS = pastAnswer([
  {
    st: 'Q999000201-AAAA',
    person: 'Q999000201',
    label: 'Fixture Governor One',
    article: 'https://en.wikipedia.org/wiki/Fixture_Governor_One',
    start: '2015-01-05T00:00:00Z',
    end: '2019-01-07T00:00:00Z',
    refUrl: 'https://www.example.gov/fixture-governors',
  },
  {
    st: 'Q999000201-AAAA',
    person: 'Q999000201',
    label: 'Fixture Governor One',
    start: '2015-01-05T00:00:00Z',
    end: '2019-01-07T00:00:00Z',
    statedIn: `${ENTITY}Q999000900`,
  },
  // no start date: never invented
  {
    st: 'Q999000202-BBBB',
    person: 'Q999000202',
    label: 'Fixture Governor Two',
    end: '2019-01-07T00:00:00Z',
  },
  // the end only to the month
  {
    st: 'Q999000203-CCCC',
    person: 'Q999000203',
    label: 'Fixture Governor Three',
    start: '2017-01-09T00:00:00Z',
    end: '2021-01-01T00:00:00Z',
    endPrecision: '10',
  },
  // a holding that ends after today is not past yet
  {
    st: 'Q999000204-DDDD',
    person: 'Q999000204',
    label: 'Fixture Governor Four',
    start: '2023-01-02T00:00:00Z',
    end: '2027-01-04T00:00:00Z',
  },
]);

describe('currentHolders', () => {
  it('the saved response gives the holders', async () => {
    const bucket = createMemoryBucket();
    // North Carolina State Treasurer (Q7054613). Wikidata gives six items whose P39 statement has
    // no end time; one has no English label (its label is its id), so it names no one.
    const body = (await saved('wikidata-holders.json')).bytes;
    const fetcher = scriptFetcher(bucket, () => ({
      body,
      contentType: 'application/sparql-results+json',
    }));
    const holders = await currentHolders(s09Context(bucket, fetcher), 'Q7054613');
    expect(holders).toEqual([
      { personQid: 'Q4889151', label: 'Benjamin R. Lacy', enwikiTitle: 'Benjamin R. Lacy' },
      { personQid: 'Q5210439', label: 'Dale Folwell', enwikiTitle: 'Dale Folwell' },
      { personQid: 'Q7326170', label: 'Richard H. Moore', enwikiTitle: 'Richard H. Moore' },
      { personQid: 'Q7411349', label: 'Samuel F. Patterson', enwikiTitle: 'Samuel F. Patterson' },
      {
        personQid: 'Q109517089',
        label: 'Samuel McDowell Tate',
        enwikiTitle: 'Samuel McDowell Tate',
      },
    ]);
    const req = fetcher.requests[0]?.req;
    expect(req?.class).toBe('api');
    expect(req?.headers).toEqual({ Accept: 'application/sparql-results+json' });
    const url = new URL(req?.url ?? '');
    expect(url.origin + url.pathname).toBe('https://query.wikidata.org/sparql');
    expect(url.searchParams.get('format')).toBe('json');
    expect(url.searchParams.get('query')).toBe(holdersQuery('Q7054613'));
    expect(holdersQuery('Q4115189')).toContain('?st ps:P39 wd:Q4115189 .');
    expect(holdersQuery('Q4115189')).toContain('FILTER NOT EXISTS { ?st pq:P582 ?end }');
    expect(holdersQuery('Q4115189')).toContain('OPTIONAL { ?st pq:P580 ?start }');
    expect(holdersQuery('Q4115189')).toContain('FILTER(!BOUND(?start) || ?start <= NOW())');
  });

  it('a malformed Q-id is refused before a request', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => undefined);
    const ctx = s09Context(bucket, fetcher);
    for (const qid of ['Q', '4115189', 'Q41 } . ?x ?y ?z', 'q4115189', 'P39']) {
      await expect(currentHolders(ctx, qid)).rejects.toBeInstanceOf(WikidataQidError);
    }
    expect(fetcher.requests).toHaveLength(0);
  });

  it('a refused query is an error naming the reason', async () => {
    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({ kind: 'disallowed', reason: 'blocked_host' }));
    await expect(currentHolders(s09Context(bucket, fetcher), 'Q1')).rejects.toMatchObject({
      constructor: WikidataQueryError,
      reason: 'blocked_host',
    });
  });
});

describe('pastHoldings', () => {
  it('a governor whose statement ends in 2019 gives a row with until; one with no start date gives none', () => {
    const holdings = parsePastHoldings(GOVERNORS, GOVERNOR);
    expect(holdings).toEqual([
      {
        statement: 'Q999000201-AAAA',
        positionQid: GOVERNOR,
        personQid: 'Q999000201',
        label: 'Fixture Governor One',
        enwikiTitle: 'Fixture Governor One',
        start: '2015-01-05',
        end: '2019-01-07',
        reference: 'https://www.example.gov/fixture-governors',
      },
      expect.objectContaining({ personQid: 'Q999000204', end: '2027-01-04' }),
    ]);
    const rows = pastHolderRows({
      officeKey: 'zz-governor',
      holdings,
      today: '2026-12-14',
      checkedAt: CHECKED,
    });
    expect(rows.officeholders).toHaveLength(1);
    const [row] = rows.officeholders;
    expect(row).toMatchObject({
      source_key: 'zz-governor|wikidata:Q999000201|2015-01-05',
      office_key: 'zz-governor',
      person_key: 'wikidata:Q999000201',
      since: '2015-01-05',
      until: '2019-01-07',
      term_end: null,
    });
    // The row cites the item and the statement's own reference.
    const quote =
      'Q999000201 Fixture Governor One: position held Q999000100, start time 2015-01-05, ' +
      'end time 2019-01-07, reference https://www.example.gov/fixture-governors';
    expect(row?.field_meta.person).toEqual({
      source_url: 'https://www.wikidata.org/wiki/Q999000201',
      quote,
      confidence: 'medium',
      checked_at: CHECKED,
    });
    expect(row?.field_meta.since).toEqual(row?.field_meta.person);
    expect(BOfficeholderSchema.parse(row)).toEqual(row);
    expect(
      rows.people.map((person) => [person.source_key, person.first_name, person.last_name]),
    ).toEqual([['wikidata:Q999000201', 'Fixture', 'One']]);
    for (const person of rows.people) expect(BPersonSchema.parse(person)).toEqual(person);
    expect(rows.people[0]?.origin.datasets).toEqual(['wikidata']);
  });

  it('the past query reads ended statements since 2017 with their start and references', async () => {
    const query = pastHoldingsQuery('Q4115189');
    expect(query).toContain('?st ps:P39 wd:Q4115189 .');
    expect(query).toContain('?st pqv:P582 ?endValue');
    expect(query).toContain('FILTER(?end >= "2017-01-01T00:00:00Z"^^xsd:dateTime)');
    expect(query).toContain('OPTIONAL { ?st pqv:P580 ?startValue');
    expect(query).toContain('pr:P854 ?refUrl');
    expect(query).not.toContain('FILTER NOT EXISTS');

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: JSON.stringify(GOVERNORS),
      contentType: 'application/sparql-results+json',
    }));
    const holdings = await pastHoldings(s09Context(bucket, fetcher), GOVERNOR);
    expect(holdings.map((holding) => holding.personQid)).toEqual(['Q999000201', 'Q999000204']);
    const url = new URL(fetcher.requests[0]?.req.url ?? '');
    expect(url.origin + url.pathname).toBe('https://query.wikidata.org/sparql');
    expect(url.searchParams.get('query')).toBe(pastHoldingsQuery(GOVERNOR));
    expect(fetcher.requests[0]?.req.class).toBe('api');
    await expect(pastHoldings(s09Context(bucket, fetcher), 'Q1 } .')).rejects.toBeInstanceOf(
      WikidataQidError,
    );
    expect(fetcher.requests).toHaveLength(1);
  });

  it('an end before 2017, an end before the start, two starts and a bare label give no holding', () => {
    const holdings = parsePastHoldings(
      pastAnswer([
        {
          st: 'Q999000205-EEEE',
          person: 'Q999000205',
          label: 'Fixture Governor Five',
          start: '2011-01-03T00:00:00Z',
          end: '2016-12-31T00:00:00Z',
        },
        {
          st: 'Q999000206-FFFF',
          person: 'Q999000206',
          label: 'Fixture Governor Six',
          start: '2020-01-03T00:00:00Z',
          end: '2019-12-31T00:00:00Z',
        },
        {
          st: 'Q999000207-GGGG',
          person: 'Q999000207',
          label: 'Fixture Governor Seven',
          start: '2015-01-05T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
        },
        {
          st: 'Q999000207-GGGG',
          person: 'Q999000207',
          label: 'Fixture Governor Seven',
          start: '2015-01-06T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
        },
        {
          st: 'Q999000208-HHHH',
          person: 'Q999000208',
          label: 'Q999000208',
          start: '2015-01-05T00:00:00Z',
          end: '2019-01-07T00:00:00Z',
        },
      ]),
      GOVERNOR,
    );
    expect(holdings).toEqual([]);
    expect(() => parsePastHoldings({ results: {} }, GOVERNOR)).toThrow(WikidataQueryError);
  });

  it('requests en,mul labels so items with only a shared mul label are kept', () => {
    expect(holdersQuery(GOVERNOR)).toContain('wikibase:language "en,mul"');
    expect(pastHoldingsQuery(GOVERNOR)).toContain('wikibase:language "en,mul"');
  });

  it("a statement's reference is its URL, else its stated-in item, else none", () => {
    expect(
      statementReference(
        ['https://b.example.gov/x', 'ftp://a.example.gov/y', 'https://a.example.gov/z'],
        [`${ENTITY}Q5`],
      ),
    ).toBe('https://a.example.gov/z');
    expect(
      statementReference(
        [`https://example.gov/${'x'.repeat(600)}`],
        [`${ENTITY}Q7`, `${ENTITY}Q5`],
      ),
    ).toBe('https://www.wikidata.org/wiki/Q5');
    expect(statementReference([], [])).toBeNull();
  });
});

describe('personMedia', () => {
  it('queries and parses English Wikipedia titles and P18 Commons filenames', async () => {
    const query = personMediaQuery(['Q9990001', 'Q9990002']);
    expect(query).toContain('VALUES ?person { wd:Q9990001 wd:Q9990002 }');
    expect(query).toContain('OPTIONAL { ?person wdt:P18 ?image . }');
    const answer = {
      results: {
        bindings: [
          {
            person: { value: `${ENTITY}Q9990001` },
            article: { value: 'https://en.wikipedia.org/wiki/Fixture_Governor' },
            image: {
              value: 'http://commons.wikimedia.org/wiki/Special:FilePath/Fixture_Gov_2026.jpg',
            },
          },
          {
            person: { value: `${ENTITY}Q9990002` },
            image: {
              value: 'https://commons.wikimedia.org/wiki/Special:FilePath/Fixture%20AG.png',
            },
          },
        ],
      },
    };
    const parsed = parsePersonMedia(answer);
    expect(parsed.get('Q9990001')).toEqual({
      personQid: 'Q9990001',
      enwikiTitle: 'Fixture Governor',
      commonsFiles: ['Fixture Gov 2026.jpg'],
    });
    expect(parsed.get('Q9990002')).toEqual({
      personQid: 'Q9990002',
      enwikiTitle: null,
      commonsFiles: ['Fixture AG.png'],
    });

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: JSON.stringify(answer),
      contentType: 'application/sparql-results+json',
    }));
    const fetched = await personMedia(s09Context(bucket, fetcher), ['Q9990002', 'Q9990001']);
    expect(fetched.size).toBe(2);
    expect(() => personMediaQuery(['bad'])).toThrow(WikidataQidError);
  });
});

describe('personLabels', () => {
  it('queries and parses English labels and Wikipedia titles, dropping bare Q-id labels', async () => {
    const query = personLabelsQuery(['Q887111', 'Q256334']);
    expect(query).toContain('VALUES ?person { wd:Q887111 wd:Q256334 }');
    expect(query).toContain('wikibase:language "en,mul"');
    const answer = {
      results: {
        bindings: [
          {
            person: { value: `${ENTITY}Q887111` },
            personLabel: { value: 'Fixture Prior Michigan' },
            article: { value: 'https://en.wikipedia.org/wiki/Fixture_Prior_Michigan' },
          },
          {
            person: { value: `${ENTITY}Q256334` },
            personLabel: { value: 'Q256334' },
          },
        ],
      },
    };
    const parsed = parsePersonLabels(answer);
    expect(parsed.size).toBe(1);
    expect(parsed.get('Q887111')).toEqual({
      personQid: 'Q887111',
      label: 'Fixture Prior Michigan',
      enwikiTitle: 'Fixture Prior Michigan',
    });

    const bucket = createMemoryBucket();
    const fetcher = scriptFetcher(bucket, () => ({
      body: JSON.stringify(answer),
      contentType: 'application/sparql-results+json',
    }));
    const fetched = await personLabels(s09Context(bucket, fetcher), ['Q887111', 'Q256334']);
    expect(fetched.get('Q887111')?.label).toBe('Fixture Prior Michigan');
    expect(() => personLabelsQuery(['not-a-qid'])).toThrow(WikidataQidError);
  });
});
