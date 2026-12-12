// ==UserScript==
// @name         万里牛悬浮功能面板-波次打单-打印机批量选择器
// @namespace    https://example.com/tm-printer
// @version      1.0.0
// @description  dataset 优先；键盘逐格导航 + 每行独立重试避免漏行；4 档速度可选，默认极速；排除面板自身 select 防止候选污染
// @author       you
// @match        *://*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const TAG = '[打印机选择]';
    const log  = (...a) => console.log('%c' + TAG, 'color:#1a73e8;font-weight:bold', ...a);
    const warn = (...a) => console.warn(TAG, ...a);
    const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, ms)));

    const CFG = {
        gridSelector: '#d_gridPrintConfig',
        rowSelector: 'tr.row',
        printerCellIndex: 1,
        cellSelector: '.cell',
        dirtyClass: 'cell-flag-dirty',
        customKey: '__printer_picker_v512__',
        speedKey: '__printer_picker_speed_v512__'
    };

    /* ==================== 速度预设 ==================== */
    const SPEEDS = {
        ultra:  { name: '⚡ 极速', rowGap: 0,   step: 5,   retryGap: 30  },
        fast:   { name: '🚀 快速', rowGap: 25,  step: 15,  retryGap: 80  },
        normal: { name: '🐢 正常', rowGap: 80,  step: 40,  retryGap: 150 },
        slow:   { name: '🐌 安全', rowGap: 180, step: 90,  retryGap: 300 }
    };
    let speedMode = (() => {
        try { const s = localStorage.getItem(CFG.speedKey); if (s && SPEEDS[s]) return s; } catch (e) {}
        return 'ultra';
    })();
    function tick(mult = 1) { return sleep(SPEEDS[speedMode].step * mult); }
    function rowGap() { return sleep(SPEEDS[speedMode].rowGap); }
    function retryGap() { return sleep(SPEEDS[speedMode].retryGap); }

    const frameTag = (() => {
        const id = new URLSearchParams(location.search).get('_id');
        if (id) return '_id=' + id;
        return window.top === window ? 'top' : 'iframe';
    })();

    const getGrid = () => { try { return document.querySelector(CFG.gridSelector); } catch (e) { return null; } };
    const getRows = () => { const g = getGrid(); return g ? [...g.querySelectorAll(CFG.rowSelector)] : []; };
    function getRowCell(row) {
        if (!row || !row.isConnected) return null;
        const td = (row.cells && row.cells[CFG.printerCellIndex]) || row.children[CFG.printerCellIndex];
        if (!td) return null;
        const c = td.querySelector(CFG.cellSelector);
        return c ? { td, cell: c } : null;
    }
    const readName = (cell) => ((cell.getAttribute('title') || cell.textContent || '') + '').trim();

    /* ==================== 事件派发 ==================== */
    function fireOne(el, type, buttons = 0, detail = 1) {
        if (!el || !el.isConnected) return;
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        try {
            el.dispatchEvent(new win.MouseEvent(type, {
                bubbles: true, cancelable: true, view: win,
                button: 0, buttons, clientX: x, clientY: y, detail
            }));
        } catch (e) {}
    }
    function firePointerOne(el, type, buttons = 0) {
        if (!el || !el.isConnected) return;
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        const r = el.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        try {
            el.dispatchEvent(new win.PointerEvent(type, {
                bubbles: true, cancelable: true, view: win,
                button: 0, buttons, clientX: x, clientY: y, detail: 1,
                pointerType: 'mouse', pointerId: 1, isPrimary: true
            }));
        } catch (e) {}
    }
    function pressKey(el, key, code, keyCode) {
        if (!el) return;
        const win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
        try {
            el.dispatchEvent(new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true, key, code, keyCode, which: keyCode }));
            el.dispatchEvent(new win.KeyboardEvent('keyup',   { bubbles: true, cancelable: true, key, code, keyCode, which: keyCode }));
        } catch (e) {}
    }
    const pressEnter = el => pressKey(el, 'Enter', 'Enter', 13);
    const pressEsc   = el => pressKey(el, 'Escape', 'Escape', 27);
    const pressDown  = el => pressKey(el, 'ArrowDown', 'ArrowDown', 40);
    const pressUp    = el => pressKey(el, 'ArrowUp', 'ArrowUp', 38);

    async function waitFor(fn, timeout = 800, interval = 20) {
        const start = Date.now();
        while (Date.now() - start < timeout) {
            try { const r = fn(); if (r) return r; } catch (e) {}
            await sleep(interval);
        }
        return null;
    }
    async function waitForEditor(td, timeout = 600) {
        return await waitFor(() => {
            for (const inp of td.querySelectorAll('input')) {
                if (!inp.isConnected) continue;
                const t = (inp.getAttribute('type') || 'text').toLowerCase();
                if (t === 'hidden') continue;
                if (inp.getClientRects().length === 0) continue;
                return inp;
            }
            const ce = td.querySelector('[contenteditable="true"]');
            return ce && ce.isConnected ? ce : null;
        }, timeout, 20);
    }

    /* ==================== dorado API ==================== */
    function getGridWidget() {
        try {
            if (window.view && typeof window.view.get === 'function') {
                const w = window.view.get(CFG.gridSelector);
                if (w) return w;
            }
        } catch (e) {}
        const grid = getGrid();
        if (!grid) return null;
        return grid._widget || grid.__widget__ || grid.widget || null;
    }
    function getDataset() {
        const gw = getGridWidget();
        if (!gw) return null;
        try { if (gw.dataset) return gw.dataset; } catch (e) {}
        try { if (typeof gw.get === 'function') { const ds = gw.get('dataset'); if (ds) return ds; } } catch (e) {}
        return null;
    }
    function getListBoxWidget() {
        const box = document.querySelector('.d-list-box');
        if (!box) return null;
        const id = box.id;
        if (id && window.view && typeof window.view.get === 'function') {
            try { const w = window.view.get('#' + id); if (w) return w; } catch (e) {}
        }
        return box._widget || box.__widget__ || box.widget || null;
    }

    function findPrinterField(entity, currentValue) {
        if (!entity || !currentValue) return [];
        const candidates = [];
        const seen = new Set();
        if (entity.data && typeof entity.data === 'object') {
            for (const k of Object.keys(entity.data)) {
                try { if (entity.data[k] === currentValue) { candidates.push({ key: k, from: 'data' }); seen.add(k); } } catch (e) {}
            }
        }
        let p = entity, d = 0;
        while (p && d < 5) {
            try {
                for (const k of Object.getOwnPropertyNames(p)) {
                    if (k.startsWith('_') || seen.has(k)) continue;
                    seen.add(k);
                    try {
                        const v = entity[k];
                        if (typeof v === 'string' && v === currentValue) candidates.push({ key: k, from: 'entity' });
                    } catch (e) {}
                }
            } catch (e) {}
            try { p = Object.getPrototypeOf(p); } catch (e) { break; }
            d++;
        }
        return candidates;
    }
    function syncCellDom(rowIdx, name) {
        const grid = getGrid(); if (!grid) return;
        const rows = grid.querySelectorAll(CFG.rowSelector);
        if (rowIdx >= rows.length) return;
        const info = getRowCell(rows[rowIdx]); if (!info) return;
        if (readName(info.cell) !== name) {
            info.cell.setAttribute('title', name);
            if (info.cell.children.length === 0) info.cell.textContent = name;
            if (CFG.dirtyClass) info.td.classList.add(CFG.dirtyClass);
        }
    }

    /* ==================== 下拉可见性 ==================== */
    function findVisibleBox() {
        const boxes = document.querySelectorAll('.d-list-box');
        for (const b of boxes) {
            if (!b.isConnected) continue;
            if (b.getClientRects().length === 0) continue;
            const win = b.ownerDocument && b.ownerDocument.defaultView;
            if (!win) continue;
            let p = b, d = 0, visible = true;
            while (p && p !== b.ownerDocument.body && d < 6) {
                const cs = win.getComputedStyle(p);
                if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') { visible = false; break; }
                p = p.parentElement; d++;
            }
            if (visible) return b;
        }
        return null;
    }
    const isListBoxOpen = () => !!findVisibleBox();

    function collectOptions(box) {
        if (!box) return [];
        const out = [];
        box.querySelectorAll('table.data-table tr').forEach(tr => {
            if (!tr.isConnected || tr.getClientRects().length === 0) return;
            const td = tr.querySelector('td');
            if (!td) return;
            const txt = (td.textContent || '').trim();
            if (!txt || txt.length > 80) return;
            if (/^(--|请选择|请输)/.test(txt)) return;
            out.push({ tr, td, txt });
        });
        return out;
    }

    /* ==================== 路径 1：dataset 直改 ==================== */
    async function tryDatasetPath(rowIdx, targetName, logFn) {
        const ds = getDataset();
        if (!ds || !ds.entityList) return { ok: false, reason: 'no-dataset' };
        let e;
        try { e = ds.entityList.get(rowIdx); } catch (err) { return { ok: false, reason: 'get-entity-failed' }; }
        if (!e) return { ok: false, reason: 'no-entity' };

        const grid = getGrid();
        const rows = grid.querySelectorAll(CFG.rowSelector);
        if (rowIdx >= rows.length) return { ok: false, reason: 'row-out' };
        const info = getRowCell(rows[rowIdx]);
        if (!info) return { ok: false, reason: 'no-cell' };
        const oldName = readName(info.cell);
        if (oldName === targetName) return { ok: true, skipped: true };

        const candidates = findPrinterField(e, oldName);
        if (!candidates.length) return { ok: false, reason: 'no-field:' + oldName };

        const field = candidates[0].key;
        const fromData = candidates[0].from === 'data';
        try {
            if (fromData) e.data[field] = targetName;
            else if (typeof e.set === 'function') e.set(field, targetName);
            else if (e.data && field in e.data) e.data[field] = targetName;
            else e[field] = targetName;
        } catch (err) { return { ok: false, reason: 'set-failed' }; }

        let after = null;
        try {
            if (fromData) after = e.data[field];
            else if (typeof e.get === 'function') after = e.get(field);
            else if (e.data && field in e.data) after = e.data[field];
            else after = e[field];
        } catch (err) {}
        if (after !== targetName) return { ok: false, reason: 'verify-failed' };

        try {
            const gw = getGridWidget();
            if (gw && typeof gw.repaint === 'function') gw.repaint();
        } catch (err) {}
        syncCellDom(rowIdx, targetName);
        return { ok: true, oldName, newName: targetName, via: 'dataset', field };
    }

    /* ==================== 键盘逐格导航 ==================== */
    async function keyboardNavigateTo(hitIdx, logFn) {
        const editorInput = document.activeElement && document.activeElement.tagName === 'INPUT'
            ? document.activeElement
            : (document.querySelector('.d-list-box input') || document.body);

        let safety = 20;
        while (safety-- > 0) {
            const box = findVisibleBox();
            if (!box) return { ok: false, reason: 'box-closed' };
            const opts = collectOptions(box);
            if (!opts.length) return { ok: false, reason: 'no-opts' };
            const curTr = box.querySelector('tr.current-row');
            const curIdx = curTr ? opts.findIndex(o => o.tr === curTr) : -1;

            if (curIdx === hitIdx) return { ok: true, opts };

            if (curIdx < 0) {
                pressDown(editorInput);
                await tick(1);
                continue;
            }

            const delta = hitIdx - curIdx;
            pressKey(editorInput, ...(delta > 0
                ? ['ArrowDown', 'ArrowDown', 40]
                : ['ArrowUp', 'ArrowUp', 38]));
            await tick(1);
        }
        return { ok: false, reason: 'nav-timeout' };
    }

    /* ==================== 路径 2：下拉选择 ==================== */
    async function pickFromListBox(targetName, logFn) {
        const norm = s => String(s || '').replace(/[\s\u3000]+/g, '').trim();
        const tn = norm(targetName);
        if (!tn) return null;

        const box = await waitFor(findVisibleBox, 1000, 20);
        if (!box) { logFn('❌ 下拉不可见'); return null; }

        const opts = await waitFor(() => {
            const list = collectOptions(findVisibleBox());
            return list.length ? list : null;
        }, 1200, 25);
        if (!opts) { logFn('❌ 无选项'); return null; }
        logFn('选项:', opts.map(o => o.txt));

        let hit = opts.find(o => o.txt === targetName.trim()) || opts.find(o => norm(o.txt) === tn);
        if (!hit) {
            hit = opts.find(o => {
                const on = norm(o.txt);
                if (!on) return false;
                if (on.startsWith(tn) && on.length - tn.length <= 8) return true;
                if (on.includes(tn) && on.length - tn.length <= 6) return true;
                return false;
            });
        }
        if (!hit) { logFn('❌ 未匹配 "' + targetName + '"'); return null; }
        const hitIdx = opts.indexOf(hit);
        logFn('✓ 目标:', JSON.stringify(hit.txt), 'idx=' + hitIdx);

        const nav = await keyboardNavigateTo(hitIdx, logFn);
        if (nav.ok) {
            const ae = document.activeElement;
            pressEnter(ae && ae.tagName === 'INPUT' ? ae : (findVisibleBox()?.querySelector('input') || document.body));
            await tick(4);
            if (!isListBoxOpen()) { logFn('✓ 键盘选中'); return hit; }
        } else {
            logFn('键盘导航失败: ' + nav.reason);
        }

        const box2 = findVisibleBox();
        if (box2) {
            const hit2 = collectOptions(box2).find(o => norm(o.txt) === tn);
            if (hit2) {
                const r = hit2.td.getBoundingClientRect();
                const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
                const doc = box2.ownerDocument;
                const win = doc.defaultView;
                const elAt = doc.elementFromPoint(cx, cy);
                if (elAt) {
                    const mk = (type, buttons, detail) => new win.MouseEvent(type, {
                        bubbles: true, cancelable: true, view: win,
                        button: 0, buttons, clientX: cx, clientY: cy, detail
                    });
                    elAt.dispatchEvent(mk('mousemove', 0, 0));
                    elAt.dispatchEvent(mk('mousedown', 1, 1));
                    await tick(2);
                    if (!isListBoxOpen()) { logFn('✓ mousedown 命中'); return hit2; }
                    elAt.dispatchEvent(mk('mouseup', 0, 1));
                    elAt.dispatchEvent(mk('click', 0, 1));
                    await tick(3);
                    if (!isListBoxOpen()) { logFn('✓ click 命中'); return hit2; }
                }
            }
        }

        const lw = getListBoxWidget();
        if (lw && typeof lw.set === 'function') {
            for (const [p, v] of [['currentIndex', hitIdx], ['selection', [hitIdx]], ['value', hit.txt]]) {
                try {
                    lw.set(p, v);
                    await tick(3);
                    if (!isListBoxOpen()) { logFn('✓ widget.set("' + p + '")'); return hit; }
                } catch (e) {}
            }
        }

        const box3 = findVisibleBox();
        if (box3) {
            const ae = document.activeElement;
            pressEnter(ae && ae.tagName === 'INPUT' ? ae : (box3.querySelector('input') || box3));
            await tick(4);
            if (!isListBoxOpen()) { logFn('✓ 兜底 Enter'); return hit; }
        }

        logFn('❌ 选择失败');
        return null;
    }

    function findTrigger(td) {
        return td.querySelector('.d-trigger-icon-drop, .d-icon-button.d-trigger, .d-combobox-trigger, [class*="trigger"], .d-icon');
    }

    /* ==================== 单行编辑 ==================== */
    async function editOneCell(grid, rowIdx, targetName, logFn) {
        let r = await tryDatasetPath(rowIdx, targetName, logFn);
        if (r.ok) return r;

        const rows = grid.querySelectorAll(CFG.rowSelector);
        if (rowIdx >= rows.length) return { ok: false, reason: 'row-out' };
        const info = getRowCell(rows[rowIdx]);
        if (!info) return { ok: false, reason: 'no-cell' };
        const { td, cell } = info;
        const oldName = readName(cell);
        if (oldName === targetName) return { ok: true, skipped: true };

        try { cell.scrollIntoView({ block: 'nearest' }); } catch (e) {}
        await tick(0.5);

        const verify = () => {
            const nr = grid.querySelectorAll(CFG.rowSelector);
            const ni = nr[rowIdx] ? getRowCell(nr[rowIdx]) : null;
            return ni ? readName(ni.cell) : '';
        };
        const finish = (via) => {
            const nm = verify();
            return { ok: nm === targetName, oldName, newName: nm, via };
        };

        if (isListBoxOpen()) {
            const p = await pickFromListBox(targetName, logFn);
            if (p) {
                await tick(2); document.body.click(); await tick(2);
                return finish('click');
            }
            document.body.click(); await tick(1);
        }

        fireOne(cell, 'click', 0, 1);
        await tick(2);
        if (isListBoxOpen()) {
            const p = await pickFromListBox(targetName, logFn);
            if (p) {
                await tick(2); document.body.click(); await tick(2);
                return finish('click');
            }
            document.body.click(); await tick(1);
        }

        const win = (cell.ownerDocument || document).defaultView || window;
        const rr = cell.getBoundingClientRect();
        const cx = rr.left + rr.width / 2, cy = rr.top + rr.height / 2;
        const mk = (type, buttons, detail) => new win.MouseEvent(type, {
            bubbles: true, cancelable: true, view: win,
            button: 0, buttons, clientX: cx, clientY: cy, detail
        });
        cell.dispatchEvent(mk('mousedown', 1, 1));
        cell.dispatchEvent(mk('mouseup', 0, 1));
        cell.dispatchEvent(mk('click', 0, 1));
        cell.dispatchEvent(mk('mousedown', 1, 2));
        cell.dispatchEvent(mk('mouseup', 0, 2));
        cell.dispatchEvent(mk('click', 0, 2));
        cell.dispatchEvent(mk('dblclick', 0, 2));
        await tick(3);

        if (isListBoxOpen()) {
            const p = await pickFromListBox(targetName, logFn);
            if (p) {
                await tick(2); document.body.click(); await tick(2);
                return finish('click');
            }
            document.body.click(); await tick(1);
        }

        const editor = await waitForEditor(td, 500);
        if (!editor) {
            document.body.click();
            return { ok: false, reason: 'no-editor' };
        }

        const w = editor._widget || editor.__widget__ || editor.widget;
        if (w && typeof w.set === 'function') {
            for (const p of ['value', 'text']) {
                try {
                    w.set(p, targetName);
                    const v = typeof w.get === 'function' ? w.get(p) : null;
                    if (v === targetName) {
                        pressEnter(editor);
                        await tick(2);
                        document.body.click();
                        await tick(2);
                        const res = finish('widget');
                        if (res.ok) return res;
                        break;
                    }
                } catch (e) {}
            }
        }

        const trigger = findTrigger(td);
        if (trigger) {
            if (!isListBoxOpen()) {
                firePointerOne(trigger, 'pointerdown', 1);
                fireOne(trigger, 'mousedown', 1);
                firePointerOne(trigger, 'pointerup');
                fireOne(trigger, 'mouseup');
                fireOne(trigger, 'click', 0, 1);
                await tick(3);
            }
            if (isListBoxOpen()) {
                const p = await pickFromListBox(targetName, logFn);
                if (p) {
                    await tick(2); document.body.click(); await tick(2);
                    return finish('click');
                }
                document.body.click(); await tick(1);
            }
        }

        if (editor.tagName === 'INPUT') {
            editor.focus();
            const setter = Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype, 'value').set;
            try { setter.call(editor, targetName); } catch (e) { editor.value = targetName; }
            editor.dispatchEvent(new win.InputEvent('input', { bubbles: true, data: targetName }));
            editor.dispatchEvent(new win.Event('change', { bubbles: true }));
            pressEnter(editor);
            await tick(2);
            document.body.click();
            await tick(2);
            const res = finish('click');
            if (res.ok) return res;
        }

        pressEsc(editor);
        document.body.click();
        return { ok: false, reason: 'all-failed' };
    }

    /* ==================== 行级重试 ==================== */
    async function processRow(idx, targetName, logFn) {
        const MAX_RETRY = 2;
        for (let attempt = 0; attempt <= MAX_RETRY; attempt++) {
            if (stopRequested) return { stopped: true };

            if (isListBoxOpen()) {
                const ae = document.activeElement;
                pressEsc(ae && ae.tagName === 'INPUT' ? ae : document.body);
                await tick(2);
                if (isListBoxOpen()) { document.body.click(); await tick(1); }
            }

            const grid = getGrid();
            if (!grid) return { ok: false, reason: 'no-grid' };
            const rows = grid.querySelectorAll(CFG.rowSelector);
            if (idx >= rows.length) return { ok: false, reason: 'row-out' };

            const row = rows[idx];
            if (!row.isConnected) {
                await tick(2);
                continue;
            }
            const info = getRowCell(row);
            if (!info) return { ok: false, reason: 'no-cell' };

            try { info.cell.scrollIntoView({ block: 'nearest' }); } catch (e) {}
            await tick(0.5);

            const curName = readName(info.cell);
            if (curName === targetName) {
                return { ok: true, skipped: attempt === 0 };
            }

            const r = await editOneCell(grid, idx, targetName, logFn);
            if (r.ok) return r;

            logFn(`第 ${idx + 1} 行失败 (${r.reason})` + (attempt < MAX_RETRY ? `，重试 ${attempt + 1}` : '，放弃'));
            await retryGap();
        }
        return { ok: false, reason: 'retry-failed' };
    }

    let isEditing = false;
    let stopRequested = false;

    async function applyAllRealEdit(targetName, onProgress) {
        const grid = getGrid();
        if (!grid) return { error: 'no-grid' };
        const total = grid.querySelectorAll(CFG.rowSelector).length;
        let ok = 0, skipped = 0, fail = 0, stopped = false;
        const failReasons = {};
        const viaStats = { dataset: 0, widget: 0, click: 0 };

        log(`开始 ${total} 行 → "${targetName}" | 速度=${SPEEDS[speedMode].name} | dataset=${!!getDataset()}`);

        for (let i = 0; i < total; i++) {
            if (stopRequested) { stopped = true; break; }
            const r = await processRow(i, targetName, (...a) => log('[' + (i + 1) + ']', ...a));
            if (r.stopped) { stopped = true; break; }
            if (r.ok) { if (r.skipped) skipped++; else { ok++; if (r.via) viaStats[r.via]++; } }
            else { fail++; failReasons[r.reason] = (failReasons[r.reason] || 0) + 1; }
            if (onProgress) onProgress(i + 1, total, ok, skipped, fail);
            await rowGap();
        }
        log(`批量${stopped ? '停止' : '完成'}: ✓${ok} ↺${skipped} ✗${fail}`, viaStats, failReasons);
        return { ok, skipped, fail, total, stopped, failReasons, viaStats };
    }

    /* ==================== 候选打印机（★ 修复：排除面板 select） ==================== */
    function collectCandidates() {
        const set = new Set();
        try {
            document.querySelectorAll('select option').forEach(o => {
                // ★ 排除脚本自己面板里的 select（速度选择、打印机选择本身）
                if (o.closest && o.closest('#__pp_panel__, #__pp_ball__, .pp-select, .pp-speed')) return;
                const v = (o.textContent || '').trim();
                if (v && v.length < 80 && v.indexOf('请选择') < 0 && v !== '--') set.add(v);
            });
            // dorado list-box 里的选项（打开时）
            document.querySelectorAll('.d-list-box table.data-table tr td').forEach(td => {
                if (td.closest && td.closest('#__pp_panel__, #__pp_ball__')) return;
                const v = (td.textContent || '').trim();
                if (v && v.length < 80 && v.indexOf('请选择') < 0 && v !== '--') set.add(v);
            });
        } catch (e) {}
        getRows().forEach(r => { const p = getRowCell(r); if (p) { const n = readName(p.cell); if (n) set.add(n); } });
        loadCustom().forEach(n => set.add(n));
        return [...set].sort();
    }
    function loadCustom() {
        try { return JSON.parse(localStorage.getItem(CFG.customKey) || '[]'); } catch (e) { return []; }
    }
    function saveCustom(n) {
        if (!n) return;
        const l = loadCustom();
        if (l.indexOf(n) < 0) { l.push(n); try { localStorage.setItem(CFG.customKey, JSON.stringify(l)); } catch (e) {} }
    }
    function clearCustom() {
        try { localStorage.removeItem(CFG.customKey); } catch (e) {}
        log('已清空本地自定义打印机候选');
    }

    /* ==================== 诊断 ==================== */
    async function debugEditFlow(rowIdx = 0) {
        console.group('%c' + TAG + ' editFlow row=' + rowIdx + ' speed=' + SPEEDS[speedMode].name, 'color:#1a73e8;font-weight:bold');
        const grid = getGrid();
        if (!grid) { console.warn('❌ 无 grid'); console.groupEnd(); return; }
        const rows = grid.querySelectorAll(CFG.rowSelector);
        console.log('行数:', rows.length);
        if (rowIdx >= rows.length) { console.warn('越界'); console.groupEnd(); return; }
        const info = getRowCell(rows[rowIdx]);
        if (!info) { console.warn('❌ 无单元格'); console.groupEnd(); return; }
        console.log('当前值:', readName(info.cell));

        const ds = getDataset();
        if (ds && ds.entityList) {
            const e = ds.entityList.get(rowIdx);
            const cur = readName(info.cell);
            if (e && cur) console.log('dataset 字段:', findPrinterField(e, cur));
        }

        fireOne(info.cell, 'click', 0, 1);
        await tick(3);
        console.log('单击后下拉:', isListBoxOpen());

        if (isListBoxOpen()) {
            const box = findVisibleBox();
            const out = [];
            collectOptions(box).forEach((o, i) => out.push({ i, class: o.tr.className, 文本: o.txt }));
            console.table(out);
            console.log('current-row:', box.querySelector('tr.current-row')?.textContent?.trim());
            const lw = getListBoxWidget();
            if (lw) console.log('list-box widget:', lw);
            pressEsc(document.activeElement || box);
            document.body.click();
        }
        console.groupEnd();
    }

    /* ==================== UI ==================== */
    function createFloatingUI() {
        if (document.getElementById('__pp_ball__')) return;
        if (!getGrid()) return;

        const ball = document.createElement('div');
        ball.id = '__pp_ball__';
        ball.textContent = '🖨';
        ball.title = '打印机助手';
        ball.style.cssText = `position:fixed;left:16px;bottom:16px;width:48px;height:48px;border-radius:50%;
            background:#1a73e8;color:#fff;display:flex;align-items:center;justify-content:center;
            font-size:22px;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.25);
            z-index:2147483647;user-select:none;transition:transform .15s;`;
        ball.addEventListener('mouseenter', () => { ball.style.transform = 'scale(1.1)'; });
        ball.addEventListener('mouseleave', () => { ball.style.transform = 'scale(1)'; });

        const panel = document.createElement('div');
        panel.id = '__pp_panel__';
        panel.style.cssText = `position:fixed;left:16px;bottom:76px;width:390px;background:#fff;
            border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.2);z-index:2147483647;display:none;
            font:12px/1.5 -apple-system,"Microsoft YaHei",sans-serif;color:#222;overflow:hidden;`;
        panel.innerHTML = `
            <div style="padding:8px 12px;background:#1a73e8;color:#fff;font-weight:600;
                        display:flex;justify-content:space-between;align-items:center;">
                <span>打印机助手 <span style="opacity:.75;font-weight:400;font-size:11px;">v1.0.0 · ${frameTag}</span></span>
                <span class="pp-close" style="cursor:pointer;font-size:18px;line-height:1;padding:0 4px;">×</span>
            </div>
            <div style="padding:12px;">
                <div style="margin-bottom:8px;padding:5px 8px;background:#f7f8fa;border-radius:4px;font-size:11px;color:#555;">
                    <div>dataset: <span class="pp-ds" style="font-weight:600;">探测中…</span></div>
                </div>
                <div style="margin-bottom:10px;display:flex;gap:6px;align-items:center;">
                    <select class="pp-select" style="flex:1;padding:5px 6px;border:1px solid #d0d7de;
                            border-radius:4px;font-size:12px;background:#fff;color:#222;"></select>
                    <button class="pp-ghost" title="手动添加打印机"
                            style="padding:5px 10px;border:1px solid #d0d7de;background:#f6f8fa;
                                   border-radius:4px;cursor:pointer;font-size:12px;">+</button>
                </div>
                <div style="margin-bottom:8px;display:flex;gap:6px;align-items:center;font-size:11px;color:#555;">
                    <span style="white-space:nowrap;">速度：</span>
                    <select class="pp-speed" style="flex:1;padding:4px 6px;border:1px solid #d0d7de;
                            border-radius:4px;font-size:12px;background:#fff;color:#222;">
                        <option value="ultra">⚡ 极速（可能漏行）</option>
                        <option value="fast">🚀 快速</option>
                        <option value="normal">🐢 正常</option>
                        <option value="slow">🐌 安全</option>
                    </select>
                </div>
                <div style="display:flex;gap:6px;">
                    <button class="pp-apply" style="flex:1;padding:7px;background:#1a73e8;color:#fff;
                            border:none;border-radius:4px;cursor:pointer;font-weight:600;font-size:12px;">
                        应用全部
                    </button>
                </div>
                <div class="pp-progress" style="margin-top:8px;color:#1a73e8;font-size:11px;min-height:16px;"></div>
                <div style="margin-top:8px;font-size:11px;color:#86909c;line-height:1.6;">
                    <div style="margin-top:6px;display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                        <span style="color:#1a73e8;">行数：<span class="pp-rowcount" style="font-weight:600;">0</span></span>
                        <button class="pp-refresh" style="padding:3px 8px;border:1px solid #1a73e8;
                                background:#fff;color:#1a73e8;border-radius:4px;cursor:pointer;font-size:11px;">🔄 刷新</button>
                        <button class="pp-debug" style="padding:3px 8px;border:1px solid #fa8c16;
                                background:#fff;color:#fa8c16;border-radius:4px;cursor:pointer;font-size:11px;">🐛 诊断</button>
                    </div>
                </div>
            </div>
        `;

        document.body.appendChild(ball);
        document.body.appendChild(panel);

        const sel = panel.querySelector('.pp-select');
        const btnApply = panel.querySelector('.pp-apply');
        const btnAdd = panel.querySelector('.pp-ghost');
        const btnRefresh = panel.querySelector('.pp-refresh');
        const btnDebug = panel.querySelector('.pp-debug');
        const speedSel = panel.querySelector('.pp-speed');
        const prog = panel.querySelector('.pp-progress');
        const closeBtn = panel.querySelector('.pp-close');
        const rowcount = panel.querySelector('.pp-rowcount');
        const dsInfo = panel.querySelector('.pp-ds');

        speedSel.value = speedMode;
        speedSel.addEventListener('change', () => {
            speedMode = speedSel.value;
            try { localStorage.setItem(CFG.speedKey, speedMode); } catch (e) {}
            log('速度切换为: ' + SPEEDS[speedMode].name);
        });

        function updateDsInfo() {
            const ds = getDataset();
            if (ds && ds.entityList) {
                const size = ds.entityList.size != null ? ds.entityList.size : (ds.entityList.entityCount || '?');
                dsInfo.textContent = '✓ 可用 (' + size + ' 行)';
                dsInfo.style.color = '#1a8f4a';
            } else {
                dsInfo.textContent = '✗ 不可用（走 UI 路径）';
                dsInfo.style.color = '#d93025';
            }
        }
        function refreshSelect(keep) {
            const val = keep != null ? keep : sel.value;
            const list = collectCandidates();
            sel.innerHTML = '<option value="">-- 选择打印机 --</option>';
            list.forEach(n => { const o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); });
            if (val && list.indexOf(val) >= 0) sel.value = val;
            return list.length;
        }
        function refreshRowCount() {
            const n = getRows().length;
            rowcount.textContent = n;
            return n;
        }

        ball.addEventListener('click', () => {
            if (panel.style.display === 'none') {
                refreshSelect(); refreshRowCount(); updateDsInfo();
                panel.style.display = 'block';
            } else panel.style.display = 'none';
        });
        closeBtn.addEventListener('click', () => { panel.style.display = 'none'; });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && panel.style.display !== 'none') panel.style.display = 'none';
        }, true);

        btnRefresh.addEventListener('click', () => {
            refreshSelect(); refreshRowCount(); updateDsInfo();
            const old = btnRefresh.textContent;
            btnRefresh.textContent = '✓ ' + rowcount.textContent;
            setTimeout(() => { btnRefresh.textContent = old; }, 1200);
        });
        btnDebug.addEventListener('click', async () => { panel.style.display = 'none'; await debugEditFlow(0); });

        btnApply.addEventListener('click', async () => {
            if (isEditing) { stopRequested = true; btnApply.textContent = '停止中…'; prog.textContent = '正在结束当前行…'; return; }
            let name = sel.value;
            if (!name) {
                const t = prompt('请选择或输入打印机名称：', '');
                if (!t || !t.trim()) return;
                name = t.trim(); saveCustom(name); refreshSelect(name);
            }
            isEditing = true; stopRequested = false;
            btnApply.textContent = '⏹ 停止';
            btnApply.style.background = '#d93025';
            prog.textContent = '准备中…';
            const t0 = Date.now();
            try {
                const result = await applyAllRealEdit(name, (i, total, ok, skipped, fail) => {
                    prog.textContent = `${i}/${total}  ✓${ok}${skipped ? ' ↺' + skipped : ''}${fail ? ' ✗' + fail : ''}`;
                });
                const elapsed = ((Date.now() - t0) / 1000).toFixed(1);
                if (result.error) prog.textContent = '错误: ' + result.error;
                else {
                    const via = result.viaStats || {};
                    prog.textContent = `${result.stopped ? '已停止' : '完成'}  ✓${result.ok}` +
                        (result.skipped ? ' ↺' + result.skipped : '') +
                        (result.fail ? ' ✗' + result.fail : '') +
                        ` [${via.dataset || 0}ds/${via.widget || 0}w/${via.click || 0}c] ${elapsed}s`;
                    if (Object.keys(result.failReasons || {}).length) console.warn(TAG, '失败:', result.failReasons);
                }
                setTimeout(() => { prog.textContent = ''; }, 8000);
            } catch (e) {
                prog.textContent = '异常: ' + (e.message || e);
                console.error(TAG, e);
            } finally {
                isEditing = false; stopRequested = false;
                btnApply.textContent = '应用全部';
                btnApply.style.background = '#1a73e8';
            }
        });

        btnAdd.addEventListener('click', () => {
            const t = prompt('输入打印机名称：', '');
            if (!t || !t.trim()) return;
            saveCustom(t.trim()); refreshSelect(t.trim());
        });
        sel.addEventListener('mousedown', () => { if (!isEditing) refreshSelect(); });
        sel.addEventListener('focus', () => { if (!isEditing) refreshSelect(); });

        setInterval(() => { if (panel.style.display !== 'none') { refreshRowCount(); updateDsInfo(); } }, 1000);
        log('悬浮球已创建（' + frameTag + '）速度=' + SPEEDS[speedMode].name);
    }

    function probe() {
        console.group('%c' + TAG + ' probe', 'color:#1a73e8;font-weight:bold');
        console.log('frame:', frameTag, '| 速度:', SPEEDS[speedMode].name);
        const ds = getDataset(); console.log('dataset:', ds);
        if (ds && ds.entityList) {
            let e0 = null; try { e0 = ds.entityList.get(0); } catch (e) {}
            const rows = getRows();
            const info = rows[0] ? getRowCell(rows[0]) : null;
            const cur = info ? readName(info.cell) : null;
            if (e0 && cur) console.log('打印机字段:', findPrinterField(e0, cur));
        }
        console.log('候选:', collectCandidates());
        console.groupEnd();
    }

    log(`v1.0.0 加载 | frame=${frameTag} | grid=${!!getGrid()} | dataset=${!!getDataset()} | 速度=${SPEEDS[speedMode].name}`);
    if (document.body) createFloatingUI();
    else document.addEventListener('DOMContentLoaded', createFloatingUI);
    setInterval(() => { if (!document.getElementById('__pp_ball__')) createFloatingUI(); }, 800);

    window.PrinterPicker = {
        candidates: collectCandidates,
        applyAll: async (name) => {
            if (isEditing) return { error: 'busy' };
            isEditing = true; stopRequested = false;
            try { return await applyAllRealEdit(name); }
            finally { isEditing = false; }
        },
        stop: () => { stopRequested = true; },
        editOne: async (idx, name) => {
            const grid = getGrid();
            if (!grid) return { error: 'no-grid' };
            return await editOneCell(grid, idx, name, (...a) => log('[editOne]', ...a));
        },
        setSpeed: (mode) => {
            if (SPEEDS[mode]) {
                speedMode = mode;
                try { localStorage.setItem(CFG.speedKey, mode); } catch (e) {}
                log('速度切为 ' + SPEEDS[mode].name);
            }
        },
        getSpeed: () => speedMode,
        clearCustom,
        debugEditFlow, probe,
        isListBoxOpen,
        getDataset, getGridWidget, getListBoxWidget,
        frameTag: () => frameTag,
        showPanel: () => { const p = document.getElementById('__pp_panel__'); if (p) p.style.display = 'block'; },
        hidePanel: () => { const p = document.getElementById('__pp_panel__'); if (p) p.style.display = 'none'; },
        hideBall: () => {
            const b = document.getElementById('__pp_ball__'); if (b) b.remove();
            const p = document.getElementById('__pp_panel__'); if (p) p.remove();
        }
    };
})();
