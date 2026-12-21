import { countyCouncilReceipt } from './pa-borough-register.ts';

// PA Borough Code §§806, 811–815. Seven council members alone do not
// establish at-large elections. Require the county's two consecutive regular
// general-election contests to cover all seven seats. No ward, district,
// mixed or short-term contest is used. The district and DCED keys are
// independently checked against the active S04 office. No winners inferred.
//
// Allegheny County, via clarity-enr (data/clarity-elections.yaml).
// Both exports were reviewed 2026-12-21. Use only contest headings and
// voteFor, not the election-night candidate counts or certification status.
// 2023-11-07 https://results.enr.clarityelections.com/PA/Allegheny/118632/325398/reports/detailxml.zip
// SHA256 5d3b97fe174a6c1bbd97fe5e949cc0cd9f60652f9603c3a004a6d96dd376b46d
// 2025-11-04 https://results.enr.clarityelections.com/PA/Allegheny/124195/367073/reports/detailxml.zip
// SHA256 9003a44e12f9581ba5efff3a7aa1868dd14e06dab708482acac74e84f2f4c568
// DCED ID, PID6, Census place GEOID, and the exact text following
// "Member of Council " with voteFor in each of the two exports.
type Pair = readonly [string, string, string, string, number, string, number];
const allegheny: readonly Pair[] = [
  ['020063', '133461', '4203320', 'Aspinwall', 3, 'Aspinwall', 4],
  ['020123', '173751', '4203928', 'Baldwin Borough', 3, 'Baldwin Borough', 4],
  ['020183', '173782', '4205216', 'Bell Acres', 3, 'Bell Acres (4 Year Term)', 4],
  ['020243', '133462', '4205504', 'Ben Avon', 3, 'Ben Avon', 4],
  [
    '020273',
    '193971',
    '4205520',
    'Ben Avon Heights (4 Year Term)',
    4,
    'Ben Avon Heights (4 Year Term)',
    3,
  ],
  ['020333', '111863', '4207000', 'Blawnox (4 Year Term)', 3, 'Blawnox (4 Year Term)', 4],
  ['020423', '173754', '4208008', 'Braddock Hills (4 Year Term)', 3, 'Braddock Hills', 4],
  ['020453', '133464', '4208064', 'Bradford Woods', 3, 'Bradford Woods', 4],
  ['020483', '173755', '4208416', 'Brentwood (4 Year Term)', 3, 'Brentwood (4 Year Term)', 4],
  ['020513', '173756', '4208624', 'Bridgeville', 3, 'Bridgeville', 4],
  ['020573', '212095', '4211680', 'Castle Shannon', 3, 'Castle Shannon (4 Year Term)', 4],
  ['020633', '191330', '4213392', 'Cheswick', 3, 'Cheswick (4 Year Term)', 4],
  ['020663', '173758', '4213608', 'Churchill', 3, 'Churchill (4 Year Term)', 4],
  ['020783', '173759', '4216848', 'Crafton', 3, 'Crafton', 4],
  ['020843', '173760', '4219576', 'Dormont', 3, 'Dormont', 4],
  ['020963', '111869', '4221444', 'East Mckeesport', 3, 'East McKeesport', 4],
  ['021023', '212241', '4222520', 'Edgewood', 3, 'Edgewood', 4],
  ['021053', '173762', '4222576', 'Edgeworth', 3, 'Edgeworth', 4],
  ['021083', '173763', '4222992', 'Elizabeth Borough', 3, 'Elizabeth Borough', 4],
  ['021143', '193972', '4223616', 'Emsworth (4 Year Term)', 3, 'Emsworth (4 Year Term)', 4],
  ['021263', '111871', '4226592', 'Forest Hills', 3, 'Forest Hills', 4],
  ['021323', '173764', '4227120', 'Fox Chapel', 3, 'Fox Chapel', 4],
  ['021413', '111873', '4229432', 'Glassport (4 Year Term)', 4, 'Glassport (4 Year Term)', 3],
  ['022493', '173771', '4229732', 'Glen Osborne', 3, 'Glen Osborne (4 Year Term)', 4],
  ['021443', '173765', '4229592', 'Glenfield', 3, 'Glenfield (4 Year Term)', 4],
  ['021473', '194874', '4231256', 'Green Tree', 3, 'Green Tree', 4],
  ['021713', '173767', '4237000', 'Ingram (4 Year Term)', 3, 'Ingram', 4],
  ['021743', '139770', '4237955', 'Jefferson Hills (4 Year Term)', 3, 'Jefferson Hills', 4],
  ['021863', '139771', '4242392', 'Leetsdale', 3, 'Leetsdale', 4],
  ['021893', '187206', '4243064', 'Liberty (4 Year Term)', 3, 'Liberty', 4],
  ['022073', '173768', '4249920', 'Millvale (4 Year Term)', 4, 'Millvale', 3],
  ['022223', '173769', '4252320', 'Munhall', 3, 'Munhall (4 Year Term)', 4],
  ['022403', '173770', '4256088', 'Oakmont', 3, 'Oakmont', 4],
  [
    '022533',
    '139773',
    '4259152',
    'Pennsbury Village (4 Year Term)',
    3,
    'Pennsbury Village (4 Year Term)',
    4,
  ],
  ['022583', '111881', '4260712', 'Pitcairn (4 Year Term)', 3, 'Pitcairn', 4],
  ['022643', '173772', '4261328', 'Pleasant Hills', 3, 'Pleasant Hills', 4],
  // Omit Plum. Its seven occupied seats need an independent roster reconciliation.
  ['022703', '209222', '4262320', 'Port Vue', 3, 'Port Vue', 4],
  ['022883', '173773', '4266320', 'Rosslyn Farms', 3, 'Rosslyn Farms', 4],
  ['022973', '111885', '4269400', 'Sewickley Heights', 3, 'Sewickley Heights', 4],
  ['023063', '133472', '4269776', 'Sharpsburg (4 Year Term)', 3, 'Sharpsburg (4 Year Term)', 4],
  ['023183', '173774', '4272960', 'Springdale Borough', 3, 'Springdale Borough (4 Year Term)', 4],
  ['023273', '194882', '4275816', 'Swissvale (4 Year Term)', 3, 'Swissvale', 4],
  ['023333', '173775', '4276560', 'Thornburg', 3, 'Thornburg', 4],
  ['023423', '139772', '4280032', 'Verona (4 Year Term)', 3, 'Verona', 4],
  ['023453', '133473', '4280040', 'Versailles', 3, 'Versailles', 4],
  ['023543', '173777', '4282848', 'West Elizabeth (4 Year Term)', 3, 'West Elizabeth', 4],
  ['023573', '209224', '4283200', 'West Homestead', 3, 'West Homestead', 4],
  ['023603', '133474', '4283512', 'West Mifflin', 3, 'West Mifflin', 4],
  ['023633', '111887', '4284144', 'West View (4 Year Term)', 3, 'West View', 4],
  ['023663', '173778', '4284440', 'Whitaker (4 Year Term)', 3, 'Whitaker (4 Year Term)', 4],
  ['023693', '173779', '4284704', 'White Oak', 3, 'White Oak', 4],
  ['023723', '209225', '4284512', 'Whitehall', 3, 'Whitehall', 4],
  ['023813', '173780', '4285496', 'Wilmerding', 4, 'Wilmerding', 3],
];

function coversBorough(label: string, base: string) {
  const stem = label.replace(/ \(4 Year Term\)$/, '').replace(/ Borough$/, '');
  return stem.toUpperCase() === base && !/\b(?:ward|district|at-large)\b/i.test(label);
}

export function paCouncil(county: string, id: string, base: string, day: string) {
  if (day < '2026-12-21' || day >= '2027-11-02') return null;
  if (county !== 'ALLEGHENY') return countyCouncilReceipt(county, id, base);
  const matches = allegheny.filter(([key]) => key === id);
  const pair = matches[0];
  if (!pair || matches.length !== 1) return null;
  const [, pid, place, first, a, second, b] = pair;
  if (
    !coversBorough(first, base) ||
    !coversBorough(second, base) ||
    !/^\d{6}$/.test(pid) ||
    !/^42\d{5}$/.test(place) ||
    ![3, 4].includes(a) ||
    a + b !== 7
  )
    return null;
  return {
    unit: 'census:' + pid,
    district: 'tiger:place:' + place,
    county: '42003',
    first: a,
    second: b,
  };
}
