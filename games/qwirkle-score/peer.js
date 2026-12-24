const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 1200;

// Obligatoire pour traverser les NAT/pare-feu refusant le P2P direct
const TURN_SERVERS = [
  // {
  //   urls: ['turn:turn.exemple.com:3478', 'turns:turn.exemple.com:5349'],
  //   username: '...',
  //   credential: '...',
  // },
];

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:global.stun.twilio.com:3478' },
    ...TURN_SERVERS,
  ],
  iceCandidatePoolSize: 4,
};

const SIGNAL_PROFILES = [
  {
    label: 'Service principal',
    options: {
      debug: 1,
      config: ICE_CONFIG,
    },
  },
  {
    label: 'Service de secours (TLS 443)',
    options: {
      host: '0.peerjs.com',
      port: 443,
      path: '/',
      secure: true,
      debug: 1,
      config: ICE_CONFIG,
    },
  },
];

function randomCode(length = 6) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => ROOM_ALPHABET[b % ROOM_ALPHABET.length]).join('');
}

function parseInviteCode(raw) {
  const cleaned = String(raw || '').trim().toUpperCase();
  const [roomId, token] = cleaned.split(':');
  if (!roomId || !token) return null;
  return { roomId: roomId.trim(), token: token.trim() };
}

function formatPeerError(err) {
  const type = err?.type || 'unknown-error';
  const detail = err?.message ? ` - ${err.message}` : '';
  return `[${type}]${detail}`;
}

export function createPeerSync({ onStatus, onRemoteState, onLog, onIceFailed, onPeerCount }) {
  let peer = null;
  let connections = [];
  let role = null;
  let roomToken = null;
  let currentRoomId = null;
  let getLatestState = null;
  let manualDisconnect = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let sessionEstablished = false;
  let iceFailedEmitted = false;

  const log = (msg) => onLog?.(msg);

  function reportPeerCount() {
    if (role === 'host') {
      onPeerCount?.(connections.filter((conn) => conn.open).length);
    }
  }

  function summarizeIceStats(report) {
    const candidates = { local: {}, remote: {} };
    const pairs = [];

    report.forEach((stat) => {
      if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
        const sideCandidates = stat.type === 'local-candidate' ? candidates.local : candidates.remote;
        sideCandidates[stat.candidateType] = (sideCandidates[stat.candidateType] || 0) + 1;
      }
      if (stat.type === 'candidate-pair') {
        const local = report.get(stat.localCandidateId);
        const remote = report.get(stat.remoteCandidateId);
        const selected = stat.selected || stat.nominated ? ' selected' : '';
        pairs.push(
          `${stat.state} ${local?.candidateType || '?'}-${remote?.candidateType || '?'} ${local?.protocol || '?'}-${remote?.protocol || '?'}${selected}`
        );
      }
    });

    const candidateCounts = (counts) =>
      Object.entries(counts).map(([type, count]) => `${type}=${count}`).join(',');
    return {
      candidates: `local[${candidateCounts(candidates.local) || 'none'}] remote[${candidateCounts(candidates.remote) || 'none'}]`,
      pairs: pairs.length ? pairs.join('; ') : 'none',
    };
  }

  function notifyIceFailed(side) {
    if (iceFailedEmitted) return;
    iceFailedEmitted = true;
    onIceFailed?.({ side, roomId: currentRoomId, role });
  }

  function clearTimers() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function cleanupPeerOnly() {
    clearTimers();
    connections.forEach((conn) => {
      try {
        conn.close();
      } catch { }
    });
    connections = [];

    if (peer) {
      peer.removeAllListeners?.();
      try {
        peer.destroy();
      } catch { }
      peer = null;
    }
  }

  function disconnect(message = 'Déconnecté.') {
    manualDisconnect = true;
    onPeerCount?.(0);
    role = null;
    roomToken = null;
    currentRoomId = null;
    sessionEstablished = false;
    iceFailedEmitted = false;
    reconnectAttempts = 0;
    cleanupPeerOnly();
    log(`disconnect: ${message}`);
    onStatus(false, 'Hors ligne', message, { activeSession: false });
  }

  function sendStateToConn(conn, state) {
    if (!conn || !conn.open) return;
    try {
      conn.send({ type: 'state', token: roomToken, payload: state });
    } catch { }
  }

  function broadcastState(state) {
    if (!roomToken) return;
    connections.forEach((conn) => sendStateToConn(conn, state));
  }

  function inspectPeerConnection(conn, side) {
    const pc = conn?.peerConnection;
    if (!pc) {
      log(`pc indisponible (${side}) -> ${conn?.peer}`);
      return { stop() { }, log() { } };
    }

    log(
      `pc init (${side}) ice=${pc.iceConnectionState} gather=${pc.iceGatheringState} conn=${pc.connectionState} sig=${pc.signalingState}`
    );

    let statsTimer = null;
    let latestStats = null;
    let statsPending = false;
    let statsLogged = false;
    let statsErrorLogged = false;

    function stopStatsSampling() {
      if (statsTimer) {
        clearInterval(statsTimer);
        statsTimer = null;
      }
    }

    function reportStatsError(err) {
      if (statsErrorLogged) return;
      statsErrorLogged = true;
      log(`iceStats error (${side}): ${formatPeerError(err)}`);
    }

    function sampleIceStats() {
      if (typeof pc.getStats !== 'function') {
        reportStatsError(new Error('RTCPeerConnection.getStats is unavailable.'));
        return;
      }
      if (statsPending) return;

      statsPending = true;
      Promise.resolve()
        .then(() => pc.getStats())
        .then((report) => {
          latestStats = summarizeIceStats(report);
        })
        .catch(reportStatsError)
        .finally(() => {
          statsPending = false;
        });
    }

    function logIceStats() {
      if (statsLogged) return;
      statsLogged = true;
      stopStatsSampling();

      function writeStats(stats) {
        log(`iceStats (${side}): ${stats.candidates}`);
        log(`icePairs (${side}): ${stats.pairs}`);
      }

      if (latestStats) {
        writeStats(latestStats);
        return;
      }

      Promise.resolve()
        .then(() => pc.getStats())
        .then(summarizeIceStats)
        .then(writeStats)
        .catch(reportStatsError);
    }

    sampleIceStats();
    statsTimer = setInterval(sampleIceStats, 1000);

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        log(`cand (${side}): ${event.candidate.type} ${event.candidate.protocol}`);
      } else {
        log(`cand (${side}): end`);
      }
    });
    pc.addEventListener('icegatheringstatechange', () => {
      log(`iceGather (${side}): ${pc.iceGatheringState}`);
    });
    pc.addEventListener('iceconnectionstatechange', () => {
      log(`iceState (${side}): ${pc.iceConnectionState}`);
      if (pc.iceConnectionState === 'failed') {
        notifyIceFailed(side);
        logIceStats();
      }
    });
    pc.addEventListener('connectionstatechange', () => {
      log(`pcState (${side}): ${pc.connectionState}`);
      if (pc.connectionState === 'failed') {
        notifyIceFailed(side);
        logIceStats();
      }
    });
    pc.addEventListener('signalingstatechange', () => {
      log(`sigState (${side}): ${pc.signalingState}`);
    });

    return { stop: stopStatsSampling, log: logIceStats };
  }

  function attachConnectionHandlers(conn, { isHost }) {
    const side = isHost ? 'host' : 'guest';
    log(`conn attach (${side}) -> ${conn.peer}`);
    const iceDiagnostics = inspectPeerConnection(conn, side);

    conn.on('open', () => {
      iceDiagnostics.stop();
      if (!connections.includes(conn)) {
        connections.push(conn);
      }
      reportPeerCount();
      iceFailedEmitted = false;
      log(`conn open (${side}) -> ${conn.peer}`);
      if (isHost && getLatestState) {
        sendStateToConn(conn, getLatestState());
      }
      onStatus(true, 'Synchronisé', 'Connexion active', {
        activeSession: true,
        connectionConfirmed: true,
        isHost,
      });
    });

    conn.on('data', (msg) => {
      if (!msg || msg.type !== 'state' || msg.token !== roomToken) return;
      if (isHost) {
        connections.forEach((other) => {
          if (other !== conn && other.open) {
            sendStateToConn(other, msg.payload);
          }
        });
      }
      onRemoteState(msg.payload);
    });

    conn.on('close', () => {
      iceDiagnostics.stop();
      connections = connections.filter((c) => c !== conn);
      reportPeerCount();
      log(`conn close (${side}) -> ${conn.peer}`);
      if (!isHost && !manualDisconnect) {
        onStatus(false, 'Reconnexion...', 'Connexion fermée par l’hôte', {
          activeSession: true,
        });
      }
    });

    conn.on('error', (err) => {
      const formatted = formatPeerError(err);
      log(`conn error (${side}): ${formatted}`);
      const hint =
        err?.type === 'negotiation-failed'
          ? ' (Connexion directe impossible sur ce réseau ; essayez un autre réseau. Certains NAT/pare-feu exigent TURN.)'
          : '';
      onStatus(
        sessionEstablished,
        sessionEstablished ? 'Synchronisé' : 'Erreur de synchronisation',
        `Canal de synchronisation : ${formatted}${hint}`,
        { activeSession: true }
      );
      if (err?.type === 'negotiation-failed') {
        notifyIceFailed(side);
        iceDiagnostics.log();
      }
    });
  }

  function scheduleReconnect(reasonLabel) {
    if (manualDisconnect || !peer || peer.destroyed) return;

    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      log(`reconnect exhausted: ${reasonLabel}`);
      onStatus(
        false,
        'Signalisation perdue',
        `${reasonLabel} (${MAX_RECONNECT_ATTEMPTS} tentatives épuisées).`,
        { activeSession: true }
      );
      return;
    }

    reconnectAttempts += 1;
    const delay = RECONNECT_BASE_DELAY_MS * reconnectAttempts;
    log(`reconnect ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} in ${delay}ms`);
    onStatus(
      false,
      'Reconnexion...',
      `${reasonLabel} — tentative ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}.`,
      { activeSession: true }
    );

    clearTimers();
    reconnectTimer = setTimeout(() => {
      if (manualDisconnect || !peer || peer.destroyed) return;
      try {
        peer.reconnect();
      } catch (err) {
        log(`reconnect throw: ${formatPeerError(err)}`);
      }
    }, delay);
  }

  function openPeerSession({ desiredId, onOpen, onJoinTarget }) {
    if (typeof window.Peer !== 'function') {
      log('Bibliothèque de synchronisation absente');
      onStatus(false, 'Indisponible', 'Le service de synchronisation n’est pas chargé.', { activeSession: false });
      return;
    }

    manualDisconnect = false;
    iceFailedEmitted = false;
    cleanupPeerOnly();

    const tryProfile = (idx) => {
      if (manualDisconnect) return;
      const profile = SIGNAL_PROFILES[idx];
      log(`try profile[${idx}]: ${profile.label} (role=${role}, id=${desiredId || 'auto'})`);
      onStatus(false, 'Connexion...', `Signalisation via ${profile.label}…`, {
        activeSession: true,
      });

      let opened = false;
      const instance = desiredId
        ? new window.Peer(desiredId, profile.options)
        : new window.Peer(profile.options);
      peer = instance;

      instance.on('open', (id) => {
        if (manualDisconnect || peer !== instance) return;
        opened = true;
        reconnectAttempts = 0;
        sessionEstablished = true;
        log(`peer open: ${id}`);
        onOpen?.(id);
        if (role === 'host') {
          onStatus(true, 'Hébergeur', `Salon ${id} prêt (${profile.label}).`, {
            activeSession: true,
          });
        } else if (role === 'guest' && onJoinTarget) {
          log(`connecting to host ${onJoinTarget}`);
          const conn = instance.connect(onJoinTarget, { reliable: true });
          attachConnectionHandlers(conn, { isHost: false });
        }
      });

      instance.on('connection', (conn) => {
        if (manualDisconnect || peer !== instance) return;
        attachConnectionHandlers(conn, { isHost: true });
      });

      instance.on('disconnected', () => {
        if (manualDisconnect || peer !== instance) return;
        log(`peer disconnected (${profile.label})`);
        scheduleReconnect(`Signalisation perdue (${profile.label})`);
      });

      instance.on('error', (err) => {
        if (manualDisconnect || peer !== instance) return;
        const formatted = formatPeerError(err);
        log(`peer error: ${formatted}`);

        const canFallback =
          !opened &&
          idx + 1 < SIGNAL_PROFILES.length &&
          err?.type !== 'unavailable-id' &&
          err?.type !== 'browser-incompatible';

        if (canFallback) {
          cleanupPeerOnly();
          tryProfile(idx + 1);
          return;
        }

        if (err?.type === 'unavailable-id' && role === 'host') {
          const nextId = randomCode(6);
          currentRoomId = nextId;
          openPeerSession({ desiredId: nextId, onOpen });
          return;
        }

        const label =
          err?.type === 'peer-unavailable'
            ? 'Salon introuvable'
            : opened
              ? 'Signalisation perdue'
              : 'Erreur signalisation';

        onStatus(false, label, `${formatted} [${profile.label}]`, { activeSession: true });
      });
    };

    tryProfile(0);
  }

  function startHost({ getState, onRoomReady }) {
    role = 'host';
    onPeerCount?.(0);
    getLatestState = getState;
    roomToken = randomCode(8);
    currentRoomId = randomCode(6);
    sessionEstablished = false;
    iceFailedEmitted = false;

    openPeerSession({
      desiredId: currentRoomId,
      onOpen(roomId) {
        onRoomReady?.({ roomId, token: roomToken });
      },
    });
  }

  function joinGame(rawCode, getState) {
    const parsed = parseInviteCode(rawCode);
    if (!parsed) {
      onStatus(false, 'Code invalide', 'Format attendu : SALON:JETON', { activeSession: false });
      return;
    }

    role = 'guest';
    onPeerCount?.(0);
    getLatestState = getState;
    currentRoomId = parsed.roomId;
    roomToken = parsed.token;
    sessionEstablished = false;
    iceFailedEmitted = false;

    openPeerSession({
      desiredId: null,
      onJoinTarget: parsed.roomId,
    });
  }

  onStatus(false, 'Hors ligne', 'Prêt pour la synchronisation', { activeSession: false });

  return {
    startHost,
    joinGame,
    broadcastState,
    disconnect,
  };
}