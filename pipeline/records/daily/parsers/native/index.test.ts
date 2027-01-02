import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSources, sourceHosts } from '../../../../lib/data-files.ts';
import { loadRecordsBodies } from '../../../../lib/data-files-records.ts';
import { dataDir } from '../../../../lib/paths.ts';
import { readSavedSample } from '../../../../testing/saved-sample.ts';
import { OWN_SITE_PARSER_IDS } from '../index.ts';
import { parseRollCalls as parseAr } from './ar-votes.ts';
import { NATIVE_PARSERS, NATIVE_PARSER_IDS, nativeParser } from './index.ts';
import { FIXTURES } from './native.fixtures.ts';
import { NATIVE_READERS } from './readers.ts';

describe('the native parser registry', () => {
  it('names the forty-one native parsers, none sharing an id with an own-site parser', () => {
    expect(NATIVE_PARSER_IDS).toEqual([
      'ak-journals',
      'ar-votes',
      'ca-pubinfo',
      'co-votes',
      'dc-council',
      'de-votes',
      'fl-votes',
      'ia-votes',
      'id-votes',
      'ks-votes',
      'ky-votes',
      'la-votes',
      'ma-journals',
      'md-votes',
      'me-rollcalls',
      'mi-journals',
      'mn-votes',
      'mo-journal',
      'ms-votes',
      'mt-api',
      'nd-rollcalls',
      'ne-votes',
      'nh-rollcalls',
      'nj-votes',
      'nm-votes',
      'nv-votes',
      'ny-openleg',
      'oh-lis',
      'or-odata',
      'pa-rollcalls',
      'ri-votes',
      'sc-votes',
      'sd-api',
      'tn-votes',
      'tx-journal',
      'ut-journals',
      'va-lis',
      'vt-json',
      'wi-votes',
      'wv-votes',
      'wy-odata',
    ]);
    expect(NATIVE_PARSER_IDS.map((id) => NATIVE_PARSERS[id].state)).toEqual([
      'AK',
      'AR',
      'CA',
      'CO',
      'DC',
      'DE',
      'FL',
      'IA',
      'ID',
      'KS',
      'KY',
      'LA',
      'MA',
      'MD',
      'ME',
      'MI',
      'MN',
      'MO',
      'MS',
      'MT',
      'ND',
      'NE',
      'NH',
      'NJ',
      'NM',
      'NV',
      'NY',
      'OH',
      'OR',
      'PA',
      'RI',
      'SC',
      'SD',
      'TN',
      'TX',
      'UT',
      'VA',
      'VT',
      'WI',
      'WV',
      'WY',
    ]);
    for (const id of NATIVE_PARSER_IDS) {
      expect(OWN_SITE_PARSER_IDS as readonly string[]).not.toContain(id);
      expect(typeof NATIVE_READERS[id]).toBe('function');
    }
    expect(nativeParser('ar-votes')?.parseRollCalls).toBe(parseAr);
    expect(nativeParser('wa-lws')).toBeNull();
    expect(nativeParser('toString')).toBeNull();
    // Only New York's API needs a key; the PDF sources are handed over as item lines.
    expect(NATIVE_PARSER_IDS.filter((id) => NATIVE_PARSERS[id].needsKey)).toEqual(['ny-openleg']);
    expect(NATIVE_PARSER_IDS.filter((id) => NATIVE_PARSERS[id].input === 'pdf_item_lines')).toEqual(
      [
        'fl-votes',
        'ia-votes',
        'ky-votes',
        'la-votes',
        'ma-journals',
        'md-votes',
        'me-rollcalls',
        'mo-journal',
        'ms-votes',
        'nm-votes',
        'ut-journals',
        'wv-votes',
      ],
    );
  });

  it('registers each parser host under its source entry, and each chamber in bodies.yaml', async () => {
    const sources = await loadSources();
    const bodies = new Set((loadRecordsBodies(dataDir()) ?? []).map((body) => body.key));
    for (const id of NATIVE_PARSER_IDS) {
      const parser = NATIVE_PARSERS[id];
      const entry = sources.find((source) => source.id === parser.sourceId);
      if (entry === undefined) throw new Error(`${parser.sourceId} is not registered`);
      expect(entry.forbidden).toBe(false);
      expect(entry.mode).toBe('http');
      expect(sourceHosts(entry)).toContain(parser.host);
      expect(entry.notes ?? '').toContain(`native roll-call parser ${id}`);
      for (const chamber of parser.chambers) {
        expect(chamber.startsWith(`${parser.state.toLowerCase()}-`)).toBe(true);
        expect(bodies.has(chamber), chamber).toBe(true);
      }
    }
  });
});

describe('the native fixtures', () => {
  const files = readdirSync(FIXTURES, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && !entry.name.endsWith('.meta.json'))
    .map((entry) => join(entry.parentPath, entry.name));

  it('each match their sidecar, which names the URL they were read from', async () => {
    expect(files.length).toBe(18);
    for (const file of files) {
      const saved = await readSavedSample(file);
      expect(saved.meta.url.startsWith('https://')).toBe(true);
    }
  });

  it('hold no e-mail address', () => {
    for (const file of files) {
      const text = readFileSync(file, 'latin1');
      expect(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/u.test(text), file).toBe(false);
    }
  });
});
