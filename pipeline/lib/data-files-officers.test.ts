import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { describe, it, expect } from 'vitest';
import { allSites, readOfficerSites, ReviewedRouteSchema } from './data-files-officers.ts';
import { loadSources, officerSources } from './data-files.ts';
import { DataFileError } from './yaml.ts';

const route = {
  state: 'NJ',
  unit: 'census:123456',
  name: 'Sample borough',
  district: 'tiger:place:3412345',
  seats: 6,
  url: 'https://sample.example.org/mayor-and-council',
  leadDate: '2026-04-01',
  checked: '2026-12-17',
  terms: null,
  holdFrom: null,
  revision: 'a'.repeat(40),
};
describe('reviewed municipal roster inventory', () => {
  it('fails closed on mismatched identities, disclosure paths, service hosts and unsafe policy links', () => {
    expect(ReviewedRouteSchema.safeParse(route).success).toBe(true);
    for (const bad of [
      { state: 'MI' },
      { terms: 'invalid' },
      { leadDate: '2026-02-29' },
      { checked: '2026-13-01' },
      { holdFrom: '2026-12-01' },
      { unit: 'test' },
      { name: 'Sample city' },
      { seats: 5 },
      { district: 'tiger:place:2612345' },
      { checked: '2026-01-02' },
      { terms: 'https://other.example.org/terms' },
      { terms: 'https://sample.example.org/privacy?id=1' },
      { url: 'https://sample.example.org/mayor/generic-example' },
      { url: 'https://sample.example.org/council#staff' },
      { url: 'https://sample.example.org/government?key=example' },
      { url: 'https://127.0.0.1/mayor' },
      { url: 'https://www.facebook.com/council' },
      { url: 'https://sample.example.org/2025/council' },
      { holder: 'Example' },
    ])
      expect(ReviewedRouteSchema.safeParse({ ...route, ...bad }).success).toBe(false);
  });
  it('isolates alternate register directories and rejects duplicate hosts, keys and units without dumping values', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'officer-sites-'));
    try {
      writeFileSync(join(dir, 'sources.yaml'), '[]');
      expect(await loadSources(dir)).toEqual([]);
      const second = {
        ...route,
        unit: 'census:654321',
        district: 'tiger:place:3454321',
        url: 'https://second.example.org/government',
      };
      const file = join(dir, 'official-sites.json');
      writeFileSync(file, JSON.stringify([route, second]));
      expect(await loadSources(dir)).toHaveLength(2);
      for (const conflicting of [
        { district: route.district },
        { unit: route.unit },
        { url: 'https://www.sample.example.org/officials' },
      ]) {
        writeFileSync(file, JSON.stringify([route, { ...second, ...conflicting }]));
        expect(() => readOfficerSites(dir)).toThrow(DataFileError);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('cannot override general id or host policy, including www aliases and explicit multi-host rules', () => {
    const site = allSites[0];
    if (!site) throw Error();
    const parent = officerSources([], [site])[0];
    if (!parent) throw Error();
    const other = { ...parent, id: 'test-duplicate', url: 'https://another.example.org/' };
    expect(officerSources([other], [site])).toHaveLength(1);
    for (const collision of [
      { id: site.key },
      { url: site.url },
      { hosts: ['www.' + new URL(site.url).hostname.replace(/^www\./u, '')], forbidden: true },
    ]) {
      expect(() => officerSources([{ ...other, ...collision }], [site])).toThrow(DataFileError);
    }
  });
});
