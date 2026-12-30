import { describe, expect, it } from 'vitest';
import { nameKey } from '@citizenrun/shared';
import {
  AR_AAC_COUNTY_OFFICERS,
  AR_COMBINED_CLERK_COUNTIES,
  AR_SHERIFF_COLLECTOR_COUNTIES,
  AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES,
  AR_TREASURER_COLLECTOR_COUNTIES,
  arAacOfficerTitle,
  arCountyPageRenewedForNewTerm,
  gateArCountyRowsForTurnover,
  parseArAacCountyHtml,
  parseArAacIndexHtml,
  splitArQuorumCourtNames,
  splitQuorumCourtEntries,
} from './ar-aac-county-officers.ts';
import { evaluateArMunicipalCarryover } from '../../stages/local/arkansas.ts';
import { cleanRows } from './types.ts';

describe('ar-aac-county-officers', () => {
  it('parses the county index and maps canonical row-officer and Quorum Court titles', () => {
    const html = `
      <ul>
        <li><a href="/counties/arkansas/">Arkansas County</a></li>
        <li><a href="/counties/st-francis/">St. Francis County</a></li>
        <li><a href="/counties/not-a-county/">Ignored</a></li>
      </ul>
    `;
    const entries = parseArAacIndexHtml(html);
    expect(entries).toHaveLength(2);
    expect(entries[0]?.countyName).toBe('Arkansas County');
    expect(entries[1]?.countyName).toBe('St. Francis County');

    expect(arAacOfficerTitle('Arkansas County', 'Sheriff', null)).toBe('Arkansas County Sheriff');
    expect(arAacOfficerTitle('Arkansas County', 'Tax Collector', null)).toBe(
      'Arkansas County Tax Collector',
    );
    expect(arAacOfficerTitle('Arkansas County', 'Sheriff', 'District 1')).toBeNull();

    expect(arAacOfficerTitle('Arkansas County', 'Justice of the Peace', 'District 1')).toBe(
      'Arkansas County Justice of the Peace, District 1',
    );
    expect(arAacOfficerTitle('Pulaski County', 'Justice of the Peace', 'District 15')).toBe(
      'Pulaski County Justice of the Peace, District 15',
    );
    expect(arAacOfficerTitle('Arkansas County', 'Justice of the Peace', null)).toBeNull();
    expect(arAacOfficerTitle('Arkansas County', 'Justice of the Peace', 'District 0')).toBeNull();
    expect(arAacOfficerTitle('Arkansas County', 'Justice of the Peace', 'District 16')).toBeNull();
  });

  it('extracts six elected row offices while omitting County Judge, Circuit Clerk, and contact lines', () => {
    const html = `
      <div class="content-grid">
        <p><strong>County Judge</strong><br />Ignored Judge<br />Phone: (870) 555-0100</p>
        <p><strong>County Circuit Clerk</strong><br />Ignored Circuit<br />Phone: (870) 555-0101</p>
        <p><strong>County Sheriff</strong><br />Morgan Avery<br />Phone: (870) 555-0102<br />100 Court Sq, Town, 72042</p>
        <p><strong>County Clerk</strong><br />Jordan Ellis<br />Phone: (870) 555-0103</p>
        <p><strong>County Treasurer</strong><br />Taylor Brooks<br />Address: 101 Court Sq</p>
        <p><strong>County Collector</strong><br />Casey Bennett<br />Fax: (870) 555-0104</p>
        <p><strong>County Assessor</strong><br />Riley Harper<br />102 Court Sq</p>
        <p><strong>County Coroner</strong><br />Vacant<br />Phone: (870) 555-0105</p>
      </div>
    `;

    const parsed = parseArAacCountyHtml(html, 'Arkansas County', {
      sourceUrl: 'https://www.arcounties.org/counties/arkansas/',
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(5);

    const byRole = new Map(cleaned.rows.map((r) => [r.officeTitle, r.holder?.full]));
    expect(byRole.get('Sheriff')).toBe('Morgan Avery');
    expect(byRole.get('Clerk')).toBe('Jordan Ellis');
    expect(byRole.get('Treasurer')).toBe('Taylor Brooks');
    expect(byRole.get('Tax Collector')).toBe('Casey Bennett');
    expect(byRole.get('Assessor')).toBe('Riley Harper');
    expect(byRole.has('Circuit Clerk')).toBe(false);
    expect(cleaned.rows[0]?.directory).toBe(AR_AAC_COUNTY_OFFICERS.key);
  });

  it('splits Quorum Court lists at commas and "and", preserves suffixes, nicknames, and vacant district slots', () => {
    // Cleburne-style conjunction without a comma between the last two names plus nickname quotes.
    expect(
      splitQuorumCourtEntries(
        'Alex Reed, Sam Miller, Jordan “Jay” Lane, Casey Park and Morgan Ellis.',
      ),
    ).toEqual(['Alex Reed', 'Sam Miller', 'Jordan “Jay” Lane', 'Casey Park', 'Morgan Ellis']);

    // Comma-preceded generational suffixes stay attached and never shift district numbers.
    expect(
      splitQuorumCourtEntries('Vacant, Dana Cole, John D. Mercer, Jr., Dr. Leslie Shaw, VACANT'),
    ).toEqual(['Vacant', 'Dana Cole', 'John D. Mercer, Jr.', 'Dr. Leslie Shaw', 'VACANT']);

    const cleburneStyleHtml = `
      <div class="content-grid">
        <p><strong>Justices of the Peace</strong><br />
          Alex Reed, Sam Miller, Dana Cole, Avery “Ace“ Brooks, Jordan Park, John D. Mercer, Jr., Dr. Leslie Shaw, Taylor Blake, Riley Quinn, Casey Grant and Morgan Ellis.</p>
      </div>
    `;
    const cleburneParsed = parseArAacCountyHtml(cleburneStyleHtml, 'Cleburne County', {
      sourceUrl: 'https://www.arcounties.org/counties/cleburne/',
      readOn: '2026-12-27',
    });
    expect(cleburneParsed).not.toBeNull();
    expect(cleburneParsed?.unread).toEqual([]);
    expect(cleburneParsed?.rows).toHaveLength(11);
    expect(cleburneParsed?.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Alex Reed'],
      ['District 2', 'Sam Miller'],
      ['District 3', 'Dana Cole'],
      ['District 4', 'Avery “Ace” Brooks'],
      ['District 5', 'Jordan Park'],
      ['District 6', 'John D. Mercer, Jr.'],
      ['District 7', 'Leslie Shaw'],
      ['District 8', 'Taylor Blake'],
      ['District 9', 'Riley Quinn'],
      ['District 10', 'Casey Grant'],
      ['District 11', 'Morgan Ellis'],
    ]);
    expect(cleburneParsed?.rows.every((r) => r.bodyName === 'Quorum Court')).toBe(true);

    // Hempstead-style leading Vacant slot preserves Districts 2..11 without shifting.
    const hempsteadStyleHtml = `
      <div class="content-grid">
        <p><strong>Justices of the Peace</strong><br />
          Vacant, Krystal North, Doris Lane, Ed B. Sterling, Victor Hale, Joe Vance, Steve Perry, C. David Clarke, Jessie Hart, Jay Mercer, B. Keith Stone</p>
      </div>
    `;
    const hempsteadParsed = parseArAacCountyHtml(hempsteadStyleHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2026-12-27',
    });
    expect(hempsteadParsed).not.toBeNull();
    expect(hempsteadParsed?.unread).toEqual([]);
    expect(hempsteadParsed?.rows).toHaveLength(10);
    expect(hempsteadParsed?.rows[0]?.seat).toBe('District 2');
    expect(hempsteadParsed?.rows[0]?.holder?.full).toBe('Krystal North');
    expect(hempsteadParsed?.rows[9]?.seat).toBe('District 11');
    expect(hempsteadParsed?.rows[9]?.holder?.full).toBe('B. Keith Stone');
  });

  it('places the same person on both Clerk and Circuit Clerk in all 16 combined-clerk counties without leaking', () => {
    expect(AR_COMBINED_CLERK_COUNTIES.size).toBe(16);
    expect(AR_SHERIFF_COLLECTOR_COUNTIES.size).toBe(18);
    expect(AR_TREASURER_COLLECTOR_COUNTIES.size).toBe(6);
    expect(AR_TAX_COLLECTOR_SPLIT_2027_COUNTIES.size).toBe(5);
    expect(arAacOfficerTitle('Pulaski County', 'Circuit Clerk', null)).toBe(
      'Pulaski County Circuit Clerk',
    );

    // Pulaski prints split <strong> tags before <br>
    const pulaskiHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong>/<strong>Circuit Clerk</strong><br />Terri Hollingsworth<br />Phone: (501) 555-0100</p>
      </div>
    `;
    const pulaski = parseArAacCountyHtml(pulaskiHtml, 'Pulaski County', {
      sourceUrl: 'https://www.arcounties.org/counties/pulaski/',
      readOn: '2026-12-27',
    });
    expect(pulaski?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Terri Hollingsworth'],
      ['Circuit Clerk', 'Terri Hollingsworth'],
    ]);

    // Montgomery prints "County/ Circuit Clerk"
    const montgomeryHtml = `
      <div class="content-grid">
        <p><strong>County/ Circuit Clerk</strong><br />Regina Powell<br />Phone: (870) 555-0101</p>
      </div>
    `;
    const montgomery = parseArAacCountyHtml(montgomeryHtml, 'Montgomery County', {
      sourceUrl: 'https://www.arcounties.org/counties/montgomery/',
      readOn: '2026-12-27',
    });
    expect(montgomery?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Regina Powell'],
      ['Circuit Clerk', 'Regina Powell'],
    ]);

    // Baxter lists separate paragraphs for County Clerk and County Circuit Clerk
    const baxterHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong><br />Canda Reese<br />Phone: (870) 555-0102</p>
        <p><strong>County Circuit Clerk</strong><br />Canda Reese<br />Phone: (870) 555-0103</p>
      </div>
    `;
    const baxter = parseArAacCountyHtml(baxterHtml, 'Baxter County', {
      sourceUrl: 'https://www.arcounties.org/counties/baxter/',
      readOn: '2026-12-27',
    });
    expect(baxter?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Canda Reese'],
      ['Circuit Clerk', 'Canda Reese'],
    ]);

    // Garland has separate County Clerk and Circuit Clerk — must NEVER leak Circuit Clerk
    const garlandHtml = `
      <div class="content-grid">
        <p><strong>County Clerk</strong><br />Sarah Smith<br />Phone: (501) 555-0104</p>
        <p><strong>County Circuit Clerk</strong><br />Kristie Womble-Hughes<br />Phone: (501) 555-0105</p>
      </div>
    `;
    const garland = parseArAacCountyHtml(garlandHtml, 'Garland County', {
      sourceUrl: 'https://www.arcounties.org/counties/garland/',
      readOn: '2026-12-27',
    });
    expect(garland?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Clerk', 'Sarah Smith'],
    ]);
  });

  it('guards the 5 counties splitting sheriff and tax collector on 2027-01-01 against seating the outgoing sheriff', () => {
    const preSplitHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />James Singleton</p>
        <p><strong>County Collector</strong><br />James Singleton</p>
      </div>
    `;
    // Before 2027-01-01: Tax Collector is withheld
    const dec = parseArAacCountyHtml(preSplitHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2026-12-27',
    });
    expect(dec?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
    ]);

    // On 2027-01-02 if page still shows the same person as Sheriff: still withheld
    const staleJan = parseArAacCountyHtml(preSplitHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2027-01-02',
    });
    expect(staleJan?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
    ]);

    // On 2027-01-02 once AAC updates with the distinct newly elected Tax Collector: emitted
    const updatedHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />James Singleton</p>
        <p><strong>County Collector</strong><br />Morgan Carter</p>
      </div>
    `;
    const freshJan = parseArAacCountyHtml(updatedHtml, 'Hempstead County', {
      sourceUrl: 'https://www.arcounties.org/counties/hempstead/',
      readOn: '2027-01-02',
    });
    expect(freshJan?.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Sheriff', 'James Singleton'],
      ['Tax Collector', 'Morgan Carter'],
    ]);
  });

  it('parses quorum court justices, splits Cleburne at "and", preserves suffixes and vacant districts', () => {
    expect(arAacOfficerTitle('Cleburne County', 'Justice of the Peace', 'District 11')).toBe(
      'Cleburne County Justice of the Peace, District 11',
    );
    expect(arAacOfficerTitle('Cleburne County', 'Justice of the Peace', null)).toBeNull();

    expect(
      splitArQuorumCourtNames(
        'Avery Example, Jr., Jordan “Jay” Sample, Vacant, Taylor Fixture and Casey Test',
      ),
    ).toEqual([
      'Avery Example, Jr.',
      'Jordan “Jay” Sample',
      'Vacant',
      'Taylor Fixture',
      'Casey Test',
    ]);

    const cleburneHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />Morgan Avery<br />Phone: (501) 555-0190</p>
      </div>
      <div class="content-grid col-md-12">
        <p><strong>Justices of the Peace</strong><br />
        Avery Example, Jr., Jordan “Jay” Sample, Vacant, Taylor Fixture and Casey Test</p>
      </div>
    `;
    const parsed = parseArAacCountyHtml(cleburneHtml, 'Cleburne County', {
      sourceUrl: 'https://www.arcounties.org/counties/cleburne/',
      readOn: '2026-12-28',
    });
    expect(parsed).not.toBeNull();
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    const jps = cleaned.rows.filter((r) => r.officeTitle === 'Justice of the Peace');
    // District 3 is Vacant and skipped WITHOUT shifting Districts 4 and 5.
    expect(jps.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['District 1', 'Avery Example, Jr.'],
      ['District 2', 'Jordan “Jay” Sample'],
      ['District 4', 'Taylor Fixture'],
      ['District 5', 'Casey Test'],
    ]);
  });

  it('holds un-updated county pages on 2027-01-02 until a known newly elected winner appears in the right post', () => {
    const oldPageHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />Morgan Avery</p>
        <p><strong>Justices of the Peace</strong><br />Avery Example, Jordan Sample</p>
      </div>
    `;
    const parsedOld = parseArAacCountyHtml(oldPageHtml, 'Cleburne County', {
      sourceUrl: 'https://www.arcounties.org/counties/cleburne/',
      readOn: '2027-01-02',
    });
    const knownWinners = [
      {
        countyName: 'Cleburne County',
        officeTitle: 'Justice of the Peace',
        seat: 'District 2',
        winnerName: 'Riley Newcomer',
      },
    ] as const;

    expect(
      arCountyPageRenewedForNewTerm('Cleburne County', parsedOld?.rows ?? [], knownWinners),
    ).toBe(false);
    const held = gateArCountyRowsForTurnover(parsedOld?.rows ?? [], '2027-01-02', knownWinners);
    expect(held.renewedCounties).toEqual([]);
    expect(held.heldCounties).toEqual(['Cleburne County']);
    expect(held.rows.every((r) => r.termEnd === '2026-12-31')).toBe(true);

    const renewedHtml = `
      <div class="content-grid">
        <p><strong>County Sheriff</strong><br />Morgan Avery</p>
        <p><strong>Justices of the Peace</strong><br />Avery Example, Riley Newcomer</p>
      </div>
    `;
    const parsedNew = parseArAacCountyHtml(renewedHtml, 'Cleburne County', {
      sourceUrl: 'https://www.arcounties.org/counties/cleburne/',
      readOn: '2027-01-05',
    });
    const renewed = gateArCountyRowsForTurnover(parsedNew?.rows ?? [], '2027-01-05', knownWinners);
    expect(renewed.renewedCounties).toEqual(['Cleburne County']);
    expect(renewed.heldCounties).toEqual([]);
    expect(renewed.rows.every((r) => r.termEnd === null)).toBe(true);
  });

  it('carries over Arkansas municipal council members safely across January 1', () => {
    const morganKey = nameKey('Morgan', 'Avery');
    const caseyKey = nameKey('Casey', 'Test');
    if (morganKey === null || caseyKey === null) {
      throw new Error('expected name keys');
    }
    const losers = new Map<string, ReadonlySet<string>>([
      ['ar-sample-city-mayor', new Set([morganKey])],
      ['ar-sample-city-council-ward-2', new Set([caseyKey])],
    ]);
    // Council member with printed 2028 term who lost a race for mayor stays seated on the council.
    expect(
      evaluateArMunicipalCarryover({
        officeSlug: 'ar-sample-city-council-ward-1',
        holderFirst: 'Morgan',
        holderLast: 'Avery',
        printedTermEnd: '2028-12-31',
        today: '2027-01-05',
        losersByOfficeSlug: losers,
      }),
    ).toEqual({ action: 'keep', reason: 'printed_term_future' });

    // Council member who lost THAT SAME council seat is ended.
    expect(
      evaluateArMunicipalCarryover({
        officeSlug: 'ar-sample-city-council-ward-2',
        holderFirst: 'Casey',
        holderLast: 'Test',
        printedTermEnd: null,
        today: '2027-01-05',
        losersByOfficeSlug: losers,
      }),
    ).toEqual({ action: 'end', reason: 'lost_election', endedOn: '2026-12-31' });

    // Holder whose page prints 2026 term end is ended after 2026-12-31.
    expect(
      evaluateArMunicipalCarryover({
        officeSlug: 'ar-sample-city-council-ward-3',
        holderFirst: 'Taylor',
        holderLast: 'Fixture',
        printedTermEnd: '2026-12-31',
        today: '2027-01-05',
        losersByOfficeSlug: losers,
      }),
    ).toEqual({ action: 'end', reason: 'printed_term_ended', endedOn: '2026-12-31' });

    // Unopposed council member not on any ballot is kept (not on ballot does not mean gone).
    expect(
      evaluateArMunicipalCarryover({
        officeSlug: 'ar-sample-city-council-ward-4',
        holderFirst: 'Jordan',
        holderLast: 'Sample',
        printedTermEnd: null,
        today: '2027-01-05',
        losersByOfficeSlug: losers,
      }),
    ).toEqual({ action: 'keep', reason: 'unopposed_or_not_on_ballot' });
  });
});
