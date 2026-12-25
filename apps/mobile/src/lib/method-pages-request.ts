import { listCorrections } from '@citizenrun/shared/api';

/** E-REC-06 with limit=1: it answers while the pages on how the numbers are made are open, else 404. */
export async function askMethodPages(): Promise<true> {
  await listCorrections({ limit: 1 });
  return true;
}
