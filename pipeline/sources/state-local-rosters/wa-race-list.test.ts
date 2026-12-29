import { describe, expect, it } from 'vitest';
import {
  buildWaRaceListOutput,
  classifyWaDistrictKind,
  loadWaDistrictJoinIndex,
  lookupWaDistrictCensus,
  parseWaRaceListCsv,
  parseWaTermField,
  reconcileWaBoardSeats,
  waGeneralElectionDate,
  waSecondMondayInJanuary,
} from './wa-race-list.ts';

const SAMPLE_2026_CSV = [
  '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
  '"Congressional District 4","State","Yakima","U.S. Representative","2-year Regular term, Partisan","Jordan Vale","$1,740.00"',
  '"3561","Benton","Benton","Precinct Committee Officer - Democratic","2-year Regular term, Partisan","Alex Reed","$0.00"',
  '"King County","King","King","Charter Review Commissioner Position 1","1-year Regular term, Nonpartisan","Pat Morgan","$0.00"',
  '"Clark County","Clark","Clark","County Sheriff","4-year Regular term, Nonpartisan","Morgan Hale","$1,800.00"',
  '"King Superior Court","State","King","Judge Position #01","4-year Regular term, Nonpartisan","Casey Lin","$2,446.31"',
  '"City of Seattle","King","King","Seattle Municipal Court Judge Position 1","4-year Regular term, Nonpartisan","Robin Shaw","$2,200.00"',
  '"Legislative District 43","State","King","State Representative Pos. 1","2-year Regular term, Partisan","Taylor Kim","$676.88"',
].join('\n');

const SAMPLE_2027_CSV = [
  '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
  '"City of Port Townsend","Jefferson","Jefferson","Council Position 1","4-year Regular term, Nonpartisan","Avery Stone","$120.00"',
  '"CITY OF PORT TOWNSEND","Jefferson","Jefferson","Council Position 1","4-year Regular term, Nonpartisan","Avery Stone","$120.00"',
  '"Port of Port Townsend","Jefferson","Jefferson","Commissioner District 1","4-year Regular term, Nonpartisan","Drew Quinn","$150.00"',
  '"Port of Seattle","King","King","Commissioner Position No. 1","4-year Regular term, Nonpartisan","Sam Rivera","$100.00"',
  '"Port of Tacoma","Pierce","Pierce","Commissioner Position No. 5","4-year Regular term, Nonpartisan","Jamie Park","$100.00"',
  '"Port of Olympia","Thurston","Thurston","Commissioner District 2","6-year Regular term, Nonpartisan","Riley Brooks","$100.00"',
  '"Port of Pasco","Franklin","Franklin","Commissioner District 3","6-year Regular term, Nonpartisan","Jordan Ellis","$100.00"',
  '"Port of Anacortes","Skagit","Skagit","Commissioner Position 4","Regular term, Nonpartisan","Lee Vance","$100.00"',
  '"City of Moxee","Yakima","Yakima","Council Position 2","4-year Short & Full term, Nonpartisan","Dana Cruz","$25.00"',
  '"City of Moxee","Yakima","Yakima","Council Position 3","2-year Unexpired term, Nonpartisan","Quinn Ross","$25.00"',
  '"City of Moxee","Yakima","Yakima","Council Position 4","4-year Regular term, Nonpartisan","Vacant","$25.00"',
  '"City of Moxee","Yakima","Yakima","Council Position 5","4-year Regular term, Nonpartisan","","$25.00"',
].join('\n');

const SAMPLE_2031_CSV = [
  '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
  '"City of Port Townsend","Jefferson","Jefferson","Council Position 1","4-year Regular term, Nonpartisan","Avery Stone","$120.00"',
  '"Port of Kahlotus","Franklin","Franklin","Commissioner District 1","6-year Regular term, Nonpartisan","Devon Cole","$10.00"',
].join('\n');

describe('wa-race-list', () => {
  it('loads data/wa-list-district-to-census.csv and keeps City of Port Townsend separate from Port of Port Townsend', async () => {
    const index = await loadWaDistrictJoinIndex();
    expect(index.totalRows).toBe(1489);
    expect(index.joinedRows).toBe(1283);

    // Wahkiakum Diking District 1 is held out of the Census join pending county auditor confirmation
    // (RCW 85.38 landowner franchise); Lexington Flood Control Zone District stays unjoined under RCW 86.15.050.
    expect(lookupWaDistrictCensus(index, 'Wahkiakum', 'DIKING DISTRICT 1', 'drain')).toBeNull();
    expect(
      lookupWaDistrictCensus(index, 'Cowlitz', 'Lexington Flood Control Zone District', 'drain')
        ?.censusUnitKey ?? null,
    ).toBeNull();

    const cityKind = classifyWaDistrictKind(
      'City of Port Townsend',
      'Jefferson',
      'Council Position 1',
    );
    const portKind = classifyWaDistrictKind(
      'Port of Port Townsend',
      'Jefferson',
      'Commissioner District 1',
    );
    expect(cityKind).toBe('city');
    expect(portKind).toBe('port');

    const cityJoin = lookupWaDistrictCensus(index, 'Jefferson', 'City of Port Townsend', cityKind);
    const portJoin = lookupWaDistrictCensus(index, 'Jefferson', 'Port of Port Townsend', portKind);
    expect(cityJoin?.censusUnitKey).not.toBeNull();
    expect(portJoin?.censusUnitKey).not.toBeNull();
    expect(cityJoin?.censusUnitKey).not.toBe(portJoin?.censusUnitKey);
    expect(cityJoin?.censusName?.toUpperCase()).toContain('PORT TOWNSEND');
    expect(portJoin?.censusName?.toUpperCase()).toContain('PORT OF PORT TOWNSEND');

    // Numbered districts are county-scoped: Fire District 1 in Clallam vs Fire District 1 in Thurston.
    const clallamFire = lookupWaDistrictCensus(
      index,
      'Clallam',
      'Fire Protection District No. 1',
      'fire',
    );
    const thurstonFire = lookupWaDistrictCensus(
      index,
      'Thurston',
      'Fire Protection District No. 1',
      'fire',
    );
    expect(clallamFire?.censusUnitKey).toBe('census:211959');
    expect(clallamFire?.censusUnitKey).not.toBe(thurstonFire?.censusUnitKey);
  });

  it('excludes federal, precinct committee, and charter review rows and enforces statutory term-start handover guards', () => {
    expect(waSecondMondayInJanuary(2027)).toBe('2027-01-11');
    expect(waGeneralElectionDate(2027)).toBe('2027-11-02');
    expect(waGeneralElectionDate(2029)).toBe('2029-11-06');
    expect(waGeneralElectionDate(2031)).toBe('2031-11-04');

    // Before Jan 1, 2027: NO November 2026 winner shows.
    const dec27 = parseWaRaceListCsv(SAMPLE_2026_CSV, {
      scheduledYear: 2026,
      readOn: '2026-12-27',
    });
    expect(dec27.map((r) => r.office)).toEqual([
      'County Sheriff',
      'Judge Position #01',
      'Seattle Municipal Court Judge Position 1',
      'State Representative Pos. 1',
    ]);
    for (const row of dec27) {
      expect(row.holderWithheldBeforeTermStart, row.office).toBe(true);
      expect(row.holder, row.office).toBeNull();
    }

    // On Jan 1, 2027: county officer starts (RCW 29A.60.280), while courts/legislature/Seattle Muni wait until Jan 11.
    const jan1 = parseWaRaceListCsv(SAMPLE_2026_CSV, {
      scheduledYear: 2026,
      readOn: '2027-01-01',
    });
    const sheriffJan1 = jan1.find((r) => r.office === 'County Sheriff');
    const judgeJan1 = jan1.find((r) => r.office === 'Judge Position #01');
    const seattleMuniJan1 = jan1.find(
      (r) => r.office === 'Seattle Municipal Court Judge Position 1',
    );
    const repJan1 = jan1.find((r) => r.office === 'State Representative Pos. 1');
    expect(sheriffJan1?.holder?.full).toBe('Morgan Hale');
    expect(sheriffJan1?.termStartDate).toBe('2027-01-01');
    expect(judgeJan1?.holder).toBeNull();
    expect(judgeJan1?.termStartDate).toBe('2027-01-11');
    expect(seattleMuniJan1?.holder).toBeNull();
    expect(repJan1?.holder).toBeNull();

    // On Jan 11, 2027: courts, legislature, and Seattle Municipal Court begin.
    const jan11 = parseWaRaceListCsv(SAMPLE_2026_CSV, {
      scheduledYear: 2026,
      readOn: '2027-01-11',
    });
    expect(jan11.find((r) => r.office === 'Judge Position #01')?.holder?.full).toBe('Casey Lin');
    expect(
      jan11.find((r) => r.office === 'Seattle Municipal Court Judge Position 1')?.holder?.full,
    ).toBe('Robin Shaw');
    expect(jan11.find((r) => r.office === 'State Representative Pos. 1')?.holder?.full).toBe(
      'Taylor Kim',
    );
  });

  it('preserves 6-year and 4-year port terms without assuming 4 years, handles Short & Full / Unexpired / Vacant, and requires county corroboration for appointed', async () => {
    const joinIndex = await loadWaDistrictJoinIndex();
    const built = buildWaRaceListOutput(
      [
        { year: 2027, csvText: SAMPLE_2027_CSV },
        { year: 2031, csvText: SAMPLE_2031_CSV },
      ],
      { readOn: '2026-12-27', joinIndex },
    );

    // Case-variant duplicate City of Port Townsend deduplicated and merged across 2027 + 2031.
    const ptCouncil = built.seats.filter(
      (s) => s.district.toLowerCase() === 'city of port townsend',
    );
    expect(ptCouncil).toHaveLength(1);
    expect(ptCouncil[0]?.regularYears).toEqual([2027, 2031]);
    expect(ptCouncil[0]?.nextElectionDate).toBe('2027-11-02');

    // Ports keep printed 6-year terms (never assuming 4 years) and leave unstated terms null.
    const pasco = built.seats.find((s) => s.district === 'Port of Pasco');
    expect(pasco?.termYears).toBe(6);
    expect(pasco?.nextElectionDate).toBe('2027-11-02');
    const kahlotus = built.seats.find((s) => s.district === 'Port of Kahlotus');
    expect(kahlotus?.termYears).toBe(6);
    expect(kahlotus?.nextElectionDate).toBe('2031-11-04');
    const anacortes = built.seats.find((s) => s.district === 'Port of Anacortes');
    expect(anacortes?.termYears).toBeNull();

    // Short & Full marks appointee signal, NEVER sets selection='appointed' from state list alone.
    const moxeePos2 = built.seats.find(
      (s) => s.district === 'City of Moxee' && s.seat === 'Position 2',
    );
    expect(moxeePos2?.shortAndFullAppointeeSignal).toBe(true);
    expect(moxeePos2?.vacant).toBe(false);
    const moxeePos2Row = built.rows.find(
      (r) => r.officeTitle === 'Council Position 2' && r.holder?.full === 'Dana Cruz',
    );
    expect(moxeePos2Row?.selection).toBeNull();

    // With explicit county-list corroboration, Short & Full marks selection='appointed'.
    const corroborated = buildWaRaceListOutput([{ year: 2027, csvText: SAMPLE_2027_CSV }], {
      readOn: '2026-12-27',
      joinIndex,
      corroboratedAppointees: new Set(moxeePos2 ? [moxeePos2.seatKey] : []),
    });
    const corrRow = corroborated.rows.find(
      (r) => r.officeTitle === 'Council Position 2' && r.holder?.full === 'Dana Cruz',
    );
    expect(corrRow?.selection).toBe('appointed');

    // Unexpired does NOT mark appointee signal and does NOT enter regularYears.
    const moxeePos3 = built.seats.find(
      (s) => s.district === 'City of Moxee' && s.seat === 'Position 3',
    );
    expect(moxeePos3?.hasUnexpiredVote).toBe(true);
    expect(moxeePos3?.shortAndFullAppointeeSignal).toBe(false);
    expect(moxeePos3?.regularYears).toEqual([]);

    // Vacant is preserved as vacancy (distinct from blank unknown).
    const moxeePos4 = built.seats.find(
      (s) => s.district === 'City of Moxee' && s.seat === 'Position 4',
    );
    const moxeePos5 = built.seats.find(
      (s) => s.district === 'City of Moxee' && s.seat === 'Position 5',
    );
    expect(moxeePos4?.vacant).toBe(true);
    expect(moxeePos4?.holder).toBeNull();
    expect(moxeePos5?.vacant).toBe(false);
    expect(moxeePos5?.holder).toBeNull();

    expect(parseWaTermField('6-year Regular term, Nonpartisan')).toEqual({
      termYears: 6,
      kind: 'regular',
      partisan: false,
    });
  });

  it('reconciles against disclosure rows seat-by-seat by later first day instead of whole-board overwrite', () => {
    const outcomes = reconcileWaBoardSeats(
      [
        {
          seatKey: 'census:100001|position 1',
          seatLabel: 'Position 1',
          holderName: 'Jordan Ellis',
          firstDay: '2026-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 2',
          seatLabel: 'Position 2',
          holderName: 'Morgan Hale',
          firstDay: '2026-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 3',
          seatLabel: 'Position 3',
          holderName: 'Older Winner',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 4',
          seatLabel: 'Position 4',
          holderName: 'Same Date Race',
          firstDay: '2026-01-01',
          source: 'race_list',
        },
      ],
      [
        {
          seatKey: 'census:100001|position 1',
          seatLabel: 'Position 1',
          holderName: 'Jordan Ellis',
          firstDay: '2026-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 2',
          seatLabel: 'Position 2',
          holderName: 'Prior Member',
          firstDay: '2022-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 3',
          seatLabel: 'Position 3',
          holderName: 'Midterm Appointee',
          firstDay: '2026-04-15',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 4',
          seatLabel: 'Position 4',
          holderName: 'Same Date Disclosure',
          firstDay: '2026-01-01',
          source: 'disclosure',
        },
      ],
    );

    expect(outcomes.map((o) => [o.seatLabel, o.status, o.winner?.holderName ?? null])).toEqual([
      ['Position 1', 'agreed', 'Jordan Ellis'],
      ['Position 2', 'race_list_wins', 'Morgan Hale'],
      ['Position 3', 'disclosure_wins', 'Midterm Appointee'],
      ['Position 4', 'needs_site_check', null],
    ]);
  });
});
