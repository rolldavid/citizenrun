import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { PIPELINE_STATES } from '../../lib/states.ts';
import { FILING_ADAPTERS, adapterById } from './index.ts';

/** True when the source's folder holds an adapter: a source with no list has none (no registry entry). */
function built(id: string): boolean {
  return existsSync(new URL(`./${id}/adapter.ts`, import.meta.url));
}

const ids = FILING_ADAPTERS.map((adapter) => adapter.id);

/** The state units with a registered list: the pilot states (D-080), California, Tennessee, Utah, and Colorado and Nebraska (owner-saved copies, D-989). */
const UNIT_STATES: ReadonlySet<string> = new Set([
  'CA',
  'CO',
  'IL',
  'LA',
  'NC',
  'NE',
  'OH',
  'TN',
  'TX',
  'UT',
  'VA',
  'WA',
]);

async function countyEntries(): Promise<readonly SourceEntry[]> {
  return (await loadSources()).filter(
    (entry) => entry.kind === 'adapter' && entry.county_geoid !== undefined,
  );
}

describe('the filing adapter registry', () => {
  it('registers every source once', async () => {
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    const usableCounties = (await countyEntries())
      .filter((entry) => entry.id.startsWith('tx-') && entry.adapter !== 'none')
      .map((entry) => entry.id);
    const expected = new Set([
      'ca-sos',
      'co-sos',
      'fec',
      ...(built('la-sos') ? ['la-sos'] : []),
      ...(built('nc-sbe') ? ['nc-sbe'] : []),
      'ne-sos',
      ...(built('tn-sos') ? ['tn-sos'] : []),
      ...usableCounties,
      ...(built('tx-sos') ? ['tx-sos'] : []),
      'tx-tec',
      ...(built('ut-ltgov') ? ['ut-ltgov'] : []),
      'va-elections',
      ...(built('wa-sos') ? ['wa-sos'] : []),
    ]);
    expect(new Set(ids)).toEqual(expected);
    for (const id of ids) {
      expect(adapterById(id)?.id).toBe(id);
    }
    expect(adapterById('zz-not-registered')).toBeNull();
  });

  it('no source on the no-list path is registered', () => {
    for (const id of ['nc-sbe', 'wa-sos', 'la-sos', 'tx-sos']) {
      if (!built(id)) {
        expect(ids, id).not.toContain(id);
      }
    }
  });

  it('every registered adapter has a terms entry', async () => {
    const byId = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    expect(ids).toContain('ca-sos');
    for (const id of ids) {
      const entry = byId.get(id);
      expect(entry, id).toBeDefined();
      expect(entry?.terms_url, id).not.toBeNull();
      expect(entry?.terms_read_on, id).not.toBeNull();
      expect(entry?.adapter, id).toBeUndefined();
    }
  });

  it('no source recorded as not read is registered', async () => {
    const none = (await loadSources()).filter((entry) => entry.adapter === 'none');
    const noneIds = none.map((entry) => entry.id);
    // Ohio's host refused automation; Illinois's Board is a crawl host with no filing adapter.
    expect(noneIds).toContain('oh-sos');
    expect(none.find((entry) => entry.id === 'oh-sos')?.reason).toBe('blocked');
    for (const entry of none) {
      expect(ids, entry.id).not.toContain(entry.id);
    }
    expect(ids.some((id) => id.startsWith('il-') || id.startsWith('oh-'))).toBe(false);
  });

  it('classes follow the source table', () => {
    const expected: Readonly<Record<string, string>> = {
      'ca-sos': 'fragmented',
      'nc-sbe': 'single_file',
      'va-elections': 'single_file',
      fec: 'single_file',
      'tx-tec': 'single_file',
      'wa-sos': 'form_driven',
      'la-sos': 'form_driven',
      'tx-sos': 'fragmented',
      'tn-sos': 'fragmented',
      'ut-ltgov': 'fragmented',
      'co-sos': 'single_file',
      'ne-sos': 'single_file',
    };
    for (const [id, adapterClass] of Object.entries(expected)) {
      const adapter = adapterById(id);
      if (adapter !== null) {
        expect(adapter.class, id).toBe(adapterClass);
      }
    }
    expect(adapterById('ca-sos')?.class).toBe('fragmented');
    expect(adapterById('ca-sos')?.coversLocalOffices).toBe(false);
  });

  it('only the FEC spans states', () => {
    const codes = new Set(PIPELINE_STATES.map((state) => state.code));
    for (const adapter of FILING_ADAPTERS) {
      if (adapter.id === 'fec') {
        expect(adapter.state).toBe('US');
      } else {
        expect(UNIT_STATES.has(adapter.state), adapter.id).toBe(true);
        expect(codes.has(adapter.state), adapter.id).toBe(true);
      }
    }
  });
});
