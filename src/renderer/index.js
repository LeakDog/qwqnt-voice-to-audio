import { findVoiceMessage } from './message.mjs';
import { openManagement, registerSettingsPage } from './settings.js';

registerSettingsPage();

const menuSelector = '.q-context-menu';
const itemSelector = '[data-qwqnt-voice-to-audio]';
const icon = '<svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12h2l3-6 4 12 3-8 2 2h2"/></svg>';
let pending;
let selected;
let notice;

function clearTarget() {
  pending = selected = undefined;
  document.querySelectorAll(itemSelector).forEach(item => item.remove());
}

function showNotice(text, isError = false) {
  notice?.remove();
  const element = document.createElement('div');
  element.setAttribute('role', 'status');
  element.style.cssText = 'position:fixed;top:24px;left:50%;transform:translateX(-50%);z-index:2147483647;max-width:min(420px,90vw);padding:10px 16px;border-radius:8px;background:#242424;color:#fff;box-shadow:0 4px 16px #0005;font:14px/1.5 system-ui;pointer-events:none';
  element.style.borderLeft = `4px solid ${isError ? '#e34d59' : '#35a853'}`;
  element.textContent = text;
  notice = element;
  document.body.append(element);
  setTimeout(() => element.remove(), 3200);
}

async function exportVoice(target) {
  const current = target.origin.isConnected && findVoiceMessage(target.origin);
  if (selected !== target || !current || current.row !== target.row || current.message !== target.message ||
      current.element !== target.element || current.message.msgId !== target.id ||
      (current.message.peerUid || current.message.peerUin) !== target.peer) {
    showNotice('无法确认原语音，请重新右键选择。', true);
    return;
  }
  selected = undefined;
  try {
    const result = await window.qwqntVoiceToAudio.save(current.cachePath, current.expectedBytes);
    if (result.error) showNotice(result.error, true);
    else if (result.saved) showNotice(result.warning || '语音已保存为 WAV。', Boolean(result.warning));
  } catch {
    showNotice('无法启动语音导出，请重启 QQ 后重试。', true);
  }
}

function appendItem(menu, template, title, activate) {
  const item = template.cloneNode(true);
  item.removeAttribute('id');
  item.style.removeProperty('color');
  item.setAttribute('data-qwqnt-voice-to-audio', '');
  const iconElement = item.querySelector('.q-icon');
  if (iconElement) iconElement.innerHTML = icon;
  const label = item.querySelector('.q-context-menu-item__text') || item;
  label.textContent = title;
  item.addEventListener('click', (event) => {
    event.preventDefault();
    menu.remove();
    activate();
  });
  menu.append(item);
}

function addExportItem(menu, voice) {
  const template = menu.querySelector('.q-context-menu-item:not([disabled]):not([aria-disabled="true"]):not([data-qwqnt-voice-to-audio])');
  if (!template || menu.querySelector(itemSelector)) return false;
  appendItem(menu, template, '另存为音频', () => void exportVoice(voice));
  appendItem(menu, template, '语音导出管理', openManagement);
  return true;
}

document.addEventListener('mouseup', (event) => {
  if (event.button !== 2) {
    if (!event.target?.closest?.(menuSelector)) clearTarget();
    return;
  }
  const now = performance.now();
  const ambiguous = pending && pending.expires >= now;
  clearTarget();
  const voice = findVoiceMessage(event.target);
  pending = { expires: now + 1000 };
  if (!ambiguous && voice) pending.target = { ...voice, origin: event.target,
    id: voice.message.msgId, peer: voice.message.peerUid || voice.message.peerUin };
}, true);

document.addEventListener('keydown', event => {
  if (event.key === 'Escape') clearTarget();
}, true);

new MutationObserver((records) => {
  if (pending && performance.now() > pending.expires) pending = undefined;
  if (!pending?.target) return;
  const menus = new Set();
  for (const { addedNodes } of records) {
    for (const node of addedNodes) {
      if (node.nodeType !== Node.ELEMENT_NODE || !node.isConnected || node.matches(itemSelector)) continue;
      const menu = node.closest(menuSelector) || node.querySelector(menuSelector);
      if (menu) menus.add(menu);
    }
  }
  if (menus.size > 1) { clearTarget(); return; }
  const menu = menus.values().next().value;
  if (menu && addExportItem(menu, pending.target)) {
    selected = pending.target;
    pending = undefined;
  }
}).observe(document.documentElement, { childList: true, subtree: true });
