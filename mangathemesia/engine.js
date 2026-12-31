(function () {
  "use strict";

  var CURSOR_PREFIX = "mangathemesia-v1";

  function fail(code, message) { return { ok: false, error: { code: code, message: message } }; }
  function hostError(message, status) {
    throw { hostErrorCode: "http", message: message, details: { status: status } };
  }
  function rateLimited(seconds) {
    throw { hostErrorCode: "rate_limited", message: "MangaThemesia rate limit", retryAfterSeconds: seconds };
  }
  function configFor(context) {
    var config = context.source.configuration || {};
    if (!config.baseURL || !config.directory) return null;
    return { base: String(config.baseURL).replace(/\/$/, ""),
      directory: String(config.directory).replace(/^\/+|\/+$/g, "") };
  }
  function directoryPath(config) { return "/" + config.directory + "/"; }
  function absoluteURL(base, value) {
    var source = String(value || "").trim();
    if (/^https?:\/\//i.test(source)) return source;
    if (source.indexOf("//") === 0) return base.split(":")[0] + ":" + source;
    if (source.charAt(0) === "/") return base + source;
    return base + "/" + source;
  }
  function pathname(base, value) {
    var absolute = absoluteURL(base, value);
    var match = /^https?:\/\/[^/]+(\/[^?#]*)?/i.exec(absolute);
    return match && match[1] ? match[1] : "/";
  }
  function decodeEntities(value) {
    return String(value || "")
      .replace(/&#([0-9]+);/g, function (_, decimal) { return String.fromCodePoint(Number(decimal)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, hex) { return String.fromCodePoint(parseInt(hex, 16)); })
      .replace(/&quot;/g, '"').replace(/&#038;/g, "&").replace(/&#8217;/g, "’")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&")
      .replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  }
  function attribute(tag, name) {
    var match = new RegExp("\\b" + name + "\\s*=\\s*([\\\"'])(.*?)\\1", "i").exec(tag);
    return match ? match[2] : "";
  }
  function cleanText(value) { return decodeEntities(value.replace(/<script\b[\s\S]*?<\/script>/gi, " ")); }
  function seriesID(config, href) {
    var path = pathname(config.base, href), prefix = directoryPath(config);
    if (path.indexOf(prefix) !== 0) return "";
    var id = path.slice(prefix.length).replace(/\/$/, "");
    return id && id.indexOf("/") < 0 ? id : "";
  }
  function chapterID(config, href) {
    var path = pathname(config.base, href).replace(/^\/+|\/+$/g, "");
    return path && path.indexOf("/") < 0 && path !== config.directory ? path : "";
  }
  function blockMatches(html, pattern) {
    var starts = [], match;
    while ((match = pattern.exec(html))) starts.push(match.index);
    return starts.map(function (start, index) { return html.slice(start, starts[index + 1] || html.length); });
  }
  function listingCards(html, config) {
    var blocks = blockMatches(html, /<div\b(?=[^>]*class=[\"'][^\"']*\bbsx\b[^\"']*[\"'])[^>]*>/gi);
    var output = [];
    blocks.forEach(function (block) {
      var linkMatch = /<a\b([^>]*)>/i.exec(block);
      if (!linkMatch) return;
      var id = seriesID(config, attribute(linkMatch[1], "href"));
      var title = attribute(linkMatch[1], "title");
      if (!id || !title) return;
      var image = /<img\b[^>]*>/i.exec(block);
      var cover = image ? attribute(image[0], "src") : "";
      var statusMatch = /<span\b[^>]*class=[\"'][^\"']*status-dot\s+([^\s\"']+)/i.exec(block);
      output.push({ id: id, title: decodeEntities(title), coverURL: cover ? absoluteURL(config.base, cover) : "",
        status: statusMatch ? statusMatch[1].toLowerCase() : "unknown" });
    });
    return output;
  }
  function latestRows(html, config) {
    var blocks = blockMatches(html, /<div\b(?=[^>]*class=[\"'][^\"']*\bstyletere\b[^\"']*[\"'])[^>]*>/gi);
    var rows = [];
    blocks.forEach(function (block) {
      var link = /<a\b([^>]*)>/i.exec(block);
      if (!link) return;
      var id = seriesID(config, attribute(link[1], "href"));
      var title = attribute(link[1], "title");
      if (!id || !title) return;
      var chapter = "";
      var anchors = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi, anchor;
      while ((anchor = anchors.exec(block))) {
        if (/fa-coins/.test(anchor[2])) continue;
        var candidate = chapterID(config, attribute(anchor[1], "href"));
        if (!candidate) continue;
        if (/all\s+chapters/i.test(cleanText(anchor[2]))) continue;
        chapter = candidate; break;
      }
      var image = /<img\b[^>]*>/i.exec(block), cover = image ? attribute(image[0], "src") : "";
      if (chapter) rows.push({ chapterId: chapter, listing: { id: id, title: decodeEntities(title),
        coverURL: cover ? absoluteURL(config.base, cover) : "" } });
    });
    return rows;
  }
  function signature(payload) {
    var hash = 2166136261, value = payload + "|mangathemesia-theme-cursor-v1";
    for (var i = 0; i < value.length; i += 1) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
    return (hash >>> 0).toString(16);
  }
  function parseCursor(cursor, operation, query) {
    if (cursor === null || cursor === undefined || cursor === "") return { sitePage: 1, rowOffset: 0 };
    var parts = String(cursor).split("|"), payload = parts.slice(0, 5).join("|"), decoded;
    if (parts.length !== 6 || parts[0] !== CURSOR_PREFIX || parts[1] !== operation || signature(payload) !== parts[5]) {
      throw { code: "invalid_request", message: "Invalid MangaThemesia pagination cursor" };
    }
    try { decoded = decodeURIComponent(parts[2]); } catch (error) {
      throw { code: "invalid_request", message: "Invalid MangaThemesia pagination cursor" };
    }
    var page = Number(parts[3]), offset = Number(parts[4]);
    if (decoded !== query || !Number.isInteger(page) || page < 1 || !Number.isInteger(offset) || offset < 0) {
      throw { code: "invalid_request", message: "Invalid MangaThemesia pagination cursor" };
    }
    return { sitePage: page, rowOffset: offset };
  }
  function makeCursor(operation, query, page, offset) {
    var payload = CURSOR_PREFIX + "|" + operation + "|" + encodeURIComponent(query) + "|" + page + "|" + offset;
    return payload + "|" + signature(payload);
  }
  function listingURL(config, id) {
    var safe = String(id || "").replace(/^\/+|\/+$/g, "");
    if (!safe || safe.indexOf("/") >= 0) throw { code: "invalid_request", message: "Invalid series id" };
    return config.base + directoryPath(config) + encodeURIComponent(safe) + "/";
  }
  async function fetch(context, url) {
    context.signal.throwIfAborted();
    var response = await context.host.http.request({ url: url, method: "GET", headers: {}, responseType: "text" });
    context.signal.throwIfAborted();
    if (response.status === 429) rateLimited(response.retryAfterSeconds);
    return response;
  }
  // The site matches an apostrophe exactly. Most titles are stored with a straight one, some with a curly one.
  function withApostrophe(query, mark) { return query.replace(/['\u2018\u2019\u02bc]/g, mark); }
  function feedURL(config, operation, query, page) {
    if (operation === "latestUpdates") return config.base + "/";
    if (operation === "popular") return config.base + directoryPath(config) + "?page=" + page + "&order=popular";
    var path = page === 1 ? "/" : "/page/" + page + "/";
    return config.base + path + "?s=" + encodeURIComponent(query);
  }
  async function feed(context, operation, req, config) {
    var query = operation === "search" ? String(req.query || "") : "";
    var token = req.page && req.page.cursor, straight = withApostrophe(query, "'"), curly = withApostrophe(query, "\u2019");
    // The cursor remembers which apostrophe matched, so later pages ask for the same one.
    var form = operation === "search" && String(token || "").split("|")[1] === "search-curly" ? "search-curly" : operation;
    var cursor = parseCursor(token, form, query);
    var response = await fetch(context, feedURL(config, operation, form === "search-curly" ? curly : straight, cursor.sitePage));
    if (operation === "search" && !token && straight !== curly && response.status === 200 &&
        listingCards(response.body, config).length === 0) {
      form = "search-curly";
      response = await fetch(context, feedURL(config, operation, curly, cursor.sitePage));
    }
    if (response.status === 404 && operation === "search" && cursor.sitePage > 1) {
      return { ok: true, value: { items: [], nextCursor: null, exhausted: true } };
    }
    if (response.status < 200 || response.status >= 300) hostError("MangaThemesia HTTP " + response.status, response.status);
    var allRows = operation === "latestUpdates" ? latestRows(response.body, config) : listingCards(response.body, config);
    var limit = Math.max(1, Math.min(50, Number(req.page && req.page.limit) || 20));
    var items = allRows.slice(cursor.rowOffset, cursor.rowOffset + limit);
    var exhausted = allRows.length === 0 || (operation === "latestUpdates" && cursor.rowOffset + items.length >= allRows.length);
    var nextPage = cursor.sitePage, nextOffset = cursor.rowOffset + limit;
    if (operation === "latestUpdates") {
      nextOffset = cursor.rowOffset + limit;
    } else if (nextOffset >= allRows.length) { nextPage += 1; nextOffset = 0; }
    return { ok: true, value: { items: items, nextCursor: exhausted ? null : makeCursor(form, query, nextPage, nextOffset), exhausted: exhausted } };
  }
  function statusFrom(html) {
    var match = /<h1[^>]*>\s*Status\s*<\/h1>\s*<i>([^<]+)/i.exec(html);
    return match ? cleanText(match[1]).toLowerCase() : "unknown";
  }
  function tagsFrom(html) {
    var marker = html.search(/class=["'][^"']*mgen[^"']*["']/i);
    if (marker < 0) return [];
    var open = html.indexOf(">", marker), close = html.indexOf("</span>", open);
    var block = open >= 0 && close >= 0 ? html.slice(open + 1, close) : "";
    var tags = [], match, pattern = /<a\b[^>]*>([\s\S]*?)<\/a>/gi;
    while ((match = pattern.exec(block))) tags.push({ name: cleanText(match[1]) });
    return tags;
  }
  function tagNames(tags) {
    return tags.map(function (tag) { return tag.name.toLowerCase().replace(/[^a-z0-9]+/g, ""); })
      .filter(function (name) { return name; });
  }
  // These titles are never served, whatever the reader's settings. Browse cards carry no tags,
  // so the title's own page is the first place they can be recognised.
  function refuseExcluded(tags) {
    if (tagNames(tags).some(function (name) { return name === "lolicon" || name === "shotacon"; }))
      throw { code: "invalid_result", message: "This title is not available from this Source" };
  }
  function ratingFrom(tags) {
    var names = tagNames(tags);
    function any(list) { return list.some(function (name) { return names.indexOf(name) >= 0; }); }
    if (any(["hentai", "pornographic"])) return "pornographic";
    if (any(["adult", "erotica", "smut", "manhwahot"])) return "erotica";
    if (any(["ecchi", "mature"])) return "suggestive";
    return names.length ? "safe" : null; // No tags at all is unknown, never safe.
  }
  async function detail(context, req, config) {
    var html = (await fetch(context, listingURL(config, req.listingId))).body;
    var title = (html.match(/<h1\b[^>]*class=[\"'][^\"']*entry-title[^\"']*[\"'][^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || req.listingId;
    var descriptionMarker = html.search(/itemprop=["']description["']/i);
    var descriptionStart = descriptionMarker < 0 ? -1 : html.indexOf(">", descriptionMarker);
    var descriptionEnd = descriptionStart < 0 ? -1 : html.indexOf("</div>", descriptionStart);
    var description = descriptionEnd < 0 ? "" : html.slice(descriptionStart + 1, descriptionEnd);
    var coverTag = (html.match(/<div\b[^>]*class=[\"'][^\"']*\bthumb\b[^\"']*[\"'][^>]*>[\s\S]*?<img\b[^>]*>/i) || [])[0] || "";
    var cover = attribute(coverTag, "src");
    var tags = tagsFrom(html);
    refuseExcluded(tags);
    var rating = ratingFrom(tags);
    var value = { title: cleanText(title), description: cleanText(description), tags: tags,
      status: statusFrom(html), coverURL: cover ? absoluteURL(config.base, cover) : "" };
    if (rating) value.contentRating = rating;
    var year = /<h1[^>]*>\s*Released\s*<\/h1>\s*<i>\s*([0-9]{4})\b/i.exec(html);
    if (year) value.year = Number(year[1]);
    return { ok: true, value: value };
  }
  function chaptersFrom(html, config) {
    var output = [], marker = html.search(/id=["']chapterlist["']/i);
    var list = marker >= 0 ? html.slice(marker) : html;
    var pattern = /<li\b[^>]*data-num=["']([^"']+)["'][^>]*>([\s\S]*?)<\/li>/gi, match;
    while ((match = pattern.exec(list))) {
      var link = /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(match[2]);
      if (!link) continue;
      var id = chapterID(config, attribute(link[1], "href"));
      if (!id) continue;
      var title = (match[2].match(/<span\b[^>]*class=["'][^"']*chapternum[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1] || link[2];
      var date = (match[2].match(/<span\b[^>]*class=["'][^"']*chapterdate[^"']*["'][^>]*>([\s\S]*?)<\/span>/i) || [])[1] || "";
      var item = { id: id, number: match[1], title: cleanText(title) };
      if (date) { var parsed = Date.parse(cleanText(date)); if (!isNaN(parsed)) item.publishedAt = new Date(parsed).toISOString(); }
      output.push(item);
    }
    return output;
  }
  async function chapters(context, req, config) {
    var id = req.listingId || req.mangaId;
    var html = (await fetch(context, listingURL(config, id))).body;
    refuseExcluded(tagsFrom(html));
    return { ok: true, value: { items: chaptersFrom(html, config) } };
  }
  async function pages(context, req, config) {
    var id = String(req.chapterId || "");
    if (!id || id.indexOf("/") >= 0 || id.indexOf("\\") >= 0) throw { code: "invalid_request", message: "Invalid root chapter id" };
    var html = (await fetch(context, config.base + "/" + encodeURIComponent(id) + "/")).body;
    var marker = /ts_reader\.run\s*\(/i.exec(html);
    if (!marker) throw { code: "invalid_result", message: "Chapter page has no ts_reader image data (chapter may be locked)" };
    var start = marker.index + marker[0].length;
    while (/\s/.test(html.charAt(start))) start += 1;
    var depth = 0, inString = false, escaped = false, end = -1;
    for (var index = start; index < html.length; index += 1) {
      var character = html.charAt(index);
      if (inString) {
        if (escaped) escaped = false;
        else if (character === "\\") escaped = true;
        else if (character === '"') inString = false;
      } else if (character === '"') inString = true;
      else if (character === "{") depth += 1;
      else if (character === "}") {
        depth -= 1;
        if (depth === 0) { end = index + 1; break; }
      }
    }
    if (end < 0) throw { code: "invalid_result", message: "Invalid ts_reader image data" };
    var data;
    try { data = JSON.parse(html.slice(start, end)); } catch (error) { throw { code: "invalid_result", message: "Invalid ts_reader image data" }; }
    var images = data && data.sources && data.sources[0] && data.sources[0].images;
    if (!Array.isArray(images) || !images.length) throw { code: "invalid_result", message: "Chapter has no reader images" };
    var baseOrigin = /^https:\/\/[^/]+/i.exec(config.base);
    var allowed = Array.isArray(config.assetOrigins) ? config.assetOrigins : [baseOrigin ? baseOrigin[0] : config.base];
    var items = images.map(function (url) {
      var absolute = String(url), origin = /^https:\/\/[^/]+/i.exec(absolute);
      if (!origin || !allowed.some(function (item) { return origin[0].toLowerCase() === String(item).toLowerCase(); })) {
        throw { code: "invalid_result", message: "Reader image is outside declared asset origins" };
      }
      return { url: absolute };
    });
    return { ok: true, value: { items: items } };
  }
  async function invoke(operation, requestData, context) {
    try {
      var config = configFor(context);
      if (!config) return fail("invalid_request", "MangaThemesia requires baseURL and directory configuration");
      if (operation === "webURL") return { ok: true, value: { url: listingURL(config, requestData.listingId) } };
      if (operation === "search" || operation === "popular" || operation === "latestUpdates") return await feed(context, operation, requestData, config);
      if (operation === "detail") return await detail(context, requestData, config);
      if (operation === "chapters") return await chapters(context, requestData, config);
      if (operation === "pages") return await pages(context, requestData, config);
      return fail("unsupported", "Unsupported MangaThemesia operation");
    } catch (error) {
      if (error && (error.code === "invalid_request" || error.code === "invalid_result")) return fail(error.code, error.message);
      if (error && error.hostErrorCode) {
        var mapped = { code: error.hostErrorCode, message: error.message };
        if (typeof error.retryAfterSeconds === "number") mapped.retryAfterSeconds = error.retryAfterSeconds;
        if (error.details) mapped.details = error.details;
        return { ok: false, error: mapped };
      }
      throw error;
    }
  }
  registerEngine("mangaThemesiaTheme", { invoke: invoke });
})();
