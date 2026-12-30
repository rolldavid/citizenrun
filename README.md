# CitizenRun

CitizenRun is a civic app that shows every elected office in the United States, what it pays and how to run for it. It runs on phones and on the web, and everything it shows comes from public data.

## Running it locally for authorised development

You need Node (the version in `.nvmrc`), pnpm and Docker with Compose.

```sh
docker compose up -d --wait
pnpm install
pnpm db:migrate
pnpm db:seed
pnpm dev
```

The first command starts Postgres and the object store. The last one starts the API, the worker and the Expo development server.

Every product identifier (the app's name, bundle ids, URL scheme and hosts) is defined in `brand.json`.

## Licence

CitizenRun is proprietary. See the [CitizenRun licence](LICENSE) and [NOTICE](NOTICE).

- [CitizenRun Messaging](https://github.com/rolldavid/citizenrun-messaging) remains open source under Apache 2.0.
- The compiled civic data has its [own licence](data/LICENSE) and [source credits](ATTRIBUTION.md). [Third-party material](THIRD_PARTY_NOTICES.md) retains its own terms.
