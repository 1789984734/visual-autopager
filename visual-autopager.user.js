// ==UserScript==
// @name         自动翻页 · 可视化规则
// @namespace    local.visual-autopager
// @version      1.8.6
// @description  多站点自动翻页：全站菜单入口、规则按需运行、配置界面延迟创建。
// @homepageURL  https://github.com/1789984734/visual-autopager
// @supportURL   https://github.com/1789984734/visual-autopager/issues
// @updateURL    https://raw.githubusercontent.com/1789984734/visual-autopager/main/visual-autopager.meta.js
// @downloadURL  https://raw.githubusercontent.com/1789984734/visual-autopager/main/visual-autopager.user.js
// @match        http://*/*
// @match        https://*/*
// @run-at       document-idle
// @noframes
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_openInTab
// @grant        GM_addValueChangeListener
// @grant        GM_removeValueChangeListener
// ==/UserScript==

(() => {
  'use strict';

  if (window.top !== window.self || document.getElementById('vap-ui-host')) return;

  const STORE = 'visual-autopager.rules.v1';
  const OPENED_TTL = 7 * 24 * 60 * 60 * 1000;
  const RECYCLE_INTERVAL = 200;
  const RECYCLE_BUFFER_PAGES = 30;
  const RECYCLED_ANCHOR_LIMIT = 256;
  const VISITED_PAGE_URL_LIMIT = 512;
  const INITIAL_QUIET = 800;
  const INITIAL_LIMIT = 10000;
  const LABELS = { idle: '自动加载中', loading: '正在加载', paused: '已暂停', error: '加载失败', done: '已结束' };
  let engine = null;
  let needsRefresh = false;
  let route = location.href;
  let picker = null;
  let highlighted = [];
  let initTimer;
  let previewController;
  let host = null;
  let ui = null;
  let routeTimer = null;
  let activeSiteRules = [];
  let startupError = '';
  let pickerFrame = null;
  let highlightFrame = null;

  function ensureUI() {
    if (ui) return;
    host = document.createElement('div');
    host.id = 'vap-ui-host';
    host.style.cssText = 'all:initial!important;position:fixed!important;right:20px!important;bottom:20px!important;z-index:2147483646!important;';
    ui = host.attachShadow({ mode: 'open' });
    ui.innerHTML = `
      <style>
        :host { color-scheme:light; }
        * { box-sizing:border-box; }
        .app { font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;color:#243348; }
        [hidden] { display:none!important; }
        button,input,select,textarea { font:inherit; }
        button { cursor:pointer;border:1px solid #dce3ed;border-radius:8px;padding:7px 11px;background:white;color:#34445c; }
        button:hover { background:#f0f5ff;border-color:#9db8ed; }
        button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible,summary:focus-visible { outline:2px solid #2563eb;outline-offset:2px; }
        button:disabled { opacity:.5;cursor:default; }
        .primary { background:#2563eb;color:white;border-color:#2563eb; }
        .primary:hover { background:#1d4ed8;color:white; }
        .danger { color:#ba2836; }
        .panel { width:min(380px,calc(100vw - 32px));max-height:calc(100vh - 40px);overflow:auto;border:1px solid #dde5f0;background:#fff;border-radius:16px;padding:18px;box-shadow:0 12px 48px #172b4d26; }
        .head,.row { display:flex;align-items:center;gap:8px; }
        .head { justify-content:space-between; }
        h2 { font-size:18px;line-height:1.3;margin:0; }
        p { margin:6px 0 12px; }
        .muted { color:#6c7b90;font-size:12px; }
        .status { background:#f3f7fd;border-radius:10px;padding:10px 12px;margin:12px 0; }
        .status p { margin:3px 0 0;word-break:break-word; }
        label.field { display:block;margin:12px 0; }
        label.field>span { display:block;font-weight:600;margin-bottom:5px; }
        input[type=text],input[type=number],select,textarea { width:100%;min-width:0;border:1px solid #dce3ed;border-radius:8px;padding:8px;background:#fff;color:#243348; }
        .selector { font-family:ui-monospace,SFMono-Regular,Consolas,monospace;font-size:12px; }
        .row input { flex:1; }
        .row button { flex:none; }
        .check { display:flex;gap:7px;align-items:center;margin:9px 0; }
        input[type=checkbox] { accent-color:#2563eb; }
        details { border-top:1px solid #e8edf4;padding-top:10px;margin-top:14px; }
        summary { cursor:pointer;color:#52657e; }
        textarea { resize:vertical;font-family:ui-monospace,monospace;font-size:12px;margin:10px 0; }
        .actions { display:flex;gap:7px;flex-wrap:wrap;margin-top:12px; }
        #notice { font-size:12px;white-space:pre-wrap;word-break:break-word;margin:12px 0 0; }
        #notice[data-error=true] { color:#b42332; }
        .pickbar { position:fixed;left:50%;top:16px;transform:translateX(-50%);width:min(600px,calc(100vw - 32px));padding:13px 16px;border-radius:12px;background:#fff;border:1px solid #bdd1f6;box-shadow:0 8px 32px #1733572e; }
        .pickbar p { margin:4px 0; }
        #pick-info { overflow-wrap:anywhere; }
        .outline { position:fixed;pointer-events:none;border:2px solid #2563eb;background:#2563eb16;border-radius:3px; }
        .preview { position:fixed;pointer-events:none;border:2px dashed #16a34a;background:#16a34a0b; }
        @media(max-width:480px) { .panel { padding:14px; }.pickbar { font-size:12px; } }
      </style>
      <div class="app">
        <section class="panel" id="panel" hidden aria-label="自动翻页规则设置">
          <div class="head"><h2>自动翻页</h2><button id="close" aria-label="关闭设置">关闭</button></div>
          <p class="muted">点选内容范围，为这个网站保存规则。</p>
          <div class="status" role="status" aria-live="polite"><strong id="state">尚未配置</strong><p id="status-detail" class="muted">配置后可自动追加下一页内容。</p></div>
          <div class="actions"><button id="toggle" disabled>开始自动加载</button><button id="load" disabled>加载下一页</button><button id="refresh" hidden>刷新应用规则</button></div>
          <label class="field"><span>当前网站的规则</span><select id="rules"><option value="">新建规则</option></select></label>
          <label class="field"><span>规则名称</span><input id="name" type="text" maxlength="120" placeholder="例如：论坛帖子列表"></label>
          <label class="field"><span>匹配路径</span><input id="path" type="text" placeholder="/list/*"><small class="muted">仅当前域名；* 匹配任意字符，忽略查询参数。</small></label>
          <label class="field"><span>① 内容容器</span><div class="row"><input id="container" class="selector" type="text" placeholder="点选列表的外层容器"><button data-pick="container">点选容器</button></div></label>
          <label class="field"><span>② 内容条目</span><div class="row"><input id="items" class="selector" type="text" placeholder="点选列表中的一张卡片"><button data-pick="items">点选条目</button></div><small class="muted">相对于内容容器匹配，确认高亮范围包含完整条目。</small></label>
          <label class="field"><span>③ 下一页链接</span><div class="row"><input id="next" class="selector" type="text" placeholder="点选“下一页”链接"><button data-pick="next">点选下一页</button></div></label>
          <label class="check"><input id="enabled" type="checkbox" checked>启用此规则</label>
          <label class="check"><input id="auto" type="checkbox" checked>匹配页面时自动加载</label>
          <label class="check"><input id="openInNewTab" type="checkbox">条目链接在后台新标签页打开</label>
          <p class="muted">普通单击后停留在当前页。适用于当前及追加条目的网页链接；锚点、下载、分页和组合键点击保留原行为。</p>
          <label class="check"><input id="markOpenedLinks" type="checkbox">标记最近七天打开过的链接</label>
          <p class="muted">已打开的条目链接文字变灰，本机保存 168 小时；再次打开重新计时。</p>
          <label class="check"><input id="alignPageDown" type="checkbox">Page Down 按整排卡片滚动</label>
          <p class="muted">从底部尚未完整显示的一排开始；适用于等高卡片网格。超高条目分段阅读。</p>
          <details><summary>加载设置</summary>
            <label class="check"><input id="protectRepaint" type="checkbox">兼容网站重绘（保护追加内容）</label>
            <p class="muted">首次翻页等待网页加载完成、列表稳定 800ms。后续重绘保护追加条目；频繁重绘或内容变化时停止，并提示刷新。</p>
            <label class="field"><span>Page Down 顶部避让</span><select id="pageDownOffsetMode"><option value="auto">自动识别顶部遮挡</option><option value="manual">手动指定高度</option></select></label>
            <label class="field"><span>Page Down 顶部预留高度（px）</span><input id="pageDownOffset" type="number" value="0" min="0" max="400" disabled><small class="muted">手动模式覆盖自动识别；填写 0 表示不预留。</small></label>
            <label class="field"><span>提前加载距离（px）</span><input id="preload" type="number" value="800" min="0" max="4000" step="100"></label>
            <label class="field"><span>累计加载页数上限（含当前页）</span><input id="maxPages" type="number" value="30" min="2" max="200"><small class="muted">仅在关闭旧页回收时生效。</small></label>
            <label class="check"><input id="dedupe" type="checkbox" checked>跳过重复条目</label>
            <label class="check"><input id="recyclePages" type="checkbox">回收离开视口的旧页（不恢复）</label>
            <label class="field"><span>最多保留内容页数</span><input id="retainedPages" type="number" value="10" min="1" max="50" disabled></label>
            <p class="muted">旧内容移出 DOM 后不再恢复。占位保持滚动高度，正在阅读的内容会优先保留。</p>
          </details>
          <div class="actions"><button id="check">高亮检查</button><button id="test">检查下一页</button><button id="save" class="primary">保存规则</button><button id="delete" class="danger" disabled>删除规则</button></div>
          <p id="notice" role="status" aria-live="polite"></p>
          <details><summary>导入 / 导出所有网站规则</summary><textarea id="json" rows="5" placeholder="粘贴规则 JSON，或点击导出"></textarea><div class="actions"><button id="export">导出到文本框</button><button id="import">导入并合并</button></div></details>
          <p class="muted" style="margin-top:14px;margin-bottom:0">支持同源 HTML 分页。接口分页、虚拟列表和脚本交互需要专门适配。</p>
        </section>
        <section id="pickbar" class="pickbar" hidden aria-label="选择网页元素">
          <strong id="pick-title"></strong><p class="muted">移动鼠标预览，点击锁定；可选择父级。Enter 确认，Esc 取消。</p>
          <p id="pick-info" class="selector">请点击网页中的元素。</p>
          <div class="actions"><button id="pick-parent" disabled>选择父级 ↑</button><button id="pick-again">重新选择</button><button id="pick-confirm" class="primary" disabled>确认选择</button><button id="pick-cancel">取消</button></div>
        </section>
        <div id="outline" class="outline" hidden></div>
        <div id="previews"></div>
      </div>`;
    bindUIEvents();
  }
  const $ = (id) => ui.getElementById(id);

  function message(text, error = false) {
    $('notice').textContent = text;
    $('notice').dataset.error = String(error);
  }

  function canonical(raw, base = location.href) {
    const url = new URL(raw, base);
    if (!/^https?:$/.test(url.protocol)) throw new Error('下一页必须是 HTTP 或 HTTPS 链接。');
    url.hash = '';
    return url.href;
  }

  function wildcard(pattern, pathname) {
    const escaped = pattern.split('*').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*');
    return new RegExp(`^${escaped}$`).test(pathname);
  }

  function normalizeRule(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('规则格式不正确。');
    const string = (key, max = 1500) => {
      if (typeof raw[key] !== 'string' || !raw[key].trim() || raw[key].length > max) throw new Error(`规则字段 ${key} 不正确。`);
      return raw[key].trim();
    };
    const origin = string('origin', 300);
    const originURL = new URL(origin);
    if (!/^https?:$/.test(originURL.protocol) || originURL.origin !== origin) throw new Error('规则域名格式不正确。');
    const path = string('path', 400);
    if (!path.startsWith('/') || /[?#]/.test(path)) throw new Error('匹配路径应以 / 开头，不包含 ? 或 #。');
    const number = (key, min, max) => {
      const value = Number(raw[key]);
      if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${key} 应在 ${min} 至 ${max} 之间。`);
      return value;
    };
    const result = {
      id: string('id', 120), name: string('name', 120), origin, path,
      container: string('container'), items: string('items'), next: string('next'),
      enabled: raw.enabled !== false, auto: raw.auto !== false, dedupe: raw.dedupe !== false,
      openInNewTab: raw.openInNewTab === true,
      markOpenedLinks: raw.markOpenedLinks === true,
      protectRepaint: raw.protectRepaint === true,
      alignPageDown: raw.alignPageDown === true,
      pageDownOffset: raw.pageDownOffset === undefined ? 0 : number('pageDownOffset', 0, 400),
      pageDownOffsetMode: raw.pageDownOffsetMode === 'manual' || (raw.pageDownOffsetMode !== 'auto' && Number(raw.pageDownOffset) > 0) ? 'manual' : 'auto',
      recyclePages: raw.recyclePages === true,
      retainedPages: raw.retainedPages === undefined ? 10 : number('retainedPages', 1, 50),
      preload: number('preload', 0, 4000), maxPages: number('maxPages', 2, 200),
      updatedAt: Number.isFinite(raw.updatedAt) ? raw.updatedAt : Date.now(),
    };
    // Validate syntax without trusting selector strings as HTML or executable code.
    for (const key of ['container', 'items', 'next']) document.createElement('div').querySelector(result[key]);
    return result;
  }

  function readRawRules() {
    const raw = GM_getValue(STORE, []);
    return Array.isArray(raw) ? raw : [];
  }

  function readRules() {
    return readRawRules().flatMap((rule) => {
      try { return [normalizeRule(rule)]; } catch { return []; }
    });
  }

  function matchingRule() {
    return activeSiteRules.filter((r) => wildcard(r.path, location.pathname))
      .sort((a, b) => b.path.replaceAll('*', '').length - a.path.replaceAll('*', '').length || b.updatedAt - a.updatedAt)[0];
  }

  function updateActivation(raw = readRawRules()) {
    // Filter first: unrelated and disabled rules require no selector validation.
    activeSiteRules = raw.filter((rule) => rule && typeof rule === 'object' && rule.origin === location.origin && rule.enabled !== false)
      .flatMap((rule) => {
        try { return [normalizeRule(rule)]; } catch { return []; }
      });
    if (activeSiteRules.length) {
      if (routeTimer === null) {
        route = location.href;
        routeTimer = setInterval(checkRoute, 750);
      }
    } else {
      if (routeTimer !== null) clearInterval(routeTimer);
      routeTimer = null;
      clearTimeout(initTimer);
      initTimer = null;
    }
  }

  function checkRoute() {
    if (location.href === route) {
      // Reuse the existing route check; no extra polling or document-wide observer.
      if (engine?.recovery && !engine.container.isConnected) engine.recovery.schedule();
      return;
    }
    const preserve = samePageRoute(route, location.href) && (!engine || engine.container.isConnected || engine.recovery?.valid());
    route = location.href;
    if (preserve) {
      if (engine) engine.route = route;
      if (engine?.recovery && !engine.container.isConnected) engine.recovery.schedule();
      return;
    }
    closePanel();
    engine?.destroy(); engine = null; needsRefresh = false; startupError = '';
    updateActivation();
    renderStatus();
    if (activeSiteRules.length) initTimer = setTimeout(() => scheduleStart(), 350);
  }

  function decodedAnchor(fragment) {
    const anchor = fragment.split(':~:', 1)[0];
    if (anchor.toLowerCase() === 'top') return '';
    try { return decodeURIComponent(anchor); } catch { return null; }
  }

  function samePageRoute(before, after) {
    if (before === after) return true;
    const split = (url) => {
      const index = url.indexOf('#');
      return index < 0 ? [url, ''] : [url.slice(0, index), url.slice(index + 1)];
    };
    const [oldPage, oldFragment] = split(before);
    const [newPage, newFragment] = split(after);
    if (oldPage !== newPage) return false;
    const pageAnchor = (fragment) => {
      const name = decodedAnchor(fragment);
      if (name === null) return false;
      return !name || Boolean(document.getElementById(name)) || engine?.discardedAnchors.has(name) || [...document.getElementsByName(name)].some((el) => el.localName === 'a');
    };
    // Preserve known document anchors; unknown hashes may belong to a site router.
    return pageAnchor(oldFragment) && pageAnchor(newFragment);
  }

  function populateRules(selected = '') {
    $('rules').replaceChildren(new Option('新建规则', ''));
    readRules().filter((r) => r.origin === location.origin).forEach((r) => $('rules').add(new Option(`${r.enabled ? '' : '（停用）'}${r.name} · ${r.path}`, r.id)));
    $('rules').value = selected;
    $('delete').disabled = !selected;
  }

  function fillRule(rule) {
    populateRules(rule?.id || '');
    $('name').value = rule?.name || `${location.hostname} · ${location.pathname}`;
    $('path').value = rule?.path || location.pathname;
    for (const key of ['container', 'items', 'next']) $(key).value = rule?.[key] || '';
    for (const key of ['enabled', 'auto', 'dedupe']) $(key).checked = rule?.[key] !== false;
    $('openInNewTab').checked = rule?.openInNewTab === true;
    $('markOpenedLinks').checked = rule?.markOpenedLinks === true;
    $('protectRepaint').checked = rule?.protectRepaint === true;
    $('alignPageDown').checked = rule?.alignPageDown === true;
    $('pageDownOffset').value = rule?.pageDownOffset ?? 0;
    $('pageDownOffsetMode').value = rule?.pageDownOffsetMode ?? 'auto';
    $('pageDownOffset').disabled = $('pageDownOffsetMode').value !== 'manual';
    $('recyclePages').checked = rule?.recyclePages === true;
    $('retainedPages').value = rule?.retainedPages ?? 10;
    $('preload').value = rule?.preload ?? 800;
    $('maxPages').value = rule?.maxPages ?? 30;
    syncRecycleSettings();
  }

  function syncRecycleSettings() {
    const recycling = $('recyclePages').checked;
    const maxPages = $('maxPages');
    $('retainedPages').disabled = !recycling;
    if (recycling && (!maxPages.value || !maxPages.validity.valid)) maxPages.value = maxPages.defaultValue;
    maxPages.disabled = recycling;
  }

  function draftRule() {
    return normalizeRule({
      id: $('rules').value || crypto.randomUUID(), origin: location.origin,
      name: $('name').value, path: $('path').value,
      container: $('container').value, items: $('items').value, next: $('next').value,
      enabled: $('enabled').checked, auto: $('auto').checked, dedupe: $('dedupe').checked,
      openInNewTab: $('openInNewTab').checked,
      markOpenedLinks: $('markOpenedLinks').checked,
      protectRepaint: $('protectRepaint').checked,
      alignPageDown: $('alignPageDown').checked, pageDownOffset: Number($('pageDownOffset').value),
      pageDownOffsetMode: $('pageDownOffsetMode').value,
      recyclePages: $('recyclePages').checked, retainedPages: Number($('retainedPages').value),
      preload: Number($('preload').value), maxPages: Number($('maxPages').value), updatedAt: Date.now(),
    });
  }

  function findContent(doc, rule) {
    const containers = [...doc.querySelectorAll(rule.container)].filter((el) => el !== host);
    if (containers.length !== 1) throw new Error(`内容容器匹配了 ${containers.length} 个元素，应恰好匹配 1 个。`);
    const container = containers[0];
    if (['HTML', 'BODY'].includes(container.tagName)) throw new Error('请选择列表的内容容器，不要选择整个页面。');
    const items = [...container.querySelectorAll(rule.items)].filter((el) => !el.hasAttribute('data-vap-spacer'));
    if (!items.length) throw new Error('没有匹配到内容条目，请调整条目范围。');
    const set = new Set(items);
    if (items.some((item) => {
      for (let parent = item.parentElement; parent && parent !== container; parent = parent.parentElement) if (set.has(parent)) return true;
      return false;
    })) throw new Error('条目选择器同时匹配了父子元素，请缩小范围。');
    return { container, items };
  }

  function documentBase(doc, sourceURL) {
    const raw = doc.querySelector('base[href]')?.getAttribute('href');
    return raw ? new URL(raw, sourceURL).href : sourceURL;
  }

  function findScriptNext(doc, rule, sourceURL) {
    // Fetched documents do not run pagination scripts. Recognize a known literal
    // Bootstrap Paginator URL format without evaluating any page JavaScript.
    if (doc === document) return null;
    for (const script of doc.querySelectorAll('script:not([src])')) {
      if (!script.textContent.includes('bootstrapPaginator')) continue;
      const code = script.textContent.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, (match, string) => string || ' ');
      const initializers = code.matchAll(/(?:\$|jQuery)\(\s*(["'])(#[\w-]+)\1\s*\)\s*\.bootstrapPaginator\s*\(\s*\{([\s\S]*?)\}\s*\)/g);
      for (const [, , selector, options] of initializers) {
        const containers = doc.querySelectorAll(selector);
        if (containers.length !== 1) continue;
        const container = containers[0];
        const probe = doc.createElement('li');
        const link = doc.createElement('a');
        link.setAttribute('title', 'Go to next page'); link.setAttribute('rel', 'next'); link.setAttribute('href', '#');
        probe.append(link); container.append(probe);
        let selected;
        try { selected = [...doc.querySelectorAll(rule.next)].some((el) => el === link || el === probe || el === container); }
        finally { probe.remove(); }
        if (!selected) continue;
        const unsupported = () => new Error('下一页由网页脚本生成，但分页参数无法可靠解析，需要适配该分页格式。');
        const currentPage = Number(options.match(/\bcurrentPage\s*:\s*(\d+)\s*(?=,)/)?.[1]);
        const totalPages = Number(options.match(/\btotalPages\s*:\s*(\d+)\s*(?=,)/)?.[1]);
        if (!Number.isSafeInteger(currentPage) || !Number.isSafeInteger(totalPages) || currentPage < 1 || totalPages < currentPage) throw unsupported();
        const source = new URL(sourceURL);
        if (!/^\d+$/.test(source.searchParams.get('p') || '1') || Number(source.searchParams.get('p') || 1) !== currentPage) throw new Error('返回页面的页码与请求不一致，请检查分页地址或网站验证。');
        const searchReturn = options.match(/return\s+"\/\?p="\s*\+\s*page\s*\+\s*"&search2="\s*\+\s*(\w+)\s*\+\s*"&search="\s*\+\s*encodeURIComponent\s*\(\s*(\w+)\s*\)/);
        const typeReturn = options.match(/return\s+"\/\?type="\s*\+\s*(\w+)\s*\+\s*"&p="\s*\+\s*page\s*;/);
        if (!/pageUrl\s*:\s*function\s*\(\s*\w+\s*,\s*page\s*,\s*\w+\s*\)/.test(options) || !/return\s+"\/\?p="\s*\+\s*page\s*;/.test(options) || !searchReturn || !typeReturn) throw unsupported();
        const literal = (name) => {
          const declarations = [...options.matchAll(new RegExp('\\b(?:var|let|const)\\s+' + name + '\\s*=\\s*("(?:\\\\.|[^"\\\\\\r\\n])*")\\s*;', 'g'))];
          if (declarations.length !== 1) throw unsupported();
          try { return JSON.parse(declarations[0][1]); } catch { throw unsupported(); }
        };
        const search = literal(searchReturn[2]);
        const token = literal(searchReturn[1]);
        const type = literal(typeReturn[1]);
        // Follow the fresh server-provided search token and filters on every page.
        // If the server dropped an active filter, do not silently append another list.
        if ((source.searchParams.get('search') || '') !== search || (!search && (source.searchParams.get('type') || '') !== type)) throw new Error('返回页面的筛选条件与请求不一致，请刷新网站后重试。');
        if (currentPage === totalPages) return null;
        const next = new URL('/', source);
        if (search) {
          next.searchParams.set('p', String(currentPage + 1));
          next.searchParams.set('search2', token); next.searchParams.set('search', search);
        } else {
          if (type) next.searchParams.set('type', type);
          next.searchParams.set('p', String(currentPage + 1));
        }
        return next.href;
      }
    }
    return null;
  }

  function findNext(doc, rule, sourceURL) {
    const matches = [...doc.querySelectorAll(rule.next)].filter((el) => !el.hasAttribute('disabled') && el.getAttribute('aria-disabled') !== 'true' && !el.classList.contains('disabled'));
    if (!matches.length) return findScriptNext(doc, rule, sourceURL);
    if (matches.length > 1) throw new Error(`下一页匹配了 ${matches.length} 个元素，请选择唯一的链接。`);
    const link = matches[0].matches('a[href]') ? matches[0] : matches[0].querySelector('a[href]');
    if (!link) throw new Error('下一页元素没有有效链接。按钮或接口分页需要专门适配。');
    const raw = link.getAttribute('href')?.trim();
    if (!raw || raw.startsWith('#')) return null;
    const url = canonical(raw, documentBase(doc, sourceURL));
    if (new URL(url).origin !== rule.origin) throw new Error('下一页不在当前域名内，需要单独的跨域适配。');
    return url;
  }

  async function requestPage(url, signal) {
    const response = await fetch(url, { credentials: 'same-origin', signal });
    if (!response.ok) throw new Error(`请求失败：HTTP ${response.status}。`);
    const finalURL = canonical(response.url || url);
    if (new URL(finalURL).origin !== location.origin) throw new Error('请求被重定向到其他域名。');
    const type = response.headers.get('content-type') || '';
    if (type && !/text\/html|application\/xhtml\+xml/i.test(type)) throw new Error('下一页返回的不是 HTML，需要接口适配。');
    const bytes = new Uint8Array(await response.arrayBuffer());
    const probe = new TextDecoder().decode(bytes.subarray(0, 4096));
    const meta = [...probe.matchAll(/<meta\b[^>]*>/gi)].map(([tag]) => tag.match(/charset\s*=\s*["']?([^\s"';/>]+)/i)?.[1]).find(Boolean);
    let encoding = type.match(/charset\s*=\s*["']?([^\s"';]+)/i)?.[1] || meta || document.characterSet || 'utf-8';
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) encoding = 'utf-8';
    else if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
    else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
    let html;
    try { html = new TextDecoder(encoding).decode(bytes); }
    catch { throw new Error(`无法解码页面声明的字符集：${encoding}。`); }
    return { doc: new DOMParser().parseFromString(html, 'text/html'), url: finalURL };
  }

  function safeURL(raw, base, href = false) {
    if (!raw?.trim()) return null;
    try {
      const url = new URL(raw.trim(), base);
      if (/^https?:$/.test(url.protocol) || (href && /^(mailto|tel|magnet):$/.test(url.protocol))) return url.href;
      if (!href && /^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml);/i.test(raw.trim())) return raw.trim();
    } catch { /* Ignore malformed resource attributes. */ }
    return null;
  }

  function resolveSrcset(raw, base) {
    // URL tokens may themselves contain commas, notably data: URLs.
    const candidates = [];
    let index = 0;
    while (index < raw.length) {
      while (/[\s,]/.test(raw[index] || '') && index < raw.length) index++;
      let url = '';
      while (index < raw.length && !/\s/.test(raw[index])) url += raw[index++];
      let descriptor = '';
      if (url.endsWith(',')) url = url.replace(/,+$/, '');
      else {
        while (index < raw.length && raw[index] !== ',') descriptor += raw[index++];
        index++;
      }
      const resolved = safeURL(url, base);
      if (resolved && (!descriptor.trim() || /^\d+(?:\.\d+)?[wx]$/.test(descriptor.trim()))) candidates.push(`${resolved}${descriptor.trim() ? ` ${descriptor.trim()}` : ''}`);
    }
    return candidates.join(', ');
  }

  function prepareItem(item, base) {
    item.querySelectorAll('script,style,base,meta,link,iframe,object,embed').forEach((el) => el.remove());
    for (const el of [item, ...item.querySelectorAll('*')]) {
      for (const attr of [...el.attributes]) {
        if (/^on/i.test(attr.name) || ['srcdoc', 'autofocus', 'nonce'].includes(attr.name)) el.removeAttribute(attr.name);
        else if (['href', 'src', 'poster', 'action', 'formaction', 'xlink:href'].includes(attr.name)) {
          // Keep local fragment references local to the appended document.
          if (/href$/.test(attr.name) && attr.value.trim().startsWith('#')) continue;
          const value = safeURL(attr.value, base, /href$/.test(attr.name));
          if (value) el.setAttribute(attr.name, value); else el.removeAttribute(attr.name);
        }
      }
      if (el.matches('img,source')) {
        const lazy = el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src');
        if (lazy) {
          const value = safeURL(lazy, base);
          if (value) el.setAttribute('src', value);
        }
        const srcset = el.getAttribute('data-srcset') || el.getAttribute('srcset');
        if (srcset) {
          const value = resolveSrcset(srcset, base);
          if (value) el.setAttribute('srcset', value); else el.removeAttribute('srcset');
        }
        if (el.tagName === 'IMG') { el.loading = 'lazy'; el.decoding = 'async'; }
      }
    }
    return item;
  }

  function itemKey(item, base) {
    if (item.getAttribute('data-id')) return `id:${item.getAttribute('data-id')}`;
    const links = [...(item.matches('a[href]') ? [item] : []), ...item.querySelectorAll('a[href]')].map((el) => safeURL(el.getAttribute('href'), base, true)).filter(Boolean);
    const images = [...(item.matches('img') ? [item] : []), ...item.querySelectorAll('img')].map((el) => safeURL(el.getAttribute('data-src') || el.getAttribute('data-original') || el.getAttribute('data-lazy-src') || el.getAttribute('src'), base)).filter(Boolean);
    const text = item.textContent.replace(/\s+/g, ' ').trim();
    return text || links.length || images.length ? JSON.stringify([text, links, images]) : null;
  }

  function renameDuplicateIds(nodes, page) {
    const used = new Set();
    const renamed = new Map();
    let index = 0;
    for (const node of nodes) for (const el of [node, ...node.querySelectorAll('[id]')]) {
      const id = el.id;
      if (!id) continue;
      if (document.getElementById(id) || used.has(id)) {
        let replacement;
        do { replacement = `vap-page-${page}-${++index}`; } while (document.getElementById(replacement) || used.has(replacement));
        renamed.set(id, replacement);
        el.id = replacement;
      }
      used.add(el.id);
    }
    for (const node of nodes) for (const el of [node, ...node.querySelectorAll('*')]) {
      for (const attr of ['href', 'xlink:href']) {
        const href = el.getAttribute(attr);
        if (!href?.startsWith('#')) continue;
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* Keep malformed fragment text unchanged. */ }
        if (renamed.has(id)) el.setAttribute(attr, `#${encodeURIComponent(renamed.get(id))}`);
      }
      for (const attr of ['for', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'list', 'headers']) if (el.hasAttribute(attr)) {
        el.setAttribute(attr, el.getAttribute(attr).split(/\s+/).map((id) => renamed.get(id) || id).join(' '));
      }
    }
  }

  function scrollRoot(element) {
    for (let parent = element; parent && parent !== document.body && parent !== document.documentElement; parent = parent.parentElement) {
      const style = getComputedStyle(parent);
      if (/(auto|scroll|overlay)/.test(style.overflowY) && parent.scrollHeight > parent.clientHeight) return parent;
    }
    return null;
  }

  class OpenedLinkMarks {
    constructor(pager) {
      this.pager = pager;
      this.key = `${STORE}.opened.v1.${encodeURIComponent(pager.rule.origin)}`;
      this.links = new Map();
      this.urlLinks = new Map();
      this.records = new Map();
      this.timer = null;
      this.disposed = false;
      this.style = document.createElement('style');
      this.style.setAttribute('data-vap-opened-style', '');
      this.style.textContent = 'a[data-vap-opened="true"],a[data-vap-opened="true"] :is(span,strong,b,em,i,font){color:#888!important;}';
      (document.head || document.documentElement).append(this.style);
      this.clickHandler = (event) => this.onClick(event);
      this.visibilityHandler = () => { if (!document.hidden) this.refresh(); };
      this.pageShowHandler = () => this.refresh();
      pager.container.addEventListener('click', this.clickHandler, true);
      pager.container.addEventListener('auxclick', this.clickHandler, true);
      document.addEventListener('visibilitychange', this.visibilityHandler);
      window.addEventListener('pageshow', this.pageShowHandler);
      this.listener = GM_addValueChangeListener(this.key, (key, before, value, remote) => {
        if (remote && !this.disposed) this.refresh(value);
      });
      this.refresh();
    }

    linkKey(url) { return canonical(url); }

    parse(raw) {
      const now = Date.now();
      const records = new Map();
      if (!Array.isArray(raw)) return records;
      for (const entry of raw) {
        if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== 'string' || !/^https?:\/\//i.test(entry[0]) || !Number.isFinite(entry[1]) || entry[1] <= now - OPENED_TTL || entry[1] > now) continue;
        let url;
        try { url = this.linkKey(entry[0]); } catch { continue; }
        records.set(url, Math.max(records.get(url) || 0, entry[1]));
      }
      return records;
    }

    refresh(raw = GM_getValue(this.key, [])) {
      if (this.disposed) return;
      const next = this.parse(raw);
      // Merge timestamps so delayed updates from another tab do not erase an
      // opening that this tab has already recorded. Expired records stay expired.
      let merged = false;
      for (const [url, time] of this.parse([...this.records])) if ((next.get(url) || 0) < time) { next.set(url, time); merged = true; }
      const changed = new Set();
      for (const [url, time] of this.records) if (next.get(url) !== time) changed.add(url);
      for (const [url, time] of next) if (this.records.get(url) !== time) changed.add(url);
      this.records = next;
      if (merged || (Array.isArray(raw) && raw.length !== next.size)) this.persist();
      this.paint(changed); this.scheduleExpiry();
    }

    persist() { GM_setValue(this.key, [...this.records]); }

    scheduleExpiry() {
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
      if (!this.records.size || this.disposed) return;
      let earliest = Infinity;
      for (const time of this.records.values()) earliest = Math.min(earliest, time + OPENED_TTL);
      this.timer = setTimeout(() => { this.timer = null; this.refresh(); }, Math.max(1, earliest - Date.now()));
    }

    paintLink(link, entry) {
      let opened = false;
      try { const time = this.records.get(this.linkKey(link.href)); opened = Boolean(time && time > Date.now() - OPENED_TTL); } catch { /* A website may have changed the link. */ }
      if (opened) { if (link.getAttribute('data-vap-opened') !== 'true') link.setAttribute('data-vap-opened', 'true'); }
      else if (entry.original === null) { if (link.hasAttribute('data-vap-opened')) link.removeAttribute('data-vap-opened'); }
      else if (link.getAttribute('data-vap-opened') !== entry.original) link.setAttribute('data-vap-opened', entry.original);
    }

    paint(urls) {
      for (const url of urls) for (const link of this.urlLinks.get(url) || []) this.paintLink(link, this.links.get(link));
    }

    indexLink(link, url) {
      const entry = this.links.get(link);
      if (entry.url) {
        const old = this.urlLinks.get(entry.url);
        old?.delete(link); if (old?.size === 0) this.urlLinks.delete(entry.url);
      }
      entry.url = url;
      if (!this.urlLinks.has(url)) this.urlLinks.set(url, new Set());
      this.urlLinks.get(url).add(link);
    }

    addItems(items) {
      const pagination = [...document.querySelectorAll(this.pager.rule.next)];
      const current = new URL(location.href);
      for (const item of items) {
        if (item.hasAttribute('data-vap-spacer')) continue;
        const links = [...item.querySelectorAll('a[href]')];
        if (item.matches('a[href]')) links.unshift(item);
        for (const link of links) {
          const destination = this.pager.itemLinkDestination(link, pagination, current);
          if (!destination) continue;
          if (!this.links.has(link)) this.links.set(link, { original: link.getAttribute('data-vap-opened') });
          this.indexLink(link, this.linkKey(destination));
          this.paintLink(link, this.links.get(link));
        }
      }
    }

    record(link, destination) {
      if (this.disposed) return;
      const key = this.linkKey(destination);
      if (this.links.has(link)) this.indexLink(link, key);
      this.refresh();
      this.records.set(key, Date.now());
      this.persist(); this.paint(new Set([key])); this.scheduleExpiry();
    }

    onClick(event) {
      const pager = this.pager;
      if (this.disposed || pager.disposed || picker || needsRefresh || !pager.rule.enabled || !pager.rule.markOpenedLinks || event.defaultPrevented || event.altKey) return;
      if (!((event.type === 'click' && event.button === 0) || (event.type === 'auxclick' && event.button === 1))) return;
      if (!samePageRoute(pager.route, location.href) || !wildcard(pager.rule.path, location.pathname)) return;
      const link = event.composedPath().find((node) => node instanceof Element && node.matches('a[href]'));
      if (!link || !this.links.has(link)) return;
      const destination = pager.itemLinkDestination(link, [...document.querySelectorAll(pager.rule.next)], new URL(location.href));
      if (!destination) return;
      // Native navigation is recorded only after the page has had a chance to
      // cancel it. Background opening is recorded explicitly by the pager.
      queueMicrotask(() => { if (!event.defaultPrevented) this.record(link, destination); });
    }

    forgetLink(link) {
      const entry = this.links.get(link);
      if (!entry) return;
      if (entry.original === null) link.removeAttribute('data-vap-opened'); else link.setAttribute('data-vap-opened', entry.original);
      const indexed = this.urlLinks.get(entry.url);
      indexed?.delete(link); if (indexed?.size === 0) this.urlLinks.delete(entry.url);
      this.links.delete(link);
    }

    destroy() {
      this.disposed = true;
      if (this.timer !== null) clearTimeout(this.timer);
      GM_removeValueChangeListener(this.listener);
      this.pager.container.removeEventListener('click', this.clickHandler, true);
      this.pager.container.removeEventListener('auxclick', this.clickHandler, true);
      document.removeEventListener('visibilitychange', this.visibilityHandler);
      window.removeEventListener('pageshow', this.pageShowHandler);
      for (const link of this.links.keys()) this.forgetLink(link);
      this.style.remove(); this.records.clear(); this.timer = null;
    }
  }

  class InitialRenderWait {
    constructor(pager, ready, failed) {
      this.pager = pager;
      this.container = pager.container;
      this.ready = ready;
      this.failed = failed;
      this.changedAt = performance.now();
      this.deadline = this.changedAt + INITIAL_LIMIT;
      this.timer = null;
      this.settled = false;
      this.promise = new Promise((resolve, reject) => { this.resolve = resolve; this.reject = reject; });
      // The gate also runs for manual rules, which may have no active waiter.
      this.promise.catch(() => {});
      this.observer = new MutationObserver(() => { this.changedAt = performance.now(); this.queue(); });
      this.observer.observe(this.container, { childList: true, subtree: true, characterData: true });
      this.loadHandler = () => { this.changedAt = performance.now(); this.queue(); };
      window.addEventListener('load', this.loadHandler, { once: true });
      this.queue();
    }

    queue() {
      if (this.settled) return;
      if (this.timer !== null) clearTimeout(this.timer);
      const now = performance.now();
      const delay = document.readyState === 'complete' && this.container.isConnected ? Math.max(0, INITIAL_QUIET - (now - this.changedAt)) : this.deadline - now;
      this.timer = setTimeout(() => { this.timer = null; this.check(); }, Math.max(0, Math.min(delay, this.deadline - now)));
    }

    check() {
      if (this.settled) return;
      if (this.pager.disposed || !this.pager.rule.enabled || needsRefresh || !samePageRoute(this.pager.route, location.href)) return this.cancel();
      const now = performance.now();
      if (now >= this.deadline) return this.finish(new Error('网页或列表等待超过 10 秒，已停止首次翻页，请页面加载完成后刷新重试。'));
      if (!this.container.isConnected) {
        const candidates = [...document.querySelectorAll(this.pager.rule.container)];
        if (candidates.length > 1) return this.finish(new Error('首次渲染后匹配到多个内容容器，请调整规则。'));
        if (candidates.length === 1) {
          this.container = candidates[0];
          this.observer.disconnect();
          this.observer.observe(this.container, { childList: true, subtree: true, characterData: true });
          this.changedAt = now;
        } else {
          if (this.timer !== null) clearTimeout(this.timer);
          this.timer = setTimeout(() => { this.timer = null; this.check(); }, Math.min(150, this.deadline - now));
          return;
        }
      }
      if (document.readyState !== 'complete' || now - this.changedAt < INITIAL_QUIET) return this.queue();
      if (!this.container.querySelector(this.pager.rule.items)) {
        if (this.timer !== null) clearTimeout(this.timer);
        this.timer = setTimeout(() => { this.timer = null; this.check(); }, Math.min(150, this.deadline - now));
        return;
      }
      try {
        const content = findContent(document, this.pager.rule);
        if (content.container !== this.container) {
          this.container = content.container; this.observer.disconnect();
          this.observer.observe(this.container, { childList: true, subtree: true, characterData: true });
          this.changedAt = now; return this.queue();
        }
        this.ready(content);
        this.finish();
      } catch (error) { this.finish(error); }
    }

    finish(error = null, cancelled = false) {
      if (this.settled) return;
      this.settled = true;
      this.observer.disconnect();
      window.removeEventListener('load', this.loadHandler);
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null; this.container = null; this.ready = null;
      if (error) { this.reject(error); if (!cancelled) this.failed(error); }
      else this.resolve();
      this.failed = null;
    }

    cancel() { this.finish(new DOMException('Aborted', 'AbortError'), true); }

    wait(signal) {
      return new Promise((resolve, reject) => {
        const aborted = () => { signal.removeEventListener('abort', aborted); reject(new DOMException('Aborted', 'AbortError')); };
        if (signal.aborted) return aborted();
        signal.addEventListener('abort', aborted, { once: true });
        this.promise.then(() => { signal.removeEventListener('abort', aborted); resolve(); }, (error) => { signal.removeEventListener('abort', aborted); reject(error); });
      });
    }
  }

  class ContentRecovery {
    constructor(pager, items) {
      this.pager = pager;
      this.nodes = new Set();
      this.base = documentBase(document, pager.source);
      this.firstKeys = items.map((item) => itemKey(item, this.base));
      this.timer = null;
      this.attempts = 0;
      this.restoredAt = [];
      this.blocked = false;
      this.disposed = false;
      this.initial = null;
      this.initialPaused = false;
      this.observer = new MutationObserver((records) => {
        if (records.some((record) => [...record.removedNodes].some((node) => this.nodes.has(node) || node === pager.last || node === pager.spacer))) this.schedule();
      });
      if (items.some((item) => item.parentElement !== pager.container) || this.firstKeys.some((key) => !key)) {
        this.block('重绘兼容需要有内容签名的直接子条目，请调整容器与条目选择器。');
      } else {
        this.initial = new InitialRenderWait(pager, (content) => this.adoptInitial(content), (error) => this.block(error.message));
      }
    }

    get pending() { return this.timer !== null; }

    valid() {
      const pager = this.pager;
      return !this.disposed && !this.blocked && !pager.disposed && pager.rule.enabled && pager.rule.protectRepaint && !needsRefresh && samePageRoute(pager.route, location.href);
    }

    observe() {
      this.observer.disconnect();
      if (this.valid() && !this.initial) this.observer.observe(this.pager.container, { childList: true });
    }

    adoptInitial({ container, items }) {
      const pager = this.pager;
      const base = documentBase(document, canonical(location.href));
      const keys = items.map((item) => itemKey(item, base));
      if (items.some((item) => item.parentElement !== container) || keys.some((key) => !key)) throw new Error('首次渲染后的条目需为有内容签名的直接子元素，请调整规则。');
      const next = findNext(document, pager.rule, canonical(location.href));
      if (container !== pager.container) {
        pager.restoreItemLinks(); pager.openedMarks?.destroy(); pager.openedMarks = null;
        pager.container = container;
        pager.originalListStart = container.localName === 'ol' ? container.getAttribute('start') : null;
      }
      this.initial = null; this.base = base; this.firstKeys = keys;
      pager.last = items.at(-1);
      pager.seenItems = new Set(keys);
      pager.pages[0].nodes = [...items]; pager.pages[0].keys = new Set(keys);
      pager.next = next;
      pager.syncItemLinks();
      this.observe();
      if (!next) pager.finish('当前页没有下一页链接。');
      else if (pager.state === 'done') {
        pager.state = 'paused'; pager.detail = '列表已稳定，可开始翻页。';
        if (pager.rule.auto && !this.initialPaused && !host?.isConnected) pager.resume();
      }
      else if (pager.state !== 'loading') pager.detail = pager.state === 'idle' ? '列表已稳定，接近底部时加载下一页。' : '列表已稳定，可继续手动加载。';
      pager.notify(); pager.arm();
    }

    schedule() {
      if (!this.valid() || this.pending) return;
      if (this.initial) return this.initial.check();
      this.pager.observer?.disconnect();
      this.recycleWasListening = this.pager.recycleListening;
      this.pager.stopRecycling();
      this.attempts = 0;
      this.queue();
    }

    queue() {
      this.timer = setTimeout(() => {
        this.timer = null;
        if (this.valid()) {
          try { this.recover(); } catch { this.block('网站重绘后的结构无法安全恢复，已停止，请刷新页面。'); }
        } else this.stop();
      }, 150);
    }

    retry() {
      if (++this.attempts < 10) this.queue();
      else this.block('网站重绘后未恢复可识别的列表，已停止，请刷新页面。');
    }

    block(reason) {
      this.blocked = true;
      this.stop();
      this.pager.stopRecycling();
      this.pager.controller?.abort();
      // Failed recovery must not keep detached pages or link caches alive.
      if (!this.pager.container.isConnected) {
        this.pager.restoreItemLinks();
        this.pager.openedMarks?.destroy(); this.pager.openedMarks = null;
        document.removeEventListener('keydown', this.pager.pageDownHandler);
        this.pager.container = document.createElement('div');
      }
      if (!this.pager.last.isConnected) this.pager.last = this.pager.container;
      for (const page of this.pager.pages) page.nodes = page.nodes.filter((node) => node.isConnected);
      for (const link of this.pager.originalLinkAttributes.keys()) if (!link.isConnected) this.pager.restoreItemLink(link);
      if (this.pager.openedMarks) for (const link of this.pager.openedMarks.links.keys()) if (!link.isConnected) this.pager.openedMarks.forgetLink(link);
      this.nodes.clear();
      this.pager.fail(reason);
    }

    stop() {
      this.observer.disconnect();
      this.initial?.cancel();
      this.initial = null;
      if (this.timer !== null) clearTimeout(this.timer);
      this.timer = null;
    }

    destroy() {
      this.disposed = true;
      this.stop(); this.nodes.clear(); this.firstKeys.length = 0; this.restoredAt.length = 0;
    }

    recover() {
      const pager = this.pager;
      let container = pager.container;
      if (!container.isConnected) {
        const candidates = [...document.querySelectorAll(pager.rule.container)];
        if (!candidates.length) return this.retry();
        if (candidates.length !== 1) return this.block('网站重绘后匹配到多个内容容器，已停止，请刷新或调整规则。');
        container = candidates[0];
      }
      const changed = container !== pager.container;
      const missing = [...this.nodes].filter((node) => !node.isConnected);
      // Ignore script recycling, transient removal/reinsertion, and unrelated DOM work.
      if (!changed && !missing.length && pager.last.isConnected && [...this.nodes].every((node) => node.parentElement === container) && (!pager.spacer || pager.spacer.parentElement === container)) return this.complete();
      if (changed && pager.removedPages) return this.block('已回收旧页后内容容器被重建，已停止，请刷新页面。');
      const items = [...container.querySelectorAll(pager.rule.items)].filter((item) => !item.hasAttribute('data-vap-spacer'));
      if (items.some((item) => item.parentElement !== container) || ['HTML', 'BODY'].includes(container.tagName)) return this.block('网站重绘后的条目结构已变化，已停止，请刷新或调整规则。');
      const native = items.filter((item) => !this.nodes.has(item));
      const expected = this.firstKeys;
      if (expected.length && !native.length) return this.retry();
      if (native.length !== expected.length || native.some((item, index) => itemKey(item, this.base) !== expected[index])) return this.block('网站重绘后列表内容已变化，未恢复旧内容，请刷新页面。');
      const ordered = pager.pages.filter((page) => page.number > 1).flatMap((page) => page.nodes);
      const attached = ordered.filter((node) => node.isConnected);
      const selected = items.filter((item) => this.nodes.has(item));
      if (attached.some((node, index) => node.parentElement !== container || selected[index] !== node) || selected.length !== attached.length) return this.block('网站已移动或重建追加条目，已停止以避免重复内容，请刷新页面。');
      const now = performance.now();
      this.restoredAt = this.restoredAt.filter((time) => now - time < 30000);
      if ((changed || missing.length || (pager.spacer && pager.spacer.parentElement !== container)) && this.restoredAt.length >= 3) return this.block('网站在 30 秒内反复清除内容，已停止恢复，请刷新页面或关闭重绘兼容。');
      this.observer.disconnect();
      if (changed) {
        pager.restoreItemLinks();
        pager.openedMarks?.destroy(); pager.openedMarks = null;
        pager.container = container;
      }
      // Restore only retained imported nodes, in their original order. Never cache
      // or resurrect recycled pages and never replace the site's own children.
      let before = null;
      for (const node of [...ordered].reverse()) {
        if (!node.isConnected) container.insertBefore(node, before);
        before = node;
      }
      if (pager.spacer && pager.spacer.parentElement !== container) container.prepend(pager.spacer);
      const first = pager.pages.find((page) => page.number === 1);
      if (first) first.nodes = native;
      for (const link of pager.originalLinkAttributes.keys()) if (!container.contains(link)) pager.restoreItemLink(link);
      if (pager.openedMarks) for (const link of pager.openedMarks.links.keys()) if (!container.contains(link)) pager.openedMarks.forgetLink(link);
      pager.last = ordered.at(-1) || native.at(-1);
      // Rebind all links only after an actual redraw. Ordinary page loads remain incremental.
      pager.syncItemLinks(items.concat(missing));
      this.restoredAt.push(now);
      pager.recoveryNote = `网站重绘后已恢复 ${missing.length} 个追加条目。`;
      this.complete();
    }

    complete() {
      this.attempts = 0;
      this.observe();
      if (this.recycleWasListening) this.pager.configureRecycling();
      this.pager.notify(); this.pager.arm(); this.pager.scheduleRecycle();
    }
  }

  class PageVisits {
    constructor(startURL) {
      this.startURL = startURL;
      this.recent = new Set();
      this.checkpointURLs = [];
      this.checkpointInterval = 1;
      this.pagesSinceCheckpoint = 0;
    }

    has(url) {
      return url === this.startURL || this.recent.has(url) || this.checkpointURLs.includes(url);
    }

    record(requestURL, responseURL) {
      this.recent.add(requestURL);
      this.recent.add(responseURL);
      this.pagesSinceCheckpoint++;
      if (this.pagesSinceCheckpoint === this.checkpointInterval) {
        this.checkpointURLs = requestURL === responseURL ? [requestURL] : [requestURL, responseURL];
        this.checkpointInterval *= 2;
        this.pagesSinceCheckpoint = 0;
      }
      const recentLimit = VISITED_PAGE_URL_LIMIT - 1 - this.checkpointURLs.length;
      while (this.recent.size > recentLimit) this.recent.delete(this.recent.values().next().value);
    }
  }

  class Pager {
    constructor(rule) {
      this.rule = rule;
      const { container, items } = findContent(document, rule);
      this.container = container;
      this.last = items.at(-1);
      this.source = canonical(location.href);
      this.route = location.href;
      this.next = findNext(document, rule, this.source);
      this.pageVisits = new PageVisits(this.source);
      const base = documentBase(document, this.source);
      this.seenItems = new Set(items.map((item) => itemKey(item, base)).filter(Boolean));
      this.pageCount = 1;
      this.state = this.next ? 'paused' : 'done';
      this.detail = this.next ? '规则已就绪。' : '当前页没有下一页链接。';
      this.busy = false;
      this.disposed = false;
      this.originalLinkAttributes = new Map();
      this.openedMarks = null;
      this.itemClickHandler = (event) => this.openItemInBackground(event);
      this.itemClickListening = false;
      this.pageDownHandler = (event) => this.alignPageDown(event);
      this.pages = rule.recyclePages || rule.protectRepaint ? [{ number: 1, nodes: [...items], keys: new Set(this.seenItems) }] : [];
      this.discardedAnchors = new Set();
      this.removedPages = 0;
      this.spacer = null;
      this.spacerHeight = 0;
      this.recycleFrame = null;
      this.recycleTimer = null;
      this.lastRecycleAt = -Infinity;
      this.recycleListening = false;
      this.recycleBlocked = false;
      this.recycleNote = '';
      this.originalListStart = this.container.localName === 'ol' ? this.container.getAttribute('start') : null;
      this.removedItems = 0;
      this.recycleHandler = () => this.scheduleRecycle();
      this.recoveryNote = '';
      this.recovery = rule.protectRepaint ? new ContentRecovery(this, items) : null;
      if (this.recovery?.initial) this.detail = '等待网页加载完成及列表稳定后翻页。';
      if (!this.recovery?.initial) this.syncItemLinks(items);
      this.configureRecycling();
      this.configurePageDown();
      this.notify();
      if (rule.auto && (this.next || this.recovery?.initial)) this.resume();
    }

    notify() { if (!this.disposed) renderStatus(this); }

    get recycleBufferFull() {
      return this.rule.recyclePages && this.pages.length >= this.rule.retainedPages + RECYCLE_BUFFER_PAGES;
    }

    configurePageDown() {
      document.removeEventListener('keydown', this.pageDownHandler);
      if (!this.disposed && this.rule.enabled && this.rule.alignPageDown) document.addEventListener('keydown', this.pageDownHandler);
    }

    readableTop(root, baseTop, bottom) {
      if (this.rule.pageDownOffsetMode === 'manual') return baseTop + this.rule.pageDownOffset;
      const bounds = this.container.getBoundingClientRect();
      const left = Math.max(0, bounds.left), right = Math.min(innerWidth, bounds.right);
      if (right <= left) return baseTop;
      const positions = [0.1, 0.5, 0.9].map((part) => left + (right - left) * part);
      let edge = baseTop;
      // Sample the visible stack at the reading area's top, not the entire DOM.
      // Advance over stacked bars using their union rather than adding heights.
      for (let layer = 0; layer < 8; layer++) {
        const seen = new Set();
        let next = edge;
        for (const x of positions) for (const hit of document.elementsFromPoint(x, edge + 1).filter((el) => el !== host && !host?.contains(el)).slice(0, 1)) {
          if (hit === host || host?.contains(hit)) continue;
          for (let el = hit; el && el !== document.body; el = el.parentElement) {
            if (seen.has(el)) break;
            seen.add(el);
            if (el === root || el === this.container || el.contains(this.container)) continue;
            const style = getComputedStyle(el);
            if (!['fixed', 'sticky'].includes(style.position) || style.visibility !== 'visible' || Number(style.opacity) === 0) continue;
            const rect = el.getBoundingClientRect();
            if (rect.height <= 0 || rect.height > (bottom - baseTop) * 0.5 || rect.top > edge + 1 || rect.bottom <= edge + 1) continue;
            if (Math.min(right, rect.right) - Math.max(left, rect.left) < (right - left) * 0.5) continue;
            // A sticky descendant of another scroll area must not affect this list.
            if (style.position === 'sticky' && scrollRoot(el.parentElement) !== root) continue;
            let visible = true;
            for (let parent = el.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
              if (Number(getComputedStyle(parent).opacity) === 0) { visible = false; break; }
            }
            if (visible) next = Math.max(next, Math.min(bottom, rect.bottom));
          }
        }
        if (next <= edge || next >= bottom) break;
        edge = next;
      }
      return edge;
    }

    alignPageDown(event) {
      if (event.key !== 'PageDown' || event.defaultPrevented || !event.cancelable || event.ctrlKey || event.metaKey || event.altKey || event.shiftKey || event.isComposing) return;
      if (this.disposed || needsRefresh || picker || !this.rule.enabled || !this.rule.alignPageDown || !this.container.isConnected || !samePageRoute(this.route, location.href) || !wildcard(this.rule.path, location.pathname)) return;
      const path = event.composedPath();
      if (path.some((el) => el === host || (el instanceof Element && (el.isContentEditable || el.matches('input,textarea,select,[role="textbox"],[role="combobox"],[role="slider"],[role="spinbutton"]'))))) return;
      const root = scrollRoot(this.container);
      // Let an unrelated focused scroll area keep its own keyboard navigation.
      for (let el = event.target instanceof Element ? event.target : null; el && el !== root && el !== document.body; el = el.parentElement) {
        if (el !== this.container && /(auto|scroll|overlay)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return;
      }
      if (root && event.target !== document.body && event.target !== document.documentElement && !root.contains(event.target)) return;
      const rootRect = root?.getBoundingClientRect();
      const baseTop = root ? Math.max(0, rootRect.top + root.clientTop) : 0;
      const bottom = root ? Math.min(innerHeight, rootRect.top + root.clientTop + root.clientHeight) : innerHeight;
      const top = this.readableTop(root, baseTop, bottom);
      if (bottom - top <= 1) return;
      const rects = [...this.container.querySelectorAll(this.rule.items)]
        .filter((el) => !el.hasAttribute('data-vap-spacer'))
        .map((el) => { const rect = el.getBoundingClientRect(); return { el, top: rect.top, bottom: rect.bottom, left: rect.left, width: rect.width, height: rect.height }; })
        .filter((rect) => rect.width > 0 && rect.height > 0 && rect.bottom > top)
        .sort((a, b) => a.top - b.top || a.left - b.left);
      if (!rects.some((rect) => rect.top < bottom)) return;
      const rows = [];
      for (const rect of rects) {
        const row = rows.at(-1);
        if (row && Math.abs(row.top - rect.top) <= 2) row.bottom = Math.max(row.bottom, rect.bottom);
        else rows.push({ el: rect.el, top: rect.top, bottom: rect.bottom });
      }
      const next = rows.find((row) => row.bottom > bottom + 1);
      if (!next) return;
      // A row taller than the readable viewport must make forward progress.
      const distance = next.top > top + 1 ? next.top - top : (bottom - top) * 0.9;
      const scrollNode = root || document.scrollingElement;
      if (!scrollNode || scrollNode.scrollHeight - scrollNode.clientHeight - scrollNode.scrollTop <= 1) return;
      event.preventDefault();
      const scale = root?.offsetHeight ? rootRect.height / root.offsetHeight : 1;
      (root || window).scrollBy({ top: distance / (scale || 1), behavior: 'instant' });
      // Recheck CSS sticky headers activated by this jump. Keep correction bounded
      // and synchronous; there are no scroll listeners or background timers.
      if (this.rule.pageDownOffsetMode === 'auto' && next.top > top + 1) {
        for (let attempt = 0; attempt < 2; attempt++) {
          const newRect = root?.getBoundingClientRect();
          const newBase = root ? Math.max(0, newRect.top + root.clientTop) : 0;
          const newBottom = root ? Math.min(innerHeight, newRect.top + root.clientTop + root.clientHeight) : innerHeight;
          const correction = next.el.getBoundingClientRect().top - this.readableTop(root, newBase, newBottom);
          if (Math.abs(correction) <= 1) break;
          (root || window).scrollBy({ top: correction / (scale || 1), behavior: 'instant' });
        }
      }
    }

    configureRecycling() {
      this.stopRecycling();
      this.recycleBlocked = false;
      this.recycleNote = '';
      if (!this.rule.recyclePages || !this.rule.enabled || this.disposed || this.recovery?.blocked || this.recovery?.pending) return;
      document.addEventListener('scroll', this.recycleHandler, { capture: true, passive: true });
      window.addEventListener('resize', this.recycleHandler, { passive: true });
      this.recycleListening = true;
      this.scheduleRecycle();
    }

    stopRecycling() {
      document.removeEventListener('scroll', this.recycleHandler, true);
      window.removeEventListener('resize', this.recycleHandler);
      if (this.recycleFrame !== null) cancelAnimationFrame(this.recycleFrame);
      if (this.recycleTimer !== null) clearTimeout(this.recycleTimer);
      this.recycleFrame = null;
      this.recycleTimer = null;
      this.lastRecycleAt = -Infinity;
      this.recycleListening = false;
    }

    scheduleRecycle() {
      if (!this.recycleListening || this.disposed || needsRefresh || this.recycleBlocked || this.pages.length <= this.rule.retainedPages || this.recycleFrame !== null || this.recycleTimer !== null) return;
      const delay = RECYCLE_INTERVAL - (performance.now() - this.lastRecycleAt);
      // Keep one trailing check without a recurring timer or postponing it on every scroll.
      if (delay > 0) {
        this.recycleTimer = setTimeout(() => {
          this.recycleTimer = null;
          this.scheduleRecycle();
        }, delay);
        return;
      }
      this.recycleFrame = requestAnimationFrame(() => {
        this.recycleFrame = null;
        if (!this.disposed) {
          this.lastRecycleAt = performance.now();
          this.recycleOldPages();
        }
      });
    }

    blockRecycling(reason) {
      this.recycleBlocked = true;
      this.recycleNote = reason;
      this.stopRecycling();
      this.notify();
    }

    createSpacer(before, height) {
      const tag = this.container.localName;
      const spacer = document.createElement(['tbody', 'thead', 'tfoot'].includes(tag) ? 'tr' : ['ul', 'ol'].includes(tag) ? 'li' : 'div');
      spacer.setAttribute('data-vap-spacer', '');
      spacer.setAttribute('aria-hidden', 'true');
      spacer.style.cssText = 'display:block!important;box-sizing:border-box!important;margin:0!important;padding:0!important;border:0!important;min-height:0!important;max-height:none!important;flex:0 0 auto!important;grid-column:1 / -1!important;list-style:none!important;visibility:hidden!important;pointer-events:none!important;';
      if (spacer.localName === 'tr') {
        spacer.style.setProperty('display', 'table-row', 'important');
        const cell = document.createElement('td');
        cell.colSpan = Math.max(1, [...before.cells].reduce((sum, el) => sum + el.colSpan, 0));
        cell.style.cssText = 'box-sizing:border-box!important;padding:0!important;border:0!important;line-height:0!important;min-height:0!important;';
        spacer.append(cell);
      }
      this.container.insertBefore(spacer, before);
      this.spacer = spacer;
      this.setSpacerHeight(height);
    }

    setSpacerHeight(height) {
      this.spacerHeight = Math.max(0, height);
      this.spacer.style.setProperty('height', `${this.spacerHeight}px`, 'important');
      if (this.spacer.firstElementChild) this.spacer.firstElementChild.style.setProperty('height', `${this.spacerHeight}px`, 'important');
    }

    rememberDiscardedAnchor(name) {
      if (!name) return;
      this.discardedAnchors.delete(name);
      this.discardedAnchors.add(name);
    }

    pruneDiscardedAnchors() {
      if (this.discardedAnchors.size <= RECYCLED_ANCHOR_LIMIT) return;
      const activeAnchor = decodedAnchor(location.hash.slice(1));
      const previousAnchor = decodedAnchor(new URL(this.route).hash.slice(1));
      for (const name of this.discardedAnchors) {
        if (this.discardedAnchors.size <= RECYCLED_ANCHOR_LIMIT) break;
        if (name !== activeAnchor && name !== previousAnchor) this.discardedAnchors.delete(name);
      }
    }

    recycleOldPages() {
      if (!this.rule.recyclePages || !this.rule.enabled || needsRefresh || this.pages.length <= this.rule.retainedPages || this.disposed) return;
      if (!this.container.isConnected) return this.blockRecycling('内容容器已变化，旧页回收已暂停。');
      if (this.container.localName === 'ol' && this.container.hasAttribute('reversed')) return this.blockRecycling('倒序列表暂不支持旧页回收。');
      const style = getComputedStyle(this.container);
      if ((style.display === 'flex' && style.flexDirection !== 'column') || Number.parseInt(style.columnCount, 10) > 1 || style.columnWidth !== 'auto') return this.blockRecycling('当前横向或分栏布局暂不支持安全回收。');
      const root = scrollRoot(this.container);
      const rootRect = root?.getBoundingClientRect();
      const top = root ? Math.max(0, rootRect.top + root.clientTop) : 0;
      const bottom = root ? Math.min(innerHeight, rootRect.top + root.clientTop + root.clientHeight) : innerHeight;
      if (bottom <= top) return;
      const excess = this.pages.length - this.rule.retainedPages;
      const grid = style.display.includes('grid');
      let cut = 0;
      let firstRect;
      let oldBottom = -Infinity;
      for (let index = 0; index < this.pages.length - 1; index++) {
        const page = this.pages[index];
        if (page.nodes.some((node) => node.parentElement !== this.container)) return this.blockRecycling('条目需为容器的直接子元素，旧页回收已暂停。');
        const rects = page.nodes.map((node) => node.getBoundingClientRect());
        firstRect ||= rects[0];
        oldBottom = Math.max(oldBottom, ...rects.map((rect) => rect.bottom));
        // Keep a small reading buffer and never remove a page still on screen.
        if (oldBottom >= top - 100) break;
        if (index + 1 < excess) continue;
        const next = this.pages[index + 1].nodes[0];
        const nextRect = next.getBoundingClientRect();
        // For grids, discard complete row groups, even if that leaves fewer pages.
        if (grid && (Math.abs(nextRect.left - firstRect.left) > 2 || nextRect.top < oldBottom - 2)) continue;
        cut = index + 1;
        break;
      }
      if (!cut) {
        this.recycleNote = '等待旧页完全离开视口或形成完整行组后回收。';
        this.notify();
        return;
      }
      const retiring = this.pages.slice(0, cut);
      const nodes = retiring.flatMap((page) => page.nodes);
      if (nodes.some((node) => [node, ...node.querySelectorAll('*')].some((el) => el.localName.includes('-') && customElements.get(el.localName)))) return this.blockRecycling('自定义组件暂不支持自动回收。');
      const anchor = this.pages[cut].nodes[0];
      const anchorBefore = anchor.getBoundingClientRect();
      const lastBefore = this.last.getBoundingClientRect();
      const scrollNode = root || document.scrollingElement;
      const oldScroll = scrollNode.scrollTop;
      const containerRect = this.container.getBoundingClientRect();
      const scale = this.container.offsetHeight ? containerRect.height / this.container.offsetHeight : 1;
      const rootScale = root?.offsetHeight ? rootRect.height / root.offsetHeight : 1;
      const oldHeight = this.spacerHeight;
      const hadSpacer = Boolean(this.spacer);
      const positions = nodes.map((node) => ({ node, next: node.nextSibling }));
      const overflowValue = this.container.style.getPropertyValue('overflow-anchor');
      const overflowPriority = this.container.style.getPropertyPriority('overflow-anchor');
      const estimate = Math.max(0, (anchorBefore.top - firstRect.top) / (scale || 1));
      let accepted = false;
      const rollback = () => {
        if (!hadSpacer) { this.spacer?.remove(); this.spacer = null; this.spacerHeight = 0; }
        else this.setSpacerHeight(oldHeight);
        for (const { node, next } of [...positions].reverse()) this.container.insertBefore(node, next?.parentNode === this.container ? next : null);
        scrollNode.scrollTop = oldScroll;
      };
      this.container.style.setProperty('overflow-anchor', 'none', 'important');
      try {
        if (!this.spacer) this.createSpacer(nodes[0], oldHeight + estimate);
        else this.setSpacerHeight(oldHeight + estimate);
        nodes.forEach((node) => node.remove());
        for (let pass = 0; pass < 3; pass++) {
          const after = anchor.getBoundingClientRect();
          const correction = (anchorBefore.top - after.top - (scrollNode.scrollTop - oldScroll) * rootScale) / (scale || 1);
          if (Math.abs(correction) <= 0.5) break;
          this.setSpacerHeight(this.spacerHeight + correction);
        }
        scrollNode.scrollTop = oldScroll;
        const after = anchor.getBoundingClientRect();
        const lastAfter = this.last.getBoundingClientRect();
        accepted = Math.abs(after.top - anchorBefore.top) <= 2 && Math.abs(after.left - anchorBefore.left) <= 2
          && Math.abs(scrollNode.scrollTop - oldScroll) <= 2 && Math.abs(lastAfter.top - lastBefore.top) <= 2 && Math.abs(lastAfter.left - lastBefore.left) <= 2;
        if (!accepted) rollback();
      } catch {
        rollback();
      } finally {
        if (overflowValue) this.container.style.setProperty('overflow-anchor', overflowValue, overflowPriority);
        else this.container.style.removeProperty('overflow-anchor');
      }
      if (!accepted) return this.blockRecycling('当前布局无法保持滚动位置，已恢复内容并暂停旧页回收。');
      const includes = (target) => target && nodes.some((node) => node === target || node.contains(target));
      if (picker && [picker.candidate, picker.hoverTarget, picker.pendingTarget, picker.selectorElement].some(includes)) cancelPicker();
      if (highlighted.some(({ el }) => includes(el))) clearHighlights();
      for (const page of retiring) {
        page.nodes.forEach((node) => this.recovery?.nodes.delete(node));
        for (const node of page.nodes) {
          for (const el of [node, ...node.querySelectorAll('[id],a[name]')]) {
            this.rememberDiscardedAnchor(el.id);
            if (el.localName === 'a') this.rememberDiscardedAnchor(el.getAttribute('name'));
          }
          if (node.localName === 'a') { this.originalLinkAttributes.delete(node); this.openedMarks?.forgetLink(node); }
          node.querySelectorAll('a').forEach((link) => { this.originalLinkAttributes.delete(link); this.openedMarks?.forgetLink(link); });
        }
        page.keys.forEach((key) => this.seenItems.delete(key));
        page.nodes.length = 0;
        page.keys.clear();
      }
      this.pruneDiscardedAnchors();
      const bufferWasFull = this.recycleBufferFull;
      this.pages.splice(0, cut);
      if (!this.removedPages && this.recovery) this.recovery.firstKeys.length = 0;
      this.removedPages += cut;
      this.removedItems += nodes.length;
      if (this.container.localName === 'ol') this.container.start = (this.originalListStart === null ? 1 : Number(this.originalListStart)) + this.removedItems - 1;
      this.spacer.dataset.vapRemovedPages = String(this.removedPages);
      this.recycleNote = `已回收 ${this.removedPages} 页旧内容，不再恢复。`;
      this.notify();
      if (bufferWasFull && !this.recycleBufferFull) this.arm();
    }

    restoreItemLink(link) {
      const original = this.originalLinkAttributes.get(link);
      if (!original) return;
      for (const attr of ['target', 'rel']) {
        if (link.getAttribute(attr) === original[attr]) continue;
        if (original[attr] === null) link.removeAttribute(attr);
        else link.setAttribute(attr, original[attr]);
      }
      this.originalLinkAttributes.delete(link);
    }

    restoreItemLinks() {
      this.container.removeEventListener('click', this.itemClickHandler, true);
      this.itemClickListening = false;
      for (const link of this.originalLinkAttributes.keys()) this.restoreItemLink(link);
    }

    itemLinkDestination(link, pagination, current) {
      const raw = link.getAttribute('href')?.trim();
      if (!raw || raw.startsWith('#') || link.hasAttribute('download')) return null;
      if ((link.getAttribute('rel') || '').split(/\s+/).some((token) => ['next', 'prev'].includes(token.toLowerCase())) || pagination.some((el) => el === link || el.contains(link))) return null;
      let destination;
      try { destination = new URL(link.href); } catch { return null; }
      if (!/^https?:$/.test(destination.protocol)) return null;
      if (destination.hash && destination.origin === current.origin && destination.pathname === current.pathname && destination.search === current.search) return null;
      return destination.href;
    }

    openItemInBackground(event) {
      if (this.disposed || picker || !this.rule.enabled || !this.rule.openInNewTab || event.defaultPrevented || !event.cancelable || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      if (!wildcard(this.rule.path, location.pathname) || !samePageRoute(this.route, location.href)) return;
      const link = event.composedPath().find((node) => node instanceof Element && node.matches('a[href]'));
      if (!link || !this.originalLinkAttributes.has(link)) return;
      const destination = this.itemLinkDestination(link, [...document.querySelectorAll(this.rule.next)], new URL(location.href));
      if (!destination) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      GM_openInTab(destination, { active: false });
      this.openedMarks?.record(link, destination);
    }

    syncItemLinks(items = null) {
      if (this.rule.markOpenedLinks && this.rule.enabled && wildcard(this.rule.path, location.pathname)) {
        this.openedMarks ||= new OpenedLinkMarks(this);
        if (items === null) {
          for (const link of [...this.openedMarks.links.keys()]) this.openedMarks.forgetLink(link);
          this.openedMarks.refresh();
        }
        this.openedMarks.addItems(items || this.container.querySelectorAll(this.rule.items));
      } else { this.openedMarks?.destroy(); this.openedMarks = null; }
      if (!this.rule.openInNewTab || !this.rule.enabled || !wildcard(this.rule.path, location.pathname)) return this.restoreItemLinks();
      const fullSync = items === null;
      const pagination = [...document.querySelectorAll(this.rule.next)];
      const links = new Set();
      for (const item of items || this.container.querySelectorAll(this.rule.items)) {
        if (item.hasAttribute('data-vap-spacer')) continue;
        if (item.matches('a[href]')) links.add(item);
        item.querySelectorAll('a[href]').forEach((link) => links.add(link));
      }
      const eligible = fullSync ? new Set() : null;
      const current = new URL(location.href);
      for (const link of links) {
        if (!this.itemLinkDestination(link, pagination, current)) continue;
        eligible?.add(link);
        if (!this.originalLinkAttributes.has(link)) this.originalLinkAttributes.set(link, { target: link.getAttribute('target'), rel: link.getAttribute('rel') });
        if (link.getAttribute('target') !== '_blank') link.setAttribute('target', '_blank');
        const rel = link.getAttribute('rel') || '';
        if (!rel.split(/\s+/).some((token) => token.toLowerCase() === 'noopener')) link.setAttribute('rel', rel.trimEnd() ? `${rel.trimEnd()} noopener` : 'noopener');
      }
      // Restore links that are no longer part of the current rule's content scope.
      if (fullSync) for (const link of this.originalLinkAttributes.keys()) if (!eligible.has(link)) this.restoreItemLink(link);
      if (!this.itemClickListening) {
        this.container.addEventListener('click', this.itemClickHandler, true);
        this.itemClickListening = true;
      }
    }

    arm() {
      this.observer?.disconnect();
      if (this.disposed || this.state !== 'idle' || this.busy) return;
      if (this.recovery?.blocked || this.recovery?.pending) return;
      if (this.recovery && (!this.container.isConnected || !this.last.isConnected)) return this.recovery.schedule();
      if (!this.container.isConnected || !this.last.isConnected) return this.fail('页面内容被重新渲染，请刷新或重新配置规则。');
      if (this.recycleBufferFull) return;
      this.observer = new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) this.load(false);
      }, { root: scrollRoot(this.container), rootMargin: `0px 0px ${this.rule.preload}px 0px`, threshold: 0 });
      this.observer.observe(this.last);
    }

    resume() {
      if (this.disposed || (this.state === 'done' && !this.recovery?.initial) || needsRefresh || this.recovery?.blocked) return;
      if (this.recovery) this.recovery.initialPaused = false;
      this.state = 'idle'; this.detail = this.recovery?.initial ? '等待网页加载完成及列表稳定后翻页。' : '接近列表底部时加载下一页。'; this.notify(); this.arm();
    }

    pause(detail = '点击继续，或手动加载下一页。') {
      if (this.disposed || (this.state === 'done' && !this.recovery?.initial)) return;
      if (this.recovery) this.recovery.initialPaused = true;
      this.state = 'paused'; this.detail = detail;
      this.observer?.disconnect(); this.controller?.abort(); this.notify();
    }

    fail(detail) {
      this.state = 'error'; this.detail = detail; this.observer?.disconnect(); this.notify();
    }

    finish(detail) {
      this.state = 'done'; this.detail = detail; this.observer?.disconnect(); this.notify();
    }

    destroy() {
      this.disposed = true; this.observer?.disconnect(); this.controller?.abort();
      this.recovery?.destroy(); this.recovery = null;
      this.openedMarks?.destroy(); this.openedMarks = null;
      document.removeEventListener('keydown', this.pageDownHandler);
      this.stopRecycling(); this.restoreItemLinks();
      this.pages.forEach((page) => { page.nodes.length = 0; page.keys.clear(); });
      this.pages.length = 0; this.seenItems.clear(); this.pageVisits = null; this.discardedAnchors.clear();
      this.spacer?.remove(); this.spacer = null;
      if (this.container.localName === 'ol') {
        if (this.originalListStart === null) this.container.removeAttribute('start');
        else this.container.setAttribute('start', this.originalListStart);
      }
    }

    async waitForInitial(manual) {
      const initial = this.recovery.initial;
      const automatic = this.state === 'idle';
      const controller = new AbortController();
      this.controller = controller; this.busy = true;
      this.state = 'loading'; this.detail = '等待网页加载完成及列表稳定后加载下一页…'; this.observer?.disconnect(); this.notify();
      let ready = false;
      try {
        await initial.wait(controller.signal);
        ready = !controller.signal.aborted && !this.disposed && !needsRefresh && samePageRoute(this.route, location.href) && !this.recovery?.blocked;
      } catch (error) {
        if (!this.disposed && !controller.signal.aborted && error.name !== 'AbortError') this.fail(error.message);
      } finally {
        if (this.controller === controller) this.controller = null;
        this.busy = false;
      }
      if (!ready || this.state === 'done') { this.notify(); return; }
      this.state = automatic ? 'idle' : 'paused'; this.detail = '列表已稳定，可开始翻页。'; this.notify();
      if (manual) return this.load(true);
      this.arm();
    }

    loadStopReason() {
      if (!this.next) return '已加载到最后一页。';
      if (this.pageVisits.has(this.next)) return '下一页指向已加载页面，已停止。';
      if (!this.rule.recyclePages && this.pageCount >= this.rule.maxPages) return `已达到 ${this.rule.maxPages} 页上限。`;
      return '';
    }

    async load(manual = true) {
      if (this.busy || this.disposed || needsRefresh || (this.state === 'done' && !this.recovery?.initial) || (!manual && this.state !== 'idle')) return;
      if (this.recovery?.blocked || this.recovery?.pending) return;
      if (this.recovery?.initial) return this.waitForInitial(manual);
      if (this.recovery && (!this.container.isConnected || !this.last.isConnected)) return this.recovery.schedule();
      const stopReason = this.loadStopReason();
      if (stopReason) return this.finish(stopReason);
      if (!samePageRoute(this.route, location.href) || !this.container.isConnected) return this.fail('页面已经变化，请重新配置规则。');
      if (this.recycleBufferFull) return;
      const automatic = this.state === 'idle';
      this.busy = true;
      this.state = 'loading'; this.detail = `正在加载第 ${this.pageCount + 1} 页…`; this.observer?.disconnect(); this.notify();
      const controller = new AbortController();
      this.controller = controller;
      let timedOut = false;
      const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
      try {
        const result = await requestPage(this.next, controller.signal);
        if (controller.signal.aborted || this.disposed || !samePageRoute(this.route, location.href)) return;
        if (this.pageVisits.has(result.url)) return this.finish('下一页重定向到了已加载页面，已停止。');
        const { items } = findContent(result.doc, this.rule);
        const next = findNext(result.doc, this.rule, result.url);
        const base = documentBase(result.doc, result.url);
        const pendingKeys = new Set();
        const nodes = [];
        for (const item of items) {
          // Reject executable top-level items as well as executable descendants.
          if (item.matches('script,style,base,meta,link,iframe,object,embed')) continue;
          const key = itemKey(item, base);
          if (this.rule.dedupe && key && (this.seenItems.has(key) || pendingKeys.has(key))) continue;
          if (key) pendingKeys.add(key);
          nodes.push(document.importNode(prepareItem(item, base), true));
        }
        if (!nodes.length) return this.finish('下一页没有新的内容条目，已停止。');
        if (controller.signal.aborted || this.disposed || !samePageRoute(this.route, location.href)) return;
        if (!this.container.isConnected || this.recovery?.pending) {
          this.state = automatic ? 'idle' : 'paused';
          if (this.recovery) this.recovery.schedule(); else this.fail('页面内容被重新渲染，请刷新或重新配置规则。');
          return;
        }
        renameDuplicateIds(nodes, this.pageCount + 1);
        const fragment = document.createDocumentFragment();
        nodes.forEach((node) => fragment.append(node));
        this.container.append(fragment);
        this.syncItemLinks(nodes);
        this.last = nodes.at(-1);
        this.pageVisits.record(this.next, result.url);
        pendingKeys.forEach((key) => this.seenItems.add(key));
        this.pageCount++;
        if (this.rule.recyclePages || this.rule.protectRepaint) this.pages.push({ number: this.pageCount, nodes: [...nodes], keys: pendingKeys });
        if (this.recovery) nodes.forEach((node) => this.recovery.nodes.add(node));
        this.source = result.url; this.next = next;
        const stopReason = this.loadStopReason();
        if (stopReason) this.finish(stopReason);
        else {
          this.state = automatic ? 'idle' : 'paused';
          this.detail = `已追加 ${nodes.length} 个条目。${automatic ? '' : '可继续手动加载。'}`;
          this.notify();
        }
      } catch (error) {
        if (this.disposed) return;
        if (controller.signal.aborted && !timedOut) return;
        this.fail(timedOut ? '请求超过 15 秒，请点击“加载下一页”重试。' : `${error.message} 点击“加载下一页”重试。`);
      } finally {
        clearTimeout(timeout);
        if (this.controller === controller) this.controller = null;
        this.busy = false;
        if (!this.disposed) { this.notify(); this.arm(); this.scheduleRecycle(); }
      }
    }
  }

  function setUIProperty(id, property, value) {
    const element = $(id);
    if (element[property] !== value) element[property] = value;
  }

  function renderStatus(pager = engine) {
    if (!ui || !host.isConnected || $('panel').hidden) return;
    const waitingForRecycle = Boolean(pager?.recycleBufferFull && pager.state !== 'done' && pager.state !== 'error');
    const recycleStatus = pager?.recycleBlocked ? '旧页回收受阻' : '等待旧页回收';
    const detail = waitingForRecycle
      ? (pager.recycleBlocked ? '保留内容过多，已暂停翻页，请检查回收提示。' : '向下滚动，旧页回收后可继续翻页。')
      : pager?.detail || startupError || '配置后可自动追加下一页内容。';
    setUIProperty('state', 'textContent', pager ? `${waitingForRecycle ? recycleStatus : LABELS[pager.state]} · ${pager.pageCount} 页${pager.rule.recyclePages ? ` · 保留 ${pager.pages.length} 页` : ''}` : startupError ? '规则需要调整' : '尚未配置');
    setUIProperty('status-detail', 'textContent', needsRefresh ? '新规则已保存，请刷新页面后应用。' : [detail, pager?.recycleNote, pager?.recoveryNote].filter(Boolean).join('\n'));
    setUIProperty('toggle', 'disabled', !pager || pager.state === 'done' || needsRefresh);
    setUIProperty('toggle', 'textContent', !pager ? '开始自动加载' : ['idle', 'loading'].includes(pager.state) ? '暂停自动加载' : '继续自动加载');
    setUIProperty('load', 'disabled', !pager || pager.busy || pager.state === 'done' || pager.recycleBufferFull || needsRefresh);
    setUIProperty('load', 'textContent', pager?.state === 'error' ? '重试下一页' : '加载下一页');
    setUIProperty('refresh', 'hidden', !needsRefresh);
  }

  function openPanel() {
    checkRoute();
    updateActivation();
    ensureUI();
    if (!host.isConnected) document.documentElement.append(host);
    cancelPicker();
    if (engine && ['idle', 'loading'].includes(engine.state)) engine.pause('配置期间已暂停，关闭面板后可点击继续。');
    fillRule(matchingRule() || engine?.rule);
    $('panel').hidden = false;
    renderStatus();
    message('按 ①②③ 点选，然后高亮检查并保存。');
  }

  function closePanel() {
    if (!ui) return;
    cancelPicker();
    $('panel').hidden = true;
    clearHighlights();
    previewController?.abort();
    host.remove();
  }

  const classes = (el) => [...el.classList].filter((name) => name.length < 60 && !/^(active|selected|current|hover|focus|loading|is-|has-|vap-)/i.test(name) && !/[a-f0-9]{10,}/i.test(name)).slice(0, 3);
  const quote = (value) => `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\n\r\f]/g, '\\a ')}"`;

  function atoms(el, useId = true) {
    const tag = CSS.escape(el.localName);
    const result = [];
    if (useId && el.id && !/\d{6,}|[a-f0-9]{12,}/i.test(el.id)) result.push(`#${CSS.escape(el.id)}`);
    if (el.matches('a[rel~=next]')) result.push(`${tag}[rel~="next"]`);
    for (const attr of ['data-testid', 'data-role', 'aria-label']) if (el.getAttribute(attr)) result.push(`${tag}[${attr}=${quote(el.getAttribute(attr))}]`);
    const names = classes(el);
    for (let count = 1; count <= names.length; count++) result.push(`${tag}${names.slice(0, count).map((name) => `.${CSS.escape(name)}`).join('')}`);
    result.push(tag);
    return result;
  }

  function uniqueSelector(el) {
    const unique = (selector) => {
      const found = document.querySelectorAll(selector);
      return found.length === 1 && found[0] === el;
    };
    for (const candidate of atoms(el)) if (unique(candidate)) return candidate;
    let path = '';
    for (let node = el; node && node !== document.documentElement; node = node.parentElement) {
      const segment = atoms(node).find((candidate) => node.parentElement && [...node.parentElement.querySelectorAll(`:scope > ${candidate}`)].length === 1)
        || `${CSS.escape(node.localName)}:nth-of-type(${[...node.parentElement.children].filter((child) => child.localName === node.localName).indexOf(node) + 1})`;
      path = path ? `${segment} > ${path}` : segment;
      if (unique(path)) return path;
    }
    throw new Error('无法生成可靠选择器，请手动填写。');
  }

  function relativeSelector(el, container) {
    const direct = el.parentElement === container;
    for (const candidate of atoms(el, false)) {
      const selector = direct ? `:scope > ${candidate}` : candidate;
      const found = [...container.querySelectorAll(selector)];
      const matches = new Set(found);
      const nested = found.some((node) => {
        for (let parent = node.parentElement; parent && parent !== container; parent = parent.parentElement) if (matches.has(parent)) return true;
        return false;
      });
      if (matches.has(el) && !nested) return selector;
    }
    throw new Error('无法确定条目范围，请重新选择完整条目。');
  }

  function itemCandidate(el, container) {
    let best = el;
    for (let node = el; node && node !== container; node = node.parentElement) {
      if (node.parentElement === container) best = node;
      else if (atoms(node, false).some((selector) => container.querySelectorAll(selector).length > 1)) best = node;
    }
    return best;
  }

  function pickerElement(target) {
    if (!(target instanceof Element) || target === host || host.contains(target)) return null;
    if (picker.kind === 'next') return target.closest('a[href]');
    if (picker.kind === 'items') {
      if (!picker.container.contains(target) || target === picker.container) return null;
      return itemCandidate(target, picker.container);
    }
    return target;
  }

  function positionBox(box, el) {
    paintBox(box, el.getBoundingClientRect());
  }

  function paintBox(box, rect) {
    box.style.cssText = `left:${rect.left}px;top:${rect.top}px;width:${rect.width}px;height:${rect.height}px;`;
  }

  function updatePicker(force = false) {
    if (!picker) return;
    const el = picker.candidate;
    $('outline').hidden = !el;
    if (!el) {
      picker.selector = null; picker.selectorElement = null;
      $('pick-confirm').disabled = true; $('pick-parent').disabled = true;
      return;
    }
    positionBox($('outline'), el);
    try {
      if (force || picker.selectorElement !== el) {
        picker.selector = picker.kind === 'items' ? relativeSelector(el, picker.container) : uniqueSelector(el);
        picker.count = picker.kind === 'items' ? picker.container.querySelectorAll(picker.selector).length : document.querySelectorAll(picker.selector).length;
        picker.selectorElement = el;
      }
      $('pick-info').textContent = `${picker.selector} · 匹配 ${picker.count} 个元素${picker.locked ? ' · 已锁定' : ''}`;
      $('pick-confirm').disabled = !picker.locked;
      $('pick-parent').disabled = !picker.locked || picker.kind === 'next' || !el.parentElement || ['BODY', 'HTML'].includes(el.parentElement.tagName) || el.parentElement === picker.container;
    } catch (error) {
      picker.selector = null; picker.selectorElement = null;
      $('pick-info').textContent = error.message;
      $('pick-confirm').disabled = true;
    }
  }

  function startPicker(kind) {
    clearHighlights();
    let container;
    if (kind === 'items') {
      const matches = document.querySelectorAll($('container').value || ':not(*)');
      if (matches.length !== 1) throw new Error('请先点选唯一的内容容器。');
      container = matches[0];
    }
    picker = { kind, container, candidate: null, locked: false };
    $('panel').hidden = true;
    $('pickbar').hidden = false;
    $('pick-title').textContent = { container: '① 选择内容容器', items: '② 选择一个完整条目', next: '③ 选择下一页链接' }[kind];
    $('pick-info').textContent = '请点击网页中的元素。';
    $('pick-confirm').disabled = true; $('pick-parent').disabled = true;
    document.addEventListener('pointermove', pickerMove, true);
    document.addEventListener('pointerdown', pickerBlock, true);
    document.addEventListener('click', pickerClick, true);
    document.addEventListener('keydown', pickerKey, true);
    document.addEventListener('scroll', pickerScroll, true);
    window.addEventListener('resize', pickerScroll);
  }

  function inUI(event) { return event.composedPath().includes(host); }
  function cancelPickerFrame() {
    if (pickerFrame !== null) cancelAnimationFrame(pickerFrame);
    pickerFrame = null;
  }
  function schedulePickerFrame() {
    if (!picker || pickerFrame !== null) return;
    const session = picker;
    pickerFrame = requestAnimationFrame(() => {
      pickerFrame = null;
      if (picker !== session) return;
      if (!picker.locked && picker.pendingTarget) {
        const target = picker.pendingTarget;
        picker.pendingTarget = null;
        if (target !== picker.hoverTarget) {
          picker.hoverTarget = target;
          picker.candidate = target.isConnected ? pickerElement(target) : null;
        }
      }
      updatePicker();
    });
  }
  function pickerMove(event) {
    if (!picker || picker.locked || inUI(event)) return;
    picker.pendingTarget = event.target;
    schedulePickerFrame();
  }
  function pickerBlock(event) { if (picker && !inUI(event)) { event.preventDefault(); event.stopImmediatePropagation(); } }
  function pickerClick(event) {
    if (!picker || inUI(event)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    cancelPickerFrame();
    picker.pendingTarget = null; picker.hoverTarget = event.target;
    picker.candidate = pickerElement(event.target);
    picker.locked = Boolean(picker.candidate);
    if (!picker.candidate) $('pick-info').textContent = picker.kind === 'next' ? '请选择带 href 的下一页链接。' : '请选择内容容器内的条目。';
    updatePicker(true);
  }
  function pickerScroll() { schedulePickerFrame(); }
  function pickerKey(event) {
    if (!picker || !['Escape', 'Enter', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault(); event.stopImmediatePropagation();
    if (event.key === 'Escape') cancelPicker();
    else if (event.key === 'Enter' && !$('pick-confirm').disabled) confirmPicker();
    else if (event.key === 'ArrowUp' && !$('pick-parent').disabled) chooseParent();
  }
  function chooseParent() { if (picker?.candidate?.parentElement) { cancelPickerFrame(); picker.candidate = picker.candidate.parentElement; updatePicker(true); } }
  function cancelPicker() {
    if (!picker) return;
    cancelPickerFrame();
    picker = null;
    document.removeEventListener('pointermove', pickerMove, true);
    document.removeEventListener('pointerdown', pickerBlock, true);
    document.removeEventListener('click', pickerClick, true);
    document.removeEventListener('keydown', pickerKey, true);
    document.removeEventListener('scroll', pickerScroll, true);
    window.removeEventListener('resize', pickerScroll);
    $('pickbar').hidden = true; $('outline').hidden = true; $('panel').hidden = false;
    renderStatus();
  }
  function confirmPicker() {
    if (!picker?.locked || !picker.selector) return;
    updatePicker(true);
    if (!picker.selector) return;
    const { kind, candidate, selector } = picker;
    if (kind === 'container' && ['HTML', 'BODY'].includes(candidate.tagName)) { $('pick-info').textContent = '请选择列表容器，不要选择整个页面。'; return; }
    $(kind).value = selector;
    cancelPicker();
    message(selector.includes(':nth-of-type') ? '已选择。该选择器包含位置索引，请使用“检查下一页”验证。' : '已选择，请继续下一步或高亮检查。');
  }

  function clearHighlights() {
    if (highlightFrame !== null) cancelAnimationFrame(highlightFrame);
    highlightFrame = null;
    highlighted = [];
    $('previews').replaceChildren();
    document.removeEventListener('scroll', scheduleHighlights, true);
    window.removeEventListener('resize', scheduleHighlights);
  }
  function repositionHighlights() {
    const positions = highlighted.map(({ box, el }) => ({ box, rect: el.getBoundingClientRect() }));
    positions.forEach(({ box, rect }) => paintBox(box, rect));
  }
  function scheduleHighlights() {
    if (!highlighted.length || highlightFrame !== null) return;
    highlightFrame = requestAnimationFrame(() => { highlightFrame = null; repositionHighlights(); });
  }
  function highlight(elements) {
    clearHighlights();
    highlighted = elements.slice(0, 100).map((el) => {
      const box = document.createElement('div'); box.className = 'preview';
      $('previews').append(box); return { box, el };
    });
    repositionHighlights();
    document.addEventListener('scroll', scheduleHighlights, true);
    window.addEventListener('resize', scheduleHighlights);
  }

  function guard(action) {
    return async () => { try { await action(); } catch (error) { message(error.message, true); } };
  }

  function previewNext(rule) {
    const same = engine && samePageRoute(engine.route, location.href) && ['origin', 'container', 'items', 'next'].every((key) => engine.rule[key] === rule[key]);
    return same ? engine.next : findNext(document, rule, canonical(location.href));
  }

  function applyRule(rule) {
    if (needsRefresh) { engine?.pause('请刷新后应用新规则。'); renderStatus(); return; }
    if (engine?.pageCount > 1) {
      const same = ['origin', 'container', 'items', 'next', 'dedupe', 'recyclePages', 'protectRepaint'].every((key) => engine.rule[key] === rule[key]);
      if (!same) {
        engine.pause('规则已变更。'); needsRefresh = true; engine.recovery?.stop(); renderStatus(); return;
      }
      engine.rule = rule;
      engine.syncItemLinks();
      engine.configureRecycling();
      engine.configurePageDown();
      if (!rule.enabled || !wildcard(rule.path, location.pathname)) engine.recovery?.stop(); else engine.recovery?.observe();
      if (!rule.enabled || !rule.auto || !wildcard(rule.path, location.pathname)) engine.pause('规则已保存，自动加载已暂停。');
      else if (engine.state !== 'done') engine.resume();
      else engine.notify();
      return;
    }
    engine?.destroy(); engine = null;
    if (rule.enabled && wildcard(rule.path, location.pathname)) engine = new Pager(rule);
    renderStatus();
  }

  function bindUIEvents() {
    $('pageDownOffsetMode').addEventListener('change', () => { $('pageDownOffset').disabled = $('pageDownOffsetMode').value !== 'manual'; });
    $('close').addEventListener('click', closePanel);
    $('recyclePages').addEventListener('change', syncRecycleSettings);
    $('rules').addEventListener('change', () => { clearHighlights(); fillRule(readRules().find((r) => r.id === $('rules').value)); message(''); });
    ui.querySelectorAll('[data-pick]').forEach((button) => button.addEventListener('click', guard(() => startPicker(button.dataset.pick))));
    $('pick-parent').addEventListener('click', chooseParent);
    $('pick-confirm').addEventListener('click', confirmPicker);
    $('pick-cancel').addEventListener('click', cancelPicker);
    $('pick-again').addEventListener('click', () => { cancelPickerFrame(); picker.pendingTarget = null; picker.hoverTarget = null; picker.candidate = null; picker.locked = false; $('pick-info').textContent = '请重新点击元素。'; updatePicker(); });
    $('check').addEventListener('click', guard(() => {
      const rule = draftRule();
      const { items } = findContent(document, rule);
      const next = previewNext(rule);
      highlight(items);
      message(`已高亮 ${items.length} 个条目${items.length > 100 ? '（仅绘制前 100 个）' : ''}。\n${next ? `下一页：${next}` : '没有找到可用的下一页链接。'}`);
    }));
    $('test').addEventListener('click', guard(async () => {
      const rule = draftRule();
      findContent(document, rule);
      const next = previewNext(rule);
      if (!next || next === canonical(location.href)) throw new Error('没有可用的下一页链接，或链接指向当前页。');
      previewController?.abort();
      const controller = new AbortController(); previewController = controller;
      const timeout = setTimeout(() => controller.abort(), 15000);
      $('test').disabled = true; message('正在检查下一页…');
      try {
        const result = await requestPage(next, controller.signal);
        const { items } = findContent(result.doc, rule);
        const following = findNext(result.doc, rule, result.url);
        if (!controller.signal.aborted && samePageRoute(route, location.href)) message(`检查通过：下一页有 ${items.length} 个条目。\n${following ? '还能继续翻页。' : '这是最后一页。'} 尚未追加内容。`);
      } catch (error) {
        if (controller.signal.aborted) message('检查已取消或超时，可再次检查。', true);
        else throw error;
      } finally { clearTimeout(timeout); $('test').disabled = false; if (previewController === controller) previewController = null; }
    }));
    $('save').addEventListener('click', guard(() => {
      const rule = draftRule();
      findContent(document, rule); findNext(document, rule, canonical(location.href));
      const rules = readRules().filter((r) => r.id !== rule.id); rules.push(rule);
      GM_setValue(STORE, rules);
      updateActivation(rules);
      populateRules(rule.id); clearHighlights(); applyRule(rule);
      message(needsRefresh ? '规则已保存。当前页已有追加内容，请刷新后应用新规则。' : '规则已保存，下次访问匹配页面时自动生效。');
    }));
    $('delete').addEventListener('click', guard(() => {
      const id = $('rules').value;
      const rules = readRules().filter((r) => r.id !== id);
      GM_setValue(STORE, rules);
      updateActivation(rules);
      if (engine?.rule.id === id) { needsRefresh = engine.pageCount > 1; engine.destroy(); engine = null; }
      fillRule(); renderStatus(); message('规则已删除。');
    }));
    $('toggle').addEventListener('click', () => {
      if (!engine) return;
      if (['idle', 'loading'].includes(engine.state)) engine.pause(); else engine.resume();
    });
    $('load').addEventListener('click', () => engine?.load());
    $('refresh').addEventListener('click', () => location.reload());
    $('export').addEventListener('click', () => {
      $('json').value = JSON.stringify({ schemaVersion: 1, rules: readRules() }, null, 2);
      $('json').focus(); $('json').select(); message('已导出全部规则，可复制保存。');
    });
    $('import').addEventListener('click', guard(() => {
      const data = JSON.parse($('json').value);
      if (data.schemaVersion !== 1 || !Array.isArray(data.rules) || data.rules.length > 500) throw new Error('请导入 schemaVersion 为 1 的规则文件，最多 500 条。');
      const incoming = data.rules.map(normalizeRule);
      const merged = new Map(readRules().map((r) => [r.id, r]));
      incoming.forEach((r) => merged.set(r.id, r));
      const rules = [...merged.values()];
      GM_setValue(STORE, rules);
      updateActivation(rules);
      engine?.pause('导入了新规则。'); needsRefresh = true; engine?.recovery?.stop();
      fillRule(matchingRule()); renderStatus(); message(`已导入 ${incoming.length} 条规则。刷新页面后应用。`);
    }));

  }

  function scheduleStart(attempt = 0) {
    clearTimeout(initTimer);
    if (engine || needsRefresh) return;
    const rule = matchingRule();
    if (!rule) return renderStatus();
    startupError = '';
    try { engine = new Pager(rule); renderStatus(); }
    catch (error) {
      if (attempt < 12) initTimer = setTimeout(() => scheduleStart(attempt + 1), 500);
      else { startupError = error.message; renderStatus(); }
    }
  }

  GM_registerMenuCommand('自动翻页：配置当前网站', openPanel);
  GM_registerMenuCommand('自动翻页：暂停 / 继续', () => {
    if (!engine) return openPanel();
    if (['idle', 'loading'].includes(engine.state)) engine.pause(); else engine.resume();
  });
  GM_registerMenuCommand('自动翻页：加载下一页 / 重试', () => {
    if (!engine) return openPanel();
    engine.load();
  });
  updateActivation();
  scheduleStart();
})();
