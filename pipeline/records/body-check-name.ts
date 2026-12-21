import { createHash } from 'node:crypto';

// Both scope metadata and bundle manifests allow 80 characters per check.
// Keep ordinary names byte-for-byte. The separate delimiter prevents a compact
// name from aliasing any literal body key, even if two keys have a long prefix.
export function bodyCheckName(
  kind: 'motion_rules' | 'recall' | 'people_missing' | 'audit_file',
  key: string,
): string {
  const name = kind + ':' + key;
  return name.length <= 80 ? name : kind + '#' + createHash('sha256').update(key).digest('hex');
}
