// The words of a source as a value: how they begin, and where their first sentence ends.

/** Short forms after which a sentence goes on, so their stop is not the end of one. */
const SHORT_FORMS: ReadonlySet<string> = new Set(
  // Months and days.
  (
    'jan feb mar apr jun jul aug sep sept oct nov dec mon tue tues wed thu thur thurs fri sat sun ' +
    // Laws and their parts.
    'admin ann app appx art arts cf ch chs cl cls const ex exh fig gen leg no nos ord ords par ' +
    'para paras pp pt pts pub reg regs res rev sch sec secs sess stat stats stt subch subd subds ' +
    'subdiv subpt subs subsec supp tit vol ' +
    // Offices, titles and bodies.
    'adm assn assoc asst atty attys aux bd brig bros capt cmdr cmte co col comm comp commr corp cpl dep ' +
    'dept depts dir dist div elec esq exec gov govt hon hosp inc insp intl jr jud lt ltd maj mfg mgr ' +
    'mbr mr mrs ms msgr mun muni natl pres prof rep reps ret sen sens sgt spec sr supt supv treas twp twps univ ' +
    'v vs ' +
    // Places and addresses.
    'apt ave blk bldg blvd cir cnty ct cty dr est expy ext fl ft hts hwy jct la ln mt mtn pk pkwy pl ' +
    'plz rd rm rte sq st sta ste ter terr tpk tr trl vlg ' +
    // States.
    'ala ariz ark cal calif colo conn del fla ga haw ia ida ill ind kan kans ky mass md me mich minn ' +
    'miss mo mont neb nebr nev okla ore pa penn tenn tex va vt wash wis wisc wyo ' +
    // Other words.
    'approx avg eff eg est etc ext ie incl max min misc tel temp'
  ).split(' '),
);

/** A capitalised word this short may be a short form nobody listed ("Eff."), so its stop ends nothing. */
const SHORT_CAPITALISED = /^\p{Lu}\p{L}{0,4}$/u;

/** Words by which what follows changes what was said: a rest that has one is never left out. */
const CONDITION =
  /(?<![\p{L}\p{N}])(?:unless|except|excepting|excluding|exception|exceptions|if|for an?|for those|however|only|but|provided|until|when|otherwise|instead|subject to|not)(?![\p{L}\p{N}])/iu;

/** How a sentence begins that says who files elsewhere, or adds to the place before it. */
const ELSEWHERE =
  /(?:^|[.!?]["”')\]]*)\s*["“'(]*(?:For|In|Where|Or|Candidates)(?!\p{L})|file with/iu;

/**
 * The text with a capital at its start, where its first word is written in small letters. A word
 * with a capital of its own ("eFiling") is left as its owner writes it.
 */
export function capitalized(text: string): string {
  return /^\p{Ll}+(?!\p{L})/u.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text;
}

/** The end of the first sentence of a text; null where it holds one, or where its end is not sure. */
function endOfFirst(text: string): number | null {
  for (const stop of text.matchAll(/([\p{L}\d.]*)[.!?]["”')\]]*(?=\s+["“'(]?[\p{Lu}\d])/gu)) {
    const word = stop[1] ?? '';
    // An initial or a run of them ("U.S."), a short form, or the number of a list's first item.
    const goesOn =
      /(?:^|\.)\p{L}$/u.test(word) ||
      SHORT_FORMS.has(word.toLowerCase()) ||
      (stop[0].startsWith('.', word.length) && SHORT_CAPITALISED.test(word)) ||
      (stop.index === 0 && /^\d+$/.test(word));
    if (!goesOn) {
      return stop.index + stop[0].length;
    }
  }
  return null;
}

/**
 * The first sentence of a text; the whole text where it holds one, where its end is not sure, and
 * where the rest puts a condition on it or names another place.
 */
export function firstSentence(text: string): string {
  const end = endOfFirst(text);
  const rest = end === null ? '' : text.slice(end);
  return end === null || CONDITION.test(rest) || ELSEWHERE.test(rest) ? text : text.slice(0, end);
}
