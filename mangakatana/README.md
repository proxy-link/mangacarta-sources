# MangaKatana engine

`mangaKatana` is a configuration-backed, plain-HTTP HTML engine. The first declaration uses
MangaKatana's public English catalogue and declares mixed content. It requires Host API 1.0.

Configuration supplies an HTTPS origin `baseURL`, the series `directory`, the inline reader
array identifier `pageArray`, and exact `assetOrigins`. These asset origins must also be
declared in the Source's network policy; configuration cannot grant host permission.

Search uses the site's `search`/`search_by=m_name` form. Popular is the finite home **Hot Manga**
block, in site order, not an unsupported `order=popular` query. New titles and chapter updates use
the distinct `/new-manga` and `/latest` feeds. Paging retains row offsets independently of site-page
size. Full series/chapter path IDs preserve percent-encoded slugs and avoid cross-series collisions.

Page URLs come from the site's inert quoted-string array (configured as `thzq`), without evaluating
page JavaScript. Malformed, missing, executable or off-list page data fails the whole chapter.
Inactive HTML-comment scripts are ignored. Regexp-expression decoys resembling declarations are
unsupported and fail closed; the engine does not parse arbitrary JavaScript expressions.
Image headers and transforms are unsupported. The only image origins in this declaration are
`https://mangakatana.com` and `https://i1.mangakatana.com`.

Observed genre evidence maps Adult/Erotica to `erotica`, Ecchi to `suggestive`; other titles remain
unrated. Unrated titles are hidden from mixed-source discovery when adult content is switched off.

Implementation was independently written from public site HTML captured on 2026-12-07 UTC with
the host's pinned iOS Safari UA. No public extension code was copied. Raw capture provenance,
checksums and offline real-runtime integration tests live in the app repository's
`MangaCartaTests/__Fixtures__/mangakatana/` and `MangaKatanaEngineTests.swift`.
