import { describe, expect, it } from 'vitest';
import {
  IA_JASPER_COUNTY_FIPS,
  IA_JASPER_RESOLUTIONS_URL,
  canonicalizeIaJasperOfficeKey,
  iaJasperCertificatesToTallies,
  parseIaCountyEventLinks,
  parseIaJasperCandidateListing,
  parseIaJasperResolutionCertificate,
  parseIaResolutionRegisterLinks,
  reconcileIaJasperContests,
  stripIaLeadingCandidateOrdinal,
} from './ia.ts';

describe('CR-58: Jasper County IA event links, dual-scope resolutions, no-candidate write-ins, and deduplication', () => {
  it('follows published event links (including HERE anchors) and records county-specific filing routing', () => {
    const jasperHtml = `
      <main>
        <p>City forms are filed with the city clerk and school forms are filed with the school board secretary.</p>
        <p>Download the updated informational candidate listing <a href="https://www.jasperia.org/files/auditor/2025_november_candidates_21481.pdf">HERE</a>.</p>
      </main>
    `;
    const jasper = parseIaCountyEventLinks(jasperHtml, {
      eventUrl:
        'https://jaspercountyelections.iowa.gov/elections/info/cityschool_election_2025_11_04/',
      countyFips: IA_JASPER_COUNTY_FIPS,
      cycle: '2025',
    });
    expect(jasper.candidateListUrls).toEqual([
      'https://www.jasperia.org/files/auditor/2025_november_candidates_21481.pdf',
    ]);
    expect(jasper.filingRouting).toMatchObject({
      countyFips: '19099',
      cityFilingOffice: 'city_clerk',
      schoolFilingOffice: 'school_secretary',
    });

    const jonesHtml = `
      <main>
        <p>City forms are filed with the county auditor and school forms with the school secretary.</p>
      </main>
    `;
    const jones = parseIaCountyEventLinks(jonesHtml, {
      eventUrl:
        'https://www.jonescountyiowaelections.gov/elections/info/cityschool_election_2025_11_04/',
      countyFips: '19105',
      cycle: '2025',
    });
    expect(jones.filingRouting.cityFilingOffice).toBe('county_auditor');
    expect(jones.filingRouting.schoolFilingOffice).toBe('school_secretary');
  });

  it('discovers both wholly-contained and multi-jurisdiction resolution certificates from the register', () => {
    const regHtml = `
      <table>
        <tr>
          <td>25-147</td>
          <td>2025-11-11</td>
          <td><a href="/files/resolutions/certification_canvass_of_jasper_county_election_results_for_the_cityschool_election_37807.pdf">Certification Canvass of Jasper County Election Results for the City/School Election</a></td>
        </tr>
        <tr>
          <td>25-148</td>
          <td>2025-11-18</td>
          <td><a href="/files/resolutions/certification_canvass_of_multijurisdiction_election_results_for_the_cityschool_election_46373.pdf">Certification Canvass of Multijurisdiction Election Results for the City/School Election</a></td>
        </tr>
      </table>
    `;
    const links = parseIaResolutionRegisterLinks(regHtml, IA_JASPER_RESOLUTIONS_URL);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      resolutionNumber: '25-147',
      scope: 'county_local',
      resolutionDate: '2025-11-11',
    });
    expect(links[1]).toMatchObject({
      resolutionNumber: '25-148',
      scope: 'multi_jurisdiction',
      resolutionDate: '2025-11-18',
    });
  });

  it('strips ordinals without spaces, resolves Colfax-Mingo and Lamb Grove spelling review, keeps wards/vacancies separate, and excludes forwarding paragraphs', () => {
    expect(stripIaLeadingCandidateOrdinal('1Devon Carter')).toBe('Devon Carter');
    expect(stripIaLeadingCandidateOrdinal('2. Jamie Park')).toBe('Jamie Park');
    expect(stripIaLeadingCandidateOrdinal('3) Samira Patel')).toBe('Samira Patel');

    const colfaxShort = canonicalizeIaJasperOfficeKey('Colfax Director District 3');
    const colfaxFull = canonicalizeIaJasperOfficeKey(
      'Colfax-Mingo School Board Director District 3',
    );
    expect(colfaxShort.key).toBe(colfaxFull.key);
    expect(colfaxShort.directorDistrict).toBe('3');

    const lambGrove = canonicalizeIaJasperOfficeKey('City Council Member Lamb Grove');
    const lambsGrove = canonicalizeIaJasperOfficeKey('City Council Member Lambs Grove');
    expect(lambGrove.key).toBe(lambsGrove.key);
    expect(lambGrove.spellingReviewNote).toContain('Lamb Grove');

    // Wards stay separate from at-large; vacancy stays separate from regular; term=2 only when printed
    const ward1 = canonicalizeIaJasperOfficeKey('City Council Member Colfax Ward 1');
    const atLarge = canonicalizeIaJasperOfficeKey('City Council Member Colfax At Large');
    expect(ward1.key).not.toBe(atLarge.key);
    const regular = canonicalizeIaJasperOfficeKey('City Council Member Oakland Acres');
    const vacancy = canonicalizeIaJasperOfficeKey(
      'City Council Member Oakland Acres To Fill Vacancy 2-Year Term',
    );
    expect(regular.key).not.toBe(vacancy.key);
    expect(regular.printedTermYears).toBeNull();
    expect(vacancy.isVacancy).toBe(true);
    expect(vacancy.printedTermYears).toBe(2);

    // Resolution parsing: ignores anonymous write-in totals & forwarding paragraph, handles supplemental lines
    const certText = [
      'Mayor City of Kellogg: *Devon Carter',
      'City Council Member Kellogg: Jamie Park, Samira Patel, *Morgan Ellis',
      'City Council Member Lamb Grove: Taylor Brooks, Jordan Reyes, Casey Quinn',
      'Supplemental: City Council Member Lamb Grove: Avery Collins, Riley Stone',
      'Mayor City of Reasnor: Write-In: 14, *Alex Mercer',
      'Votes are forwarded to the controlling county for outside jurisdictions:',
      'Grinnell-Newburg School Board Director At Large: Outside Winner',
    ].join('\n');
    const cert = parseIaJasperResolutionCertificate(certText, {
      scope: 'county_local',
      resolutionNumber: '25-147',
      certifiedOn: '2025-11-11',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.jasperia.org/files/resolutions/25-147.pdf',
    });
    expect(cert.winners.filter((w) => w.writeIn)).toHaveLength(3);
    expect(cert.winners.some((w) => /write-in/iu.test(w.winnerName))).toBe(false);
    expect(cert.winners.some((w) => w.winnerName === 'Outside Winner')).toBe(false);
    expect(cert.forwardedOutsideJurisdictions.length).toBeGreaterThanOrEqual(2);
    const lambsWinners = cert.winners.filter((w) => w.officeKey === lambsGrove.key);
    expect(lambsWinners).toHaveLength(5);
    expect(lambsWinners.filter((w) => w.supplementalContinuation)).toHaveLength(2);
  });

  it('reconciles the full 39-contest / 30-office / 69-winner Jasper profile (12 write-ins, 7 identity reviews, cross-jurisdiction deduplication, and reopen on correction)', () => {
    // Build a deterministic 39-contest synthetic Jasper fixture matching the exact Wave 8 counts:
    // - 39 contests across 30 distinct base office slugs
    // - 5 explicit_none_filed contests (4 mayors + 1 3-seat council) -> 7 marked write-in winners
    // - 3 underfilled councils (Kellogg 2/3, Mingo 1/3, Prairie City 1/3) -> 5 marked write-in winners
    // - 31 lineup contests (including 5 multi_jurisdiction school contests yielding 7 winners)
    // - Total 69 certified winners: 62 county_local + 7 multi_jurisdiction
    //   = 50 full_label + 12 write_in_elected + 7 needs_identity_review
    const baseSlugByKey = new Map<string, string>();
    const listingLines: string[] = [];
    const localCertLines: string[] = [];
    const multiCertLines: string[] = [];

    const addContest = (
      title: string,
      slug: string,
      voteLimit: number,
      filers: readonly string[],
      winners: readonly string[],
      scope: 'county_local' | 'multi_jurisdiction',
      certTitle: string = title,
    ) => {
      const key = canonicalizeIaJasperOfficeKey(title).key;
      baseSlugByKey.set(key, slug);
      listingLines.push(`${title} (Vote for ${String(voteLimit)})`);
      if (filers.length === 0) {
        listingLines.push('No Candidates Filed');
      } else {
        filers.forEach((f, idx) => listingLines.push(`${String(idx + 1)}${f}`));
      }
      const line = `${certTitle}: ${winners.join(', ')}`;
      if (scope === 'county_local') localCertLines.push(line);
      else multiCertLines.push(line);
    };

    // 1. Five multi-jurisdiction school contests (7 winners, 1 identity review in PCM Dist 2) -> 3 distinct slugs
    addContest(
      'Baxter School Board Director At Large',
      'ia-baxter-csd-board',
      2,
      ['Filer Baxter One', 'Filer Baxter Two'],
      ['Filer Baxter Two', 'Filer Baxter One'],
      'multi_jurisdiction',
      'Baxter School Director At Large',
    );
    addContest(
      'Lynnville-Sully School Board Director At Large',
      'ia-lynnville-sully-csd-board',
      2,
      ['Filer Ls One', 'Filer Ls Two'],
      ['Filer Ls One', 'Filer Ls Two'],
      'multi_jurisdiction',
      'Lynnville-Sully School Director At Large',
    );
    addContest(
      'PCM School Board Director District 1',
      'ia-pcm-csd-board',
      1,
      ['Filer Pcm One'],
      ['Filer Pcm One'],
      'multi_jurisdiction',
    );
    addContest(
      'PCM School Board Director District 2',
      'ia-pcm-csd-board',
      1,
      ['Filer Pcm Two', 'Filer Pcm Two Alt'],
      ['Filer Pcm Two Middle'], // 1 of 7 identity reviews
      'multi_jurisdiction',
    );
    addContest(
      'PCM School Board Director District 6',
      'ia-pcm-csd-board',
      1,
      ['Filer Pcm Six'],
      ['Filer Pcm Six'],
      'multi_jurisdiction',
    );

    // 2. Five explicit_none_filed contests -> 7 marked write-in winners (5 slugs)
    addContest(
      'Mayor City of Kellogg',
      'ia-kellogg-mayor',
      1,
      [],
      ['*Wi Kellogg Mayor'],
      'county_local',
    );
    addContest(
      'Mayor City of Oakland Acres',
      'ia-oakland-acres-mayor',
      1,
      [],
      ['*Wi Oakland Mayor'],
      'county_local',
    );
    addContest(
      'Mayor City of Reasnor',
      'ia-reasnor-mayor',
      1,
      [],
      ['*Wi Reasnor Mayor'],
      'county_local',
    );
    addContest(
      'City Council Member Reasnor',
      'ia-reasnor-council',
      3,
      [],
      ['*Wi Reasnor One', '*Wi Reasnor Two', '*Wi Reasnor Three'],
      'county_local',
    );
    addContest('Mayor City of Sully', 'ia-sully-mayor', 1, [], ['*Wi Sully Mayor'], 'county_local');

    // 3. Three underfilled councils -> 5 marked write-in winners + 1 identity review (3 slugs)
    addContest(
      'City Council Member Kellogg',
      'ia-kellogg-council',
      3,
      ['Filer Kellogg One', 'Filer Kellogg Two'],
      ['Filer Kellogg One', 'Filer Kellogg Two Suffix', '*Wi Kellogg Council'], // 2 of 7 identity reviews
      'county_local',
    );
    addContest(
      'City Council Member Mingo',
      'ia-mingo-council',
      3,
      ['Filer Mingo One'],
      ['Filer Mingo One', '*Wi Mingo Two', '*Wi Mingo Three'],
      'county_local',
    );
    addContest(
      'City Council Member Prairie City',
      'ia-prairie-city-council',
      3,
      ['Filer Prairie One'],
      ['Filer Prairie One', '*Wi Prairie Two', '*Wi Prairie Three'],
      'county_local',
    );

    // 4. Four contests with the remaining 5 identity reviews (4 slugs)
    addContest(
      'City Council Member Lambs Grove',
      'ia-lambs-grove-council',
      5,
      ['Filer Lg One', 'Filer Lg Two', 'Filer Lg Three', 'Filer Lg Four', 'Filer Lg Five'],
      ['Filer Lg One', 'Filer Lg Two', 'Filer Lg Three', 'Filer Lg Four Alt', 'Filer Lg Five Alt'], // +2 -> 4 of 7
      'county_local',
      'City Council Member Lamb Grove',
    );
    addContest(
      'City Council Member Monroe',
      'ia-monroe-council',
      3,
      ['Filer Monroe One', 'Filer Monroe Two', 'Filer Monroe Three'],
      ['Filer Monroe One', 'Filer Monroe Two', 'Filer Monroe Three Alt'], // +1 -> 5 of 7
      'county_local',
    );
    addContest(
      'Mayor City of Newton',
      'ia-newton-mayor',
      1,
      ['Filer Newton Mayor'],
      ['Filer Newton Mayor Alt'], // +1 -> 6 of 7
      'county_local',
    );
    addContest(
      'City Council Member Sully',
      'ia-sully-council',
      3,
      ['Filer Sully One', 'Filer Sully Two', 'Filer Sully Three', 'Filer Sully Four'],
      ['Filer Sully One', 'Filer Sully Two', 'Filer Sully Three Alt'], // +1 -> 7 of 7
      'county_local',
    );

    // 5. Remaining 22 contests across 15 more distinct slugs (total 3+5+3+4+15 = 30 slugs, 17+22 = 39 contests)
    // Winners so far: 7 (multi) + 7 (no-cand) + 9 (underfilled) + 12 (review contests) = 35 -> need 34 more winners across 22 contests
    // 5 Colfax-Mingo school contests (1 slug, 5 winners)
    for (const d of ['At Large', 'District 1', 'District 2', 'District 3', 'District 4']) {
      addContest(
        `Colfax-Mingo School Board Director ${d}`,
        'ia-colfax-mingo-csd-board',
        1,
        [`Filer Cm ${d}`],
        [`Filer Cm ${d}`],
        'county_local',
        `Colfax Director ${d}`,
      );
    }
    // 3 Colfax council contests (1 slug, 3 winners)
    for (const w of ['At Large', 'Ward 1', 'Ward 2']) {
      addContest(
        `City Council Member Colfax ${w}`,
        'ia-colfax-council',
        1,
        [`Filer Colfax ${w}`],
        [`Filer Colfax ${w}`],
        'county_local',
      );
    }
    // 2 Oakland Acres council contests: regular (2 seats) + vacancy (1 seat) (1 slug, 3 winners)
    addContest(
      'City Council Member Oakland Acres',
      'ia-oakland-acres-council',
      2,
      ['Filer Oa One', 'Filer Oa Two'],
      ['Filer Oa One', 'Filer Oa Two'],
      'county_local',
    );
    addContest(
      'City Council Member Oakland Acres To Fill Vacancy 2-Year Term',
      'ia-oakland-acres-council',
      1,
      ['Filer Oa Vac'],
      ['Filer Oa Vac'],
      'county_local',
    );
    // 12 remaining distinct-slug contests yielding 23 winners (11 two-seat + 1 one-seat = 23 -> 35+5+3+3+23 = 69!)
    for (let i = 1; i <= 12; i += 1) {
      const seats = i <= 11 ? 2 : 1;
      const names = Array.from(
        { length: seats },
        (_, k) => `Filer Town${String(i)} Seat${String(k + 1)}`,
      );
      addContest(
        `City Council Member Town${String(i)}`,
        `ia-town-${String(i)}-council`,
        seats,
        names,
        names,
        'county_local',
      );
    }

    // Add a duplicate multi-jurisdiction winner line to test cross-jurisdiction deduplication!
    localCertLines.push('Baxter School Director At Large: Filer Baxter One');

    const listingContests = parseIaJasperCandidateListing(listingLines.join('\n'), {
      listingUpdateDate: '2025-09-26',
      baseSlugByOfficeKey: baseSlugByKey,
    });
    const localCert = parseIaJasperResolutionCertificate(localCertLines.join('\n'), {
      scope: 'county_local',
      resolutionNumber: '25-147',
      certifiedOn: '2025-11-11',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.jasperia.org/files/resolutions/25-147.pdf',
    });
    const multiCert = parseIaJasperResolutionCertificate(multiCertLines.join('\n'), {
      scope: 'multi_jurisdiction',
      resolutionNumber: '25-148',
      certifiedOn: '2025-11-18',
      electionDate: '2025-11-04',
      sourceUrl: 'https://www.jasperia.org/files/resolutions/25-148.pdf',
    });

    // Multi-jurisdiction certificate first so cross-jurisdiction repeat in local cert is deduplicated
    const report = reconcileIaJasperContests({
      listingContests,
      certificates: [multiCert, localCert],
      correctedOfficeKeys: new Set([canonicalizeIaJasperOfficeKey('Mayor City of Newton').key]),
    });

    expect(report.contestCount).toBe(39);
    expect(report.distinctBaseOfficeCount).toBe(30);
    expect(report.certifiedWinnerCount).toBe(69);
    expect(report.countyLocalWinnerCount).toBe(62);
    expect(report.multiJurisdictionWinnerCount).toBe(7);
    expect(report.fullLabelCount).toBe(50);
    expect(report.explicitWriteInCount).toBe(12);
    expect(report.identityReviewCount).toBe(7);
    expect(report.noCandidateContestCount).toBe(5);
    expect(report.noCandidateWriteInWinnerCount).toBe(7);
    expect(report.underfilledContestCount).toBe(3);
    expect(report.underfilledWriteInWinnerCount).toBe(5);
    expect(report.deduplicatedCrossJurisdictionCount).toBe(1);
    expect(report.reopenedCorrectionCount).toBe(1);
    expect(report.currentHolderCredit).toBe(0);
    expect(new Set(report.winners.map((w) => w.requiresQualificationOrRoster))).toEqual(
      new Set([true]),
    );
    expect(new Set(report.winners.map((w) => w.currentHolderCredit))).toEqual(new Set([false]));

    // Tallies hold winners on identity-review & reopened contests while preserving named write-ins
    const tallies = iaJasperCertificatesToTallies(report);
    expect(tallies).toHaveLength(39);
    const kelloggMayor = tallies.find((t) => t.contestName === 'Mayor City of Kellogg');
    expect(kelloggMayor?.candidates[0]).toMatchObject({ name: 'Wi Kellogg Mayor', writeIn: true });
    const newtonMayor = tallies.find((t) => t.contestName === 'Mayor City of Newton');
    expect(newtonMayor?.holdWinner).toBe(true);
  });
});
