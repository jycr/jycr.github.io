const SHARE_LABEL = "Partager l'invitation";
const COPY_CODE_LABEL = 'Copier le code SALON:JETON';
const COPY_URL_LABEL = "Copier le lien d'invitation";
const COPY_LOG_LABEL = 'Copier le journal';
const CAN_SHARE = typeof navigator.share === 'function';

export async function copyTextToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand('copy');
  document.body.removeChild(textarea);
  if (!ok) throw new Error('copy-failed');
}

export function createSyncUiController(els, { buildSvgQrCode }) {
  let currentInviteCode = '';
  let currentJoinUrl = '';
  const logLines = [];

  function appendLog(message) {
    const time = new Date().toLocaleTimeString('fr-FR', { hour12: false });
    logLines.push(`[${time}] ${message}`);
    if (logLines.length > 20) logLines.shift();
    if (els.syncLog) {
      els.syncLog.textContent = logLines.join('\n');
      els.syncLog.scrollTop = els.syncLog.scrollHeight;
    }
  }

  function clearLog() {
    logLines.length = 0;
    if (els.syncLog) els.syncLog.textContent = '';
  }

  function setShareVisible(hasSession) {
    els.btnShareJoinUrl.classList.toggle('hidden', !(CAN_SHARE && hasSession));
  }

  function setHostInvite({ roomId, token, joinUrl }) {
    currentInviteCode = `${roomId}:${token}`;
    currentJoinUrl = joinUrl;
    els.roomIdDisplay.textContent = roomId;
    els.roomTokenDisplay.textContent = `Jeton : ${token}`;
    els.hostInfo.classList.remove('hidden');
    setShareVisible(true);
    els.btnShareJoinUrl.textContent = SHARE_LABEL;
    els.btnCopyInviteCode.textContent = COPY_CODE_LABEL;
    els.btnCopyJoinUrl.textContent = COPY_URL_LABEL;
    els.qrcodeContainer.replaceChildren(buildSvgQrCode(joinUrl));
  }

  function resetHostInvite() {
    currentInviteCode = '';
    currentJoinUrl = '';
    els.hostInfo.classList.add('hidden');
    els.roomIdDisplay.textContent = '';
    els.roomTokenDisplay.textContent = '';
    setShareVisible(false);
    els.qrcodeContainer.replaceChildren();
    els.qrcodeFullscreenContainer.replaceChildren();
  }

  function openFullscreenQr() {
    const svg = els.qrcodeContainer.firstElementChild;
    if (!svg) return;
    els.qrcodeFullscreenContainer.replaceChildren(svg.cloneNode(true));
    els.modalQrFullscreen.showModal();
  }

  function bindAction(btn, getValue, defaultLabel, copiedLabel) {
    let timer = null;
    btn.addEventListener('click', async () => {
      const value = getValue();
      if (!value) return;
      if (timer) window.clearTimeout(timer);
      try {
        await copyTextToClipboard(value);
        btn.textContent = copiedLabel;
      } catch {
        btn.textContent = 'Copie impossible';
      }
      timer = window.setTimeout(() => { btn.textContent = defaultLabel; }, 1800);
    });
  }

  function bindEvents() {
    els.btnClearSyncLog.addEventListener('click', clearLog);
    bindAction(els.btnCopySyncLog, () => logLines.join('\n'), COPY_LOG_LABEL, 'Journal copié ✓');
    bindAction(els.btnCopyInviteCode, () => currentInviteCode, COPY_CODE_LABEL, 'Code copié ✓');
    bindAction(els.btnCopyJoinUrl, () => currentJoinUrl, COPY_URL_LABEL, 'Lien copié ✓');

    if (!CAN_SHARE) {
      els.btnShareJoinUrl.classList.add('hidden');
    } else {
      let shareTimer = null;
      els.btnShareJoinUrl.addEventListener('click', async () => {
        if (!currentJoinUrl) return;
        if (shareTimer) window.clearTimeout(shareTimer);
        try {
          await navigator.share({
            title: 'Qwirkle Score',
            text: `Rejoins ma partie Qwirkle (code ${currentInviteCode}) :`,
            url: currentJoinUrl,
          });
          els.btnShareJoinUrl.textContent = 'Partagé ✓';
        } catch (err) {
          if (err?.name === 'AbortError') return;
          await copyTextToClipboard(currentJoinUrl);
          els.btnShareJoinUrl.textContent = 'Lien copié ✓';
        }
        shareTimer = window.setTimeout(() => { els.btnShareJoinUrl.textContent = SHARE_LABEL; }, 1800);
      });
    }

    els.btnQrFullscreen.addEventListener('click', openFullscreenQr);
    els.qrcodeContainer.addEventListener('click', openFullscreenQr);
    els.modalQrFullscreen.addEventListener('click', () => els.modalQrFullscreen.close());
  }

  return { appendLog, clearLog, setHostInvite, resetHostInvite, bindEvents };
}
