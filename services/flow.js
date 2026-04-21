const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const FLOW_URL = 'https://labs.google/fx/vi/tools/flow';
const SHORT_WAIT_MS = 600;
const MOUSE_ANIMATION_SETTLE_MS = 90;
const MOUSE_ANIMATION_APPROACH_STEPS = 8;
const MOUSE_ANIMATION_TARGET_STEPS = 18;
const GENERATE_SUBMISSION_TIMEOUT_MS = 45000;
const VIDEO_WAIT_TIMEOUT_MS = 7 * 60 * 1000;
const SYSTEM_BROWSER_CHANNELS = [
    {
        channel: 'chrome',
        paths: [
            'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
            'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
        ]
    },
    {
        channel: 'msedge',
        paths: [
            'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
            'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
    }
];

const PATTERNS = {
    signIn: [/sign in/i, /dang nhap/i, /đăng nhập/i],
    newProject: [/new project/i, /create project/i, /du an moi/i, /d\u1ef1 \u00e1n m\u1edbi/i, /project moi/i, /d盻ｱ ﾃ｡n m盻嬖/i],
    settings: [/settings/i, /tuy chon/i, /tùy chọn/i, /cai dat/i, /cài đặt/i],
    createAction: [/^create$/i, /^tao$/i, /^tạo$/i],
    video: [/video$/i, /tạo video/i, /videocam Video/i],
    image: [/hinh anh$/i, /hình ảnh$/i, /image/i],
    frames: [/^frames$/i, /^khung hinh$/i, /^khung hình$/i],
    ingredients: [/^ingredients?$/i, /^assets?$/i, /^components?$/i, /^thanh phan$/i, /^thành phần$/i],
    startFrame: [/add start frame/i, /start frame/i, /khung bat dau/i, /khung bắt đầu/i, /^bat dau$/i, /^bắt đầu$/i],
    endFrame: [/add end frame/i, /end frame/i, /khung ket thuc/i, /khung kết thúc/i, /^ket thuc$/i, /^kết thúc$/i],
    uploadImage: [/upload image/i, /from device/i, /from your device/i, /tai hinh anh len/i, /tải hình ảnh lên/i],
    addImage: [/add image/i, /add images/i, /reference image/i, /uploaded image/i, /them hinh anh/i, /thêm hình ảnh/i, /them anh/i, /thêm ảnh/i],
    addAction: [/^add$/i, /^plus$/i, /^them$/i, /^thêm$/i],
    voice: [/^voice$/i, /^giong noi$/i, /^giọng nói$/i, /^giong$/i, /^giọng$/i],
    generate: [/^generate$/i, /^send$/i, /^tao$/i, /^tạo$/i],
    more: [/^more$/i, /^them$/i, /^thêm$/i, /more options/i],
    download: [/^download$/i, /^tai xuong$/i, /^tải xuống$/i],
    aspect16x9: [/16\s*[:x]\s*9/i],
    aspect9x16: [/9\s*[:x]\s*16/i],
    output1: [/^x1$/i, /^1$/, /1 output/i, /1 video/i],
    output2: [/^x2$/i, /^2$/, /2 outputs/i, /2 videos/i],
    output3: [/^x3$/i, /^3$/, /3 outputs/i, /3 videos/i],
    output4: [/^x4$/i, /^4$/, /4 outputs/i, /4 videos/i],
    modelLite: [/veo\s*3(\.1)?\s*-?\s*lite/i],
    modelFast: [/veo\s*3(\.1)?\s*-?\s*fast/i],
    modelQuality: [/veo\s*3(\.1)?\s*-?\s*quality/i]
};

class FlowService {
    getModelPatterns(model) {
        if (model === 'veo3-lite') {
            return PATTERNS.modelLite;
        }

        if (model === 'veo3-quality') {
            return PATTERNS.modelQuality;
        }

        return PATTERNS.modelFast;
    }

    async launchBrowser({ headless }) {
        return await chromium.launch({
            ...this.getPreferredLaunchOptions(),
            headless,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled'
            ]
        });
    }

    async createContext(browser, cookies) {
        const context = await browser.newContext({
            viewport: { width: 1440, height: 960 },
            acceptDownloads: true,
            userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
        });

        if (Array.isArray(cookies) && cookies.length > 0) {
            await context.addCookies(
                cookies.map((cookie) => ({
                    name: cookie.name,
                    value: cookie.value,
                    domain: cookie.domain || '.google.com',
                    path: cookie.path || '/',
                    secure: cookie.secure !== false,
                    httpOnly: cookie.httpOnly === true
                }))
            );
        }
        return context;
    }

    async launchSession({ cookies, headless }) {
        const browser = await this.launchBrowser({ headless });
        const context = await this.createContext(browser, cookies);
        return { browser, context };
    }

    getPreferredLaunchOptions() {
        for (const candidate of SYSTEM_BROWSER_CHANNELS) {
            if (candidate.paths.some((browserPath) => fs.existsSync(browserPath))) {
                return { channel: candidate.channel };
            }
        }

        return {};
    }

    async cleanupSession(session) {
        if (!session) {
            return;
        }

        try {
            await session.context?.close();
        } catch (_error) {}

        try {
            await session.browser?.close();
        } catch (_error) {}
    }

    async generateVideo({
        prompt,
        settings = {},
        cookies,
        firstFramePath,
        lastFramePath,
        assetFramePath,
        voiceName,
        debugDir,
        onProgress,
        browser: sharedBrowser
    }) {
        let browser = sharedBrowser;
        let context = null;
        let isShared = !!sharedBrowser;

        if (!browser) {
            browser = await this.launchBrowser({ headless: !settings.debugMode });
        }
        
        context = await this.createContext(browser, cookies);
        const page = await context.newPage();
        const expectedOutputs = Math.min(4, Math.max(1, Number.parseInt(settings.quantity, 10) || 1));

        try {
            onProgress?.(5);
            await this.openFlowWorkspace(page);
            await this.assertAuthenticated(page);

            onProgress?.(12);
            await this.tryClickAny(page, PATTERNS.newProject, { optional: true });
            await this.waitForProjectComposer(page);

            onProgress?.(18);
            await this.openVideoComposer(page, settings);

            if (firstFramePath || lastFramePath) {
                await this.ensurePromptMode(page, PATTERNS.frames, { optional: true });
            }

            if (firstFramePath) {
                onProgress?.(25);
                await this.uploadFrame(page, firstFramePath, 'start');
            }

            if (lastFramePath) {
                onProgress?.(32);
                await this.uploadFrame(page, lastFramePath, 'end');
            }

            if (assetFramePath) {
                onProgress?.(36);
                await this.uploadAssetReference(page, assetFramePath);
            }

            if (voiceName) {
                onProgress?.(39);
                try {
                    await this.selectVoice(page, voiceName);
                } catch (_error) {
                    await this.captureDebugArtifacts(page, debugDir, 'voice-selection');
                }
            }

            onProgress?.(42);
            await this.fillPrompt(page, prompt, voiceName);
            await this.applyVideoPreferences(page, settings);

            await this.prepareCaptcha(page);

            onProgress?.(50);
            await this.clickGenerate(page);
            const flowProjectUrl = page.url();
            const videos = await this.waitForAndCollectVideos(page, expectedOutputs, debugDir, onProgress);
            onProgress?.(100);

            return { success: true, videos, flowProjectUrl };
        } catch (error) {
            await this.captureDebugArtifacts(page, debugDir, 'failure');
            return { success: false, error: error.message };
        } finally {
            await context?.close().catch(() => {});
            if (!isShared) {
                await browser?.close().catch(() => {});
            }
        }
    }

    async createSharedProject({ cookies, settings = {}, debugDir, browser: sharedBrowser, keepSession = false }) {
        let browser = sharedBrowser;
        let context = null;
        let isShared = !!sharedBrowser;

        if (!browser) {
            browser = await this.launchBrowser({ headless: !settings.debugMode });
        }

        context = await this.createContext(browser, cookies);
        const page = await context.newPage();

        try {
            await this.openFlowWorkspace(page);
            await this.assertAuthenticated(page);
            await this.tryClickAny(page, PATTERNS.newProject, { optional: true });
            await this.waitForProjectComposer(page);
            await this.openVideoComposer(page, settings);

            return {
                success: true,
                flowProjectUrl: page.url(),
                context: keepSession ? context : null,
                page: keepSession ? page : null
            };
        } catch (error) {
            await this.captureDebugArtifacts(page, debugDir, 'shared-project-init-failure');
            return { success: false, error: error.message };
        } finally {
            if (!keepSession) {
                await context?.close().catch(() => {});
                if (!isShared) {
                    await browser?.close().catch(() => {});
                }
            }
        }
    }

    async generateVideoInSharedPage({
        page,
        prompt,
        settings = {},
        firstFramePath,
        lastFramePath,
        assetFramePath,
        voiceName,
        trackingId,
        debugDir,
        onProgress
    }) {
        if (!page) {
            throw new Error('Khong co shared Flow page de xu ly scene.');
        }

        const expectedOutputs = Math.min(4, Math.max(1, Number.parseInt(settings.quantity, 10) || 1));

        try {
            const beforeSources = await this.getVisibleVideoSources(page);
            const submission = await this.submitVideoInSharedPage({
                page,
                prompt,
                settings,
                firstFramePath,
                lastFramePath,
                assetFramePath,
                voiceName,
                trackingId,
                debugDir,
                onProgress
            });

            if (!submission.success) {
                throw new Error(submission.error || 'Khong the submit video trong shared Flow project.');
            }

            const videos = await this.waitForAndCollectNewVideos(page, beforeSources, expectedOutputs, debugDir, onProgress);
            onProgress?.(100);

            return { success: true, videos, flowProjectUrl: page.url() };
        } catch (error) {
            await this.captureDebugArtifacts(page, debugDir, `shared-project-failure-${trackingId || 'scene'}`);
            return { success: false, error: error.message };
        }
    }

    async submitVideoInSharedPage({
        page,
        prompt,
        settings = {},
        firstFramePath,
        lastFramePath,
        assetFramePath,
        voiceName,
        trackingId,
        debugDir,
        onProgress
    }) {
        if (!page) {
            throw new Error('Khong co shared Flow page de submit scene.');
        }

        try {
            onProgress?.(5);
            await this.ensureSharedProjectReady(page, settings);

            if (firstFramePath || lastFramePath) {
                await this.ensurePromptMode(page, PATTERNS.frames, { optional: true });
            }

            if (firstFramePath) {
                onProgress?.(22);
                await this.uploadFrame(page, firstFramePath, 'start');
            }

            if (lastFramePath) {
                onProgress?.(30);
                await this.uploadFrame(page, lastFramePath, 'end');
            }

            if (assetFramePath) {
                onProgress?.(36);
                await this.uploadAssetReference(page, assetFramePath);
            }

            if (voiceName) {
                onProgress?.(40);
                try {
                    await this.selectVoice(page, voiceName);
                } catch (_error) {
                    await this.captureDebugArtifacts(page, debugDir, `voice-selection-${trackingId || 'shared'}`);
                }
            }

            onProgress?.(45);
            await this.fillPrompt(page, prompt, voiceName);
            await this.applyVideoPreferences(page, settings);
            await this.prepareCaptcha(page);

            onProgress?.(52);
            const submission = await this.clickGenerate(page);
            onProgress?.(60);

            return {
                success: true,
                flowProjectUrl: page.url(),
                submission
            };
        } catch (error) {
            await this.captureDebugArtifacts(page, debugDir, `shared-project-submit-failure-${trackingId || 'scene'}`);
            return { success: false, error: error.message };
        }
    }

    async generateVideoInProject({
        flowProjectUrl,
        prompt,
        settings = {},
        cookies,
        firstFramePath,
        lastFramePath,
        assetFramePath,
        voiceName,
        trackingId,
        debugDir,
        onProgress,
        browser: sharedBrowser
    }) {
        if (!flowProjectUrl) {
            throw new Error('Khong co shared Flow project de xu ly scene.');
        }

        let browser = sharedBrowser;
        let context = null;
        let isShared = !!sharedBrowser;

        if (!browser) {
            browser = await this.launchBrowser({ headless: !settings.debugMode });
        }

        context = await this.createContext(browser, cookies);
        const page = await context.newPage();
        const expectedOutputs = Math.min(4, Math.max(1, Number.parseInt(settings.quantity, 10) || 1));

        try {
            onProgress?.(5);
            await page.goto(flowProjectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
            await this.assertAuthenticated(page);
            await this.ensureSharedProjectReady(page, settings);

            const beforeSources = await this.getVisibleVideoSources(page);

            if (firstFramePath || lastFramePath) {
                await this.ensurePromptMode(page, PATTERNS.frames, { optional: true });
            }

            if (firstFramePath) {
                onProgress?.(22);
                await this.uploadFrame(page, firstFramePath, 'start');
            }

            if (lastFramePath) {
                onProgress?.(30);
                await this.uploadFrame(page, lastFramePath, 'end');
            }

            if (assetFramePath) {
                onProgress?.(36);
                await this.uploadAssetReference(page, assetFramePath);
            }

            if (voiceName) {
                onProgress?.(40);
                try {
                    await this.selectVoice(page, voiceName);
                } catch (_error) {
                    await this.captureDebugArtifacts(page, debugDir, `voice-selection-${trackingId || 'shared'}`);
                }
            }

            onProgress?.(45);
            await this.fillPrompt(page, prompt, voiceName);
            await this.applyVideoPreferences(page, settings);
            await this.prepareCaptcha(page);

            onProgress?.(52);
            await this.clickGenerate(page);
            const videos = await this.waitForAndCollectNewVideos(page, beforeSources, expectedOutputs, debugDir, onProgress);
            onProgress?.(100);

            return { success: true, videos, flowProjectUrl };
        } catch (error) {
            await this.captureDebugArtifacts(page, debugDir, `shared-project-failure-${trackingId || 'scene'}`);
            return { success: false, error: error.message };
        } finally {
            await context?.close().catch(() => {});
            if (!isShared) {
                await browser?.close().catch(() => {});
            }
        }
    }

    async ensureSharedProjectReady(page, settings = {}) {
        const immediateGenerate = await this.findGenerateButton(page);
        if (immediateGenerate) {
            return true;
        }

        const strictComposerReady = await this.waitForProjectComposer(page).then(() => true).catch(() => false);
        if (strictComposerReady) {
            await this.openVideoComposer(page, settings).catch(() => {});
            return true;
        }

        await this.openVideoComposer(page, settings).catch(() => {});

        const generateAfterOpen = await this.findGenerateButton(page);
        if (generateAfterOpen) {
            return true;
        }

        const promptVisible = await this.findVisiblePromptInput(page);
        if (promptVisible) {
            return true;
        }

        if (/\/project\//i.test(page.url()) || /tools\/flow\/project\//i.test(page.url())) {
            return true;
        }

        throw new Error('Khong mo duoc shared Flow project o trang composer.');
    }

    async resyncVideo({ cookies, flowProjectUrl, expectedOutputs, debugDir, onProgress, browser: sharedBrowser }) {
        if (!flowProjectUrl) {
            throw new Error('Không có link Project để đồng bộ lại.');
        }

        let browser = sharedBrowser;
        let context = null;
        let isShared = !!sharedBrowser;

        if (!browser) {
            browser = await this.launchBrowser({ headless: true });
        }
        
        context = await this.createContext(browser, cookies);
        const page = await context.newPage();

        try {
            onProgress?.(10);
            await page.goto(flowProjectUrl, { waitUntil: 'domcontentloaded', timeout: 60000 });
            await this.assertAuthenticated(page);
            
            onProgress?.(30);
            await page.waitForTimeout(2000);
            
            const videos = await this.waitForAndCollectVideos(page, expectedOutputs, debugDir, onProgress);
            onProgress?.(100);

            return { success: true, videos, flowProjectUrl };
        } catch (error) {
            return { success: false, error: error.message };
        } finally {
            await context?.close().catch(() => {});
            if (!isShared) {
                await browser?.close().catch(() => {});
            }
        }
    }

    async getAccountInfo(cookies) {
        const session = await this.launchSession({ cookies, headless: true });
        try {
            return await this.fetchAccountInfoFromContext(session.context, cookies);
        } finally {
            await this.cleanupSession(session);
        }
    }

    async getMultipleAccountsInfo(cookieGroups) {
        const browser = await chromium.launch({
            ...this.getPreferredLaunchOptions(),
            headless: true,
            args: [
                '--no-sandbox',
                '--disable-setuid-sandbox',
                '--disable-blink-features=AutomationControlled'
            ]
        });

        try {
            const results = await Promise.all(
                cookieGroups.map(async (cookies) => {
                    const context = await browser.newContext({
                        viewport: { width: 1440, height: 960 },
                        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
                    });

                    if (Array.isArray(cookies) && cookies.length > 0) {
                        await context.addCookies(
                            cookies.map((cookie) => ({
                                name: cookie.name,
                                value: cookie.value,
                                domain: cookie.domain || '.google.com',
                                path: cookie.path || '/',
                                secure: cookie.secure !== false,
                                httpOnly: cookie.httpOnly === true
                            }))
                        );
                    }

                    try {
                        return await this.fetchAccountInfoFromContext(context, cookies);
                    } catch (error) {
                        return { success: false, error: error.message };
                    } finally {
                        await context.close().catch(() => {});
                    }
                })
            );

            return results;
        } finally {
            await browser.close().catch(() => {});
        }
    }

    async fetchAccountInfoFromContext(context, cookies) {
        try {
            const page = await context.newPage();
            const creditsPromise = this.waitForCreditsResponse(page, 8000);
            await this.openFlowWorkspace(page, true);
            await this.waitForAccountShell(page);
            await this.assertAuthenticated(page);

            const visibleText = await page.locator('body').evaluate((node) => node.innerText || '').catch(() => '');
            const ariaLabels = await page.locator('[aria-label]').evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute('aria-label') || '').filter(Boolean)
            ).catch(() => []);
            const titleTexts = await page.locator('[title]').evaluateAll((nodes) =>
                nodes.map((node) => node.getAttribute('title') || '').filter(Boolean)
            ).catch(() => []);
            const nextDataText = await page.locator('#__NEXT_DATA__').textContent().catch(() => '');
            const sessionUser = this.extractSessionUserFromNextData(nextDataText);

            let name = sessionUser?.name || null;
            let email = sessionUser?.email || null;
            const attributesText = [...ariaLabels, ...titleTexts];

            if (!name || !email) {
                for (const attr of attributesText) {
                    if (String(attr).toLowerCase().includes('legal-notices')) continue;
                    const accountMatch = String(attr).match(/(?:Google Account|Tài khoản Google)[^\w]*([^(]+?)\s*\(([^@\s]+@[^)\s]+)\)/i);
                    if (accountMatch) {
                        name = name || accountMatch[1].trim();
                        email = email || accountMatch[2].trim();
                        break;
                    }
                }
            }

            if (!email) {
                for (const attr of attributesText) {
                    if (String(attr).toLowerCase().includes('legal-notices')) continue;
                    const emailMatch = String(attr).match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
                    if (emailMatch) {
                        email = emailMatch[0];
                        name = this.extractAccountName(attr, email);
                        if (name) break;
                    }
                }
            }

            if (!email) {
                const textWithoutLegal = String(visibleText).replace(/legal-notices@google\.com/gi, '');
                const emailMatch = textWithoutLegal.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
                if (emailMatch) {
                    email = emailMatch[0];
                    name = this.extractAccountName(textWithoutLegal, email);
                }
            }

            if (!email) email = this.extractEmailFromCookies(cookies);
            if (!name && email) name = email;

            const inlineTier = await this.extractVisibleTier(page, visibleText, attributesText);
            const inlineCredits = await creditsPromise || this.extractVisibleCredits(visibleText, attributesText);
            const profileInfo = (!inlineTier || !inlineCredits)
                ? await this.extractAccountInfoFromProfileMenu(page)
                : null;

            const tier = inlineTier || profileInfo?.tier || null;
            const credits = inlineCredits || profileInfo?.credits || null;

            return { success: true, name: name || email || null, email, tier, credits };
        } catch (error) {
            return { success: false, error: error.message };
        }
    }

    async waitForCreditsResponse(page, timeoutMs = 15000) {
        const response = await page.waitForResponse(
            (candidate) => /aisandbox-pa\.googleapis\.com\/v1\/credits/i.test(candidate.url()),
            { timeout: timeoutMs }
        ).catch(() => null);

        if (!response) {
            return null;
        }

        try {
            if (!response.ok()) {
                return null;
            }

            const payload = await response.json().catch(() => null);
            return this.extractCreditsValue(payload);
        } catch (_error) {}

        return null;
    }

    async extractVisibleTier(page, visibleText = '', attributesText = []) {
        const candidates = [
            page.getByRole('button', { name: /^(PRO|ULTRA)$/i }).first(),
            page.getByText(/^(PRO|ULTRA)$/i).first(),
            page.locator('button').filter({ hasText: /^(PRO|ULTRA)$/i }).first()
        ];

        for (const candidate of candidates) {
            if (!await this.isLocatorVisible(candidate)) {
                continue;
            }

            const label = (await this.getLocatorText(candidate)).trim().toUpperCase();
            if (label === 'PRO' || label === 'ULTRA') {
                return label;
            }
        }

        const textPool = [
            ...attributesText,
            ...String(visibleText || '').split(/\r?\n/)
        ];

        for (const rawText of textPool) {
            const normalized = String(rawText || '').replace(/\s+/g, ' ').trim().toUpperCase();
            if (!normalized) {
                continue;
            }

            const extractedTier = this.extractTierFromText(normalized);
            if (extractedTier) {
                return extractedTier;
            }
        }

        return null;
    }

    extractVisibleCredits(visibleText = '', attributesText = []) {
        const textPool = [...attributesText, String(visibleText || '')];
        const patterns = [
            /\b([\d.,]+)\s*(?:AI\s+)?credits?\b/i,
            /\b([\d.,]+)\s*t[ií]n d(?:ụ|u)ng\b/i,
            /\bcredits?\s*[:=-]?\s*([\d.,]+)/i,
            /\bt[ií]n d(?:ụ|u)ng\s*[:=-]?\s*([\d.,]+)/i
        ];

        for (const text of textPool) {
            const normalized = String(text || '').replace(/\s+/g, ' ').trim();
            if (!normalized) {
                continue;
            }

            for (const pattern of patterns) {
                const match = normalized.match(pattern);
                if (match?.[1]) {
                    return match[1];
                }
            }

            const monthlyMatch = normalized.match(/\b([\d.,]+)\s*monthly credits?\b/i);
            if (monthlyMatch?.[1]) {
                return monthlyMatch[1];
            }

            const generationMatch = normalized.match(/\b([\d.,]+)\s*generations?\b/i);
            if (generationMatch?.[1]) {
                return generationMatch[1];
            }
        }

        return null;
    }

    extractTierFromText(text) {
        const normalized = String(text || '').replace(/\s+/g, ' ').trim().toUpperCase();
        if (!normalized) {
            return null;
        }

        const directMatch = normalized.match(/\b(PRO|ULTRA)\b/);
        if (directMatch) {
            return directMatch[1];
        }

        if (/\b(?:GOOGLE\s+)?AI\s+PRO\b/.test(normalized)) {
            return 'PRO';
        }

        if (/\b(?:GOOGLE\s+)?AI\s+ULTRA\b/.test(normalized)) {
            return 'ULTRA';
        }

        return null;
    }

    extractCreditsValue(payload) {
        if (!payload || typeof payload !== 'object') {
            return null;
        }

        const queue = [payload];
        const visited = new Set();
        const prioritizedKeys = [
            'credits',
            'remainingCredits',
            'remaining_credits',
            'creditCount',
            'credit_count',
            'monthlyCredits',
            'monthly_credits'
        ];

        while (queue.length > 0) {
            const current = queue.shift();
            if (!current || typeof current !== 'object' || visited.has(current)) {
                continue;
            }

            visited.add(current);

            for (const key of prioritizedKeys) {
                if (!(key in current)) {
                    continue;
                }

                const parsed = this.normalizeCreditsValue(current[key]);
                if (parsed !== null) {
                    return parsed;
                }
            }

            for (const [key, value] of Object.entries(current)) {
                if (typeof value === 'object' && value !== null) {
                    queue.push(value);
                    continue;
                }

                if (!/credit/i.test(key)) {
                    continue;
                }

                const parsed = this.normalizeCreditsValue(value);
                if (parsed !== null) {
                    return parsed;
                }
            }
        }

        return null;
    }

    normalizeCreditsValue(value) {
        if (typeof value === 'number' && Number.isFinite(value)) {
            return String(value);
        }

        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (!trimmed) {
                return null;
            }

            const numericMatch = trimmed.match(/[\d.,]+/);
            return numericMatch ? numericMatch[0] : trimmed;
        }

        return null;
    }

    extractSessionUserFromNextData(nextDataText) {
        if (!nextDataText) {
            return null;
        }

        try {
            const parsed = JSON.parse(nextDataText);
            const user = parsed?.props?.pageProps?.session?.user;
            if (!user) {
                return null;
            }

            return {
                name: typeof user.name === 'string' ? user.name.trim() : null,
                email: typeof user.email === 'string' ? user.email.trim() : null
            };
        } catch (_error) {
            return null;
        }
    }

    extractEmailFromCookies(cookies) {
        if (!Array.isArray(cookies)) {
            return null;
        }

        const emailCookie = cookies.find((cookie) => cookie?.name === 'email' || cookie?.name === 'EMAIL');
        if (!emailCookie?.value) {
            return null;
        }

        try {
            return decodeURIComponent(String(emailCookie.value)).replace(/^"+|"+$/g, '').trim() || null;
        } catch (_error) {
            return String(emailCookie.value).replace(/^"+|"+$/g, '').trim() || null;
        }
    }

    extractAccountName(profileText, email) {
        const normalized = String(profileText || '').replace(/\s+/g, ' ').trim();
        if (!normalized) {
            return null;
        }

        const patterns = [
            /(?:Google Account|Tài khoản Google)[\s:,-]*([^<(,\n]{2,40})/i,
            /([^<(,\n]{2,40})\s*[<(]\s*[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/i
        ];

        for (const pattern of patterns) {
            const match = normalized.match(pattern);
            if (!match?.[1]) {
                continue;
            }

            const candidate = match[1].trim();
            if (
                candidate &&
                (!email || candidate.toLowerCase() !== email.toLowerCase()) &&
                !candidate.toLowerCase().includes('cua ban') &&
                !candidate.toLowerCase().includes('của bạn') &&
                candidate.length > 1
            ) {
                return candidate;
            }
        }

        return null;
    }

    async openFlowWorkspace(page, fastMode = false) {
        await page.goto(FLOW_URL, {
            waitUntil: 'domcontentloaded',
            timeout: fastMode ? 15000 : 60000
        });

        if (!fastMode) {
            await page.waitForLoadState('networkidle', { timeout: 30000 }).catch(() => {});
            await page.waitForTimeout(1000);
        } else {
            await page.waitForTimeout(300);
        }
    }

    async waitForAccountShell(page) {
        const readySignals = [
            page.getByRole('button', { name: PATTERNS.newProject[0] }).first(),
            page.getByRole('button', { name: /^(PRO|ULTRA)$/i }).first(),
            page.locator('button').filter({ hasText: /^(PRO|ULTRA)$/i }).first()
        ];

        for (const locator of readySignals) {
            if (await locator.waitFor({ state: 'visible', timeout: 4000 }).then(() => true).catch(() => false)) {
                return true;
            }
        }

        await page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
        await page.waitForTimeout(500);
        return false;
    }

    async extractAccountInfoFromProfileMenu(page) {
        const profileButton = await this.findProfileButton(page);
        if (!profileButton) {
            return null;
        }

        const opened = await this.openProfileMenu(page, profileButton);
        if (!opened) {
            return null;
        }

        await page.waitForTimeout(500);

        const profileText = await this.readProfileSurfaceText(page);
        await this.closeProfileMenu(page);

        if (!profileText) {
            return null;
        }

        return {
            tier: this.extractTierFromText(profileText),
            credits: this.extractVisibleCredits(profileText)
        };
    }

    async findProfileButton(page) {
        const candidates = [
            page.locator('button').filter({ has: page.locator('img[alt*="profile" i], img[alt*="hồ sơ" i], img[alt*="người dùng" i]') }).first(),
            page.getByRole('button', { name: /^(PRO|ULTRA)$/i }).first(),
            page.locator('button').filter({ hasText: /^(PRO|ULTRA)$/i }).first()
        ];

        for (const candidate of candidates) {
            if (await this.isLocatorVisible(candidate)) {
                return candidate;
            }
        }

        return null;
    }

    async openProfileMenu(page, profileButton) {
        const profileDialog = page.getByRole('dialog').last();
        if (await profileDialog.isVisible().catch(() => false)) {
            return true;
        }

        await this.clickLocator(page, profileButton, { animated: false });

        if (await profileDialog.waitFor({ state: 'visible', timeout: 3000 }).then(() => true).catch(() => false)) {
            return true;
        }

        const menuSurface = page.locator('[role="menu"], [data-radix-popper-content-wrapper]').last();
        if (await menuSurface.waitFor({ state: 'visible', timeout: 1500 }).then(() => true).catch(() => false)) {
            return true;
        }

        await page.waitForTimeout(800);
        return true;
    }

    async readProfileSurfaceText(page) {
        const dialogText = await page.getByRole('dialog').last().innerText().catch(() => '');
        if (dialogText && dialogText.trim()) {
            return dialogText.trim();
        }

        const menuTexts = await page.locator('[role="menu"], [data-radix-popper-content-wrapper]').evaluateAll((nodes) =>
            nodes
                .map((node) => node.innerText || node.textContent || '')
                .map((text) => String(text).trim())
                .filter(Boolean)
        ).catch(() => []);

        return Array.isArray(menuTexts) ? menuTexts.join('\n') : '';
    }

    async closeProfileMenu(page) {
        await page.keyboard.press('Escape').catch(() => {});
        await page.waitForTimeout(150).catch(() => {});
    }

    async assertAuthenticated(page) {
        const url = page.url();
        if (/\/api\/auth\/signin/i.test(url)) {
            throw new Error('Cookie Flow khong hop le hoac session da het han.');
        }

        const signInControl = await this.findVisibleLocator(page, PATTERNS.signIn);
        if (signInControl) {
            throw new Error('Cookie Flow khong hop le hoac session da het han.');
        }
    }

    async openVideoComposer(page, settings = {}) {
        await this.ensurePromptMode(page, PATTERNS.video, {
            optional: true,
            animated: true,
            viaTrigger: true
        });

        const modelPatterns = this.getModelPatterns(settings.model);
        await this.ensureVideoModel(page, modelPatterns);
        await this.ensurePromptMode(page, PATTERNS.video, {
            optional: true,
            animated: true,
            viaTrigger: true
        });
    }

    async waitForProjectComposer(page) {
        const deadline = Date.now() + 45000;

        while (Date.now() < deadline) {
            const url = page.url();
            const onProjectPage = (/\/project\//i.test(url) || /tools\/flow\/project\//i.test(url));
            const generateButton = await this.findGenerateButton(page);
            const promptInput = await this.findVisiblePromptInput(page);
            const modeTrigger = await this.findPromptModeTriggerNearGenerate(page);
            const anyModeTrigger = await this.findPromptModeTrigger(page);
            const composerPopup = await this.findComposerPopup(page);

            if (onProjectPage && (generateButton || promptInput || modeTrigger || anyModeTrigger || composerPopup)) {
                return true;
            }

            if (onProjectPage) {
                await this.openVideoComposer(page, {}).catch(() => {});
            }

            await page.waitForLoadState('networkidle', { timeout: 1500 }).catch(() => {});
            await page.waitForTimeout(500);
        }

        throw new Error('Khong vao duoc trang project composer cua Flow sau khi tao du an moi.');
    }

    async prepareCaptcha(page) {
        try {
            await page.evaluate(async () => {
                if (window.grecaptcha && window.grecaptcha.enterprise) {
                    await window.grecaptcha.enterprise.execute('6LdsFiUsAAAAAIjVDZcuLhaHiDn5nnHVXVRQGeMV', { action: 'GENERATE' }).catch(() => {});
                }
            });
            await page.waitForTimeout(SHORT_WAIT_MS);
        } catch (_error) {}
    }

    async ensureVideoModel(page, modelPatterns) {
        const popup = await this.ensureComposerPopupOpen(page);
        const trigger = await this.findModelTrigger(page, popup);
        if (!trigger) {
            return;
        }

        const currentText = await this.getLocatorText(trigger);
        if (this.patternsMatchText(modelPatterns, currentText)) {
            return;
        }

        await this.clickLocator(page, trigger);
        await page.waitForTimeout(SHORT_WAIT_MS);

        const menuScopes = [
            page.locator('[role="menu"]').last(),
            page.locator('[data-radix-popper-content-wrapper]').filter({ hasText: /veo|quality|fast|lite/i }).last(),
            page
        ];

        let selected = false;
        for (const scope of menuScopes) {
            if (scope !== page && !await this.isLocatorVisible(scope)) {
                continue;
            }

            const option = await this.findVisibleLocator(scope, modelPatterns, {
                includeRoles: ['menuitem', 'menuitemradio', 'option', 'button', 'radio', 'link']
            });

            if (!option) {
                continue;
            }

            await this.clickLocator(page, option);
            selected = true;
            break;
        }

        if (!selected) {
            throw new Error(`Khong tim thay control: ${modelPatterns.map((pattern) => pattern.source).join(', ')}`);
        }

        await page.waitForTimeout(SHORT_WAIT_MS);
    }

    async ensurePromptMode(page, patterns, { optional = false, animated = false, viaTrigger = false } = {}) {
        if (!viaTrigger) {
            const currentMode = await this.findVisibleLocator(page, patterns, {
                includeRoles: ['button', 'tab', 'menuitem', 'menuitemradio', 'radio', 'option', 'link']
            });

            if (currentMode) {
                await this.clickLocator(page, currentMode, { animated });
                await page.waitForTimeout(SHORT_WAIT_MS);
                return true;
            }
        }

        const trigger = await this.findPromptModeTrigger(page);
        if (trigger) {
            await this.clickLocator(page, trigger, { animated });
            await page.waitForTimeout(SHORT_WAIT_MS);
        }

        const openedMode = await this.findPromptModeOption(page, patterns);

        if (openedMode) {
            await this.clickLocator(page, openedMode, { animated });
            await page.waitForTimeout(SHORT_WAIT_MS);
            return true;
        }

        if (!optional) {
            throw new Error(`Khong tim thay prompt mode: ${patterns.map((pattern) => pattern.source).join(', ')}`);
        }

        return false;
    }

    async findPromptModeTrigger(page) {
        const adjacentToGenerate = await this.findPromptModeTriggerNearGenerate(page);
        if (adjacentToGenerate) {
            return adjacentToGenerate;
        }

        const candidates = [
            // Ưu tiên nút Nano Banana / Model selector vì nó chứa tab Video
            page.locator('button').filter({ hasText: /Banana|Veo|Imagen|Model|Banana/i }).last(),
            page.locator('button[aria-haspopup]').filter({ hasText: /video|image|hình ảnh/i }).last(),
            page.getByRole('button', {
                name: /(nano banana|imagen|veo|model).*(x[1-4]|16\s*[:x]\s*9|9\s*[:x]\s*16)/i
            }).last(),
            page.locator('button[aria-haspopup="menu"]').filter({ hasText: /nano banana|imagen|veo/i }).last(),
            page.locator('button[aria-haspopup="dialog"]').last(),
            page.getByRole('button', { name: /^(create|tao|tạo)$/i }).first(),
            page.locator('button').filter({ hasText: /add_2/i }).first()
        ];

        for (const locator of candidates) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async findPromptModeTriggerNearGenerate(page) {
        const generateButton = await this.findGenerateButton(page);
        if (!generateButton) {
            return null;
        }

        const candidates = [
            generateButton.locator('xpath=preceding-sibling::button[1]'),
            generateButton.locator('xpath=preceding-sibling::*[@role="button"][1]'),
            generateButton.locator('xpath=ancestor::*[self::div or self::form][1]//button[@aria-haspopup="menu"][last()]')
        ];

        for (const locator of candidates) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async findPromptModeOption(page, patterns) {
        const includeRoles = ['button', 'tab', 'menuitem', 'menuitemradio', 'radio', 'option', 'link'];
        const containers = [
            page.getByRole('dialog').last(),
            page.locator('[role="menu"]').last(),
            page.locator('[data-radix-popper-content-wrapper]').last()
        ];

        for (const container of containers) {
            if (!await this.isLocatorVisible(container)) {
                continue;
            }

            const locator = await this.findVisibleLocator(container, patterns, { includeRoles });
            if (locator) {
                return locator;
            }
        }

        return this.findVisibleLocator(page, patterns, { includeRoles });
    }

    async findComposerPopup(page) {
        const candidates = [
            page.locator('[data-radix-popper-content-wrapper]').filter({ hasText: /x1|x2|x3|x4|16\s*[:x]\s*9|9\s*[:x]\s*16|khung hinh|thanh phan|crop_16_9|crop_9_16/i }).last(),
            page.getByRole('dialog').filter({ hasText: /x1|x2|x3|x4|16\s*[:x]\s*9|9\s*[:x]\s*16|khung hinh|thanh phan|crop_16_9|crop_9_16/i }).last()
        ];

        for (const locator of candidates) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async ensureComposerPopupOpen(page) {
        const existing = await this.findComposerPopup(page);
        if (existing) {
            return existing;
        }

        const trigger = await this.findPromptModeTrigger(page);
        if (!trigger) {
            return null;
        }

        await this.clickLocator(page, trigger);
        await page.waitForTimeout(SHORT_WAIT_MS);
        return this.findComposerPopup(page);
    }

    async findModelTrigger(page, scope = null) {
        const target = scope || await this.findComposerPopup(page) || page;
        const candidates = [
            target.locator('button[aria-haspopup="menu"]').filter({ hasText: /veo|nano banana|imagen|fast|quality|lite/i }).last(),
            target.getByRole('button', { name: /veo|nano banana|imagen|model/i }).last(),
            target.locator('button').filter({ hasText: /veo|nano banana|imagen|fast|quality|lite/i }).last()
        ];

        for (const locator of candidates) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async uploadFrame(page, framePath, frameType) {
        await this.ensurePromptMode(page, PATTERNS.frames, { optional: true });

        const patterns = frameType === 'start' ? PATTERNS.startFrame : PATTERNS.endFrame;
        const frameTrigger = await this.findVisibleLocator(page, patterns);
        if (frameTrigger) {
            const chooserFromTrigger = await this.clickAndWaitForFileChooser(page, frameTrigger);
            if (chooserFromTrigger) {
                await chooserFromTrigger.setFiles(framePath);
                await page.waitForTimeout(1500);
                return;
            }
        }

        const uploadButton = await this.findVisibleLocator(page, [...PATTERNS.addImage, ...PATTERNS.uploadImage]);
        if (uploadButton) {
            const chooserFromUpload = await this.clickAndWaitForFileChooser(page, uploadButton);
            if (chooserFromUpload) {
                await chooserFromUpload.setFiles(framePath);
                await page.waitForTimeout(1500);
                return;
            }

            await uploadButton.click().catch(() => {});
            await page.waitForTimeout(SHORT_WAIT_MS);
        }

        const addButton = await this.findVisibleLocator(page, PATTERNS.addAction);
        if (addButton) {
            await addButton.click().catch(() => {});
            await page.waitForTimeout(SHORT_WAIT_MS);

            const nestedUpload = await this.findVisibleLocator(page, [...PATTERNS.addImage, ...PATTERNS.uploadImage]);
            if (nestedUpload) {
                const chooser = await this.clickAndWaitForFileChooser(page, nestedUpload);
                if (chooser) {
                    await chooser.setFiles(framePath);
                    await page.waitForTimeout(1500);
                    return;
                }
            }
        }

        const fileInput = await this.findFileInput(page);
        if (!fileInput) {
            throw new Error(`Khong tim thay input file cho ${frameType} frame.`);
        }

        await fileInput.setInputFiles(framePath);
        await page.waitForTimeout(1500);
    }

    async openIngredientsComposer(page) {
        await this.ensurePromptMode(page, PATTERNS.ingredients, { optional: true });
        await page.waitForTimeout(SHORT_WAIT_MS);
    }

    async uploadAssetReference(page, assetFramePath) {
        if (!assetFramePath) {
            return;
        }

        await this.openIngredientsComposer(page);

        const directTrigger = await this.findVisibleLocator(page, [...PATTERNS.addImage, ...PATTERNS.uploadImage]);
        if (directTrigger) {
            const chooser = await this.clickAndWaitForFileChooser(page, directTrigger);
            if (chooser) {
                await chooser.setFiles(assetFramePath);
                await page.waitForTimeout(1500);
                return;
            }
        }

        const addAction = await this.findVisibleLocator(page, PATTERNS.addAction);
        if (addAction) {
            await addAction.click().catch(() => {});
            await page.waitForTimeout(SHORT_WAIT_MS);
        }

        const nestedTrigger = await this.findVisibleLocator(page, [...PATTERNS.addImage, ...PATTERNS.uploadImage]);
        if (nestedTrigger) {
            const chooser = await this.clickAndWaitForFileChooser(page, nestedTrigger);
            if (chooser) {
                await chooser.setFiles(assetFramePath);
                await page.waitForTimeout(1500);
                return;
            }

            await nestedTrigger.click().catch(() => {});
            await page.waitForTimeout(SHORT_WAIT_MS);
        }

        const fileInput = await this.findFileInput(page);
        if (!fileInput) {
            throw new Error('Khong tim thay input file cho asset reference.');
        }

        await fileInput.setInputFiles(assetFramePath);
        await page.waitForTimeout(1500);
    }

    async selectVoice(page, voiceName) {
        const normalizedVoiceName = String(voiceName || '').trim();
        if (!normalizedVoiceName) {
            return;
        }

        await this.openIngredientsComposer(page);

        let voiceButton = await this.findVisibleLocator(page, PATTERNS.voice, {
            includeRoles: ['button', 'tab', 'menuitem', 'menuitemradio', 'radio', 'option', 'link']
        });

        if (!voiceButton) {
            const addAction = await this.findVisibleLocator(page, PATTERNS.addAction);
            if (addAction) {
                await addAction.click().catch(() => {});
                await page.waitForTimeout(SHORT_WAIT_MS);
            }

            voiceButton = await this.requireVisibleLocator(page, PATTERNS.voice, 'Khong tim thay menu Voice tren Flow.');
        }

        await voiceButton.click().catch(() => {});
        await page.waitForTimeout(SHORT_WAIT_MS);

        const exactVoicePattern = new RegExp(`^${this.escapeRegex(normalizedVoiceName)}$`, 'i');
        const voiceCandidates = [
            page.getByRole('option', { name: exactVoicePattern }).first(),
            page.getByRole('menuitem', { name: exactVoicePattern }).first(),
            page.getByRole('button', { name: exactVoicePattern }).first(),
            page.getByRole('radio', { name: exactVoicePattern }).first(),
            page.getByRole('link', { name: exactVoicePattern }).first(),
            page.getByText(exactVoicePattern).first()
        ];

        for (const candidate of voiceCandidates) {
            if (await this.isLocatorVisible(candidate)) {
                await candidate.click().catch(() => {});
                await page.waitForTimeout(SHORT_WAIT_MS);
                return;
            }
        }

        throw new Error(`Khong tim thay voice "${normalizedVoiceName}" tren Flow.`);
    }

    async findVisiblePromptInput(page) {
        const locators = [
            page.locator('[contenteditable="true"][role="textbox"]').first(),
            page.locator('div[role="textbox"]').first(),
            page.locator('textarea').first()
        ];

        for (const locator of locators) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async fillPrompt(page, prompt, voiceName) {
        const target = await this.findVisiblePromptInput(page);

        if (!target) {
            throw new Error('Khong tim thay o nhap prompt tren Flow.');
        }

        const basePrompt = typeof prompt === 'string' ? prompt : '';
        const finalPrompt = voiceName ? `@Voice: ${String(voiceName).trim()}\n${basePrompt}` : basePrompt;

        await target.click();
        await page.keyboard.press('Control+A').catch(() => {});
        await page.keyboard.press('Backspace').catch(() => {});

        const tagName = await target.evaluate((node) => node.tagName.toLowerCase()).catch(() => '');
        if (tagName === 'textarea' || tagName === 'input') {
            await target.fill(finalPrompt);
        } else {
            await page.keyboard.insertText(finalPrompt);
        }

        await page.waitForTimeout(SHORT_WAIT_MS);
        await page.keyboard.press('Tab').catch(() => {});
    }

    async applyVideoPreferences(page, settings) {
        const popup = await this.ensureComposerPopupOpen(page);
        await this.tryClickAny(popup || page, PATTERNS.settings, { optional: true });
        await page.waitForTimeout(SHORT_WAIT_MS);

        const aspectPatterns = settings.aspect === '9:16' ? PATTERNS.aspect9x16 : PATTERNS.aspect16x9;
        const quantity = Number.parseInt(settings.quantity, 10) || 1;
        const outputPatterns =
            quantity === 4 ? PATTERNS.output4 : quantity === 3 ? PATTERNS.output3 : quantity === 2 ? PATTERNS.output2 : PATTERNS.output1;
        const modelPatterns = this.getModelPatterns(settings.model);

        await this.clickComposerTabOption(page, popup || page, aspectPatterns);
        await this.clickComposerTabOption(page, popup || page, outputPatterns);
        await this.tryClickAny(page, modelPatterns, { optional: true });
        await page.keyboard.press('Escape').catch(() => {});
    }

    async clickComposerTabOption(page, scope, patterns) {
        const tab = await this.findVisibleLocator(scope, patterns, { includeRoles: ['tab'] });
        if (!tab) {
            return false;
        }

        await this.clickLocator(page, tab);
        await page.waitForTimeout(SHORT_WAIT_MS);
        return true;
    }

    async clickGenerate(page) {
        const generateButton = await this.waitForGenerateReady(page);
        const submissionPromise = this.waitForGenerateSubmission(page, GENERATE_SUBMISSION_TIMEOUT_MS);
        await this.clickLocator(page, generateButton);
        const submission = await submissionPromise;

        if (!submission) {
            const toastMessage = await this.readVisibleToastMessage(page);
            throw new Error(toastMessage || 'Da bam Generate nhung Flow khong gui yeu cau tao video.');
        }

        if (!submission.ok) {
            throw new Error(submission.message);
        }

        await page.waitForTimeout(SHORT_WAIT_MS);
        return submission;
    }

    async waitForGenerateReady(page, timeoutMs = 120000) {
        const deadline = Date.now() + timeoutMs;

        while (Date.now() < deadline) {
            const generateButton = await this.findGenerateButton(page);
            if (generateButton && await this.isLocatorVisible(generateButton)) {
                const disabled = await generateButton
                    .evaluate((node) => node.disabled || node.getAttribute('aria-disabled') === 'true')
                    .catch(() => true);

                if (!disabled) {
                    return generateButton;
                }
            }

            await page.waitForTimeout(1000);
        }

        throw new Error('Nut Generate tren Flow van dang bi khoa sau khi upload frame va nhap prompt.');
    }

    async findGenerateButton(page) {
        const candidates = [
            page.locator('xpath=//button[preceding-sibling::button[1][@aria-haspopup="menu"] and .//i[normalize-space()="arrow_forward"]]'),
            page.locator('button').filter({ hasText: /arrow_forward|send/i }).last(),
            page.locator('button[aria-label*="generate" i], button[aria-label*="send" i]').last(),
            page.getByRole('button', { name: /^(generate|send)$/i }).last(),
            page.locator('button:not([aria-haspopup="dialog"])').filter({ hasText: /^(tao|tạo)$/i }).last()
        ];

        for (const locator of candidates) {
            if (await this.isLocatorVisible(locator)) {
                return locator;
            }
        }

        return null;
    }

    async waitForGenerateSubmission(page, timeoutMs = GENERATE_SUBMISSION_TIMEOUT_MS) {
        let response = null;

        try {
            response = await page.waitForResponse((candidate) => {
                const url = candidate.url();
                return /aisandbox-pa\.googleapis\.com\/v1\/video:batchAsyncGenerateVideo/i.test(url);
            }, { timeout: timeoutMs });
        } catch (_error) {
            return null;
        }

        const status = response.status();
        const responseText = await response.text().catch(() => '');

        if (status >= 200 && status < 300) {
            return { ok: true, status, responseText };
        }

        const extractedMessage = this.extractFlowErrorMessage(responseText);
        const message = status === 403
            ? (extractedMessage || 'Flow tu choi yeu cau tao video (HTTP 403). Hay thu bat "Go loi Flow" va xac minh thu cong neu Flow yeu cau.')
            : (extractedMessage || `Flow tra ve loi HTTP ${status} khi tao video.`);

        return {
            ok: false,
            status,
            responseText,
            message
        };
    }

    async waitForAndCollectVideos(page, expectedOutputs, debugDir, onProgress) {
        const deadline = Date.now() + VIDEO_WAIT_TIMEOUT_MS;
        let lastError = '';

        while (Date.now() < deadline) {
            await page.waitForTimeout(4000);

            const elapsedRatio = 1 - Math.max(0, (deadline - Date.now()) / VIDEO_WAIT_TIMEOUT_MS);
            onProgress?.(55 + Math.min(40, Math.round(elapsedRatio * 40)));

            const downloadedViaUi = await this.tryDownloadViaUi(page, expectedOutputs, debugDir);
            if (downloadedViaUi.length >= expectedOutputs) {
                return downloadedViaUi;
            }

            const downloadedViaSource = await this.collectVideosFromSources(page, expectedOutputs);
            if (downloadedViaSource.length >= expectedOutputs) {
                return downloadedViaSource;
            }

            // If we have some results but it's been a while, we might eventually return partial results 
            // but for now, we keep the loop going until expectedOutputs is met or deadline hit.

            const toastMessage = await this.readVisibleToastMessage(page);
            if (toastMessage && /(error|failed|khong|loi|credit|429|503)/i.test(toastMessage)) {
                lastError = toastMessage;
            }
        }

        // If we timed out but have some videos, return them instead of throwing error
        const finalTry = await this.tryDownloadViaUi(page, expectedOutputs, debugDir);
        if (finalTry.length > 0) {
            return finalTry;
        }

        const finalSourceTry = await this.collectVideosFromSources(page, expectedOutputs);
        if (finalSourceTry.length > 0) {
            return finalSourceTry;
        }

        await this.captureDebugArtifacts(page, debugDir, 'timeout');
        throw new Error(lastError || 'Timeout khi cho Flow sinh video.');
    }

    async waitForAndCollectNewVideos(page, previousSources, expectedOutputs, debugDir, onProgress) {
        const deadline = Date.now() + VIDEO_WAIT_TIMEOUT_MS;
        let lastError = '';
        const knownSources = new Set(Array.isArray(previousSources) ? previousSources : []);

        while (Date.now() < deadline) {
            await page.waitForTimeout(4000);

            const elapsedRatio = 1 - Math.max(0, (deadline - Date.now()) / VIDEO_WAIT_TIMEOUT_MS);
            onProgress?.(55 + Math.min(40, Math.round(elapsedRatio * 40)));

            const freshVideos = await this.collectVideosFromNewSources(page, knownSources, expectedOutputs);
            if (freshVideos.length >= expectedOutputs) {
                return freshVideos;
            }

            const toastMessage = await this.readVisibleToastMessage(page);
            if (toastMessage && /(error|failed|khong|loi|credit|429|503)/i.test(toastMessage)) {
                lastError = toastMessage;
            }
        }

        const finalTry = await this.collectVideosFromNewSources(page, knownSources, expectedOutputs);
        if (finalTry.length > 0) {
            return finalTry;
        }

        await this.captureDebugArtifacts(page, debugDir, 'shared-project-timeout');
        throw new Error(lastError || 'Timeout khi cho Flow sinh video trong shared project.');
    }

    async tryDownloadViaUi(page, expectedOutputs, debugDir) {
        const downloadResults = [];
        const videoLocators = page.locator('video');
        const videoCount = await videoLocators.count().catch(() => 0);

        if (debugDir) {
            fs.mkdirSync(debugDir, { recursive: true });
        }

        for (let index = 0; index < Math.min(videoCount, expectedOutputs); index += 1) {
            const video = videoLocators.nth(index);
            await video.hover().catch(() => {});

            const moreButton = await this.findVisibleLocator(page, PATTERNS.more);
            if (!moreButton) {
                continue;
            }

            await moreButton.click().catch(() => {});
            await page.waitForTimeout(SHORT_WAIT_MS);

            const downloadButton = await this.findVisibleLocator(page, PATTERNS.download);
            if (!downloadButton) {
                await page.keyboard.press('Escape').catch(() => {});
                continue;
            }

            const downloadPromise = page.waitForEvent('download', { timeout: 3000 }).catch(() => null);
            await downloadButton.click().catch(() => {});
            const download = await downloadPromise;
            if (!download) {
                continue;
            }

            try {
                const tmpPath = path.join(debugDir || process.cwd(), `download-${Date.now()}-${index}.bin`);
                await download.saveAs(tmpPath);
                downloadResults.push({
                    index,
                    buffer: fs.readFileSync(tmpPath)
                });
                fs.unlinkSync(tmpPath);
            } catch (_error) {}

            await page.keyboard.press('Escape').catch(() => {});
        }

        return downloadResults;
    }

    async collectVideosFromNewSources(page, previousSources, expectedOutputs) {
        const knownSources = previousSources instanceof Set ? previousSources : new Set(Array.isArray(previousSources) ? previousSources : []);
        const sources = await this.getVisibleVideoSources(page);
        const newSources = sources.filter((source) => !knownSources.has(source));

        const results = [];
        for (const [index, source] of newSources.slice(0, expectedOutputs).entries()) {
            const response = await page.request.get(source).catch(() => null);
            if (!response || !response.ok()) {
                continue;
            }

            results.push({
                index,
                buffer: await response.body(),
                url: source
            });
        }

        return results;
    }

    async collectNewVideosFromSharedPage(page, previousSources, maxCount) {
        const knownSources = previousSources instanceof Set ? previousSources : new Set(Array.isArray(previousSources) ? previousSources : []);
        const limit = Math.max(0, Number.parseInt(maxCount, 10) || 0);
        if (!page || limit <= 0) {
            return { videos: [], consumedSources: [] };
        }

        const sources = await this.getVisibleVideoSources(page);
        const newSources = sources.filter((source) => !knownSources.has(source));
        const videos = [];
        const consumedSources = [];

        for (const source of newSources) {
            if (videos.length >= limit) {
                break;
            }

            const response = await page.request.get(source).catch(() => null);
            if (!response || !response.ok()) {
                continue;
            }

            videos.push({
                index: videos.length,
                buffer: await response.body(),
                url: source
            });
            consumedSources.push(source);
        }

        return { videos, consumedSources };
    }

    async getSharedProjectVideoSources(page) {
        return await this.getVisibleVideoSources(page);
    }

    async collectVideosFromSources(page, expectedOutputs) {
        const sources = await this.getVisibleVideoSources(page);

        const results = [];
        for (const [index, source] of sources.slice(0, expectedOutputs).entries()) {
            const response = await page.request.get(source).catch(() => null);
            if (!response || !response.ok()) {
                continue;
            }

            results.push({
                index,
                buffer: await response.body(),
                url: source
            });
        }

        return results;
    }

    async getVisibleVideoSources(page) {
        return await page.evaluate(() => {
            const values = new Set();

            document.querySelectorAll('video').forEach((video) => {
                const src = video.currentSrc || video.src || video.querySelector('source')?.src;
                if (src && /^https?:/i.test(src)) {
                    values.add(src);
                }
            });

            return Array.from(values);
        }).catch(() => []);
    }

    async clickAndWaitForFileChooser(page, locator) {
        const chooserPromise = page.waitForEvent('filechooser', { timeout: 3000 }).catch(() => null);
        await this.clickLocator(page, locator);
        return chooserPromise;
    }

    async findFileInput(page) {
        const locators = [
            page.locator('input[type="file"]').last(),
            page.locator('input[type="file"]').first()
        ];

        for (const locator of locators) {
            if (await locator.count().catch(() => 0)) {
                return locator;
            }
        }

        return null;
    }

    async tryClickAny(
        page,
        patterns,
        { optional = false, includeRoles = ['button', 'tab', 'menuitem', 'menuitemradio', 'radio', 'option', 'link', 'combobox'] } = {}
    ) {
        const locator = await this.findVisibleLocator(page, patterns, { includeRoles });
        if (locator) {
            await this.clickLocator(page, locator);
            await page.waitForTimeout(SHORT_WAIT_MS);
            return true;
        }

        if (!optional) {
            throw new Error(`Khong tim thay control: ${patterns.map((pattern) => pattern.source).join(', ')}`);
        }

        return false;
    }

    async findVisibleLocator(
        page,
        patterns,
        { includeRoles = ['button', 'tab', 'menuitem', 'menuitemradio', 'radio', 'option', 'link', 'combobox'] } = {}
    ) {
        for (const pattern of patterns) {
            for (const role of includeRoles) {
                const locator = page.getByRole(role, { name: pattern }).first();
                if (await this.isLocatorVisible(locator)) {
                    return locator;
                }
            }

            const labelLocator = page.getByLabel(pattern).first();
            if (await this.isLocatorVisible(labelLocator)) {
                return labelLocator;
            }

            const textLocator = page.getByText(pattern).first();
            if (await this.isLocatorVisible(textLocator)) {
                return textLocator;
            }
        }

        return null;
    }

    async clickLocator(page, locator, { animated = false } = {}) {
        if (!locator) {
            return false;
        }

        if (animated) {
            await this.animateMouseToLocator(page, locator);
        }

        await locator.click().catch(() => {});
        return true;
    }

    async animateMouseToLocator(page, locator) {
        if (!await this.isLocatorVisible(locator)) {
            return false;
        }

        await locator.scrollIntoViewIfNeeded().catch(() => {});

        const handle = await locator.elementHandle().catch(() => null);
        if (!handle) {
            return false;
        }

        const box = await handle.boundingBox().catch(() => null);
        if (!box) {
            return false;
        }

        const targetX = Math.round(box.x + (box.width / 2));
        const targetY = Math.round(box.y + (box.height / 2));
        const approachX = Math.max(8, Math.round(targetX - Math.max(96, Math.min(180, box.width * 2))));
        const approachY = Math.max(8, Math.round(targetY - Math.min(24, Math.max(10, box.height / 2))));

        await page.mouse.move(approachX, approachY, { steps: MOUSE_ANIMATION_APPROACH_STEPS }).catch(() => {});
        await page.waitForTimeout(MOUSE_ANIMATION_SETTLE_MS);
        await page.mouse.move(targetX, targetY, { steps: MOUSE_ANIMATION_TARGET_STEPS }).catch(() => {});
        await page.waitForTimeout(MOUSE_ANIMATION_SETTLE_MS);

        return true;
    }

    async requireVisibleLocator(page, patterns, errorMessage) {
        const locator = await this.findVisibleLocator(page, patterns);
        if (!locator) {
            throw new Error(errorMessage);
        }

        return locator;
    }

    async isLocatorVisible(locator) {
        try {
            return (await locator.count()) > 0 && await locator.isVisible();
        } catch (_error) {
            return false;
        }
    }

    async getLocatorText(locator) {
        try {
            const innerText = await locator.innerText().catch(() => '');
            if (innerText) {
                return innerText.trim();
            }

            const textContent = await locator.textContent().catch(() => '');
            return String(textContent || '').trim();
        } catch (_error) {
            return '';
        }
    }

    patternsMatchText(patterns, text) {
        const value = String(text || '');
        return patterns.some((pattern) => pattern.test(value));
    }

    escapeRegex(value) {
        return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }

    extractFlowErrorMessage(responseText) {
        if (!responseText) {
            return '';
        }

        try {
            const parsed = JSON.parse(responseText);
            const nestedMessage =
                parsed?.error?.message ||
                parsed?.message ||
                parsed?.details?.message ||
                parsed?.details?.error?.message;

            if (nestedMessage) {
                return String(nestedMessage).trim();
            }
        } catch (_error) {}

        const quotedMessage = String(responseText).match(/"message"\s*:\s*"([^"]+)"/i);
        if (quotedMessage?.[1]) {
            return quotedMessage[1].trim();
        }

        return String(responseText).trim().slice(0, 240);
    }

    async readVisibleToastMessage(page) {
        const messages = await page.locator('[data-sonner-toast]').evaluateAll((nodes) =>
            nodes
                .map((node) => ({
                    visible: node.getAttribute('data-visible'),
                    text: node.textContent || ''
                }))
                .filter((entry) => entry.visible !== 'false')
                .map((entry) => entry.text.trim())
                .filter(Boolean)
        ).catch(() => []);

        return messages.length ? messages[messages.length - 1] : '';
    }

    async captureDebugArtifacts(page, debugDir, label) {
        if (!debugDir) {
            return;
        }

        fs.mkdirSync(debugDir, { recursive: true });
        await page.screenshot({
            path: path.join(debugDir, `${label}.png`),
            fullPage: true
        }).catch(() => {});

        const html = await page.content().catch(() => '');
        if (html) {
            fs.writeFileSync(path.join(debugDir, `${label}.html`), html, 'utf8');
        }
    }

    async cleanup() {}
}

module.exports = FlowService;
