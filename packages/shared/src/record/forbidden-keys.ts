// The key names no record or funding response carries outside the admin routes that name them.

export const FORBIDDEN_RECORD_KEYS = [
  'transactionId',
  'memoText',
  'purposeText',
  'contributorName',
  'employer',
  'address',
  'lobbyistName',
  'reporterId',
  'note',
  'requesterContact',
] as const;

const FORBIDDEN: ReadonlySet<string> = new Set(FORBIDDEN_RECORD_KEYS);

/** Every key path in a JSON value whose last segment is a forbidden key, except the keys in `allow`. */
export function findForbiddenKeys(value: unknown, allow: readonly string[] = []): string[] {
  const allowed: ReadonlySet<string> = new Set(allow);
  const found: string[] = [];
  const walk = (node: unknown, path: string): void => {
    if (Array.isArray(node)) {
      node.forEach((item, index) => {
        walk(item, `${path}[${String(index)}]`);
      });
      return;
    }
    if (typeof node !== 'object' || node === null) {
      return;
    }
    for (const [key, child] of Object.entries(node)) {
      const childPath = path === '' ? key : `${path}.${key}`;
      if (FORBIDDEN.has(key) && !allowed.has(key)) {
        found.push(childPath);
      }
      walk(child, childPath);
    }
  };
  walk(value, '');
  return found;
}
