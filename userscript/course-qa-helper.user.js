// ==UserScript==
// @name         课程问答助手（智慧树 / polymas）
// @namespace    https://github.com/xueshencrazy/course-qa-forum
// @version      0.9.1
// @description  在 智慧树课程问答 与 polymas 教学中心讨论区 里提问 / 回答，可用 AI 生成内容，不依赖 Node 与 CDP
// @author       xueshencrazy (https://github.com/xueshencrazy)
// @match        https://qah5.zhihuishu.com/*
// @match        https://hike-teaching-center.polymas.com/*
// @match        https://login.zhihuishu.com/*
// @run-at       document-idle
// @updateURL    https://github.com/xueshencrazy/course-qa-forum/releases/latest/download/course-qa-helper.user.js
// @downloadURL  https://github.com/xueshencrazy/course-qa-forum/releases/latest/download/course-qa-helper.user.js
// @grant        none
// ==/UserScript==

(function () {
  'use strict';

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 1 · 基础工具
  //   为什么需要这些封装：
  //   · 两个站点的输入框经常拿不到焦点（document.activeElement 还是 BODY），
  //     只能绕过框架、用原生 setter 写值再派发 input/change，模型才会更新。
  //   · 按钮的坐标点击（真实鼠标）在这两个站点上时灵时不灵，
  //     统一改成 JS 的 el.click()，反而稳定。
  //   · waitFor 用来等 SPA 把元素渲染出来，别用固定 sleep 赌时序。
  // ════════════════════════════════════════════════════════════
  const VERSION = '0.9.1';
  const AUTHOR = 'xueshencrazy';
  const REPO = 'https://github.com/xueshencrazy/course-qa-forum';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const logLines = [];
  let panel = null;

  function log(msg) {
    const t = new Date().toTimeString().slice(0, 8);
    logLines.push(`[${t}] ${msg}`);
    if (logLines.length > 200) logLines.shift();
    const box = $('#cqa-log');
    if (box) {
      box.textContent = logLines.slice(-40).join('\n');
      box.scrollTop = box.scrollHeight;
    }
  }

  async function waitFor(fn, timeout = 8000, step = 200) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const v = fn();
      if (v) return v;
      await sleep(step);
    }
    return null;
  }

  function setValue(el, text) {
    el.focus();
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function clickByText(text, selector = 'button,div,span') {
    const el = $$(selector).reverse().find((e) => (e.textContent || '').trim() === text);
    if (!el) return false;
    el.click();
    return true;
  }

  function vueWith(flag) {
    for (const el of $$('*')) {
      const vm = el.__vue__;
      if (vm && vm.$data && Object.prototype.hasOwnProperty.call(vm.$data, flag)) return vm;
    }
    return null;
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 2 · 设置与预设
  //   注意：localStorage 按域名隔离，智慧树和 polymas 各存一份，
  //   所以提供了「复制配置 / 粘贴配置」在站点之间搬运（含 API Key）。
  // ════════════════════════════════════════════════════════════
  const SETTINGS_KEY = 'cqa.settings.v1';
  const PRESETS = {
    deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
    openai: { label: 'OpenAI', base: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
    custom: { label: '自定义 / 中转', base: '', model: '' },
  };
  const DEFAULT_SETTINGS = {
    preset: 'deepseek',
    apiBase: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
    proxyPrefix: '',
    delayMs: 6000,
    autoRun: false,
  };
  let settings = { ...DEFAULT_SETTINGS };

  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (raw) settings = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
    } catch (e) {
      /* 忽略：某些环境禁用 localStorage */
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
      return true;
    } catch (e) {
      log('设置保存失败：' + (e && e.message ? e.message : e));
      return false;
    }
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 3 · 批量队列（落盘，抗刷新）
  //   关键设计：进度必须「先写盘、再发布」。
  //   polymas 每发完一条会重载页面，如果等发布成功再写进度，
  //   重启后读到的还是旧下标，就会无限重复发第一条。
  // ════════════════════════════════════════════════════════════
  const QUEUE_KEY = 'cqa.queue.v1';
  function saveQueue(q) {
    try { localStorage.setItem(QUEUE_KEY, JSON.stringify(q)); } catch (e) { /* ignore */ }
  }
  function loadQueue() {
    try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || 'null'); } catch (e) { return null; }
  }
  function clearQueue() {
    try { localStorage.removeItem(QUEUE_KEY); } catch (e) { /* ignore */ }
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 4 · 站点与页面识别
  //   两个站点的路由方式不同：智慧树是 hash（#/web/...），
  //   polymas 是路径（/stu/...）。只判断 hash 会把 polymas 全部识别成「未识别」。
  // ════════════════════════════════════════════════════════════
  const isQah5 = location.hostname === 'qah5.zhihuishu.com';
  const isHike = location.hostname.indexOf('polymas.com') > -1;
  const route = () => location.pathname + location.hash;

  function qah5Kind() {
    const r = route();
    if (r.indexOf('/questionDetail/') > -1) return 'detail';
    if ($('.ask-btn')) return 'home';
    return 'other';
  }

  function hikeKind() {
    const r = route();
    if (r.indexOf('/discussion/create') > -1) return 'create';
    if (r.indexOf('/discussion/detail/') > -1) return 'detail';
    if (r.indexOf('/stu/task') > -1) return 'task';
    return 'other';
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 5 · 智慧树：提问 / 回答
  //   提问：右下角 .ask-btn → 弹窗 → 写值 → 立即发布。
  //   回答：.my-answer-btn「我来回答」→ 弹窗 → 写值 → 立即发布。
  //   兜底：按钮点击被吞时，直接改组件状态（dialogShow）或调组件方法（UpdateBtn）。
  //   限制：教师发的「模块讨论」题是只读的，没有「我来回答」。
  // ════════════════════════════════════════════════════════════
  async function qah5Ask(text) {
    if (qah5Kind() !== 'home') throw new Error('请先回到课程问答首页（有“提问”悬浮按钮的页面）');
    for (let attempt = 0; attempt < 3; attempt++) {
      const btn = $('.ask-btn');
      if (btn) btn.click();
      await sleep(1200);
      if ($('.el-dialog .el-textarea__inner')) break;
      const vm = vueWith('dialogShow');
      if (vm) {
        vm.$data.type = 2;
        vm.dialogShow = true;
        await sleep(1200);
      }
    }
    const ta = await waitFor(() => $('.el-dialog .el-textarea__inner'), 8000);
    if (!ta) throw new Error('提问弹窗没有出现输入框');
    setValue(ta, text);
    await sleep(600);
    clickByText('立即发布', 'div');
    await sleep(2200);
    if ($('.el-dialog .el-textarea__inner')) {
      const vm = vueWith('repetitionFlag');
      if (vm && typeof vm.UpdateBtn === 'function') {
        vm.UpdateBtn();
        await sleep(1800);
      }
    }
    return { ok: !$('.el-dialog .el-textarea__inner'), how: 'qah5-ask' };
  }

  async function qah5Answer(text) {
    if (qah5Kind() !== 'detail') throw new Error('请先打开某道题的详情页（有“我来回答”的页面）');
    const opener = $$('div,span,button').reverse().find((e) => (e.textContent || '').trim() === '我来回答' && e.children.length === 0);
    if (!opener) throw new Error('没有“我来回答”：可能是教师发的模块讨论题（只读），或已经答过');
    opener.click();
    const ta = await waitFor(() => $('.el-dialog textarea'), 8000);
    if (!ta) throw new Error('作答弹窗没有出现输入框');
    setValue(ta, text);
    await sleep(600);
    clickByText('立即发布', 'div');
    await sleep(2200);
    if ($('.el-dialog textarea')) {
      const vm = vueWith('repetitionFlag');
      if (vm && typeof vm.UpdateBtn === 'function') {
        vm.UpdateBtn();
        await sleep(1800);
      }
    }
    return { ok: !$('.el-dialog textarea'), how: 'qah5-answer' };
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 6 · polymas：发讨论 / 回复
  //   发讨论：创建页的 tiptap 富文本，用 execCommand('insertText') 写入，
  //           发布按钮必须用 JS click。
  //   回复：详情页 textarea + 「发送」按钮，同样 JS click。
  // ════════════════════════════════════════════════════════════
  async function hikePost(text) {
    if (hikeKind() !== 'create') throw new Error('请先打开“创建话题”页（/stu/discussion/create）');
    const ed = await waitFor(() => $('.ProseMirror'), 10000);
    if (!ed) throw new Error('没找到富文本编辑器');
    for (let attempt = 0; attempt < 3; attempt++) {
      ed.focus();
      document.execCommand('selectAll', false, null);
      document.execCommand('delete', false, null);
      document.execCommand('insertText', false, text);
      await sleep(800);
      if ((ed.innerText || '').indexOf(text.slice(0, 8)) > -1) break;
    }
    if ((ed.innerText || '').indexOf(text.slice(0, 8)) === -1) throw new Error('内容没有写进编辑器');
    if (!clickByText('发布')) throw new Error('找不到“发布”按钮');
    await sleep(2500);
    return { ok: true, how: 'hike-post' };
  }

  async function hikeReply(text) {
    if (hikeKind() !== 'detail') throw new Error('请先打开某个讨论的详情页（有“请输入回复内容”的页面）');
    const ta = await waitFor(() => $('textarea[placeholder="请输入回复内容"]'), 8000);
    if (!ta) throw new Error('找不到回复框');
    setValue(ta, text);
    await sleep(800);
    if (!clickByText('发送')) throw new Error('找不到“发送”按钮');
    await sleep(2500);
    return { ok: true, how: 'hike-reply' };
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 7 · AI（OpenAI 兼容）
  //   请求 {接口地址}/chat/completions，Authorization: Bearer。
  //   提问：把当前列表里已有的题目一起发给模型，明确要求「不要重复」。
  //   回答：抓当前页面的题目做输入，产出 1-3 句。
  //   注意：OpenAI 官方域名会被浏览器 CORS 拦，DeepSeek 与多数中转可用；
  //        接口地址异常时可填「代理前缀」中转。
  // ════════════════════════════════════════════════════════════
  async function callAI(messages) {
    if (!settings.apiKey) {
      throw new Error('这个站点还没填 API Key（设置按域名分开存，智慧树和 polymas 各要配一次）。展开「设置」填好保存，或用「粘贴配置」从另一站点导过来');
    }
    const base = (settings.apiBase || '').replace(/\/+$/, '');
    const target = `${base}/chat/completions`;
    const url = settings.proxyPrefix
      ? (settings.proxyPrefix.includes('{url}') ? settings.proxyPrefix.replace('{url}', encodeURIComponent(target)) : settings.proxyPrefix + target)
      : target;
    log(`请求 ${settings.model} @ ${base}`);
    let res;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${settings.apiKey}`,
        },
        body: JSON.stringify({ model: settings.model, messages, temperature: 0.7 }),
      });
    } catch (e) {
      const msg = String(e && e.message ? e.message : e);
      if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) {
        throw new Error(`连不上 ${base}（${msg}）。常见原因：接口地址写错、被页面 CSP/CORS 拦、或需要代理。可在设置里填「代理前缀」再试。`);
      }
      throw new Error(msg);
    }
    const text = await res.text();
    if (!res.ok) {
      const hint = res.status === 401 ? '（API Key 无效或没有权限）' : res.status === 404 ? '（接口地址不对，通常要带 /v1）' : '';
      throw new Error(`接口返回 ${res.status}${hint}：${text.slice(0, 140)}`);
    }
    let json;
    try { json = JSON.parse(text); } catch { throw new Error('接口返回的不是 JSON'); }
    const content = json && json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content;
    if (!content) throw new Error('接口没有返回内容');
    return content.trim();
  }

  // 当前页面的题目/主题（供 AI 参考）
  function pageQuestion() {
    const sels = ['.question-content', '.topic-title', '.question-title', '.topic-detail .title', 'h1'];
    for (const s of sels) {
      const el = $(s);
      if (el) {
        const t = (el.innerText || '').trim();
        if (t.length > 4) return t;
      }
    }
    const lines = document.body.innerText.split('\n').map((x) => x.trim()).filter(Boolean);
    const qs = lines.filter((l) => /[？?]$/.test(l));
    qs.sort((a, b) => b.length - a.length);
    return qs[0] || '';
  }

  function pageCourse() {
    const el = $('.course-name, .course-title, .topic-header-wrapper, header');
    const t = el ? (el.innerText || '').split('\n')[0].trim() : '';
    return t || document.title.split('-')[0].trim();
  }

  function cleanLines(text) {
    return text.split('\n')
      .map((s) => s.replace(/^\s*\d+[.、)]\s*/, '').trim())
      .filter(Boolean)
      .join('\n');
  }

  // 当前页面能看到的题目标题（用来喂给 AI 做去重参考）
  function pageExistingTitles() {
    if (isHike) {
      return $$('.card-item')
        .map((c) => {
          const n = c.querySelector('.name');
          return (n ? n.innerText : '').trim();
        })
        .filter(Boolean);
    }
    return $$('li.question-item .question-content')
      .map((e) => (e.innerText || '').trim())
      .filter(Boolean);
  }

  async function aiGenerateQuestions() {
    const hint = ($('#cqa-topic').value || '').trim();
    const n = Math.max(1, Math.min(20, Number($('#cqa-count').value) || 3));
    const existing = pageExistingTitles().slice(0, 25);
    log('AI 生成问题中…');
    const refBlock = existing.length
      ? `\n下面这些题目已经在课程里了，**不要重复或换个说法重复它们**，只补充新的角度：\n${existing.map((t, i) => `${i + 1}. ${t}`).join('\n')}`
      : '';
    const out = await callAI([
      { role: 'system', content: '你是课程助教，帮学生准备课程讨论提问。内容要具体、可讨论、彼此不重复；只输出问题本身，每行一个，以问号结尾，不要编号、不要解释。' },
      { role: 'user', content: `课程：${pageCourse()}\n主题：${hint || '与本课程相关'}\n请生成 ${n} 个新问题。${refBlock}` },
    ]);
    const text = cleanLines(out);
    setValue($('#cqa-text'), text);
    try { localStorage.setItem('cqa.draft', text); } catch (e) { /* ignore */ }
    log(`AI 已生成 ${text.split('\n').length} 条${existing.length ? `（参考了 ${existing.length} 条已有题目）` : ''}，已填入文本框`);
    return text;
  }

  async function aiAnswer() {
    const q = ($('#cqa-topic').value || '').trim() || pageQuestion();
    if (!q) throw new Error('没识别到题目：请把题目粘到「题目/主题」框里');
    log('AI 生成回答中…');
    const out = await callAI([
      { role: 'system', content: '你是课程助教，用 1-3 句话回答，专业、具体、中文，不要编号和客套话。' },
      { role: 'user', content: `课程：${pageCourse()}\n题目：${q}` },
    ]);
    setValue($('#cqa-text'), out.trim());
    log('AI 已生成回答，已填入文本框');
    return out.trim();
  }

  // 列表页/首页：读出已有题目，供 AI 参考与人工查看
  function readQah5List() {
    const items = $$('li.question-item');
    if (!items.length) {
      log('没读到题目：等列表加载完，或先切到「最新」再试');
      return;
    }
    log(`当前页共 ${items.length} 条题目：`);
    items.slice(0, 12).forEach((li, i) => {
      const q = (li.querySelector('.question-content') || li).innerText.trim();
      const lines = (li.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      // 作者是列表里那条短名字，别把标题当成作者
      const author = lines.find((l) => l !== q && l.length <= 12 && !/[？?]/.test(l) && !/(回答|围观|模块|学生|教师)/.test(l)) || '';
      const ans = (li.innerText.match(/(\d+)回答/) || [])[1] || '0';
      log(`${i + 1}. ${q.slice(0, 26)} · ${author} · ${ans}回答`);
    });
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 8 · 能力判定
  //   按「当前是什么页面」决定面板能做什么：
  //   智慧树首页=提问、题目详情=回答；polymas 创建页=发讨论、讨论详情=回复、
  //   任务列表=只读列表 + 批量提问入口。
  //   注意：列表页没有输入框，所以执行/批量/AI 在那里是灰的，这是有意的。
  // ════════════════════════════════════════════════════════════
  // 列表页：让 AI 参考已有题目生成新问题，然后排进队列跳去发布
  async function aiAskFromList() {
    try {
      if (!pageExistingTitles().length) {
        log('还没读到列表：等页面加载完，或先点「读取列表」确认');
        return;
      }
      const text = await aiGenerateQuestions();
      const lines = text.split('\n').map((s) => s.trim()).filter(Boolean);
      const n = Math.max(1, Math.min(50, Number($('#cqa-count').value) || lines.length));
      const items = lines.slice(0, n);
      if (!items.length) { log('AI 没生成可用内容'); return; }
      saveQueue({ items, index: 0 });
      try { localStorage.setItem('cqa.draft', text); } catch (e) { /* ignore */ }
      log(`已排队 ${items.length} 条，跳到创建页后自动开始（刷新也能接着跑）`);
      setTimeout(openCreatePage, 1200);
    } catch (e) {
      log('AI 失败：' + (e && e.message ? e.message : e));
    }
  }

  // 列表页发起批量提问：记下要发几条，跳到创建页后自动继续
  function queueBatchAsk() {
    const lines = readText().split('\n').map((s) => s.trim()).filter(Boolean);
    if (!lines.length) {
      log('先在文本框里输入问题，每行一条，然后再点「批量提问」');
      return;
    }
    const n = Math.max(1, Math.min(50, Number($('#cqa-count').value) || lines.length));
    const items = lines.slice(0, n);
    saveQueue({ items, index: 0 });
    try { localStorage.setItem('cqa.draft', readText()); } catch (e) { /* ignore */ }
    log(`已排队 ${items.length} 条，跳到创建页后自动开始（刷新也能接着跑）`);
    setTimeout(openCreatePage, 600);
  }

  function openCreatePage() {
    const base = location.pathname.replace(/\/stu\/.*$/, '/stu');
    location.href = location.origin + base + '/discussion/create' + location.search;
  }

  // 直接从任务列表读卡片（不用点开、不用接口）
  function readHikeList() {
    const cards = $$('.card-item');
    if (!cards.length) {
      log('没读到任务卡片：页面可能还没加载完，稍等一下再点');
      return;
    }
    log(`当前页共 ${cards.length} 条任务：`);
    cards.slice(0, 12).forEach((c, i) => {
      const lines = (c.innerText || '').split('\n').map((s) => s.trim()).filter(Boolean);
      const nameEl = c.querySelector('.name');
      const title = (nameEl ? nameEl.innerText : lines[0] || '').trim();
      const meta = lines.find((l) => l.indexOf('｜') > -1) || '';
      const replies = (c.innerText.match(/(\d+)\s*条回复/) || [])[1] || '0';
      log(`${i + 1}. ${title.slice(0, 26)} · ${meta.split('｜')[0].trim()} · ${replies}回复`);
    });
  }

  async function canDo() {
    const host = location.hostname;
    if (host === 'login.zhihuishu.com') return { can: false, label: '请先在这里登录（登录后回到课程页即可使用）' };
    if (/(^|\.)zhihuishu\.com$/.test(host) && !isQah5) {
      return { can: false, label: '这是智慧树的其他页面；请打开课程问答页（qah5）再使用' };
    }
    if (isQah5) {
      const k = qah5Kind();
      if (k === 'home') return { can: true, label: '智慧树 · 提问', run: qah5Ask, batch: true, ai: 'questions', actions: [{ text: '读取列表', run: readQah5List }] };
      if (k === 'detail') return { can: true, label: '智慧树 · 回答', run: qah5Answer, batch: false, ai: 'answer' };
      return { can: false, label: '智慧树 · 未识别页面（请回课程问答首页或打开某道题）' };
    }
    if (isHike) {
      const k = hikeKind();
      if (k === 'create') return { can: true, label: 'polymas · 发讨论', run: hikePost, batch: true, ai: 'questions' };
      if (k === 'detail') return { can: true, label: 'polymas · 回复讨论', run: hikeReply, batch: false, ai: 'answer' };
      if (k === 'task') {
        return {
          can: false,
          label: 'polymas · 任务列表：可以直接读列表、去创建页，或点开一条讨论再回复',
          actions: [
            { text: '读取列表', run: readHikeList },
            { text: 'AI 批量提问', run: aiAskFromList },
            { text: '批量提问', run: queueBatchAsk },
            { text: '打开创建页', run: openCreatePage },
          ],
        };
      }
      return { can: false, label: 'polymas · 未识别页面（请打开创建话题页或某个讨论详情）' };
    }
    return { can: false, label: '当前站点不支持' };
  }

  // ════════════════════════════════════════════════════════════
  //   © xueshencrazy · https://github.com/xueshencrazy/course-qa-forum
  // 模块 9 · 面板 UI 与交互
  //   面板只创建一次；路由变化时只刷新状态（能力、按钮），不重建，
  //   否则用户正在输入的内容和日志会被清空。
  // ════════════════════════════════════════════════════════════
  const state = { cap: null, draft: '', running: false };
  const readText = () => ($('#cqa-text') ? $('#cqa-text').value.trim() : '');

  async function runOne() {
    const text = readText();
    if (!text) { log('文本框是空的：请在上方面板里输入内容（不是页面上其他输入框）'); return; }
    if (text.split('\n').length > 1) { log('多条内容请用「批量」按钮'); return; }
    const cap = state.cap;
    if (!cap || !cap.can) { log('当前页面不支持该操作'); return; }
    const btn = $('#cqa-run');
    btn.disabled = true;
    try {
      log('开始：' + cap.label);
      const r = await cap.run(text);
      log(r && r.ok ? '完成' : '可能未成功，请在页面上确认');
    } catch (e) {
      log('失败：' + (e && e.message ? e.message : e));
    } finally {
      btn.disabled = false;
    }
  }

  async function runBatch() {
    const cap = state.cap;
    if (!cap || !cap.can) { log('当前页面不支持该操作'); return; }
    if (!cap.batch) { log('这个页面只能单条操作'); return; }
    if (state.running) { log('已有一批在跑，等它结束'); return; }

    // 队列落盘：页面刷新/跳转后还能接着跑
    let q = loadQueue();
    if (!q || !Array.isArray(q.items) || q.index >= q.items.length) {
      const lines = readText().split('\n').map((s) => s.trim()).filter(Boolean);
      const limit = Math.max(1, Math.min(50, Number($('#cqa-count').value) || 1));
      const items = lines.slice(0, limit);
      if (!items.length) { log('文本框是空的：每行输入一条内容'); return; }
      q = { items, index: 0 };
      saveQueue(q);
    }

    const runBtn = $('#cqa-run');
    const batchBtn = $('#cqa-batch');
    state.running = true;
    if (runBtn) runBtn.disabled = true;
    if (batchBtn) batchBtn.disabled = true;

    let ok = 0;
    q.attempts = q.attempts || {};
    log(`开始批量：${q.items.length} 条，从第 ${q.index + 1} 条继续`);
    while (q.index < q.items.length) {
      const i = q.index;
      // 先把进度推进再发：这个站点发完会重载页面，等发完再写就会重复发同一条
      q.index = i + 1;
      saveQueue(q);
      try {
        log(`(${i + 1}/${q.items.length}) ${q.items[i].slice(0, 24)}`);
        const r = await cap.run(q.items[i]);
        if (r && r.ok) ok++;
      } catch (e) {
        const tries = (q.attempts[i] || 0) + 1;
        q.attempts[i] = tries;
        if (tries < 2) {
          q.index = i; // 明确失败（页面没重载）才回退重试一次
          log(`(${i + 1}) 失败，准备重试：` + (e && e.message ? e.message : e));
        } else {
          log(`(${i + 1}) 失败，跳过：` + (e && e.message ? e.message : e));
        }
        saveQueue(q);
      }
      if (q.index < q.items.length) await sleep(Math.max(2000, Number(settings.delayMs) || 6000));
    }

    clearQueue();
    state.running = false;
    if (runBtn) runBtn.disabled = false;
    if (batchBtn) batchBtn.disabled = false;
    log(`批量结束：本轮成功 ${ok} 条（队列共 ${q.items.length} 条）`);
  }

  async function runAI() {
    const cap = state.cap;
    if (!cap || !cap.ai) { log('当前页面不支持 AI 生成'); return; }
    const btn = $('#cqa-ai');
    btn.disabled = true;
    try {
      if (cap.ai === 'questions') await aiGenerateQuestions();
      else await aiAnswer();
      if (settings.autoRun) {
        log('自动执行已开启，开始发布…');
        const text = readText();
        if (text.split('\n').filter(Boolean).length > 1) await runBatch();
        else await runOne();
      }
    } catch (e) {
      log('AI 失败：' + (e && e.message ? e.message : e));
    } finally {
      btn.disabled = false;
    }
  }

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'cqa-panel';
    panel.innerHTML = `
      <style>
        #cqa-panel{position:fixed;right:16px;bottom:16px;width:380px;z-index:2147483647;
          font:13px/1.6 -apple-system,"Segoe UI","Microsoft YaHei",sans-serif;color:#1f2329;
          background:#fff;border:1px solid #e5e6eb;border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,.16)}
        #cqa-panel.cqa-collapsed #cqa-body{display:none}
        #cqa-head{display:flex;align-items:center;gap:8px;padding:8px 10px;cursor:move;
          background:#f7f8fa;border-bottom:1px solid #e5e6eb;border-radius:10px 10px 0 0}
        #cqa-head b{font-size:13px;flex:1}
        #cqa-head span{cursor:pointer;color:#4e5969}
        #cqa-body{padding:10px}
        #cqa-kind{font-size:12px;color:#86909c;margin-bottom:6px}
        #cqa-text{width:100%;height:92px;box-sizing:border-box;resize:vertical;padding:8px;
          border:1px solid #e5e6eb;border-radius:6px;font:13px/1.5 inherit;outline:none}
        #cqa-text:focus{border-color:#4080ff}
        .cqa-row{display:flex;gap:8px;align-items:center;margin-top:8px}
        .cqa-row button{flex:1;padding:7px 10px;border:1px solid #e5e6eb;border-radius:6px;
          background:#fff;cursor:pointer;font-size:13px}
        .cqa-row button.primary{background:#4080ff;border-color:#4080ff;color:#fff}
        .cqa-row button.ai{border-color:#00a870;color:#00a870}
        .cqa-row button:disabled{opacity:.5;cursor:not-allowed}
        .cqa-count{width:60px;padding:6px;border:1px solid #e5e6eb;border-radius:6px}
        #cqa-topic{width:100%;box-sizing:border-box;margin-top:8px;padding:6px 8px;
          border:1px solid #e5e6eb;border-radius:6px;font-size:12px}
        details{margin-top:8px;border-top:1px dashed #e5e6eb;padding-top:6px}
        summary{cursor:pointer;color:#4e5969;font-size:12px}
        .cqa-field{display:flex;gap:6px;align-items:center;margin-top:6px;font-size:12px;color:#86909c}
        .cqa-field label{width:92px;flex:none}
        .cqa-field input{flex:1;min-width:0;padding:5px 6px;border:1px solid #e5e6eb;border-radius:5px;font-size:12px}
        .cqa-field input[type=checkbox]{flex:none;width:auto}
        #cqa-sign{margin-top:8px;padding-top:6px;border-top:1px dashed #e5e6eb;text-align:center;font-size:11px;color:#c9cdd4}
        #cqa-sign a{color:#86909c;text-decoration:none}
        #cqa-log{margin-top:8px;height:88px;overflow:auto;background:#f7f8fa;border-radius:6px;
          padding:6px;font:11px/1.5 Consolas,monospace;color:#4e5969;white-space:pre-wrap}
      </style>
      <div id="cqa-head"><b>课程问答助手</b><span id="cqa-min">—</span></div>
      <div id="cqa-body">
        <div id="cqa-kind"></div>
        <div id="cqa-action-wrap" style="margin:6px 0"></div>
        <textarea id="cqa-text" placeholder="输入问题或回答；批量时每行一条"></textarea>
        <input id="cqa-topic" placeholder="题目/主题（AI 用；回答页可留空，自动取当前题目）">
        <div class="cqa-row">
          <input class="cqa-count" id="cqa-count" type="number" min="1" max="50" value="3" title="条数">
          <button id="cqa-run" class="primary">执行</button>
          <button id="cqa-batch">批量</button>
          <button id="cqa-ai" class="ai">AI</button>
        </div>
        <details id="cqa-settings">
          <summary>设置</summary>
          <div class="cqa-field"><label>服务商</label><select id="set-preset">
            <option value="deepseek">DeepSeek</option>
            <option value="openai">OpenAI</option>
            <option value="custom">自定义 / 中转</option>
          </select></div>
          <div class="cqa-field"><label>接口地址</label><input id="set-base" placeholder="https://api.deepseek.com/v1"></div>
          <div class="cqa-field"><label>API Key</label><input id="set-key" type="password" placeholder="sk-..."></div>
          <div class="cqa-field"><label>模型</label><input id="set-model" placeholder="deepseek-chat"></div>
          <div class="cqa-field"><label>代理前缀</label><input id="set-proxy" placeholder="可留空；如 https://proxy.example/?url={url}"></div>
          <div class="cqa-field"><label>批量间隔</label><input id="set-delay" type="number" min="2" max="120" step="1" title="秒"></div>
          <div class="cqa-field"><label>生成后自动执行</label><input id="set-autorun" type="checkbox"></div>
          <div style="font-size:11px;color:#c9cdd4;margin-top:6px;line-height:1.5">
            任意兼容 OpenAI 的 /chat/completions 接口都可以用。注意 OpenAI 官方域名在浏览器里会被 CORS 拦，要用中转地址；DeepSeek 与多数中转可直接用。
          </div>
          <div class="cqa-row" style="margin-top:8px">
            <button id="set-save">保存</button>
            <button id="set-test">测试连接</button>
          </div>
          <div class="cqa-row" style="margin-top:6px">
            <button id="set-copy">复制配置</button>
            <button id="set-paste">粘贴配置</button>
          </div>
        </details>
        <div id="cqa-log"></div>
        <div id="cqa-sign"></div>
      </div>`;
    document.body.appendChild(panel);

    // 回填设置
    $('#set-preset').value = settings.preset || 'deepseek';
    $('#set-base').value = settings.apiBase;
    $('#set-key').value = settings.apiKey;
    $('#set-model').value = settings.model;
    $('#set-proxy').value = settings.proxyPrefix || '';
    $('#set-delay').value = Math.round((Number(settings.delayMs) || 6000) / 1000);
    $('#set-autorun').checked = !!settings.autoRun;

    // 选服务商时自动填地址和模型
    $('#set-preset').onchange = () => {
      const p = PRESETS[$('#set-preset').value];
      if (p && p.base) {
        $('#set-base').value = p.base;
        $('#set-model').value = p.model;
      }
    };

    $('#set-save').onclick = () => {
      settings.preset = $('#set-preset').value || 'custom';
      settings.apiBase = ($('#set-base').value || '').trim() || DEFAULT_SETTINGS.apiBase;
      settings.apiKey = ($('#set-key').value || '').trim();
      settings.model = ($('#set-model').value || '').trim() || DEFAULT_SETTINGS.model;
      settings.proxyPrefix = ($('#set-proxy').value || '').trim();
      settings.delayMs = Math.max(2, Number($('#set-delay').value) || 6) * 1000;
      settings.autoRun = $('#set-autorun').checked;
      log(saveSettings() ? '设置已保存' : '设置保存失败');
    };

    $('#set-test').onclick = async () => {
      const btn = $('#set-test');
      btn.disabled = true;
      try {
        settings.apiKey = ($('#set-key').value || '').trim() || settings.apiKey;
        settings.apiBase = ($('#set-base').value || '').trim() || settings.apiBase;
        settings.model = ($('#set-model').value || '').trim() || settings.model;
        const out = await callAI([{ role: 'user', content: '回复两个字：正常' }]);
        log('连接正常：' + out.slice(0, 20));
      } catch (e) {
        log('连接失败：' + (e && e.message ? e.message : e));
      } finally {
        btn.disabled = false;
      }
    };

    // 配置跨站点搬运用：设置存在各自域名的 localStorage 里，换站点要导一次
    $('#set-copy').onclick = async () => {
      const payload = JSON.stringify(settings);
      try {
        await navigator.clipboard.writeText(payload);
        log('配置已复制，去另一个站点点「粘贴配置」');
      } catch (e) {
        window.prompt('剪贴板不可用，手动复制这段配置：', payload);
      }
    };

    $('#set-paste').onclick = async () => {
      let text = '';
      try {
        text = await navigator.clipboard.readText();
      } catch (e) {
        text = window.prompt('把配置粘贴到这里：') || '';
      }
      try {
        const obj = JSON.parse((text || '').trim());
        settings = { ...DEFAULT_SETTINGS, ...obj };
        saveSettings();
        $('#set-preset').value = settings.preset || 'custom';
        $('#set-base').value = settings.apiBase;
        $('#set-key').value = settings.apiKey;
        $('#set-model').value = settings.model;
        $('#set-proxy').value = settings.proxyPrefix || '';
        $('#set-delay').value = Math.round((Number(settings.delayMs) || 6000) / 1000);
        $('#set-autorun').checked = !!settings.autoRun;
        log('配置已导入（含 API Key）');
      } catch (e) {
        log('配置格式不对：' + (e && e.message ? e.message : e));
      }
    };

    const sign = $('#cqa-sign');
    if (sign) {
      sign.innerHTML = 'v' + VERSION + ' · © ' + AUTHOR + ' · 保留署名，禁止倒卖 · '
        + '<a href="' + REPO + '" target="_blank" rel="noreferrer">GitHub</a>';
    }
    $('#cqa-min').onclick = () => panel.classList.toggle('cqa-collapsed');    dragify(panel, $('#cqa-head'));
    $('#cqa-run').onclick = runOne;
    $('#cqa-batch').onclick = runBatch;
    $('#cqa-ai').onclick = runAI;

    const ta = $('#cqa-text');
    // 草稿跨页面保留：跳到创建页后还能接着发
    let savedDraft = '';
    try { savedDraft = localStorage.getItem('cqa.draft') || ''; } catch (e) { /* ignore */ }
    if (state.draft || savedDraft) ta.value = state.draft || savedDraft;
    ta.addEventListener('input', () => {
      state.draft = ta.value;
      try { localStorage.setItem('cqa.draft', ta.value); } catch (e) { /* ignore */ }
    });
    const cnt = $('#cqa-count');
    try {
      const savedCount = localStorage.getItem('cqa.count');
      if (savedCount) cnt.value = savedCount;
    } catch (e) { /* ignore */ }
    cnt.addEventListener('change', () => {
      try { localStorage.setItem('cqa.count', cnt.value); } catch (e) { /* ignore */ }
    });
  }

  async function refreshCap() {
    const cap = await canDo();
    state.cap = cap;
    const kind = $('#cqa-kind');
    if (kind) kind.textContent = cap.label;
    const runBtn = $('#cqa-run');
    const batchBtn = $('#cqa-batch');
    const aiBtn = $('#cqa-ai');
    if (runBtn) runBtn.disabled = !cap.can;
    if (batchBtn) batchBtn.disabled = !cap.can || !cap.batch;
    if (aiBtn) aiBtn.disabled = !cap.ai;
    const wrap = $('#cqa-action-wrap');
    if (wrap) {
      wrap.innerHTML = '';
      const actions = cap.actions || (cap.action ? [cap.action] : []);
      for (const a of actions) {
        const b = document.createElement('button');
        b.textContent = a.text;
        b.style.cssText = 'margin-right:6px;padding:6px 10px;border:1px solid #4080ff;color:#4080ff;background:#fff;border-radius:6px;cursor:pointer;font-size:13px';
        b.onclick = a.run;
        wrap.appendChild(b);
      }
    }
  }

  function dragify(el, handle) {
    let sx = 0, sy = 0, ox = 0, oy = 0, dragging = false;
    handle.addEventListener('mousedown', (e) => {
      if (e.target.tagName === 'SPAN' || e.target.tagName === 'BUTTON') return;
      const r = el.getBoundingClientRect();
      sx = e.clientX; sy = e.clientY; ox = r.left; oy = r.top; dragging = true;
      el.style.left = ox + 'px'; el.style.top = oy + 'px';
      el.style.right = 'auto'; el.style.bottom = 'auto';
      e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!dragging) return;
      el.style.left = ox + (e.clientX - sx) + 'px';
      el.style.top = oy + (e.clientY - sy) + 'px';
    });
    window.addEventListener('mouseup', () => { dragging = false; });
  }

  async function boot() {
    loadSettings();
    if (!document.getElementById('cqa-panel')) buildPanel();
    await refreshCap();
    log('就绪：' + (state.cap ? state.cap.label : ''));

    // 未完成的批量：页面刷新/跳转后自动接着跑
    const q = loadQueue();
    if (q && Array.isArray(q.items) && q.index < q.items.length) {
      const cap = state.cap;
      if (cap && cap.can && cap.batch) {
        log(`发现未完成的批量（${q.index}/${q.items.length}），继续…`);
        setTimeout(() => { runBatch(); }, 1500);
      } else if (isHike && hikeKind() === 'task') {
        log(`发现未完成的批量（${q.index}/${q.items.length}），跳到创建页继续…`);
        setTimeout(openCreatePage, 1200);
      } else {
        log(`有未完成的批量（${q.index}/${q.items.length}），但当前页面不能继续；回到创建页会自动接着跑`);
      }
    }
  }

  let lastRoute = route();
  setInterval(() => {
    const now = route();
    if (now === lastRoute) return;
    lastRoute = now;
    refreshCap().then(() => log('页面变化：' + (state.cap ? state.cap.label : '')));
  }, 800);

  boot();
})();
