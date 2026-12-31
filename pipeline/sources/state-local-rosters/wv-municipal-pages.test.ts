import { describe, expect, it } from 'vitest';
import {
  deduplicateSitewideFooterEvidence,
  parseWvRansonCouncilHtml,
  parseWvRansonVacancyHtml,
  parseWvWeirtonFooterRosterHtml,
  reconcileWvAuditEntity,
} from './wv-municipal-pages.ts';

describe('CR-81: West Virginia municipal pages, Ranson January vacancy, Weirton footer dedup, and audit joins', () => {
  it('parses Ranson mayor + 6 council seats (5 listed + 1 Ward 1 vacancy), excludes city manager, and flags June 29 cohort check', () => {
    const html = `
      <main>
        <div class="council-member"><h3 class="member-name">Alex Rivera</h3><p>Mayor · Term: 2025-07-01 to 2029-06-29</p></div>
        <div class="council-member"><h3 class="member-name">Vacant</h3><p>First Ward (Ward 1) · Term: 2026-07-01 to 2029-06-30</p></div>
        <div class="council-member"><h3 class="member-name">Jordan Patel</h3><p>Ward 2 · Term: 2026-07-01 to 2030-06-30</p></div>
        <div class="council-member"><h3 class="member-name">Morgan Chen</h3><p>Ward 3 · Term: 2025-07-01 to 2029-06-29</p></div>
        <div class="council-member"><h3 class="member-name">Taylor Brooks</h3><p>At Large · Term: 2025-07-01 to 2029-06-29</p></div>
        <div class="council-member"><h3 class="member-name">Casey Nguyen</h3><p>At Large · Term: 2026-07-01 to 2030-06-30</p></div>
        <div class="council-member"><h3 class="member-name">Riley Morales</h3><p>At Large · Term: 2026-07-01 to 2030-06-30</p></div>
        <div class="council-member"><h3 class="member-name">Quinn Foster</h3><p>City Manager</p></div>
      </main>
    `;

    const parsed = parseWvRansonCouncilHtml(html);
    expect(parsed.excludedStaffCount).toBe(1);
    expect(parsed.seats).toHaveLength(7);
    expect(parsed.activeListedCount).toBe(6); // Mayor + 5 council members
    expect(parsed.vacantCount).toBe(1);

    const ward1 = parsed.seats.find((s) => s.subdivision === 'Ward 1');
    expect(ward1).toMatchObject({
      unitKey: 'census:225857',
      role: 'City Council',
      holderName: null,
      isVacant: true,
      printedStart: '2026-07-01',
      printedEnd: '2029-06-30',
      printedStartDatesDeparture: false,
    });

    const mayor = parsed.seats.find((s) => s.role === 'Mayor');
    expect(mayor?.cohortEndNeedsVerification).toBe(true);
  });

  it('parses Ranson Ward 1 vacancy announcement with Jan 8 2027 deadline, unresolved hour, June 30 2029 remainder, and non-candidate status', () => {
    const html = `
      <article>
        <h1>Vacancy Announcement - Ranson City Council Ward 1</h1>
        <p>The City of Ranson seeks applicants who reside in Ward 1 to fill the remaining term through June 30, 2029.</p>
        <p>Applications must be received by January 8, 2027.</p>
      </article>
    `;

    const vacancy = parseWvRansonVacancyHtml(html, { wardMapHasExtractableGis: false });
    expect(vacancy).toEqual({
      unitKey: 'census:225857',
      municipality: 'Ranson',
      office: 'City Council',
      subdivision: 'Ward 1',
      applicationDeadlineDate: '2027-01-08',
      applicationDeadlineTime24: null,
      remainingTermEnd: '2029-06-30',
      residencyRequirement: 'Ward 1',
      isBallotCandidacy: false,
      applicantsAreCandidates: false,
      wardMapUsableAsGisGeometry: false,
    });
  });

  it('parses Weirton sitewide footer (Mayor + Wards 1-7, skipping City Manager) and deduplicates repeated pages into one evidence family', () => {
    const footerTable = `
      <table>
        <tr><td>Mayor</td><td>Avery Collins</td></tr>
        <tr><td>City Manager</td><td>Jamie Delgado</td></tr>
        <tr><td>Ward 1</td><td>Skyler Alvarez</td></tr>
        <tr><td>Ward 2</td><td>Cameron Ellis</td></tr>
        <tr><td>Ward 3</td><td>Peyton Navarro</td></tr>
        <tr><td>Ward 4</td><td>Rowan Becker</td></tr>
        <tr><td>Ward 5</td><td>Sage Whitaker</td></tr>
        <tr><td>Ward 6</td><td>Hayden Ortiz</td></tr>
        <tr><td>Ward 7</td><td>Reese Bennett</td></tr>
      </table>
    `;
    const historyPage = `<body><h1>History of Weirton</h1><footer>${footerTable}</footer></body>`;
    const mayorPage = `<body><h1>Office of the Mayor - City of Weirton</h1><footer>${footerTable}</footer></body>`;

    const ex1 = parseWvWeirtonFooterRosterHtml(
      historyPage,
      'https://cityofweirton.com/263/History-of-Weirton',
    );
    const ex2 = parseWvWeirtonFooterRosterHtml(
      mayorPage,
      'https://cityofweirton.com/181/Mayors-Office',
    );

    expect(ex1).not.toBeNull();
    expect(ex2).not.toBeNull();
    if (!ex1 || !ex2) return;

    expect(ex1.rows).toHaveLength(8); // Mayor + 7 wards
    expect(ex1.skippedManagerCount).toBe(1);
    expect(ex1.blockFingerprint).toBe(ex2.blockFingerprint);

    const deduped = deduplicateSitewideFooterEvidence([ex1, ex2]);
    expect(deduped).toHaveLength(1);
    expect(deduped[0]?.evidenceFamilyCount).toBe(1);
    expect(deduped[0]?.observedUrls).toEqual([
      'https://cityofweirton.com/181/Mayors-Office',
      'https://cityofweirton.com/263/History-of-Weirton',
    ]);
  });

  it('enforces WV audit alias reviews, cross-county controls, zero PSD transfer, and period-end freshness', () => {
    // Three alias reviews (held, no automatic transfer)
    expect(
      reconcileWvAuditEntity({
        auditBody: 'BERKELEY SPRINGS',
        auditCounty: 'Morgan',
        periodEnd: '2025-06-30',
        releaseDate: '2026-03-16',
      }),
    ).toMatchObject({
      disposition: 'printed_alias_review',
      canonicalUnitKey: 'census:114925',
      canAutoJoin: false,
      releaseDateRenewsService: false,
    });

    expect(
      reconcileWvAuditEntity({
        auditBody: 'COALTON',
        auditCounty: 'Randolph',
        periodEnd: '2025-06-30',
        releaseDate: '2026-04-01',
      }),
    ).toMatchObject({
      disposition: 'printed_alias_review',
      canAutoJoin: false,
    });

    expect(
      reconcileWvAuditEntity({
        auditBody: 'RANSON',
        auditCounty: 'Jefferson',
        periodEnd: '2025-06-30',
        releaseDate: '2026-05-01',
      }),
    ).toMatchObject({
      disposition: 'printed_alias_review',
      canonicalUnitKey: 'census:225857',
      canAutoJoin: false,
    });

    // Two cross-county controls collapse to one city key
    expect(
      reconcileWvAuditEntity({
        auditBody: 'WEIRTON',
        auditCounty: 'Brooke',
        periodEnd: '2025-06-30',
        releaseDate: '2026-05-15',
      }),
    ).toMatchObject({
      disposition: 'cross_county_control',
      canonicalUnitKey: 'census:209756',
      canAutoJoin: false,
    });

    expect(
      reconcileWvAuditEntity({
        auditBody: 'PADEN CITY',
        auditCounty: 'Wetzel',
        periodEnd: '2025-06-30',
        releaseDate: '2026-05-15',
      }),
    ).toMatchObject({
      disposition: 'cross_county_control',
      canAutoJoin: false,
    });

    // Entity trap: Mannington Public Service District -> ZERO transfer to Mannington city!
    expect(
      reconcileWvAuditEntity({
        auditBody: 'MANNINGTON PUBLIC SERVICE DISTRICT',
        auditCounty: 'Marion',
        periodEnd: '2025-06-30',
        releaseDate: '2026-06-01',
        matchedUnitKey: 'census:114916',
      }),
    ).toMatchObject({
      disposition: 'rejected_entity_trap',
      canonicalUnitKey: null,
      canAutoJoin: false,
      releaseDateRenewsService: false,
    });
  });
});
