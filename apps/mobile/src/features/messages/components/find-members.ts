import type { GroupPerson } from '../view-models/group.types';

/** As a name is compared: without case and without accents. */
function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

/** The members whose name or handle has every word that was typed, in the order they stand in. */
export function findMembers(people: readonly GroupPerson[], text: string): readonly GroupPerson[] {
  const words = plain(text)
    .split(/\s+/u)
    .map((word) => word.replace(/^@/u, ''))
    .filter((word) => word !== '');
  if (words.length === 0) return people;
  return people.filter(({ user }) => {
    if (user === null) return false;
    const name = plain(`${user.name ?? ''} ${user.handle}`);
    return words.every((word) => name.includes(word));
  });
}
