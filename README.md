<div align="center">

<img src="docs/images/cover.jpg" alt="ViNote 2.0 · Video to Everything" width="100%" />

# ViNote · Video to Everything

**刷到的好视频，一键变成你的知识库。**

粘一个 B 站 / YouTube / 抖音链接，ViNote 帮你转成带时间轴的原文，<br/>
自动生成 AI 总结、知识卡片和思维导图；所有视频合在一起，就是一个能提问、能回放出处的私人知识库。

[![Version](https://img.shields.io/badge/version-2.0.2-7467e6)](VERSION)
[![License: MIT](https://img.shields.io/badge/License-MIT-171a21.svg)](LICENSE)
[![Python](https://img.shields.io/badge/Python-3.10+-3c8dd8)](pyproject.toml)
[![Docker](https://img.shields.io/badge/Docker-一键部署-1f9e8a)](#-三分钟跑起来)
[![DB](https://img.shields.io/badge/SQLite%20%7C%20PostgreSQL%2Bpgvector-d4608c)](#数据库)

[三分钟跑起来](#-三分钟跑起来) · [适合谁](#-适合谁) · [功能一览](#-功能一览) · [2.0 有什么新变化](#-20-有什么新变化) · [路线图](#-路线图) · [常见问题](#-常见问题)

</div>

## 🎯 适合谁

ViNote 适合把视频当学习资料的人：看完一套教程想留下笔记、想过一段时间还能搜到「那个视频里讲过的那句话」，又不想把数据交给云端服务。

| 你是 | ViNote 帮你做的事 |
| --- | --- |
| **自学者** | 整套 B 站分 P 课程一次导入，每集自动出总结、卡片和导图，按遗忘曲线安排复习。 |
| **研究 / 调研者** | 一句话让 Agent 同时搜 B 站和 YouTube 挑片，导入后跨视频提问，回答逐条标注出处、点一下回到原视频那一秒。 |
| **内容创作者** | 把参考视频沉淀成可检索的素材库；知识卡片一键导出成小红书 3:4、方图、竖屏分享图。 |
| **团队 / 自托管** | 开源、本地优先，数据全在自己机器上；可选 PostgreSQL + pgvector，Docker 一条命令部署。 |

它不是视频下载器，也不是在线网盘：ViNote 只保留做笔记需要的原文、音频和生成结果。

## 🚀 三分钟跑起来

**方式一：Docker（推荐，只需要装 Docker）**

```bash
git clone https://github.com/zrt-ai-lab/ViNote.git
cd ViNote
docker compose up -d --build
```

**方式二：本地一键脚本**（需要 Python 3.10+、[uv](https://docs.astral.sh/uv/)、FFmpeg、Node.js 20.19+ 或 22.12+；要使用抖音导入，还需要 Chrome 或 Chromium）

```bash
./start.sh      # macOS / Linux
start.bat       # Windows
```

然后只做两步：

1. 打开 <http://localhost:8999>。
2. 进入「设置」，填一个 OpenAI 兼容的大模型地址和 Key，点「测试连接」后保存。模型列表直接可选，不用改任何文件。

确认服务健康：`curl -f http://localhost:8999/health`。不需要 `.env`，所有配置都有默认值；第二次运行脚本会跳过没变化的步骤。

启动脚本会自动检测 Chrome/Chromium。缺少浏览器时仍会启动 ViNote，但抖音视频解析和无水印下载会暂不可用，脚本会打印安装命令。也可以手动指定浏览器：

```bash
DOUYIN_BROWSER=/path/to/chrome ./start.sh
```

macOS 可以执行 `brew install --cask google-chrome`；Debian/Ubuntu 可以执行 `sudo apt-get update && sudo apt-get install -y chromium`。Windows 可以执行 `winget install --id Google.Chrome`。Docker 镜像会自动安装 Chromium。

> 后台转录和任务状态在进程内调度，请保持单进程运行（`--workers 1`，脚本和 Docker 默认如此）。

## ✨ 功能一览

### 导入：链接、文件、整套课程

在工作台粘贴链接或拖入文件即可。B 站分 P 课程会列出全部分集，勾选后整套导入；同一条视频不会重复导入。有平台字幕直接用字幕，没有才跑本地语音识别。导入和转录都在右下角「后台任务」里排队，随时展开看实时字幕和进度。

| 来源 | 支持情况 |
| --- | --- |
| B 站 | 单视频、分 P 整套课程；会员或登录可见视频在「设置」填 Cookie |
| YouTube | 普通视频、Shorts、直播回放 |
| 抖音 | 视频分享链接或整段分享文案；通过本机浏览器读取签名，不需要 Cookie；直播间链接暂不支持 |
| 本地文件 | `mp4 / mov / mkv / webm / mp3 / wav / m4a`，以及现成的 `srt / vtt` 字幕 |

### AI 总结：边转录边记笔记

转录还在进行时，模型就开始写带时间点的笔记，逐条推送到页面和后台任务里；转录一结束自动汇总成「一句话 + 核心要点 + 适合谁」。每个时间点点一下就回放。

### 思维导图：能落地的三层结构

按「板块 → 知识点 → 落地步骤」展开，步骤自动编号，配置、易错、技巧单独标记。点任意节点的 ▶，在小窗里从对应时间播放。

### 知识卡片：复习 + 分享图

转录完成后按章节提炼概念、原理、方法和易错点，翻面复习后自动排进「今日复习」：忘了明天再来，模糊 3 天后再来，记住了按 7、14、28 天拉长间隔。每张卡都能导出成 8 种风格 × 3 种比例的 PNG，也能整套导出。

### 发现视频：说一句话，帮你挑片

对话式 Agent 搜索 B 站和 YouTube，按难度、时长、口碑给出学习顺序和推荐理由。当前对话 Agent 关键词搜索不包含抖音；抖音支持通过视频 URL 或整段分享文案导入。多轮追问的结果会累积保留，看中哪条一键导入，转录在后台完成。每次对话独立保存，标题按内容自动生成。

### 知识问答：把所有视频当一个知识库

跨视频检索原话，或者直接提问。回答只依据检索到的资料，每个结论都标注来源视频和时间点；资料不够时会直接说缺什么。

检索采用 **BM25 + 向量混合检索**：中文二元分词并统一繁简，两路结果用 RRF 融合。网关提供 embedding 模型时自动启用向量检索，没有就只用 BM25，功能不受影响。原文、卡片、导图节点、摘录和历史问答都会进入索引，内容变化后在后台自动更新。

### 视频知识库与导出

所有视频集中在「视频知识库」，可按总结、对话、卡片、导图筛选，删除的内容在回收站保留 30 天。每条视频还可以单独做视频对话、划线摘录，并导出 Markdown 笔记、SRT / VTT 字幕、JSON、导图大纲和卡片 CSV。界面支持浅色、深色和跟随系统。

## 🆕 2.0 有什么新变化

2.0.2 补丁版本完善了后台转录任务的异常处理：任务可以取消、可恢复的失败会自动重试，服务重启后排队任务自动续跑；同时清理中断任务遗留的临时文件，AI 卡片和思维导图的后台失败会在资产页提示。

2.0.1 补丁版本完善了抖音分享文案导入的兼容性，并修复了发布检查把示例口令误判为邮箱的问题。

2.0 是一次完整重构。1.x 的核心是「单条视频转笔记」，2.0 的核心是「所有视频沉淀成一个知识库」。

| | 1.x | 2.0 |
| --- | --- | --- |
| 定位 | 视频转笔记工具 | 视频知识库 |
| 总结 | 转录完成后一次性生成 | 边转录边出时间线笔记，结束后自动汇总 |
| 问答 | 只能问单条视频 | 单视频对话 + 跨视频知识问答（BM25 + 向量） |
| 找视频 | 智能体搜索 | DeepSeek Harness 重写的发现视频 Agent，多平台结果累积保留 |
| 导图 | Markmap 大纲 | 三层可落地结构，节点绑定时间点、可小窗回放 |
| 卡片 | 生成卡片 | 按章节提炼 + 间隔复习 + 8 种风格分享图 |
| 导入 | 单条链接 | 分 P 整套导入、抖音、本地字幕，后台任务托盘统一管理 |
| 配置 | 编辑 `.env` | 页面配置模型和 Cookie，开箱零配置 |
| 存储 | SQLite | SQLite 或 PostgreSQL + pgvector |

1.x 的数据结构与 2.0 不兼容，升级请重新导入视频。1.x 的代码可以在 Git 历史的 v1.4.0 提交里找到。

## 🗺 路线图

- [x] 2.0：视频知识库、实时总结、混合检索、发现视频 Agent、分享图导出
- [ ] 更多来源：小红书、播客 RSS、批量导入 YouTube 播放列表
- [ ] 知识库分组：按主题或项目划分多个知识库，分别问答
- [ ] 笔记同步：一键导出到 Obsidian / Notion
- [ ] 浏览器插件：在视频页面直接「收进 ViNote」

想要的功能欢迎提 [Issue](https://github.com/zrt-ai-lab/ViNote/issues)。

## ⚙️ 配置

绝大多数人只需要在「设置」页填模型。下面的项只在部署时可能用到，写进 `.env`（参考 [.env.example](.env.example)），全部可选。

| 配置 | 默认值 | 说明 |
| --- | --- | --- |
| `DATABASE_URL` | 空（SQLite） | 填 `postgresql://...` 改用 PostgreSQL |
| `ASR_PROVIDER` | `whisper` | 本地语音识别：`whisper`、`funasr`（中文更准）、`qwen3` |
| `ASR_MODEL` / `ASR_MODEL_SOURCE` | 按识别引擎 | 模型名与下载源，国内网络建议 `modelscope` |
| `ASR_DEVICE` / `ASR_CONCURRENCY` | `cpu` / `1` | 有显卡用 `cuda:0`，Apple 芯片可用 `mps` |
| `APP_HOST` / `APP_PORT` | `127.0.0.1` / `8999` | 监听地址和端口 |
| `OPENAI_BASE_URL` / `OPENAI_API_KEY` / `OPENAI_MODEL` | 空 | 仅用于无界面部署时预置模型，「设置」页保存的配置优先 |

### 数据库

| | SQLite（默认） | PostgreSQL + pgvector |
| --- | --- | --- |
| 配置 | 不用配 | 设置 `DATABASE_URL` |
| 适合 | 个人、单机 | 数据量大、需要现成的数据库运维和备份 |
| 向量检索 | 应用内计算 | 数据库内 pgvector 运算 |

Docker 下切换到 PostgreSQL：

```bash
DATABASE_URL=postgresql://vinote:vinote@postgres:5432/vinote   docker compose --profile postgres up -d --build
```

两种数据库的表结构都在启动时自动创建，检索排序结果一致；切换数据库不会自动迁移已有数据。

### 数据在哪里

所有数据都在项目的 `temp/` 目录（Docker 里是 `vinote-data` 数据卷）：数据库、上传的文件、转录产物，以及你在页面里保存的模型配置和 Cookie。仓库本身不包含任何密钥，备份这个目录即可。

## 🛠 开发

```bash
uv sync && (cd web && npm ci)
uv run uvicorn backend.main:app --port 8999 --workers 1   # 后端
cd web && npm run dev                                      # 前端，代理到 8999

uv run python -m unittest discover -s tests                # 后端测试
cd web && npm test && npm run lint && npm run build        # 前端检查
```

设置 `VINOTE_TEST_POSTGRES_URL` 后，测试会额外在 PostgreSQL 上跑一遍仓储与检索。

技术栈：FastAPI · SQLite / PostgreSQL + pgvector · faster-whisper / FunASR / Qwen3-ASR · yt-dlp · DeepSeek Harness · React 19 · Vite · Tailwind CSS 4 · Motion

## ❓ 常见问题

**没有大模型能用吗？** 能。导入、转录、播放、时间轴原文、导出和关键词检索都不依赖模型；AI 总结、视频对话、卡片、导图、知识问答和发现视频需要模型。

**转录太慢？** 有平台字幕时不会跑语音识别。需要识别时换更小的 `ASR_MODEL`（如 `base`），或设置 `ASR_DEVICE=cuda:0` / `mps`。

**B 站导入失败？** 部分视频需要登录。在浏览器登录后导出 cookies.txt，填到「设置」→「平台 Cookie」。抖音视频使用本机浏览器签名读取，不需要 Cookie；抖音直播间链接请复制直播回放或视频作品链接。

**知识问答没用上向量？** 「知识问答」顶部会显示当前是关键词检索还是混合检索。确认网关提供 embedding 模型，然后点刷新按钮重建索引。

## 📮 关注

<div align="center">

<img src="web/public/vx.jpg" alt="翟星人的实验室" width="160" />

**翟星人的实验室** · 微信扫码关注，获取 ViNote 更新与 AI 工程实践

</div>

## 许可证

[MIT](LICENSE) © RUITAO.ZHAI
