import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { describe, expect, it } from 'vitest';
import {
  NJ_DISTRICT_FIRE,
  NJ_DISTRICT_FIRE_NOVEMBER,
} from '@citizenrun/rules/states/nj/special-districts';
import { repoRoot } from '../../lib/paths.ts';
import { loadNjFireDistrictSites } from './nj-fire-district-sites.ts';
import {
  NJ_FIRE_UNVERIFIED_GUIDANCE_PREFIX,
  NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS,
  NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS,
  extractNjNovemberFireDistrictsFromResults,
  resolveAllNjFireDistrictSchedules,
  resolveNjFireDistrictSchedule,
} from './nj-fire-schedules.ts';

describe('nj-fire-schedules (N.J.S.A. 40A:14-72 November vs February)', () => {
  it('places Hillsborough Township Fire District and other proven November districts on November 2027', () => {
    const hillsborough = resolveNjFireDistrictSchedule({
      unitKey: 'census:109243',
      board: 'Hillsborough Township Fire District',
      year: 2027,
      districtSiteUrl:
        'https://hillsboroughfiresafety.com/download/42/public-notices/4446/general-notice-of-election-2026.pdf',
    });
    expect(hillsborough).toMatchObject({
      schedule: NJ_DISTRICT_FIRE_NOVEMBER,
      trackSet: NJ_DISTRICT_FIRE_NOVEMBER,
      status: 'proven_november',
      electionDate: '2027-11-02',
      petitionDue: '2027-07-26',
      guidanceNote: null,
    });

    for (const proven of NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS) {
      const resolved = resolveNjFireDistrictSchedule({
        unitKey: proven.unitKey,
        board: proven.board,
        year: 2027,
      });
      expect(resolved.schedule, proven.board).toBe(NJ_DISTRICT_FIRE_NOVEMBER);
      expect(resolved.electionDate, proven.board).toBe('2027-11-02');
      expect(resolved.petitionDue, proven.board).toBe('2027-07-26');
      expect(resolved.guidanceNote, proven.board).toBeNull();
    }
  });

  it('keeps proven February districts on February 20, 2027 with petition due January 22, 2027', () => {
    for (const proven of NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS) {
      const resolved = resolveNjFireDistrictSchedule({
        unitKey: proven.unitKey,
        board: proven.board,
        year: 2027,
      });
      expect(resolved.schedule, proven.board).toBe(NJ_DISTRICT_FIRE);
      expect(resolved.status, proven.board).toBe('proven_february');
      expect(resolved.electionDate, proven.board).toBe('2027-02-20');
      expect(resolved.petitionDue, proven.board).toBe('2027-01-22');
      expect(resolved.guidanceNote, proven.board).toBeNull();
    }
  });

  it('promotes any district found in November 3, 2026 county results onto the November schedule while ignoring budget questions', () => {
    const detected = extractNjNovemberFireDistrictsFromResults(
      [
        {
          contestName: 'Members of Board of Fire Commissioners Pine Hill Borough Fire District 1',
          candidates: [
            { name: 'Morgan Reed', votes: 1400, partyText: null, writeIn: false },
            { name: 'Casey Lane', votes: 1120, partyText: null, writeIn: false },
          ],
        },
        {
          contestName: 'Pine Hill Borough Fire District 1 Annual Budget Question',
          candidates: [
            { name: 'Yes', votes: 1200, partyText: null, writeIn: false },
            { name: 'No', votes: 800, partyText: null, writeIn: false },
          ],
        },
        {
          contestName: 'Gloucester Township Fire District 3 Public Question',
          candidates: [
            { name: 'Yes', votes: 900, partyText: null, writeIn: false },
            { name: 'No', votes: 700, partyText: null, writeIn: false },
          ],
        },
      ],
      '2026-11-03',
    );
    expect(detected).toEqual(['Pine Hill Borough Fire District No. 1']);

    // February election results never trigger November classification.
    expect(
      extractNjNovemberFireDistrictsFromResults(
        [
          {
            contestName: 'Dennis Township Fire District 1 Board of Fire Commissioners',
            candidates: [{ name: 'Jordan Hale', votes: 180, partyText: null, writeIn: false }],
          },
        ],
        '2026-02-21',
      ),
    ).toEqual([]);

    const promoted = resolveNjFireDistrictSchedule({
      unitKey: 'census:109191',
      board: 'Pine Hill Borough Fire District 1',
      year: 2027,
      novemberResultDistricts: detected,
    });
    expect(promoted.schedule).toBe(NJ_DISTRICT_FIRE_NOVEMBER);
    expect(promoted.status).toBe('proven_november');
    expect(promoted.electionDate).toBe('2027-11-02');
    expect(promoted.petitionDue).toBe('2027-07-26');
  });

  it('preserves N.J.S.A. 40A:14-72 guidance and official page link for districts whose schedule is not yet proven', async () => {
    const unverified = resolveNjFireDistrictSchedule({
      unitKey: 'census:130918',
      board: 'Buena Borough Fire District 2',
      year: 2027,
      districtSiteUrl: 'https://bbzone2commissioners.org/commissioners/',
    });
    expect(unverified.schedule).toBe(NJ_DISTRICT_FIRE);
    expect(unverified.status).toBe('unverified_default_february');
    expect(unverified.electionDate).toBe('2027-02-20');
    expect(unverified.petitionDue).toBe('2027-01-22');
    expect(unverified.officialPageUrl).toBe('https://bbzone2commissioners.org/commissioners/');
    expect(unverified.guidanceNote).toContain(NJ_FIRE_UNVERIFIED_GUIDANCE_PREFIX);
    expect(unverified.guidanceNote).toContain('N.J.S.A. 40A:14-72');
    expect(unverified.guidanceNote).toContain('https://bbzone2commissioners.org/commissioners/');

    // Verify end-to-end against data/nj-fire-district-sites.json.
    const sites = await loadNjFireDistrictSites();
    const resolved = resolveAllNjFireDistrictSchedules(sites, { year: 2027 });
    const hillsborough = resolved.find((r) => r.unitKey === 'census:109243');
    expect(hillsborough?.schedule).toBe(NJ_DISTRICT_FIRE_NOVEMBER);
    expect(hillsborough?.electionDate).toBe('2027-11-02');

    const woodbridge7 = resolved.find((r) => r.unitKey === 'census:152383');
    expect(woodbridge7?.schedule).toBe(NJ_DISTRICT_FIRE);
    expect(woodbridge7?.status).toBe('proven_february');
    expect(woodbridge7?.electionDate).toBe('2027-02-20');
    expect(woodbridge7?.petitionDue).toBe('2027-01-22');
  });

  it('stays in exact 1:1 sync with data/templates/nj/special-districts.yaml across all 43 proven November districts', async () => {
    const raw = await readFile(
      join(repoRoot(), 'data', 'templates', 'nj', 'special-districts.yaml'),
      'utf8',
    );
    const doc = parseYaml(raw) as {
      special_districts: {
        key: string;
        offices: {
          key: string;
          schedule: string;
          applies_to?: { unit_keys?: string[]; exclude_unit_keys?: string[] };
        }[];
      }[];
    };
    const fireBlock = doc.special_districts.find((b) => b.key === 'fire-district');
    const novOffice = fireBlock?.offices.find(
      (o) => o.key === 'fire-district-commissioners-november',
    );
    const febOffice = fireBlock?.offices.find((o) => o.key === 'fire-district-commissioners');

    expect(novOffice?.schedule).toBe(NJ_DISTRICT_FIRE_NOVEMBER);
    expect(febOffice?.schedule).toBe(NJ_DISTRICT_FIRE);

    const yamlNovKeys = [...(novOffice?.applies_to?.unit_keys ?? [])].sort();
    const yamlFebExcludes = [...(febOffice?.applies_to?.exclude_unit_keys ?? [])].sort();
    const codeNovKeys = NJ_PROVEN_NOVEMBER_FIRE_DISTRICTS.map((d) => d.unitKey).sort();
    const codeFebKeys = new Set(NJ_PROVEN_FEBRUARY_FIRE_DISTRICTS.map((d) => d.unitKey));

    expect(yamlNovKeys).toHaveLength(43);
    expect(yamlNovKeys).toEqual(yamlFebExcludes);
    expect(yamlNovKeys).toEqual(codeNovKeys);
    for (const key of codeNovKeys) {
      expect(codeFebKeys.has(key), key).toBe(false);
    }
  });
});
