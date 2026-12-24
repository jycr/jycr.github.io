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

export function createSyncUiController(els, { buildSvgQrCode, onInviteScanned }) {
  let currentInviteCode = '';
  let currentJoinUrl = '';
  let connectedPeerCount = 0;
  let cameraStream = null;
  let scanTimer = null;
  let scanGeneration = 0;
  const logLines = [];
  const scanCanvas = document.createElement('canvas');
  const scanContext = scanCanvas.getContext('2d', { willReadFrequently: true });

  function stopScanner({ hidePanel = true } = {}) {
    scanGeneration += 1;
    if (scanTimer !== null) window.clearTimeout(scanTimer);
    scanTimer = null;
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    els.qrScanVideo.srcObject = null;
    if (hidePanel) els.qrScanner.classList.add('hidden');
  }

  function setScanStatus(message) {
    els.qrScanStatus.textContent = message;
  }

  function extractInviteCode(rawValue) {
    const value = rawValue.trim();
    try {
      const url = new URL(value);
      const invite = url.searchParams.get('join')
        || new URLSearchParams(url.hash.slice(1)).get('join');
      if (invite) return invite;
    } catch {
      // The QR may contain a plain SALON:JETON code instead of a URL.
    }
    return /^[^:\s]+:[^:\s]+$/.test(value) ? value : '';
  }

  function scanFrame() {
    if (!cameraStream) return;
    const video = els.qrScanVideo;
    if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && video.videoWidth && video.videoHeight) {
      scanCanvas.width = video.videoWidth;
      scanCanvas.height = video.videoHeight;
      scanContext.drawImage(video, 0, 0, scanCanvas.width, scanCanvas.height);
      const image = scanContext.getImageData(0, 0, scanCanvas.width, scanCanvas.height);
      const result = window.jsQR?.(image.data, image.width, image.height, {
        inversionAttempts: 'dontInvert',
      });
      if (result) {
        const inviteCode = extractInviteCode(result.data);
        if (inviteCode) {
          setScanStatus('Invitation détectée; connexion en cours…');
          stopScanner();
          els.syncMessage.textContent = 'Invitation QR détectée; connexion en cours…';
          onInviteScanned(inviteCode);
          return;
        }
        setScanStatus('QR code non reconnu. Présentez le QR d’invitation.');
      }
    }
    scanTimer = window.setTimeout(scanFrame, 250);
  }

  async function populateCameraOptions(activeDeviceId) {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const previousSelection = els.qrCameraSelect.value;
      const options = [new Option('Caméra arrière (automatique)', 'environment')];
      const cameras = devices.filter((device) => device.kind === 'videoinput');
      cameras.forEach((camera, index) => {
        options.push(new Option(camera.label || `Caméra ${index + 1}`, camera.deviceId));
      });
      els.qrCameraSelect.replaceChildren(...options);
      els.qrCameraSelect.value = previousSelection !== 'environment'
        && cameras.some((camera) => camera.deviceId === previousSelection)
        ? previousSelection
        : cameras.some((camera) => camera.deviceId === activeDeviceId)
          ? activeDeviceId
          : 'environment';
    } catch (error) {
      appendLog(`Liste des caméras indisponible : ${error?.message || 'erreur inconnue'}`);
    }
  }

  function configureZoom(track) {
    const zoomControl = els.qrCameraZoom;
    const zoomStatus = els.qrCameraZoomStatus;
    try {
      const capabilities = track.getCapabilities?.();
      const zoom = capabilities?.zoom;
      if (!zoom) {
        zoomControl.disabled = true;
        zoomStatus.textContent = 'Zoom non disponible sur cette caméra.';
        return;
      }
      zoomControl.min = String(zoom.min);
      zoomControl.max = String(zoom.max);
      zoomControl.step = String(zoom.step || 0.1);
      zoomControl.value = String(track.getSettings().zoom ?? zoom.min);
      zoomControl.disabled = false;
      zoomStatus.textContent = `De ${zoom.min}× à ${zoom.max}×`;
    } catch (error) {
      zoomControl.disabled = true;
      zoomStatus.textContent = 'Impossible de lire les capacités de zoom de cette caméra.';
      appendLog(`Capacités de zoom indisponibles : ${error?.message || 'erreur inconnue'}`);
    }
  }

  async function applyZoom() {
    const track = cameraStream?.getVideoTracks()[0];
    if (!track || els.qrCameraZoom.disabled) return;
    try {
      await track.applyConstraints({ advanced: [{ zoom: Number(els.qrCameraZoom.value) }] });
      els.qrCameraZoomStatus.textContent = `Zoom : ${els.qrCameraZoom.value}×`;
    } catch (error) {
      els.qrCameraZoomStatus.textContent = `Zoom impossible : ${error?.message || 'erreur inconnue'}`;
      appendLog(`Réglage du zoom impossible : ${error?.message || 'erreur inconnue'}`);
    }
  }

  async function startScanner() {
    els.qrScanner.classList.remove('hidden');
    if (typeof window.jsQR !== 'function') {
      setScanStatus('Le lecteur QR est indisponible. Rechargez la page puis réessayez.');
      appendLog('Lecteur QR indisponible (jsQR non chargé).');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setScanStatus('La caméra nécessite un navigateur compatible et une connexion HTTPS.');
      return;
    }
    if (!scanContext) {
      setScanStatus('Le lecteur QR ne peut pas démarrer sur cet appareil.');
      return;
    }

    stopScanner({ hidePanel: false });
    const requestGeneration = scanGeneration;
    setScanStatus('Demande d’accès à la caméra…');
    try {
      const selectedCamera = els.qrCameraSelect.value;
      const selectedQuality = els.qrCameraQuality.value;
      const [width, height] = selectedQuality === 'auto'
        ? []
        : selectedQuality.split('x').map(Number);
      const videoConstraints = {
        ...(selectedCamera === 'environment'
          ? { facingMode: { ideal: 'environment' } }
          : { deviceId: { exact: selectedCamera } }),
        ...(width && height ? { width: { ideal: width }, height: { ideal: height } } : {}),
      };
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: videoConstraints,
      });
      if (requestGeneration !== scanGeneration) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      cameraStream = stream;
      els.qrScanVideo.srcObject = cameraStream;
      await els.qrScanVideo.play();
      if (requestGeneration !== scanGeneration) return;
      const activeTrack = stream.getVideoTracks()[0];
      await populateCameraOptions(activeTrack?.getSettings().deviceId);
      if (requestGeneration !== scanGeneration) return;
      if (activeTrack) configureZoom(activeTrack);
      setScanStatus('Recherche d’un QR code…');
      scanFrame();
    } catch (error) {
      if (requestGeneration !== scanGeneration) return;
      stopScanner({ hidePanel: false });
      const message = error?.name === 'NotAllowedError'
        ? 'Accès à la caméra refusé. Autorisez la caméra puis réessayez.'
        : error?.name === 'NotFoundError'
          ? 'Aucune caméra disponible sur cet appareil.'
          : `Impossible d’ouvrir la caméra : ${error?.message || 'erreur inconnue'}`;
      setScanStatus(message);
      appendLog(message);
    }
  }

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

  function setConnectedPeerCount(count) {
    connectedPeerCount = count;
    els.hostConnectionCount.textContent = `${count} ${count === 1 ? 'personne connectée' : 'personnes connectées'}`;
  }

  function setHostInvite({ roomId, token, joinUrl }) {
    currentInviteCode = `${roomId}:${token}`;
    currentJoinUrl = joinUrl;
    els.roomIdDisplay.textContent = roomId;
    els.roomTokenDisplay.textContent = `Jeton : ${token}`;
    els.hostInfo.classList.remove('hidden');
    setConnectedPeerCount(connectedPeerCount);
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
    setConnectedPeerCount(0);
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
    els.btnScanQr.addEventListener('click', () => { void startScanner(); });
    els.btnStopQrScan.addEventListener('click', () => stopScanner());
    els.qrCameraSelect.addEventListener('change', () => { if (cameraStream) void startScanner(); });
    els.qrCameraQuality.addEventListener('change', () => { if (cameraStream) void startScanner(); });
    els.qrCameraZoom.addEventListener('input', () => { void applyZoom(); });
    els.modalSync.addEventListener('close', () => stopScanner());
  }

  return {
    appendLog,
    clearLog,
    setConnectedPeerCount,
    setHostInvite,
    resetHostInvite,
    stopScanner,
    bindEvents,
  };
}
