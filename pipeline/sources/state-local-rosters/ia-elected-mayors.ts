// Iowa cities with a directly elected mayor contest in the 2023 or 2025 statewide
// city/school election results published by the Iowa Secretary of State:
// - 2023: https://electionresults.iowa.gov/IA/118686/324701/json/en/summary.json
// - 2025: https://electionresults.iowa.gov/IA/124196/366738/json/en/summary.json
//
// Under non-Mayor-council forms (Council-manager-at-large, Home rule charter, etc.),
// some Iowa cities have the council select the mayor from its members (e.g., Burlington,
// Chariton, Iowa City, Webster City). Only cities with a mayor contest on the 2023 or
// 2025 statewide ballot are eligible for mayor extraction under non-Mayor-council forms.

const COMPACT_CITY_CHUNKS: readonly string[] = [
  'ackley|ackworth|adair|adel|afton|agency|ainsworth|akron|albertcity|albia|albion|alburnett',
  'alden|alexander|algona|alleman|allerton|allison|alta|altavista|alton|altoona|alvord|ames',
  'anamosa|andover|andrew|anita|ankeny|anthon|aplington|arcadia|archer|aredale|arion|arispe',
  'arlington|armstrong|arnoldspark|arthur|asbury|ashton|aspinwall|atalissa|atkins|atlantic',
  'auburn|audubon|aurelia|aurora|avoca|ayrshire|badger|bagley|baldwin|balltown|bancroft|bankston',
  'barnescity|barnum|bassett|batavia|battlecreek|baxter|bayard|beacon|beaconsfield|beaman|beaver',
  'bedford|belleplaine|bellevue|belmond|bennett|benton|berkley|bernard|bertram|bettendorf|bevington',
  'birmingham|blairsburg|blairstown|blakesburg|blanchard|blencoe|blockton|bloomfield|bluegrass',
  'bode|bonaparte|bondurant|boone|bouton|boxholm|boyden|braddyville|bradgate|brandon|brayton',
  'breda|bridgewater|brighton|bristow|britt|bronson|brooklyn|brunsville|buckeye|buckgrove|buffalo',
  'buffalocenter|burt|bussey|calamus|callender|calmar|calumet|camanche|cambridge|cantril|carbon',
  'carlisle|carpenter|carroll|carson|carterlake|cascade|casey|castalia|castana|cedarfalls|cedarrapids',
  'centerpoint|centerville|centralcity|centralia|charlescity|charlotte|charteroak|chatsworth',
  'chelsea|cherokee|chester|chillicothe|churdan|cincinnati|clare|clarence|clarinda|clarion',
  'clarksville|clayton|clearfield|clearlake|cleghorn|clemons|clermont|clinton|clio|clive|clutier',
  'coburg|coggon|coin|colesburg|colfax|collegesprings|collins|colo|columbuscity|columbusjunction',
  'colwell|conesville|conrad|conway|coonrapids|coppock|coralville|corning|correctionville|corwith',
  'corydon|cotter|coulter|councilbluffs|craig|crawfordsville|crescent|cresco|creston|cromwell',
  'crystallake|cumberland|cumming|curlew|cushing|cylinder|dakotacity|dallascenter|dana|danbury',
  'danville|davenport|daviscity|dawson|dayton|decatur|decorah|dedham|deepriver|defiance|delaware',
  'delhi|delmar|deloit|delta|denison|denver|derby|desmoines|desoto|dewitt|dexter|diagonal|dickens',
  'dike|dixon|dolliver|donahue|donnellson|doon|dougherty|dowcity|dows|drakesville|dubuque|dumont',
  'duncombe|dundee|dunkerton|dunlap|durango|durant|dyersville|dysart|eaglegrove|earlham|earling',
  'earlville|early|eastperu|eddyville|edgewood|elberon|eldon|eldora|eldridge|elgin|elkader',
  'elkhart|elkhorn|elkport|elkrunheights|elliott|ellston|ellsworth|elma|ely|emerson|emmetsburg',
  'epworth|essex|estherville|evansdale|everly|exira|exline|fairbank|fairfax|fairfield|farley',
  'farmersburg|farmington|farnhamville|farragut|fayette|fenton|ferguson|fertile|floris|floyd',
  'fonda|fontanelle|forestcity|fortatkinson|fortdodge|fortmadison|fostoria|franklin|fraser',
  'fredericksburg|frederika|fredonia|fremont|fruitland|galt|galva|garber|gardengrove|garnavillo',
  'garner|garrison|garwin|geneva|george|gibson|gilbert|gilbertville|gillettgrove|gilman|gilmorecity',
  'gladbrook|glenwood|glidden|goldfield|goodell|gooselake|gowrie|graettinger|graf|grafton|grandjunction',
  'grandmound|grandriver|grandview|granger|grant|granville|gravity|gray|greeley|greene|greenfield',
  'greenville|grimes|grinnell|griswold|grundycenter|gruver|guernsey|guthriecenter|guttenberg',
  'halbur|hamburg|hamilton|hampton|hancock|hanlontown|hansell|harcourt|hardy|harlan|harper',
  'harpersferry|harris|hartford|hartley|hartwick|harvey|hastings|havelock|haverhill|hawarden',
  'hawkeye|hayesville|hazleton|hedrick|henderson|hiawatha|hills|hillsboro|hinton|holland|holstein',
  'holycross|hopkinton|hornick|hospers|houghton|hubbard|hudson|hull|humboldt|humeston|huxley',
  'idagrove|imogene|independence|indianola|inwood|ionia|iowafalls|ireton|irwin|jacksonjunction',
  'jamaica|janesville|jefferson|jesup|jewell|johnston|joice|jolley|kalona|kamrar|kanawha|kellerton',
  'kelley|kellogg|kensett|keokuk|keomahvillage|keosauqua|keota|keswick|keystone|kimballton',
  'kingsley|kinross|kirkman|kirkville|kiron|klemme|knierim|knoxville|lacona|ladora|lakecity',
  'lakemills|lakepark|lakeside|lakeview|lakota|lambsgrove|lamoni|lamont|lamotte|lanesboro|lansing',
  'laportecity|larchwood|larrabee|latimer|laurel|laurens|lawler|lawton|leclaire|ledyard|legrand',
  'lehigh|leighton|leland|lemars|lenox|leon|lester|letts|lewis|libertyville|lidderdale|limesprings',
  'lincoln|linden|lineville|linngrove|lisbon|liscomb|littlerock|littlesioux|livermore|lockridge',
  'logan|lohrville|lonerock|lonetree|longgrove|lorimor|lostnation|lovilia|lowden|lowmoor|luana',
  'lucas|luther|luverne|luxemburg|luzerne|lynnville|lytton|macedonia|macksburg|madrid|magnolia',
  'maharishivedic|maharishivediccity|malcom|mallard|maloy|malvern|manchester|manilla|manly',
  'manning|manson|mapleton|maquoketa|marathon|marblerock|marcus|marengo|marion|marne|marquette',
  'marshalltown|martelle|martensdale|martinsburg|marysville|masoncity|masonville|massena|matlock',
  'maurice|maxwell|maynard|maysville|mccallsburg|mccausland|mcclelland|mcgregor|mcintire|mechanicsville',
  'mediapolis|melbourne|melcherdallas|melrose|melvin|menlo|meriden|merrill|meservey|middletown',
  'miles|milford|millersburg|millerton|milo|milton|minburn|minden|mingo|missourivalley|mitchell',
  'mitchellville|modale|mondamin|monmouth|monona|monroe|montezuma|monticello|montour|montrose',
  'moorhead|moorland|moravia|morley|morningsun|morrison|moulton|mountauburn|mountayr|mountpleasant',
  'mountvernon|moville|murray|muscatine|mystic|nashua|nemaha|neola|nevada|newalbin|newell|newhall',
  'newhampton|newhartford|newliberty|newlondon|newmarket|newprovidence|newsharon|newton|newvienna',
  'newvirginia|nichols|nodaway|norasprings|northboro|northbuenavista|northenglish|northliberty',
  'northwashington|northwood|norwalk|norway|numa|oakland|oaklandacres|oakville|ocheyedan|odebolt',
  'oelwein|ogden|okoboji|olds|olin|ollie|onawa|onslow|orangecity|orchard|orient|orleans|osage',
  'osceola|oskaloosa|ossian|osterdock|otho|oto|ottosen|ottumwa|owasa|oxford|oxfordjunction',
  'oyens|pacificjunction|packwood|palmer|palo|panama|panora|panoramapark|parkersburg|parnell',
  'paton|patterson|paullina|pella|peosta|perry|persia|peterson|pierson|pilotmound|pisgah|plainfield',
  'plano|pleasanthill|pleasanton|pleasantplain|pleasantville|plover|plymouth|pocahontas|polkcity',
  'pomeroy|popejoy|portsmouth|postville|prairieburg|prairiecity|prescott|preston|primghar|princeton',
  'promisecity|protivin|pulaski|quasqueton|quimby|radcliffe|rake|ralston|randalia|randall|randolph',
  'rathbun|raymond|readlyn|reasnor|redding|redfield|redoak|reinbeck|rembrandt|remsen|renwick',
  'rhodes|riceville|richland|rickardsville|ricketts|ridgeway|rinard|ringsted|rippey|riverdale',
  'riverside|riverton|robins|rockfalls|rockford|rockrapids|rockvalley|rockwell|rockwellcity',
  'rodman|rodney|roland|rolfe|rome|rosehill|rossie|rowan|rowley|royal|rudd|runnells|russell',
  'ruthven|rutland|ryan|sabula|saccity|sageville|saintansgar|saintanthony|saintcharles|saintdonatus',
  'saintlucas|saintmarys|saintolaf|saintpaul|salem|salix|sanborn|sandyville|scarville|schaller',
  'schleswig|scranton|searsboro|sergeantbluff|seymour|shambaugh|shannoncity|sharpsburg|sheffield',
  'shelby|sheldahl|sheldon|shellrock|shellsburg|shenandoah|sherrill|shueyville|sibley|sidney',
  'sigourney|silvercity|siouxcenter|siouxcity|siouxrapids|slater|sloan|smithland|soldier|solon',
  'somers|southenglish|spencer|spillville|spiritlake|spragueville|springbrook|springhill|springville',
  'stacyville|stanhope|stanley|stanton|stanwood|statecenter|steamboatrock|stockport|stockton',
  'stormlake|storycity|stout|stratford|strawberrypoint|struble|stuart|sully|sumner|superior',
  'sutherland|swaledale|swan|sweacity|swisher|tabor|tama|templeton|tennant|terril|thayer|thompson',
  'thor|thornburg|thornton|thurman|tiffin|tingley|tipton|titonka|toledo|toronto|traer|treynor',
  'tripoli|truesdale|truro|turin|udell|underwood|union|unionville|universityheights|universitypark',
  'urbana|urbandale|ute|vail|valeria|vanhorne|vanmeter|vanwert|varina|ventura|victor|villisca',
  'vincent|vining|vinton|volga|wadena|wahpeton|walcott|walford|walker|wallingford|walllake',
  'walnut|wapello|washington|washta|waterloo|waterville|waucoma|waukee|waukon|waverly|wayland',
  'webb|webster|weldon|wellman|wellsburg|welton|wesley|westbend|westbranch|westburlington|westchester',
  'westdesmoines|westfield|westgate|westliberty|westokoboji|westphalia|westpoint|westside|westunion',
  'westwood|whatcheer|wheatland|whiting|whittemore|whitten|willey|williams|williamsburg|williamson',
  'wilton|windsorheights|winfield|winterset|winthrop|wiota|woden|woodbine|woodburn|woodward',
  'woolstock|worthington|wyoming|yale|yetter|yorktown|zearing|zwingle',
];

function compactCityKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[’']/gu, '')
    .replace(/\bst\.?\s+/gu, 'saint ')
    .replace(/\bmt\.?\s+/gu, 'mount ')
    .replace(/[-.]/gu, ' ')
    .replace(/\s+/gu, '')
    .trim();
}

export const IA_ELECTED_MAYOR_COMPACT_KEYS: ReadonlySet<string> = new Set(
  COMPACT_CITY_CHUNKS.flatMap((chunk) => chunk.split('|')),
);

export function hasIaElectedMayorContest(city: string): boolean {
  return IA_ELECTED_MAYOR_COMPACT_KEYS.has(compactCityKey(city));
}
