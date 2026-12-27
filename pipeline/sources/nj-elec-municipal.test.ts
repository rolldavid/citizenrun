import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { SourceEntry } from '../lib/data-files.ts';
import type { RunContext } from '../lib/runner.ts';
import {
  NJ_DATASET_ID,
  NJ_ENTITY_CSV_URL,
  NJ_FILE_HOST,
  NjFieldsChanged,
  NjSourceNotCleared,
} from './states/nj-elec.ts';
import {
  SOURCE_IDS,
  classifyNjNonpartisanMunicipalities,
  fetchNjNonpartisanCalendar,
  isAmbiguousNjTownshipLocation,
  parseNjElecEntityCsv,
} from './nj-elec-municipal.ts';
import type { NjElecMunicipalRow } from './nj-elec-municipal.ts';

function row(
  location: string,
  electionYear: number,
  electionType: string,
  party = 'NONPARTISAN',
  office = 'MUNICIPAL OFFICE',
): NjElecMunicipalRow {
  return { office, party, location, electionYear, electionType };
}

const CLEARED_SOURCE = {
  id: NJ_DATASET_ID,
  forbidden: false,
  link_only: false,
} as unknown as SourceEntry;

describe('nj-elec-municipal', () => {
  it('declares the registered nj-elec-cf source id', () => {
    expect(SOURCE_IDS).toEqual(['nj-elec-cf']);
  });

  it('flags multi-county duplicate township names while allowing uniquely named cities and Robbinsville', () => {
    expect(isAmbiguousNjTownshipLocation('OCEAN TOWNSHIP')).toBe(true);
    expect(isAmbiguousNjTownshipLocation('FRANKLIN TOWNSHIP')).toBe(true);
    expect(isAmbiguousNjTownshipLocation('UNION TOWNSHIP')).toBe(true);
    expect(isAmbiguousNjTownshipLocation('OCEAN CITY')).toBe(false);
    expect(isAmbiguousNjTownshipLocation('UNION CITY')).toBe(false);
    expect(isAmbiguousNjTownshipLocation('ROBBINSVILLE (WASHINGTON TWP)')).toBe(false);
    expect(isAmbiguousNjTownshipLocation('HILLSIDE TOWNSHIP')).toBe(false);
  });

  it('classifies May, November, transitioned, vacancy-held, primary-held, and ambiguous towns', () => {
    const rows: NjElecMunicipalRow[] = [
      // May-only nonpartisan towns (including Newark & Irvington with no primary row)
      row('NEWARK CITY', 2025, 'GENERAL'),
      row('NEWARK CITY', 2025, 'MUNICIPAL - MAY'),
      row('NEWARK CITY', 2026, 'MUNICIPAL - MAY', 'NONPARTISAN', 'MAYOR'),
      row('IRVINGTON TOWNSHIP', 2024, 'MUNICIPAL - MAY'),
      row('IRVINGTON TOWNSHIP', 2026, 'MUNICIPAL - MAY', 'NONPARTISAN', 'MAYOR'),
      // November-only nonpartisan towns that voted Nov 3, 2026
      row('TRENTON CITY', 2026, 'GENERAL', 'NONPARTISAN', 'MAYOR'),
      row('HILLSIDE TOWNSHIP', 2026, 'GENERAL'),
      row('JACKSON TOWNSHIP', 2026, 'GENERAL', 'NONPARTISAN', 'MAYOR'),
      row('TETERBORO BOROUGH', 2026, 'GENERAL'),
      // Moved from May to November (2+ November elections after May)
      row('VERONA BOROUGH', 2023, 'MUNICIPAL - MAY'),
      row('VERONA BOROUGH', 2025, 'GENERAL'),
      row('VERONA BOROUGH', 2026, 'GENERAL'),
      // Clean transition after 2023 primary (1 primary year, 0 partisan generals, 2+ later NP years)
      row('RED BANK BOROUGH', 2023, 'PRIMARY', 'DEMOCRAT'),
      row('RED BANK BOROUGH', 2023, 'MUNICIPAL - MAY', 'NONPARTISAN', 'MAYOR'),
      row('RED BANK BOROUGH', 2025, 'GENERAL'),
      row('RED BANK BOROUGH', 2026, 'GENERAL'),
      // Held: May + 1 subsequent November (possible vacancy vote)
      row('MONTCLAIR TOWN', 2024, 'MUNICIPAL - MAY', 'NONPARTISAN', 'MAYOR'),
      row('MONTCLAIR TOWN', 2026, 'GENERAL'),
      row('LYNDHURST TOWNSHIP', 2025, 'MUNICIPAL - MAY'),
      row('LYNDHURST TOWNSHIP', 2026, 'GENERAL'),
      row('SOUTH ORANGE VILLAGE', 2023, 'MUNICIPAL - MAY'),
      row('SOUTH ORANGE VILLAGE', 2025, 'GENERAL'),
      row('LODI BOROUGH', 2023, 'MUNICIPAL - MAY'),
      row('LODI BOROUGH', 2025, 'GENERAL'),
      row('LODI BOROUGH', 2027, 'MUNICIPAL - MAY'),
      // Held: partisan primary town with stray nonpartisan row
      row('ALPHA BOROUGH', 2023, 'PRIMARY', 'REPUBLICAN'),
      row('ALPHA BOROUGH', 2024, 'GENERAL', 'NONPARTISAN'),
      row('ALPHA BOROUGH', 2024, 'PRIMARY', 'REPUBLICAN'),
      // Held: ambiguous multi-county township name
      row('OCEAN TOWNSHIP', 2023, 'MUNICIPAL - MAY'),
      row('OCEAN TOWNSHIP', 2024, 'PRIMARY', 'DEMOCRAT'),
    ];

    const result = classifyNjNonpartisanMunicipalities(rows, 2026);

    expect(result.may.map((t) => t.location)).toEqual(['IRVINGTON TOWNSHIP', 'NEWARK CITY']);
    expect(result.november.map((t) => t.location)).toEqual([
      'HILLSIDE TOWNSHIP',
      'JACKSON TOWNSHIP',
      'RED BANK BOROUGH',
      'TETERBORO BOROUGH',
      'TRENTON CITY',
      'VERONA BOROUGH',
    ]);
    expect(result.nov2026Towns.map((t) => t.location)).toEqual([
      'HILLSIDE TOWNSHIP',
      'JACKSON TOWNSHIP',
      'RED BANK BOROUGH',
      'TETERBORO BOROUGH',
      'TRENTON CITY',
      'VERONA BOROUGH',
    ]);
    expect(result.held.map((t) => [t.location, t.status])).toEqual([
      ['ALPHA BOROUGH', 'held_primary'],
      ['LODI BOROUGH', 'held_possible_vacancy'],
      ['LYNDHURST TOWNSHIP', 'held_possible_vacancy'],
      ['MONTCLAIR TOWN', 'held_possible_vacancy'],
      ['OCEAN TOWNSHIP', 'held_ambiguous_county'],
      ['SOUTH ORANGE VILLAGE', 'held_possible_vacancy'],
    ]);
  });

  it('parses ELEC entity CSV rows and ignores personal candidate name columns', async () => {
    const csv = [
      'FIRST_NAME,MIDDLE_INITIAL,LAST_NAME,SUFFIX,NON_IND_NAME,OFFICE,PARTY,LOCATION,ELECTIONYEAR,ELECTIONTYPE',
      'JANE,Q,DOE,,FRIENDS OF DOE,MAYOR,NONPARTISAN,TRENTON CITY,2026,GENERAL',
      'JOHN,,SMITH,,,GOVERNOR,DEMOCRAT,STATEWIDE,2025,GENERAL',
      'ALEX,,RIVERA,,,MUNICIPAL OFFICE,NONPARTISAN,WEEHAWKEN TOWNSHIP,2026,MUNICIPAL - MAY',
    ].join('\n');
    const parsed = await parseNjElecEntityCsv(Readable.from([csv]));
    expect(parsed).toEqual([
      {
        office: 'MAYOR',
        party: 'NONPARTISAN',
        location: 'TRENTON CITY',
        electionYear: 2026,
        electionType: 'GENERAL',
      },
      {
        office: 'MUNICIPAL OFFICE',
        party: 'NONPARTISAN',
        location: 'WEEHAWKEN TOWNSHIP',
        electionYear: 2026,
        electionType: 'MUNICIPAL - MAY',
      },
    ]);
  });

  it('throws NjFieldsChanged when a required entity CSV column is missing', async () => {
    const badCsv = 'OFFICE,PARTY,LOCATION,ELECTIONYEAR\nMAYOR,NONPARTISAN,TRENTON CITY,2026\n';
    await expect(parseNjElecEntityCsv(Readable.from([badCsv]))).rejects.toBeInstanceOf(
      NjFieldsChanged,
    );
  });

  it('streams yearly entity CSVs through the fetcher and enforces host and clearance rules', async () => {
    const signedUrl = `https://${NJ_FILE_HOST}/elecreportscontainer/DownloadCache/test.csv?sv=2024&se=2026`;
    const csvBody = [
      'FIRST_NAME,MIDDLE_INITIAL,LAST_NAME,SUFFIX,NON_IND_NAME,OFFICE,PARTY,LOCATION,ELECTIONYEAR,ELECTIONTYPE',
      'A,,B,,,MUNICIPAL OFFICE,NONPARTISAN,HILLSIDE TOWNSHIP,2026,GENERAL',
      'C,,D,,,MUNICIPAL OFFICE,NONPARTISAN,BAYONNE CITY,2026,MUNICIPAL - MAY',
    ].join('\n');

    const ctx = {
      fetcher: {
        stream: async (req: { url: string }, consume: (body: Readable) => Promise<string>) => {
          if (req.url === NJ_ENTITY_CSV_URL) {
            await consume(Readable.from([JSON.stringify(signedUrl)]));
            return { kind: 'streamed' as const, value: 'done' };
          }
          if (req.url === signedUrl) {
            await consume(Readable.from([csvBody]));
            return { kind: 'streamed' as const, value: 'done' };
          }
          return { kind: 'error' as const, reason: `unexpected ${req.url}` };
        },
      },
    } as unknown as RunContext;

    const out = await fetchNjNonpartisanCalendar(ctx, {
      years: [2026],
      asOfYear: 2026,
      sources: () => Promise.resolve([CLEARED_SOURCE]),
    });
    expect(out.may.map((t) => t.location)).toEqual(['BAYONNE CITY']);
    expect(out.november.map((t) => t.location)).toEqual(['HILLSIDE TOWNSHIP']);
    expect(out.nov2026Towns.map((t) => t.location)).toEqual(['HILLSIDE TOWNSHIP']);

    await expect(
      fetchNjNonpartisanCalendar(ctx, {
        years: [2026],
        sources: () => Promise.resolve([]),
      }),
    ).rejects.toBeInstanceOf(NjSourceNotCleared);
  });
});
