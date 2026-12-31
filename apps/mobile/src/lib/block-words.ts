/** How often this page has said of somebody that they are blocked, or are not. */
const said = new Map<string, number>();

/**
 * Says it once more, at the moment of the press. The answer tells whether it is still the newest word about
 * them: the server may answer an older one later.
 */
export function sayBlocked(person: string): () => boolean {
  const own = (said.get(person) ?? 0) + 1;
  said.set(person, own);
  return () => said.get(person) === own;
}
