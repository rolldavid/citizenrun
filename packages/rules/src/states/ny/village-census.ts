// Election Law § 15-108(6) requires a decennial or federally supervised special census.
// Geography source: 2020 Census P.L. 94-171, New York (source pl94171).
// https://www2.census.gov/programs-surveys/decennial/2020/data/01-Redistricting_File%2D%2DPL_94-171/New_York/ny2020.pl.zip
// ZIP SHA-256 9d046014bee6b61afa808c5dfe841a6d036c77bff70197472fbdd291a40b8ce2
// In nygeo2020.pl select whole places (SUMLEV 160, GEOCOMP 00), STATE 36,
// NAMELSAD ending in " village". Join LOGRECNO to P0010001 in ny000012020.pl.
// All 534 place GEOIDs are unique. Every name and count also matches a unique
// Village row in the state table, excluding records with no 2020 census count.
// https://data.ny.gov/Economic-Development/Census-2010-and-2020-Population-Region-Counties-Ci/sxhg-qquj
// The federal list showed no New York special census on 2026-12-20. Recheck before
// extending the review window, or if a later local count is reported.
// https://www.census.gov/programs-surveys/specialcensus/data_products/official_counts.html
export const NY_VILLAGE_CENSUS: ReadonlyMap<string, number> = new Map([
  ['3600199', 1_633], // Adams
  ['3600276', 1_561], // Addison
  ['3600342', 794], // Afton
  ['3600408', 10_166], // Airmont
  ['3600441', 2_888], // Akron
  ['3601033', 5_637], // Albion
  ['3601088', 2_604], // Alden
  ['3601154', 518], // Alexander
  ['3601187', 924], // Alexandria Bay
  ['3601198', 4_026], // Alfred
  ['3601286', 1_544], // Allegany
  ['3601440', 415], // Almond
  ['3601517', 1_675], // Altamont
  ['3601737', 138], // Ames
  ['3602044', 9_500], // Amityville
  ['3602143', 890], // Andover
  ['3602176', 723], // Angelica
  ['3602198', 2_046], // Angola
  ['3602286', 506], // Antwerp
  ['3602407', 1_908], // Arcade
  ['3602506', 5_079], // Ardsley
  ['3602550', 289], // Argyle
  ['3602583', 745], // Arkport
  ['3602737', 592], // Asharoken
  ['3602902', 1_586], // Athens
  ['3602968', 1_707], // Atlantic Beach
  ['3603001', 2_450], // Attica
  ['3603188', 607], // Aurora
  ['3603331', 809], // Avoca
  ['3603353', 3_399], // Avon
  ['3603408', 12_188], // Babylon
  ['3604033', 1_251], // Bainbridge
  ['3604198', 7_898], // Baldwinsville
  ['3604253', 5_111], // Ballston Spa
  ['3604440', 575], // Barker
  ['3604759', 5_571], // Bath
  ['3604803', 991], // Baxter Estates
  ['3605034', 6_748], // Bayville
  ['3605639', 1_173], // Bellerose
  ['3605672', 808], // Belle Terre
  ['3605771', 2_203], // Bellport
  ['3605815', 856], // Belmont
  ['3605848', 306], // Bemus Point
  ['3606046', 1_208], // Bergen
  ['3606794', 1_232], // Black River
  ['3606849', 2_539], // Blasdell
  ['3606945', 1_277], // Bloomfield
  ['3606959', 1_032], // Bloomingburg
  ['3607190', 1_010], // Bolivar
  ['3607355', 2_020], // Boonville
  ['3608070', 2_508], // Brewster
  ['3608103', 7_569], // Briarcliff Manor
  ['3608323', 3_181], // Brightwaters
  ['3608422', 1_384], // Broadalbin
  ['3608466', 7_104], // Brockport
  ['3608488', 1_286], // Brocton
  ['3608532', 6_656], // Bronxville
  ['3610132', 2_939], // Brookville
  ['3610231', 930], // Brownville
  ['3610286', 443], // Brushton
  ['3610341', 2_302], // Buchanan
  ['3611132', 331], // Burdett
  ['3611154', 160], // Burke
  ['3611704', 2_080], // Caledonia
  ['3611825', 1_788], // Cambridge
  ['3611847', 2_196], // Camden
  ['3611902', 1_222], // Camillus
  ['3612111', 2_037], // Canajoharie
  ['3612177', 460], // Canaseraga
  ['3612188', 4_556], // Canastota
  ['3612210', 786], // Candor
  ['3612254', 2_176], // Canisteo
  ['3612331', 7_155], // Canton
  ['3612353', 699], // Cape Vincent
  ['3612683', 3_236], // Carthage
  ['3612749', 573], // Cassadaga
  ['3612771', 970], // Castile
  ['3612870', 1_477], // Castleton-on-Hudson
  ['3612881', 334], // Castorland
  ['3612958', 517], // Cato
  ['3613002', 3_745], // Catskill
  ['3613024', 960], // Cattaraugus
  ['3613068', 472], // Cayuga
  ['3613079', 4_114], // Cayuga Heights
  ['3613145', 2_767], // Cazenovia
  ['3613233', 7_374], // Cedarhurst
  ['3613288', 1_069], // Celoron
  ['3613585', 1_862], // Central Square
  ['3613618', 407], // Centre Island
  ['3613739', 1_170], // Champlain
  ['3613981', 735], // Chateaugay
  ['3614003', 1_529], // Chatham
  ['3614036', 615], // Chaumont
  ['3615242', 467], // Cherry Valley
  ['3615297', 3_993], // Chester
  ['3615400', 10_505], // Chestnut Ridge
  ['3615561', 4_896], // Chittenango
  ['3615638', 2_091], // Churchville
  ['3616089', 1_705], // Clayton
  ['3616111', 339], // Clayville
  ['3616188', 732], // Cleveland
  ['3616375', 2_209], // Clifton Springs
  ['3616419', 1_683], // Clinton
  ['3616573', 2_171], // Clyde
  ['3616628', 4_173], // Cobleskill
  ['3616727', 703], // Cohocton
  ['3616815', 250], // Cold Brook
  ['3616936', 1_986], // Cold Spring
  ['3617332', 7_781], // Colonie
  ['3617882', 293], // Constableville
  ['3618047', 1_794], // Cooperstown
  ['3618135', 631], // Copenhagen
  ['3618201', 689], // Corfu
  ['3618212', 2_562], // Corinth
  ['3618333', 3_075], // Cornwall-on-Hudson
  ['3618597', 293], // Cove Neck
  ['3618718', 2_746], // Coxsackie
  ['3619070', 639], // Croghan
  ['3619213', 8_327], // Croton-on-Hudson
  ['3619356', 1_517], // Cuba
  ['3619642', 3_287], // Dannemora
  ['3619664', 4_433], // Dansville
  ['3619994', 245], // Deferiet
  ['3620082', 335], // Delanson
  ['3620115', 1_043], // Delevan
  ['3620126', 2_721], // Delhi
  ['3620313', 15_178], // Depew
  ['3620346', 1_387], // Deposit
  ['3620379', 50], // Dering Harbor
  ['3620390', 408], // DeRuyter
  ['3620500', 1_004], // Dexter
  ['3620698', 11_541], // Dobbs Ferry
  ['3620731', 2_042], // Dolgeville
  ['3620896', 293], // Dresden
  ['3620951', 1_887], // Dryden
  ['3621050', 1_690], // Dundee
  ['3621523', 774], // Earlville
  ['3621589', 5_998], // East Aurora
  ['3622183', 1_517], // East Hampton
  ['3622260', 7_284], // East Hills
  ['3622557', 559], // East Nassau
  ['3622865', 6_334], // East Rochester
  ['3622876', 10_159], // East Rockaway
  ['3623052', 3_078], // East Syracuse
  ['3623217', 2_645], // East Williston
  ['3623745', 558], // Elba
  ['3623789', 921], // Elbridge
  ['3623965', 4_167], // Ellenville
  ['3624020', 256], // Ellicottville
  ['3624075', 186], // Ellisburg
  ['3624251', 3_916], // Elmira Heights
  ['3624295', 5_239], // Elmsford
  ['3624515', 13_667], // Endicott
  ['3624713', 346], // Esperance
  ['3624823', 678], // Evans Mills
  ['3624867', 309], // Fabius
  ['3624988', 760], // Fair Haven
  ['3625076', 5_501], // Fairport
  ['3625164', 2_269], // Falconer
  ['3625384', 8_466], // Farmingdale
  ['3625428', 381], // Farnham
  ['3625527', 4_225], // Fayetteville
  ['3625967', 2_166], // Fishkill
  ['3626209', 210], // Fleischmanns
  ['3626264', 16_172], // Floral Park
  ['3626319', 2_888], // Florida
  ['3626352', 4_794], // Flower Hill
  ['3626462', 668], // Fonda
  ['3626704', 460], // Fort Ann
  ['3626770', 3_108], // Fort Edward
  ['3626880', 401], // Fort Johnson
  ['3626924', 1_930], // Fort Plain
  ['3627188', 2_320], // Frankfort
  ['3627221', 258], // Franklin
  ['3627331', 1_652], // Franklinville
  ['3627419', 9_585], // Fredonia
  ['3627485', 44_472], // Freeport
  ['3627529', 498], // Freeville
  ['3627859', 742], // Fultonville
  ['3627969', 211], // Gainesville
  ['3628101', 165], // Galway
  ['3628178', 23_272], // Garden City
  ['3628618', 7_574], // Geneseo
  ['3628959', 308], // Gilbertsville
  ['3629322', 452], // Glen Park
  ['3629542', 5_777], // Goshen
  ['3629597', 3_526], // Gouverneur
  ['3629630', 2_513], // Gowanda
  ['3629872', 246], // Grand View-on-Hudson
  ['3630026', 2_404], // Granville
  ['3630169', 11_145], // Great Neck
  ['3630191', 2_990], // Great Neck Estates
  ['3630213', 7_482], // Great Neck Plaza
  ['3630411', 1_463], // Greene
  ['3630521', 2_934], // Green Island
  ['3630576', 2_583], // Greenport
  ['3630675', 1_651], // Greenwich
  ['3630752', 2_994], // Greenwood Lake
  ['3630961', 2_145], // Groton
  ['3631291', 1_117], // Hagaman
  ['3631643', 9_696], // Hamburg
  ['3631709', 4_107], // Hamilton
  ['3631830', 273], // Hammond
  ['3631852', 583], // Hammondsport
  ['3631940', 908], // Hancock
  ['3632017', 535], // Hannibal
  ['3632325', 2_714], // Harriman
  ['3632402', 28_218], // Harrison
  ['3632710', 8_590], // Hastings-on-Hudson
  ['3632754', 12_323], // Haverstraw
  ['3632963', 1_520], // Head of the Harbor
  ['3633139', 59_169], // Hempstead
  ['3634121', 7_234], // Herkimer
  ['3634264', 722], // Heuvelton
  ['3634297', 494], // Hewlett Bay Park
  ['3634308', 1_290], // Hewlett Harbor
  ['3634319', 569], // Hewlett Neck
  ['3634495', 3_684], // Highland Falls
  ['3634660', 930], // Hillburn
  ['3634847', 6_027], // Hilton
  ['3634979', 351], // Hobart
  ['3635144', 416], // Holland Patent
  ['3635155', 1_754], // Holley
  ['3635276', 3_210], // Homer
  ['3635364', 2_706], // Honeoye Falls
  ['3635474', 3_216], // Hoosick Falls
  ['3635694', 6_606], // Horseheads
  ['3635980', 7_427], // Hudson Falls
  ['3636167', 429], // Hunter
  ['3637022', 1_446], // Huntington Bay
  ['3637275', 7_646], // Ilion
  ['3637528', 595], // Interlaken
  ['3637803', 6_652], // Irvington
  ['3637840', 3_567], // Islandia
  ['3637847', 4_928], // Island Park
  ['3638506', 368], // Jeffersonville
  ['3638748', 15_343], // Johnson City
  ['3638825', 1_192], // Jordan
  ['3638934', 5_491], // Kaser
  ['3639232', 15_205], // Kenmore
  ['3639309', 1_226], // Kensington
  ['3639562', 1_170], // Kinderhook
  ['3639694', 5_619], // Kings Point
  ['3639853', 32_954], // Kiryas Joel
  ['3640200', 657], // Lacona
  ['3640508', 1_008], // Lake George
  ['3640530', 11_072], // Lake Grove
  ['3640761', 2_205], // Lake Placid
  ['3640937', 2_828], // Lake Success
  ['3641069', 3_002], // Lakewood
  ['3641135', 10_027], // Lancaster
  ['3641223', 3_648], // Lansing
  ['3641333', 6_630], // Larchmont
  ['3641432', 1_881], // Lattingtown
  ['3641487', 1_940], // Laurel Hollow
  ['3641520', 185], // Laurens
  ['3641553', 6_809], // Lawrence
  ['3641872', 440], // Leicester
  ['3642026', 4_300], // Le Roy
  ['3642147', 2_531], // Lewiston
  ['3642224', 4_700], // Liberty
  ['3642323', 2_094], // Lima
  ['3642554', 27_148], // Lindenhurst
  ['3642642', 348], // Lisle
  ['3642829', 1_058], // Little Valley
  ['3642884', 2_242], // Liverpool
  ['3642950', 1_472], // Livonia
  ['3643005', 3_571], // Lloyd Harbor
  ['3643214', 254], // Lodi
  ['3643720', 3_272], // Lowville
  ['3643874', 20_438], // Lynbrook
  ['3643918', 771], // Lyndonville
  ['3644006', 570], // Lyons Falls
  ['3644193', 972], // McGraw
  ['3644424', 311], // Madison
  ['3644710', 5_483], // Malone
  ['3644787', 8_560], // Malverne
  ['3644831', 20_151], // Mamaroneck
  ['3644853', 1_640], // Manchester
  ['3645018', 4_662], // Manlius
  ['3645073', 297], // Mannsville
  ['3645106', 6_956], // Manorhaven
  ['3645392', 892], // Marathon
  ['3645480', 1_745], // Marcellus
  ['3645557', 514], // Margaretville
  ['3645997', 17_109], // Massapequa Park
  ['3646019', 10_151], // Massena
  ['3646107', 847], // Matinecock
  ['3646162', 3_150], // Maybrook
  ['3646206', 780], // Mayfield
  ['3646239', 1_442], // Mayville
  ['3646415', 6_047], // Medina
  ['3646536', 4_554], // Menands
  ['3646646', 287], // Meridian
  ['3646811', 1_531], // Mexico
  ['3646866', 1_131], // Middleburgh
  ['3646998', 1_729], // Middleport
  ['3647108', 407], // Middleville
  ['3647229', 367], // Milford
  ['3647273', 1_455], // Millbrook
  ['3647361', 903], // Millerton
  ['3647405', 1_054], // Mill Neck
  ['3647427', 301], // Millport
  ['3647636', 20_800], // Mineola
  ['3647757', 3_657], // Minoa
  ['3647823', 2_415], // Mohawk
  ['3647988', 9_343], // Monroe
  ['3648090', 4_507], // Montebello
  ['3648142', 3_834], // Montgomery
  ['3648175', 7_173], // Monticello
  ['3648197', 1_635], // Montour Falls
  ['3648296', 1_224], // Moravia
  ['3648483', 486], // Morris
  ['3648571', 398], // Morristown
  ['3648593', 1_633], // Morrisville
  ['3648890', 10_959], // Mount Kisco
  ['3648945', 2_898], // Mount Morris
  ['3649220', 454], // Munnsville
  ['3649231', 2_809], // Munsey Park
  ['3649330', 3_512], // Muttontown
  ['3649429', 931], // Naples
  ['3649506', 1_103], // Nassau
  ['3649748', 555], // Nelliston
  ['3649781', 624], // Nelsonville
  ['3649891', 9_017], // Newark
  ['3649902', 928], // Newark Valley
  ['3649946', 901], // New Berlin
  ['3650298', 1_859], // New Hartford
  ['3650353', 5_463], // New Hempstead
  ['3650397', 10_257], // New Hyde Park
  ['3650551', 7_324], // New Paltz
  ['3650573', 543], // Newport
  ['3650705', 9_679], // New Square
  ['3651011', 3_244], // New York Mills
  ['3651110', 457], // Nichols
  ['3651286', 1_564], // Nissequogue
  ['3651792', 1_247], // North Collins
  ['3652188', 1_162], // North Haven
  ['3653022', 5_464], // North Hills
  ['3653055', 732], // North Hornell
  ['3653396', 7_347], // Northport
  ['3653660', 6_739], // North Syracuse
  ['3653770', 993], // Northville
  ['3654012', 1_552], // Norwood
  ['3654078', 1_169], // Nunda
  ['3654100', 7_265], // Nyack
  ['3654155', 1_812], // Oakfield
  ['3654430', 153], // Ocean Beach
  ['3654452', 517], // Odessa
  ['3654562', 2_020], // Old Brookville
  ['3654617', 893], // Old Field
  ['3654705', 4_289], // Old Westbury
  ['3654848', 586], // Oneida Castle
  ['3655266', 3_108], // Orchard Park
  ['3655365', 1_315], // Oriskany
  ['3655376', 658], // Oriskany Falls
  ['3655530', 27_551], // Ossining
  ['3655618', 875], // Otego
  ['3655673', 969], // Otisville
  ['3655816', 534], // Ovid
  ['3655882', 3_654], // Owego
  ['3655948', 1_330], // Oxford
  ['3656011', 2_265], // Oyster Bay Cove
  ['3656088', 1_768], // Painted Post
  ['3656110', 796], // Palatine Bridge
  ['3656187', 3_305], // Palmyra
  ['3656231', 475], // Panama
  ['3656341', 447], // Parish
  ['3656660', 12_408], // Patchogue
  ['3656814', 1_995], // Pawling
  ['3657001', 7_326], // Pelham
  ['3657023', 5_752], // Pelham Manor
  ['3657177', 5_056], // Penn Yan
  ['3657243', 3_536], // Perry
  ['3657518', 1_851], // Phelps
  ['3657551', 1_098], // Philadelphia
  ['3657639', 1_377], // Philmont
  ['3657661', 2_226], // Phoenix
  ['3657749', 2_517], // Piermont
  ['3658354', 1_419], // Pittsford
  ['3658475', 1_448], // Plandome
  ['3658486', 1_009], // Plandome Heights
  ['3658497', 793], // Plandome Manor
  ['3658728', 7_513], // Pleasantville
  ['3658937', 464], // Poland
  ['3658992', 3_824], // Pomona
  ['3659157', 903], // Poquott
  ['3659212', 1_101], // Port Byron
  ['3659223', 31_693], // Port Chester
  ['3659245', 1_699], // Port Dickinson
  ['3659355', 7_962], // Port Jefferson
  ['3659454', 554], // Port Leyden
  ['3659498', 892], // Portville
  ['3659531', 3_160], // Port Washington North
  ['3659564', 8_312], // Potsdam
  ['3659960', 2_186], // Pulaski
  ['3660422', 1_662], // Quogue
  ['3660675', 3_271], // Ravena
  ['3660829', 495], // Red Creek
  ['3660895', 1_975], // Red Hook
  ['3661115', 431], // Remsen
  ['3661159', 361], // Rensselaer Falls
  ['3661346', 2_697], // Rhinebeck
  ['3661434', 401], // Richburg
  ['3661489', 1_050], // Richfield Springs
  ['3661588', 858], // Richmondville
  ['3661621', 234], // Richville
  ['3662061', 423], // Riverside
  ['3663264', 26_016], // Rockville Centre
  ['3663770', 2_988], // Roslyn
  ['3663792', 1_318], // Roslyn Estates
  ['3663803', 1_067], // Roslyn Harbor
  ['3663957', 828], // Round Lake
  ['3663979', 2_195], // Rouses Point
  ['3664199', 651], // Rushville
  ['3664232', 978], // Russell Gardens
  ['3664325', 10_047], // Rye Brook
  ['3664408', 1_351], // Sackets Harbor
  ['3664430', 989], // Saddle Rock
  ['3664452', 770], // Sagaponack
  ['3664485', 2_772], // Sag Harbor
  ['3664639', 1_643], // St. Johnsville
  ['3664881', 113], // Saltaire
  ['3665035', 2_712], // Sands Point
  ['3665068', 646], // Sandy Creek
  ['3665233', 4_887], // Saranac Lake
  ['3665288', 3_899], // Saugerties
  ['3665354', 672], // Savona
  ['3665431', 18_253], // Scarsdale
  ['3665475', 527], // Schaghticoke
  ['3665585', 916], // Schoharie
  ['3665750', 1_370], // Schuylerville
  ['3665893', 7_272], // Scotia
  ['3665959', 2_009], // Scottsville
  ['3666047', 5_062], // Sea Cliff
  ['3666663', 483], // Sharon Springs
  ['3666883', 1_360], // Sherburne
  ['3666949', 649], // Sherman
  ['3667191', 561], // Shoreham
  ['3667257', 1_400], // Shortsville
  ['3667334', 3_697], // Sidney
  ['3667411', 2_617], // Silver Creek
  ['3667466', 689], // Silver Springs
  ['3667488', 579], // Sinclairville
  ['3667510', 2_533], // Skaneateles
  ['3667638', 9_986], // Sleepy Hollow
  ['3667686', 3_775], // Sloan
  ['3667708', 3_036], // Sloatsburg
  ['3668099', 197], // Smyrna
  ['3668209', 1_667], // Sodus
  ['3668242', 822], // Sodus Point
  ['3668286', 6_645], // Solvay
  ['3668462', 4_550], // Southampton
  ['3668610', 3_973], // South Blooming Grove
  ['3668847', 1_108], // South Corning
  ['3668891', 541], // South Dayton
  ['3669023', 1_741], // South Floral Park
  ['3669078', 3_744], // South Glens Falls
  ['3669441', 2_699], // South Nyack
  ['3670123', 406], // Speculator
  ['3670167', 719], // Spencer
  ['3670189', 3_685], // Spencerport
  ['3670420', 33_066], // Spring Valley
  ['3670442', 4_225], // Springville
  ['3670618', 1_040], // Stamford
  ['3671267', 1_992], // Stewart Manor
  ['3671322', 1_754], // Stillwater
  ['3671894', 11_441], // Suffern
  ['3672521', 890], // Sylvan Beach
  ['3673143', 568], // Tannersville
  ['3673176', 11_860], // Tarrytown
  ['3673517', 752], // Theresa
  ['3673605', 2_759], // Thomaston
  ['3674023', 1_012], // Tivoli
  ['3675506', 1_714], // Trumansburg
  ['3675583', 7_084], // Tuckahoe
  ['3675627', 904], // Tully
  ['3675671', 3_282], // Tupper Lake
  ['3675682', 197], // Turin
  ['3675803', 645], // Tuxedo Park
  ['3676001', 1_065], // Unadilla
  ['3676155', 1_075], // Union Springs
  ['3676210', 592], // Unionville
  ['3676331', 1_786], // Upper Brookville
  ['3676386', 2_015], // Upper Nyack
  ['3676617', 1_785], // Valatie
  ['3676672', 510], // Valley Falls
  ['3676705', 40_634], // Valley Stream
  ['3677112', 1_177], // Vernon
  ['3677376', 2_744], // Victor
  ['3677431', 666], // Victory
  ['3677519', 1_735], // Village of the Branch
  ['3677684', 2_841], // Voorheesville
  ['3677728', 937], // Waddington
  ['3677849', 6_818], // Walden
  ['3678036', 2_885], // Walton
  ['3678113', 573], // Wampsville
  ['3678168', 6_103], // Wappingers Falls
  ['3678333', 3_646], // Warsaw
  ['3678355', 6_652], // Warwick
  ['3678465', 5_657], // Washingtonville
  ['3678520', 2_038], // Waterford
  ['3678553', 4_810], // Waterloo
  ['3678663', 1_473], // Waterville
  ['3678696', 1_863], // Watkins Glen
  ['3678806', 4_373], // Waverly
  ['3678850', 1_680], // Wayland
  ['3678960', 5_651], // Webster
  ['3679015', 1_788], // Weedsport
  ['3679081', 490], // Wellsburg
  ['3679092', 4_587], // Wellsville
  ['3679174', 6_116], // Wesley Hills
  ['3679444', 15_864], // Westbury
  ['3679499', 1_780], // West Carthage
  ['3679939', 2_910], // Westfield
  ['3680181', 2_150], // Westhampton Beach
  ['3680186', 126], // West Hampton Dunes
  ['3680203', 10_678], // West Haverstraw
  ['3681292', 733], // West Winfield
  ['3681622', 2_465], // Whitehall
  ['3681710', 3_612], // Whitesboro
  ['3681831', 960], // Whitney Point
  ['3682084', 5_423], // Williamsville
  ['3682117', 7_591], // Williston Park
  ['3682359', 1_247], // Wilson
  ['3682524', 907], // Windsor
  ['3682678', 1_556], // Wolcott
  ['3682750', 11_526], // Woodbury
  ['3682953', 747], // Woodridge
  ['3682986', 897], // Woodsburgh
  ['3683272', 1_124], // Wurtsboro
  ['3683371', 377], // Wyoming
  ['3684099', 2_657], // Yorkville
  ['3684143', 1_859], // Youngstown
]);
