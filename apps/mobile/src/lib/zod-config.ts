import { config } from 'zod';

// D-1076: without this, zod tries `new Function('')` when the first object schema is made, and the
// enforced policy reports the attempt. The app's entry imports this file before any schema.
config({ jitless: true });
