# Crawl registries

Official sites the daily crawl checks besides the government units' own websites. There is one
file per kind of site:

| File                        | Sites                                    |
| --------------------------- | ---------------------------------------- |
| `election-authorities.yaml` | State, county and local election offices |
| `legislatures.yaml`         | State legislatures                       |
| `courts.yaml`               | Courts whose judges are elected          |
| `parties.yaml`              | Party organisations                      |
| `finance-agencies.yaml`     | Campaign-finance agencies                |
| `other-public.yaml`         | Other free public sources                |
| `governing-bodies.yaml`     | Verified local governing bodies          |

Each entry has a `key`, the `state` it serves (`US` for a national site), a `name`, the `site`
(https only), the `pages` to watch (at most 12, each with its kind), `listed_by` (the
`data/sources.yaml` id of the official list the entry was read on, and the page), the date it was
read (`read_on`) and the site's `terms` as read on that date. An entry never holds a person's name,
an email address, a phone number or a street address.

`terms-decisions.yaml` records, for a host whose terms page was held for review, whether the host
may be crawled (`allow`) or not (`refuse`), with the sentence that decided it and the date it was
read. A refused host is left out of the crawl.

Every file is validated by `pipeline/crawl/registry-schema.ts`. `pnpm run pipeline crawl-registry`
reads an official list through the pipeline's fetcher so an entry can cite it, and
`pnpm run pipeline crawl-inventory` builds each state's list of sites from these files and the
units' websites.
