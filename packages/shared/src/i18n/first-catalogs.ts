import { common } from './en/common.ts';
import { errors } from './en/errors.ts';
import { native } from './en/native.ts';
import { system } from './en/system.ts';

// What the web app holds from the start, in the place of app-catalogs.ts: the words any page can
// need at any moment, such as an error's. The others join with the code that draws them (`words/`).
export const CORE = { common, errors, native, system };
