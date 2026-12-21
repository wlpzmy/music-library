/*!
 * @name Music Library 聚合音源
 * @description 把多个洛雪音源脚本聚合为一个：跨平台匹配同一首歌，全接口并发测解链，挑最高音质、同档文件最大者。由 Music Library 网站「导出洛雪聚合脚本」生成，子脚本为用户自备。
 * @version 1.0.0
 * @author wlpzmy
 * @homepage https://github.com/wlpzmy/music-library
 */

/* ===== 配置 =====
   ALWAYS_BEST=true：播放和下载都挑全平台全接口最高音质（费流量但音质最好）；
   改成 false：只在洛雪请求的音质档内挑最好的（下载时在洛雪里选高音质档即可）。 */
const ALWAYS_BEST = true;

/* 子脚本由 Music Library 网站导出时静态内嵌为代码块（洛雪环境禁 eval/Function，
   不能运行时加载字符串代码）。手动使用模板时照导出格式把脚本全文包进 IIFE。 */

const { EVENT_NAMES, on, send, request, utils } = globalThis.lx;
const QUALITY_ORDER = ['master', 'atmos_plus', 'atmos', 'hires', 'flac24bit', 'flac', '320k', '192k', '128k'];
const qRank = (q) => { const i = QUALITY_ORDER.indexOf(q); return i < 0 ? 99 : i; };
const PLATFORMS = ['kw', 'kg', 'wy', 'tx', 'mg', 'qs'];

function lxRequest(url, options) {
  return new Promise((resolve, reject) => {
    try {
      request(url, options || {}, (err, resp) => {
        if (err) reject(err instanceof Error ? err : new Error(String(err && err.message || err)));
        else resolve(resp);
      });
    } catch (e) { reject(e); }
  });
}
async function proxyJSON(url, options) {
  const opts = Object.assign({}, options || {});
  opts.method = (opts.method || 'GET').toUpperCase();
  opts.timeout = opts.timeout || 13000;
  const resp = await lxRequest(url, opts);
  let body = resp.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch {} }
  return { status: resp.statusCode, body, headers: resp.headers || {} };
}
const UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/69.0.3497.100 Safari/537.36';
function fmtTime(sec) { sec = Math.max(0, Math.floor(sec || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
function decodeName(s) { try { return decodeURIComponent(String(s == null ? '' : s)); } catch { return String(s == null ? '' : s); } }
function md5(str) { return utils.crypto.md5(String(str)); }
function sizeFormate(bytes) { if (!bytes) return ''; const mb = bytes/1048576; return mb >= 1 ? mb.toFixed(2)+'MB' : (bytes/1024).toFixed(0)+'KB'; }

/* 纯 JS SHA-1（QQ 搜索签名用，洛雪环境无内置 sha1） */
function sha1Hex(ascii) {
  function rr(v, a) { return (v << a) | (v >>> (32 - a)); }
  const bytes = [];
  const utf8 = unescape(encodeURIComponent(ascii));
  for (let i = 0; i < utf8.length; i++) bytes.push(utf8.charCodeAt(i));
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bitLen / Math.pow(2, i * 8)) & 0xFF);
  let h0 = 0x67452301, h1 = 0xEFCDAB89, h2 = 0x98BADCFE, h3 = 0x10325476, h4 = 0xC3D2E1F0;
  const w = new Array(80);
  for (let chunk = 0; chunk < bytes.length; chunk += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = (bytes[chunk + i * 4] << 24) | (bytes[chunk + i * 4 + 1] << 16) | (bytes[chunk + i * 4 + 2] << 8) | bytes[chunk + i * 4 + 3];
    }
    for (let i = 16; i < 80; i++) w[i] = rr(w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16], 1);
    let a = h0, b = h1, c = h2, d = h3, e = h4;
    for (let i = 0; i < 80; i++) {
      let f, k;
      if (i < 20) { f = (b & c) | (~b & d); k = 0x5A827999; }
      else if (i < 40) { f = b ^ c ^ d; k = 0x6ED9EBA1; }
      else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8F1BBCDC; }
      else { f = b ^ c ^ d; k = 0xCA62C1D6; }
      const tmp = (rr(a, 5) + f + e + k + w[i]) | 0;
      e = d; d = c; c = rr(b, 30); b = a; a = tmp;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
  }
  return [h0, h1, h2, h3, h4].map((h) => (h >>> 0).toString(16).padStart(8, '0')).join('').toUpperCase();
}
function zzcSign(text) {
  const hash = sha1Hex(text);
  const P1 = [23, 14, 6, 36, 16, 7, 19], P2 = [16, 1, 32, 12, 19, 27, 8, 5];
  const SCRAMBLE = [89, 39, 179, 150, 218, 82, 58, 252, 177, 52, 186, 123, 120, 64, 242, 133, 143, 161, 121, 179];
  const part1 = P1.map((i) => hash[i]).join('');
  const part2 = P2.map((i) => hash[i]).join('');
  const part3 = SCRAMBLE.map((v, i) => v ^ parseInt(hash.slice(i * 2, i * 2 + 2), 16));
  const b64 = utils.buffer.from(part3).toString('base64').replace(/[\\/+=]/g, '');
  return ('zzc' + part1 + b64 + part2).toLowerCase();
}
async function eapiRequest(apiPath, data) {
  const text = JSON.stringify(data);
  const digest = md5('nobody' + apiPath + 'use' + text + 'md5forencrypt');
  const plain = apiPath + '-36cd479b6b5-' + text + '-36cd479b6b5-' + digest;
  const encrypted = utils.crypto.aesEncrypt(
    utils.buffer.from(plain, 'utf-8'), 'aes-128-ecb',
    utils.buffer.from('e82ckenh8dichen8', 'utf-8'), utils.buffer.from('', 'utf-8'));
  const params = utils.buffer.from(encrypted).toString('hex').toUpperCase();
  const { body } = await proxyJSON('https://interface.music.163.com/eapi/batch', {
    method: 'POST',
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/60.0.3112.90 Safari/537.36', Origin: 'https://music.163.com', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'params=' + encodeURIComponent(params),
  });
  return body;
}

/* ===== 五平台搜索（移植自洛雪 X，Apache-2.0；请求层改走 lx.request） ===== */
const searchSDK = {
  /* ---- 酷我 ---- */
  async kw(str, page = 1, limit = 30) {
    const url = `http://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(str)}&pn=${page-1}&rn=${limit}&uid=794762570&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1`;
    const { body } = await proxyJSON(url);
    if (!body || !body.abslist) throw new Error('酷我搜索无结果');
    const reg = /level:(\w+),bitrate:(\d+),format:(\w+),size:([\w.]+)/;
    const bitMap = { '20900':'master','20501':'atmos_plus','20201':'atmos','4000':'hires','2000':'flac','320':'320k','128':'128k' };
    const list = [];
    for (const info of body.abslist) {
      if (!info.N_MINFO) continue;
      const types = [], _types = {};
      for (const part of info.N_MINFO.split(';')) {
        const m = part.match(reg);
        if (m && bitMap[m[2]]) { const t = bitMap[m[2]]; types.push({ type: t, size: (m[4]||'').toUpperCase() }); _types[t] = { size: (m[4]||'').toUpperCase() }; }
      }
      types.reverse();
      list.push({
        name: decodeName(info.SONGNAME), singer: decodeName(info.ARTIST).replace(/&/g, '、'),
        source: 'kw', songmid: String(info.MUSICRID || '').replace('MUSIC_', ''),
        albumId: decodeName(info.ALBUMID || ''), albumName: info.ALBUM ? decodeName(info.ALBUM) : '',
        interval: fmtTime(parseInt(info.DURATION) || 0),
        img: info.web_albumpic_short ? 'https://img1.kuwo.cn/star/albumcover/' + info.web_albumpic_short.replace('120/', '500/') : '',
        types, _types,
      });
    }
    return { list, total: parseInt(body.TOTAL) || list.length };
  },

  /* ---- 酷狗 ---- */
  async kg(str, page = 1, limit = 30) {
    const url = `https://songsearch.kugou.com/song_search_v2?keyword=${encodeURIComponent(str)}&page=${page}&pagesize=${limit}&userid=0&clientver=&platform=WebFilter&filter=2&iscorrection=1&privilege_filter=0&area_code=1`;
    const { body } = await proxyJSON(url, { headers: { 'User-Agent': UA_DESKTOP } });
    if (!body || body.error_code !== 0 || !body.data) throw new Error('酷狗搜索失败' + (body && body.error_msg ? '：' + body.error_msg : ''));
    const seen = new Set(); const items = [];
    for (const item of body.data.lists || []) {
      for (const it of [item, ...(item.Grp || [])]) {
        const key = it.Audioid + it.FileHash;
        if (!seen.has(key)) { seen.add(key); items.push(it); }
      }
    }
    const list = items.map((item) => {
      // 音质档位按搜索结果自带字段推断（原项目另调批量音质接口，此处简化）
      const types = [], _types = {};
      const add = (t, size) => { if (size) { types.push({ type: t, size: sizeFormate(size) }); _types[t] = { size: sizeFormate(size) }; } };
      add('128k', item.FileSize); add('320k', item.HQFileSize); add('flac', item.SQFileSize); add('hires', item.ResFileSize);
      types.reverse();
      return {
        name: decodeName((item.OriSongName || item.SongName || '') + (item.Suffix ? ' ' + item.Suffix : '')),
        singer: decodeName((item.Singers || []).map((s) => s.name).join('、')),
        source: 'kg', songmid: item.Audioid, songId: item.Audioid, hash: item.FileHash,
        albumId: item.AlbumID, albumName: decodeName(item.AlbumName || ''),
        interval: fmtTime(item.Duration || 0),
        img: item.Image ? item.Image.replace('{size}', '480') : '',
        types, _types,
      };
    });
    return { list, total: body.data.total || list.length };
  },

  /* ---- 网易云（eapi 加密） ---- */
  async wy(str, page = 1, limit = 30) {
    // 洛雪 X 现行接口 /api/search/song/list/page 经 CF 出口返回「搜索结果空」，
    // 改用同为 eapi 的 /api/cloudsearch/pc（洛雪 X 歌手搜索同款接口），实测可通。
    const body = await eapiRequest('/api/cloudsearch/pc', {
      s: str, type: 1, limit, total: page == 1, offset: limit * (page - 1),
    });
    if (!body || !body.result || !Array.isArray(body.result.songs)) {
      throw new Error('网易云搜索失败' + (body && body.message ? '：' + body.message : ''));
    }
    const list = body.result.songs.map((item) => {
      const types = [], _types = {};
      const add = (t, o) => { if (o) { types.push({ type: t, size: sizeFormate(o.size) }); _types[t] = { size: sizeFormate(o.size) }; } };
      add('hires', item.hr); add('flac', item.sq); add('320k', item.h);
      if (!_types['128k']) add('128k', item.m);
      if (!_types['128k']) add('128k', item.l);
      types.reverse();
      return {
        name: item.name, singer: (item.ar || []).map((a) => a.name).join('、'),
        source: 'wy', songmid: item.id, albumId: item.al && item.al.id,
        albumName: item.al ? item.al.name : '', interval: fmtTime((item.dt || 0) / 1000),
        img: item.al ? item.al.picUrl : '', types, _types,
      };
    });
    return { list, total: body.result.songCount || list.length };
  },

  /* ---- QQ音乐（zzc 签名） ---- */
  async tx(str, page = 1, limit = 30) {
    const requestData = {
      comm: { _channelid:'0', _os_version:'6.2.9200-2', ct:'19', cv:'2151', guid:'1F70E520B2EAA7D25E11760783C53CA9', patch:'118', psrf_access_token_expiresAt:0, psrf_qqaccess_token:'', psrf_qqopenid:'', psrf_qqunionid:'', tmeAppID:'qqmusic', tmeLoginType:0, uin:'0', wid:'7223299733393904640' },
      'music.search.SearchCgiService': {
        module: 'music.search.SearchCgiService', method: 'DoSearchForQQMusicDesktop',
        param: { grp:1, num_per_page:limit, page_num:page, query:str, remoteplace:'txt.newclient.top', search_type:0,
          searchid: Array.from({length:16},()=>Math.floor(Math.random()*256).toString(16).padStart(2,'0')).join('').toUpperCase() + String(Math.floor(Math.random()*100000)).padStart(5,'0') },
      },
    };
    const sign = await zzcSign(JSON.stringify(requestData));
    const { body } = await proxyJSON(`https://u.y.qq.com/cgi-bin/musics.fcg?sign=${sign}`, {
      method: 'POST', headers: { 'User-Agent': 'QQMusic 14090508(android 12)', 'Content-Type': 'application/json' },
      body: requestData,
    });
    const req = body && body['music.search.SearchCgiService'];
    if (!body || body.code != 0 || !req || req.code != 0) throw new Error('QQ音乐搜索失败 code=' + (body && body.code));
    const strip = (s) => String(s || '').replace(/<\/?em>/g, '');
    const rawList = (((req.data || {}).body || {}).song || {}).list || [];
    const list = [];
    for (const item of rawList) {
      if (!item.file || !item.file.media_mid) continue;
      const f = item.file; const types = [], _types = {};
      const add = (t, size) => { if (size) { types.push({ type: t, size: sizeFormate(size) }); _types[t] = { size: sizeFormate(size) }; } };
      add('128k', f.size_128mp3); add('320k', f.size_320mp3); add('flac', f.size_flac); add('hires', f.size_hires);
      if (f.size_new) { add('atmos', f.size_new[1]); add('atmos_plus', f.size_new[2]); add('master', f.size_new[0]); }
      types.reverse();
      const albumId = item.album ? item.album.mid : '';
      list.push({
        name: strip(item.title), singer: (item.singer || []).map((s) => strip(s.name)).join('、'),
        source: 'tx', songmid: item.mid, songId: item.id, strMediaMid: f.media_mid,
        albumId, albumMid: albumId, albumName: item.album ? strip(item.album.name) : '',
        interval: fmtTime(item.interval || 0),
        img: albumId && albumId !== '空' ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumId}.jpg`
          : (item.singer && item.singer[0] ? `https://y.gtimg.cn/music/photo_new/T001R500x500M000${item.singer[0].mid}.jpg` : ''),
        types, _types,
      });
    }
    return { list, total: ((req.data || {}).meta || {}).sum || list.length };
  },

  /* ---- 咪咕（签名头） ---- */
  async mg(str, page = 1, limit = 20) {
    const time = Date.now().toString();
    const deviceId = '963B7AA0D21511ED807EE5846EC87D20';
    const sign = md5(`${str}6cdc72a439cef99a3418d2a78aa28c73yyapp2d16148780a1dcc7408e06336b98cfd50${deviceId}${time}`);
    const url = `https://jadeite.migu.cn/music_search/v3/search/searchAll?isCorrect=0&isCopyright=1&searchSwitch=%7B%22song%22%3A1%2C%22album%22%3A0%2C%22singer%22%3A0%2C%22tagSong%22%3A1%2C%22mvSong%22%3A0%2C%22bestShow%22%3A1%2C%22songlist%22%3A0%2C%22lyricSong%22%3A0%7D&pageSize=${limit}&text=${encodeURIComponent(str)}&pageNo=${page}&sort=0&sid=USS`;
    const { body } = await proxyJSON(url, { headers: {
      uiVersion: 'A_music_3.6.1', deviceId, timestamp: time, sign, channel: '0146921',
      'User-Agent': 'Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
    }});
    if (!body || body.code !== '000000') throw new Error('咪咕搜索失败' + (body && body.info ? '：' + body.info : ''));
    const songData = body.songResultData || { resultList: [], totalCount: 0 };
    const list = []; const ids = new Set();
    const fmtMap = { PQ:'128k', HQ:'320k', SQ:'flac', ZQ24:'hires' };
    for (const group of songData.resultList || []) {
      for (const data of group) {
        if (!data.songId || !data.copyrightId || ids.has(data.copyrightId)) continue;
        ids.add(data.copyrightId);
        const types = [], _types = {};
        for (const t of data.audioFormats || []) {
          const q = fmtMap[t.formatType];
          if (q) { const size = sizeFormate(t.asize ?? t.isize); types.push({ type: q, size }); _types[q] = { size }; }
        }
        let img = data.img3 || data.img2 || data.img1 || '';
        if (img && !/^https?:/.test(img)) img = 'http://d.musicapp.migu.cn' + img;
        list.push({
          name: data.name, singer: (data.singerList || []).map((s) => s.name).join('、'),
          source: 'mg', songmid: data.songId, copyrightId: data.copyrightId,
          albumId: data.albumId, albumName: data.album || '',
          interval: data.duration || '', img, lrcUrl: data.lrcUrl || '',
          types, _types,
        });
      }
    }
    return { list, total: parseInt(songData.totalCount) || list.length };
  },
};

/* ===== 跨平台匹配同一首歌（歌名+歌手+时长，歌手对不上排除） ===== */
function normSongText(s) {
return String(s || '').toLowerCase().replace(/[\s\-_/\\|·・:：,，.。!！?？'’"“”()（）\[\]]/g, '');
}
function intervalSeconds(v) {
const m = String(v || '').match(/^(\d+):(\d{1,2})$/);
return m? parseInt(m[1]) * 60 + parseInt(m[2]): null;
}
function matchScore(origin, cand) {
const on = normSongText(origin.name), cn = normSongText(cand.name);
const os = normSongText(origin.singer), cs = normSongText(cand.singer);
if (!on ||!cn ||!(on === cn || on.includes(cn) || cn.includes(on))) return -1;
let score = on === cn? 50: 30;
if (os && cs) {
const parts = String(origin.singer).split(/[&/、,，]/).map(normSongText).filter(Boolean);
if (os === cs || os.includes(cs) || cs.includes(os)) score += 30;
else if (parts.some((x) => cs.includes(x))) score += 20;
else return -1;
}
const od = intervalSeconds(origin.interval), cd = intervalSeconds(cand.interval);
if (od!= null && cd!= null) {
const diff = Math.abs(od - cd);
if (diff <= 3) score += 20;
else if (diff <= 10) score += 10;
else if (diff > 30) score -= 25;
}
if (origin.albumName && cand.albumName && normSongText(origin.albumName) === normSongText(cand.albumName)) score += 5;
return score;
}
function searchItemToMusicInfo(item) {
return {
songmid: item.songmid, name: item.name, singer: item.singer,
albumName: item.albumName || '', albumId: item.albumId || '',
interval: item.interval || '', img: item.img || '',
hash: item.hash || undefined, copyrightId: item.copyrightId || undefined,
strMediaMid: item.strMediaMid || undefined, albumMid: item.albumMid || undefined,
songId: item.songId || undefined, lrcUrl: item.lrcUrl || undefined,
types: item.types || [], _types: item._types || {},
source: item.source,
};
}
async function findCrossPlatform(originPlatform, musicInfo) {
const candidates = new Map([[originPlatform, musicInfo]]);
const keyword = (musicInfo.name + ' ' + String(musicInfo.singer || '').split(/[&/、,，]/)[0]).trim();
await Promise.all(['kw', 'kg', 'wy', 'tx', 'mg'].filter((p) => p!== originPlatform).map(async (p) => {
try {
const { list} = await searchSDK[p](keyword, 1, 10);
let best = null, bestScore = 59;
for (const item of list) {
const cand = searchItemToMusicInfo(item);
const score = matchScore(musicInfo, cand);
if (score > bestScore) { bestScore = score; best = cand;}
}
if (best) candidates.set(p, best);
} catch (e) {}
}));
return candidates;
}

/* ===== 子脚本注册：每个子脚本一个 lx 垫片，捕获其 handler 与 inited ===== */
const subScripts = [];
function registerSub(name) {
  const entry = { name: name || '未命名音源', handler: null, sources: null, initError: null, _initResolve: null, initPromise: null };
  entry.initPromise = new Promise((resolve) => { entry._initResolve = resolve; });
  const shim = Object.assign({}, globalThis.lx, {
    on(eventName, handler) { if (eventName === EVENT_NAMES.request) entry.handler = handler; return Promise.resolve(); },
    send(eventName, data) {
      if (eventName === EVENT_NAMES.inited) {
        entry.sources = (data && data.sources) || {};
        entry._initResolve();
      }
      return Promise.resolve();
    },
    __initError(e) { entry.initError = String(e && e.message || e); entry._initResolve(); },
  });
  subScripts.push(entry);
  return shim;
}
/*__SUB_SCRIPTS_INLINE__*/
function callSub(entry, source, action, info, timeoutMs) {
return new Promise((resolve, reject) => {
if (!entry.handler) return reject(new Error(entry.name + ' 未就绪'));
const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
let settled = false;
const done = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v);}};
try {
const ret = entry.handler({ source, action, info});
if (ret && typeof ret.then === 'function') ret.then((v) => done(resolve, v), (e) => done(reject, e));
else done(resolve, ret);
} catch (e) { done(reject, e);}
});
}

/* ===== 拉流校验：Range 取 1KB，确认是音频并拿到文件总大小 ===== */
async function rangeCheck(url, timeoutMs) {
const t0 = Date.now();
const resp = await lxRequest(url, { method: 'GET', headers: { Range: 'bytes=0-1023'}, timeout: timeoutMs || 8000});
const headers = resp.headers || {};
const ct = String(headers['content-type'] || headers['Content-Type'] || '');
const cr = String(headers['content-range'] || headers['Content-Range'] || '');
let size = 0;
if (cr.includes('/')) size = parseInt(cr.split('/')[1], 10) || 0;
if (!size && resp.statusCode === 200) size = parseInt(headers['content-length'] || headers['Content-Length'] || '', 10) || 0;
const ok = (resp.statusCode === 206 || resp.statusCode === 200)
&& (ct.includes('audio') || ct.includes('octet-stream') || ct.includes('video') || size > 0);
return { ok, size, ms: Date.now() - t0, status: resp.statusCode};
}

/* ===== 全接口并发挑音质（与 Music Library 网站下载逻辑一致） ===== */
async function resolveBestUrl(originPlatform, requestedQuality, musicInfo) {
const candidates = await findCrossPlatform(originPlatform, musicInfo);
const tasks = [];
for (const entry of subScripts) {
if (!entry.sources ||!entry.handler) continue;
for (const [platform, cand] of candidates) {
const srcInfo = entry.sources[platform];
if (!srcInfo) continue;
if (srcInfo.actions &&!srcInfo.actions.includes('musicUrl')) continue;
let qualitys = [...(srcInfo.qualitys || ['128k'])].sort((a, b) => qRank(a) - qRank(b));
if (!ALWAYS_BEST && requestedQuality) {
qualitys = qualitys.filter((q) => qRank(q) >= qRank(requestedQuality));
if (!qualitys.length) qualitys = [...(srcInfo.qualitys || ['128k'])].sort((a, b) => qRank(a) - qRank(b)).slice(-1);
}
tasks.push({ entry, platform, cand, qualitys});
}
}
if (!tasks.length) throw new Error('聚合音源：没有可用的子脚本接口');
const results = [];
  const unvalidated = [];
// probe 返回因超时没测出结果的档位下标数组，供定向补测；明确失败不补
async function probe(task, tierIdxs, totalMs, perTierMs, rangeMs) {
const deadline = Date.now() + totalMs;
const retryTiers = [];
for (let pos = 0; pos < tierIdxs.length; pos++) {
const i = tierIdxs[pos];
const quality = task.qualitys[i];
const remain = deadline - Date.now();
if (remain <= 2000) { retryTiers.push(...tierIdxs.slice(pos)); break;}
try {
const url = await callSub(task.entry, task.platform, 'musicUrl',
{ type: quality, musicInfo: task.cand}, Math.min(perTierMs, remain));
if (typeof url!== 'string' ||!/^https?:\/\//.test(url)) continue;
unvalidated.push({ url, quality, size: 0, ms: 99999, platform: task.platform, scriptName: task.entry.name });
const check = await rangeCheck(url, rangeMs);
if (check.ok) {
results.push({ url, quality, size: check.size || 0, ms: check.ms, platform: task.platform, scriptName: task.entry.name});
return retryTiers;
}
} catch (e) {
if (e && e.message === 'timeout') retryTiers.push(i);
}
}
return retryTiers;
}
async function runRound(roundTasks, totalMs, perTierMs, rangeMs) {
let next = 0;
const unfinished = [];
await Promise.all(Array.from({ length: Math.min(12, roundTasks.length)}, async () => {
while (next < roundTasks.length) {
const item = roundTasks[next++];
const retryTiers = await probe(item.task, item.tierIdxs, totalMs, perTierMs, rangeMs);
if (retryTiers.length) unfinished.push({ task: item.task, tierIdxs: retryTiers});
}
}));
return unfinished;
}
const unfinished = await runRound(
tasks.map((task) => ({ task, tierIdxs: task.qualitys.map((_, i) => i)})), 30000, 15000, 8000);
// 定向补测：只补可能高于当前最佳的超时档位
const bestRank = results.length? Math.min(...results.map((r) => qRank(r.quality))): 99;
const recheck = unfinished
.map((item) => ({
task: item.task,
tierIdxs: item.tierIdxs.filter((i) => qRank(item.task.qualitys[i]) < bestRank),
}))
.filter((item) => item.tierIdxs.length);
if (recheck.length) await runRound(recheck, 45000, 20000, 15000);
if (!results.length) {
if (unvalidated.length) {
unvalidated.sort((a, b) => qRank(a.quality) - qRank(b.quality));
return unvalidated[0].url;
}
throw new Error('聚合音源：全平台全接口都没解出可用直链');
}
results.sort((a, b) => qRank(a.quality) - qRank(b.quality) || b.size - a.size || a.ms - b.ms);
return results[0].url;
}

async function delegateAction(originPlatform, action, info) {
const errors = [];
for (const entry of subScripts) {
if (!entry.sources ||!entry.handler) continue;
const srcInfo = entry.sources[originPlatform];
if (!srcInfo) continue;
if (srcInfo.actions &&!srcInfo.actions.includes(action)) continue;
try {
const ret = await callSub(entry, originPlatform, action, info, 20000);
if (ret) return ret;
} catch (e) { errors.push(entry.name + '：' + (e && e.message || e));}
}
throw new Error('聚合音源 ' + action + ' 失败。' + errors.slice(0, 3).join('；'));
}

/* ===== 初始化：汇总子脚本平台/音质，注册聚合 handler ===== */
async function initAggregate() {
  // 子脚本可能异步初始化（先请求配置再 send inited），等齐或最多等 3 秒
  await Promise.race([
    Promise.all(subScripts.map((e) => e.initPromise)),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ]);
  const aggregatedSources = {};
  for (const entry of subScripts) {
    if (!entry.sources) continue;
    for (const platform of PLATFORMS) {
      const srcInfo = entry.sources[platform];
      if (!srcInfo) continue;
      if (!aggregatedSources[platform]) {
        aggregatedSources[platform] = { name: platform, type: 'music', actions: [], qualitys: [] };
      }
      for (const a of srcInfo.actions || ['musicUrl']) {
        if (!aggregatedSources[platform].actions.includes(a)) aggregatedSources[platform].actions.push(a);
      }
      for (const q of srcInfo.qualitys || ['128k']) {
        if (!aggregatedSources[platform].qualitys.includes(q)) aggregatedSources[platform].qualitys.push(q);
      }
    }
  }
  for (const platform of Object.keys(aggregatedSources)) {
    aggregatedSources[platform].qualitys.sort((a, b) => qRank(a) - qRank(b));
  }
  on(EVENT_NAMES.request, ({ source, action, info }) => {
    if (action === 'musicUrl') return resolveBestUrl(source, info && info.type, info && info.musicInfo);
    return delegateAction(source, action, info);
  });
  send(EVENT_NAMES.inited, {
    status: true,
    openDevTools: false,
    sources: aggregatedSources,
  });
}
initAggregate();
