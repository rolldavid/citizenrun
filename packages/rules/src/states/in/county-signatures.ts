// Indiana countywide independent & minor-party petition signature thresholds (IC 3-8-6-3).
// Computed as 2% of total votes cast in each county for Secretary of State at the 2026 general
// election, as published in the Indiana Election Division 2027 Candidate Guide.
// Applies to countywide independent nomination petitions from 2027 through the 2030 general
// election (recomputed after the next Secretary of State election in November 2030).
// Keyed by 5-digit Census county GEOID (18001..18183; St. Joseph = 18141, LaGrange = 18087,
// Lake = 18089, LaPorte = 18091).

export const IN_2027_CANDIDATE_GUIDE_URL =
  'https://www.in.gov/sos/elections/files/2027%20Candidate%20Guide2.FINAL.pdf';

/** County GEOID (`18001`..`18183`) -> required signatures (2% of 2026 Secretary of State vote). */
export const IN_COUNTY_INDEPENDENT_SIGNATURES_2027_2030: ReadonlyMap<string, number> = new Map([
  ['18001', 170], // Adams
  ['18003', 2113], // Allen
  ['18005', 464], // Bartholomew
  ['18007', 46], // Benton
  ['18009', 61], // Blackford
  ['18011', 570], // Boone
  ['18013', 127], // Brown
  ['18015', 109], // Carroll
  ['18017', 190], // Cass
  ['18019', 772], // Clark
  ['18021', 141], // Clay
  ['18023', 148], // Clinton
  ['18025', 59], // Crawford
  ['18027', 132], // Daviess
  ['18029', 301], // Dearborn
  ['18031', 139], // Decatur
  ['18033', 235], // DeKalb
  ['18035', 617], // Delaware
  ['18037', 290], // Dubois
  ['18039', 895], // Elkhart
  ['18041', 102], // Fayette
  ['18043', 551], // Floyd
  ['18045', 102], // Fountain
  ['18047', 134], // Franklin
  ['18049', 105], // Fulton
  ['18051', 182], // Gibson
  ['18053', 332], // Grant
  ['18055', 180], // Greene
  ['18057', 2973], // Hamilton
  ['18059', 568], // Hancock
  ['18061', 264], // Harrison
  ['18063', 1115], // Hendricks
  ['18065', 257], // Henry
  ['18067', 497], // Howard
  ['18069', 216], // Huntington
  ['18071', 216], // Jackson
  ['18073', 186], // Jasper
  ['18075', 96], // Jay
  ['18077', 180], // Jefferson
  ['18079', 145], // Jennings
  ['18081', 934], // Johnson
  ['18083', 192], // Knox
  ['18085', 407], // Kosciusko
  ['18087', 127], // LaGrange
  ['18089', 2872], // Lake
  ['18091', 624], // LaPorte
  ['18093', 252], // Lawrence
  ['18095', 733], // Madison
  ['18097', 5195], // Marion
  ['18099', 229], // Marshall
  ['18101', 69], // Martin
  ['18103', 153], // Miami
  ['18105', 843], // Monroe
  ['18107', 199], // Montgomery
  ['18109', 410], // Morgan
  ['18111', 78], // Newton
  ['18113', 214], // Noble
  ['18115', 34], // Ohio
  ['18117', 102], // Orange
  ['18119', 119], // Owen
  ['18121', 87], // Parke
  ['18123', 127], // Perry
  ['18125', 74], // Pike
  ['18127', 1180], // Porter
  ['18129', 160], // Posey
  ['18131', 72], // Pulaski
  ['18133', 195], // Putnam
  ['18135', 125], // Randolph
  ['18137', 156], // Ripley
  ['18139', 89], // Rush
  ['18141', 1537], // St. Joseph
  ['18143', 118], // Scott
  ['18145', 237], // Shelby
  ['18147', 133], // Spencer
  ['18149', 124], // Starke
  ['18151', 214], // Steuben
  ['18153', 122], // Sullivan
  ['18155', 50], // Switzerland
  ['18157', 882], // Tippecanoe
  ['18159', 118], // Tipton
  ['18161', 39], // Union
  ['18163', 968], // Vanderburgh
  ['18165', 90], // Vermillion
  ['18167', 550], // Vigo
  ['18169', 162], // Wabash
  ['18171', 56], // Warren
  ['18173', 417], // Warrick
  ['18175', 167], // Washington
  ['18177', 325], // Wayne
  ['18179', 171], // Wells
  ['18181', 139], // White
  ['18183', 218], // Whitley
]);

/** Statewide 2% signature threshold (2% of 1,945,765 votes cast for Secretary of State in 2026). */
export const IN_STATEWIDE_INDEPENDENT_SIGNATURES_2027_2030 = 38_915;
