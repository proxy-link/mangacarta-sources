(function () {
  "use strict";

  var CURSOR_PREFIX = "mangakatana-v1";
  function problem(code, message, details) { throw { code: code, message: message, details: details }; }
  function settings(context) {
    var value = context.source.configuration || {};
    var base = String(value.baseURL || "").replace(/\/$/, "");
    var directory = String(value.directory || "");
    if (!/^https:\/\/[a-z0-9.-]+$/i.test(base) || !/^[a-z0-9-]+$/i.test(directory) ||
        !/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(value.pageArray || "") || !Array.isArray(value.assetOrigins)) {
      problem("invalid_request", "MangaKatana requires baseURL, directory, pageArray and assetOrigins");
    }
    return { base: base, directory: directory, pageArray: value.pageArray, assets: value.assetOrigins };
  }
  function entities(value) {
    return String(value || "").replace(/&#(x[0-9a-f]+|[0-9]+);/gi, function (_, number) {
      var code = number.charAt(0).toLowerCase() === "x" ? parseInt(number.slice(1), 16) : Number(number);
      return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : "�";
    }).replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
  }
  function text(value) { return entities(String(value || "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim(); }
  function attr(tag, name) {
    var match = new RegExp("(?:^|\\s)" + name + "\\s*=\\s*([\"'])([\\s\\S]*?)\\1", "i").exec(tag);
    return match ? entities(match[2]) : "";
  }
  function markup(html) { return html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi, ""); }
  // Only the site's nested div sections are needed; no DOM or page scripts are executed.
  function section(html, attribute, value) {
    var tags = /<\/?div\b[^>]*>/gi, match, start = -1, depth = 0;
    while ((match = tags.exec(html))) {
      var close = /^<\//.test(match[0]);
      if (start < 0 && !close) {
        var candidate = attr(match[0], attribute);
        if (attribute === "class" ? candidate.split(/\s+/).indexOf(value) >= 0 : candidate === value) {
          start = tags.lastIndex; depth = 1;
        }
      } else if (start >= 0) {
        depth += close ? -1 : 1;
        if (depth === 0) return html.slice(start, match.index);
      }
    }
    return null;
  }
  function absolute(config, value) {
    value = String(value || "").trim();
    if (value.indexOf("//") === 0) return "https:" + value;
    if (value.charAt(0) === "/") return config.base + value;
    return value;
  }
  function origin(url) {
    var match = /^https:\/\/([a-z0-9.-]+)(?=\/|$)/i.exec(url);
    return match ? "https://" + match[1].toLowerCase() : "";
  }
  function asset(config, value) {
    var url = absolute(config, value), allowed = origin(url);
    if (!allowed || config.assets.indexOf(allowed) < 0 || /[\s\\\u0000-\u001f]/.test(url)) {
      problem("invalid_response", "Asset URL is outside declared origins");
    }
    return url;
  }
  function validSegment(value, listing) {
    if (typeof value !== "string" || !/^(?:[a-z0-9._~-]|%[a-f0-9]{2})+$/i.test(value)) return false;
    var decoded;
    try { decoded = decodeURIComponent(value); } catch (_) { return false; }
    if (/[\\\/%?#\s\u0000-\u001f]/.test(decoded) || decoded === "." || decoded === "..") return false;
    return listing ? /\.[0-9]+$/.test(value) : /^c[0-9]+(?:\.[0-9]+)*(?:-[a-z0-9_-]+)?$/i.test(value);
  }
  function validID(id, chapter) {
    if (typeof id !== "string") return false;
    var parts = id.split("/");
    return parts.length === (chapter ? 2 : 1) && validSegment(parts[0], true) && (!chapter || validSegment(parts[1], false));
  }
  function pathID(config, href, chapter) {
    var url = absolute(config, href), prefix = config.base + "/" + config.directory + "/";
    if (url.indexOf(prefix) !== 0) return "";
    var id = url.slice(prefix.length).replace(/\/$/, "");
    return validID(id, chapter) ? id : "";
  }
  function pageURL(config, id, chapter) {
    if (!validID(id, chapter)) problem("invalid_request", "Invalid MangaKatana identity");
    return config.base + "/" + config.directory + "/" + id;
  }
  function cover(block, config) {
    var image = /<img\b[^>]*>/i.exec(block);
    if (!image) return null;
    var value = attr(image[0], "data-src") || attr(image[0], "lazy-src") || attr(image[0], "data-lazy-src") || attr(image[0], "src");
    return !value || /^data:/i.test(value) ? null : asset(config, value);
  }
  function tagsFrom(block) {
    var genres = section(block, "class", "genres") || "", pattern = /<a\b[^>]*>([\s\S]*?)<\/a>/gi, match, result = [];
    while ((match = pattern.exec(genres))) { var name = text(match[1]); if (name) result.push({ name: name }); }
    return result;
  }
  function rating(tags) {
    var names = tags.map(function (tag) { return tag.name.toLowerCase(); });
    if (names.indexOf("adult") >= 0 || names.indexOf("erotica") >= 0) return "erotica";
    if (names.indexOf("ecchi") >= 0) return "suggestive";
    return null; // Absence of adult evidence is unknown, never safe.
  }
  function statusFrom(block) {
    var status = /class=["'][^"']*\bstatus\s+(ongoing|completed|cancelled)\b/i.exec(block);
    return status ? status[1].toLowerCase() : null;
  }
  function cards(html, config, operation) {
    var scoped = section(markup(html), "id", operation === "popular" ? "hot_book" : "book_list");
    if (scoped === null) {
      if (!html.trim()) return [];
      problem("invalid_response", "Missing MangaKatana feed section");
    }
    var pattern = /<div\b[^>]*>/gi, match, starts = [], output = [], seen = Object.create(null);
    while ((match = pattern.exec(scoped))) if (attr(match[0], "class").split(/\s+/).indexOf("item") >= 0) starts.push(match.index);
    starts.forEach(function (start, index) {
      var block = scoped.slice(start, starts[index + 1] || scoped.length);
      var title = /<h3\b[^>]*class=["'][^"']*\btitle\b[^"']*["'][^>]*>\s*<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(block);
      if (!title) return;
      var id = pathID(config, attr(title[1], "href"), false);
      if (!id || seen[id]) return;
      seen[id] = true;
      var item = { id: id, title: text(title[2]) }, image = cover(block, config), contentRating = rating(tagsFrom(block));
      if (image) item.coverURL = image;
      if (contentRating) item.contentRating = contentRating;
      var status = statusFrom(block);
      if (status) item.status = status;
      if (operation !== "latestUpdates") { output.push(item); return; }
      var chapters = section(block, "class", "chapters") || "", link = /<a\b([^>]*)>/gi, anchor;
      while ((anchor = link.exec(chapters))) {
        var chapter = pathID(config, attr(anchor[1], "href"), true);
        if (chapter && chapter.split("/")[0] === id) { output.push({ chapterId: chapter, listing: item }); break; }
      }
    });
    return output;
  }
  // A search with exactly one match redirects to that title's page instead of listing it.
  function onlyMatch(html, config, finalURL) {
    var id = pathID(config, finalURL, false), block = id && section(markup(html), "id", "single_book");
    var title = block && /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(block);
    if (!title) return null;
    var item = { id: id, title: text(title[1]) }, image = cover(section(block, "class", "cover") || "", config);
    var contentRating = rating(tagsFrom(block)), status = statusFrom(block);
    if (image) item.coverURL = image;
    if (contentRating) item.contentRating = contentRating;
    if (status) item.status = status;
    return item;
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
        !Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(offset) || offset < 0 || (operation === "popular" && page !== 1)) {
      problem("invalid_request", "Invalid MangaKatana cursor");
    }
    return { page: page, offset: offset };
  }
  async function request(context, url) {
    context.signal.throwIfAborted();
    var response = await context.host.http.request({ url: url, method: "GET", headers: {}, responseType: "text" });
    context.signal.throwIfAborted();
    if (response.status === 429) {
      throw { code: "rate_limited", message: "MangaKatana rate limit", retryAfterSeconds: response.retryAfterSeconds };
    }
    return response;
  }
  function checkHTTP(response) {
    if (response.status < 200 || response.status >= 300) problem("http", "MangaKatana HTTP failure", { status: response.status });
    return response.body;
  }
  function feedURL(config, operation, query, page) {
    if (operation === "popular") return config.base + "/";
    var suffix = page > 1 ? "/page/" + page : "";
    if (operation === "search") return config.base + (suffix || "/") + "?search=" + encodeURIComponent(query) + "&search_by=m_name";
    return config.base + (operation === "newTitles" ? "/new-manga" : "/latest") + suffix;
  }
  async function feed(context, config, operation, req) {
    var query = operation === "search" ? String(req.query || "") : "";
    var cursor = readCursor(config, operation, query, req.page && req.page.cursor);
    var response = await request(context, feedURL(config, operation, query, cursor.page));
    if (response.status === 404 && cursor.page > 1) return { items: [], nextCursor: null, exhausted: true };
    var html = checkHTTP(response), only = operation === "search" ? onlyMatch(html, config, response.finalURL) : null;
    if (only) return { items: [only], nextCursor: null, exhausted: true };
    var rows = cards(html, config, operation), limit = req.page.limit;
    if (cursor.offset > rows.length) problem("invalid_request", "Cursor is beyond the current site page");
    var items = rows.slice(cursor.offset, cursor.offset + limit), nextOffset = cursor.offset + items.length;
    var exhausted = rows.length === 0 || (operation === "popular" && nextOffset >= rows.length);
    var nextPage = cursor.page;
    if (operation !== "popular" && nextOffset >= rows.length) { nextPage += 1; nextOffset = 0; }
    return { items: items, nextCursor: exhausted ? null : cursorToken(config, operation, query, nextPage, nextOffset), exhausted: exhausted };
  }
  async function detailHTML(context, config, id) {
    var html = checkHTTP(await request(context, pageURL(config, id, false)));
    var block = section(markup(html), "id", "single_book");
    if (block === null || !/<h1\b/.test(block)) problem("invalid_response", "Missing MangaKatana detail");
    return block;
  }
  async function detail(context, config, req) {
    var block = await detailHTML(context, config, req.listingId), tags = tagsFrom(block), result = { tags: tags };
    var summary = section(block, "class", "summary") || "", paragraphs = summary.match(/<p\b[^>]*>[\s\S]*?<\/p>/gi);
    result.description = text(paragraphs ? paragraphs.join(" ") : summary.replace(/<div\b[^>]*class=["']label["'][^>]*>[\s\S]*?<\/div>/i, ""));
    var authors = section(block, "class", "authors") || "", links = /<a\b[^>]*>([\s\S]*?)<\/a>/gi, match;
    result.authors = [];
    while ((match = links.exec(authors))) result.authors.push(text(match[1]));
    var contentRating = rating(tags);
    if (contentRating) result.contentRating = contentRating;
    var status = statusFrom(block);
    if (status) result.status = status;
    return result;
  }
  async function chapters(context, config, req) {
    var block = await detailHTML(context, config, req.listingId), list = section(block, "class", "chapters");
    if (list === null) problem("invalid_response", "Missing MangaKatana chapter table");
    var rows = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi, match, output = [], seen = Object.create(null);
    while ((match = rows.exec(list))) {
      var chapterBlock = section(match[1], "class", "chapter"), link = chapterBlock && /<a\b([^>]*)>([\s\S]*?)<\/a>/i.exec(chapterBlock);
      if (!link) continue;
      var id = pathID(config, attr(link[1], "href"), true);
      if (!id || id.split("/")[0] !== req.listingId || seen[id]) continue;
      seen[id] = true;
      var title = text(link[2]), number = /\bChapter\s+(\d+(?:\.\d+)?)/i.exec(title), item = { id: id, title: title };
      if (number) item.number = number[1];
      var date = text(section(match[1], "class", "update_time") || ""), instant = Date.parse(date + " 00:00:00 GMT");
      if (date && !isNaN(instant)) item.publishedAt = new Date(instant).toISOString();
      output.push(item);
    }
    return { items: output };
  }
  // Mask strings and comments solely to locate a declaration, never evaluate site code.
  function codeMask(script) {
    return script.replace(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g,
      function (part) { return part.replace(/[^\r\n]/g, " "); });
  }
  function stringArray(script, start) {
    var index = start, images = [];
    function whitespace() { while (/\s/.test(script.charAt(index)) && index < script.length) index += 1; }
    function invalid() { problem("invalid_response", "Unsupported MangaKatana page-array syntax"); }
    while (index < script.length) {
      whitespace();
      if (script.charAt(index) === "]") { index += 1; break; }
      var quote = script.charAt(index++), value = "", closed = false;
      if (quote !== "'" && quote !== '"') invalid();
      while (index < script.length) {
        var character = script.charAt(index++);
        if (character === quote) { closed = true; break; }
        if (character === "\\") {
          var escaped = script.charAt(index++);
          if (escaped === "u") {
            var hex = script.slice(index, index + 4);
            if (!/^[a-f0-9]{4}$/i.test(hex)) invalid();
            value += String.fromCharCode(parseInt(hex, 16)); index += 4;
          } else if (escaped === quote || escaped === "\\" || escaped === "/" || escaped === '"' || escaped === "'") value += escaped;
          else invalid();
        } else { if (/[\r\n\u0000-\u001f]/.test(character)) invalid(); value += character; }
      }
      if (!closed) invalid();
      images.push(value); whitespace();
      if (script.charAt(index) === "]") { index += 1; break; }
      if (script.charAt(index++) !== ",") invalid();
    }
    whitespace();
    if (script.charAt(index) !== ";" || !images.length) invalid();
    return images;
  }
  async function pages(context, config, req) {
    var html = checkHTTP(await request(context, pageURL(config, req.chapterId, true)));
    // Ignore inactive HTML comments while preserving raw text inside active scripts.
    html = html.replace(/<!--[\s\S]*?-->|<script\b[^>]*>[\s\S]*?<\/script>/gi,
      function (part) { return part.indexOf("<!--") === 0 ? "" : part; });
    var scripts = /<script\b[^>]*>([\s\S]*?)<\/script>/gi, script, images = null;
    while ((script = scripts.exec(html))) {
      var mask = codeMask(script[1]), pattern = new RegExp("\\b(?:var|let|const)\\s+" + config.pageArray + "\\s*=\\s*\\[", "g"), match;
      while ((match = pattern.exec(mask))) {
        if (images !== null) problem("invalid_response", "Ambiguous MangaKatana page arrays");
        images = stringArray(script[1], pattern.lastIndex);
      }
    }
    if (!images) problem("invalid_response", "Missing MangaKatana page array");
    var count = /\bdata-pages=["']([0-9]+)["']/i.exec(html);
    if (count && Number(count[1]) !== images.length) problem("invalid_response", "Incomplete MangaKatana page array");
    return { items: images.map(function (image) { return { url: asset(config, image), headers: {} }; }) };
  }
  async function invoke(operation, req, context) {
    try {
      var config = settings(context), value;
      if (["search", "popular", "latestUpdates", "newTitles"].indexOf(operation) >= 0) value = await feed(context, config, operation, req);
      else if (operation === "detail") value = await detail(context, config, req);
      else if (operation === "chapters") value = await chapters(context, config, req);
      else if (operation === "pages") value = await pages(context, config, req);
      else if (operation === "webURL") value = { url: pageURL(config, req.listingId, false) };
      else problem("unsupported", "Unsupported MangaKatana operation");
      return { ok: true, value: value };
    } catch (error) {
      if (!error || !(error.code || error.hostErrorCode)) throw error;
      var mapped = { code: error.hostErrorCode || error.code, message: error.message || "MangaKatana failure" };
      if (error.details) mapped.details = error.details;
      if (typeof error.retryAfterSeconds === "number") mapped.retryAfterSeconds = error.retryAfterSeconds;
      return { ok: false, error: mapped };
    }
  }
  registerEngine("mangaKatana", { invoke: invoke });
})();
