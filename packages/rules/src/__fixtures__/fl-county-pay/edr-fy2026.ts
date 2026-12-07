// Table 3 of the Office of Economic and Demographic Research's "Salaries of Elected County
// Constitutional Officers and School District Officials for Fiscal Year 2026-27" (September 2026),
// every row as printed: the county, its "c" (charter county) and "e" (elected school
// superintendent) marks, and the eight salaries in dollars in the table's column order. A fixture
// cut from the published report; it names no person.

export const EDR_FY2026_SOURCE = {
  title:
    'Salaries of Elected County Constitutional Officers and School District Officials for Fiscal Year 2026-27',
  url: 'https://edr.state.fl.us/Content/local-government/reports/finsal26.pdf',
  retrievedOn: '2026-12-06',
  sha256: '8985c122916326f9cd4d40ad178f85bda630e1c1b173aa94837807a8ff8cfaf7',
} as const;

/** The columns of Table 3 after the county, in order. */
export const EDR_COLUMNS = [
  'clerk_of_circuit_court',
  'property_appraiser',
  'supervisor_of_elections',
  'tax_collector',
  'sheriff',
  'county_commissioner',
  'school_superintendent',
  'school_board_member',
] as const;

export type EdrRow = {
  readonly county: string;
  readonly charter: boolean;
  readonly electedSuperintendent: boolean;
  readonly dollars: readonly [number, number, number, number, number, number, number, number];
};

export const EDR_FY2026_ROWS: readonly EdrRow[] = [
  { county: 'Alachua', charter: true, electedSuperintendent: false, dollars: [180_175, 180_175, 180_175, 208_570, 248_892, 102_094, 208_570, 49_653] },
  { county: 'Baker', charter: false, electedSuperintendent: true, dollars: [133_712, 133_712, 133_712, 162_107, 202_429, 42_226, 162_107, 35_390] },
  { county: 'Bay', charter: false, electedSuperintendent: true, dollars: [171_359, 171_359, 171_359, 199_754, 240_075, 93_692, 199_754, 47_321] },
  { county: 'Bradford', charter: false, electedSuperintendent: true, dollars: [133_054, 133_054, 133_054, 161_450, 201_771, 41_600, 161_450, 35_216] },
  { county: 'Brevard', charter: true, electedSuperintendent: false, dollars: [197_243, 197_243, 197_243, 225_638, 265_959, 118_349, 225_638, 54_169] },
  { county: 'Broward', charter: true, electedSuperintendent: false, dollars: [229_714, 229_714, 229_714, 258_109, 298_430, 127_779, 258_109, 56_791] },
  { county: 'Calhoun', charter: false, electedSuperintendent: true, dollars: [126_787, 126_787, 126_787, 155_183, 195_504, 35_631, 155_183, 33_558] },
  { county: 'Charlotte', charter: true, electedSuperintendent: false, dollars: [173_462, 173_462, 173_462, 201_857, 242_179, 95_701, 201_857, 47_878] },
  { county: 'Citrus', charter: false, electedSuperintendent: true, dollars: [166_372, 166_372, 166_372, 194_767, 235_089, 85_144, 194_767, 45_739] },
  { county: 'Clay', charter: true, electedSuperintendent: true, dollars: [174_819, 174_819, 174_819, 203_214, 243_536, 96_993, 203_214, 48_237] },
  { county: 'Collier', charter: false, electedSuperintendent: false, dollars: [189_652, 189_652, 189_652, 218_047, 258_369, 111_120, 218_047, 52_159] },
  { county: 'Columbia', charter: true, electedSuperintendent: true, dollars: [146_579, 146_579, 146_579, 174_975, 215_296, 58_740, 174_975, 39_977] },
  { county: 'DeSoto', charter: false, electedSuperintendent: true, dollars: [136_757, 136_757, 136_757, 165_152, 205_474, 45_126, 165_152, 36_195] },
  { county: 'Dixie', charter: false, electedSuperintendent: true, dollars: [128_380, 128_380, 128_380, 156_776, 197_097, 37_148, 156_776, 33_980] },
  { county: 'Duval', charter: true, electedSuperintendent: false, dollars: [208_940, 208_940, 208_940, 237_335, 277_657, 127_779, 237_335, 56_791] },
  { county: 'Escambia', charter: false, electedSuperintendent: false, dollars: [183_685, 183_685, 183_685, 212_081, 252_402, 105_437, 212_081, 50_581] },
  { county: 'Flagler', charter: false, electedSuperintendent: false, dollars: [162_528, 162_528, 162_528, 190_923, 231_245, 78_554, 190_923, 44_519] },
  { county: 'Franklin', charter: false, electedSuperintendent: true, dollars: [126_666, 126_666, 126_666, 155_061, 195_382, 35_515, 155_061, 33_526] },
  { county: 'Gadsden', charter: false, electedSuperintendent: true, dollars: [140_712, 140_712, 140_712, 169_107, 209_428, 48_893, 169_107, 37_242] },
  { county: 'Gilchrist', charter: false, electedSuperintendent: true, dollars: [129_498, 129_498, 129_498, 157_893, 198_215, 38_213, 157_893, 34_275] },
  { county: 'Glades', charter: false, electedSuperintendent: true, dollars: [126_519, 126_519, 126_519, 154_914, 195_236, 35_376, 154_914, 33_487] },
  { county: 'Gulf', charter: false, electedSuperintendent: true, dollars: [128_114, 128_114, 128_114, 156_509, 196_830, 36_895, 156_509, 33_909] },
  { county: 'Hamilton', charter: false, electedSuperintendent: true, dollars: [127_011, 127_011, 127_011, 155_406, 195_728, 35_844, 155_406, 33_618] },
  { county: 'Hardee', charter: false, electedSuperintendent: true, dollars: [132_327, 132_327, 132_327, 160_722, 201_044, 40_907, 160_722, 35_024] },
  { county: 'Hendry', charter: false, electedSuperintendent: true, dollars: [141_738, 141_738, 141_738, 170_133, 210_455, 49_870, 170_133, 37_513] },
  { county: 'Hernando', charter: false, electedSuperintendent: false, dollars: [172_515, 172_515, 172_515, 200_911, 241_232, 94_799, 200_911, 47_628] },
  { county: 'Highlands', charter: false, electedSuperintendent: true, dollars: [157_647, 157_647, 157_647, 186_043, 226_364, 70_187, 186_043, 42_970] },
  { county: 'Hillsborough', charter: true, electedSuperintendent: false, dollars: [220_221, 220_221, 220_221, 248_616, 288_937, 127_779, 248_616, 56_791] },
  { county: 'Holmes', charter: false, electedSuperintendent: true, dollars: [129_644, 129_644, 129_644, 158_039, 198_360, 38_352, 158_039, 34_314] },
  { county: 'Indian River', charter: false, electedSuperintendent: false, dollars: [167_343, 167_343, 167_343, 195_738, 236_060, 86_808, 195_738, 46_047] },
  { county: 'Jackson', charter: false, electedSuperintendent: true, dollars: [142_920, 142_920, 142_920, 171_315, 211_637, 50_996, 171_315, 37_826] },
  { county: 'Jefferson', charter: false, electedSuperintendent: true, dollars: [127_729, 127_729, 127_729, 156_124, 196_446, 36_528, 156_124, 33_808] },
  { county: 'Lafayette', charter: false, electedSuperintendent: true, dollars: [124_527, 124_527, 124_527, 152_922, 193_244, 32_883, 152_922, 32_464] },
  { county: 'Lake', charter: false, electedSuperintendent: false, dollars: [190_623, 190_623, 190_623, 219_018, 259_340, 112_045, 219_018, 52_417] },
  { county: 'Lee', charter: true, electedSuperintendent: true, dollars: [202_351, 202_351, 202_351, 230_746, 271_067, 123_214, 230_746, 55_522] },
  { county: 'Leon', charter: true, electedSuperintendent: true, dollars: [180_835, 180_835, 180_835, 209_231, 249_552, 102_723, 209_231, 49_828] },
  { county: 'Levy', charter: false, electedSuperintendent: true, dollars: [141_373, 141_373, 141_373, 169_769, 210_090, 49_523, 169_769, 37_417] },
  { county: 'Liberty', charter: false, electedSuperintendent: true, dollars: [124_321, 124_321, 124_321, 152_716, 193_038, 32_490, 152_716, 32_246] },
  { county: 'Madison', charter: false, electedSuperintendent: true, dollars: [129_115, 129_115, 129_115, 157_510, 197_831, 37_848, 157_510, 34_174] },
  { county: 'Manatee', charter: false, electedSuperintendent: false, dollars: [191_248, 191_248, 191_248, 219_643, 259_965, 112_640, 219_643, 52_582] },
  { county: 'Marion', charter: false, electedSuperintendent: false, dollars: [190_262, 190_262, 190_262, 218_657, 258_979, 111_701, 218_657, 52_321] },
  { county: 'Martin', charter: false, electedSuperintendent: false, dollars: [166_339, 166_339, 166_339, 194_735, 235_056, 85_088, 194_735, 45_729] },
  { county: 'Miami-Dade', charter: true, electedSuperintendent: false, dollars: [248_373, 248_373, 248_373, 276_768, 317_089, 127_779, 276_768, 56_791] },
  { county: 'Monroe', charter: false, electedSuperintendent: false, dollars: [150_987, 150_987, 150_987, 179_382, 219_704, 62_938, 179_382, 41_144] },
  { county: 'Nassau', charter: false, electedSuperintendent: true, dollars: [157_510, 157_510, 157_510, 185_905, 226_227, 69_951, 185_905, 42_927] },
  { county: 'Okaloosa', charter: false, electedSuperintendent: true, dollars: [173_709, 173_709, 173_709, 202_104, 242_426, 95_936, 202_104, 47_943] },
  { county: 'Okeechobee', charter: false, electedSuperintendent: false, dollars: [138_710, 138_710, 138_710, 167_105, 207_427, 46_986, 167_105, 36_712] },
  { county: 'Orange', charter: true, electedSuperintendent: false, dollars: [219_321, 219_321, 219_321, 247_717, 288_038, 127_779, 247_717, 56_791] },
  { county: 'Osceola', charter: true, electedSuperintendent: false, dollars: [191_787, 191_787, 191_787, 220_182, 260_504, 113_153, 220_182, 52_725] },
  { county: 'Palm Beach', charter: true, electedSuperintendent: false, dollars: [219_778, 219_778, 219_778, 248_173, 288_495, 127_779, 248_173, 56_791] },
  { county: 'Pasco', charter: false, electedSuperintendent: true, dollars: [196_660, 196_660, 196_660, 225_056, 265_377, 117_794, 225_056, 54_015] },
  { county: 'Pinellas', charter: true, electedSuperintendent: false, dollars: [206_158, 206_158, 206_158, 234_554, 274_875, 126_840, 234_554, 56_530] },
  { county: 'Polk', charter: true, electedSuperintendent: false, dollars: [202_579, 202_579, 202_579, 230_975, 271_296, 123_432, 230_975, 55_582] },
  { county: 'Putnam', charter: false, electedSuperintendent: true, dollars: [148_086, 148_086, 148_086, 176_482, 216_803, 60_175, 176_482, 40_376] },
  { county: 'St. Johns', charter: false, electedSuperintendent: false, dollars: [184_634, 184_634, 184_634, 213_029, 253_351, 106_341, 213_029, 50_832] },
  { county: 'St. Lucie', charter: false, electedSuperintendent: false, dollars: [188_725, 188_725, 188_725, 217_120, 257_442, 110_237, 217_120, 51_914] },
  { county: 'Santa Rosa', charter: false, electedSuperintendent: true, dollars: [172_390, 172_390, 172_390, 200_785, 241_107, 94_680, 200_785, 47_594] },
  { county: 'Sarasota', charter: true, electedSuperintendent: false, dollars: [191_868, 191_868, 191_868, 220_263, 260_585, 113_230, 220_263, 52_746] },
  { county: 'Seminole', charter: true, electedSuperintendent: false, dollars: [192_091, 192_091, 192_091, 220_486, 260_807, 113_442, 220_486, 52_805] },
  { county: 'Sumter', charter: false, electedSuperintendent: true, dollars: [165_775, 165_775, 165_775, 194_170, 234_491, 84_119, 194_170, 45_549] },
  { county: 'Suwannee', charter: false, electedSuperintendent: true, dollars: [141_823, 141_823, 141_823, 170_218, 210_539, 49_951, 170_218, 37_535] },
  { county: 'Taylor', charter: false, electedSuperintendent: true, dollars: [130_524, 130_524, 130_524, 158_920, 199_241, 39_190, 158_920, 34_547] },
  { county: 'Union', charter: false, electedSuperintendent: true, dollars: [128_203, 128_203, 128_203, 156_598, 196_920, 36_980, 156_598, 33_933] },
  { county: 'Volusia', charter: true, electedSuperintendent: false, dollars: [195_353, 195_353, 195_353, 223_749, 264_070, 116_550, 223_749, 53_669] },
  { county: 'Wakulla', charter: true, electedSuperintendent: true, dollars: [137_759, 137_759, 137_759, 166_155, 206_476, 46_081, 166_155, 36_461] },
  { county: 'Walton', charter: false, electedSuperintendent: true, dollars: [153_076, 153_076, 153_076, 181_472, 221_793, 64_928, 181_472, 41_698] },
  { county: 'Washington', charter: false, electedSuperintendent: true, dollars: [132_700, 132_700, 132_700, 161_095, 201_417, 41_262, 161_095, 35_122] },
];
