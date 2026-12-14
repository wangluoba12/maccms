// 苹果CMS v10 站源模块（guoapp 插件）
//
// 使用前请把下面 API_BASE 改成你自己的苹果CMS地址，例如：
//   const API_BASE = "http://你的域名/api.php/provide/vod/";
// 苹果CMS 需要在后台开启「开放API」，路径默认 /api.php/provide/vod/
//
// 注意：guoapp 模块函数必须同步返回，不能使用 async/await。
// host.fetch 是同步的（阻塞式），直接返回结果。

const API_BASE = "https://3ks.hulku.cn/api.php/provide/vod/";

// 苹果CMS 列表页大小（默认 20，可在后台改）
const PAGE_SIZE = 20;

function buildUrl(params) {
  var parts = [];
  for (var key in params) {
    var value = params[key];
    if (value === "" || value === null || value === undefined) continue;
    parts.push(key + "=" + encodeURIComponent(String(value)));
  }
  return API_BASE + "?" + parts.join("&");
}

// 发起同步请求并解析 JSON
function api(params) {
  var url = buildUrl(params);
  var res = host.fetch({ url: url, method: "GET" });
  if (res.status >= 400) {
    throw new Error("苹果CMS接口返回 HTTP " + res.status);
  }
  try {
    return JSON.parse(res.body);
  } catch (e) {
    throw new Error("苹果CMS返回非JSON: " + String(res.body).slice(0, 80));
  }
}

// 苹果CMS 的 vod_play_url 结构：
//   第1集$播放地址#第2集$播放地址
// 多线路用 $$$ 分隔。
// 返回每条线路一个数组：[[{ title, url }], [{ title, url }]]
function parsePlayUrlGroups(vodPlayUrl) {
  var groups = [];
  if (!vodPlayUrl) return groups;
  var segs = String(vodPlayUrl).split("$$$");
  for (var g = 0; g < segs.length; g++) {
    var eps = [];
    var lines = segs[g].split("#");
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (line.indexOf("$") === -1) continue;
      var idx = line.indexOf("$");
      var name = line.slice(0, idx).trim();
      var url = line.slice(idx + 1).trim();
      if (!url) continue;
      eps.push({ title: name, url: url });
    }
    groups.push(eps);
  }
  return groups;
}

// 兼容旧调用：拍平所有线路（供 totalEpisode 估算用）
function parsePlayUrls(vodPlayUrl) {
  var result = [];
  var groups = parsePlayUrlGroups(vodPlayUrl);
  for (var g = 0; g < groups.length; g++) {
    for (var i = 0; i < groups[g].length; i++) result.push(groups[g][i]);
  }
  return result;
}

// 从苹果CMS字段拼标签数组（去空、去重）
function buildTags(v) {
  var tags = [];
  var raw = [];
  // 分类/类型名（vod_class 可能是逗号分隔，需拆分）
  if (v.vod_class) {
    var cls = String(v.vod_class).split(/[,，\s]+/);
    for (var ci = 0; ci < cls.length; ci++) {
      if (cls[ci].trim()) raw.push(cls[ci].trim());
    }
  }
  if (v.type_name) raw.push(String(v.type_name).trim());
  // 地区、年份、语言
  if (v.vod_area) raw.push(String(v.vod_area).trim());
  if (v.vod_year) raw.push(String(v.vod_year).trim());
  if (v.vod_lang) raw.push(String(v.vod_lang).trim());
  // vod_tag 可能是逗号分隔或空格分隔
  if (v.vod_tag) {
    var tagStr = String(v.vod_tag);
    var parts = tagStr.split(/[,，\s]+/);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].trim()) raw.push(parts[i].trim());
    }
  }
  var seen = {};
  for (var i = 0; i < raw.length; i++) {
    var t = raw[i];
    if (!t || seen[t]) continue;
    seen[t] = true;
    tags.push(t);
  }
  return tags;
}

function toDrama(v) {
  // 简介：优先 vod_content（正文），次选 vod_blurb（短简介）
  var intro = v.vod_content || v.vod_blurb || "";
  return {
    id: host.dramaId(String(v.vod_id)),
    source: host.source,
    sourceId: String(v.vod_id),
    title: v.vod_name || "",
    name: v.vod_name || "",
    desc: intro,
    intro: intro,
    cover: v.vod_pic || "",
    totalEpisode: parsePlayUrls(v.vod_play_url).length || 1,
    category: v.type_name || "",
    tags: buildTags(v),
    remark: v.vod_remarks ? String(v.vod_remarks) : "",
    score: v.vod_score != null ? String(v.vod_score) : "",
    views: v.vod_hits != null ? String(v.vod_hits) : "",
    heat: v.vod_hits_month != null ? String(v.vod_hits_month) : "",
  };
}

// 解析复合分类 id：格式 "typeId:year:isend:area"
//   typeId = 苹果CMS type_id 数字
//   year   = 4 位年份 / 范围(1900-1996) / 空
//   isend  = 1(完结) / 0(连载) / 空
//   area   = 地区名（逗号分隔同义名）/ 空
// 返回 { type, year, isend, area }，兼容旧的纯数字/三段分类
function parseCategory(category) {
  var raw = String(category === null || category === undefined ? "" : category);
  var parts = raw.split(":");
  var type = parts[0] || "";
  var year = parts.length > 1 ? (parts[1] || "") : "";
  var isend = parts.length > 2 ? (parts[2] || "") : "";
  var area = parts.length > 3 ? (parts[3] || "") : "";
  return { type: type, year: year, isend: isend, area: area };
}

module.exports = {
  // 校验分类 ID 是否合法（guoapp 要求）
  // 支持纯数字 "17" 和复合格式 "17:2025:1:中国大陆"
  validCategory: function (category) {
    if (category === "" || category === null || category === undefined) {
      return true; // 空分类 = 全部
    }
    var c = parseCategory(category);
    if (c.type && !/^\d+$/.test(c.type)) return false;
    if (c.year && !/^\d{4}(-\d{4})?$/.test(c.year)) return false;
    if (c.isend && !/^[01]$/.test(c.isend)) return false;
    if (c.area && !/^[\u4e00-\u9fa5,a-zA-Z]+$/.test(c.area)) return false;
    return true;
  },

  // 分类列表（苹果CMS的类型）
  categories: function (force) {
    var data = api({ ac: "list" });
    var classes = data.class || [];
    var result = [];
    for (var i = 0; i < classes.length; i++) {
      result.push({
        id: String(classes[i].type_id),
        name: classes[i].type_name || String(classes[i].type_id),
      });
    }
    return result;
  },

  // 分类页 / 列表页（支持二级筛选：年份 + 完结状态 + 地区）
  catalogPage: function (page, category) {
    var c = parseCategory(category);
    var params = { ac: "list", t: c.type, pg: page };
    if (c.year) params.year = c.year;
    if (c.isend !== "") params.isend = c.isend;
    if (c.area) params.area = c.area;
    var data = api(params);
    var list = data.list || [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      items.push(toDrama(list[i]));
    }
    var total = Number(data.total || 0);
    var hasMore = page * PAGE_SIZE < total;
    return { items: items, hasMore: hasMore };
  },

  // 搜索
  search: function (page, query) {
    var data = api({
      ac: "detail",
      wd: query,
      pg: page,
    });
    var list = data.list || [];
    var items = [];
    for (var i = 0; i < list.length; i++) {
      items.push(toDrama(list[i]));
    }
    var total = Number(data.total || 0);
    var hasMore = page * PAGE_SIZE < total;
    return { items: items, hasMore: hasMore };
  },

  // 详情 + 剧集
  detail: function (sourceId) {
    var data = api({ ac: "detail", ids: sourceId });
    var list = data.list || [];
    if (list.length === 0) {
      throw new Error("苹果CMS未返回该影片详情 (id=" + sourceId + ")");
    }
    var v = list[0];
    var groups = parsePlayUrlGroups(v.vod_play_url);
    // 以集数最多的线路为基准，按集号把各线路配对成"一集多线路"
    var base = 0;
    for (var gi = 1; gi < groups.length; gi++) {
      if (groups[gi].length > groups[base].length) base = gi;
    }
    var maxEp = groups.length ? groups[base].length : 0;
    var chapters = [];
    for (var i = 0; i < maxEp; i++) {
      var ep = i + 1;
      var primary = "";
      var alternates = [];
      for (var gi = 0; gi < groups.length; gi++) {
        if (i >= groups[gi].length) continue;
        var play = groups[gi][i];
        if (!primary) {
          primary = play.url;
        } else if (play.url !== primary) {
          alternates.push(play.url);
        }
      }
      var title = groups[base][i] ? groups[base][i].title : ("第" + ep + "集");
      chapters.push({
        id: host.chapterId(sourceId, String(ep)),
        source: host.source,
        title: title || ("第" + ep + "集"),
        currentEpisode: ep,
        videoUrl: primary,
        // 备用线路编码进 playPage，resolveMedia 拆出后作为 variants 返回
        playPage: alternates.join("||"),
      });
    }
    var drama = toDrama(v);
    drama.totalEpisode = chapters.length || 1;
    return { drama: drama, chapters: chapters };
  },

  // 播放地址解析：主线路放 url，备用线路放 variants（App 显示"线路 1/N"可切换）
  resolveMedia: function (task) {
    var chapter = task.chapter || {};
    var url = chapter.videoUrl || "";
    var alts = chapter.playPage || "";
    if (!url && alts) {
      var firstAlt = alts.split("||")[0];
      url = firstAlt;
      alts = alts.split("||").slice(1).join("||");
    }
    if (!url) {
      throw new Error("该剧集没有播放地址");
    }
    var variants = [];
    var altList = alts ? alts.split("||") : [];
    for (var i = 0; i < altList.length; i++) {
      var a = altList[i].trim();
      if (a && a !== url) variants.push({ url: a, referer: "" });
    }
    return { url: url, referer: "", variants: variants };
  },
};
