const state = {
    authenticated: false,
    accounts: [],
    scenes: [],
    sceneDrafts: {},
    saveTimers: {},
    currentExportJobId: null,
    startTime: Date.now(),
    isFetchingScenes: false,
    isPollingExport: false,
    selectedSceneIds: new Set()
};

const elements = {
    cookieInputsContainer: document.getElementById('cookieInputsContainer'),
    cookieInputArea: document.getElementById('cookieInputArea'),
    toggleCookieInputBtn: document.getElementById('toggleCookieInputBtn'),
    accountListContainer: document.getElementById('accountListContainer'),
    loginBtn: document.getElementById('loginBtn'),
    outputPath: document.getElementById('outputPath'),
    selectFolderBtn: document.getElementById('selectFolderBtn'),
    projectName: document.getElementById('projectName'),
    regenerateProjectBtn: document.getElementById('regenerateProjectBtn'),
    promptInput: document.getElementById('promptInput'),
    generateBtn: document.getElementById('generateBtn'),
    exportBtn: document.getElementById('exportBtn'),
    importPromptBtn: document.getElementById('importPromptBtn'),
    importPromptInput: document.getElementById('importPromptInput'),
    modelSelect: document.getElementById('modelSelect'),
    voiceSelect: document.getElementById('voiceSelect'),
    quantitySelect: document.getElementById('quantitySelect'),
    aspectSelect: document.getElementById('aspectSelect'),
    renderThreads: document.getElementById('renderThreads'),
    renderDelay: document.getElementById('renderDelay'),
    debugModeToggle: document.getElementById('debugModeToggle'),
    scenesContainer: document.getElementById('scenesContainer'),
    overallProgress: document.getElementById('overallProgress'),
    overallProgressText: document.getElementById('overallProgressText'),
    addSceneBtn: document.getElementById('addSceneBtn'),
    deleteSelectedScenesBtn: document.getElementById('deleteSelectedScenesBtn'),
    selectAllScenes: document.getElementById('selectAllScenes'),
    logsContainer: document.getElementById('logsContainer'),
    logStatus: document.getElementById('logStatus'),
    footerStatusDot: document.getElementById('footerStatusDot'),
    footerApiStatus: document.getElementById('footerApiStatus'),
    statusDot: document.getElementById('statusDot'),
    statusText: document.getElementById('statusText'),
    runtimeDisplay: document.getElementById('runtimeDisplay'),
    statsDisplay: document.getElementById('statsDisplay'),
    previewModal: document.getElementById('previewModal'),
    previewContent: document.getElementById('previewContent'),
    closePreviewBtn: document.getElementById('closePreviewBtn'),
    pauseBtn: document.getElementById('pauseBtn'),
    resumeBtn: document.getElementById('resumeBtn'),
    stopJobBtn: document.getElementById('stopJobBtn')
};

function updateJobControlButtons({ hasJob = false, isPaused = false } = {}) {
    if (elements.pauseBtn) {
        elements.pauseBtn.classList.toggle('hidden', hasJob && isPaused);
        elements.pauseBtn.disabled = !hasJob;
    }

    if (elements.resumeBtn) {
        elements.resumeBtn.classList.toggle('hidden', !(hasJob && isPaused));
        elements.resumeBtn.disabled = !hasJob;
    }

    if (elements.stopJobBtn) {
        elements.stopJobBtn.disabled = !hasJob;
    }
}

const EMPTY_STATE_HTML = `
    <div class="px-8 py-10 text-center text-white/30">
        <div class="w-16 h-16 mx-auto mb-4 rounded-full border border-white/10 bg-black/30 flex items-center justify-center">
            <span class="material-symbols-outlined text-[28px] text-primary-yellow/70">movie_edit</span>
        </div>
        <div class="text-[12px] font-bold uppercase tracking-[0.18em] text-white/60">Chưa có scene nào</div>
        <div class="text-[11px] mt-2 leading-5 text-white/35">
            Dùng "Tạo cảnh quay" để tách prompt thành nhiều scene,<br />
            hoặc bấm dấu "+" để thêm một scene rỗng.
        </div>
    </div>
`;

document.addEventListener('DOMContentLoaded', () => {
    initEventListeners();
    initApp();
});

function initEventListeners() {
    elements.loginBtn?.addEventListener('click', handleLogin);
    elements.toggleCookieInputBtn?.addEventListener('click', handleToggleCookieEditor);
    elements.cookieInputsContainer?.addEventListener('click', handleCookieInputsClick);

    elements.generateBtn?.addEventListener('click', handleGenerate);
    elements.exportBtn?.addEventListener('click', handleExport);
    elements.addSceneBtn?.addEventListener('click', handleAddScene);
    elements.deleteSelectedScenesBtn?.addEventListener('click', handleDeleteSelectedScenes);
    elements.selectFolderBtn?.addEventListener('click', handleSelectFolder);
    elements.regenerateProjectBtn?.addEventListener('click', generateProjectId);
    
    // Pause/Resume/Stop controls
    elements.pauseBtn?.addEventListener('click', async () => {
        if (!state.currentExportJobId) return;
        const res = await window.electronAPI.pauseExport(state.currentExportJobId);
        if (res.success) {
            updateJobControlButtons({ hasJob: true, isPaused: true });
        }
    });

    elements.resumeBtn?.addEventListener('click', async () => {
        if (!state.currentExportJobId) return;
        const res = await window.electronAPI.resumeExport(state.currentExportJobId);
        if (res.success) {
            updateJobControlButtons({ hasJob: true, isPaused: false });
        }
    });

    elements.stopJobBtn?.addEventListener('click', async () => {
        if (!state.currentExportJobId) return;
        if (confirm('Bạn có chắc chắn muốn dừng hẳn toàn bộ quá trình render này không?')) {
            await stopCurrentExport({
                logMessage: 'Đã dừng quá trình xuất video hiện tại.'
            });
        }
    });

    elements.importPromptBtn?.addEventListener('click', () => elements.importPromptInput?.click());
    elements.importPromptInput?.addEventListener('change', handleImportPrompt);

    elements.selectAllScenes?.addEventListener('change', (event) => {
        const checked = Boolean(event.target.checked);
        if (checked) {
            state.scenes.forEach((scene) => state.selectedSceneIds.add(scene.id));
        } else {
            state.selectedSceneIds.clear();
        }
        renderScenes();
    });

    elements.accountListContainer?.addEventListener('click', (event) => {
        const logoutButton = event.target.closest('.account-logout-btn');
        if (logoutButton) {
            handleLogout();
        }
    });

    elements.scenesContainer?.addEventListener('input', handleSceneContainerInput);
    elements.scenesContainer?.addEventListener('blur', handleSceneContainerBlur, true);
    elements.scenesContainer?.addEventListener('click', handleSceneContainerClick);
    elements.scenesContainer?.addEventListener('click', async (event) => {
        const resyncBtn = event.target.closest('.scene-resync-btn');
        if (resyncBtn) {
            const sceneId = resyncBtn.dataset.sceneId;
            await handleResync(sceneId);
        }
    });
    elements.scenesContainer?.addEventListener('change', (event) => {
        const checkbox = event.target.closest('.scene-select');
        if (checkbox) {
            const id = checkbox.dataset.id;
            if (checkbox.checked) {
                state.selectedSceneIds.add(id);
            } else {
                state.selectedSceneIds.delete(id);
            }
        }
    });

    elements.closePreviewBtn?.addEventListener('click', closePreview);
    elements.previewModal?.addEventListener('click', (event) => {
        if (event.target === elements.previewModal) {
            closePreview();
        }
    });
}

async function stopCurrentExport({ logMessage = '' } = {}) {
    if (!state.currentExportJobId) {
        return { success: false, error: 'Không có tiến trình export nào đang chạy.' };
    }

    const jobId = state.currentExportJobId;

    try {
        const res = await window.electronAPI.stopExport(jobId);
        if (!res?.success) {
            throw new Error(res?.error || 'Không thể dừng export hiện tại.');
        }

        state.currentExportJobId = null;
        state.isPollingExport = false;
        setExportButtonBusy(false);
        updateJobControlButtons();
        await fetchScenes();

        if (logMessage) {
            addLog('WARNING', logMessage);
        }

        return { success: true };
    } catch (error) {
        addLog('ERROR', error.message);
        return { success: false, error: error.message };
    }
}

function createCookieInputRow(value = '') {
    const row = document.createElement('div');
    row.className = 'cookie-input-row';
    row.innerHTML = `
        <textarea class="cookie-input cookie-json-input" placeholder="Cookie 1 | Dán JSON cookie hoặc chuỗi cookie vào đây..."></textarea>
        <button class="cookie-remove-btn w-9 h-9 shrink-0 flex items-center justify-center rounded border border-white/10 bg-black/20 text-white/20 hover:text-red-400 hover:border-red-400/20 transition-colors" type="button" title="Xóa ô cookie">
            <span class="material-symbols-outlined text-[16px] pointer-events-none">close</span>
        </button>
    `;

    const textarea = row.querySelector('.cookie-json-input');
    if (textarea) {
        textarea.value = value;
    }

    return row;
}

function resetCookieInputs(values = ['']) {
    if (!elements.cookieInputsContainer) {
        return;
    }

    const rows = Array.isArray(values) && values.length > 0 ? values : [''];
    elements.cookieInputsContainer.innerHTML = '';
    rows.forEach((value) => {
        elements.cookieInputsContainer.appendChild(createCookieInputRow(value));
    });
    updateCookieInputLabels();
}

function ensureCookieInputRow() {
    if (!elements.cookieInputsContainer) {
        return;
    }

    const rows = elements.cookieInputsContainer.querySelectorAll('.cookie-input-row');
    if (!rows.length) {
        elements.cookieInputsContainer.appendChild(createCookieInputRow());
    }
}

function handleToggleCookieEditor() {
    if (!elements.cookieInputArea) {
        return;
    }

    if (elements.cookieInputArea.classList.contains('hidden')) {
        resetCookieInputs(['']);
        elements.cookieInputArea.classList.remove('hidden');
        elements.cookieInputsContainer?.querySelector('.cookie-json-input')?.focus();
        return;
    }

    addCookieInputField();
}

function updateCookieInputLabels() {
    const rows = Array.from(elements.cookieInputsContainer?.querySelectorAll('.cookie-input-row') || []);

    rows.forEach((row, index) => {
        const input = row.querySelector('.cookie-json-input');
        const removeButton = row.querySelector('.cookie-remove-btn');

        if (input) {
            input.placeholder = `Cookie ${index + 1} | Dán JSON cookie hoặc chuỗi cookie vào đây...`;
        }

        if (removeButton) {
            removeButton.classList.toggle('hidden', rows.length <= 1);
        }
    });
}

function addCookieInputField(value = '') {
    ensureCookieInputRow();
    if (!elements.cookieInputsContainer) {
        return;
    }

    const initialValue = typeof value === 'string' ? value : '';
    const row = createCookieInputRow(initialValue);
    elements.cookieInputsContainer.appendChild(row);
    updateCookieInputLabels();
    row.querySelector('.cookie-json-input')?.focus();
}

function handleCookieInputsClick(event) {
    const removeButton = event.target.closest('.cookie-remove-btn');
    if (!removeButton) {
        return;
    }

    const row = removeButton.closest('.cookie-input-row');
    const rows = Array.from(elements.cookieInputsContainer?.querySelectorAll('.cookie-input-row') || []);
    if (!row || rows.length <= 1) {
        return;
    }

    row.remove();
    ensureCookieInputRow();
    updateCookieInputLabels();
}

function getCookieInputValues() {
    return Array.from(elements.cookieInputsContainer?.querySelectorAll('.cookie-json-input') || [])
        .map((input) => input.value.trim())
        .filter(Boolean);
}

async function initApp() {
    generateProjectId();
    resetCookieInputs(['']);
    bindAppLogs();
    updateJobControlButtons();

    if (!window.electronAPI) {
        addLog('ERROR', 'Không tìm thấy cầu nối Electron. Hãy khởi động lại app bằng npm start.');
        return;
    }

    await syncOutputFolder();
    await checkAuthStatus();
    await fetchScenes();
    startPolling();
    startRuntimeTimer();
    addLog('INFO', 'Lumina Studio đã sẵn sàng.');
}

function bindAppLogs() {
    if (!window.electronAPI?.onAppLog) {
        return;
    }

    window.electronAPI.onAppLog((entry) => {
        if (entry?.msg) {
            addLog(entry.level || 'INFO', entry.msg);
        }
    });
}

function generateProjectId() {
    const hex = () => Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
    const projectId = `${hex().slice(1)}-${hex()}-${hex()}-${hex().slice(1)}${hex().slice(1)}-${hex()}${hex()}${hex().slice(1)}`;
    if (elements.projectName) {
        elements.projectName.textContent = projectId;
    }
}

async function syncOutputFolder() {
    try {
        const data = await window.electronAPI.getOutputFolder();
        if (data?.success && elements.outputPath) {
            elements.outputPath.textContent = data.folder;
        }
    } catch (error) {
        addLog('ERROR', `Không thể lấy thư mục output: ${error.message}`);
    }
}

async function checkAuthStatus() {
    try {
        const data = await window.electronAPI.getAuthStatus();
        state.authenticated = Boolean(data?.authenticated);
        state.accounts = Array.isArray(data?.accounts) ? data.accounts : [];
        updateAuthUI();
    } catch (error) {
        addLog('ERROR', `Không thể kiểm tra trạng thái Flow: ${error.message}`);
    }
}

function updateAuthUI() {
    if (state.authenticated) {
        elements.statusDot.className = 'w-1.5 h-1.5 rounded-full bg-green-500 shadow-[0_0_8px_rgba(34,197,94,0.4)]';
        elements.statusText.textContent = `Flow trực tuyến (${state.accounts.length} tài khoản)`;
        elements.footerStatusDot.className = 'w-1.5 h-1.5 rounded-full bg-green-500';
        elements.footerApiStatus.textContent = 'FLOW: ĐÃ KẾT NỐI';
        elements.logStatus.textContent = 'TRẠNG THÁI: ONLINE';

        if (elements.accountListContainer) {
            elements.accountListContainer.innerHTML = state.accounts.map((account) => {
                const displayName = account.name || account.email || 'Không rõ tài khoản';

                return `
                    <div class="bg-black/40 border border-white/10 rounded-lg overflow-hidden shrink-0 group/account">
                        <div class="flex items-center min-h-[52px] px-3 gap-3">
                            <div class="flex flex-col justify-center min-w-0 flex-1 py-2">
                                <span class="text-[8px] font-bold text-white/30 uppercase tracking-tighter">Tài khoản</span>
                                <span class="text-[11px] font-medium text-white/90 truncate" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
                            </div>
                            <div class="w-px self-stretch bg-white/10"></div>
                            <div class="flex flex-col shrink-0 py-2">
                                <span class="text-[8px] font-bold text-white/30 uppercase tracking-tighter">Gói</span>
                                <span class="text-[10px] font-black text-primary-yellow uppercase tracking-tight">${escapeHtml(account.tier || 'N/A')}</span>
                            </div>
                            <div class="w-px self-stretch bg-white/10"></div>
                            <div class="flex flex-col shrink-0 py-2 min-w-[48px]">
                                <span class="text-[8px] font-bold text-white/30 uppercase tracking-tighter">Số credit</span>
                                <span class="text-[11px] font-mono text-white/80">${escapeHtml(String(account.credits ?? 'N/A'))}</span>
                            </div>
                            <div class="w-px self-stretch bg-white/10"></div>
                            <button class="account-logout-btn text-white/20 hover:text-red-500 transition-colors" title="Đăng xuất">
                                <span class="material-symbols-outlined text-[18px]">logout</span>
                            </button>
                        </div>
                    </div>
                `;
            }).join('');

            elements.accountListContainer.classList.remove('hidden');
        }

        elements.cookieInputArea?.classList.add('hidden');
    } else {
        elements.statusDot.className = 'w-1.5 h-1.5 rounded-full bg-yellow-500';
        elements.statusText.textContent = 'Chưa kết nối Flow';
        elements.footerStatusDot.className = 'w-1.5 h-1.5 rounded-full bg-yellow-500';
        elements.footerApiStatus.textContent = 'FLOW: CHƯA KẾT NỐI';
        elements.logStatus.textContent = 'TRẠNG THÁI: OFFLINE';

        if (elements.accountListContainer) {
            elements.accountListContainer.innerHTML = '';
            elements.accountListContainer.classList.add('hidden');
        }

        elements.cookieInputArea?.classList.remove('hidden');
        ensureCookieInputRow();
        updateCookieInputLabels();
    }
}

async function handleLogin() {
    const cookieValues = getCookieInputValues();
    if (!cookieValues.length) {
        addLog('WARNING', 'Hãy dán cookie JSON hoặc chuỗi cookie trước khi đăng nhập.');
        return;
    }

    elements.loginBtn.disabled = true;
    elements.loginBtn.innerHTML = '<span class="material-symbols-outlined text-[16px] animate-spin">progress_activity</span> ĐANG ĐĂNG NHẬP...';

    try {
        const data = await window.electronAPI.loginMulti(cookieValues);
        if (!data?.success) {
            throw new Error(data?.error || 'Đăng nhập Flow thất bại.');
        }

        state.authenticated = true;
        state.accounts = Array.isArray(data.accounts) ? data.accounts : [];
        resetCookieInputs(['']);
        updateAuthUI();
        addLog('SUCCESS', `Đăng nhập thành công ${state.accounts.length} tài khoản Flow.`);
    } catch (error) {
        state.authenticated = false;
        state.accounts = [];
        updateAuthUI();
        addLog('ERROR', error.message);
    } finally {
        elements.loginBtn.disabled = false;
        elements.loginBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">login</span> ĐĂNG NHẬP FLOW';
    }
}

async function handleLogout() {
    try {
        const data = await window.electronAPI.logout();
        if (data?.success) {
            state.authenticated = false;
            state.accounts = [];
            resetCookieInputs(['']);
            updateAuthUI();
            addLog('INFO', 'Đã đăng xuất tất cả tài khoản Flow.');
        }
    } catch (error) {
        addLog('ERROR', `Đăng xuất thất bại: ${error.message}`);
    }
}

async function handleGenerate() {
    const rawInput = elements.promptInput?.value.trim();
    if (!rawInput) {
        addLog('WARNING', 'Hãy nhập prompt để tạo scene.');
        return;
    }

    const prompts = rawInput
        .split(/\n\s*\n/)
        .map((prompt) => prompt.trim())
        .filter(Boolean);

    if (!prompts.length) {
        addLog('WARNING', 'Không tìm thấy prompt hợp lệ.');
        return;
    }

    elements.generateBtn.disabled = true;
    elements.generateBtn.innerHTML = '<span class="material-symbols-outlined text-[16px] animate-spin">progress_activity</span> ĐANG TẠO SCENE...';

    try {
        for (const prompt of prompts) {
            const data = await window.electronAPI.createScene({ prompt });
            if (!data?.success) {
                throw new Error(data?.error || 'Không thể tạo scene.');
            }
        }

        if (elements.promptInput) {
            elements.promptInput.value = '';
        }

        await fetchScenes();
        addLog('SUCCESS', `Đã thêm ${prompts.length} scene vào bảng.`);
    } catch (error) {
        addLog('ERROR', `Tạo scene thất bại: ${error.message}`);
    } finally {
        elements.generateBtn.disabled = false;
        elements.generateBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">auto_awesome</span> TẠO CẢNH QUAY';
    }
}

async function handleAddScene() {
    try {
        const data = await window.electronAPI.createScene({ prompt: '' });
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể tạo scene rỗng.');
        }

        await fetchScenes();
        addLog('INFO', 'Đã thêm một scene rỗng.');
    } catch (error) {
        addLog('ERROR', error.message);
    }
}

async function fetchScenes() {
    if (state.isFetchingScenes) {
        return;
    }

    state.isFetchingScenes = true;

    try {
        const data = await window.electronAPI.getScenes();
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể tải danh sách scene.');
        }

        applySceneSnapshot(data.scenes);
    } catch (error) {
        addLog('ERROR', `Không thể đồng bộ scene: ${error.message}`);
    } finally {
        state.isFetchingScenes = false;
    }
}

function applySceneSnapshot(nextScenes, options = {}) {
    const incomingScenes = Array.isArray(nextScenes) ? nextScenes : [];
    const shouldMergeWithExisting = Boolean(options.mergeWithExisting);
    const oldScenes = [...state.scenes];

    if (!shouldMergeWithExisting || !state.scenes.length) {
        state.scenes = incomingScenes;
    } else {
        const mergedScenes = new Map(state.scenes.map((scene) => [scene.id, scene]));

        incomingScenes.forEach((scene) => {
            mergedScenes.set(scene.id, scene);
        });

        state.scenes = Array.from(mergedScenes.values()).sort((first, second) => {
            const firstCreatedAt = Number(first.createdAt) || 0;
            const secondCreatedAt = Number(second.createdAt) || 0;
            if (firstCreatedAt !== secondCreatedAt) {
                return firstCreatedAt - secondCreatedAt;
            }

            return String(first.id || '').localeCompare(String(second.id || ''));
        });
    }

    const hasChanged = checkScenesChanged(oldScenes, state.scenes);
    if (hasChanged || options.force) {
        renderScenes();
        updateStats();
        updateOverallProgress();
    }
}

function checkScenesChanged(oldScenes, nextScenes) {
    if (oldScenes.length !== nextScenes.length) return true;
    
    for (let i = 0; i < oldScenes.length; i++) {
        const old = oldScenes[i];
        const next = nextScenes[i];
        
        if (old.id !== next.id) return true;
        if (old.status !== next.status) return true;
        if (old.progress !== next.progress) return true;
        if (old.error !== next.error) return true;
        if ((old.videos?.length || 0) !== (next.videos?.length || 0)) return true;
        if (old.prompt !== next.prompt) return true;
        if (old.firstFrame !== next.firstFrame) return true;
        if (old.lastFrame !== next.lastFrame) return true;
        if (old.assetFrame !== next.assetFrame) return true;
        if (old.voice !== next.voice) return true;
    }
    
    return false;
}

function getDisplayScene(scene) {
    const draftPrompt = state.sceneDrafts[scene.id];
    return {
        ...scene,
        prompt: typeof draftPrompt === 'string' ? draftPrompt : scene.prompt
    };
}

function renderScenes() {
    const activePrompt = captureActivePrompt();
    const scenes = state.scenes.map(getDisplayScene);

    if (!scenes.length) {
        elements.scenesContainer.innerHTML = EMPTY_STATE_HTML;
        if (elements.selectAllScenes) {
            elements.selectAllScenes.checked = false;
        }
        return;
    }

    elements.scenesContainer.innerHTML = scenes.map((scene, index) => renderSceneRow(scene, index)).join('');
    restoreActivePrompt(activePrompt);
}

function renderSceneRow(scene, index) {
    const videos = Array.isArray(scene.videos) ? scene.videos : [];
    const errorHtml = scene.error
        ? `<div class="text-[9px] leading-4 text-red-400/80 text-center px-1 mt-1">${escapeHtml(scene.error)}</div>`
        : '';
    const rowClass = getSceneRowClass(scene.status);

    return `
        <div class="px-4 py-3 text-[12px] border-b border-white/5 scene-row ${rowClass}" data-scene-id="${scene.id}" style="display: grid; grid-template-columns: 30px 45px 254px minmax(180px, 1fr) 164px 340px; gap: 16px; align-items: center;">
            <div class="flex items-center justify-center">
                <input type="checkbox" class="w-3 h-3 rounded accent-primary-yellow cursor-pointer scene-select" data-id="${scene.id}" ${state.selectedSceneIds.has(scene.id) ? 'checked' : ''} />
            </div>
            <div class="flex items-center font-mono text-white/30 text-[10px]" style="height: 46px;">#${String(index + 1).padStart(3, '0')}</div>
            <div class="flex justify-center items-center" style="height: 46px; gap: 4px;">
                ${renderFrameSlot(scene, 'first')}
                ${renderFrameSlot(scene, 'last')}
                ${renderFrameSlot(scene, 'asset')}
            </div>
            <div class="flex items-center w-[100%] min-w-0" style="height: 46px;">
                <textarea class="block w-full bg-black/30 border border-white/10 rounded text-[10px] text-white/70 font-light resize-none focus:border-primary-yellow/30 focus:text-white outline-none transition-all overflow-hidden box-border m-0 scene-prompt" data-scene-id="${scene.id}" ${scene.status === 'running' ? 'disabled' : ''} placeholder="Nhập mô tả cảnh quay..." style="height: 46px; line-height: 44px; padding: 0 8px;">${escapeHtml(scene.prompt || '')}</textarea>
            </div>
            <div class="flex flex-col justify-center" style="height: 46px; width: 164px;">
                ${renderStatusBadge(scene)}
                ${errorHtml}
            </div>
            <div class="flex justify-center items-center" style="height: 46px; gap: 4px;">
                ${renderVideoSlots(videos)}
                ${scene.flowProjectUrl && !scene.trackingId ? `
                    <button class="scene-resync-btn w-10 h-10 flex items-center justify-center rounded-full bg-white/5 text-white/40 hover:bg-white/10 hover:text-primary-yellow transition-all ml-2" data-scene-id="${scene.id}" title="Đồng bộ lại video bị thiếu từ Flow">
                        <span class="material-symbols-outlined text-[18px]">sync</span>
                    </button>
                ` : ''}
            </div>
        </div>
    `;
}

function renderFrameSlot(scene, frameType) {
    const frameData = frameType === 'first'
        ? scene.firstFrame
        : frameType === 'last'
            ? scene.lastFrame
            : scene.assetFrame;
    const label = frameType === 'first'
        ? 'Ảnh đầu'
        : frameType === 'last'
            ? 'Ảnh cuối'
            : 'Asset';

    return `
        <div class="rounded-[4px] border ${frameData ? 'border-solid border-primary-yellow/50' : 'border-dashed border-white/10'} bg-black/20 relative overflow-hidden cursor-pointer hover:border-primary-yellow/50 transition-all group img-upload-slot box-border" data-action="upload-frame" data-scene-id="${scene.id}" data-frame="${frameType}" title="${label}" style="width: 82px; height: 46px; min-width: 82px;">
            ${frameData
                ? `<img src="${frameData}" class="absolute inset-0 w-full h-full object-cover rounded-[4px]" alt="${label}" />`
                : `<div class="absolute inset-0 flex flex-col items-center justify-center"><span class="material-symbols-outlined text-[18px] text-white/10 group-hover:text-primary-yellow/60 transition-colors">add_a_photo</span><span class="text-[7px] font-bold text-white/10 uppercase tracking-tighter group-hover:text-primary-yellow/40 mt-0.5">${label}</span></div>`}
        </div>
    `;
}

async function handleResync(sceneId) {
    if (!sceneId) return;
    
    addLog('INFO', `Đang bắt đầu đồng bộ lại kết quả cho scene ${sceneId}...`);
    
    try {
        const data = await window.electronAPI.resyncSceneResults(sceneId);
        if (data?.success) {
            addLog('SUCCESS', `Đồng bộ thành công scene ${sceneId}.`);
            await fetchScenes();
        } else {
            throw new Error(data?.error || 'Đồng bộ thất bại.');
        }
    } catch (error) {
        addLog('ERROR', `Đồng bộ lỗi: ${error.message}`);
    }
}


function renderStatusBadge(scene) {
    switch (scene.status) {
        case 'running':
            const progress = scene.progress || 0;
            return `
                <div class="status-badge text-white border-transparent font-black shadow-lg shadow-primary-yellow/20 relative" 
                     style="background: linear-gradient(to right, #f97316 ${progress}%, rgba(249, 115, 22, 0.15) ${progress}%); transition: background 0.3s ease;">
                    <span class="relative z-10">ĐANG XUẤT ${progress}%</span>
                </div>
            `;
        case 'done':
            return `
                <div class="status-badge bg-green-500/10 text-green-500 border-green-500/20">
                    HOÀN THÀNH
                </div>
            `;
        case 'error':
            return `
                <div class="status-badge bg-red-500/10 text-red-500 border-red-500/20">
                    LỖI
                </div>
            `;
        case 'queue':
            return `
                <div class="status-badge bg-white/5 text-white/40 border-white/10">
                    CHỜ XUẤT
                </div>
            `;
        default:
            return `
                <div class="status-badge bg-white/5 text-white/40 border-white/10">
                    SẴN SÀNG
                </div>
            `;
    }
}

function renderVideoSlots(videos) {
    return Array.from({ length: 4 }, (_, index) => {
        const video = videos[index];
        if (!video) {
            return `
                <div class="rounded-[4px] border border-dashed border-white/10 bg-black/20 flex flex-col items-center justify-center opacity-40 box-border" style="width: 82px; height: 46px; min-width: 82px;">
                    <span class="material-symbols-outlined text-[14px] text-white/20">videocam</span>
                    <span class="text-[7px] font-bold text-white/10 mt-0.5 uppercase">Slot ${index + 1}</span>
                </div>
            `;
        }

        return `
            <div class="rounded-[4px] border border-solid border-green-500/20 bg-black/40 relative overflow-hidden group box-border" style="width: 82px; height: 46px; min-width: 82px;">
                <div class="absolute inset-0 cursor-pointer" data-action="preview-video" data-video-url="${escapeHtml(video.url)}">
                    <video src="${escapeHtml(video.url)}" class="w-full h-full object-cover opacity-85 rounded-[4px]" muted playsinline preload="metadata"></video>
                    <div class="absolute inset-0 flex items-center justify-center bg-black/35 group-hover:bg-black/15 transition-colors rounded-[4px]">
                        <span class="material-symbols-outlined text-[16px] text-primary-yellow drop-shadow-md">play_circle</span>
                    </div>
                </div>
                <button class="absolute top-1 right-1 w-5 h-5 rounded-full bg-black/70 text-white/60 hover:text-primary-yellow flex items-center justify-center transition-all scale-0 group-hover:scale-100" data-action="reveal-video" data-filepath="${escapeHtml(video.filepath)}" title="Mở file trong thư mục">
                    <span class="material-symbols-outlined text-[12px] pointer-events-none">folder</span>
                </button>
            </div>
        `;
    }).join('');
}

function getSceneRowClass(status) {
    switch (status) {
        case 'running':
            return 'bg-primary-yellow/[0.03]';
        case 'error':
            return 'bg-red-500/[0.03]';
        default:
            return 'hover:bg-white/[0.02]';
    }
}

function captureActivePrompt() {
    const activeElement = document.activeElement;
    if (!activeElement || !activeElement.classList?.contains('scene-prompt')) {
        return null;
    }

    return {
        sceneId: activeElement.dataset.sceneId,
        selectionStart: activeElement.selectionStart,
        selectionEnd: activeElement.selectionEnd
    };
}

function restoreActivePrompt(snapshot) {
    if (!snapshot?.sceneId) {
        return;
    }

    const textarea = elements.scenesContainer.querySelector(`.scene-prompt[data-scene-id="${snapshot.sceneId}"]`);
    if (!textarea) {
        return;
    }

    textarea.focus();
    textarea.setSelectionRange(snapshot.selectionStart, snapshot.selectionEnd);
}

function handleSceneContainerInput(event) {
    const textarea = event.target.closest('.scene-prompt');
    if (!textarea) {
        return;
    }

    const sceneId = textarea.dataset.sceneId;
    state.sceneDrafts[sceneId] = textarea.value;
    scheduleSceneSave(sceneId);
}

function handleSceneContainerBlur(event) {
    const textarea = event.target.closest('.scene-prompt');
    if (!textarea) {
        return;
    }

    flushSceneSave(textarea.dataset.sceneId);
}

function scheduleSceneSave(sceneId) {
    if (state.saveTimers[sceneId]) {
        clearTimeout(state.saveTimers[sceneId]);
    }

    state.saveTimers[sceneId] = setTimeout(() => {
        flushSceneSave(sceneId);
    }, 400);
}

async function flushSceneSave(sceneId) {
    if (state.saveTimers[sceneId]) {
        clearTimeout(state.saveTimers[sceneId]);
        delete state.saveTimers[sceneId];
    }

    if (!Object.prototype.hasOwnProperty.call(state.sceneDrafts, sceneId)) {
        return;
    }

    const prompt = state.sceneDrafts[sceneId];

    try {
        const data = await window.electronAPI.updateScene(sceneId, { prompt });
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể lưu prompt scene.');
        }

        if (state.sceneDrafts[sceneId] === prompt) {
            delete state.sceneDrafts[sceneId];
        }
    } catch (error) {
        addLog('ERROR', `Lưu prompt scene thất bại: ${error.message}`);
    }
}

async function flushAllSceneDrafts() {
    const sceneIds = Object.keys(state.sceneDrafts);
    for (const sceneId of sceneIds) {
        await flushSceneSave(sceneId);
    }
}

async function handleSceneContainerClick(event) {
    const actionTarget = event.target.closest('[data-action]');
    if (!actionTarget) {
        return;
    }

    switch (actionTarget.dataset.action) {
        case 'upload-frame':
            await handleUploadFrame(actionTarget.dataset.sceneId, actionTarget.dataset.frame);
            break;
        case 'preview-video':
            openPreview(actionTarget.dataset.videoUrl);
            break;
        case 'preview-scene':
            previewScene(actionTarget.dataset.sceneId);
            break;
        case 'reveal-video':
            await revealVideo(actionTarget.dataset.filepath);
            break;
        case 'reveal-scene':
            await revealScene(actionTarget.dataset.sceneId);
            break;
        default:
            break;
    }
}

async function handleUploadFrame(sceneId, frameType) {
    const scene = state.scenes.find((item) => item.id === sceneId);
    if (!scene) {
        return;
    }

    if (scene.status === 'running') {
        addLog('WARNING', 'Không thể thay frame khi scene đang export.');
        return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';

    input.onchange = (changeEvent) => {
        const file = changeEvent.target.files?.[0];
        if (!file) {
            return;
        }

        const reader = new FileReader();
        reader.onload = async (readerEvent) => {
            try {
                const frameData = readerEvent.target?.result;
                const updates = frameType === 'first'
                    ? { firstFrame: frameData }
                    : frameType === 'last'
                        ? { lastFrame: frameData }
                        : { assetFrame: frameData };
                const data = await window.electronAPI.updateScene(sceneId, updates);
                if (!data?.success) {
                    throw new Error(data?.error || 'Không thể cập nhật frame.');
                }

                await fetchScenes();
                addLog('SUCCESS', `${frameType === 'first' ? 'Ảnh đầu' : 'Ảnh cuối'} đã được tải lên.`);
            } catch (error) {
                addLog('ERROR', error.message);
            }
        };

        reader.readAsDataURL(file);
    };

    input.click();
}

function previewScene(sceneId) {
    const scene = state.scenes.find((item) => item.id === sceneId);
    if (!scene?.videos?.length) {
        addLog('WARNING', 'Scene này chưa có video để xem trước.');
        return;
    }

    openPreview(scene.videos[0].url);
}

async function revealScene(sceneId) {
    const scene = state.scenes.find((item) => item.id === sceneId);
    if (!scene?.videos?.length) {
        addLog('WARNING', 'Scene này chưa có video local.');
        return;
    }

    await revealVideo(scene.videos[0].filepath);
}

function openPreview(videoUrl) {
    if (!videoUrl || !elements.previewModal || !elements.previewContent) {
        return;
    }

    elements.previewContent.innerHTML = `
        <video controls autoplay class="w-full h-full bg-black" playsinline>
            <source src="${escapeHtml(videoUrl)}" type="video/mp4" />
        </video>
    `;

    elements.previewModal.classList.remove('hidden');
    elements.previewModal.classList.add('flex');
}

function closePreview() {
    elements.previewModal?.classList.add('hidden');
    elements.previewModal?.classList.remove('flex');
    if (elements.previewContent) {
        elements.previewContent.innerHTML = '';
    }
}

async function revealVideo(filePath) {
    if (!filePath) {
        return;
    }

    try {
        const data = await window.electronAPI.showItemInFolder(filePath);
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể mở file local.');
        }
    } catch (error) {
        addLog('ERROR', error.message);
    }
}

async function handleDeleteSelectedScenes() {
    const ids = Array.from(state.selectedSceneIds).filter(Boolean);

    if (!ids.length) {
        addLog('WARNING', 'Hãy chọn ít nhất một scene để xóa.');
        return;
    }

    const runningSelectedScenes = ids.filter((sceneId) => {
        const scene = state.scenes.find((item) => item.id === sceneId);
        return scene?.status === 'running';
    });

    const confirmMessage = runningSelectedScenes.length > 0
        ? `Bạn có chắc muốn xóa ${ids.length} scene? Các scene đang export sẽ được dừng trước khi xóa.`
        : `Bạn có chắc muốn xóa ${ids.length} scene?`;

    if (!window.confirm(confirmMessage)) {
        return;
    }

    if (runningSelectedScenes.length > 0 && state.currentExportJobId) {
        const stopped = await stopCurrentExport({
            logMessage: 'Đã dừng export hiện tại để xóa các scene đang chạy.'
        });

        if (!stopped.success) {
            return;
        }
    }

    let deletedCount = 0;

    for (const sceneId of ids) {
        try {
            const data = await window.electronAPI.deleteScene(sceneId);
            if (!data?.success) {
                addLog('WARNING', data?.error || `Không thể xóa scene ${sceneId}.`);
                continue;
            }

            delete state.sceneDrafts[sceneId];
            if (state.saveTimers[sceneId]) {
                clearTimeout(state.saveTimers[sceneId]);
                delete state.saveTimers[sceneId];
            }

            deletedCount += 1;
        } catch (error) {
            addLog('ERROR', error.message);
        }
    }

    if (deletedCount > 0) {
        state.selectedSceneIds.clear();
        await fetchScenes();
        addLog('INFO', `Đã xóa ${deletedCount} scene.`);
    }

    if (elements.selectAllScenes) {
        elements.selectAllScenes.checked = false;
    }
}

async function handleSelectFolder() {
    try {
        const data = await window.electronAPI.selectFolder();
        if (data?.success) {
            elements.outputPath.textContent = data.folder;
            addLog('SUCCESS', `Thư mục output mới: ${data.folder}`);
            return;
        }

        if (!data?.cancelled) {
            throw new Error(data?.error || 'Không thể chọn thư mục output.');
        }
    } catch (error) {
        addLog('ERROR', error.message);
    }
}

async function handleExport() {
    if (!state.authenticated) {
        addLog('WARNING', 'Hãy đăng nhập Flow trước khi tạo video.');
        return;
    }

    if (state.currentExportJobId) {
        addLog('WARNING', 'Đang có một tiến trình export chạy. Vui lòng chờ hoàn tất.');
        return;
    }

    await flushAllSceneDrafts();

    const sceneIds = state.scenes
        .filter((scene) => String(scene.prompt || '').trim())
        .map((scene) => scene.id);

    if (!sceneIds.length) {
        addLog('WARNING', 'Không có scene nào có prompt để export.');
        return;
    }

    const settings = {
        projectName: elements.projectName?.textContent.trim(),
        model: elements.modelSelect?.value,
        voiceName: elements.voiceSelect?.value?.trim() || '',
        aspect: elements.aspectSelect?.value,
        quantity: elements.quantitySelect?.value,
        renderThreads: Number.parseInt(elements.renderThreads?.value, 10) || 1,
        renderDelay: (Number.parseInt(elements.renderDelay?.value, 10) || 2) * 1000,
        debugMode: Boolean(elements.debugModeToggle?.checked)
    };

    setExportButtonBusy(true);
    addLog('INFO', `Bắt đầu tạo video cho ${sceneIds.length} scene.`);

    try {
        const data = await window.electronAPI.exportVideo(sceneIds, settings);
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể bắt đầu export.');
        }

        state.currentExportJobId = data.jobId;
        updateJobControlButtons({ hasJob: true, isPaused: false });
        addLog('SUCCESS', `Đã tạo job export ${data.jobId}.`);
        await fetchScenes();
    } catch (error) {
        state.currentExportJobId = null;
        setExportButtonBusy(false);
        updateJobControlButtons();
        addLog('ERROR', error.message);
    }
}

function setExportButtonBusy(isBusy) {
    if (!elements.exportBtn) {
        return;
    }

    elements.exportBtn.disabled = isBusy;
    elements.exportBtn.innerHTML = isBusy
        ? '<span class="material-symbols-outlined text-[16px] animate-spin">progress_activity</span> ĐANG TẠO VIDEO...'
        : '<span class="material-symbols-outlined text-[16px]">movie_creation</span> TẠO VIDEO';
}

async function updateExportProgress() {
    if (!state.currentExportJobId) return;

    try {
        const result = await window.electronAPI.getExportStatus(state.currentExportJobId);
        if (result.success) {
            const { scenes, status, isPaused, isAborted } = result;
            
            if (status === 'running') {
                updateJobControlButtons({ hasJob: true, isPaused: Boolean(isPaused) });
            } else {
                updateJobControlButtons();
            }

            // Sync scenes state
            scenes.forEach(updatedScene => {
                const idx = state.scenes.findIndex(s => s.id === updatedScene.id);
                if (idx !== -1) {
                    state.scenes[idx] = updatedScene;
                }
            });

            renderScenes();
            updateOverallProgress();

            if (status === 'done' || status === 'error' || isAborted) {
                state.isPollingExport = false;
                state.currentExportJobId = null;
                elements.exportBtn.disabled = false;
                elements.exportBtn.innerHTML = '<span class="material-symbols-outlined text-[16px]">movie_creation</span>Tạo video';
                updateJobControlButtons();

                if (isAborted) {
                    addLog('ERROR', 'Export đã bị dừng bởi người dùng.');
                } else if (status === 'done') {
                    addLog('SUCCESS', 'Export hoàn tất tất cả scene!');
                }
            }
        }
    } catch (error) {
        console.error('Lỗi khi cập nhật tiến độ:', error);
    }
}

async function pollExportStatus() {
    if (!state.currentExportJobId || state.isPollingExport) {
        return;
    }

    state.isPollingExport = true;

    try {
        const data = await window.electronAPI.getExportStatus(state.currentExportJobId);
        if (!data?.success) {
            throw new Error(data?.error || 'Không thể lấy trạng thái export.');
        }

        if (Array.isArray(data.scenes)) {
            applySceneSnapshot(data.scenes, { mergeWithExisting: true });
        }

        if (data.isAborted) {
            state.currentExportJobId = null;
            setExportButtonBusy(false);
            updateJobControlButtons();
            await fetchScenes();
            addLog('WARNING', 'Quá trình xuất video đã được dừng.');
            return;
        }

        if (data.status === 'running') {
            updateJobControlButtons({
                hasJob: true,
                isPaused: Boolean(data.isPaused)
            });
        }

        if (data.status === 'done' || data.status === 'error') {
            const doneCount = (data.scenes || []).filter((scene) => scene.status === 'done').length;
            const errorCount = (data.scenes || []).filter((scene) => scene.status === 'error').length;

            state.currentExportJobId = null;
            setExportButtonBusy(false);
            updateJobControlButtons();
            await fetchScenes();

            if (data.status === 'done') {
                addLog('SUCCESS', `Export hoàn tất. Thành công: ${doneCount}, lỗi: ${errorCount}.`);
            } else {
                addLog('ERROR', `Export kết thúc với lỗi. Thành công: ${doneCount}, lỗi: ${errorCount}.`);
            }
        }
    } catch (error) {
        state.currentExportJobId = null;
        setExportButtonBusy(false);
        updateJobControlButtons();
        addLog('ERROR', `Theo dõi export thất bại: ${error.message}`);
    } finally {
        state.isPollingExport = false;
    }
}

function startPolling() {
    window.setInterval(async () => {
        if (state.currentExportJobId) {
            await pollExportStatus();
            return;
        }

        await fetchScenes();
    }, 5000);
}

function startRuntimeTimer() {
    const updateRuntime = () => {
        const elapsed = Date.now() - state.startTime;
        const hours = Math.floor(elapsed / 3600000);
        const minutes = Math.floor((elapsed % 3600000) / 60000);
        if (elements.runtimeDisplay) {
            elements.runtimeDisplay.textContent = `Thời gian chạy: ${hours}h ${minutes}m`;
        }
    };

    updateRuntime();
    window.setInterval(updateRuntime, 60000);
}

function updateStats() {
    const total = state.scenes.length;
    const done = state.scenes.filter((scene) => scene.status === 'done').length;
    const running = state.scenes.filter((scene) => scene.status === 'running').length;
    const queue = state.scenes.filter((scene) => scene.status === 'queue').length;

    if (elements.statsDisplay) {
        elements.statsDisplay.textContent = `Cảnh: ${total} | Hoàn thành: ${done} | Đang chạy: ${running} | Chờ xuất: ${queue}`;
    }
}

function updateOverallProgress() {
    if (!elements.overallProgress) {
        return;
    }

    if (!state.scenes.length) {
        elements.overallProgress.style.width = '0%';
        return;
    }

    const completed = state.scenes.filter((scene) => scene.status === 'done').length;
    const progress = Math.round((completed / state.scenes.length) * 100);
    elements.overallProgress.style.width = `${progress}%`;
    if (elements.overallProgressText) {
        elements.overallProgressText.textContent = `${Math.round(progress)}%`;
    }
}

function normalizeLogMessage(message) {
    let text = String(message ?? '');

    const replacements = [
        [/\bKhong vao duoc\b/g, 'Không vào được'],
        [/\bKhong mo duoc\b/g, 'Không mở được'],
        [/\bKhong tim thay\b/g, 'Không tìm thấy'],
        [/\bKhong the\b/g, 'Không thể'],
        [/\bKhong co\b/g, 'Không có'],
        [/\bKhong duoc\b/g, 'Không được'],
        [/\bKhong\b/g, 'Không'],
        [/\bkhong vao duoc\b/g, 'không vào được'],
        [/\bkhong mo duoc\b/g, 'không mở được'],
        [/\bkhong tim thay\b/g, 'không tìm thấy'],
        [/\bkhong the\b/g, 'không thể'],
        [/\bkhong co\b/g, 'không có'],
        [/\bkhong duoc\b/g, 'không được'],
        [/\bkhong\b/g, 'không'],
        [/\bDa tao\b/g, 'Đã tạo'],
        [/\bDa bam\b/g, 'Đã bấm'],
        [/\bDa dang\b/g, 'Đã đăng'],
        [/\bDa nap\b/g, 'Đã nạp'],
        [/\bDa\b/g, 'Đã'],
        [/\bda tao\b/g, 'đã tạo'],
        [/\bda bam\b/g, 'đã bấm'],
        [/\bda dang\b/g, 'đã đăng'],
        [/\bda nap\b/g, 'đã nạp'],
        [/\bda\b/g, 'đã'],
        [/\bDang\b/g, 'Đang'],
        [/\bdang\b/g, 'đang'],
        [/\bThanh cong\b/g, 'Thành công'],
        [/\bthanh cong\b/g, 'thành công'],
        [/\bThat bai\b/g, 'Thất bại'],
        [/\bthat bai\b/g, 'thất bại'],
        [/\bHoan tat\b/g, 'Hoàn tất'],
        [/\bhoan tat\b/g, 'hoàn tất'],
        [/\bKet thuc\b/g, 'Kết thúc'],
        [/\bket thuc\b/g, 'kết thúc'],
        [/\bTai khoan\b/g, 'Tài khoản'],
        [/\btai khoan\b/g, 'tài khoản'],
        [/\bHop le\b/g, 'Hợp lệ'],
        [/\bhop le\b/g, 'hợp lệ'],
        [/\bHet han\b/g, 'Hết hạn'],
        [/\bhet han\b/g, 'hết hạn'],
        [/\bDu an moi\b/g, 'Dự án mới'],
        [/\bdu an moi\b/g, 'dự án mới'],
        [/\bLoi\b/g, 'Lỗi'],
        [/\bloi\b/g, 'lỗi']
    ];

    for (const [pattern, replacement] of replacements) {
        text = text.replace(pattern, replacement);
    }

    return text;
}

function addLog(type, message) {
    if (!elements.logsContainer) {
        return;
    }

    const time = new Date().toLocaleTimeString('vi-VN', { hour12: false });
    const level = String(type || 'INFO').toUpperCase();
    const displayMessage = normalizeLogMessage(message);
    const rowClasses = {
        INFO: 'items-baseline text-white/50 font-mono text-[12px] !gap-0',
        SUCCESS: 'items-baseline text-emerald-400 font-mono text-[12px] !gap-0',
        WARNING: 'items-baseline text-amber-300 font-mono text-[12px] !gap-0',
        ERROR: 'items-baseline text-red-400 font-mono text-[12px] !gap-0'
    };
    const levelClasses = {
        INFO: 'shrink-0 min-w-[58px] font-bold uppercase tracking-tight',
        SUCCESS: 'shrink-0 min-w-[58px] font-bold uppercase tracking-tight',
        WARNING: 'shrink-0 min-w-[58px] font-bold uppercase tracking-tight',
        ERROR: 'shrink-0 min-w-[58px] font-bold uppercase tracking-tight'
    };

    const logHtml = `
        <div class="${rowClasses[level] || rowClasses.INFO}" style="display: grid; grid-template-columns: 84px 62px 1fr;">
            <span class="shrink-0 tracking-tight leading-[21px] opacity-70">[${time}]</span>
            <span class="${levelClasses[level] || levelClasses.INFO} leading-[21px]">${escapeHtml(level)}</span>
            <span class="flex-1 leading-[21px] break-words font-sans font-medium">${escapeHtml(displayMessage)}</span>
        </div>
    `;

    if (elements.logsContainer.children.length > 80) {
        elements.logsContainer.removeChild(elements.logsContainer.firstChild);
    }

    elements.logsContainer.insertAdjacentHTML('beforeend', logHtml);
    elements.logsContainer.scrollTop = elements.logsContainer.scrollHeight;
}

async function handleImportPrompt(event) {
    const file = event.target.files?.[0];
    if (!file) {
        return;
    }

    try {
        const reader = new FileReader();
        reader.onload = (readerEvent) => {
            if (elements.promptInput) {
                elements.promptInput.value = readerEvent.target?.result || '';
            }

            addLog('SUCCESS', `Đã nạp prompt từ file ${file.name}.`);
            elements.importPromptInput.value = '';
        };
        reader.onerror = () => {
            addLog('ERROR', 'Không thể đọc file prompt.');
        };
        reader.readAsText(file);
    } catch (error) {
        addLog('ERROR', error.message);
    }
}



function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}
