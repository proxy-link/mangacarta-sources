# MangaGoku engine (unpublished proposal)

`mangaGoku` is a configuration-backed, plain-HTTP engine for MangaGoku's server-rendered site.
The declaration uses `https://www.mangagoku.com`, a fixed English catalogue, and the mixed adult
class. It requires **Host API 1.7**, because covers as well as pages need the site-root Referer
(ADR-0003 Amendments 15 and 16).

Configuration supplies an HTTPS origin `baseURL` and exact `assetOrigins`. Those asset origins
must also be declared in the Source's network policy; configuration cannot grant host permission.

| Operation | Route |
|---|---|
| search | `/search?q={query}` then `&page=N` (28 rows a page, no total; an empty page ends it) |
| popular | `/manga-list/hot-manga` then `?page=N` (24 rows, "Page N / M") |
| newTitles | `/manga-list/new-manga` then `?page=N` |
| detail | `/manga/{slug}`, from the page's schema.org `Book` JSON-LD (parsed as data) |
| chapters | `GET /api/manga/{slug}/chapters?limit=-1` (JSON, newest first) |
| pages | `/manga/{slug}/{chapter-slug}`: `<img>` tags under `/{slug}/{folder}/{n}.webp`, in document order |
| webURL | `/manga/{slug}` |

The legacy `/search/story/…` route is Cloudflare-challenged and is not used. Latest updates are
not offered: the latest feed's cards carry no chapter link, and guessing a chapter slug from the
"Ch N" badge would break decimal chapters. Every feed page must carry the site's "Page N" marker
for the requested page, so a layout change or a clamped page fails instead of reading as empty.
A later page that returns 404 ends the feed.

Chapter `updated_at` values are UTC (the site's JSON-LD gives the same instant with `Z`). The
chapter identity is `{slug}/{chapter_slug}`; the number is the API's `chapter_num`.

**Images.** Pages and covers on `img-r1.2xstorage.com` and `img-r2.2xstorage.com` return 403
without a Referer and load with only `Referer: https://www.mangagoku.com/`, with no cookies. The
site also serves some thumbnails from `imgs-2.2xstorage.com`, `storage.waitst.com` and
`storage4.waitst.com`; those hosts are not declared, so such a cover is omitted and the Listing
stays coverless. A page image off the declared hosts fails the whole chapter.

**Content rating.** Feed cards carry no genres, so discovery rows are unrated, and unrated rows
are hidden from mixed-source discovery while adult content is switched off. Detail genres map
Hentai/Pornographic to `pornographic`; Adult/Erotica/Smut/SM-BDSM to `erotica`; Ecchi/Mature to
`suggestive`; anything else stays unrated, never `safe`.

Implementation was written independently from public site HTML and JSON captured on 2026-12-08
and 2026-12-09 UTC with an iOS Safari UA, no cookies and no challenge solving. No public extension
code was copied. Capture provenance, checksums and offline real-runtime tests live in the app
repository's `MangaCartaTests/__Fixtures__/mangagoku/` and `MangaGokuEngineTests.swift`.
Do not publish until the owner approves.
