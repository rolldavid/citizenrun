import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IA_CLARITY_SCHOOL_BOARDS,
  IA_CLARITY_SCHOOL_SITES,
  parseIaClaritySchoolSummaries,
  parseIaSchoolDirectorTitle,
  readIaClaritySchoolBoards,
} from './ia-clarity-school-boards.ts';
import { rowCarriesContact } from './types.ts';

describe('Iowa Clarity ENR school boards reader', () => {
  it('parses all Iowa Clarity school director title forms and maps aliases', () => {
    expect(parseIaSchoolDirectorTitle('AGWSR School Director District 1')).toEqual({
      rawDistrict: 'AGWSR',
      districtName: 'AGWSR Community School District',
      seat: 'District 1',
      isVacancy: false,
    });
    expect(
      parseIaSchoolDirectorTitle('Adair-Casey School Director At-Large To Fill a Vacancy'),
    ).toEqual({
      rawDistrict: 'Adair-Casey',
      districtName: 'Adair-Casey Community School District',
      seat: 'At-Large',
      isVacancy: true,
    });
    expect(parseIaSchoolDirectorTitle('Des Moines School Director District 2A')).toEqual({
      rawDistrict: 'Des Moines',
      districtName: 'Des Moines Independent Community School District',
      seat: 'District 2A',
      isVacancy: false,
    });
    expect(parseIaSchoolDirectorTitle('Belle Plain School Director At-Large')).toEqual({
      rawDistrict: 'Belle Plain',
      districtName: 'Belle Plaine Community School District',
      seat: 'At-Large',
      isVacancy: false,
    });
    expect(parseIaSchoolDirectorTitle('Mayor - Des Moines')).toBeNull();
  });

  it('merges 2023 and 2025 cycles, computes board size, resolves vacancy overrides, and skips write-in winners', () => {
    const summary2023 = [
      {
        C: 'Adair-Casey School Director At-Large',
        VF: 2,
        CH: ['ALICE MONROE', 'BOB HENDERSON', 'CAROL RUNNER', 'Write-in'],
        V: [410, 390, 200, 12],
      },
      {
        C: 'AGWSR School Director District 1',
        VF: 1,
        CH: ['OLD DIRECTOR', 'OTHER CANDIDATE'],
        V: [300, 120],
      },
      {
        C: 'AGWSR School Director District 2',
        VF: 1,
        CH: ['DAVID KIM', 'Write-in'],
        V: [280, 10],
      },
      {
        C: 'AGWSR School Director District 3',
        VF: 1,
        CH: ['Write-in'],
        V: [19],
      },
    ];

    const summary2025 = [
      {
        C: 'Adair-Casey School Director At-Large',
        VF: 3,
        CH: ['ELENA FOSTER', 'FRANK NGUYEN', 'GRACE OLSEN', 'HENRY RUNNER'],
        V: [510, 480, 440, 210],
      },
      // Vacancy election in 2025 for AGWSR District 1 replaces OLD DIRECTOR
      {
        C: 'AGWSR School Director District 1 To Fill a Vacancy',
        VF: 1,
        CH: ['NEW VACANCY WINNER', 'RUNNER UP'],
        V: [350, 150],
      },
      {
        C: 'AGWSR School Director District 4',
        VF: 1,
        CH: ['IRIS PATEL'],
        V: [310],
      },
      {
        C: 'AGWSR School Director District 5',
        VF: 1,
        CH: ['JACK REED'],
        V: [295],
      },
    ];

    const parsed = parseIaClaritySchoolSummaries(
      [
        {
          electionDate: '2023-11-07',
          payload: summary2023,
          sourceUrl: 'https://electionresults.iowa.gov/IA/118686/324701/json/en/summary.json',
        },
        {
          electionDate: '2025-11-04',
          payload: summary2025,
          sourceUrl: 'https://electionresults.iowa.gov/IA/124196/366738/json/en/summary.json',
        },
      ],
      { readOn: '2026-12-24' },
    );

    expect(parsed).not.toBeNull();
    expect(parsed?.skippedWriteInWins).toBe(1);

    const adairBoard = parsed?.boards.find(
      (b) => b.districtName === 'Adair-Casey Community School District',
    );
    expect(adairBoard).toMatchObject({
      regularSeatsTotal: 5,
      bodySize: 5,
      directorCount: 5,
    });

    const agwsrRows =
      parsed?.rows.filter((r) => r.unit.name === 'AGWSR Community School District') ?? [];
    expect(agwsrRows.find((r) => r.seat === 'District 1')?.holder?.full).toBe('New Vacancy Winner');
    expect(agwsrRows.map((r) => r.holder?.full)).not.toContain('Old Director');
    expect(agwsrRows[0]?.bodySize).toBe(5); // 3 regular (2023) + 2 regular (2025); vacancy excluded from sum

    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('resolves current_ver.txt and reads summary.json through the fetcher', async () => {
    const bytesByKey = new Map<string, Uint8Array>();
    const payload = JSON.stringify({
      Contests: [
        {
          C: 'Ames School Director At-Large',
          VF: 1,
          CH: ['CLAIRE VAUGHN', 'RUNNER UP'],
          V: [1200, 800],
        },
      ],
    });
    const ctx = {
      today: '2026-12-24',
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          const key = `k:${req.url}`;
          if (req.url.endsWith('current_ver.txt')) {
            bytesByKey.set(key, new TextEncoder().encode('366738'));
          } else {
            bytesByKey.set(key, new TextEncoder().encode(payload));
          }
          return Promise.resolve({
            kind: 'ok',
            finalUrl: req.url,
            cacheKey: key,
            contentType: req.url.endsWith('.json') ? 'application/json' : 'text/plain',
          });
        },
      },
    } as unknown as RunContext;

    const site = IA_CLARITY_SCHOOL_SITES[1];
    expect(site).toBeDefined();
    if (!site) return;
    const read = await readIaClaritySchoolBoards(ctx, {
      sites: [site],
    });
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IA_CLARITY_SCHOOL_BOARDS.key);
      expect(read.rows).toHaveLength(1);
      expect(read.rows[0]?.unit.name).toBe('Ames Community School District');
      expect(read.rows[0]?.holder?.full).toBe('Claire Vaughn');
    }
  });
});
