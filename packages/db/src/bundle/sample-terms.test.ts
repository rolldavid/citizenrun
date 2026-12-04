import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SAMPLE_MANIFEST_PATH } from '../seed/steps/020-sample-bundle.ts';

// The committed sample is built from a full bundle made after D-923: no office of it holds two
// general elections closer together than its term.

type OfficeRow = { source_key: string; term_years: number | null };
type ElectionRow = { office_key: string; election_date: string; kind: string };

function rows<T>(file: string): T[] {
  const text = gunzipSync(readFileSync(join(dirname(SAMPLE_MANIFEST_PATH), file))).toString('utf8');
  return text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as T);
}

describe('the committed sample bundle', () => {
  it("no office's general elections come closer together than its term", () => {
    const generals = new Map<string, number[]>();
    for (const election of rows<ElectionRow>('elections.ndjson.gz')) {
      if (election.kind !== 'general') continue;
      const years = generals.get(election.office_key) ?? [];
      years.push(Number(election.election_date.slice(0, 4)));
      generals.set(election.office_key, years);
    }
    const closer: string[] = [];
    for (const office of rows<OfficeRow>('offices.ndjson.gz')) {
      if (office.term_years === null) continue;
      const years = (generals.get(office.source_key) ?? []).sort((a, b) => a - b);
      for (let i = 1; i < years.length; i += 1) {
        if ((years[i] ?? 0) - (years[i - 1] ?? 0) < office.term_years) {
          closer.push(office.source_key);
          break;
        }
      }
    }
    expect(closer).toEqual([]);
  });
});
