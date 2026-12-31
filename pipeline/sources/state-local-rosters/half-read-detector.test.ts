import { describe, expect, it } from 'vitest';
import { loadCountyLocalDirectoriesSync } from '../../lib/data-files.ts';
import type { PdfLine } from './batch23-shared.ts';
import {
  auditRegisteredDirectorySamples,
  detectPrintedUnitKinds,
  findHalfReadKinds,
} from './half-read-detector.ts';
import { parseIlCountyBookSpecialDistrictsPages } from './il-county-books.ts';
import { parseNobleHtml } from './midwest-oh-directories.ts';
import { parseMoCarrollTownshipsHtml } from './mo-local-directories.ts';

function pdfLine(y: number, ...items: [number, string][]): PdfLine {
  return items.map(([x, str]) => ({ x, y, str, width: str.length * 6 }));
}

describe('half-read county-list detector', () => {
  it('audits all registered county local directories and catches unread printed kinds automatically', () => {
    const entries = loadCountyLocalDirectoriesSync();
    expect(entries.length).toBeGreaterThanOrEqual(470);

    // Every newly added/updated half-read directory is registered with its expected unit kinds
    const byDir = new Map(entries.map((entry) => [entry.directory, entry]));
    expect(byDir.get('mo-carroll-townships-directory')?.expected_kinds).toEqual(['township']);
    expect(byDir.get('oh-muskingum-townships-directory')?.expected_kinds).toEqual(['township']);
    expect(byDir.get('oh-noble-townships-directory')?.expected_kinds).toEqual([
      'township',
      'village',
    ]);
    expect(byDir.get('ks-sumner-cities-directory')?.expected_kinds).toEqual(['city']);
    expect(byDir.get('ks-nemaha-cities-directory')?.expected_kinds).toEqual(['city']);
    expect(byDir.get('ks-smith-cities-directory')?.expected_kinds).toEqual(['city']);
    expect(byDir.get('ks-thomas-cities-directory')?.expected_kinds).toEqual(['city']);
    expect(byDir.get('sd-deuel-municipal-directory')?.expected_kinds).toEqual(['city', 'town']);

    const eightIlBooks = [
      'il-logan-local-directory',
      'il-jo-daviess-local-directory',
      'il-effingham-local-directory',
      'il-grundy-local-directory',
      'il-boone-local-directory',
      'il-stark-local-directory',
      'il-washington-local-directory',
      'il-woodford-local-directory',
    ] as const;

    for (const dir of eightIlBooks) {
      expect(byDir.get(dir)?.expected_kinds, dir).toContain('special_district');
    }

    // Regression proof: given the old pre-fix configs (only reading one half of each page),
    // the detector flags Carroll, Noble, and all eight Illinois books automatically without
    // hardcoding any county names.
    const preFixSamples: readonly {
      readonly directory: string;
      readonly oldExpectedKinds: readonly ('city' | 'township' | 'village')[];
      readonly printedText: string;
      readonly oldExtractedKinds: readonly ('city' | 'township' | 'village')[];
    }[] = [
      {
        directory: 'mo-carroll-municipal-directory',
        oldExpectedKinds: ['city'],
        printedText: [
          'City of Norborne',
          'Mayor: Alice Reed',
          'DEWITT TOWNSHIP',
          'Samuel Price',
          'Trustee',
          'Hannah Cole',
          'Board Member',
          'Owen Brooks',
          'Clerk',
        ].join('\n'),
        oldExtractedKinds: ['city'],
      },
      {
        directory: 'oh-noble-townships-directory',
        oldExpectedKinds: ['township'],
        printedText: [
          'Noble County Township Officials 2026',
          'NOBLE TOWNSHIP',
          'Trustee: Chris West',
          'Fiscal Officer: Shawn May',
          'Noble County Village Officials',
          'Village of Caldwell',
          'Mayor: Clara Hayes',
          'Clerk/Treasurer: Nathan Bell',
          'Council: Morgan Lane, Victor Shaw',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-logan-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Lincoln Township',
          'Supervisor: Evan Park',
          'Lincoln Public Library District',
          'Trustee: Nora Grant',
          'Lincoln Park District',
          'Commissioner: Paul Davis',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-jo-daviess-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Galena Township',
          'Supervisor: Ruth Mills',
          'Galena Public Library District',
          'Helen Stone, President',
          'Galena Park District',
          'David Clark, Commissioner',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-effingham-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Douglas Township',
          'Supervisor: Irene Ross',
          'Effingham Park District',
          'Arthur Lane - President 2029',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-grundy-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Morris Township',
          'Supervisor: Owen Kent',
          'Morris Area Public Library District',
          'MARTHA WARD 2029',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-boone-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Belvidere Township',
          'Supervisor: Alan Ford',
          'Belvidere Park District',
          'Sarah Reed 2029',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-stark-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Toulon Township',
          'Supervisor: Gary Moss',
          'Toulon Park District',
          'Linda Hale 2027-6yr',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-washington-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Nashville Township',
          'Supervisor: Mark Todd',
          'Nashville Park District',
          'Carol West',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
      {
        directory: 'il-woodford-local-directory',
        oldExpectedKinds: ['township', 'city', 'village'],
        printedText: [
          'Metamora Township',
          'Supervisor: Carl Fox',
          'Metamora Park District',
          'President: Donna Gray',
        ].join('\n'),
        oldExtractedKinds: ['township'],
      },
    ];

    const flaggedPreFix = preFixSamples
      .map((sample) =>
        findHalfReadKinds({
          directory: sample.directory,
          expectedKinds: sample.oldExpectedKinds,
          printedText: sample.printedText,
          extractedRows: sample.oldExtractedKinds.map((kind) => ({
            unit: { state: 'IL', kind, county: 'Sample', name: 'Sample' },
          })),
        }),
      )
      .filter((res) => res.warnings.length > 0)
      .map((res) => res.directory);

    expect(flaggedPreFix).toEqual([
      'mo-carroll-municipal-directory',
      'oh-noble-townships-directory',
      'il-logan-local-directory',
      'il-jo-daviess-local-directory',
      'il-effingham-local-directory',
      'il-grundy-local-directory',
      'il-boone-local-directory',
      'il-stark-local-directory',
      'il-washington-local-directory',
      'il-woodford-local-directory',
    ]);
  });

  it('produces zero half-read warnings once the updated Carroll, Noble, and Illinois readers extract all printed kinds', () => {
    const entries = loadCountyLocalDirectoriesSync();
    const byDir = new Map(entries.map((entry) => [entry.directory, entry]));

    const carrollHtml = `
      <main>
        <h2>DEWITT TOWNSHIP</h2>
        <p>Samuel Price</p><p>Trustee</p><p>123 Main St, DeWitt, MO 64639</p><p>555-0101</p>
        <p>Hannah Cole</p><p>Board Member</p>
        <p>Owen Brooks</p><p>Clerk</p>
      </main>
    `;
    const carrollRows = parseMoCarrollTownshipsHtml(
      carrollHtml,
      'https://www.carrollcountymo.gov/resources/',
      '2026-12-29',
    );

    const nobleHtml = `
      <main>
        <h2>Noble County Township Officials 2026</h2>
        <p>NOBLE</p>
        <p>Trustee: Chris West 555-0101</p>
        <p>Fiscal Ofc: Shawn May 555-0102</p>
        <h2>Noble County Village Officials</h2>
        <p>Village of Caldwell</p>
        <p>Mayor: Clara Hayes</p>
        <p>Clerk/Treasurer: Nathan Bell</p>
        <p>Council: Morgan Lane, Victor Shaw</p>
      </main>
    `;
    const nobleRows = parseNobleHtml(
      nobleHtml,
      'https://noblecountyohio.gov/noble-county-township-trustees/',
      '2026-12-29',
      'oh-noble-townships-directory',
      '2026',
    );

    const loganEntry = byDir.get('il-logan-local-directory');
    expect(loganEntry).toBeDefined();
    if (loganEntry === undefined) return;
    const loganSpecial = parseIlCountyBookSpecialDistrictsPages(
      [
        [
          pdfLine(700, [40, 'Lincoln Public Library District']),
          pdfLine(680, [40, 'Nora Grant']),
          pdfLine(660, [40, '123 Main St']),
          pdfLine(700, [340, 'Lincoln Park District']),
          pdfLine(680, [340, 'Paul Davis']),
        ],
      ],
      loganEntry,
      loganEntry.landing_url,
      '2026-12-29',
    );

    const audit = auditRegisteredDirectorySamples(entries, [
      {
        directory: 'mo-carroll-townships-directory',
        printedText:
          'DEWITT TOWNSHIP\nSamuel Price\nTrustee\nHannah Cole\nBoard Member\nOwen Brooks\nClerk',
        extractedRows: carrollRows,
      },
      {
        directory: 'oh-noble-townships-directory',
        printedText:
          'Noble County Township Officials 2026\nNOBLE TOWNSHIP\nTrustee: Chris West\nNoble County Village Officials\nVillage of Caldwell\nMayor: Clara Hayes\nCouncil: Morgan Lane',
        extractedRows: nobleRows,
      },
      {
        directory: 'il-logan-local-directory',
        printedText:
          'Lincoln Public Library District\nNora Grant\nLincoln Park District\nPaul Davis',
        extractedRows: loganSpecial.rows,
      },
    ]);

    expect(audit.totalRegisteredEntries).toBeGreaterThanOrEqual(470);
    expect(audit.flaggedDirectories).toEqual([]);
  });

  it('does not trigger false warnings on staff-only library director blocks', () => {
    const detected = detectPrintedUnitKinds(
      [
        'Metamora Public Library',
        'Library Director: Pat Staff',
        'Village of Metamora',
        'Village Administrator: Alex Staff',
      ].join('\n'),
    );
    expect(detected.special_district).toBeUndefined();
    expect(detected.village).toBeUndefined();
  });
});
