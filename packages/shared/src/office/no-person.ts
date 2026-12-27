import { looksPersonal } from '../bundle/personal-data.ts';
import { nameKey } from '../names/name-key.ts';
import { isCountLine } from './result-people.ts';

/** Whether a winner's name is no person's (a write-in line, a yes, a count) or holds private data. */
export function namesNoPerson(name: string): boolean {
  const key = nameKey(name.replace(/[/_.]/gu, ' '), null);
  return key === null || /\d/u.test(key) || isCountLine(key) || looksPersonal(name);
}
