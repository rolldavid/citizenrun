// Common given names of the United States and the words of public pages that are no part of a name.
// Read by the loader and the pipeline through `./person-names`, and too large for the app.

export const GIVEN_NAMES: ReadonlySet<string> = new Set(
  (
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
    'yasmin yesenia yolanda yvette yvonne zachariah zachary zachery zack zane zelda zella zoe'
  ).split(' '),
);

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
