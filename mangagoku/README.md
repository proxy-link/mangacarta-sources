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
| pages | `/manga/{slug}/{chapter-slug}`: `<img>` tags under `/{slug}/{folder}/{n}.webp` or `/zin/{title}/{folder}/{file}`, in document order |
| webURL | `/manga/{slug}` |

The legacy `/search/story/…` route is Cloudflare-challenged and is not used. Latest updates are
not offered: the latest feed's cards carry no chapter link, and guessing a chapter slug from the
"Ch N" badge would break decimal chapters. Every feed page must carry the site's "Page N" marker
for the requested page, so a layout change or a clamped page fails instead of reading as empty.
A later page that returns 404 ends the feed.
The marker is read only from its own `<span>`, because `<title>` echoes the query and "- Page N"
without the total.

Chapter `updated_at` values are UTC (the site's JSON-LD gives the same instant with `Z`). The
chapter identity is `{slug}/{chapter_slug}`; the number is the API's `chapter_num`.

**Images.** The image hosts return 403 without a Referer and load with only
`Referer: https://www.mangagoku.com/`, with no cookies. Pages and most covers come from
`img-r1.2xstorage.com` and `img-r2.2xstorage.com`; the site also serves some thumbnails from
`imgs-2.2xstorage.com`, `storage.waitst.com` and `storage4.waitst.com`. The owner approved those
three as exact origins on 2026-12-09, so all five are in `assetOrigins` and
`imageReferer.destinations`, with no wildcards, and the install disclosure lists each one. A cover
on any other host is omitted and the Listing stays coverless; a page image on any other host fails
the whole chapter.

**Pages under `/zin/` (bundle 2).** Some chapters are served from
`https://storage.waitst.com/zin/{title}/{folder}/{file}`, where the title can be spelled differently
from the listing and the file is not always a plain number. Bundle 1 found no pages in them and
failed the whole chapter. Four of 28 chapters sampled on 2026-12-27 UTC were stored this way.

Evidence for the three thumbnail-only hosts. Without them, covers were missing from 5 of 24 rows
on hot page 1, 9 of 24 on hot page 2, 8 of 28 and 10 of 28 on search pages 1 and 2 for "love", and
3 of 10 on search "one piece".

Probes on 2026-12-09 00:17:42–00:18:03 UTC, no cookies, redirects not followed; bodies were
hashed, then deleted:

| URL | Referer | Status | Body SHA-256 |
|---|---|---|---|
| `https://imgs-2.2xstorage.com/thumb/tower-of-god.webp` | none | 403 html | `037e51a1…2685455` |
| same | root | 200 webp 225×301 | `93c3448e…8b7` |
| `https://storage.waitst.com/thumb/the-great-mage-returns-after-4000-years.webp` | none | 403 html | `ce7e822d…94e2` |
| same | root | 200 webp 193×278 | `51e13657…608` |
| `https://storage4.waitst.com/thumb/one-piece-official-colored.webp` | none | 403 html | `16b51486…16ee` |
| same | root | 200 webp 200×273 | `51a2b79c…9608` |

Full hashes: `037e51a12aa05c633a7fe57c5d06cef5c3a96785e455788655e6f7e172685455`,
`93c3448ee5d470cbe868b03b19e04d3ef82e5b29317c68ef816e98c7df1108b7`,
`ce7e822d2fbe31e2307ca6429c99c6b1edab398183693b71e0530e800a4594e2`,
`51e13657fb7c072d1e025d6dad21275e11ce0773077f47d4b36bb197456b6e9c`,
`16b51486791e3698b0a60f72963c7bb59aa12148086b136418633b431f5216ee`,
`51a2b79ce3ad1484550dc7dd82d3b095faed25e87d9c48ccd954ae99d8649608`.

**Content rating.** Feed cards carry no genres, so discovery rows are unrated, and unrated rows
are hidden from mixed-source discovery while adult content is switched off. Detail genres map
Hentai/Pornographic to `pornographic`; Adult/Erotica/Smut/SM-BDSM to `erotica`; Ecchi/Mature to
`suggestive`; anything else stays unrated, never `safe`.

Implementation was written independently from public site HTML and JSON captured on 2026-12-08
and 2026-12-09 UTC with an iOS Safari UA, no cookies and no challenge solving. No public extension
code was copied. Capture provenance, checksums and offline real-runtime tests live in the app
repository's `MangaCartaTests/__Fixtures__/mangagoku/` and `MangaGokuEngineTests.swift`.
Do not publish until the owner approves.
