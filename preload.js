const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // settings
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),

  // conversations
  loadConversations: () => ipcRenderer.invoke('conversations:load'),
  saveConversations: (c) => ipcRenderer.invoke('conversations:save', c),

  // memory (raw textarea)
  getMemory: () => ipcRenderer.invoke('memory:get'),
  setMemory: (t) => ipcRenderer.invoke('memory:set', t),

  // memory cards (structured + visualized)
  memCardsList: () => ipcRenderer.invoke('memoryCards:list'),
  memCardsAdd: (p) => ipcRenderer.invoke('memoryCards:add', p),
  memCardsUpdate: (p) => ipcRenderer.invoke('memoryCards:update', p),
  memCardsDelete: (id) => ipcRenderer.invoke('memoryCards:delete', id),
  memCardsClear: () => ipcRenderer.invoke('memoryCards:clear'),
  memCardsParseFromText: (p) => ipcRenderer.invoke('memoryCards:parseFromText', p || {}),
  memCardsComputeFiring: (p) => ipcRenderer.invoke('memoryCards:computeFiring', p),

  // knowledge base map (spatial view)
  kbMapGet: () => ipcRenderer.invoke('kbMap:get'),
  kbMapCompute: (p) => ipcRenderer.invoke('kbMap:compute', p || {}),
  kbMapActivateQuery: (p) => ipcRenderer.invoke('kbMap:activateQuery', p),

  // files (ephemeral, current chat only)
  pickFiles: () => ipcRenderer.invoke('file:pick'),
  extractFile: (p) => ipcRenderer.invoke('file:extract', p),

  // knowledge base (RAG)
  kbList: () => ipcRenderer.invoke('kb:list'),
  kbAdd: (payload) => ipcRenderer.invoke('kb:add', payload),
  kbDelete: (id) => ipcRenderer.invoke('kb:delete', id),
  kbClear: () => ipcRenderer.invoke('kb:clear'),

  // voice-to-text
  transcribeAudio: (payload) => ipcRenderer.invoke('audio:transcribe', payload),

  // gmail
  gmailGetSettings: () => ipcRenderer.invoke('gmail:getSettings'),
  gmailSetSettings: (p) => ipcRenderer.invoke('gmail:setSettings', p),
  gmailTest: () => ipcRenderer.invoke('gmail:test'),
  gmailFetchRecent: (p) => ipcRenderer.invoke('gmail:fetchRecent', p),
  gmailSearch: (p) => ipcRenderer.invoke('gmail:search', p),
  gmailSyncToKb: (p) => ipcRenderer.invoke('gmail:syncToKb', p),

  // chat (streaming)
  sendChat: (payload) => ipcRenderer.invoke('chat:send', payload),
  cancelChat: () => ipcRenderer.invoke('chat:cancel'),
  onChunk: (cb) => {
    const handler = (_e, data) => cb(data);
    ipcRenderer.on('chat:chunk', handler);
    return () => ipcRenderer.removeListener('chat:chunk', handler);
  },
  offAllChunks: () => ipcRenderer.removeAllListeners('chat:chunk')
});
