(function () {
  "use strict";

  var CURSOR_PREFIX = "mangagoku-v1";
  var FEEDS = { popular: "hot-manga", newTitles: "new-manga" };
  function problem(code, message, details) { throw { code: code, message: message, details: details }; }
  function settings(context) {
    var value = context.source.configuration || {};
    var base = String(value.baseURL || "").replace(/\/$/, "");
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(base) || !Array.isArray(value.assetOrigins) || !value.assetOrigins.length) {
      problem("invalid_request", "MangaGoku requires baseURL and assetOrigins");
    }
    return { base: base, assets: value.assetOrigins };
  }
  function entities(value) {
    return String(value || "").replace(/&#(x[0-9a-f]+|[0-9]+);/gi, function (_, number) {
      var code = number.charAt(0).toLowerCase() === "x" ? parseInt(number.slice(1), 16) : Number(number);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "\ufffd";
    }).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  function text(value) { return entities(String(value || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(); }
  function attr(tag, name) {
    var match = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*([\"'])([\\s\\S]*?)\\1", "i").exec(tag);
    return match ? entities(match[2]) : "";
  }
  // Inactive comments and every script are removed; no page code is evaluated.
  function markup(html) { return String(html).replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, ""); }
  function origin(url) {
    var match = /^https:\/\/([a-z0-9.-]+)(?=\/|$)/i.exec(url);
    return match ? "https://" + match[1].toLowerCase() : "";
  }
  function isAsset(config, value) {
    var url = String(value || ""), allowed = origin(url);
    return !!allowed && config.assets.indexOf(allowed) >= 0 && !/[\s\\\u0000-\u001f]/.test(url);
  }
  function asset(config, value) {
    if (!isAsset(config, value)) problem("invalid_response", "Asset URL is outside declared origins");
    return String(value);
  }
  // Slugs are opaque single path segments; '.', '/', '%' and '?' can never appear.
  function validSlug(value) { return typeof value === "string" && /^[a-z0-9][a-z0-9_-]{0,254}$/i.test(value); }
  function validChapterID(id) {
    if (typeof id !== "string") return false;
    var parts = id.split("/");
    return parts.length === 2 && validSlug(parts[0]) && /^chapter-[a-z0-9_-]{1,64}$/i.test(parts[1]);
  }
  function listingURL(config, id) {
    if (!validSlug(id)) problem("invalid_request", "Invalid MangaGoku identity");
    return config.base + "/manga/" + id;
  }
  function cards(html) {
    var body = markup(html), headings = /<h3\b[^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>\s*<\/h3>/gi;
    var match, previous = 0, output = [], seen = Object.create(null);
    while ((match = headings.exec(body))) {
      var before = body.slice(previous, match.index), images = before.match(/<img\b[^>]*>/gi);
      previous = headings.lastIndex;
      var href = attr(match[1], "href"), slug = /^\/manga\/([^\/?#]+)$/.exec(href);
      if (!slug || !validSlug(slug[1]) || seen[slug[1]]) continue;
      seen[slug[1]] = true;
      var item = { id: slug[1], title: attr(match[1], "title") || text(match[2]) };
      if (!item.title) continue;
      var cover = images ? attr(images[images.length - 1], "src") : "";
      if (cover && /^https:\/\/[^\/]+\/thumb\//i.test(cover)) item.cover = cover;
      output.push(item);
    }
    return { body: body, rows: output };
  }
  // The page marker ("Page 2" or "Page 2 / 4123") proves a recognisable feed page and that the
  // site served the page that was asked for, rather than silently clamping to another one.
  // It ends its own <span>. <title> and the metadata come first and echo the query and "- Page 2",
  // so an unanchored match would read those. markup() has already removed the comments inside it.
  function marker(body) {
    var match = /(?:>|· )Page\s+([0-9]+)(?:\s*\/\s*([0-9]+))?\s*<\/span>/.exec(body);
    if (!match) problem("invalid_response", "Missing MangaGoku feed marker");
    return { page: Number(match[1]), last: match[2] ? Number(match[2]) : null };
  }
  function signature(value) {
    var hash = 2166136261;
    for (var index = 0; index < value.length; index += 1) { hash ^= value.charCodeAt(index); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(16);
  }
  function cursorToken(config, operation, query, page, offset) {
    var payload = [CURSOR_PREFIX, operation, encodeURIComponent(config.base + "|" + query), page, offset].join("|");
    return payload + "|" + signature(payload);
  }
  function readCursor(config, operation, query, cursor) {
    if (cursor == null) return { page: 1, offset: 0 };
    var parts = String(cursor).split("|"), payload = parts.slice(0, 5).join("|"), page = Number(parts[3]), offset = Number(parts[4]);
    if (parts.length !== 6 || parts[0] !== CURSOR_PREFIX || parts[1] !== operation ||
        parts[2] !== encodeURIComponent(config.base + "|" + query) || signature(payload) !== parts[5] ||
        !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset) || offset < 0) {
      problem("invalid_request", "Invalid MangaGoku cursor");
    }
    return { page: page, offset: offset };
  }
  async function request(context, url) {
    context.signal.throwIfAborted();
    var response = await context.host.http.request({ url: url, method: "GET", headers: {}, responseType: "text" });
    context.signal.throwIfAborted();
    if (response.status === 429) {
      throw { code: "rate_limited", message: "MangaGoku rate limit", retryAfterSeconds: response.retryAfterSeconds };
    }
    return response;
  }
  function checkHTTP(response) {
    if (response.status < 200 || response.status >= 300) problem("http", "MangaGoku HTTP failure", { status: response.status });
    return response.body;
  }
  function feedURL(config, operation, query, page) {
    if (operation === "search") return config.base + "/search?q=" + encodeURIComponent(query) + (page > 1 ? "&page=" + page : "");
    return config.base + "/manga-list/" + FEEDS[operation] + (page > 1 ? "?page=" + page : "");
  }
  async function feed(context, config, operation, req) {
    var query = operation === "search" ? String(req.query || "") : "";
    var cursor = readCursor(config, operation, query, req.page && req.page.cursor);
    var response = await request(context, feedURL(config, operation, query, cursor.page));
    if (response.status === 404 && cursor.page > 1) return { items: [], nextCursor: null, exhausted: true };
    var parsed = cards(checkHTTP(response)), position = marker(parsed.body), rows = parsed.rows, limit = req.page.limit;
    if (position.page !== cursor.page) problem("invalid_response", "MangaGoku served a different page");
    if (cursor.offset > rows.length) problem("invalid_request", "Cursor is beyond the current site page");
    var items = rows.slice(cursor.offset, cursor.offset + limit).map(function (row) {
      var item = { id: row.id, title: row.title };
      // The site spreads thumbnails over more hosts than it serves pages from. A cover on an
      // undeclared host is omitted, never requested: the Listing stays, coverless.
      if (row.cover && isAsset(config, row.cover)) item.coverURL = row.cover;
      return item; // Cards carry no genres: absence of adult evidence is unknown, never safe.
    });
    var nextOffset = cursor.offset + items.length, nextPage = cursor.page;
    if (nextOffset >= rows.length) { nextPage += 1; nextOffset = 0; }
    var exhausted = rows.length === 0 || (nextOffset === 0 && position.last !== null && cursor.page >= position.last);
    return { items: items, nextCursor: exhausted ? null : cursorToken(config, operation, query, nextPage, nextOffset), exhausted: exhausted };
  }
  // The detail page's schema.org Book record is data, parsed with JSON.parse, never run.
  function book(html, url) {
    var scripts = /<script\b[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi, match, found = null;
    var body = String(html).replace(/<!--[\s\S]*?-->/g, "");
    while ((match = scripts.exec(body))) {
      var value;
      try { value = JSON.parse(match[1]); } catch (_) { continue; }
      if (value && value["@type"] === "Book" && value.url === url) {
        if (found) problem("invalid_response", "Ambiguous MangaGoku detail");
        found = value;
      }
    }
    if (!found || typeof found.name !== "string" || !found.name.trim()) problem("invalid_response", "Missing MangaGoku detail");
    return found;
  }
  function strings(value) { return (Array.isArray(value) ? value : value == null ? [] : [value]); }
  function rating(tags) {
    var names = tags.map(function (tag) { return tag.name.toLowerCase().replace(/[\s_\/-]+/g, ""); });
    function any(list) { return list.some(function (name) { return names.indexOf(name) >= 0; }); }
    if (any(["hentai", "pornographic"])) return "pornographic";
    if (any(["adult", "erotica", "smut", "smbdsm"])) return "erotica";
    if (any(["ecchi", "mature"])) return "suggestive";
    return null; // Absence of adult evidence is unknown, never safe.
  }
  // The page's own facts table. Its dates are when the record was added, not the title's year.
  function statusFrom(html) {
    var match = />\s*Status\s*<\/span>\s*<span\b[^>]*>\s*([^<]+?)\s*</i.exec(String(html));
    var name = match ? match[1].toLowerCase() : "";
    if (name === "canceled") name = "cancelled";
    return ["ongoing", "completed", "hiatus", "cancelled"].indexOf(name) >= 0 ? name : null;
  }
  async function detail(context, config, req) {
    var url = listingURL(config, req.listingId), html = checkHTTP(await request(context, url)), record = book(html, url);
    var tags = strings(record.genre).filter(function (name) { return typeof name === "string" && name.trim(); })
      .map(function (name) { return { name: name.trim() }; });
    var authors = strings(record.author).map(function (author) { return author && typeof author.name === "string" ? author.name.trim() : ""; })
      .filter(function (name) { return name; });
    var result = { description: typeof record.description === "string" ? record.description.trim() : "", authors: authors, tags: tags };
    var contentRating = rating(tags);
    if (contentRating) result.contentRating = contentRating;
    var status = statusFrom(html);
    if (status) result.status = status;
    return result;
  }
  function timestamp(value) {
    var match = /^([0-9]{4})-([0-9]{2})-([0-9]{2}) ([0-9]{2}):([0-9]{2}):([0-9]{2})$/.exec(String(value || ""));
    if (!match) return null;
    // The site's own JSON-LD gives the same instant with a Z suffix, so these values are UTC.
    var instant = Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]);
    return isNaN(instant) ? null : new Date(instant).toISOString();
  }
  function chapterNumber(value) {
    if (typeof value !== "number" || !isFinite(value) || value < 0) return null;
    return String(value);
  }
  async function chapters(context, config, req) {
    if (!validSlug(req.listingId)) problem("invalid_request", "Invalid MangaGoku identity");
    var body = checkHTTP(await request(context, config.base + "/api/manga/" + req.listingId + "/chapters?limit=-1")), value;
    try { value = JSON.parse(body); } catch (_) { problem("invalid_response", "MangaGoku chapter list is not JSON"); }
    if (!value || value.success !== true || !value.data || !Array.isArray(value.data.chapters)) {
      problem("invalid_response", "Missing MangaGoku chapter list");
    }
    var output = [], seen = Object.create(null);
    value.data.chapters.forEach(function (row) {
      if (!row || typeof row.chapter_slug !== "string") return;
      var id = req.listingId + "/" + row.chapter_slug;
      if (!validChapterID(id) || seen[id]) return;
      seen[id] = true;
      var title = typeof row.chapter_name === "string" ? row.chapter_name.trim() : "";
      var item = { id: id, title: title || row.chapter_slug }, number = chapterNumber(row.chapter_num), date = timestamp(row.updated_at);
      if (number !== null) item.number = number;
      if (date) item.publishedAt = date;
      output.push(item);
    });
    return { items: output };
  }
  async function pages(context, config, req) {
    if (!validChapterID(req.chapterId)) problem("invalid_request", "Invalid MangaGoku chapter identity");
    var slug = req.chapterId.split("/")[0];
    var body = markup(checkHTTP(await request(context, config.base + "/manga/" + req.chapterId)));
    var images = /<img\b[^>]*>/gi, match, output = [];
    var page = new RegExp("^https?://[^/?#]+/" + slug + "/[^/?#]+/[0-9]+\\.(?:webp|jpe?g|png|gif|avif)$", "i");
    // Some chapters are stored under /zin/{title}/{chapter}/{file}. There the title may be spelled
    // differently from the listing, and the file is not always a plain number (chap_0_1.jpg).
    var stored = /^https?:\/\/[^/?#]+\/zin\/[^/?#]+\/[^/?#]+\/[^/?#]+\.(?:webp|jpe?g|png|gif|avif)$/i;
    while ((match = images.exec(body))) {
      var src = attr(match[0], "src").trim();
      // Reader images live under /{listing}/{chapter}/{n}; covers under /thumb/ and site art are not pages.
      if (page.test(src) || stored.test(src)) output.push({ url: asset(config, src), headers: {} });
    }
    if (!output.length) problem("invalid_response", "Missing MangaGoku page images");
    return { items: output };
  }
  async function invoke(operation, req, context) {
    try {
      var config = settings(context), value;
      if (operation === "search" || Object.prototype.hasOwnProperty.call(FEEDS, operation)) value = await feed(context, config, operation, req);
      else if (operation === "detail") value = await detail(context, config, req);
      else if (operation === "chapters") value = await chapters(context, config, req);
      else if (operation === "pages") value = await pages(context, config, req);
      else if (operation === "webURL") value = { url: listingURL(config, req.listingId) };
      else problem("unsupported", "Unsupported MangaGoku operation");
      return { ok: true, value: value };
    } catch (error) {
      if (!error || !(error.code || error.hostErrorCode)) throw error;
      var mapped = { code: error.hostErrorCode || error.code, message: error.message || "MangaGoku failure" };
      if (error.details) mapped.details = error.details;
      if (typeof error.retryAfterSeconds === "number") mapped.retryAfterSeconds = error.retryAfterSeconds;
      return { ok: false, error: mapped };
    }
  }
  registerEngine("mangaGoku", { invoke: invoke });
})();
