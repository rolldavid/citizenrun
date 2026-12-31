import { describe, expect, it } from 'vitest';
import {
  NE_KNOX_TOWNSHIPS_URL,
  NE_TOWNSHIP_TERM_START_2027,
  evaluateNeInactiveTownshipEvidence,
  evaluateNeTownshipContest,
  isNeTownshipEditionNewerOrEqual,
  parseNeKnoxTownshipPdfPages,
  routeNeTownshipVacancyAuthority,
} from './ne-townships.ts';
import type { PdfItem } from './va.ts';

function pdfItem(str: string, x: number, y: number): PdfItem {
  return { str, x, y, width: str.length * 5 };
}

function buildSyntheticKnoxPages(): readonly (readonly PdfItem[])[] {
  const header = (y: number): PdfItem[] => [
    pdfItem('Township', 26, y),
    pdfItem('Chairman', 106, y),
    pdfItem('Clerk', 243, y),
    pdfItem('Treasurer', 383, y),
  ];

  // Build 30 townships across 3 pages (10 per page), including wrapped "North" + "Frankfort" on p2,
  // wrapped "Walnut" + "Grove" on p3, an inline Clerk appointment date at x=318 on Addison, and
  // synthetic street/phone contact lines that must be stripped.
  const names = [
    'Addison',
    'Bohemia',
    'Central',
    'Cleveland',
    'Columbia',
    'Creighton',
    'Dolphin',
    'Dowling',
    'Eastern',
    'Frankfort',
    'Harrison',
    'Herrick',
    'Hill',
    'Jefferson',
    'Lincoln',
    'Logan',
    'Miller',
    'Morton',
    'Niobrara',
    'North Frankfort',
    'Peoria',
    'Raymond',
    'Santee',
    'Spade',
    'Sparta',
    'Union',
    'Valley',
    'Verdigre',
    'Walnut Grove',
    'Washington',
  ];

  const alphaTags = [
    'Aa',
    'Ab',
    'Ac',
    'Ad',
    'Ae',
    'Af',
    'Ag',
    'Ah',
    'Ai',
    'Aj',
    'Ba',
    'Bb',
    'Bc',
    'Bd',
    'Be',
    'Bf',
    'Bg',
    'Bh',
    'Bi',
    'Bj',
    'Ca',
    'Cb',
    'Cc',
    'Cd',
    'Ce',
    'Cf',
    'Cg',
    'Ch',
    'Ci',
    'Cj',
  ];

  const pages: PdfItem[][] = [[], [], []];
  for (let p = 0; p < 3; p += 1) {
    const items = pages[p] ?? [];
    items.push(...header(740));
    let y = 710;
    for (let i = 0; i < 10; i += 1) {
      const idx = p * 10 + i;
      const twp = names[idx] ?? `Twp${String(idx)}`;
      const tag = alphaTags[idx] ?? 'Zz';
      const wrapped = twp === 'North Frankfort' || twp === 'Walnut Grove';
      if (wrapped) {
        const [part1, part2] = twp.split(' ');
        items.push(pdfItem(part1 ?? '', 26, y));
        items.push(pdfItem(`Alex Chair${tag}`, 106, y));
        items.push(pdfItem(`Jordan Clerk${tag}`, 243, y));
        items.push(pdfItem(`Casey Treas${tag}`, 383, y));
        items.push(pdfItem(part2 ?? '', 26, y - 12));
      } else {
        items.push(pdfItem(twp, 26, y));
        items.push(pdfItem(`Alex Chair${tag}`, 106, y));
        items.push(pdfItem(`Jordan Clerk${tag}`, 243, y));
        if (twp === 'Addison') {
          items.push(pdfItem('Appt 4/10/2026', 318, y - 10));
        }
        items.push(pdfItem(`Casey Treas${tag}`, 383, y));
      }
      // Synthetic contact lines that must never survive parsing.
      items.push(pdfItem('123 Fixture Rd, Center NE 68724', 106, y - 22));
      items.push(pdfItem('402-555-0100', 243, y - 22));
      y -= 55;
    }
  }
  return pages;
}

describe('Nebraska Knox township reader and post-election reconciliation', () => {
  it('recovers all 30 townships and 90 assignments with wrapped headings, inline appointment dates, and zero contacts', () => {
    const parsed = parseNeKnoxTownshipPdfPages(buildSyntheticKnoxPages(), {
      county: 'Knox',
      sourceUrl: NE_KNOX_TOWNSHIPS_URL,
      readOn: '2026-12-30',
      editionDate: '2026-07-09',
    });

    expect(parsed.townships).toHaveLength(30);
    expect(parsed.townships).toContain('North Frankfort');
    expect(parsed.townships).toContain('Walnut Grove');
    expect(parsed.assignments).toHaveLength(90);
    expect(parsed.rows).toHaveLength(90);

    // Addison Clerk carries the 2026-04-10 appointment without creating a 4th seat.
    const addisonRows = parsed.rows.filter((r) => r.unit.name === 'Addison Township');
    expect(addisonRows).toHaveLength(3);
    const addisonClerk = addisonRows.find((r) => r.role === 'Clerk');
    expect(addisonClerk?.selection).toBe('appointed');
    expect(addisonClerk?.termStart).toBe('2026-04-10');
    expect(addisonRows.every((r) => r.bodySize === 3)).toBe(true);

    // Edition guard prevents falling back to March 2026 after July 9, 2026.
    expect(isNeTownshipEditionNewerOrEqual('2026-03-15', '2026-07-09')).toBe(false);
    expect(isNeTownshipEditionNewerOrEqual('2026-07-09', '2026-07-09')).toBe(true);
    expect(NE_TOWNSHIP_TERM_START_2027).toBe('2027-01-07');
  });

  it('reconciles 3-seat contests separating clear-of-cutoff, below-cutoff, Union 3-way ties, and write-in uncertainty', () => {
    // Union Township: 1 clear leader + 3-way tie for the final 2 seats -> 2 unresolved seats.
    const union = evaluateNeTownshipContest({
      township: 'Union',
      rows: [
        { township: 'Union', candidateName: 'Alex Leader', votes: 145 },
        { township: 'Union', candidateName: 'Jordan TieA', votes: 88 },
        { township: 'Union', candidateName: 'Morgan TieB', votes: 88 },
        { township: 'Union', candidateName: 'Casey TieC', votes: 88 },
        { township: 'Union', candidateName: 'Taylor Trailing', votes: 21 },
      ],
      unassignedWriteIns: 4,
    });
    expect(union.clearOfCutoff).toEqual(['Alex Leader']);
    expect(union.tiedAtCutoff).toEqual(['Casey TieC', 'Jordan TieA', 'Morgan TieB']);
    expect(union.belowCutoff).toEqual(['Taylor Trailing']);
    expect(union.unresolvedSeats).toBe(2);

    // Clean 3-seat race with named write-in clear of cutoff.
    const frankfort = evaluateNeTownshipContest({
      township: 'Frankfort',
      rows: [
        { township: 'Frankfort', candidateName: 'Alex One', votes: 120 },
        { township: 'Frankfort', candidateName: 'Jordan Two', votes: 110 },
        { township: 'Frankfort', candidateName: 'Casey WriteIn', votes: 42, isWriteIn: true },
        { township: 'Frankfort', candidateName: 'Morgan Fourth', votes: 15 },
      ],
      unassignedWriteIns: 6,
    });
    expect(frankfort.clearOfCutoff).toEqual(['Alex One', 'Jordan Two', 'Casey WriteIn']);
    expect(frankfort.belowCutoff).toEqual(['Morgan Fourth']);
    expect(frankfort.unresolvedSeats).toBe(0);
  });

  it('enforces inactive unit review-only hold and §32-567(5) multi-vacancy County Board routing', () => {
    // Orleans Township (Harlan County, census:169872): marked inactive in Census but has 2026
    // budget minutes and a general canvass contest -> review reactivation only, NEVER auto-reactivate.
    expect(
      evaluateNeInactiveTownshipEvidence({
        censusUnitKey: 'census:169872',
        activeInCensus: false,
        hasPositiveTaxOrBudgetMinutes: true,
        hasLaterBallotContest: true,
      }),
    ).toEqual({ status: 'review_reactivation_only', autoReactivate: false });

    // Thurston County Blackbird (3 resignations) routes to County Board under §32-567(5);
    // never implies township dissolution.
    expect(routeNeTownshipVacancyAuthority(3)).toEqual({
      appointingAuthority: 'county_board',
      statute: 'Neb. Rev. Stat. 32-567(5)',
      impliesTownshipDissolution: false,
    });
    expect(routeNeTownshipVacancyAuthority(1)).toEqual({
      appointingAuthority: 'township_board',
      statute: 'Neb. Rev. Stat. 32-567(5)',
      impliesTownshipDissolution: false,
    });
  });
});
