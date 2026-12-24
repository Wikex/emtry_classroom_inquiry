// ==UserScript==
// @name         28号楼空闲教室查询助手
// @namespace    http://tampermonkey.net/
// @version      2.5
// @description  在天津理工大学教务系统空闲教室页面自动滚动到底部加载全部数据，并在弹窗中进行连续空闲筛选
// @author       WIKEX
// @match        *://jwxt.tjut.edu.cn/*
// @match        *://*.tjut.edu.cn/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    // ==========================================
    // 1. 常量与统一线宽 SVG 图标 (16px, stroke 1.5)
    // ==========================================
    const TIME_SLOTS = [
        { short: '1–2', period: '上午', label: '上午 1–2 节' },
        { short: '3–4', period: '上午', label: '上午 3–4 节' },
        { short: '5–6', period: '下午', label: '下午 1–2 节' },
        { short: '7–8', period: '下午', label: '下午 3–4 节' },
        { short: '晚间', period: '晚上', label: '晚间' }
    ];

    const ICONS = {
        grid: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="3" y1="10" x2="21" y2="10"/><line x1="9" y1="10" x2="9" y2="20"/><line x1="15" y1="10" x2="15" y2="20"/></svg>`,
        refresh: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`,
        close: `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>`
    };

    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

    const escapeHtml = (str) =>
        String(str).replace(/[&<>"']/g, (ch) => ({
            '&': '&amp;',
            '<': '&lt;',
            '>': '&gt;',
            '"': '&quot;',
            "'": '&#39;'
        }[ch]));

    function getDefaultTimeSlot() {
        const hour = new Date().getHours();
        if (hour < 10) return 0;
        if (hour < 12) return 1;
        if (hour < 16) return 2;
        if (hour < 18) return 3;
        return 4;
    }

    // 兼容 28-A101 / 28-B405(实验室) / 28-305 / 28-1102
    function extractFloor(roomName) {
        const match = roomName.match(/-[A-Za-z]?(\d{3,4})/) || roomName.match(/(\d{3,4})/);
        if (!match) return null;
        const digits = match[1];
        if (digits.length === 3) return parseInt(digits[0], 10);
        if (digits.length === 4) return parseInt(digits.slice(0, 2), 10);
        return null;
    }

    function getBuildingName() {
        try {
            const hash = window.location.hash || '';
            const queryIdx = hash.indexOf('?');
            if (queryIdx !== -1) {
                const params = new URLSearchParams(hash.slice(queryIdx + 1));
                const name = params.get('buildingName');
                if (name) return name.trim();
            }
            const searchParams = new URLSearchParams(window.location.search || '');
            const searchName = searchParams.get('buildingName');
            if (searchName) return searchName.trim();
        } catch (_) {}
        return '';
    }

    // ==========================================
    // 2. Shadow DOM 宿主与样式系统
    // ==========================================
    const host = document.createElement('div');
    host.id = 'tjut-classroom-finder-host';
    const shadow = host.attachShadow({ mode: 'open' });

    const styles = `
        :host {
            all: initial;
            --bg-page: #f7f4ee;
            --bg-card: #fdfbf7;
            --bg-raised: #efe9df;
            --hairline: rgba(31, 27, 22, 0.09);
            --hairline-strong: rgba(31, 27, 22, 0.16);
            --text-primary: #1f1b16;
            --text-secondary: #5e554a;
            --text-muted: #6f665b;
            --accent: #1e6b52;
            --accent-soft: #e6f2ec;
            --accent-text: #16523e;
            --danger: #b42318;
            --slot-occupied: #e5ded2;
            --slot-free-other: #f4f0e8;
            --font-sans: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
            --font-mono: ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, monospace;
            --ease: cubic-bezier(0.22, 1, 0.36, 1);
            font-family: var(--font-sans);
            color: var(--text-primary);
            line-height: 1.5;
            -webkit-font-smoothing: antialiased;
        }

        *, *::before, *::after {
            box-sizing: border-box;
            margin: 0;
            padding: 0;
        }

        button {
            font: inherit;
            color: inherit;
            background: none;
            border: none;
            cursor: pointer;
        }

        button:focus-visible {
            outline: 2px solid var(--accent);
            outline-offset: 2px;
        }

        /* 纯白悬浮按钮 */
        .float-trigger {
            position: fixed;
            right: 20px;
            bottom: 24px;
            z-index: 2147483646;
            display: inline-flex;
            align-items: center;
            gap: 8px;
            height: 40px;
            padding: 0 16px;
            border-radius: 10px;
            background-color: #ffffff;
            color: var(--text-primary);
            font-size: 14px;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            border: 1px solid rgba(31, 27, 22, 0.14);
            box-shadow: 0 6px 20px rgba(31, 27, 22, 0.12), 0 1px 2px rgba(31, 27, 22, 0.06);
            transition: background-color 150ms var(--ease), border-color 150ms var(--ease), transform 120ms var(--ease);
        }

        .float-trigger:hover {
            background-color: var(--bg-page);
            border-color: rgba(31, 27, 22, 0.24);
        }

        .float-trigger:active {
            transform: scale(0.98);
        }

        .float-trigger .icon-slot {
            display: inline-flex;
            align-items: center;
            color: var(--text-secondary);
            flex-shrink: 0;
        }

        .float-trigger.loading {
            border-color: var(--accent);
            color: var(--accent-text);
        }

        .float-trigger.loading .icon-slot {
            color: var(--accent);
        }

        .float-trigger .stop-tag {
            font-size: 12px;
            color: var(--text-muted);
            padding-left: 8px;
            border-left: 1px solid var(--hairline-strong);
        }

        .float-trigger .stop-tag[hidden] {
            display: none;
        }

        /* 通用全屏遮罩 + 居中弹窗 */
        .modal-backdrop {
            position: fixed;
            inset: 0;
            z-index: 2147483647;
            display: flex;
            align-items: center;
            justify-content: center;
            padding: 16px;
            background-color: rgba(24, 21, 17, 0.38);
            backdrop-filter: blur(3px);
            animation: backdropIn 180ms var(--ease);
        }

        .modal-backdrop[hidden] {
            display: none;
        }

        .modal-panel {
            width: min(860px, 100%);
            max-height: min(86vh, 740px);
            display: flex;
            flex-direction: column;
            border: 1px solid var(--hairline-strong);
            border-radius: 16px;
            background-color: var(--bg-card);
            color: var(--text-primary);
            box-shadow: 0 24px 64px rgba(31, 27, 22, 0.2), 0 4px 16px rgba(31, 27, 22, 0.08);
            overflow: hidden;
            animation: modalIn 220ms var(--ease);
        }

        @keyframes modalIn {
            from { opacity: 0; transform: translateY(8px); }
            to { opacity: 1; transform: translateY(0); }
        }

        @keyframes backdropIn {
            from { opacity: 0; }
            to { opacity: 1; }
        }

        /* 顶部标题栏 */
        .modal-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 16px 24px;
            border-bottom: 1px solid var(--hairline);
            background-color: var(--bg-card);
            flex-shrink: 0;
        }

        .header-left {
            display: flex;
            align-items: baseline;
            gap: 12px;
            min-width: 0;
            flex-wrap: wrap;
        }

        .modal-title {
            font-size: 16px;
            font-weight: 600;
            color: var(--text-primary);
            white-space: nowrap;
        }

        .status-inline {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            font-size: 12px;
            color: var(--text-muted);
            font-variant-numeric: tabular-nums;
            white-space: nowrap;
        }

        .status-dot {
            width: 6px;
            height: 6px;
            border-radius: 50%;
            background-color: var(--text-muted);
            flex-shrink: 0;
        }

        .status-inline.ok .status-dot { background-color: var(--accent); }
        .status-inline.warn { color: var(--danger); }
        .status-inline.warn .status-dot { background-color: var(--danger); }

        .header-actions {
            display: flex;
            align-items: center;
            gap: 8px;
            flex-shrink: 0;
        }

        .action-btn {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            height: 32px;
            padding: 0 12px;
            border-radius: 8px;
            font-size: 13px;
            font-weight: 500;
            color: var(--text-secondary);
            background-color: var(--bg-page);
            border: 1px solid var(--hairline);
            transition: background-color 140ms var(--ease), color 140ms var(--ease), border-color 140ms var(--ease), transform 120ms var(--ease);
        }

        .action-btn:hover {
            background-color: var(--bg-raised);
            color: var(--text-primary);
            border-color: var(--hairline-strong);
        }

        .action-btn:active {
            transform: scale(0.98);
        }

        .icon-btn {
            display: inline-flex;
            align-items: center;
            justify-content: center;
            width: 32px;
            height: 32px;
            border-radius: 8px;
            color: var(--text-muted);
            transition: background-color 140ms var(--ease), color 140ms var(--ease);
        }

        .icon-btn:hover {
            background-color: var(--bg-raised);
            color: var(--text-primary);
        }

        /* 固定筛选控制区 */
        .controls-bar {
            display: flex;
            flex-direction: column;
            gap: 12px;
            padding: 16px 24px;
            background-color: var(--bg-page);
            border-bottom: 1px solid var(--hairline);
            flex-shrink: 0;
        }

        .control-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }

        .control-label {
            font-size: 12px;
            font-weight: 500;
            color: var(--text-muted);
            white-space: nowrap;
        }

        .slot-picker {
            display: grid;
            grid-template-columns: repeat(5, minmax(0, 1fr));
            gap: 4px;
            flex: 1;
            min-width: 280px;
            padding: 4px;
            border-radius: 10px;
            background-color: var(--bg-raised);
            border: 1px solid var(--hairline);
        }

        .slot-btn {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 2px;
            height: 44px;
            padding: 4px;
            border-radius: 6px;
            color: var(--text-secondary);
            transition: background-color 150ms var(--ease), color 150ms var(--ease), transform 120ms var(--ease);
        }

        .slot-btn:hover {
            background-color: rgba(253, 251, 247, 0.7);
            color: var(--text-primary);
        }

        .slot-btn:active {
            transform: scale(0.98);
        }

        .slot-btn.selected {
            background-color: var(--accent);
            color: var(--bg-card);
            box-shadow: 0 1px 2px rgba(31, 27, 22, 0.12);
        }

        .slot-btn .slot-main {
            font-size: 13px;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            line-height: 1.2;
        }

        .slot-btn .slot-sub {
            font-size: 11px;
            opacity: 0.72;
            line-height: 1.1;
        }

        .slot-btn.selected .slot-sub {
            opacity: 0.88;
        }

        .meta-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            flex-wrap: wrap;
        }

        .floor-filters {
            display: flex;
            align-items: center;
            gap: 4px;
            flex-wrap: wrap;
        }

        .chip-btn {
            height: 28px;
            padding: 0 10px;
            border-radius: 6px;
            font-size: 12px;
            font-weight: 500;
            font-variant-numeric: tabular-nums;
            color: var(--text-secondary);
            background-color: transparent;
            border: 1px solid transparent;
            transition: background-color 140ms var(--ease), color 140ms var(--ease), border-color 140ms var(--ease);
        }

        .chip-btn:hover {
            background-color: var(--bg-raised);
            color: var(--text-primary);
        }

        .chip-btn.active {
            background-color: var(--bg-card);
            color: var(--text-primary);
            border-color: var(--hairline-strong);
            box-shadow: 0 1px 2px rgba(31, 27, 22, 0.04);
        }

        .tools-right {
            display: flex;
            align-items: center;
            gap: 16px;
            margin-left: auto;
            flex-wrap: wrap;
        }

        .sort-group {
            display: inline-flex;
            padding: 2px;
            border-radius: 8px;
            background-color: var(--bg-raised);
            border: 1px solid var(--hairline);
        }

        .sort-btn {
            height: 24px;
            padding: 0 8px;
            border-radius: 6px;
            font-size: 12px;
            color: var(--text-muted);
            transition: background-color 140ms var(--ease), color 140ms var(--ease);
        }

        .sort-btn.active {
            background-color: var(--bg-card);
            color: var(--text-primary);
            font-weight: 500;
        }

        .legend {
            display: inline-flex;
            align-items: center;
            gap: 12px;
            font-size: 12px;
            color: var(--text-muted);
        }

        .legend-item {
            display: inline-flex;
            align-items: center;
            gap: 6px;
        }

        .swatch {
            width: 12px;
            height: 12px;
            border-radius: 3px;
            display: inline-block;
        }

        .swatch.streak { background-color: var(--accent); }
        .swatch.free {
            background-color: var(--slot-free-other);
            border: 1px solid var(--hairline-strong);
        }
        .swatch.occupied {
            background-color: var(--slot-occupied);
            background-image: repeating-linear-gradient(
                -45deg,
                transparent,
                transparent 3px,
                rgba(31, 27, 22, 0.08) 3px,
                rgba(31, 27, 22, 0.08) 5px
            );
        }

        /* 滚动结果区 */
        .results-wrap {
            flex: 1;
            min-height: 200px;
            overflow-y: auto;
            background-color: var(--bg-card);
        }

        .results-wrap::-webkit-scrollbar {
            width: 8px;
        }

        .results-wrap::-webkit-scrollbar-track {
            background: transparent;
        }

        .results-wrap::-webkit-scrollbar-thumb {
            background-color: rgba(31, 27, 22, 0.16);
            border-radius: 4px;
            border: 2px solid var(--bg-card);
        }

        /* 表格 */
        .schedule-table {
            width: 100%;
            border-collapse: collapse;
            table-layout: fixed;
        }

        .schedule-table thead th {
            position: sticky;
            top: 0;
            z-index: 2;
            padding: 12px 16px;
            font-size: 12px;
            font-weight: 500;
            color: var(--text-muted);
            text-align: left;
            background-color: var(--bg-card);
            border-bottom: 1px solid var(--hairline);
        }

        .schedule-table thead th:first-child {
            width: 168px;
            padding-left: 24px;
        }

        .schedule-table thead th:last-child {
            width: 164px;
            padding-right: 24px;
            text-align: right;
        }

        .axis-header {
            display: grid;
            grid-template-columns: repeat(5, 1fr);
            gap: 4px;
        }

        .axis-tick {
            text-align: center;
            font-size: 11px;
            font-family: var(--font-mono);
            font-variant-numeric: tabular-nums;
            color: var(--text-muted);
            padding: 2px 0;
            border-radius: 4px;
        }

        .axis-tick.current {
            color: var(--accent-text);
            background-color: var(--accent-soft);
            font-weight: 600;
        }

        .schedule-table tbody tr {
            border-bottom: 1px solid var(--hairline);
            transition: background-color 120ms var(--ease);
        }

        .schedule-table tbody tr:last-child {
            border-bottom: none;
        }

        .schedule-table tbody tr:hover {
            background-color: var(--bg-page);
        }

        .schedule-table td {
            padding: 12px 16px;
            vertical-align: middle;
        }

        .schedule-table td:first-child {
            padding-left: 24px;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }

        .schedule-table td:last-child {
            padding-right: 24px;
            text-align: right;
        }

        .room-code {
            font-family: var(--font-mono);
            font-size: 13px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
            color: var(--text-primary);
            letter-spacing: 0.01em;
        }

        /* 5段全天课表时间轴 */
        .timeline-track {
            display: grid;
            grid-template-columns: repeat(5, 1fr);
            gap: 4px;
            align-items: center;
        }

        .seg {
            height: 20px;
            border-radius: 4px;
        }

        .seg.streak { background-color: var(--accent); }
        .seg.streak-start { border-top-right-radius: 2px; border-bottom-right-radius: 2px; }
        .seg.streak-mid { border-radius: 2px; }
        .seg.streak-end { border-top-left-radius: 2px; border-bottom-left-radius: 2px; }

        .seg.free-other {
            background-color: var(--slot-free-other);
            border: 1px solid var(--hairline-strong);
        }

        .seg.occupied {
            background-color: var(--slot-occupied);
            background-image: repeating-linear-gradient(
                -45deg,
                transparent,
                transparent 4px,
                rgba(31, 27, 22, 0.07) 4px,
                rgba(31, 27, 22, 0.07) 6px
            );
        }

        .duration-cell {
            display: inline-flex;
            align-items: center;
            justify-content: flex-end;
            gap: 8px;
            font-variant-numeric: tabular-nums;
        }

        .duration-range {
            font-family: var(--font-mono);
            font-size: 12px;
            color: var(--text-muted);
        }

        .duration-badge {
            display: inline-flex;
            align-items: center;
            height: 24px;
            padding: 0 8px;
            border-radius: 6px;
            font-family: var(--font-mono);
            font-size: 12px;
            font-weight: 500;
            background-color: var(--bg-raised);
            color: var(--text-secondary);
            white-space: nowrap;
        }

        .duration-badge.long {
            background-color: var(--accent-soft);
            color: var(--accent-text);
            font-weight: 600;
        }

        .state-box {
            display: flex;
            flex-direction: column;
            align-items: center;
            justify-content: center;
            gap: 8px;
            padding: 48px 24px;
            text-align: center;
        }

        .state-title {
            font-size: 14px;
            font-weight: 500;
            color: var(--text-primary);
        }

        .state-desc {
            font-size: 13px;
            color: var(--text-muted);
            max-width: 420px;
        }

        .state-box.error .state-title {
            color: var(--danger);
        }

        .state-box .action-btn {
            margin-top: 8px;
        }

        .modal-footer {
            display: flex;
            align-items: center;
            justify-content: space-between;
            padding: 12px 24px;
            border-top: 1px solid var(--hairline);
            background-color: var(--bg-page);
            font-size: 12px;
            color: var(--text-muted);
            font-variant-numeric: tabular-nums;
            flex-shrink: 0;
        }

        .kbd-hint {
            display: inline-flex;
            align-items: center;
            gap: 4px;
        }

        .kbd {
            font-family: var(--font-mono);
            font-size: 11px;
            padding: 2px 6px;
            border-radius: 4px;
            background-color: var(--bg-card);
            border: 1px solid var(--hairline-strong);
            color: var(--text-secondary);
        }

        @media (max-width: 640px) {
            .float-trigger { right: 16px; bottom: 20px; }
            .modal-backdrop { padding: 12px; }
            .modal-header, .controls-bar, .modal-footer { padding-left: 16px; padding-right: 16px; }
            .schedule-table thead th:first-child, .schedule-table td:first-child { padding-left: 16px; width: 108px; }
            .schedule-table thead th:last-child, .schedule-table td:last-child { padding-right: 16px; width: 88px; }
            .schedule-table thead th, .schedule-table td { padding-left: 6px; padding-right: 6px; }
            .duration-range, .kbd-hint { display: none; }
            .slot-picker { min-width: 100%; }
            .legend { gap: 8px; }
        }

        @media (prefers-reduced-motion: reduce) {
            *, *::before, *::after {
                animation-duration: 0.01ms !important;
                transition-duration: 0.01ms !important;
            }
        }
    `;

    const htmlTemplate = `
        <button type="button" class="float-trigger" id="floatTrigger" aria-label="打开空闲教室快查">
            <span class="icon-slot" id="triggerIcon">${ICONS.grid}</span>
            <span id="triggerText">查空教室</span>
            <span class="stop-tag" id="stopTag" hidden>点此查看</span>
        </button>

        <div class="modal-backdrop" id="modalBackdrop" role="dialog" aria-modal="true" aria-labelledby="modalTitle" hidden>
            <div class="modal-panel" id="modalPanel">
                <header class="modal-header">
                    <div class="header-left">
                        <h2 class="modal-title" id="modalTitle">空闲教室快查</h2>
                        <span class="status-inline" id="statusInline">
                            <span class="status-dot"></span>
                            <span id="statusText">准备提取数据</span>
                        </span>
                    </div>
                    <div class="header-actions">
                        <button type="button" class="action-btn" id="refreshBtn">
                            ${ICONS.refresh}
                            <span>重新提取</span>
                        </button>
                        <button type="button" class="icon-btn" id="closeBtn" aria-label="关闭窗口">
                            ${ICONS.close}
                        </button>
                    </div>
                </header>

                <section class="controls-bar" aria-label="筛选条件">
                    <div class="control-row">
                        <span class="control-label">起始时段</span>
                        <div class="slot-picker" id="slotPicker" role="radiogroup" aria-label="选择开始自习的时间段"></div>
                    </div>
                    <div class="meta-row" id="metaRow" style="display: none;">
                        <div class="floor-filters" id="floorFilters" role="group" aria-label="按楼层筛选"></div>
                        <div class="tools-right">
                            <div class="sort-group" role="group" aria-label="排序方式">
                                <button type="button" class="sort-btn active" data-sort="streak">连空优先</button>
                                <button type="button" class="sort-btn" data-sort="room">门牌排序</button>
                            </div>
                            <div class="legend" aria-hidden="true">
                                <span class="legend-item"><span class="swatch streak"></span>可连空</span>
                                <span class="legend-item"><span class="swatch free"></span>其他空闲</span>
                                <span class="legend-item"><span class="swatch occupied"></span>有课</span>
                            </div>
                        </div>
                    </div>
                </section>

                <div class="results-wrap" id="resultsWrap"></div>

                <footer class="modal-footer">
                    <span id="summaryText">点击起始时段立即筛选连续空闲教室</span>
                    <span class="kbd-hint"><span class="kbd">Esc</span> 关闭</span>
                </footer>
            </div>
        </div>
    `;

    const styleEl = document.createElement('style');
    styleEl.textContent = styles;
    const rootEl = document.createElement('div');
    rootEl.innerHTML = htmlTemplate;
    shadow.appendChild(styleEl);
    shadow.appendChild(rootEl);

    // ==========================================
    // 3. 状态与 DOM 引用（务必在挂载和调用前初始化）
    // ==========================================
    const $ = (id) => shadow.getElementById(id);

    let classroomData = {};
    let selectedTimeSlot = getDefaultTimeSlot();
    let selectedFloor = 'all';
    let sortMode = 'streak';
    let isLoading = false;
    let activeLoadSession = 0;

    const modalBackdrop = $('modalBackdrop');
    const modalTitle = $('modalTitle');
    const floatTrigger = $('floatTrigger');
    const triggerIcon = $('triggerIcon');
    const triggerText = $('triggerText');
    const stopTag = $('stopTag');
    const slotPicker = $('slotPicker');
    const floorFilters = $('floorFilters');
    const metaRow = $('metaRow');
    const resultsWrap = $('resultsWrap');
    const statusInline = $('statusInline');
    const statusText = $('statusText');
    const summaryText = $('summaryText');

    // ==========================================
    // 4. 自动滚动到底部与动态采集
    // ==========================================
    function updateTitle() {
        const building = getBuildingName();
        modalTitle.textContent = building ? `${building} · 空闲教室` : '空闲教室快查';
    }

    function setTriggerIdle() {
        isLoading = false;
        floatTrigger.classList.remove('loading');
        triggerIcon.innerHTML = ICONS.grid;
        triggerText.textContent = '查空教室';
        stopTag.hidden = true;
    }

    function setTriggerLoading(count) {
        if (!isLoading) {
            isLoading = true;
            floatTrigger.classList.add('loading');
            triggerIcon.innerHTML = ICONS.refresh;
            stopTag.hidden = false;
        }
        triggerText.textContent = `滚动加载 · ${count} 间`;
    }

    function setStatus(state, text) {
        statusInline.className = `status-inline ${state}`;
        statusText.textContent = text;
    }

    function findRealScroller() {
        const direct =
            document.querySelector('.overflowAuto___2zAwY') ||
            document.querySelector('[class*="overflowAuto"]') ||
            document.querySelector('.roomList___3VL4j') ||
            document.querySelector('[class*="roomList"]');
        if (direct && direct.scrollHeight > direct.clientHeight + 2) {
            return direct;
        }

        const bodyRow =
            document.querySelector('.roomTableBody___2a9r5 .tableLine___2zgYJ') ||
            document.querySelector('[class*="roomTableBody"] [class*="tableLine"]') ||
            Array.from(document.querySelectorAll('.tableLine___2zgYJ')).pop();

        if (bodyRow) {
            let cur = bodyRow.parentElement;
            while (cur && cur !== document.documentElement) {
                let oy = '';
                try {
                    oy = window.getComputedStyle(cur).overflowY;
                } catch (_) {}
                if (cur.scrollHeight > cur.clientHeight + 2 && (oy === 'auto' || oy === 'scroll' || oy === 'overlay')) {
                    return cur;
                }
                cur = cur.parentElement;
            }
        }

        return document.scrollingElement || document.documentElement;
    }

    function getBodyRows() {
        const bodyRows = document.querySelectorAll('.roomTableBody___2a9r5 .tableLine___2zgYJ, [class*="roomTableBody"] [class*="tableLine"]');
        if (bodyRows.length > 0) return bodyRows;
        return document.querySelectorAll('.tableLine___2zgYJ, [class*="tableLine"]');
    }

    function scrapeIntoMap(targetMap) {
        const rows = getBodyRows();
        rows.forEach((row) => {
            const roomNameElement = row.querySelector('.roomName___3hARr, [class*="roomName"]');
            if (!roomNameElement) return;

            const roomName = roomNameElement.textContent.trim();
            if (!roomName || roomName === '教室' || !roomName.includes('-')) return;

            const allBlocks = row.querySelectorAll('.roomSquare___3tBm7, [class*="roomSquare"]');
            if (allBlocks.length === 0) return;

            const isUsed = (el) =>
                Boolean(el && (el.classList.contains('usedRoom___3UEA9') || /\busedRoom/.test(el.className)));

            const schedule = [];
            let blockIndex = 0;

            for (let i = 0; i < 8 && blockIndex < allBlocks.length; i += 2) {
                schedule.push(isUsed(allBlocks[blockIndex]) || isUsed(allBlocks[blockIndex + 1]));
                blockIndex += 2;
            }

            if (blockIndex < allBlocks.length) {
                let hasClassInLast = false;
                while (blockIndex < allBlocks.length) {
                    if (isUsed(allBlocks[blockIndex])) {
                        hasClassInLast = true;
                        break;
                    }
                    blockIndex++;
                }
                schedule.push(hasClassInLast);
            }

            while (schedule.length < 5) schedule.push(false);

            if (schedule.length === 5) {
                targetMap[roomName] = schedule;
            }
        });

        return Object.keys(targetMap).length;
    }

    function openModal() {
        updateTitle();
        renderTimeSlots();

        const successCount = Object.keys(classroomData).length;
        if (successCount === 0) {
            setStatus('warn', '未检测到课表数据');
            metaRow.style.display = 'none';
            summaryText.textContent = '请确认已进入具体教学楼教室列表页后再试';
            resultsWrap.innerHTML = `
                <div class="state-box error">
                    <div class="state-title">当前页面未找到教室课表</div>
                    <div class="state-desc">请确认已在教务页面打开具体教学楼的教室列表，再点击重新提取</div>
                    <button type="button" class="action-btn" id="retryBtn">
                        ${ICONS.refresh}
                        <span>重新提取</span>
                    </button>
                </div>
            `;
            const retryBtn = $('retryBtn');
            if (retryBtn) retryBtn.onclick = startScrollAndOpen;
        } else {
            if (selectedFloor !== 'all') {
                const exists = Object.keys(classroomData).some((r) => String(extractFloor(r)) === selectedFloor);
                if (!exists) selectedFloor = 'all';
            }
            setStatus('ok', `已提取 ${successCount} 间教室`);
            renderFloorFilters();
            metaRow.style.display = 'flex';
            renderResults();
        }

        modalBackdrop.hidden = false;
    }

    function closeModal() {
        modalBackdrop.hidden = true;
    }

    async function startScrollAndOpen() {
        closeModal();

        const sessionId = ++activeLoadSession;
        classroomData = {};

        try {
            let count = scrapeIntoMap(classroomData);
            if (count === 0 && getBodyRows().length === 0) {
                setTriggerIdle();
                openModal();
                return;
            }

            const initialSentinel = document.querySelector('.adm-infinite-scroll');
            if (initialSentinel && initialSentinel.textContent.includes('没有更多')) {
                const scroller = findRealScroller();
                if (scroller) scroller.scrollTop = scroller.scrollHeight;
                setTriggerIdle();
                openModal();
                return;
            }

            setTriggerLoading(count);

            const startedAt = Date.now();
            const MAX_DURATION_MS = 15000;
            const MAX_ROUNDS = 30;
            let stableRounds = 0;

            for (let round = 0; round < MAX_ROUNDS; round++) {
                if (sessionId !== activeLoadSession) return;
                if (Date.now() - startedAt > MAX_DURATION_MS) break;

                const scroller = findRealScroller();
                const prevCount = Object.keys(classroomData).length;
                const prevHeight = scroller ? scroller.scrollHeight : 0;

                if (scroller) {
                    scroller.scrollTop = scroller.scrollHeight;
                    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
                }

                const sentinel = document.querySelector('.adm-infinite-scroll');
                if (sentinel) {
                    sentinel.scrollIntoView({ behavior: 'auto', block: 'end' });
                }
                window.dispatchEvent(new Event('scroll'));

                const sentinelText = sentinel ? sentinel.textContent.trim() : '';
                if (sentinelText.includes('没有更多')) {
                    scrapeIntoMap(classroomData);
                    break;
                }

                const isFetching =
                    sentinelText.includes('加载中') ||
                    Boolean(document.querySelector('.adm-infinite-scroll .adm-dot-loading'));

                await sleep(isFetching ? 450 : 350);
                if (sessionId !== activeLoadSession) return;

                count = scrapeIntoMap(classroomData);
                setTriggerLoading(count);

                const latestSentinel = document.querySelector('.adm-infinite-scroll');
                if (latestSentinel && latestSentinel.textContent.includes('没有更多')) {
                    scrapeIntoMap(classroomData);
                    break;
                }

                const newHeight = scroller ? scroller.scrollHeight : 0;
                if (count > prevCount || newHeight > prevHeight + 2 || isFetching) {
                    stableRounds = 0;
                } else {
                    stableRounds++;
                    if (stableRounds >= 3) break;
                }
            }

            if (sessionId !== activeLoadSession) return;
            setTriggerIdle();
            openModal();
        } catch (error) {
            if (sessionId !== activeLoadSession) return;
            setTriggerIdle();
            openModal();
            setStatus('warn', '提取异常');
            resultsWrap.innerHTML = `
                <div class="state-box error">
                    <div class="state-title">滚动或提取数据时出现异常</div>
                    <div class="state-desc">${escapeHtml(error.message)}</div>
                </div>
            `;
        }
    }

    // ==========================================
    // 5. 界面渲染（时间段、楼层、课表时间轴）
    // ==========================================
    function renderTimeSlots() {
        slotPicker.innerHTML = TIME_SLOTS.map((slot, idx) => `
            <button
                type="button"
                class="slot-btn ${idx === selectedTimeSlot ? 'selected' : ''}"
                role="radio"
                aria-checked="${idx === selectedTimeSlot}"
                data-slot="${idx}"
                title="${slot.label}"
            >
                <span class="slot-main">${slot.short}</span>
                <span class="slot-sub">${slot.period}</span>
            </button>
        `).join('');

        slotPicker.querySelectorAll('.slot-btn').forEach((btn) => {
            btn.onclick = () => {
                selectedTimeSlot = Number(btn.dataset.slot);
                renderTimeSlots();
                if (Object.keys(classroomData).length > 0) {
                    renderResults();
                }
            };
        });
    }

    function renderFloorFilters() {
        const floors = new Set();
        Object.keys(classroomData).forEach((room) => {
            const f = extractFloor(room);
            if (f !== null) floors.add(f);
        });

        const sortedFloors = Array.from(floors).sort((a, b) => a - b);
        if (sortedFloors.length <= 1) {
            floorFilters.innerHTML = '';
            return;
        }

        const chips = [
            { value: 'all', label: '全部楼层' },
            ...sortedFloors.map((f) => ({ value: String(f), label: `${f} 层` }))
        ];

        floorFilters.innerHTML = chips.map((chip) => `
            <button
                type="button"
                class="chip-btn ${selectedFloor === chip.value ? 'active' : ''}"
                data-floor="${chip.value}"
            >${chip.label}</button>
        `).join('');

        floorFilters.querySelectorAll('.chip-btn').forEach((btn) => {
            btn.onclick = () => {
                selectedFloor = btn.dataset.floor;
                renderFloorFilters();
                renderResults();
            };
        });
    }

    function renderResults() {
        const totalRooms = Object.keys(classroomData).length;
        if (totalRooms === 0) return;

        const matched = [];
        for (const [roomName, schedule] of Object.entries(classroomData)) {
            if (selectedFloor !== 'all') {
                const floor = extractFloor(roomName);
                if (String(floor) !== selectedFloor) continue;
            }

            let streakLen = 0;
            for (let i = selectedTimeSlot; i < schedule.length; i++) {
                if (!schedule[i]) {
                    streakLen++;
                } else {
                    break;
                }
            }

            if (streakLen > 0) {
                matched.push({
                    room: roomName,
                    schedule,
                    streakStart: selectedTimeSlot,
                    streakEnd: selectedTimeSlot + streakLen - 1,
                    streakLen
                });
            }
        }

        matched.sort((a, b) => {
            if (sortMode === 'streak' && b.streakLen !== a.streakLen) {
                return b.streakLen - a.streakLen;
            }
            return a.room.localeCompare(b.room, undefined, { numeric: true });
        });

        const slotLabel = TIME_SLOTS[selectedTimeSlot].label;
        const floorLabel = selectedFloor === 'all' ? '' : ` · ${selectedFloor} 层`;

        if (matched.length === 0) {
            summaryText.textContent = `${slotLabel}${floorLabel} · 0 / ${totalRooms} 间可用`;
            resultsWrap.innerHTML = `
                <div class="state-box">
                    <div class="state-title">没有找到符合条件的空闲教室</div>
                    <div class="state-desc">在「${slotLabel}」起始${selectedFloor !== 'all' ? `（${selectedFloor} 层）` : ''}均已排课，可以切换其他时段或查看全部楼层</div>
                </div>
            `;
            return;
        }

        const maxStreak = matched.reduce((max, item) => Math.max(max, item.streakLen), 0);
        summaryText.textContent = `${slotLabel}${floorLabel} · 共 ${matched.length} 间可用（最长连空 ${maxStreak} 段）`;

        const axisHeaderHtml = TIME_SLOTS.map((s, idx) => `
            <span class="axis-tick ${idx === selectedTimeSlot ? 'current' : ''}">${s.short}</span>
        `).join('');

        const rowsHtml = matched.map((item) => {
            const trackHtml = item.schedule.map((hasClass, idx) => {
                const inStreak = idx >= item.streakStart && idx <= item.streakEnd;
                let cls = 'seg ';
                let title = `${TIME_SLOTS[idx].label}：`;

                if (hasClass) {
                    cls += 'occupied';
                    title += '有课';
                } else if (inStreak) {
                    cls += 'streak';
                    if (item.streakLen > 1) {
                        if (idx === item.streakStart) cls += ' streak-start';
                        else if (idx === item.streakEnd) cls += ' streak-end';
                        else cls += ' streak-mid';
                    }
                    title += '可连续自习';
                } else {
                    cls += 'free-other';
                    title += '空闲';
                }

                return `<span class="${cls}" title="${title}"></span>`;
            }).join('');

            const rangeText = item.streakLen === 5
                ? '全天'
                : item.streakStart === item.streakEnd
                    ? `第 ${item.streakStart + 1} 段`
                    : `第 ${item.streakStart + 1}–${item.streakEnd + 1} 段`;

            const isLong = item.streakLen >= 2;

            return `
                <tr>
                    <td title="${escapeHtml(item.room)}"><span class="room-code">${escapeHtml(item.room)}</span></td>
                    <td><div class="timeline-track">${trackHtml}</div></td>
                    <td>
                        <div class="duration-cell">
                            <span class="duration-range">${rangeText}</span>
                            <span class="duration-badge ${isLong ? 'long' : ''}">连空 ${item.streakLen} 段</span>
                        </div>
                    </td>
                </tr>
            `;
        }).join('');

        resultsWrap.innerHTML = `
            <table class="schedule-table">
                <thead>
                    <tr>
                        <th>教室号</th>
                        <th><div class="axis-header">${axisHeaderHtml}</div></th>
                        <th>连续空闲</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
        `;
    }

    // ==========================================
    // 6. 事件绑定与挂载（所有变量初始化完毕后再挂载）
    // ==========================================
    floatTrigger.addEventListener('click', () => {
        if (isLoading) {
            activeLoadSession++;
            setTriggerIdle();
            openModal();
            return;
        }
        startScrollAndOpen();
    });

    $('closeBtn').addEventListener('click', closeModal);
    $('refreshBtn').addEventListener('click', startScrollAndOpen);

    modalBackdrop.addEventListener('click', (e) => {
        if (e.target === modalBackdrop) closeModal();
    });

    window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !modalBackdrop.hidden) {
            closeModal();
        }
    });

    shadow.querySelectorAll('.sort-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
            sortMode = btn.dataset.sort;
            shadow.querySelectorAll('.sort-btn').forEach((b) => {
                b.classList.toggle('active', b.dataset.sort === sortMode);
            });
            renderResults();
        });
    });

    window.addEventListener('hashchange', updateTitle);
    window.addEventListener('popstate', updateTitle);

    const mountHost = () => {
        const target = document.body || document.documentElement;
        if (target) {
            if (!document.getElementById(host.id)) {
                target.appendChild(host);
            }
            updateTitle();
        } else {
            setTimeout(mountHost, 200);
        }
    };
    mountHost();
})();
