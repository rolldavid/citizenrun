import { describe, expect, it } from 'vitest';
import {
  buildWaRaceListOutput,
  classifyWaDistrictKind,
  extractWaSeatLabel,
  extractWaSuperiorCourtPositions,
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
    expect(index.joinedRows).toBe(1282);

    // Landowner-voted diking district 136325 is excluded from the census join table, Lexington
    // Flood Control Zone District stays unjoined under RCW 86.15.050, and Lincoln Metropolitan
    // Park District No. 1 does not share census:159071 with Park & Recreation Dist 1.
    expect(lookupWaDistrictCensus(index, 'Wahkiakum', 'DIKING DISTRICT 1', 'drain')).toBeNull();
    expect(
      lookupWaDistrictCensus(index, 'Cowlitz', 'Lexington Flood Control Zone District', 'drain')
        ?.censusUnitKey ?? null,
    ).toBeNull();
    expect(
      lookupWaDistrictCensus(index, 'Lincoln', 'Metropolitian Park District No. 1', 'park')
        ?.censusUnitKey,
    ).toBeNull();
    expect(
      lookupWaDistrictCensus(index, 'Lincoln', 'Park & Recreation District No. 1', 'park')
        ?.censusUnitKey,
    ).toBe('census:159071');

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

    // Middle-initial differences between VoteWA and WA PDC agree rather than flagging conflict.
    const middleInitial = reconcileWaBoardSeats(
      [
        {
          seatKey: 'census:100001|position 5',
          seatLabel: 'Position 5',
          holderName: 'Dale T. Mitchell',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
      ],
      [
        {
          seatKey: 'census:100001|position 5',
          seatLabel: 'Position 5',
          holderName: 'Dale Mitchell',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
      ],
    );
    expect(middleInitial[0]?.status).toBe('agreed');

    // Nickname vs formal given name (e.g. Mike vs Michael, Bill vs William) agree on the same seat
    // while conflicting middle initials or generational suffixes still hold for site check.
    const nicknameOutcomes = reconcileWaBoardSeats(
      [
        {
          seatKey: 'census:100001|mayor',
          seatLabel: null,
          holderName: 'Mike Holloway',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 6',
          seatLabel: 'Position 6',
          holderName: 'Bill Carver',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 7',
          seatLabel: 'Position 7',
          holderName: 'Mike A. Holloway',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
        {
          seatKey: 'census:100001|position 8',
          seatLabel: 'Position 8',
          holderName: 'Mike Holloway Jr.',
          firstDay: '2024-01-01',
          source: 'race_list',
        },
      ],
      [
        {
          seatKey: 'census:100001|mayor',
          seatLabel: null,
          holderName: 'Michael Holloway',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 6',
          seatLabel: 'Position 6',
          holderName: 'William Carver',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 7',
          seatLabel: 'Position 7',
          holderName: 'Michael B. Holloway',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 8',
          seatLabel: 'Position 8',
          holderName: 'Michael Holloway Sr.',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
      ],
    );
    expect(nicknameOutcomes.map((o) => [o.seatKey, o.status])).toEqual([
      ['census:100001|mayor', 'agreed'],
      ['census:100001|position 6', 'agreed'],
      ['census:100001|position 7', 'needs_site_check'],
      ['census:100001|position 8', 'needs_site_check'],
    ]);

    // Short & Full / Unexpired races have no prior election first day because an appointee sits
    // in the seat; let the race list win when disclosure began at or before the last seated vote,
    // without overriding a later post-vote appointee.
    const shortTermOutcomes = reconcileWaBoardSeats(
      [
        {
          seatKey: 'census:100001|position 9',
          seatLabel: 'Position 9',
          holderName: 'Avery Appointee',
          firstDay: null,
          source: 'race_list',
          shortOrUnexpired: true,
        },
        {
          seatKey: 'census:100001|position 10',
          seatLabel: 'Position 10',
          holderName: 'Blair Appointee',
          firstDay: null,
          source: 'race_list',
          shortOrUnexpired: true,
        },
      ],
      [
        {
          seatKey: 'census:100001|position 9',
          seatLabel: 'Position 9',
          holderName: 'Departed Incumbent',
          firstDay: '2024-01-01',
          source: 'disclosure',
        },
        {
          seatKey: 'census:100001|position 10',
          seatLabel: 'Position 10',
          holderName: 'Newer Appointee',
          firstDay: '2026-07-15',
          source: 'disclosure',
        },
      ],
      { readOn: '2026-12-28' },
    );
    expect(
      shortTermOutcomes.map((o) => [o.seatLabel, o.status, o.winner?.holderName ?? null]),
    ).toEqual([
      ['Position 10', 'needs_site_check', null],
      ['Position 9', 'race_list_wins', 'Avery Appointee'],
    ]);
  });

  it('keeps November 2027 sitting incumbents on New Year Day 2027 by comparing election day rather than year', () => {
    const dec31 = buildWaRaceListOutput(
      [
        { year: 2027, csvText: SAMPLE_2027_CSV },
        { year: 2031, csvText: SAMPLE_2031_CSV },
      ],
      { readOn: '2026-12-31' },
    );
    const jan1 = buildWaRaceListOutput(
      [
        { year: 2027, csvText: SAMPLE_2027_CSV },
        { year: 2031, csvText: SAMPLE_2031_CSV },
      ],
      { readOn: '2027-01-01' },
    );
    const namedDec31 = dec31.seats.filter((s) => s.holder !== null).map((s) => s.holder?.full);
    const namedJan1 = jan1.seats.filter((s) => s.holder !== null).map((s) => s.holder?.full);
    expect(namedDec31.length).toBeGreaterThanOrEqual(8);
    expect(namedJan1).toEqual(namedDec31);
    for (const seat of jan1.seats) {
      expect(seat.holderWithheldBeforeTermStart, seat.seatKey).toBe(false);
    }
  });

  it('extracts seat labels without mistaking entity district numbers and keeps multi-ward, multi-district, and co-located offices distinct', () => {
    expect(extractWaSeatLabel('Hospital District 1 Commissioner Pos. #1')).toBe('Position 1');
    expect(extractWaSeatLabel('Hospital District 1 Commissioner Pos. #5')).toBe('Position 5');
    expect(extractWaSeatLabel('Fire District NO. 1 Commissioner NO. 2')).toBe('Position 2');
    expect(extractWaSeatLabel('Council #4')).toBe('Position 4');
    expect(extractWaSeatLabel('Commissioner No. 3')).toBe('Position 3');
    expect(extractWaSeatLabel('Columbia County Commissioner No .2')).toBe('Position 2');
    expect(extractWaSeatLabel('Council - District No. 1 Position No. 2')).toBe(
      'District 1 Position 2',
    );
    expect(extractWaSeatLabel('COUNCIL - WARD 2, POSITION NO. 1')).toBe('Ward 2 Position 1');
    expect(extractWaSeatLabel('Council Ward 1 Position 1')).toBe('Ward 1 Position 1');
    expect(extractWaSeatLabel('Council Ward 3 Position 1')).toBe('Ward 3 Position 1');
    expect(extractWaSeatLabel('Director At-Large No. 1')).toBe('At-Large 1');
    expect(extractWaSeatLabel('SCHOOL DIRECTOR #04 At Large')).toBe('At-Large 4');
    expect(extractWaSeatLabel('At Large- AL#2')).toBe('At-Large 2');
    expect(extractWaSeatLabel('School Director AL5')).toBe('At-Large 5');
    expect(extractWaSeatLabel('County Commissioner; District 3')).toBe('District 3');
    expect(extractWaSeatLabel('Council Residency District 2')).toBe('District 2');
    expect(extractWaSeatLabel('Commissioner Subdivision 4')).toBe('District 4');
    expect(extractWaSeatLabel('District Court Judge Postion 1')).toBe('Position 1');
    expect(extractWaSeatLabel('PUD Comm (3)')).toBe('Position 3');
    expect(extractWaSeatLabel('Mayor')).toBeNull();

    const collisionCsv = [
      '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
      '"Hospital District # 1","Klickitat","Klickitat","Hospital District 1 Commissioner Pos. #1","6-year Regular term, Nonpartisan","Alex Mercer","$0.00"',
      '"Hospital District # 1","Klickitat","Klickitat","Hospital District 1 Commissioner Pos. #2","6-year Regular term, Nonpartisan","Blair Ortiz","$0.00"',
      '"Hospital District # 1","Klickitat","Klickitat","Hospital District 1 Commissioner Pos. #3","6-year Regular term, Nonpartisan","Casey Lin","$0.00"',
      '"Hospital District # 1","Klickitat","Klickitat","Hospital District 1 Commissioner Pos. #4","6-year Regular term, Nonpartisan","Devon Park","$0.00"',
      '"Hospital District # 1","Klickitat","Klickitat","Hospital District 1 Commissioner Pos. #5","6-year Regular term, Nonpartisan","Ellis Shaw","$0.00"',
      '"City of Camas","Clark","Clark","COUNCIL - WARD 1, POSITION NO. 1","4-year Regular term, Nonpartisan","Frankie Brooks","$100.00"',
      '"City of Camas","Clark","Clark","COUNCIL - WARD 2, POSITION NO. 1","4-year Regular term, Nonpartisan","Gale Rivera","$100.00"',
      '"City of Camas","Clark","Clark","COUNCIL - WARD 3, POSITION NO. 1","4-year Regular term, Nonpartisan","Harper Vance","$100.00"',
      '"City of Mount Vernon","Skagit","Skagit","Council Ward 1 Position 1","4-year Regular term, Nonpartisan","Indigo Cruz","$100.00"',
      '"City of Mount Vernon","Skagit","Skagit","Council Ward 2 Position 1","4-year Regular term, Nonpartisan","Jules Quinn","$100.00"',
      '"City of Puyallup Council Dist. 1","Pierce","Pierce","Council - District No. 1 Position No. 1","4-year Regular term, Nonpartisan","Kai Ross","$100.00"',
      '"City of Puyallup Council Dist. 1","Pierce","Pierce","Council - District No. 1 Position No. 2","4-year Regular term, Nonpartisan","Lane Hale","$100.00"',
      '"City of Auburn","King","King","Council Position No. 1","4-year Regular term, Nonpartisan","Morgan Reed","$100.00"',
      '"City of Auburn","King","King","Municipal Court Judge Position No. 1","4-year Regular term, Nonpartisan","Nolan Cole","$100.00"',
      '"Nooksack Valley School District 506","Whatcom","Whatcom","Director At-Large No. 1","4-year Regular term, Nonpartisan","Oakley Stone","$0.00"',
      '"Nooksack Valley School District 506","Whatcom","Whatcom","Director At-Large No. 2","4-year Regular term, Nonpartisan","Parker Tate","$0.00"',
    ].join('\n');

    const built = buildWaRaceListOutput([{ year: 2027, csvText: collisionCsv }], {
      readOn: '2027-01-01',
    });
    expect(built.seats).toHaveLength(16);
    expect(built.seats.filter((s) => s.holder !== null)).toHaveLength(16);
    expect(
      built.seats
        .filter((s) => s.district === 'City of Camas')
        .map((s) => [s.seat, s.holder?.full]),
    ).toEqual([
      ['Ward 1 Position 1', 'Frankie Brooks'],
      ['Ward 2 Position 1', 'Gale Rivera'],
      ['Ward 3 Position 1', 'Harper Vance'],
    ]);
    expect(
      built.seats
        .filter((s) => s.district === 'City of Mount Vernon')
        .map((s) => [s.seat, s.holder?.full]),
    ).toEqual([
      ['Ward 1 Position 1', 'Indigo Cruz'],
      ['Ward 2 Position 1', 'Jules Quinn'],
    ]);
    expect(
      built.seats
        .filter((s) => s.district === 'Hospital District # 1')
        .map((s) => [s.seat, s.holder?.full]),
    ).toEqual([
      ['Position 1', 'Alex Mercer'],
      ['Position 2', 'Blair Ortiz'],
      ['Position 3', 'Casey Lin'],
      ['Position 4', 'Devon Park'],
      ['Position 5', 'Ellis Shaw'],
    ]);
  });

  it('extracts Superior Court position maps per judicial district while respecting the statutory term start guard', () => {
    const csv2028 = [
      '"District","Lead County","County","Office","Term","Incumbent","Filing Fee"',
      '"King County Superior Court","State","King","Judge Position 1","4-year Regular term, Nonpartisan","Avery Stone","$2,446.31"',
      '"King County Superior Court","State","King","Judge Position 24","4-year Regular term, Nonpartisan","Casey A. Lin","$2,446.31"',
      '"Benton, Franklin Superior Court","State","Benton, Franklin","Judge Position 3","4-year Regular term, Nonpartisan","Morgan Hale","$2,446.31"',
    ].join('\n');

    const positionsBeforeJan11 = extractWaSuperiorCourtPositions(
      [
        { year: 2026, csvText: SAMPLE_2026_CSV },
        { year: 2028, csvText: csv2028 },
      ],
      '2027-01-01',
    );
    expect(positionsBeforeJan11.get('King')?.get('avery stone')).toBe(1);
    expect(positionsBeforeJan11.get('King')?.get('casey a. lin')).toBe(24);
    expect(positionsBeforeJan11.get('Benton and Franklin')?.get('morgan hale')).toBe(3);

    const positionsOnJan11 = extractWaSuperiorCourtPositions(
      [
        { year: 2026, csvText: SAMPLE_2026_CSV },
        { year: 2028, csvText: csv2028 },
      ],
      '2027-01-11',
    );
    expect(positionsOnJan11.get('King')?.get('casey lin')).toBe(1);
  });

  it('preserves named Kahlotus duplicate over blank row, keeps Ritzville 2-year vs 4-year At-Large seats distinct, and classifies Cosmopolis bare positions as city', () => {
    const csv = [
      'District,Lead County,County,Office,Term,Incumbent,Filing Fee',
      '"Town of Kahlotus","Franklin","Franklin","Mayor / Position 1","4-year Regular term, Nonpartisan","","$0.00"',
      '"Town of Kahlotus","Franklin","Franklin","Mayor / Position 1","4-year Regular term, Nonpartisan","Alex Kahlotus","$0.00"',
      '"City of Ritzville","Adams","Adams","Councilmember At-Large","2-year Regular term, Nonpartisan","Jordan TwoYear","$0.00"',
      '"City of Ritzville","Adams","Adams","Councilmember At-Large","4-year Regular term, Nonpartisan","Casey FourYear","$0.00"',
      '"City of Cosmopolis","Grays Harbor","Grays Harbor","Position 1","4-year Regular term, Nonpartisan","Morgan Cosmo","$0.00"',
    ].join('\n');

    const built = buildWaRaceListOutput([{ year: 2029, csvText: csv }], { readOn: '2026-12-30' });
    const kahlotus = built.seats.filter((s) => s.district === 'Town of Kahlotus');
    expect(kahlotus).toHaveLength(1);
    expect(kahlotus[0]?.holder?.full).toBe('Alex Kahlotus');
    expect(kahlotus[0]?.vacant).toBe(false);

    const ritzville = built.seats.filter((s) => s.district === 'City of Ritzville');
    expect(ritzville).toHaveLength(2);
    expect(ritzville.map((s) => s.termYears).sort()).toEqual([2, 4]);

    const cosmopolis = built.seats.find((s) => s.district === 'City of Cosmopolis');
    expect(cosmopolis?.kind).toBe('city');
    expect(cosmopolis?.seat).toBe('Position 1');
  });
});
