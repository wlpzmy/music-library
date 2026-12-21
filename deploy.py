#!/usr/bin/env python3
"""部署 Music Library 到 Cloudflare Workers。

环境变量：
  CLOUDFLARE_API_TOKEN  必填，具备 Workers Scripts Edit 权限的 API Token
  CF_ACCOUNT_ID         必填，Cloudflare 账号 ID
  CF_ZONE_ID            可选，绑定自定义域名时必填
  HOSTNAME              可选，自定义域名，如 music.example.com
  WORKER_NAME           可选，默认 music-library
  MUSIC_PASSWORD        可选，自定义登录口令；不填则随机生成并只打印一次

口令只把 SHA-256 哈希与随机 SESSION_SECRET 以 secret_text binding 注入 Worker，
明文不写任何文件。
用法：python3 deploy.py [--keep-password-hash <sha256hex>]
      python3 deploy.py --keep-bindings  # 保留现有 secret（固定口令与会话），日常重新部署用这个
"""
import hashlib
import json
import os
import secrets
import string
import sys
import urllib.request
import uuid

ACCT = os.environ.get("CF_ACCOUNT_ID", "")
ZONE = os.environ.get("CF_ZONE_ID", "")
WORKER_NAME = os.environ.get("WORKER_NAME", "music-library")
HOSTNAME = os.environ.get("HOSTNAME", "")
API_TOKEN = os.environ.get("CLOUDFLARE_API_TOKEN", "")
SRC = os.path.join(os.path.dirname(os.path.abspath(__file__)), "src")

SW_JS = """// PWA：只缓存应用壳，API 与音频永不缓存
const CACHE = 'music-shell-v1';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname.startsWith('/api/')) return; // 接口直连网络
  if (url.pathname === '/' || url.pathname === '/index.html') {
    e.respondWith(fetch(e.request).then((r) => {
      const copy = r.clone();
      caches.open(CACHE).then((c) => c.put('/', copy));
      return r;
    }).catch(() => caches.match('/')));
  }
});
"""

MANIFEST = json.dumps({
    "name": "音乐库",
    "short_name": "音乐库",
    "start_url": "/",
    "display": "standalone",
    "background_color": "#16181d",
    "theme_color": "#16181d",
    "icons": [{"src": "/icon.svg", "sizes": "any", "type": "image/svg+xml", "purpose": "any"}],
}, ensure_ascii=False)

ICON_SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="20" fill="#16181d"/><text x="50" y="70" font-size="58" text-anchor="middle" fill="#e8b34b">♪</text></svg>"""


def api(method, path, body=None, content_type="application/json"):
    data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
    req = urllib.request.Request("https://api.cloudflare.com/client/v4" + path, data=data, method=method)
    if data is not None:
        req.add_header("Content-Type", content_type)
    req.add_header("Authorization", "Bearer " + API_TOKEN)
    with urllib.request.urlopen(req, timeout=60) as resp:
        raw = resp.read()
        return json.loads(raw) if raw else {}


def main():
    if not API_TOKEN or not ACCT:
        print("缺少环境变量 CLOUDFLARE_API_TOKEN / CF_ACCOUNT_ID"); sys.exit(1)
    keep_hash = None
    if "--keep-password-hash" in sys.argv:
        keep_hash = sys.argv[sys.argv.index("--keep-password-hash") + 1]
    keep_bindings = "--keep-bindings" in sys.argv

    if keep_bindings:
        password = None
        password_hash = None
    elif keep_hash:
        password = None
        password_hash = keep_hash
    else:
        password = os.environ.get("MUSIC_PASSWORD") or "".join(
            secrets.choice(string.ascii_letters + string.digits) for _ in range(20))
        password_hash = hashlib.sha256(password.encode()).hexdigest()
    session_secret = secrets.token_urlsafe(48)

    with open(os.path.join(SRC, "app.html"), encoding="utf-8") as f:
        app_html = f.read()
    with open(os.path.join(SRC, "worker.js"), encoding="utf-8") as f:
        worker = f.read()
    engine_path = os.path.join(os.path.dirname(SRC), "lx-aggregate-engine.js")
    if not os.path.exists(engine_path):
        engine_path = os.path.join(SRC, "lx-aggregate-engine.js")
    with open(engine_path, encoding="utf-8") as f:
        aggregate_engine = f.read()
    worker = (worker
              .replace("__APP_HTML__", json.dumps(app_html, ensure_ascii=False))
              .replace("__SW_JS__", json.dumps(SW_JS, ensure_ascii=False))
              .replace("__MANIFEST__", json.dumps(MANIFEST, ensure_ascii=False))
              .replace("__ICON_SVG__", json.dumps(ICON_SVG, ensure_ascii=False))
              .replace("__AGGREGATE_ENGINE__", json.dumps(aggregate_engine, ensure_ascii=False)))
    assert "__APP_HTML__" not in worker and "__SW_JS__" not in worker

    metadata = {
        "main_module": "worker.js",
        "compatibility_date": "2025-01-01",
        "bindings": [] if keep_bindings else [
            {"type": "secret_text", "name": "PASSWORD_HASH", "text": password_hash},
            {"type": "secret_text", "name": "SESSION_SECRET", "text": session_secret},
        ],
        "observability": {"enabled": False},
    }
    if keep_bindings:
        metadata["keep_bindings"] = ["secret_text"]
    boundary = uuid.uuid4().hex
    parts = []
    for field, filename, ctype, content in [
        ("metadata", None, "application/json", json.dumps(metadata)),
        ("worker.js", "worker.js", "application/javascript+module", worker),
    ]:
        disp = f'form-data; name="{field}"' + (f'; filename="{filename}"' if filename else "")
        parts.append(f"--{boundary}\r\nContent-Disposition: {disp}\r\nContent-Type: {ctype}\r\n\r\n{content}\r\n")
    body = ("".join(parts) + f"--{boundary}--\r\n").encode()

    result = api("PUT", f"/accounts/{ACCT}/workers/scripts/{WORKER_NAME}", body,
                 f"multipart/form-data; boundary={boundary}")
    if not result.get("success", True) and result.get("errors"):
        print("UPLOAD FAILED", json.dumps(result)[:500]); sys.exit(1)
    print("worker uploaded:", WORKER_NAME, "bytes:", len(worker.encode()))

    if HOSTNAME and ZONE:
        # 绑定自定义域名（已绑定则幂等返回）
        dom = api("PUT", f"/accounts/{ACCT}/workers/domains",
                  {"hostname": HOSTNAME, "service": WORKER_NAME, "zone_id": ZONE})
        print("domain:", json.dumps(dom.get("result", dom))[:300])
    elif HOSTNAME or ZONE:
        print("提示：HOSTNAME 与 CF_ZONE_ID 需同时设置才绑定自定义域名")

    if password:
        print("PASSWORD_ONCE:", password)
    else:
        print("PASSWORD: kept existing hash")


if __name__ == "__main__":
    main()
