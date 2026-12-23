import { gunzipSync } from 'node:zlib';
import { DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { searchRerankFacts, toSearchRerankOffice } from '@citizenrun/db';
import {
  captureLogs,
  getTestBucket,
  getTestDb,
  getTestObject,
  insertDistrict,
  insertJurisdiction,
  insertOffice,
  insertOfficePower,
  insertSearchLogRow,
  insertUser,
  listTestKeys,
} from '@citizenrun/db/testing';
import { newId, searchRerankFeatures } from '@citizenrun/shared';
import { marker } from '@citizenrun/shared/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { runJob } from '../../testing/job.ts';
import { createMlExportJob } from './export.ts';

// The search re-rank inputs of the training export (L-search-rerank, J-ml.export).

const QUERY = 'who sets my electric rates';
const RATES = 'utility-rates';
const SCORE = 0.7123;
const LINE_KEYS = [
  'query',
  'power_scores',
  'result_office_ids',
  'clicked_office_id',
  'day',
  'best_power_score',
  'result_count',
  'question',
  'results',
];

type Line = Record<string, unknown>;

function asRecord(value: unknown): Line {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new TypeError('not an object');
  }
  return Object.fromEntries(Object.entries(value));
}

function entriesOf(line: Line | undefined): Line[] {
  if (!Array.isArray(line?.results)) {
    throw new TypeError('the line has no results');
  }
  return line.results.map(asRecord);
}

async function objectText(key: string): Promise<string> {
  const bytes = await getTestObject('data', key);
  if (bytes === null) {
    throw new Error('missing object');
  }
  return key.endsWith('.gz')
    ? gunzipSync(bytes).toString('utf8')
    : Buffer.from(bytes).toString('utf8');
}

/** One export run: its search lines, and every decompressed byte under its prefix as text. */
async function exportSearch(): Promise<{ lines: Line[]; everything: string }> {
  expect((await runJob(createMlExportJob(() => new Uint8Array(32)), {})).outcome).toBe('completed');
  const pointer = await objectText('ml/latest.json');
  const prefix = String(asRecord(JSON.parse(pointer)).prefix);
  const texts = [pointer];
  let lines: Line[] = [];
  for (const key of await listTestKeys('data', prefix)) {
    const text = await objectText(key);
    texts.push(text);
    if (key === `${prefix}search.ndjson.gz`) {
      lines = text
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => asRecord(JSON.parse(line)));
    }
  }
  return { lines, everything: texts.join('\n') };
}

type OfficeSpec = {
  type: string;
  population: number | null;
  jurisdictionPopulation: number | null;
  rates?: 1 | 2 | 3;
};

async function office(spec: OfficeSpec): Promise<string> {
  const db = getTestDb();
  const jurisdiction = await insertJurisdiction(db, { population: spec.jurisdictionPopulation });
  const district = await insertDistrict(db, {
    jurisdictionId: jurisdiction.id,
    population: spec.population,
  });
  const row = await insertOffice(db, {
    jurisdictionId: jurisdiction.id,
    districtId: district.id,
    officeTypeId: spec.type,
  });
  if (spec.rates !== undefined) {
    await insertOfficePower(db, { officeId: row.id, powerId: RATES, relevance: spec.rates });
  }
  return row.id;
}

/** A local office of the rates, a state office of the rates and a federal office with no facts. */
async function threeOffices(): Promise<{ a: string; b: string; c: string }> {
  return {
    a: await office({
      type: 'city-council',
      population: 12_000,
      jurisdictionPopulation: 90_000,
      rates: 3,
    }),
    b: await office({
      type: 'attorney-general',
      population: null,
      jurisdictionPopulation: 500_000,
      rates: 1,
    }),
    c: await office({ type: 'us-house', population: null, jurisdictionPopulation: null }),
  };
}

/** The same search logged `times` times; the search numbered `clickedAt` holds the click. */
async function logSearch(
  officeIds: readonly string[],
  options: { query?: string; times?: number; clicked?: string; clickedAt?: number } = {},
): Promise<void> {
  for (let i = 0; i < (options.times ?? 5); i += 1) {
    const clicked = options.clickedAt === undefined || options.clickedAt === i;
    await insertSearchLogRow(getTestDb(), {
      query: options.query ?? QUERY,
      powerScores: [{ power_id: RATES, score: SCORE }],
      resultOfficeIds: [...officeIds],
      resultCount: officeIds.length,
      clickedOfficeId: clicked ? (options.clicked ?? null) : null,
    });
  }
}

beforeEach(async () => {
  const keys = await listTestKeys('data', 'ml/');
  if (keys.length > 0) {
    const data = await getTestBucket('data');
    await data.client.send(
      new DeleteObjectsCommand({
        Bucket: data.bucket,
        Delete: { Objects: keys.map((key) => ({ Key: key })), Quiet: true },
      }),
    );
  }
  captureLogs().clear();
});

describe('the search features of the training export', () => {
  it('search lines carry per-result features', async () => {
    const { a, b, c } = await threeOffices();
    await logSearch([a, b, c], { clicked: b, clickedAt: 2 });
    const { lines } = await exportSearch();
    expect(lines).toHaveLength(5);
    for (const [index, line] of lines.entries()) {
      expect(Object.keys(line)).toEqual(LINE_KEYS);
      expect(line).toMatchObject({
        query: QUERY,
        result_office_ids: [a, b, c],
        clicked_office_id: index === 2 ? b : null,
        best_power_score: SCORE,
        result_count: 3,
        question: 1,
      });
      expect(line.results).toEqual([
        {
          rules_rank: 0,
          office_level: 0,
          power_match: 1,
          power_relevance: 3,
          log10_population: Math.log10(12_000),
          clicked: 0,
        },
        {
          rules_rank: 1,
          office_level: 2,
          power_match: 1,
          power_relevance: 1,
          log10_population: Math.log10(500_000),
          clicked: index === 2 ? 1 : 0,
        },
        { rules_rank: 2, office_level: 3, power_match: 0, power_relevance: 0, clicked: 0 },
      ]);
      expect(entriesOf(line).map((entry) => Object.keys(entry))[0]).toEqual([
        'rules_rank',
        'office_level',
        'power_match',
        'power_relevance',
        'log10_population',
        'clicked',
      ]);
    }
  });

  it("the export's features are the API's", async () => {
    const { a, b, c } = await threeOffices();
    await logSearch([a, b, c], { clicked: b, clickedAt: 2 });
    const line = (await exportSearch()).lines[2];
    const entries = entriesOf(line);
    expect(entries).toHaveLength(3);
    for (const [k, id] of [a, b, c].entries()) {
      const fact = (await searchRerankFacts(getTestDb(), [id], [RATES])).get(id);
      if (fact === undefined) {
        throw new Error('The office has no fact.');
      }
      const served = searchRerankFeatures(toSearchRerankOffice(fact, [RATES]), k, {
        normalized: QUERY,
        loggedPowers: [{ powerId: RATES, score: SCORE }],
        officeCount: 3,
      });
      const { clicked, ...exported } = entries[k] ?? {};
      expect(clicked).toBe(k === 1 ? 1 : 0);
      expect({
        ...exported,
        best_power_score: line?.best_power_score,
        result_count: line?.result_count,
        question: line?.question,
      }).toEqual(served);
    }
  });

  it('only queries seen at least 5 times', async () => {
    const { a } = await threeOffices();
    await logSearch([a], { query: 'fixture four times', times: 4 });
    await logSearch([a], { query: 'fixture five times' });
    await logSearch([a], { query: 'fixture mixed case', times: 3 });
    await logSearch([a], { query: 'Fixture MIXED Case', times: 2 });
    const queries = (await exportSearch()).lines.map((line) => String(line.query).toLowerCase());
    expect(queries.filter((query) => query === 'fixture four times')).toHaveLength(0);
    expect(queries.filter((query) => query === 'fixture five times')).toHaveLength(5);
    expect(queries.filter((query) => query === 'fixture mixed case')).toHaveLength(5);
  });

  it('every search once, in id order, over more than one batch', async () => {
    // Ids of one to four digits: their order as text is not their order as numbers. Each search
    // shows one office that no longer exists, numbered as its row, so the lines can be told apart.
    const shown = (n: number): string => `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`;
    const count = 2_100;
    await getTestDb().execute(
      sql`insert into search_log (id, query, result_office_ids)
          overriding system value
          select n, ${QUERY}::text,
                 array[('00000000-0000-7000-8000-' || lpad(n::text, 12, '0'))::uuid]
          from generate_series(1, ${count}::int) as n`,
    );
    const { lines } = await exportSearch();
    expect(lines.map((line) => line.result_office_ids)).toEqual(
      Array.from({ length: count }, (_, index) => [shown(index + 1)]),
    );
  });

  it('the first 20 results only', async () => {
    const ids: string[] = [];
    for (let i = 0; i < 25; i += 1) {
      ids.push((await insertOffice(getTestDb())).id);
    }
    await logSearch(ids, { clicked: ids[22] ?? '' });
    const { lines } = await exportSearch();
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      const entries = entriesOf(line);
      expect(entries.map((entry) => entry.rules_rank)).toEqual(
        Array.from({ length: 20 }, (_, i) => i),
      );
      expect(entries.every((entry) => entry.clicked === 0)).toBe(true);
      expect(line.result_office_ids).toEqual(ids);
      expect(line.result_count).toBe(25);
    }
  });

  it('an id with no office row gets no entry', async () => {
    const { a, c } = await threeOffices();
    await logSearch([a, newId(), c]);
    const { lines } = await exportSearch();
    expect(lines).toHaveLength(5);
    expect(entriesOf(lines[0]).map((entry) => entry.rules_rank)).toEqual([0, 2]);
  });

  it('an office shown twice is clicked once, and a missing count is the number of offices', async () => {
    const { a, b } = await threeOffices();
    for (let i = 0; i < 5; i += 1) {
      await insertSearchLogRow(getTestDb(), {
        query: 'fixture county',
        resultOfficeIds: [a, b, a],
        clickedOfficeId: a,
      });
    }
    const line = (await exportSearch()).lines[0];
    expect(entriesOf(line).map((entry) => entry.clicked)).toEqual([1, 0, 0]);
    expect(line).toMatchObject({ best_power_score: 0, result_count: 3, question: 0 });
    // No logged power: an office that holds one still has no match.
    expect(entriesOf(line).map((entry) => entry.power_match)).toEqual([0, 0, 0]);
  });

  it('numbers and codes only', async () => {
    const db = getTestDb();
    const handle = `test_${marker().replace(/[^a-z0-9]/gi, '').slice(-12).toLowerCase()}`;
    const users = [
      await insertUser(db, { handle, email: `${marker()}@example.test` }),
      await insertUser(db),
    ];
    const { a, b, c } = await threeOffices();
    await logSearch([a, b, c], { clicked: a });
    const { lines, everything } = await exportSearch();
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      const values = [line.best_power_score, line.result_count, line.question];
      for (const entry of entriesOf(line)) {
        values.push(...Object.values(entry));
      }
      expect(values.every((value) => typeof value === 'number' && Number.isFinite(value))).toBe(
        true,
      );
    }
    for (const user of users) {
      expect(everything).not.toContain(user.id);
      expect(everything).not.toContain(user.handle);
      expect(everything).not.toContain(user.email);
    }
  });

  it('a line with no office', async () => {
    await logSearch([], { query: 'fixture nowhere' });
    const { lines } = await exportSearch();
    expect(lines).toHaveLength(5);
    for (const line of lines) {
      expect(Object.keys(line)).toEqual(LINE_KEYS);
      expect(line).toMatchObject({
        results: [],
        best_power_score: null,
        result_count: null,
        question: null,
      });
    }
  });
});
