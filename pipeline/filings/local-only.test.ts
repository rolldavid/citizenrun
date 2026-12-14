import { describe, expect, it } from 'vitest';
import { loadSources } from '../lib/data-files.ts';
import type { HostModeEntry } from '../lib/fetch/modes.ts';
import { FILING_ADAPTERS } from './adapters/index.ts';
import { localOnlySources } from './local-only.ts';

const STRUCK: HostModeEntry = {
  mode: 'browser-local',
  consecutive_challenges: 2,
  last_result: 'challenge',
  last_checked_at: '2026-12-12T09:38:00.000Z',
  since: '2026-12-12T09:38:00.000Z',
};

describe('localOnlySources', () => {
  it('names the adapters whose register row is forbidden, manual or browser-local', async () => {
    const local = localOnlySources(FILING_ADAPTERS, await loadSources(), {});
    // Colorado and Nebraska: terms forbid automated collection (manual, forbidden).
    expect(local).toContain('co-sos');
    expect(local).toContain('co-tracer-candidates');
    expect(local).toContain('ne-sos');
    // New Hampshire: the host challenges the honest browser (browser-local).
    expect(local).toContain('nh-sos');
    // Montana: the portal's grid gives the pipeline's agent no export (browser-local).
    expect(local).toContain('mt-sos');
    // Read over HTTP or through the browser in CI.
    expect(local).not.toContain('nc-sbe');
    expect(local).not.toContain('wa-sos');
    expect(local).not.toContain('tn-sos');
  });

  it('adds an adapter whose host the runs recorded as browser-local', async () => {
    const sources = await loadSources();
    expect(localOnlySources(FILING_ADAPTERS, sources, {})).not.toContain('md-sbe-local');
    const local = localOnlySources(FILING_ADAPTERS, sources, {
      'elections.maryland.gov': STRUCK,
    });
    expect(local).toContain('md-sbe-local');
    expect(local).toContain('md-sbe-statewide');
    expect(local).not.toContain('nc-sbe');
  });

  it('leaves out an adapter with no register row', async () => {
    const local = localOnlySources([{ id: 'zz-unregistered' }], await loadSources(), {});
    expect(local.size).toBe(0);
  });
});
