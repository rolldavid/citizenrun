import { nameKey } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import {
  IL_LRSEIS_COUNTIES,
  IL_LRSEIS_EXCLUDED_COUNTIES,
  IL_LRSEIS_NORTH_SOURCE,
  IL_LRSEIS_SOUTH_SOURCE,
  IL_LRSEIS_VOWEL_QUERIES,
  fetchIlLrseisCountyFilers,
  ilLrseisSearchUrl,
  mapIlLrseisTitleToOffice,
  parseIlLrseisCsv,
  seatIlLrseisFilers,
  splitIlLrseisBodyAndTitle,
  toIlLrseisDirectoryRows,
} from './il-lrseis-filers.ts';
import type { IlLrseisBrowserDriver } from './il-lrseis-filers.ts';

describe('Illinois LRSEIS Statement of Economic Interests filer reader', () => {
  it('covers all 14 verified counties with <= 10 hosts per source entry and excludes Shelby and Alexander', () => {
    expect(IL_LRSEIS_COUNTIES).toHaveLength(14);
    expect(IL_LRSEIS_NORTH_SOURCE.hosts.length).toBeLessThanOrEqual(10);
    expect(IL_LRSEIS_SOUTH_SOURCE.hosts.length).toBeLessThanOrEqual(10);
    expect(IL_LRSEIS_NORTH_SOURCE.hosts.length + IL_LRSEIS_SOUTH_SOURCE.hosts.length).toBe(14);

    const slugs = new Set(IL_LRSEIS_COUNTIES.map((c) => c.slug));
    for (const excluded of IL_LRSEIS_EXCLUDED_COUNTIES) {
      expect(slugs.has(excluded)).toBe(false);
    }
    expect(ilLrseisSearchUrl('mclean')).toBe('https://mcleancounty.lrseis.com/search');
  });

  it('splits combined body/title values and maps ONLY elected local titles', () => {
    expect(splitIlLrseisBodyAndTitle('Bloomington Township - Highway Commissioner', '')).toEqual({
      body: 'Bloomington Township',
      title: 'Highway Commissioner',
    });

    expect(mapIlLrseisTitleToOffice('Bloomington Township', 'Supervisor')).toEqual({
      ok: true,
      officeTypeId: 'township-officer',
      canonicalTitle: 'Township Supervisor',
      unitKind: 'township',
    });
    expect(mapIlLrseisTitleToOffice('Bloomington Township', 'Trustee')).toEqual({
      ok: true,
      officeTypeId: 'township-board',
      canonicalTitle: 'Township Trustee',
      unitKind: 'township',
    });
    expect(mapIlLrseisTitleToOffice('City of Tuscola', 'Mayor')).toEqual({
      ok: true,
      officeTypeId: 'mayor',
      canonicalTitle: 'Mayor',
      unitKind: 'city',
    });
    expect(mapIlLrseisTitleToOffice('Village of Downs', 'Village Trustee')).toEqual({
      ok: true,
      officeTypeId: 'city-council',
      canonicalTitle: 'Village Trustee',
      unitKind: 'village',
    });

    // Rejects blank titles, staff, planning/zoning/pension boards, and appointed fire trustees
    expect(mapIlLrseisTitleToOffice('Oran Township', '')).toEqual({
      ok: false,
      reason: 'blank_title',
    });
    expect(mapIlLrseisTitleToOffice('City of Tuscola', 'Planning Commission Member')).toEqual({
      ok: false,
      reason: 'non_elected_or_staff',
    });
    expect(mapIlLrseisTitleToOffice('City of Tuscola', 'Police Pension Board')).toEqual({
      ok: false,
      reason: 'non_elected_or_staff',
    });
    expect(mapIlLrseisTitleToOffice('City of Tuscola', 'City Manager')).toEqual({
      ok: false,
      reason: 'non_elected_or_staff',
    });
    expect(mapIlLrseisTitleToOffice('Normal Fire Protection District', 'Trustee')).toEqual({
      ok: false,
      reason: 'appointed_fire_trustee',
    });
  });

  it('strips all private contact columns on parse, deduplicates vowel exports, and enforces seat-count guards', () => {
    const mclean = IL_LRSEIS_COUNTIES.find((c) => c.slug === 'mclean');
    if (mclean === undefined) throw new Error('mclean county spec missing');
    const csvA = [
      'First Name,Last Name,Unit of Government,Office / Position,Date Filed,Address,Email,Phone,Statement URL',
      'Alice,Carter,Anchor Township,Supervisor,04/12/2026,123 Main St,alice@example.invalid,555-0101,https://mcleancounty.lrseis.com/statement/1',
      'Brian,Diaz,Anchor Township,Trustee,04/14/2026,123 Main St,brian@example.invalid,555-0102,https://mcleancounty.lrseis.com/statement/2',
      'Clara,Evans,Anchor Township,Trustee,04/15/2026,123 Main St,clara@example.invalid,555-0103,https://mcleancounty.lrseis.com/statement/3',
      'David,Frost,Anchor Township,Highway Commissioner,04/10/2026,123 Main St,david@example.invalid,555-0104,https://mcleancounty.lrseis.com/statement/4',
      'Erin,Grant,Anchor Township,Highway Commissioner,04/18/2026,123 Main St,erin@example.invalid,555-0105,https://mcleancounty.lrseis.com/statement/5',
      'Frank,Hill,City of Chenoa,Planning Commission,04/11/2026,123 Main St,frank@example.invalid,555-0106,https://mcleancounty.lrseis.com/statement/6',
      'Grace,Irwin,Oran Township,,04/12/2026,123 Main St,grace@example.invalid,555-0107,https://mcleancounty.lrseis.com/statement/7',
    ].join('\n');

    // Second vowel query repeats Alice Carter -> must deduplicate cleanly
    const csvE = [
      'First Name,Last Name,Unit of Government,Office / Position,Date Filed,Address,Email,Phone',
      'Alice,Carter,Anchor Township,Supervisor,04/12/2026,123 Main St,alice@example.invalid,555-0101',
    ].join('\n');

    const summary = parseIlLrseisCsv([csvA, csvE], mclean);
    expect(summary.deduplicatedCount).toBe(7);
    expect(summary.skippedNonElected).toBe(1);
    expect(summary.skippedBlankTitle).toBe(1);
    expect(summary.mappedFilers).toHaveLength(5);

    // Verify ZERO contact fields exist in parsed output or emitted directory rows
    const serialized = JSON.stringify(summary.mappedFilers);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('example.invalid');
    expect(serialized).not.toContain('555-01');
    expect(serialized).not.toContain('/statement/');

    // Anchor Township: Supervisor (1 filer <= 1 seat -> seated);
    // Trustees (2 filers <= 4 seats -> seated);
    // Highway Commissioner (2 filers > 1 seat -> HELD!).
    const outcome = seatIlLrseisFilers(summary.mappedFilers, [
      {
        body: 'Anchor Township',
        officeTypeId: 'township-officer',
        canonicalTitle: 'Township Supervisor',
        expectedSeats: 1,
      },
      { body: 'Anchor Township', officeTypeId: 'township-board', expectedSeats: 4 },
      {
        body: 'Anchor Township',
        officeTypeId: 'township-officer',
        canonicalTitle: 'Highway Commissioner',
        expectedSeats: 1,
      },
    ]);

    expect(outcome.additiveOnly).toBe(true);
    expect(outcome.seated.map((f) => f.holder.full)).toEqual([
      'Alice Carter',
      'Brian Diaz',
      'Clara Evans',
    ]);
    // Two Highway Commissioner filers exceed one seat -> held
    expect(outcome.heldMoreFilersThanSeats).toHaveLength(1);
    expect(outcome.heldMoreFilersThanSeats[0]?.canonicalTitle).toBe('Highway Commissioner');
    expect(outcome.heldMoreFilersThanSeats[0]?.filerCount).toBe(2);

    const rows = toIlLrseisDirectoryRows(outcome.seated, '2026-12-29');
    expect(rows).toHaveLength(3);
    expect(rows[0]?.directory).toBe('il-lrseis-filers-north');
    expect(rows[0]?.asOf).toBe('2026-04-12');
    expect(JSON.stringify(rows)).not.toContain('555-01');
    expect(JSON.stringify(rows)).not.toContain('example.invalid');
  });

  it('runs the vowel-query browser adapter cleanly and rejects excluded counties', async () => {
    const queriedLetters: string[] = [];
    let closed = false;
    const fakeDriver: IlLrseisBrowserDriver = {
      gotoSearch(url) {
        expect(url).toBe('https://douglascounty.lrseis.com/search');
        return Promise.resolve();
      },
      selectFilingYear(year) {
        expect(year).toBe('2026');
        return Promise.resolve('2026');
      },
      exportLastNameQuery(letter) {
        queriedLetters.push(letter);
        return Promise.resolve(
          letter === 'a'
            ? 'First Name,Last Name,Unit of Government,Office / Position,Date Filed\nHannah,Adams,City of Arcola,Mayor,2026-04-20\n'
            : 'First Name,Last Name,Unit of Government,Office / Position,Date Filed\n',
        );
      },
      close() {
        closed = true;
        return Promise.resolve();
      },
    };

    const result = await fetchIlLrseisCountyFilers('douglas', fakeDriver);
    expect(queriedLetters).toEqual([...IL_LRSEIS_VOWEL_QUERIES]);
    expect(closed).toBe(true);
    expect(result.filingYear).toBe('2026');
    expect(result.summary.mappedFilers).toHaveLength(1);
    expect(result.summary.mappedFilers[0]?.holder.full).toBe('Hannah Adams');

    await expect(fetchIlLrseisCountyFilers('shelby', fakeDriver)).rejects.toThrow(/excluded/i);
    await expect(fetchIlLrseisCountyFilers('alexander', fakeDriver)).rejects.toThrow(/excluded/i);
  });

  it('refuses unwarded filers on ward seats and enforces second-proof corroboration when requested', () => {
    const csv = [
      'Filer Name,Agency,Office / Position,Date Filed',
      'Alex Mercer,City of Example,Commissioner,2026-04-15',
      'Jordan Vale,City of Example,Alderman Ward 2,2026-04-16',
      'Morgan Hale,Village of Sample,Village Trustee,2026-04-17',
      'Taylor Brooks,Village of Sample,Village Trustee,2026-04-18',
    ].join('\n');
    const county = IL_LRSEIS_COUNTIES[0];
    const corroboratedKey = nameKey('Morgan', 'Hale');
    expect(county).toBeDefined();
    expect(corroboratedKey).not.toBeNull();
    if (county === undefined || corroboratedKey === null) return;
    const parsed = parseIlLrseisCsv([csv], county);
    const outcome = seatIlLrseisFilers(parsed.mappedFilers, [
      {
        body: 'City of Example',
        officeTypeId: 'city-council',
        expectedSeats: 2,
        isWardSeat: true,
      },
      {
        body: 'Village of Sample',
        officeTypeId: 'city-council',
        expectedSeats: 6,
        requiresSecondProof: true,
        corroboratedNameKeys: new Set([corroboratedKey]),
      },
    ]);
    expect(outcome.heldUnwardedOnWardSeat).toBe(1);
    expect(outcome.heldAwaitingSecondProof).toBe(1);
    expect(outcome.seated.map((f) => f.holder.full)).toEqual(['Jordan Vale', 'Morgan Hale']);
  });
});
