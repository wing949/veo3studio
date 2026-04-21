const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { v4: uuidv4 } = require('uuid');

const FlowService = require('./services/flow');

const flowService = new FlowService();

let mainWindow;
let authAccounts = [];
let appScenes = [];
let currentOutputDir = '';

const exportJobs = {};
const tempDir = path.join(__dirname, 'temp');
const SHARED_PROJECT_RESULT_TIMEOUT_MS = 7 * 60 * 1000;

function ensureDir(dirPath) {
    if (!fs.existsSync(dirPath)) {
        fs.mkdirSync(dirPath, { recursive: true });
    }
}

function initAppDirectories() {
    currentOutputDir = path.join(app.getPath('userData'), 'output');
    ensureDir(currentOutputDir);
    ensureDir(tempDir);
}

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1400,
        height: 900,
        show: false,
        title: 'Lumina Studio',
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true,
            preload: path.join(__dirname, 'preload.js'),
            webSecurity: false
        }
    });

    mainWindow.setMenuBarVisibility(false);
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.loadFile('public/index.html');
}

function sendAppLog(level, msg) {
    if (!mainWindow || mainWindow.isDestroyed()) {
        return;
    }

    mainWindow.webContents.send('app-log', { level, msg });
}

function toFileUrl(filePath) {
    return pathToFileURL(filePath).href;
}

function sanitizeProjectName(projectName) {
    const safeName = String(projectName || '')
        .trim()
        .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '-')
        .replace(/\s+/g, ' ')
        .slice(0, 120);

    return safeName || uuidv4();
}

function normalizeSettings(settings = {}) {
    const quantity = Number.parseInt(settings.quantity, 10) || 1;
    const renderThreads = Number.parseInt(settings.renderThreads, 10) || 1;
    const renderDelay = Number.parseInt(settings.renderDelay, 10);
    const voiceName = typeof settings.voiceName === 'string' ? settings.voiceName.trim() : '';
    const model = ['veo3-lite', 'veo3-fast', 'veo3-quality'].includes(settings.model) ? settings.model : 'veo3-fast';

    return {
        projectName: sanitizeProjectName(settings.projectName),
        model,
        voiceName: voiceName || null,
        aspect: settings.aspect === '9:16' ? '9:16' : '16:9',
        quantity: Math.min(4, Math.max(1, quantity)),
        renderThreads: Math.max(1, Math.min(10, renderThreads)),
        renderDelay: Number.isFinite(renderDelay) ? Math.max(0, renderDelay) : 2000,
        debugMode: Boolean(settings.debugMode)
    };
}

function createSceneRecord(payload = {}) {
    const now = Date.now();

    return {
        id: uuidv4(),
        prompt: typeof payload.prompt === 'string' ? payload.prompt : '',
        firstFrame: payload.firstFrame || null,
        lastFrame: payload.lastFrame || null,
        assetFrame: payload.assetFrame || null,
        voice: typeof payload.voice === 'string' ? payload.voice : null,
        status: 'queue',
        progress: 0,
        error: null,
        videos: [],
        trackingId: null,
        flowProjectUrl: null,
        createdAt: now,
        updatedAt: now
    };
}

function serializeVideo(video) {
    return {
        index: video.index,
        filename: video.filename,
        filepath: video.filepath,
        url: toFileUrl(video.filepath)
    };
}

function serializeScene(scene) {
    return {
        id: scene.id,
        prompt: scene.prompt,
        firstFrame: scene.firstFrame,
        lastFrame: scene.lastFrame,
        assetFrame: scene.assetFrame,
        voice: scene.voice,
        status: scene.status,
        progress: scene.progress,
        error: scene.error,
        videos: scene.videos.map(serializeVideo),
        trackingId: scene.trackingId || null,
        flowProjectUrl: scene.flowProjectUrl || null,
        createdAt: scene.createdAt,
        updatedAt: scene.updatedAt
    };
}

function getSceneById(sceneId) {
    return appScenes.find((scene) => scene.id === sceneId);
}

function isSceneInActiveExport(sceneId) {
    return Object.values(exportJobs).some((job) => (
        job &&
        Array.isArray(job.sceneIds) &&
        job.sceneIds.includes(sceneId) &&
        !job.isAborted &&
        !job.completedAt &&
        job.status === 'running'
    ));
}

function markScenePending(scene) {
    scene.status = 'queue';
    scene.progress = 0;
    scene.error = null;
    scene.videos = [];
    scene.trackingId = null;
    scene.flowProjectUrl = null;
    scene.updatedAt = Date.now();
}

function releaseScenesForStoppedJob(job, reason = 'Đã dừng bởi người dùng.') {
    if (!job || !Array.isArray(job.sceneIds)) {
        return;
    }

    const now = Date.now();

    job.sceneIds.forEach((sceneId) => {
        const scene = getSceneById(sceneId);
        if (!scene) {
            return;
        }

        if (scene.status === 'done' || scene.status === 'error') {
            return;
        }

        if (scene.status === 'running') {
            scene.status = 'error';
            scene.error = reason;
        } else {
            scene.status = 'queue';
            scene.progress = 0;
            scene.error = null;
            scene.trackingId = null;
            scene.flowProjectUrl = null;
        }

        scene.updatedAt = now;
    });
}

function buildSceneTrackingId(jobId, sceneId, index) {
    const safeJob = String(jobId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8).toUpperCase();
    const safeScene = String(sceneId || '').replace(/[^a-zA-Z0-9]/g, '').slice(0, 6).toUpperCase();
    const ordinal = String(index + 1).padStart(3, '0');
    return `SB-${safeJob}-${ordinal}${safeScene ? `-${safeScene}` : ''}`;
}

function createTempImageFile(jobId, sceneId, frameType, dataUrl) {
    if (!dataUrl || typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/')) {
        return null;
    }

    const match = dataUrl.match(/^data:image\/([\w+.-]+);base64,(.+)$/);
    if (!match) {
        return null;
    }

    const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
    const filePath = path.join(tempDir, `${jobId}_${sceneId}_${frameType}.${extension}`);
    fs.writeFileSync(filePath, Buffer.from(match[2], 'base64'));
    return filePath;
}

function cleanupFile(filePath) {
    if (!filePath || !fs.existsSync(filePath)) {
        return;
    }

    try {
        fs.unlinkSync(filePath);
    } catch (error) {
        sendAppLog('WARNING', `[Export] Không thể xóa file tạm: ${filePath}`);
    }
}

function resetScenesForExport(sceneIds) {
    sceneIds.forEach((sceneId) => {
        const scene = getSceneById(sceneId);
        if (!scene) {
            return;
        }

        markScenePending(scene);
    });
}

function formatDelayLabel(delayMs) {
    const normalizedMs = Number.isFinite(delayMs) ? Math.max(0, delayMs) : 0;
    const seconds = normalizedMs / 1000;
    const displayValue = Number.isInteger(seconds) ? String(seconds) : seconds.toFixed(1).replace(/\.0$/, '');
    return `${displayValue}s`;
}

async function processExportJob(jobId) {
    const job = exportJobs[jobId];
    if (!job) {
        return;
    }

    const queue = [...job.sceneIds];
    const delayMs = job.settings.renderDelay;
    const account = authAccounts[0];
    const accountName = account?.name || account?.email || 'Tai khoan 1';
    const maxThreads = job.settings.renderThreads;
    const delayLabel = formatDelayLabel(delayMs);

    sendAppLog('INFO', '[Export] Shared Project mode đang bật: ứng dụng sẽ dùng 1 project chung trên Flow.');
    sendAppLog(
        'INFO',
        `[Export] Shared Project mode sẽ giữ tối đa ${maxThreads} scene đang chờ kết quả trong cùng 1 project Flow. Mỗi lần submit prompt cách nhau ${delayLabel} theo cài đặt Độ trễ.`
    );
    sendAppLog('INFO', '[Export] Kết quả video trong shared project hiện đang được map theo thứ tự submit scene.');

    const sharedBrowser = await flowService.launchBrowser({ headless: !job.settings.debugMode });
    let fatalError = null;
    let sharedProjectSession = null;

    try {
        const initDebugDir = job.settings.debugMode
            ? path.join(tempDir, 'flow-debug', jobId, 'shared-project-init')
            : null;

        if (initDebugDir) {
            ensureDir(initDebugDir);
        }

        const sharedProject = await flowService.createSharedProject({
            cookies: account.cookies,
            settings: job.settings,
            debugDir: initDebugDir,
            browser: sharedBrowser,
            keepSession: true
        });

        if (!sharedProject.success || !sharedProject.flowProjectUrl) {
            throw new Error(sharedProject.error || 'Khong the tao shared Flow project.');
        }

        sharedProjectSession = sharedProject;
        job.sharedFlowProjectUrl = sharedProject.flowProjectUrl;
        sendAppLog('INFO', `[Export] Shared Flow project đã sẵn sàng cho ${accountName}.`);

        const maxInFlight = Math.max(1, Math.min(maxThreads, Math.max(1, job.sceneIds.length)));
        const expectedOutputsPerScene = Math.min(4, Math.max(1, Number.parseInt(job.settings.quantity, 10) || 1));
        const inFlightScenes = [];
        const seenSources = new Set(await flowService.getSharedProjectVideoSources(sharedProjectSession?.page));
        let queueIndex = 0;
        let lastSubmitAt = 0;

        if (expectedOutputsPerScene > 1) {
            sendAppLog('WARNING', '[Shared Project] Đang chạy nhiều output mỗi scene. Ứng dụng sẽ map video theo thứ tự submit trong project.');
        }

        while (queue.length > 0 || inFlightScenes.length > 0) {
            if (job.isAborted) {
                break;
            }

            while (job.isPaused && !job.isAborted) {
                await new Promise((resolve) => setTimeout(resolve, 500));
            }

            if (job.isAborted) {
                break;
            }

            let didWork = false;

            if (inFlightScenes.length > 0) {
                const remainingOutputs = inFlightScenes.reduce(
                    (total, entry) => total + Math.max(0, entry.expectedOutputs - entry.savedVideos.length),
                    0
                );

                if (remainingOutputs > 0) {
                    const freshBatch = await flowService.collectNewVideosFromSharedPage(
                        sharedProjectSession?.page,
                        Array.from(seenSources),
                        remainingOutputs
                    );

                    for (const source of freshBatch.consumedSources || []) {
                        seenSources.add(source);
                    }

                    const freshVideos = Array.isArray(freshBatch.videos) ? freshBatch.videos : [];
                    if (freshVideos.length > 0) {
                        didWork = true;

                        for (const video of freshVideos) {
                            while (inFlightScenes.length > 0) {
                                const currentEntry = inFlightScenes[0];
                                const currentScene = getSceneById(currentEntry.sceneId);
                                if (!currentScene) {
                                    inFlightScenes.shift();
                                    continue;
                                }

                                const videoIndex = currentEntry.savedVideos.length;
                                const filename = `scene_${currentScene.id}_v${videoIndex + 1}.mp4`;
                                const filepath = path.join(job.outputDir, filename);
                                fs.writeFileSync(filepath, video.buffer);

                                const savedVideo = { index: videoIndex, filename, filepath };
                                currentEntry.savedVideos.push(savedVideo);
                                currentScene.videos = [...currentEntry.savedVideos];
                                currentScene.outputDir = job.outputDir;
                                currentScene.flowProjectUrl = currentEntry.flowProjectUrl || job.sharedFlowProjectUrl;
                                currentScene.progress = Math.max(
                                    currentScene.progress || 0,
                                    65 + Math.round((currentEntry.savedVideos.length / currentEntry.expectedOutputs) * 30)
                                );
                                currentScene.updatedAt = Date.now();

                                if (currentEntry.savedVideos.length >= currentEntry.expectedOutputs) {
                                    currentScene.status = 'done';
                                    currentScene.progress = 100;
                                    currentScene.error = null;
                                    currentScene.updatedAt = Date.now();

                                    sendAppLog(
                                        'SUCCESS',
                                        `[Shared Project] Hoàn tất scene ${currentScene.id} (${currentEntry.trackingId}): ${currentEntry.savedVideos.length} video.`
                                    );

                                    inFlightScenes.shift();
                                }

                                break;
                            }
                        }
                    }
                }

                const now = Date.now();
                for (let index = 0; index < inFlightScenes.length;) {
                    const entry = inFlightScenes[index];
                    const scene = getSceneById(entry.sceneId);
                    if (!scene) {
                        inFlightScenes.splice(index, 1);
                        continue;
                    }

                    const elapsedMs = now - entry.submittedAt;
                    scene.progress = Math.max(
                        scene.progress || 0,
                        60 + Math.min(35, Math.round((elapsedMs / SHARED_PROJECT_RESULT_TIMEOUT_MS) * 35))
                    );
                    scene.updatedAt = now;

                    if (elapsedMs < SHARED_PROJECT_RESULT_TIMEOUT_MS) {
                        index += 1;
                        continue;
                    }

                    scene.status = 'error';
                    scene.error = 'Timeout khi chờ Flow trả video từ shared project.';
                    scene.updatedAt = now;

                    sendAppLog(
                        'ERROR',
                        `[Shared Project] Scene ${scene.id} (${entry.trackingId || 'N/A'}) lỗi: ${scene.error}`
                    );

                    inFlightScenes.splice(index, 1);
                    didWork = true;
                }
            }

            const canSubmitNextScene =
                queue.length > 0 &&
                inFlightScenes.length < maxInFlight &&
                (lastSubmitAt === 0 || Date.now() - lastSubmitAt >= delayMs);

            if (canSubmitNextScene) {
                const sceneId = queue.shift();
                const scene = getSceneById(sceneId);
                if (!scene) {
                    queueIndex += 1;
                    continue;
                }

                scene.status = 'running';
                scene.progress = 5;
                scene.error = null;
                scene.videos = [];
                scene.flowProjectUrl = job.sharedFlowProjectUrl;
                scene.trackingId = buildSceneTrackingId(job.id, scene.id, queueIndex);
                scene.updatedAt = Date.now();

                const firstFramePath = createTempImageFile(jobId, scene.id, 'first', scene.firstFrame);
                const lastFramePath = createTempImageFile(jobId, scene.id, 'last', scene.lastFrame);
                const assetFramePath = createTempImageFile(jobId, scene.id, 'asset', scene.assetFrame);
                const debugDir = job.settings.debugMode
                    ? path.join(tempDir, 'flow-debug', jobId, scene.id)
                    : null;

                if (debugDir) {
                    ensureDir(debugDir);
                }

                sendAppLog(
                    'INFO',
                    `[Shared Project] Submit scene ${scene.id} (${scene.trackingId}) vào Flow. Đang có ${inFlightScenes.length}/${maxInFlight} scene chờ kết quả.`
                );

                try {
                    const trackedPrompt = `[${scene.trackingId}]\n${scene.prompt}`;
                    const result = await flowService.submitVideoInSharedPage({
                        page: sharedProjectSession?.page,
                        prompt: trackedPrompt,
                        settings: job.settings,
                        firstFramePath,
                        lastFramePath,
                        assetFramePath,
                        voiceName: scene.voice || job.settings.voiceName,
                        trackingId: scene.trackingId,
                        debugDir,
                        onProgress: (progress) => {
                            scene.progress = progress;
                            scene.updatedAt = Date.now();
                        }
                    });

                    if (job.isAborted) {
                        scene.status = 'error';
                        scene.error = 'Đã dừng bởi người dùng.';
                        scene.updatedAt = Date.now();
                        break;
                    }

                    if (!result.success) {
                        throw new Error(result.error || 'Không thể submit video vào shared Flow project.');
                    }

                    scene.status = 'running';
                    scene.progress = Math.max(scene.progress || 0, 60);
                    scene.error = null;
                    scene.updatedAt = Date.now();

                    inFlightScenes.push({
                        sceneId: scene.id,
                        trackingId: scene.trackingId,
                        expectedOutputs: expectedOutputsPerScene,
                        savedVideos: [],
                        submittedAt: Date.now(),
                        flowProjectUrl: result.flowProjectUrl || job.sharedFlowProjectUrl
                    });

                    lastSubmitAt = Date.now();
                    didWork = true;

                    sendAppLog(
                        'INFO',
                        `[Shared Project] Đã submit scene ${scene.id} (${scene.trackingId}). Đang có ${inFlightScenes.length}/${maxInFlight} scene trong hàng đợi kết quả.`
                    );
                } catch (error) {
                    scene.status = 'error';
                    scene.error = error.message;
                    scene.updatedAt = Date.now();

                    sendAppLog(
                        'ERROR',
                        `[Shared Project] Scene ${scene.id} (${scene.trackingId || 'N/A'}) lỗi khi submit: ${error.message}`
                    );
                } finally {
                    cleanupFile(firstFramePath);
                    cleanupFile(lastFramePath);
                    cleanupFile(assetFramePath);
                }

                queueIndex += 1;
                continue;
            }

            if (!didWork) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }
        }
    } catch (error) {
        fatalError = error;
        throw error;
    } finally {
        await sharedProjectSession?.context?.close().catch(() => {});
        await sharedBrowser.close().catch(() => {});

        if (job.isAborted) {
            releaseScenesForStoppedJob(job);
        }

        const finalScenes = job.sceneIds.map((sceneId) => getSceneById(sceneId)).filter(Boolean);
        const hasError = finalScenes.some((scene) => scene.status === 'error');
        const allDone = finalScenes.length > 0 && finalScenes.every((scene) => scene.status === 'done');

        job.status = job.isAborted ? 'aborted' : fatalError ? 'error' : allDone ? 'done' : hasError ? 'error' : 'done';
        job.completedAt = Date.now();

        sendAppLog(
            job.status === 'done' ? 'SUCCESS' : job.status === 'aborted' ? 'WARNING' : 'ERROR',
            `[Export] Job ${jobId} kết thúc: ${finalScenes.filter((scene) => scene.status === 'done').length} thành công, ${finalScenes.filter((scene) => scene.status === 'error').length} lỗi.`
        );
    }

    return;

    try {
        const workers = Array.from({ length: maxThreads }, async (_, workerIndex) => {
            // Stagger start to avoid clashing when hitting Google Flow simultaneously
            if (workerIndex > 0) {
                await new Promise((resolve) => setTimeout(resolve, workerIndex * 3000));
            }
            
            const account = authAccounts[workerIndex % authAccounts.length];
        const accountName = account.name || account.email || `Tài khoản ${workerIndex % authAccounts.length + 1}`;

        while (queue.length > 0) {
            // Check for Stop signal
            if (job.isAborted) {
                break;
            }

            // Check for Pause signal
            while (job.isPaused && !job.isAborted) {
                await new Promise((resolve) => setTimeout(resolve, 1000));
            }

            if (job.isAborted) {
                break;
            }

            const sceneId = queue.shift();
            const scene = getSceneById(sceneId);
            if (!scene) {
                continue;
            }

            scene.status = 'running';
            scene.progress = 5;
            scene.error = null;
            scene.videos = [];
            scene.updatedAt = Date.now();

            const firstFramePath = createTempImageFile(jobId, scene.id, 'first', scene.firstFrame);
            const lastFramePath = createTempImageFile(jobId, scene.id, 'last', scene.lastFrame);
            const assetFramePath = createTempImageFile(jobId, scene.id, 'asset', scene.assetFrame);
            const debugDir = job.settings.debugMode
                ? path.join(tempDir, 'flow-debug', jobId, scene.id)
                : null;

            if (debugDir) {
                ensureDir(debugDir);
            }

            sendAppLog(
                'INFO',
                `[Luồng ${workerIndex + 1}] Đang xử lý scene ${scene.id} (${accountName}) với model ${job.settings.model}.`
            );

            try {
                // Ensure unique project name per scene to avoid Flow UI collisions
                const sceneSettings = { 
                    ...job.settings, 
                    projectName: `${job.settings.projectName || 'Project'}_Scene_${scene.id.slice(0, 4)}`
                };

                const result = await flowService.generateVideo({
                    prompt: scene.prompt,
                    settings: sceneSettings,
                    cookies: account.cookies,
                    firstFramePath,
                    lastFramePath,
                    assetFramePath,
                    voiceName: scene.voice || job.settings.voiceName,
                    debugDir,
                    onProgress: (progress) => {
                        scene.progress = progress;
                        scene.updatedAt = Date.now();
                    },
                    browser: sharedBrowser
                });

                if (!result.success) {
                    throw new Error(result.error || 'Không thể tạo video từ Flow.');
                }

                const savedVideos = [];
                const resultVideos = Array.isArray(result.videos) ? result.videos : [];

                resultVideos.forEach((video, index) => {
                    if (!video || !video.buffer) {
                        return;
                    }

                    const filename = `scene_${scene.id}_v${index + 1}.mp4`;
                    const filepath = path.join(job.outputDir, filename);
                    fs.writeFileSync(filepath, video.buffer);
                    savedVideos.push({ index, filename, filepath });
                });

                if (!savedVideos.length) {
                    throw new Error('Flow khong tra ve video nao de luu.');
                }

                scene.videos = savedVideos;
                scene.flowProjectUrl = result.flowProjectUrl;
                scene.outputDir = job.outputDir;
                scene.status = 'done';
                scene.progress = 100;
                scene.error = null;
                scene.updatedAt = Date.now();

                sendAppLog(
                    'SUCCESS',
                    `[Luồng ${workerIndex + 1}] Hoàn tất scene ${scene.id}: ${savedVideos.length} video.`
                );
            } catch (error) {
                scene.status = 'error';
                scene.error = error.message;
                scene.updatedAt = Date.now();

                sendAppLog('ERROR', `[Luồng ${workerIndex + 1}] Scene ${scene.id} lỗi: ${error.message}`);
            } finally {
                cleanupFile(firstFramePath);
                cleanupFile(lastFramePath);
                cleanupFile(assetFramePath);
            }

            if (queue.length > 0 && delayMs > 0) {
                await new Promise((resolve) => setTimeout(resolve, delayMs));
            }
        }
    });

    await Promise.all(workers);
    } finally {
        await sharedBrowser.close().catch(() => {});
        
        const finalScenes = job.sceneIds.map((sceneId) => getSceneById(sceneId)).filter(Boolean);
        const hasError = finalScenes.some((scene) => scene.status === 'error');
        const allDone = finalScenes.length > 0 && finalScenes.every((scene) => scene.status === 'done');

        job.status = allDone ? 'done' : hasError ? 'error' : 'done';
        job.completedAt = Date.now();

        sendAppLog(
            job.status === 'done' ? 'SUCCESS' : 'ERROR',
            `[Export] Job ${jobId} kết thúc: ${finalScenes.filter((scene) => scene.status === 'done').length} thành công, ${finalScenes.filter((scene) => scene.status === 'error').length} lỗi.`
        );
    }
}

function buildJobStatus(j) {
    const scenes = j.sceneIds.map((id) => getSceneById(id)).filter(Boolean).map(serializeScene);
    return {
        id: j.id,
        status: j.status,
        createdAt: j.createdAt,
        completedAt: j.completedAt,
        outputDir: j.outputDir,
        totalScenes: j.sceneIds.length,
        isPaused: j.isPaused,
        isAborted: j.isAborted,
        scenes
    };
}

ipcMain.handle('export:pause', async (_event, jobId) => {
    const job = exportJobs[jobId];
    if (job) {
        job.isPaused = true;
        sendAppLog('WARNING', `[Export] Job ${jobId} đã được tạm dừng.`);
        return { success: true };
    }
    return { success: false, error: 'Không tìm thấy job.' };
});

ipcMain.handle('export:resume', async (_event, jobId) => {
    const job = exportJobs[jobId];
    if (job) {
        job.isPaused = false;
        sendAppLog('INFO', `[Export] Job ${jobId} đã được tiếp tục.`);
        return { success: true };
    }
    return { success: false, error: 'Không tìm thấy job.' };
});

ipcMain.handle('export:stop', async (_event, jobId) => {
    const job = exportJobs[jobId];
    if (job) {
        job.isAborted = true;
        job.isPaused = false;
        job.status = 'aborted';
        releaseScenesForStoppedJob(job);
        sendAppLog('ERROR', `[Export] Job ${jobId} đã bị dừng bởi người dùng.`);
        return { success: true };
    }
    return { success: false, error: 'Không tìm thấy job.' };
});

app.whenReady().then(() => {
    initAppDirectories();
    createWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createWindow();
        }
    });
});

app.on('before-quit', () => {
    flowService.cleanup().catch(() => {});
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

function normalizeCookieText(rawValue) {
    let cleanText = String(rawValue || '').trim();

    if (
        (cleanText.startsWith('"') && cleanText.endsWith('"')) ||
        (cleanText.startsWith("'") && cleanText.endsWith("'"))
    ) {
        cleanText = cleanText.slice(1, -1);
    }

    return cleanText.replace(/\\"/g, '"').trim();
}

function parseCookieLine(cookieLine) {
    return cookieLine
        .split(';')
        .map((pair) => {
            const [name, ...rest] = pair.trim().split('=');
            const value = rest.join('=').trim();
            if (!name || !value) {
                return null;
            }

            return {
                name: name.trim(),
                value,
                domain: '.google.com',
                path: '/'
            };
        })
        .filter(Boolean);
}

function parseCookieGroupsFromBlob(rawValue) {
    const cleanText = normalizeCookieText(rawValue);
    if (!cleanText) {
        return [];
    }

    try {
        const parsed = JSON.parse(cleanText);

        if (Array.isArray(parsed) && parsed.length > 0 && Array.isArray(parsed[0])) {
            return parsed.filter((group) => Array.isArray(group) && group.length > 0);
        }

        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.name) {
            return [parsed];
        }

        if (parsed && parsed.name) {
            return [[parsed]];
        }
    } catch (_error) {
        // Fallback xuong line-by-line hoac chuoi cookie tho.
    }

    const lines = cleanText.split('\n').map((line) => line.trim()).filter(Boolean);
    const groups = [];

    lines.forEach((line) => {
        try {
            const parsedLine = JSON.parse(line);

            if (Array.isArray(parsedLine)) {
                groups.push(parsedLine);
            } else if (parsedLine && parsedLine.name) {
                groups.push([parsedLine]);
            }
        } catch (_lineError) {
            const cookies = parseCookieLine(line);
            if (cookies.length > 0) {
                groups.push(cookies);
            }
        }
    });

    if (groups.length > 0) {
        return groups;
    }

    const singleLineCookies = parseCookieLine(cleanText);
    return singleLineCookies.length > 0 ? [singleLineCookies] : [];
}

ipcMain.handle('auth:login-multi', async (_event, cookiesText) => {
    let cookieGroups = Array.isArray(cookiesText)
        ? cookiesText.flatMap((blob) => parseCookieGroupsFromBlob(blob))
        : [];
    let cleanText = String(Array.isArray(cookiesText) ? '' : cookiesText || '').trim();

    // Loại bỏ dấu nháy kép/nháy đơn bao quanh nếu do người dùng copy-paste lỗi
    if (
        (cleanText.startsWith('"') && cleanText.endsWith('"')) ||
        (cleanText.startsWith("'") && cleanText.endsWith("'"))
    ) {
        cleanText = cleanText.slice(1, -1);
    }
    
    // Xử lý dấu nháy bị escape (ví dụ \" -> ")
    cleanText = cleanText.replace(/\\"/g, '"');

    try {
        const parsed = JSON.parse(cleanText);

        if (Array.isArray(parsed) && parsed.length > 0 && parsed[0]?.name) {
            cookieGroups.push(parsed);
        } else if (Array.isArray(parsed) && parsed.length > 0 && Array.isArray(parsed[0])) {
            cookieGroups = parsed;
        }
    } catch (_error) {
        const lines = cleanText.split('\n').map((line) => line.trim()).filter(Boolean);

        lines.forEach((line) => {
            try {
                const parsedLine = JSON.parse(line);

                if (Array.isArray(parsedLine)) {
                    cookieGroups.push(parsedLine);
                } else if (parsedLine && parsedLine.name) {
                    cookieGroups.push([parsedLine]);
                }
            } catch (_lineError) {
                const cookies = line
                    .split(';')
                    .map((pair) => {
                        const [name, ...rest] = pair.trim().split('=');
                        const value = rest.join('=').trim();
                        if (!name || !value) {
                            return null;
                        }

                        return {
                            name: name.trim(),
                            value,
                            domain: '.google.com',
                            path: '/'
                        };
                    })
                    .filter(Boolean);

                if (cookies.length > 0) {
                    cookieGroups.push(cookies);
                }
            }
        });
    }

    if (!cookieGroups.length) {
        return { success: false, error: 'Không tìm thấy cookie hợp lệ.' };
    }

    const accounts = [];
    try {
        const results = await flowService.getMultipleAccountsInfo(cookieGroups);
        results.forEach((info, index) => {
            if (info && info.success) {
                accounts.push({
                    name: info.name || info.email || `Tài khoản ${index + 1}`,
                    email: info.email || `Tài khoản ${index + 1}`,
                    tier: info.tier,
                    credits: info.credits,
                    cookies: cookieGroups[index]
                });
            } else if (info) {
                sendAppLog('WARNING', `[Auth] Không thể xác minh account ${index + 1}: ${info.error}`);
            }
        });
    } catch (error) {
        sendAppLog('ERROR', `[Auth] Lỗi hệ thống khi xác minh: ${error.message}`);
    }

    authAccounts = accounts;

    if (!authAccounts.length) {
        return { success: false, error: 'Tất cả cookie đều không hợp lệ hoặc đã hết hạn.' };
    }

    return {
        success: true,
        accounts: authAccounts.map((account) => ({
            name: account.name,
            email: account.email,
            tier: account.tier,
            credits: account.credits
        }))
    };
});

ipcMain.handle('auth:logout', async () => {
    authAccounts = [];
    return { success: true };
});

ipcMain.handle('auth:status', () => ({
    success: true,
    authenticated: authAccounts.length > 0,
    accounts: authAccounts.map((account) => ({
        name: account.name,
        email: account.email,
        tier: account.tier,
        credits: account.credits
    }))
}));

ipcMain.handle('settings:get-output-folder', async () => ({
    success: true,
    folder: currentOutputDir
}));

ipcMain.handle('settings:select-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
        title: 'Chon thu muc luu video',
        properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled) {
        return { success: false, cancelled: true };
    }

    currentOutputDir = result.filePaths[0];
    ensureDir(currentOutputDir);

    return {
        success: true,
        folder: currentOutputDir
    };
});

ipcMain.handle('scene:create', async (_event, payload = {}) => {
    const scene = createSceneRecord(payload);
    appScenes.push(scene);

    return {
        success: true,
        scene: serializeScene(scene)
    };
});

ipcMain.handle('scene:generate', async (_event, payload = {}) => {
    const scene = createSceneRecord(payload);
    appScenes.push(scene);

    return {
        success: true,
        scene: serializeScene(scene)
    };
});

ipcMain.handle('scene:getAll', async () => ({
    success: true,
    scenes: appScenes.map(serializeScene)
}));

ipcMain.handle('scene:update', async (_event, sceneId, updates = {}) => {
    const scene = getSceneById(sceneId);
    if (!scene) {
        return { success: false, error: 'Không tìm thấy scene.' };
    }

    if (scene.status === 'running') {
        return { success: false, error: 'Scene đang được export.' };
    }

    const nextPrompt =
        typeof updates.prompt === 'string' ? updates.prompt : scene.prompt;
    const nextFirstFrame = Object.prototype.hasOwnProperty.call(updates, 'firstFrame')
        ? updates.firstFrame
        : scene.firstFrame;
    const nextLastFrame = Object.prototype.hasOwnProperty.call(updates, 'lastFrame')
        ? updates.lastFrame
        : scene.lastFrame;
    const nextAssetFrame = Object.prototype.hasOwnProperty.call(updates, 'assetFrame')
        ? updates.assetFrame
        : scene.assetFrame;
    const nextVoice = Object.prototype.hasOwnProperty.call(updates, 'voice')
        ? updates.voice
        : scene.voice;

    const hasMeaningfulChange =
        nextPrompt !== scene.prompt ||
        nextFirstFrame !== scene.firstFrame ||
        nextLastFrame !== scene.lastFrame ||
        nextAssetFrame !== scene.assetFrame ||
        nextVoice !== scene.voice;

    scene.prompt = nextPrompt;
    scene.firstFrame = nextFirstFrame;
    scene.lastFrame = nextLastFrame;
    scene.assetFrame = nextAssetFrame;
    scene.voice = nextVoice;

    if (hasMeaningfulChange) {
        markScenePending(scene);
    } else {
        scene.updatedAt = Date.now();
    }

    return {
        success: true,
        scene: serializeScene(scene)
    };
});

ipcMain.handle('scene:delete', async (_event, sceneId) => {
    const scene = getSceneById(sceneId);
    if (!scene) {
        return { success: false, error: 'Không tìm thấy scene.' };
    }

    if (scene.status === 'running' && isSceneInActiveExport(sceneId)) {
        return { success: false, error: 'Không thể xóa scene đang export.' };
    }

    appScenes = appScenes.filter((item) => item.id !== sceneId);
    return { success: true };
});

ipcMain.handle('files:open-path', async (_event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) {
        return { success: false, error: 'Không tìm thấy file local.' };
    }

    const errorMessage = await shell.openPath(filePath);
    if (errorMessage) {
        return { success: false, error: errorMessage };
    }

    return { success: true };
});

ipcMain.handle('files:show-item-in-folder', async (_event, filePath) => {
    if (!filePath || !fs.existsSync(filePath)) {
        return { success: false, error: 'Không tìm thấy file local.' };
    }

    shell.showItemInFolder(filePath);
    return { success: true };
});

ipcMain.handle('export:start', async (_event, payload = {}) => {
    if (!authAccounts.length) {
        return { success: false, error: 'Chưa đăng nhập tài khoản Flow nào.' };
    }

    const settings = normalizeSettings(payload.settings);
    const requestedSceneIds = Array.isArray(payload.sceneIds) ? payload.sceneIds : [];

    const sceneIds = (requestedSceneIds.length ? requestedSceneIds : appScenes.map((scene) => scene.id))
        .map((sceneId) => getSceneById(sceneId))
        .filter((scene) => scene && scene.prompt.trim())
        .map((scene) => scene.id);

    if (!sceneIds.length) {
        return { success: false, error: 'Không có scene hợp lệ để export.' };
    }

    const jobId = uuidv4();
    const outputDir = path.join(currentOutputDir, settings.projectName || jobId);
    ensureDir(outputDir);

    resetScenesForExport(sceneIds);

    exportJobs[jobId] = {
        id: jobId,
        status: 'running',
        settings,
        outputDir,
        sceneIds,
        startedAt: Date.now(),
        completedAt: null,
        isAborted: false,
        isPaused: false
    };

    processExportJob(jobId).catch((error) => {
        const job = exportJobs[jobId];
        if (job) {
            job.status = 'error';
            job.completedAt = Date.now();
        }
        sendAppLog('ERROR', `[Export] Job ${jobId} thất bại: ${error.message}`);
    });

    return {
        success: true,
        jobId,
        totalScenes: sceneIds.length,
        outputDir
    };
});

ipcMain.handle('export:status', async (_event, jobId) => {
    const job = exportJobs[jobId];
    if (!job) {
        return { success: false, error: 'Không tìm thấy export job.' };
    }

    return {
        success: true,
        ...buildJobStatus(job)
    };
});
ipcMain.handle('scene:resync-results', async (_event, sceneId) => {
    const scene = getSceneById(sceneId);
    if (!scene || !scene.flowProjectUrl) {
        return { success: false, error: 'Không tìm thấy link Project để đồng bộ.' };
    }

    if (!authAccounts.length) {
        return { success: false, error: 'Chưa đăng nhập tài khoản Flow.' };
    }

    const account = authAccounts[0];
    const outputDir = scene.outputDir || currentOutputDir;

    scene.status = 'running';
    scene.progress = 5;
    scene.updatedAt = Date.now();

    try {
        const result = await flowService.resyncVideo({
            cookies: account.cookies,
            flowProjectUrl: scene.flowProjectUrl,
            expectedOutputs: 4,
            onProgress: (p) => {
                scene.progress = p;
                scene.updatedAt = Date.now();
            }
        });

        if (result.success && result.videos.length) {
            const savedVideos = [...(scene.videos || [])];
            result.videos.forEach((video) => {
                const filename = `scene_${scene.id}_v${video.index + 1}.mp4`;
                const filepath = path.join(outputDir, filename);
                fs.writeFileSync(filepath, video.buffer);
                
                const existingIdx = savedVideos.findIndex(v => v.index === video.index);
                if (existingIdx >= 0) {
                    savedVideos[existingIdx] = { index: video.index, filename, filepath };
                } else {
                    savedVideos.push({ index: video.index, filename, filepath });
                }
            });

            scene.videos = savedVideos;
            scene.status = 'done';
            scene.progress = 100;
            scene.updatedAt = Date.now();
            return { success: true };
        }
        throw new Error(result.error || 'Không tìm thấy video bổ sung nào.');
    } catch (error) {
        scene.status = 'done'; 
        scene.updatedAt = Date.now();
        return { success: false, error: error.message };
    }
});
