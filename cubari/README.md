# Cubari engine (unpublished proposal)

`cubari` reads the allowed `gist`, `imgur`, `reddit`, `imgchest`, and `catbox` series APIs
through the configured HTTPS `baseURL`. It recognizes reader links and the corresponding
album or raw/gist GitHub content links. It does not implement a catalogue or textual search.

Configuration:

```json
{
  "baseURL": "https://cubari.moe",
  "placeholderCoverURL": "https://cubari.moe/static/cubari_logo.png",
  "featuredSeries": []
}
```

`featuredSeries` is an ordered array of supported series links. Equivalent links are
deduplicated by series identity and paged using opaque cursors. An unsupported configured
Featured link is a configuration error. The empty list is a valid, exhausted feed.

The index is a reviewable, unpublished proposal. **Owner approval is still required for
the provisional fixed `["und"]` language declaration and for a production Featured list.**
Gists provide no reliable language metadata, so chapters omit language. No series is
hard-coded in the engine. Do not publish this proposal until those decisions and the app's
fixture/runtime review are complete.

The declaration requires Host API 1.4, open asset origins, and the mixed adult class.
It requests only Cubari APIs; it never fetches assets or sends image-load reports.
The host owns asset URL validation and refuses the whole page list if any page is invalid.

Offline API-response provenance and host integration tests live in MangaCarta's
`MangaCartaTests/__Fixtures__/cubari/README.md` and `CubariEngineTests.swift`.
