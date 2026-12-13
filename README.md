# 思政学习 AI 智能体 — 完整源码包

> 打包日期：2026-11-11
> 用途：迁移到 CodeBuddy 继续更新与改进

## 一、项目简介

一个面向大学生的「思政学习 AI 智能体」网站，单文件前端 + 零依赖 Node 后端，电脑/手机自适应。

**已实现板块**：智能对话、知识图片（60 张）、视频学习、关键词检索、思维导图、现状调查（问卷）、应用模式、管理后台、**做题自测**（考研政治真题：单选 50×1 + 多选 30×1 + 简答 10×7 = 150 分，交卷自动判分 ✓/✗ + 答案解析）。

## 二、文件清单

| 文件 | 作用 |
|------|------|
| `index.html` | 前端单文件应用（内联全部 CSS/JS、知识库、图片），33MB |
| `server.js` | Node 零依赖后端：静态托管 + 问卷收集 + 管理员登录/导出 + 大模型代理 |
| `config.json` | 大模型配置（**Key 已清空**，见第三节） |
| `package.json` | npm 启动脚本 |
| `exam-data.js` | 题库数据（`window.EXAM_DATA`，供做题自测板块读取） |
| `sx-exam-questions.json` | 题库源文件（90 道官方真题，含题干/答案/解析/来源） |
| `data/surveys.json` | 问卷数据（初始为 `[]`） |

## 三、⚠️ 大模型 Key 配置（重要）

出于安全考虑，**代码包内不含 API Key**（`config.json` 里 `llmApiKey` 为空）。后端采用「环境变量优先」策略读取配置，在 `server.js` 中：

```js
llmApiKey: process.env.LLM_API_KEY || file.llmApiKey || ''
```

迁移后要用真实大模型，任选一种方式：

**方式 A（推荐，最安全）— 环境变量注入：**
```bash
LLM_API_KEY="你的DashScope Key" node server.js
```
Key 只存在于进程内存，不落盘。

**方式 B — 写入 config.json：**
把 Key 填入 `config.json` 的 `llmApiKey` 字段。服务端已内置静态资源黑名单，`/config.json` 对外返回 404，不会被公网下载。

其余可选环境变量：`LLM_MODEL`（默认 `qwen-max`）、`LLM_BASE_URL`（默认 DashScope 兼容模式地址）。

> 未配置 Key 时，对话板块自动回退到内置离线知识库（关键词检索应答），网站仍可完整运行。

## 四、本地运行

```bash
cd <本目录>
node server.js
# 或：npm start
# 指定端口：PORT=3000 node server.js
```

浏览器打开 `http://localhost:3000`。后端零第三方依赖，无需 `npm install`。

## 五、管理后台

- 入口：导航「管理后台」
- 密码：`xinwo-yuhaojie`（写在 `server.js` 的 `ADMIN_PWD`）
- 功能：查看问卷提交、导出 CSV

## 六、继续开发提示

1. **前端**：所有界面逻辑都在 `index.html` 单文件内。板块采用 `data-view` 切换，新增板块需三处：导航 `<a data-view="xxx">`、视图 `<section id="view-xxx">`、以及 `go()` 函数里的渲染调度分支。
2. **题库更新**：改 `sx-exam-questions.json`，然后重新生成前端数据：
   ```bash
   node -e "const d=require('./sx-exam-questions.json');require('fs').writeFileSync('exam-data.js','window.EXAM_DATA='+JSON.stringify(d)+';')"
   ```
   分值逻辑在 `index.html` 的 `renderExam()` 内（单选/多选/简答计分与汇总文案）。
3. **后端接口**：`/api/chat`（对话）、`/api/survey`（问卷提交）、`/api/admin/login`、`/api/admin/surveys`、`/api/admin/export`。
4. **安全**：`server.js` 已含静态资源黑名单（屏蔽 `config.json`、`data/*`、`package.json`、`server.js`、隐藏文件），并保留路径穿越防护，改动时请勿削弱。

## 七、部署到公网

本项目适合作为单个 HTTP 服务发布（监听 `PORT`、绑定 `0.0.0.0`）。发布时记得在平台侧注入 `LLM_API_KEY` 环境变量以启用真实大模型。

---

备注：生物技术 AI 智能体是另一个独立项目（含 3Dmol 分子/蛋白结构等板块），不在本包内。如需迁移它，可另行打包 `/workspace/biotech-agent/` 目录。
