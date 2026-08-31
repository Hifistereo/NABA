# NABA — *Vieta, kur sākos es*

Static marketing site for NABA, a six-session group coaching and self-inquiry
programme for women. Latvian language, single landing page.

**Production:** <https://winstonsmith2077.github.io/Naba/>

---

## Architecture

Hand-written HTML and CSS. **No framework, no bundler, no build step, and zero
bytes of JavaScript ship to the browser.** The page has no state, no routing and
no data fetching, so a framework would add weight without buying anything. The
six-step programme path, the agenda and the navigation are all plain semantic
markup.

```
site/          the only directory that is deployed
  index.html   the whole page — all content is in the HTML source
  404.html     custom not-found page (root-absolute asset paths, noindex)
  sitemap.xml  llms.txt  .nojekyll
  assets/      style.css, favicon set, Open Graph image
tools/         dev-only; never deployed
  sync-config.mjs  propagate site.config.json (mainly the domain) into site/
  audit.mjs        production release-gate audit
  make-images.mjs  render the favicon set and share image
  lighthouse.mjs   Lighthouse against the production build
  serve.mjs        static server that mirrors GitHub Pages
site.config.json   single source of truth for domain and contact details
```

`.github/workflows/deploy.yml` uploads **only `site/`**, so no dev file, tool or
`node_modules` can reach production by construction.

## Development

```bash
npm install          # dev tooling only — nothing here ships
npm run serve        # http://127.0.0.1:4173/Naba/
npm run audit        # release-gate audit; exits non-zero on any failure
npm run lighthouse   # performance / a11y / best-practices / SEO
npm run images       # regenerate icons and the Open Graph image
npm run sync         # apply site.config.json to site/
```

Editing content means editing `site/index.html` directly. After changing
anything in `site.config.json`, run `npm run sync`, then `npm run audit`.

## Deployment

Two things must both be true, and neither is the default:

1. A **`main` branch exists.** `deploy.yml` triggers on push to `main`.
2. **Settings → Pages → Source = GitHub Actions.**

### If the published page shows this README instead of the site

That means Pages is set to **"Deploy from a branch"** with the repo root as the
source. The site lives in `site/`, so there is no `index.html` at the root, and
Jekyll falls back to rendering `README.md` as the index page. The give-away in
the Actions tab is a run named *"pages build and deployment"* with the path
`dynamic/pages/pages-build-deployment` — that is GitHub's built-in Jekyll
builder, not `deploy.yml`.

Fix: switch Source to **GitHub Actions**, and make sure `main` exists.

### Where the site is served

This is a *project* site, so it is published at
`https://<account>.github.io/<repo>/` — currently
`https://winstonsmith2077.github.io/Naba/`. Note that the path is
**case-sensitive** and the repo is `Naba`, not `NABA`.

One caveat that has already bitten this project: if the account also owns a
`<account>.github.io` **user-site repo with a `CNAME`**, then every project site
on that account is served under that custom domain instead
(`https://custom-domain/<repo>/`), and the `github.io` URLs redirect there. Check
for a user-site repo before trusting the URL above.

### Moving to a custom domain

1. Set `siteUrl`, `basePath` and `customDomain` in `site.config.json`:

   ```json
   { "siteUrl": "https://naba.lv/", "basePath": "/", "customDomain": "naba.lv" }
   ```

   `basePath` is `/` here because a per-repository custom domain serves the site
   at that domain's root, not under `/<repo>/`.

2. `npm run sync && npm run audit`
3. Point DNS at GitHub Pages (`A` records to the Pages IPs for an apex domain,
   or a `CNAME` to `winstonsmith2077.github.io` for a subdomain) and enable
   *Enforce HTTPS* in Settings → Pages.

The sync tool rewrites canonical, Open Graph, JSON-LD, `sitemap.xml`, `llms.txt`
and the 404 page's root-absolute asset paths. It writes `CNAME` whenever
`customDomain` is set, and `robots.txt` only when `basePath` is `/` (see below).
It reads the previous values back out of the site itself, so it is exact and safe
to run repeatedly.

## Two honest limitations of this hosting

**`robots.txt` is intentionally absent.** Crawlers only read `robots.txt` at a
**host root**. This is a project site served from a subdirectory, so a file at
`/Naba/robots.txt` would never be fetched — crawlers look at
`https://winstonsmith2077.github.io/robots.txt`, which is not this repository's
to serve. Shipping a decorative file at a path nothing reads is worse than
shipping none. The practical effect is small: no `robots.txt` means
crawl-everything, which is what this site wants, and `sitemap.xml` can be
submitted through Search Console.

This depends on `basePath`, not on having a custom domain — a custom domain on a
project site (`example.com/Naba/`) would put the file at an unread path just the
same. So `npm run sync` writes `robots.txt` only when `basePath` is `/`, and the
audit enforces both directions: required at a host root, forbidden below one.

To make it valid, serve the site at a host root — either by naming the repo
`winstonsmith2077.github.io`, or by pointing a custom domain at it. Then set
`basePath` to `/` and run `npm run sync`; the file appears and gate P passes.

**Security headers are partial.** GitHub Pages cannot set response headers, so
the Content-Security-Policy is delivered via `<meta http-equiv>`. That does
constrain script, style, image and connect sources — and the site is verified to
raise no CSP violations — but it is **not** equivalent to header-based security.
`frame-ancestors` is header-only and is therefore omitted entirely. If the site
moves behind a host that can set headers (Cloudflare, Netlify), move the CSP
there and add `Strict-Transport-Security`, `X-Content-Type-Options`,
`Referrer-Policy` and `Permissions-Policy`.

## What the audit checks

`npm run audit` serves `site/` exactly as GitHub Pages would, drives it with
Chromium, and fails on any of:

console errors, uncaught exceptions, failed or 404 requests, CSP violations ·
broken internal links, dead anchors, `.html` leaks, localhost references ·
missing or duplicate titles, meta descriptions and H1s · skipped heading levels ·
duplicate IDs · wrong `lang`, charset or viewport · canonical, sitemap, Open
Graph and JSON-LD disagreeing about the production URL · placeholder text and
unfilled config values · shipped source maps or framework runtime · invalid
JSON-LD, or a property used on a type that does not define it · a 404 page that
returns 200, auto-redirects, or lacks `noindex` · text failing WCAG AA contrast ·
horizontal overflow at 360/768/1280 px.

The 404 check requests a deliberately missing deep URL, which is how a visitor
actually reaches `404.html` — that also proves its root-absolute asset paths
survive a URL depth where relative paths would break.

External links (WhatsApp, Instagram) are reported as *not verified* when the
environment blocks outbound requests, rather than being silently passed.

## Content

All programme claims come from the supplied programme description. Utility
microcopy, accessibility labels, 404 text and metadata were written for the web.
There are no prices, dates, testimonials, ratings or statistics anywhere on the
site, because the source contains none and none were invented.

Structured data is `WebSite`, `WebPage`, `Person` and `Course` only. There is
deliberately no `FAQPage` (the question-form headings are section titles, not an
FAQ) and no `LocalBusiness` (no premises, no opening hours). The `CourseInstance`
carries its cadence in a nested `Schedule`, because `repeatCount` and
`repeatFrequency` are `Schedule` properties, not `CourseInstance` ones.
