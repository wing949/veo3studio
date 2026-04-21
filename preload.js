const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    loginMulti: (cookiesInput) => ipcRenderer.invoke('auth:login-multi', cookiesInput),
    logout: () => ipcRenderer.invoke('auth:logout'),
    getAuthStatus: () => ipcRenderer.invoke('auth:status'),

    getOutputFolder: () => ipcRenderer.invoke('settings:get-output-folder'),
    selectFolder: () => ipcRenderer.invoke('settings:select-folder'),

    createScene: (payload) => ipcRenderer.invoke('scene:create', payload),
    generateScene: (prompt, settings) => ipcRenderer.invoke('scene:generate', { prompt, settings }),
    getScenes: () => ipcRenderer.invoke('scene:getAll'),
    updateScene: (sceneId, updates) => ipcRenderer.invoke('scene:update', sceneId, updates),
    deleteScene: (sceneId) => ipcRenderer.invoke('scene:delete', sceneId),

    exportVideo: (sceneIds, settings) => ipcRenderer.invoke('export:start', { sceneIds, settings }),
    getExportStatus: (jobId) => ipcRenderer.invoke('export:status', jobId),
    pauseExport: (jobId) => ipcRenderer.invoke('export:pause', jobId),
    resumeExport: (jobId) => ipcRenderer.invoke('export:resume', jobId),
    stopExport: (jobId) => ipcRenderer.invoke('export:stop', jobId),

    openPath: (filePath) => ipcRenderer.invoke('files:open-path', filePath),
    showItemInFolder: (filePath) => ipcRenderer.invoke('files:show-item-in-folder', filePath),
    resyncSceneResults: (sceneId) => ipcRenderer.invoke('scene:resync-results', sceneId),

    onAppLog: (callback) => ipcRenderer.on('app-log', (_event, value) => callback(value))
});
