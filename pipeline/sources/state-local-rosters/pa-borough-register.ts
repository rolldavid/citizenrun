// County boards of elections, municipal elections of 2023-11-07 and
// 2025-11-04. Reviewed 2026-12-21. Only the office and regular four-year
// "Vote For" counts enter this crosswalk. No candidate or result is used.
// Both contests must cover the undivided borough. Omit ward, district,
// partial at-large, vacancy, unexpired and two-year contests. An extra
// unexpired race cannot replace a missing regular cohort.
//
// DCED, Census PID6, TIGER place, borough, 2023 magnitude and page,
// 2025 magnitude and page (null only for a direct Clarity XML record).
export type Receipt = readonly [
  string,
  string,
  string,
  string,
  number,
  number | null,
  number,
  number | null,
];
type County = { geoid: string; rows: readonly Receipt[] };
const counties = new Map<string, County>([
  // Lebanon County
  // 2023 https://lebanoncountypa.gov/getmedia/2be7592b-241c-4ae9-acb4-ed79bb6468e3/Final-Summary-Report-Municipal-2023_Reg-Voters-Included.pdf
  // SHA256 dd73d6369cd54203e263570d02198644c168bd613b215e575cb005b21582166f
  // 2025 https://www.lebanoncountypa.gov/getmedia/47ec2638-d93c-411d-8b83-b1b2dd104db2/Election-Summary-V8.pdf
  // SHA256 4f702c26a438d7ce8591f2506543bffc1fb794208501c81b98840ae27f44caa1
  [
    'LEBANON',
    {
      geoid: '42075',
      rows: [
        ['380153', '133575', '4216256', 'CORNWALL', 3, 8, 4, 8],
        ['380273', '187252', '4238400', 'JONESTOWN', 4, 8, 3, 7],
        ['380393', '174013', '4252488', 'MYERSTOWN', 3, 9, 4, 9],
        ['380543', '174014', '4257720', 'PALMYRA', 3, 10, 4, 9],
        ['380573', '133576', '4264560', 'RICHLAND', 4, 10, 3, 8],
      ],
    },
  ],
  // Chester County
  // 2023 https://www.chesco.org/DocumentCenter/View/73852/Chester_2023General_Summary_Results
  // SHA256 600a197b7b8b5e7647debb3294cc2586c8a4ed82fd5e440c911ad52526b39c64
  // 2025 https://www.chesco.org/DocumentCenter/View/81849/CHESTER_2025GENERAL_OFFICIAL_SUMMARY_RESULTS?bidId=
  // SHA256 fafd6f77859b96eef7802f77b0155ed90a5b4824c077402855c7fd0f7942d3dc
  [
    'CHESTER',
    {
      geoid: '42029',
      rows: [
        ['150663', '173878', '4223440', 'ELVERSON', 3, 41, 4, 16],
        ['150753', '173879', '4235528', 'HONEY BROOK', 3, 41, 4, 17],
        ['150813', '212242', '4239352', 'KENNETT SQUARE', 3, 41, 4, 17],
        ['150993', '191339', '4246792', 'MALVERN', 4, 43, 3, 20],
        ['151023', '111937', '4250232', 'MODENA', 4, 43, 3, 20],
        ['151173', '133520', '4257480', 'OXFORD', 3, 42, 4, 18],
        ['151203', '173880', '4258032', 'PARKESBURG', 3, 42, 4, 18],
        ['151473', '173883', '4272920', 'SPRING CITY', 3, 42, 4, 19],
      ],
    },
  ],
  // Adams County
  // 2023 https://www.adamscountypa.gov/getmedia/cb6aeb80-96b8-4f30-8bb6-ac53685765ad/aGeneralElection-SummaryResults.pdf
  // SHA256 8d2818b9d221152a3a2932a6bb83cfb22ceba4f53d251a921b63f270b6575d5a
  // 2025 https://www.adamscountypa.gov/getmedia/d25d9b16-1a90-4aac-9313-63d40535b226/Election-Summary-Report-General-2025.pdf
  // SHA256 32bc47e313e8f6c4fa26eb291d411a9f7097e584aa6f6cbfdf1256bb9ea30d96
  [
    'ADAMS',
    {
      geoid: '42001',
      rows: [
        ['010063', '173745', '4202928', 'ARENDTSVILLE', 4, 7, 3, 6],
        ['010093', '133459', '4205536', 'BENDERSVILLE', 4, 9, 3, 8],
        ['010153', '139768', '4206296', 'BIGLERVILLE', 3, 12, 4, 12],
        ['010183', '173749', '4207560', 'BONNEAUVILLE', 4, 13, 3, 14],
        ['010303', '139769', '4220792', 'EAST BERLIN', 4, 19, 3, 28],
        ['010333', '202468', '4224560', 'FAIRFIELD', 4, 19, 3, 30],
        ['010693', '133460', '4246376', 'MCSHERRYSTOWN', 4, 34, 3, 56],
      ],
    },
  ],
  // Beaver County
  // 2023 https://www.beavercountypa.gov/getmedia/652c0e6e-fad0-4ca0-bfc4-d252cedf5dbd/Election-Summary-11-7-23.pdf
  // SHA256 8ce43f4e618d27205de01a12cbae092dc680d4982ccc29c40fcf5dc5a523af7e
  // 2025 https://www.beavercountypa.gov/getmedia/322131e1-9ca6-4bf7-9df5-e9034b59d5c1/Municipal-Election-Summary-Results-2025-11-26-25_Official_Final.pdf
  // SHA256 ba5e9324d08632236c91015ccd6b8c0a18c8d6090b4911075d2acbcaf4740fbb
  [
    'BEAVER',
    {
      geoid: '42007',
      rows: [
        ['040063', '173795', '4202288', 'AMBRIDGE', 3, 19, 4, 12],
        ['040093', '111894', '4203736', 'BADEN', 3, 20, 4, 13],
        ['040183', '191333', '4206240', 'BIG BEAVER', 4, 21, 3, 16],
        ['040363', '111895', '4215872', 'CONWAY', 4, 25, 3, 21],
        ['040603', '173799', '4227312', 'FRANKFORT SPRINGS', 4, 31, 3, 30],
        ['040663', '209226', '4227712', 'FREEDOM', 4, 34, 3, 33],
        ['040693', '111896', '4228824', 'GEORGETOWN', 3, 34, 4, 34],
        ['040723', '133483', '4229392', 'GLASGOW', 4, 35, 3, 34],
        ['040843', '173800', '4235488', 'HOMEWOOD', 4, 39, 3, 37],
        ['040963', '209228', '4236944', 'INDUSTRY', 4, 42, 3, 41],
        ['040993', '173801', '4240400', 'KOPPEL', 4, 42, 3, 42],
        ['041053', '209227', '4249184', 'MIDLAND', 3, 44, 4, 44],
        ['041233', '173806', '4256432', 'OHIOVILLE', 3, 50, 4, 52],
        ['041473', '173804', '4270376', 'SHIPPINGPORT', 3, 58, 4, 60],
        ['041533', '133487', '4272216', 'SOUTH HEIGHTS', 3, 60, 4, 62],
        ['041563', '111898', '4283472', 'WEST MAYFIELD', 4, 61, 3, 62],
      ],
    },
  ],

  // Berks County
  // 2023 https://www.berkspa.gov/getmedia/4a3494dd-bd3b-48a7-8540-5ba5b1269cd8/Official-Summary-Report.pdf
  // SHA256 55a6b393158570dfb88e226b35349c64b1d34794f306727606307a00acd793e3
  // 2025 https://www.berkspa.gov/getmedia/5dff5091-5559-4134-959e-fb98c0fbce64/Official-Summary-11-4-2025.pdf
  // SHA256 5ce00fcc56a518b114b50b6ddbca3b96abedfe6c60f3be5e6a48c247f60c225f
  [
    'BERKS',
    {
      geoid: '42011',
      rows: [
        ['060123', '173810', '4203984', 'BALLY', 3, 21, 4, 26],
        ['060153', '209231', '4204896', 'BECHTELSVILLE', 3, 22, 4, 27],
        ['060213', '205256', '4205848', 'BERNVILLE', 4, 21, 3, 27],
        ['060273', '111900', '4206504', 'BIRDSBORO', 4, 22, 3, 28],
        ['060303', '173811', '4207960', 'BOYERTOWN', 3, 22, 4, 28],
        ['060393', '139776', '4212104', 'CENTERPORT', 3, 22, 4, 29],
        ['060633', '133492', '4226280', 'FLEETWOOD', 3, 23, 4, 29],
        ['060693', '111902', '4232120', 'HAMBURG', 3, 23, 4, 29],
        ['060873', '173814', '4241768', 'LAURELDALE', 3, 24, 4, 31],
        ['060903', '173822', '4242352', 'LEESPORT', 3, 24, 4, 31],
        ['061173', '191334', '4250272', 'MOHNTON', 3, 25, 4, 33],
        ['061533', '111904', '4265336', 'ROBESONIA', 4, 26, 3, 34],
        ['061623', '173817', '4270248', 'SHILLINGTON', 3, 26, 4, 34],
        ['061653', '173818', '4270464', 'SHOEMAKERSVILLE', 4, 26, 3, 35],
        ['061683', '133493', '4270880', 'SINKING SPRING', 3, 27, 4, 35],
        ['061893', '187218', '4277104', 'TOPTON', 3, 27, 4, 36],
        ['062073', '173820', '4282296', 'WERNERSVILLE', 3, 27, 4, 36],
        ['062133', '111906', '4283928', 'WEST READING', 3, 28, 4, 37],
        ['062193', '205258', '4286056', 'WOMELSDORF', 3, 28, 4, 37],
        ['062223', '173823', '4286880', 'WYOMISSING', 3, 28, 4, 38],
      ],
    },
  ],

  // Lackawanna County
  // 2023 https://cms8.revize.com/revize/lackawanna/Document_center/Certified%20Election%20Results/2023/LACKAWANNA.CERTIFIEDSUMMARY.11.27.23.pdf
  // SHA256 ce4d38b2c12d5d4b941cf22d1462228add6575c67c6143921d83480290597f01
  // 2025 https://cms8.revize.com/revize/lackawanna/Document_center/Department/Elections/SUM.CERT.GEN25.pdf
  // SHA256 299f979ddc648c75614fe29e49c9fa1edd977f834be1e7aeaaf1fce46d3437aa
  [
    'LACKAWANNA',
    {
      geoid: '42069',
      rows: [
        ['350063', '173989', '4202832', 'ARCHBALD', 4, 4, 3, 3],
        ['350123', '173990', '4206928', 'BLAKELY', 4, 5, 3, 4],
        ['350213', '191347', '4213864', 'CLARKS GREEN', 4, 6, 3, 6],
        ['350243', '212097', '4213880', 'CLARKS SUMMIT', 4, 7, 3, 6],
        ['350333', '133565', '4218088', 'DALTON', 3, 8, 4, 8],
        ['350363', '111981', '4219160', 'DICKSON CITY', 4, 8, 3, 9],
        ['350393', '173992', '4220352', 'DUNMORE', 4, 8, 3, 10],
        ['350603', '173998', '4238160', 'JESSUP', 3, 11, 4, 14],
        ['350723', '173993', '4248176', 'MAYFIELD', 4, 12, 3, 16],
        ['350753', '212243', '4250880', 'MOOSIC', 3, 12, 4, 16],
        ['350783', '173994', '4251208', 'MOSCOW', 3, 13, 4, 17],
        ['350873', '173995', '4256576', 'OLD FORGE', 4, 14, 3, 18],
        ['350903', '111982', '4256792', 'OLYPHANT', 4, 14, 3, 19],
        ['351113', '173996', '4276184', 'TAYLOR', 3, 17, 4, 23],
        ['351143', '192218', '4276648', 'THROOP', 3, 17, 4, 24],
      ],
    },
  ],

  // Luzerne County
  // 2023 https://www.luzernecounty.org/DocumentCenter/View/41992/ElectionSummaryReportRPT
  // SHA256 161a23ae0a679b6cc1d11c4b46e0b8c7daaecc40cc622560bfc9e1c4492432e2
  // 2025 https://results.enr.clarityelections.com/PA/Luzerne/124698/366557/reports/detailxml.zip
  // SHA256 8647eb4dd214cd48029e5b919398ced6da2a9600a7543794c8f05f5206484ece
  [
    'LUZERNE',
    {
      geoid: '42079',
      rows: [
        ['400213', '112000', '4215888', 'CONYNGHAM', 4, 27, 3, null],
        ['400273', '174021', '4216568', 'COURTDALE', 3, 30, 4, null],
        ['400453', '174022', '4220512', 'DURYEA', 3, 36, 4, null],
        ['400513', '174024', '4224392', 'EXETER', 4, 37, 3, null],
        ['400633', '112001', '4226880', 'FORTY FORT', 4, 40, 3, null],
        ['400723', '133580', '4227744', 'FREELAND', 4, 42, 3, null],
        ['400783', '112006', '4233000', 'HARVEYS LAKE', 4, 43, 3, null],
        ['401083', '174027', '4239784', 'KINGSTON', 3, 53, 4, null],
        ['401203', '112002', '4241608', 'LARKSVILLE', 3, 55, 4, null],
        ['401353', '139799', '4252984', 'NESCOPECK', 3, 58, 4, null],
        ['401473', '193979', '4255752', 'NUANGOLA', 3, 60, 4, null],
        ['401593', '191348', '4261648', 'PLYMOUTH', 3, 63, 4, null],
        ['401653', '174031', '4262712', 'PRINGLE', 3, 64, 4, null],
        ['401833', '174032', '4275072', 'SUGAR NOTCH', 3, 67, 4, null],
        ['402013', '205268', '4283856', 'WEST PITTSTON', 3, 72, 4, null],
        ['402073', '209256', '4284552', 'WHITE HAVEN', 4, 72, 3, null],
      ],
    },
  ],

  // Washington County. Eight additional boroughs had repeated council
  // headings with different magnitudes in the 2025 file. Hold them.
  // 2023 https://cms.washingtoncopa.gov/uploads/2023_Election_Official_Results_Election_Summary_b506abaa13.pdf
  // SHA256 4492812247de03c4bdf6c6210a08ea343ea12c4669b8f6eac1e9741b731a28ef
  // 2025 https://cms.washingtoncopa.gov/uploads/2025_Municipal_Election_Summary_Official_616372b872.pdf
  // SHA256 69aeacf7c0c851efccc97e895cf9a9ce076c2570c43b4c6dd12ccca157642722
  [
    'WASHINGTON',
    {
      geoid: '42125',
      rows: [
        ['630123', '133621', '4205672', 'BENTLEYVILLE', 3, 12, 4, 43],
        ['630243', '193985', '4210768', 'CALIFORNIA', 3, 13, 4, 44],
        ['630423', '112058', '4212704', 'CHARLEROI', 3, 14, 4, 45],
        ['630483', '133623', '4214000', 'CLAYSVILLE', 3, 14, 4, 46],
        ['630663', '174131', '4219536', 'DONORA', 3, 15, 4, 47],
        ['630783', '112059', '4222016', 'EAST WASHINGTON', 4, 21, 3, 57],
        ['630813', '209283', '4222800', 'ELCO', 4, 21, 3, 58],
        ['630993', '112060', '4235896', 'HOUSTON', 3, 16, 4, 48],
        ['631143', '133625', '4246072', 'MCDONALD', 4, 22, 3, 59],
        ['631893', '174140', '4282616', 'WEST BROWNSVILLE', 3, 19, 4, 53],
      ],
    },
  ],
]);

export function countyCouncilReceipt(county: string, id: string, base: string) {
  const report = counties.get(county);
  if (!report) return null;
  const rows = report.rows.filter(([key, , , name]) => key === id || base === name);
  const row = rows[0];
  if (!row || rows.length !== 1) return null;
  const [code, pid, place, name, first, priorPage, second, currentPage] = row;
  if (
    id !== code ||
    name !== base ||
    !/^\d{6}$/.test(pid) ||
    !/^42\d{5}$/.test(place) ||
    ![3, 4].includes(first) ||
    first + second !== 7 ||
    !priorPage ||
    priorPage < 1 ||
    (county === 'LUZERNE' ? currentPage !== null : !currentPage || currentPage < 1)
  )
    return null;
  return {
    unit: 'census:' + pid,
    district: 'tiger:place:' + place,
    county: report.geoid,
    first,
    second,
  };
}
