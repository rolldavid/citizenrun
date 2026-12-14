import { defineConfig } from 'drizzle-kit';

// No dbCredentials: no drizzle-kit command of this repository connects to a database. Migrations
// are applied by the runner (src/migrator.ts). The partitioned tables stay out of `schema` (D-237).
// The funding and dispute files are listed beside the index, which never re-exports them (CTL-109).
export default defineConfig({
  dialect: 'postgresql',
  schema: [
    './src/schema/index.ts',
    './src/schema/money.ts',
    './src/schema/disputes.ts',
    './src/schema/records.ts',
    './src/schema/records-executive.ts',
    './src/schema/records-service.ts',
  ],
  out: './migrations',
  extensionsFilters: ['postgis'],
});
