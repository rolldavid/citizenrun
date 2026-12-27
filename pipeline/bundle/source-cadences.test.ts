import { SOURCE_CADENCES } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { sourceCadences } from './source-cadences.ts';
import { sourceHostNames } from './write-source-credits.ts';

const DAILY = { workflow: 'fixture.yml', job: 'fixture', cron: '17 6 * * *' };
const URL_OF = 'https://example.test/fixture-list';

const sources = await loadSources();

/** An entry of the register, as a scheduled daily read of one address. */
function entry(values: Partial<SourceEntry> = {}): SourceEntry {
  const [first] = sources.filter((each) => each.mode === 'http' && each.adapter === undefined);
  if (first === undefined) {
    throw new Error('the register holds no plain entry');
  }
  const plain: SourceEntry = { ...first, forbidden: false, url: URL_OF, cadence: 'daily' };
  delete plain.mirror;
  delete plain.link_only;
  return { ...plain, schedule: DAILY, ...values };
}

const listed = (...entries: SourceEntry[]) =>
  Object.entries(sourceCadences(entries)).flatMap(([cadence, urls]) =>
    urls.map((url) => `${cadence} ${url}`),
  );

describe('sourceCadences', () => {
  it('names an address by the rhythm its schedule keeps, never more often than that', () => {
    expect(listed(entry())).toEqual([`daily ${URL_OF}`]);
    expect(listed(entry({ cadence: 'nightly' }))).toEqual([`daily ${URL_OF}`]);
    const hourly = { ...DAILY, cron: '17 * * * *' };
    expect(listed(entry({ cadence: 'hourly_in_filing_window', schedule: hourly }))).toEqual([
      `daily ${URL_OF}`,
    ]);
    const weekly = { ...DAILY, cron: '17 6 * * 1' };
    expect(listed(entry({ cadence: 'weekly', schedule: weekly }))).toEqual([`weekly ${URL_OF}`]);
  });

  it('leaves out a source that is not on its rhythm, or that is read by hand', () => {
    expect(listed(entry({ schedule: { ...DAILY, cron: '17 6 * * 1' } }))).toEqual([]);
    expect(listed(entry({ mode: 'manual' }))).toEqual([]);
    expect(listed(entry({ mode: 'browser-local' }))).toEqual([]);
    expect(listed(entry({ forbidden: true }))).toEqual([]);
    expect(listed(entry({ mirror: 'wayback' }))).toEqual([]);
    expect(listed(entry({ cadence: 'on_publication' }))).toEqual([]);
    const unscheduled = entry();
    delete unscheduled.schedule;
    expect(listed(unscheduled)).toEqual([]);
  });

  it('leaves out an address whose entries do not agree', () => {
    const weekly = entry({ cadence: 'weekly', schedule: { ...DAILY, cron: '17 6 * * 1' } });
    expect(listed(entry(), weekly)).toEqual([]);
    expect(listed(entry(), entry({ mode: 'manual' }))).toEqual([]);
    expect(listed(entry(), entry())).toEqual([`daily ${URL_OF}`]);
  });

  it('SOURCE_CADENCES matches data/sources.yaml', () => {
    expect(
      SOURCE_CADENCES,
      'packages/shared/src/freshness/source-cadences.ts is behind data/sources.yaml: run pnpm gen:credits',
    ).toEqual(sourceCadences(sources));
  });
});

describe('sourceHostNames', () => {
  it('has each host once without its www, from the address and the listed hosts', () => {
    const sources = [
      { url: 'https://www.wren.example/results', hosts: ['data.wren.example'] },
      { url: 'https://WREN.example/other' },
    ];
    expect(sourceHostNames(sources)).toEqual(['data.wren.example', 'wren.example']);
  });
});
