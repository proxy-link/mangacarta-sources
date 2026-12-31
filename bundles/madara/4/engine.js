(function () {
  "use strict";

  // Configuration keys: baseURL (required), directory (required), and optional selectors.
  var CURSOR_PREFIX = "madara-v1";

  function configuration(context) {
    return context.source.configuration || {};
  }

  function fail(code, message, retryAfterSeconds, details) {
    var error = { code: code, message: message };
    if (typeof retryAfterSeconds === "number") error.retryAfterSeconds = retryAfterSeconds;
    if (details) error.details = details;
    return { ok: false, error: error };
  }

  function hostError(message, status) {
    throw { hostErrorCode: "http", message: message, details: { status: status } };
  }

  function rateLimited(seconds) {
    throw { hostErrorCode: "rate_limited", message: "Madara rate limit",
            retryAfterSeconds: seconds };
  }

  function settings(context) {
    var config = configuration(context);
    if (!config.baseURL || !config.directory) {
      return { error: fail("invalid_request", "Madara requires baseURL and directory configuration") };
    }
    return {
      base: String(config.baseURL).replace(/\/$/, ""),
      directory: String(config.directory).replace(/^\/+|\/+$/g, ""),
      readingMode: READING_MODES.indexOf(config.readingMode) >= 0 ? config.readingMode : null
    };
  }

  // Host API 1.5 `detail.readingMode`. Older hosts ignore it.
  var READING_MODES = ["rightToLeft", "leftToRight", "vertical"];

  // The site's own "Type" row, mapped only where it is unambiguous. "Manga" gives no hint:
  // Madara sites mislabel strips as Manga (LilyManga does), and the host's default is
  // already right to left. A site whose every title is a strip sets `readingMode` in its
  // configuration, which wins over the Type row.
  var TYPE_READING_MODES = { manhwa: "vertical", manhua: "vertical", webtoon: "vertical", comic: "leftToRight" };

  function readingModeHint(html, config) {
    if (config.readingMode) return config.readingMode;
    var match = html.match(/<h5>\s*Type\s*<\/h5>\s*<\/div>\s*<div class=["']summary-content["'][^>]*>([\s\S]*?)<\/div>/i);
    if (!match) return null;
    return TYPE_READING_MODES[decodeEntities(match[1]).toLowerCase()] || null;
  }

  function directoryPath(config) {
    return "/" + config.directory + "/";
  }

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
    return String(value)
      .replace(/&#([0-9]+);/g, function (_, decimal) { return String.fromCodePoint(Number(decimal)); })
      .replace(/&#x([0-9a-f]+);/gi, function (_, hex) { return String.fromCodePoint(parseInt(hex, 16)); })
      .replace(/&quot;/g, '"')
      .replace(/&#038;/g, "&")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function attribute(tag, name) {
    var match = new RegExp("\\b" + name + "\\s*=\\s*([\\\"'])(.*?)\\1", "i").exec(tag);
    return match ? match[2] : "";
  }

  function pathID(config, href) {
    var path = pathname(config.base, href);
    var prefix = directoryPath(config);
    if (path.indexOf(prefix) !== 0) return "";
    return path.slice(prefix.length).replace(/\/$/, "");
  }

  function parseCards(html, config) {
    var cards = [];
    var cardPattern = /<div\b(?=[^>]*class=["'][^"']*\bpage-item-detail\b)[^>]*>[\s\S]*?(?=<div\b(?=[^>]*class=["'][^"']*\bpage-item-detail\b)|$)/gi;
    var card;
    while ((card = cardPattern.exec(html))) {
      var block = card[0];
      var titleMatch = /<h[1-6]\b[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>[\s\S]*?<\/h[1-6]>/i.exec(block);
      if (!titleMatch) continue;
      var id = pathID(config, attribute(titleMatch[1], "href"));
      if (!id) continue;
      var imageTag = /<img\b[^>]*>/i.exec(block);
      var coverSource = imageTag ? attribute(imageTag[0], "data-src") ||
        attribute(imageTag[0], "data-lazy-src") || attribute(imageTag[0], "src") : "";
      var cover = coverSource && !/^data:/i.test(coverSource.trim()) ?
        absoluteURL(config.base, coverSource.trim()) : "";
      var chapterMatch = /<(?:span|div)\b[^>]*class=["'][^"']*\bchapter(?:\s|["'])[^>]*>[\s\S]*?<a\b([^>]*)>/i.exec(block);
      var chapterID = chapterMatch ? pathID(config, attribute(chapterMatch[1], "href")) : "";
      cards.push({ id: id, title: decodeEntities(titleMatch[2]), coverURL: cover, chapterId: chapterID });
    }
    return cards;
  }

  function cursorSignature(payload) {
    var hash = 2166136261;
    var value = payload + "|madara-theme-cursor-v1";
    for (var index = 0; index < value.length; index += 1) {
      hash ^= value.charCodeAt(index);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }

  function parseCursor(cursor, operation, query) {
    if (cursor === null || cursor === undefined || cursor === "") return { sitePage: 1, rowOffset: 0 };
    var parts = String(cursor).split("|");
    var payload = parts.slice(0, 5).join("|");
    if (parts.length !== 6 || parts[0] !== CURSOR_PREFIX || parts[1] !== operation ||
        cursorSignature(payload) !== parts[5]) {
      throw { code: "invalid_request", message: "Invalid Madara pagination cursor" };
    }
    var decodedQuery;
    try {
      decodedQuery = decodeURIComponent(parts[2]);
    } catch (error) {
      throw { code: "invalid_request", message: "Invalid Madara pagination cursor" };
    }
    var sitePage = Number(parts[3]);
    var rowOffset = Number(parts[4]);
    if (decodedQuery !== query || !Number.isInteger(sitePage) || sitePage < 1 ||
        !Number.isInteger(rowOffset) || rowOffset < 0) {
      throw { code: "invalid_request", message: "Invalid Madara pagination cursor" };
    }
    return { sitePage: sitePage, rowOffset: rowOffset };
  }

  function makeCursor(operation, query, sitePage, rowOffset) {
    var payload = CURSOR_PREFIX + "|" + operation + "|" + encodeURIComponent(query) + "|" + sitePage + "|" + rowOffset;
    return payload + "|" + cursorSignature(payload);
  }

  function listingURL(config, id) {
    return config.base + directoryPath(config) + id.split("/").map(encodeURIComponent).join("/") + "/";
  }

  async function request(context, url, method, referer) {
    context.signal.throwIfAborted();
    var response = await context.host.http.request({
      url: url,
      method: method || "GET",
      headers: referer ? { Referer: referer } : {},
      responseType: "text"
    });
    context.signal.throwIfAborted();
    if (response.status === 429) rateLimited(response.retryAfterSeconds);
    if (response.status < 200 || response.status >= 300) {
      hostError("Madara HTTP " + response.status, response.status);
    }
    return response.body;
  }

  function pageRequestURL(config, operation, query, sitePage) {
    var basePath = config.base + directoryPath(config);
    var path = sitePage === 1 ? basePath : basePath + "page/" + sitePage + "/";
    // The site matches an apostrophe exactly and stores a straight one; an iPhone types a curly one.
    if (operation === "search") query = query.replace(/[\u2018\u2019\u02bc]/g, "'");
    if (operation === "search") return path.replace(directoryPath(config), "/") + "?s=" + encodeURIComponent(query) + "&post_type=wp-manga";
    return path + "?m_orderby=" + (operation === "popular" ? "views" : "latest");
  }

  function chapterNumber(title) {
    var match = String(title).match(/\d+(?:\.\d+)?/);
    return match ? match[0] : null;
  }

  async function listing(context, operation, req, config) {
    var query = operation === "search" ? String(req.query || "") : "";
    var cursor = parseCursor(req.page && req.page.cursor, operation, query);
    var url = pageRequestURL(config, operation, query, cursor.sitePage);
    var response;
    try {
      response = await context.host.http.request({ url: url, method: "GET", headers: {}, responseType: "text" });
      context.signal.throwIfAborted();
    } catch (error) {
      throw error;
    }
    if (response.status === 404 && cursor.sitePage > 1) {
      return { ok: true, value: { items: [], nextCursor: null, exhausted: true } };
    }
    if (response.status === 429) rateLimited(response.retryAfterSeconds);
    if (response.status < 200 || response.status >= 300) {
      hostError("Madara HTTP " + response.status, response.status);
    }
    var html = response.body;
    var allRows = parseCards(html, config);
    var limit = Math.max(1, Math.min(50, Number(req.page && req.page.limit) || 20));
    var items = allRows.slice(cursor.rowOffset, cursor.rowOffset + limit);
    if (operation === "latestUpdates") {
      items = items.filter(function (item) { return item.chapterId !== ""; }).map(function (item) {
        return { chapterId: item.chapterId, listing: { id: item.id, title: item.title, coverURL: item.coverURL } };
      });
    }
    var nextPage = cursor.sitePage;
    var nextOffset = cursor.rowOffset + limit;
    if (nextOffset >= allRows.length) {
      nextPage += 1;
      nextOffset = 0;
    }
    var exhausted = allRows.length === 0;
    return {
      ok: true,
      value: {
        items: items,
        nextCursor: exhausted ? null : makeCursor(operation, query, nextPage, nextOffset),
        exhausted: exhausted
      }
    };
  }

  function statusFrom(html) {
    var match = /<h5>\s*Status\s*<\/h5>\s*<\/div>\s*<div class=["']summary-content["'][^>]*>\s*([^<]+)/i.exec(html);
    var name = match ? match[1].trim().toLowerCase() : "";
    if (name === "canceled") name = "cancelled";
    if (name === "on hold") name = "hiatus";
    return ["ongoing", "completed", "hiatus", "cancelled"].indexOf(name) >= 0 ? name : null;
  }
  async function detail(context, req, config) {
    var html = await request(context, listingURL(config, req.listingId));
    var title = (html.match(/<div class=["']post-title["'][^>]*>[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i) || [])[1] || req.listingId;
    var description = (html.match(/<div class=["']description-summary["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || "";
    var tags = [];
    var genreBlock = (html.match(/<div class=["']genres-content["'][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || "";
    genreBlock.replace(/<a\b[^>]*>([\s\S]*?)<\/a>/gi, function (_, tag) { tags.push({ name: decodeEntities(tag) }); });
    var value = { title: decodeEntities(title), description: decodeEntities(description), tags: tags };
    var readingMode = readingModeHint(html, config);
    if (readingMode) value.readingMode = readingMode;
    var status = statusFrom(html);
    if (status) value.status = status;
    return { ok: true, value: value };
  }

  async function chapters(context, req, config) {
    var listingID = req.listingId || req.mangaId;
    var referer = listingURL(config, listingID);
    var html = await request(context, referer + "ajax/chapters/", "POST", referer);
    var items = [];
    var pattern = /<li\b(?=[^>]*class=["'][^"']*\bwp-manga-chapter\b)[^>]*>[\s\S]*?<a\b([^>]*)>([\s\S]*?)<\/a>[\s\S]*?<\/li>/gi;
    var match;
    while ((match = pattern.exec(html))) {
      var id = pathID(config, attribute(match[1], "href"));
      if (!id) continue;
      var title = decodeEntities(match[2]);
      items.push({ id: id, number: chapterNumber(title), title: title });
    }
    return { ok: true, value: { items: items } };
  }

  async function pages(context, req, config) {
    var chapterPath = String(req.chapterId).split("/").map(encodeURIComponent).join("/");
    var html = await request(context, config.base + directoryPath(config) + chapterPath + "/");
    var items = [];
    var pattern = /<img\b[^>]*>/gi;
    var match;
    while ((match = pattern.exec(html))) {
      var tag = match[0];
      if (!/class=["'][^"']*\bwp-manga-chapter-img\b/i.test(tag)) continue;
      var source = attribute(tag, "data-src") || attribute(tag, "data-lazy-src") || attribute(tag, "src");
      if (source && !/^data:image\//i.test(source.trim())) items.push({ url: absoluteURL(config.base, source) });
    }
    return { ok: true, value: { items: items } };
  }

  async function invoke(operation, requestData, context) {
    try {
      var config = settings(context);
      if (config.error) return config.error;
      if (operation === "webURL") return { ok: true, value: { url: listingURL(config, requestData.listingId) } };
      if (operation === "search" || operation === "popular" || operation === "latestUpdates") {
        return await listing(context, operation, requestData, config);
      }
      if (operation === "detail") return await detail(context, requestData, config);
      if (operation === "chapters") return await chapters(context, requestData, config);
      if (operation === "pages") return await pages(context, requestData, config);
      return fail("unsupported", "Unsupported Madara operation");
    } catch (error) {
      if (error && error.code === "invalid_request") return fail(error.code, error.message);
      if (error && error.hostErrorCode) {
        return fail(error.hostErrorCode, error.message, error.retryAfterSeconds, error.details);
      }
      throw error;
    }
  }

  registerEngine("madaraTheme", { invoke: invoke });
})();
