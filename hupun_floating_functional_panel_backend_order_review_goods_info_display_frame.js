// ==UserScript==
// @name         万里牛悬浮功能面板-订单审核-商品信息悬浮展示框
// @namespace    https://example.com/hupun-goods-panel
// @version      1.0.0
// @description  悬浮窗实时展示商品图片 / 店铺名 / 商品名称 / 商品编码 / 商品规格，可拖动、可缩放，点击文本复制
// @author       You
// @match        https://*.hupun.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    if (location.hash !== '#/approval' && location.hash !== '#/query') return;
    if (window.__HGP_LOADED__) return;
    window.__HGP_LOADED__ = true;

    /* ============================================================
     *  常量 & 配置
     * ============================================================ */
    const HOST_ID   = 'hupun-goods-panel-host';
    const STATE_KEY = 'hupun_goods_panel_state_v1';
    const POLL_MS   = 400;      // 轮询刷新间隔
    const MOUNT_RETRY_MS = 500; // 挂载重试间隔
    const MOUNT_MAX_RETRY = 60; // 最多重试次数

    // 商品单元格列：优先 colid，其次靠内部结构识别
    const COL_ID = 'col_65';
    // 店铺列
    const STORE_COL_ID = 'col_41';
    // 选中行的 class
    const CURRENT_ROW_CLASS = 'row--current';

    /* ============================================================
     *  工具函数
     * ============================================================ */
    function clamp(v, min, max) {
        return Math.max(min, Math.min(max, v));
    }

    function escapeHtml(str) {
        return String(str == null ? '' : str).replace(/[&<>"']/g, function (m) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
        });
    }

    function normalizeSpace(str) {
        return String(str == null ? '' : str).replace(/\s+/g, ' ').trim();
    }

    /* ============================================================
     *  状态持久化
     * ============================================================ */
    function loadState() {
        try {
            let raw = null;
            if (typeof GM_getValue === 'function') raw = GM_getValue(STATE_KEY, null);
            if (!raw) raw = localStorage.getItem(STATE_KEY);
            if (!raw) return {};
            return typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch (e) {
            return {};
        }
    }

    function saveState(obj) {
        try {
            const j = JSON.stringify(obj);
            if (typeof GM_setValue === 'function') GM_setValue(STATE_KEY, j);
            localStorage.setItem(STATE_KEY, j);
        } catch (e) { /* ignore */ }
    }

    const state = Object.assign({
        x: null,
        y: null,
        w: 340,
        h: 440,
        minimized: false
    }, loadState());

    function persist() {
        if (!host) return;
        const r = host.getBoundingClientRect();
        state.x = Math.round(r.left);
        state.y = Math.round(r.top);
        if (!state.minimized) {
            state.w = Math.round(r.width);
            state.h = Math.round(r.height);
        }
        saveState(state);
    }

    /* ============================================================
     *  商品单元格识别 & 解析
     * ============================================================ */
    function isGoodsCell(td) {
        if (!td || td.tagName !== 'TD') return false;
        if (td.getAttribute('colid') === COL_ID) return true;
        if (td.classList && td.classList.contains(COL_ID)) return true;
        return !!td.querySelector('.online-name-box, .sku-code, .sku-text');
    }

    function hasGoodsCells(doc) {
        try {
            return !!doc.querySelector(
                'td[colid="' + COL_ID + '"], td.' + COL_ID +
                ', td[colid="col_11"], td[colid="' + STORE_COL_ID + '"]' +
                ', td .online-name-box, td .sku-code'
            );
        } catch (e) {
            return false;
        }
    }

    /** 查找当前文档里所有商品单元格 */
    function findGoodsCells() {
        let list = [];
        try {
            list = document.querySelectorAll('td[colid="' + COL_ID + '"]');
        } catch (e) { list = []; }
        if (list && list.length) return Array.prototype.slice.call(list);

        try {
            list = document.querySelectorAll('td.' + COL_ID);
        } catch (e) { list = []; }
        if (list && list.length) return Array.prototype.slice.call(list);

        // 兜底：按内部结构查找
        const res = [];
        document.querySelectorAll('td .online-name-box, td .sku-code, td .sku-text').forEach(function (el) {
            const td = el.closest('td');
            if (td && res.indexOf(td) === -1) res.push(td);
        });
        return res;
    }

    function findGoodsTdIn(tr) {
        if (!tr) return null;
        const tds = tr.querySelectorAll('td');
        for (let i = 0; i < tds.length; i++) {
            if (isGoodsCell(tds[i])) return tds[i];
        }
        return null;
    }

    /**
     * 从商品单元格中解析出：
     *   img  - 商品图 URL
     *   name - 商品名称（商品链接文本）
     *   code - 商品编码
     *   spec - 商品规格
     */
    function readCellData(cell) {
        if (!cell) return null;

        const imgEl  = cell.querySelector('.img-maxw-box img') || cell.querySelector('img');
        const nameEl = cell.querySelector('.online-name-box span') || cell.querySelector('.online-name-box');
        const codeEl = cell.querySelector('.sku-code');
        const specEl = cell.querySelector('.sku-text');

        const img = imgEl
            ? (imgEl.currentSrc || imgEl.src || imgEl.getAttribute('src') || '')
            : '';

        return {
            img: img,
            name: nameEl ? normalizeSpace(nameEl.textContent) : '',
            code: codeEl ? normalizeSpace(codeEl.textContent) : '',
            spec: specEl ? normalizeSpace(specEl.textContent) : '',
            store: ''
        };
    }

    /* ============================================================
     *  选中行 / 店铺名
     * ============================================================ */
    /** 取当前选中的订单行（优先含有店铺列的） */
    function getSelectedRow() {
        let rows;
        try {
            rows = document.querySelectorAll('tr.' + CURRENT_ROW_CLASS);
        } catch (e) {
            return null;
        }
        if (!rows || !rows.length) return null;

        for (let i = 0; i < rows.length; i++) {
            if (rows[i].querySelector('td[colid="' + STORE_COL_ID + '"]')) return rows[i];
        }
        return rows[0];
    }

    /** 从某一行读取店铺名 */
    function readStoreName(row) {
        if (!row) return '';
        let td = null;
        try {
            td = row.querySelector('td[colid="' + STORE_COL_ID + '"]');
        } catch (e) { td = null; }
        if (!td) return '';
        const el = td.querySelector('.logistics-type-name') || td;
        return normalizeSpace(el.textContent);
    }

    /* ============================================================
     *  当前激活的商品单元格追踪
     * ============================================================ */
    let activeCell = null;
    let activeRowId = null;
    let lastSig = null;

    function setActive(cell) {
        activeCell = cell || null;
        try {
            const tr = activeCell ? activeCell.closest('tr') : null;
            activeRowId = tr ? (tr.getAttribute('rowid') || null) : null;
        } catch (e) {
            activeRowId = null;
        }
    }

    function resolveActiveCell() {
        // 1. 引用仍有效
        if (activeCell && activeCell.isConnected) return activeCell;

        // 2. 按 rowid 找回（表格虚拟滚动会重建 DOM）
        if (activeRowId) {
            let tr = null;
            try {
                tr = document.querySelector('tr[rowid="' + activeRowId.replace(/"/g, '\\"') + '"]');
            } catch (e) { tr = null; }
            if (tr) {
                const td = findGoodsTdIn(tr);
                if (td) {
                    activeCell = td;
                    return td;
                }
            }
        }

        // 3. 回退到第一行
        const cells = findGoodsCells();
        if (cells.length) {
            setActive(cells[0]);
            return cells[0];
        }

        activeCell = null;
        activeRowId = null;
        return null;
    }

    /* ============================================================
     *  悬浮窗 DOM / 样式
     * ============================================================ */
    let host = null;
    let shadow = null;
    let panel = null;
    let bodyEl = null;
    let toastEl = null;
    let toastTimer = null;
    let mounted = false;
    let minimized = !!state.minimized;
    let savedHeight = 0;

    const CSS_TEXT = `
* { box-sizing: border-box; }

.panel {
    position: relative;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    background: #ffffff;
    border: 1px solid #dfe3ea;
    border-radius: 10px;
    box-shadow: 0 12px 32px rgba(16, 24, 40, .18);
    font: 13px/1.5 -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", sans-serif;
    color: #1f2430;
    overflow: hidden;
}

.header {
    flex: 0 0 auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    height: 34px;
    padding: 0 6px 0 10px;
    background: linear-gradient(90deg, #2b6cff, #5b8dff);
    color: #ffffff;
    cursor: move;
    user-select: none;
    touch-action: none;
}
.title { font-size: 13px; font-weight: 600; letter-spacing: .3px; }
.actions { display: flex; gap: 4px; }

.hbtn {
    appearance: none;
    border: 0;
    background: rgba(255, 255, 255, .18);
    color: #ffffff;
    font: inherit;
    font-size: 12px;
    line-height: 1;
    padding: 5px 9px;
    border-radius: 5px;
    cursor: pointer;
    transition: background .15s, color .15s;
}
.hbtn:hover { background: rgba(255, 255, 255, .32); }

.body {
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overflow-x: hidden;
    padding: 10px;
}
.body::-webkit-scrollbar { width: 8px; }
.body::-webkit-scrollbar-thumb { background: #d3d9e3; border-radius: 4px; }
.body::-webkit-scrollbar-track { background: transparent; }

.card { display: flex; flex-direction: column; gap: 8px; }

.thumb {
    width: 100%;
    min-height: 60px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #f5f7fa;
    border: 1px solid #eef1f5;
    border-radius: 8px;
    overflow: hidden;
    cursor: pointer;
    transition: border-color .15s;
}
.thumb:hover { border-color: #b9cffd; }
.thumb img { display: block; max-width: 100%; max-height: 260px; object-fit: contain; }
.thumb .noimg { color: #b3bccb; font-size: 12px; padding: 28px 0; }

.field {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 7px 9px;
    background: #f5f7fa;
    border: 1px solid transparent;
    border-radius: 7px;
    cursor: pointer;
    transition: background .15s, border-color .15s;
}
.field:hover { background: #eaf1ff; border-color: #cfe0ff; }
.field:active { background: #dbe8ff; }
.field.flash { background: #d6f5d6 !important; border-color: #8fd48f !important; }

.field .label {
    flex: 0 0 auto;
    min-width: 30px;
    padding-top: 1px;
    color: #8b95a7;
    font-size: 12px;
}
.field .value {
    flex: 1 1 auto;
    min-width: 0;
    color: #1f2430;
    word-break: break-all;
    white-space: pre-wrap;
}

.empty {
    padding: 30px 12px;
    text-align: center;
    color: #a3adbf;
    font-size: 13px;
}

.resizer {
    position: absolute;
    right: 0;
    bottom: 0;
    width: 16px;
    height: 16px;
    cursor: nwse-resize;
    touch-action: none;
}
.resizer::after {
    content: '';
    position: absolute;
    right: 3px;
    bottom: 3px;
    width: 7px;
    height: 7px;
    border-right: 2px solid #b9c3d4;
    border-bottom: 2px solid #b9c3d4;
}

.panel.min .body,
.panel.min .resizer { display: none; }

.toast {
    position: fixed;
    left: 50%;
    bottom: 28px;
    transform: translateX(-50%) translateY(8px);
    padding: 7px 16px;
    background: rgba(24, 28, 36, .9);
    color: #ffffff;
    font: 12px/1.4 -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif;
    border-radius: 16px;
    opacity: 0;
    transition: opacity .2s, transform .2s;
    pointer-events: none;
    max-width: 80vw;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    z-index: 99;
}
.toast.show { opacity: 1; transform: translateX(-50%) translateY(0); }
`;

    /* ============================================================
     *  Toast
     * ============================================================ */
    function showToast(msg) {
        if (!shadow) return;
        if (!toastEl) {
            toastEl = document.createElement('div');
            toastEl.className = 'toast';
            shadow.appendChild(toastEl);
        }
        toastEl.textContent = msg;
        toastEl.classList.add('show');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () {
            toastEl.classList.remove('show');
        }, 1600);
    }

    /* ============================================================
     *  复制
     * ============================================================ */
    function copyText(text) {
        if (!text) {
            showToast('内容为空');
            return;
        }
        const done = function () {
            showToast('已复制：' + (text.length > 22 ? text.slice(0, 22) + '…' : text));
        };
        const fail = function () {
            showToast('复制失败，请手动选择');
        };

        try {
            if (navigator.clipboard && window.isSecureContext) {
                navigator.clipboard.writeText(text).then(done, function () { fallback(); });
                return;
            }
        } catch (e) { /* 走降级 */ }

        fallback();

        function fallback() {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;';
            document.body.appendChild(ta);
            try {
                ta.select();
                ta.setSelectionRange(0, ta.value.length);
                const ok = document.execCommand('copy');
                if (ok) done(); else fail();
            } catch (e) {
                fail();
            }
            ta.remove();
        }
    }

    function flashField(el) {
        if (!el) return;
        el.classList.add('flash');
        setTimeout(function () { el.classList.remove('flash'); }, 420);
    }

    /* ============================================================
     *  渲染
     * ============================================================ */
    function fieldHtml(key, label, value) {
        return ''
            + '<div class="field" data-key="' + key + '" title="点击复制">'
            +   '<span class="label">' + label + '</span>'
            +   '<span class="value">' + (escapeHtml(value) || '—') + '</span>'
            + '</div>';
    }

    function render(data, store) {
        if (!bodyEl) return;

        store = store || '';
        let html = '<div class="card">';

        if (data) {
            const imgHtml = data.img
                ? '<img src="' + escapeHtml(data.img) + '" alt="商品图片" referrerpolicy="no-referrer" decoding="async">'
                : '<div class="noimg">暂无图片</div>';

            html += '<div class="thumb" title="点击复制图片地址">' + imgHtml + '</div>';

            if (store) html += fieldHtml('store', '店铺', store);

            html += fieldHtml('name', '商品', data.name);
            html += fieldHtml('code', '编码', data.code);
            html += fieldHtml('spec', '规格', data.spec);
        } else {
            if (store) html += fieldHtml('store', '店铺', store);
            html += '<div class="empty">未找到商品信息</div>';
        }

        html += '</div>';
        bodyEl.innerHTML = html;

        // 文本行点击复制
        bodyEl.querySelectorAll('.field').forEach(function (el) {
            el.addEventListener('click', function () {
                const valueEl = el.querySelector('.value');
                const text = valueEl ? valueEl.textContent.trim() : '';
                if (!text || text === '—') {
                    showToast('内容为空');
                    return;
                }
                flashField(el);
                copyText(text);
            });
        });

        // 图片点击复制图片地址
        const thumb = bodyEl.querySelector('.thumb');
        if (thumb) {
            thumb.addEventListener('click', function () {
                if (!data || !data.img) {
                    showToast('暂无图片');
                    return;
                }
                flashField(thumb);
                copyText(data.img);
            });
        }
    }

    /* ============================================================
     *  刷新循环
     * ============================================================ */
    function refresh() {
        if (!bodyEl) return;

        const cell = resolveActiveCell();
        const data = cell ? readCellData(cell) : null;

        // 店铺名：优先选中行，其次商品所在行
        let store = '';
        const selRow = getSelectedRow();
        if (selRow) store = readStoreName(selRow);
        if (!store && cell) {
            const row = cell.closest('tr');
            if (row) store = readStoreName(row);
        }

        if (data) data.store = store;

        const sig = (data
            ? [data.img, data.name, data.code, data.spec].join('\u0001')
            : '') + '\u0002' + store;

        if (sig === lastSig) return;
        lastSig = sig;
        render(data, store);
    }

    /* ============================================================
     *  拖拽 / 缩放 / 折叠
     * ============================================================ */
    function setupDrag() {
        const header = panel.querySelector('.header');
        let dragging = false;
        let startX = 0, startY = 0, startLeft = 0, startTop = 0;

        header.addEventListener('pointerdown', function (e) {
            if (e.target.closest('button')) return;
            dragging = true;
            startX = e.clientX;
            startY = e.clientY;
            const r = host.getBoundingClientRect();
            startLeft = r.left;
            startTop = r.top;
            try { header.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
        });

        header.addEventListener('pointermove', function (e) {
            if (!dragging) return;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            let x = startLeft + (e.clientX - startX);
            let y = startTop + (e.clientY - startY);
            x = clamp(x, -40, vw - 80);
            y = clamp(y, 0, vh - 36);
            host.style.left = x + 'px';
            host.style.top = y + 'px';
        });

        const endDrag = function (e) {
            if (!dragging) return;
            dragging = false;
            try { header.releasePointerCapture(e.pointerId); } catch (err) {}
            persist();
        };
        header.addEventListener('pointerup', endDrag);
        header.addEventListener('pointercancel', endDrag);
    }

    function setupResize() {
        const handle = panel.querySelector('.resizer');
        let resizing = false;
        let startX = 0, startY = 0, startW = 0, startH = 0;

        handle.addEventListener('pointerdown', function (e) {
            resizing = true;
            startX = e.clientX;
            startY = e.clientY;
            const r = host.getBoundingClientRect();
            startW = r.width;
            startH = r.height;
            try { handle.setPointerCapture(e.pointerId); } catch (err) {}
            e.preventDefault();
            e.stopPropagation();
        });

        handle.addEventListener('pointermove', function (e) {
            if (!resizing) return;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const w = clamp(startW + (e.clientX - startX), 240, Math.max(240, vw - 10));
            const h = clamp(startH + (e.clientY - startY), 180, Math.max(180, vh - 10));
            host.style.width = w + 'px';
            host.style.height = h + 'px';
        });

        const endResize = function (e) {
            if (!resizing) return;
            resizing = false;
            try { handle.releasePointerCapture(e.pointerId); } catch (err) {}
            persist();
        };
        handle.addEventListener('pointerup', endResize);
        handle.addEventListener('pointercancel', endResize);
    }

    function setupHeaderButtons() {
        const minBtn = panel.querySelector('[data-act="min"]');

        minBtn.addEventListener('click', function () {
            if (minimized) {
                minimized = false;
                state.minimized = false;
                panel.classList.remove('min');
                host.style.height = (savedHeight || state.h || 440) + 'px';
                minBtn.textContent = '—';
            } else {
                savedHeight = host.getBoundingClientRect().height;
                minimized = true;
                state.minimized = true;
                panel.classList.add('min');
                host.style.height = '34px';
                minBtn.textContent = '▢';
            }
            saveState(state);
        });

        if (minimized) {
            panel.classList.add('min');
            host.style.height = '34px';
            minBtn.textContent = '▢';
        }
    }

    /* ============================================================
     *  挂载
     * ============================================================ */
    function mount() {
        if (mounted) return;
        mounted = true;

        host = document.createElement('div');
        host.id = HOST_ID;
        host.style.cssText = 'position:fixed;z-index:2147483647;display:block;left:0;top:0;width:340px;height:440px;';
        document.documentElement.appendChild(host);

        // 初始位置 / 尺寸
        const vw = window.innerWidth || 1200;
        const vh = window.innerHeight || 800;
        const w = clamp(state.w || 340, 240, Math.max(240, vw - 10));
        const h = clamp(state.h || 440, 180, Math.max(180, vh - 10));
        const x = clamp(state.x == null ? vw - w - 24 : state.x, 0, Math.max(0, vw - 80));
        const y = clamp(state.y == null ? 96 : state.y, 0, Math.max(0, vh - 40));

        host.style.width = w + 'px';
        host.style.height = (minimized ? 34 : h) + 'px';
        host.style.left = x + 'px';
        host.style.top = y + 'px';
        savedHeight = h;

        shadow = host.attachShadow({ mode: 'open' });

        const styleEl = document.createElement('style');
        styleEl.textContent = CSS_TEXT;
        shadow.appendChild(styleEl);

        panel = document.createElement('div');
        panel.className = 'panel';
        panel.innerHTML = ''
            + '<div class="header">'
            +   '<span class="title">🛒 商品信息</span>'
            +   '<div class="actions">'
            +     '<button class="hbtn" data-act="min" title="折叠 / 展开">—</button>'
            +   '</div>'
            + '</div>'
            + '<div class="body"><div class="empty">等待商品数据…</div></div>'
            + '<div class="resizer"></div>';
        shadow.appendChild(panel);

        bodyEl = panel.querySelector('.body');

        setupHeaderButtons();
        setupDrag();
        setupResize();

        // 窗口尺寸变化时，防止面板跑出视口
        window.addEventListener('resize', function () {
            if (!host) return;
            const r = host.getBoundingClientRect();
            const vw2 = window.innerWidth;
            const vh2 = window.innerHeight;
            if (r.left > vw2 - 80) host.style.left = Math.max(0, vw2 - r.width - 10) + 'px';
            if (r.top > vh2 - 40) host.style.top = Math.max(0, vh2 - r.height - 10) + 'px';
        });

        // 先渲染一次，再开始轮询
        refresh();
        setInterval(refresh, POLL_MS);

        // 页面滚动 / 虚拟列表重建时补一次
        document.addEventListener('scroll', function () {
            clearTimeout(mount._scrollTimer);
            mount._scrollTimer = setTimeout(refresh, 60);
        }, { passive: true, capture: true });
    }

    /* ============================================================
     *  初始化
     * ============================================================ */
    function init() {
        // 只有在“本窗口”包含商品单元格时才挂载，避免多个 iframe 各弹一个
        let retries = 0;

        const tryMount = function () {
            retries++;
            if (hasGoodsCells(document)) {
                clearInterval(timer);
                mount();
                return;
            }
            if (retries >= MOUNT_MAX_RETRY) clearInterval(timer);
        };

        const timer = setInterval(tryMount, MOUNT_RETRY_MS);
        tryMount(); // 立即试一次

        if (typeof GM_registerMenuCommand === 'function') {
            GM_registerMenuCommand('🛒 显示 / 聚焦商品信息面板', function () {
                if (!mounted) {
                    mount();
                    return;
                }
                host.style.display = 'block';
                if (minimized) {
                    minimized = false;
                    state.minimized = false;
                    panel.classList.remove('min');
                    host.style.height = (savedHeight || 440) + 'px';
                }
                lastSig = null;
                refresh();
            });
            GM_registerMenuCommand('🔄 强制刷新商品信息', function () {
                lastSig = null;
                refresh();
                showToast('已刷新');
            });
        }
    }

    if (document.readyState === 'complete' || document.readyState === 'interactive') {
        init();
    } else {
        window.addEventListener('DOMContentLoaded', init);
    }
})();
