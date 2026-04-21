const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const Store = require('electron-store');

const store = new Store({
  defaults: {
    provider: 'anthropic',
    anthropicKey: '',
    openaiKey: '',
    anthropicModel: 'claude-sonnet-4-5',
    openaiModel: 'gpt-4o',
    conversations: [],
    memory: '',
    memoryCards: [], // [{ id, category, content, enabled, embedding, createdAt, updatedAt }]
    kb: { docs: [] }, // { docs: [{ id, name, addedAt, chunks: [{text, embedding}] }] }
    kbMap: null, // { points: [{docId, chunkIdx, x, y, clusterId}], clusters: [{id, label, color, cx, cy}], version, createdAt }
    gmailEmail: '',
    gmailAppPassword: '',
    gmailLastSyncAt: null,
    gmailAutoSearch: true
  }
});

let mainWindow;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    minWidth: 720,
    minHeight: 500,
    titleBarStyle: 'hiddenInset',
    backgroundColor: '#FAF9F6',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  mainWindow.loadFile('renderer/index.html');
  // mainWindow.webContents.openDevTools();

  // Allow microphone access for voice-to-text
  mainWindow.webContents.session.setPermissionRequestHandler((_wc, permission, cb) => {
    if (permission === 'media' || permission === 'microphone') cb(true);
    else cb(false);
  });
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// ========== Settings ==========
ipcMain.handle('settings:get', () => ({
  provider: store.get('provider'),
  anthropicKey: store.get('anthropicKey'),
  openaiKey: store.get('openaiKey'),
  anthropicModel: store.get('anthropicModel'),
  openaiModel: store.get('openaiModel')
}));

ipcMain.handle('settings:set', (_e, settings) => {
  Object.entries(settings).forEach(([k, v]) => store.set(k, v));
  return true;
});

// ========== Conversations ==========
ipcMain.handle('conversations:load', () => store.get('conversations', []));
ipcMain.handle('conversations:save', (_e, convs) => {
  store.set('conversations', convs);
  return true;
});

// ========== Memory ==========
ipcMain.handle('memory:get', () => store.get('memory', ''));
ipcMain.handle('memory:set', (_e, text) => {
  store.set('memory', text || '');
  return true;
});

// ========== File extraction (ephemeral, per-message) ==========
ipcMain.handle('file:pick', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Documents', extensions: ['txt', 'md', 'pdf', 'docx', 'json', 'csv', 'html'] }
    ]
  });
  if (res.canceled) return { ok: true, files: [] };
  const files = [];
  for (const p of res.filePaths) {
    const ext = (res.canceled ? '' : path.extname(p).slice(1).toLowerCase());
    const r = await extractTextFromPath(p);
    files.push({ path: p, name: path.basename(p), ext, ...r });
  }
  return { ok: true, files };
});

ipcMain.handle('file:extract', async (_e, filePath) => extractTextFromPath(filePath));

async function extractTextFromPath(filePath) {
  try {
    const ext = path.extname(filePath).slice(1).toLowerCase();
    const buf = fs.readFileSync(filePath);
    let text = '';
    if (['txt', 'md', 'json', 'csv', 'html', 'log'].includes(ext)) {
      text = buf.toString('utf8');
    } else if (ext === 'pdf') {
      // eslint-disable-next-line global-require
      const pdf = require('pdf-parse/lib/pdf-parse.js');
      const out = await pdf(buf);
      text = out.text || '';
    } else if (ext === 'docx') {
      // eslint-disable-next-line global-require
      const mammoth = require('mammoth');
      const out = await mammoth.extractRawText({ buffer: buf });
      text = out.value || '';
    } else {
      return { ok: false, error: `Unsupported file type: .${ext}` };
    }
    text = text.replace(/\u0000/g, '').trim();
    return { ok: true, text };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

// ========== Knowledge Base (RAG) ==========
ipcMain.handle('kb:list', () => {
  const kb = store.get('kb', { docs: [] });
  return kb.docs.map(d => ({
    id: d.id,
    name: d.name,
    addedAt: d.addedAt,
    chunkCount: (d.chunks || []).length,
    charCount: (d.chunks || []).reduce((s, c) => s + (c.text?.length || 0), 0)
  }));
});

ipcMain.handle('kb:add', async (_e, { name, text }) => {
  if (!text || !text.trim()) return { ok: false, error: 'Empty text' };
  const chunks = chunkText(text, 1600, 200);
  try {
    const embeddings = await embedTexts(chunks);
    if (!embeddings.ok) return embeddings;
    const kb = store.get('kb', { docs: [] });
    kb.docs.push({
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name,
      addedAt: new Date().toISOString(),
      chunks: chunks.map((t, i) => ({ text: t, embedding: embeddings.vectors[i] }))
    });
    store.set('kb', kb);
    store.set('kbMap', null); // invalidate map
    return { ok: true, chunkCount: chunks.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('kb:delete', (_e, id) => {
  const kb = store.get('kb', { docs: [] });
  kb.docs = kb.docs.filter(d => d.id !== id);
  store.set('kb', kb);
  store.set('kbMap', null); // invalidate map
  return true;
});

ipcMain.handle('kb:clear', () => {
  store.set('kb', { docs: [] });
  store.set('kbMap', null); // invalidate map
  return true;
});

function chunkText(text, size = 1600, overlap = 200) {
  // Prefer splitting on paragraph boundaries; fall back to char slicing
  const paragraphs = text.split(/\n{2,}/).map(p => p.trim()).filter(Boolean);
  const chunks = [];
  let buf = '';
  for (const p of paragraphs) {
    if ((buf + '\n\n' + p).length > size && buf.length > 0) {
      chunks.push(buf);
      // overlap: keep last ~overlap chars for continuity
      buf = buf.slice(-overlap) + '\n\n' + p;
    } else {
      buf = buf ? buf + '\n\n' + p : p;
    }
  }
  if (buf) chunks.push(buf);

  // If any single chunk is still huge (long paragraph), hard-slice
  const out = [];
  for (const c of chunks) {
    if (c.length <= size * 1.4) out.push(c);
    else {
      for (let i = 0; i < c.length; i += (size - overlap)) {
        out.push(c.slice(i, i + size));
      }
    }
  }
  return out;
}

async function embedTexts(texts) {
  const apiKey = store.get('openaiKey');
  if (!apiKey) {
    return {
      ok: false,
      error:
        'RAG requires an OpenAI API key for embeddings. Add it in Settings (you can still chat with Claude — only embeddings use OpenAI).'
    };
  }
  const res = await fetch('https://api.openai.com/v1/embeddings', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model: 'text-embedding-3-small',
      input: texts
    })
  });
  const data = await res.json();
  if (!res.ok) return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
  const vectors = (data.data || []).map(d => d.embedding);
  return { ok: true, vectors };
}

function cosine(a, b) {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return dot / (Math.sqrt(na) * Math.sqrt(nb) + 1e-8);
}

async function retrieveContext(query, k = 4) {
  const kb = store.get('kb', { docs: [] });
  if (!kb.docs.length) return { hits: [] };
  const qEmb = await embedTexts([query]);
  if (!qEmb.ok) return { hits: [], error: qEmb.error };
  const q = qEmb.vectors[0];
  const all = [];
  for (const d of kb.docs) {
    for (const c of d.chunks) {
      all.push({ docName: d.name, text: c.text, score: cosine(q, c.embedding) });
    }
  }
  all.sort((a, b) => b.score - a.score);
  return { hits: all.slice(0, k) };
}

// ========== Gmail (IMAP) ==========
ipcMain.handle('gmail:getSettings', () => ({
  email: store.get('gmailEmail', ''),
  appPassword: store.get('gmailAppPassword', '') ? '••••••••••••' : '',
  hasPassword: !!store.get('gmailAppPassword', ''),
  lastSyncAt: store.get('gmailLastSyncAt', null),
  autoSearch: store.get('gmailAutoSearch', true)
}));

ipcMain.handle('gmail:setSettings', (_e, { email, appPassword, autoSearch }) => {
  if (typeof email === 'string') store.set('gmailEmail', email.trim());
  if (typeof appPassword === 'string' && !appPassword.includes('•')) {
    store.set('gmailAppPassword', appPassword.replace(/\s+/g, ''));
  }
  if (typeof autoSearch === 'boolean') store.set('gmailAutoSearch', autoSearch);
  return true;
});

async function gmailConnect() {
  const email = store.get('gmailEmail');
  const pass = store.get('gmailAppPassword');
  if (!email || !pass) throw new Error('Gmail not configured. Open Gmail panel and add your email + app password.');
  const { ImapFlow } = require('imapflow');
  const client = new ImapFlow({
    host: 'imap.gmail.com',
    port: 993,
    secure: true,
    auth: { user: email, pass: pass },
    logger: false
  });
  await client.connect();
  return client;
}

ipcMain.handle('gmail:test', async () => {
  try {
    const client = await gmailConnect();
    await client.mailboxOpen('INBOX');
    const status = await client.status('INBOX', { messages: true, unseen: true });
    await client.logout();
    return { ok: true, total: status.messages, unseen: status.unseen };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

async function fetchEmails({ uids, client }) {
  const { simpleParser } = require('mailparser');
  const emails = [];
  for await (const msg of client.fetch(uids, { uid: true, source: true, envelope: true })) {
    try {
      const parsed = await simpleParser(msg.source);
      const from = parsed.from?.text || (msg.envelope?.from?.[0] ? `${msg.envelope.from[0].name || ''} <${msg.envelope.from[0].address}>` : '');
      const to = parsed.to?.text || '';
      emails.push({
        uid: msg.uid,
        from,
        to,
        subject: parsed.subject || msg.envelope?.subject || '(no subject)',
        date: (parsed.date || msg.envelope?.date || new Date()).toISOString(),
        text: (parsed.text || '').slice(0, 8000),
        snippet: (parsed.text || '').replace(/\s+/g, ' ').trim().slice(0, 180)
      });
    } catch (err) { /* skip unparseable */ }
  }
  return emails;
}

ipcMain.handle('gmail:fetchRecent', async (_e, { limit = 30, daysBack = 30, folder = 'INBOX' } = {}) => {
  try {
    const client = await gmailConnect();
    await client.mailboxOpen(folder);
    const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
    let uids = await client.search({ since });
    if (!uids || !uids.length) { await client.logout(); return { ok: true, emails: [] }; }
    uids = uids.slice(-limit);
    const emails = await fetchEmails({ uids, client });
    await client.logout();
    emails.sort((a, b) => new Date(b.date) - new Date(a.date));
    return { ok: true, emails };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('gmail:search', async (_e, { query, limit = 10, folder = 'INBOX' } = {}) => {
  try {
    const client = await gmailConnect();
    await client.mailboxOpen(folder);
    // Use Gmail's X-GM-RAW for advanced search
    let uids;
    try {
      uids = await client.search({ gmailRaw: query });
    } catch {
      // fallback: basic text search
      uids = await client.search({ body: query });
    }
    if (!uids || !uids.length) { await client.logout(); return { ok: true, emails: [] }; }
    uids = uids.slice(-limit);
    const emails = await fetchEmails({ uids, client });
    await client.logout();
    emails.sort((a, b) => new Date(b.date) - new Date(a.date));
    return { ok: true, emails };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('gmail:syncToKb', async (_e, { limit = 50, daysBack = 30 } = {}) => {
  try {
    const fetchRes = await (async () => {
      const client = await gmailConnect();
      await client.mailboxOpen('INBOX');
      const since = new Date(Date.now() - daysBack * 24 * 60 * 60 * 1000);
      let uids = await client.search({ since });
      if (!uids) uids = [];
      uids = uids.slice(-limit);
      const emails = await fetchEmails({ uids, client });
      await client.logout();
      return emails;
    })();

    if (fetchRes.length === 0) return { ok: true, added: 0 };

    // Check OpenAI key (needed for embeddings)
    if (!store.get('openaiKey')) {
      return { ok: false, error: 'Add an OpenAI API key in Settings first (used for embeddings).' };
    }

    const kb = store.get('kb', { docs: [] });
    // remove previously-synced Gmail docs (to avoid duplicates); we re-add fresh
    kb.docs = kb.docs.filter(d => d.source !== 'gmail');

    // Build a single big doc of all emails, then chunk — preserves context across emails
    const combined = fetchRes.map(e =>
      `=== Email ===\nFrom: ${e.from}\nTo: ${e.to}\nDate: ${e.date}\nSubject: ${e.subject}\n\n${e.text}`
    ).join('\n\n');

    const chunks = chunkText(combined, 1600, 200);
    const emb = await embedTexts(chunks);
    if (!emb.ok) return emb;

    kb.docs.push({
      id: 'gmail-' + Date.now().toString(36),
      name: `📧 Gmail (${fetchRes.length} emails, last ${daysBack}d)`,
      addedAt: new Date().toISOString(),
      source: 'gmail',
      chunks: chunks.map((t, i) => ({ text: t, embedding: emb.vectors[i] }))
    });
    store.set('kb', kb);
    store.set('kbMap', null); // invalidate map
    store.set('gmailLastSyncAt', new Date().toISOString());
    return { ok: true, added: fetchRes.length, chunks: chunks.length };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ========== Voice-to-Text (Whisper) ==========
ipcMain.handle('audio:transcribe', async (_e, { arrayBuffer, mimeType, language }) => {
  const apiKey = store.get('openaiKey');
  if (!apiKey) {
    return {
      ok: false,
      error: 'Voice-to-text needs an OpenAI API key (used for Whisper). Add it in Settings.'
    };
  }
  try {
    const blob = new Blob([Buffer.from(arrayBuffer)], { type: mimeType || 'audio/webm' });
    const form = new FormData();
    const ext = (mimeType || '').includes('wav') ? 'wav'
              : (mimeType || '').includes('mp4') ? 'mp4'
              : 'webm';
    form.append('file', blob, `audio.${ext}`);
    form.append('model', 'whisper-1');
    if (language) form.append('language', language);

    const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form
    });
    const data = await res.json();
    if (!res.ok) return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
    return { ok: true, text: (data.text || '').trim() };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// ========== Chat (streaming) ==========
let currentAbort = null;

ipcMain.handle('chat:cancel', () => {
  if (currentAbort) { try { currentAbort.abort(); } catch {} }
  return true;
});

ipcMain.handle('chat:send', async (_e, { messages, attachedText, useRag, streamId }) => {
  const provider = store.get('provider');
  const memory = (store.get('memory') || '').trim();
  const memoryCards = store.get('memoryCards', []).filter(c => c.enabled && c.content);
  const notes = [];
  const sources = []; // [{ label, docName, text, type }]

  // Build enriched system prompt
  const parts = [];
  // Prefer structured cards if present; else fall back to raw memory
  if (memoryCards.length) {
    const byCat = {};
    memoryCards.forEach(c => { (byCat[c.category || 'general'] ||= []).push(c.content); });
    const formatted = Object.entries(byCat)
      .map(([cat, items]) => `• ${cat}:\n  - ${items.join('\n  - ')}`)
      .join('\n');
    parts.push(`[Persistent memory about the user]\n${formatted}`);
  } else if (memory) {
    parts.push(`[Persistent memory about the user]\n${memory}`);
  }

  // Attach files from this message (ephemeral)
  if (attachedText && attachedText.trim()) {
    parts.push(`[Attached file content for this turn]\n${attachedText.trim()}`);
  }

  // RAG retrieval
  const lastUser = [...messages].reverse().find(m => m.role === 'user');
  if (useRag !== false && lastUser) {
    const { hits, error } = await retrieveContext(lastUser.content, 4);
    if (error) notes.push(`RAG: ${error}`);
    if (hits && hits.length) {
      hits.forEach((h, i) => sources.push({
        label: `[${sources.length + 1}]`,
        docName: h.docName,
        text: h.text,
        score: h.score,
        type: 'kb'
      }));
      parts.push(
        '[Retrieved knowledge from your knowledge base — cite as [1], [2], etc. when you use them]\n' +
        hits.map((h, i) => `[${i + 1}] from "${h.docName}":\n${h.text}`).join('\n\n---\n\n')
      );
    }
  }

  // Gmail live search
  if (store.get('gmailAutoSearch') && store.get('gmailEmail') && store.get('gmailAppPassword') && lastUser) {
    const q = lastUser.content || '';
    const explicit = /(^|\s)@gmail\s+/i.test(q);
    const keyword = /(邮件|邮箱|gmail|\bemail\b|inbox|收件箱)/i.test(q);
    if (explicit || keyword) {
      try {
        let searchQuery = q.replace(/(^|\s)@gmail\s+/i, ' ').trim();
        searchQuery = searchQuery.split(/\s+/).slice(0, 8).join(' ');
        const client = await gmailConnect();
        await client.mailboxOpen('INBOX');
        let uids = [];
        try { uids = await client.search({ gmailRaw: searchQuery }) || []; } catch {}
        if (!uids.length) {
          uids = (await client.search({ since: new Date(Date.now() - 14 * 86400000) }) || []).slice(-20);
        }
        uids = uids.slice(-5);
        const emails = await fetchEmails({ uids, client });
        await client.logout();
        if (emails.length) {
          const base = sources.length;
          emails.forEach((e, i) => sources.push({
            label: `[${base + i + 1}]`,
            docName: `📧 ${e.subject}`,
            text: `From: ${e.from}\nDate: ${e.date}\nSubject: ${e.subject}\n\n${e.text.slice(0, 1200)}`,
            type: 'gmail'
          }));
          parts.push(
            '[Live Gmail search results — cite as [N]]\n' +
            emails.map((e, i) =>
              `[${base + i + 1}] From: ${e.from}\nDate: ${e.date}\nSubject: ${e.subject}\n${e.text.slice(0, 800)}`
            ).join('\n\n---\n\n')
          );
        }
      } catch (err) {
        notes.push(`Gmail: ${err.message}`);
      }
    }
  }

  const existingSystem = messages.find(m => m.role === 'system')?.content;
  if (existingSystem) parts.unshift(existingSystem);
  const systemPrompt = parts.join('\n\n');

  const finalMessages = [
    ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
    ...messages.filter(m => m.role !== 'system')
  ];

  currentAbort = new AbortController();
  const sendChunk = (text) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('chat:chunk', { streamId, text });
    }
  };

  try {
    let res;
    if (provider === 'anthropic') res = await streamAnthropic(finalMessages, sendChunk, currentAbort.signal);
    else if (provider === 'openai') res = await streamOpenAI(finalMessages, sendChunk, currentAbort.signal);
    else res = { ok: false, error: 'Unknown provider' };

    currentAbort = null;
    if (!res.ok) return { ok: false, error: res.error, cancelled: res.cancelled };
    return { ok: true, text: res.text, sources, notes, usage: res.usage };
  } catch (err) {
    currentAbort = null;
    if (err.name === 'AbortError') return { ok: false, error: 'Cancelled', cancelled: true };
    return { ok: false, error: err.message };
  }
});

async function streamAnthropic(messages, onChunk, signal) {
  const apiKey = store.get('anthropicKey');
  const model = store.get('anthropicModel') || 'claude-sonnet-4-5';
  if (!apiKey) return { ok: false, error: 'Missing Anthropic API key. Set it in Settings.' };

  const systemMsg = messages.find(m => m.role === 'system');
  const chatMsgs = messages
    .filter(m => m.role !== 'system')
    .map(m => ({ role: m.role, content: m.content }));

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body: JSON.stringify({
      model,
      max_tokens: 4096,
      stream: true,
      system: systemMsg ? systemMsg.content : undefined,
      messages: chatMsgs
    })
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
  }

  let fullText = '';
  let usage = null;
  try {
    for await (const evt of sseIterator(res.body, signal)) {
      if (!evt.data || evt.data === '[DONE]') continue;
      let parsed;
      try { parsed = JSON.parse(evt.data); } catch { continue; }
      if (parsed.type === 'content_block_delta' && parsed.delta?.text) {
        fullText += parsed.delta.text;
        onChunk(parsed.delta.text);
      } else if (parsed.type === 'message_delta' && parsed.usage) {
        usage = { input_tokens: parsed.usage.input_tokens, output_tokens: parsed.usage.output_tokens };
      } else if (parsed.type === 'message_start' && parsed.message?.usage) {
        usage = { ...usage, input_tokens: parsed.message.usage.input_tokens };
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') return { ok: false, error: 'Cancelled', cancelled: true, text: fullText };
    throw err;
  }
  return { ok: true, text: fullText.trim(), usage };
}

async function streamOpenAI(messages, onChunk, signal) {
  const apiKey = store.get('openaiKey');
  const model = store.get('openaiModel') || 'gpt-4o';
  if (!apiKey) return { ok: false, error: 'Missing OpenAI API key. Set it in Settings.' };

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify({
      model,
      messages,
      stream: true,
      stream_options: { include_usage: true }
    })
  });

  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
  }

  let fullText = '';
  let usage = null;
  try {
    for await (const evt of sseIterator(res.body, signal)) {
      if (!evt.data || evt.data === '[DONE]') continue;
      let parsed;
      try { parsed = JSON.parse(evt.data); } catch { continue; }
      const delta = parsed.choices?.[0]?.delta?.content;
      if (delta) {
        fullText += delta;
        onChunk(delta);
      }
      if (parsed.usage) {
        usage = { input_tokens: parsed.usage.prompt_tokens, output_tokens: parsed.usage.completion_tokens };
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') return { ok: false, error: 'Cancelled', cancelled: true, text: fullText };
    throw err;
  }
  return { ok: true, text: fullText.trim(), usage };
}

// SSE parser
async function* sseIterator(body, signal) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      if (signal?.aborted) throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const evt = { event: null, data: '' };
        for (const line of block.split('\n')) {
          if (line.startsWith('data:')) evt.data += line.slice(5).trim();
          else if (line.startsWith('event:')) evt.event = line.slice(6).trim();
        }
        if (evt.data || evt.event) yield evt;
      }
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

// ============================================================
// Memory Cards (structured, visualized memory)
// ============================================================
function newCardId() {
  return 'c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

ipcMain.handle('memoryCards:list', () => {
  const cards = store.get('memoryCards', []);
  // Strip embeddings from payload (not needed in renderer)
  return cards.map(({ embedding, ...rest }) => rest);
});

ipcMain.handle('memoryCards:add', async (_e, { category, content, enabled = true }) => {
  if (!content || !content.trim()) return { ok: false, error: 'Empty content' };
  const cards = store.get('memoryCards', []);
  const card = {
    id: newCardId(),
    category: category || 'general',
    content: content.trim(),
    enabled,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    embedding: null
  };
  // Best-effort: embed card content for firing detection
  try {
    const emb = await embedTexts([card.content]);
    if (emb.ok) card.embedding = emb.vectors[0];
  } catch {}
  cards.push(card);
  store.set('memoryCards', cards);
  const { embedding, ...rest } = card;
  return { ok: true, card: rest };
});

ipcMain.handle('memoryCards:update', async (_e, { id, category, content, enabled }) => {
  const cards = store.get('memoryCards', []);
  const i = cards.findIndex(c => c.id === id);
  if (i < 0) return { ok: false, error: 'Card not found' };
  let contentChanged = false;
  if (typeof category === 'string') cards[i].category = category;
  if (typeof content === 'string' && content.trim() && content.trim() !== cards[i].content) {
    cards[i].content = content.trim();
    contentChanged = true;
    cards[i].embedding = null; // invalidate
  }
  if (typeof enabled === 'boolean') cards[i].enabled = enabled;
  cards[i].updatedAt = new Date().toISOString();
  if (contentChanged) {
    try {
      const emb = await embedTexts([cards[i].content]);
      if (emb.ok) cards[i].embedding = emb.vectors[0];
    } catch {}
  }
  store.set('memoryCards', cards);
  const { embedding, ...rest } = cards[i];
  return { ok: true, card: rest };
});

ipcMain.handle('memoryCards:delete', (_e, id) => {
  const cards = store.get('memoryCards', []).filter(c => c.id !== id);
  store.set('memoryCards', cards);
  return { ok: true };
});

ipcMain.handle('memoryCards:clear', () => {
  store.set('memoryCards', []);
  return { ok: true };
});

// Parse free-form memory text into structured cards using the LLM
ipcMain.handle('memoryCards:parseFromText', async (_e, { text }) => {
  const source = (typeof text === 'string' && text.trim()) ? text.trim() : (store.get('memory', '') || '').trim();
  if (!source) return { ok: false, error: 'No memory text to parse.' };

  const provider = store.get('provider');
  const systemInstr = `You extract structured memory facts from a user's free-form notes.
Return ONLY valid JSON with this shape (no prose, no markdown fences):
{"cards":[{"category":"identity|project|preference|taboo|style|general","content":"<one short standalone fact, <= 140 chars>"}]}
Rules:
- Split multi-fact bullets into separate cards
- Each card is a standalone atomic fact (not a headline, not a list)
- Keep the user's original language (Chinese/Japanese/English as written)
- Choose the best-fit category; fall back to "general" if unclear
- Aim for 3-20 cards; if input is tiny, return fewer`;

  const userMsg = `Free-form memory:\n\n${source}\n\nReturn JSON only.`;
  try {
    let raw = '';
    if (provider === 'anthropic') {
      const apiKey = store.get('anthropicKey');
      if (!apiKey) return { ok: false, error: 'Anthropic key missing. (Needed once to parse memory.)' };
      const model = store.get('anthropicModel') || 'claude-sonnet-4-5';
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model, max_tokens: 2000, system: systemInstr,
          messages: [{ role: 'user', content: userMsg }]
        })
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
      raw = (data.content || []).map(p => p.text || '').join('');
    } else {
      const apiKey = store.get('openaiKey');
      if (!apiKey) return { ok: false, error: 'OpenAI key missing.' };
      const model = store.get('openaiModel') || 'gpt-4o';
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstr },
            { role: 'user', content: userMsg }
          ],
          response_format: { type: 'json_object' }
        })
      });
      const data = await res.json();
      if (!res.ok) return { ok: false, error: data.error?.message || `HTTP ${res.status}` };
      raw = data.choices?.[0]?.message?.content || '';
    }

    // Strip markdown fences if present
    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let parsed;
    try { parsed = JSON.parse(raw); }
    catch (e) { return { ok: false, error: 'LLM did not return valid JSON. Raw: ' + raw.slice(0, 200) }; }
    const items = Array.isArray(parsed.cards) ? parsed.cards : [];
    if (!items.length) return { ok: false, error: 'LLM returned no cards.' };

    // Embed in one batch
    const contents = items.map(x => (x.content || '').trim()).filter(Boolean);
    let vectors = [];
    try {
      const emb = await embedTexts(contents);
      if (emb.ok) vectors = emb.vectors;
    } catch {}

    const now = new Date().toISOString();
    const newCards = items.map((x, i) => ({
      id: newCardId(),
      category: (x.category || 'general').toString().toLowerCase().slice(0, 20),
      content: (x.content || '').trim(),
      enabled: true,
      createdAt: now,
      updatedAt: now,
      embedding: vectors[i] || null
    })).filter(c => c.content);

    // Replace existing cards (the user is doing a re-parse)
    store.set('memoryCards', newCards);
    return { ok: true, count: newCards.length, cards: newCards.map(({ embedding, ...r }) => r) };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Compute which cards "fired" for a given assistant response
ipcMain.handle('memoryCards:computeFiring', async (_e, { responseText, topK = 3 }) => {
  if (!responseText || !responseText.trim()) return { ok: true, fired: [] };
  const cards = store.get('memoryCards', []).filter(c => c.enabled && c.content);
  if (!cards.length) return { ok: true, fired: [] };

  // Need embeddings for response + any cards missing them
  const missingIdx = [];
  cards.forEach((c, i) => { if (!c.embedding) missingIdx.push(i); });

  try {
    // Embed response first
    const respEmb = await embedTexts([responseText.slice(0, 4000)]);
    if (!respEmb.ok) return { ok: false, error: respEmb.error };
    const rv = respEmb.vectors[0];

    if (missingIdx.length) {
      const missing = missingIdx.map(i => cards[i].content);
      const emb = await embedTexts(missing);
      if (emb.ok) {
        missingIdx.forEach((i, k) => { cards[i].embedding = emb.vectors[k]; });
        // Persist newly computed embeddings
        const allCards = store.get('memoryCards', []);
        missingIdx.forEach(i => {
          const match = allCards.find(a => a.id === cards[i].id);
          if (match) match.embedding = cards[i].embedding;
        });
        store.set('memoryCards', allCards);
      }
    }

    const scored = cards
      .filter(c => c.embedding)
      .map(c => ({ id: c.id, score: cosine(rv, c.embedding) }))
      .sort((a, b) => b.score - a.score);

    // Fire top-K, and only those above a meaningful threshold
    const THRESHOLD = 0.18;
    const fired = scored.slice(0, topK).filter(s => s.score >= THRESHOLD);
    return { ok: true, fired };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Override memory:get to also consider cards when building system prompt
// (We modify the chat:send flow separately below — this handler stays raw for the textarea)

// ============================================================
// Knowledge Base Map (UMAP + k-means + LLM cluster labels)
// ============================================================
function invalidateKbMap() {
  store.set('kbMap', null);
}

// k-means (simple, 2D)
function kmeans2D(points, k, maxIter = 30) {
  if (!points.length) return { centroids: [], assignments: [] };
  k = Math.max(1, Math.min(k, points.length));
  // init: pick k points spread out (k-means++ lite)
  const centroids = [points[Math.floor(Math.random() * points.length)].slice()];
  while (centroids.length < k) {
    const dists = points.map(p => {
      let min = Infinity;
      for (const c of centroids) {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2;
        if (d < min) min = d;
      }
      return min;
    });
    const sum = dists.reduce((a, b) => a + b, 0);
    if (sum === 0) break;
    let r = Math.random() * sum;
    let idx = 0;
    for (let i = 0; i < dists.length; i++) { r -= dists[i]; if (r <= 0) { idx = i; break; } }
    centroids.push(points[idx].slice());
  }

  let assignments = new Array(points.length).fill(0);
  for (let iter = 0; iter < maxIter; iter++) {
    let changed = false;
    // assign
    for (let i = 0; i < points.length; i++) {
      let best = 0, bd = Infinity;
      for (let j = 0; j < centroids.length; j++) {
        const d = (points[i][0] - centroids[j][0]) ** 2 + (points[i][1] - centroids[j][1]) ** 2;
        if (d < bd) { bd = d; best = j; }
      }
      if (assignments[i] !== best) { assignments[i] = best; changed = true; }
    }
    // update
    const sums = centroids.map(() => [0, 0, 0]);
    for (let i = 0; i < points.length; i++) {
      const a = assignments[i];
      sums[a][0] += points[i][0];
      sums[a][1] += points[i][1];
      sums[a][2] += 1;
    }
    for (let j = 0; j < centroids.length; j++) {
      if (sums[j][2] > 0) {
        centroids[j] = [sums[j][0] / sums[j][2], sums[j][1] / sums[j][2]];
      }
    }
    if (!changed) break;
  }
  return { centroids, assignments };
}

async function labelClustersWithLLM(clusterSamples) {
  // clusterSamples: [{id, samples: [text,...]}]
  const provider = store.get('provider');
  const systemInstr = `You are labeling topic clusters. For each cluster, output a 2-4 word topic label in the user's likely language. Return ONLY valid JSON: {"labels":[{"id":"<id>","label":"<label>"}, ...]}`;
  const userMsg = 'Clusters:\n\n' + clusterSamples.map(c =>
    `id=${c.id}:\n` + c.samples.map((s, i) => `  ${i + 1}. ${s.slice(0, 180)}`).join('\n')
  ).join('\n\n') + '\n\nReturn JSON only.';

  try {
    let raw = '';
    if (provider === 'anthropic' && store.get('anthropicKey')) {
      const apiKey = store.get('anthropicKey');
      const model = store.get('anthropicModel') || 'claude-sonnet-4-5';
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01'
        },
        body: JSON.stringify({
          model, max_tokens: 800, system: systemInstr,
          messages: [{ role: 'user', content: userMsg }]
        })
      });
      const data = await res.json();
      if (!res.ok) return {};
      raw = (data.content || []).map(p => p.text || '').join('');
    } else if (store.get('openaiKey')) {
      const apiKey = store.get('openaiKey');
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: 'gpt-4o-mini',
          messages: [
            { role: 'system', content: systemInstr },
            { role: 'user', content: userMsg }
          ],
          response_format: { type: 'json_object' }
        })
      });
      const data = await res.json();
      if (!res.ok) return {};
      raw = data.choices?.[0]?.message?.content || '';
    } else {
      return {};
    }

    raw = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(raw);
    const map = {};
    (parsed.labels || []).forEach(l => { if (l.id && l.label) map[l.id] = l.label; });
    return map;
  } catch {
    return {};
  }
}

const CLUSTER_COLORS = [
  '#C28B6F', '#6F8FA4', '#9FA36E', '#8E7AAF', '#B87E6F',
  '#7AA58B', '#C1A96B', '#8A8FAE', '#AF7F90', '#6B9A94'
];

ipcMain.handle('kbMap:get', () => store.get('kbMap', null));

ipcMain.handle('kbMap:compute', async (_e, { force = false } = {}) => {
  const kb = store.get('kb', { docs: [] });
  // Flatten all chunks
  const flat = [];
  for (const d of kb.docs) {
    (d.chunks || []).forEach((c, i) => {
      if (c.embedding && Array.isArray(c.embedding)) {
        flat.push({
          docId: d.id,
          docName: d.name,
          chunkIdx: i,
          text: c.text,
          embedding: c.embedding
        });
      }
    });
  }

  if (flat.length < 6) {
    return { ok: false, error: `Need at least 6 chunks to build a map (you have ${flat.length}). Upload more documents first.` };
  }

  const cached = store.get('kbMap', null);
  const cacheKey = flat.length + ':' + flat.map(f => f.docId + f.chunkIdx).join(',').slice(0, 200);
  if (!force && cached && cached.version === cacheKey) {
    return { ok: true, map: cached, cached: true };
  }

  try {
    const { UMAP } = require('umap-js');
    const umap = new UMAP({
      nComponents: 2,
      nNeighbors: Math.min(15, Math.max(2, flat.length - 1)),
      minDist: 0.1,
      spread: 1.0
    });
    const vectors = flat.map(f => f.embedding);
    const coords2D = umap.fit(vectors);

    // Normalize to 0..1 range for renderer
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const [x, y] of coords2D) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    const rx = maxX - minX || 1;
    const ry = maxY - minY || 1;
    const norm = coords2D.map(([x, y]) => [(x - minX) / rx, (y - minY) / ry]);

    // k-means clustering
    const k = Math.min(8, Math.max(2, Math.round(Math.sqrt(flat.length / 2))));
    const { centroids, assignments } = kmeans2D(norm, k);

    // Build cluster samples (up to 4 chunks per cluster, prefer ones near centroid)
    const clusterSamples = centroids.map((_, j) => ({ id: 'k' + j, samples: [] }));
    const byCluster = {};
    for (let i = 0; i < flat.length; i++) {
      const a = assignments[i];
      (byCluster[a] ||= []).push({ i, dist: (norm[i][0] - centroids[a][0]) ** 2 + (norm[i][1] - centroids[a][1]) ** 2 });
    }
    Object.keys(byCluster).forEach(a => {
      byCluster[a].sort((x, y) => x.dist - y.dist);
      clusterSamples[a].samples = byCluster[a].slice(0, 4).map(e => flat[e.i].text.slice(0, 260));
    });

    // LLM cluster labels
    const labelMap = await labelClustersWithLLM(clusterSamples);

    const clusters = centroids.map((c, j) => ({
      id: 'k' + j,
      label: labelMap['k' + j] || `Cluster ${j + 1}`,
      color: CLUSTER_COLORS[j % CLUSTER_COLORS.length],
      cx: c[0],
      cy: c[1],
      size: byCluster[j]?.length || 0
    }));

    const points = flat.map((f, i) => ({
      docId: f.docId,
      docName: f.docName,
      chunkIdx: f.chunkIdx,
      text: f.text.slice(0, 800),
      x: norm[i][0],
      y: norm[i][1],
      clusterId: 'k' + assignments[i]
    }));

    const map = {
      points,
      clusters,
      version: cacheKey,
      createdAt: new Date().toISOString()
    };
    store.set('kbMap', map);
    return { ok: true, map, cached: false };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Embed a query for on-map activation (live "where would RAG go")
ipcMain.handle('kbMap:activateQuery', async (_e, { query, topK = 4 }) => {
  if (!query || !query.trim()) return { ok: false, error: 'Empty query' };
  const map = store.get('kbMap', null);
  if (!map) return { ok: false, error: 'No map — compute it first.' };
  try {
    const emb = await embedTexts([query]);
    if (!emb.ok) return emb;
    const qv = emb.vectors[0];

    // Score every chunk by cosine with the full-dim query embedding (for accuracy)
    // but also need the 2D coord of the top-k to draw the lines
    const kb = store.get('kb', { docs: [] });
    const scores = [];
    let flatIdx = 0;
    for (const d of kb.docs) {
      (d.chunks || []).forEach((c) => {
        if (c.embedding) {
          scores.push({
            flatIdx,
            score: cosine(qv, c.embedding)
          });
          flatIdx++;
        }
      });
    }
    scores.sort((a, b) => b.score - a.score);
    const topHits = scores.slice(0, topK).map(s => ({
      ...map.points[s.flatIdx],
      score: s.score
    }));

    // Query point = weighted average of top-K 2D coords
    let sumX = 0, sumY = 0, sumW = 0;
    for (const h of topHits) {
      const w = Math.max(0.01, h.score);
      sumX += h.x * w;
      sumY += h.y * w;
      sumW += w;
    }
    const queryPoint = sumW > 0 ? { x: sumX / sumW, y: sumY / sumW } : { x: 0.5, y: 0.5 };

    return { ok: true, queryPoint, hits: topHits };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// Invalidate map when KB changes — hook into existing kb:add and kb:delete/clear
// (done below by wrapping the existing handlers? easier: clear kbMap in those handlers)

