(function () {
  "use strict";
  function esc(s) { return String(s).replace(/&amp;/g, "&").replace(/&#038;/g, "&").replace(/&quot;/g, '"').replace(/&#8217;/g, "’").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); }
  function cfg(c) { return c.source.configuration || {}; }
  function url(c, path) { return cfg(c).baseURL.replace(/\/$/, "") + path; }
  function page(c, req) { var p = req.page || {}; var lim = Math.max(1, Math.min(50, Number(p.limit) || 20)); var off = Number(p.cursor || 0); return { limit:lim, offset:off }; }
  async function get(c, href, method, referer) {
    var r = await c.host.http.request({url:href, method:method || "GET", headers:referer ? {Referer:referer} : {}, responseType:"text"});
    if (r.status < 200 || r.status >= 300) throw {hostErrorCode:"http", message:"Madara HTTP " + r.status};
    return r.body;
  }
  function rows(html, c) {
    var x = cfg(c), path = "/" + String(x.directory || "comic").replace(/^\/+|\/+$/g, "") + "/";
    var re = new RegExp('<div[^>]*class="[^"]*page-item-detail[^"]*"[\\s\\S]*?<a[^>]*href="([^"]*' + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '[^"]*)"[^>]*>[\\s\\S]*?<img[^>]*src="([^"]*)"[^>]*>[\\s\\S]*?<h[1-6][^>]*>[\\s\\S]*?<a[^>]*href="([^"]*' + path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + '[^"]*)"[^>]*>([\\s\\S]*?)<\\/a>', "gi");
    var out=[], m; while ((m=re.exec(html))) { var id=m[3].split("/").filter(Boolean).pop(); out.push({id:id,title:esc(m[4]),coverURL:m[2].trim()}); }
    return out;
  }
  function number(s) { var m=String(s).match(/\d+(?:\.\d+)?/); return m ? m[0] : null; }
  async function invoke(op, req, c) {
    var x=cfg(c), p=page(c,req), base=x.baseURL.replace(/\/$/, ""), dir="/"+String(x.directory||"comic").replace(/^\/+|\/+$/g, "")+"/";
    if (op==="webURL") return {ok:true,value:{url:base+dir+encodeURIComponent(req.listingId)+"/"}};
    if (op==="search" || op==="popular" || op==="latestUpdates") {
      var href= op==="search" ? base+"/?s="+encodeURIComponent(req.query)+"&post_type=wp-manga" : base+dir+(p.offset ? "page/"+(Math.floor(p.offset/p.limit)+1)+"/" : "");
      if(op==="latestUpdates" && !p.offset) href=base+dir;
      var html=await get(c,href);
      var raw=rows(html,c); var list=op==="search" ? raw.slice(p.offset,p.offset+p.limit) : raw.slice(0,p.limit);
      var items=op==="latestUpdates" ? list.map(function(a){return {chapterId:a.id,listing:{id:a.id,title:a.title,coverURL:a.coverURL}};}) : list;
      var exhausted=op==="search" ? p.offset+list.length>=raw.length : raw.length<p.limit;
      return {ok:true,value:{items:items,nextCursor:exhausted?null:String(p.offset+p.limit),exhausted:exhausted}};
    }
    if(op==="detail") {
      var d=await get(c,base+dir+encodeURIComponent(req.listingId)+"/");
      var title=(d.match(/<div class="post-title">[\s\S]*?<h1[^>]*>([\s\S]*?)<\/h1>/i)||[])[1]||req.listingId;
      var desc=(d.match(/<div class="description-summary">([\s\S]*?)<\/div>/i)||d.match(/<div class="summary__content[^\"]*">([\s\S]*?)<\/div>/i)||[])[1]||"";
      var tags=[], tagRe=/<div class="genres-content">([\s\S]*?)<\/div>/i.exec(d); if(tagRe) tagRe[1].replace(/<a[^>]*>([\s\S]*?)<\/a>/g,function(_,v){tags.push({name:esc(v)});});
      return {ok:true,value:{description:esc(desc),tags:tags}};
    }
    if(op==="chapters") {
      var detailURL=base+dir+encodeURIComponent(req.listingId)+"/", dh=await get(c,detailURL), ajax=(dh.match(/<div id="manga-chapters-holder" data-id="([^"]+)"/)||[])[1];
      var frag=await get(c,detailURL+"ajax/chapters/","POST",detailURL), out=[], re=/<li[^>]*class="[^"]*wp-manga-chapter[^\"]*"[^>]*>[\s\S]*?<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]*?<\/li>/gi,m;
      while((m=re.exec(frag))){var parts=m[1].replace(/\/$/,"").split("/").filter(Boolean); var id=parts.slice(parts.indexOf(String(x.directory||"comic"))+1).join("/"); var t=esc(m[2]); out.push({id:id,number:number(t),title:t});}
      return {ok:true,value:{items:out}};
    }
    if(op==="pages") { var chapterPath=String(req.chapterId).split("/").map(encodeURIComponent).join("/"); var ch=await get(c,base+dir+chapterPath+"/"), out=[], re=/<img\b[^>]*>/gi,m; while((m=re.exec(ch))) { if(/class="[^"]*wp-manga-chapter-img/.test(m[0])) { var src=/src="([^"]+)"/.exec(m[0]); if(src) out.push({url:src[1].trim()}); } } return {ok:true,value:{items:out}}; }
    return {ok:false,error:{code:"unsupported",message:"Unsupported Madara operation"}};
  }
  registerEngine("madaraTheme", {invoke:invoke});
})();
