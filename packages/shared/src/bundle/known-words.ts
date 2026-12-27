import { isPlainLatin, plainText, wordsOf } from './contact-text.ts';

// The words that name nobody (B-offices `unnamed_seats`). A text of a source is shown only when each of
// its words with a capital letter is one of them or of the names of the office and its places. The list
// is closed: a word that is not on it may be somebody's name, and the text is withheld. A word that is
// a common last name too is on it only where the texts cannot do without it.

const list = (words: string): readonly string[] => words.trim().split(/\s+/);

const DAYS =
  list(`january february march april may june july august september october november december
  jan feb mar apr jun jul aug sep sept oct nov dec monday tuesday wednesday thursday friday saturday
  sunday mon tue tues wed thu thur thurs fri sat sun`);

/** The words of offices, bodies and places. */
const OFFICES =
  list(`office offices officer officers official officials elective elected elect election
  elections appointed appointee appointees appointment appointments appoint appoints appointing acting
  interim former deputy assistant vice pro tem tempore chair chairs chairman chairwoman chairperson
  president presidents secretary secretaries treasurer treasurers clerk clerks auditor auditors assessor
  assessors collector collectors recorder recorders registrar registrars controller comptroller mayor
  mayors councilman councilwoman councilmember councilmembers councilmen councilperson councilor
  councilors councillor alderman aldermen alderwoman alderperson aldermanic selectman selectmen
  selectwoman selectboard supervisor supervisors commissioner commissioners trustee trustees director
  directors member members memberships membership governor governors senator senators representative
  representatives delegate delegates assemblyman assemblymember legislator legislators judge judges
  justice justices magistrate magistrates sheriff sheriffs constable constables coroner surveyor
  surveyors attorney attorneys prosecutor solicitor superintendent superintendents administrator manager
  moderator inspector inspectors commission commissions committee committees council councils board
  boards assembly legislature legislative legislators senate court courts courthouse department
  departments division divisions agency agencies authority authorities bureau government governments
  governmental governing body bodies staff agents
  city cities town towns township townships twp village villages borough boroughs boro county counties
  parish parishes state states statewide federal nation national district districts subdistrict precinct
  precincts ward wards zone zones area areas region regions regional municipality municipalities
  municipal metropolitan metro community communities public school schools education educational
  unified consolidated independent elementary secondary college university library libraries hospital
  hospitals health medical ambulance fire rescue protection water sewer sanitary sanitation wastewater
  irrigation drainage levee flood reclamation conservation soil utility utilities electric electrical
  power lighting cemetery mosquito abatement transit transportation airport harbor recreation recreational
  development improvement maintenance service services special districtwide countywide citywide
  cooperative association corporation company incorporated inc llc partnership party parties republican
  democratic democrat libertarian nonpartisan partisan landowner landowners property owners owner
  resident residents citizen citizens taxpayer taxpayers voter voters elector electors electorate`);

/** The words of ballots, minutes, lists and laws. */
const PAPERS =
  list(`seat seats position positions place places post posts term terms unexpired full short
  year years annual at large ballot ballots primary general runoff regular vote votes voted voting write
  writes writein writeins writing written candidate candidates candidacy nominee nominees nominated
  nomination nominations petition petitions filed filer filers files filing filings register registered
  registration qualified qualify qualifying qualification qualifications contest contests contested
  uncontested unopposed race races winner winners tie tied lot lots recount canvass canvassed canvassers
  canvassing certificate certificates certified certification result results total totals tally summary
  official unofficial results count counted counts percent number numbers name names named list lists
  listed listing roster directory schedule agenda agendas minutes meeting meetings session sessions
  hearing notice notices report reports reported record records resolution resolutions ordinance
  ordinances motion moved second seconded carried approved approval approve adopted adoption adopt
  proclamation declaration declare declared declares oath oaths sworn install installed installation
  organizational reorganization reorganizational
  vacant vacancy vacancies vacate vacated unfilled filled fill fills filling open opened opening openings
  none nobody nothing resign resigned resignation resignations retired retirement removed removal died
  death deceased expire expires expired expiring expiration remainder successor successors incumbent
  incumbents hold holds holding holdover holdovers serve serves served serving take takes taken taking
  assume assumes began begin begins beginning end ends ended ending effective date dates day days month
  months week today currently current presently present previous previously formerly prior since until
  pending unknown undetermined determined tbd tba na
  act acts article articles chapter chapters charter charters code codes constitution constitutional
  law laws lawful legal rule rules regulation regulations section sections subsection subsections
  subdivision paragraph paragraphs title titles statute statutes statutory revised compiled annotated
  amended amendment amendments provision provisions pursuant public private sec secs ch subd para
  usc cfr rcw rsa mcl ors nrs ksa ilcs mca arsc ccp orc
  part parts statement statements item items page pages table tables exhibit attachment appendix form forms document documents file
  office information contact call questions please note notes update updated revised posted published
  publication draft final budget audit finance financial fiscal tax taxes levy levies bond bonds measure
  measures proposition question referendum recall old new business unfinished consent order roll quorum
  absent excused adjourn adjourned adjournment`);

/** Ordinary words that begin a sentence, and the short words that headings and capitals write large. */
const PLAIN =
  list(`a an the this that these those there here it its they their them he she his her we our us
  you your who whom whose which what when where while why how
  and or nor but if then else as so than because although though however therefore thus also only both
  either neither each every any all some many most more less few fewer other others another same such no
  not yet still again once ever never already always
  of in on at by for from to into onto with without within under over above below between among through
  during before after about against toward upon per via except including regarding concerning following
  is are was were be been being am has have had having do does did done can could may might must shall
  should would cannot
  one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen
  seventeen eighteen nineteen twenty thirty first third fourth fifth sixth seventh eighth ninth tenth
  eleventh twelfth
  remain remains remained become becomes became continue continues continued exist exists existed make
  makes made give given gives received receive receives required require requires provided provide
  provides shown show shows stated state states according available applicable applications application
  apply applied applicants applicant interested persons person people individual individuals someone
  anyone everyone was were discuss discussed discussion consider considered consideration accept
  accepted acceptance action actions decision discussion review reviewed next last late later early
  earlier new additional alternate failure fail fails failed alternates separate remaining several various created abolished
  abolish dissolved dissolution inactive active merged merger annexed
  firm majority occupying occupied nominating deeds acclamation lack respective respectively whose upon
  unanimous proper`);

const KNOWN: ReadonlySet<string> = new Set([...DAYS, ...OFFICES, ...PAPERS, ...PLAIN]);

/** What stands before a letter that names a seat or a part of a law: "Seat B", "Section 5(a)". */
const BEFORE_LETTER: ReadonlySet<string> = new Set(
  list(`ward district subdistrict seat position place post precinct zone area division group section
  subsection subdivision paragraph article chapter title class item number no exhibit appendix form
  attachment part lot page`),
);
/** The titles a name stands after, written in small letters too: "councilman whitcomb". */
const TITLES: ReadonlySet<string> = new Set(
  list(`mr mrs ms miss mx dr rev hon sir
  chair chairman chairwoman chairperson president secretary treasurer clerk auditor assessor collector
  recorder registrar comptroller controller mayor councilman councilwoman councilmember councilperson
  councilor councillor alderman alderwoman alderperson selectman selectwoman supervisor commissioner
  trustee director member governor senator representative delegate assemblyman assemblymember legislator
  judge justice magistrate sheriff constable coroner surveyor attorney prosecutor solicitor
  superintendent administrator manager moderator inspector officer incumbent candidate nominee`),
);
/** The words between "held by" or a title and the name: "held by the late whitcomb". */
const BEFORE_NAME: ReadonlySet<string> = new Set(
  list(`the a an late former formerly then acting interim deputy vice current previous outgoing retiring
  and of`),
);
/** How many words after such a phrase may be a name: a first and a last one. */
const NAME_WORDS = 2;
const ROMAN = /^(?:i{1,3}|iv|vi{0,3}|ix|xi{0,3}|xiv|xvi{0,3}|xix|xx)$/;
/** An address of the web can hold any name in small letters. */
const WEB_ADDRESS = /@|:\/\/|\bwww\.|[a-z]{2,}\.[a-z]{2,}/i;

const OTHER_SPELLING: Readonly<Record<string, string>> = {
  saint: 'st',
  st: 'saint',
  mount: 'mt',
  mt: 'mount',
  fort: 'ft',
  ft: 'fort',
};

/** The words of the names a text may say: of the office, its government, district, county and state. */
export function namedWords(names: readonly (string | null)[]): ReadonlySet<string> {
  const words = names.flatMap((name) => (name === null ? [] : wordsOf(name)));
  return new Set(words.flatMap((word) => [word, OTHER_SPELLING[word] ?? word]));
}

/**
 * Whether no word of a text can be a person's name: each word with a capital letter is on the list
 * above or in `own`, also the first of a sentence and each of a text in capitals. After "by", "seat of"
 * and a title the next words are judged in small letters too. `every` judges all of them, for a label,
 * and so is a text without any capital letter. A text with a web address or in another script is never
 * known.
 */
export function saysNoName(
  text: string,
  own: ReadonlySet<string>,
  words: 'capitals' | 'every' = 'capitals',
): boolean {
  if (!isPlainLatin(text) || WEB_ADDRESS.test(text)) {
    return false;
  }
  const found = text.match(/[\p{L}\p{M}'’]+|\d+/gu) ?? [];
  const isEvery = words === 'every' || !/\p{Lu}/u.test(text);
  let nameWords = 0; // how many of the next words may be a name in small letters
  return found.every((written, at) => {
    const word = plainText(written)
      .replace(/^'+|'+$/g, '')
      .replace(/'s$/, '')
      .replaceAll("'", '');
    const isJudged = isEvery || nameWords > 0 || /\p{Lu}/u.test(written);
    const isAfterSeat = word === 'of' && /^seats?$/i.test(found[at - 1] ?? '');
    if (word === 'by' || isAfterSeat || TITLES.has(word)) {
      nameWords = NAME_WORDS;
    } else if (!BEFORE_NAME.has(word)) {
      nameWords = Math.max(0, nameWords - 1);
    }
    if (/^\d/.test(written) || !isJudged) {
      return true;
    }
    if (word === '') {
      return true;
    }
    if (word.length === 1 && word !== 'a' && word !== 'i') {
      const before = found[at - 1] ?? '';
      return /^\d/.test(before) || BEFORE_LETTER.has(plainText(before));
    }
    return KNOWN.has(word) || ROMAN.test(word) || own.has(word);
  });
}

/** The known words, for the parts of an address (`source-links.ts`). */
export const isKnownWord = (word: string): boolean => KNOWN.has(word);
