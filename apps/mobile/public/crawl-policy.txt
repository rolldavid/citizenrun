# Crawl policy

This page is for people who run websites that CitizenRun reads, and for anyone who wants to know how it collects public information.

## What CitizenRun collects and why

CitizenRun is a non-commercial app that helps people find the elected offices on their ballot and learn what it takes to run for one. To do that it collects public records about elected offices: who holds them, when they are up for election, filing deadlines and requirements, and candidate lists. It collects them from government websites and from public datasets.

## How to recognise our crawler

Every request our crawler makes carries this user agent:

```text
CitizenRunBot/<version> (+https://github.com/rolldavid/citizenrun/blob/main/docs/crawl-policy.md)
```

`<version>` is the version of the crawler. It never sends any other user agent. The product token we look for in robots.txt is `CitizenRunBot`.

## robots.txt

- We read a site's robots.txt before our first request to that host, parse it as RFC 9309 describes, and record what it says about each address we request.
- robots.txt does not limit our requests. We request public pages and files whether or not robots.txt disallows them, and we record each request that robots.txt disallows.
- We keep a copy of robots.txt for at most 24 hours before reading it again.
- We ignore `Crawl-delay`, which is not part of the standard; the pace below applies to every host.
- If a challenge page answers in place of robots.txt, we stop, as we do for any challenge page (see "When a site refuses us").
- Every rule below still applies to every request: the pace, the daily limit, public pages only, and stopping when a site blocks us.

If you want us to read less of your site, or to stop, tell us in one of the ways under "How to reach us".

### Public APIs that issued us a key

Some public APIs issue CitizenRun a key for programs to use. A request to one of these APIs that carries our key follows the API's published terms and rate limit. For these requests:

- We send the key only in the request header the API documents, never in an address.
- If the API redirects us to another host, the key goes on only to a host that takes the same key. We leave it off a request to any other host.
- We keep to 90 percent of the API's published hourly limit. That hourly limit replaces the daily cap of 2,000 requests below for these requests; requests without our key keep the daily cap.
- Every request carries our user agent, and we still stop when the API blocks us or shows a challenge page.

The APIs:

- The Federal Election Commission's OpenFEC API: `https://api.open.fec.gov/`, at most 900 requests an hour against its published limit of 1,000 an hour per key

## Pace

- At most one request every two seconds to each host, over one connection.
- At most 2,000 requests to each host in a day.
- Conditional requests (`If-None-Match` and `If-Modified-Since`), so a page that has not changed is not sent again.
- We honour `Retry-After`, and back off and retry less often when a host answers 429 or 503.
- No requests to election results servers on election nights.

## Connections and limits

- We use https only. An address given as `http://` is requested as `https://`; if that fails, nothing from it is used.
- We follow at most five redirects, and a redirect to another host reads that host's robots.txt and keeps its pace.
- We wait at most 15 seconds for a server to answer and 120 seconds for a whole page. A dataset download stops when nothing arrives for 60 seconds.
- We stop reading a page past 20 MB and a dataset past 200 MB.

## Pages read in a browser

Some public pages show their content only after a browser has run the page's own scripts, or give a list only through a form or an export button. We read these pages with a standard headless browser that sends the same user agent as every other request and keeps the same pace, daily limit and stopping rules. It loads no images, fonts or media. It never solves, waits out or disguises itself past a challenge page, and never signs in. If you do not want us to read your site this way, tell us in one of the ways under "How to reach us".

## Public pages only

We read only what a visitor without an account can see. We never sign in, create an account, solve or get around a CAPTCHA, get past a paywall, click through a terms page, or use an undocumented API that needs a key. When we look for pages on a site, we stay on that site and never follow links to sign-in, account or password pages.

## When a site refuses us

If a site blocks us, answers with a bot-detection page or shows a challenge page, we stop. We never rotate network addresses, use proxies, disguise our user agent or work around a challenge. A maintainer may instead fetch the same public pages once by hand from their own computer, under the same rules, or ask the office for the data.

## Personal data

Candidate lists can contain home addresses and phone numbers. These are never published or shown in the app: they are dropped when a list is read. The private raw copies of the lists are deleted after 400 days.

## Sources we do not use

CitizenRun collects public civic records published on official government websites and through the hosting vendors that serve those official sites, under all of the pace, daily limit, public-pages-only, challenge-stopping and personal-data rules on this page.

We do not use:

- Compiled databases published by private organisations whose terms forbid automated collection or reuse of their data.
- Any source gated behind a CAPTCHA, bot-detection challenge, sign-in wall, paywall or access block.
- Feeds or directories whose purpose is personal contact information; home addresses, personal phone numbers and private email addresses are stripped whenever public filings contain them.

## How to reach us

To ask a question, report a problem, or ask us to read less of your site or to stop, use either of these:

- The form on the Support page of CitizenRun's website, at `/support`. It needs no account. Choose "Correct something else", name your site and say what you would like us to do.
- An issue at <https://github.com/rolldavid/citizenrun/issues>.

This page is also on CitizenRun's website, at `/crawl-policy.txt`.
