// R.C. 1.59(D) uses the most recent regular federal census. The government's
// listing year may be newer and can put a county in a different salary class.
// Ohio Department of Development, Census 2020: Population Counts for Governmental
// Units, "Ohio State and Counties", 2020 population column, PDF pages 4 and 5.
// https://dam.assets.ohio.gov/image/upload/development.ohio.gov/research/census/Census-2020-Population-Counts-for-Governmental-Units.pdf
// County FIPS matched to the Ohio county listing by the exact county name.
export const OHIO_COUNTY_CENSUS: ReadonlyMap<string, number> = new Map([
  ['39001', 27_477], // Adams
  ['39003', 102_206], // Allen
  ['39005', 52_447], // Ashland
  ['39007', 97_574], // Ashtabula
  ['39009', 62_431], // Athens
  ['39011', 46_422], // Auglaize
  ['39013', 66_497], // Belmont
  ['39015', 43_676], // Brown
  ['39017', 390_357], // Butler
  ['39019', 26_721], // Carroll
  ['39021', 38_714], // Champaign
  ['39023', 136_001], // Clark
  ['39025', 208_601], // Clermont
  ['39027', 42_018], // Clinton
  ['39029', 101_877], // Columbiana
  ['39031', 36_612], // Coshocton
  ['39033', 42_025], // Crawford
  ['39035', 1_264_817], // Cuyahoga
  ['39037', 51_881], // Darke
  ['39039', 38_286], // Defiance
  ['39041', 214_124], // Delaware
  ['39043', 75_622], // Erie
  ['39045', 158_921], // Fairfield
  ['39047', 28_951], // Fayette
  ['39049', 1_323_807], // Franklin
  ['39051', 42_713], // Fulton
  ['39053', 29_220], // Gallia
  ['39055', 95_397], // Geauga
  ['39057', 167_966], // Greene
  ['39059', 38_438], // Guernsey
  ['39061', 830_639], // Hamilton
  ['39063', 74_920], // Hancock
  ['39065', 30_696], // Hardin
  ['39067', 14_483], // Harrison
  ['39069', 27_662], // Henry
  ['39071', 43_317], // Highland
  ['39073', 28_050], // Hocking
  ['39075', 44_223], // Holmes
  ['39077', 58_565], // Huron
  ['39079', 32_653], // Jackson
  ['39081', 65_249], // Jefferson
  ['39083', 62_721], // Knox
  ['39085', 232_603], // Lake
  ['39087', 58_240], // Lawrence
  ['39089', 178_519], // Licking
  ['39091', 46_150], // Logan
  ['39093', 312_964], // Lorain
  ['39095', 431_279], // Lucas
  ['39097', 43_824], // Madison
  ['39099', 228_614], // Mahoning
  ['39101', 65_359], // Marion
  ['39103', 182_470], // Medina
  ['39105', 22_210], // Meigs
  ['39107', 42_528], // Mercer
  ['39109', 108_774], // Miami
  ['39111', 13_385], // Monroe
  ['39113', 537_309], // Montgomery
  ['39115', 13_802], // Morgan
  ['39117', 34_950], // Morrow
  ['39119', 86_410], // Muskingum
  ['39121', 14_115], // Noble
  ['39123', 40_364], // Ottawa
  ['39125', 18_806], // Paulding
  ['39127', 35_408], // Perry
  ['39129', 58_539], // Pickaway
  ['39131', 27_088], // Pike
  ['39133', 161_791], // Portage
  ['39135', 40_999], // Preble
  ['39137', 34_451], // Putnam
  ['39139', 124_936], // Richland
  ['39141', 77_093], // Ross
  ['39143', 58_896], // Sandusky
  ['39145', 74_008], // Scioto
  ['39147', 55_069], // Seneca
  ['39149', 48_230], // Shelby
  ['39151', 374_853], // Stark
  ['39153', 540_428], // Summit
  ['39155', 201_977], // Trumbull
  ['39157', 93_263], // Tuscarawas
  ['39159', 62_784], // Union
  ['39161', 28_931], // Van Wert
  ['39163', 12_800], // Vinton
  ['39165', 242_337], // Warren
  ['39167', 59_771], // Washington
  ['39169', 116_894], // Wayne
  ['39171', 37_102], // Williams
  ['39173', 132_248], // Wood
  ['39175', 21_900], // Wyandot
]);
