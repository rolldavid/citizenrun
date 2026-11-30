import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { DataFileError } from '../../lib/yaml.ts';
import {
  APPENDIX_CONGRESS,
  MEASURES_FILE,
  WASHINGTON_APPENDIX_KEY,
  loadMeasureList,
  measureListYaml,
  parseMeasureList,
} from './measures.ts';
import type { MeasureEntry, MeasureList } from './measures.ts';

const GOVINFO = 'https://www.govinfo.gov/bulkdata/BILLS/119/1/hr/BILLS-119hr1eh.xml';
const DUMP = 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump';

function congress(measureKey: string, code: string, reason: MeasureEntry['reason']): MeasureEntry {
  return {
    group: 'congress',
    measure_key: measureKey,
    version_key: `${measureKey}@${code}`,
    text_url: GOVINFO,
    roll_calls: ['house:119:1:1'],
    reason,
  };
}

function washington(n: number): MeasureEntry {
  const key =
    n === 0
      ? WASHINGTON_APPENDIX_KEY
      : `openstates:ocd-bill/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    group: 'washington',
    measure_key: key,
    version_key: `${key}@t${String(n).padStart(12, '0')}`,
    text_url: DUMP,
    roll_calls: [`openstates:ocd-vote/00000000-0000-4000-8000-${String(n).padStart(12, '0')}`],
    reason: n === 0 ? 'appendix' : 'random',
  };
}

/** A made-up list that keeps every rule: the appendix measures, H.R. 6500 twice, 150 and 150. */
function fixtureList(): MeasureList {
  const entries: MeasureEntry[] = [];
  for (const key of APPENDIX_CONGRESS) {
    entries.push(congress(key, 'eh', 'appendix'));
  }
  entries.push(congress('congress:119:hr:6500', 'enr', 'appendix'));
  for (let n = 1; entries.length < 150; n += 1) {
    entries.push(congress(`congress:118:hr:${String(9000 + n)}`, 'eh', 'random'));
  }
  for (let n = 0; n < 150; n += 1) entries.push(washington(n));
  return { seed: 20261115, built_on: '2026-11-30', entries };
}

describe('the measure list', () => {
  it('the committed list validates', async () => {
    const list = await loadMeasureList(repoRoot());
    const groups = list.entries.map((entry) => entry.group);
    expect(groups.filter((g) => g === 'congress')).toHaveLength(150);
    expect(groups.filter((g) => g === 'washington')).toHaveLength(150);
    expect(new Set(list.entries.map((entry) => entry.version_key)).size).toBe(300);
    for (const key of APPENDIX_CONGRESS) {
      expect(
        list.entries.some((entry) => entry.measure_key === key),
        key,
      ).toBe(true);
    }
    const hr6500 = list.entries.filter((entry) => entry.measure_key === 'congress:119:hr:6500');
    expect(new Set(hr6500.map((entry) => entry.version_key)).size).toBe(2);
    expect(list.seed).toBe(20261115);
    // The file is written in its own order, so a rebuild compares byte for byte.
    const text = await readFile(join(repoRoot(), ...MEASURES_FILE), 'utf8');
    expect(measureListYaml(list)).toBe(text);
    expect(text.startsWith('# PIPE-spike-labels\n')).toBe(true);
  });

  it('a made-up list that keeps every rule validates and round-trips', () => {
    const list = fixtureList();
    const text = measureListYaml(list);
    expect(parseMeasureList(text)).toEqual({ ...list, entries: parseMeasureList(text).entries });
    expect(measureListYaml(parseMeasureList(text))).toBe(text);
  });

  it('a list with 149 Washington entries fails', () => {
    const list = fixtureList();
    const short = {
      ...list,
      entries: [...list.entries.slice(0, 299), congress('congress:118:hr:9999', 'eh', 'random')],
    };
    expect(() => parseMeasureList(measureListYaml(short))).toThrow(DataFileError);
    try {
      parseMeasureList(measureListYaml(short));
    } catch (error) {
      expect((error as DataFileError).problems.join('\n')).toContain('149 washington entries');
    }
  });

  it('a repeated version fails', () => {
    const list = fixtureList();
    const entries = [...list.entries];
    entries[20] = { ...(entries[21] as MeasureEntry) };
    expect(() => parseMeasureList(measureListYaml({ ...list, entries }))).toThrow(
      /version_key: repeated/,
    );
  });

  it('a list without H.R. 6500 twice or without E2SHB 1110 fails', () => {
    const list = fixtureList();
    const once = list.entries.map((entry) =>
      entry.version_key === 'congress:119:hr:6500@enr'
        ? congress('congress:118:hr:9998', 'eh', 'random')
        : entry,
    );
    expect(() => parseMeasureList(measureListYaml({ ...list, entries: once }))).toThrow(/hr:6500/);
    const noAppendix = list.entries.map((entry) =>
      entry.measure_key === WASHINGTON_APPENDIX_KEY ? washington(150) : entry,
    );
    expect(() => parseMeasureList(measureListYaml({ ...list, entries: noAppendix }))).toThrow(
      /reason appendix/,
    );
  });
});
