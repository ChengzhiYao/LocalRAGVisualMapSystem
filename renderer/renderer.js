// ---- State ----
let conversations = [];
let activeId = null;
let isSending = false;
let attachments = []; // [{name, ext, text}]
let currentStreamId = null;
let streamingBubbleEl = null;
let streamingRawText = '';

// ---- DOM ----
const $ = (id) => document.getElementById(id);
const convListEl = $('conversations');
const messagesEl = $('messages');
const inputEl = $('input');
const sendBtn = $('sendBtn');
const stopBtn = $('stopBtn');
const titleEl = $('chatTitle');
const newChatBtn = $('newChatBtn');

const settingsBtn = $('settingsBtn');
const settingsModal = $('settingsModal');
const settingsClose = $('settingsClose');
const settingsSave = $('settingsSave');

const memoryBtn = $('memoryBtn');
const memoryModal = $('memoryModal');
const memoryClose = $('memoryClose');
const memorySave = $('memorySave');
const memoryClear = $('memoryClear');
const memoryText = $('memoryText');

const knowledgeBtn = $('knowledgeBtn');
const knowledgeModal = $('knowledgeModal');
const knowledgeClose = $('knowledgeClose');
const kbUploadBtn = $('kbUploadBtn');
const kbClearBtn = $('kbClearBtn');
const kbListEl = $('kbList');
const kbStatus = $('kbStatus');
const kbBadge = $('kbBadge');

const attachBtn = $('attachBtn');
const attachmentsEl = $('attachments');
const dropOverlay = $('dropOverlay');
const micBtn = $('micBtn');

const gmailBtn = $('gmailBtn');
const gmailModal = $('gmailModal');
const gmailClose = $('gmailClose');
const gmailBadge = $('gmailBadge');
const gmailEmailInput = $('gmailEmailInput');
const gmailPassInput = $('gmailPassInput');
const gmailAutoSearchInput = $('gmailAutoSearchInput');
const gmailTestBtn = $('gmailTestBtn');
const gmailSaveBtn = $('gmailSaveBtn');
const gmailStatus = $('gmailStatus');
const gmailSyncBtn = $('gmailSyncBtn');
const gmailSyncStatus = $('gmailSyncStatus');
const gmailDays = $('gmailDays');
const gmailLimit = $('gmailLimit');
const gmailSearchInput = $('gmailSearchInput');
const gmailSearchBtn = $('gmailSearchBtn');
const gmailResults = $('gmailResults');

// ---- Markdown setup ----
if (window.marked) {
  window.marked.setOptions({
    breaks: true,
    gfm: true,
    highlight: (code, lang) => {
      if (!window.hljs) return code;
      try {
        if (lang && window.hljs.getLanguage(lang)) {
          return window.hljs.highlight(code, { language: lang, ignoreIllegals: true }).value;
        }
        return window.hljs.highlightAuto(code).value;
      } catch { return code; }
    }
  });
}

function renderMarkdown(text) {
  if (!text) return '';
  if (!window.marked) return escapeHtml(text);
  try {
    // Replace [1], [2] citation markers with styled pills BEFORE markdown (they'd get escaped otherwise)
    const withCitations = text.replace(/\[(\d+)\]/g, '<sup class="cite-mark" data-cite="$1">[$1]</sup>');
    return window.marked.parse(withCitations);
  } catch {
    return escapeHtml(text);
  }
}

// ---- Init ----
(async function init() {
  conversations = (await window.api.loadConversations()) || [];
  if (conversations.length === 0) newConversation();
  else activeId = conversations[0].id;
  renderSidebar();
  renderMessages();
  autosizeInput();
  refreshKbBadge();

  // Subscribe to streaming chunks
  window.api.onChunk(({ streamId, text }) => {
    if (streamId !== currentStreamId || !streamingBubbleEl) return;
    streamingRawText += text;
    streamingBubbleEl.innerHTML = renderMarkdown(streamingRawText);
    scrollToBottom();
  });
})();

// ---- Conversations ----
function newConversation() {
  const id = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  conversations.unshift({ id, title: 'New chat', messages: [] });
  activeId = id;
  persist();
}
function activeConv() { return conversations.find(c => c.id === activeId); }
function persist() { window.api.saveConversations(conversations); }

function renderSidebar() {
  convListEl.innerHTML = '';
  conversations.forEach(c => {
    const item = document.createElement('div');
    item.className = 'conv-item' + (c.id === activeId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = c.title || 'Untitled';
    label.style.cssText = 'overflow:hidden;text-overflow:ellipsis;flex:1;';
    item.appendChild(label);
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '×';
    del.onclick = (e) => { e.stopPropagation(); deleteConversation(c.id); };
    item.appendChild(del);
    item.onclick = () => { activeId = c.id; renderSidebar(); renderMessages(); };
    convListEl.appendChild(item);
  });
}
function deleteConversation(id) {
  conversations = conversations.filter(c => c.id !== id);
  if (conversations.length === 0) newConversation();
  else if (activeId === id) activeId = conversations[0].id;
  persist(); renderSidebar(); renderMessages();
}

// ---- Messages ----
function renderMessages() {
  const conv = activeConv();
  messagesEl.innerHTML = '';
  titleEl.textContent = conv?.title || 'Untitled';
  if (!conv || conv.messages.length === 0) {
    renderEmptyState();
    return;
  }
  conv.messages.forEach((m, idx) => {
    if (m.role === 'system') return;
    messagesEl.appendChild(renderMessage(m.role, m.content, { sources: m.sources, msgIndex: idx }));
  });
  scrollToBottom();
}

function renderEmptyState() {
  const empty = document.createElement('div');
  empty.className = 'empty-state';
  empty.innerHTML = `
    <div class="empty-title">How can I help?</div>
    <div class="empty-sub">Start a conversation below, or try one of these:</div>
    <div class="suggestions">
      <button class="suggestion" data-prompt="Summarize the key points from my knowledge base about ">
        <span class="s-ico">✦</span>
        <span class="s-text"><strong>Summarize</strong><br><span class="s-sub">from your uploaded docs</span></span>
      </button>
      <button class="suggestion" data-prompt="Draft a reply to the most recent email from ">
        <span class="s-ico">✉</span>
        <span class="s-text"><strong>Draft email reply</strong><br><span class="s-sub">using your Gmail context</span></span>
      </button>
      <button class="suggestion" data-prompt="Help me brainstorm ideas for ">
        <span class="s-ico">✎</span>
        <span class="s-text"><strong>Brainstorm</strong><br><span class="s-sub">open-ended thinking</span></span>
      </button>
      <button class="suggestion" data-prompt="Explain this concept simply, with an example: ">
        <span class="s-ico">◎</span>
        <span class="s-text"><strong>Explain simply</strong><br><span class="s-sub">concrete example</span></span>
      </button>
    </div>
  `;
  messagesEl.appendChild(empty);
  empty.querySelectorAll('.suggestion').forEach(btn => {
    btn.addEventListener('click', () => {
      inputEl.value = btn.dataset.prompt;
      autosizeInput();
      inputEl.focus();
      inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
    });
  });
}

function renderMessage(role, content, opts = {}) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  if (opts.msgIndex != null) wrap.dataset.idx = opts.msgIndex;

  const bubble = document.createElement('div');
  bubble.className = opts.error ? 'error-bubble' : 'bubble';

  if (role === 'assistant' && !opts.error) {
    bubble.innerHTML = renderMarkdown(content);
  } else {
    // User messages: keep as plain text with line breaks
    bubble.textContent = content;
  }
  wrap.appendChild(bubble);

  // Source citations (assistant only)
  if (role === 'assistant' && !opts.error && opts.sources && opts.sources.length > 0) {
    wrap.appendChild(renderSources(opts.sources));
  }

  // Message actions (assistant only, not errors, not empty)
  if (role === 'assistant' && !opts.error && content) {
    wrap.appendChild(renderMessageActions(wrap, content, opts.msgIndex));
  }

  return wrap;
}

function renderSources(sources) {
  const container = document.createElement('div');
  container.className = 'sources';
  const label = document.createElement('div');
  label.className = 'sources-label';
  label.textContent = 'Sources';
  container.appendChild(label);
  const list = document.createElement('div');
  list.className = 'sources-list';
  sources.forEach(s => {
    const pill = document.createElement('button');
    pill.className = 'source-pill';
    pill.title = s.text ? s.text.slice(0, 400) : '';
    const labelText = (s.type === 'gmail' || s.type === 'email') ? '✉' : '📄';
    // Strip brackets from label for display inside the pill number badge
    const numText = String(s.label || '').replace(/[\[\]]/g, '');
    pill.innerHTML = `<span class="num">${escapeHtml(numText)}</span> <span class="ico">${labelText}</span> <span class="name">${escapeHtml(s.docName)}</span>`;
    pill.onclick = () => showSourcePreview(s);
    list.appendChild(pill);
  });
  container.appendChild(list);
  return container;
}

function showSourcePreview(s) {
  // Lightweight inline preview via alert for now; could be upgraded to a modal later
  const pct = s.score != null ? ` (relevance: ${(s.score * 100).toFixed(0)}%)` : '';
  alert(`[${s.label}] ${s.docName}${pct}\n\n${s.text || '(no preview)'}`);
}

function renderMessageActions(msgWrap, content, msgIndex) {
  const actions = document.createElement('div');
  actions.className = 'msg-actions';

  const copy = document.createElement('button');
  copy.className = 'msg-action';
  copy.title = 'Copy';
  copy.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/></svg>';
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(content);
      copy.classList.add('done');
      copy.title = 'Copied!';
      setTimeout(() => { copy.classList.remove('done'); copy.title = 'Copy'; }, 1200);
    } catch {}
  };
  actions.appendChild(copy);

  const regen = document.createElement('button');
  regen.className = 'msg-action';
  regen.title = 'Regenerate';
  regen.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 019-9 9.75 9.75 0 016.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 01-9 9 9.75 9.75 0 01-6.74-2.74L3 16"/><path d="M3 21v-5h5"/></svg>';
  regen.onclick = () => regenerateFrom(msgIndex);
  actions.appendChild(regen);

  return actions;
}

async function regenerateFrom(assistantIdx) {
  if (isSending) return;
  const conv = activeConv();
  if (!conv || assistantIdx == null) return;
  const idx = Number(assistantIdx);
  if (!Number.isFinite(idx)) return;
  // Drop this assistant message and any following, then resend the preceding user
  conv.messages = conv.messages.slice(0, idx);
  persist();
  renderMessages();
  await runChat({ regenerate: true });
}

function scrollToBottom() {
  requestAnimationFrame(() => { messagesEl.scrollTop = messagesEl.scrollHeight; });
}

// ---- Send / Stream ----
function setSendingState(sending) {
  isSending = sending;
  sendBtn.hidden = sending;
  stopBtn.hidden = !sending;
  inputEl.disabled = false; // keep typing allowed
}

async function send() {
  if (isSending) return;
  const text = inputEl.value.trim();
  if (!text && attachments.length === 0) return;

  let conv = activeConv();
  if (!conv) { newConversation(); renderSidebar(); conv = activeConv(); }

  const displayText = text + (attachments.length
    ? `\n\n(📎 attached: ${attachments.map(a => a.name).join(', ')})`
    : '');

  conv.messages.push({ role: 'user', content: text });
  if (conv.messages.filter(m => m.role !== 'system').length === 1) {
    conv.title = (text || attachments[0]?.name || 'Chat').slice(0, 40) + ((text || '').length > 40 ? '…' : '');
    titleEl.textContent = conv.title;
    renderSidebar();
  }
  persist();

  // Remove empty state if visible, otherwise render normally
  const emptyEl = messagesEl.querySelector('.empty-state');
  if (emptyEl) emptyEl.remove();
  messagesEl.appendChild(renderMessage('user', displayText));

  inputEl.value = '';
  autosizeInput();
  scrollToBottom();

  // Attachments
  const attachedText = attachments.length
    ? attachments.map(a => `--- ${a.name} ---\n${a.text}`).join('\n\n')
    : '';
  attachments = [];
  renderAttachments();

  await runChat({ attachedText });
}

async function runChat({ attachedText = '', regenerate = false } = {}) {
  const conv = activeConv();
  if (!conv) return;

  setSendingState(true);

  // Create streaming bubble (starts with typing indicator, then replaced with content)
  const wrap = document.createElement('div');
  wrap.className = 'msg assistant streaming';
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  bubble.innerHTML = '<div class="typing"><span></span><span></span><span></span></div>';
  wrap.appendChild(bubble);
  messagesEl.appendChild(wrap);
  scrollToBottom();

  currentStreamId = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  streamingBubbleEl = bubble;
  streamingRawText = '';

  // Clear typing once first chunk arrives — we do this by checking streamingRawText on first chunk
  // Simpler: clear it right before starting the stream; if nothing arrives before response, we'll keep it
  // But the chunk handler only sets innerHTML when text arrives, so the typing indicator stays visible
  // until content comes in — which is actually the desired UX.

  let res;
  try {
    res = await window.api.sendChat({
      messages: conv.messages.map(({ role, content }) => ({ role, content })),
      attachedText,
      useRag: true,
      streamId: currentStreamId
    });
  } catch (err) {
    res = { ok: false, error: String(err?.message || err) };
  }

  // Stream finished (or failed)
  wrap.classList.remove('streaming');
  currentStreamId = null;
  streamingBubbleEl = null;

  if (!res || !res.ok) {
    bubble.className = 'error-bubble';
    bubble.textContent = (res && res.error) || 'Unknown error';
    wrap.replaceChildren(bubble);
    setSendingState(false);
    scrollToBottom();
    inputEl.focus();
    return;
  }

  const finalText = res.text || streamingRawText || '';
  bubble.innerHTML = renderMarkdown(finalText);

  // Attach sources + actions
  if (res.sources && res.sources.length > 0) {
    wrap.appendChild(renderSources(res.sources));
  }
  const msgIndex = conv.messages.length;
  wrap.dataset.idx = msgIndex;
  wrap.appendChild(renderMessageActions(wrap, finalText, msgIndex));

  // Persist with sources so they render on reload
  conv.messages.push({
    role: 'assistant',
    content: finalText,
    sources: res.sources || []
  });
  persist();

  scrollToBottom();
  setSendingState(false);
  inputEl.focus();

  // Fire memory cards (fire-and-forget)
  triggerMemoryFiring(finalText);
}

async function stopGeneration() {
  if (!isSending) return;
  try { await window.api.cancelChat(); } catch {}
}

// ---- Input ----
function autosizeInput() {
  inputEl.style.height = 'auto';
  inputEl.style.height = Math.min(inputEl.scrollHeight, 200) + 'px';
}
inputEl.addEventListener('input', autosizeInput);
inputEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
sendBtn.addEventListener('click', send);
stopBtn.addEventListener('click', stopGeneration);
newChatBtn.addEventListener('click', () => {
  const first = conversations[0];
  if (first && first.messages.length === 0) activeId = first.id;
  else newConversation();
  renderSidebar(); renderMessages(); inputEl.focus();
});

// ---- Attachments (files) ----
function renderAttachments() {
  attachmentsEl.innerHTML = '';
  if (attachments.length === 0) { attachmentsEl.hidden = true; return; }
  attachmentsEl.hidden = false;
  attachments.forEach((a, i) => {
    const chip = document.createElement('span');
    chip.className = 'attach-chip';
    const kb = (a.text.length / 1024).toFixed(1);
    chip.innerHTML = `📄 ${escapeHtml(a.name)} <span class="meta" style="color:var(--text-mute);font-size:11px;">· ${kb}KB</span> <span class="x" data-i="${i}">×</span>`;
    chip.querySelector('.x').onclick = () => { attachments.splice(i, 1); renderAttachments(); };
    attachmentsEl.appendChild(chip);
  });
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

attachBtn.addEventListener('click', async () => {
  const res = await window.api.pickFiles();
  if (!res.ok) return;
  for (const f of res.files) {
    if (f.ok) attachments.push({ name: f.name, ext: f.ext, text: f.text });
    else alert(`Couldn't read ${f.name}: ${f.error}`);
  }
  renderAttachments();
});

// Drag & drop on composer
const mainEl = document.querySelector('.main');
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++; dropOverlay.hidden = false;
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlay.hidden = true;
});
window.addEventListener('dragover', (e) => { e.preventDefault(); });
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0; dropOverlay.hidden = true;
  const files = Array.from(e.dataTransfer?.files || []);
  for (const f of files) {
    const r = await window.api.extractFile(f.path);
    if (r.ok) attachments.push({ name: f.name, ext: f.name.split('.').pop().toLowerCase(), text: r.text });
    else alert(`Couldn't read ${f.name}: ${r.error}`);
  }
  renderAttachments();
});

// ---- Voice-to-text (Whisper) ----
let mediaRecorder = null;
let audioChunks = [];
let micState = 'idle'; // 'idle' | 'recording' | 'transcribing'
let currentStream = null;

function setMicState(state) {
  micState = state;
  micBtn.classList.remove('recording', 'transcribing');
  if (state === 'recording') {
    micBtn.classList.add('recording');
    micBtn.title = 'Stop recording';
  } else if (state === 'transcribing') {
    micBtn.classList.add('transcribing');
    micBtn.title = 'Transcribing…';
  } else {
    micBtn.title = 'Voice input (click to start/stop)';
  }
}

async function startRecording() {
  try {
    currentStream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    alert('Microphone access denied or unavailable.\n\n' + err.message);
    return;
  }
  const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : 'audio/webm';
  try {
    mediaRecorder = new MediaRecorder(currentStream, { mimeType: mime });
  } catch (err) {
    mediaRecorder = new MediaRecorder(currentStream);
  }
  audioChunks = [];
  mediaRecorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) audioChunks.push(e.data); };
  mediaRecorder.onstop = async () => {
    if (currentStream) { currentStream.getTracks().forEach(t => t.stop()); currentStream = null; }
    if (audioChunks.length === 0) { setMicState('idle'); return; }
    const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });
    const arrayBuffer = await blob.arrayBuffer();
    setMicState('transcribing');
    const res = await window.api.transcribeAudio({
      arrayBuffer,
      mimeType: mediaRecorder.mimeType || 'audio/webm'
    });
    setMicState('idle');
    if (!res.ok) {
      alert('Transcription failed: ' + res.error);
      return;
    }
    const cur = inputEl.value;
    inputEl.value = cur ? (cur.trimEnd() + ' ' + res.text) : res.text;
    autosizeInput();
    inputEl.focus();
    inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
  };
  mediaRecorder.start();
  setMicState('recording');
}

function stopRecording() {
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    mediaRecorder.stop();
  }
}

micBtn.addEventListener('click', () => {
  if (micState === 'recording') stopRecording();
  else if (micState === 'idle') startRecording();
});

// ---- Settings modal ----
async function openSettings() {
  const s = await window.api.getSettings();
  $('anthropicKey').value = s.anthropicKey || '';
  $('anthropicModel').value = s.anthropicModel || 'claude-sonnet-4-5';
  $('openaiKey').value = s.openaiKey || '';
  $('openaiModel').value = s.openaiModel || 'gpt-4o';
  setProviderUI(s.provider || 'anthropic');
  settingsModal.hidden = false;
}
function setProviderUI(provider) {
  document.querySelectorAll('#settingsModal .seg').forEach(b => {
    b.classList.toggle('active', b.dataset.provider === provider);
  });
  settingsModal.dataset.provider = provider;
}
settingsBtn.addEventListener('click', openSettings);
settingsClose.addEventListener('click', () => settingsModal.hidden = true);
settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) settingsModal.hidden = true; });
document.querySelectorAll('#settingsModal .seg').forEach(b => {
  b.addEventListener('click', () => setProviderUI(b.dataset.provider));
});
settingsSave.addEventListener('click', async () => {
  await window.api.setSettings({
    provider: settingsModal.dataset.provider || 'anthropic',
    anthropicKey: $('anthropicKey').value.trim(),
    anthropicModel: $('anthropicModel').value.trim() || 'claude-sonnet-4-5',
    openaiKey: $('openaiKey').value.trim(),
    openaiModel: $('openaiModel').value.trim() || 'gpt-4o'
  });
  settingsModal.hidden = true;
});

// ---- Memory modal ----
memoryBtn.addEventListener('click', async () => {
  memoryText.value = (await window.api.getMemory()) || '';
  memoryModal.hidden = false;
  setTimeout(() => memoryText.focus(), 50);
});
memoryClose.addEventListener('click', () => memoryModal.hidden = true);
memoryModal.addEventListener('click', (e) => { if (e.target === memoryModal) memoryModal.hidden = true; });
memorySave.addEventListener('click', async () => {
  await window.api.setMemory(memoryText.value);
  memoryModal.hidden = true;
});
memoryClear.addEventListener('click', () => {
  if (confirm('Clear all memory?')) memoryText.value = '';
});

// ---- Knowledge modal ----
async function refreshKb() {
  const docs = await window.api.kbList();
  kbListEl.innerHTML = '';
  if (docs.length === 0) {
    kbListEl.innerHTML = '<div class="kb-empty">No documents yet. Upload to start.</div>';
  } else {
    docs.forEach(d => {
      const row = document.createElement('div');
      row.className = 'kb-row';
      row.innerHTML = `
        <div>
          <div class="name">${escapeHtml(d.name)}</div>
          <div class="meta">${d.chunkCount} chunks · ${(d.charCount/1024).toFixed(1)}KB · ${new Date(d.addedAt).toLocaleDateString()}</div>
        </div>
        <button title="Remove">×</button>`;
      row.querySelector('button').onclick = async () => {
        await window.api.kbDelete(d.id);
        refreshKb(); refreshKbBadge();
      };
      kbListEl.appendChild(row);
    });
  }
  refreshKbBadge();
}
async function refreshKbBadge() {
  const docs = await window.api.kbList();
  if (docs.length > 0) { kbBadge.textContent = docs.length; kbBadge.hidden = false; }
  else kbBadge.hidden = true;
}
function kbSetStatus(msg, isErr) {
  if (!msg) { kbStatus.hidden = true; kbStatus.textContent = ''; return; }
  kbStatus.hidden = false;
  kbStatus.className = 'kb-status' + (isErr ? ' err' : '');
  kbStatus.textContent = msg;
}

knowledgeBtn.addEventListener('click', () => {
  refreshKb();
  kbSetStatus('');
  // Reset to List tab
  document.querySelectorAll('#kbTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'list'));
  document.querySelectorAll('#knowledgeModal .tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === 'list'));
  setMapStatus('');
  clearActivation();
  knowledgeModal.hidden = false;
});
function exitMapFullscreenIfOpen() {
  const card = knowledgeModal.querySelector('.modal-card');
  if (card && card.classList.contains('fullscreen')) {
    card.classList.remove('fullscreen');
    if (mapFullscreenBtn) {
      mapFullscreenBtn.classList.remove('active');
      mapFullscreenBtn.title = 'Enlarge map';
    }
  }
}
knowledgeClose.addEventListener('click', () => { exitMapFullscreenIfOpen(); knowledgeModal.hidden = true; });
knowledgeModal.addEventListener('click', (e) => {
  if (e.target === knowledgeModal) { exitMapFullscreenIfOpen(); knowledgeModal.hidden = true; }
});

kbUploadBtn.addEventListener('click', async () => {
  const res = await window.api.pickFiles();
  if (!res.ok || res.files.length === 0) return;
  for (const f of res.files) {
    if (!f.ok) { kbSetStatus(`${f.name}: ${f.error}`, true); continue; }
    kbSetStatus(`Embedding "${f.name}"…`);
    const r = await window.api.kbAdd({ name: f.name, text: f.text });
    if (!r.ok) { kbSetStatus(`${f.name}: ${r.error}`, true); continue; }
    kbSetStatus(`Added "${f.name}" (${r.chunkCount} chunks).`);
    refreshKb();
  }
  refreshKbBadge();
});

kbClearBtn.addEventListener('click', async () => {
  if (!confirm('Delete all documents from knowledge base?')) return;
  await window.api.kbClear();
  refreshKb(); refreshKbBadge();
  kbSetStatus('Knowledge base cleared.');
});

// ---- Gmail ----
function setGmailStatus(el, msg, isErr) {
  if (!msg) { el.hidden = true; el.textContent = ''; return; }
  el.hidden = false;
  el.className = 'kb-status' + (isErr ? ' err' : '');
  el.textContent = msg;
}

async function openGmail() {
  const s = await window.api.gmailGetSettings();
  gmailEmailInput.value = s.email || '';
  gmailPassInput.value = s.hasPassword ? '••••••••••••••••' : '';
  gmailPassInput.placeholder = s.hasPassword ? 'Leave unchanged or paste new' : 'xxxx xxxx xxxx xxxx';
  gmailAutoSearchInput.checked = !!s.autoSearch;
  setGmailStatus(gmailStatus, '');
  setGmailStatus(gmailSyncStatus, '');
  gmailResults.innerHTML = '';
  if (s.lastSyncAt) {
    setGmailStatus(gmailSyncStatus, `Last synced: ${new Date(s.lastSyncAt).toLocaleString()}`);
  }
  gmailModal.hidden = false;
}
gmailBtn.addEventListener('click', openGmail);
gmailClose.addEventListener('click', () => gmailModal.hidden = true);
gmailModal.addEventListener('click', (e) => { if (e.target === gmailModal) gmailModal.hidden = true; });

gmailSaveBtn.addEventListener('click', async () => {
  const payload = {
    email: gmailEmailInput.value,
    autoSearch: gmailAutoSearchInput.checked
  };
  const pass = gmailPassInput.value;
  if (pass && !pass.includes('•')) payload.appPassword = pass;
  await window.api.gmailSetSettings(payload);
  setGmailStatus(gmailStatus, 'Saved.');
  refreshGmailBadge();
});

gmailTestBtn.addEventListener('click', async () => {
  const payload = { email: gmailEmailInput.value, autoSearch: gmailAutoSearchInput.checked };
  const pass = gmailPassInput.value;
  if (pass && !pass.includes('•')) payload.appPassword = pass;
  await window.api.gmailSetSettings(payload);

  setGmailStatus(gmailStatus, 'Testing connection…');
  const res = await window.api.gmailTest();
  if (res.ok) setGmailStatus(gmailStatus, `Connected. Inbox: ${res.total} total, ${res.unseen} unread.`);
  else setGmailStatus(gmailStatus, res.error, true);
});

gmailSyncBtn.addEventListener('click', async () => {
  const days = parseInt(gmailDays.value, 10) || 30;
  const limit = parseInt(gmailLimit.value, 10) || 50;
  setGmailStatus(gmailSyncStatus, `Fetching & embedding emails (last ${days}d, up to ${limit})…`);
  gmailSyncBtn.disabled = true;
  const res = await window.api.gmailSyncToKb({ daysBack: days, limit });
  gmailSyncBtn.disabled = false;
  if (res.ok) {
    setGmailStatus(gmailSyncStatus, `Synced ${res.added} emails → ${res.chunks} chunks added to Knowledge Base.`);
    refreshKbBadge();
  } else {
    setGmailStatus(gmailSyncStatus, res.error, true);
  }
});

gmailSearchBtn.addEventListener('click', runGmailSearch);
gmailSearchInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runGmailSearch(); }
});

async function runGmailSearch() {
  const q = gmailSearchInput.value.trim();
  if (!q) return;
  gmailResults.innerHTML = '<div class="kb-empty">Searching…</div>';
  const res = await window.api.gmailSearch({ query: q, limit: 10 });
  gmailResults.innerHTML = '';
  if (!res.ok) { gmailResults.innerHTML = `<div class="kb-empty" style="color:var(--danger);">${escapeHtml(res.error)}</div>`; return; }
  if (res.emails.length === 0) { gmailResults.innerHTML = '<div class="kb-empty">No results.</div>'; return; }
  res.emails.forEach(e => {
    const row = document.createElement('div');
    row.className = 'kb-row';
    row.innerHTML = `
      <div style="flex:1;min-width:0;">
        <div class="name" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(e.subject)}</div>
        <div class="meta">${escapeHtml(e.from)} · ${new Date(e.date).toLocaleDateString()}</div>
        <div class="meta" style="margin-top:4px;color:var(--text-soft);">${escapeHtml(e.snippet)}</div>
      </div>`;
    gmailResults.appendChild(row);
  });
}

async function refreshGmailBadge() {
  const s = await window.api.gmailGetSettings();
  if (s.email && s.hasPassword) { gmailBadge.textContent = '●'; gmailBadge.hidden = false; }
  else gmailBadge.hidden = true;
}
refreshGmailBadge();

// ---- Global keyboard shortcuts ----
function anyModalOpen() {
  return !settingsModal.hidden || !memoryModal.hidden || !knowledgeModal.hidden || !gmailModal.hidden;
}

document.addEventListener('keydown', (e) => {
  // Esc: close modals OR stop generation
  if (e.key === 'Escape') {
    if (anyModalOpen()) {
      if (typeof exitMapFullscreenIfOpen === 'function') exitMapFullscreenIfOpen();
      settingsModal.hidden = true;
      memoryModal.hidden = true;
      knowledgeModal.hidden = true;
      gmailModal.hidden = true;
      return;
    }
    if (isSending) { stopGeneration(); return; }
  }

  // Cmd/Ctrl+K → new chat
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    const first = conversations[0];
    if (first && first.messages.length === 0) activeId = first.id;
    else newConversation();
    renderSidebar(); renderMessages(); inputEl.focus();
    return;
  }

  // Cmd/Ctrl+/ → focus input
  if ((e.metaKey || e.ctrlKey) && e.key === '/') {
    e.preventDefault();
    inputEl.focus();
    return;
  }

  // Cmd/Ctrl+, → open settings
  if ((e.metaKey || e.ctrlKey) && e.key === ',') {
    e.preventDefault();
    openSettings();
    return;
  }
});

// Click handler for empty state suggestions (in case they're rendered from HTML initial state)
document.addEventListener('click', (e) => {
  const btn = e.target.closest('.suggestion');
  if (!btn) return;
  const p = btn.dataset.prompt || '';
  inputEl.value = p;
  autosizeInput();
  inputEl.focus();
  inputEl.setSelectionRange(inputEl.value.length, inputEl.value.length);
});

// ============================================================
// Memory Cards (visualized memory)
// ============================================================
const cardsGrid = $('cardsGrid');
const cardStatus = $('cardStatus');
const cardAddBtn = $('cardAddBtn');
const cardParseBtn = $('cardParseBtn');
const cardClearBtn = $('cardClearBtn');
const cardEditModal = $('cardEditModal');
const cardEditTitle = $('cardEditTitle');
const cardEditCategory = $('cardEditCategory');
const cardEditContent = $('cardEditContent');
const cardEditSave = $('cardEditSave');
const cardEditCancel = $('cardEditCancel');
const cardEditClose = $('cardEditClose');

let editingCardId = null;
let cardsCache = [];

const CATEGORY_COLORS = {
  identity:    { bg: '#EEE7E0', border: '#D9C9B7', text: '#7A5738' },
  project:     { bg: '#E3EAE6', border: '#B8CCC1', text: '#3E6B56' },
  preference:  { bg: '#EAE4E9', border: '#C8B8C7', text: '#6B4A66' },
  taboo:       { bg: '#F1E4DE', border: '#DEB9AA', text: '#8B4530' },
  style:       { bg: '#E6E8EE', border: '#BDC2D4', text: '#4C5775' },
  general:     { bg: '#EAE6DB', border: '#CFC7B5', text: '#6E6453' }
};

function cardCatStyle(cat) {
  return CATEGORY_COLORS[cat] || CATEGORY_COLORS.general;
}

function setCardStatus(msg, isErr) {
  if (!msg) { cardStatus.hidden = true; cardStatus.textContent = ''; return; }
  cardStatus.hidden = false;
  cardStatus.className = 'kb-status' + (isErr ? ' err' : '');
  cardStatus.textContent = msg;
}

async function refreshCards() {
  cardsCache = await window.api.memCardsList();
  cardsGrid.innerHTML = '';
  if (cardsCache.length === 0) {
    cardsGrid.innerHTML = `
      <div class="cards-empty">
        <div>No cards yet.</div>
        <div class="cards-empty-sub">Add one manually, or write free-form notes in the <strong>Raw</strong> tab and click <strong>Parse from Raw</strong>.</div>
      </div>`;
    return;
  }
  cardsCache.forEach(c => {
    const el = document.createElement('div');
    el.className = 'mem-card' + (c.enabled ? '' : ' disabled');
    el.dataset.cardId = c.id;
    const style = cardCatStyle(c.category);
    el.style.setProperty('--cat-bg', style.bg);
    el.style.setProperty('--cat-border', style.border);
    el.style.setProperty('--cat-text', style.text);

    el.innerHTML = `
      <div class="mem-card-head">
        <span class="mem-cat">${escapeHtml(c.category || 'general')}</span>
        <div class="mem-actions">
          <button class="mem-btn" data-act="toggle" title="${c.enabled ? 'Disable' : 'Enable'}">
            ${c.enabled
              ? '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>'
              : '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.94 17.94A10.07 10.07 0 0112 20c-7 0-11-8-11-8a18.45 18.45 0 015.06-5.94M9.9 4.24A9.12 9.12 0 0112 4c7 0 11 8 11 8a18.5 18.5 0 01-2.16 3.19m-6.72-1.07a3 3 0 11-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>'
            }
          </button>
          <button class="mem-btn" data-act="edit" title="Edit">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
          </button>
          <button class="mem-btn danger" data-act="delete" title="Delete">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg>
          </button>
        </div>
      </div>
      <div class="mem-content">${escapeHtml(c.content)}</div>
    `;

    el.querySelector('[data-act="toggle"]').onclick = async () => {
      await window.api.memCardsUpdate({ id: c.id, enabled: !c.enabled });
      refreshCards();
    };
    el.querySelector('[data-act="edit"]').onclick = () => openCardEdit(c);
    el.querySelector('[data-act="delete"]').onclick = async () => {
      if (!confirm('Delete this card?')) return;
      await window.api.memCardsDelete(c.id);
      refreshCards();
    };

    cardsGrid.appendChild(el);
  });
}

function openCardEdit(card) {
  editingCardId = card ? card.id : null;
  cardEditTitle.textContent = card ? 'Edit card' : 'New card';
  cardEditCategory.value = card ? (card.category || 'general') : 'general';
  cardEditContent.value = card ? card.content : '';
  cardEditModal.hidden = false;
  setTimeout(() => cardEditContent.focus(), 50);
}
function closeCardEdit() {
  cardEditModal.hidden = true;
  editingCardId = null;
  cardEditContent.value = '';
}

cardEditSave.addEventListener('click', async () => {
  const content = cardEditContent.value.trim();
  const category = cardEditCategory.value;
  if (!content) { closeCardEdit(); return; }
  if (editingCardId) {
    await window.api.memCardsUpdate({ id: editingCardId, category, content });
  } else {
    await window.api.memCardsAdd({ category, content });
  }
  closeCardEdit();
  refreshCards();
});
cardEditCancel.addEventListener('click', closeCardEdit);
cardEditClose.addEventListener('click', closeCardEdit);
cardEditModal.addEventListener('click', (e) => { if (e.target === cardEditModal) closeCardEdit(); });

cardAddBtn.addEventListener('click', () => openCardEdit(null));

cardParseBtn.addEventListener('click', async () => {
  const raw = memoryText.value.trim();
  if (!raw) {
    setCardStatus('Write something in the Raw tab first.', true);
    return;
  }
  if (cardsCache.length && !confirm(`This will replace your ${cardsCache.length} existing cards with new ones parsed from Raw. Continue?`)) return;
  setCardStatus('Parsing with AI… (usually 2-5 seconds)');
  const res = await window.api.memCardsParseFromText({ text: raw });
  if (res.ok) {
    setCardStatus(`Parsed ${res.count} cards.`);
    refreshCards();
  } else {
    setCardStatus(res.error, true);
  }
});

cardClearBtn.addEventListener('click', async () => {
  if (!cardsCache.length) return;
  if (!confirm(`Delete all ${cardsCache.length} cards?`)) return;
  await window.api.memCardsClear();
  setCardStatus('All cards cleared.');
  refreshCards();
});

// Memory modal tab switcher
document.querySelectorAll('#memoryTabs .tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('#memoryTabs .tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('#memoryModal .tab-panel').forEach(p => {
      p.classList.toggle('active', p.dataset.panel === tab.dataset.tab);
    });
  });
});

// Override: when Memory opens, also load cards, reset to Cards tab
memoryBtn.addEventListener('click', async () => {
  memoryText.value = (await window.api.getMemory()) || '';
  await refreshCards();
  setCardStatus('');
  // Reset to Cards tab
  document.querySelectorAll('#memoryTabs .tab').forEach(t => t.classList.toggle('active', t.dataset.tab === 'cards'));
  document.querySelectorAll('#memoryModal .tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === 'cards'));
});

// ---- Firing pulse (called after every assistant response) ----
async function triggerMemoryFiring(responseText) {
  if (!responseText) return;
  try {
    const res = await window.api.memCardsComputeFiring({ responseText, topK: 3 });
    if (!res.ok) return;
    const firedIds = (res.fired || []).map(f => f.id);
    if (!firedIds.length) return;
    // If Memory modal is open, pulse matching cards
    firedIds.forEach(id => {
      const el = cardsGrid.querySelector(`[data-card-id="${id}"]`);
      if (el) {
        el.classList.remove('firing');
        void el.offsetWidth; // force reflow
        el.classList.add('firing');
      }
    });
    // Also show a subtle sidebar indicator on the Memory button
    const cardsCount = firedIds.length;
    if (cardsCount > 0) {
      memoryBtn.classList.remove('fired');
      void memoryBtn.offsetWidth;
      memoryBtn.classList.add('fired');
      memoryBtn.dataset.firedCount = cardsCount;
      setTimeout(() => { memoryBtn.classList.remove('fired'); }, 2400);
    }
  } catch {}
}

// ============================================================
// Knowledge Base Map (spatial view)
// ============================================================
const mapComputeBtn = $('mapComputeBtn');
const mapQueryInput = $('mapQueryInput');
const mapQueryBtn = $('mapQueryBtn');
const mapQueryClear = $('mapQueryClear');
const mapStatus = $('mapStatus');
const mapSvg = $('mapSvg');
const mapEmpty = $('mapEmpty');
const mapTooltip = $('mapTooltip');
const mapLegend = $('mapLegend');
const mapContainer = $('mapContainer');
const mapControls = $('mapControls');
const mapZoomIndicator = $('mapZoomIndicator');
const mapZoomInBtn = $('mapZoomIn');
const mapZoomOutBtn = $('mapZoomOut');
const mapResetBtn = $('mapReset');
const mapFullscreenBtn = $('mapFullscreen');
const ttClusterChip = $('ttClusterChip');
const ttChunkMeta = $('ttChunkMeta');
const ttDoc = $('ttDoc');
const ttText = $('ttText');
const ttScore = $('ttScore');

let currentMap = null;
let currentActivation = null;

const MAP_VIEW_W = 1000;
const MAP_VIEW_H = 700;
const MAP_PAD = 40;
const MAP_BASE_VIEWBOX = { x: 0, y: 0, w: MAP_VIEW_W, h: MAP_VIEW_H };
const MAP_MIN_ZOOM = 0.6;
const MAP_MAX_ZOOM = 14;
let mapViewBox = { ...MAP_BASE_VIEWBOX };

function getZoomLevel() { return MAP_BASE_VIEWBOX.w / mapViewBox.w; }

function setMapViewBox(vb) {
  mapViewBox = vb;
  mapSvg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  const invScale = vb.w / MAP_BASE_VIEWBOX.w; // dots/labels shrink when zoomed in
  mapSvg.style.setProperty('--map-s', invScale);
  updateZoomIndicator();
}

function updateZoomIndicator() {
  if (!mapZoomIndicator) return;
  const pct = Math.round(getZoomLevel() * 100);
  mapZoomIndicator.textContent = `${pct}%`;
}

function resetMapView() {
  setMapViewBox({ ...MAP_BASE_VIEWBOX });
}

function screenToSvg(clientX, clientY) {
  if (!mapSvg.createSVGPoint) return { x: 0, y: 0 };
  const pt = mapSvg.createSVGPoint();
  pt.x = clientX; pt.y = clientY;
  const ctm = mapSvg.getScreenCTM();
  if (!ctm) return { x: 0, y: 0 };
  const sp = pt.matrixTransform(ctm.inverse());
  return { x: sp.x, y: sp.y };
}

function zoomAt(clientX, clientY, factor) {
  if (mapSvg.hasAttribute('hidden')) return;
  const before = screenToSvg(clientX, clientY);
  let newW = mapViewBox.w / factor;
  let newH = mapViewBox.h / factor;
  const minW = MAP_BASE_VIEWBOX.w / MAP_MAX_ZOOM;
  const maxW = MAP_BASE_VIEWBOX.w / MAP_MIN_ZOOM;
  if (newW < minW) { const s = minW / newW; newW *= s; newH *= s; }
  if (newW > maxW) { const s = maxW / newW; newW *= s; newH *= s; }
  const ratioX = (before.x - mapViewBox.x) / mapViewBox.w;
  const ratioY = (before.y - mapViewBox.y) / mapViewBox.h;
  setMapViewBox({
    x: before.x - ratioX * newW,
    y: before.y - ratioY * newH,
    w: newW,
    h: newH
  });
}

function setMapStatus(msg, isErr) {
  if (!msg) { mapStatus.hidden = true; mapStatus.textContent = ''; return; }
  mapStatus.hidden = false;
  mapStatus.className = 'kb-status' + (isErr ? ' err' : '');
  mapStatus.textContent = msg;
}

function mapXY(px, py) {
  const x = MAP_PAD + px * (MAP_VIEW_W - 2 * MAP_PAD);
  const y = MAP_PAD + py * (MAP_VIEW_H - 2 * MAP_PAD);
  return [x, y];
}

function renderMap(map) {
  currentMap = map;
  if (!map || !map.points || !map.points.length) {
    mapEmpty.hidden = false;
    mapSvg.setAttribute('hidden', '');
    mapLegend.hidden = true;
    if (mapControls) mapControls.hidden = true;
    if (mapZoomIndicator) mapZoomIndicator.hidden = true;
    return;
  }
  mapEmpty.hidden = true;
  mapSvg.removeAttribute('hidden');
  if (mapControls) mapControls.hidden = false;
  if (mapZoomIndicator) mapZoomIndicator.hidden = false;
  resetMapView();

  // Build cluster color map
  const colorById = {};
  map.clusters.forEach(c => { colorById[c.id] = c.color; });

  // Clear svg
  while (mapSvg.firstChild) mapSvg.removeChild(mapSvg.firstChild);

  // Cluster halos (soft background circles)
  const halosG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  halosG.setAttribute('class', 'halos');
  map.clusters.forEach(c => {
    // compute approximate radius = mean distance of cluster points to centroid
    const ptsInCluster = map.points.filter(p => p.clusterId === c.id);
    if (!ptsInCluster.length) return;
    const meanDist = ptsInCluster.reduce((s, p) => {
      const dx = p.x - c.cx, dy = p.y - c.cy;
      return s + Math.sqrt(dx * dx + dy * dy);
    }, 0) / ptsInCluster.length;
    const [cx, cy] = mapXY(c.cx, c.cy);
    const r = Math.max(30, meanDist * (MAP_VIEW_W - 2 * MAP_PAD) * 1.3);
    const circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    circle.setAttribute('cx', cx);
    circle.setAttribute('cy', cy);
    circle.setAttribute('r', r);
    circle.setAttribute('fill', c.color);
    circle.setAttribute('opacity', '0.08');
    halosG.appendChild(circle);
  });
  mapSvg.appendChild(halosG);

  // Activation lines (will be populated if currentActivation is set)
  const linesG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  linesG.setAttribute('class', 'activation-lines');
  mapSvg.appendChild(linesG);

  // Chunk dots
  const dotsG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  dotsG.setAttribute('class', 'dots');
  map.points.forEach((p, i) => {
    const [cx, cy] = mapXY(p.x, p.y);
    const dot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    dot.setAttribute('cx', cx);
    dot.setAttribute('cy', cy);
    dot.setAttribute('r', 5);
    dot.setAttribute('fill', colorById[p.clusterId] || '#888');
    dot.setAttribute('stroke', '#fff');
    dot.setAttribute('stroke-width', '1');
    dot.setAttribute('class', 'map-dot');
    dot.dataset.pointIdx = i;
    dot.addEventListener('mouseenter', (e) => {
      dot.setAttribute('r', 7);
      dot.setAttribute('stroke-width', '2');
      showDotTooltip(e, p);
    });
    dot.addEventListener('mouseleave', () => {
      const isHit = dot.classList.contains('hit');
      dot.setAttribute('r', isHit ? 7 : 5);
      dot.setAttribute('stroke-width', isHit ? '2' : '1');
      hideDotTooltip();
    });
    dot.addEventListener('click', () => showChunkDetail(p));
    dotsG.appendChild(dot);
  });
  mapSvg.appendChild(dotsG);

  // Cluster labels
  const labelsG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  labelsG.setAttribute('class', 'cluster-labels');
  map.clusters.forEach(c => {
    if (!c.size || c.size < 2) return;
    const [cx, cy] = mapXY(c.cx, c.cy);
    const txt = document.createElementNS('http://www.w3.org/2000/svg', 'text');
    txt.setAttribute('x', cx);
    txt.setAttribute('y', cy - 4);
    txt.setAttribute('text-anchor', 'middle');
    txt.setAttribute('class', 'cluster-label-text');
    txt.setAttribute('fill', c.color);
    txt.textContent = c.label;
    labelsG.appendChild(txt);
  });
  mapSvg.appendChild(labelsG);

  // Query point layer (initially empty)
  const queryG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  queryG.setAttribute('class', 'query-layer');
  mapSvg.appendChild(queryG);

  // Legend
  mapLegend.hidden = false;
  mapLegend.innerHTML = '';
  map.clusters.forEach(c => {
    const item = document.createElement('div');
    item.className = 'legend-item';
    item.innerHTML = `<span class="dot" style="background:${c.color}"></span>${escapeHtml(c.label)} <span class="count">(${c.size})</span>`;
    mapLegend.appendChild(item);
  });

  // Re-apply activation if there was one
  if (currentActivation) applyActivation(currentActivation);
}

function showDotTooltip(e, p) {
  if (!currentMap) return;
  const rect = mapContainer.getBoundingClientRect();

  // cluster chip
  const cluster = currentMap.clusters.find(c => c.id === p.clusterId);
  const clusterColor = (cluster && cluster.color) || '#888';
  const clusterLabel = (cluster && cluster.label) || 'uncategorised';
  ttClusterChip.style.setProperty('--chip-color', clusterColor);
  ttClusterChip.textContent = clusterLabel;

  // chunk meta
  ttChunkMeta.textContent = `#${p.chunkIdx ?? 0}`;

  // doc + text
  ttDoc.textContent = p.docName || 'Untitled';
  const txt = p.text || '';
  ttText.textContent = txt.slice(0, 320) + (txt.length > 320 ? '…' : '');

  // similarity score (when an activation / search is active)
  if (currentActivation && currentActivation.hits && currentActivation.hits.length) {
    const key = p.docId + '#' + p.chunkIdx;
    const hit = currentActivation.hits.find(h => (h.docId + '#' + h.chunkIdx) === key);
    if (hit && typeof hit.score === 'number') {
      ttScore.hidden = false;
      const pct = Math.round(Math.max(0, Math.min(1, hit.score)) * 100);
      ttScore.innerHTML =
        `<span>match</span>` +
        `<span class="score-bar"><span class="score-bar-fill" style="width:${pct}%"></span></span>` +
        `<span class="score-val">${pct}%</span>`;
    } else {
      ttScore.hidden = true;
    }
  } else {
    ttScore.hidden = true;
  }

  mapTooltip.hidden = false;

  // Position: prefer bottom-right of cursor, flip if overflow
  const TT_W = mapTooltip.offsetWidth || 300;
  const TT_H = mapTooltip.offsetHeight || 120;
  const PAD = 14;
  let left = e.clientX - rect.left + PAD;
  let top  = e.clientY - rect.top  + PAD;
  if (left + TT_W + 8 > rect.width)  left = (e.clientX - rect.left) - TT_W - PAD;
  if (top  + TT_H + 8 > rect.height) top  = (e.clientY - rect.top)  - TT_H - PAD;
  if (left < 4) left = 4;
  if (top  < 4) top  = 4;
  mapTooltip.style.left = left + 'px';
  mapTooltip.style.top  = top  + 'px';
}
function hideDotTooltip() { mapTooltip.hidden = true; }

function showChunkDetail(p) {
  alert(`${p.docName}\n(Chunk #${p.chunkIdx})\n\n${p.text}`);
}

function clearActivation() {
  currentActivation = null;
  const linesG = mapSvg.querySelector('.activation-lines');
  if (linesG) while (linesG.firstChild) linesG.removeChild(linesG.firstChild);
  const queryG = mapSvg.querySelector('.query-layer');
  if (queryG) while (queryG.firstChild) queryG.removeChild(queryG.firstChild);
  mapSvg.querySelectorAll('.map-dot').forEach(d => {
    d.classList.remove('hit', 'dim');
    d.setAttribute('r', 5);
    d.setAttribute('stroke', '#fff');
    d.setAttribute('stroke-width', '1');
  });
}

function applyActivation({ queryPoint, hits }) {
  currentActivation = { queryPoint, hits };
  const linesG = mapSvg.querySelector('.activation-lines');
  const queryG = mapSvg.querySelector('.query-layer');
  if (!linesG || !queryG) return;
  while (linesG.firstChild) linesG.removeChild(linesG.firstChild);
  while (queryG.firstChild) queryG.removeChild(queryG.firstChild);

  const hitKey = new Set(hits.map(h => h.docId + '#' + h.chunkIdx));
  // Dim non-hits, highlight hits
  mapSvg.querySelectorAll('.map-dot').forEach(d => {
    const p = currentMap.points[Number(d.dataset.pointIdx)];
    const key = p.docId + '#' + p.chunkIdx;
    if (hitKey.has(key)) {
      d.classList.add('hit'); d.classList.remove('dim');
      d.setAttribute('r', 7);
      d.setAttribute('stroke', '#1F1E1B');
      d.setAttribute('stroke-width', '2');
    } else {
      d.classList.add('dim'); d.classList.remove('hit');
      d.setAttribute('r', 5);
      d.setAttribute('stroke', '#fff');
      d.setAttribute('stroke-width', '1');
    }
  });

  // Draw lines from query to each hit
  const [qx, qy] = mapXY(queryPoint.x, queryPoint.y);
  hits.forEach(h => {
    const [hx, hy] = mapXY(h.x, h.y);
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    line.setAttribute('x1', qx); line.setAttribute('y1', qy);
    line.setAttribute('x2', hx); line.setAttribute('y2', hy);
    line.setAttribute('class', 'activation-line');
    line.setAttribute('stroke-dasharray', '4 3');
    linesG.appendChild(line);
  });

  // Query point (pulsing)
  const qDot = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  qDot.setAttribute('cx', qx); qDot.setAttribute('cy', qy); qDot.setAttribute('r', 9);
  qDot.setAttribute('class', 'query-point');
  queryG.appendChild(qDot);

  const qInner = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  qInner.setAttribute('cx', qx); qInner.setAttribute('cy', qy); qInner.setAttribute('r', 4);
  qInner.setAttribute('fill', '#1F1E1B');
  queryG.appendChild(qInner);
}

mapComputeBtn.addEventListener('click', async () => {
  setMapStatus('Building map (UMAP → k-means → labels)…');
  mapComputeBtn.disabled = true;
  const res = await window.api.kbMapCompute({ force: true });
  mapComputeBtn.disabled = false;
  if (res.ok) {
    setMapStatus(`Map built: ${res.map.points.length} chunks in ${res.map.clusters.length} clusters.`);
    renderMap(res.map);
  } else {
    setMapStatus(res.error, true);
  }
});

mapQueryBtn.addEventListener('click', runMapQuery);
mapQueryInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); runMapQuery(); }
});
mapQueryClear.addEventListener('click', () => {
  mapQueryInput.value = '';
  clearActivation();
  setMapStatus('');
});

async function runMapQuery() {
  const q = mapQueryInput.value.trim();
  if (!q) return;
  if (!currentMap) { setMapStatus('Build the map first.', true); return; }
  setMapStatus('Embedding query…');
  const res = await window.api.kbMapActivateQuery({ query: q, topK: 4 });
  if (!res.ok) { setMapStatus(res.error, true); return; }
  setMapStatus(`Top ${res.hits.length} chunks highlighted.`);
  applyActivation({ queryPoint: res.queryPoint, hits: res.hits });
}

// ---- Zoom + Pan + Fullscreen interactions ----

// Mouse-wheel zoom centered on cursor
mapSvg.addEventListener('wheel', (e) => {
  if (mapSvg.hasAttribute('hidden')) return;
  e.preventDefault();
  const factor = e.deltaY < 0 ? 1.18 : (1 / 1.18);
  zoomAt(e.clientX, e.clientY, factor);
}, { passive: false });

// Click-and-drag to pan (with click-vs-drag threshold so dot clicks still work)
let panState = null;
const PAN_THRESHOLD = 5;

mapSvg.addEventListener('mousedown', (e) => {
  if (e.button !== 0) return;           // only left button
  if (mapSvg.hasAttribute('hidden')) return;
  panState = {
    startX: e.clientX,
    startY: e.clientY,
    vbStartX: mapViewBox.x,
    vbStartY: mapViewBox.y,
    rect: mapSvg.getBoundingClientRect(),
    moved: false
  };
});

window.addEventListener('mousemove', (e) => {
  if (!panState) return;
  const dx = e.clientX - panState.startX;
  const dy = e.clientY - panState.startY;
  if (!panState.moved && Math.hypot(dx, dy) < PAN_THRESHOLD) return;
  if (!panState.moved) {
    panState.moved = true;
    mapSvg.classList.add('panning');
    hideDotTooltip();
  }
  // Convert screen-delta → viewBox-delta (accounts for current zoom + svg aspect)
  const svgDX = dx * (mapViewBox.w / panState.rect.width);
  const svgDY = dy * (mapViewBox.h / panState.rect.height);
  setMapViewBox({
    x: panState.vbStartX - svgDX,
    y: panState.vbStartY - svgDY,
    w: mapViewBox.w,
    h: mapViewBox.h
  });
});

window.addEventListener('mouseup', () => {
  if (!panState) return;
  const wasPan = panState.moved;
  panState = null;
  mapSvg.classList.remove('panning');
  // If it wasn't a real pan, mouse click on dot will fire naturally.
  // If it was a pan, suppress any follow-up click by eating the next click once.
  if (wasPan) {
    const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
    mapSvg.addEventListener('click', eat, { capture: true, once: true });
  }
});

// Zoom buttons (zoom around the center of the SVG viewport)
function zoomAtCenter(factor) {
  const rect = mapSvg.getBoundingClientRect();
  zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
}
if (mapZoomInBtn)  mapZoomInBtn .addEventListener('click', () => zoomAtCenter(1.25));
if (mapZoomOutBtn) mapZoomOutBtn.addEventListener('click', () => zoomAtCenter(1 / 1.25));
if (mapResetBtn)   mapResetBtn  .addEventListener('click', resetMapView);

// Fullscreen toggle — enlarges the knowledge modal card
if (mapFullscreenBtn) {
  mapFullscreenBtn.addEventListener('click', () => {
    const card = mapFullscreenBtn.closest('.modal-card');
    if (!card) return;
    const isFs = card.classList.toggle('fullscreen');
    mapFullscreenBtn.classList.toggle('active', isFs);
    mapFullscreenBtn.title = isFs ? 'Exit enlarged view' : 'Enlarge map';
    // After the CSS transition settles, re-apply viewBox so scale math uses new svg size
    setTimeout(() => setMapViewBox(mapViewBox), 260);
  });
}

// Keyboard shortcuts when knowledge modal is open + Map tab active
document.addEventListener('keydown', (e) => {
  const km = document.getElementById('knowledgeModal');
  if (!km || km.hidden) return;
  const mapPanel = km.querySelector('.tab-panel[data-panel="map"].active');
  if (!mapPanel) return;
  // ignore when typing into inputs
  const tag = (document.activeElement && document.activeElement.tagName) || '';
  if (tag === 'INPUT' || tag === 'TEXTAREA') return;
  if (e.key === '+' || e.key === '=') { e.preventDefault(); zoomAtCenter(1.25); }
  else if (e.key === '-' || e.key === '_') { e.preventDefault(); zoomAtCenter(1 / 1.25); }
  else if (e.key === '0') { e.preventDefault(); resetMapView(); }
  else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); if (mapFullscreenBtn) mapFullscreenBtn.click(); }
});

// Knowledge modal tab switcher + auto-load map
document.querySelectorAll('#kbTabs .tab').forEach(tab => {
  tab.addEventListener('click', async () => {
    document.querySelectorAll('#kbTabs .tab').forEach(t => t.classList.toggle('active', t === tab));
    document.querySelectorAll('#knowledgeModal .tab-panel').forEach(p => {
      p.classList.toggle('active', p.dataset.panel === tab.dataset.tab);
    });
    if (tab.dataset.tab === 'map') {
      // Try to load cached map
      const cached = await window.api.kbMapGet();
      if (cached) renderMap(cached);
      else {
        mapEmpty.hidden = false;
        mapSvg.setAttribute('hidden', '');
        mapLegend.hidden = true;
        if (mapControls) mapControls.hidden = true;
        if (mapZoomIndicator) mapZoomIndicator.hidden = true;
      }
    }
  });
});
