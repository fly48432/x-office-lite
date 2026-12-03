// ==UserScript==
// @name         X Office Lite - 办公极简模式
// @namespace    x-office-lite
// @version      1.2.2
// @description  上班摸鱼刷 X，用极简模式低调看推文。支持媒体折叠、自动翻译、广告过滤和快捷键，可选过滤成人引流帖。
// @match        https://x.com/*
// @match        https://twitter.com/*
// @grant        none
// @run-at       document-idle
// @noframes
// @license      MIT
// ==/UserScript==

(() => {
    'use strict';

    // 配置、限值与 DOM 查询

    const SCRIPT_VERSION = '1.2.2';
    const CONFIG_STORAGE_KEY = 'x-office-lite-config-v1';

    const READING_WIDTH_PX = { min: 500, max: 1200, step: 50, default: 800 };
    const VIEWPORT_MARGIN_PX = 350;
    const TRANSLATION_CACHE_LIMIT = 300;

    const TIMING_MS = {
        toastDuration: 1500,
        expansionSettleTime: 800,
        nativeTranslationCooldown: 1200,
        scanDelay: 200,
        fallbackScanInterval: 1500,
        readingPositionHold: 1500,
    };

    const DEFAULT_CONFIG = {
        enabled: true,
        sidebar: true,
        avatar: true,
        media: true,
        actions: true,
        ads: true,
        adultSpam: false,
        recommend: true,
        translate: true,
        expand: true,
        following: true,
        width: READING_WIDTH_PX.default,
    };

    function loadConfig() {
        try {
            return {
                ...DEFAULT_CONFIG,
                ...JSON.parse(localStorage.getItem(CONFIG_STORAGE_KEY) || '{}'),
            };
        } catch {
            return { ...DEFAULT_CONFIG };
        }
    }

    let config = loadConfig();

    const pageRoot = document.documentElement;
    const query = (selector, scope = document) => scope.querySelector(selector);
    const queryAll = (selector, scope = document) => [...scope.querySelectorAll(selector)];

    const POST_SELECTOR = 'article[data-testid="tweet"], article[role="article"]';
    const POST_TEXT_SELECTOR = '[data-testid="tweetText"]';
    const PRIMARY_COLUMN_SELECTOR = '[data-testid="primaryColumn"]';
    const ADULT_SPAM_POST_CLASS = 'xol-adult-spam-post';

    function saveConfig() {
        try {
            localStorage.setItem(CONFIG_STORAGE_KEY, JSON.stringify(config));
        } catch (e) {
            console.warn('[XOL] 保存配置失败', e);
        }
    }

    // 页面样式

    const style = document.createElement('style');

    style.textContent = `
        /* 隐藏左右侧栏和 Logo */

        html.xol-sidebar header[role="banner"],
        html.xol-sidebar [data-testid="sidebarColumn"] {
            display: none !important;
        }

        html.xol-sidebar main[role="main"] {
            width: 100% !important;
            max-width: 100% !important;
            flex: 1 !important;
            justify-content: center !important;
        }

        html.xol-sidebar ${PRIMARY_COLUMN_SELECTOR} {
            width: 100% !important;
            max-width: var(--xol-width, ${READING_WIDTH_PX.default}px) !important;
            flex-basis: var(--xol-width, ${READING_WIDTH_PX.default}px) !important;
            flex-grow: 1 !important;
            margin-left: auto !important;
            margin-right: auto !important;
        }

        /* X 的时间线在主栏内还有一层 600px 限宽。 */

        html.xol-sidebar ${PRIMARY_COLUMN_SELECTOR} .r-1ye8kvj:has(
            > section[role="region"],
            [data-testid="cellInnerDiv"]
        ) {
            width: 100% !important;
            max-width: 100% !important;
        }

        /* 顶部快捷导航 */

        #xol-top-nav {
            display: none;
            justify-content: space-evenly;
            align-items: center;
            box-sizing: border-box;
            width: 100%;
            min-height: 42px;
            gap: 4px;
            padding: 0 8px;
            background: Canvas;
            color: CanvasText;
            border-bottom: 1px solid #8883;
            font: 14px system-ui, sans-serif;
        }

        html.xol-sidebar #xol-top-nav {
            display: flex;
        }

        #xol-top-nav a {
            padding: 8px;
            border-radius: 6px;
            color: inherit;
            text-decoration: none;
        }

        #xol-top-nav a:hover,
        #xol-top-nav a:focus-visible {
            background: #8882;
        }

        #xol-top-nav a[href="/notifications"] {
            white-space: nowrap;
        }

        .xol-notification-count:not([hidden]) {
            display: inline-block;
            margin-inline-start: 4px;
            padding: 1px 5px;
            border-radius: 999px;
            background: #8883;
            font-size: 11px;
            font-weight: 600;
            font-variant-numeric: tabular-nums;
        }

        /* 给新帖提示补上快捷导航的高度，保留 X 原本的 transform 动画。 */
        html.xol-sidebar #xol-top-nav ~ div:has(> div > [role="status"] [data-testid="pillLabel"]) {
            translate: 0 var(--xol-top-nav-height, 0px);
        }

        /* 隐藏头像 */

        html.xol-avatar article [data-testid="Tweet-User-Avatar"],
        html.xol-avatar article [data-testid^="UserAvatar-Container"],
        html.xol-avatar article img[src*="profile_images"] {
            display: none !important;
        }

        /* 隐藏互动区域 */

        html.xol-actions article [role="group"]:has(
            [data-testid="reply"]
        ),
        html.xol-actions article [role="group"]:has(
            [data-testid="like"]
        ),
        html.xol-actions article [role="group"]:has(
            [data-testid="retweet"]
        ),
        html.xol-actions article [data-testid="reply"],
        html.xol-actions article [data-testid="like"],
        html.xol-actions article [data-testid="unlike"],
        html.xol-actions article [data-testid="retweet"],
        html.xol-actions article [data-testid="unretweet"],
        html.xol-actions article [data-testid="bookmark"],
        html.xol-actions article [data-testid="removeBookmark"],
        html.xol-actions article a[href$="/analytics"] {
            display: none !important;
        }

        /* 隐藏广告 */

        html.xol-ads [data-testid="placementTracking"],
        html.xol-ads [data-testid="cellInnerDiv"]:has(
            [data-testid="placementTracking"]
        ) {
            display: none !important;
        }

        /* 隐藏成人引流帖子 */

        html.xol-filter-adult-spam .${ADULT_SPAM_POST_CLASS} {
            display: none !important;
        }

        /* 隐藏推荐模块 */

        html.xol-recommend [data-testid="trend"],
        html.xol-recommend [data-testid="cellInnerDiv"].xol-recommend-cell {
            display: none !important;
        }

        /* 图片、视频折叠 */

        html.xol-media .xol-media-target:not(.xol-media-open) {
            display: none !important;
        }

        .xol-media-button {
            display: none !important;
            padding: 7px 12px !important;
            margin: 8px 0 !important;
            width: 100% !important;
            color: #888 !important;
            background: transparent !important;
            border: 1px dashed #9995 !important;
            border-radius: 6px !important;
            font: 12px system-ui, sans-serif !important;
            text-align: center !important;
            cursor: pointer !important;
        }

        html.xol-media .xol-media-button {
            display: block !important;
        }

        .xol-media-button:hover {
            background: #8881 !important;
        }

        /* 双语翻译 */

        .xol-translation {
            display: none !important;
            margin-top: 8px !important;
            padding: 2px 0 2px 12px !important;
            border-left: 2px solid #9997 !important;
            font-size: 14px !important;
            line-height: 1.7 !important;
            color: inherit !important;
            opacity: .82 !important;
            white-space: pre-wrap !important;
            overflow-wrap: anywhere !important;
        }

        html.xol-translate .xol-translation {
            display: block !important;
        }

        /* 悬浮设置按钮 */

        #xol-fab {
            position: fixed;
            right: 16px;
            bottom: 18px;
            z-index: 2147483645;
            width: 36px;
            height: 36px;
            border: 1px solid #9994;
            border-radius: 8px;
            background: #f4f4f4;
            color: #666;
            font: 20px system-ui;
            cursor: pointer;
            opacity: .55;
        }

        #xol-fab:hover {
            opacity: 1;
        }

        /* 设置面板 */

        #xol-panel {
            position: fixed;
            right: 18px;
            bottom: 64px;
            z-index: 2147483646;
            width: min(320px, calc(100vw - 36px));
            max-height: 85vh;
            overflow-y: auto;
            box-sizing: border-box;
            padding: 18px;
            border: 1px solid #ddd;
            border-radius: 12px;
            background: #fff;
            color: #333;
            box-shadow: 0 8px 32px #0002;
            font: 13px/1.5 system-ui, sans-serif;
            color-scheme: light;
        }

        #xol-panel[hidden] {
            display: none !important;
        }

        #xol-panel h2 {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            margin: 0 0 4px;
            font-size: 17px;
            font-weight: 600;
        }

        #xol-panel small {
            color: #888;
            font-size: 11px;
        }

        #xol-panel label {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 12px;
            padding: 10px 0;
            border-bottom: 1px solid #eee;
            cursor: pointer;
        }

        #xol-panel label > span {
            flex: 1;
        }

        #xol-panel kbd {
            flex-shrink: 0;
            padding: 2px 4px;
            border: 1px solid #ddd;
            border-radius: 4px;
            color: #555;
            font: 11px/1.2 system-ui, sans-serif;
            white-space: nowrap;
        }

        #xol-panel input[type="checkbox"] {
            appearance: none;
            width: 32px;
            height: 18px;
            flex-shrink: 0;
            background: #ccc;
            border-radius: 20px;
            position: relative;
            cursor: pointer;
            transition: background .15s;
        }

        #xol-panel input[type="checkbox"]:checked {
            background: #4b876c;
        }

        #xol-panel input[type="checkbox"]::after {
            content: "";
            position: absolute;
            top: 2px;
            left: 2px;
            width: 14px;
            height: 14px;
            background: white;
            border-radius: 50%;
            transition: transform .15s;
        }

        #xol-panel input[type="checkbox"]:checked::after {
            transform: translateX(14px);
        }

        #xol-panel input[type="range"] {
            width: 100%;
            accent-color: #4b876c;
        }

        #xol-panel button {
            border: 1px solid #ddd;
            border-radius: 6px;
            background: #f6f6f6;
            color: #444;
            padding: 7px 10px;
            font-size: 12px;
            cursor: pointer;
        }

        #xol-panel button:hover {
            background: #eee;
        }

        #xol-panel .xol-row {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            margin-top: 12px;
        }

        #xol-panel .xol-status {
            margin-top: 8px;
            font-size: 11px;
            color: #777;
        }

        /* 操作提示 */

        #xol-toast {
            position: fixed;
            bottom: 24px;
            left: 50%;
            transform: translateX(-50%);
            z-index: 2147483647;
            padding: 9px 18px;
            border-radius: 7px;
            color: white;
            background: #333e;
            font: 13px system-ui;
            pointer-events: none;
        }

        #xol-toast[hidden] {
            display: none !important;
        }
    `;

    document.head.appendChild(style);

    // 使用透明图标，避免浏览器回退到站点默认图标。
    const blankTabIcon = document.createElement('link');
    blankTabIcon.rel = 'icon';
    blankTabIcon.href =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNgYAAAAAMAASsJTYQAAAAASUVORK5CYII=';

    function hideTabIcon() {
        for (const icon of queryAll('link[rel~="icon" i]', document.head)) {
            if (icon !== blankTabIcon) icon.remove();
        }

        if (!blankTabIcon.isConnected) document.head.appendChild(blankTabIcon);
    }

    hideTabIcon();
    new MutationObserver(hideTabIcon).observe(document.head, { childList: true });

    // 顶部快捷导航

    const topNavigation = document.createElement('nav');
    topNavigation.id = 'xol-top-nav';
    topNavigation.setAttribute('aria-label', '快捷导航');
    topNavigation.innerHTML = `
        <a href="/home">首页</a>
        <a href="/explore">搜索</a>
        <a href="/notifications" aria-label="通知">通知<span class="xol-notification-count" aria-hidden="true" hidden></span></a>
        <a href="/i/bookmarks">书签</a>
    `;

    const notificationsLink = query('a[href="/notifications"]', topNavigation);
    const notificationCount = query('.xol-notification-count', notificationsLink);
    let nativeNotificationsLink = null;

    function updateNotificationCount() {
        const badge = nativeNotificationsLink?.querySelector('svg + div[aria-label], [aria-live], span[aria-label]');
        const count = badge?.textContent.trim().match(/^\d+\+?$/)?.[0]
            ?? badge?.getAttribute('aria-label')?.match(/\d+\+?/)?.[0]
            ?? nativeNotificationsLink?.getAttribute('aria-label')?.match(/\d+\+?/)?.[0];
        const text = Number.parseInt(count, 10) > 0 ? count : '';
        if (notificationCount.textContent === text) return;

        notificationCount.textContent = text;
        notificationCount.hidden = !text;
        notificationsLink.setAttribute('aria-label', text ? `通知，${text} 条未读通知` : '通知');
    }

    const notificationObserver = new MutationObserver(updateNotificationCount);

    new ResizeObserver(([entry]) => {
        pageRoot.style.setProperty('--xol-top-nav-height', `${entry.borderBoxSize[0].blockSize}px`);
    }).observe(topNavigation, { box: 'border-box' });

    function mountTopNavigation() {
        const column = query(`main ${PRIMARY_COLUMN_SELECTOR}`);
        if (!column) return;

        // 优先与原生页签共用吸顶容器，只有主栏时放在主栏开头。
        const header = query(':scope > div:first-of-type > :first-child', column);
        const host = header && getComputedStyle(header).position === 'sticky' ? header : column;

        if (host.firstElementChild !== topNavigation) {
            host.prepend(topNavigation);
        }

        const nativeLink = query('[data-testid="AppTabBar_Notifications_Link"]');
        if (nativeLink === nativeNotificationsLink) return;

        notificationObserver.disconnect();
        nativeNotificationsLink = nativeLink;
        if (nativeLink) {
            notificationObserver.observe(nativeLink, {
                attributes: true,
                attributeFilter: ['aria-label'],
                characterData: true,
                childList: true,
                subtree: true,
            });
        }
        updateNotificationCount();
    }

    // 站内跳转，避免整页刷新。
    // 优先点击隐藏侧栏里的原生链接，保留 X 自己的行为。
    // 找不到时（如书签收在「更多」菜单里）交给 X 的路由处理。
    topNavigation.addEventListener('click', (event) => {
        const link = event.target.closest('a[href]');

        if (
            !link ||
            event.button !== 0 ||
            event.ctrlKey ||
            event.metaKey ||
            event.shiftKey ||
            event.altKey
        ) {
            return;
        }

        event.preventDefault();

        const path = link.getAttribute('href');
        const nativeLink = query(`header[role="banner"] nav a[href="${path}"]`);

        if (nativeLink) {
            nativeLink.click();
            return;
        }

        history.pushState({}, '', path);
        window.dispatchEvent(new PopStateEvent('popstate', { state: {} }));
    });

    // 切换设置时保持阅读位置
    // 隐藏互动区、调宽度等会让已加载的帖子同时改变高度，
    // X 时间线对多条帖子的滚动补偿会累加，页面越往下跳得越多。
    // 改设置前记下屏幕顶部的帖子，之后每次滚动都把它拉回原位；
    // 用户自己滚动或操作时立即放手。

    const TIMELINE_CELL_SELECTOR = '[data-testid="cellInnerDiv"]';
    const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown'];
    let readingAnchor = null;
    let readingAnchorTimer;

    function getCellPostLink(cell) {
        return query('a[href*="/status/"] time', cell)?.closest('a')?.getAttribute('href');
    }

    function findReadingAnchor() {
        const column = query(`main ${PRIMARY_COLUMN_SELECTOR}`);
        if (!column) return null;

        // 吸顶栏（含顶部快捷导航）下方第一条可见的帖子。
        const header = query(':scope > div:first-of-type > :first-child', column);
        const top = header && getComputedStyle(header).position === 'sticky'
            ? header.getBoundingClientRect().bottom
            : 0;

        return queryAll(TIMELINE_CELL_SELECTOR, column)
            .find((cell) => cell.getBoundingClientRect().bottom > top + 1) ?? null;
    }

    function restoreReadingPosition() {
        if (!readingAnchor) return;

        const { cell, link, top } = readingAnchor;
        const current = cell.isConnected
            ? cell
            : link && queryAll(TIMELINE_CELL_SELECTOR).find((item) => getCellPostLink(item) === link);
        if (!current) return;

        const offset = current.getBoundingClientRect().top - top;
        if (Math.abs(offset) >= 1) {
            window.scrollBy(0, offset);
        }
    }

    function releaseReadingPosition() {
        if (!readingAnchor) return;

        readingAnchor = null;
        clearTimeout(readingAnchorTimer);
        window.removeEventListener('scroll', restoreReadingPosition);
        USER_SCROLL_EVENTS.forEach((type) => {
            window.removeEventListener(type, releaseReadingPosition, true);
        });
    }

    // 须在改动样式前调用。连续调用（如拖动宽度滑块）沿用最初的锚点，只顺延放手时间。
    function keepReadingPosition() {
        if (!readingAnchor) {
            const cell = findReadingAnchor();
            if (!cell) return;

            readingAnchor = {
                cell,
                link: getCellPostLink(cell),
                top: cell.getBoundingClientRect().top,
            };
            window.addEventListener('scroll', restoreReadingPosition, { passive: true });
            USER_SCROLL_EVENTS.forEach((type) => {
                window.addEventListener(type, releaseReadingPosition, true);
            });
        }

        clearTimeout(readingAnchorTimer);
        readingAnchorTimer = setTimeout(releaseReadingPosition, TIMING_MS.readingPositionHold);
    }

    // 设置面板

    const PANEL_SHORTCUT = 'S';
    const panelShortcutLabel = `Alt+${PANEL_SHORTCUT}`;
    const SETTING_OPTIONS = [
        ['enabled', '启用极简模式', 'X', '极简模式'],
        ['sidebar', '隐藏 Logo 和左右侧栏', 'L'],
        ['avatar', '隐藏用户头像'],
        ['media', '折叠图片和视频', 'M', '媒体折叠'],
        ['actions', '隐藏互动区域', 'A', '互动区域隐藏'],
        ['ads', '隐藏广告'],
        ['adultSpam', '隐藏黄推（成人引流）'],
        ['recommend', '隐藏推荐模块'],
        ['translate', '自动双语翻译', 'T', '自动翻译'],
        ['expand', '自动展开长推文', 'E', '自动展开'],
        ['following', '首页先看关注'],
    ];

    const settingsButton = document.createElement('button');

    settingsButton.id = 'xol-fab';
    settingsButton.textContent = '⚙';
    settingsButton.title = `X Office Lite 设置 (${panelShortcutLabel})`;
    settingsButton.setAttribute('aria-keyshortcuts', panelShortcutLabel);
    document.body.appendChild(settingsButton);

    const panel = document.createElement('section');

    panel.id = 'xol-panel';
    panel.hidden = true;

    panel.innerHTML = `
        <h2>X Office Lite <kbd aria-hidden="true">${panelShortcutLabel}</kbd></h2>
        <small>办公极简阅读模式 · V${SCRIPT_VERSION}</small>

        <div id="xol-options"></div>

        <div class="xol-row">
            <span>阅读宽度</span>
            <span id="xol-width-label"></span>
        </div>

        <input id="xol-width" type="range"
               min="${READING_WIDTH_PX.min}" max="${READING_WIDTH_PX.max}" step="${READING_WIDTH_PX.step}">

        <div class="xol-row">
            <button id="xol-init-translator">
                初始化本地翻译
            </button>
            <button id="xol-reset">恢复默认</button>
        </div>

        <div id="xol-status" class="xol-status">
            正在检查翻译环境
        </div>

    `;

    document.body.appendChild(panel);

    const settingsList = query('#xol-options', panel);
    const shortcutActions = new Map([[`Key${PANEL_SHORTCUT}`, togglePanel]]);

    for (const [key, name, shortcut, toastName = name] of SETTING_OPTIONS) {
        const label = document.createElement('label');
        const text = document.createElement('span');
        const input = document.createElement('input');

        text.textContent = name;
        input.type = 'checkbox';
        input.dataset.key = key;

        input.addEventListener('change', () => {
            config[key] = input.checked;
            applyConfig();
        });

        label.append(text);

        if (shortcut) {
            const hint = document.createElement('kbd');
            hint.textContent = `Alt+${shortcut}`;
            hint.setAttribute('aria-hidden', 'true');
            input.setAttribute('aria-keyshortcuts', hint.textContent);
            label.appendChild(hint);
            shortcutActions.set(`Key${shortcut}`, () => toggleSetting(key, toastName));
        }

        label.appendChild(input);
        settingsList.appendChild(label);
    }

    const widthSlider = query('#xol-width', panel);

    widthSlider.addEventListener('input', () => {
        config.width = Number(widthSlider.value);
        applyConfig();
    });

    query('#xol-reset', panel).addEventListener('click', () => {
        config = { ...DEFAULT_CONFIG };
        applyConfig();
        showToast('已恢复默认设置');
    });

    function togglePanel() {
        panel.hidden = !panel.hidden;
    }

    settingsButton.addEventListener('click', togglePanel);

    function applyConfig({ keepPosition = true } = {}) {
        if (keepPosition) {
            keepReadingPosition();
        }

        for (const key of [
            'sidebar',
            'avatar',
            'media',
            'actions',
            'ads',
            'recommend',
            'translate',
        ]) {
            pageRoot.classList.toggle(`xol-${key}`, Boolean(config.enabled && config[key]));
        }

        const adultSpamWasEnabled = pageRoot.classList.contains('xol-filter-adult-spam');
        const adultSpamEnabled = Boolean(config.enabled && config.adultSpam);
        pageRoot.classList.toggle('xol-filter-adult-spam', adultSpamEnabled);

        if (adultSpamWasEnabled && !adultSpamEnabled) {
            queryAll(`.${ADULT_SPAM_POST_CLASS}`).forEach((article) => {
                article.classList.remove(ADULT_SPAM_POST_CLASS);
            });
        }

        const width = Math.max(
            READING_WIDTH_PX.min,
            Math.min(READING_WIDTH_PX.max, Number(config.width) || READING_WIDTH_PX.default)
        );

        pageRoot.style.setProperty('--xol-width', `${width}px`);

        queryAll('input[data-key]', panel).forEach((input) => {
            input.checked = Boolean(config[input.dataset.key]);
        });

        widthSlider.value = width;
        query('#xol-width-label', panel).textContent = `${width}px`;

        saveConfig();
        scheduleScan();
    }

    // 操作提示及快捷键

    const toastElement = document.createElement('div');

    toastElement.id = 'xol-toast';
    toastElement.hidden = true;
    document.body.appendChild(toastElement);

    let toastTimer;

    function showToast(message) {
        clearTimeout(toastTimer);
        toastElement.textContent = message;
        toastElement.hidden = false;

        toastTimer = setTimeout(() => {
            toastElement.hidden = true;
        }, TIMING_MS.toastDuration);
    }

    function toggleSetting(key, name) {
        config[key] = !config[key];
        applyConfig();

        showToast(`${name}：${config[key] ? '开启' : '关闭'}`);
    }

    document.addEventListener(
        'keydown',
        (e) => {
            if (e.key === 'Escape') {
                panel.hidden = true;
                return;
            }

            const focused = document.activeElement;

            if (focused?.matches('input, textarea, select') || focused?.isContentEditable) {
                return;
            }

            if (!e.altKey || e.ctrlKey || e.metaKey || e.repeat) {
                return;
            }

            const action = shortcutActions.get(e.code);

            if (action) {
                e.preventDefault();
                e.stopPropagation();
                action();
            }
        },
        true
    );

    // 媒体折叠及按需显示

    const MEDIA_SELECTOR = [
        '[data-testid="tweetPhoto"]',
        '[data-testid="videoPlayer"]',
        '[data-testid="videoComponent"]',
        '[data-testid="tweetMedia"]',
        '[data-testid="video-player"]',
    ].join(',');

    const mediaButtonsByTarget = new WeakMap();

    function findMediaContainer(el, article) {
        let target = el;

        // 尝试同时折叠媒体的外层占位容器，
        // 避免隐藏图片后留下大块空白。
        for (let i = 0; i < 4; i++) {
            const parent = target.parentElement;

            if (!parent || parent === article || !article.contains(parent)) {
                break;
            }

            if (
                parent.matches('a, button, [role="button"]') ||
                parent.querySelector(
                    `${POST_TEXT_SELECTOR}, [data-testid="User-Name"], [role="group"]`
                )
            ) {
                break;
            }

            if (parent.textContent.trim()) {
                break;
            }

            target = parent;
        }

        return target;
    }

    function processMedia(article) {
        const elements = queryAll(MEDIA_SELECTOR, article);

        for (const el of elements) {
            if (el.closest('.xol-media-target')) continue;

            const target = findMediaContainer(el, article);

            if (
                !target.parentElement ||
                target.closest('.xol-media-target') ||
                query('.xol-media-target', target) ||
                mediaButtonsByTarget.has(target)
            ) {
                continue;
            }

            const button = document.createElement('button');

            button.type = 'button';
            button.className = 'xol-media-button';
            button.textContent = '▧ 媒体已隐藏 · 点击显示';

            target.classList.add('xol-media-target');
            target.before(button);

            mediaButtonsByTarget.set(target, button);

            target.querySelectorAll('video').forEach((video) => {
                video.pause();
            });

            button.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();

                const open = target.classList.toggle('xol-media-open');

                button.textContent = open ? '收起图片 / 视频' : '▧ 媒体已隐藏 · 点击显示';

                if (!open) {
                    target.querySelectorAll('video').forEach((video) => {
                        video.pause();
                    });
                }
            });
        }
    }

    // 清理失去对应媒体的折叠按钮

    function cleanMediaButtons() {
        queryAll('.xol-media-button').forEach((button) => {
            if (!button.nextElementSibling?.classList.contains('xol-media-target')) {
                button.remove();
            }
        });
    }

    // 避免已折叠的视频在后台自动播放

    document.addEventListener(
        'play',
        (e) => {
            const video = e.target;

            if (
                config.enabled &&
                config.media &&
                video instanceof HTMLVideoElement &&
                video.closest('.xol-media-target:not(.xol-media-open)')
            ) {
                video.pause();
            }
        },
        true
    );

    // 推荐内容过滤

    const RECOMMEND_TEXT =
        /^(Who to follow|You might like|Suggested for you|Recommended for you|What's happening|为你推荐|推荐关注|你可能喜欢|你可能感兴趣|关注推荐|热门话题|正在发生)$/i;

    function processRecommendations() {
        const headings = queryAll('main h2, main [role="heading"]');

        for (const heading of headings) {
            if (!RECOMMEND_TEXT.test(heading.textContent.trim())) {
                continue;
            }

            const cell = heading.closest('[data-testid="cellInnerDiv"]');

            if (cell && !query(POST_SELECTOR, cell)) {
                cell.classList.add('xol-recommend-cell');
            }
        }

        // 仅在首页隐藏推荐关注的用户卡片。
        // 避免影响搜索结果与个人主页。

        if (location.pathname === '/home') {
            queryAll('main [data-testid="UserCell"]').forEach((el) => {
                const cell = el.closest('[data-testid="cellInnerDiv"]');

                if (cell && !query(POST_SELECTOR, cell)) {
                    cell.classList.add('xol-recommend-cell');
                }
            });
        }
    }

    let homeTimelineInitialized = false;

    function preferFollowing() {
        if (homeTimelineInitialized || location.pathname !== '/home') return;

        const following = queryAll('main [role="tab"]').find((tab) =>
            /^(Following|关注|正在关注|已关注|追蹤中)$/i.test(tab.textContent.trim())
        );
        const selected = following?.getAttribute('aria-selected');
        if (selected !== 'true' && selected !== 'false') return;

        homeTimelineInitialized = true;
        if (config.following && selected === 'false') {
            following.click();
        }
    }

    // 自动展开长推文

    const expandedButtons = new WeakSet();
    const lastExpandedAtByArticle = new WeakMap();

    const EXPAND_TEXT = /^(Show more|显示更多|展开全文|显示全文|查看更多|顯示更多)$/i;

    function processExpand(article) {
        const candidates = queryAll(
            '[data-testid="tweet-text-show-more-link"], button, [role="button"]',
            article
        );

        for (const button of candidates) {
            if (expandedButtons.has(button)) continue;

            const matched =
                button.dataset.testid === 'tweet-text-show-more-link' ||
                EXPAND_TEXT.test(button.textContent.trim());

            if (!matched) continue;

            // 避免自动点击会跳转详情页的链接。
            if (button.closest('a[href]')) continue;

            if (
                !button.matches(
                    'button, [role="button"], [data-testid="tweet-text-show-more-link"]'
                )
            ) {
                continue;
            }

            expandedButtons.add(button);
            lastExpandedAtByArticle.set(article, Date.now());
            button.click();

            return true;
        }

        return false;
    }

    // 本地翻译引擎

    let translator = null;
    let translatorInitializing = false;
    let translationInProgress = false;

    const translationCache = new Map();
    const localTranslationsByTextElement = new WeakMap();
    const nativeTranslationTextByArticle = new WeakMap();

    const TRANSLATOR_OPTIONS = {
        sourceLanguage: 'en',
        targetLanguage: 'zh',
    };

    function setStatus(message) {
        query('#xol-status', panel).textContent = message;
    }

    async function initTranslator(userInitiated = false) {
        if (translator || translatorInitializing) return;

        if (!globalThis.Translator) {
            setStatus('本地翻译不可用，将使用 X 原生翻译');
            return;
        }

        translatorInitializing = true;

        try {
            const availability = await Translator.availability(TRANSLATOR_OPTIONS);

            if (availability === 'unavailable') {
                setStatus('当前设备不支持此本地语言包');
                return;
            }

            if (availability !== 'available' && !userInitiated) {
                setStatus('请点击「初始化本地翻译」下载语言包');
                return;
            }

            setStatus('正在初始化本地翻译……');

            translator = await Translator.create({
                ...TRANSLATOR_OPTIONS,

                monitor(monitor) {
                    monitor.addEventListener('downloadprogress', (e) => {
                        const percent = Math.round(e.loaded * 100);

                        setStatus(`语言包下载中：${percent}%`);
                    });
                },
            });

            setStatus('本地翻译已就绪：英语 → 简体中文');
            scheduleScan();
        } catch (error) {
            console.warn('[XOL] 翻译初始化失败', error);

            setStatus('本地翻译初始化失败，使用 X 原生翻译');
        } finally {
            translatorInitializing = false;
        }
    }

    query('#xol-init-translator', panel).addEventListener('click', () => {
        if (translator) {
            showToast('本地翻译已经就绪');
        } else {
            initTranslator(true);
        }
    });

    function isEnglish(el, text) {
        const lang = (
            el.getAttribute('lang') ||
            el.closest('[lang]')?.getAttribute('lang') ||
            ''
        ).toLowerCase();

        if (/^zh(?:-|$)/.test(lang)) return false;
        if (/^en(?:-|$)/.test(lang)) return true;

        // 没有语种标记时，使用简单文本特征判断。
        if (lang && lang !== 'und') return false;

        const letters = (text.match(/[a-z]/gi) || []).length;
        const chinese = (text.match(/[\u3400-\u9fff]/g) || []).length;

        return letters >= 8 && chinese < letters * 0.15;
    }

    function renderTranslation(el, original, translated) {
        if (
            !el.isConnected ||
            el.textContent.trim() !== original ||
            !translated ||
            translated.trim() === original
        ) {
            return;
        }

        let record = localTranslationsByTextElement.get(el);

        if (!record?.node?.isConnected) {
            const node = document.createElement('div');

            node.className = 'xol-translation';
            node.lang = 'zh-CN';

            el.after(node);

            record = { node, original };
            localTranslationsByTextElement.set(el, record);
        }

        record.original = original;
        record.node.textContent = translated;
    }

    async function translateLocal(el, text) {
        if (translationInProgress || !translator) return;

        translationInProgress = true;

        try {
            let result = translationCache.get(text);

            if (!result) {
                result = await translator.translate(text);

                translationCache.set(text, result);

                // 限制缓存容量，避免长期浏览导致内存增长。
                if (translationCache.size > TRANSLATION_CACHE_LIMIT) {
                    translationCache.delete(translationCache.keys().next().value);
                }
            }

            if (config.enabled && config.translate) {
                renderTranslation(el, text, result);
            }
        } catch (error) {
            console.warn('[XOL] 本地翻译失败', error);

            try {
                translator?.destroy();
            } catch {}

            translator = null;
            setStatus('本地翻译异常，切换至 X 原生翻译');
        } finally {
            translationInProgress = false;
            scheduleScan();
        }
    }

    // X 原生翻译与翻译调度

    const NATIVE_TRANSLATE_TEXT =
        /^(Translate post|Translate Tweet|Show translation|翻译帖子|翻译推文|翻译贴文|显示翻译|查看翻译|翻譯貼文|顯示翻譯)$/i;

    const SHOW_ORIGINAL_TEXT = /^(Show original|显示原文|顯示原文|查看原文)$/i;

    let lastNativeTranslationClickAt = 0;

    // 用户手动切回原文的帖子不再自动翻译。
    // 按推文 ID 记录，X 重建帖子节点或进入详情页后仍然有效。
    const originalPreferredPostIds = new Set();
    const originalPreferredArticles = new WeakSet();

    function getPostId(article) {
        const href = query('a[href*="/status/"] time', article)?.closest('a')?.getAttribute('href');

        return href?.match(/\/status\/(\d+)/)?.[1] || null;
    }

    function prefersOriginal(article) {
        const id = getPostId(article);

        return id ? originalPreferredPostIds.has(id) : originalPreferredArticles.has(article);
    }

    document.addEventListener(
        'click',
        (event) => {
            // 只处理用户的真实点击，忽略脚本自身触发的点击。
            if (!event.isTrusted || !(event.target instanceof Element)) return;

            const button = event.target.closest('button, [role="button"]');

            if (!button) return;

            const text = button.textContent.trim();
            const label = button.getAttribute('aria-label') || '';

            if (!SHOW_ORIGINAL_TEXT.test(text) && !SHOW_ORIGINAL_TEXT.test(label)) return;

            const article = button.closest(POST_SELECTOR);

            if (!article) return;

            const id = getPostId(article);

            if (id) {
                originalPreferredPostIds.add(id);
            } else {
                originalPreferredArticles.add(article);
            }
        },
        true
    );

    function processNativeTranslation(article, original) {
        if (Date.now() - lastNativeTranslationClickAt < TIMING_MS.nativeTranslationCooldown) {
            return;
        }

        if (prefersOriginal(article)) return;

        if (nativeTranslationTextByArticle.get(article) === original) {
            return;
        }

        const candidates = queryAll('button, [role="button"], [aria-label]', article);

        const button = candidates.find((el) => {
            const text = el.textContent.trim();
            const label = el.getAttribute('aria-label') || '';

            return NATIVE_TRANSLATE_TEXT.test(text) || NATIVE_TRANSLATE_TEXT.test(label);
        });

        if (!button) return;

        const target = button.closest('button, [role="button"]');

        if (!target || target.closest('a[href]')) return;

        nativeTranslationTextByArticle.set(article, original);
        lastNativeTranslationClickAt = Date.now();

        target.click();
    }

    function processTranslation(article) {
        // 优先处理主推文正文。

        const el = query(POST_TEXT_SELECTOR, article);

        if (!el) return;

        const text = el.textContent.trim();

        if (text.length < 8) return;

        if (/^zh(?:-|$)/i.test(el.lang)) return;

        const record = localTranslationsByTextElement.get(el);

        if (record && record.original === text && record.node.isConnected) {
            return;
        }

        if (record?.node) {
            record.node.remove();
            localTranslationsByTextElement.delete(el);
        }

        // 自动展开后稍等正文更新，再开始翻译。
        if (
            Date.now() - (lastExpandedAtByArticle.get(article) || 0) <
            TIMING_MS.expansionSettleTime
        ) {
            return;
        }

        if (nativeTranslationTextByArticle.get(article) === text) {
            return;
        }

        if (translator && isEnglish(el, text)) {
            if (translationCache.has(text)) {
                renderTranslation(el, text, translationCache.get(text));
            } else if (!translationInProgress) {
                translateLocal(el, text);
            }

            return;
        }

        processNativeTranslation(article, text);
    }

    // 成人引流过滤

    const ADULT_CONTENT_CUE =
        /(?:成人|色情)(?:内容|內容|视频|視頻|影片|资源|資源)|[约約]炮|裸聊|\b(?:onlyfans|fansly|porn(?:ography)?|nsfw|nudes)\b/i;
    const ADULT_PROMOTION_CUES = [
        /(?:[点點][击擊]|戳|[进進]|看)(?:我的?)?(?:主[页頁]|[简簡]介|置[顶頂])|(?:主[页頁]|[简簡]介|置[顶頂])(?:的|有)?(?:[链鏈][接結]|連結|入口)|(?:私[信訊]|私聊|加)我/,
        /\b(?:link in (?:my )?bio|dm me for|watch (?:the )?full (?:video|clip)|(?:subscribe to|check out) my (?:onlyfans|fansly))\b/i,
    ];

    function isAdultSpam(article) {
        const postText = query(POST_TEXT_SELECTOR, article);

        // 仅用主帖正文判断，避免把引用卡片的正文归到发帖人名下。
        if (
            !postText ||
            postText.closest(POST_SELECTOR) !== article ||
            article.contains(postText.closest('[role="link"]'))
        ) {
            return false;
        }

        const text = postText.textContent
            .normalize('NFKC')
            .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
            .replace(/\s+/g, ' ');

        return ADULT_CONTENT_CUE.test(text) && ADULT_PROMOTION_CUES.some((cue) => cue.test(text));
    }

    // 动态页面处理

    function isNearViewport(el, margin = VIEWPORT_MARGIN_PX) {
        const rect = el.getBoundingClientRect();

        return rect.height > 0 && rect.bottom >= -margin && rect.top <= window.innerHeight + margin;
    }

    let scanTimer = null;

    function scheduleScan() {
        if (scanTimer !== null) return;

        scanTimer = setTimeout(() => {
            scanTimer = null;
            scan();
        }, TIMING_MS.scanDelay);
    }

    function scan() {
        if (!config.enabled || document.hidden) return;

        if (config.sidebar) {
            mountTopNavigation();
        }

        preferFollowing();

        if (config.recommend) {
            processRecommendations();
        }

        const articles = queryAll(POST_SELECTOR);

        for (const article of articles) {
            // 隐藏后的帖子没有可视矩形，先复查以兼容被 X 复用的节点。
            if (config.adultSpam && article.classList.contains(ADULT_SPAM_POST_CLASS)) {
                if (isAdultSpam(article)) continue;
                article.classList.remove(ADULT_SPAM_POST_CLASS);
            }

            if (!isNearViewport(article)) continue;

            if (config.ads && article.closest('[data-testid="placementTracking"]')) {
                continue;
            }

            if (config.adultSpam && isAdultSpam(article)) {
                article.classList.add(ADULT_SPAM_POST_CLASS);
                continue;
            }

            if (config.media) {
                processMedia(article);
            }

            if (config.expand && processExpand(article)) {
                continue;
            }

            if (config.translate) {
                processTranslation(article);
            }
        }

        if (config.media) {
            cleanMediaButtons();
        }
    }

    const observer = new MutationObserver((records) => {
        // X 是 SPA，无限滚动会持续加载新 DOM。
        // 将多次变化合并成一次扫描。

        const relevant = records.some((record) => {
            const el = record.target.nodeType === 1 ? record.target : record.target.parentElement;

            return !el?.closest('#xol-panel, #xol-toast, .xol-translation');
        });

        if (relevant) scheduleScan();
    });

    observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
    });

    window.addEventListener('scroll', scheduleScan, {
        passive: true,
    });

    window.addEventListener('resize', scheduleScan);

    document.addEventListener('visibilitychange', scheduleScan);

    // 低频补偿扫描，处理异步更新及 SPA 路由变化。
    setInterval(() => {
        if (!document.hidden && config.enabled) {
            scheduleScan();
        }
    }, TIMING_MS.fallbackScanInterval);

    // 初始化

    // 启动时不锁位置，以免干扰浏览器或 X 自己恢复滚动位置。
    applyConfig({ keepPosition: false });
    initTranslator();
    scheduleScan();

    console.info(`[X Office Lite] V${SCRIPT_VERSION} 已启动`);
})();
