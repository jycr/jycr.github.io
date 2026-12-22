const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_RECONNECT_ATTEMPTS = 3;
const RECONNECT_BASE_DELAY_MS = 1200;

const ICE_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
  ],
};

// Profils de signalisation testés en séquence si l'ouverture échoue.
// Le premier profil utilise le cloud PeerJS par défaut ; les suivants permettent
// un repli explicite (ex. port 443/TLS ou serveur auto-hébergé si configuré).
const SIGNAL_PROFILES = [
  {
    label: 'PeerJS Cloud',
    options: {
      debug: 1,
      config: ICE_CONFIG,
    },
  },
  {
    label: 'PeerJS Cloud (TLS 443)',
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
  const detail = err?.message ? ` — ${err.message}` : '';
  return `[${type}]${detail}`;
}

export function createPeerSync({ onStatus, onRemoteState }) {
  let peer = null;
  let connections = [];
  let role = null; // 'host' | 'guest' | null
  let roomToken = null;
  let currentRoomId = null;
  let getLatestState = null;
  let manualDisconnect = false;
  let reconnectTimer = null;
  let reconnectAttempts = 0;
  let profileIndex = 0;
  let sessionEstablished = false;

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function cleanupPeerOnly() {
    clearReconnectTimer();
    connections.forEach((conn) => {
      try {
        conn.close();
      } catch {}
    });
    connections = [];

    if (peer) {
      peer.removeAllListeners?.();
      try {
        peer.destroy();
      } catch {}
      peer = null;
    }
  }

  function disconnect(message = 'Déconnecté.') {
    manualDisconnect = true;
    role = null;
    roomToken = null;
    currentRoomId = null;
    sessionEstablished = false;
    reconnectAttempts = 0;
    profileIndex = 0;
    cleanupPeerOnly();
    onStatus(false, 'Hors ligne', message, { activeSession: false });
  }

  function sendStateToConn(conn, state) {
    if (!conn || !conn.open) return;
    conn.send({ type: 'state', token: roomToken, payload: state });
  }

  function broadcastState(state) {
    if (!roomToken) return;
    connections.forEach((conn) => sendStateToConn(conn, state));
  }

  function attachConnectionHandlers(conn, { isHost }) {
    conn.on('open', () => {
      if (!connections.includes(conn)) {
        connections.push(conn);
      }
      if (isHost && getLatestState) {
        sendStateToConn(conn, getLatestState());
      }
      onStatus(true, 'Synchronisé', 'Connexion P2P active.', { activeSession: true });
    });

    conn.on('data', (msg) => {
      if (!msg || msg.type !== 'state' || msg.token !== roomToken) return;
      if (isHost) {
        connections.forEach((other) => {
          if (other !== conn && other.open) {
            other.send(msg);
          }
        });
      }
      onRemoteState(msg.payload);
    });

    conn.on('close', () => {
      connections = connections.filter((c) => c !== conn);
      if (!isHost && !manualDisconnect) {
        onStatus(false, 'Reconnexion...', 'Connexion P2P fermée par l’hôte.', { activeSession: true });
      }
    });

    conn.on('error', (err) => {
      onStatus(
        sessionEstablished,
        sessionEstablished ? 'Synchronisé' : 'Erreur P2P',
        `Canal P2P : ${formatPeerError(err)}`,
        { activeSession: true }
      );
    });
  }

  function scheduleReconnect(reasonLabel) {
    if (manualDisconnect || !peer || peer.destroyed) return;

    if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      onStatus(
        false,
        'Signalisation perdue',
        `${reasonLabel} (${MAX_RECONNECT_ATTEMPTS} tentatives épuisées). Réessayez ou changez de réseau.`,
        { activeSession: true }
      );
      return;
    }

    reconnectAttempts += 1;
    const delay = RECONNECT_BASE_DELAY_MS * reconnectAttempts;
    onStatus(
      false,
      'Reconnexion...',
      `${reasonLabel} — nouvelle tentative ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} dans ${(delay / 1000).toFixed(1)}s.`,
      { activeSession: true }
    );

    clearReconnectTimer();
    reconnectTimer = setTimeout(() => {
      if (manualDisconnect || !peer || peer.destroyed) return;
      try {
        peer.reconnect();
      } catch (err) {
        onStatus(false, 'Signalisation perdue', `Échec reconnexion ${formatPeerError(err)}`, {
          activeSession: true,
        });
      }
    }, delay);
  }

  function openPeerSession({ desiredId, onOpen, onJoinTarget }) {
    if (typeof window.Peer !== 'function') {
      onStatus(false, 'Indisponible', 'PeerJS n’est pas chargé.', { activeSession: false });
      return;
    }

    manualDisconnect = false;
    cleanupPeerOnly();

    const tryProfile = (idx) => {
      if (manualDisconnect) return;
      profileIndex = idx;
      const profile = SIGNAL_PROFILES[idx];

      onStatus(
        false,
        'Connexion...',
        `Signalisation via ${profile.label}${idx > 0 ? ' (repli)' : ''}…`,
        { activeSession: true }
      );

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
        onOpen?.(id);
        if (role === 'host') {
          onStatus(true, 'Hébergeur', `Salon ${id} prêt (${profile.label}).`, {
            activeSession: true,
          });
        } else if (role === 'guest' && onJoinTarget) {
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
        scheduleReconnect(`Signalisation perdue (${profile.label})`);
      });

      instance.on('error', (err) => {
        if (manualDisconnect || peer !== instance) return;
        const formatted = formatPeerError(err);

        // Si la session n'a jamais pu s'ouvrir et qu'un profil de repli existe, basculer dessus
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
    getLatestState = getState;
    roomToken = randomCode(8);
    currentRoomId = randomCode(6);
    sessionEstablished = false;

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
    getLatestState = getState;
    currentRoomId = parsed.roomId;
    roomToken = parsed.token;
    sessionEstablished = false;

    openPeerSession({
      desiredId: null,
      onJoinTarget: parsed.roomId,
    });
  }

  onStatus(false, 'Hors ligne', 'Prêt pour la synchronisation P2P.', { activeSession: false });

  return {
    startHost,
    joinGame,
    broadcastState,
    disconnect,
  };
}
