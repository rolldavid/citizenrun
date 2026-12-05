// Name parts of a filing row through the one name parser, L-name-parse (D-291). Nothing here
// parses a name itself: it maps parseName's result to the allow-listed row's columns.
import { parseName } from '@citizenrun/shared';

export type NameColumns = {
  first_name: string | null;
  middle_name: string | null;
  last_name: string | null;
  suffix: string | null;
};

/** parseName of L-name-parse mapped to the row: first, middle, last, suffix (lower-case Suffix value unchanged); every part null for an empty name. */
export function nameParts(raw: string, format: 'last_first' | 'first_last'): NameColumns {
  // The nickname is not an allow-listed field; the matcher re-derives it from the name.
  const parts = parseName(raw, format);
  return {
    first_name: parts.first,
    middle_name: parts.middle,
    last_name: parts.last,
    suffix: parts.suffix,
  };
}

function present(part: string | null): string | null {
  if (part === null) {
    return null;
  }
  const trimmed = part.trim();
  return trimmed === '' ? null : trimmed;
}

/** Joins separate source columns as `<last>, <first> <middle> <suffix>`, empty parts left out; null when every part is empty. */
export function joinNameColumns(parts: {
  first: string | null;
  middle: string | null;
  last: string | null;
  suffix: string | null;
}): string | null {
  const last = present(parts.last);
  const rest = [present(parts.first), present(parts.middle), present(parts.suffix)].filter(
    (part): part is string => part !== null,
  );
  if (last === null && rest.length === 0) {
    return null;
  }
  if (last === null) {
    return rest.join(' ');
  }
  return rest.length === 0 ? last : `${last}, ${rest.join(' ')}`;
}

/** 'last_first' when every non-empty value contains a comma, else 'first_last'; 'first_last' for no non-empty value. */
export function nameFormatOf(values: readonly string[]): 'last_first' | 'first_last' {
  const filled = values.map((value) => value.trim()).filter((value) => value !== '');
  return filled.length > 0 && filled.every((value) => value.includes(','))
    ? 'last_first'
    : 'first_last';
}
