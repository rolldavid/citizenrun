import {
  OFFICIAL_HOST,
  SHARED_HOSTS,
  siteOf,
  isWithin,
  sharedHostOf,
  sourceOf,
} from './contact-hosts.ts';
import type { HostUnit } from './contact-hosts.ts';
import { STATE_NAMES, plainText } from './contact-text.ts';
import { isKnownWord } from './known-words.ts';

// The page an answer for a seat without a name stands on (B-offices `unnamed_seats`). It is linked only
// where neither the site nor the address can be a person's: a page of a government or of a publisher of
// laws and results, whose host and path hold no word that is not known. A host that can hold a name is
// not shown either.

/** The publishers of laws, minutes and results that governments use. */
const PUBLISHERS: readonly string[] = `clarityelections.com enr-scvotes.org electionreporting.com
  enhancedvoting.com municode.com amlegal.com ecode360.com codepublishing.com generalcode.com
  qcode.us sterlingcodifiers.com legistar.com granicus.com boarddocs.com civicclerk.com civicweb.net
  novusagenda.com iqm2.com primegov.com justia.com oyez.org gosbd.org voterfocus.com arcgis.com`
  .trim()
  .split(/\s+/);

/** The words of addresses that say which page it is and never who. */
const ADDRESS_WORDS: ReadonlySet<string> = new Set(
  `http https www web html htm shtml xhtml asp aspx php jsp cfm pdf doc docx xls xlsx csv xml json txt rtf
  jpg jpeg png gif tif tiff zip index default home main page pages node view viewer display download
  downloads upload uploads media getmedia image images img asset assets static storage content contents
  wp doc docs documents documentcenter showdocument showpublisheddocument displayfile getfile viewfile
  archive archives adid library folder folders blob blobs dam globalassets portals public
  site sites default sitefinity media center centers modules module mod components component option com
  category categories tag tags item items itemid sort order offset limit query search filter keyword keywords action method func function cmd get post show open print
  preview detail details info data dataset feed rss calendar event events news newsflash newsroom press
  release releases announcement announcements bulletin alert alerts blog topic topics faq faqs guide
  packet packets handout handouts transcript video audio stream clip player recording webcast
  enr esr sovc rpt gems nov2024 results resultsummary electionresults elections electionresult voterinfo
  mcl rcw nrs ors ocga cga ilcs revisor codified codebook toc cite cites objectname chap statute
  statutesrules idstat txt cencode usmac transforms release law leg legis bills legislation
  specimen wide insert canvas soe lieu specials countywide api xcode vacode faces codes display num
  start ars chap chapt sect asec title basis mca crs krs tca rsa olls usc edn pbo twn vil gov key race races
  layout web weblink docid dbid repo electronic pub text statutes current resources resource manual manuals
  cumulative precinct canvass gen rov ems xml minutes combined cast casting accumulated past only up
  returns grand stat stats app apps portal client clients files voterfiles printed page pdfs cms new
  updated corrected amended signed scan scanned copy rev version ver summary detailed overview generals
  gubernatorial presidential midterm consolidated municipal municipals official officials offical muncipal
  vill twps boros unoffical pct pcts nonpartisan write ins tabulation tabulated turnout report reporting object enacted complete compress live edition reg cert included overall data statement elect
  election local statewide cancel acclamation edit file attachments final summary officeholders returns`
    .trim()
    .split(/\s+/),
);

/** The words of two letters an address usually has. Any other can be a last name, as "Ma" can. */
const SHORT_WORDS: ReadonlySet<string> = new Set([
  ...'of to in on at by no id en us or as is wp ed gc lg gs vr ii iv vi ix xv xx'.split(' '),
  ...Object.keys(STATE_NAMES)
    .map((code) => code.toLowerCase())
    .filter((code) => code !== 'ma'),
]);

/** A number, an id or a day in an address: "5123", "eb9d7cf8-04b4-4042-b843-22adc0876220", "t1409". */
const IDS = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b|\b(?=[a-f]*\d)[0-9a-f]{8,}\b/gi;

/** The words of an address, one that was joined by its capitals taken apart: "PublicNotice_May.pdf". */
function wordsOfAddress(text: string): string[] {
  let read: string;
  try {
    read = decodeURIComponent(text.replaceAll('+', ' '));
  } catch {
    read = text;
  }
  return read
    .replace(IDS, ' ')
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
    .split(/[^\p{L}\p{M}]+/u)
    .filter((word) => word !== '');
}

/** The ends a government's name has in its host: "wrencountypa", "townofwrennc". */
const HOST_ENDS =
  `county co city town township twp village borough boro parish of the gov schools school
  district usa us`
    .trim()
    .split(/\s+/);

/** Whether the name of a host is its place's and nothing else: "wrencountypa.org", "townofwren.com". */
function isNamedForPlace(host: string, own: ReadonlySet<string>, state: string | null): boolean {
  const name = host.replace(/^www\d?\./, '').replace(/\.[a-z]+$/, '');
  const core = [...own].filter((word) => word.length > 2 && !HOST_ENDS.includes(word));
  const ends = [...HOST_ENDS, ...(state === null ? [] : [state.toLowerCase()])];
  const isMadeOf = (rest: string, parts: { place: boolean; end: boolean }): boolean =>
    rest === ''
      ? parts.place && parts.end
      : core.some(
          (word) =>
            rest.startsWith(word) && isMadeOf(rest.slice(word.length), { ...parts, place: true }),
        ) ||
        ends.some(
          (word) =>
            rest.startsWith(word) && isMadeOf(rest.slice(word.length), { ...parts, end: true }),
        );
  return isMadeOf(name.replaceAll('-', ''), { place: false, end: false });
}

/** The words the hosts of governments are joined from. None is short enough to make a name with another. */
const HOST_WORDS: ReadonlySet<string> = new Set([
  ...HOST_ENDS,
  ...`leg legis legislature legislation leginfo legmt law laws code codes statutes revisor statehouse
  senate assembly gencourt sos state elections election electionresults results vote votes votescount
  voter voters voting clerk recorder registrar council board commission commissioners courts records
  record docs content data assets uploads files media images portal public local online agencies agency
  services info library minutes agenda agendas meetings departments archives`
    .trim()
    .split(/\s+/),
]);
/** Short names of bodies and machines, which stand alone in a host. */
const HOST_PARTS: ReadonlySet<string> = new Set(
  `www web cms app apps pub cga gc iga ilga le lis enr rov sec vr tcss lfweb archive home site admin`.split(
    ' ',
  ),
);

/** Whether a part of a host is made of nothing but known words: "electionresults", "wrencountypa". */
function isNamelessLabel(label: string, own: ReadonlySet<string>, state: string | null): boolean {
  const code = state?.toLowerCase() ?? null;
  const isKnown = (word: string): boolean =>
    HOST_WORDS.has(word) || word === code || (word.length > 1 && own.has(word));
  const isMadeOf = (rest: string): boolean =>
    rest === '' ||
    Array.from({ length: rest.length }, (_, at) => at + 1).some(
      (end) => isKnown(rest.slice(0, end)) && isMadeOf(rest.slice(end)),
    );
  return label
    .split(/[-\d]+/)
    .every((word) => HOST_PARTS.has(word) || isKnownWord(word) || isMadeOf(word));
}

const HOST_TOPS = /\.(?:gov|mil|com|org|net|edu|info|us|example)$/;

/** Whether no part of a host's name before `known` can name a person: "whitcomb.legistar.com" can. */
const isNamelessBefore = (
  host: string,
  known: string,
  own: ReadonlySet<string>,
  state: string | null,
): boolean =>
  host === known ||
  (host.endsWith(`.${known}`) &&
    host
      .slice(0, -known.length - 1)
      .split('.')
      .every((label) => isNamelessLabel(label, own, state)));

/**
 * The host on file that a host is or lies under with nothing before it that can name a person: the site
 * of the office's government, its county or its state, a publisher, or a host of `registry`. Null for none.
 */
function knownHostOf(
  host: string,
  own: ReadonlySet<string>,
  unit: HostUnit,
  registry: ReadonlySet<string>,
): string | null {
  const sites = [unit.website, unit.countyWebsite, unit.countyGovSite, unit.stateWebsite]
    .map((website) => siteOf(website ?? null)?.host)
    .filter((site) => site !== undefined);
  const labels = host.split('.');
  const ends = labels.map((_, at) => labels.slice(at).join('.'));
  const isOnFile = (end: string): boolean =>
    sites.includes(end) || PUBLISHERS.includes(end) || registry.has(end);
  return ends.find((end) => isOnFile(end) && isNamelessBefore(host, end, own, unit.state)) ?? null;
}

/** Whether no part of any other host can name a person: "whitcomb.wrencounty.gov" can. */
function isNamelessHost(host: string, own: ReadonlySet<string>, state: string | null): boolean {
  const known = [...PUBLISHERS, ...SHARED_HOSTS].find((name) => isWithin(host, name));
  const said = known === undefined ? host.replace(HOST_TOPS, '') : host.slice(0, -known.length);
  return (
    (known !== undefined || said !== host) &&
    said.split('.').every((label) => isNamelessLabel(label, own, state))
  );
}

export type NamelessSource = {
  /** The address, or null where it can be a person's page or can name one. */
  url: string | null;
  /** Whose site it is where the address is null: a host that names nobody; null where it can. */
  publisher: string | null;
};

/**
 * What of an answer's source can be shown. `own` are the words of the office and its places, `registry`
 * the hosts of the source registry, without `www.`.
 */
export function namelessSource(
  address: string,
  own: ReadonlySet<string>,
  unit: HostUnit,
  registry: ReadonlySet<string> = new Set(),
): NamelessSource {
  const url = new URL(address);
  const host = url.hostname.toLowerCase().replace(/^www\d?\./, '');
  const known = knownHostOf(host, own, unit, registry);
  const isNamelessSite = known !== null || isNamelessHost(host, own, unit.state);
  if (url.username !== '' || url.password !== '' || !isNamelessSite) {
    return { url: null, publisher: null };
  }
  const shared = sharedHostOf(host);
  if (known === null && shared !== null) {
    return { url: null, publisher: shared };
  }
  const isKnownSite =
    known !== null ||
    OFFICIAL_HOST.test(host) ||
    sourceOf(url, unit) !== null ||
    isNamedForPlace(host, own, unit.state);
  if (!isKnownSite) {
    return { url: null, publisher: null };
  }
  const isNameless = wordsOfAddress(`${url.pathname} ${url.search} ${url.hash}`).every(
    (written) => {
      const word = plainText(written).replaceAll("'", '');
      if (word.length === 2) {
        return SHORT_WORDS.has(word) || own.has(word) || word === unit.state?.toLowerCase();
      }
      return (
        word.length < 2 ||
        /^[ivxl]+$/.test(word) ||
        isKnownWord(word) ||
        own.has(word) ||
        ADDRESS_WORDS.has(word)
      );
    },
  );
  return isNameless
    ? { url: address, publisher: null }
    : { url: null, publisher: PUBLISHERS.find((name) => isWithin(host, name)) ?? host };
}
