// Verified Minnesota towns holding general elections in November of even years
// (Minn. Stat. 205.075, subd. 2; officer terms under Minn. Stat. 367.03, subds. 4 and 4a),
// keyed by Census jurisdiction key with checked clerk/treasurer 4-year cycles and supervisor
// term lengths and stagger classes from Minnesota Secretary of State 2018-2026 election files.

export type MnTownStaggerGroup = {
  readonly group: 'A' | 'B' | 'C';
  readonly seats: number;
  readonly every: 4 | 6;
  readonly first: number;
};

export type MnNovemberTownSchedule = {
  readonly clerkFirstYear: 2024 | 2026 | null;
  readonly treasurerFirstYear: 2024 | 2026 | null;
  /**
   * Proven statutory supervisor term (4 years under Minn. Stat. 367.03, subd. 4 or 6 years under
   * subd. 4a), or null when the town is likely six-year or unconfirmed so sitting supervisors are
   * never ended early.
   */
  readonly supervisorTermYears: 4 | 6 | null;
  readonly supervisorSeats: 3 | 5 | null;
  /**
   * Optional ISO date on which an approved board-size expansion to 5 seats takes effect (Minn.
   * Stat. 367.33), so active rosters do not show two empty seats before the added seats exist.
   */
  readonly supervisorSeatsEffectiveOn?: string | null;
  readonly supervisorStagger: readonly MnTownStaggerGroup[];
  readonly likelySixYearSupervisors: boolean;
};

type SupCode =
  '4_3_12' | '4_3_21' | '4_5_23' | '4_5_32' | '4_5_32_2029' | '6_3' | '6_likely' | 'unsolved';
type CompactRow = readonly [
  unitKey: string,
  clerkFirstYear: 2024 | 2026 | null,
  treasurerFirstYear: 2024 | 2026 | null,
  supervisor: SupCode,
];

const STAGGER_4_3_12: readonly MnTownStaggerGroup[] = Object.freeze([
  { group: 'A', seats: 1, every: 4, first: 2024 },
  { group: 'B', seats: 2, every: 4, first: 2026 },
]);
const STAGGER_4_3_21: readonly MnTownStaggerGroup[] = Object.freeze([
  { group: 'A', seats: 2, every: 4, first: 2024 },
  { group: 'B', seats: 1, every: 4, first: 2026 },
]);
const STAGGER_4_5_23: readonly MnTownStaggerGroup[] = Object.freeze([
  { group: 'A', seats: 2, every: 4, first: 2024 },
  { group: 'B', seats: 3, every: 4, first: 2026 },
]);
const STAGGER_4_5_32: readonly MnTownStaggerGroup[] = Object.freeze([
  { group: 'A', seats: 3, every: 4, first: 2024 },
  { group: 'B', seats: 2, every: 4, first: 2026 },
]);
const STAGGER_6_3: readonly MnTownStaggerGroup[] = Object.freeze([
  { group: 'A', seats: 1, every: 6, first: 2022 },
  { group: 'B', seats: 1, every: 6, first: 2024 },
  { group: 'C', seats: 1, every: 6, first: 2026 },
]);
const NO_STAGGER: readonly MnTownStaggerGroup[] = Object.freeze([]);

function expandRow(row: CompactRow): [string, MnNovemberTownSchedule] {
  const [unitKey, clerkFirstYear, treasurerFirstYear, code] = row;
  switch (code) {
    case '4_3_12':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 4,
          supervisorSeats: 3,
          supervisorStagger: STAGGER_4_3_12,
          likelySixYearSupervisors: false,
        },
      ];
    case '4_3_21':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 4,
          supervisorSeats: 3,
          supervisorStagger: STAGGER_4_3_21,
          likelySixYearSupervisors: false,
        },
      ];
    case '4_5_23':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 4,
          supervisorSeats: 5,
          supervisorStagger: STAGGER_4_5_23,
          likelySixYearSupervisors: false,
        },
      ];
    case '4_5_32':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 4,
          supervisorSeats: 5,
          supervisorStagger: STAGGER_4_5_32,
          likelySixYearSupervisors: false,
        },
      ];
    case '4_5_32_2029':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 4,
          supervisorSeats: 5,
          supervisorSeatsEffectiveOn: '2029-01-01',
          supervisorStagger: STAGGER_4_5_32,
          likelySixYearSupervisors: false,
        },
      ];
    case '6_3':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: 6,
          supervisorSeats: 3,
          supervisorStagger: STAGGER_6_3,
          likelySixYearSupervisors: false,
        },
      ];
    case '6_likely':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: null,
          supervisorSeats: null,
          supervisorStagger: NO_STAGGER,
          likelySixYearSupervisors: true,
        },
      ];
    case 'unsolved':
      return [
        unitKey,
        {
          clerkFirstYear,
          treasurerFirstYear,
          supervisorTermYears: null,
          supervisorSeats: null,
          supervisorStagger: NO_STAGGER,
          likelySixYearSupervisors: false,
        },
      ];
  }
}

const COMPACT_NOVEMBER_TOWNS: readonly CompactRow[] = [
  ['census:106939', 2024, 2026, '4_3_12'],
  ['census:106940', 2024, 2026, 'unsolved'],
  ['census:106942', 2024, 2026, '4_3_12'],
  ['census:106943', null, null, '4_5_32'],
  ['census:106961', 2024, null, '4_3_12'],
  ['census:106962', 2026, 2024, '4_3_21'],
  ['census:106963', 2026, 2024, '4_3_21'],
  ['census:106964', 2026, 2024, '4_3_12'],
  ['census:106965', 2026, 2024, '4_3_21'],
  ['census:106968', 2024, 2026, '4_3_12'],
  ['census:106970', 2026, 2024, '4_3_21'],
  ['census:106972', null, null, '4_3_12'],
  ['census:106973', null, null, '4_3_12'],
  ['census:106974', null, null, '4_3_21'],
  ['census:106976', null, null, '4_3_12'],
  ['census:106977', null, 2024, 'unsolved'],
  ['census:106978', null, 2024, '4_3_21'],
  ['census:106979', null, null, '4_3_12'],
  ['census:106986', 2026, null, '4_3_21'],
  ['census:106987', 2024, 2026, '6_likely'],
  ['census:106988', 2024, 2026, '4_3_12'],
  ['census:106989', 2024, 2026, 'unsolved'],
  ['census:106991', 2026, 2024, '4_3_12'],
  ['census:106992', 2026, null, '4_3_12'],
  ['census:106993', 2026, 2024, '4_3_21'],
  ['census:106994', 2024, 2026, '4_3_12'],
  ['census:106995', 2026, null, '4_3_12'],
  ['census:107000', null, null, 'unsolved'],
  ['census:107005', 2024, 2026, 'unsolved'],
  ['census:107009', 2026, null, '4_3_21'],
  ['census:107010', null, null, '4_3_21'],
  ['census:107012', 2026, 2024, '4_3_21'],
  ['census:107016', 2026, 2024, '4_3_21'],
  ['census:107017', 2026, null, '4_3_21'],
  ['census:107018', 2024, 2026, '4_3_12'],
  ['census:107029', 2024, 2026, '4_3_12'],
  ['census:107032', null, 2024, 'unsolved'],
  ['census:107033', null, null, '4_3_12'],
  ['census:107034', 2024, 2026, '4_3_12'],
  ['census:107038', 2024, 2026, '4_3_12'],
  ['census:107043', 2024, 2026, '6_3'],
  ['census:107044', 2024, 2026, '6_3'],
  ['census:107045', 2024, 2026, '6_3'],
  ['census:107046', 2024, 2026, '6_3'],
  ['census:107047', 2024, 2026, '4_3_12'],
  ['census:107048', null, null, '6_3'],
  ['census:107049', 2024, 2026, '4_3_12'],
  ['census:107051', 2024, 2026, '4_3_12'],
  ['census:107052', 2024, 2026, '4_3_12'],
  ['census:107053', 2024, null, '4_3_12'],
  ['census:107059', 2024, 2026, '4_3_21'],
  ['census:107061', 2024, 2026, '4_3_12'],
  ['census:107062', 2024, 2026, '4_3_12'],
  ['census:107063', 2024, 2026, '4_3_12'],
  ['census:107064', null, null, '6_3'],
  ['census:107065', 2026, 2024, '4_3_21'],
  ['census:107066', 2024, 2026, '6_3'],
  ['census:107067', null, null, '4_3_21'],
  ['census:107069', 2024, 2026, '4_3_12'],
  ['census:107070', 2024, 2026, '4_3_12'],
  ['census:107071', 2024, 2026, '4_3_12'],
  ['census:107072', 2024, 2026, '4_3_12'],
  ['census:107073', 2024, 2026, '4_3_12'],
  ['census:107078', 2024, 2026, '4_3_12'],
  ['census:107085', 2024, 2026, '4_5_32'],
  ['census:107092', 2026, 2024, '4_3_21'],
  ['census:107094', 2024, null, '4_5_32'],
  ['census:107095', 2024, 2026, '4_3_12'],
  ['census:107096', 2026, 2024, '6_3'],
  ['census:107097', 2026, 2024, '4_3_21'],
  ['census:107098', 2024, 2026, '4_3_12'],
  ['census:107099', null, 2024, 'unsolved'],
  ['census:107109', 2024, 2026, '6_likely'],
  ['census:107113', 2026, 2024, '4_3_21'],
  ['census:107123', null, null, '4_3_12'],
  ['census:107125', null, 2024, '4_3_12'],
  ['census:107130', 2024, null, '6_3'],
  ['census:107131', null, null, 'unsolved'],
  ['census:107139', 2024, 2026, '4_3_12'],
  ['census:107140', 2026, null, '4_3_12'],
  ['census:107143', 2024, 2026, '4_3_12'],
  ['census:107145', null, null, '6_likely'],
  ['census:107146', 2026, 2024, '4_3_12'],
  ['census:107148', 2024, 2026, '4_3_12'],
  ['census:107151', null, 2026, 'unsolved'],
  ['census:107152', 2024, 2026, '4_3_12'],
  ['census:107153', 2024, 2026, '4_3_12'],
  ['census:107159', null, null, '4_3_21'],
  ['census:107160', 2024, 2026, '4_3_21'],
  ['census:107162', 2026, null, 'unsolved'],
  ['census:107163', 2026, null, '4_3_21'],
  ['census:107164', 2026, null, '4_3_21'],
  ['census:107168', 2026, 2024, 'unsolved'],
  ['census:107170', null, 2024, '4_5_32'],
  ['census:107172', null, null, 'unsolved'],
  ['census:107173', 2026, 2024, '4_3_21'],
  ['census:107175', 2024, 2026, '4_3_12'],
  ['census:107177', null, null, '6_likely'],
  ['census:107178', 2024, 2026, 'unsolved'],
  ['census:107181', 2026, 2024, '4_3_21'],
  ['census:107183', null, null, '4_3_21'],
  ['census:107184', 2024, 2026, '4_3_21'],
  ['census:107186', 2024, 2026, '6_3'],
  ['census:107189', 2026, 2024, '4_3_12'],
  ['census:107190', 2024, 2026, '4_3_12'],
  ['census:107208', null, null, '4_3_12'],
  ['census:128796', null, 2024, '4_3_12'],
  ['census:128797', 2024, 2026, '4_3_21'],
  ['census:128799', null, null, '4_3_21'],
  ['census:128800', 2024, 2026, '4_3_21'],
  ['census:128801', 2026, 2024, '4_3_21'],
  ['census:128802', null, null, '4_3_21'],
  ['census:128803', 2024, 2026, 'unsolved'],
  ['census:128804', 2026, 2024, '4_3_21'],
  ['census:128805', 2026, 2024, '4_3_21'],
  ['census:128810', 2024, 2026, '4_3_12'],
  ['census:128819', 2024, 2026, '4_3_12'],
  ['census:128820', 2024, 2026, '4_3_12'],
  ['census:128821', 2026, 2024, '4_3_21'],
  ['census:128822', null, null, '4_3_21'],
  ['census:128823', 2026, 2024, '4_3_21'],
  ['census:128825', 2024, 2026, '4_3_12'],
  ['census:128826', null, null, '4_3_12'],
  ['census:128827', null, null, '6_3'],
  ['census:128828', 2026, 2024, '4_3_21'],
  ['census:128829', 2024, 2026, '4_3_12'],
  ['census:128830', null, null, '4_3_12'],
  ['census:128831', 2026, 2024, 'unsolved'],
  ['census:128832', 2026, 2024, '4_3_21'],
  ['census:128833', null, 2026, '4_3_12'],
  ['census:128834', 2024, 2026, '4_3_12'],
  ['census:128835', 2026, null, 'unsolved'],
  ['census:128836', 2024, 2026, '4_3_12'],
  ['census:128837', 2024, 2026, '4_3_12'],
  ['census:128838', 2026, 2024, '4_3_21'],
  ['census:128839', 2024, 2026, 'unsolved'],
  ['census:128840', null, null, '4_5_32'],
  ['census:128841', 2026, 2024, '4_3_21'],
  ['census:128842', null, null, '4_3_12'],
  ['census:128843', 2026, 2024, '4_3_21'],
  ['census:128844', null, 2024, '4_3_21'],
  ['census:128845', null, null, '4_3_21'],
  ['census:128855', 2024, 2026, '4_3_12'],
  ['census:128857', null, null, '4_3_21'],
  ['census:128858', 2024, 2026, '4_3_12'],
  ['census:128859', 2024, null, '4_3_12'],
  ['census:128860', 2024, 2026, '4_3_12'],
  ['census:128862', null, 2026, '4_3_12'],
  ['census:128863', null, null, '4_3_12'],
  ['census:128864', 2026, 2024, '4_3_21'],
  ['census:128866', null, null, '4_3_21'],
  ['census:128871', 2026, 2024, '4_3_21'],
  ['census:128874', 2026, null, 'unsolved'],
  ['census:128875', 2024, 2026, '4_3_21'],
  ['census:128878', 2024, 2026, 'unsolved'],
  ['census:128887', null, null, '4_3_21'],
  ['census:128888', 2026, 2024, '4_3_21'],
  ['census:128899', 2026, 2024, '4_3_21'],
  ['census:128900', 2024, 2026, '4_3_12'],
  ['census:128901', 2024, null, '4_3_12'],
  ['census:128902', 2026, 2024, 'unsolved'],
  ['census:128904', 2024, 2026, '4_3_12'],
  ['census:128905', 2026, 2024, '4_3_21'],
  ['census:128906', null, null, '4_3_12'],
  ['census:128907', 2026, 2024, 'unsolved'],
  ['census:128908', 2026, 2024, '4_3_21'],
  ['census:128909', 2024, 2026, '4_3_12'],
  ['census:128910', 2026, 2024, '4_3_21'],
  ['census:128911', 2024, 2026, '4_3_12'],
  ['census:128912', 2026, 2024, 'unsolved'],
  ['census:128927', 2024, 2026, '6_3'],
  ['census:128928', 2024, null, '6_3'],
  ['census:128930', 2024, 2026, '6_3'],
  ['census:128931', 2024, 2026, '4_3_12'],
  ['census:128932', 2024, 2026, '6_3'],
  ['census:128933', 2024, null, 'unsolved'],
  ['census:128934', 2024, null, '4_3_12'],
  ['census:128940', 2024, 2026, '6_3'],
  ['census:128942', 2024, 2026, '4_3_12'],
  ['census:128943', null, 2026, '4_3_21'],
  ['census:128950', 2024, 2026, '4_3_12'],
  ['census:128951', 2024, 2026, '4_3_12'],
  ['census:128952', null, 2026, '4_3_21'],
  ['census:128953', 2024, 2026, '4_3_12'],
  ['census:128954', null, null, '4_3_12'],
  ['census:128955', 2024, 2026, '4_3_12'],
  ['census:128957', 2024, null, '4_3_12'],
  ['census:128958', 2024, 2026, '4_3_12'],
  ['census:128959', null, 2026, '4_3_21'],
  ['census:128960', 2024, 2026, '4_3_12'],
  ['census:128965', null, 2026, 'unsolved'],
  ['census:128969', null, 2024, '4_3_21'],
  ['census:128974', null, null, 'unsolved'],
  ['census:128977', null, null, '4_3_12'],
  ['census:128978', 2026, 2024, '4_3_21'],
  ['census:128980', null, null, '4_3_21'],
  ['census:128981', null, null, '6_likely'],
  ['census:128982', 2026, null, 'unsolved'],
  ['census:128985', 2026, null, 'unsolved'],
  ['census:128986', 2024, 2026, '4_3_12'],
  ['census:128987', 2026, 2024, 'unsolved'],
  ['census:128988', 2026, 2024, 'unsolved'],
  ['census:128989', 2026, 2024, 'unsolved'],
  ['census:128993', 2026, 2024, '4_3_21'],
  ['census:129001', 2024, 2026, '4_3_12'],
  ['census:129011', null, null, 'unsolved'],
  ['census:129023', 2024, 2026, '4_3_12'],
  ['census:129026', 2026, 2024, '4_3_21'],
  ['census:129028', 2024, 2026, '4_3_21'],
  ['census:129030', 2024, 2026, '6_3'],
  ['census:129045', 2024, 2026, '4_3_12'],
  ['census:129058', 2024, 2026, '4_3_12'],
  ['census:129059', 2024, 2026, '4_3_12'],
  ['census:129060', 2024, 2026, '4_3_12'],
  ['census:129062', 2024, 2026, '4_3_12'],
  ['census:129064', 2024, 2026, '4_3_12'],
  ['census:129065', 2024, 2026, '4_3_12'],
  ['census:129071', 2024, 2026, '4_3_21'],
  ['census:129073', null, null, '4_3_12'],
  ['census:129074', 2024, 2026, '4_3_12'],
  ['census:129076', 2026, 2024, '4_3_21'],
  ['census:129077', 2024, 2026, '4_3_21'],
  ['census:129078', null, null, 'unsolved'],
  ['census:129081', 2026, 2024, '4_3_21'],
  ['census:129083', 2026, null, '6_3'],
  ['census:129097', 2024, 2026, 'unsolved'],
  ['census:129099', 2024, 2026, '4_3_12'],
  ['census:129100', 2024, 2026, '4_3_12'],
  ['census:129101', null, 2024, 'unsolved'],
  ['census:129104', 2024, 2026, '4_3_21'],
  ['census:129107', 2024, 2026, '6_likely'],
  ['census:129108', 2024, 2026, '4_3_21'],
  ['census:129109', 2024, null, '4_3_12'],
  ['census:129110', 2024, 2026, '4_3_12'],
  ['census:129111', null, 2024, '4_3_21'],
  ['census:129113', null, null, '4_3_12'],
  ['census:129114', 2026, 2024, '6_likely'],
  ['census:129117', null, null, '4_3_12'],
  ['census:129136', 2026, 2024, '4_3_12'],
  ['census:129138', 2026, 2024, '4_3_12'],
  ['census:138651', 2026, 2024, '4_3_21'],
  ['census:138652', null, null, '4_5_23'],
  ['census:138653', 2024, 2026, '4_3_21'],
  ['census:138656', null, null, '4_3_12'],
  ['census:138657', 2024, 2026, '4_3_12'],
  ['census:138659', 2024, 2026, '6_3'],
  ['census:138660', 2026, null, '4_3_21'],
  ['census:138662', null, null, '4_3_12'],
  ['census:138663', 2026, 2024, '6_3'],
  ['census:138664', 2026, 2024, '4_3_21'],
  ['census:138665', 2024, 2026, 'unsolved'],
  ['census:138666', 2024, 2026, '4_3_12'],
  ['census:138668', 2024, 2024, '4_3_12'],
  ['census:138669', 2024, 2026, '4_3_12'],
  ['census:138673', 2026, 2024, 'unsolved'],
  ['census:138677', 2024, 2026, '6_likely'],
  ['census:138678', 2026, 2026, '4_3_12'],
  ['census:138683', 2024, 2026, 'unsolved'],
  ['census:138684', null, 2026, '4_3_12'],
  ['census:138686', 2024, null, '6_3'],
  ['census:167701', 2024, 2026, '4_3_12'],
  ['census:167702', 2024, 2026, '4_3_12'],
  ['census:167703', null, null, 'unsolved'],
  ['census:167704', null, 2024, '4_3_21'],
  ['census:167706', 2026, 2024, 'unsolved'],
  ['census:167709', 2026, null, '4_3_21'],
  ['census:167714', 2026, 2024, '4_3_21'],
  ['census:167715', null, null, '4_3_21'],
  ['census:167731', 2024, 2026, '4_3_12'],
  ['census:167739', 2024, 2026, '4_3_12'],
  ['census:167746', 2024, 2026, '4_3_12'],
  ['census:167767', 2026, 2024, '4_3_21'],
  ['census:167768', 2026, 2024, '4_3_21'],
  ['census:167769', null, 2026, '4_3_21'],
  ['census:167770', 2024, null, '4_3_12'],
  ['census:167771', 2026, 2024, '4_3_21'],
  ['census:167772', 2026, null, '4_3_21'],
  ['census:167773', 2024, 2026, '4_3_21'],
  ['census:167774', 2026, 2024, '4_3_21'],
  ['census:167775', null, null, '4_3_12'],
  ['census:167776', null, null, '4_3_12'],
  ['census:167777', 2026, 2024, '4_3_21'],
  ['census:167779', null, null, '4_5_32'],
  ['census:167780', 2026, 2024, '4_3_21'],
  ['census:167781', null, null, '4_3_12'],
  ['census:167782', 2026, 2024, '4_3_21'],
  ['census:167783', 2026, 2024, '4_3_12'],
  ['census:167784', null, null, '4_5_23'],
  ['census:167785', 2026, 2024, '4_3_21'],
  ['census:167789', 2024, 2026, '4_3_12'],
  ['census:167790', 2024, 2026, '4_3_12'],
  ['census:167792', 2024, 2026, '4_3_12'],
  ['census:167793', 2024, 2026, '4_3_12'],
  ['census:167794', 2024, 2026, '4_3_12'],
  ['census:167795', 2026, 2024, '4_3_21'],
  ['census:167796', 2024, 2026, '4_3_12'],
  ['census:167797', 2024, 2026, '4_3_12'],
  ['census:167798', 2026, 2024, '4_3_21'],
  ['census:167799', 2024, 2026, '4_3_12'],
  ['census:167800', 2024, 2026, '4_3_12'],
  ['census:167801', 2026, 2024, '4_3_21'],
  ['census:167802', 2026, 2024, '4_3_21'],
  ['census:167803', 2024, 2026, '4_3_12'],
  ['census:167804', null, null, '4_3_12'],
  ['census:167805', 2026, 2024, '4_3_21'],
  ['census:167806', null, null, '4_3_12'],
  ['census:167807', 2026, 2024, '4_3_21'],
  ['census:167808', null, null, '4_5_23'],
  ['census:167809', null, null, '4_3_21'],
  ['census:167810', null, null, '4_3_21'],
  ['census:167811', null, null, '4_3_21'],
  ['census:167812', null, null, 'unsolved'],
  ['census:167813', 2024, 2026, '4_3_12'],
  ['census:167814', 2024, 2026, '4_3_12'],
  ['census:167815', 2026, 2024, 'unsolved'],
  ['census:167816', 2026, 2024, '4_3_21'],
  ['census:167817', null, null, '4_3_21'],
  ['census:167818', null, 2024, '4_3_21'],
  ['census:167819', null, null, '4_3_21'],
  ['census:167820', null, null, '4_5_23'],
  ['census:167821', null, 2026, '4_3_12'],
  ['census:167822', 2026, 2024, '4_3_21'],
  ['census:167823', null, null, '4_3_12'],
  ['census:167825', 2024, 2026, '4_3_12'],
  ['census:167826', 2024, 2026, '4_3_12'],
  ['census:167836', null, null, '4_5_32'],
  ['census:167858', 2024, 2026, '4_3_12'],
  ['census:167859', 2024, 2026, '6_likely'],
  ['census:167860', 2024, 2026, '4_3_12'],
  ['census:167862', 2026, null, '6_likely'],
  ['census:167864', 2024, 2026, '4_3_12'],
  ['census:167865', 2024, 2026, '6_likely'],
  ['census:167867', 2024, 2026, '4_3_12'],
  ['census:167868', 2024, null, '4_3_12'],
  ['census:167869', 2024, 2026, '4_3_12'],
  ['census:167870', 2024, 2026, '4_3_12'],
  ['census:167871', null, null, '4_3_12'],
  ['census:167874', null, null, '4_3_21'],
  ['census:167878', null, null, '4_3_12'],
  ['census:167879', null, 2024, '4_3_12'],
  ['census:167880', 2026, 2024, '4_3_12'],
  ['census:167881', 2024, 2026, '4_3_12'],
  ['census:167882', 2024, 2026, '4_3_12'],
  ['census:167884', 2026, 2024, '4_3_21'],
  ['census:167885', 2026, null, '4_3_21'],
  ['census:167887', 2024, 2026, '4_3_12'],
  ['census:167889', 2026, 2024, '4_3_21'],
  ['census:167895', null, 2026, 'unsolved'],
  ['census:167906', null, null, '4_3_21'],
  ['census:167908', null, null, '4_3_21'],
  ['census:167909', null, 2026, 'unsolved'],
  ['census:167910', null, null, '4_3_12'],
  ['census:167911', null, null, '4_3_21'],
  ['census:167914', 2026, 2024, '4_3_21'],
  ['census:167933', 2026, 2024, '4_3_21'],
  ['census:167935', 2026, 2024, '4_3_21'],
  ['census:167936', 2026, 2024, '4_3_21'],
  ['census:167937', 2026, 2024, '4_3_21'],
  ['census:167940', null, null, '4_3_21'],
  ['census:167942', 2026, null, '4_3_12'],
  ['census:167944', 2024, 2026, '4_3_12'],
  ['census:167945', 2024, 2026, '4_3_21'],
  ['census:167952', 2024, 2026, '4_3_12'],
  ['census:167953', 2024, 2026, '4_3_12'],
  ['census:167954', 2024, 2026, 'unsolved'],
  ['census:167956', 2026, 2024, '4_3_21'],
  ['census:167957', 2024, 2026, '4_3_12'],
  ['census:167958', 2024, 2026, 'unsolved'],
  ['census:167968', 2026, 2024, '4_3_21'],
  ['census:167969', null, null, '4_3_21'],
  ['census:167970', 2026, 2024, '4_3_12'],
  ['census:167971', 2026, null, '4_3_21'],
  ['census:167972', null, 2026, '4_5_23'],
  ['census:167973', 2026, 2024, '4_3_12'],
  ['census:167974', null, 2024, '4_3_21'],
  ['census:167975', 2026, 2024, '4_3_21'],
  ['census:167976', 2026, 2024, '4_3_12'],
  ['census:167977', 2024, 2026, '4_3_12'],
  ['census:167978', 2026, 2024, '4_3_12'],
  ['census:167979', null, null, '4_3_12'],
  ['census:167981', 2024, 2026, 'unsolved'],
  ['census:167983', 2024, 2026, '4_3_12'],
  ['census:167984', 2026, 2024, '6_3'],
  ['census:167986', null, null, '4_3_21'],
  ['census:167989', 2026, 2024, '4_3_21'],
  ['census:167990', null, null, '4_3_12'],
  ['census:167991', 2024, 2026, '4_3_12'],
  ['census:167994', null, null, '4_5_23'],
  ['census:167996', 2026, 2024, '4_3_12'],
  ['census:167998', 2024, 2026, '4_3_12'],
  ['census:167999', 2026, 2024, '4_3_21'],
  ['census:168000', 2026, 2024, '4_3_21'],
  ['census:168001', 2024, 2026, '4_3_12'],
  ['census:168002', 2024, 2026, '4_3_12'],
  ['census:168003', 2024, 2026, '4_3_12'],
  ['census:168004', 2024, 2026, '4_3_21'],
  ['census:168005', 2024, 2026, '4_3_12'],
  ['census:168006', 2026, 2024, '4_3_12'],
  ['census:168007', 2026, 2024, '4_3_12'],
  ['census:168009', 2026, 2024, '4_3_21'],
  ['census:168013', null, 2026, 'unsolved'],
  ['census:168017', 2024, 2026, '4_3_12'],
  ['census:168022', null, null, 'unsolved'],
  ['census:168034', 2024, 2026, '4_3_12'],
  ['census:168035', 2024, 2026, '6_3'],
  ['census:168036', 2024, 2026, '6_3'],
  ['census:168037', 2024, 2026, '6_3'],
  ['census:168038', 2024, 2026, '6_3'],
  ['census:168039', 2024, 2026, '6_3'],
  ['census:168040', 2024, 2026, '6_3'],
  ['census:168041', 2024, 2026, '4_3_12'],
  ['census:168042', 2024, 2026, '6_3'],
  ['census:168043', 2024, 2026, '6_3'],
  ['census:168044', 2024, 2026, '6_3'],
  ['census:168045', 2024, 2026, '6_3'],
  ['census:168046', 2024, null, '6_3'],
  ['census:168047', 2024, 2026, '4_3_12'],
  ['census:168048', 2024, 2026, '4_3_21'],
  ['census:168049', 2026, 2024, '4_3_12'],
  ['census:168051', 2024, 2026, '4_3_12'],
  ['census:168056', 2024, 2026, '4_3_12'],
  ['census:168060', 2024, 2026, '6_likely'],
  ['census:168063', 2026, 2024, '4_3_21'],
  ['census:168064', 2026, null, 'unsolved'],
  ['census:168068', 2024, 2026, '6_likely'],
  ['census:168071', 2024, 2026, '4_3_12'],
  ['census:168076', 2024, 2026, '4_3_12'],
  ['census:168077', 2024, null, '4_3_12'],
  ['census:168079', 2024, 2026, '4_3_12'],
  ['census:168081', null, null, '4_3_21'],
  ['census:168082', 2024, 2026, '4_3_12'],
  ['census:168085', null, null, '4_3_21'],
  ['census:168087', null, null, '4_3_21'],
  ['census:168091', 2026, 2024, '4_3_21'],
  ['census:168093', 2026, 2024, '6_3'],
  ['census:168096', 2024, 2026, '6_3'],
  ['census:168097', 2026, null, 'unsolved'],
  ['census:168100', null, 2024, '4_3_12'],
  ['census:168101', 2024, 2026, '4_3_12'],
  ['census:168102', 2024, 2026, '4_3_12'],
  ['census:168103', 2026, null, '4_3_21'],
  ['census:168104', 2026, null, '4_3_21'],
  ['census:168105', null, 2026, '6_likely'],
  ['census:168106', 2024, 2026, '4_3_12'],
  ['census:168108', 2024, 2026, '4_3_21'],
  ['census:168109', 2026, null, '4_3_12'],
  ['census:168110', 2024, 2026, '4_3_12'],
  ['census:168111', 2026, 2024, 'unsolved'],
  ['census:168113', 2024, 2026, '4_3_12'],
  ['census:168114', 2024, 2026, '6_3'],
  ['census:168115', null, null, '4_3_21'],
  ['census:168116', 2024, 2026, '4_3_12'],
  ['census:168117', 2024, 2026, '4_3_12'],
  ['census:168118', 2024, 2026, '4_3_12'],
  ['census:168119', 2024, 2026, '4_3_12'],
  ['census:168120', 2024, 2026, '4_3_12'],
  ['census:168121', 2024, 2026, '6_3'],
  ['census:168122', 2024, 2026, '4_3_12'],
  ['census:168123', null, 2026, 'unsolved'],
  ['census:168135', 2024, 2026, '4_3_12'],
  ['census:168142', 2026, null, '4_3_12'],
  ['census:168146', 2024, null, '4_3_12'],
  ['census:168147', 2026, 2024, 'unsolved'],
  ['census:168153', 2024, 2026, '4_3_12'],
  ['census:168155', 2024, 2026, '4_3_12'],
  ['census:168157', 2024, 2026, '4_3_12'],
  ['census:168160', 2024, 2026, '4_3_12'],
  ['census:168164', 2024, 2026, '4_3_12'],
  ['census:168167', 2024, 2026, '4_3_21'],
  ['census:168171', 2024, 2026, '4_3_12'],
  ['census:168184', 2024, 2026, '4_3_12'],
  ['census:168185', 2024, 2026, '4_3_12'],
  ['census:168186', 2026, 2024, '6_3'],
  ['census:168187', 2026, 2024, '4_3_21'],
  ['census:168188', 2026, 2026, '4_3_21'],
  ['census:168189', 2026, 2024, '4_3_12'],
  ['census:168190', 2024, null, '4_3_21'],
  ['census:168192', 2026, 2024, 'unsolved'],
  ['census:168193', 2024, 2026, 'unsolved'],
  ['census:168195', null, 2024, 'unsolved'],
  ['census:168196', null, null, 'unsolved'],
  ['census:168197', 2026, 2024, '4_3_21'],
  ['census:168199', 2026, 2024, 'unsolved'],
  ['census:168200', 2026, 2024, '4_3_12'],
  ['census:168219', 2026, 2024, '4_3_21'],
  ['census:168223', 2026, 2024, '4_3_21'],
  ['census:168225', null, null, '4_5_23'],
  ['census:168239', null, null, '4_3_12'],
  ['census:168243', 2026, 2024, '4_3_21'],
  ['census:168247', 2026, 2024, '6_3'],
  ['census:168248', 2026, 2024, '6_3'],
  ['census:168264', null, null, '4_3_12'],
  ['census:168272', null, 2024, '4_5_32'],
  ['census:168275', null, null, '4_5_32_2029'],
  ['census:168279', null, null, 'unsolved'],
  ['census:168281', 2026, 2024, 'unsolved'],
  ['census:168282', 2026, 2024, '4_3_21'],
  ['census:168283', 2024, 2026, '6_likely'],
  ['census:168286', 2026, 2024, '4_3_21'],
  ['census:168289', 2024, 2026, 'unsolved'],
  ['census:168292', null, null, 'unsolved'],
  ['census:168304', null, 2026, 'unsolved'],
  ['census:168311', 2024, 2026, 'unsolved'],
  ['census:168316', null, null, '4_3_12'],
  ['census:168318', 2024, 2026, '4_3_12'],
  ['census:168319', 2024, null, 'unsolved'],
  ['census:168320', 2024, 2026, '6_likely'],
  ['census:168321', 2024, 2026, '4_3_12'],
  ['census:168331', 2026, 2024, '4_3_21'],
  ['census:168334', 2026, 2024, '6_3'],
  ['census:168343', 2024, 2026, '4_3_21'],
  ['census:168348', null, 2026, 'unsolved'],
  ['census:168357', null, null, '6_likely'],
  ['census:168358', 2024, 2026, '4_3_12'],
  ['census:168359', 2024, 2026, 'unsolved'],
  ['census:168360', 2024, 2026, '4_3_12'],
  ['census:168361', 2024, 2026, '4_3_12'],
  ['census:168362', 2024, 2026, '4_3_12'],
  ['census:168363', 2024, 2026, '4_3_12'],
  ['census:168364', 2024, 2026, '4_3_12'],
  ['census:168365', 2024, 2026, '4_3_12'],
  ['census:168367', 2024, 2026, '4_3_12'],
  ['census:168368', null, 2026, 'unsolved'],
  ['census:168369', 2024, 2026, '4_3_12'],
  ['census:168371', 2024, 2026, '4_3_12'],
  ['census:168372', 2024, 2026, '4_3_12'],
  ['census:168373', 2024, 2026, '4_3_12'],
  ['census:168375', 2026, 2024, '4_3_12'],
  ['census:168379', 2024, null, '4_3_21'],
  ['census:168385', 2024, null, '4_5_23'],
  ['census:168386', 2024, 2026, 'unsolved'],
  ['census:168387', null, null, '4_5_23'],
  ['census:168392', null, null, '6_3'],
  ['census:168399', 2026, 2024, '4_3_21'],
  ['census:168402', null, null, '6_likely'],
  ['census:168403', 2026, null, 'unsolved'],
  ['census:168410', 2026, 2024, '4_3_21'],
  ['census:168411', 2024, 2026, '6_likely'],
  ['census:168413', 2024, 2026, '4_3_12'],
  ['census:168414', null, null, '4_3_21'],
  ['census:168415', 2024, 2026, '4_3_12'],
  ['census:168416', 2024, 2026, 'unsolved'],
  ['census:168420', 2024, 2026, '4_5_23'],
  ['census:168421', 2026, 2024, '4_3_21'],
  ['census:168422', 2026, 2024, '6_3'],
  ['census:168423', 2026, 2024, '4_3_21'],
  ['census:168424', 2026, 2024, '4_3_21'],
  ['census:168425', null, 2024, '4_3_21'],
  ['census:168426', 2026, 2024, '6_3'],
  ['census:168427', 2026, 2024, '6_3'],
  ['census:168428', 2026, 2024, '4_3_21'],
  ['census:168431', 2024, 2026, '4_3_12'],
  ['census:168435', 2024, 2026, '4_3_12'],
  ['census:168439', 2026, 2024, '4_3_21'],
  ['census:168454', 2026, 2024, '4_3_21'],
  ['census:168455', null, null, '4_3_12'],
  ['census:168460', 2026, 2024, '4_3_12'],
  ['census:168461', 2024, 2026, '4_3_12'],
  ['census:168462', 2024, 2026, '4_3_12'],
  ['census:168464', 2026, 2024, '4_3_21'],
  ['census:168465', 2024, 2026, '4_3_12'],
  ['census:168466', null, null, '6_3'],
  ['census:168467', 2024, 2026, '4_3_12'],
  ['census:168480', 2024, 2026, '4_3_12'],
  ['census:168481', 2026, 2024, '4_3_21'],
  ['census:168482', 2024, null, '4_3_21'],
  ['census:168483', 2026, 2024, '4_3_12'],
  ['census:168484', 2024, 2026, '4_3_12'],
  ['census:168485', 2024, 2026, '4_3_12'],
  ['census:168486', 2024, 2026, '4_3_12'],
  ['census:168487', 2024, 2026, '4_3_12'],
  ['census:168488', 2026, 2024, '4_3_21'],
  ['census:168491', 2024, 2026, '4_3_12'],
  ['census:168495', 2024, 2026, '4_3_12'],
  ['census:168498', 2026, 2024, '4_3_12'],
  ['census:168513', null, null, '4_5_32'],
  ['census:168514', null, null, 'unsolved'],
  ['census:168517', null, null, '4_5_32'],
  ['census:168518', null, null, '4_3_12'],
  ['census:168520', 2024, 2026, '4_3_12'],
  ['census:168521', 2024, 2026, '4_3_12'],
  ['census:168522', null, null, '4_3_12'],
  ['census:168529', 2026, 2024, '4_3_21'],
  ['census:168539', 2026, null, '6_3'],
  ['census:168542', 2026, 2024, '6_likely'],
  ['census:168544', 2026, 2024, '4_3_12'],
  ['census:186072', 2024, 2026, '4_3_21'],
  ['census:186074', 2026, 2024, '4_3_21'],
  ['census:186075', 2026, 2024, '4_3_21'],
  ['census:186077', null, null, '4_3_21'],
  ['census:186080', null, null, '4_3_12'],
  ['census:186081', null, null, '4_3_12'],
  ['census:186084', 2026, null, 'unsolved'],
  ['census:186085', 2024, 2026, '6_likely'],
  ['census:186090', 2024, 2026, '4_3_12'],
  ['census:186092', 2026, 2024, '4_5_23'],
  ['census:186093', 2024, 2026, '4_3_12'],
  ['census:186098', 2026, 2024, '4_3_21'],
  ['census:186102', 2024, 2026, '4_3_12'],
  ['census:186106', 2024, 2026, '4_3_21'],
  ['census:186107', 2026, 2024, '4_3_21'],
  ['census:186108', 2026, 2024, 'unsolved'],
  ['census:186111', 2024, 2026, '4_3_12'],
  ['census:186123', 2026, 2024, '4_3_21'],
  ['census:186125', 2026, 2024, '4_3_21'],
  ['census:186127', 2026, 2024, '4_3_21'],
  ['census:186130', 2024, 2024, '4_3_21'],
  ['census:190556', 2024, null, '4_3_21'],
  ['census:190560', 2026, 2024, '4_3_21'],
  ['census:190562', 2024, 2026, '4_3_12'],
  ['census:190563', 2026, 2024, '4_3_21'],
  ['census:190564', 2026, null, '4_3_21'],
  ['census:190567', 2024, 2026, '4_3_12'],
  ['census:190572', 2026, 2024, '4_3_21'],
  ['census:190573', 2024, 2026, '4_3_12'],
  ['census:190574', 2024, null, '4_3_21'],
  ['census:190576', 2024, 2026, '6_3'],
  ['census:190577', 2024, 2026, '4_3_12'],
  ['census:190578', 2026, 2024, '4_3_21'],
  ['census:190579', 2026, 2024, '4_3_21'],
  ['census:190580', 2024, 2026, '4_3_21'],
  ['census:190582', null, null, 'unsolved'],
  ['census:190584', 2024, null, '4_3_12'],
  ['census:190586', 2026, 2024, 'unsolved'],
  ['census:190591', 2026, 2024, '4_3_21'],
  ['census:190599', 2024, 2026, '4_3_12'],
  ['census:190603', 2026, 2024, '6_3'],
  ['census:190607', 2026, null, '6_3'],
  ['census:190609', null, null, '4_3_21'],
  ['census:190610', 2024, 2026, '4_3_12'],
  ['census:190611', 2024, 2026, '4_3_12'],
  ['census:190613', null, null, '4_3_21'],
  ['census:192099', 2026, 2024, '4_3_21'],
  ['census:192100', 2026, 2024, '4_3_21'],
  ['census:193560', null, null, '4_3_12'],
  ['census:193563', null, null, '4_3_12'],
  ['census:193564', null, null, '4_3_12'],
  ['census:193565', 2024, 2026, '4_5_32'],
  ['census:193568', 2024, 2026, '4_3_12'],
  ['census:193569', null, 2026, '4_3_21'],
  ['census:193574', 2024, 2026, '4_3_12'],
  ['census:193578', 2024, 2026, '4_3_12'],
  ['census:193579', 2024, null, '4_3_12'],
  ['census:193580', 2024, 2026, '4_3_12'],
  ['census:193582', 2026, null, '4_3_12'],
  ['census:193584', 2024, 2026, '4_3_12'],
  ['census:193586', 2026, 2024, '4_3_12'],
  ['census:193588', 2026, null, '4_3_12'],
  ['census:193591', 2024, 2026, '4_3_12'],
  ['census:193592', 2024, 2026, '4_3_12'],
  ['census:193593', 2026, 2024, '4_3_21'],
  ['census:193596', 2024, 2026, '4_3_12'],
  ['census:193600', null, 2026, 'unsolved'],
  ['census:193602', null, null, 'unsolved'],
  ['census:193603', null, null, '4_3_21'],
  ['census:193604', 2026, 2024, '4_3_21'],
  ['census:193605', 2026, 2024, '4_3_12'],
  ['census:193606', 2024, 2026, '4_3_12'],
  ['census:202005', 2024, 2026, '6_3'],
  ['census:202009', 2026, 2024, '6_likely'],
  ['census:202016', null, null, 'unsolved'],
  ['census:202017', null, null, '4_3_12'],
  ['census:202018', 2024, 2026, '4_3_12'],
  ['census:202019', null, null, '4_3_12'],
  ['census:202020', 2024, 2026, '4_3_12'],
  ['census:202021', null, null, '4_3_21'],
  ['census:202022', 2026, null, 'unsolved'],
  ['census:202024', 2026, 2024, '4_3_12'],
  ['census:202026', 2024, 2026, '4_3_12'],
  ['census:202029', 2026, null, '4_3_21'],
  ['census:202032', 2024, null, '4_3_12'],
  ['census:204774', 2024, 2026, '4_3_12'],
  ['census:204775', 2026, 2024, '4_3_12'],
  ['census:204777', null, null, 'unsolved'],
  ['census:204778', 2024, 2026, '4_3_12'],
  ['census:204781', 2024, 2026, '4_3_21'],
  ['census:204783', 2024, 2026, '4_3_12'],
  ['census:205757', 2026, 2024, '4_3_12'],
  ['census:208520', 2024, 2026, '4_3_12'],
  ['census:208522', 2024, 2026, '4_3_21'],
  ['census:208524', 2024, 2026, '4_3_12'],
  ['census:208526', null, null, 'unsolved'],
  ['census:208527', null, 2024, '4_3_12'],
  ['census:208528', 2026, 2024, '4_3_12'],
  ['census:208529', null, null, '4_3_21'],
  ['census:208530', 2024, 2026, '4_3_12'],
  ['census:208531', 2024, 2026, '4_3_12'],
  ['census:208532', 2024, 2026, '4_3_12'],
  ['census:208533', null, null, '4_5_32'],
  ['census:208534', null, 2026, '4_3_21'],
  ['census:208536', null, null, 'unsolved'],
  ['census:208540', 2026, 2024, '4_3_21'],
  ['census:208542', 2024, 2026, '4_3_21'],
  ['census:208543', 2024, 2026, '4_3_21'],
  ['census:208544', 2024, 2026, '4_3_12'],
  ['census:208547', 2024, 2026, '4_3_12'],
  ['census:208549', 2026, 2024, '4_3_21'],
  ['census:208554', 2024, 2026, '6_likely'],
  ['census:208555', null, null, '6_3'],
  ['census:208556', null, null, 'unsolved'],
  ['census:208557', 2024, null, '4_3_12'],
  ['census:208558', null, 2026, 'unsolved'],
  ['census:208564', 2026, 2024, '4_3_21'],
  ['census:208567', null, null, '4_5_23'],
  ['census:208571', 2024, 2026, '4_3_12'],
  ['census:208574', null, null, '4_5_32'],
  ['census:208575', null, null, '4_3_21'],
  ['census:211763', 2026, null, '4_3_12'],
  ['census:211766', 2024, 2026, '4_3_12'],
  ['census:212053', 2024, 2026, '4_3_21'],
  ['census:212055', 2026, 2024, '4_3_21'],
  ['census:212057', 2026, 2024, '4_3_21'],
  ['census:212970', null, null, '4_5_32'],
  ['census:215350', 2024, 2026, '4_3_12'],
  ['census:217920', 2024, 2026, '4_3_21'],
  ['census:225634', null, null, '4_3_12'],
  ['census:225637', 2024, null, '4_3_12'],
  ['census:225638', 2024, 2026, '4_3_12'],
  ['census:225639', 2024, 2026, '4_3_12'],
  ['census:225641', 2026, null, 'unsolved'],
];

/** Checked per-town November election schedules and statutory supervisor terms (720 towns). */
export const MN_NOVEMBER_TOWN_SCHEDULES: ReadonlyMap<string, MnNovemberTownSchedule> = new Map(
  COMPACT_NOVEMBER_TOWNS.map(expandRow),
);

/** Verified Minnesota towns holding general elections in November of even years (Minn. Stat. 205.075, subd. 2). */
export const MN_NOVEMBER_TOWNS: ReadonlySet<string> = new Set([
  ...MN_NOVEMBER_TOWN_SCHEDULES.keys(),
  'census:211366',
]);

/**
 * Minnesota towns whose published term end years point to a possible shift to November even-year
 * elections but whose election month has not yet been confirmed by the town clerk. Returning no
 * contest prevents showing an unconfirmed March election and December filing window.
 */
export const MN_UNCONFIRMED_DATE_TOWNS: ReadonlySet<string> = new Set([
  'census:168417', // Blue Hill township, Sherburne County
  'census:168419', // Livonia township, Sherburne County
]);

/**
 * March-election Minnesota township clerk/treasurer offices converted to appointed by voter-passed
 * Option B (Minn. Stat. 367.34) whose sitting officers remain on screen until their running terms
 * expire. Returning no contest prevents showing a false March election before removal takes effect.
 */
export const MN_APPOINTED_MARCH_TOWN_OFFICERS: ReadonlySet<string> = new Set([
  'census:168470:town-clerk', // Burleene township, Todd County (2026-11-03 Option B, 131-39)
  'census:168470:town-treasurer', // Burleene township, Todd County (2026-11-03 Option B, 131-39)
]);

/** True when a March-election township officer has been made appointed and has no next vote. */
export function isMnAppointedMarchTownOfficer(
  jurisdictionKey: string | null | undefined,
  templateKey: string | null | undefined,
): boolean {
  if (!jurisdictionKey || !templateKey) return false;
  return MN_APPOINTED_MARCH_TOWN_OFFICERS.has(`${jurisdictionKey}:${templateKey}`);
}

/**
 * March-election Minnesota townships whose full 2027 filing notice names no treasurer contest.
 * Without a notice or town page confirming the seat is on the March 9, 2027 ballot, the treasurer
 * office remains on file while its March 2027 contest is left unknown rather than emitted by default.
 */
export const MN_UNCONFIRMED_MARCH_TREASURER_TOWNS: ReadonlySet<string> = new Set([
  'census:106950', // Eckles township, Beltrami County
  'census:167743', // Frohn township, Beltrami County
  'census:167749', // Liberty township, Beltrami County
  'census:167752', // Port Hope township, Beltrami County
  'census:190561', // Albin township, Brown County
  'census:167827', // Grace township, Chippewa County
  'census:193566', // Mandt township, Chippewa County
  'census:167831', // Sparta township, Chippewa County
  'census:186089', // Cannon Falls township, Goodhue County
  'census:167946', // Leon township, Goodhue County
  'census:167949', // Warsaw township, Goodhue County
  'census:107026', // Straight River township, Hubbard County
  'census:168031', // Roseland township, Kandiyohi County
  'census:128995', // Cascade township, Olmsted County
  'census:168214', // Rochester township, Olmsted County
  'census:168224', // Dead Lake township, Otter Tail County
  'census:193590', // Oak Valley township, Otter Tail County
  'census:190596', // Granite Rock township, Redwood County
  'census:129066', // Ault township, St. Louis County
  'census:168389', // Gnesen township, St. Louis County
  'census:252970', // Goodwill township, St. Louis County
  'census:168393', // Lakewood township, St. Louis County
  'census:186121', // Normanna township, St. Louis County
  'census:208565', // Solway township, St. Louis County
]);

/** True when a March township treasurer contest is omitted from the full filing notice and marked unknown. */
export function isMnUnconfirmedMarchTreasurer(
  jurisdictionKey: string | null | undefined,
  templateKey: string | null | undefined,
): boolean {
  if (!jurisdictionKey || templateKey !== 'town-treasurer') return false;
  return MN_UNCONFIRMED_MARCH_TREASURER_TOWNS.has(jurisdictionKey);
}

/** Proven six-year supervisor towns (Minn. Stat. 367.03, subd. 4a; 52 towns). */
export const MN_SIX_YEAR_SUPERVISOR_TOWNS: ReadonlySet<string> = new Set(
  [...MN_NOVEMBER_TOWN_SCHEDULES.entries()]
    .filter(([, schedule]) => schedule.supervisorTermYears === 6)
    .map(([key]) => key),
);

/** Likely six-year supervisor towns left without a term end date until verified by the town clerk (23 towns). */
export const MN_LIKELY_SIX_YEAR_SUPERVISOR_TOWNS: ReadonlySet<string> = new Set(
  [...MN_NOVEMBER_TOWN_SCHEDULES.entries()]
    .filter(([, schedule]) => schedule.likelySixYearSupervisors)
    .map(([key]) => key),
);

/** First Monday in January following the November town general election (Minn. Stat. 367.03, subd. 4). */
export type MnTownTermStart = {
  readonly month: 1;
  readonly day: null;
  readonly nth_weekday: { readonly n: 1; readonly weekday: 'mon' };
  readonly year_offset: 1;
};

const MN_NOVEMBER_TOWN_TERM_START: MnTownTermStart = Object.freeze({
  month: 1,
  day: null,
  nth_weekday: Object.freeze({ n: 1, weekday: 'mon' }),
  year_offset: 1,
});

export type MnNovemberTownOfficeSchedule = {
  readonly termYears: 4 | 6 | null;
  readonly seats: 3 | 5 | null;
  readonly stagger: readonly MnTownStaggerGroup[];
  readonly termStart: MnTownTermStart;
};

/**
 * Returns the checked November town term length, proven board size, stagger groups, and statutory
 * term start (first Monday in January of the year after the election) for a Minnesota
 * November-election township office, or null when the town votes in March.
 *
 * When `asOf` is supplied and a voter-approved expansion to five supervisors has not yet taken
 * effect (`supervisorSeatsEffectiveOn`), `seats` stays at 3 so two empty seats are not shown
 * before they exist while sitting supervisors keep their full four-year terms.
 */
export function mnNovemberTownOfficeSchedule(
  jurisdictionKey: string | null | undefined,
  templateKey: string,
  asOf?: string,
): MnNovemberTownOfficeSchedule | null {
  if (!jurisdictionKey || !MN_NOVEMBER_TOWNS.has(jurisdictionKey)) {
    return null;
  }
  const entry = MN_NOVEMBER_TOWN_SCHEDULES.get(jurisdictionKey);
  if (templateKey === 'town-supervisors') {
    const seats =
      asOf !== undefined &&
      entry?.supervisorSeatsEffectiveOn != null &&
      asOf < entry.supervisorSeatsEffectiveOn
        ? 3
        : (entry?.supervisorSeats ?? null);
    return {
      termYears: entry?.supervisorTermYears ?? null,
      seats,
      stagger: entry?.supervisorStagger ?? NO_STAGGER,
      termStart: MN_NOVEMBER_TOWN_TERM_START,
    };
  }
  if (templateKey === 'town-clerk') {
    const first = entry?.clerkFirstYear ?? null;
    return {
      termYears: 4,
      seats: null,
      stagger: first === null ? NO_STAGGER : [{ group: 'A', seats: 1, every: 4, first }],
      termStart: MN_NOVEMBER_TOWN_TERM_START,
    };
  }
  if (templateKey === 'town-treasurer') {
    const first = entry?.treasurerFirstYear ?? null;
    return {
      termYears: 4,
      seats: null,
      stagger: first === null ? NO_STAGGER : [{ group: 'A', seats: 1, every: 4, first }],
      termStart: MN_NOVEMBER_TOWN_TERM_START,
    };
  }
  return null;
}
