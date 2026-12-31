import { join } from 'node:path';
import { BJurisdictionSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { MA_WARD_COMMITTEE_2024 } from '../../stages/expand/ma-ct-party.ts';
import {
  directoryHolderOf,
  mergeRosterHolders,
  placeDirectoryRows,
} from '../../stages/s09-local.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  BOSTON_DEMOCRATIC_WARD_PDF_URL,
  BOSTON_REPUBLICAN_WARD_PDF_URL,
  CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL,
  MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES,
  MA_BOSTON_REPUBLICAN_WARD_COMMITTEES,
  MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES,
  MA_SOMERVILLE_WARD_COMMITTEES,
  MA_WARD_COMMITTEE_SOURCES,
  SOURCE_IDS,
  extractOcpfOrgDocLink,
  maWardCommitteePeriod,
  parseMaWardCommitteePages,
  parseOcpfLocalCommitteeRegister,
  parseOcpfMemberSheetLines,
  parseSomervilleWardContestHtml,
  readMaSomervilleWardCommittees,
  reconcileOcpfCommitteeReports,
  reconcileSomervilleWardTotals,
  unwrapSomervillePdfCandidateLines,
} from './ma-ward-committees.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';

function rowItems(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: 40 }));
}

function makeBostonWardPage(
  party: 'DEMOCRATIC' | 'REPUBLICAN',
  ward: number,
  seatLimit: number,
  candidates: readonly {
    readonly name: string;
    readonly votes: readonly number[];
    readonly nameOffsetY?: number;
  }[],
): PdfItem[] {
  const items: PdfItem[] = [
    ...rowItems(582, [
      [
        232,
        `CITY OF BOSTON - WARD COMMITTEE - VOTE FOR UP TO ${String(seatLimit)} - WARD ${String(ward)}`,
      ],
    ]),
    ...rowItems(570, [[266, `${party} PRESIDENTIAL PRIMARY - MARCH 5, 2024`]]),
    ...rowItems(544, [
      [47, 'CANDIDATES'],
      [162, '1'],
      [201, '2'],
      [731, 'TOTAL'],
    ]),
  ];
  let y = 532;
  for (const cand of candidates) {
    const total = cand.votes.reduce((a, b) => a + b, 0);
    items.push({ x: 20, y: y + (cand.nameOffsetY ?? 0), str: cand.name, width: 120 });
    items.push({ x: 170, y, str: String(cand.votes[0] ?? 0), width: 30 });
    items.push({ x: 213, y, str: String(cand.votes[1] ?? 0), width: 30 });
    items.push({ x: 754, y, str: String(total), width: 40 });
    y -= 14;
  }
  items.push(
    ...rowItems(y, [
      [20, 'ALL OTHERS'],
      [170, '5'],
      [213, '3'],
      [754, '8'],
    ]),
  );
  items.push(
    ...rowItems(y - 14, [
      [20, 'BLANKS'],
      [170, '10'],
      [213, '12'],
      [754, '22'],
    ]),
  );
  return items;
}

describe('Boston and Cambridge ward committee PDF reader', () => {
  it('registers all three official PDF sources in data/sources.yaml', async () => {
    const sources = await loadSources();
    expect(MA_WARD_COMMITTEE_SOURCES).toHaveLength(3);
    for (const s of MA_WARD_COMMITTEE_SOURCES) {
      expect(sources.find((row) => row.id === s.key)).toMatchObject({
        state: 'MA',
        url: s.url,
        cadence: 'monthly',
      });
    }
    expect(MA_BOSTON_DEMOCRATIC_WARD_COMMITTEES.url).toBe(BOSTON_DEMOCRATIC_WARD_PDF_URL);
    expect(MA_BOSTON_REPUBLICAN_WARD_COMMITTEES.url).toBe(BOSTON_REPUBLICAN_WARD_PDF_URL);
    expect(MA_CAMBRIDGE_DEMOCRATIC_WARD_COMMITTEES.url).toBe(CAMBRIDGE_DEMOCRATIC_WARD_PDF_URL);
  });

  it('strictly caps Boston winners at printed VOTE FOR UP TO N seats, handles baseline offsets, drops write-in/GROUP lines, and omits cutoff ties', () => {
    const pages: PdfItem[][] = [];
    for (let ward = 1; ward <= 22; ward++) {
      if (ward === 1) {
        // 3 candidates for 2 seats -> strictly top 2 win; includes 2pt baseline offset and (write-in) row.
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 2, [
            { name: 'ALICE BEACON', votes: [100, 120] },
            { name: 'BOB CHARLES', votes: [90, 95], nameOffsetY: -2 },
            { name: 'CAROL RUNNERUP', votes: [50, 40] },
            { name: 'DONNA WRITEIN (write-in)', votes: [200, 200] },
            { name: 'GROUP 1', votes: [500, 500] },
          ]),
        );
      } else if (ward === 2) {
        // Cutoff tie at seat 2 (100 vs 100) -> only rank #1 (200) is seated, never exceeding 2 seats.
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 2, [
            { name: 'DANA LEADER', votes: [120, 80] },
            { name: 'EVE TIED', votes: [60, 40] },
            { name: 'FRANK TIED', votes: [50, 50] },
          ]),
        );
      } else {
        const tag = String.fromCharCode(65 + (ward % 26));
        pages.push(
          makeBostonWardPage('DEMOCRATIC', ward, 21, [
            { name: `MEMBER${tag} SAMPLE${tag}`, votes: [40, 35] },
          ]),
        );
      }
    }

    const read = parseMaWardCommitteePages('ma-boston-democratic-ward-committees', pages, DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    const ward1 = read.rows.filter((r) => r.seat === 'Ward 1');
    expect(ward1.map((r) => r.holder?.full)).toEqual(['Alice Beacon', 'Bob Charles']);
    expect(ward1[0]?.bodySize).toBe(2);

    const ward2 = read.rows.filter((r) => r.seat === 'Ward 2');
    expect(ward2.map((r) => r.holder?.full)).toEqual(['Dana Leader']);

    // Total: 2 (Ward 1) + 1 (Ward 2) + 20 (Wards 3..22) = 23.
    expect(read.rows).toHaveLength(23);
    for (const row of read.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.officeTitle).toBe('Ward Committee Member');
      expect(row.termEnd).toBe('2028-04-06');
      expect(row.asOf).toBe('2024-03-05');
    }
  });

  it('parses Cambridge ward sections including certified WI - write-in rows and places onto MA ward party units', () => {
    const items: PdfItem[] = [
      ...rowItems(746, [[235, 'Democratic Presidential Primary']]),
      ...rowItems(744, [
        [55, 'Cambridge, Massachusetts'],
        [510, 'Page 1 of 1'],
      ]),
      ...rowItems(730, [[275, 'March 5, 2024']]),
      ...rowItems(714, [[254, 'Ward Committee Totals']]),
    ];
    let y = 660;
    for (let ward = 1; ward <= 11; ward++) {
      items.push(...rowItems(y, [[56, `WARD ${String(ward)} (elect 35)`]]));
      y -= 14;
      if (ward === 10) {
        items.push(
          ...rowItems(y, [
            [88, 'Write-in (all others)'],
            [280, '10'],
            [373, '5'],
            [537, '15'],
          ]),
        );
        y -= 14;
        items.push(
          ...rowItems(y, [
            [88, 'WI - GRACE HARVARD'],
            [285, '14'],
            [367, '16'],
            [537, '30'],
          ]),
        );
      } else {
        const tag = String.fromCharCode(65 + (ward % 26));
        items.push(
          ...rowItems(y, [
            [88, `CAMBRIDGE${tag} VOTER${tag}`],
            [274, '100'],
            [367, '50'],
            [532, '150'],
          ]),
        );
      }
      y -= 20;
    }

    const read = parseMaWardCommitteePages('ma-cambridge-democratic-ward-committees', [items], DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows).toHaveLength(11);
    const ward10Row = read.rows.find((r) => r.seat === 'Ward 10');
    expect(ward10Row?.holder?.full).toBe('Grace Harvard');
    expect(ward10Row?.unit.name).toBe('Cambridge Ward 10 Democratic Ward Committee');

    // Verify real placement onto ward party units (member office, NOT chair office).
    const unit = BJurisdictionSchema.parse({
      source_key: 'party:MA:ward:2511000:w10:democratic',
      kind: 'party',
      name: 'Cambridge Ward 10 Democratic Ward Committee',
      state: 'MA',
      census_id: null,
      parent_key: null,
      population: null,
      website: null,
      timezone: 'America/New_York',
      budget_cents: null,
      budget_year: null,
      census_active: null,
      label_lng: null,
      label_lat: null,
      field_meta: {},
    });
    const holder = ward10Row ? directoryHolderOf(ward10Row) : null;
    expect(holder).not.toBeNull();
    if (!holder) return;

    const placed = placeDirectoryRows({
      rows: [holder],
      units: [unit],
      offices: [
        {
          slug: 'ma-cambridge-w10-dem-member',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-precinct-committee',
          seats: 35,
          label: null,
        },
        {
          slug: 'ma-cambridge-w10-dem-chair',
          jurisdictionKey: unit.source_key,
          officeTypeId: 'party-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'ma-cambridge-w10-dem-member',
          {
            title: 'Cambridge Ward 10 Democratic Ward Committee Member',
            placeholder: false,
            partisan: true,
          },
        ],
        [
          'ma-cambridge-w10-dem-chair',
          {
            title: 'Cambridge Ward 10 Democratic Ward Committee Chair',
            placeholder: true,
            partisan: true,
          },
        ],
      ]),
      today: DAY,
      checkedAt: `${DAY}T12:00:00.000Z`,
      outcomes: { 'ma-cambridge-democratic-ward-committees': 'ok' },
    });
    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      ['ma-cambridge-w10-dem-member', 'Grace Harvard'],
    ]);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      holdings: placed.holdings,
      seats: new Map([['ma-cambridge-w10-dem-member', 35]]),
      derived: [],
    });
    expect(merged.officeholders).toHaveLength(1);

    expect(maWardCommitteePeriod('2024-04-03')).toBe(false);
    expect(maWardCommitteePeriod('2026-12-27')).toBe(true);
    expect(maWardCommitteePeriod('2028-04-06')).toBe(false);
  });

  it('parses the saved official Boston and Cambridge PDF item fixtures and seats all 680 winners onto ward party units within printed limits', async () => {
    const fixtureDir = join(import.meta.dirname, '__fixtures__');
    const cases = [
      {
        key: 'ma-boston-democratic-ward-committees' as const,
        file: 'ma-boston-democratic-ward-committees.json',
        city: 'Boston' as const,
        placeGeoid: '2507000',
        party: 'democratic' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.boston.democratic.seatsByWard,
        expectedRows: 518,
      },
      {
        key: 'ma-boston-republican-ward-committees' as const,
        file: 'ma-boston-republican-ward-committees.json',
        city: 'Boston' as const,
        placeGeoid: '2507000',
        party: 'republican' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.boston.republican.seatsByWard,
        expectedRows: 26,
      },
      {
        key: 'ma-cambridge-democratic-ward-committees' as const,
        file: 'ma-cambridge-democratic-ward-committees.json',
        city: 'Cambridge' as const,
        placeGeoid: '2511000',
        party: 'democratic' as const,
        seatsByWard: MA_WARD_COMMITTEE_2024.cambridge.democratic.seatsByWard,
        expectedRows: 136,
      },
    ];

    let totalSeated = 0;
    for (const spec of cases) {
      const { bytes } = await readSavedSample(join(fixtureDir, spec.file));
      const pages = JSON.parse(new TextDecoder('utf-8').decode(bytes)) as PdfItem[][];
      const read = parseMaWardCommitteePages(spec.key, pages, DAY);
      expect(read.kind, spec.key).toBe('ok');
      if (read.kind !== 'ok') continue;
      expect(read.rows, spec.key).toHaveLength(spec.expectedRows);

      const perWard = new Map<string, number>();
      for (const row of read.rows) {
        expect(rowCarriesContact(row)).toBe(false);
        const seat = row.seat ?? '';
        const next = (perWard.get(seat) ?? 0) + 1;
        perWard.set(seat, next);
        expect(next, `${spec.key} ${seat}`).toBeLessThanOrEqual(row.bodySize ?? 0);
      }
      if (spec.key === 'ma-boston-democratic-ward-committees') {
        expect(perWard.get('Ward 13')).toBe(35);
        expect(perWard.get('Ward 22')).toBe(21);
      }

      const partyLabel = spec.party === 'democratic' ? 'Democratic' : 'Republican';
      const units = Object.keys(spec.seatsByWard).map((wStr) => {
        const w = Number(wStr);
        const wTag = `w${String(w).padStart(2, '0')}`;
        return BJurisdictionSchema.parse({
          source_key: `party:MA:ward:${spec.placeGeoid}:${wTag}:${spec.party}`,
          kind: 'party',
          name: `${spec.city} Ward ${String(w)} ${partyLabel} Ward Committee`,
          state: 'MA',
          census_id: null,
          parent_key: null,
          population: null,
          website: null,
          timezone: 'America/New_York',
          budget_cents: null,
          budget_year: null,
          census_active: null,
          label_lng: null,
          label_lat: null,
          field_meta: {},
        });
      });
      const offices = Object.entries(spec.seatsByWard).flatMap(([wStr, seats]) => {
        const w = Number(wStr);
        const wTag = `w${String(w).padStart(2, '0')}`;
        const uKey = `party:MA:ward:${spec.placeGeoid}:${wTag}:${spec.party}`;
        return [
          {
            slug: `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-member`,
            jurisdictionKey: uKey,
            officeTypeId: 'party-precinct-committee',
            seats,
            label: null,
          },
          {
            slug: `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-chair`,
            jurisdictionKey: uKey,
            officeTypeId: 'party-committee',
            seats: 1,
            label: null,
          },
        ];
      });
      const records = new Map<string, { title: string; placeholder: boolean; partisan: boolean }>(
        Object.keys(spec.seatsByWard).flatMap((wStr) => {
          const w = Number(wStr);
          const uName = `${spec.city} Ward ${String(w)} ${partyLabel} Ward Committee`;
          return [
            [
              `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-member`,
              { title: `${uName} Member`, placeholder: false, partisan: true },
            ] as const,
            [
              `ma-${spec.city.toLowerCase()}-w${String(w)}-${spec.party}-chair`,
              { title: `${uName} Chair`, placeholder: true, partisan: true },
            ] as const,
          ];
        }),
      );
      const holders = read.rows
        .map((r) => directoryHolderOf(r))
        .filter((h): h is NonNullable<typeof h> => h !== null);
      const placed = placeDirectoryRows({
        rows: holders,
        units,
        offices,
        records,
        today: DAY,
        checkedAt: `${DAY}T12:00:00.000Z`,
        outcomes: { [spec.key]: 'ok' },
      });
      const merged = mergeRosterHolders({
        people: [],
        officeholders: [],
        holdings: placed.holdings,
        seats: new Map(offices.map((o) => [o.slug, o.seats])),
        derived: [],
      });
      expect(merged.counts.roster_over_seats, spec.key).toBe(0);
      expect(merged.officeholders, spec.key).toHaveLength(spec.expectedRows);
      totalSeated += merged.officeholders.length;
    }
    expect(totalSeated).toBe(680);
  });
});

describe('Massachusetts OCPF committee register, LPC finance reconciler, CPF-101 member parser & Somerville ward reconciler (CR-44)', () => {
  it('includes ma-somerville-ward-committees in SOURCE_IDS and exports MA_SOMERVILLE_WARD_COMMITTEES', () => {
    expect(SOURCE_IDS).toContain('ma-somerville-ward-committees');
    expect(MA_SOMERVILLE_WARD_COMMITTEES.key).toBe('ma-somerville-ward-committees');
    expect(MA_SOMERVILLE_WARD_COMMITTEES.state).toBe('MA');
  });

  it('parses OCPF Local Party Committee register, preserves Lawrence lettered wards & Framingham town committee, excludes umbrella city committees, flags contradictory CC/TC labels, and tracks clerk-queue municipalities', () => {
    const register = parseOcpfLocalCommitteeRegister(
      [
        // Valid Lawrence lettered ward committee
        {
          cpfId: '70101',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Lawrence Democratic Ward A Committee',
          municipality: 'Lawrence',
        },
        // Framingham remains Town Committee despite city status!
        {
          cpfId: '70102',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Framingham Democratic Town Committee',
          municipality: 'Framingham City',
        },
        // Alias confirmation needed
        {
          cpfId: '70103',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'North Attleboro Republican Town Committee',
          municipality: 'North Attleboro',
        },
        // Unambiguous umbrella city committee -> excluded
        {
          cpfId: '70104',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Boston Democratic City Committee',
          municipality: 'Boston',
        },
        // Contradictory CC/TC labels -> flagged for election-return resolution!
        {
          cpfId: '70105',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Attleboro Democratic Ward 1 CC',
          municipality: 'Attleboro',
        },
        {
          cpfId: '70106',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Boston Democratic Ward 10 CC',
          municipality: 'Boston',
        },
        {
          cpfId: '70107',
          accountType: 'L',
          active: true,
          candidate: false,
          committeeName: 'Haverhill Democratic Ward 6 TC',
          municipality: 'Haverhill',
        },
        // Invalid accountType / inactive / candidate -> rejected
        {
          cpfId: '70108',
          accountType: 'C',
          active: true,
          candidate: true,
          committeeName: 'Alice Rivera Committee',
          municipality: 'Somerville',
        },
        {
          cpfId: '70109',
          accountType: 'L',
          active: false,
          candidate: false,
          committeeName: 'Closed Ward 2 Committee',
          municipality: 'Somerville',
        },
      ],
      {
        allMunicipalities: [
          'Lawrence',
          'Framingham',
          'North Attleboro',
          'Attleboro',
          'Boston',
          'Haverhill',
          'Chilmark',
        ],
      },
    );

    expect(register.rejectedRecords).toBe(2);
    expect(register.excludedUmbrellaCityCommittees.map((c) => c.cpfId)).toEqual(['70104']);
    expect(register.scopes.find((s) => s.cpfId === '70101')).toMatchObject({
      municipality: 'Lawrence',
      scopeKind: 'ward',
      ward: 'A',
    });
    expect(register.scopes.find((s) => s.cpfId === '70102')).toMatchObject({
      municipality: 'Framingham',
      scopeKind: 'town',
      ward: null,
    });
    expect(register.aliasConfirmationScopes.map((s) => s.cpfId)).toEqual(['70103']);
    expect(register.contradictoryLabels.map((s) => s.cpfId)).toEqual(['70105', '70106', '70107']);
    expect(register.clerkQueueMunicipalities).toEqual(['Chilmark']);
  });

  it('reconciles OCPF LPC finance reports with explicit party queries, NEVER deduplicates on reportTypeId === 0, and preserves zero-report scopes as active watches', () => {
    const reg = parseOcpfLocalCommitteeRegister([
      {
        cpfId: '70501',
        accountType: 'L',
        active: true,
        candidate: false,
        committeeName: 'Somerville Democratic Ward 1 Committee',
        municipality: 'Somerville',
      },
      {
        cpfId: '70507',
        accountType: 'L',
        active: true,
        candidate: false,
        committeeName: 'Somerville Democratic Ward 4 Committee',
        municipality: 'Somerville',
      },
      {
        cpfId: '70599',
        accountType: 'L',
        active: true,
        candidate: false,
        committeeName: 'Somerville Republican Ward 1 Committee',
        municipality: 'Somerville',
      },
    ]);

    // Missing explicit Republican query is flagged immediately
    const missingRep = reconcileOcpfCommitteeReports({
      registerScopes: reg.scopes,
      queriedParties: ['Democratic'],
      reports: [],
    });
    expect(missingRep.missingExplicitPartyQueries).toEqual(['Republican']);

    // Two distinct reports with reportTypeId === 0 for same committee MUST BOTH survive!
    const full = reconcileOcpfCommitteeReports({
      registerScopes: reg.scopes,
      queriedParties: ['Democratic', 'Republican'],
      reports: [
        {
          reportId: 'R-1001',
          cpfId: '70501',
          year: 2025,
          reportTypeId: 0,
          description: 'Year-End Report',
          partyQuery: 'Democratic',
        },
        {
          reportId: 'R-1002',
          cpfId: '70501',
          year: 2026,
          reportTypeId: 0,
          description: 'Mid-Year Report',
          partyQuery: 'Democratic',
        },
        {
          reportId: 'R-2001',
          cpfId: '70599',
          year: 2026,
          reportTypeId: 0,
          description: 'Year-End Report',
          partyQuery: 'Republican',
        },
      ],
    });
    expect(full.missingExplicitPartyQueries).toEqual([]);
    expect(full.uniqueReports).toHaveLength(3);
    const ward1 = full.watches.find((w) => w.scope.cpfId === '70501');
    expect(ward1).toMatchObject({
      reportCount: 2,
      watchStatus: 'review_triggered',
      triggersReviewOnly: true,
      provesElection: false,
    });
    // Zero-report Ward 4 scope stays an active watch!
    expect(full.zeroReportScopes.map((w) => w.scope.cpfId)).toEqual(['70507']);
    expect(full.zeroReportScopes[0]?.watchStatus).toBe('active_watch');
  });

  it('extracts committee-only org doc link verifying matching CPF ID, parses CPF-101 Member cells strictly, holds over-capacity lists (39 > 35; 35 + 2 open > 35), and protects previous members on cover-sheet-only updates', () => {
    const validLink = extractOcpfOrgDocLink({
      cpfId: '70507',
      accountType: 'L',
      active: true,
      party: 'Democratic',
      orgDocUrl: 'https://ocpf2.blob.core.windows.net/pdf/filers/70507/70507-cpf101-1-072326.pdf',
      treasurerEmail: 'private@example.invalid',
      address: '100 Private St',
    });
    expect(validLink).toEqual({
      cpfId: '70507',
      active: true,
      accountType: 'L',
      partyScope: 'Democratic',
      orgDocUrl: 'https://ocpf2.blob.core.windows.net/pdf/filers/70507/70507-cpf101-1-072326.pdf',
    });
    // Mismatched CPF ID inside document URL is rejected!
    expect(
      extractOcpfOrgDocLink({
        cpfId: '70507',
        accountType: 'L',
        active: true,
        party: 'Democratic',
        orgDocUrl: 'https://ocpf2.blob.core.windows.net/pdf/filers/99999/99999-cpf101.pdf',
      }),
    ).toBeNull();

    // Valid Ward 4 member sheet: printed June 16, 2026 date, only same-line Member cells extracted
    const ward4 = parseOcpfMemberSheetLines({
      printedBallotLimit: 35,
      lines: [
        'Statement of Organization — Somerville Democratic Ward 4 Committee',
        'Date Filed: June 16, 2026',
        'MEMBERS',
        'Member: Alice Rivera',
        'Member: Devon Carter | 555-010-1234',
        'Ex Officio: Morgan Exofficio',
        '100 Main St, Somerville MA 02145',
        'Signature: Taylor Signed',
        'ASSOCIATE MEMBERS',
        'Member: Jordan Associate',
      ],
    });
    expect(ward4.status).toBe('accepted');
    expect(ward4.reportDate).toBe('2026-06-16');
    expect(ward4.acceptedMembers.map((m) => m.full)).toEqual(['Alice Rivera', 'Devon Carter']);
    expect(ward4.overwroteMembers).toBe(true);

    // Over-capacity Ward 6 (39 > 35) -> HELD without overwriting previous members!
    const ward6Lines = [
      'MEMBERS',
      ...Array.from({ length: 39 }, (_, i) => {
        const tag = String.fromCharCode(65 + (i % 26)) + (i >= 26 ? 'b' : 'a');
        return `Member: Member${tag} WardSix${tag}`;
      }),
      'ASSOCIATE MEMBERS',
    ];
    const ward6 = parseOcpfMemberSheetLines({
      printedBallotLimit: 35,
      previousMembers: ['Alice Rivera'],
      lines: ward6Lines,
    });
    expect(ward6.status).toBe('held_over_capacity');
    expect(ward6.heldMembers).toHaveLength(39);
    expect(ward6.acceptedMembers).toEqual([]);
    expect(ward6.retainedPreviousMembers).toEqual(['Alice Rivera']);
    expect(ward6.overwroteMembers).toBe(false);

    // Over-capacity Ward 7 (35 + 2 explicit open = 37 > 35) -> HELD!
    const ward7Lines = [
      'MEMBERS',
      ...Array.from({ length: 35 }, (_, i) => {
        const tag = String.fromCharCode(65 + (i % 26)) + (i >= 26 ? 'b' : 'a');
        return `Member: Member${tag} WardSeven${tag}`;
      }),
      'Member: Open',
      'Member: Vacant',
      'ASSOCIATE MEMBERS',
    ];
    const ward7 = parseOcpfMemberSheetLines({
      printedBallotLimit: 35,
      previousMembers: ['Devon Carter'],
      lines: ward7Lines,
    });
    expect(ward7.status).toBe('held_over_capacity');
    expect(ward7.explicitOpenCount).toBe(2);
    expect(ward7.overwroteMembers).toBe(false);

    // Cover-sheet-only update lacking MEMBERS/ASSOCIATE MEMBERS anchors protects prior members!
    const coverOnly = parseOcpfMemberSheetLines({
      printedBallotLimit: 35,
      previousMembers: ['Alice Rivera', 'Devon Carter'],
      lines: ['Statement of Organization Cover Sheet', 'June 16, 2026', 'Chair: Alice Rivera'],
    });
    expect(coverOnly.status).toBe('cover_sheet_only');
    expect(coverOnly.retainedPreviousMembers).toEqual(['Alice Rivera', 'Devon Carter']);
    expect(coverOnly.overwroteMembers).toBe(false);
  });

  it('parses Somerville HTML strictly within div.candidate_key (dropping winner-styled Group/Write-In rows), unwraps split PDF names without borrowing next candidate text, reconciles HTML shortfalls to PDF, applies March 21 recount ONLY to Dem Wards 1/2/3/6, and keeps Ward 5 45-for-35 cutoff as candidacy evidence only', async () => {
    const ward1Html = `
      <html><body>
        <h1>2024-03-05 Democratic Ward 1 Committee — Vote For 35</h1>
        <table>
          <tr class="winner">
            <td><div class="candidate_key winner"><a href="/c/1">Group 1</a></div></td>
            <td class="votes">0</td>
          </tr>
          <tr>
            <td><div class="candidate_key"><a href="/c/2">Alice Rivera</a></div></td>
            <td class="votes">120</td>
          </tr>
          <tr>
            <td><div class="candidate_key"><a href="/c/3">Write-In</a></div></td>
            <td class="votes">15</td>
          </tr>
        </table>
      </body></html>
    `;
    const parsedW1 = parseSomervilleWardContestHtml(ward1Html);
    expect(parsedW1).not.toBeNull();
    expect(parsedW1?.candidates.map((c) => c.rawLabel)).toEqual(['Alice Rivera']);
    expect(parsedW1?.droppedNonCandidateLabels).toEqual(['Group 1', 'Write-In']);
    expect(parsedW1?.aggregateWriteIns).toBe(15);

    // Zero-name contest (e.g. Libertarian Ward 2) preserved cleanly with impliesVacancy: false
    const zeroNameHtml = `
      <html><body>
        <h1>2024-03-05 Libertarian Ward 2 Committee — Vote For 10</h1>
        <table><tr><td>Write-Ins</td><td>4</td></tr></table>
      </body></html>
    `;
    const parsedZero = parseSomervilleWardContestHtml(zeroNameHtml);
    expect(parsedZero).toMatchObject({
      party: 'libertarian',
      ward: 2,
      voteFor: 10,
      isZeroNameContest: true,
      aggregateWriteIns: 4,
      impliesVacancy: false,
    });

    // Unwrap split PDF candidate lines without borrowing the next candidate's text + strip merged trailing precinct numeral!
    const unwrapped = unwrapSomervillePdfCandidateLines(
      ['Alice Rivera 3', 'Devon', 'Carter-Hayes', 'Jordan Patel'],
      ['Alice Rivera', 'Devon Carter-Hayes', 'Jordan Patel'],
    );
    expect(unwrapped.resolvedLabels).toEqual([
      'Alice Rivera',
      'Devon Carter-Hayes',
      'Jordan Patel',
    ]);
    expect(unwrapped.unresolvedLines).toEqual([]);

    // Ward 5 HTML with 45 real candidates for 35 seats (cutoff 676 vs 502)
    const ward5CandidatesHtml = Array.from({ length: 45 }, (_, i) => {
      const votes = i < 34 ? 700 + (34 - i) : i === 34 ? 676 : 502 - (i - 35);
      const first = `Cand${String.fromCharCode(65 + (i % 26))}${i >= 26 ? 'b' : 'a'}`;
      const last = `Wardfive${String.fromCharCode(65 + ((i * 3) % 26))}${i >= 26 ? 'y' : 'x'}`;
      return `<tr><td><div class="candidate_key"><a href="/c/${String(i)}">${first} ${last}</a></div></td><td class="votes">${String(votes)}</td></tr>`;
    }).join('');
    const ward5Html = `
      <html><body>
        <h1>2024-03-05 Democratic Ward 5 Committee — Vote For 35</h1>
        <table>${ward5CandidatesHtml}<tr><td>Spoiled Votes</td><td>12</td></tr></table>
      </body></html>
    `;
    const parsedW5 = parseSomervilleWardContestHtml(ward5Html);
    expect(parsedW5?.aggregateWriteIns).toBeNull(); // Ward 5 omits write-in column -> left unknown!
    expect(parsedW5?.spoiledVotes).toBe(12);

    expect(parsedW1).not.toBeNull();
    expect(parsedZero).not.toBeNull();
    expect(parsedW5).not.toBeNull();
    if (parsedW1 === null || parsedZero === null || parsedW5 === null) return;

    const reconciled = reconcileSomervilleWardTotals({
      htmlContests: [parsedW1, parsedZero, parsedW5],
      pdfRows: [
        // Ward 1 HTML lost 1,330 votes -> PDF restores Alice Rivera to 1,450!
        {
          party: 'democratic',
          ward: 1,
          candidateLabel: 'Alice Rivera',
          precinctVotes: [700, 750],
          wardSubtotal: 1450,
          printedTotal: 1450,
        },
        // Bad arithmetic row rejected!
        {
          party: 'democratic',
          ward: 1,
          candidateLabel: 'Bad Sum Candidate',
          precinctVotes: [10, 20],
          wardSubtotal: 99,
          printedTotal: 99,
        },
      ],
      recountOverrides: [
        // Dem Ward 1 IS in the March 21 recount scope (Wards 1, 2, 3, 6) + intentional ballot-limit discrepancy flagged without inventing votes!
        {
          party: 'democratic',
          ward: 1,
          candidateLabel: 'Alice Rivera',
          recountVotes: 1455,
          ballotsCast: 40,
        },
        // Dem Ward 5 is NOT in the March 21 recount scope -> ignored!
        {
          party: 'democratic',
          ward: 5,
          candidateLabel: 'CandAa WardfiveAx',
          recountVotes: 9999,
        },
      ],
    });

    expect(reconciled.rejectedPdfRows).toBe(1);
    expect(reconciled.ignoredOutOfScopeRecounts).toBe(1);

    const w1 = reconciled.contests.find((c) => c.ward === 1 && c.party === 'democratic');
    expect(w1?.recountApplied).toBe(true);
    expect(w1?.htmlShortfallVotes).toBe(1330);
    expect(w1?.ballotLimitDiscrepancy).toBe(true);
    expect(w1?.candidates[0]).toMatchObject({
      candidateLabel: 'Alice Rivera',
      finalVotes: 1455,
      voteSource: 'recount',
      evidenceKind: 'election_candidacy_result',
      assertsCurrentMembership: false,
    });

    const w5 = reconciled.contests.find((c) => c.ward === 5 && c.party === 'democratic');
    expect(w5?.recountApplied).toBe(false);
    expect(w5?.cutoffVotes).toBe(676);
    expect(w5?.firstNonQualifyingVotes).toBe(502);
    expect(w5?.candidates.filter((c) => c.qualifiedWithinBallotCutoff)).toHaveLength(35);
    expect(w5?.candidates[0]?.assertsCurrentMembership).toBe(false);
    expect(w5?.candidates[34]?.assertsCurrentMembership).toBe(false);

    // Live reader smoke check with injected HTML/PDF/recount
    const run = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: {} as Fetcher,
      now: new Date(`${DAY}T12:00:00.000Z`),
    });
    const liveRead = await readMaSomervilleWardCommittees(run, {
      contestHtmlPages: [ward1Html],
      pdfRows: [
        {
          party: 'democratic',
          ward: 1,
          candidateLabel: 'Alice Rivera',
          precinctVotes: [700, 750],
          wardSubtotal: 1450,
          printedTotal: 1450,
        },
      ],
      recountOverrides: [
        { party: 'democratic', ward: 1, candidateLabel: 'Alice Rivera', recountVotes: 1455 },
      ],
    });
    expect(liveRead.kind).toBe('ok');
    if (liveRead.kind !== 'ok') return;
    expect(liveRead.rows).toHaveLength(1);
    const firstRow = liveRead.rows[0];
    expect(firstRow?.holder?.full).toBe('Alice Rivera');
    expect(firstRow ? rowCarriesContact(firstRow) : true).toBe(false);
  });
});
