import { STATE_LOBBYING_SITES, lobbyingLinkOf } from '@citizenrun/shared/kinds';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { CA_CALACCESS_SOURCE_PAGE } from '../../sources/ca-calaccess.ts';
import {
  DuplicateLobbyingAdapterError,
  STATE_LOBBYING_ADAPTERS,
  checkLobbyingAdapters,
  lobbyingAdapterFor,
} from './adapters.ts';

describe('state lobbying adapters', () => {
  it("every dataset's own link leads to a page, so its rows can be sent", async () => {
    const urls = new Map((await loadSources()).map((source) => [source.id, source.url]));
    for (const entry of STATE_LOBBYING_ADAPTERS) {
      for (const dataset of entry.create().datasets) {
        const url = urls.get(dataset) ?? '';
        const page = STATE_LOBBYING_SITES[entry.state]?.page;
        // Each dataset is a file or an API's answer: the state's page stands in its place.
        expect(page).toBeTypeOf('string');
        expect([dataset, lobbyingLinkOf(entry.state, url)]).toEqual([dataset, page]);
      }
    }
    // California's rows cite the page about the export, not the export.
    expect(lobbyingLinkOf('CA', CA_CALACCESS_SOURCE_PAGE)).toBe(CA_CALACCESS_SOURCE_PAGE);
  });

  it('seven adapters, one per state, in rank order', async () => {
    // Washington first, then the survey's ranks 1, 2 and 3, then the repeats in rank order.
    expect(STATE_LOBBYING_ADAPTERS.map((entry) => [entry.id, entry.state])).toEqual([
      ['wa-pdc-lobby', 'WA'],
      ['ny-lobby', 'NY'],
      ['tx-lobby', 'TX'],
      ['ca-lobby', 'CA'],
      ['co-lobby', 'CO'],
      ['mn-lobby', 'MN'],
      ['fl-lobby', 'FL'],
    ]);
    const registered = new Set((await loadSources()).map((source) => source.id));
    for (const entry of STATE_LOBBYING_ADAPTERS) {
      const adapter = entry.create();
      expect([adapter.id, adapter.state]).toEqual([entry.id, entry.state]);
      // Every dataset the adapter reads, and every dataset its source keys name, is registered.
      for (const dataset of [...adapter.datasets, ...Object.values(adapter.keyDatasets)]) {
        expect(registered.has(dataset)).toBe(true);
      }
      expect(adapter.datasets).toContain(adapter.keyDatasets.employerYears);
      expect(adapter.datasets).toContain(adapter.keyDatasets.officialRecords);
    }
    expect(lobbyingAdapterFor('NY')?.id).toBe('ny-lobby');
    expect(lobbyingAdapterFor('TX')?.id).toBe('tx-lobby');
    expect(lobbyingAdapterFor('CA')?.id).toBe('ca-lobby');
    expect(lobbyingAdapterFor('CO')?.id).toBe('co-lobby');
    expect(lobbyingAdapterFor('MN')?.id).toBe('mn-lobby');
    expect(lobbyingAdapterFor('FL')?.id).toBe('fl-lobby');
    expect(lobbyingAdapterFor('OH')).toBeNull();
  });

  it('two entries for one state, or one id twice, fail at load', () => {
    const [wa, ny] = STATE_LOBBYING_ADAPTERS;
    if (wa === undefined || ny === undefined) throw new Error('the registry is empty');
    expect(() => checkLobbyingAdapters([wa, { ...ny, state: 'WA' }])).toThrow(
      DuplicateLobbyingAdapterError,
    );
    expect(() => checkLobbyingAdapters([wa, { ...ny, id: wa.id }])).toThrow(
      DuplicateLobbyingAdapterError,
    );
    expect(checkLobbyingAdapters([wa, ny])).toHaveLength(2);
  });
});
