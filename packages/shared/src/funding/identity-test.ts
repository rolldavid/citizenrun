// L-identity-test: whether a committee's name holds an identity term as a whole word. The caller
// passes the term list; this function reads no file.

function words(text: string): string[] {
  const normal = text
    .normalize('NFKD')
    .toUpperCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return normal === '' ? [] : normal.split(' ');
}

/** True when the words of any term occur as consecutive whole words of the name. */
export function isIdentityName(name: string, terms: readonly string[]): boolean {
  const nameWords = words(name);
  return terms.some((term) => {
    const termWords = words(term);
    if (termWords.length === 0 || termWords.length > nameWords.length) {
      return false;
    }
    for (let start = 0; start + termWords.length <= nameWords.length; start += 1) {
      if (termWords.every((word, i) => nameWords[start + i] === word)) {
        return true;
      }
    }
    return false;
  });
}
