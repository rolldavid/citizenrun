import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  IL_COUNTY_BOOK_PDF_URL,
  parseIlCountyBookPartyRows,
  readIlCountyBookPartyLookup,
} from './il-county-party-lookup.ts';
import { OfficialPartyRowSchema, joinOfficialPartyTable } from './party-table.ts';
import type { PdfItem } from './va.ts';

const CHECKED_AT = '2026-12-24T12:00:00.000Z';

function linesToPage(lines: readonly string[]): PdfItem[] {
  return lines.map((str, idx) => ({
    str,
    x: 40,
    y: 740 - idx * 16,
    width: str.length * 5,
  }));
}

describe('Illinois county officers book party-only lookup extractor', () => {
  it('emits OfficialPartyRow facts ONLY (never seating holders) and embeds the party letter in every quote', () => {
    const pages = [
      linesToPage([
        'Illinois State Board of Elections',
        'County Officers - December 15, 2025',
        'Peoria County',
        'County Clerk: Rachel Parker (D)',
        'County Treasurer: Thomas Grant (R)',
        'Sheriff: Chris Watkins (D)',
        'Circuit Clerk: Samuel Reed (R)',
        'Coroner: Jamie NoParty',
        'Sangamon County',
        'County Clerk and Recorder: Don Gray (R)',
        'County Treasurer: Vacant (R)',
      ]),
    ];

    const parsed = parseIlCountyBookPartyRows(pages, { checkedAt: CHECKED_AT });
    expect(parsed.asOf).toBe('2025-12-15');
    expect(parsed.partyRows).toHaveLength(5);
    expect(parsed.turnoverOfficeCount).toBe(4);
    expect(parsed.skippedWithoutParty).toBe(1);

    // Every emitted row validates strictly as OfficialPartyRow (party-lookup ONLY) and carries (D)/(R) in quote.
    for (const row of parsed.partyRows) {
      expect(OfficialPartyRowSchema.safeParse(row).success).toBe(true);
      expect(row.quote).toContain(`(${row.partyPrinted})`);
      expect(row.statementKind).toBe('official_directory');
      expect(row.electionDate).toBeNull();
    }

    // Turnover-only filter isolates clerks, treasurers, and sheriffs.
    const turnoverOnly = parseIlCountyBookPartyRows(pages, {
      checkedAt: CHECKED_AT,
      turnoverOfficesOnly: true,
    });
    expect(turnoverOnly.partyRows).toHaveLength(4);
    expect(turnoverOnly.partyRows.some((r) => r.office === 'Circuit Clerk')).toBe(false);

    // Joins cleanly to a re-elected incumbent when name, office, and county agree, and never seats anyone new.
    const join = joinOfficialPartyTable(
      [
        {
          personKey: 'roster:il-peoria-sheriff:chris-watkins',
          officeKey: 'il-peoria-sheriff',
          state: 'IL',
          county: 'Peoria County',
          place: null,
          office: 'Sheriff',
          seat: null,
          fullName: 'Chris Watkins',
          firstName: 'Chris',
          lastName: 'Watkins',
          currentParty: null,
          officePartisan: true,
        },
        {
          // Newly elected clerk with a different name does NOT inherit the predecessor's party!
          personKey: 'roster:il-peoria-clerk:new-winner',
          officeKey: 'il-peoria-clerk',
          state: 'IL',
          county: 'Peoria County',
          place: null,
          office: 'County Clerk',
          seat: null,
          fullName: 'Jordan Newcomer',
          firstName: 'Jordan',
          lastName: 'Newcomer',
          currentParty: null,
          officePartisan: true,
        },
      ],
      parsed.partyRows,
    );
    expect(join.fills).toHaveLength(1);
    expect(join.fills[0]?.personKey).toBe('roster:il-peoria-sheriff:chris-watkins');
    expect(join.fills[0]?.partyKey).toBe('democratic');
    expect(join.fills[0]?.proof.quote).toContain('(D)');
  });

  it('refuses and strips street addresses, phone numbers, and emails from the PDF book', () => {
    const pages = [
      linesToPage([
        'County Officers - December 15, 2025',
        'Adams County',
        'County Clerk: Ryan Niekamp (R)',
        '507 Vermont Street',
        'Quincy, IL 62301',
        'clerk@adamscounty.example (217) 555-0188',
        'Sheriff: sheriff@example.com (R)',
        'County Treasurer: Bryden Cory (R)',
      ]),
    ];

    const parsed = parseIlCountyBookPartyRows(pages, { checkedAt: CHECKED_AT });
    expect(parsed.skippedContact).toBeGreaterThanOrEqual(4);
    expect(parsed.partyRows).toHaveLength(2);
    const serialized = JSON.stringify(parsed.partyRows);
    expect(serialized).not.toMatch(
      /507 Vermont|62301|555-0188|example\.com|adamscounty\.example/iu,
    );
  });

  it('preserves last-good party rows when PDF streaming fails', async () => {
    const prior = parseIlCountyBookPartyRows(
      [
        linesToPage([
          'County Officers - December 15, 2025',
          'Adams County',
          'Sheriff: Tony Grootens (R)',
        ]),
      ],
      { checkedAt: CHECKED_AT },
    );

    const failingCtx = {
      now: new Date(CHECKED_AT),
      today: '2026-12-24',
      fetcher: {
        stream: () => Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' }),
      },
    } as unknown as RunContext;

    const preserved = await readIlCountyBookPartyLookup(failingCtx, {
      previousRows: prior.partyRows,
      previousAsOf: prior.asOf,
      previousHash: prior.contentHash,
    });
    expect(preserved.kind).toBe('preserved_last_good');
    expect(preserved.preservedLastGood).toBe(true);
    expect(preserved.partyRows).toEqual(prior.partyRows);
    expect(preserved.asOf).toBe('2025-12-15');

    // Without prior rows, returns failed cleanly (never throws).
    const failed = await readIlCountyBookPartyLookup(failingCtx, { url: IL_COUNTY_BOOK_PDF_URL });
    expect(failed.kind).toBe('failed');
    expect(failed.partyRows).toEqual([]);
  });
});
