(function () {
  "use strict";

  var KINDS = ["gist", "imgur", "reddit", "imgchest", "catbox"];
  var BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  function problem(code, message, details) { throw { code: code, message: message, details: details }; }
  function object(value) { return value !== null && typeof value === "object" && !Array.isArray(value); }
  function own(value, key) { return Object.prototype.hasOwnProperty.call(value, key); }
  function text(value) { return typeof value === "string" ? value.trim() : ""; }
  function encode(value) {
    var bytes = unescape(encodeURIComponent(value)), output = "";
    for (var i = 0; i < bytes.length; i += 3) {
      var a = bytes.charCodeAt(i), b = bytes.charCodeAt(i + 1), c = bytes.charCodeAt(i + 2);
      output += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (isNaN(b) ? 0 : b >> 4)];
      if (!isNaN(b)) output += BASE64[((b & 15) << 2) | (isNaN(c) ? 0 : c >> 6)];
      if (!isNaN(c)) output += BASE64[c & 63];
    }
    return output;
  }
  function decode(value) {
    if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) problem("invalid_request", "Invalid opaque id");
    var bits = 0, count = 0, bytes = "";
    for (var i = 0; i < value.length; i++) {
      bits = (bits << 6) | BASE64.indexOf(value.charAt(i)); count += 6;
      if (count >= 8) { count -= 8; bytes += String.fromCharCode((bits >> count) & 255); }
    }
    try {
      var result = decodeURIComponent(escape(bytes));
      if (encode(result) !== value) problem("invalid_request", "Noncanonical opaque id");
      return result;
    } catch (_) { problem("invalid_request", "Invalid opaque id"); }
  }
  function configFor(context) {
    var cfg = context.source.configuration || {}, base = text(cfg.baseURL).replace(/\/$/, "");
    if (!/^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(base) || !Array.isArray(cfg.featuredSeries)) {
      problem("invalid_request", "Cubari requires baseURL and featuredSeries configuration");
    }
    return { base: base, featured: cfg.featuredSeries, placeholder: cfg.placeholderCoverURL };
  }
  function series(kind, slug) {
    return KINDS.indexOf(kind) >= 0 && typeof slug === "string" && /^[A-Za-z0-9_+=-]+$/.test(slug)
      ? { kind: kind, slug: slug } : null;
  }
  function seriesID(value) {
    if (typeof value !== "string") problem("invalid_request", "Missing series id");
    var parts = value.split("/"), parsed = parts.length === 2 ? series(parts[0], parts[1]) : null;
    if (!parsed) problem("invalid_request", "Unsupported series id");
    return parsed;
  }
  function id(value) { return value.kind + "/" + value.slug; }
  function readerURL(cfg, value) { return cfg.base + "/read/" + id(value) + "/"; }
  function parseLink(value, cfg) {
    var match = /^https:\/\/([a-z0-9.-]+)(?::443)?(\/[^?#\s]*)?(?:[?#][^\s]*)?$/i.exec(text(value));
    if (!match) return null;
    var host = match[1].toLowerCase(), path = match[2] || "/", parts = path.split("/");
    var configuredHost = /^https:\/\/([^/:]+)/i.exec(cfg.base)[1].toLowerCase();
    if (host === configuredHost && parts[1] === "read" && parts.length >= 4) return series(parts[2], parts[3]);
    if ((host === "imgur.com" || host === "www.imgur.com" || host === "m.imgur.com") &&
        (parts[1] === "a" || parts[1] === "gallery")) return series("imgur", parts[2]);
    if ((host === "reddit.com" || host === "www.reddit.com" || host === "old.reddit.com") &&
        parts[1] === "gallery") return series("reddit", parts[2]);
    if ((host === "catbox.moe" || host === "www.catbox.moe") && parts[1] === "c") return series("catbox", parts[2]);
    if ((host === "imgchest.com" || host === "www.imgchest.com") && parts[1] === "p") return series("imgchest", parts[2]);
    if ((host === "raw.githubusercontent.com" || host === "gist.githubusercontent.com") && path.length > 1) {
      return series("gist", encode(host.split(".")[0] + path));
    }
    return null;
  }
  async function getJSON(context, url) {
    var response = await context.host.http.request({ url: url, responseType: "text" });
    if (response.status === 429) {
      throw { code: "rate_limited", message: "Cubari rate limit", retryAfterSeconds: response.retryAfterSeconds };
    }
    if (response.status < 200 || response.status >= 300) problem("http", "Cubari HTTP failure", { status: response.status });
    try { return JSON.parse(response.body); }
    catch (_) { problem("invalid_response", "Cubari response is not JSON"); }
  }
  async function getSeries(context, cfg, value) {
    var body = await getJSON(context, cfg.base + "/read/api/" + value.kind + "/series/" + value.slug + "/");
    if (!object(body) || !text(body.title) || !object(body.chapters) || !object(body.groups)) {
      problem("invalid_response", "Malformed Cubari series");
    }
    return body;
  }
  function listing(body, cfg, value) {
    var result = { id: id(value), title: body.title };
    if (typeof body.description === "string") result.description = body.description;
    var cover = text(body.cover) || text(body.coverUrl) || text(cfg.placeholder);
    if (cover) result.coverURL = cover;
    // Gists have no rating. Absence is unknown, never fabricated as safe.
    return result;
  }
  function pageOffset(request, operation, key) {
    var page = request.page;
    if (!object(page) || !Number.isInteger(page.limit) || page.limit < 1 || page.limit > 100) {
      problem("invalid_request", "Missing or invalid page");
    }
    if (page.cursor === null || page.cursor === undefined) return 0;
    var parts;
    try { parts = JSON.parse(decode(page.cursor)); } catch (_) { problem("invalid_request", "Invalid cursor"); }
    if (!Array.isArray(parts) || parts.length !== 4 || parts[0] !== "cubari-v1" || parts[1] !== operation ||
        parts[2] !== key || !Number.isSafeInteger(parts[3]) || parts[3] < 0) problem("invalid_request", "Invalid cursor");
    return parts[3];
  }
  async function feed(context, cfg, operation, request) {
    var key = operation === "search" ? text(request.query) : "", offset = pageOffset(request, operation, key);
    var links = operation === "search" ? [key] : cfg.featured;
    var selected = [], seen = Object.create(null);
    links.forEach(function (link) {
      var value = parseLink(link, cfg);
      if (!value) { if (operation === "popular") problem("invalid_request", "Unsupported Featured link"); return; }
      if (!seen[id(value)]) { selected.push(value); seen[id(value)] = true; }
    });
    var end = Math.min(offset + request.page.limit, selected.length), items = [];
    for (var i = offset; i < end; i++) items.push(listing(await getSeries(context, cfg, selected[i]), cfg, selected[i]));
    var exhausted = end >= selected.length;
    return { items: items, nextCursor: exhausted ? null : encode(JSON.stringify(["cubari-v1", operation, key, end])),
      exhausted: exhausted };
  }
  function chapterID(value, chapterKey, groupKey) {
    return "c1:" + encode(JSON.stringify([value.kind, value.slug, chapterKey, groupKey]));
  }
  function readChapterID(value) {
    if (typeof value !== "string" || value.slice(0, 3) !== "c1:") problem("invalid_request", "Invalid chapter id");
    var parts;
    try { parts = JSON.parse(decode(value.slice(3))); } catch (_) { problem("invalid_request", "Invalid chapter id"); }
    if (!Array.isArray(parts) || parts.length !== 4 || !parts.every(function (part) { return typeof part === "string"; }) ||
        !series(parts[0], parts[1])) problem("invalid_request", "Invalid chapter id");
    return parts;
  }
  function chapters(body, value) {
    var items = [];
    Object.keys(body.chapters).forEach(function (chapterKey) {
      var chapter = body.chapters[chapterKey];
      if (!object(chapter) || !object(chapter.groups)) problem("invalid_response", "Malformed chapter");
      Object.keys(chapter.groups).forEach(function (groupKey) {
        var item = { id: chapterID(value, chapterKey, groupKey), number: chapterKey };
        if (text(chapter.title)) item.title = chapter.title;
        if (text(body.groups[groupKey])) item.groups = [body.groups[groupKey]];
        var timestamp = object(chapter.release_date) ? chapter.release_date[groupKey] : null;
        if (timestamp !== null && timestamp !== undefined && timestamp !== "" && isFinite(Number(timestamp))) {
          var date = new Date(Number(timestamp) * 1000);
          if (isFinite(date.getTime())) item.publishedAt = date.toISOString();
        }
        items.push(item);
      });
    });
    return { items: items };
  }
  function proxyURL(cfg, value) {
    var path = value;
    if (path.indexOf(cfg.base + "/") === 0) path = path.slice(cfg.base.length);
    var match = /^\/(?:read|proxy)\/api\/([a-z]+)\/chapter\/([A-Za-z0-9_+=-]+)\/$/.exec(path);
    if (!match || !series(match[1], match[2])) problem("invalid_response", "Invalid Cubari chapter proxy path");
    return cfg.base + path;
  }
  async function pages(context, cfg, request) {
    var parts = readChapterID(request.chapterId), value = series(parts[0], parts[1]);
    var body = await getSeries(context, cfg, value);
    if (!own(body.chapters, parts[2])) problem("invalid_response", "Chapter disappeared");
    var chapter = body.chapters[parts[2]];
    if (!object(chapter) || !object(chapter.groups) || !own(chapter.groups, parts[3])) {
      problem("invalid_response", "Chapter group disappeared");
    }
    var entries = chapter.groups[parts[3]];
    if (typeof entries === "string") entries = await getJSON(context, proxyURL(cfg, entries));
    if (!Array.isArray(entries)) problem("invalid_response", "Malformed page list");
    return { items: entries.map(function (entry) {
      var url = typeof entry === "string" ? entry : object(entry) ? entry.src : null;
      if (typeof url !== "string" || !url.trim()) problem("invalid_response", "Malformed page entry");
      // URL policy belongs to the host; never filter a corrupt page out of a chapter.
      return { url: url };
    }) };
  }
  async function invoke(operation, request, context) {
    try {
      var cfg = configFor(context), value, body;
      if (operation === "search" || operation === "popular") return { ok: true, value: await feed(context, cfg, operation, request) };
      if (operation === "pages") return { ok: true, value: await pages(context, cfg, request) };
      if (operation === "webURL" || operation === "detail" || operation === "chapters") {
        value = seriesID(request.listingId);
        if (operation === "webURL") return { ok: true, value: { url: readerURL(cfg, value) } };
        body = await getSeries(context, cfg, value);
        if (operation === "chapters") return { ok: true, value: chapters(body, value) };
        var detail = { description: typeof body.description === "string" ? body.description : "", authors: [] };
        if (text(body.author)) detail.authors.push(body.author);
        return { ok: true, value: detail };
      }
      return { ok: false, error: { code: "unsupported", message: "Unsupported Cubari operation" } };
    } catch (error) {
      var result = { code: error.code || error.hostErrorCode || "script", message: error.message || "Cubari failure" };
      if (typeof error.retryAfterSeconds === "number") result.retryAfterSeconds = error.retryAfterSeconds;
      if (error.details) result.details = error.details;
      return { ok: false, error: result };
    }
  }
  registerEngine("cubari", { invoke: invoke });
})();
