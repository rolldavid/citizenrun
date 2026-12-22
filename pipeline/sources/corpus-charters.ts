// Charter hydration through Corpus Law (D-1005, D-981, D-1016): the city and county charters
// Corpus Law publishes are read for the governing body's seats, body size, term, term limit,
// election cycle, full-time status, pay and powers, where the charter states them. Every value
// is a sentence of the charter section, grounded against the section's text, cited to the
// section's official source as Corpus Law's provenance names it, with the date Corpus Law states
// for its copy. Nothing is guessed: a field no section states, or two sections state differently,
// stays null ("not known yet").
//
// The pass is paced: each run spends at most its call budget, reads the charters never read
// first and then the oldest, and keeps every other charter's record as it was, so the month's
// Corpus Law cap (shared with the owner) is never run down by one run. Only the Corpus Law client
// makes requests, through the fetcher.
//
// A charter's values replace a placeholder office of its unit only when the charter states the
// body's size; on an office a template already cites, they fill fields the office leaves null and
// never change a cited value (placeholder replacement, PIPE-expand step 3).
import {
  FieldMetaRowSchema,
  IsoInstantSchema,
  SafeUrlSchema,
  StateCodeSchema,
  text,
} from '@citizenrun/shared';
import type { BOffice, FieldMetaRow, Logger } from '@citizenrun/shared';
import { z } from 'zod';
import { isQuoteGrounded, textKeys, valueInQuote } from '../extract/grounding.ts';
import type { TextKeys } from '../extract/grounding.ts';
import type {
  CorpusLawClient,
  CorpusLawFailure,
  CorpusLawNode,
} from '../lib/fetch/recipes/corpus-law.ts';

export const SOURCE_IDS = ['corpus-law-charters'] as const;

/** The stage file the records are kept in, one row per charter read. */
export const CORPUS_CHARTERS_FILE = 'corpus_charters';

/** The calls one run spends when the caller names no budget (the monthly cap is 900). */
export const CHARTER_RUN_CALL_BUDGET = 120;
/** A charter read this many days ago is read again. */
export const CHARTER_RECHECK_DAYS = 365;
/** A charter whose last pass found hits but read no active charter node is retried sooner. */
export const CHARTER_EMPTY_RECHECK_DAYS = 30;
/** The search results read per query. */
export const CHARTER_SEARCH_LIMIT = 5;
/** The charter sections read in full per charter. */
export const CHARTER_MAX_NODES = 6;
/** The searches made for each charter, scoped to its jurisdiction. */
export const CHARTER_QUERIES: readonly string[] = Object.freeze([
  'charter council members number elected districts at large term of office',
  'charter term limits consecutive terms council members',
  'charter salary compensation full-time council members election odd-numbered even-numbered years',
  'charter powers of the council ordinances zoning taxes budget',
]);
/** The most calls one charter can take: every query and every section read. */
export const CHARTER_MAX_CALLS = CHARTER_QUERIES.length + CHARTER_MAX_NODES;

/**
 * The city and county jurisdictions Corpus Law holds a charter body for, by state, as its
 * code-body listing named them on 2026-12-09 (the code is `<ST>-<name>`). A code whose searches
 * find no charter section is recorded `no_charter` and read again after CHARTER_RECHECK_DAYS.
 */
const CHARTER_CODES: Readonly<Record<string, string>> = {
  AL: 'BIRMINGHAM DOTHAN TUSCALOOSA',
  AK: 'FAIRBANKS JUNEAU SEWARD',
  AZ: 'AVONDALE CASAGRANDE CHANDLER GLENDALE MESA NOGALES PEORIA PHOENIX TEMPE TUCSON',
  CA: 'ALHAMBRA ANAHEIM BAKERSFIELD BELLFLOWER CHULAVISTA ELCENTRO ELCERRITO FRESNO GILROY GLENDALE GRASSVALLEY HAYWARD IRVINE KINGSBURG LA LAQUINTA LONGBEACH MERCED MODESTO OAKLAND OCEANSIDE PALMDALE PALOALTO PASADENA POMONA PORTERVILLE RICHMOND RIVERSIDE ROSEVILLE SAC SALINAS SANBERNARDINO SANLEANDRO SANMARCOS SANRAFAEL SANTAANA SANTABARBARA SANTACRUZ SANTAROSA SANTEE SD SF STOCKTON SUNNYVALE TORRANCE TULARE VISALIA WHITTIER',
  CO: 'ARVADA AURORA BOULDER BRIGHTON BROOMFIELD CAONCITY CASTLEPINES CASTLEROCK CENTENNIAL COLORADOSPRINGS COMMERCECITY DENVER ENGLEWOOD ERIE EVANS FEDERALHEIGHTS FORTCOLLINS FORTMORGAN FOUNTAIN GRANDJUNCTION GREELEY GREENWOODVILLAGE LAFAYETTE LAKEWOOD LONETREE LONGMONT LOUISVILLE LOVELAND MONTROSE PARKER PUEBLO STEAMBOATSPRINGS STERLING THORNTON WESTMINSTER',
  CT: 'ANSONIA BLOOMFIELD BRIDGEPORT BRISTOL CHESHIRE DANBURY EASTHAVEN ENFIELD GLASTONBURY GREENWICH HARTFORD MERIDEN NEWBRITAIN NEWHAVEN NEWLONDON NORWICH SHELTON SOUTHBURY SOUTHWINDSOR STAMFORD TORRINGTON TRUMBULL VERNON WATERFORD WATERTOWN WESTPORT',
  DE: 'DOVER MILFORD NEWARK WILMINGTON',
  FL: 'ALTAMONTESPRINGS ATLANTICBEACH AUBURNDALE AVENTURA BARTOW BELLEGLADE BOCARATON BONITASPRINGS BOYNTONBEACH BRADENTON CALLAWAY CAPECORAL CASSELBERRY CLEARWATER CLERMONT COCOA COCOABEACH COCONUTCREEK COOPERCITY CORALGABLES CORALSPRINGS CRESTVIEW DANIABEACH DAVIE DAYTONABEACH DEBARY DEERFIELDBEACH DELAND DELRAYBEACH DELTONA DESTIN DORAL DUNEDIN EDGEWATER EUSTIS FERNANDINABEACH FORTLAUDERDALE FORTMYERS FORTPIERCE FORTWALTONBEACH GAINESVILLE GREENACRES GROVELAND GULFPORT HAINESCITY HALLANDALEBEACH HIALEAH HIALEAHGARDENS HOLLYHILL HOLLYWOOD HOMESTEAD JACKSONVILLE JACKSONVILLEBEACH JUPITER KEYWEST KISSIMMEE LADYLAKE LAKECITY LAKELAND LAKEWALES LAKEWORTHBEACH LARGO LAUDERDALELAKES LAUDERHILL LEESBURG LONGWOOD LYNNHAVEN MAITLAND MARCOISLAND MARGATE MELBOURNE MIAMI MIAMIBEACH MIAMIGARDENS MIAMILAKES MIAMISPRINGS MINNEOLA MIRAMAR MOUNTDORA NAPLES NEWPORTRICHEY NEWSMYRNABEACH NICEVILLE NORTHLAUDERDALE NORTHMIAMI NORTHMIAMIBEACH NORTHPORT OAKLANDPARK OCALA OCOEE OLDSMAR OPALOCKA ORANGECITY ORLANDO ORMONDBEACH OVIEDO PALATKA PALMBAY PALMBEACHGARDENS PALMETTO PANAMACITY PANAMACITYBEACH PARKLAND PEMBROKEPINES PLANTCITY POMPANOBEACH PORTORANGE PORTSTLUCIE RIVIERABEACH ROCKLEDGE SAFETYHARBOR SANFORD SARASOTA SATELLITEBEACH SEBASTIAN SEBRING SEMINOLE SOUTHDAYTONA STAUGUSTINE STCLOUD STPETERSBURG STUART SUNNYISLESBEACH SUNRISE SWEETWATER TALLAHASSEE TAMARAC TAMPA TARPONSPRINGS TAVARES TEMPLETERRACE TITUSVILLE VENICE VEROBEACH WESTMELBOURNE WESTON WESTPALMBEACH WESTPARK WILTONMANORS WINTERGARDEN WINTERHAVEN WINTERSPRINGS ZEPHYRHILLS',
  GA: 'ACWORTH ALBANY ALPHARETTA ATHENSCLARKE ATLANTA AUGUSTA BROOKHAVEN CHAMBLEE COLUMBUS DALTON DOUGLASVILLE DULUTH DUNWOODY EASTPOINT GAINESVILLE HINESVILLE JOHNSCREEK KENNESAW LAGRANGE LAWRENCEVILLE MACONBIBB MARIETTA MILTON ROME SANDYSPRINGS SAVANNAH SMYRNA SOUTHFULTON STATESBORO STOCKBRIDGE STONECREST TUCKER WARNERROBINS',
  ID: 'BOISECITY',
  IA: 'CEDARRAPIDS COUNCILBLUFFS IOWACITY KEOKUK OSKALOOSA',
  KS: 'WICHITA',
  KY: 'LEXINGTONFAYETTEURBA',
  LA: 'ABBEVILLE ALEXANDRIA BAKER BASTROP BOGALUSA HAMMOND LAFAYETTE LAKECHARLES MANDEVILLE MONROE NEWIBERIA NEWORLEANS SHREVEPORT SLIDELL',
  ME: 'AUBURN BRUNSWICK OLDTOWN PORTLAND',
  MD: 'ANNAPOLIS BALTIMORE BOWIE CAMBRIDGE CUMBERLAND FREDERICK GAITHERSBURG LAUREL MONTGOMERY NEWCARROLLTON ROCKVILLE SALISBURY',
  MA: 'BOSTON BROCKTON CHELSEA FRAMINGHAM GLOUCESTER HOLYOKE LAWRENCE LEOMINSTER LOWELL MALDEN MEDFORD NEWBEDFORD NEWBURYPORT PEABODY SALEM SPRINGFIELD WALTHAM WESTFIELD WEYMOUTHTOWN',
  MI: 'ALLENPARK ALPENA AUBURNHILLS BAYCITY BERKLEY BIRMINGHAM CADILLAC DEARBORN DETROIT EASTLANSING EASTPOINTE FARMINGTONHILLS GRANDRAPIDS JACKSON KENTWOOD LANSING MADISONHEIGHTS MIDLAND MUSKEGON NOVI OAKPARK PLYMOUTH PONTIAC ROCHESTERHILLS SOUTHFIELD STCLAIRSHORES STERLINGHEIGHTS WARREN WYOMING',
  MN: 'ALBERTLEA BLAINE BLOOMINGTON COONRAPIDS MANKATO MINNEAPOLIS PLYMOUTH RICHFIELD ROCHESTER STPAUL',
  MS: 'COLUMBUS CORINTH GREENVILLE GRENADA INDIANOLA LAUREL NATCHEZ VICKSBURG',
  MO: 'BELTON BLUESPRINGS COLUMBIA FULTON HANNIBAL JOPLIN KANSASCITY LEESSUMMIT LIBERTY OFALLON SPRINGFIELD STJOSEPH STLOUIS',
  MT: 'BILLINGS BOZEMAN GREATFALLS',
  NE: 'LINCOLN OMAHA',
  NV: 'BOULDERCITY HENDERSON LASVEGAS NORTHLASVEGAS RENO',
  NH: 'CLAREMONT CONCORD KEENE MANCHESTER',
  NJ: 'NEWARK WOODBURY',
  NM: 'ALBUQUERQUE CLOVIS HOBBS LASCRUCES RIORANCHO SANTAFE',
  NY: 'BUFFALO MOUNTVERNON NEWROCHELLE NEWYORK ROCHESTER SYRACUSE TONAWANDA UTICA WHITEPLAINS',
  NC: 'APEX ASHEVILLE BURLINGTON CARY CHAPELHILL CHARLOTTE CONCORD CORNELIUS DURHAM FUQUAYVARINA GARNER GASTONIA GREENSBORO GREENVILLE HENDERSONVILLE HIGHPOINT HOLLYSPRINGS HOPEMILLS INDIANTRAIL JACKSONVILLE KANNAPOLIS LAURINBURG RALEIGH ROCKYMOUNT SALISBURY STATESVILLE THOMASVILLE WAKEFOREST WILMINGTON WILSON WINSTONSALEM',
  ND: 'BISMARCK DICKINSON FARGO MANDAN',
  OH: 'AKRON BAYVILLAGE BEACHWOOD CINCINNATI CLEVELAND COLUMBUS DAYTON DELAWARE GAHANNA HAMILTON HILLIARD HUBERHEIGHTS KENT MARYSVILLE MONROE NEWALBANY NORTHRIDGEVILLE REYNOLDSBURG RIVERSIDE SPRINGFIELD TOLEDO UPPERARLINGTON YOUNGSTOWN',
  OK: 'ADA ALTUS ARDMORE BARTLESVILLE BIXBY CHICKASHA EDMOND LAWTON MCALESTER MIAMI MIDWESTCITY MUSKOGEE MUSTANG OKLAHOMACITY SAPULPA STILLWATER TULSA',
  OR: 'ALBANY HILLSBORO LAGRANDE LEBANON OREGONCITY PORTLAND SALEM SHERWOOD SPRINGFIELD TIGARD TROUTDALE TUALATIN WILSONVILLE',
  PA: 'ALLENTOWN PHILADELPHIA PITTSBURGH',
  RI: 'BRISTOL BURRILLVILLE CENTRALFALLS CRANSTON NARRAGANSETT NEWPORT NORTHKINGSTOWN PAWTUCKET PROVIDENCE SOUTHKINGSTOWN WARWICK WESTWARWICK',
  SD: 'BROOKINGS SIOUXFALLS',
  TN: 'ASHLANDCITY BRENTWOOD BRISTOL CHATTANOOGA CLARKSVILLE FARRAGUT FRANKLIN GERMANTOWN JACKSON KINGSPORT KNOXVILLE LAVERGNE MEMPHIS MORRISTOWN MOUNTJULIET MURFREESBORO NASHVILLE NOLENSVILLE SMYRNA SPRINGHILL',
  TX: 'ABILENE ADDISON ALICE ALLEN ALTON ALVIN AMARILLO ANGLETON ARLINGTON ATHENS AUSTIN BALCHSPRINGS BAYTOWN BEAUMONT BEDFORD BEEVILLE BELLAIRE BELTON BENBROOK BIGSPRING BOERNE BROWNSVILLE BROWNWOOD BRYAN CARROLLTON CEDARHILL CEDARPARK CELINA CIBOLO CLUTE COLLEGESTATION COLLEYVILLE CONVERSE CORINTH CORPUSCHRISTI CROWLEY DALLAS DELRIO DENISON DENTON DICKINSON DUNCANVILLE EAGLEPASS EDINBURG ELPASO ENNIS FARMERSBRANCH FATE FLOWERMOUND FORTWORTH FREDERICKSBURG FREEPORT FRIENDSWOOD FRISCO FULSHEAR GAINESVILLE GALENAPARK GARLAND GATESVILLE GEORGETOWN GRANDPRAIRIE GRAPEVINE GROVES HALTOMCITY HARLINGEN HENDERSON HEWITT HOUSTON HUNTSVILLE HURST IRVING JACKSONVILLE KATY KELLER KERRVILLE KILLEEN KINGSVILLE KYLE LAKEJACKSON LAMARQUE LAPORTE LEANDER LEWISVILLE LITTLEELM LIVEOAK LOCKHART LONGVIEW LUBBOCK LUMBERTON MANSFIELD MARSHALL MCALLEN MCKINNEY MESQUITE MIDLAND MINERALWELLS NACOGDOCHES NEDERLAND NORTHRICHLANDHILLS ODESSA ORANGE PALESTINE PASADENA PEARSALL PHARR PLANO PORTLAND PORTLAVACA PORTNECHES RICHMOND RIOGRANDECITY ROBINSON ROCKWALL ROSENBERG ROUNDROCK SAGINAW SANANGELO SANANTONIO SANMARCOS SANTAFE SCHERTZ SEABROOK SEGUIN SNYDER SOCORRO SOUTHLAKE STAFFORD STEPHENVILLE SUGARLAND SWEETWATER TAYLOR TERRELL TEXARKANA TEXASCITY THECOLONY TOMBALL TYLER UNIVERSALCITY UVALDE VICTORIA VIDOR WACO WATAUGA WAXAHACHIE WEATHERFORD WEBSTER WESLACO WESTUNIVERSITYPLACE WHITESETTLEMENT WYLIE',
  VT: 'BURLINGTON MONTPELIER',
  VA: 'ALEXANDRIA BLACKSBURG BRISTOL CHARLOTTESVILLE CHESAPEAKE FAIRFAX FALLSCHURCH FRONTROYAL HAMPTON HARRISONBURG HERNDON LEESBURG LYNCHBURG MANASSAS NEWPORTNEWS NORFOLK PETERSBURG PORTSMOUTH RICHMOND ROANOKE SALEM SUFFOLK VIRGINIABEACH WINCHESTER',
  WA: 'RICHLAND SEA SPOKANE TACOMA YAKIMA',
  WV: 'BECKLEY BLUEFIELD CHARLESTON HUNTINGTON MORGANTOWN',
  WI: 'FITCHBURG MILWAUKEE RACINE',
};

export type CharterJurisdiction = { readonly state: string; readonly code: string };

/** The charter jurisdictions of the states in scope, in state and listing order. */
export function charterJurisdictions(
  states: ReadonlySet<string> | 'all',
): readonly CharterJurisdiction[] {
  const out: CharterJurisdiction[] = [];
  for (const [state, codes] of Object.entries(CHARTER_CODES)) {
    if (states !== 'all' && !states.has(state)) {
      continue;
    }
    for (const name of codes.split(' ')) {
      out.push({ state, code: `${state}-${name}` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// The stored record of one charter.

export const CHARTER_FIELDS = [
  'body_size',
  'arrangement',
  'term_years',
  'term_limit_terms',
  'election_cycle',
  'full_time',
  'pay',
] as const;
export type CharterField = (typeof CHARTER_FIELDS)[number];

/** Why a value read from a section was not kept. */
export const CHARTER_DROP_REASONS = [
  'no_official_url',
  'not_grounded',
  'value_not_in_quote',
  'conflict',
] as const;
export type CharterDropReason = (typeof CHARTER_DROP_REASONS)[number];

const ProofFields = {
  source_url: SafeUrlSchema, // the section's official source, as Corpus Law's provenance names it
  quote: text(2000), // one sentence of the section, as written
  citation: text(300), // 'Los Angeles City Charter § 244'
  node_id: z.string().min(1).max(100), // Corpus Law's node, the text the quote was grounded on
  as_of: IsoInstantSchema, // when Corpus Law states it read the source, or the read time
  as_of_basis: z.enum(['stated', 'mirror_read']),
};

const charterValue = <T extends z.ZodType>(value: T) =>
  z.strictObject({ value, ...ProofFields }).nullable();

export const CharterPaySchema = z.strictObject({
  kind: z.enum(['salary', 'stipend', 'per_meeting']),
  amount_cents: z.int().min(0),
  period: z.enum(['year', 'month', 'meeting']),
});
export type CharterPay = z.infer<typeof CharterPaySchema>;

export const CharterFieldsSchema = z.strictObject({
  body_size: charterValue(z.int().min(1).max(1000)),
  arrangement: charterValue(z.enum(['at_large', 'by_district', 'mixed'])),
  term_years: charterValue(z.number().positive().max(15)),
  term_limit_terms: charterValue(z.int().min(1).max(10)),
  election_cycle: charterValue(z.strictObject({ parity: z.enum(['odd', 'even']) })),
  full_time: charterValue(z.boolean()),
  pay: charterValue(CharterPaySchema),
});
export type CharterFields = z.infer<typeof CharterFieldsSchema>;
export type CharterValue<T> = {
  readonly value: T;
  readonly source_url: string;
  readonly quote: string;
  readonly citation: string;
  readonly node_id: string;
  readonly as_of: string;
  readonly as_of_basis: 'stated' | 'mirror_read';
};

export const CharterPowerSchema = z.strictObject({
  power: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
  relevance: z.int().min(1).max(3),
  ...ProofFields,
});
export type CharterPower = z.infer<typeof CharterPowerSchema>;

export const CharterOfficeTypeSchema = z.enum(['city-council', 'county-commission']);
export type CharterOfficeType = z.infer<typeof CharterOfficeTypeSchema>;

export const CharterRecordSchema = z.strictObject({
  state: StateCodeSchema,
  jurisdiction: z.string().regex(/^[A-Z]{2}-[A-Z0-9]+$/), // Corpus Law's code
  // hydrated: a charter section was read; no_charter: no search found one
  status: z.enum(['hydrated', 'no_charter']),
  read_at: IsoInstantSchema,
  calls: z.int().min(0),
  jurisdiction_name: text(200).nullable(), // as Corpus Law names it ('Los Angeles')
  level: z.enum(['municipal', 'county']).nullable(),
  office_type: CharterOfficeTypeSchema.nullable(),
  code_body: text(300).nullable(), // the charter's name with its currency, as Corpus Law states it
  fields: CharterFieldsSchema,
  powers: z.array(CharterPowerSchema).max(20),
  dropped: z.strictObject({
    no_official_url: z.int().min(0),
    not_grounded: z.int().min(0),
    value_not_in_quote: z.int().min(0),
    conflict: z.int().min(0),
  }),
});
export type CharterRecord = z.infer<typeof CharterRecordSchema>;

function emptyFields(): CharterFields {
  return {
    body_size: null,
    arrangement: null,
    term_years: null,
    term_limit_terms: null,
    election_cycle: null,
    full_time: null,
    pay: null,
  };
}

// ---------------------------------------------------------------------------------------------
// Search answers.

/** One result of a `law.search` answer. */
export type CharterSearchHit = {
  readonly citation: string;
  readonly heading: string | null;
  readonly jurisdictionName: string | null;
  readonly codeBody: string | null;
  readonly text: string;
  readonly nodeId: string;
};

const HIT_HEAD = /^\d+\.\s+(.+?)(?:\s+[—–]\s+(.*))?$/u;
const HIT_PLACE = /^\s+(.+?)\s+·\s+(.+?)\s*$/u;
const HIT_NODE = /^\s+node_id:\s*(\S+)\s*$/u;

/**
 * The results of a `law.search` text: a numbered head line (`1. <citation> — <heading>`), a line
 * `<jurisdiction> · <code body>`, the matched text and `node_id: <id>`. A result without a node id
 * is skipped.
 */
export function parseSearchHits(answer: string): readonly CharterSearchHit[] {
  const hits: CharterSearchHit[] = [];
  let head: { citation: string; heading: string | null } | null = null;
  let place: { name: string; body: string } | null = null;
  let lines: string[] = [];
  for (const line of answer.split(/\r?\n/u)) {
    const node = HIT_NODE.exec(line);
    if (node !== null && head !== null) {
      hits.push({
        citation: head.citation,
        heading: head.heading,
        jurisdictionName: place?.name ?? null,
        codeBody: place?.body ?? null,
        text: lines.join(' ').replace(/\s+/gu, ' ').trim(),
        nodeId: node[1] ?? '',
      });
      head = null;
      continue;
    }
    const start = /^\d+\.\s/u.test(line) ? HIT_HEAD.exec(line) : null;
    if (start !== null) {
      head = { citation: (start[1] ?? '').trim(), heading: start[2]?.trim() ?? null };
      place = null;
      lines = [];
      continue;
    }
    if (head === null) {
      continue;
    }
    const where: RegExpExecArray | null =
      place === null && lines.length === 0 ? HIT_PLACE.exec(line) : null;
    if (where !== null) {
      place = { name: where[1] ?? '', body: where[2] ?? '' };
    } else if (line.trim() !== '') {
      lines.push(line.trim());
    }
  }
  return hits;
}

const CHARTER_WORD = /\bcharter\b/iu;

/** True when the result is a section of a charter. */
export function isCharterHit(hit: CharterSearchHit): boolean {
  return CHARTER_WORD.test(hit.codeBody ?? '') || CHARTER_WORD.test(hit.citation);
}

/** True when a fetched node belongs to a charter (by code body, abbreviation, citation, or breadcrumb). */
export function isCharterNode(node: CorpusLawNode): boolean {
  return (
    CHARTER_WORD.test(node.codeBody?.name ?? '') ||
    CHARTER_WORD.test(node.codeBody?.abbreviation ?? '') ||
    CHARTER_WORD.test(node.citation ?? '') ||
    node.breadcrumb.some((part) => CHARTER_WORD.test(part))
  );
}

// ---------------------------------------------------------------------------------------------
// Sentences and counts.

const ABBREVIATION =
  /(?:^|[\s(])(?:Sec|Secs|No|Nos|Ord|Ords|Art|Arts|St|Ste|Mr|Mrs|Ms|Dr|Inc|Co|Ch|Subd|Para|Res|Supp|Vol|Rev|Stat|Ann|Gen|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|U\.S|[A-Z])\.$/u;

/**
 * The sentences of a section, each an exact slice of its text: split after `.`, `;` or `:` and a
 * space before a capital, an opening quote or a parenthesis (never after a common abbreviation),
 * and at blank lines.
 */
export function sentencesOf(body: string): readonly string[] {
  const out: string[] = [];
  let start = 0;
  const push = (end: number) => {
    const slice = body.slice(start, end).trim();
    if (slice !== '') {
      out.push(slice);
    }
  };
  const boundary = /([.;:])(\s+)(?=[A-Z(“"‘'])|\n\s*\n/gu;
  for (const match of body.matchAll(boundary)) {
    const index = match.index;
    if (match[1] === undefined) {
      push(index);
      start = index + match[0].length;
      continue;
    }
    const before = body.slice(Math.max(start, index - 12), index + 1);
    if (match[1] === '.' && ABBREVIATION.test(before)) {
      continue;
    }
    push(index + 1);
    start = index + 1;
  }
  push(body.length);
  return out;
}

const NUMBER_WORDS = [
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
] as const;

const TENS_WORDS: Readonly<Record<string, number>> = {
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
const UNIT_WORDS = NUMBER_WORDS.slice(0, 9);
const COMPOUND_NUMBER = `(?:(?:${Object.keys(TENS_WORDS).join('|')})(?:[-\\s]+(?:${UNIT_WORDS.join('|')}))?)`;

/** A count as a charter writes it: digits, a word from one to ninety-nine, optionally with `(15)` after it. */
const COUNT = String.raw`(?<![a-z-])(\d{1,3}|${COMPOUND_NUMBER}|${NUMBER_WORDS.join('|')})(?![a-z])(?:\s*\((\d{1,3})\))?`;

function countOf(token: string, paren?: string): number | null {
  let primary: number | null = null;
  if (/^\d+$/u.test(token)) {
    primary = Number(token);
  } else {
    const lower = token.toLowerCase();
    const direct = (NUMBER_WORDS as readonly string[]).indexOf(lower);
    if (direct !== -1) {
      primary = direct + 1;
    } else {
      const parts = lower.split(/[-\s]+/u);
      const tens = TENS_WORDS[parts[0] ?? ''];
      if (tens !== undefined) {
        if (parts.length === 1) {
          primary = tens;
        } else if (parts.length === 2) {
          const ones = (UNIT_WORDS as readonly string[]).indexOf(parts[1] ?? '');
          if (ones !== -1) primary = tens + ones + 1;
        }
      }
    }
  }
  if (primary === null) return null;
  if (paren !== undefined && paren !== '') {
    const parenthetical = Number(paren);
    if (!Number.isInteger(parenthetical) || parenthetical !== primary) return null;
  }
  return primary;
}

// ---------------------------------------------------------------------------------------------
// What a sentence states.

/** The governing body's members, as a charter of each level names them. */
const BODY_WORDS: Readonly<Record<'municipal' | 'county', RegExp>> = {
  municipal:
    /\b(?:(?:city|town|village|borough|common|municipal|metropolitan|metro)\s+)?council(?:\s*(?:members?|persons?|m[ae]n|wom[ae]n))?\b|\bcouncilmembers?\b|\bcouncil(?:l)?ors?\b|\balder(?:m[ae]n|wom[ae]n|persons?)\b|\bboard\s+of\s+(?:mayor\s+and\s+)?alder(?:m[ae]n|persons?)\b|\bboard\s+of\s+trustees\b|\bboard\s+of\s+select(?:m[ae]n|persons?)\b|\bselect\s*board\b|\b(?:city|town|village|borough|municipal)\s+(?:board|commission(?:ers?)?)\b|\bcity\s+board\s+of\s+directors\b|\b(?:governing|legislative)\s+body\b|\bselect(?:m[ae]n|wom[ae]n|persons?)\b|\btrustees?\b/iu,
  county:
    /\bcounty\s+council\b|\bcouncil\s*members?\b|\bcouncilmembers?\b|\bboard\s+of\s+(?:county\s+)?commissioners\b|\bcounty\s+commission(?:ers?)?\b|\bcommissioners\s+court\b|\bfiscal\s+court\b|\bparish\s+council\b|\bpolice\s+jury\b|\bquorum\s+court\b|\bborough\s+assembly\b|\bcounty\s+board\b|\bcommissioners\b|\bboard\s+of\s+supervisors\b|\bsupervisors\b|\bcounty\s+legislat(?:ure|ors?)\b|\blegislators\b|\bfreeholders\b|\b(?:governing|legislative)\s+body\b|\bcouncil\b/iu,
};

/** Bodies whose name holds a body word but which are not the governing body. */
const OTHER_BODY =
  /\b(?:neighborhood|advisory|youth|area|regional|citizens?|student|planning|zoning|library|park|parks|school|police|fire|civil\s+service|personnel|ethics|housing|harbor|airport|water|utility|utilities|health|arts?|review|charter(?:\s+review)?|redistricting|retirement|pension|hospital)\s+(?:council|commission|board)\b|\bboard\s+of\s+(?:adjustment|appeals|zoning|health|education|review|trustees\s+of\s+(?:the\s+)?(?:library|pension|retirement|hospital|school))\b|\b(?:advisory|finance|budget|audit|standing|special|sub)\s*committees?\b|\bsubcommittees?\b/iu;
const APPOINTED = /\bappoint(?:ed|ment|s)?\b/iu;
const CALENDAR_YEAR = /\b(?:18|19|20)\d{2}\b/u;
const MAYOR = /\bmayor\b/iu;
const QUORUM_OR_VOTE =
  /\b(?:quorum|majority\s+vote|affirmative\s+vote|concurring\s+vote|two[- ]thirds|three[- ]fourths|four[- ]fifths)\b/iu;
const MAYOR_INCLUDED =
  /\b(?:including|inclusive\s+of)\s+(?:the\s+|a\s+)?mayor\b|\bone\s+of\s+whom\s+shall\s+(?:be|serve\s+as)\s+(?:the\s+)?mayor\b|\bof\s+whom\s+one\s+shall\s+be\s+(?:the\s+)?mayor\b/iu;
const VACANCY_OR_RESIDENCY =
  /\b(?:vacanc(?:y|ies)|unexpired|resided|resident|residency|domicile|inhabitant|qualified\s+elector\s+for|citizen\s+for|initial\s+terms?|first\s+election|draw\s+lots|by\s+lot)\b/iu;

const CHARTER_SECTION_HEADING =
  /\b(?:composition|number\s+of\s+members?|membership|organization\s+of\s+(?:the\s+)?(?:council|board)|(?:city|town|village|borough|common|county|municipal|metro(?:politan)?)\s+council|the\s+council|board\s+of\s+(?:(?:county\s+)?commissioners|supervisors|alder(?:m[ae]n|persons?)|trustees|select(?:m[ae]n|persons?))|governing\s+body|legislative\s+(?:body|branch|power)|terms?\s+of\s+office|term\s+limits?|election\s+and\s+terms?|elections?|salary|salaries|compensation|powers?\s+of\s+(?:the\s+)?(?:council|board|commission))\b/iu;
const QUORUM_ONLY_HEADING =
  /\b(?:quorum|order\s+of\s+business|rules\s+of\s+procedure|journal|minutes|reading\s+of\s+ordinances)\b/iu;

/** Priority of a charter search hit for full-section reading (higher is read first; 0 skips). */
export function charterHitPriority(hit: CharterSearchHit): number {
  const candidates = [
    ...charterCandidates(hit.text, 'municipal'),
    ...charterCandidates(hit.text, 'county'),
  ];
  if (
    candidates.some(
      (c) => c.field === 'body_size' || c.field === 'term_years' || c.field === 'arrangement',
    )
  ) {
    return 3;
  }
  if (candidates.length > 0) {
    return 2;
  }
  const header = `${hit.heading ?? ''} ${hit.citation}`.trim();
  if (
    header !== '' &&
    !OTHER_BODY.test(header) &&
    !QUORUM_ONLY_HEADING.test(header) &&
    CHARTER_SECTION_HEADING.test(header)
  ) {
    return 1;
  }
  return 0;
}

type Level = 'municipal' | 'county';

function aboutBody(sentence: string, level: Level): boolean {
  return BODY_WORDS[level].test(sentence) && !OTHER_BODY.test(sentence);
}

export type CharterCandidate =
  | { readonly field: 'body_size'; readonly value: number; readonly quote: string }
  | {
      readonly field: 'arrangement';
      readonly value: 'at_large' | 'by_district' | 'mixed';
      readonly quote: string;
    }
  | { readonly field: 'term_years'; readonly value: number; readonly quote: string }
  | { readonly field: 'term_limit_terms'; readonly value: number; readonly quote: string }
  | {
      readonly field: 'election_cycle';
      readonly value: { readonly parity: 'odd' | 'even' };
      readonly quote: string;
    }
  | { readonly field: 'full_time'; readonly value: boolean; readonly quote: string }
  | { readonly field: 'pay'; readonly value: CharterPay; readonly quote: string }
  | { readonly field: 'power'; readonly value: string; readonly quote: string };

const BODY_NAME = String.raw`(?:(?:city|town|village|borough|county|common|municipal|metropolitan|metro)\s+)?(?:council|board\s+of\s+(?:county\s+)?commissioners|board\s+of\s+supervisors|board\s+of\s+(?:mayor\s+and\s+)?alder(?:m[ae]n|persons?)|board\s+of\s+trustees|board\s+of\s+select(?:m[ae]n|persons?)|select\s*board|city\s+commission|county\s+commission|county\s+legislature|county\s+board|town\s+board|village\s+board|commissioners\s+court|parish\s+council|police\s+jury|quorum\s+court|borough\s+assembly|governing\s+body|legislative\s+body|city\s+board\s+of\s+directors)`;
const MEMBER_NOUN = String.raw`(?:members|council\s*members|councilmembers|council(?:l)?ors|council(?:m[ae]n|wom[ae]n|persons)|commissioners|supervisors|alder(?:m[ae]n|wom[ae]n|persons)|legislators|trustees|select(?:m[ae]n|wom[ae]n|persons)|directors|persons|seats)`;
const MEMBER_MOD = String.raw`(?:[a-z-]+,?\s+){0,3}?`;
const MAYOR_AND = String.raw`(?:(?:a|the)\s+mayor\s+and\s+)?`;

const COMPOSITION_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:the\s+)?${BODY_NAME}\b[^.;]{0,80}?\b(?:shall\s+(?:consist|be\s+composed|be\s+comprised|be\s+made\s+up|comprise)|consists|is\s+composed|is\s+comprised|is\s+made\s+up|comprises)\s+(?:(?:solely|entirely|exclusively)\s+)?of\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:the\s+)?${BODY_NAME}\b[^.;]{0,60}?\b(?:shall\s+have|has)\s+${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:there\s+(?:shall\s+be|is(?:\s+hereby\s+(?:created|established))?)|vested\s+in)\s+(?:a|the)\s+${BODY_NAME}\s+(?:(?:consisting|composed|comprised|made\s+up)\s+of|of)\s+${MAYOR_AND}${COUNT}\s+${MEMBER_MOD}${MEMBER_NOUN}\b`,
    'iu',
  ),
  new RegExp(String.raw`\b(?:a|the)\s+${COUNT}[- ]member\s+${BODY_NAME}\b`, 'iu'),
];

const AT_LARGE = /\bat[- ]large\b/iu;
const BY_DISTRICT =
  /\b(?:by|from|of|in)\s+(?:each\s+of\s+)?(?:the\s+)?(?:\w+\s+)?(?:(?:council|supervisorial|commissioner|single[- ]member)\s+)?(?:districts?|wards?)\b|\bdistrict\s+council\s*members?\b/iu;

const TERM_MOD = String.raw`(?:(?:regular|full|staggered|overlapping|concurrent)\s+){0,2}`;
const TERM_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:regular\s+)?terms?\s+(?:of\s+office\s+)?(?:of\s+[^.;]{0,80}?)?(?:shall\s+be|is|are)\s+(?:for\s+)?${COUNT}\s+years?\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\b(?:for|to|serv(?:e|es|ing)|elected\s+(?:for|to)|hold\s+office\s+for)\s+(?:an?\s+)?${TERM_MOD}terms?\s+of\s+${COUNT}\s+years?\b`,
    'iu',
  ),
  new RegExp(String.raw`\b${COUNT}[- ]year\s+${TERM_MOD}terms?\b`, 'iu'),
  new RegExp(
    String.raw`\b(?:shall\s+)?(?:serve|hold\s+office|be\s+elected)\s+for\s+(?:a\s+period\s+of\s+)?${COUNT}\s+years?\b`,
    'iu',
  ),
];

const TERM_CLAUSE_BREAK =
  /\s*;\s*|,?\s+(?:while|whereas)\s+|,?\s+and\s+(?=(?:the\s+)?(?:mayor|council|members?|alder|commissioner|supervisor|trustee|legislator|select))/iu;

const LIMIT_PATTERNS: readonly RegExp[] = [
  new RegExp(
    String.raw`\b(?:no|not|ineligible)\b[^.;]{0,140}?\bmore\s+than\s+${COUNT}\s+(?:(?:full|consecutive|successive|complete|elected|regular)\s+)*(?:(?:two|three|four|2|3|4)[- ]year\s+)?terms?\b`,
    'iu',
  ),
  new RegExp(
    String.raw`\blimited\s+to\s+${COUNT}\s+(?:(?:full|consecutive|successive|complete)\s+)*terms?\b`,
    'iu',
  ),
];
const ELECTED_OFFICERS = /\belected\s+(?:city|county|town)\s+(?:officers?|officials?)\b/iu;

const PARITY = /\b(odd|even)[- ]numbered\s+years?\b/giu;
const ELECTION_WORD = /\belect(?:ed|ion|ions)?\b/iu;

const FULL_OR_PART = /\b(full|part)[- ]time\b/iu;
const EMPLOYEE = /\bemployees?\b|\bstaff\b/iu;

const DOLLARS = /\$\s?(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{2}))?/gu;
const PAY_WORD = /\b(?:salary|salaries|compensation|compensated|stipend|paid|receive)\b/iu;
const PAY_EXCLUDED =
  /\b(?:not\s+(?:to\s+)?exceed|exceeding|maximum|up\s+to|no\s+more\s+than|less\s+than|at\s+least|minimum|bond|fine|penalty|contract|expend|appropriat\w*|increase|adjust\w*|expenses?|allowance|reimburs\w*)\b/iu;
const PERIODS: readonly (readonly [CharterPay['period'], RegExp])[] = [
  ['meeting', /\b(?:per|each|every|for\s+each(?:\s+regular)?)\s+(?:regular\s+)?meeting\b/iu],
  ['month', /\b(?:per\s+month|a\s+month|each\s+month|monthly)\b/iu],
  ['year', /\b(?:per\s+year|a\s+year|each\s+year|per\s+annum|annual(?:ly)?|yearly)\b/iu],
];

const POWER_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['zoning-land-use', /\bzon(?:ing|e|es)\b|\bland[- ]use\b|\bsubdivi(?:sion|sions|de)\b/iu],
  [
    'property-tax-levy',
    /\blev(?:y|ies|ied|ying)\b[^.;]{0,80}\btax(?:es)?\b|\btax(?:es)?\b[^.;]{0,40}\blev(?:y|ies|ied)\b/iu,
  ],
  ['tax-abatements', /\btax\s+(?:abatements?|exemptions?|incentives?)\b/iu],
  ['local-campaign-finance', /\bcampaign\s+(?:finance|contributions?|expenditures?)\b/iu],
  [
    'public-employee-bargaining',
    /\bcollective(?:ly)?\s+bargain\w*|\bmemorand(?:um|a)\s+of\s+understanding\b/iu,
  ],
  [
    'rent-tenant-rules',
    /\brent\s+(?:control|stabilization|regulation)\b|\btenant\s+protections?\b/iu,
  ],
  ['building-energy-codes', /\bbuilding\s+codes?\b|\benergy\s+codes?\b/iu],
  [
    'utility-rates',
    /\b(?:utility|water|sewer|electric(?:ity)?|electric\s+power)\s+(?:rates?|charges)\b/iu,
  ],
  [
    'local-wage-labor-standards',
    /\bminimum\s+wages?\b|\bprevailing\s+wages?\b|\bliving\s+wages?\b|\blabor\s+standards?\b/iu,
  ],
  ['public-health-programs', /\bpublic\s+health\b|\bboard\s+of\s+health\b/iu],
  [
    'local-transport-funding',
    /\bpublic\s+transit\b|\bpublic\s+transportation\b|\btransit\s+system\b/iu,
  ],
  [
    'police-jail-budget',
    /\bbudget\b[^.;]{0,120}\b(?:police|sheriff|jail)\b|\b(?:police|sheriff|jail)\b[^.;]{0,120}\bbudget\b/iu,
  ],
];
const AUTHORITY =
  /\b(?:powers?|authority|authorized|empowered|may|shall\s+(?:have|adopt|enact|levy|fix|set|establish|approve|provide|regulate))\b/iu;

function payOf(sentence: string): CharterPay | null {
  const amounts = [...sentence.matchAll(DOLLARS)];
  if (amounts.length !== 1 || PAY_EXCLUDED.test(sentence) || MAYOR.test(sentence)) {
    return null;
  }
  const amount = amounts[0];
  const whole = (amount?.[1] ?? '').replace(/,/gu, '');
  const cents = Number(`${whole}${(amount?.[2] ?? '').padEnd(2, '0')}`);
  const periods = PERIODS.filter(([, pattern]) => pattern.test(sentence));
  if (periods.length !== 1 || !Number.isSafeInteger(cents)) {
    return null;
  }
  const period = periods[0]?.[0] ?? 'year';
  const kind: CharterPay['kind'] = /\bstipend\b/iu.test(sentence)
    ? 'stipend'
    : period === 'meeting'
      ? 'per_meeting'
      : 'salary';
  return { kind, amount_cents: cents, period };
}

function extractBodySize(sentence: string): number | null {
  if (QUORUM_OR_VOTE.test(sentence) || MAYOR_INCLUDED.test(sentence)) return null;
  for (const pattern of COMPOSITION_PATTERNS) {
    const match = pattern.exec(sentence);
    if (match === null) continue;
    const size = countOf(match[1] ?? '', match[2]);
    if (size !== null && size >= 1 && size <= 200) return size;
  }
  return null;
}

function matchTermYears(text: string): number | null {
  for (const pattern of TERM_PATTERNS) {
    const match = pattern.exec(text);
    if (match === null) continue;
    const value = countOf(match[1] ?? '', match[2]);
    if (value !== null && value >= 1 && value <= 6) return value;
  }
  return null;
}

function extractTermYears(sentence: string, level: Level): number | null {
  if (VACANCY_OR_RESIDENCY.test(sentence)) return null;
  const targets = MAYOR.test(sentence)
    ? (() => {
        const clauses = sentence.split(TERM_CLAUSE_BREAK).map((part) => part.trim());
        const splitHasMultipleTerms =
          clauses.length > 1 && clauses.filter((part) => matchTermYears(part) !== null).length >= 2;
        if (!splitHasMultipleTerms) return [sentence];
        const bodyClauses = clauses.filter(
          (part) => BODY_WORDS[level].test(part) && !MAYOR.test(part),
        );
        return bodyClauses.length > 0 ? bodyClauses : [sentence];
      })()
    : [sentence];
  const years = new Set<number>();
  for (const target of targets) {
    const value = matchTermYears(target);
    if (value !== null) years.add(value);
  }
  return years.size === 1 ? ([...years][0] ?? null) : null;
}

/**
 * Every value one section states about its governing body, sentence by sentence, each with the
 * sentence as its quote. A sentence about another body (an advisory council, a planning
 * commission), an appointed body, or a transition (a calendar year) states nothing here.
 */
export function charterCandidates(body: string, level: Level): readonly CharterCandidate[] {
  const out: CharterCandidate[] = [];
  for (const sentence of sentencesOf(body)) {
    if (sentence.length > 2000 || !aboutBody(sentence, level)) {
      continue;
    }
    const appointed = APPOINTED.test(sentence);
    const transition = CALENDAR_YEAR.test(sentence);

    const size = appointed ? null : extractBodySize(sentence);
    const composes = size !== null;
    if (composes) {
      out.push({ field: 'body_size', value: size, quote: sentence });
    }
    // How the members are elected: from the composition sentence (unless a mayor's own election
    // is named alongside it), or from a sentence that elects them and names no mayor.
    const elects =
      ELECTION_WORD.test(sentence) && !appointed && !transition && !MAYOR.test(sentence);
    if ((composes && !MAYOR.test(sentence)) || elects) {
      const atLarge = AT_LARGE.test(sentence);
      const byDistrict = BY_DISTRICT.test(sentence);
      if (atLarge || byDistrict) {
        out.push({
          field: 'arrangement',
          value: atLarge && byDistrict ? 'mixed' : atLarge ? 'at_large' : 'by_district',
          quote: sentence,
        });
      }
    }

    if (!appointed && !transition) {
      const years = extractTermYears(sentence, level);
      if (years !== null) {
        out.push({ field: 'term_years', value: years, quote: sentence });
      }
    }

    const mayorOnly = MAYOR.test(sentence) && !BODY_WORDS[level].test(sentence.replace(MAYOR, ''));
    if (!mayorOnly && (BODY_WORDS[level].test(sentence) || ELECTED_OFFICERS.test(sentence))) {
      for (const pattern of LIMIT_PATTERNS) {
        const limit = pattern.exec(sentence);
        const terms = limit === null ? null : countOf(limit[1] ?? '', limit[2]);
        if (terms !== null && terms >= 1 && terms <= 10) {
          out.push({ field: 'term_limit_terms', value: terms, quote: sentence });
          break;
        }
      }
    }

    if (ELECTION_WORD.test(sentence) && !appointed) {
      const parities = new Set([...sentence.matchAll(PARITY)].map((m) => m[1]?.toLowerCase()));
      if (parities.size === 1) {
        const parity = parities.has('odd') ? 'odd' : 'even';
        out.push({ field: 'election_cycle', value: { parity }, quote: sentence });
      }
    }

    const fullPart = FULL_OR_PART.exec(sentence);
    if (fullPart !== null && !EMPLOYEE.test(sentence) && !MAYOR.test(sentence)) {
      out.push({
        field: 'full_time',
        value: (fullPart[1] ?? '').toLowerCase() === 'full',
        quote: sentence,
      });
    }

    if (PAY_WORD.test(sentence)) {
      const pay = payOf(sentence);
      if (pay !== null) {
        out.push({ field: 'pay', value: pay, quote: sentence });
      }
    }

    if (AUTHORITY.test(sentence) && !appointed) {
      for (const [power, pattern] of POWER_PATTERNS) {
        if (pattern.test(sentence)) {
          out.push({ field: 'power', value: power, quote: sentence });
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Grounding.

export type CharterProof = Omit<CharterValue<unknown>, 'value'>;

/** The section's official source: the first https URL Corpus Law's provenance names, or null. */
export function officialSourceUrl(node: CorpusLawNode): string | null {
  for (const source of node.provenance) {
    if (source.officialUrl !== null && SafeUrlSchema.safeParse(source.officialUrl).success) {
      return source.officialUrl;
    }
  }
  return null;
}

/** True when the quote, as written, states the candidate's value (D-286 rule 3). */
export function charterValueInQuote(candidate: CharterCandidate): boolean {
  const { quote } = candidate;
  switch (candidate.field) {
    case 'body_size':
      return valueInQuote('body_size', candidate.value, quote);
    case 'term_limit_terms':
      return valueInQuote('body_size', candidate.value, quote) && /\bterms?\b/iu.test(quote);
    case 'term_years':
      return valueInQuote('term_years', candidate.value, quote) && /\byears?\b/iu.test(quote);
    case 'arrangement':
      return candidate.value === 'mixed'
        ? AT_LARGE.test(quote) && BY_DISTRICT.test(quote)
        : candidate.value === 'at_large'
          ? AT_LARGE.test(quote)
          : BY_DISTRICT.test(quote);
    case 'election_cycle':
      return new RegExp(String.raw`\b${candidate.value.parity}[- ]numbered\s+years?\b`, 'iu').test(
        quote,
      );
    case 'full_time':
      return valueInQuote('full_time', candidate.value, quote);
    case 'pay':
      return (
        valueInQuote('pay_amount', candidate.value.amount_cents, quote) &&
        valueInQuote('pay_period', candidate.value.period, quote)
      );
    case 'power': {
      const pattern = POWER_PATTERNS.find(([power]) => power === candidate.value)?.[1];
      return pattern !== undefined && pattern.test(quote);
    }
  }
}

export type GroundedCharterValue =
  | { readonly kept: true; readonly proof: CharterProof }
  | { readonly kept: false; readonly reason: Exclude<CharterDropReason, 'conflict'> };

/**
 * A candidate's proof when it holds: the section names an official https source, the quote is in
 * the section's text (PIPE-grounding, no fuzzy matching) and the quote states the value.
 */
export function groundCharterValue(
  candidate: CharterCandidate,
  node: CorpusLawNode,
  keys: TextKeys,
): GroundedCharterValue {
  const sourceUrl = officialSourceUrl(node);
  if (sourceUrl === null) {
    return { kept: false, reason: 'no_official_url' };
  }
  if (!isQuoteGrounded(candidate.quote, keys)) {
    return { kept: false, reason: 'not_grounded' };
  }
  if (!charterValueInQuote(candidate)) {
    return { kept: false, reason: 'value_not_in_quote' };
  }
  return {
    kept: true,
    proof: {
      source_url: sourceUrl,
      quote: candidate.quote,
      citation: node.citation ?? node.codeBody?.abbreviation ?? node.nodeId,
      node_id: node.nodeId,
      as_of: node.asOf.date,
      as_of_basis: node.asOf.basis,
    },
  };
}

/** The national default relevance of each power for each office type (data/relevance-defaults.yaml). */
export type RelevanceDefaults = Readonly<Record<string, Readonly<Record<string, number>>>>;

export function officeTypeOfLevel(level: Level): CharterOfficeType {
  return level === 'county' ? 'county-commission' : 'city-council';
}

type Collected = {
  readonly fields: Map<CharterField, { value: unknown; proof: CharterProof }[]>;
  readonly powers: Map<string, CharterProof>;
  readonly dropped: Record<CharterDropReason, number>;
};

function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Grounds every candidate of one section and adds the kept ones. */
function collectNode(node: CorpusLawNode, level: Level, into: Collected): void {
  const body = node.bodyText ?? '';
  const keys = textKeys(body);
  for (const candidate of charterCandidates(body, level)) {
    const grounded = groundCharterValue(candidate, node, keys);
    if (!grounded.kept) {
      into.dropped[grounded.reason] += 1;
      continue;
    }
    if (candidate.field === 'power') {
      if (!into.powers.has(candidate.value)) {
        into.powers.set(candidate.value, grounded.proof);
      }
      continue;
    }
    const list = into.fields.get(candidate.field) ?? [];
    list.push({ value: candidate.value, proof: grounded.proof });
    into.fields.set(candidate.field, list);
  }
}

/**
 * The charter's fields from the grounded values: a field whose values all agree takes the first
 * (in reading order); a field two sections state differently stays null and counts a conflict.
 */
export function decideFields(
  values: ReadonlyMap<CharterField, readonly { value: unknown; proof: CharterProof }[]>,
  dropped: Record<CharterDropReason, number>,
): CharterFields {
  const fields: Record<CharterField, unknown> = emptyFields();
  for (const field of CHARTER_FIELDS) {
    const list = values.get(field) ?? [];
    const first = list[0];
    if (first === undefined) {
      continue;
    }
    if (list.some((entry) => !sameValue(entry.value, first.value))) {
      dropped.conflict += 1;
      continue;
    }
    fields[field] = { value: first.value, ...first.proof };
  }
  return CharterFieldsSchema.parse(fields);
}

// ---------------------------------------------------------------------------------------------
// The paced pass.

export type CharterPassInput = {
  readonly client: CorpusLawClient;
  readonly states: ReadonlySet<string> | 'all';
  /** The records of the last run (every state's), kept unless read again. */
  readonly previous: readonly CharterRecord[];
  readonly now: Date;
  /** The calls this run may spend; CHARTER_RUN_CALL_BUDGET when absent. */
  readonly maxCalls?: number;
  readonly relevance: RelevanceDefaults;
  readonly log: Logger;
};

export type CharterPassCounts = {
  due: number;
  read: number;
  hydrated: number;
  no_charter: number;
  skipped_failed: number;
  calls: number;
};

export type CharterPassStop =
  'budget' | Extract<CorpusLawFailure['kind'], 'no_key' | 'cap' | 'stopped'>;

export type CharterPassResult = {
  /** Every record: the ones read in this run and the previous ones of every other charter. */
  readonly records: readonly CharterRecord[];
  readonly counts: CharterPassCounts;
  /** Why the run stopped before every due charter was read; null when it read them all. */
  readonly stopped: CharterPassStop | null;
};

const DAY_MS = 86_400_000;

/**
 * The charters due in this run, in order: those never read (in listing order), then those read
 * CHARTER_RECHECK_DAYS ago or more, oldest first.
 */
export function dueCharters(
  states: ReadonlySet<string> | 'all',
  previous: readonly CharterRecord[],
  now: Date,
): readonly CharterJurisdiction[] {
  const last = new Map(previous.map((record) => [record.jurisdiction, record]));
  const never: CharterJurisdiction[] = [];
  const stale: { at: string; jurisdiction: CharterJurisdiction }[] = [];
  for (const jurisdiction of charterJurisdictions(states)) {
    const prev = last.get(jurisdiction.code);
    if (prev === undefined) {
      never.push(jurisdiction);
    } else {
      const recheckDays =
        prev.status === 'hydrated' && prev.level === null
          ? CHARTER_EMPTY_RECHECK_DAYS
          : CHARTER_RECHECK_DAYS;
      if (now.getTime() - Date.parse(prev.read_at) >= recheckDays * DAY_MS) {
        stale.push({ at: prev.read_at, jurisdiction });
      }
    }
  }
  stale.sort((a, b) => a.at.localeCompare(b.at));
  return [...never, ...stale.map((entry) => entry.jurisdiction)];
}

type Halt = { readonly halt: CharterPassStop };
type Skip = { readonly skip: true };

function failureOf(answer: CorpusLawFailure): Halt | Skip {
  switch (answer.kind) {
    case 'no_key':
    case 'cap':
    case 'stopped':
      return { halt: answer.kind };
    case 'refused':
    case 'failed':
    case 'invalid':
      return { skip: true };
  }
}

/** Reads one charter: its searches, then the sections that state something, in full. */
async function readCharter(
  input: CharterPassInput,
  jurisdiction: CharterJurisdiction,
): Promise<{ record: CharterRecord } | Halt | Skip> {
  const nodes = new Map<string, CorpusLawNode | null>();
  const hits: CharterSearchHit[] = [];
  let calls = 0;
  for (const query of CHARTER_QUERIES) {
    const answer = await input.client.search({
      query,
      jurisdiction: jurisdiction.code,
      limit: CHARTER_SEARCH_LIMIT,
    });
    calls += 1;
    if (answer.kind !== 'ok') {
      return failureOf(answer);
    }
    for (const hit of parseSearchHits(answer.value.text)) {
      if (isCharterHit(hit) && !hits.some((seen) => seen.nodeId === hit.nodeId)) {
        hits.push(hit);
      }
    }
  }
  const readAt = input.now.toISOString();
  const base = {
    state: jurisdiction.state,
    jurisdiction: jurisdiction.code,
    read_at: readAt,
    fields: emptyFields(),
    powers: [],
    dropped: { no_official_url: 0, not_grounded: 0, value_not_in_quote: 0, conflict: 0 },
  };
  if (hits.length === 0) {
    return {
      record: {
        ...base,
        status: 'no_charter',
        calls,
        jurisdiction_name: null,
        level: null,
        office_type: null,
        code_body: null,
      },
    };
  }
  // A result's text is a truncated excerpt of its section: prioritize hits whose snippet states
  // body size / term / arrangement, then other candidate fields, then headings that name council
  // composition, terms, election, compensation, or powers, capped at CHARTER_MAX_NODES.
  const prioritized = hits
    .map((hit, index) => ({ hit, index, priority: charterHitPriority(hit) }))
    .filter((entry) => entry.priority > 0)
    .sort((a, b) => b.priority - a.priority || a.index - b.index);
  for (const { hit } of prioritized) {
    if (nodes.size >= CHARTER_MAX_NODES) {
      break;
    }
    const answer = await input.client.getNode(hit.nodeId);
    calls += 1;
    if (answer.kind !== 'ok') {
      const failure = failureOf(answer);
      if ('halt' in failure) {
        return failure;
      }
      nodes.set(hit.nodeId, null);
      continue;
    }
    nodes.set(hit.nodeId, answer.value);
  }
  const read = [...nodes.values()].filter(
    (node): node is CorpusLawNode =>
      node !== null && isCharterNode(node) && (node.status === null || node.status === 'in_effect'),
  );
  const first = read[0];
  const rawLevel = first?.jurisdiction?.level.toLowerCase();
  const level: Level | null =
    rawLevel === 'county'
      ? 'county'
      : rawLevel === 'municipal' ||
          rawLevel === 'city' ||
          rawLevel === 'town' ||
          rawLevel === 'village' ||
          rawLevel === 'borough'
        ? 'municipal'
        : null;
  const collected: Collected = {
    fields: new Map(),
    powers: new Map(),
    dropped: { ...base.dropped },
  };
  if (level !== null) {
    for (const node of read) {
      collectNode(node, level, collected);
    }
  }
  const officeType = level === null ? null : officeTypeOfLevel(level);
  const defaults = officeType === null ? {} : (input.relevance[officeType] ?? {});
  const powers: CharterPower[] = [];
  for (const [power, proof] of collected.powers) {
    const relevance = defaults[power];
    if (relevance !== undefined && powers.length < 20) {
      powers.push({ power, relevance, ...proof });
    }
  }
  const fields = decideFields(collected.fields, collected.dropped);
  return {
    record: CharterRecordSchema.parse({
      ...base,
      status: 'hydrated',
      calls,
      jurisdiction_name: first?.jurisdiction?.name ?? hits[0]?.jurisdictionName ?? null,
      level,
      office_type: officeType,
      code_body: first?.codeBody?.name ?? hits[0]?.codeBody ?? null,
      fields,
      powers,
      dropped: collected.dropped,
    }),
  };
}

/**
 * One paced pass over the charters of the states in scope. Without CORPUS_LAW_KEY the client
 * makes no request and the pass stops at once, keeping every previous record (OI-corpus-key-ci).
 */
export async function hydrateCharters(input: CharterPassInput): Promise<CharterPassResult> {
  const budget = input.maxCalls ?? CHARTER_RUN_CALL_BUDGET;
  const due = dueCharters(input.states, input.previous, input.now);
  const counts: CharterPassCounts = {
    due: due.length,
    read: 0,
    hydrated: 0,
    no_charter: 0,
    skipped_failed: 0,
    calls: 0,
  };
  const fresh = new Map<string, CharterRecord>();
  let stopped: CharterPassStop | null = null;
  for (const jurisdiction of due) {
    if (budget - counts.calls < CHARTER_MAX_CALLS) {
      stopped = 'budget';
      break;
    }
    const outcome = await readCharter(input, jurisdiction);
    if ('halt' in outcome) {
      stopped = outcome.halt;
      break;
    }
    if ('skip' in outcome) {
      counts.skipped_failed += 1;
      input.log.info('corpus_charters.skipped', { jurisdiction: jurisdiction.code });
      continue;
    }
    const { record } = outcome;
    counts.read += 1;
    counts.calls += record.calls;
    counts[record.status] += 1;
    fresh.set(record.jurisdiction, record);
    input.log.info('corpus_charters.read', {
      jurisdiction: record.jurisdiction,
      status: record.status,
      calls: record.calls,
      fields: CHARTER_FIELDS.filter((field) => record.fields[field] !== null).length,
      powers: record.powers.length,
    });
  }
  const records = [
    ...input.previous.filter((record) => !fresh.has(record.jurisdiction)),
    ...fresh.values(),
  ].sort((a, b) => a.jurisdiction.localeCompare(b.jurisdiction));
  input.log.info('corpus_charters.done', { ...counts, stopped });
  return { records, counts, stopped };
}

/** The records of one state, for its stage file. */
export function recordsOfState(
  records: readonly CharterRecord[],
  state: string,
): readonly CharterRecord[] {
  return records.filter((record) => record.state === state);
}

// ---------------------------------------------------------------------------------------------
// The unit a charter belongs to.

export type CharterUnit = {
  readonly key: string;
  /** The listing's name, as `Los Angeles city` or `Montgomery County`. */
  readonly name: string;
  readonly kind: 'county' | 'city' | 'township' | 'school_district' | 'special_district';
};

export type CharterUnitMatch =
  | { readonly kind: 'matched'; readonly unitKey: string }
  | { readonly kind: 'unmatched'; readonly reason: 'no_name' | 'no_unit' | 'ambiguous' };

const PLACE_PREFIX =
  /^(?:the\s+)?(?:city\s+and\s+county|city\s+and\s+borough|unified\s+government|consolidated\s+government|metropolitan\s+government|home\s+rule\s+(?:city|municipality)|charter\s+(?:city|township)|city|town|village|borough|township|county|municipality)\s+of\s+/u;
const PLACE_SUFFIX =
  /\s+(?:\(balance\)|city\s+and\s+borough|urban\s+county(?:\s+government)?|charter\s+(?:city|township)|home\s+rule\s+(?:city|municipality)|consolidated\s+government|unified\s+government|metropolitan\s+government|metro\s+government|city|town|village|borough|township|county|municipality|parish)$/u;

/** A place name as a key: no `City of`, no trailing `city` or `County`, `Saint` as `st`. */
export function placeKey(name: string): string {
  let key = name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/,\s*[a-z]{2}$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  key = key.replace(PLACE_PREFIX, '');
  for (let i = 0; i < 3 && PLACE_SUFFIX.test(key); i += 1) {
    key = key.replace(PLACE_SUFFIX, '');
  }
  return key
    .replace(/\bsaint\b/gu, 'st')
    .replace(/\bfort\b/gu, 'ft')
    .replace(/[^a-z0-9]/gu, '');
}

function explicitMunicipalKind(
  record: Pick<CharterRecord, 'jurisdiction_name' | 'code_body'>,
  key: string,
): 'city' | 'township' | null {
  const fromText = (raw: string | null): 'city' | 'township' | null => {
    if (raw === null) return null;
    const norm = raw.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
    const isCity =
      /\b(?:city\s+of\b|city\s+charter\b|\bcharter\s+of\s+(?:the\s+)?city\b|\bcity$)/u.test(norm);
    const isTownship =
      /\b(?:(?:charter\s+)?township\s+of\b|town\s+of\b|(?:town|township)\s+charter\b|\bcharter\s+of\s+(?:the\s+)?(?:town|township)\b|\b(?:charter\s+)?township$|\btown$)/u.test(
        norm,
      );
    if (isCity && !isTownship) return 'city';
    if (isTownship && !isCity) return 'township';
    return null;
  };
  const byName = fromText(record.jurisdiction_name);
  if (byName !== null) return byName;
  if (record.code_body !== null) {
    const bodyDigits = record.code_body
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/\bsaint\b/gu, 'st')
      .replace(/\bfort\b/gu, 'ft')
      .replace(/[^a-z0-9]/gu, '');
    if (key !== '' && bodyDigits.includes(key)) {
      return fromText(record.code_body);
    }
  }
  return null;
}

/**
 * The unit of the charter's state whose name and kind are the charter's, when exactly one is: a
 * county charter belongs to a county, a municipal one to a city or township. Never a guess.
 */
export function matchCharterUnit(
  record: CharterRecord,
  units: readonly CharterUnit[],
): CharterUnitMatch {
  if (record.jurisdiction_name === null || record.level === null) {
    return { kind: 'unmatched', reason: 'no_name' };
  }
  const key = placeKey(record.jurisdiction_name);
  const kinds: readonly CharterUnit['kind'][] =
    record.level === 'county' ? ['county'] : ['city', 'township'];
  const found = units.filter((unit) => kinds.includes(unit.kind) && placeKey(unit.name) === key);
  if (found.length === 1 && found[0] !== undefined) {
    return { kind: 'matched', unitKey: found[0].key };
  }
  if (found.length > 1 && record.level === 'municipal') {
    const wanted = explicitMunicipalKind(record, key);
    if (wanted !== null) {
      const narrowed = found.filter((unit) => unit.kind === wanted);
      if (narrowed.length === 1 && narrowed[0] !== undefined) {
        return { kind: 'matched', unitKey: narrowed[0].key };
      }
    }
  }
  return { kind: 'unmatched', reason: found.length === 0 ? 'no_unit' : 'ambiguous' };
}

// ---------------------------------------------------------------------------------------------
// Placeholder replacement.

/** The office columns a charter can state. */
export type CharterOfficeTarget = Pick<
  BOffice,
  | 'office_type_id'
  | 'placeholder'
  | 'seats'
  | 'body_size'
  | 'term_years'
  | 'term_limit_terms'
  | 'full_time'
  | 'pay_kind'
  | 'pay_amount_cents'
  | 'pay_period'
  | 'pay_annual_cents'
  | 'field_meta'
>;

type PatchColumns = Pick<
  BOffice,
  | 'placeholder'
  | 'seats'
  | 'body_size'
  | 'term_years'
  | 'term_limit_terms'
  | 'full_time'
  | 'pay_kind'
  | 'pay_amount_cents'
  | 'pay_period'
  | 'pay_annual_cents'
>;

export type CharterConflict = {
  readonly column: keyof PatchColumns;
  readonly office_value: unknown;
  readonly charter_value: unknown;
};

export type CharterPatch =
  | {
      readonly action: 'replace' | 'fill';
      readonly set: Partial<PatchColumns>;
      readonly field_meta: Readonly<Record<string, FieldMetaRow>>;
      readonly conflicts: readonly CharterConflict[];
    }
  | {
      readonly action: 'none';
      readonly reason: 'not_hydrated' | 'office_type' | 'no_body_size' | 'nothing_new';
      readonly conflicts: readonly CharterConflict[];
    };

/** The `field_meta` entry of a charter value: one grounded source, so medium (PIPE-confidence). */
export function charterFieldMeta(proof: CharterProof, checkedAt: string): FieldMetaRow {
  return FieldMetaRowSchema.parse({
    source_url: proof.source_url,
    quote: proof.quote,
    confidence: 'medium',
    checked_at: checkedAt,
    rule_citation: proof.citation,
  });
}

function proofOf(value: CharterValue<unknown>): CharterProof {
  return {
    source_url: value.source_url,
    quote: value.quote,
    citation: value.citation,
    node_id: value.node_id,
    as_of: value.as_of,
    as_of_basis: value.as_of_basis,
  };
}

/** The columns the charter states, each with the proof of the value it comes from. */
function charterColumns(
  fields: CharterFields,
): readonly { column: keyof PatchColumns; value: unknown; proof: CharterProof }[] {
  const out: { column: keyof PatchColumns; value: unknown; proof: CharterProof }[] = [];
  if (fields.body_size !== null) {
    out.push({
      column: 'body_size',
      value: fields.body_size.value,
      proof: proofOf(fields.body_size),
    });
  }
  if (fields.term_years !== null) {
    out.push({
      column: 'term_years',
      value: fields.term_years.value,
      proof: proofOf(fields.term_years),
    });
  }
  if (fields.term_limit_terms !== null) {
    out.push({
      column: 'term_limit_terms',
      value: fields.term_limit_terms.value,
      proof: proofOf(fields.term_limit_terms),
    });
  }
  if (fields.full_time !== null) {
    out.push({
      column: 'full_time',
      value: fields.full_time.value,
      proof: proofOf(fields.full_time),
    });
  }
  if (fields.pay !== null) {
    const pay = fields.pay.value;
    const proof = proofOf(fields.pay);
    out.push({ column: 'pay_kind', value: pay.kind, proof });
    out.push({ column: 'pay_amount_cents', value: pay.amount_cents, proof });
    out.push({ column: 'pay_period', value: pay.period, proof });
    const annual =
      pay.period === 'year'
        ? pay.amount_cents
        : pay.period === 'month'
          ? pay.amount_cents * 12
          : null;
    if (annual !== null) {
      out.push({ column: 'pay_annual_cents', value: annual, proof });
    }
  }
  return out;
}

/**
 * What a charter changes on one office of its unit:
 * - a placeholder office of the charter's office type is replaced (no longer a placeholder) when
 *   the charter states the body's size: its seats and body size are that size, and every other
 *   value the charter states is set; without a stated size it stays a placeholder;
 * - any other office of that type keeps every value it has: the charter fills only the columns
 *   it leaves null (never its seat count), and a different value is listed as a conflict;
 * - an office of another type, or a charter not hydrated, is left alone.
 * Each value set carries its proof in `field_meta`, checked at the record's read time.
 */
export function charterOfficePatch(
  office: CharterOfficeTarget,
  record: CharterRecord,
): CharterPatch {
  if (record.status !== 'hydrated' || record.office_type === null) {
    return { action: 'none', reason: 'not_hydrated', conflicts: [] };
  }
  if (office.office_type_id !== record.office_type) {
    return { action: 'none', reason: 'office_type', conflicts: [] };
  }
  const columns = charterColumns(record.fields);
  const set: Partial<Record<keyof PatchColumns, unknown>> = {};
  const meta: Record<string, FieldMetaRow> = {};
  const conflicts: CharterConflict[] = [];
  if (office.placeholder) {
    const size = record.fields.body_size;
    if (size === null) {
      return { action: 'none', reason: 'no_body_size', conflicts: [] };
    }
    set.placeholder = false;
    set.seats = size.value;
    meta.seats = charterFieldMeta(proofOf(size), record.read_at);
    for (const { column, value, proof } of columns) {
      set[column] = value;
      meta[column] = charterFieldMeta(proof, record.read_at);
    }
    return {
      action: 'replace',
      set: set as Partial<PatchColumns>,
      field_meta: meta,
      conflicts,
    };
  }
  for (const { column, value, proof } of columns) {
    const current = office[column];
    if (current === null && office.field_meta[column] === undefined) {
      set[column] = value;
      meta[column] = charterFieldMeta(proof, record.read_at);
    } else if (current !== null && !sameValue(current, value)) {
      conflicts.push({ column, office_value: current, charter_value: value });
    }
  }
  if (Object.keys(set).length === 0) {
    return { action: 'none', reason: 'nothing_new', conflicts };
  }
  return { action: 'fill', set: set as Partial<PatchColumns>, field_meta: meta, conflicts };
}
