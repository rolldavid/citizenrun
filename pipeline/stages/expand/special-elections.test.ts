import { BElectionSchema, BFilingTrackSchema, BOfficeSchema } from '@citizenrun/shared';
import type { BElection } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { officeRef } from '../../bundle/testing/rows.ts';
import { loadSpecialElections } from '../../lib/data-files.ts';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { deadlinesState } from '../deadlines/deadlines-state.ts';
import {
  applySeatsUpNext,
  buildSpecialElections,
  buildSpecialFilingTracks,
  matchSpecialElectionRef,
} from './special-elections.ts';

describe('verified special elections and dated city votes', () => {
  it('loads all 215 verified elections and vacancy notices from data/special-elections.yaml with valid kind values', async () => {
    const entries = await loadSpecialElections();
    expect(entries).toHaveLength(215);

    const byState = new Map<string, number>();
    const byKind = new Map<string, number>();
    for (const entry of entries) {
      byState.set(entry.state, (byState.get(entry.state) ?? 0) + 1);
      byKind.set(entry.kind, (byKind.get(entry.kind) ?? 0) + 1);
      expect(entry.source_url.startsWith('https://')).toBe(true);
      if (entry.election_date !== null) {
        expect(entry.election_date).toMatch(/^20(?:27|28|29|30)-/);
      } else {
        expect(entry.filing.length).toBeGreaterThanOrEqual(1);
        expect(entry.filing.some((f) => f.closes_on !== null || f.petition_due !== null)).toBe(
          true,
        );
      }
    }
    expect(Object.fromEntries([...byState.entries()].sort())).toEqual({
      AK: 3,
      CA: 40,
      CO: 28,
      DC: 2,
      FL: 44,
      GA: 2,
      IL: 3,
      LA: 7,
      MA: 4,
      ME: 1,
      MN: 2,
      MO: 6,
      MS: 4,
      ND: 1,
      NV: 1,
      RI: 1,
      SC: 25,
      TN: 4,
      TX: 7,
      VA: 17,
      WA: 10,
      WI: 3,
    });
    expect(Object.fromEntries([...byKind.entries()].sort())).toEqual({
      general: 104,
      primary: 18,
      special: 93,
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
    expect(laBuilt.elections).toHaveLength(2);
    expect(laBuilt.elections[0]).toMatchObject({
      source_key: 'la-state-senate-district-22|2027-03-13|special|',
      office_key: 'la-state-senate-district-22',
      election_date: '2027-03-13',
      kind: 'special',
      party: null,
      turnout_class: 'standalone_local',
      elects_outright: true,
    });
    expect(laBuilt.elections[1]).toMatchObject({
      source_key: 'la-state-senate-district-22|2027-02-06|primary|',
      office_key: 'la-state-senate-district-22',
      election_date: '2027-02-06',
      kind: 'primary',
      party: null,
      turnout_class: 'odd_year_general',
      elects_outright: true,
    });

    // Running again with the special and primary elections already present skips duplicates cleanly.
    const laSecond = buildSpecialElections({
      state: 'LA',
      entries,
      refs: [laSenate22],
      offices: [{ slug: laSenate22.slug, title: 'Louisiana State Senate, District 22' }],
      units: [{ key: 'state:LA', name: 'Louisiana', kind: 'state' }],
      existingElections: [laExistingRegular, ...laBuilt.elections],
    });
    expect(laSecond.elections).toHaveLength(0);
    expect(laSecond.skippedDuplicate).toBe(2);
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
    expect(wiBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      ['wi-wauwatosa-common-council-district-6', '2027-04-06', 'special'],
      ['wi-waukesha-municipal-judge', '2027-04-06', 'special'],
      ['wi-wausau-common-council-district-9', '2027-04-06', 'special'],
      ['wi-wauwatosa-common-council-district-6', '2027-02-16', 'primary'],
      ['wi-waukesha-municipal-judge', '2027-02-16', 'primary'],
      ['wi-wausau-common-council-district-9', '2027-02-16', 'primary'],
    ]);
    for (const primaryRow of wiBuilt.elections.filter((e) => e.kind === 'primary')) {
      expect(primaryRow.elects_outright).toBe(false);
      expect(primaryRow.field_meta['election_date']?.confidence).toBe('low');
      expect(primaryRow.field_meta['election_date']?.quote).toMatch(/if needed/iu);
    }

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
      ['wi-wauwatosa-common-council-district-6|2027-02-16|primary|', '2027-01-05', '17:00'],
      ['wi-waukesha-municipal-judge|2027-02-16|primary|', '2027-01-05', '17:00'],
      ['wi-wausau-common-council-district-9|2027-02-16|primary|', '2027-01-05', null],
    ]);

    const howeySeat4 = officeRef('fl-howey-in-the-hills-town-council-seat-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161644',
      jurisdiction_kind: 'city',
      district_key: 'ward:1232700:seat-4',
    });
    const minneolaSeat4 = officeRef('fl-minneola-city-council-seat-4', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161651',
      jurisdiction_kind: 'city',
      district_key: 'ward:1245950:seat-4',
    });
    const dundeeSeat3 = officeRef('fl-dundee-town-commission-seat-3', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161621',
      jurisdiction_kind: 'city',
      district_key: 'ward:1218550:seat-3',
    });
    const wilfordSeat1 = officeRef('fl-wilford-preserve-cdd-seat-1', {
      office_type_id: 'special-district-other',
      jurisdiction_key: 'census:169999',
      jurisdiction_kind: 'special_district',
      district_key: 'ward:1299999:seat-1',
    });
    const flBuilt = buildSpecialElections({
      state: 'FL',
      entries,
      refs: [howeySeat4, minneolaSeat4, dundeeSeat3, wilfordSeat1],
      offices: [
        { slug: howeySeat4.slug, title: 'Howey-in-the-Hills Town Council, Seat 4' },
        { slug: minneolaSeat4.slug, title: 'Minneola City Council, Seat 4' },
        { slug: dundeeSeat3.slug, title: 'Dundee Town Commission, Seat 3' },
        {
          slug: wilfordSeat1.slug,
          title: 'Wilford Preserve Community Development District, Seat 1',
        },
      ],
      units: [
        { key: 'census:161644', name: 'Howey-in-the-Hills town', kind: 'city' },
        { key: 'census:161651', name: 'Minneola city', kind: 'city' },
        { key: 'census:161621', name: 'Dundee town', kind: 'city' },
        {
          key: 'census:169999',
          name: 'Wilford Preserve Community Development District',
          kind: 'special_district',
        },
      ],
      existingElections: [],
    });
    expect(flBuilt.elections.map((e) => [e.office_key, e.election_date])).toEqual([
      ['fl-howey-in-the-hills-town-council-seat-4', '2027-02-16'],
      ['fl-minneola-city-council-seat-4', '2027-01-12'],
      ['fl-dundee-town-commission-seat-3', '2027-03-09'],
      ['fl-wilford-preserve-cdd-seat-1', '2027-02-09'],
    ]);
    const flTracks = buildSpecialFilingTracks({
      state: 'FL',
      entries,
      elections: flBuilt.elections,
      existingTrackKeys: new Set(),
    });
    expect(
      flTracks.tracks.map((t) => [
        t.election_key,
        t.opens_on,
        t.closes_on,
        t.closes_time,
        t.signatures,
      ]),
    ).toEqual([
      [
        'fl-howey-in-the-hills-town-council-seat-4|2027-02-16|special|',
        '2027-01-04',
        '2027-01-08',
        '12:00',
        25,
      ],
      ['fl-minneola-city-council-seat-4|2027-01-12|special|', null, null, null, null],
      ['fl-dundee-town-commission-seat-3|2027-03-09|special|', null, null, null, null],
      [
        'fl-wilford-preserve-cdd-seat-1|2027-02-09|special|',
        '2026-12-28',
        '2026-12-30',
        '12:00',
        null,
      ],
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
    expect(
      moBuilt.elections.map((e) => [e.office_key, e.election_date, e.elects_outright]),
    ).toEqual([
      ['mo-independence-city-council-district-1', '2027-04-06', true],
      ['mo-independence-city-council-district-1', '2027-02-02', false],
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

  it('places all 10 previously-unplaced SC and VA special elections (incl. Pageland Dec 28) with zero unmatched and supports board-level seat notes', async () => {
    const entries = await loadSpecialElections();

    const scTargetIds = [
      'sc-2027-pageland-town-council-d5',
      'sc-2027-hilltop-fire-district',
      'sc-2027-school-board-district-3',
      'sc-2027-saluda-county-council-d2',
    ];
    const scEntries = entries.filter((e) => scTargetIds.includes(e.id));
    expect(scEntries).toHaveLength(4);

    const scRefs = [
      officeRef('sc-pageland-town-municipal-council', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:450001',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:4554025',
      }),
      officeRef('sc-hilltop-area-fire-district-board', {
        office_type_id: 'fire-district-board',
        jurisdiction_key: 'census:450002',
        jurisdiction_kind: 'special_district',
        district_key: 'tiger:county:45083',
      }),
      officeRef('sc-bamberg-county-school-district', {
        office_type_id: 'school-board',
        jurisdiction_key: 'census:450003',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:4500870',
      }),
      officeRef('sc-saluda-county-council', {
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:450004',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:45081',
      }),
    ];
    const scBuilt = buildSpecialElections({
      state: 'SC',
      entries: scEntries,
      refs: scRefs,
      offices: [
        { slug: 'sc-pageland-town-municipal-council', title: 'Pageland town Municipal Council' },
        { slug: 'sc-hilltop-area-fire-district-board', title: 'Hilltop Area Fire District Board' },
        { slug: 'sc-bamberg-county-school-district', title: 'Bamberg County School District' },
        { slug: 'sc-saluda-county-council', title: 'Saluda County Council' },
      ],
      units: [
        { key: 'census:450001', name: 'Pageland town', kind: 'city' },
        { key: 'census:450002', name: 'Hilltop Area Fire District', kind: 'special_district' },
        { key: 'census:450003', name: 'Bamberg County School District', kind: 'school_district' },
        { key: 'census:450004', name: 'Saluda County', kind: 'county' },
      ],
      existingElections: [],
    });
    expect(scBuilt.matched).toBe(4);
    expect(scBuilt.unmatched).toBe(0);
    expect(scBuilt.unmatchedIds).toEqual([]);
    expect(scBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      ['sc-hilltop-area-fire-district-board', '2027-01-26', 'special'],
      ['sc-bamberg-county-school-district', '2027-01-26', 'special'],
      ['sc-pageland-town-municipal-council', '2027-04-06', 'special'],
      ['sc-saluda-county-council', '2027-04-06', 'special'],
      ['sc-saluda-county-council', '2027-01-26', 'primary'],
    ]);

    // Verify Pageland SC Dec 28 filing track is emitted cleanly.
    const scTracks = buildSpecialFilingTracks({
      state: 'SC',
      entries: scEntries,
      elections: scBuilt.elections,
      existingTrackKeys: new Set(),
      refs: scRefs,
    });
    expect(scTracks.implausible).toEqual([]);
    const pagelandTrack = scTracks.tracks.find((t) =>
      t.election_key.startsWith('sc-pageland-town-municipal-council|'),
    );
    expect(pagelandTrack).toMatchObject({
      opens_on: '2026-12-18',
      closes_on: '2026-12-28',
      closes_time: '12:00',
    });

    // Also verify board-level seat_label matching works even WITHOUT office_slug when one board ref exists.
    const pagelandEntry = scEntries.find((e) => e.id === 'sc-2027-pageland-town-council-d5');
    if (pagelandEntry === undefined) throw new Error('missing Pageland SC entry');
    const pagelandNoSlug = {
      ...pagelandEntry,
      target: {
        office_type_id: 'city-council',
        jurisdiction_name: 'Pageland',
        jurisdiction_kind: 'city' as const,
        seat_label: 'District 5',
      },
    };
    const boardMatch = matchSpecialElectionRef(
      pagelandNoSlug,
      scRefs,
      new Map([
        [
          'sc-pageland-town-municipal-council',
          { slug: 'sc-pageland-town-municipal-council', title: 'Pageland town Municipal Council' },
        ],
      ]),
      new Map([['census:450001', { key: 'census:450001', name: 'Pageland town', kind: 'city' }]]),
    );
    expect(boardMatch?.slug).toBe('sc-pageland-town-municipal-council');

    const vaTargetIds = [
      'va-2027-spotsylvania-supervisor-chancellor',
      'va-2027-franklin-supervisor-boone',
      'va-2027-franklin-school-board-rocky-mount',
      'va-2027-madison-town-mayor',
      'va-2027-manassas-mayor',
      'va-2027-grottoes-mayor',
    ];
    const vaEntries = entries.filter((e) => vaTargetIds.includes(e.id));
    expect(vaEntries).toHaveLength(6);

    const vaRefs = [
      officeRef('va-spotsylvania-county-board-of-supervisors', {
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:114530',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:51177',
      }),
      officeRef('va-franklin-county-board-of-supervisors', {
        office_type_id: 'county-commission',
        jurisdiction_key: 'census:136008',
        jurisdiction_kind: 'county',
        district_key: 'tiger:county:51067',
      }),
      officeRef('va-franklin-county-public-schools-school-board', {
        office_type_id: 'school-board',
        jurisdiction_key: 'census:136009',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:5101440',
      }),
      officeRef('va-madison-town-mayor', {
        office_type_id: 'mayor',
        template_key: 'town-mayor',
        jurisdiction_key: 'census:510001',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:5148456',
      }),
      officeRef('va-manassas-city-mayor', {
        office_type_id: 'mayor',
        template_key: 'city-mayor-partisan',
        jurisdiction_key: 'census:510002',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:5148952',
      }),
      officeRef('va-grottoes-town-mayor', {
        office_type_id: 'mayor',
        template_key: 'town-mayor',
        jurisdiction_key: 'census:136045',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:5133520',
      }),
    ];
    const vaBuilt = buildSpecialElections({
      state: 'VA',
      entries: vaEntries,
      refs: vaRefs,
      offices: vaRefs.map((r) => ({ slug: r.slug, title: r.slug })),
      units: [
        { key: 'census:114530', name: 'Spotsylvania County', kind: 'county' },
        { key: 'census:136008', name: 'Franklin County', kind: 'county' },
        { key: 'census:136009', name: 'Franklin County Public Schools', kind: 'school_district' },
        { key: 'census:510001', name: 'Madison town', kind: 'city' },
        { key: 'census:510002', name: 'Manassas city', kind: 'city' },
        { key: 'census:136045', name: 'Grottoes town', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(vaBuilt.matched).toBe(6);
    expect(vaBuilt.unmatched).toBe(0);
    expect(vaBuilt.unmatchedIds).toEqual([]);
    expect(vaBuilt.elections).toHaveLength(6);

    const vaTracks = buildSpecialFilingTracks({
      state: 'VA',
      entries: vaEntries,
      elections: vaBuilt.elections,
      existingTrackKeys: new Set(),
      refs: vaRefs,
    });
    expect(vaTracks.implausible).toEqual([]);
    const chancellorTrack = vaTracks.tracks.find((t) =>
      t.election_key.startsWith('va-spotsylvania-county-board-of-supervisors|'),
    );
    expect(chancellorTrack?.closes_on).toBe('2027-01-15');
  });

  it('attaches verified filing windows for kind: general contests onto already-dated rules elections (Denver, Colorado Springs, Aspen) and emits Cordova and Sikeston', async () => {
    const entries = await loadSpecialElections();

    const denverMayor = officeRef('co-denver-city-mayor', {
      office_type_id: 'mayor',
      template_key: 'denver-mayor',
      jurisdiction_key: 'census:123770',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0820000',
      schedule: null,
      track_set: null,
    });
    const denverD1 = officeRef('co-denver-city-council-district-1', {
      office_type_id: 'city-council',
      template_key: 'denver-council-district',
      jurisdiction_key: 'census:123770',
      jurisdiction_kind: 'city',
      district_key: 'ward:0820000:district-1',
      schedule: null,
      track_set: null,
    });
    const csMayor = officeRef('co-colorado-springs-city-mayor', {
      office_type_id: 'mayor',
      template_key: 'colorado-springs-mayor',
      jurisdiction_key: 'census:123771',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0816000',
      schedule: null,
      track_set: null,
    });
    const csD2 = officeRef('co-colorado-springs-city-council-district-2', {
      office_type_id: 'city-council',
      template_key: 'colorado-springs-council-district',
      jurisdiction_key: 'census:123771',
      jurisdiction_kind: 'city',
      district_key: 'ward:0816000:district-2',
      schedule: null,
      track_set: null,
    });
    const aspenCity = officeRef('co-aspen-city', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:123772',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0803620',
      schedule: null,
      track_set: null,
    });

    // Simulate rules-generated general elections already present from CO town table (CML directory source_url).
    const existingRulesElections: BElection[] = [
      BElectionSchema.parse({
        source_key: 'co-denver-city-mayor|2027-04-06|general|',
        office_key: 'co-denver-city-mayor',
        election_date: '2027-04-06',
        kind: 'general',
        party: null,
        turnout_class: 'standalone_local',
        deadline_conflict: null,
        elects_outright: false,
        field_meta: {
          election_date: {
            source_url:
              'https://www.cml.org/docs/default-source/municipal-directory/2026-municipal-directory.pdf',
            quote: 'Regular municipal election dates reported by Colorado municipalities.',
            confidence: 'high',
            checked_at: '2026-12-27T00:00:00.000Z',
          },
        },
      }),
      BElectionSchema.parse({
        source_key: 'co-colorado-springs-city-mayor|2027-04-06|general|',
        office_key: 'co-colorado-springs-city-mayor',
        election_date: '2027-04-06',
        kind: 'general',
        party: null,
        turnout_class: 'standalone_local',
        deadline_conflict: null,
        elects_outright: false,
        field_meta: {},
      }),
      BElectionSchema.parse({
        source_key: 'co-aspen-city|2027-03-02|general|',
        office_key: 'co-aspen-city',
        election_date: '2027-03-02',
        kind: 'general',
        party: null,
        turnout_class: 'standalone_local',
        deadline_conflict: null,
        elects_outright: false,
        field_meta: {},
      }),
    ];

    const coRefs = [denverMayor, denverD1, csMayor, csD2, aspenCity];
    const coSubset = entries.filter((e) =>
      [
        'co-2027-denver-mayor',
        'co-2027-denver-council-d1',
        'co-2027-colorado-springs-mayor',
        'co-2027-colorado-springs-council-d2',
        'co-2027-aspen-municipal',
      ].includes(e.id),
    );
    const coBuilt = buildSpecialElections({
      state: 'CO',
      entries: coSubset,
      refs: coRefs,
      offices: coRefs.map((r) => ({ slug: r.slug, title: r.slug })),
      units: [
        { key: 'census:123770', name: 'Denver city', kind: 'city' },
        { key: 'census:123771', name: 'Colorado Springs city', kind: 'city' },
        { key: 'census:123772', name: 'Aspen city', kind: 'city' },
      ],
      existingElections: existingRulesElections,
    });
    expect(coBuilt.matched).toBe(5);
    expect(coBuilt.unmatched).toBe(0);
    // 3 existing general contests are NOT duplicated (attachedToExisting = 3), 2 new contests emitted (Denver D1 general + CS D2 special).
    expect(coBuilt.attachedToExisting).toBe(3);
    expect(coBuilt.elections.map((e) => [e.source_key, e.kind])).toEqual([
      ['co-denver-city-council-district-1|2027-04-06|general|', 'general'],
      ['co-colorado-springs-city-council-district-2|2027-04-06|special|', 'special'],
    ]);

    // Stage 5 deadlines MUST attach the verified filing windows onto BOTH rules-generated and newly-emitted contests!
    const stage5 = deadlinesState({
      state: 'CO',
      today: '2026-12-27',
      now: new Date('2026-12-27T12:00:00.000Z'),
      elections: [...existingRulesElections, ...coBuilt.elections],
      refs: coRefs,
      placeholders: new Set(),
      rules: ZZ_RULES,
      newestRetrievedOn: '2026-12-27',
      specialElections: coSubset,
    });
    expect(stage5.counts['rule_implausible']).toBe(0);
    expect(stage5.tracks).toHaveLength(5);
    expect(
      stage5.tracks.map((t) => [t.election_key, t.opens_on, t.closes_on, t.signatures]),
    ).toEqual([
      ['co-aspen-city|2027-03-02|general|', '2026-12-01', '2026-12-21', null],
      [
        'co-colorado-springs-city-council-district-2|2027-04-06|special|',
        '2027-01-05',
        '2027-01-25',
        null,
      ],
      ['co-colorado-springs-city-mayor|2027-04-06|general|', '2027-01-05', '2027-01-25', null],
      ['co-denver-city-council-district-1|2027-04-06|general|', '2026-12-16', '2027-01-21', 100],
      ['co-denver-city-mayor|2027-04-06|general|', '2026-12-16', '2027-01-21', 300],
    ]);

    // Cordova, AK (window open now: Dec 15, 2026 to Feb 1, 2027 for March 2, 2027 general).
    const akRefs = [
      officeRef('ak-cordova-city-governing-body', {
        office_type_id: 'city-council',
        template_key: 'city-governing-body',
        jurisdiction_key: 'census:020001',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:0217410',
      }),
      officeRef('ak-cordova-city-school-district-school-board', {
        office_type_id: 'school-board',
        jurisdiction_key: 'census:020002',
        jurisdiction_kind: 'school_district',
        district_key: 'tiger:unsd:0200130',
      }),
      officeRef('ak-fairbanks-city-city-council', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:020003',
        jurisdiction_kind: 'city',
        district_key: 'tiger:place:0224230',
      }),
    ];
    const akBuilt = buildSpecialElections({
      state: 'AK',
      entries,
      refs: akRefs,
      offices: akRefs.map((r) => ({ slug: r.slug, title: r.slug })),
      units: [
        { key: 'census:020001', name: 'Cordova city', kind: 'city' },
        { key: 'census:020002', name: 'Cordova City School District', kind: 'school_district' },
        { key: 'census:020003', name: 'Fairbanks city', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(akBuilt.matched).toBe(3);
    expect(akBuilt.unmatched).toBe(0);
    expect(akBuilt.elections.map((e) => [e.source_key, e.kind])).toEqual([
      ['ak-cordova-city-governing-body|2027-03-02|general|', 'general'],
      ['ak-cordova-city-school-district-school-board|2027-03-02|general|', 'general'],
      ['ak-fairbanks-city-city-council|2027-10-05|general|', 'general'],
    ]);
    expect(
      akBuilt.seatsByElectionKey.get('ak-fairbanks-city-city-council|2027-10-05|general|'),
    ).toBe(2);
    const akTracks = buildSpecialFilingTracks({
      state: 'AK',
      entries,
      elections: akBuilt.elections,
      existingTrackKeys: new Set(),
      refs: akRefs,
    });
    expect(akTracks.tracks.map((t) => [t.opens_on, t.closes_on])).toEqual([
      ['2026-12-15', '2027-02-01'],
      ['2026-12-15', '2027-02-01'],
      [null, null],
    ]);
  });

  it('guard: reports unmatchedIds loudly when any entry fails to resolve an office', async () => {
    const entries = await loadSpecialElections();
    const res = buildSpecialElections({
      state: 'AK',
      entries,
      refs: [],
      offices: [],
      units: [],
      existingElections: [],
    });
    expect(res.unmatched).toBe(3);
    expect(res.unmatchedIds).toEqual([
      'ak-2027-cordova-city-council',
      'ak-2027-cordova-school-board',
      'ak-2027-fairbanks-city-city-council',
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
      (e) =>
        e.state === 'CA' &&
        (e.election_date?.startsWith('2027-') ?? false) &&
        e.id !== 'ca-2027-san-diego-council-d5' &&
        e.id !== 'ca-2027-bakersfield-council-w2',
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

  it('emits January 2027 TX municipal specials (Schertz, Kyle, Fate) and February 2027 Somerville MA ward preliminaries', async () => {
    const entries = await loadSpecialElections();
    const fateMayor = officeRef('tx-fate-city-mayor', {
      origin: 's04-expand',
      office_type_id: 'mayor',
      jurisdiction_key: 'census:991001',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4825548',
      template_key: 'mayor',
    });
    const fateCouncil = officeRef('tx-fate-city-governing-body', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:991001',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4825548',
      template_key: 'governing-body',
    });
    const schertzCouncil = officeRef('tx-schertz-city-governing-body', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:991002',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4866128',
      template_key: 'governing-body',
    });
    const kyleCouncil = officeRef('tx-kyle-city-governing-body', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:991003',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:4839952',
      template_key: 'governing-body',
    });
    const txBuilt = buildSpecialElections({
      state: 'TX',
      entries,
      refs: [fateMayor, fateCouncil, schertzCouncil, kyleCouncil],
      offices: [
        { slug: fateMayor.slug, title: 'Fate city Mayor' },
        { slug: fateCouncil.slug, title: 'Fate city Governing Body' },
        { slug: schertzCouncil.slug, title: 'Schertz city Governing Body' },
        { slug: kyleCouncil.slug, title: 'Kyle city Governing Body' },
      ],
      units: [
        { key: 'census:991001', name: 'Fate city', kind: 'city' },
        { key: 'census:991002', name: 'Schertz city', kind: 'city' },
        { key: 'census:991003', name: 'Kyle city', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(txBuilt.matched).toBe(4);
    expect(txBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      [schertzCouncil.slug, '2027-01-23', 'special'],
      [kyleCouncil.slug, '2027-01-23', 'special'],
      [fateMayor.slug, '2027-01-30', 'special'],
      [fateCouncil.slug, '2027-01-30', 'special'],
    ]);
    // Fate filing deadline was not reached on the scanned order and must stay null.
    const fateEntries = entries.filter((e) => e.id.startsWith('tx-2027-fate-'));
    expect(fateEntries.reduce((sum, e) => sum + (e.seats ?? 0), 0)).toBe(4);
    expect(fateEntries.every((e) => e.filing.every((f) => f.closes_on === null))).toBe(true);

    const somervilleW2 = officeRef('ma-somerville-city-council-ward-2', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:992001',
      jurisdiction_kind: 'city',
      district_key: 'ward:census:992001:ward-2',
      template_key: 'somerville-council-ward',
    });
    const somervilleW3 = officeRef('ma-somerville-city-council-ward-3', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:992001',
      jurisdiction_kind: 'city',
      district_key: 'ward:census:992001:ward-3',
      template_key: 'somerville-council-ward',
    });
    const maBuilt = buildSpecialElections({
      state: 'MA',
      entries,
      refs: [somervilleW2, somervilleW3],
      offices: [
        { slug: somervilleW2.slug, title: 'Somerville city City Council, Ward 2' },
        { slug: somervilleW3.slug, title: 'Somerville city City Council, Ward 3' },
      ],
      units: [{ key: 'census:992001', name: 'Somerville city', kind: 'city' }],
      existingElections: [],
    });
    expect(maBuilt.matched).toBe(2);
    expect(maBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      [somervilleW2.slug, '2027-02-02', 'primary'],
      [somervilleW3.slug, '2027-02-02', 'primary'],
    ]);
  });

  it('records seats on dated municipal contests (Whittier, Torrance, Everett) and applies seats_up_next onto offices without exceeding body_size', async () => {
    const entries = await loadSpecialElections();
    const whittierRef = officeRef('ca-whittier-city-council-member', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0685292',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0685292',
      seats: 4,
      body_size: 4,
    });
    const torranceRef = officeRef('ca-torrance-city-council-member', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:0680000',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:0680000',
      seats: 6,
      body_size: 6,
    });
    const caBuilt = buildSpecialElections({
      state: 'CA',
      entries,
      refs: [whittierRef, torranceRef],
      offices: [
        { slug: whittierRef.slug, title: 'Whittier City Council Member' },
        { slug: torranceRef.slug, title: 'Torrance City Council Member' },
      ],
      units: [
        { key: 'census:0685292', name: 'Whittier city', kind: 'city' },
        { key: 'census:0680000', name: 'Torrance city', kind: 'city' },
      ],
      existingElections: [],
    });
    expect(caBuilt.matched).toBe(2);
    expect(caBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      ['ca-torrance-city-council-member', '2028-03-07', 'general'],
      ['ca-whittier-city-council-member', '2028-11-07', 'general'],
    ]);
    expect(
      caBuilt.seatsByElectionKey.get('ca-whittier-city-council-member|2028-11-07|general|'),
    ).toBe(2);
    expect(
      caBuilt.seatsByElectionKey.get('ca-torrance-city-council-member|2028-03-07|general|'),
    ).toBe(3);

    const makeBoard = (slug: string, unitKey: string, seats: number, bodySize: number | null) =>
      BOfficeSchema.parse({
        source_key: slug,
        slug,
        jurisdiction_key: unitKey,
        district_key: `tiger:place:${unitKey.slice(-7)}`,
        office_type_id: 'city-council',
        title: `${slug} title`,
        placeholder: false,
        seats,
        body_size: bodySize,
        seats_up_next: null,
        vacant_seats_up_next: null,
        term_years: 4,
        term_limit_terms: null,
        partisan: false,
        party_selection: null,
        electorate: null,
        pay_annual_cents: null,
        pay_kind: null,
        pay_amount_cents: null,
        pay_period: null,
        pay_change_note: null,
        benefits: null,
        hours_per_week: null,
        full_time: null,
        meeting_times: null,
        fits_day_job: null,
        filing_fee_cents: null,
        signatures_required: null,
        where_to_file: null,
        eligibility: null,
        field_meta: {},
      });

    const updated = applySeatsUpNext({
      offices: [
        makeBoard(whittierRef.slug, whittierRef.jurisdiction_key, 4, 4),
        makeBoard(torranceRef.slug, torranceRef.jurisdiction_key, 6, 6),
      ],
      contestsBySlug: new Map(),
      specialContestsBySlug: caBuilt.contestsBySlug,
      today: '2026-12-28',
    });
    expect(updated.map((o) => [o.slug, o.seats_up_next])).toEqual([
      ['ca-whittier-city-council-member', 2],
      ['ca-torrance-city-council-member', 3],
    ]);

    // Washington Everett has a primary (elects_outright: false) + general (elects_outright: true) -> picks general seats: 2.
    const everettRef = officeRef('wa-everett-city-council-member', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:5322640',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:5322640',
      seats: 7,
      body_size: 7,
    });
    const waBuilt = buildSpecialElections({
      state: 'WA',
      entries,
      refs: [everettRef],
      offices: [{ slug: everettRef.slug, title: 'Everett City Council Member' }],
      units: [{ key: 'census:5322640', name: 'Everett city', kind: 'city' }],
      existingElections: [],
    });
    expect(waBuilt.elections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2027-08-03', 'primary'],
      ['2027-11-02', 'general'],
    ]);
    const waUpdated = applySeatsUpNext({
      offices: [makeBoard(everettRef.slug, everettRef.jurisdiction_key, 7, 7)],
      contestsBySlug: new Map(),
      specialContestsBySlug: waBuilt.contestsBySlug,
      today: '2026-12-28',
    });
    expect(waUpdated[0]?.seats_up_next).toBe(2);
  });

  it('emits March 2 primary and April 6 special general for St. Louis Ward 3 with January 4 filing close while keeping regular 2029 intact', async () => {
    const entries = await loadSpecialElections();
    const ward3 = officeRef('mo-st-louis-city-st-louis-alderperson-ward-3', {
      origin: 's04-expand',
      office_type_id: 'city-council',
      jurisdiction_key: 'census:169159',
      jurisdiction_kind: 'city',
      district_key: 'parent_fallback:census:169159:ward-3',
      template_key: 'st-louis-alderperson-ward-3',
    });
    const regular2029: BElection = BElectionSchema.parse({
      source_key: 'mo-st-louis-city-st-louis-alderperson-ward-3|2029-04-03|general|',
      office_key: ward3.slug,
      election_date: '2029-04-03',
      kind: 'general',
      party: null,
      turnout_class: 'standalone_local',
      deadline_conflict: null,
      elects_outright: true,
      field_meta: {},
    });
    const built = buildSpecialElections({
      state: 'MO',
      entries,
      refs: [ward3],
      offices: [{ slug: ward3.slug, title: 'St. Louis Alderperson, Ward 3' }],
      units: [{ key: 'census:169159', name: 'St. Louis city', kind: 'city' }],
      existingElections: [regular2029],
    });
    expect(built.elections.map((e) => [e.election_date, e.kind, e.elects_outright])).toEqual([
      ['2027-03-02', 'primary', false],
      ['2027-04-06', 'special', true],
    ]);

    const tracks = buildSpecialFilingTracks({
      state: 'MO',
      entries,
      elections: built.elections,
      existingTrackKeys: new Set(),
      refs: [ward3],
    });
    expect(tracks.implausible).toEqual([]);
    expect(tracks.tracks).toHaveLength(2);
    for (const track of tracks.tracks) {
      expect(track.opens_on).toBe('2026-12-08');
      expect(track.closes_on).toBe('2027-01-04');
      expect(track.closes_time).toBe('17:00');
      expect(track.fee_cents).toBe(10000);
      expect(track.signatures).toBe(45);
    }
  });

  it('emits verified 2027 municipal vote days for all 30 dated Florida cities including Jacksonville, Tampa, Naples, and Orlando', async () => {
    const entries = await loadSpecialElections();
    const flCalendarEntries = entries.filter(
      (e) => e.state === 'FL' && e.source_url === 'https://dos.elections.myflorida.com/calendar/',
    );
    expect(flCalendarEntries).toHaveLength(36);

    const distinctCities = new Set(flCalendarEntries.map((e) => e.target.jurisdiction_name ?? ''));
    expect(distinctCities.size).toBe(30);
    // Runoff-only cities must remain held and absent from special-elections.yaml.
    expect(distinctCities.has('Belle Isle')).toBe(false);
    expect(distinctCities.has('Maitland')).toBe(false);
    expect(distinctCities.has('Ocoee')).toBe(false);

    // Multi-office cities (Jacksonville and Tampa via all_seats: true; Orlando via Mayor + odd districts)
    const jaxMayor = officeRef('fl-jacksonville-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:101942',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1235000',
    });
    const jaxAtLarge = officeRef('fl-jacksonville-city-city-council-at-large', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:101942',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1235000',
    });
    const jaxD1 = officeRef('fl-jacksonville-city-city-council-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:101942',
      jurisdiction_kind: 'city',
      district_key: 'parent_fallback:census:101942:district-1',
    });
    const tampaMayor = officeRef('fl-tampa-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:161633',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1271000',
    });
    const tampaAtLarge = officeRef('fl-tampa-city-city-council-at-large', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161633',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1271000',
    });
    const naples = officeRef('fl-naples-city', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:207658',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1247625',
    });
    const orlandoMayor = officeRef('fl-orlando-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:161665',
      jurisdiction_kind: 'city',
      district_key: 'tiger:place:1253000',
    });
    const orlandoD1 = officeRef('fl-orlando-city-city-commissioner-district-1', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:161665',
      jurisdiction_kind: 'city',
      district_key: 'parent_fallback:census:161665:district-1',
    });

    const flBuilt = buildSpecialElections({
      state: 'FL',
      entries: flCalendarEntries,
      refs: [
        jaxMayor,
        jaxAtLarge,
        jaxD1,
        tampaMayor,
        tampaAtLarge,
        naples,
        orlandoMayor,
        orlandoD1,
      ],
      offices: [
        { slug: jaxMayor.slug, title: 'Jacksonville Mayor' },
        { slug: jaxAtLarge.slug, title: 'Jacksonville City Council, At-Large' },
        { slug: jaxD1.slug, title: 'Jacksonville City Council, District 1' },
        { slug: tampaMayor.slug, title: 'Tampa Mayor' },
        { slug: tampaAtLarge.slug, title: 'Tampa City Council, At-Large' },
        { slug: naples.slug, title: 'Naples city' },
        { slug: orlandoMayor.slug, title: 'Orlando Mayor' },
        { slug: orlandoD1.slug, title: 'Orlando City Commissioner, District 1' },
      ],
      units: [
        { key: 'census:101942', name: 'Jacksonville city', kind: 'city' },
        { key: 'census:161633', name: 'Tampa city', kind: 'city' },
        { key: 'census:207658', name: 'Naples city', kind: 'city' },
        { key: 'census:161665', name: 'Orlando city', kind: 'city' },
      ],
      existingElections: [],
    });

    expect(flBuilt.elections.map((e) => [e.office_key, e.election_date, e.kind])).toEqual([
      ['fl-jacksonville-city-mayor', '2027-03-09', 'general'],
      ['fl-jacksonville-city-city-council-at-large', '2027-03-09', 'general'],
      ['fl-jacksonville-city-city-council-district-1', '2027-03-09', 'general'],
      ['fl-naples-city', '2027-02-02', 'special'],
      ['fl-orlando-city-mayor', '2027-11-02', 'general'],
      ['fl-orlando-city-city-commissioner-district-1', '2027-11-02', 'general'],
      ['fl-tampa-city-mayor', '2027-03-02', 'general'],
      ['fl-tampa-city-city-council-at-large', '2027-03-02', 'general'],
    ]);
  });

  it('emits primary rows from primary_date for LA (7 seats), FL (3 seats), and WI (3 conditional seats) without duplicating explicit primary entries', async () => {
    const entries = await loadSpecialElections();

    // All 7 Louisiana legislative special elections emit Feb 6 primary + Mar 13 special.
    const laRefs = [
      officeRef('la-state-senate-district-22', {
        origin: 's02-known',
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:LA',
        jurisdiction_kind: 'state',
        district_key: 'tiger:sldu:22022',
      }),
      ...[22, 61, 77, 94, 99, 103].map((d) =>
        officeRef(`la-state-house-district-${String(d)}`, {
          origin: 's02-known',
          office_type_id: 'state-house',
          jurisdiction_key: 'state:LA',
          jurisdiction_kind: 'state',
          district_key: `tiger:sldl:22${String(d).padStart(3, '0')}`,
        }),
      ),
    ];
    const laBuilt = buildSpecialElections({
      state: 'LA',
      entries,
      refs: laRefs,
      offices: laRefs.map((r) => ({ slug: r.slug, title: r.slug })),
      units: [{ key: 'state:LA', name: 'Louisiana', kind: 'state' }],
      existingElections: [],
    });
    expect(laBuilt.matched).toBe(7);
    expect(laBuilt.elections.filter((e) => e.kind === 'primary')).toHaveLength(7);
    expect(
      laBuilt.elections
        .filter((e) => e.kind === 'primary')
        .every((e) => e.election_date === '2027-02-06' && e.elects_outright === true),
    ).toBe(true);
    const laTracks = buildSpecialFilingTracks({
      state: 'LA',
      entries,
      elections: laBuilt.elections,
      existingTrackKeys: new Set(),
      refs: laRefs,
    });
    expect(laTracks.implausible).toEqual([]);
    expect(
      laTracks.tracks.filter((t) => t.election_key.includes('|2027-02-06|primary|')),
    ).toHaveLength(7);

    // All 3 Florida legislative special elections emit Jan 26 primary + Apr 6 special.
    const flRefs = [
      officeRef('fl-state-senate-district-39', {
        origin: 's02-known',
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:FL',
        jurisdiction_kind: 'state',
        district_key: 'tiger:sldu:12039',
      }),
      officeRef('fl-state-house-district-111', {
        origin: 's02-known',
        office_type_id: 'state-house',
        jurisdiction_key: 'state:FL',
        jurisdiction_kind: 'state',
        district_key: 'tiger:sldl:12111',
      }),
      officeRef('fl-state-house-district-112', {
        origin: 's02-known',
        office_type_id: 'state-house',
        jurisdiction_key: 'state:FL',
        jurisdiction_kind: 'state',
        district_key: 'tiger:sldl:12112',
      }),
    ];
    const flBuilt = buildSpecialElections({
      state: 'FL',
      entries,
      refs: flRefs,
      offices: flRefs.map((r) => ({ slug: r.slug, title: r.slug })),
      units: [{ key: 'state:FL', name: 'Florida', kind: 'state' }],
      existingElections: [],
    });
    expect(flBuilt.elections.filter((e) => e.kind === 'primary')).toHaveLength(3);
    expect(
      flBuilt.elections
        .filter((e) => e.kind === 'primary')
        .every((e) => e.election_date === '2027-01-26' && e.elects_outright === false),
    ).toBe(true);

    // Entries with their own explicit primary entry (SC State Senate 31) never emit duplicates.
    const scSenate31 = officeRef('sc-state-senate-district-31', {
      origin: 's02-known',
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:SC',
      jurisdiction_kind: 'state',
      district_key: 'tiger:sldu:45031',
    });
    const scBuilt = buildSpecialElections({
      state: 'SC',
      entries,
      refs: [scSenate31],
      offices: [{ slug: scSenate31.slug, title: 'South Carolina State Senate, District 31' }],
      units: [{ key: 'state:SC', name: 'South Carolina', kind: 'state' }],
      existingElections: [],
    });
    expect(scBuilt.elections.map((e) => [e.election_date, e.kind])).toEqual([
      ['2027-01-26', 'primary'],
      ['2027-04-06', 'special'],
    ]);
  });
});
