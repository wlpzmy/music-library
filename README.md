<div align="center">

# ♪ Music Library

### 只存链接的个人音乐库 · 一个 Cloudflare Worker 跑完整站

**五平台搜索 · 音源脚本沙箱 · 自动自检屏蔽失效接口 · 全平台全接口并发测最高音质下载**

[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&logoColor=white)](https://workers.cloudflare.com/)
[![License](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-Ready-5A0FC8?logo=pwa&logoColor=white)](#)
[![No Backend DB](https://img.shields.io/badge/Database-None-success)](#架构)
[![Cost](https://img.shields.io/badge/Cost-Free%20Tier-brightgreen)](#部署)

</div>

---

Music Library 是一个部署在 **Cloudflare Workers 免费额度**上的个人音乐库网页版，形态类似洛雪音乐的网页空壳：

- **不存音乐本体**，库里只存歌曲身份（平台 + 歌曲 ID），播放/下载时现解析直链；
- **不内置任何音源**，播放链接来自你自己导入的洛雪（LX）音源脚本；
- **脚本只存你浏览器本地**（IndexedDB），永不上传服务器、不进备份；
- **一个 Worker 全包**：口令登录、五平台搜索代理、脚本沙箱桥、流式代理、PWA 应用壳，无数据库、无服务器。

> ⚠️ 本项目是空壳工具，不提供、不内置、不分发任何音源脚本或音乐内容。请只导入你有权使用的音源，并遵守当地法律法规。

## ✨ 功能

| 功能 | 说明 |
| --- | --- |
| 🔎 五平台搜索 | 酷我 / 酷狗 / 网易云 / QQ音乐 / 咪咕，移植自洛雪 X 搜索（Apache-2.0） |
| 🎧 网页播放器 | 默认最高音质、失败自动降级；歌词、播放队列、顺序/随机/单曲循环、Media Session |
| 📥 最高音质下载 | 点下载后五平台匹配同一首歌（歌名+歌手+时长，排除翻唱），**所有音源接口 8 路并发**逐档试解链，最高音质优先、同档文件大者胜；**下载时自动写标签**（歌名/歌手/专辑/封面/歌词，MP3·FLAC·M4A·WAV），带规范文件名保存 |
| 🧪 音源自检 | 导入后自动自检，手动也可跑；**8 路并发**逐平台逐音质试解链 + Range 拉流校验，出覆盖/最高音质/耗时报告 |
| 🚫 失效接口屏蔽 | 每个音源独立判定；某平台在所有启用音源都失效时自动屏蔽，搜索不再显示该平台歌曲，解链自动跳过；重新自检通过自动恢复 |
| 🔄 自动补检 | 此前已导入但没检过的音源，打开页面/重新启用时自动补检，不用手动点 |
| ❤️ 收藏 / 歌单 / 历史 | 全部存浏览器 IndexedDB，支持导出/导入 JSON 备份（不含脚本与直链） |
| 🔀 导出洛雪聚合脚本 | 把已启用音源打包成一个洛雪 `.js` 脚本（`lx-aggregate-engine.js` 引擎 + 子脚本），内嵌跨平台匹配 + 全接口并发挑最高音质 + 定向补测，导入洛雪软件即可用同一套挑音源逻辑；生成全在浏览器本地 |
| 📱 PWA | 可安装到手机/桌面，应用壳离线缓存（API 与音频永不缓存） |
| 🔐 口令自用 | 自管口令 + HMAC 签名 Cookie，服务器只存口令哈希；未登录接口一律 401 |

## 🏗 架构

```mermaid
flowchart LR
    subgraph Browser["浏览器"]
        UI["前端单文件<br/>搜索 · 播放器 · 歌单 · 自检 · 下载"]
        SB["不透明源 iframe 沙箱<br/>LX 音源脚本（只存本地）"]
        IDB[("IndexedDB<br/>收藏 / 歌单 / 历史 / 脚本 / 健康状态")]
        UI <-->|postMessage 桥| SB
        UI --- IDB
    end
    subgraph CF["Cloudflare Worker（单文件）"]
        AUTH["口令鉴权<br/>哈希 + HMAC Cookie"]
        PROXY["硬化流式代理<br/>SSRF 防护 · Range 透传"]
        SHELL["应用壳 / PWA"]
    end
    UI -->|搜索 / 解链请求 / 拉流| AUTH --> PROXY
    PROXY -->|经 CF 出口| NET["音乐平台接口 · 音频直链"]
    SHELL --> UI
```

设计要点：

- **薄服务端 + 重前端**：搜索与音源脚本全在浏览器跑，Worker 只做鉴权、代理与应用壳；
- **脚本沙箱隔离**：`sandbox="allow-scripts"` 不透明源 iframe + CSP 禁直连网络，脚本碰不到站点数据，网络请求只能经桥走 Worker 代理；
- **代理硬化**：私网/保留 IP/元数据地址全拒、逐跳重定向复检、上游 Cookie 剥离、流式转发支持 Range 拖进度；
- **歌曲身份而非直链**：直链会过期，只存平台 + 歌曲 ID + 原始解链字段，播放时现解析。

## 🚀 部署

只需要一个 Cloudflare 账号（免费版即可）和 Python 3。

```bash
git clone https://github.com/wlpzmy/music-library.git
cd music-library

export CLOUDFLARE_API_TOKEN="你的 API Token"   # 需 Workers Scripts Edit 权限
export CF_ACCOUNT_ID="你的账号 ID"
# 可选：绑定自定义域名
export CF_ZONE_ID="你的 Zone ID"
export HOSTNAME="music.example.com"
# 可选：自定义登录口令（不填则随机生成并只打印一次）
export MUSIC_PASSWORD="你的口令"

python3 deploy.py
```

部署成功后打开你的域名，输入口令登录，在「音源」页导入你自己的洛雪音源脚本即可。导入后会自动自检，失效接口会被屏蔽。

日常更新代码后重新部署（保留口令与登录会话）：

```bash
python3 deploy.py --keep-bindings
```

重置口令：不带参数再跑一次 `python3 deploy.py`（旧口令与旧会话失效）。

### 环境变量

| 变量 | 必填 | 说明 |
| --- | :---: | --- |
| `CLOUDFLARE_API_TOKEN` | ✅ | Cloudflare API Token（Workers Scripts Edit） |
| `CF_ACCOUNT_ID` | ✅ | Cloudflare 账号 ID |
| `CF_ZONE_ID` |  | 绑定自定义域名时必填 |
| `HOSTNAME` |  | 自定义域名，如 `music.example.com` |
| `WORKER_NAME` |  | Worker 名称，默认 `music-library` |
| `MUSIC_PASSWORD` |  | 自定义登录口令，不填随机生成 |

## 🎵 使用

1. **导入音源**：「音源」页选择 `.js` 文件或粘贴代码导入（洛雪音源脚本格式）。导入后自动并发自检。
2. **搜索播放**：「搜索」页五平台搜歌，点播放自动选最高可用音质。
3. **下载**：每首歌右侧「下载」，或播放器里的「下载」。会全平台全接口并发检测，挑最高音质里文件最大的那个下载，文件名形如 `歌手 - 歌名 [无损].flac`。
4. **自检与屏蔽**：「音源自检」页可手动全量检测；失效平台会被屏蔽并从搜索中消失，音源列表里每个平台标有「可用 / 已屏蔽 / 未检」。
5. **备份**：「设置」页导出/导入收藏、歌单、历史（不含脚本，换设备需重新导入脚本）。

## ⚠️ 已知限制

- 解链请求经 Cloudflare 出口发出，**封禁机房 IP 的音源在这里会失败**（在手机洛雪里可能正常），用站内自检筛选可用脚本；
- 沙箱已实现 `md5 / buffer / zlib / aesEncrypt / aesDecrypt / rsaEncrypt` 同步兼容层，个别依赖特殊宿主能力的脚本仍可能不兼容，自检会如实报出；
- 五平台搜索是非官方接口，平台改版时可能失效，需要跟着修；
- 数据只存当前浏览器，清除站点数据会丢收藏与脚本，请定期导出备份。

## 📁 目录

```text
music-library/
├── src/
│   ├── app.html     # 前端单文件：搜索 / 播放器 / 沙箱 / 自检 / 下载
│   └── worker.js    # Worker：鉴权 / 硬化代理 / 应用壳（占位符由 deploy.py 注入）
├── lx-aggregate-engine.js  # 洛雪聚合脚本引擎模板（导出时嵌入子脚本）
├── deploy.py        # 一键部署到 Cloudflare Workers
├── LICENSE          # Apache-2.0
└── NOTICE           # 第三方致谢与声明
```

## 🙏 致谢

- 五平台搜索移植自 [洛雪 X（lx-lxwalnut-music-mobile）](https://github.com/WalnutBai/lx-lxwalnut-music-mobile)，Apache-2.0；
- 音源脚本协议兼容洛雪音乐（LX Music）生态。

## 📄 许可证

[Apache License 2.0](LICENSE)。本项目不内置任何音源与音乐内容，使用者自行导入的脚本与内容与本项目无关。
