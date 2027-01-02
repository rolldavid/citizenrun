import { describe, expect, it } from 'vitest';
import {
  BERGEN_2026_DROP_DATE,
  BERGEN_2026_PRIMARY_DATE,
  BERGEN_2028_PRIMARY_DATE,
  NJ_BERGEN_BALLOT_SOURCES,
  NJ_BERGEN_BALLOT_TOWNS,
  NJ_SAMPLE_BALLOT_COUNTIES,
  SOURCE_IDS,
  bergenBallotPdfUrl,
  njBergenBallotsPeriod,
  njSampleBallotPrePrimaryWindow,
  parseNjBergenBallotTowns,
  parseNjSampleBallotDistrictPage,
} from './nj-bergen-ballots.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-29';

function item(x: number, y: number, str: string, width?: number): PdfItem {
  return { x, y, str, width: width ?? str.length * 5 };
}

function makeBallotPage(opts: {
  readonly party: 'DEMOCRATIC' | 'REPUBLICAN';
  readonly heading: string;
  readonly headingY?: number;
  readonly headerY?: number;
  readonly voteFor?: string;
  readonly lines: readonly string[];
  readonly adjacentLines?: readonly string[];
}): PdfItem[] {
  const headingY = opts.headingY ?? 760;
  const headerY = opts.headerY ?? 660;
  const out: PdfItem[] = [
    item(40, headingY, `OFFICIAL ${opts.party} PRIMARY SAMPLE BALLOT`, 240),
    item(40, headingY - 18, opts.heading, 180),
    // Adjacent left column that must NEVER leak into County Committee.
    item(60, headerY, 'FOR MEMBER OF THE HOUSE OF REPRESENTATIVES', 180),
    item(60, headerY - 16, 'VOTE FOR ONE', 80),
    item(60, headerY - 36, 'Avery Congressional', 100),
    // Target County Committee column centered around x = 420.
    item(360, headerY, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
    item(385, headerY - 16, opts.voteFor ?? 'VOTE FOR TWO', 80),
  ];
  let y = headerY - 40;
  for (const line of opts.lines) {
    out.push(item(375, y, line, Math.max(80, line.length * 4)));
    y -= 18;
  }
  if (opts.adjacentLines !== undefined) {
    let ay = headerY - 56;
    for (const line of opts.adjacentLines) {
      out.push(item(60, ay, line, 110));
      ay -= 18;
    }
  }
  return out;
}

describe('nj-bergen-ballots', () => {
  it('declares both Bergen sources, 72 town stems, county table, and 60-day post-2028-primary expiry', () => {
    expect(NJ_BERGEN_BALLOT_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(NJ_BERGEN_BALLOT_TOWNS).toHaveLength(72);
    expect(NJ_BERGEN_BALLOT_TOWNS).toContain('Dumont');
    expect(NJ_BERGEN_BALLOT_TOWNS).toContain('Haworth');
    expect(NJ_BERGEN_BALLOT_TOWNS).toContain('Englewood-W1');
    expect(NJ_BERGEN_BALLOT_TOWNS).toContain('Englewood-W4');
    expect(NJ_BERGEN_BALLOT_TOWNS).not.toContain('Maywood');
    expect(bergenBallotPdfUrl('Dumont', 2026)).toBe(
      'https://www.bergencountyclerk.gov/_Content/pdf/voting/sample-ballots/2026-primary/P26-Dumont.pdf',
    );
    expect(bergenBallotPdfUrl('Dumont', 2028)).toBe(
      'https://www.bergencountyclerk.gov/_Content/pdf/voting/sample-ballots/2028-primary/P28-Dumont.pdf',
    );

    // Term runs from June 2, 2026 primary to June 6, 2028 primary; names drop 60 days later on 2028-08-05.
    expect(BERGEN_2026_PRIMARY_DATE).toBe('2026-06-02');
    expect(BERGEN_2028_PRIMARY_DATE).toBe('2028-06-06');
    expect(BERGEN_2026_DROP_DATE).toBe('2028-08-05');
    expect(njBergenBallotsPeriod('2026-06-01')).toBe(false);
    expect(njBergenBallotsPeriod('2026-06-02')).toBe(true);
    expect(njBergenBallotsPeriod('2028-08-04')).toBe(true);
    expect(njBergenBallotsPeriod('2028-08-05')).toBe(false);

    // Pre-primary monitoring window for May 2027 odd-year ballots and May 2028 Bergen ballots.
    expect(njSampleBallotPrePrimaryWindow('2027-04-19')).toBe(false);
    expect(njSampleBallotPrePrimaryWindow('2027-04-20')).toBe(true);
    expect(njSampleBallotPrePrimaryWindow('2027-06-10')).toBe(true);
    expect(njSampleBallotPrePrimaryWindow('2027-06-11')).toBe(false);

    // Shared multi-county configuration includes Bergen (active) and Middlesex/Camden/Union/Passaic/Warren/Mercer.
    const counties = NJ_SAMPLE_BALLOT_COUNTIES.map((c) => c.county);
    expect(counties).toEqual(
      expect.arrayContaining([
        'Bergen County',
        'Middlesex County',
        'Camden County',
        'Union County',
        'Passaic County',
        'Warren County',
        'Mercer County',
      ]),
    );
  });

  it('seats unopposed districts, preserves relatives sharing a surname, holds contested districts, counts NO PETITION FILED, handles lower Haworth headers, and strips contact text', () => {
    // District 1: two unopposed relatives sharing a surname + injected street/phone/email text that MUST be stripped.
    const dumontD1 = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'DUMONT - DISTRICT 1',
      lines: [
        'REGULAR DEMOCRATIC ORGANIZATION',
        'Jordan Vance',
        '123 Main St',
        'Morgan Vance',
        '555-0142',
        'private@example.invalid',
      ],
    });
    // District 2: one unopposed candidate + one NO PETITION FILED.
    const dumontD2 = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'DUMONT - DISTRICT 2',
      lines: ['Casey Alvarez', 'NO PETITION FILED'],
    });
    // District 3: three candidates for VOTE FOR TWO (contested -> ENTIRE district held!).
    const dumontD3Contested = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'DUMONT - DISTRICT 3',
      lines: ['Riley Patel', 'Skyler Brooks', 'Devon Carter'],
    });
    // District 4: NO PETITION FILED for both seats (counted, not marked vacant, 0 rows).
    const dumontD4Empty = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'DUMONT - DISTRICT 4',
      lines: ['NO PETITION FILED'],
    });
    // Republican page on same PDF must be ignored when parsing Democratic party.
    const dumontRepD1 = makeBallotPage({
      party: 'REPUBLICAN',
      heading: 'DUMONT - DISTRICT 1',
      lines: ['Taylor Reed', 'Quinn Parker'],
    });

    // Haworth page sitting much lower vertically (widened header search must still find party & district).
    const haworthLow = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'HAWORTH ELECTION DISTRICT 1',
      headingY: 420,
      headerY: 360,
      lines: ['Harper Lane', 'Rowan Shaw'],
    });

    // Englewood Ward 3 District 2 (ward + district stem).
    const englewoodW3 = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'ENGLEWOOD WARD 3 DISTRICT 2',
      lines: ['Dakota Flynn', 'NO PETITION FILED'],
    });

    const parsed = parseNjBergenBallotTowns(
      [
        {
          townStem: 'Dumont',
          url: bergenBallotPdfUrl('Dumont', 2026),
          pages: [dumontD1, dumontD2, dumontD3Contested, dumontD4Empty, dumontRepD1],
        },
        {
          townStem: 'Haworth',
          url: bergenBallotPdfUrl('Haworth', 2026),
          pages: [haworthLow],
        },
        {
          townStem: 'Englewood-W3',
          url: bergenBallotPdfUrl('Englewood-W3', 2026),
          pages: [englewoodW3],
        },
      ],
      'democratic',
      DAY,
    );

    expect(parsed.read.kind).toBe('ok');
    if (parsed.read.kind !== 'ok') return;

    // 6 Democratic districts parsed (4 Dumont + 1 Haworth + 1 Englewood W3), 12 total seats:
    // 6 sole candidates + 4 no-petition seats + 2 contested seats = 12.
    expect(parsed.stats).toEqual({
      districts: 6,
      soleCandidates: 6,
      noPetitionSeats: 4,
      contestedDistricts: 1,
      contestedSeats: 2,
      missingHeaderPages: 0,
      seatAccountingOk: true,
    });

    expect(parsed.read.rows.map((r) => [r.seat, r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['Dumont District 1', 'Jordan Vance', '2026-06-02', '2028-06-06'],
      ['Dumont District 1', 'Morgan Vance', '2026-06-02', '2028-06-06'],
      ['Dumont District 2', 'Casey Alvarez', '2026-06-02', '2028-06-06'],
      ['Haworth District 1', 'Harper Lane', '2026-06-02', '2028-06-06'],
      ['Haworth District 1', 'Rowan Shaw', '2026-06-02', '2028-06-06'],
      ['Englewood Ward 3 District 2', 'Dakota Flynn', '2026-06-02', '2028-06-06'],
    ]);

    // Contested district candidates, adjacent office candidates, and private contact details never appear.
    for (const row of parsed.read.rows) {
      expect(row.holder?.full).not.toMatch(/Patel|Brooks|Carter|Congressional|Reed|Parker/u);
      expect(row.quote).not.toMatch(/123 Main St|555-0142|example\.invalid/iu);
    }

    // Republican pass on the same town pages emits only the Republican district.
    const repParsed = parseNjBergenBallotTowns(
      [
        {
          townStem: 'Dumont',
          url: bergenBallotPdfUrl('Dumont', 2026),
          pages: [dumontD1, dumontRepD1],
        },
      ],
      'republican',
      DAY,
    );
    expect(repParsed.read.kind).toBe('ok');
    if (repParsed.read.kind !== 'ok') return;
    expect(repParsed.read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Dumont District 1', 'Taylor Reed'],
      ['Dumont District 1', 'Quinn Parker'],
    ]);
  });

  it('returns null for pages without a County Committee column and flags missing headers', () => {
    expect(parseNjSampleBallotDistrictPage([item(40, 700, 'INSTRUCTIONS TO VOTERS')])).toBeNull();
    const missingHeader = parseNjSampleBallotDistrictPage([
      item(360, 660, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
      item(385, 644, 'VOTE FOR TWO', 80),
      item(375, 620, 'Jordan Vance', 80),
    ]);
    expect(missingHeader?.party).toBeNull();
    expect(missingHeader?.seat).toBeNull();
  });

  it('rejects reads after the 60-day post-2028-primary expiry date', () => {
    const page = makeBallotPage({
      party: 'DEMOCRATIC',
      heading: 'DUMONT - DISTRICT 1',
      lines: ['Jordan Vance', 'Morgan Vance'],
    });
    const expired = parseNjBergenBallotTowns(
      [{ townStem: 'Dumont', url: bergenBallotPdfUrl('Dumont', 2026), pages: [page] }],
      'democratic',
      '2028-08-05',
    );
    expect(expired.read.kind).toBe('format');
  });

  it('splits dual-party side-by-side and stacked ballot pages into separate Democratic and Republican panels', () => {
    // Side-by-side dual-party page (Democratic on left x < 300, Republican on right x > 320).
    const sideBySide = [
      item(240, 740, 'FAIR LAWN - DISTRICT 3', 180),
      item(40, 710, 'DEMOCRATIC', 110),
      item(40, 660, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
      item(60, 644, 'VOTE FOR TWO', 80),
      item(50, 620, 'Avery Cedar', 80),
      item(50, 604, 'Blake Pine', 80),
      item(360, 710, 'REPUBLICAN', 110),
      item(360, 660, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
      item(380, 644, 'VOTE FOR TWO', 80),
      item(370, 620, 'Casey Maple', 80),
      item(370, 604, 'Dana Birch', 80),
    ];

    // Stacked dual-party page (Democratic upper half y > 400, Republican lower half y < 380).
    const stacked = [
      item(180, 760, 'FAIR LAWN - DISTRICT 4', 180),
      item(40, 720, 'DEMOCRATIC', 110),
      item(360, 690, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
      item(380, 674, 'VOTE FOR TWO', 80),
      item(370, 650, 'Emery Oak', 80),
      item(370, 634, 'Finley Elm', 80),
      item(40, 340, 'REPUBLICAN', 110),
      item(360, 310, 'FOR MEMBERS OF THE COUNTY COMMITTEE', 160),
      item(380, 294, 'VOTE FOR TWO', 80),
      item(370, 270, 'Harper Spruce', 80),
      item(370, 254, 'Indigo Ash', 80),
    ];

    const dem = parseNjBergenBallotTowns(
      [
        {
          townStem: 'Fair Lawn',
          url: bergenBallotPdfUrl('Fair Lawn', 2026),
          pages: [sideBySide, stacked],
        },
      ],
      'democratic',
      DAY,
    );
    expect(dem.read.kind).toBe('ok');
    if (dem.read.kind !== 'ok') return;
    expect(dem.read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Fair Lawn District 3', 'Avery Cedar'],
      ['Fair Lawn District 3', 'Blake Pine'],
      ['Fair Lawn District 4', 'Emery Oak'],
      ['Fair Lawn District 4', 'Finley Elm'],
    ]);

    const rep = parseNjBergenBallotTowns(
      [
        {
          townStem: 'Fair Lawn',
          url: bergenBallotPdfUrl('Fair Lawn', 2026),
          pages: [sideBySide, stacked],
        },
      ],
      'republican',
      DAY,
    );
    expect(rep.read.kind).toBe('ok');
    if (rep.read.kind !== 'ok') return;
    expect(rep.read.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Fair Lawn District 3', 'Casey Maple'],
      ['Fair Lawn District 3', 'Dana Birch'],
      ['Fair Lawn District 4', 'Harper Spruce'],
      ['Fair Lawn District 4', 'Indigo Ash'],
    ]);
  });
});
