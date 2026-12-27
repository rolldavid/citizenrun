import type { ContactDesk } from '../constants/contact-desks.ts';
import { isPrivateWord, plainText } from './contact-text.ts';
import type { UnitWords } from './contact-text.ts';

// Which desk a label of the contact_points file names (B-contact_points, D-1125). A label counts only
// when the whole of it is one of these names, so nothing else a source writes there can pass. The
// kind and the name of the unit around it, and words such as "office" or "phone" after it, are not
// part of a name. A name is added here after a review, never while a load runs.

const NAMES: Readonly<Record<ContactDesk, string>> = {
  main_office: `main | main office | general | general number | general office | general information |
    general inquiries | office | office phone | office phone site footer | office phone site home page |
    phone | telephone | contact | contact us | contact on file | contact page | contact information |
    contact form | address | office mailbox | mailbox | email | office hours | hours | business hours |
    town hall | city hall | village hall | borough hall | township hall | county hall | municipal hall |
    city offices | town offices | town office | city office | village office |
    township office | borough office | county office | village offices | county offices | borough offices |
    township offices | municipal building | municipal center | municipal office | county building |
    courthouse | county courthouse | courthouse switchboard | switchboard | main switchboard | front desk |
    reception | receptionist | information | information desk | toll free | toll free number |
    annex | annex building | satellite office | branch office | central office | district office |
    headquarters | facebook | facebook page | x | twitter | instagram | youtube | linkedin | nextdoor |
    social media | meeting link | meetings | meetings and agendas | agendas and minutes | agendas |
    website | web site | government center | state capitol office | capitol office | link`,
  mailing_address: `mailing | mailing address | mail | postal address | post office box | po box | p o box`,
  street_address: `street address | physical address | physical location | location | office location |
    office address | visiting address`,
  payments: `payments | payment drop box | payments drop box | drop box | remittance | bill payment |
    pay a bill | payment center | online payments`,
  deliveries: `deliveries | overnight deliveries | ups and fedex deliveries | shipping address |
    delivery address | overnight mail`,
  accounts_receivable: `accounts receivable | receivables | collections`,
  accounting: `accounting | accountant | accounts payable | bookkeeping | bookkeeper`,
  administration: `administration | administrative | administrative office | administrative offices |
    administrative services | administrative assistant | office manager | admin | admin office`,
  adult_education: `adult education | continuing education | community education | alternative school |
    career center | vocational school`,
  aging_services: `aging | aging services | area agency on aging | office on aging | council on aging |
    commission on aging | senior services | elder services | elderly services`,
  agriculture_extension: `extension | extension office | cooperative extension | county extension |
    agricultural extension | 4 h | agriculture | agricultural commissioner`,
  airport: `airport | airport manager | airport operations | aviation | airport authority`,
  animal_control: `animal control | animal control officer | animal services | dog warden | animal warden`,
  animal_shelter: `animal shelter | dog pound | pet adoption`,
  appraisal: `appraisal | appraiser | chief appraiser | property appraiser | appraisal district`,
  assessor: `assessor | assessors | assessing | assessment | assessments | tax assessor |
    property assessor | tax assessment | assessor's map room | board of assessors | equalization |
    property valuation | property valuation administrator | board of review | lister | listers`,
  athletics: `athletics | athletic director | sports`,
  attendance: `attendance | attendance line | attendance office`,
  auditor: `auditor | county auditor | internal audit | audit`,
  board_office: `board office | board secretary | clerk of the board | clerk to the board | board clerk |
    board of education | school board | board of trustees | board president | president of the board |
    board of directors | governing board`,
  budget: `budget | budget office | office of management and budget`,
  building_permits: `building | building department | permits | building permits | permitting |
    permit office | construction permits | building and permits | permits and inspections |
    building and zoning | building official | burn permits |
    building and safety | building safety | permit center | permits center | permit counter | building permits office`,
  bus_garage: `bus garage | school buses | bus barn | pupil transportation | student transportation |
    school transportation | busing`,
  business_licenses: `business license | business licenses | business licensing | business tax |
    occupational license | occupational licenses`,
  cemetery: `cemetery | cemeteries | cemetery office | sexton | cemetery sexton`,
  clerk: `clerk | town clerk | city clerk | village clerk | borough secretary | township clerk |
    county clerk | municipal clerk | district clerk | city secretary | town secretary | secretary |
    deputy clerk | clerk treasurer | secretary treasurer | clerk tax collector | clerk recorder |
    clerk administrator | city recorder | town recorder | clerk and recorder | clerk and treasurer |
    clerk collector | district secretary`,
  code_enforcement: `code enforcement | code compliance | codes | codes enforcement | code office |
    nuisance complaints | zoning enforcement`,
  communications: `communications | public affairs | community relations | press office | press |
    media | media inquiries | media relations | marketing`,
  community_center: `community center | civic center | recreation center | community hall | events center`,
  community_development: `community development | community services | neighborhood services |
    community planning and development | development services | redevelopment | community affairs`,
  conservation: `conservation | conservation commission | conservation district | natural resources |
    forestry | forest preserve | sustainability | environmental services | environment`,
  controller: `controller | comptroller | fiscal officer | chief fiscal officer`,
  coroner: `coroner | medical examiner | coroner medical examiner`,
  council_office: `council | council office | city council | town council | village council |
    borough council | township council | county council | commission | county commission |
    commissioners | county commissioners | commissioners office | board of commissioners |
    board of supervisors | board of selectmen | selectboard | select board | selectmen | selectman | first selectman | selectboard chair |
    board of aldermen | aldermen | council president | council chair | commissioners court | police jury |
    fiscal court | village president | town board | village board | county board | city commission |
    levy court | levy court commissioner | commission office | mayor and council |
    clerk of the council | clerk to the council | council clerk`,
  court_administration: `court administration | court administrator | court services | courts |
    court office | municipal court | city court | town court | village court | jury | jury duty |
    jury information | jury services`,
  court_clerk: `court clerk | clerk of court | clerk of courts | clerk of the court |
    clerk of the circuit court | circuit clerk | circuit court clerk | clerk of superior court |
    superior court clerk | clerk of district court | municipal court clerk | prothonotary |
    county court clerk | clerk of the superior court`,
  curriculum: `curriculum | curriculum and instruction | instruction | teaching and learning`,
  customer_service: `customer service | customer care | citizen services | resident services |
    citizen service center | constituent services | 311 | help desk | helpdesk | support |
    report a concern | report a problem | report a pothole | complaints | ombudsman | lost and found |
    customer service center | citizen service | citizens service center`,
  dispatch_non_emergency: `dispatch | dispatch non emergency | central dispatch | police dispatch |
    non emergency | non emergency dispatch | non emergency line | communications center |
    911 dispatch administrative | 911 center administrative | emergency communications |
    fire dispatch non emergency | dispatch center`,
  dog_licenses: `dog licenses | dog license | pet licenses | pet license | animal licenses |
    dog licensing`,
  drainage: `drainage | drainage district | drain commissioner | drain office | ditch supervisor |
    levee | levee district | levee office | flood control | water resources commissioner`,
  economic_development: `economic development | industrial development | business development |
    economic development corporation | downtown development`,
  elections: `elections | election office | election commission | board of elections |
    supervisor of elections | election administrator | elections administrator |
    elections and registration`,
  electric_utility: `electric | electric utility | electric department | electricity | power |
    municipal electric | light and power | light department | electric service`,
  emergency_management: `emergency management | emergency operations center | emergency preparedness |
    emergency services | director of emergency services | office of emergency management |
    emergency management agency | civil defense | homeland security | emergency manager`,
  emergency_medical_services: `ems | ems billing | ambulance | ambulance service | ambulance billing |
    emergency medical services | rescue squad`,
  engineering: `engineering | engineer | city engineer | county engineer | town engineer |
    county surveyor | surveyor`,
  environmental_health: `environmental health | food safety | restaurant inspections | health inspector |
    lead program`,
  executive_office: `executive | county executive | executive office | governor | lieutenant governor |
    secretary of state | state treasurer | state auditor | office of the governor`,
  facilities: `facilities | facilities management | buildings and grounds | building maintenance |
    maintenance | grounds | custodial services | physical plant | operations | operations center`,
  finance: `finance | finance office | finance department | finance director | director finance | director of finance |
    finance director treasurer | finance and administration | financial services | fiscal services |
    business office | school business administrator | business administrator | business manager |
    business services | finance officer | chief financial officer | revenue`,
  fire_non_emergency: `fire | fire department | fire station | fire hall | fire house | firehouse |
    fire department non emergency | fire non emergency | fire chief | fire marshal | fire administration |
    fire prevention | fire rescue | fire and rescue | volunteer fire department | fire district |
    fire protection district | fire inspector |
    fire department administration | fire prevention bureau | fire department front desk |
    fire prevention division`,
  fleet: `fleet | fleet maintenance | fleet services | vehicle maintenance`,
  food_service: `food service | food services | school nutrition | child nutrition | nutrition services |
    cafeteria | school meals | school lunch`,
  garage: `garage | city garage | town garage | county garage | highway garage | municipal garage |
    maintenance garage | public works garage | shop | county shop | road shop | city shop`,
  gas_utility: `gas | gas department | gas utility | natural gas | gas leaks`,
  golf_course: `golf | golf course | municipal golf course | pro shop`,
  grants: `grants | grants office | grants administration | grants management`,
  guidance: `guidance | guidance office | school counseling | counseling office`,
  harbor: `harbor | harbormaster | harbor master | harbor patrol | marina office | port | port authority |
    waterfront | boat ramp permits | docks`,
  health_department: `health | health department | public health | board of health | county health |
    health officer | health district | health services | health clinic | public health nurse | clinic`,
  historic_preservation: `historic preservation | historic preservation commission |
    historical commission | historian | town historian | county historian | archives`,
  housing: `housing | housing authority | housing assistance | public housing | fair housing |
    section 8 | rental assistance | housing office | housing and community development`,
  human_resources: `human resources | personnel | personnel office | employment | jobs | job line |
    jobs line | hr | careers`,
  human_services: `human services | health and human services | department of human services |
    community action | wic | wic office |
    food assistance | food pantry | child support`,
  immunizations: `immunizations | immunization clinic | vaccinations | vaccine clinic`,
  information_technology: `information technology | it | technology | technology services |
    information systems | information services | webmaster`,
  inspections: `inspections | inspection | building inspector | building inspection |
    building inspections | inspection services | inspector | electrical inspector | plumbing inspector |
    electrical inspections | plumbing inspections | schedule an inspection`,
  irrigation: `irrigation | irrigation district | irrigation office`,
  jail: `jail | county jail | detention center | jail administration | jail visitation |
    inmate information | corrections | correctional facility | jail information`,
  land_records: `recorder | register of deeds | registry of deeds | county recorder | recorder of deeds |
    land records | deeds | recording | recording office | registrar of deeds | recorder of deeds office |
    auditor recorder`,
  legislative_office: `legislative office | district legislative office | senate office | house office |
    capitol legislative office`,
  library: `library | public library | town library | city library | county library | branch library |
    circulation | circulation desk | library circulation desk | library director | reference desk |
    children's library | main library | law library | bookmobile`,
  licenses: `licenses | licensing | license office | license and permits | licenses and permits |
    alcohol licenses | liquor licenses | taxi licenses | hunting and fishing licenses`,
  manager: `manager | city manager | town manager | village manager | county manager |
    township manager | borough manager | administrator | city administrator | town administrator |
    village administrator | county administrator | township administrator | assistant city manager |
    assistant town manager | assistant county administrator | deputy city manager | general manager |
    district manager | chief administrative officer | manager office`,
  mapping: `gis | gis mapping | mapping | maps | geographic information systems | geospatial | addressing |
    911 addressing | rural addressing | cadastral mapping`,
  marriage_licenses: `marriage licenses | marriage license | marriage license bureau`,
  mayor_office: `mayor | office of the mayor`,
  mosquito_control: `mosquito control | vector control | mosquito abatement | mosquito abatement district |
    pest control | rodent control`,
  motor_vehicles: `motor vehicles | motor vehicle | dmv | driver license | driver licenses |
    vehicle registration | auto tags | tag office | title and registration | driver services |
    vehicle titles | license plates`,
  museum: `museum | history museum | heritage center`,
  parking: `parking | parking tickets | parking authority | parking permits | parking enforcement |
    parking services | parking office`,
  parks_recreation: `parks | recreation | parks and recreation | recreation department | park district |
    parks department | parks and rec | parks office | parks and facilities | trails |
    community garden | dog park | farmers market | ice rink | park rangers | parks and trails`,
  passports: `passports | passport | passport office | passport services | passport applications`,
  payroll: `payroll | payroll and benefits | benefits | employee benefits | retirement | pension`,
  planning_zoning: `planning | zoning | planning and zoning | planning department | planning board |
    planning commission | zoning board | zoning board of appeals | zoning administrator |
    zoning officer | planning and development | planning and building | planning and permits |
    board of zoning appeals | board of adjustment | land use | zoning inspector | planner | city planner |
    planning and community development`,
  police_non_emergency: `police | police department | police non emergency | police station |
    police administration | police front desk | police chief | chief of police | constable office |
    north precinct | south precinct | east precinct | west precinct | central precinct |
    community policing | marshal office | town marshal | city marshal | animal and police services |
    police department non emergency | police department front desk |
    police department administration | police desk`,
  police_records: `police records | police reports | accident reports | records bureau |
    police records bureau | police report`,
  pool: `swimming pool | pool | municipal pool | city pool | community pool | splash pad |
    aquatics | aquatic center | water park`,
  preschool: `preschool | head start | pre k | early childhood | early learning center |
    early childhood center | early education`,
  probate: `probate | probate office | register of wills | orphans court clerk | surrogates court clerk |
    probate court clerk | wills and estates | estates`,
  property_tax: `property tax | property taxes | real estate tax | tax | taxes | tax office |
    property tax questions | tax claim bureau | tax claim | tax bills | delinquent tax |
    delinquent taxes | tax department | personal property tax office`,
  public_information: `public information | public information officer | public information office`,
  public_records: `records | public records | open records | public records requests | records request |
    records requests | records management | open records officer | foia | foia officer | foia requests |
    freedom of information | records center | record requests | records office`,
  public_safety: `public safety | public safety department | public safety building |
    director of public safety | safety`,
  public_works: `public works | department of public works | dpw | public works director |
    superintendent of public works | director of public works | public services | service department |
    works department | public works superintendent |
    public works yard | public works administration | corporation yard`,
  purchasing: `purchasing | procurement | purchasing and procurement | bids | bids and contracts |
    contracts | purchasing agent`,
  recycling_trash: `recycling | trash | garbage | garbage and recycling | trash and recycling |
    recycling and trash | solid waste | sanitation | transfer station | landfill | leaf collection |
    yard waste | refuse | refuse collection | recycling center | waste management | trash collection |
    garbage collection | bulk pickup | compost facility | household hazardous waste | convenience center |
    solid waste district`,
  relay_service: `tty | tdd | relay | relay service | tdd relay | tty tdd | tdd tty | hearing impaired |
    hearing impaired line | deaf and hard of hearing`,
  rentals: `rentals | meeting room rental | meeting room rentals | pavilion rentals | facility rentals |
    hall rental | room reservations | facility reservations | park reservations | shelter rentals |
    pavilion rental | facility rental`,
  risk_management: `risk management | insurance claims | claims`,
  roads: `roads | road | highway | highway department | road department | road and bridge | streets |
    street | street department | streets department | road commission | highway superintendent |
    superintendent of highways | road foreman | road supervisor | streets and sanitation |
    snow removal | highway commissioner | road superintendent | road crew | roads and bridges |
    road maintenance | street maintenance | potholes | street superintendent | road office`,
  schools_office: `schools | school | school office | schools office | public schools | high school |
    middle school | elementary school | primary school | junior high school | school district |
    high school office | middle school office | elementary school office | school district office |
    enrollment | school registration | student services | pupil services | student records |
    enrollment center | registration office | central registration`,
  senior_center: `senior center | senior citizens center | seniors | senior citizens |
    adult day center | meals on wheels`,
  septic_permits: `septic | septic permits | on site sewage | wells and septic | septic inspections |
    well permits`,
  sheriff_civil: `sheriff civil division | civil process | sheriff civil process | civil division`,
  sheriff_office: `sheriff | sheriff department | sheriff non emergency | sheriff administration |
    sheriff front desk | sheriff substation`,
  social_services: `social services | department of social services | public assistance |
    welfare | general assistance | medicaid | snap | adult protective services |
    child protective services | overseer of the poor`,
  soil_water: `soil and water | soil and water conservation | soil and water conservation district |
    soil conservation | soil conservation district | natural resources conservation`,
  spanish_line: `spanish | spanish line | en espanol | espanol | ayuntamiento | linea en espanol`,
  special_education: `special education | special services | exceptional children`,
  stormwater: `stormwater | storm water | storm drains | stormwater management | floodplain |
    floodplain administrator | floodplain management`,
  street_lights: `street lights | streetlights | street light outage | street light repair |
    traffic signals`,
  superintendent: `superintendent | superintendent of schools | school superintendent |
    assistant superintendent | schools superintendent`,
  supervisor_office: `supervisor | township supervisor | town supervisor | township trustee |
    township trustees | trustees`,
  tax_collector: `tax collector | tax collection | collector | revenue commissioner | tax commissioner |
    collector of taxes | revenue collector | tax receiver | receiver of taxes | collector of revenue |
    tax assessor collector | assessor collector | license commissioner | treasurer tax collector`,
  tourism: `tourism | convention and visitors bureau | visitors bureau | tourism office`,
  traffic_violations: `traffic violations | traffic violations bureau | traffic tickets | traffic |
    traffic court clerk | traffic division | violations bureau`,
  transit: `transit | transit customer service | bus service | public transit | dial a ride |
    paratransit | transit authority | bus information`,
  transportation: `transportation | department of transportation | transportation department`,
  treasurer: `treasurer | town treasurer | city treasurer | county treasurer | treasury |
    deputy treasurer | village treasurer | township treasurer`,
  utilities: `utilities | utility | public utilities | utility office | utilities department |
    municipal utilities | utility services | utility customer service | utilities office | utility district`,
  utility_billing: `utility billing | water billing | water and sewer billing | utility bills | water bills |
    billing | billing office | sewer billing | utility payments | water sewer billing |
    water billing office | utility billing office`,
  utility_outage: `power outage | power outages | power outage line | report an outage | outages |
    outage line | electric outage`,
  veterans_services: `veterans services | veterans service officer | veterans affairs | veterans |
    veterans service office | veterans agent | veterans office`,
  visitor_center: `visitor center | visitors center | welcome center | visitor information`,
  vital_records: `vital records | birth certificates | death certificates | vital statistics |
    birth and death certificates | birth certificate`,
  voter_registration: `voter registration | voter registrar | registrar of voters | registrar`,
  wastewater: `wastewater | wastewater treatment plant | wastewater treatment | sewer |
    sewer department | sewer emergency | sewage treatment plant | sewer authority | sanitary sewer |
    sewer district | treatment plant | sewer backup | sanitary district`,
  water: `water | water department | water and sewer | water sewer | water works | waterworks |
    water treatment plant | water plant | water superintendent | water district | water authority |
    water utility | water and wastewater | water main breaks | water emergency | water emergencies |
    water and light | water operator | water quality | rural water district`,
  weed_control: `weed control | noxious weeds | weed and pest | weed department | weed superintendent`,
  youth_services: `youth services | youth | youth center | after school program | youth programs |
    childcare | child care`,
};

const TRAILING =
  /^(?:office|offices|department|dept|division|phone|telephone|line|number|desk|contact|hotline|section|office phone)$/;
const KIND = /^(?:city|town|village|borough|township|twp|county|parish|municipal|state)$/;
const NUMBERED = /^(station|precinct|district|division|ward|school|company)$/;

/** The words of a label in the form names are compared in. */
function wordsOf(text: string): string[] {
  return plainText(text)
    .replace(/&/g, ' and ')
    .replace(/'s?\b/g, (mark) => (mark === "'s" ? '' : ' '))
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '' && word !== 'and' && word !== 'the');
}

/** Every form a label can be a name in, the fullest first. */
function* formsOf(all: readonly string[], unit: UnitWords | null): Generator<string> {
  // "Fire station 2", "Precinct 1 road and bridge": the number is no part of a name.
  let words = all.filter(
    (word, at) => !(/^\d{1,3}$/.test(word) && NUMBERED.test(all[at - 1] ?? '')),
  );
  if (
    /^(?:precinct|district|ward|division)$/.test(words[0] ?? '') &&
    /^\d{1,3}$/.test(all[1] ?? '')
  ) {
    words = words.slice(1);
  }
  if (words[0] === '24' && words[1] === 'hour' && words.length > 2) {
    words = words.slice(2);
  }
  for (const bare of withoutUnitName(words, unit)) {
    const cut =
      /^(?:office|department|dept|division|bureau)$/.test(bare[0] ?? '') && bare[1] === 'of'
        ? bare.slice(2)
        : [...bare];
    yield bare.join(' ');
    yield cut.join(' ');
    while (cut.length > 1 && TRAILING.test(cut.at(-1) ?? '')) {
      cut.pop();
      yield cut.join(' ');
    }
    if (cut.length > 1 && KIND.test(cut[0] ?? '')) {
      yield cut.slice(cut[1] === 'of' ? 2 : 1).join(' ');
    }
  }
}

/** `words`, and `words` without the unit's name at either end: "Fixture town hall", "clerk, town of Fixture". */
function* withoutUnitName(
  words: readonly string[],
  unit: UnitWords | null,
): Generator<readonly string[]> {
  yield words;
  for (const name of unit?.names ?? []) {
    const from = words.length - name.length;
    if (name.length === 0 || from <= 0) {
      continue;
    }
    if (name.every((word, at) => words[at] === word)) {
      yield words.slice(name.length);
    }
    if (name.every((word, at) => words[from + at] === word)) {
      yield words.slice(0, words[from - 1] === 'of' ? from - 1 : from);
    }
  }
}

const DESK_OF = new Map<string, ContactDesk>();
/** The words of every name, for the texts around a value. */
export const DESK_WORDS = new Set<string>();
/** Every name written as one word, as a mailbox has it: "townclerk". */
export const DESK_SLUGS = new Set<string>();
for (const [desk, names] of Object.entries(NAMES) as [ContactDesk, string][]) {
  for (const name of names.split('|')) {
    const words = wordsOf(name);
    DESK_OF.set(words.join(' '), desk);
    // One letter beside a number can stand for "home" or "cell", and a private word is no desk's.
    for (const word of words.filter((part) => part.length > 1 && !isPrivateWord(part))) {
      DESK_WORDS.add(word);
    }
    DESK_SLUGS.add(words.join(''));
    DESK_SLUGS.add(plainText(name).replace(/[^a-z0-9]/g, ''));
  }
}

/** The desk a text names, or null when it is not exactly one of the names. */
export function deskNamed(text: string, unit: UnitWords | null): ContactDesk | null {
  const whole = deskOf(text, unit);
  if (whole !== null) {
    return whole;
  }
  // "Finance, Payroll", "Sheriff (jail)": each part has to be a desk, and the first one is taken.
  // A post after another word, "Power, Town Clerk", is somebody's name and title.
  const parts = text.split(/\s*[,/();]\s*|\s+[-–—]\s+/).filter((part) => part.trim() !== '');
  const [first, ...others] = parts.length > 1 ? parts.map((part) => deskOf(part, unit)) : [];
  return first === undefined ||
    first === null ||
    others.some((desk) => desk === null || (isPost(desk) && !isPost(first)))
    ? null
    : first;
}

/** Desks that are one person's post: only the post is named, never who holds it. */
const POSTS: ReadonlySet<ContactDesk> = new Set([
  'assessor',
  'auditor',
  'clerk',
  'controller',
  'coroner',
  'executive_office',
  'manager',
  'mayor_office',
  'sheriff_office',
  'superintendent',
  'supervisor_office',
  'tax_collector',
  'treasurer',
]);
export const isPost = (desk: ContactDesk): boolean => POSTS.has(desk);

const POST_SLUGS = [...POSTS]
  .flatMap((desk) => NAMES[desk].split('|'))
  .map((name) => wordsOf(name).join(''))
  .filter((name) => !/office|department|hall/.test(name));
/** True for the name of a mailbox that is a post's: "townclerk", and not "clerksoffice". */
export const isPostSlug = (name: string): boolean =>
  !/office|dept|department|hall/.test(name) && POST_SLUGS.some((slug) => name.includes(slug));

function deskOf(text: string, unit: UnitWords | null): ContactDesk | null {
  for (const form of formsOf(wordsOf(text), unit)) {
    const desk = DESK_OF.get(form);
    if (desk !== undefined) {
      return desk;
    }
  }
  return null;
}
