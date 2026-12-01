// ==UserScript==
// @name         万里牛表格行高亮 - 嵌入版（支持地址标记）
// @namespace    https://example.com/hupun-highlight
// @version      1.0.0
// @description  按钮在“确认审核”行末尾，支持标签匹配 + 收货地址关键字标记（新疆深红、西藏浅红等）
// @author       You
// @match        https://*.hupun.com/*
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_registerMenuCommand
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const STORAGE_KEY = 'hupun_highlight_rules_v83';
    const DEFAULT_RULES = [
        // 标签规则
        { label: '缺货',         color: '#FFCCCC', priority: 1, enabled: true, matchType: 'tag' },
        { label: '指定快递',     color: '#4A90D9', priority: 2, enabled: true, matchType: 'tag' },
        { label: '产品不发',     color: '#8B4513', priority: 3, enabled: false, matchType: 'tag' },
        { label: '仓库打回',     color: '#FFD700', priority: 4, enabled: true, matchType: 'tag' },
        { label: '不从系统发货', color: '#90EE90', priority: 5, enabled: false, matchType: 'tag' },
        // 地址规则
        { label: '新疆',         color: '#8B0000', priority: 101, enabled: true, matchType: 'address' },
        { label: '西藏',         color: '#FFB6C1', priority: 102, enabled: true, matchType: 'address' },
    ];

    /* ============ 样式 ============ */
    const STYLE_TEXT = `
        #hupun-hl-embed-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            padding: 4px 14px;
            margin-left: 8px;
            background: #2b6cff;
            color: #fff;
            border: none;
            border-radius: 4px;
            cursor: pointer;
            font-size: 13px;
            line-height: 1.5;
            white-space: nowrap;
            transition: background .15s, box-shadow .15s;
            user-select: none;
        }
        #hupun-hl-embed-btn:hover {
            background: #1a56db;
            box-shadow: 0 2px 6px rgba(43,108,255,0.3);
        }
        #hupun-hl-embed-btn:active {
            background: #1244b0;
        }
        #hupun-hl-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.37);
            z-index: 2147483646;
            display: none;
        }
        #hupun-hl-panel {
            position: fixed;
            top: 45%;
            left: 55%;
            transform: translate(-50%, -45%);
            width: 620px;
            max-height: 85vh;
            background: #fff;
            border-radius: 10px;
            box-shadow: 0 14px 42px rgba(0,0,0,0.28);
            z-index: 2147483647;
            display: none;
            flex-direction: column;
            overflow: hidden;
            font-family: -apple-system, "Microsoft YaHei", sans-serif;
        }
        #hupun-hl-panel.show, #hupun-hl-overlay.show {
            display: flex;
        }
        #hupun-hl-panel .header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 14px 20px;
            border-bottom: 1px solid #eee;
        }
        #hupun-hl-panel .header .title {
            font-size: 15px;
            font-weight: 630;
            color: #222;
        }
        #hupun-hl-panel .header .close {
            cursor: pointer;
            font-size: 24px;
            color: #aaa;
            line-height: 1;
            transition: color .15s;
        }
        #hupun-hl-panel .header .close:hover {
            color: #e33;
        }
        #hupun-hl-panel .desc {
            padding: 8px 20px;
            font-size: 12px;
            color: #777;
            background: #f9f9fb;
            border-bottom: 1px solid #eee;
            line-height: 1.5;
        }
        #hupun-hl-panel .rules-container {
            padding: 10px 20px;
            overflow-y: auto;
            flex: 1;
        }
        #hupun-hl-panel .rule-row {
            display: flex;
            align-items: center;
            gap: 6px;
            margin-bottom: 8px;
            padding: 7px 10px;
            background: #f5f6f8;
            border-radius: 6px;
            transition: background .15s;
            flex-wrap: wrap;
        }
        #hupun-hl-panel .rule-row:hover {
            background: #edf0f5;
        }
        #hupun-hl-panel .rule-row .chk {
            width: 17px;
            height: 17px;
            cursor: pointer;
            flex: 0 0 auto;
        }
        #hupun-hl-panel .rule-row .color-picker {
            width: 34px;
            height: 29px;
            border: 1px solid #ddd;
            border-radius: 4px;
            padding: 0;
            cursor: pointer;
            flex: 0 0 auto;
        }
        #hupun-hl-panel .rule-row .mode-select {
            font-size: 12px;
            padding: 3px 4px;
            border: 1px solid #ccc;
            border-radius: 4px;
            background: #fff;
            cursor: pointer;
            flex: 0 0 auto;
        }
        #hupun-hl-panel .rule-row .label-input {
            flex: 1;
            min-width: 60px;
            padding: 5px 8px;
            border: 1px solid #ddd;
            border-radius: 4px;
            font-size: 13px;
            outline: none;
            transition: border-color .15s;
        }
        #hupun-hl-panel .rule-row .label-input:focus {
            border-color: #2b6cff;
        }
        #hupun-hl-panel .rule-row .prio-label {
            font-size: 12px;
            color: #888;
            white-space: nowrap;
        }
        #hupun-hl-panel .rule-row .prio-input {
            width: 48px;
            padding: 4px 6px;
            border: 1px solid #ddd;
            border-radius: 4px;
            font-size: 12px;
            text-align: center;
            outline: none;
        }
        #hupun-hl-panel .rule-row .prio-input:focus {
            border-color: #2b6cff;
        }
        #hupun-hl-panel .rule-row .del-btn {
            padding: 3px 8px;
            background: #fff;
            color: #e33;
            border: 1px solid #e33;
            border-radius: 4px;
            cursor: pointer;
            font-size: 13px;
            line-height: 1.4;
            transition: background .15s, color .15s;
        }
        #hupun-hl-panel .rule-row .del-btn:hover {
            background: #e33;
            color: #fff;
        }
        #hupun-hl-panel .add-btn {
            display: block;
            width: calc(100% - 38px);
            margin: 6px 19px 12px;
            padding: 8px;
            background: transparent;
            color: #2b6cff;
            border: 1px dashed #2b6cff;
            border-radius: 5px;
            cursor: pointer;
            font-size: 13px;
            transition: background .15s;
        }
        #hupun-hl-panel .add-btn:hover {
            background: #eef4ff;
        }
        #hupun-hl-panel .footer {
            display: flex;
            gap: 8px;
            justify-content: flex-end;
            padding: 12px 20px;
            border-top: 1px solid #eee;
            background: #fafafa;
        }
        #hupun-hl-panel .footer button {
            padding: 6px 16px;
            border-radius: 5px;
            font-size: 13px;
            cursor: pointer;
            transition: background .15s, opacity .15s;
        }
        #hupun-hl-panel .footer .diag-btn {
            background: #fff;
            color: #2b6cff;
            border: 1px solid #2b6cff;
        }
        #hupun-hl-panel .footer .diag-btn:hover {
            background: #eef4ff;
        }
        #hupun-hl-panel .footer .reset-btn {
            background: #fff;
            color: #666;
            border: 1px solid #ddd;
        }
        #hupun-hl-panel .footer .reset-btn:hover {
            background: #f0f0f0;
        }
        #hupun-hl-panel .footer .save-btn {
            background: #2b6cff;
            color: #fff;
            border: none;
        }
        #hupun-hl-panel .footer .save-btn:hover {
            background: #1a56db;
        }
        #hupun-hl-panel .footer button:disabled {
            opacity: 0.47;
            cursor: not-allowed;
        }
    `;

    /* ============ 规则存取 ============ */
    function getRules() {
        try {
            if (typeof GM_getValue === 'function') {
                const s = GM_getValue(STORAGE_KEY, null);
                if (s) return normalizeRules(JSON.parse(s));
            }
            const l = localStorage.getItem(STORAGE_KEY);
            if (l) return normalizeRules(JSON.parse(l));
        } catch (e) {}
        return JSON.parse(JSON.stringify(DEFAULT_RULES));
    }
    function normalizeRules(rules) {
        return rules.map(r => ({
            ...r,
            enabled: r.enabled !== undefined ? r.enabled : true,
            matchType: r.matchType || 'tag'  // 兼容旧规则
        }));
    }
    function saveRules(rules) {
        try {
            const j = JSON.stringify(rules);
            if (typeof GM_setValue === 'function') GM_setValue(STORAGE_KEY, j);
            localStorage.setItem(STORAGE_KEY, j);
        } catch (e) {}
    }
    function resetRules() {
        saveRules(DEFAULT_RULES);
        forceScan();
        showToast('已恢复默认设置');
    }

    /* ============ 核心扫描 ============ */
    let addressColIndexCache = null; // 缓存收货地址列索引

    function findAddressColumn(doc) {
        // 查找表头 th 文本包含“收货地址”或“地址”的列索引
        const tables = doc.querySelectorAll('table');
        for (let table of tables) {
            const headerRow = table.querySelector('thead tr');
            if (!headerRow) continue;
            const ths = headerRow.querySelectorAll('th');
            for (let i = 0; i < ths.length; i++) {
                const text = ths[i].textContent.trim();
                if (text.includes('收货地址') || text.includes('地址')) {
                    return i;
                }
            }
        }
        return -1;
    }

    function forceScan() {
        const allRules = getRules();
        const activeRules = allRules.filter(r => r.enabled).sort((a, b) => a.priority - b.priority);
        if (!activeRules.length) {
            document.querySelectorAll('tr[data-hl]').forEach(tr => {
                tr.removeAttribute('data-hl');
                tr.removeAttribute('data-hl-color');
                tr.style.removeProperty('background-color');
                tr.querySelectorAll('td').forEach(td => td.style.removeProperty('background-color'));
            });
            return;
        }

        const docs = collectDocuments(document);
        let total = 0, matched = 0;

        docs.forEach(doc => {
            injectStyleIntoDoc(doc);
            let trs;
            try { trs = doc.querySelectorAll('tr'); } catch (e) { return; }

            // 查找地址列索引（每个文档独立查找）
            const addrIdx = findAddressColumn(doc);

            trs.forEach(tr => {
                if (tr.closest('thead')) return;
                if (tr.querySelector('th') && !tr.querySelector('td')) return;
                const tds = tr.querySelectorAll('td');
                if (!tds.length) return;
                total++;

                // 构建所有单元格文本（用于标签匹配）
                let fullText = '';
                tds.forEach(td => { fullText += (td.textContent || '') + '\u0001'; });

                // 获取地址列文本（如果存在）
                let addrText = '';
                if (addrIdx >= 0 && tds[addrIdx]) {
                    addrText = tds[addrIdx].textContent || '';
                }

                let color = null;
                for (const r of activeRules) {
                    if (r.matchType === 'address') {
                        if (addrText.includes(r.label)) {
                            color = r.color;
                            break;
                        }
                    } else {
                        if (fullText.includes(r.label)) {
                            color = r.color;
                            break;
                        }
                    }
                }

                if (color) {
                    matched++;
                    if (tr.getAttribute('data-hl-color') !== color) {
                        tr.setAttribute('data-hl', '1');
                        tr.setAttribute('data-hl-color', color);
                        tr.style.setProperty('background-color', color, 'important');
                        tds.forEach(td => td.style.setProperty('background-color', color, 'important'));
                    }
                } else {
                    if (tr.hasAttribute('data-hl')) {
                        tr.removeAttribute('data-hl');
                        tr.removeAttribute('data-hl-color');
                        tr.style.removeProperty('background-color');
                        tds.forEach(td => td.style.removeProperty('background-color'));
                    }
                }
            });
        });

        window.__hlStats = { total, matched, at: new Date().toLocaleTimeString(), url: location.href };
    }

    function collectDocuments(rootDoc) {
        const docs = [rootDoc];
        const seen = new Set([rootDoc]);
        function walk(doc) {
            let frames;
            try { frames = doc.querySelectorAll('iframe, frame'); } catch (e) { return; }
            frames.forEach(f => {
                let cd = null;
                try { cd = f.contentDocument; } catch (e) {}
                if (cd && !seen.has(cd)) {
                    seen.add(cd);
                    docs.push(cd);
                    walk(cd);
                }
            });
        }
        walk(rootDoc);
        return docs;
    }

    function injectStyleIntoDoc(doc) {
        try {
            const id = 'hupun-hl-global-style';
            if (doc.getElementById(id)) return;
            const style = doc.createElement('style');
            style.id = id;
            style.textContent = `
                tr[data-hl]:hover,
                tr[data-hl]:hover > td {
                    background-image: linear-gradient(rgba(255,255,255,0.46), rgba(255,255,255,0.46)) !important;
                }
            `;
            (doc.head || doc.documentElement).appendChild(style);
        } catch (e) {}
    }

    /* ============ 定时轮询 ============ */
    let timer = null;
    function startPolling() {
        if (timer) clearInterval(timer);
        forceScan();
        timer = setInterval(forceScan, 440);
        document.addEventListener('scroll', forceScan, { passive: true, capture: true });
        window.addEventListener('resize', forceScan);
    }
    function stopPolling() {
        if (timer) { clearInterval(timer); timer = null; }
    }

    /* ============ Toast 提示 ============ */
    function showToast(msg, duration) {
        duration = duration || 2600;
        const old = document.getElementById('hupun-hl-toast');
        if (old) old.remove();

        const toast = document.createElement('div');
        toast.id = 'hupun-hl-toast';
        toast.textContent = msg;
        toast.style.cssText = `
            position: fixed;
            bottom: 145px;
            right: 185px;
            z-index: 2147483647;
            background: #323233;
            color: #fff;
            padding: 8px 16px;
            border-radius: 6px;
            font-size: 13px;
            box-shadow: 0 4px 12px rgba(0,0,0,0.23);
            max-width: 335px;
            word-break: break-word;
            opacity: 0;
            transition: opacity .27s;
            pointer-events: none;
        `;
        document.body.appendChild(toast);
        requestAnimationFrame(() => { toast.style.opacity = '1'; });
        setTimeout(() => {
            toast.style.opacity = '0';
            setTimeout(() => toast.remove(), 370);
        }, duration);
    }

    /* ============ 插入按钮到“确认审核”按钮所在行的末尾 ============ */
    function insertEmbeddedButton() {
        if (document.getElementById('hupun-hl-embed-btn')) return;

        const btn = document.createElement('button');
        btn.id = 'hupun-hl-embed-btn';
        btn.textContent = '⚙ 高亮配置';
        btn.addEventListener('click', () => togglePanel(true));

        // 优先查找包含“确认审核”文本的按钮
        let confirmBtn = null;
        const allElements = document.querySelectorAll('button, a, span, div, label');
        for (let el of allElements) {
            if (el.textContent.trim() === '确认审核') {
                confirmBtn = el;
                break;
            }
        }

        if (confirmBtn) {
            let container = confirmBtn.parentElement;
            while (container && container.children.length <= 1) {
                container = container.parentElement;
            }
            if (!container) container = confirmBtn.parentElement;
            const cs = getComputedStyle(container);
            if (cs.display !== 'flex' && cs.display !== 'inline-flex') {
                container.style.display = 'flex';
                container.style.alignItems = 'center';
            }
            container.appendChild(btn);
            return;
        }

        // 回退到表格上方
        fallbackToTable(btn);
    }

    function fallbackToTable(btn) {
        let table = document.querySelector('table');
        if (!table) {
            const wrappers = document.querySelectorAll('.ant-table-wrapper, .table-wrapper, [class*="table-container"]');
            if (wrappers.length > 0) table = wrappers[0].querySelector('table');
        }
        if (table) {
            const parent = table.parentElement;
            let toolbar = table.previousElementSibling;
            if (!toolbar || toolbar.offsetHeight === 0) {
                toolbar = document.createElement('div');
                toolbar.style.cssText = 'display: flex; align-items: center; justify-content: flex-end; padding: 6px 0;';
                parent.insertBefore(toolbar, table);
            } else {
                if (getComputedStyle(toolbar).display !== 'flex') {
                    toolbar.style.display = 'flex';
                    toolbar.style.alignItems = 'center';
                    toolbar.style.justifyContent = 'flex-end';
                }
            }
            toolbar.appendChild(btn);
        } else {
            fallbackGeneral(btn);
        }
    }

    function fallbackGeneral(btn) {
        let container = null;
        const searchInputs = document.querySelectorAll('input[placeholder*="搜索"], input[placeholder*="查询"], input[placeholder*="订单"], input[placeholder*="关键字"]');
        if (searchInputs.length > 0) {
            container = searchInputs[0].parentElement;
            if (container && container.tagName === 'INPUT') container = container.parentElement;
        }
        if (!container) {
            const candidates = document.querySelectorAll(
                '.filter-bar, .filter, .toolbar, .search-area, .header-toolbar, [class*="filter"], [class*="toolbar"]'
            );
            if (candidates.length > 0) container = candidates[0];
        }
        if (container) {
            container.appendChild(btn);
        } else {
            const wrapper = document.createElement('div');
            wrapper.style.cssText = 'padding: 8px 16px; text-align: right;';
            wrapper.appendChild(btn);
            const firstChild = document.body.firstChild;
            if (firstChild) document.body.insertBefore(wrapper, firstChild);
            else document.body.appendChild(wrapper);
        }
    }

    /* ============ 创建弹窗 UI ============ */
    function createModalUI() {
        const overlay = document.createElement('div');
        overlay.id = 'hupun-hl-overlay';
        document.body.appendChild(overlay);

        const panel = document.createElement('div');
        panel.id = 'hupun-hl-panel';
        document.body.appendChild(panel);

        panel.innerHTML = `
            <div class="header">
                <span class="title">🎨 行高亮配置（支持地址标记）</span>
                <span class="close" id="hl-panel-close">&times;</span>
            </div>
            <div class="desc">
                勾选 ☑ 启用规则。匹配模式：<b>标签匹配</b>（全文搜索）/ <b>地址匹配</b>（仅匹配收货地址列）。优先级数字越小越优先。每 440ms 自动刷新。
            </div>
            <div class="rules-container" id="hl-rules-container"></div>
            <button class="add-btn" id="hl-add-rule">+ 添加规则</button>
            <div class="footer">
                <button class="diag-btn" id="hl-diag">诊断</button>
                <button class="reset-btn" id="hl-reset">恢复默认</button>
                <button class="save-btn" id="hl-save">保存</button>
            </div>
        `;

        overlay.addEventListener('click', () => togglePanel(false));
        panel.querySelector('#hl-panel-close').addEventListener('click', () => togglePanel(false));
        panel.querySelector('#hl-add-rule').addEventListener('click', addRuleRow);
        panel.querySelector('#hl-diag').addEventListener('click', () => {
            forceScan();
            const s = window.__hlStats || {};
            alert(
                '扫描诊断\n' +
                '─────────────\n' +
                '总行数: ' + (s.total ?? '-') + '\n' +
                '匹配行数: ' + (s.matched ?? '-') + '\n' +
                '扫描时间: ' + (s.at || '-') + '\n' +
                '当前 URL:\n' + (s.url || '-')
            );
        });
        panel.querySelector('#hl-reset').addEventListener('click', () => {
            if (!confirm('恢复默认配置？')) return;
            resetRules();
            renderRules();
            showToast('已恢复默认');
        });
        panel.querySelector('#hl-save').addEventListener('click', saveFromPanel);

        renderRules();
    }

    function togglePanel(show) {
        const panel = document.getElementById('hupun-hl-panel');
        const overlay = document.getElementById('hupun-hl-overlay');
        if (!panel || !overlay) return;
        if (show) {
            panel.classList.add('show');
            overlay.classList.add('show');
            renderRules();
        } else {
            panel.classList.remove('show');
            overlay.classList.remove('show');
        }
    }

    function renderRules() {
        const container = document.getElementById('hl-rules-container');
        if (!container) return;
        const rules = getRules();
        container.innerHTML = '';
        rules.forEach((r, index) => {
            const row = createRuleRow(r, index);
            container.appendChild(row);
        });
    }

    function createRuleRow(rule, index) {
        const row = document.createElement('div');
        row.className = 'rule-row';

        const chk = document.createElement('input');
        chk.type = 'checkbox';
        chk.className = 'chk';
        chk.checked = rule.enabled;

        const colorPicker = document.createElement('input');
        colorPicker.type = 'color';
        colorPicker.className = 'color-picker';
        colorPicker.value = rule.color;

        // 匹配模式下拉
        const modeSelect = document.createElement('select');
        modeSelect.className = 'mode-select';
        const optTag = document.createElement('option');
        optTag.value = 'tag';
        optTag.textContent = '标签';
        const optAddr = document.createElement('option');
        optAddr.value = 'address';
        optAddr.textContent = '地址';
        modeSelect.appendChild(optTag);
        modeSelect.appendChild(optAddr);
        modeSelect.value = rule.matchType || 'tag';

        const labelInput = document.createElement('input');
        labelInput.type = 'text';
        labelInput.className = 'label-input';
        labelInput.value = rule.label;
        labelInput.placeholder = '关键字';

        const prioLabel = document.createElement('span');
        prioLabel.className = 'prio-label';
        prioLabel.textContent = '优先级';

        const prioInput = document.createElement('input');
        prioInput.type = 'number';
        prioInput.className = 'prio-input';
        prioInput.value = rule.priority;
        prioInput.min = 1;
        prioInput.max = 199;

        const delBtn = document.createElement('button');
        delBtn.className = 'del-btn';
        delBtn.textContent = '×';
        delBtn.addEventListener('click', () => row.remove());

        row.appendChild(chk);
        row.appendChild(colorPicker);
        row.appendChild(modeSelect);
        row.appendChild(labelInput);
        row.appendChild(prioLabel);
        row.appendChild(prioInput);
        row.appendChild(delBtn);

        return row;
    }

    function addRuleRow() {
        const container = document.getElementById('hl-rules-container');
        if (!container) return;
        const newRule = { label: '', color: '#1890ff', priority: 10, enabled: true, matchType: 'tag' };
        const row = createRuleRow(newRule, container.children.length);
        container.appendChild(row);
        const labelInput = row.querySelector('.label-input');
        if (labelInput) labelInput.focus();
    }

    function saveFromPanel() {
        const container = document.getElementById('hl-rules-container');
        if (!container) return;
        const rows = container.querySelectorAll('.rule-row');
        const newRules = [];
        let hasError = false;

        rows.forEach(row => {
            const chk = row.querySelector('.chk');
            const color = row.querySelector('.color-picker').value;
            const modeSelect = row.querySelector('.mode-select');
            const matchType = modeSelect.value;
            const label = row.querySelector('.label-input').value.trim();
            const priority = parseInt(row.querySelector('.prio-input').value, 10) || 999;

            if (!label) {
                row.querySelector('.label-input').style.borderColor = 'red';
                hasError = true;
                return;
            }
            newRules.push({
                label,
                color,
                priority,
                enabled: chk.checked,
                matchType
            });
        });

        if (hasError) {
            showToast('请填写所有关键字（红色边框处）', 3800);
            return;
        }
        if (newRules.length === 0) {
            showToast('至少保留一条规则', 3800);
            return;
        }

        saveRules(newRules);
        forceScan();
        showToast('已保存并应用');
    }

    /* ============ 初始化 ============ */
    function init() {
        const styleBase = document.createElement('style');
        styleBase.id = 'hupun-hl-base-style';
        styleBase.textContent = `
            tr[data-hl] { background-color: var(--hl-bg, initial) !important; }
            tr[data-hl] td { background-color: var(--hl-bg, initial) !important; }
        `;
        document.head.appendChild(styleBase);

        const styleUI = document.createElement('style');
        styleUI.id = 'hupun-hl-ui-style';
        styleUI.textContent = STYLE_TEXT;
        document.head.appendChild(styleUI);

        createModalUI();

        setTimeout(insertEmbeddedButton, 1300);

        if (typeof GM_registerMenuCommand === 'function') {
            GM_registerMenuCommand('⚙ 打开行高亮配置', () => togglePanel(true));
            GM_registerMenuCommand('🔄 强制刷新高亮', forceScan);
            GM_registerMenuCommand('🔍 诊断扫描结果', () => {
                forceScan();
                const s = window.__hlStats || {};
                alert('总行数: ' + (s.total ?? '-') + '\n匹配行数: ' + (s.matched ?? '-') + '\n时间: ' + (s.at || '-'));
            });
            GM_registerMenuCommand('📋 查看当前规则', () => {
                const rules = getRules();
                const lines = rules.map((r, i) =>
                    `${i + 1}. ${r.enabled ? '☑' : '☐'} [${r.matchType === 'address' ? '地址' : '标签'}]「${r.label}」→${r.color}(优先级${r.priority})`
                ).join('\n');
                alert('当前规则（☑=启用）：\n\n' + lines);
            });
        }

        setTimeout(startPolling, 2300);

        let lastUrl = location.href;
        setInterval(() => {
            if (location.href !== lastUrl) {
                lastUrl = location.href;
                setTimeout(forceScan, 780);
                setTimeout(insertEmbeddedButton, 1380);
            }
        }, 950);
    }

    if (document.readyState === 'complete') init();
    else window.addEventListener('load', init);
})();
