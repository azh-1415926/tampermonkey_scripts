// ==UserScript==
// @name         快手-中通运单号一键抓取
// @namespace    https://tampermonkey.net/scripts/kuaishou-waybill
// @version      1.0.0
// @description  从快手小店发货/订单列表页抓取全部中通等运单号，去重、复制、导出
// @author       your name
// @match        https://*.kwaixiaodian.com/*
// @grant        GM_setClipboard
// @grant        GM_notification
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// @license      MIT
// ==/UserScript==

(function () {
  'use strict';

  const STORE_KEY = 'ks_waybill_cache_v1';

  /* ---------- 工具 ---------- */
  function notify(text, title = '运单抓取') {
    try {
      GM_notification({ text, title, timeout: 4000 });
    } catch (e) {
      console.log('[运单抓取]', text);
    }
  }

  function copy(text) {
    try {
      GM_setClipboard(text, 'text');
      return true;
    } catch (e) {
      // 兜底：用 textarea + execCommand
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  }

  function download(filename, content, mime = 'text/plain;charset=utf-8') {
    // 用 Blob + a[download] 触发下载，不依赖 GM_download 权限
    const blob = new Blob(['\ufeff' + content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function stamp() {
    const d = new Date();
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
  }

  /* ---------- 核心：抓当前页 ---------- */
  function scrapeCurrentPage() {
    const found = [];

    // 方案 A：按你 HTML 里的结构精确取
    // <div class="waybillCode___o0UjW">
    //   <span class="kpro-cm-copy-container">
    //     <span class="kpro-cm-copy-children">75968092810515</span>
    document.querySelectorAll('[class*="waybillCode"] [class*="kpro-cm-copy-children"]')
      .forEach(el => {
        const t = (el.textContent || '').trim();
        if (/^\d{10,20}$/.test(t)) found.push(t);
      });

    // 方案 B：兜底——在运单容器里直接正则捞 10~20 位数字
    // 防止 class 哈希后缀变化（___o0UjW 这种会被快手重新打包）
    if (found.length === 0) {
      document.querySelectorAll('[class*="waybillCode"]').forEach(el => {
        const m = (el.textContent || '').match(/\d{10,20}/g);
        if (m) found.push(...m);
      });
    }

    // 去重保序
    const seen = new Set();
    return found.filter(x => !seen.has(x) && seen.add(x));
  }

  /* ---------- 翻页累计（可选） ---------- */
  async function scrapeAllPages(maxPages = 50) {
    let all = [];
    let page = 1;
    while (page <= maxPages) {
      const cur = scrapeCurrentPage();
      all = all.concat(cur);
      const nextBtn = findNextButton();
      if (!nextBtn || nextBtn.hasAttribute('disabled') ||
          nextBtn.classList.contains('ant-btn-disabled') ||
          nextBtn.getAttribute('aria-disabled') === 'true') {
        break;
      }
      nextBtn.click();
      await new Promise(r => setTimeout(r, 1200)); // 等列表重渲染
      page++;
    }
    const seen = new Set();
    return all.filter(x => !seen.has(x) && seen.add(x));
  }

  function findNextButton() {
    const sels = [
      '.ant-pagination-next',
      '[class*="pagination"] [class*="next"]:not([class*="prev"])',
      'button[class*="next"]',
      'li[class*="next"]'
    ];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (el && !el.classList.contains('ant-pagination-disabled')) return el;
    }
    // 文本兜底
    return [...document.querySelectorAll('button, a, li')]
      .find(el => /^(下一页|下页|next)$/i.test((el.textContent || '').trim()));
  }

  /* ---------- 弹窗 ---------- */
  function showPanel(list) {
    let box = document.getElementById('__ks_waybill_panel');
    if (box) box.remove();

    box = document.createElement('div');
    box.id = '__ks_waybill_panel';
    box.style.cssText = `
      position:fixed; right:20px; bottom:90px; z-index:99999;
      width:340px; max-height:60vh; background:#fff; border-radius:10px;
      box-shadow:0 8px 30px rgba(0,0,0,.25); font:13px/1.6 -apple-system,sans-serif;
      display:flex; flex-direction:column; overflow:hidden;
    `;
    box.innerHTML = `
      <div style="background:linear-gradient(90deg,#ffec3e,#04c2e3);padding:10px 12px;font-weight:600;display:flex;justify-content:space-between;align-items:center">
        <span>运单号 ${list.length} 条</span>
        <span id="__ks_wb_close" style="cursor:pointer;font-size:16px">×</span>
      </div>
      <textarea id="__ks_wb_text" readonly style="flex:1;min-height:180px;border:0;padding:10px;resize:none;font-family:Consolas,monospace;font-size:12px">${list.join('\n')}</textarea>
      <div style="padding:8px 10px;display:flex;gap:6px;flex-wrap:wrap;border-top:1px solid #eee">
        <button id="__ks_wb_copy"  style="flex:1;padding:6px;cursor:pointer;background:#1677ff;color:#fff;border:0;border-radius:6px">复制全部</button>
        <button id="__ks_wb_txt"   style="flex:1;padding:6px;cursor:pointer;background:#52c41a;color:#fff;border:0;border-radius:6px">导出TXT</button>
        <button id="__ks_wb_csv"   style="flex:1;padding:6px;cursor:pointer;background:#fa8c16;color:#fff;border:0;border-radius:6px">导出CSV</button>
      </div>
    `;
    document.body.appendChild(box);

    box.querySelector('#__ks_wb_close').onclick = () => box.remove();
    box.querySelector('#__ks_wb_copy').onclick = () => {
      copy(list.join('\n')) ? notify(`已复制 ${list.length} 条到剪贴板`) : notify('复制失败，请手动选中');
    };
    box.querySelector('#__ks_wb_txt').onclick = () => {
      download(`运单号_${stamp()}.txt`, list.join('\n'));
      notify('TXT 已下载');
    };
    box.querySelector('#__ks_wb_csv').onclick = () => {
      const csv = ['序号,运单号', ...list.map((v, i) => `${i + 1},${v}`)].join('\n');
      download(`运单号_${stamp()}.csv`, csv, 'text/csv;charset=utf-8');
      notify('CSV 已下载');
    };
  }

  /* ---------- 悬浮按钮 ---------- */
  function mountButton() {
    if (document.getElementById('__ks_waybill_btn')) return;
    const btn = document.createElement('div');
    btn.id = '__ks_waybill_btn';
    btn.textContent = '📋 抓运单';
    btn.title = '左键：抓当前页｜Shift+左键：自动翻页抓全部';
    btn.style.cssText = `
      position:fixed; right:20px; bottom:20px; z-index:99999;
      background:linear-gradient(135deg,#ffec3e,#04c2e3); color:#111;
      padding:10px 16px; border-radius:22px; font-weight:700; font-size:14px;
      cursor:pointer; box-shadow:0 4px 14px rgba(0,0,0,.25); user-select:none;
    `;
    btn.onclick = async (e) => {
      btn.textContent = '抓取中…';
      let list;
      if (e.shiftKey) {
        list = await scrapeAllPages();
        notify(`翻页完成，共 ${list.length} 条`);
      } else {
        list = scrapeCurrentPage();
        notify(list.length ? `当前页 ${list.length} 条` : '没抓到，检查是否在发货列表页');
      }
      btn.textContent = '📋 抓运单';
      if (list.length) showPanel(list);
    };
    document.body.appendChild(btn);
  }

  /* ---------- 菜单命令（油猴图标里也能触发） ---------- */
  try {
    GM_registerMenuCommand('抓取当前页运单号', () => {
      const l = scrapeCurrentPage();
      l.length ? showPanel(l) : notify('当前页没找到运单号');
    });
    GM_registerMenuCommand('自动翻页抓全部运单号', async () => {
      const l = await scrapeAllPages();
      l.length ? showPanel(l) : notify('没抓到，检查页面');
    });
  } catch (e) {}

  mountButton();
  // 路由变化（SPA）时重新挂载按钮
  const obs = new MutationObserver(() => mountButton());
  obs.observe(document.body, { childList: true });
})();
