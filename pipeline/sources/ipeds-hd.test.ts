import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { unitNameKey } from '../crawlers/website-confirm.ts';
import {
  IPEDS_HD_URL,
  ipedsAlternateNamesForUnit,
  ipedsCollegeBoardByPid6,
  ipedsCollegeBoardsForState,
  ipedsWebsiteForUnit,
  loadIpedsCollegeBoards,
} from '../lib/ipeds-college-boards.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  IPEDS_HD,
  IPEDS_HD_HEADER,
  IpedsLayoutError,
  SOURCE_IDS,
  extractIpedsAliases,
  joinCollegeBoardsToIpeds,
  normalizeCollegeHost,
  normalizeIpedsWebAddress,
  readIpedsDirectory,
} from './ipeds-hd.ts';

const FIXTURE_PATH = join(import.meta.dirname, '__fixtures__', 'ipeds-hd', 'hd2024-sample.csv');

describe('IPEDS HD2024 source parser and crosswalk', () => {
  it('declares its registered source id and dataset constants', () => {
    expect(SOURCE_IDS).toEqual(['nces-ipeds-hd']);
    expect(IPEDS_HD.url).toBe(IPEDS_HD_URL);
    expect(IPEDS_HD_HEADER).toHaveLength(72);
  });

  it('reads the real redacted HD2024 sample, filters to public institutions, and strips one-word aliases', async () => {
    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const institutions = await readIpedsDirectory(Readable.from([bytes]));

    // 14 public rows in sectors 0, 1, 4 kept; 1 private CONTROL=2 row filtered out.
    expect(institutions.size).toBe(14);
    for (const inst of institutions.values()) {
      expect(inst.control).toBe(1);
      expect([0, 1, 4]).toContain(inst.sector);
    }

    // SECTOR 0 district offices.
    const venturaOffice = institutions.get('125019');
    expect(venturaOffice).toMatchObject({
      unitid: '125019',
      instnm: 'Ventura County Community College System Office',
      state: 'CA',
      sector: 0,
      webAddress: 'https://www.vcccd.edu/',
      host: 'vcccd.edu',
    });
    expect(venturaOffice?.aliases).toEqual(['Ventura County Community College District']);

    const stateCenter = institutions.get('123925');
    expect(stateCenter).toMatchObject({
      unitid: '123925',
      instnm: 'State Center Community College District',
      state: 'CA',
      sector: 0,
      webAddress: 'https://www.scccd.edu/',
      host: 'scccd.edu',
    });

    const alamo = institutions.get('222497');
    expect(alamo?.webAddress).toBe('https://alamo.edu/district/');
    expect(alamo?.host).toBe('alamo.edu');

    // Palomar prints www2.palomar.edu; host normalization strips www2.
    const palomar = institutions.get('120971');
    expect(palomar?.webAddress).toBe('https://www2.palomar.edu/');
    expect(palomar?.host).toBe('palomar.edu');

    // One-word short alias COM for College of the Mainland is strictly rejected.
    const mainland = institutions.get('226408');
    expect(mainland?.instnm).toBe('College of the Mainland');
    expect(mainland?.aliases).toEqual([]);

    // Multi-word aliases are retained.
    expect(institutions.get('104425')?.aliases).toEqual(['Cochise College']);
    expect(institutions.get('149842')?.aliases).toEqual(['Harper College']);
    expect(institutions.get('168883')?.aliases).toEqual(['Bay College']);
  });

  it('rejects a malformed header with IpedsLayoutError', async () => {
    await expect(
      readIpedsDirectory(Readable.from(['WRONG,HEADER\n100001,Test\n'])),
    ).rejects.toThrow(IpedsLayoutError);
  });

  it('normalizes web addresses and bare college hosts cleanly', () => {
    expect(normalizeIpedsWebAddress('www.scccd.edu/')).toBe('https://www.scccd.edu/');
    expect(normalizeIpedsWebAddress('www2.palomar.edu')).toBe('https://www2.palomar.edu/');
    expect(normalizeIpedsWebAddress('alamo.edu/district/')).toBe('https://alamo.edu/district/');
    expect(normalizeIpedsWebAddress('https://www.rangercollege.edu/#gsc.tab=0')).toBe(
      'https://www.rangercollege.edu/',
    );
    expect(normalizeIpedsWebAddress('-2')).toBeNull();
    expect(normalizeIpedsWebAddress('')).toBeNull();

    expect(normalizeCollegeHost('https://www2.palomar.edu/')).toBe('palomar.edu');
    expect(normalizeCollegeHost('www.scccd.edu/')).toBe('scccd.edu');
  });

  it('rejects one-word short names and campus fragments while keeping multi-word college names', () => {
    expect(extractIpedsAliases('College of the Mainland', 'COM')).toEqual([]);
    expect(
      extractIpedsAliases('Indian Hills Community College', 'IHCC|Indian Hills College|The Hills'),
    ).toEqual(['Indian Hills College']);
    expect(
      extractIpedsAliases(
        'Arizona Western College',
        'AWC, A.W.C., AZ Western, AZ Western College, Yuma/LaPaz Community College District',
      ),
    ).toEqual(['AZ Western College', 'Yuma/LaPaz Community College District']);
    expect(
      extractIpedsAliases('Vernon College', 'Vernon Regional Junior College VRJC VC Vernon'),
    ).toEqual(['Vernon Regional Junior College']);
  });

  it('prefers SECTOR 0 district office rows over member college rows during join', async () => {
    const { bytes } = await readSavedSample(FIXTURE_PATH);
    const institutions = [...(await readIpedsDirectory(Readable.from([bytes]))).values()];

    const joined = joinCollegeBoardsToIpeds(
      [
        {
          pid6: '178501',
          state: 'CA',
          name: 'Ventura County Community College District',
          webAddress: null,
          zip: '93010',
        },
        {
          pid6: '210022',
          state: 'CA',
          name: 'State Center Community College District',
          webAddress: null,
          zip: '93704',
        },
        {
          pid6: '101216',
          state: 'CA',
          name: 'Contra Costa Community College District',
          webAddress: 'contracosta.edu',
          zip: '94553',
        },
      ],
      institutions,
    );

    // Ventura joins to unit 125019 (SECTOR 0 district office), NOT 125028 (Ventura College).
    expect(joined.get('178501')?.unitid).toBe('125019');
    expect(joined.get('178501')?.sector).toBe(0);
    expect(joined.get('210022')?.unitid).toBe('123925');
    expect(joined.get('210022')?.webAddress).toBe('https://www.scccd.edu/');
    expect(joined.get('101216')?.unitid).toBe('112817');
    expect(joined.get('101216')?.webAddress).toBe('https://www.4cd.edu/');
  });

  it('validates the full 285-board curated crosswalk and enforces Gillette/Northern Wyoming and member-college guards', () => {
    const table = loadIpedsCollegeBoards();
    expect(table.entries).toHaveLength(285);
    expect(table.entries.filter((e) => e.sector === 0)).toHaveLength(22);
    expect(table.entries.filter((e) => e.website !== null)).toHaveLength(280);

    // Every alternate name across all 285 boards has at least 2 words (no one-word traps like COM).
    for (const entry of table.entries) {
      for (const alt of entry.alternateNames) {
        expect(
          unitNameKey(alt).split(' ').filter(Boolean).length,
          `${entry.unit}: ${alt}`,
        ).toBeGreaterThanOrEqual(2);
      }
    }

    // College of the Mainland has no one-word COM alias.
    const mainland = ipedsCollegeBoardByPid6('191931');
    expect(mainland?.officialName).toBe('College of the Mainland');
    expect(mainland?.alternateNames).toEqual([]);

    // State Center and Ventura resolve to their SECTOR 0 district offices.
    const stateCenter = ipedsWebsiteForUnit('210022', '2026-12-27T00:00:00.000Z', 'CA');
    expect(stateCenter?.sector).toBe(0);
    expect(stateCenter?.address).toBe('https://www.scccd.edu/');

    const ventura = ipedsWebsiteForUnit('178501', '2026-12-27T00:00:00.000Z', 'CA');
    expect(ventura?.sector).toBe(0);
    expect(ventura?.address).toBe('https://www.vcccd.edu/');

    // Gillette left Northern Wyoming CCD: Gillette never gets sheridan.edu or Sheridan College;
    // Northern Wyoming never gets Gillette College.
    expect(ipedsWebsiteForUnit('251630', '2026-12-27T00:00:00.000Z', 'WY')).toBeNull();
    expect(ipedsAlternateNamesForUnit('251630', 'WY')).toEqual(['Gillette College']);
    expect(ipedsAlternateNamesForUnit('115591', 'WY')).toEqual([
      'Northern Wyoming Community College District',
      'Sheridan College',
    ]);
    expect(ipedsWebsiteForUnit('115591', '2026-12-27T00:00:00.000Z', 'WY')?.address).toBe(
      'https://www.sheridan.edu/',
    );

    // Member-college-only entries never leak a member campus URL or member campus name.
    expect(ipedsWebsiteForUnit('123673', '2026-12-27T00:00:00.000Z', 'CA')).toBeNull();
    expect(ipedsAlternateNamesForUnit('123673', 'CA')).toEqual([]);
    expect(ipedsWebsiteForUnit('210066', '2026-12-27T00:00:00.000Z', 'CA')).toBeNull();
    expect(ipedsAlternateNamesForUnit('210066', 'CA')).toEqual([]);
    expect(ipedsWebsiteForUnit('123705', '2026-12-27T00:00:00.000Z', 'CA')).toBeNull();
    expect(ipedsAlternateNamesForUnit('123705', 'CA')).toEqual([]);

    // State lookup works across all 15 covered states.
    expect(ipedsCollegeBoardsForState('CA')).toHaveLength(71);
    expect(ipedsCollegeBoardsForState('TX')).toHaveLength(50);
    expect(ipedsCollegeBoardsForState('IL')).toHaveLength(37);
    expect(ipedsCollegeBoardsForState('MI')).toHaveLength(27);
    expect(ipedsCollegeBoardsForState('KS')).toHaveLength(19);
    expect(new Set(table.entries.map((e) => e.state)).size).toBe(15);
  });
});
