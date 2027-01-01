import type { StateCode } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { isReadSource, loadSources } from '../lib/data-files.ts';
import { FINANCE_ADAPTERS, financeAdaptersOf } from './finance-adapters.ts';
import type { RegisteredFinanceAdapter } from './finance-adapters.ts';

/** An adapter's empty list. */
async function* nothing(): AsyncIterable<never> {}

const ids = FINANCE_ADAPTERS.map((entry) => entry.adapter.id);

describe('FINANCE_ADAPTERS', () => {
  it('every adapter is registered once, sorted', () => {
    expect(ids).toEqual([...ids].sort());
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of FINANCE_ADAPTERS) {
      expect(typeof entry.resolveOffice, entry.adapter.id).toBe('function');
      expect(typeof entry.ensureEdition, entry.adapter.id).toBe('function');
      expect(entry.adapter.state, entry.adapter.id).toMatch(/^[A-Z]{2}$/);
    }
  });

  it('the state cash adapters with a bulk file of ending balances are registered', () => {
    expect(ids).toEqual([
      'az-sos-cf',
      'ca-calaccess',
      'ga-ethics-cf',
      'id-sos-cf',
      'ma-ocpf',
      'md-sbe-cf',
      'me-ethics-cf',
      'ne-nadc-cf',
      'tx-tec',
      'vt-sos-cf',
      'wa-pdc',
      'wv-sos-cf',
    ]);
    expect(financeAdaptersOf('NE').map((entry) => entry.adapter.id)).toEqual(['ne-nadc-cf']);
    // South Dakota stays unregistered while sd-sos-cf lacks read-source clearance.
    expect(financeAdaptersOf('SD')).toEqual([]);
    // Illinois's board is never read.
    expect(FINANCE_ADAPTERS.some((entry) => entry.adapter.state === 'IL')).toBe(false);
  });

  it('marks South Dakota campaign finance with its statutory non-commercial restriction', async () => {
    const sources = await loadSources();
    const sd = sources.find((entry) => entry.id === 'sd-sos-cf');
    expect(sd).toBeDefined();
    expect(sd?.basis).toContain('SDCL 12-27-33');
    expect(sd?.basis).toContain('commercial');
  });

  it('each adapter id is a read source of its state in sources.yaml', async () => {
    const sources = new Map((await loadSources()).map((entry) => [entry.id, entry]));
    for (const entry of FINANCE_ADAPTERS) {
      const source = sources.get(entry.adapter.id);
      expect(source, entry.adapter.id).toBeDefined();
      if (source === undefined) continue;
      expect(isReadSource(source), entry.adapter.id).toBe(true);
      expect(source.state, entry.adapter.id).toBe(entry.adapter.state);
    }
  });

  it("a state's adapters are every entry of that state, in registry order", () => {
    const entry = (id: string, state: StateCode): RegisteredFinanceAdapter => ({
      adapter: {
        id,
        state,
        balances: nothing,
        registrations: nothing,
      },
      resolveOffice: () => null,
      ensureEdition: () => Promise.resolve(null),
    });
    const list = [entry('zz-a', 'WA'), entry('zz-b', 'CA'), entry('zz-c', 'WA')];
    expect(financeAdaptersOf('WA', list).map((e) => e.adapter.id)).toEqual(['zz-a', 'zz-c']);
    expect(financeAdaptersOf('NC', list)).toEqual([]);
    expect(financeAdaptersOf('WA').map((e) => e.adapter.id)).toEqual(['wa-pdc']);
  });
});
