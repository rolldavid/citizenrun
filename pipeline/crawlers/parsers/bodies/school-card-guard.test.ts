import { describe, expect, it } from 'vitest';
import {
  checkCompleteMemberCardCoverage,
  computeSchoolBoardChangeHash,
  matchDistrictCandidateReferences,
  parseBoundedSchoolMemberCards,
} from './school-card-guard.ts';

describe('school-committee card coverage, inferred-size guard, and candidate references (CR-42)', () => {
  it('recovers 46 Massachusetts school-committee observations across 6 districts while dropping ex-officio mayors and holding spelling conflicts', () => {
    // 1. Westfield (6 elected + 1 ex-officio mayor dropped)
    const westfield = parseBoundedSchoolMemberCards([
      { locator: 'wf.0', heading: 'Alex Rivera', body: 'Vice Chair, Term ends 2027' },
      { locator: 'wf.1', heading: 'Jordan Patel', body: 'Member, Term ends 2027' },
      { locator: 'wf.2', heading: 'Morgan Chen', body: 'Member, Term ends 2029' },
      { locator: 'wf.3', heading: 'Taylor Brooks', body: 'Member, Term ends 2029' },
      { locator: 'wf.4', heading: 'Casey Nguyen', body: 'Member, Term ends 2027' },
      { locator: 'wf.5', heading: 'Riley Morales', body: 'Member, Term ends 2029' },
      { locator: 'wf.6', heading: 'Mayor Quinn Foster', body: 'Chair (Ex-Officio)' },
    ]);
    expect(westfield.members).toHaveLength(6);
    expect(westfield.held).toEqual([
      expect.objectContaining({ locator: 'wf.6', reason: 'ex_officio_mayor' }),
    ]);

    // 2. Holyoke (7 wards + 2 at-large = 9 elected; ex-officio mayor dropped)
    const holyoke = parseBoundedSchoolMemberCards([
      { locator: 'hy.0', heading: 'Alex Rivera', body: 'Ward 1, Term ends 2027' },
      { locator: 'hy.1', heading: 'Jordan Patel', body: 'Ward 2, Term ends 2027' },
      { locator: 'hy.2', heading: 'Morgan Chen', body: 'Ward 3, Term ends 2027' },
      { locator: 'hy.3', heading: 'Taylor Brooks', body: 'Ward 4, Term ends 2027' },
      { locator: 'hy.4', heading: 'Casey Nguyen', body: 'Ward 5, Term ends 2027' },
      { locator: 'hy.5', heading: 'Riley Morales', body: 'Ward 6, Term ends 2027' },
      { locator: 'hy.6', heading: 'Quinn Foster', body: 'Ward 7, Term ends 2027' },
      { locator: 'hy.7', heading: 'Avery Collins', body: 'At-Large, Term ends 2029' },
      { locator: 'hy.8', heading: 'Jamie Delgado', body: 'At-Large, Term ends 2029' },
      { locator: 'hy.9', heading: 'Devon Alvarez', body: 'Mayor, Ex Officio' },
    ]);
    expect(holyoke.members).toHaveLength(9);
    expect(holyoke.members.filter((m) => m.area === 'At-Large')).toHaveLength(2);
    expect(holyoke.held).toHaveLength(1);

    // 3. Belmont (6), 4. Plymouth (7), 5. Nashoba (11 across 3 constituent towns)
    const belmont = parseBoundedSchoolMemberCards(
      [
        'Alex Rivera',
        'Jordan Patel',
        'Morgan Chen',
        'Taylor Brooks',
        'Casey Nguyen',
        'Riley Morales',
      ].map((name, idx) => ({
        locator: `bm.${String(idx)}`,
        heading: name,
        body: idx === 0 ? 'Chair' : 'Member',
      })),
    );
    const plymouth = parseBoundedSchoolMemberCards(
      [
        'Alex Rivera',
        'Jordan Patel',
        'Morgan Chen',
        'Taylor Brooks',
        'Casey Nguyen',
        'Riley Morales',
        'Quinn Foster',
      ].map((name, idx) => ({
        locator: `pl.${String(idx)}`,
        heading: name,
        body: idx === 0 ? 'Chair, Term ends 2027' : 'Member, Term ends 2028',
      })),
    );
    const nashoba = parseBoundedSchoolMemberCards([
      { locator: 'nr.0', heading: 'Alex Rivera', body: 'Chair, Town of Bolton' },
      { locator: 'nr.1', heading: 'Jordan Patel', body: 'Member, Town of Bolton' },
      { locator: 'nr.2', heading: 'Morgan Chen', body: 'Member, Town of Bolton' },
      { locator: 'nr.3', heading: 'Taylor Brooks', body: 'Vice Chair, Town of Lancaster' },
      { locator: 'nr.4', heading: 'Casey Nguyen', body: 'Member, Town of Lancaster' },
      { locator: 'nr.5', heading: 'Riley Morales', body: 'Member, Town of Lancaster' },
      { locator: 'nr.6', heading: 'Quinn Foster', body: 'Member, Town of Stow' },
      { locator: 'nr.7', heading: 'Avery Collins', body: 'Member, Town of Stow' },
      { locator: 'nr.8', heading: 'Jamie Delgado', body: 'Member, Town of Stow' },
      { locator: 'nr.9', heading: 'Samira Vance', body: 'Member, Town of Stow' },
      { locator: 'nr.10', heading: 'Devon Alvarez', body: 'Member, Town of Stow' },
    ]);

    // 6. Franklin (6 clean + 1 caption-vs-list spelling conflict held = 7 observations)
    const franklin = parseBoundedSchoolMemberCards([
      { locator: 'fr.0', heading: 'Alex Rivera', caption: 'Alex Rivera', body: 'Chair' },
      { locator: 'fr.1', heading: 'Jordan Patel', caption: 'Jordan Patel', body: 'Vice Chair' },
      { locator: 'fr.2', heading: 'Morgan Chen', caption: 'Morgan Chen', body: 'Member' },
      { locator: 'fr.3', heading: 'Taylor Brooks', caption: 'Taylor Brooks', body: 'Member' },
      { locator: 'fr.4', heading: 'Casey Nguyen', caption: 'Casey Nguyen', body: 'Member' },
      { locator: 'fr.5', heading: 'Riley Morales', caption: 'Riley Morales', body: 'Member' },
      { locator: 'fr.6', heading: 'Quinn Foster', caption: 'Quin Forster', body: 'Member' },
    ]);

    expect(franklin.members).toHaveLength(6);
    expect(franklin.held).toEqual([
      expect.objectContaining({ locator: 'fr.6', reason: 'spelling_conflict_hold' }),
    ]);

    const totalMaObserved =
      westfield.members.length +
      holyoke.members.length +
      belmont.members.length +
      plymouth.members.length +
      nashoba.members.length +
      franklin.members.length +
      franklin.held.length;
    expect(totalMaObserved).toBe(46);
  });

  it('blocks a plausible odd 7-of-9 Wisconsin sublist from asserting size 7 or deleting seats and keeps projected HTML test-only', () => {
    // Middleton-Cross Plains has 9 published members across 5 multi-member areas.
    const incompleteOdd = checkCompleteMemberCardCoverage({
      blockMemberCount: 7,
      totalVisibleElectedCards: 9,
      officialSize: null,
      isProjectedHtml: false,
    });
    expect(incompleteOdd).toEqual({
      complete: false,
      canInferSize: false,
      inferredSize: null,
      allowSlotDeletion: false,
      reason: 'incomplete_sublist_blocked',
    });

    // Projected HTML is strictly a test signal and never certifies size.
    const projected = checkCompleteMemberCardCoverage({
      blockMemberCount: 9,
      totalVisibleElectedCards: 9,
      officialSize: 9,
      isProjectedHtml: true,
    });
    expect(projected).toMatchObject({
      canInferSize: false,
      inferredSize: null,
      reason: 'projected_html_test_only',
    });

    // Conflicting official size holds for reconciliation.
    const conflict = checkCompleteMemberCardCoverage({
      blockMemberCount: 7,
      totalVisibleElectedCards: 7,
      officialSize: 9,
      isProjectedHtml: false,
    });
    expect(conflict).toMatchObject({
      canInferSize: false,
      reason: 'size_conflict_hold',
    });

    // Full 9-of-9 live visible coverage agreeing with official size passes.
    const verified = checkCompleteMemberCardCoverage({
      blockMemberCount: 9,
      totalVisibleElectedCards: 9,
      officialSize: 9,
      isProjectedHtml: false,
    });
    expect(verified).toEqual({
      complete: true,
      canInferSize: true,
      inferredSize: 9,
      allowSlotDeletion: false,
      reason: 'complete_verified',
    });
  });

  it('drops student cards with dates, trailing staff cards, subcommittees, and photo/service-since years as term ends', () => {
    const res = parseBoundedSchoolMemberCards([
      {
        locator: 'c.0',
        heading: 'Alex Rivera',
        body: 'President, Area IV, Serving since 2018, Photo 2024',
        adjacentTermLine: 'Term Expires: April 2027',
      },
      {
        locator: 'c.1',
        heading: 'Jordan Patel',
        body: 'Vice President, Area IV, Member since 2020',
        adjacentTermLine: 'Term: 2024-2028',
      },
      // Duplicate caption should be collapsed into held
      {
        locator: 'c.2',
        heading: 'Alex Rivera',
        caption: 'Alex Rivera',
        body: 'President',
      },
      // Student card WITH dates must still be dropped (West Genesee / Lockport / Monroe-Woodbury / Roosevelt)
      {
        locator: 'c.3',
        heading: 'Skyler Kim',
        body: 'Student Representative (2026-2027)',
        adjacentTermLine: 'Term ends June 2027',
      },
      // Shiloh 8th staff card dropped
      {
        locator: 'c.4',
        heading: 'Harper Lin',
        body: 'Board Secretary / Superintendent Executive Assistant',
      },
      // Subcommittee heading terminates walk
      {
        locator: 'c.5',
        sectionHeading: 'Finance Subcommittee',
        heading: 'Rowan Becker',
        body: 'Committee Member',
      },
    ]);

    expect(res.members).toHaveLength(2);
    expect(res.members[0]).toMatchObject({
      name: 'Alex Rivera',
      area: 'Area IV',
      termStart: null,
      termEnd: '2027-04',
      termEndPrecision: 'month',
      serviceSince: '2018',
    });
    expect(res.members[1]).toMatchObject({
      name: 'Jordan Patel',
      area: 'Area IV',
      termStart: '2024',
      termEnd: '2028',
      termEndPrecision: 'year',
      serviceSince: '2020',
    });
    expect(res.held.map((h) => h.reason)).toEqual([
      'duplicate_caption',
      'student_card',
      'staff_or_nonmember',
      'subcommittee_or_stop_section',
    ]);
    expect(res.stoppedAtLocator).toBe('c.5');

    // Normalized change hash stays identical regardless of order or page bytes.
    expect(computeSchoolBoardChangeHash([...res.members].reverse())).toBe(res.changeHash);
  });

  it('matches three Port Washington-Saukville incumbent candidate references separately without inferring certification or copying past editions forward', () => {
    const matched = matchDistrictCandidateReferences({
      targetCycleYear: 2027,
      currentBoardNames: [
        'Alex Rivera',
        'Jordan Patel',
        'Morgan Chen',
        'Taylor Brooks',
        'Casey Nguyen',
        'Riley Morales',
        'Quinn Foster',
        'Avery Collins',
        'Jamie Delgado',
      ],
      candidates: [
        {
          candidateName: 'Alex Rivera',
          seatOrAreaLabel: 'City of Port Washington',
          electionCycleYear: 2027,
          sourceUrl: 'https://www.pwssd.k12.wi.us/o/pwssd/page/elections',
          locator: 'page.2 / line 3',
        },
        {
          candidateName: 'Jordan Patel',
          seatOrAreaLabel: 'City of Port Washington',
          electionCycleYear: 2027,
          sourceUrl: 'https://www.pwssd.k12.wi.us/o/pwssd/page/elections',
          locator: 'page.2 / line 4',
        },
        {
          candidateName: 'Morgan Chen',
          seatOrAreaLabel: 'Village of Saukville',
          electionCycleYear: 2027,
          sourceUrl: 'https://www.pwssd.k12.wi.us/o/pwssd/page/elections',
          locator: 'page.2 / line 5',
        },
        // Past 2026 notice must stay held and never carry forward into 2027
        {
          candidateName: 'Taylor Brooks',
          seatOrAreaLabel: 'Three-year term starting July 2026',
          electionCycleYear: 2026,
          sourceUrl: 'https://www.mw.k12.ny.us/page/boe-candidate-information/',
          locator: 'page.1.0.1 / line 2',
        },
      ],
    });

    expect(matched.slice(0, 3)).toEqual([
      expect.objectContaining({
        candidateName: 'Alex Rivera',
        seatOrAreaLabel: 'City of Port Washington',
        isIncumbentMatch: true,
        status: 'observed_candidacy_only',
        impliesCertification: false,
        impliesVictory: false,
      }),
      expect.objectContaining({
        candidateName: 'Jordan Patel',
        seatOrAreaLabel: 'City of Port Washington',
        isIncumbentMatch: true,
        status: 'observed_candidacy_only',
      }),
      expect.objectContaining({
        candidateName: 'Morgan Chen',
        seatOrAreaLabel: 'Village of Saukville',
        isIncumbentMatch: true,
        status: 'observed_candidacy_only',
      }),
    ]);
    expect(matched[3]).toMatchObject({
      candidateName: 'Taylor Brooks',
      status: 'held_past_edition',
      isIncumbentMatch: false,
    });
  });
});
