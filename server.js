'use strict';
/*
 * 思政学习 AI 智能体 —— 纯思政后端（独立部署版）
 * 仅承载思政站点：根路径 / 为思政单文件 index.html，提供思政对话 / 问卷 / 管理员导出。
 * 生物技术站点已拆分到独立服务（biotech-agent），由独立域名提供，不再挂在本站 /bio/ 下。
 * 前端不持有 API Key，所有大模型调用经此后端代理。
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const HOST = '0.0.0.0';
const ROOT = __dirname;
const SX_INDEX = path.join(ROOT, 'index.html');
const DATA_DIR = process.env.SZX_DATA_DIR ? path.resolve(process.env.SZX_DATA_DIR) : path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'surveys.json');
const CONFIG_PATH = path.join(ROOT, 'config.json');

/* ---------------- 思政问卷题目（与前端 SURVEY_QUESTIONS 对齐，用于 CSV 表头） ---------------- */
const QUESTIONS = [
  { id: 'grade', title: '您的年级是？' },
  { id: 'major', title: '您目前就读的专业类别是？' },
  { id: 'used', title: '您是否使用过 AI 工具（如对话机器人、智能问答等）辅助思政类课程学习？' },
  { id: 'frequency', title: '如果有使用，您使用 AI 辅助思政学习的频率大约是？' },
  { id: 'tools', title: '您最常使用下列哪类 AI 工具辅助思政学习？' },
  { id: 'help', title: '您认为 AI 工具对思政学习的帮助程度如何？' },
  { id: 'focus', title: '您更倾向于用 AI 辅助哪一类思政内容的学习？' },
  { id: 'memory', title: '使用 AI 辅助学习后，您对思政知识的记忆与理解效果如何？' },
  { id: 'role', title: '您如何看待 AI 在思政教学中的角色？' },
  { id: 'trust', title: '您对 AI 生成的思政内容（如概念解释、时政分析）的信任程度是？' },
  { id: 'barrier', title: '您使用 AI 学思政时遇到的最大困难是？' },
  { id: 'willing', title: '您是否愿意在今后持续使用 AI 辅助思政学习？' },
  { id: 'scenes', title: '您主要使用 AI 在以下哪些思政学习场景？（可多选）' },
  { id: 'concern', title: '您对使用 AI 学思政主要有哪些顾虑？（可多选）' },
  { id: 'expect', title: '您最期望 AI 思政智能体具备哪些能力？（可多选）' },
  { id: 'advantage', title: '您认为 AI 辅助思政学习的主要优势有哪些？（可多选）' },
  { id: 'resform', title: '您希望 AI 以哪些形式提供思政学习资源？（可多选）' },
  { id: 'topics', title: '您平时更关注下列哪些思政主题？（可多选）' },
  { id: 'way', title: '您更认可 AI 进行价值引导的哪些方式？（可多选）' },
  { id: 'stage', title: '您认为 AI 应融入思政教学的哪些环节？（可多选）' },
  { id: 'factor', title: '影响您使用 AI 学思政的主要因素有哪些？（可多选）' },
  { id: 'risk', title: '您认为 AI 赋能思政学习需要重点防范哪些风险？（可多选）' },
  { id: 'ideal', title: '您心目中理想的 AI 思政智能体应该具备哪些特点？（选答）' },
  { id: 'case', title: '在使用 AI 学思政的过程中，您印象最深的一次经历或遇到的困惑是什么？（选答）' },
  { id: 'suggest', title: '对“AI 赋能大学生思政学习”，您还有哪些建议或期待？（选答）' }
];

const ADMIN_PWD = 'xinwo-yuhaojie';
const validTokens = new Set();
let writeChain = Promise.resolve();

function ensureData() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, '[]');
}
function readSurveys() {
  try { return JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { return []; }
}
function appendSurvey(rec) {
  writeChain = writeChain.then(function () {
    const arr = readSurveys();
    arr.push(rec);
    fs.writeFileSync(DATA_FILE, JSON.stringify(arr));
  });
  return writeChain;
}

/* ---------------- 大模型配置 ---------------- */
function loadConfig() {
  let file = {};
  try { file = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (e) { file = {}; }
  return {
    llmApiKey: process.env.LLM_API_KEY || file.llmApiKey || '',
    llmModel: process.env.LLM_MODEL || file.llmModel || 'qwen-max',
    llmBaseUrl: process.env.LLM_BASE_URL || file.llmBaseUrl || 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions'
  };
}
const CONFIG = loadConfig();

const SX_SYSTEM = '你是"思政学习AI智能体"，一名面向大学生的思想政治理论课学习助手。' +
  '请用准确、规范、正向的语言解答用户的思政类问题，内容涵盖马克思主义基本原理、毛泽东思想与中国特色社会主义理论体系、' +
  '习近平新时代中国特色社会主义思想、中国近现代史、思想道德与法治、形势与政策等。' +
  '要求：1）表述严谨，不编造政策、数据与文件；2）立场正确、价值引领得当；3）涉及争议或不确定内容时，引导用户查阅权威教材或官方来源；' +
  '4）回答条理清晰，可适当分点；5）语言亲切、贴近大学生。';

async function callLLM(message, history, systemPrompt) {
  if (!CONFIG.llmApiKey) throw new Error('LLM_NOT_CONFIGURED');
  const messages = [{ role: 'system', content: systemPrompt }];
  (history || []).forEach(function (h) {
    if (h && (h.role === 'user' || h.role === 'assistant') && h.content) {
      messages.push({ role: h.role, content: String(h.content).slice(0, 2000) });
    }
  });
  messages.push({ role: 'user', content: String(message).slice(0, 2000) });
  const ctrl = new AbortController();
  const timer = setTimeout(function () { ctrl.abort(); }, 28000);
  try {
    const resp = await fetch(CONFIG.llmBaseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + CONFIG.llmApiKey },
      body: JSON.stringify({ model: CONFIG.llmModel, messages: messages, temperature: 0.8, max_tokens: 2000 }),
      signal: ctrl.signal
    });
    if (!resp.ok) {
      const t = await resp.text().catch(function () { return ''; });
      throw new Error('LLM_HTTP_' + resp.status + ': ' + t.slice(0, 200));
    }
    const j = await resp.json();
    const content = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (!content) throw new Error('LLM_EMPTY_RESPONSE');
    return content;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- 通用工具 ---------------- */
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.ico': 'image/x-icon'
};
function sendJson(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}
function readBody(req) {
  return new Promise(function (resolve, reject) {
    let data = ''; let size = 0;
    req.on('data', function (c) { size += c.length; if (size > 2 * 1024 * 1024) { reject(new Error('payload too large')); req.destroy(); return; } data += c; });
    req.on('end', function () { resolve(data); });
    req.on('error', reject);
  });
}
function csvCell(s) {
  s = String(s == null ? '' : s);
  if (/[",\n]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}
function buildCsv(surveys) {
  const header = ['提交时间'].concat(QUESTIONS.map(function (q) { return q.title; }));
  const lines = [header.map(csvCell).join(',')];
  surveys.forEach(function (r) {
    const ts = r.ts ? String(r.ts).replace('T', ' ').slice(0, 16) : '';
    const row = [ts];
    QUESTIONS.forEach(function (q) { let v = r.answers ? r.answers[q.id] : undefined; row.push(Array.isArray(v) ? v.join('、') : (v || '')); });
    lines.push(row.map(csvCell).join(','));
  });
  return '﻿' + lines.join('\n');
}

/* ---------------- 静态托管安全：敏感文件/目录黑名单（禁止经 HTTP 下载） ---------------- */
/* 说明：config.json 仍可被服务端 fs 正常读取（loadConfig），仅禁止被 HTTP 静态下载。 */
const SENSITIVE_FILES = new Set([
  'config.json', 'config.local.json', 'package.json', 'package-lock.json',
  'server.js', 'server.mjs', 'server.cjs', 'app.js', 'index.js',
  '.env', '.npmrc', '.yarnrc', '.htpasswd'
]);
const SENSITIVE_DIRS = new Set(['data', 'node_modules', 'logs', 'log', 'tmp', 'temp']);

/**
 * 判断静态请求路径是否命中敏感黑名单。
 * 命中规则：隐藏文件/目录（以 . 开头，含 .env/.git/.cloudstudio/..）、
 * 敏感目录（data/ node_modules/ 等）、敏感文件（config.json package.json server.js 等）。
 * @param {string} urlPath 原始请求路径，可能带 query 与 URL 编码。
 * @returns {boolean} true 表示必须拒绝（调用方应返回 404）。
 */
function isBlockedStaticPath(urlPath) {
  let decoded = '';
  try { decoded = decodeURIComponent(String(urlPath || '/').split('?')[0]); }
  catch (e) { return true; } // 非法 URL 编码一律拒绝
  const rel = decoded.replace(/^\/+/, '');
  if (!rel) return false;
  const segs = rel.split(/[\\/]+/).filter(function (s) { return s.length > 0 && s !== '.'; });
  if (!segs.length) return false;
  for (let i = 0; i < segs.length; i++) {
    const seg = segs[i];
    if (seg.charAt(0) === '.') return true;      // 隐藏文件/目录（含 .. 穿越）
    const lower = seg.toLowerCase();
    if (SENSITIVE_DIRS.has(lower)) return true;  // 敏感目录
    if (segs.length === 1 && (SENSITIVE_FILES.has(lower) || /\.env$/i.test(seg))) return true; // 根级敏感文件（js/app.js 等子目录资源不受影响）
  }
  return false;
}

/** 黑名单命中响应：纯文本 404，不回落到首页以免误导为“请求成功”。 */
function serveNotFound(res) {
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('404 Not Found');
}

/* ---------------- 静态托管（仅思政根目录） ---------------- */
function resolveStatic(urlPath, baseDir) {
  const decoded = decodeURIComponent((urlPath || '/').split('?')[0]);
  const rel = decoded.replace(/^\/+/, '');
  const full = path.join(baseDir, rel);
  const rp = path.relative(baseDir, full);
  if (rp === '') return baseDir;
  if (rp.startsWith('..') || path.isAbsolute(rp)) return null;
  return full;
}
function serveFile(res, filePath, indexFallback) {
  fs.stat(filePath, function (err, st) {
    if (err || !st.isFile()) { indexFallback(); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': st.size });
    fs.createReadStream(filePath).pipe(res);
  });
}
function serveSxIndex(res) {
  fs.stat(SX_INDEX, function (err, st) {
    if (err || !st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('index.html not found'); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': st.size });
    fs.createReadStream(SX_INDEX).pipe(res);
  });
}

/* ---------------- API 路由 ---------------- */
async function handleApi(req, res, url) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  try {
    // —— 思政对话 ——
    if (url === '/api/chat' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      const message = (body.message || '').toString();
      const history = Array.isArray(body.history) ? body.history.slice(-12) : [];
      if (!message.trim()) return sendJson(res, 400, { error: 'empty message' });
      try { return sendJson(res, 200, { reply: await callLLM(message, history, SX_SYSTEM), source: 'llm' }); }
      catch (e) { return sendJson(res, e.message === 'LLM_NOT_CONFIGURED' ? 501 : 502, { error: 'LLM 调用失败：' + e.message }); }
    }
    // —— 思政问卷提交 ——
    if (url === '/api/survey' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      await appendSurvey({ ts: new Date().toISOString(), answers: body.answers || {}, meta: body.meta || {} });
      return sendJson(res, 200, { ok: true });
    }
    // —— 思政管理员登录 ——
    if (url === '/api/admin/login' && req.method === 'POST') {
      const raw = await readBody(req);
      const body = raw ? JSON.parse(raw) : {};
      if (body.password !== ADMIN_PWD) return sendJson(res, 403, { error: '密码错误' });
      const token = crypto.randomBytes(16).toString('hex');
      validTokens.add(token);
      return sendJson(res, 200, { token: token });
    }
    // —— 思政问卷汇总 ——
    if (url === '/api/admin/surveys' && req.method === 'GET') {
      const token = new URL(req.url, 'http://localhost').searchParams.get('token');
      if (!token || !validTokens.has(token)) return sendJson(res, 401, { error: '未授权' });
      const arr = readSurveys();
      return sendJson(res, 200, { responses: arr, total: arr.length });
    }
    // —— 思政 CSV 导出 ——
    if (url === '/api/admin/export' && req.method === 'GET') {
      const token = new URL(req.url, 'http://localhost').searchParams.get('token');
      if (!token || !validTokens.has(token)) { res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('未授权'); return; }
      const csv = buildCsv(readSurveys());
      const dateStr = new Date().toISOString().slice(0, 10);
      const fnameUtf8 = '思政学习调查问卷_' + dateStr + '.csv';
      const disp = 'attachment; filename="surveys_' + dateStr + '.csv"; filename*=UTF-8\'\'' + encodeURIComponent(fnameUtf8);
      res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': disp });
      res.end(csv);
      return;
    }
    return sendJson(res, 404, { error: 'not found' });
  } catch (e) {
    return sendJson(res, 400, { error: 'bad request: ' + e.message });
  }
}

const server = http.createServer(function (req, res) {
  const url = (req.url || '/').split('?')[0];
  if (url.indexOf('/api/') === 0) { handleApi(req, res, url); return; }
  // 敏感文件/目录一律 404（不回落到首页，避免造成“伪装成功”的误解）
  if (isBlockedStaticPath(url)) { serveNotFound(res); return; }
  // 思政静态资源 / SPA fallback
  const full = resolveStatic(url, ROOT);
  if (full && full !== ROOT && fs.existsSync(full) && fs.statSync(full).isFile()) {
    serveFile(res, full, serveSxIndex);
  } else {
    serveSxIndex(res);
  }
});

ensureData();
server.listen(PORT, HOST, function () {
  console.log('思政学习 AI 智能体 后端已启动，监听 ' + HOST + ':' + PORT);
});
