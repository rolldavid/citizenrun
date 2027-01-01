// Pure-TypeScript person name extraction, normalization, nickname-aware matching, and built-in
// common US given-name / surname lexicon (zero external files or OS dictionary dependencies).
import type { DomSegment } from './winner-key-dom.ts';

export type NameKey = readonly [first: string, last: string];

export type NameLexicon = {
  readonly givenNames: ReadonlySet<string>;
  readonly surnames: ReadonlySet<string>;
};

export type RawNameCandidate = {
  /** Index of the DOM segment holding this candidate. */
  readonly segmentIndex: number;
  /** Start offset within `segments[segmentIndex].text`. */
  readonly charStart: number;
  /** End offset (exclusive) within `segments[segmentIndex].text`. */
  readonly charEnd: number;
  /** Surface name string extracted from the DOM segment. */
  readonly name: string;
  /** Normalized `(first, last)` key. */
  readonly key: NameKey;
};

const NICKNAME_GROUPS = [
  'robert bob rob bobby robbie bert',
  'william bill will billy willie liam',
  'james jim jimmy jamie',
  'john jack johnny jon',
  'richard rick dick rich ricky',
  'charles charlie chuck chas',
  'thomas tom tommy',
  'michael mike mick mickey',
  'david dave davey',
  'daniel dan danny',
  'joseph joe joey',
  'edward ed eddie ted ned',
  'kenneth ken kenny',
  'donald don donnie',
  'ronald ron ronnie',
  'stephen steve steven',
  'timothy tim',
  'anthony tony',
  'gregory greg',
  'jeffrey jeff geoffrey',
  'matthew matt',
  'christopher chris kit',
  'nicholas nick',
  'patrick pat',
  'patricia pat patty trish tricia',
  'elizabeth liz beth betty betsy lisa eliza',
  'margaret maggie peggy meg marge',
  'katherine kathy kate katie cathy catherine kathryn kathleen kat',
  'deborah deb debbie debra',
  'susan sue susie suzanne',
  'jennifer jen jenny',
  'rebecca becky becca',
  'barbara barb',
  'cynthia cindy',
  'pamela pam',
  'sandra sandy',
  'victoria vicky vicki tori',
  'samuel sam sammy',
  'benjamin ben benny',
  'alexander alex',
  'andrew andy drew',
  'lawrence larry',
  'gerald jerry gerry jerome',
  'leonard len lenny',
  'frederick fred freddy',
  'raymond ray',
  'walter walt',
  'philip phil phillip',
  'theodore ted theo teddy',
  'eugene gene',
  'douglas doug',
  'terrence terry terrance teresa theresa',
  'nathaniel nate nathan',
  'joshua josh',
  'zachary zach zack',
  'jacqueline jackie',
  'judith judy',
  'virginia ginny',
  'dorothy dot dottie',
  'frances fran francis frank franklin',
  'albert al alan allen alfred alvin',
  'arthur art',
  'harold hal harry',
  'henry hank',
  'melissa missy mel',
  'amanda mandy',
  'angela angie',
  'jonathan jon',
  'peter pete',
  'russell russ',
  'stanley stan',
  'vincent vince vinny',
  'clifford cliff clifton',
  'clinton clint',
  'bradley brad',
  'randall randy randolph',
  'roger rog',
  'wesley wes',
  'leslie les',
  'martin marty',
  'mitchell mitch',
  'glenn glen',
  'jessica jess jessie',
  'kimberly kim',
  'valerie val',
  'carolyn carol caroline',
  'janet jan janice',
  'marjorie margie',
  'abigail abby',
  'gabriel gabe',
  'isaac ike',
  'maxwell max',
  'curtis curt kurt',
  'dennis denny',
  'cameron cam',
  'joanne jo joann joanna',
  'constance connie',
  'marilyn lynn',
] as const;

const NICKNAME_MAP: ReadonlyMap<string, ReadonlySet<string>> = (() => {
  const map = new Map<string, Set<string>>();
  for (const group of NICKNAME_GROUPS) {
    const words = group.split(' ');
    for (const word of words) {
      let set = map.get(word);
      if (set === undefined) {
        set = new Set<string>();
        map.set(word, set);
      }
      for (const peer of words) {
        set.add(peer);
      }
    }
  }
  return map;
})();

export const NAME_SUFFIXES: ReadonlySet<string> = new Set([
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
  'v',
  'phd',
  'md',
  'esq',
  'cpa',
  'dds',
  'edd',
  'mpa',
]);

const COMPARE_SUFFIXES: ReadonlySet<string> = new Set([
  'jr',
  'sr',
  'ii',
  'iii',
  'iv',
  'v',
  'md',
  'phd',
  'esq',
  'dr',
  'mr',
  'mrs',
  'ms',
  'rev',
]);

export const TITLE_WORDS: ReadonlySet<string> = new Set(
  (
    'mayor vice council councilmember councilman councilwoman councilperson councilor councillor ' +
    'councilmembers member members alderman alderwoman alderperson alderpersons trustee trustees ' +
    'commissioner commissioners supervisor supervisors selectman selectwoman selectperson ' +
    'selectboard president chair chairman chairwoman chairperson pro tem tempore protem deputy ' +
    'mr mrs ms dr hon honorable rev the by district ward at large at-large position place seat ' +
    'precinct clerk treasurer town township village city borough county board of and first second ' +
    'third fourth fifth sixth seventh 1st 2nd 3rd 4th 5th term expires name title contact email ' +
    'phone sheriff judge manager director attorney administrator assessor constable moderator ' +
    'park watch elected appointed acting interim'
  ).split(' '),
);

const INNER_TITLE_SPLIT_EXEMPT: ReadonlySet<string> = new Set([
  'park',
  'place',
  'chair',
  'ward',
  'hon',
  'large',
  'the',
  'by',
  'clerk',
  'judge',
  'first',
]);

export const NON_PERSON_WORDS: ReadonlySet<string> = new Set(
  (
    'street st avenue ave road rd drive dr lane ln court ct hall park school church center centre ' +
    'department office building box suite city town township village borough county state united ' +
    'states public works police fire water sewer planning zoning finance human resources community ' +
    'development services service meeting meetings agenda agendas minutes calendar news events ' +
    'event home about contact us notice notices government governing body council board commission ' +
    'committee commissions committees boards ordinance ordinances code forms permits permit ' +
    'residents resident business businesses visitors employment jobs bids online payment payments ' +
    'pay bill bills report reports request search quick links site map privacy policy accessibility ' +
    'copyright rights reserved powered website design read more click here view all learn january ' +
    'february march april may june july august september october november december monday tuesday ' +
    'wednesday thursday friday saturday sunday north south east west new san santa el los las fort ' +
    'lake mount valley river creek hill hills beach springs library museum cemetery historical ' +
    'society chamber commerce district map maps history welcome elections election voter ' +
    'registration tax taxes budget audit master plan emergency management alert alerts facebook ' +
    'twitter youtube instagram skip main content menu close open toggle navigation back top next ' +
    'previous share print'
  ).split(' '),
);

export const PERSON_REJECT_WORDS: ReadonlySet<string> = new Set(
  (
    'committee subcommittee commission council hospital authority association assoc officer ' +
    'assistant control priorities priority branch school schools college university superintendent ' +
    'district county township city town village street avenue road lane highway hwy park center ' +
    'centre library church chapel museum department office service services transportation ' +
    'legislative executive animal public related pages page message messages meeting agenda ' +
    'resolution ordinance degree award energy health medical program programs project development ' +
    'management information resources planning zoning board member members statutes supporting ' +
    'documents club foundation chamber society group team map maps schedule calendar find your ' +
    'read more view click here from left right front back row pictured'
  ).split(' '),
);

const SURNAME_PLACE_ALLOW: ReadonlySet<string> = new Set([
  'page',
  'park',
  'parks',
  'branch',
  'lane',
  'church',
  'street',
  'library',
  'chapel',
  'school',
]);

const SURNAME_BAD_ALLOW: ReadonlySet<string> = new Set([
  'park',
  'hill',
  'hall',
  'lake',
  'rivers',
  'church',
  'street',
  'school',
  'may',
  'lane',
  'fields',
  'west',
  'north',
  'east',
  'south',
  'day',
  'young',
]);

const COMPOUND_SURNAME_PARTICLES: ReadonlySet<string> = new Set([
  'san',
  'santa',
  'st',
  'los',
  'las',
  'el',
]);

export const AMBIGUOUS_GIVEN_NAMES: ReadonlySet<string> = new Set([
  'bill',
  'april',
  'june',
  'may',
  'august',
  'art',
  'grant',
  'glen',
  'dale',
  'mark',
  'miles',
  'hope',
  'faith',
  'christian',
  'forest',
  'van',
  'frank',
  'pat',
  'sunny',
  'ray',
  'guy',
  'rich',
  'drew',
  'page',
  'mason',
  'hunter',
  'chase',
  'reed',
  'heath',
  'parks',
]);

// Compact public statistical sets of common US given names and surnames so scoring and strict
// person checks work out of the box without reading `/usr/share/dict` or external Census files.
const COMMON_GIVEN_NAMES =
  'aaron abby abigail adam adrian adriana aileen aisha alan albert alejandra alejandro alex ' +
  'alexa alexander alexandra alexis alfred alfredo ali alice alicia alison allan allen allison ' +
  'alma alonso alphonso alton alvaro alvin alyssa amanda amber amelia amos amy ana andre andrea ' +
  'andres andrew angel angela angelica angelina angelo angie anita ann anna anne annette annie ' +
  'anthony antoinette antonia antonio april arlene armando arnold art arthur arturo ashley ' +
  'audrey august avery barbara barry bart beatrice becky belinda ben benito benjamin bennie ' +
  'benny bernadette bernard bernice bert bertha bessie beth bethany betsy betty beverly blanca ' +
  'bill billie billy blaine blair blake bob bobbi bobbie bobby bonnie boyd brad bradford bradley ' +
  'brady brandi brandon brandy brenda brendan brent bret brett brian brianna bridget brittany ' +
  'brooke brooks bruce bryan bryant bryce buddy burton byron caleb calvin cameron camille ' +
  'candace candice cara carl carla carlos carlton carmen carol carole carolina caroline carolyn ' +
  'carrie carroll carson carter cary casey cassandra cathy catherine cecelia cecil cecilia ' +
  'cedric celeste celia cesar chad charlene charles charlie charlotte chase cheryl chester ' +
  'chris christian christina christine christopher christy chuck cindy claire clara clarence ' +
  'clark claude claudia clay clayton clement cliff clifford clifton clint clinton clyde cody ' +
  'cole coleman colin colleen collin connie conrad constance cooper cora corey corinne cornelius ' +
  'cory courtney craig cristina crystal curt curtis cynthia cyril daisy dale dallas dalton damian ' +
  'damien damon dan dana daniel danielle danny dante daphne darcy darell daren darin darius ' +
  'darlene darnell darrel darrell darren darrin darryl daryl dave david dawn dean deanna debbie ' +
  'deborah debra dee delbert delia della delores demetrius dena denise dennis denny derek ' +
  'derrick desmond devin devon dewayne dewey diana diane dianna dianne dick diego dina dion ' +
  'dixie dolores dominic dominick dominique don dona donald donna donnie donny dora doreen ' +
  'doris dorothy doug douglas doyle drew duane dudley duncan dustin dwayne dwight dylan earl ' +
  'earlene earnest ed eddie edgar edith edmond edmund edna eduardo edward edwin eileen elaine ' +
  'elbert eleanor elena eli elias elijah elisa elisabeth elise eliza elizabeth ella ellen ' +
  'elliot elliott ellis elma elmer eloise elsa elsie elton elva elvin elvira elvis elwood ' +
  'emanuel emil emilia emilio emily emma emmett enrique eric erica erick erik erika erin erma ' +
  'ernest ernestine ernesto errol ervin erwin esmeralda esperanza esteban estella estelle esther ' +
  'ethel eugene eugenia eula eunice eva evan evangelina eve evelyn everett ezra fabian faith ' +
  'fannie fanny faye felicia felipe felix fern fernando fidel flora florence floyd forrest ' +
  'frances francis francisca francisco frank frankie franklin fred freda freddie freddy ' +
  'frederick fredrick frieda gabriel gabriela gabrielle gail gale galen garrett garry gary ' +
  'gavin gay gayle gene geneva genevieve geoffrey george georgette georgia gerald geraldine ' +
  'gerard gerardo gerri gerry gertrude gil gilbert gilda gina ginger gladys glen glenda glenn ' +
  'gloria goldie gordon grace gracie grady graham grant greg gregg gregory greta gretchen ' +
  'grover guadalupe guillermo gus gustavo guy gwen gwendolyn hal haley hallie hank hannah ' +
  'hans harlan harley harold harriet harrison harry harvey hattie hazel heath heather hector ' +
  'heidi helen helena henrietta henry herbert heriberto herman herminia herschel hester hilary ' +
  'hilda hillary hiram holly homer hope horace houston howard hubert hugh hugo humberto hunter ' +
  'ian ida ignacio ike ilene imogene ina inez ingrid ira irene iris irma irvin irving irwin ' +
  'isaac isabel isabella isabelle isaiah isidro ismael israel issac ivan ivette ivy jack jackie ' +
  'jackson jacob jacqueline jacquelyn jacques jaime jake jamaal jamal jameel james jami jamie ' +
  'jan jana jane janelle janet janette janice janie janine janna jared jarod jarrett jarrod ' +
  'jarvis jason jasper javier jay jayne jean jeanette jeanie jeanine jeanne jeannette jeannie ' +
  'jed jeff jeffery jeffrey jenifer jenna jennie jennifer jenny jerald jeremiah jeremy jeri ' +
  'jermaine jerome jerri jerry jess jesse jessica jessie jesus jill jillian jim jimmie jimmy ' +
  'jo joan joann joanna joanne joaquin jocelyn jodi jodie jody joe joel joey john johnathan ' +
  'johnathon johnnie johnny johnson jolene jon jonah jonas jonathan jonathon joni jordan jorge ' +
  'jose josef josefa josefina joseph josephine josh joshua josiah josie joy joyce juan juana ' +
  'juanita judith judy julia julian juliana julianne julie juliet juliette julio julius june ' +
  'junior justin justine kaitlin kaitlyn kara karen kari karin karina karl karla karyn kate ' +
  'katelyn katherine kathie kathleen kathryn kathy katie katina katrina kay kaye kayla keisha ' +
  'keith kelley kelli kellie kelly kelsey kelvin ken kendall kendra kendrick kenneth kenny kent ' +
  'kenton kermit kerri kerry kevin kim kimberlee kimberley kimberly kip kira kirby kirk kirsten ' +
  'kit kitty kory kris krista kristen kristi kristie kristin kristina kristine kristopher ' +
  'kristy krystal kurt kurtis kyle lacey ladonna lafayette lamar lana lance landon lane lara ' +
  'larry lars latasha latisha latonya latoya laura laurel lauren laurence lauri laurie laverne ' +
  'lawanda lawrence lawson layton lea leah leandro leann leanna leanne lee leigh leila lela ' +
  'leland lelia lena lenny lenora lenore leo leola leon leona leonard leonardo leonel leonor ' +
  'leopoldo leroy les lesa lesley leslie lessie lester leta letha leticia levi lewis liam ' +
  'lidia lila lilia lillian lillie lilly lily lina lincoln linda lindsay lindsey linnea linwood ' +
  'lionel lisa liza lizzie lloyd logan lois lola lolita lon lonnie lonny lora loraine loren ' +
  'lorena lorene lorenzo loretta lori lorie lorna lorraine lorrie lottie lou louella louie ' +
  'louis louisa louise lourdes lowell loyd luann lucas lucia lucile lucille lucinda lucy luella ' +
  'luis luke lula lupe luther luz lydia lyle lynda lynette lynn lynne lynwood mabel mable mac ' +
  'mackenzie macy madeline madelyn madge madonna mae magdalena maggie mai maia malcolm malinda ' +
  'mallory mamie mandy manuel manuela mara marc marcel marcela marcelino marcella marcelo ' +
  'marci marcia marcie marco marcos marcus marcy margaret margarita margarito marge margery ' +
  'margie margo margret marguerite mari maria marian mariana marianne maribel maricela marie ' +
  'marietta marilyn marina mario marion marisa marisol marissa maritza marjorie mark marla ' +
  'marlene marlin marlon marquetta marquis marsha marshall marta martha martin martina marty ' +
  'marva marvin mary maryann maryanne maryellen marylou mason mathew matilda matt matthew ' +
  'mattie maude maura maureen maurice mauricio mavis max maxine maxwell may maya maynard mayra ' +
  'megan meghan mel melanie melba melinda melisa melissa mellisa melody melva melvin melvina ' +
  'mercedes meredith merle merlin merrill mervin mickey miguel mike mikhail milagros mildred ' +
  'miles millard millicent millie milo milton mimi mindy minerva minnie miranda miriam misty ' +
  'mitch mitchel mitchell mittie moises mollie molly mona monica monique monroe monte monty ' +
  'morgan morris morton moses muriel murray myles myra myrna myron myrtle nadia nadine nancy ' +
  'nanette nannie naomi natalia natalie natasha nate nathan nathaniel neal ned neil nelda nell ' +
  'nellie nelson nettie neva newton nicholas nichole nick nickolas nicole nikki nina nita noah ' +
  'noel noelle noemi nolan nora noreen norma norman norris odell odessa ofelia ola oleg olga ' +
  'olive oliver olivia ollie omar opal ophelia ora oralia orlando orville oscar osvaldo otis ' +
  'otto owen pablo page paige pam pamela pansy parker pat patrice patricia patrick patsy patti ' +
  'pattie patty paul paula paulette pauline pearl pearlie pedro peggy penelope penny percy ' +
  'perry pete peter petra phil philip phillip phillis phoebe phyllis pierre polly porter preston ' +
  'prince priscilla quentin quincy quinn quintin rachel rachelle rae rafael ralph ramiro ramon ' +
  'ramona randal randall randi randolph randy raphael raquel rashad raul ray raymond raymundo ' +
  'reagan reba rebecca rebekah reed reggie regina reginald reid rena renae rene renee reuben rex ' +
  'rey reyes reyna reynaldo rhoda rhonda ricardo rich richard richelle rick rickey rickie ricky ' +
  'rigoberto riley rita rob robbie robby robert roberta roberto robin robyn rocco rochelle rock ' +
  'rocky rod roderick rodger rodney rodolfo rodrigo rogelio roger rolando rolf rolland roman ' +
  'romeo ron rona ronald ronda ronnie ronny roosevelt rory rosa rosalia rosalie rosalind ' +
  'rosalinda rosalyn rosanna rosanne rosario roscoe rose roseann rosella rosemarie rosemary ' +
  'rosetta rosie roslyn ross roxana roxane roxann roxanna roxanne roy royal royce ruben ruby ' +
  'rudolph rudy rufus rupert russ russel russell rusty ruth ruthie ryan sabrina sadie sally ' +
  'salvador salvatore sam samantha sammie sammy samuel sandi sandra sandy sanford sang santiago ' +
  'santos sara sarah sasha saul savannah scot scott scottie scotty sean sebastian selena selina ' +
  'selma serena sergio seth shana shane shanna shannon shari sharlene sharon sharron shaun ' +
  'shauna shawn shawna shayna sheena sheila shelby sheldon shelia shelley shelli shellie shelly ' +
  'shelton sheree sheri sherie sherri sherrie sherrill sherry sheryl shirley sid sidney sierra ' +
  'silas silvia simon simone skyler socorro sofia sol solomon sondra sonia sonja sonny sonya ' +
  'sophia sophie spencer stacey staci stacie stacy stan stanley stefan stefanie stella stephan ' +
  'stephanie stephen sterling steve steven stevie stewart stuart sue suellen summer sunny susan ' +
  'susana susanna susanne susie suzanne suzette suzy sybil sydney sylvester sylvia tabatha ' +
  'tabitha tad tamara tameka tamera tami tamika tammie tammy tania tanisha tanya tara tasha ' +
  'tate taylor ted teddy terence teresa teri terra terrance terrell terrence terri terrie terry ' +
  'tess tessa thaddeus thane thelma theo theodore theresa therese theron thomas tiffany tim ' +
  'timmy timothy tina tisha tobi tobias toby tod todd tom tomas tomika tommie tommy toni tonia ' +
  'tony tonya tori tory tracey traci tracie tracy travis trent trenton trevor trey tricia trina ' +
  'trisha tristan troy trudi trudy truman tucker ty tyler tyree tyron tyrone tyson ulysses ' +
  'ursula val valarie valdez valencia valerie van vance vanessa vaughn velma vera verna vernon ' +
  'veronica vicente vicki vickie vicky victor victoria vikki vilma vince vincent viola violet ' +
  'virgie virgil virginia vito viva vivian von wade waldo walker wallace wally walter wanda ' +
  'ward warren wayne weldon wendell wendi wendy wes wesley weston whitney wilber wilbert wilbur ' +
  'wilburn wiley wilford wilfred wilfredo wilhelmina will willa willard william willie willis ' +
  'wilma wilmer wilson wilton winfred winifred winnie winston wm woodrow wyatt xavier yadira ' +
  'yasmin yesenia yolanda yvette yvonne zachariah zachary zachery zack zane zelda zella zoe';

const COMMON_SURNAMES =
  'abbott acevedo acosta adams adkins aguilar aguirre albert alexander alford allen allison ' +
  'alston alvarado alvarez anderson andrews anthony armstrong arnold ashley atkins atkinson ' +
  'austin avery avila ayala ayers bailey baird baker baldwin ball ballard banks barber barker ' +
  'barlow barnes barnett barr barrera barrett barron barry bartlett barton bass bates battle ' +
  'bauer baxter beach bean beard beasley beck becker bell bender benjamin bennett benson bentley ' +
  'benton berg berger bernard berry best bird bishop black blackburn blackwell blair blake ' +
  'blanchard blankenship blevins bolton bond bonner booker boone booth bowen bowers bowman boyd ' +
  'boyer boyle bradford bradley bradshaw brady branch bray brennan brewer bridges briggs bright ' +
  'britt brock brooks brown browning bruce bryan bryant buchanan buck buckley buckner bullock ' +
  'burch burgess burke burks burnett burns burris burt burton bush butler byers byrd cabrera ' +
  'cain calderon caldwell calhoun callahan camacho cameron campbell campos cannon cantrell cantu ' +
  'cardenas carey carlson carney carpenter carr carrillo carroll carson carter carver case casey ' +
  'cash castaneda castillo castro cervantes chambers chan chandler chaney chang chapman charles ' +
  'chase chavez chen cherry christensen christian church clark clarke clay clayton clements ' +
  'clemons cleveland cline cobb cochran coffey cohen cole coleman collier collins colon combs ' +
  'compton conley conner conrad conway cook cooke cooley cooper copeland cortez cote cotton cox ' +
  'craft craig crane crawford crosby cross cruz cummings cunningham curry curtis dale dalton ' +
  'daniel daniels daugherty davenport david davidson davis dawson day dean decker delacruz ' +
  'deleon delgado dennis diaz dickerson dickson dillard dillon dixon dodson dominguez donaldson ' +
  'donovan dorsey dotson douglas downs doyle drake dudley duffy duke duncan dunlap dunn duran ' +
  'durham dyer eaton edwards elliott ellis ellison emerson england english erickson espinoza ' +
  'estes estrada evans everett ewing farley farmer farrell faulkner ferguson fernandez ferrell ' +
  'fields figueroa finch finley fischer fisher fitzgerald fitzpatrick fleming fletcher flores ' +
  'flowers floyd flynn foley forbes ford foreman foster fowler fox francis franco frank franklin ' +
  'franks frazier frederick freeman french frost fry frye fuentes fuller fulton gaines gallagher ' +
  'gallegos galloway gamble garcia gardner garner garrett garrison garza gates gay gentry george ' +
  'gibbs gibson gilbert giles gill gillespie gilliam gilmore glass glenn glover goff golden ' +
  'gomez gonzales gonzalez good goodman goodwin gordon gould graham grant graves gray green ' +
  'greene greer gregory griffin griffith grimes gross guerra guerrero guthrie gutierrez guy ' +
  'guzman hahn hale haley hall hamilton hammond hampton hancock haney hansen hanson hardin ' +
  'harding hardy harmon harper harrell harrington harris harrison hart hartman harvey hatfield ' +
  'hawkins hayden hayes haynes hays head heath hebert henderson hendricks hendrix henry hensley ' +
  'henson herman hernandez herrera herring hess hester hewitt hickman hicks higgins hill hines ' +
  'hinton hobbs hodge hodges hoffman hogan holcomb holden holder holland holloway holman holmes ' +
  'holt hood hooper hoover hopkins hopper horn horne horton house houston howard howe howell ' +
  'hubbard huber hudson huff huffman hughes hull humphrey hunt hunter hurley hurst hutchinson ' +
  'hyde ingram irwin jackson jacobs jacobson james jarvis jefferson jenkins jennings jensen ' +
  'jimenez johns johnson johnston jones jordan joseph joyce joyner juarez justice kane kaufman ' +
  'keith keller kelley kelly kemp kennedy kent kerr key kidd kim king kinney kirby kirk ' +
  'kirkland klein kline knapp knight knowles knox koch kramer lamb lambert lancaster landry lane ' +
  'lang langley lara larsen larson lawrence lawson leach leblanc lee leon leonard lester levine ' +
  'levy lewis lindsay lindsey little livingston lloyd logan long lopez lott love lowe lowery ' +
  'lucas luna lynch lynn lyons macdonald macias mack madden maddox maldonado malone mann ' +
  'manning marks marquez marsh marshall martin martinez mason massey mathews mathis matthews ' +
  'maxwell may mayer maynard mayo mays mcbride mccall mccarthy mccarty mcclain mcclure mcconnell ' +
  'mccormick mccoy mccray mccullough mcdaniel mcdonald mcdowell mcfadden mcfarland mcgee ' +
  'mcgowan mcguire mcintosh mcintyre mckay mckee mckenzie mckinney mcknight mclaughlin mclean ' +
  'mcleod mcmahon mcmillan mcneil mcpherson meadows medina mejia melendez melton mendez mendoza ' +
  'mercado mercer merrill merritt meyer meyers michael middleton miles miller mills miranda ' +
  'mitchell molina monroe montgomery montoya moody moon moore morales moran moreno morgan morin ' +
  'morris morrison morrow morse morton moses mosley moss mueller mullen mullins munoz murphy ' +
  'murray myers nash navarro neal nelson newman newton nguyen nichols nicholson nielsen nieves ' +
  'nixon noble noel nolan norman norris norton nunez obrien ochoa oconnor odom odonnell oliver ' +
  'olsen olson oneal oneil oneill orr ortega ortiz osborn osborne owen owens pace pacheco ' +
  'padilla page palmer park parker parks parrish parsons pate patel patrick patterson patton ' +
  'paul payne pearson peck pena pennington perez perkins perry peters petersen peterson petty ' +
  'phelps phillips pickett pierce pittman pitts pollard poole pope porter potter potts powell ' +
  'powers pratt preston price prince pruitt puckett pugh quinn ramirez ramos ramsey randall ' +
  'randolph rasmussen ratliff ray raymond reed reese reeves reid reilly reyes reynolds rhodes ' +
  'rice rich richard richards richardson richmond riddle riggs riley rios rivas rivera rivers ' +
  'roach robbins roberson roberts robertson robinson robles rocha rodgers rodriguez rodriquez ' +
  'rogers rojas rollins roman romero rosa rosales rosario rose ross roth rowe rowland roy ruiz ' +
  'rush russell russo rutledge ryan salas salazar salinas sampson sanchez sanders sandoval ' +
  'sanford santana santiago santos sargent saunders savage sawyer schmidt schneider schroeder ' +
  'schultz schwartz scott sears sellers serrano sexton shaffer shannon sharp sharpe shaw ' +
  'shelton shepard shepherd sheppard sherman shields short silva simmons simon simpson sims ' +
  'singleton skinner slater sloan small smith snider snow snyder solis solomon sosa soto sparks ' +
  'spears spence spencer stafford stanley stanton stark steele stein stephens stephenson stevens ' +
  'stevenson stewart stokes stone stout strickland strong stuart suarez sullivan summers sutton ' +
  'swanson sweeney sweet sykes talley tanner tate taylor terrell terry thomas thompson thornton ' +
  'tillman todd torres townsend tran travis trevino trujillo tucker turner tyler tyson underwood ' +
  'valdez valencia valentine valenzuela vance vang vargas vasquez vaughan vaughn vazquez vega ' +
  'velasquez velazquez velez villarreal vincent vinson wade wagner walker wall wallace waller ' +
  'walls walsh walter walters walton ward ware warner warren washington waters watkins watson ' +
  'watts weaver webb weber webster weeks weiss welch wells west wheeler whitaker white ' +
  'whitehead whitfield whitley whitney wiggins wilcox wilder wiley wilkerson wilkins wilkinson ' +
  'william williams williamson willis wilson winters wise witt wolf wolfe wong wood woodard ' +
  'woods woodward wooten workman wright wyatt wynn yang yates york young zamora zimmerman';

export const DEFAULT_NAME_LEXICON: NameLexicon = Object.freeze({
  givenNames: new Set(COMMON_GIVEN_NAMES.split(' ')),
  surnames: new Set(COMMON_SURNAMES.split(' ')),
});

const TOKEN_PART =
  "(?:(?:Mc|Mac|De|Del|La|Le|Van|Von|Di|Du|St|Fitz|O['’]|D['’])[A-Z][a-zà-ÿ]+(?:-[A-Z][a-z]+)?|[A-Z][a-zà-ÿ]+(?:['’\\-](?:Mc|Mac|De|La|Le|Van|O['’])?[A-Z]?[a-zà-ÿ]+)*|[A-Z]{2,}(?:['’\\-][A-Z]+)*|[A-Z]\\.?(?:[A-Z]\\.)?|(?:de|la|van|der|von|del|los|di|da|dos)\\b)";
const NICK_PART = '(?:\\s+["“”\'‘(][A-Z][A-Za-z\\.]+["“”\'’)])?';
const NAME_SEQ_RE = new RegExp(
  `(?<![A-Za-z])${TOKEN_PART}${NICK_PART}(?:\\s+${TOKEN_PART}${NICK_PART}){1,4}(?:,?\\s+(?:Jr|Sr|II|III|IV)\\b\\.?)?`,
  'g',
);
const COMMA_FULL_NAME_RE = /^([A-Z][A-Za-z'’-]+),\s+([A-Z][A-Za-z'’\-.]+(?:\s+[A-Z]\.?)?)$/;
const QUOTED_NICK_RE = /["“(]([^"”)]+)["”)]/g;
const STRIP_QUOTED_NICK_RE = /["“(][^"”)]*["”)]/g;
const STRIP_KEY_NICK_RE = /["“”'‘(][A-Za-z. ]+["“”'’)]/g;
const COMMA_FLIP_RE = /^[A-Z][\w'’-]+,\s+[A-Z]/;
const COMMA_SUFFIX_RE = /,\s*(?:Jr|Sr|II|III|IV)\b/i;

/** Strips diacritics and non-letters, returning a lowercase alphabetic token. */
export function normalizeNameToken(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z]/g, '');
}

/** Strips diacritics, apostrophes, and punctuation, returning space-separated lowercase words. */
export function normalizeNameWords(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z]+/g, ' ')
    .trim();
}

/** Splits a full name into normalized core tokens and any quoted/parenthesized nicknames. */
export function parsePersonNameParts(fullName: string): {
  readonly tokens: readonly string[];
  readonly nicknames: readonly string[];
} {
  const nicknames: string[] = [];
  for (const match of fullName.matchAll(QUOTED_NICK_RE)) {
    const inner = match[1];
    if (inner !== undefined) {
      for (const word of normalizeNameWords(inner).split(' ')) {
        if (word.length > 0) nicknames.push(word);
      }
    }
  }
  let base = fullName.replace(STRIP_QUOTED_NICK_RE, ' ');
  const commaIdx = base.indexOf(',');
  if (commaIdx !== -1) {
    const left = base.slice(0, commaIdx);
    const right = base.slice(commaIdx + 1);
    const rightNorm = normalizeNameWords(right);
    const firstRightWord = rightNorm.split(' ')[0] ?? '';
    if (rightNorm.length > 0 && !COMPARE_SUFFIXES.has(firstRightWord)) {
      base = `${right} ${left}`;
    }
  }
  const tokens = normalizeNameWords(base)
    .split(' ')
    .filter((word) => word.length > 0 && !COMPARE_SUFFIXES.has(word));
  return {
    tokens: tokens.length > 0 ? tokens : nicknames,
    nicknames,
  };
}

/**
 * Compares two person names with nickname equivalence, initials, prefix matching, comma-flipped
 * surnames, and compound surnames.
 */
export function samePersonName(a: string, b: string): boolean {
  const pa = parsePersonNameParts(a);
  const pb = parsePersonNameParts(b);
  if (pa.tokens.length === 0 || pb.tokens.length === 0) return false;

  const la = pa.tokens.at(-1) ?? '';
  const lb = pb.tokens.at(-1) ?? '';
  const aRest = pa.tokens.slice(1);
  const bRest = pb.tokens.slice(1);
  if (
    la !== lb &&
    !bRest.includes(la) &&
    !aRest.includes(lb) &&
    aRest.join('') !== bRest.join('')
  ) {
    return false;
  }

  const firstsA = new Set<string>([...pa.tokens.slice(0, -1), ...pa.nicknames]);
  const firstsB = new Set<string>([...pb.tokens.slice(0, -1), ...pb.nicknames]);
  if (firstsA.size === 0 || firstsB.size === 0) return true;

  for (const x of firstsA) {
    const nickPeers = NICKNAME_MAP.get(x);
    for (const y of firstsB) {
      if (
        x === y ||
        (nickPeers !== undefined && nickPeers.has(y)) ||
        (x.length === 1 && y.startsWith(x)) ||
        (y.length === 1 && x.startsWith(y)) ||
        (Math.min(x.length, y.length) >= 3 && (x.startsWith(y) || y.startsWith(x)))
      ) {
        return true;
      }
    }
  }
  return false;
}

/** Returns the normalized surname of a person name, or empty string. */
export function personLastName(fullName: string): string {
  const { tokens } = parsePersonNameParts(fullName);
  return tokens.at(-1) ?? '';
}

/** Builds the canonical `(first, last)` lookup key for a candidate name, or null if < 2 tokens. */
export function extractNameKey(name: string): NameKey | null {
  let cleaned = /["“(]/.test(name) ? name.replace(STRIP_KEY_NICK_RE, ' ') : name;
  if (COMMA_FLIP_RE.test(cleaned) && !COMMA_SUFFIX_RE.test(cleaned)) {
    const commaIdx = cleaned.indexOf(',');
    cleaned = `${cleaned.slice(commaIdx + 1)} ${cleaned.slice(0, commaIdx)}`;
  }
  const tokens = cleaned
    .split(/[\s,]+/)
    .map((part) => normalizeNameToken(part))
    .filter((token) => token.length > 0 && !NAME_SUFFIXES.has(token));
  if (tokens.length < 2) return null;
  const first = tokens[0];
  const last = tokens.at(-1);
  if (first === undefined || last === undefined) return null;
  return [first, last];
}

/** Compact deduplication key `(firstInitial, surname)` used across winner-key & second-check. */
export function shortPersonKey(key: NameKey): string {
  return `${key[0].slice(0, 1)}:${key[1]}`;
}

/** Matches a candidate key against a list of ground-truth keys by surname and first initial. */
export function matchNameKey(key: NameKey, truth: readonly NameKey[]): number | null {
  for (let idx = 0; idx < truth.length; idx += 1) {
    const target = truth[idx];
    if (target === undefined) continue;
    const [tf, tl] = target;
    const sameSurname =
      tl === key[1] ||
      (tl.length > 4 &&
        Math.min(tl.length, key[1].length) > 4 &&
        (tl.includes(key[1]) || key[1].includes(tl)));
    if (sameSurname && tf.slice(0, 1) === key[0].slice(0, 1)) {
      return idx;
    }
  }
  return null;
}

/** Checks whether a candidate string looks like a real person's name rather than a heading/place. */
export function looksLikePersonName(
  name: string,
  options?: { readonly strict?: boolean; readonly lexicon?: NameLexicon },
): boolean {
  const strict = options?.strict ?? false;
  const lexicon = options?.lexicon ?? DEFAULT_NAME_LEXICON;
  const tokens = name
    .split(/\s+/)
    .map((part) => normalizeNameToken(part))
    .filter((token) => token.length > 0);
  if (tokens.length < 2) return false;

  const first = tokens[0] ?? '';
  const second = tokens[1] ?? '';
  const last = tokens.at(-1) ?? '';
  const prevLast = tokens.length > 2 ? (tokens.at(-2) ?? '') : '';

  const hasRejectWord = tokens.some((token) => PERSON_REJECT_WORDS.has(token));
  const allowedPlaceSurname =
    SURNAME_PLACE_ALLOW.has(last) &&
    lexicon.givenNames.has(first) &&
    tokens.length <= 3 &&
    !tokens.slice(0, -1).some((token) => PERSON_REJECT_WORDS.has(token));
  if (hasRejectWord && !allowedPlaceSurname) return false;

  let badCount = 0;
  for (const token of tokens) {
    if (NON_PERSON_WORDS.has(token)) badCount += 1;
  }
  if (badCount >= 2) return false;

  const hasGiven =
    lexicon.givenNames.has(first) ||
    first.length <= 2 ||
    (tokens.length > 2 && lexicon.givenNames.has(second));
  const hasSurname =
    lexicon.surnames.has(last) || (tokens.length > 2 && lexicon.surnames.has(prevLast));

  if (strict) {
    return hasGiven && hasSurname;
  }
  return hasGiven || hasSurname || badCount === 0;
}

/** Extracts candidate person-name spans from parsed DOM segments. */
export function extractNameCandidates(
  segments: readonly DomSegment[],
): readonly RawNameCandidate[] {
  const out: RawNameCandidate[] = [];

  for (let segIdx = 0; segIdx < segments.length; segIdx += 1) {
    const segment = segments[segIdx];
    if (segment === undefined) continue;
    const text = segment.text;
    if (text.length > 1500) continue;

    const spans: { readonly start: number; readonly end: number; readonly name: string }[] = [];
    const commaMatch = COMMA_FULL_NAME_RE.exec(text);
    if (commaMatch !== null) {
      const surname = commaMatch[1] ?? '';
      const given = commaMatch[2] ?? '';
      spans.push({ start: 0, end: text.length, name: `${given} ${surname}` });
    } else {
      for (const match of text.matchAll(NAME_SEQ_RE)) {
        const matchedText = match[0];
        let words = matchedText.split(/\s+/);
        let start = match.index;

        while (words.length > 0) {
          const head = words[0] ?? '';
          const headClean = head.toLowerCase().replace(/[^a-z\-0-9]/g, '');
          if (!TITLE_WORDS.has(headClean)) break;
          start += head.length + 1;
          words = words.slice(1);
        }
        while (words.length > 0) {
          const tail = words.at(-1) ?? '';
          const tailClean = tail.toLowerCase().replace(/[^a-z\-0-9]/g, '');
          if (!TITLE_WORDS.has(tailClean)) break;
          words = words.slice(0, -1);
        }

        // Split runs where an embedded title word sits between a name and trailing office words.
        const splitAt = words.findIndex((word) => {
          const clean = word.toLowerCase().replace(/[^a-z-]/g, '');
          return TITLE_WORDS.has(clean) && !INNER_TITLE_SPLIT_EXEMPT.has(clean);
        });
        if (splitAt !== -1) {
          words = words.slice(0, splitAt);
        }
        if (words.length < 2) continue;

        const low = words.map((word) => word.toLowerCase().replace(/[^a-z]/g, ''));
        const firstLow = low[0] ?? '';
        const lastLow = low.at(-1) ?? '';
        const joined = words.join(' ');

        if (
          AMBIGUOUS_GIVEN_NAMES.has(firstLow) &&
          words.length <= 4 &&
          !low.slice(1).some((token) => NON_PERSON_WORDS.has(token))
        ) {
          spans.push({ start, end: start + joined.length, name: joined });
          continue;
        }

        let badCount = 0;
        for (const token of low) {
          if (NON_PERSON_WORDS.has(token)) badCount += 1;
        }

        if (
          low.slice(1, -1).some((token) => COMPOUND_SURNAME_PARTICLES.has(token)) &&
          badCount === 1 &&
          words.length <= 5
        ) {
          spans.push({ start, end: start + joined.length, name: joined });
          continue;
        }

        if (
          badCount >= 1 &&
          !(low.length >= 2 && SURNAME_BAD_ALLOW.has(lastLow) && badCount === 1)
        ) {
          continue;
        }

        if (lastLow.length < 2 || firstLow.length < 1) continue;
        spans.push({ start, end: start + joined.length, name: joined });
      }
    }

    for (const span of spans.slice(0, 25)) {
      const key = extractNameKey(span.name);
      if (key !== null) {
        out.push({
          segmentIndex: segIdx,
          charStart: span.start,
          charEnd: span.end,
          name: span.name,
          key,
        });
      }
    }
  }

  return out;
}
