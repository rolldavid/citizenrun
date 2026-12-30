/** The first character of a string, whole even where it takes two code units. */
function firstCharacter(text: string): string {
  return Array.from(text)[0] ?? '';
}

/**
 * The initials of a person (PC6A-26): the first letter of the first word of the name and, for a
 * name of two words or more, the first letter of its last word; with no name, the first character
 * of the handle; with neither, nothing. The type role draws the capitals.
 */
export function avatarInitials(name: string | null, handle: string | null): string {
  const words = (name ?? '').trim().split(/\s+/);
  const first = words[0] ?? '';
  if (first !== '') {
    const last = words.length > 1 ? (words[words.length - 1] ?? '') : '';
    return firstCharacter(first) + firstCharacter(last);
  }
  return firstCharacter(handle ?? '');
}
