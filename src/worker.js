// Music Library Worker
// 职责：口令鉴权（自管口令哈希 + HMAC 签名 Cookie）、硬化流式代理、应用壳。
// 空壳原则：不内置任何音源脚本；用户脚本只存在其浏览器本地，永不经过服务器存储。
// 日志原则：本 Worker 不写任何 console 日志，不记录 URL/query/header，避免 key 类信息落日志。

const APP_HTML = __APP_HTML__;
const SW_JS = __SW_JS__;
const MANIFEST = __MANIFEST__;
const ICON_SVG = __ICON_SVG__;
const AGGREGATE_ENGINE = __AGGREGATE_ENGINE__;

const COOKIE_NAME = 'music_session';
const SESSION_TTL = 30 * 24 * 3600; // 30 天
const loginAttempts = new Map(); // ip -> {count, resetAt}（单 isolate 简单限速）

// ---------- 工具 ----------
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes) {
  let s = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i += 0x8000) {
    s += String.fromCharCode.apply(null, arr.subarray(i, i + 0x8000));
  }
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/');
  while (str.length % 4) str += '=';
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function hmac(secret, text) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(text));
  return b64url(new Uint8Array(sig));
}
function timingSafeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extraHeaders },
  });
}

// ---------- 鉴权 ----------
async function makeSessionCookie(env) {
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL;
  const payload = `v1.${exp}`;
  const sig = await hmac(env.SESSION_SECRET, payload);
  return `${COOKIE_NAME}=${payload}.${sig}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_TTL}`;
}
async function isAuthed(req, env) {
  const cookie = req.headers.get('Cookie') || '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!m) return false;
  const parts = m[1].split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return false;
  const exp = parseInt(parts[1], 10);
  if (!exp || exp < Math.floor(Date.now() / 1000)) return false;
  const sig = await hmac(env.SESSION_SECRET, `v1.${parts[1]}`);
  return timingSafeEqual(sig, parts[2]);
}

async function handleLogin(req, env) {
  const ip = req.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const rec = loginAttempts.get(ip);
  if (rec && rec.resetAt > now && rec.count >= 10) {
    return json({ ok: false, error: '尝试次数过多，请 15 分钟后再试' }, 429);
  }
  let body;
  try { body = await req.json(); } catch { return json({ ok: false, error: '请求格式错误' }, 400); }
  const password = typeof body?.password === 'string' ? body.password : '';
  await new Promise((r) => setTimeout(r, 300)); // 恒定延迟，拖慢爆破
  const hash = await sha256Hex(password);
  if (!timingSafeEqual(hash, env.PASSWORD_HASH || '')) {
    const cur = rec && rec.resetAt > now ? rec : { count: 0, resetAt: now + 15 * 60 * 1000 };
    cur.count += 1;
    loginAttempts.set(ip, cur);
    return json({ ok: false, error: '口令不正确' }, 401);
  }
  loginAttempts.delete(ip);
  return json({ ok: true }, 200, { 'Set-Cookie': await makeSessionCookie(env) });
}

// ---------- SSRF 防护 ----------
function isPrivateIP(host) {
  // IPv4 字面量
  const m = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (m) {
    const [a, b] = [parseInt(m[1], 10), parseInt(m[2], 10)];
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 169 && b === 254) return true; // link-local / 云元数据
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true; // 组播/保留
    return false;
  }
  // IPv6 字面量（URL hostname 带 []，已在调用处剥离）
  const h = host.toLowerCase();
  if (h === '::1' || h === '::') return true;
  if (/^fe[89ab]/.test(h)) return true; // link-local fe80::/10
  if (/^f[cd]/.test(h)) return true; // unique local fc00::/7
  if (h.startsWith('::ffff:')) return isPrivateIP(h.slice(7)); // v4-mapped
  return false;
}
function validateTarget(rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return { error: 'URL 无效' }; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: '只允许 http/https' };
  let host = u.hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (!host) return { error: '主机为空' };
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { error: '禁止访问本地/内网地址' };
  }
  if (host === 'metadata.google.internal') return { error: '禁止访问元数据地址' };
  if (isPrivateIP(host)) return { error: '禁止访问私网/保留 IP' };
  // 纯数字主机（十进制 IP 混淆，如 http://2130706433/）
  if (/^\d+$/.test(host)) return { error: '禁止数字形式主机' };
  if (u.username || u.password) return { error: 'URL 不允许携带凭据' };
  return { url: u };
}

// ---------- 硬化代理 ----------
const FORWARD_HEADERS = new Set([
  'accept', 'accept-language', 'content-type', 'range', 'referer', 'origin', 'user-agent',
]);
function buildUpstreamHeaders(input) {
  const out = new Headers();
  let hasUA = false;
  for (const [k, v] of Object.entries(input || {})) {
    const lk = k.toLowerCase();
    if (lk === 'cookie' || lk === 'host' || lk.startsWith('cf-') || lk === 'connection' || lk === 'content-length') continue;
    if (FORWARD_HEADERS.has(lk) || lk.startsWith('x-') || lk === 'timestamp' || lk === 'sign' || lk === 'deviceid' || lk === 'uiversion' || lk === 'channel') {
      out.set(k, String(v));
      if (lk === 'user-agent') hasUA = true;
    }
  }
  if (!hasUA) {
    out.set('User-Agent', 'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36');
  }
  return out;
}

async function proxyFetch(targetUrl, method, headersInput, bodyBytes) {
  let current = targetUrl;
  for (let hop = 0; hop <= 5; hop++) {
    const check = validateTarget(current);
    if (check.error) return { error: check.error, status: 403 };
    const resp = await fetch(check.url.toString(), {
      method,
      headers: buildUpstreamHeaders(headersInput),
      body: method === 'GET' || method === 'HEAD' ? undefined : bodyBytes,
      redirect: 'manual',
    });
    if ([301, 302, 303, 307, 308].includes(resp.status)) {
      const loc = resp.headers.get('Location');
      if (!loc) return { resp };
      if (hop === 5) return { error: '重定向次数过多', status: 502 };
      current = new URL(loc, check.url).toString(); // 下一跳循环顶部复检 SSRF
      if (resp.status === 303) method = 'GET';
      continue;
    }
    return { resp };
  }
  return { error: '重定向次数过多', status: 502 };
}

function relayResponse(resp, extraHeaders) {
  const headers = new Headers();
  for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'last-modified']) {
    const v = resp.headers.get(name);
    if (v) headers.set(name, v);
  }
  for (const [k, v] of Object.entries(extraHeaders || {})) headers.set(k, v);
  headers.set('X-Upstream-Status', String(resp.status));
  headers.set('Cache-Control', 'no-store');
  // 剥离上游 Set-Cookie：不复制即剥离
  return new Response(resp.body, { status: resp.status, headers });
}

async function handleProxy(req) {
  let body;
  try { body = await req.json(); } catch { return json({ error: '请求格式错误' }, 400); }
  const { url, method = 'GET', headers = {}, body: reqBody, bodyEncoding } = body || {};
  if (!url || typeof url !== 'string') return json({ error: '缺少 url' }, 400);
  const m = String(method).toUpperCase();
  if (!['GET', 'POST', 'HEAD'].includes(m)) return json({ error: '不支持的方法' }, 405);
  let bodyBytes;
  if (reqBody != null && m !== 'GET' && m !== 'HEAD') {
    bodyBytes = bodyEncoding === 'base64' ? b64urlDecode(String(reqBody).replace(/\+/g, '-').replace(/\//g, '_')) : enc.encode(String(reqBody));
    if (bodyBytes.length > 2 * 1024 * 1024) return json({ error: '请求体过大' }, 413);
  }
  try {
    const { resp, error, status } = await proxyFetch(url, m, headers, bodyBytes);
    if (error) return json({ error }, status || 502);
    return relayResponse(resp);
  } catch (e) {
    return json({ error: '上游请求失败：' + String(e && e.message || e).slice(0, 200) }, 502);
  }
}

// 音频流：前端先 POST /api/stream-token 换取签名令牌，再让 <audio> 用 GET 拉流（Range 透传）
async function handleStreamToken(req, env) {
  let body;
  try { body = await req.json(); } catch { return json({ error: '请求格式错误' }, 400); }
  const { url, headers = {}, filename } = body || {};
  const check = validateTarget(url || '');
  if (check.error) return json({ error: check.error }, 403);
  const fn = typeof filename === 'string' ? filename.slice(0, 200) : '';
  const payload = b64url(enc.encode(JSON.stringify({ u: url, h: headers, fn, exp: Math.floor(Date.now() / 1000) + 6 * 3600 })));
  const sig = await hmac(env.SESSION_SECRET, 'stream.' + payload);
  return json({ ok: true, path: `/api/stream/${payload}.${sig}` });
}

async function handleStream(req, env, tokenPart) {
  const dot = tokenPart.lastIndexOf('.');
  if (dot < 0) return json({ error: '令牌无效' }, 403);
  const payload = tokenPart.slice(0, dot);
  const sig = tokenPart.slice(dot + 1);
  const expect = await hmac(env.SESSION_SECRET, 'stream.' + payload);
  if (!timingSafeEqual(sig, expect)) return json({ error: '令牌无效' }, 403);
  let data;
  try { data = JSON.parse(dec.decode(b64urlDecode(payload))); } catch { return json({ error: '令牌无效' }, 403); }
  if (!data.exp || data.exp < Math.floor(Date.now() / 1000)) return json({ error: '令牌已过期' }, 403);
  const headers = { ...(data.h || {}) };
  const range = req.headers.get('Range');
  if (range) headers['Range'] = range;
  try {
    const { resp, error, status } = await proxyFetch(data.u, 'GET', headers, undefined);
    if (error) return json({ error }, status || 502);
    const extra = data.fn
      ? { 'Content-Disposition': `attachment; filename="download"; filename*=UTF-8''${encodeURIComponent(data.fn)}` }
      : undefined;
    return relayResponse(resp, extra);
  } catch (e) {
    return json({ error: '上游请求失败' }, 502);
  }
}

// ---------- 主入口 ----------
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;

    if (path === '/' || path === '/index.html') {
      return new Response(APP_HTML, {
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
          'Referrer-Policy': 'no-referrer',
        },
      });
    }
    if (path === '/sw.js') {
      return new Response(SW_JS, { headers: { 'Content-Type': 'application/javascript; charset=utf-8', 'Cache-Control': 'no-cache' } });
    }
    if (path === '/manifest.webmanifest') {
      return new Response(MANIFEST, { headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' } });
    }
    if (path === '/icon.svg') {
      return new Response(ICON_SVG, { headers: { 'Content-Type': 'image/svg+xml' } });
    }

    if (path.startsWith('/api/')) {
      if (path === '/api/login' && req.method === 'POST') return handleLogin(req, env);
      if (!(await isAuthed(req, env))) return json({ ok: false, error: '未登录' }, 401);
      if (path === '/api/me') return json({ ok: true });
      if (path === '/api/logout' && req.method === 'POST') {
        return json({ ok: true }, 200, { 'Set-Cookie': `${COOKIE_NAME}=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0` });
      }
      if (path === '/api/lx-aggregate-engine.js' && req.method === 'GET') {
        return new Response(AGGREGATE_ENGINE, { headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' } });
      }
      if (path === '/api/proxy' && req.method === 'POST') return handleProxy(req);
      if (path === '/api/stream-token' && req.method === 'POST') return handleStreamToken(req, env);
      if (path.startsWith('/api/stream/') && (req.method === 'GET' || req.method === 'HEAD')) {
        return handleStream(req, env, path.slice('/api/stream/'.length));
      }
      // 预留：TG 曲库流路由 /api/tg/stream/<trackID>（bot token 只存 Worker secret，通用代理永不接受含 token 地址）
      return json({ ok: false, error: '接口不存在' }, 404);
    }

    return new Response('Not Found', { status: 404 });
  },
};
