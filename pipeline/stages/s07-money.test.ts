import { join } from 'node:path';
import { BOfficeholderSchema } from '@citizenrun/shared';
import type { BOfficeholder } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fixtureContext } from '../extract/queue.fixtures.ts';
import { FactSchema } from '../lib/facts.ts';
import { readStageMeta, readStageRows, runStage } from '../lib/runner.ts';
import type { StageModule } from '../lib/runner.ts';
import { WeballFormatError, fecIdsToBioguide, parseWeballText } from '../sources/fec.ts';
import type { WeballRow } from '../sources/fec.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import { cashFacts, makeS07Money } from './s07-money.ts';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 's07');
const CHECKED_AT = '2026-11-16T12:00:00.000Z';
const INCUMBENT = 'H2NC02287';
const INCUMBENT_PAGE = 'https://www.fec.gov/data/candidate/H2NC02287/';

async function sample(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return new TextDecoder('utf-8').decode(bytes);
}

/** A current officeholder row of a fixture office held by `bioguide`. */
function holder(bioguide: string, over: Partial<BOfficeholder> = {}): BOfficeholder {
  return BOfficeholderSchema.parse({
    source_key: `fixture-us-house-${bioguide.toLowerCase()}|bioguide:${bioguide}|`,
    office_key: `fixture-us-house-${bioguide.toLowerCase()}`,
    person_key: `bioguide:${bioguide}`,
    seat_label: null,
    since: null,
    until: null,
    seat_up_next: true,
    term_limited: null,
    not_running: null,
    cash_on_hand_cents: null,
    cash_as_of: null,
    cash_source_url: null,
    ...over,
  });
}

/** A row like the saved incumbent's, with the given changes. */
function row(over: Partial<WeballRow>): WeballRow {
  return {
    candId: INCUMBENT,
    ici: 'I',
    cohCopText: '100.00',
    cohCopCents: 10000,
    officeState: 'NC',
    officeDistrict: '01',
    coverageEndText: '06/30/2026',
    coverageEnd: '2026-06-30',
    cycle: 2026,
    ...over,
  };
}

const MAP: ReadonlyMap<string, string> = new Map([[INCUMBENT, 'D000230']]);

describe('cashFacts', () => {
  it('the saved excerpt maps one incumbent', async () => {
    const rows = parseWeballText(await sample('weball26-excerpt.txt'), 2026);
    const { map } = fecIdsToBioguide(await sample('legislators-fec-excerpt.csv'));
    const holders = [holder('D000230'), holder('C000127'), holder('K000367')];
    const { facts, counts } = cashFacts({
      rows,
      fecToBioguide: map,
      officeholders: holders,
      checkedAt: CHECKED_AT,
    });
    expect(facts.map((fact) => [fact.table, fact.key, fact.field, fact.value])).toEqual([
      ['officeholders', holders[0]?.source_key, 'cash_on_hand_cents', 82581773],
      ['officeholders', holders[0]?.source_key, 'cash_as_of', '2026-10-14'],
      ['officeholders', holders[0]?.source_key, 'cash_source_url', INCUMBENT_PAGE],
    ]);
    expect(facts.every((fact) => fact.origin === 's07-money')).toBe(true);
    for (const fact of facts) {
      expect(FactSchema.parse(fact)).toEqual(fact);
    }
    expect(counts).toEqual({
      incumbents: 1,
      matched: 1,
      fec_unmatched: 0,
      coverage_end_missing: 0,
      cash_invalid: 0,
      facts: 3,
    });
  });

  it('the newest coverage end wins across the two cycle files', () => {
    const holders = [holder('D000230')];
    const run = (rows: WeballRow[]) =>
      cashFacts({ rows, fecToBioguide: MAP, officeholders: holders, checkedAt: CHECKED_AT })
        .facts.filter((fact) => fact.field === 'cash_on_hand_cents')
        .map((fact) => fact.value);
    const previous = row({
      cycle: 2024,
      cohCopText: '7.00',
      cohCopCents: 700,
      coverageEndText: '12/31/2024',
      coverageEnd: '2024-12-31',
    });
    const current = row({ cohCopText: '9.00', cohCopCents: 900 });
    expect(run([previous, current])).toEqual([900]);
    expect(run([current, previous])).toEqual([900]);
    // A later date in the previous cycle's file wins over an earlier one in the current file.
    const laterPrevious = row({
      ...previous,
      coverageEndText: '07/31/2026',
      coverageEnd: '2026-07-31',
    });
    expect(run([current, laterPrevious])).toEqual([700]);
    // Equal dates: the current cycle's row.
    const samePrevious = row({
      ...previous,
      coverageEndText: '06/30/2026',
      coverageEnd: '2026-06-30',
    });
    expect(run([samePrevious, current])).toEqual([900]);
    expect(run([current, samePrevious])).toEqual([900]);
  });

  it('a challenger gets no fact', () => {
    const { facts, counts } = cashFacts({
      rows: [row({ ici: 'C' }), row({ ici: 'O' })],
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    expect(facts).toEqual([]);
    expect(counts.incumbents).toBe(0);
  });

  it('negative cash is skipped', () => {
    const { facts, counts } = cashFacts({
      rows: [row({ cohCopText: '-5.00', cohCopCents: -500 })],
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    expect(facts).toEqual([]);
    expect(counts.cash_invalid).toBe(1);
    const unreadable = cashFacts({
      rows: [row({ cohCopText: '1.234', cohCopCents: null })],
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    expect(unreadable.facts).toEqual([]);
    expect(unreadable.counts.cash_invalid).toBe(1);
  });

  it('a row with no coverage end and an id with no member are counted, not used', () => {
    const { facts, counts } = cashFacts({
      rows: [
        row({ coverageEndText: '', coverageEnd: null }),
        row({ candId: 'H9ZZ00001', officeState: 'ZZ' }),
      ],
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    expect(facts).toEqual([]);
    expect(counts).toMatchObject({
      incumbents: 2,
      matched: 1,
      fec_unmatched: 1,
      coverage_end_missing: 1,
      facts: 0,
    });
  });

  it('a member who has left office gets no fact', () => {
    const { facts } = cashFacts({
      rows: [row({})],
      fecToBioguide: MAP,
      officeholders: [holder('D000230', { until: '2026-01-03' })],
      checkedAt: CHECKED_AT,
    });
    expect(facts).toEqual([]);
    // A holder who is not a member of Congress gets none either.
    const local = cashFacts({
      rows: [row({})],
      fecToBioguide: MAP,
      officeholders: [holder('D000230', { person_key: 'openstates:ocd-person/fixture' })],
      checkedAt: CHECKED_AT,
    });
    expect(local.facts).toEqual([]);
  });

  it('the evidence is a dataset row with its quote', async () => {
    const rows = parseWeballText(await sample('weball26-excerpt.txt'), 2026);
    const { facts } = cashFacts({
      rows,
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    expect(facts).toHaveLength(3);
    for (const fact of facts) {
      expect(fact.evidence).toEqual({
        kind: 'dataset',
        value: fact.value,
        source_url: INCUMBENT_PAGE,
        quote: 'H2NC02287 COH_COP 825817.73 CVG_END_DT 10/14/2026',
        rule_citation: null,
        checked_at: CHECKED_AT,
      });
    }
  });

  it('no fact names a person or carries an address', async () => {
    const text = await sample('weball26-excerpt.txt');
    const names = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line) => line.split('|')[1] ?? '');
    const { facts } = cashFacts({
      rows: parseWeballText(text, 2026),
      fecToBioguide: MAP,
      officeholders: [holder('D000230')],
      checkedAt: CHECKED_AT,
    });
    const body = JSON.stringify(facts);
    for (const name of names) {
      expect(name.length).toBeGreaterThan(0);
      expect(body).not.toContain(name);
      for (const part of name.split(/[\s,]+/).filter((word) => word.length > 3)) {
        expect(body).not.toContain(part);
      }
    }
    expect(new Set(facts.map((fact) => fact.field))).toEqual(
      new Set(['cash_on_hand_cents', 'cash_as_of', 'cash_source_url']),
    );
    expect(body).not.toMatch(/street|address|\bzip\b/i);
  });
});

/** Writes the state's known-bodies officeholders with the runner, as stage 2 does. */
function knownStage(state: string, holders: readonly BOfficeholder[]): StageModule {
  return {
    id: 's02-known',
    milestone: 2,
    blockingChecks: [],
    states: () => Promise.resolve([state]),
    async run(_ctx, _state, opts) {
      const file = await opts.out.writeRows('officeholders', holders);
      return { files: [file], checks: [], datasets: {} };
    },
  };
}

describe('s07-money', () => {
  it('writes the facts and coverage of a state with weball_format passed', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'money-1' });
    await runStage(knownStage('NC', [holder('D000230')]), ctx, ['NC'], { dryRun: false });
    const rows = parseWeballText(await sample('weball26-excerpt.txt'), 2026);
    const legislators = await sample('legislators-fec-excerpt.csv');
    const stage = makeS07Money({
      loadWeball: () =>
        Promise.resolve({
          rows: [...rows, row({ candId: 'S6MN00267', officeState: 'MN' })],
          datasets: {
            'fec-weball:2026': {
              edition: '2026-11-16',
              downloaded_on: '2026-11-16',
              source_url: 'https://www.fec.gov/files/bulk-downloads/2026/weball26.zip',
            },
          },
        }),
      loadLegislators: () => Promise.resolve({ key: 'fixture', text: legislators }),
    });
    expect(await stage.states(ctx)).toEqual(['NC']);
    expect((await runStage(stage, ctx, 'all', { dryRun: false })).exitCode).toBe(0);
    const meta = await readStageMeta(bucket, 's07-money', 'NC');
    expect(meta?.files.map((file) => [file.name, file.rows])).toEqual([
      ['facts', 3],
      ['coverage', 7],
    ]);
    expect(meta?.checks).toEqual([{ name: 'weball_format', passed: true, detail: 'rows=4' }]);
    expect(Object.keys(meta?.datasets ?? {})).toEqual(['fec-weball:2026']);
    const facts = [];
    for await (const fact of readStageRows(bucket, 's07-money', 'NC', 'facts', FactSchema)) {
      facts.push(fact);
    }
    expect(facts.map((fact) => fact.field)).toEqual([
      'cash_on_hand_cents',
      'cash_as_of',
      'cash_source_url',
    ]);
  });

  it('a file of the wrong shape fails weball_format and keeps the last output', async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext(bucket, { runId: 'money-2' });
    await runStage(knownStage('NC', [holder('D000230')]), ctx, ['NC'], { dryRun: false });
    const stage = makeS07Money({
      loadWeball: () => Promise.reject(new WeballFormatError(12, 29)),
      loadLegislators: () => Promise.reject(new Error('not read after a format failure')),
    });
    const result = await runStage(stage, ctx, ['NC'], { dryRun: false });
    expect(result.exitCode).not.toBe(0);
    expect(await readStageMeta(bucket, 's07-money', 'NC')).toBeNull();
  });
});
