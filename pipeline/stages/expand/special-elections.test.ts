import { BElectionSchema, BFilingTrackSchema } from '@citizenrun/shared';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import { loadSpecialElections } from '../../lib/data-files.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { deadlinesState } from '../deadlines/deadlines-state.ts';
import {
  buildSpecialElections,
  buildSpecialFilingTracks,
  matchSpecialElectionRef,
} from './special-elections.ts';

describe('verified 2027 special elections', () => {
  it('loads all 75 verified 2027 special elections from data/special-elections.yaml', async () => {
    const entries = await loadSpecialElections();
    expect(entries).toHaveLength(75);

    const byState = new Map<string, number>();
    for (const entry of entries) {
      byState.set(entry.state, (byState.get(entry.state) ?? 0) + 1);
      expect(entry.source_url.startsWith('https://')).toBe(true);
      expect(entry.election_date.startsWith('2027-')).toBe(true);
      expect(entry.filing.length).toBeGreaterThanOrEqual(1);
    }
    expect(Object.fromEntries([...byState.entries()].sort())).toEqual({
      CA: 11,
      DC: 2,
      FL: 5,
      LA: 7,
      MA: 1,
      ME: 1,
      MN: 1,
      MO: 1,
      MS: 4,
      ND: 1,
      SC: 20,
      TX: 1,
      VA: 17,
      WI: 3,
    });
  });

  it('emits clean special BElection rows for LA, DC, CA, and VA without duplicating regular elections', async () => {
    const entries = await loadSpecialElections();
    const laSenate22 = officeRef('la-state-senate-district-22', {
      origin: 's02-known',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:LA',
      jurisdiction_kind: 'state',
      district_key: 'tiger:sldu:22022',
      template_key: null,
    });
    const laExistingRegular: BElection = BElectionSchema.parse({
      source_key: 'la-state-senate-district-22|2027-10-09|primary|',
      office_key: 'la-state-senate-district-22',
      election_date: '2027-10-09',
      kind: 'primary',
      party: null,
      turnout_class: 'odd_year_statewide',
      deadline_conflict: null,
      elects_outright: true,
      field_meta: {},
    });

    const laBuilt = buildSpecialElections({
      state: 'LA',
      entries,
      refs: [laSenate22],
      offices: [{ slug: laSenate22.slug, title: 'Louisiana State Senate, District 22' }],
      units: [{ key: 'state:LA', name: 'Louisiana', kind: 'state' }],
      existingElections: [laExistingRegular],
    });
    expect(laBuilt.matched).toBe(1);
    expect(laBuilt.unmatched).toBe(6);
    expect(laBuilt.skippedDuplicate).toBe(0);
    expect(laBuilt.elections).toHaveLength(1);
    expect(laBuilt.elections[0]).toMatchObject({
      source_key: 'la-state-senate-district-22|2027-03-13|special|',
      office_key: 'la-state-senate-district-22',
      election_date: '2027-03-13',
      kind: 'special',
      party: null,
      turnout_class: 'standalone_local',
      elects_outright: true,
    });

    // Running again with the special election already present skips duplicates cleanly.
    const laSecond = buildSpecialElections({
      state: 'LA',
      entries,
      refs: [laSenate22],
      offices: [{ slug: laSenate22.slug, title: 'Louisiana State Senate, District 22' }],
      units: [{ key: 'state:LA', name: 'Louisiana', kind: 'state' }],
      existingElections: [laExistingRegular, ...laBuilt.elections],
    });
    expect(laSecond.elections).toHaveLength(0);
    expect(laSecond.skippedDuplicate).toBe(1);
  });

  it('matches San Diego District 5 by template_key, jurisdiction_name, and seat_label and fails closed on ambiguity', async () => {
    const entries = await loadSpecialElections();
    const sdD5 = officeRef('ca-san-diego-city-council-district-5', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:060530',
      jurisdiction_kind: 'city',
      district_key: 'ward:0666000:district-5',
      template_key: 'san-diego-city-council-member',
    });
    const sdD6 = officeRef('ca-san-diego-city-council-district-6', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:060530',
      jurisdiction_kind: 'city',
      district_key: 'ward:0666000:district-6',
      template_key: 'san-diego-city-council-member',
    });

    const built = buildSpecialElections({
      state: 'CA',
      entries,
      refs: [sdD5, sdD6],
      offices: [
        { slug: sdD5.slug, title: 'San Diego City Council Member, District 5' },
        { slug: sdD6.slug, title: 'San Diego City Council Member, District 6' },
      ],
      units: [{ key: 'census:060530', name: 'San Diego city', kind: 'city' }],
      existingElections: [],
    });
    expect(built.elections).toHaveLength(1);
    expect(built.elections[0]?.office_key).toBe(sdD5.slug);
    expect(built.elections[0]?.election_date).toBe('2027-03-30');
    expect(built.elections[0]?.kind).toBe('special');

    // Ambiguous duplicate refs fail closed and return null.
    const sdEntry = entries.find((e) => e.id === 'ca-2027-san-diego-council-d5');
    if (!sdEntry) throw new Error('missing San Diego special entry');
    const ambiguous = matchSpecialElectionRef(
      sdEntry,
      [sdD5, { ...sdD5, slug: 'ca-san-diego-city-council-district-5-dup' }],
      new Map([
        [sdD5.slug, { slug: sdD5.slug, title: 'San Diego City Council Member, District 5' }],
        [
          'ca-san-diego-city-council-district-5-dup',
          {
            slug: 'ca-san-diego-city-council-district-5-dup',
            title: 'San Diego City Council Member, District 5',
          },
        ],
      ]),
      new Map([['census:060530', { key: 'census:060530', name: 'San Diego city', kind: 'city' }]]),
    );
    expect(ambiguous).toBeNull();
  });

  it('emits distinct March and November special elections for Purcellville VA without duplicating regular elections', async () => {
    const entries = await loadSpecialElections();
    const purcellville = officeRef('va-purcellville-town-council', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:510999',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5165008',
      schedule: null,
      track_set: null,
    });
    const regularNov: BElection = BElectionSchema.parse({
      source_key: 'va-purcellville-town-council|2027-11-02|general|',
      office_key: purcellville.slug,
      election_date: '2027-11-02',
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_general',
      deadline_conflict: null,
      elects_outright: true,
      field_meta: {},
    });

    const built = buildSpecialElections({
      state: 'VA',
      entries,
      refs: [purcellville],
      offices: [{ slug: purcellville.slug, title: 'Purcellville Town Council' }],
      units: [{ key: 'census:510999', name: 'Purcellville town', kind: 'city' }],
      existingElections: [regularNov],
    });
    expect(built.elections.map((e) => [e.source_key, e.election_date, e.kind])).toEqual([
      ['va-purcellville-town-council|2027-03-09|special|', '2027-03-09', 'special'],
      ['va-purcellville-town-council|2027-11-02|special|', '2027-11-02', 'special'],
    ]);

    // Stage 5 deadlines emits verified special filing tracks even for unscheduled local refs.
    const stage5 = deadlinesState({
      state: 'VA',
      today: '2026-12-24',
      now: new Date('2026-12-24T12:00:00.000Z'),
      elections: [...built.elections],
      refs: [purcellville],
      placeholders: new Set(),
      rules: ZZ_RULES,
      newestRetrievedOn: '2026-12-24',
      specialElections: entries,
    });
    expect(stage5.counts['ref_unscheduled']).toBe(0);
    expect(stage5.counts['rule_implausible']).toBe(0);
    expect(stage5.tracks).toHaveLength(2);
    expect(stage5.tracks.map((t) => [t.election_key, t.closes_on, t.track])).toEqual([
      ['va-purcellville-town-council|2027-03-09|special|', '2027-01-08', 'nonpartisan'],
      ['va-purcellville-town-council|2027-11-02|special|', '2027-08-13', 'nonpartisan'],
    ]);
    for (const track of stage5.tracks) {
      expect(BFilingTrackSchema.parse(track)).toEqual(track);
    }
  });

  it('builds verified DC special filing tracks with closing times and signature counts and skips duplicate track keys', async () => {
    const entries = await loadSpecialElections();
    const ward4 = officeRef('dc-council-ward-4', {
      origin: 's02-known',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:DC',
      jurisdiction_kind: 'state',
      district_key: 'tiger:sldu:11004',
      template_key: null,
    });
    const atLarge = officeRef('dc-council-at-large', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:DC',
      jurisdiction_kind: 'state',
      district_key: 'tiger:state:11',
      template_key: 'council-at-large',
    });

    const built = buildSpecialElections({
      state: 'DC',
      entries,
      refs: [ward4, atLarge],
      offices: [
        { slug: ward4.slug, title: 'Council member, Ward 4' },
        { slug: atLarge.slug, title: 'Council member, At-Large' },
      ],
      units: [{ key: 'state:DC', name: 'District of Columbia', kind: 'state' }],
      existingElections: [],
    });
    expect(built.elections).toHaveLength(2);

    const trackResult = buildSpecialFilingTracks({
      state: 'DC',
      entries,
      elections: built.elections,
      existingTrackKeys: new Set(),
    });
    expect(trackResult.implausible).toEqual([]);
    expect(trackResult.matchedElections).toBe(2);
    expect(trackResult.tracks).toHaveLength(2);
    expect(
      trackResult.tracks.map((t) => [
        t.election_key,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.signatures,
      ]),
    ).toEqual([
      ['dc-council-ward-4|2027-04-06|special|', '2026-12-04', '2027-01-06', '17:00', 500],
      ['dc-council-at-large|2027-04-06|special|', '2026-11-16', '2027-01-06', '17:00', 3000],
    ]);
    const dcEntries = entries.filter((e) => e.state === 'DC');
    expect(dcEntries.map((e) => [e.id, e.term_end])).toEqual([
      ['dc-2027-council-ward-4', '2029-01-02'],
      ['dc-2027-council-at-large', '2029-01-02'],
    ]);

    // Pre-existing track keys are never duplicated.
    const deduped = buildSpecialFilingTracks({
      state: 'DC',
      entries,
      elections: built.elections,
      existingTrackKeys: new Set(trackResult.tracks.map((t) => t.source_key)),
    });
    expect(deduped.tracks).toHaveLength(0);
  });

  it('builds verified WI, FL, MN, MO, and ND municipal special elections and January filing deadlines', async () => {
    const entries = await loadSpecialElections();

    const wauwatosaD6 = officeRef('wi-wauwatosa-common-council-district-6', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:225872',
      jurisdiction_kind: 'city',
      district_key: 'ward:5584675:district-6',
      template_key: 'wi-muni-city-alderpersons',
    });
    const waukeshaJudge = officeRef('wi-waukesha-municipal-judge', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'census:184097',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5584250',
    });
    const wausauD9 = officeRef('wi-wausau-common-council-district-9', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:177181',
      jurisdiction_kind: 'city',
      district_key: 'ward:5584475:district-9',
      template_key: 'wi-muni-city-alderpersons',
    });

    const wiBuilt = buildSpecialElections({
      state: 'WI',
      entries,
      refs: [wauwatosaD6, waukeshaJudge, wausauD9],
      offices: [
        { slug: wauwatosaD6.slug, title: 'Wauwatosa Common Council, District 6' },
        { slug: waukeshaJudge.slug, title: 'Waukesha Municipal Judge' },
        { slug: wausauD9.slug, title: 'Wausau Common Council, District 9' },
      ],
      units: [
        { key: 'census:225872', name: 'Wauwatosa city', kind: 'city' },
        { key: 'census:184097', name: 'Waukesha city', kind: 'city' },
        { key: 'census:177181', name: 'Wausau city', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(wiBuilt.matched).toBe(3);
    expect(wiBuilt.unmatched).toBe(0);
    expect(wiBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['wi-wauwatosa-common-council-district-6', '2027-04-06'],
      ['wi-waukesha-municipal-judge', '2027-04-06'],
      ['wi-wausau-common-council-district-9', '2027-04-06'],
    ]);

    const wiTracks = buildSpecialFilingTracks({
      state: 'WI',
      entries,
      elections: wiBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(wiTracks.implausible).toEqual([]);
    expect(wiTracks.tracks.map((t) => [t.election_key, t.closes_on, t.closes_time])).toEqual([
      ['wi-wauwatosa-common-council-district-6|2027-04-06|special|', '2027-01-05', '17:00'],
      ['wi-waukesha-municipal-judge|2027-04-06|special|', '2027-01-05', '17:00'],
      ['wi-wausau-common-council-district-9|2027-04-06|special|', '2027-01-05', null],
    ]);

    const howeySeat4 = officeRef('fl-howey-in-the-hills-town-council-seat-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161644',
      jurisdiction_kind: 'city',
      district_key: 'ward:1232700:seat-4',
    });
    const flBuilt = buildSpecialElections({
      state: 'FL',
      entries,
      refs: [howeySeat4],
      offices: [{ slug: howeySeat4.slug, title: 'Howey-in-the-Hills Town Council, Seat 4' }],
      units: [{ key: 'census:161644', name: 'Howey-in-the-Hills town', kind: 'city' }],
      existingElections: [],
    });
    expect(flBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['fl-howey-in-the-hills-town-council-seat-4', '2027-02-16'],
    ]);
    const flTracks = buildSpecialFilingTracks({
      state: 'FL',
      entries,
      elections: flBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(flTracks.tracks.map((t) => [t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['2027-01-04', '2027-01-08', '12:00'],
    ]);

    const stPaulW2 = officeRef('mn-st-paul-council-ward-2', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:167605',
      jurisdiction_kind: 'city',
      district_key: 'ward:2758000:ward-2',
    });
    const mnBuilt = buildSpecialElections({
      state: 'MN',
      entries,
      refs: [stPaulW2],
      offices: [{ slug: stPaulW2.slug, title: 'St. Paul Council, Ward 2' }],
      units: [{ key: 'census:167605', name: 'St. Paul city', kind: 'city' }],
      existingElections: [],
    });
    expect(mnBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['mn-st-paul-council-ward-2', '2027-11-02'],
    ]);

    const independenceD1 = officeRef('mo-independence-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:129515',
      jurisdiction_kind: 'city',
      district_key: 'ward:2935000:district-1',
    });
    const moBuilt = buildSpecialElections({
      state: 'MO',
      entries,
      refs: [independenceD1],
      offices: [{ slug: independenceD1.slug, title: 'Independence City Council, District 1' }],
      units: [{ key: 'census:129515', name: 'Independence city', kind: 'city' }],
      existingElections: [],
    });
    expect(moBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['mo-independence-city-council-district-1', '2027-04-06'],
    ]);

    const mandanComm = officeRef('nd-mandan-governing-body', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:171426',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:3849900',
    });
    const ndBuilt = buildSpecialElections({
      state: 'ND',
      entries,
      refs: [mandanComm],
      offices: [{ slug: mandanComm.slug, title: 'Mandan Governing Body' }],
      units: [{ key: 'census:171426', name: 'Mandan city', kind: 'city' }],
      existingElections: [],
    });
    expect(ndBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['nd-mandan-governing-body', '2027-02-16'],
    ]);
    const ndTracks = buildSpecialFilingTracks({
      state: 'ND',
      entries,
      elections: ndBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(ndTracks.tracks.map((t) => [t.closes_on, t.closes_time])).toEqual([
      ['2026-12-14', '16:00'],
    ]);
  });

  it('builds verified Mississippi 2027 judicial special elections and SB 2001 Supreme Court filing window', async () => {
    const entries = await loadSpecialElections();
    const supremeD2 = officeRef('ms-supreme-court-justice-district-2', {
      office_type_id: 'state-appellate-judge',
      jurisdiction_key: 'state:MS',
      jurisdiction_kind: 'state',
      district_key: 'county_union:MS:court-supreme-district-2',
      template_key: 'supreme-court-justice-district-2',
    });
    const chancery51 = officeRef('ms-chancellor-district-5-subdistrict-5-1', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:MS',
      jurisdiction_kind: 'state',
      district_key: 'parent_fallback:state:MS:chancery-subdistrict-5-1',
      template_key: 'chancellor-district-5',
    });
    const chancery52 = officeRef('ms-chancellor-district-5-subdistrict-5-2', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:MS',
      jurisdiction_kind: 'state',
      district_key: 'parent_fallback:state:MS:chancery-subdistrict-5-2',
      template_key: 'chancellor-district-5',
    });
    const desotoJudge = officeRef('ms-desoto-county-court-judge', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'census:168566',
      jurisdiction_kind: 'county',
      district_key: 'tiger:county:28033',
      template_key: 'county-court-judge-desoto',
    });

    const built = buildSpecialElections({
      state: 'MS',
      entries,
      refs: [supremeD2, chancery51, chancery52, desotoJudge],
      offices: [
        {
          slug: supremeD2.slug,
          title: 'Justice of the Supreme Court of Mississippi, Second District',
        },
        {
          slug: chancery51.slug,
          title: 'Chancellor of the Fifth Chancery Court District, Chancery Subdistrict 5-1',
        },
        {
          slug: chancery52.slug,
          title: 'Chancellor of the Fifth Chancery Court District, Chancery Subdistrict 5-2',
        },
        { slug: desotoJudge.slug, title: 'Judge of the County Court of DeSoto County' },
      ],
      units: [
        { key: 'state:MS', name: 'Mississippi', kind: 'state' },
        { key: 'census:168566', name: 'DeSoto County', kind: 'county' },
      ],
      existingElections: [],
    });
    expect(built.matched).toBe(3);
    expect(built.unmatched).toBe(1); // ms-2027-senate-33 not in judicial refs
    expect(
      built.elections.map((e) => [e.office_key, e.election_date, e.kind, e.elects_outright]),
    ).toEqual([
      [supremeD2.slug, '2027-11-02', 'special', false],
      [chancery51.slug, '2027-11-02', 'special', false],
      [desotoJudge.slug, '2027-11-02', 'special', false],
    ]);

    const tracks = buildSpecialFilingTracks({
      state: 'MS',
      entries,
      elections: built.elections,
      existingTrackKeys: new Set(),
    });
    expect(tracks.implausible).toEqual([]);
    expect(tracks.matchedElections).toBe(3);
    expect(
      tracks.tracks.map((t) => [
        t.election_key,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.fee_cents,
        t.where_to_file,
      ]),
    ).toEqual([
      [
        `${supremeD2.slug}|2027-11-02|special|`,
        '2027-01-01',
        '2027-01-29',
        '17:00',
        20000,
        'State Board of Election Commissioners',
      ],
      [
        `${chancery51.slug}|2027-11-02|special|`,
        null,
        null,
        null,
        10000,
        'State Board of Election Commissioners',
      ],
      [
        `${desotoJudge.slug}|2027-11-02|special|`,
        null,
        null,
        null,
        10000,
        'DeSoto County Circuit Clerk',
      ],
    ]);
  });

  it('builds verified Attleboro MA, Liberty SC Mayor, and five California spring 2027 city elections', async () => {
    const entries = await loadSpecialElections();

    const attleboroSchool = officeRef('ma-attleboro-school-committee-at-large', {
      office_type_id: 'school-board',
      jurisdiction_key: 'census:2502690',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:2502690',
    });
    const maBuilt = buildSpecialElections({
      state: 'MA',
      entries,
      refs: [attleboroSchool],
      offices: [{ slug: attleboroSchool.slug, title: 'Attleboro School Committee, At-Large' }],
      units: [{ key: 'census:2502690', name: 'Attleboro city', kind: 'city' }],
      existingElections: [],
    });
    expect(maBuilt.matched).toBe(1);
    expect(maBuilt.elections[0]).toMatchObject({
      office_key: attleboroSchool.slug,
      election_date: '2027-03-02',
      kind: 'special',
    });
    const maTracks = buildSpecialFilingTracks({
      state: 'MA',
      entries,
      elections: maBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(maTracks.tracks.map((t) => [t.opens_on, t.closes_on, t.closes_time])).toEqual([
      ['2026-12-22', '2027-01-12', '17:00'],
    ]);

    const libertyMayor = officeRef('sc-liberty-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:4541470',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4541470',
    });
    const scBuilt = buildSpecialElections({
      state: 'SC',
      entries,
      refs: [libertyMayor],
      offices: [{ slug: libertyMayor.slug, title: 'Mayor of Liberty' }],
      units: [{ key: 'census:4541470', name: 'Liberty city', kind: 'city' }],
      existingElections: [],
    });
    expect(scBuilt.matched).toBe(1);
    const scTracks = buildSpecialFilingTracks({
      state: 'SC',
      entries,
      elections: scBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(scTracks.tracks.map((t) => [t.opens_on, t.closes_on, t.fee_cents])).toEqual([
      ['2026-12-18', '2026-12-28', 5000],
    ]);

    const caSpring = entries.filter(
      (e) => e.state === 'CA' && e.id !== 'ca-2027-san-diego-council-d5',
    );
    expect(caSpring).toHaveLength(10);
    expect(caSpring.reduce((sum, e) => sum + (e.seats ?? 0), 0)).toBe(13);
    const cerritos = officeRef('ca-cerritos-city-council', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0612552',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0612552',
    });
    const inglewoodMayor = officeRef('ca-inglewood-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:0636546',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0636546',
    });
    const inglewoodD1 = officeRef('ca-inglewood-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0636546',
      jurisdiction_kind: 'city',
      district_key: 'ward:0636546:district-1',
    });
    const vernon = officeRef('ca-vernon-city-council', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0682422',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0682422',
    });
    const industry = officeRef('ca-industry-city-council', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0636490',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0636490',
    });
    const caBuilt = buildSpecialElections({
      state: 'CA',
      entries,
      refs: [cerritos, inglewoodMayor, inglewoodD1, vernon, industry],
      offices: [
        { slug: cerritos.slug, title: 'Cerritos City Council' },
        { slug: inglewoodMayor.slug, title: 'Inglewood Mayor' },
        { slug: inglewoodD1.slug, title: 'Inglewood City Council, District 1' },
        { slug: vernon.slug, title: 'Vernon City Council' },
        { slug: industry.slug, title: 'Industry City Council' },
      ],
      units: [
        { key: 'census:0612552', name: 'Cerritos city', kind: 'city' },
        { key: 'census:0636546', name: 'Inglewood city', kind: 'city' },
        { key: 'census:0682422', name: 'Vernon city', kind: 'city' },
        { key: 'census:0636490', name: 'Industry city', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(caBuilt.matched).toBe(5);
    expect(caBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      [cerritos.slug, '2027-03-02'],
      [inglewoodMayor.slug, '2027-03-02'],
      [inglewoodD1.slug, '2027-03-02'],
      [vernon.slug, '2027-04-13'],
      [industry.slug, '2027-06-08'],
    ]);
  });
});
