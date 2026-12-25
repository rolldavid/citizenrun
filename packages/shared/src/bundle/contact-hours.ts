import { hasOtherScript, plainText } from './contact-words.ts';

// Opening hours as an official contact point may state them (B-contact_points, D-1125): days, times
// and the few words between them, so neither a place nor a person can stand among them.

const HOUR_WORDS: ReadonlySet<string> = new Set(
  `mon monday mondays tue tues tuesday tuesdays wed weds wednesday wednesdays thu thur thurs thursday
  thursdays fri friday fridays sat saturday saturdays sun sunday sundays m t tu w th r f sa su mwf mtwthf
  mf tth am pm a p noon midnight to from through thru thur until till and or the of on at in by only
  daily day days week weekly weekday weekdays month monthly year round every each other first second
  third fourth fifth last closed close closes open opens hours hour office business lobby walk ins
  appointment appointments except excluding holidays holiday legal federal state county city observed
  lunch for during between summer winter fall regular normal meeting meetings before after 1st 2nd
  3rd 4th 5th hrs`
    .trim()
    .split(/\s+/),
);

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
/** A month stands only in a span of months, because some are names too. */
const MONTHS = new RegExp(
  `\\b${MONTH}\\.?(?: \\d{1,2})? ?(?:-|to|through|thru) ?${MONTH}\\b\\.?(?: \\d{1,2}\\b)?`,
  'g',
);
const TIME = /^(?:[01]?\d|2[0-4])(?:[0-5]\d)?$/;

/** True when a text is hours and nothing else. */
export function isPlainHours(value: string): boolean {
  if (hasOtherScript(value)) {
    return false;
  }
  const text = plainText(value).replace(MONTHS, ' ');
  if (/[^a-z0-9 :;,.&/()*+-]/.test(text)) {
    return false;
  }
  const words = text
    .replace(/\b([ap])\.? ?m\b\.?/g, '$1m')
    .replace(/(\d):(\d{2})/g, '$1$2')
    .replace(/(\d)([ap]m?)\b/g, '$1 $2')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '');
  return (
    words.length > 0 &&
    // Three digits and four that are no two times are a telephone number.
    !/\b\d{3}\W{0,3}\d{4}\b/.test(
      text.replace(
        /\b(?:[1-9]|1[0-2])(?:00|15|30|45)\W{1,3}(?:[1-9]|1\d|2[0-4])(?:00|15|30|45)\b/g,
        ' ',
      ),
    ) &&
    words.every((word) => HOUR_WORDS.has(word) || TIME.test(word))
  );
}
