import { describe, expect, it } from 'vitest';
import { EDITION_LANES, lanesOf } from './lanes.ts';

const file = (name: string, sha: string, path = `${name}.ndjson.gz`) => ({
  name,
  path,
  sha256: sha.repeat(64),
});

describe('lanesOf', () => {
  const full = {
    kind: 'full',
    files: [
      file('offices', 'a'),
      file('elections', 'b'),
      file('people', 'c'),
      file('results', 'd'),
      file('filings', 'e'),
    ],
    datasets: {
      'fixture-old': { downloaded_on: '2026-11-02' },
      'fixture-new': { downloaded_on: '2027-01-14' },
    },
    filing_sources: [
      { fetched_at: '2027-01-15T04:00:00.000Z' },
      { fetched_at: null },
      { fetched_at: '2027-01-13T04:00:00.000Z' },
    ],
  };

  it('gives a full edition one entry for each lane it has files of', () => {
    const lanes = lanesOf(full);
    expect([...lanes.keys()]).toEqual(['calendar', 'people', 'results', 'filings']);
    expect(lanes.get('people')?.oldestSource).toBe('2026-11-02');
    expect(lanes.get('filings')?.oldestSource).toBe('2027-01-13T04:00:00.000Z');
  });

  it('changes a lane only with a file of its own, whatever their order', () => {
    const before = lanesOf(full);
    const after = lanesOf({
      ...full,
      files: [...full.files].reverse().map((f) => (f.name === 'people' ? file('people', 'f') : f)),
    });
    const changed = EDITION_LANES.filter(
      (lane) => before.get(lane)?.files !== after.get(lane)?.files,
    );
    expect(changed).toEqual(['people']);
  });

  it('reads the parts of a money or records edition as one lane, without their folder', () => {
    const records = (folder: string, second: string) =>
      lanesOf({
        kind: 'records',
        files: [
          file('measures', 'a', `../${folder}/measures-119.ndjson.gz`),
          file('measures', second, 'measures-118.ndjson.gz'),
        ],
        datasets: {},
      });
    expect([...records('one', 'b').keys()]).toEqual(['records']);
    expect(records('one', 'b').get('records')?.oldestSource).toBeNull();
    expect(records('one', 'b')).toEqual(records('two', 'b'));
    expect(records('one', 'b')).not.toEqual(records('one', 'c'));
  });

  it('leaves out a file it does not know', () => {
    expect(lanesOf({ kind: 'full', files: [file('fixture', 'a')], datasets: {} }).size).toBe(0);
  });
});
