import { describe, expect, it } from 'vitest';
import {
  parseNorthumberlandWriteInWinnersLines,
  parsePaCountyAcceptanceRows,
  reconcilePaSummaryAndWriteInWinner,
  toPaAcceptedDirectoryRows,
} from './pa-election-board-acceptance.ts';

describe('Pennsylvania county election board accepted-only guard', () => {
  it('seats ballot winners and accepted write-ins ONLY, leaving declined seats open with zero home addresses', () => {
    const parsed = parsePaCountyAcceptanceRows('Dauphin', [
      {
        precinct: 'Susquehanna Township 7th Ward',
        roleText: 'Majority Inspector',
        winnerName: 'Arthur Bennett 123 Main St, Harrisburg, PA 17110',
        statusText: 'winner, no mark (on the ballot)',
        isWriteIn: false,
      },
      {
        precinct: 'Susquehanna Township 7th Ward',
        roleText: 'Minority Inspector',
        winnerName: 'Beatrice Clark 123 Main St',
        statusText: 'accepted (write-in)',
        isWriteIn: true,
      },
      {
        precinct: 'Susquehanna Township 6th Ward',
        roleText: 'Majority Inspector',
        winnerName: 'Charles Davis 123 Main St',
        statusText: 'declined',
        isWriteIn: true,
      },
      {
        precinct: 'Swatara Township 4th Precinct',
        roleText: 'Auditor',
        winnerName: 'Diana Evans',
        statusText: 'declined',
        isWriteIn: true,
      },
      {
        precinct: 'Swatara Township 5th Precinct',
        roleText: 'Tax Collector',
        winnerName: 'Edward Foster',
        statusText: 'declined',
        isWriteIn: true,
      },
      {
        precinct: 'Middletown Borough 1st Ward',
        roleText: 'Council Member',
        winnerName: 'Fiona Grant',
        statusText: 'declined',
        isWriteIn: true,
      },
      {
        precinct: 'Swatara Township 5th Precinct',
        roleText: 'Minority Inspector',
        winnerName: null,
        statusText: 'no winner',
        isWriteIn: true,
      },
    ]);

    expect(parsed.seatedBallotWinners).toBe(1);
    expect(parsed.seatedAcceptedWriteIns).toBe(1);
    expect(parsed.excludedDeclinedWriteIns).toBe(4);
    expect(parsed.noWinnerCount).toBe(1);

    // Declined seats MUST have holder: null, vacant: true, publishedAsHolder: false
    const declined = parsed.rows.filter((r) => r.acceptance === 'declined');
    expect(declined).toHaveLength(4);
    for (const row of declined) {
      expect(row.holder).toBeNull();
      expect(row.vacant).toBe(true);
      expect(row.publishedAsHolder).toBe(false);
    }

    // Emitted directory rows contain ONLY the 2 seated people and ZERO addresses or declined names
    const dirRows = toPaAcceptedDirectoryRows(parsed, {
      sourceUrl: 'https://www.dauphincounty.gov/elections/official-winners-2025.pdf',
      readOn: '2026-12-29',
    });
    expect(dirRows).toHaveLength(2);
    expect(dirRows.map((r) => r.holder?.full)).toEqual(['Arthur Bennett', 'Beatrice Clark']);
    const serialized = JSON.stringify(dirRows);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('Harrisburg');
    expect(serialized).not.toContain('Charles Davis');
    expect(serialized).not.toContain('Diana Evans');
    expect(serialized).not.toContain('Edward Foster');
    expect(serialized).not.toContain('Fiona Grant');
  });

  it('holds write-in winners when acceptance status is omitted (Bucks County pattern)', () => {
    const parsed = parsePaCountyAcceptanceRows('Bucks', [
      {
        precinct: 'Doylestown Township 1st Precinct',
        roleText: 'Judge of Election',
        winnerName: 'George Harris',
        statusText: '',
        isWriteIn: true,
      },
    ]);

    expect(parsed.heldUnknownAcceptance).toBe(1);
    expect(parsed.rows[0]?.acceptance).toBe('unknown');
    expect(parsed.rows[0]?.publishedAsHolder).toBe(false);

    const dirRows = toPaAcceptedDirectoryRows(parsed, {
      sourceUrl: 'https://www.buckscounty.gov/elections/write-ins-2025.pdf',
      readOn: '2026-12-29',
    });
    expect(dirRows).toEqual([]);
  });

  it('reads both Inspector and misprint Insepctor in Northumberland and holds conflicting seats (Little Mahanoy)', () => {
    const rows = parseNorthumberlandWriteInWinnersLines([
      'Insepctor of Election - Coal Township Ward 1',
      'Hannah Miller 14',
      'Inspector of Election - Shamokin Township',
      'Isaac Nelson 9',
      'Inspectors of Election - Point Township',
      'Julia Owens 11',
      'Judge of Election - Little Mahanoy Township',
      'Kevin Brooks 6',
      // Single write-in vote (< 2) must be withheld
      'Inspector of Election - Zerbe Township',
      'Laura Price 1',
    ]);

    expect(rows).toHaveLength(4);
    expect(rows.map((r) => [r.precinct, r.role, r.holder.full, r.votes])).toEqual([
      ['Coal Township Ward 1', 'Inspector of Election', 'Hannah Miller', 14],
      ['Shamokin Township', 'Inspector of Election', 'Isaac Nelson', 9],
      ['Point Township', 'Inspector of Election', 'Julia Owens', 11],
      ['Little Mahanoy Township', 'Judge of Election', 'Kevin Brooks', 6],
    ]);

    // Summary and write-in sheet disagree on Little Mahanoy Judge -> hold seat!
    const conflict = reconcilePaSummaryAndWriteInWinner(
      'Little Mahanoy Township',
      'Judge of Election',
      'Martin Reed',
      'Kevin Brooks',
    );
    expect(conflict.conflict).toBe(true);
    expect(conflict.holder).toBeNull();
    expect(conflict.publishedAsHolder).toBe(false);

    // Matching summary and write-in sheet -> clean confirmation
    const agreed = reconcilePaSummaryAndWriteInWinner(
      'Shamokin Township',
      'Inspector of Election',
      'Isaac Nelson',
      'Isaac Nelson',
    );
    expect(agreed.conflict).toBe(false);
    expect(agreed.holder?.full).toBe('Isaac Nelson');
    expect(agreed.publishedAsHolder).toBe(true);
  });
});
