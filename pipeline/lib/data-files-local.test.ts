import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  LegistarDiscoverySchema,
  legistarDiscoveryPath,
  loadDiscoveredLegistarClients,
  loadLegistarDiscovery,
  renderLegistarDiscovery,
} from './data-files-local.ts';
import type { LegistarDiscovery, LegistarDiscoveryClient } from './data-files-local.ts';
import { DataFileError } from './yaml.ts';

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'data-files-local-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const ENTRY: LegistarDiscoveryClient = {
  client: 'fixtureville',
  pid6: '900001',
  jurisdiction: 'census:900001',
  state: 'ZZ',
  answer: 'ok',
  events_365: 12,
  last_event_on: '2026-11-17',
  checked_on: '2026-11-26',
};

function file(clients: LegistarDiscoveryClient[]): LegistarDiscovery {
  return { progress: { pass: 'A', done: false, checked_through: '2026-11-26' }, clients };
}

async function problemsOf(text: string): Promise<readonly string[]> {
  await writeFile(join(dir, 'legistar-discovery.yaml'), text);
  const failure = await loadLegistarDiscovery(dir).then(
    () => null,
    (error: unknown) => error,
  );
  expect(failure).toBeInstanceOf(DataFileError);
  return (failure as DataFileError).problems;
}

describe('data/legistar-discovery.yaml', () => {
  it('the repository file parses', async () => {
    const parsed = await loadLegistarDiscovery();
    expect(['A', 'B']).toContain(parsed.progress.pass);
    expect(new Set(parsed.clients.map((entry) => entry.client)).size).toBe(parsed.clients.length);
    // The file is exactly as the merge writes it: its header, sorted by state, then client.
    expect(await readFile(legistarDiscoveryPath(), 'utf8')).toBe(renderLegistarDiscovery(parsed));
    const order = parsed.clients.map((entry) => `${entry.state} ${entry.client}`);
    expect(order).toEqual([...order].sort());
    for (const entry of parsed.clients) {
      expect(entry.jurisdiction).toBe(`census:${entry.pid6}`);
    }
  });

  it('a duplicate client is refused', async () => {
    const text = renderLegistarDiscovery(file([ENTRY])).replace(/( {2}- \{.*\}\n)$/, '$1$1');
    const problems = await problemsOf(text);
    expect(problems).toEqual([expect.stringMatching(/clients.*1.*client.*listed twice/)]);
    expect(
      LegistarDiscoverySchema.safeParse(file([ENTRY, { ...ENTRY, pid6: '900002' }])).success,
    ).toBe(false);
  });

  it('refuses an unknown key, an answer that is no listed answer and a bad client name', async () => {
    expect(
      await problemsOf(
        renderLegistarDiscovery(file([ENTRY])).replace("answer: 'ok'", "answer: 'not_client'"),
      ),
    ).toHaveLength(1);
    expect(
      await problemsOf(
        renderLegistarDiscovery(file([ENTRY])).replace(
          "client: 'fixtureville'",
          "client: 'Fixture Ville'",
        ),
      ),
    ).toHaveLength(1);
    expect(
      await problemsOf(
        renderLegistarDiscovery(file([ENTRY])).replace('checked_on:', 'email: null, checked_on:'),
      ),
    ).toHaveLength(1);
  });

  it('renders a client name that reads as a number or a boolean as a string', async () => {
    const odd = [
      { ...ENTRY, client: '311' },
      { ...ENTRY, client: 'true', pid6: '900002' },
    ];
    const text = renderLegistarDiscovery(file(odd));
    expect(text).toContain("client: '311'");
    await writeFile(join(dir, 'legistar-discovery.yaml'), text);
    expect((await loadLegistarDiscovery(dir)).clients.map((entry) => entry.client)).toEqual([
      '311',
      'true',
    ]);
    expect(renderLegistarDiscovery(file([]))).toMatch(/\nclients: \[\]\n$/);
  });

  it('loads net-new verified U.S. Legistar clients from discovered portals while excluding generic and already-listed clients', async () => {
    const discovered = await loadDiscoveredLegistarClients();
    expect(discovered.length).toBeGreaterThanOrEqual(105);
    const names = new Set(discovered.map((c) => c.client));
    expect(names.has('webservices')).toBe(false);
    expect(names.has('chicago')).toBe(true);
    expect(names.has('phila')).toBe(true);
    expect(names.has('denver')).toBe(true);
    const existing = new Set((await loadLegistarDiscovery()).clients.map((c) => c.client));
    for (const c of discovered) {
      expect(existing.has(c.client)).toBe(false);
      expect(c.apiUrl).toBe(`https://webapi.legistar.com/v1/${c.client}/`);
    }
  });
});
