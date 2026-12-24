(() => {
  const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const ICE_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
    iceCandidatePoolSize: 4,
  };
  const MAX_LOG_LINES = 3000;

  const elements = {
    status: document.getElementById('status'),
    logs: document.getElementById('logs'),
    hostButton: document.getElementById('btn-host'),
    hostId: document.getElementById('host-id'),
    copyIdButton: document.getElementById('btn-copy-id'),
    joinForm: document.getElementById('join-form'),
    joinId: document.getElementById('join-id'),
    joinButton: document.getElementById('btn-join'),
    copyLogsButton: document.getElementById('btn-copy-logs'),
    clearLogsButton: document.getElementById('btn-clear-logs'),
    disconnectButton: document.getElementById('btn-disconnect'),
  };

  let peer = null;
  let connection = null;
  let role = null;
  let statsTimer = null;
  let pingTimer = null;
  let statsPending = false;
  let lastStatsSummary = '';
  let logLines = [];
  let pingSequence = 0;
  let lastPingSentAt = new Map();

  function log(message) {
    const time = new Date().toLocaleTimeString('fr-FR', { hour12: false });
    logLines.push(`[${time}] ${message}`);
    if (logLines.length > MAX_LOG_LINES) logLines.shift();
    elements.logs.textContent = logLines.join('\n');
    elements.logs.scrollTop = elements.logs.scrollHeight;
  }

  function setStatus(message) {
    elements.status.textContent = message;
  }

  function randomRoomId(length = 6) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => ROOM_ALPHABET[byte % ROOM_ALPHABET.length]).join('');
  }

  function describeError(error) {
    return [error?.type, error?.name].filter(Boolean).join(' / ') || 'Error';
  }

  function peerJsLog(level, ...args) {
    const message = args.find((value) => typeof value === 'string');
    if (!message) return;
    if (!/candidate|offer|answer|remote description|localdescription|data channel|iceconnectionstate/i.test(message)) {
      return;
    }

    const error = args.find((value) => value && typeof value === 'object' && value.name);
    log(`PeerJS debug=${level}: ${message.trim()}${error ? ` (${error.name})` : ''}`);
  }

  function updateButtons() {
    const active = Boolean(peer);
    elements.hostButton.disabled = active;
    elements.joinButton.disabled = active;
    elements.disconnectButton.disabled = !active;
  }

  function stopMonitors() {
    if (statsTimer) {
      clearInterval(statsTimer);
      statsTimer = null;
    }
    if (pingTimer) {
      clearInterval(pingTimer);
      pingTimer = null;
    }
  }

  function formatCandidateCounts(counts) {
    return Object.entries(counts).map(([type, count]) => `${type}=${count}`).join(',') || 'none';
  }

  function summarizeStats(report) {
    const candidates = { local: {}, remote: {} };
    const pairs = [];
    const selectedPairIds = new Set();

    report.forEach((stat) => {
      if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        selectedPairIds.add(stat.selectedCandidatePairId);
      }
      if (stat.type === 'local-candidate' || stat.type === 'remote-candidate') {
        const side = stat.type === 'local-candidate' ? candidates.local : candidates.remote;
        side[stat.candidateType] = (side[stat.candidateType] || 0) + 1;
      }
    });

    report.forEach((stat) => {
      if (stat.type !== 'candidate-pair') return;
      const local = report.get(stat.localCandidateId);
      const remote = report.get(stat.remoteCandidateId);
      const selected = stat.selected || stat.nominated || selectedPairIds.has(stat.id);
      const rtt = Number.isFinite(stat.currentRoundTripTime)
        ? ` rtt=${Math.round(stat.currentRoundTripTime * 1000)}ms`
        : '';
      const traffic = ` req=${stat.requestsSent ?? 0}/${stat.responsesReceived ?? 0}`
        + ` bytes=${stat.bytesSent ?? 0}/${stat.bytesReceived ?? 0}`;
      pairs.push(
        `${stat.state}${selected ? '*' : ''} `
        + `${local?.candidateType || '?'}-${remote?.candidateType || '?'} `
        + `${local?.protocol || '?'}-${remote?.protocol || '?'}${rtt}${traffic}`
      );
    });

    return `candidates local[${formatCandidateCounts(candidates.local)}] `
      + `remote[${formatCandidateCounts(candidates.remote)}]; `
      + `pairs[${pairs.join('; ') || 'none'}]`;
  }

  async function sampleStats(pc, side) {
    if (statsPending) return;
    statsPending = true;
    try {
      const report = await pc.getStats();
      const summary = summarizeStats(report);
      if (summary !== lastStatsSummary) {
        log(
          `stats (${side}) ice=${pc.iceConnectionState} gather=${pc.iceGatheringState} `
          + `pc=${pc.connectionState}; ${summary}`
        );
        lastStatsSummary = summary;
      }
    } catch (error) {
      log(`getStats error (${side}): ${describeError(error)}`);
    } finally {
      statsPending = false;
    }
  }

  function monitorPeerConnection(conn, side) {
    const pc = conn.peerConnection;
    if (!pc) {
      log(`peerConnection indisponible (${side})`);
      return;
    }

    log(
      `pc init (${side}) ice=${pc.iceConnectionState} gather=${pc.iceGatheringState} `
      + `conn=${pc.connectionState} sig=${pc.signalingState}`
    );

    pc.addEventListener('icecandidate', (event) => {
      if (event.candidate) {
        log(`candidate local (${side}): ${event.candidate.type} ${event.candidate.protocol}`);
      } else {
        log(`candidate local (${side}): end-of-candidates`);
      }
    });
    pc.addEventListener('icecandidateerror', (event) => {
      log(`icecandidateerror (${side}): url=${event.url || 'unknown'} code=${event.errorCode}`);
    });
    pc.addEventListener('icegatheringstatechange', () => {
      log(`iceGather (${side}): ${pc.iceGatheringState}`);
    });
    pc.addEventListener('iceconnectionstatechange', () => {
      log(`iceState (${side}): ${pc.iceConnectionState}`);
      void sampleStats(pc, side);
    });
    pc.addEventListener('connectionstatechange', () => {
      log(`pcState (${side}): ${pc.connectionState}`);
      void sampleStats(pc, side);
    });
    pc.addEventListener('signalingstatechange', () => {
      log(`sigState (${side}): ${pc.signalingState}`);
    });

    lastStatsSummary = '';
    void sampleStats(pc, side);
    if (statsTimer) clearInterval(statsTimer);
    statsTimer = setInterval(() => void sampleStats(pc, side), 1000);
  }

  function attachConnection(conn, side) {
    connection = conn;
    log(`conn attach (${side}) -> ${conn.peer}`);
    monitorPeerConnection(conn, side);

    conn.on('open', () => {
      log(`data channel open (${side}) -> ${conn.peer}; reliable=${conn.reliable}`);
      setStatus(`Canal de synchronisation ouvert (${side})`);
      if (side === 'guest') startPings(conn);
    });

    conn.on('data', (data) => {
      if (data?.type === 'ping' && side === 'host') {
        conn.send({ type: 'pong', sequence: data.sequence, sentAt: data.sentAt });
        if (data.sequence % 5 === 0) log(`ping reçu puis pong envoyé: #${data.sequence}`);
        return;
      }
      if (data?.type === 'pong' && side === 'guest') {
        const sentAt = lastPingSentAt.get(data.sequence);
        if (sentAt !== undefined) {
          log(`pong reçu: #${data.sequence}, RTT application=${Math.round(performance.now() - sentAt)}ms`);
          lastPingSentAt.delete(data.sequence);
        }
        return;
      }
      log(`message data reçu (${side}): type=${typeof data}`);
    });

    conn.on('error', (error) => {
      log(`conn error (${side}): ${describeError(error)}`);
      log(`last stats (${side}): ${lastStatsSummary || 'not collected'}`);
      setStatus(`Erreur connexion (${side})`);
    });

    conn.on('close', () => {
      log(`conn close (${side})`);
      stopMonitors();
      setStatus('Canal de synchronisation fermé');
    });
  }

  function startPings(conn) {
    if (pingTimer) clearInterval(pingTimer);
    pingTimer = setInterval(() => {
      if (!conn.open) return;
      const sequence = ++pingSequence;
      const sentAt = performance.now();
      lastPingSentAt.set(sequence, sentAt);
      conn.send({ type: 'ping', sequence, sentAt });
      if (sequence % 5 === 0) log(`ping envoyé: #${sequence}`);
    }, 2000);
  }

  function disconnect() {
    stopMonitors();
    lastPingSentAt.clear();

    const oldConnection = connection;
    const oldPeer = peer;
    connection = null;
    peer = null;
    role = null;
    elements.hostId.value = '';
    elements.copyIdButton.disabled = true;

    try {
      oldConnection?.close();
      oldPeer?.destroy();
    } catch (error) {
      log(`disconnect error: ${describeError(error)}`);
    }

    updateButtons();
    setStatus('Déconnecté');
    log('session locale fermée');
  }

  function createPeer({ peerId, peerRole, hostId }) {
    if (typeof window.Peer !== 'function') {
      log('ERREUR: PeerJS CDN non chargé');
      setStatus('PeerJS indisponible');
      return;
    }

    role = peerRole;
    setStatus(`Connexion à la signalisation (${role})…`);
    log(`peer create role=${role} requestedId=${peerId || 'auto'}`);
    log(
      `origin=${location.origin} secureContext=${window.isSecureContext} `
      + `online=${navigator.onLine} visibility=${document.visibilityState}`
    );

    const options = {
      debug: 3,
      config: ICE_CONFIG,
      logFunction: peerJsLog,
    };

    try {
      peer = peerId
        ? new window.Peer(peerId, options)
        : new window.Peer(options);
      updateButtons();
    } catch (error) {
      log(`Peer constructor error: ${describeError(error)}`);
      setStatus('Erreur création PeerJS');
      peer = null;
      updateButtons();
      return;
    }

    peer.on('open', (id) => {
      log(`peer open: ${id}`);
      setStatus(`Signalisation ouverte (${role})`);
      if (role === 'host') {
        elements.hostId.value = id;
        elements.copyIdButton.disabled = false;
      } else {
        log(`connect requested -> ${hostId}`);
        attachConnection(peer.connect(hostId, { reliable: true }), 'guest');
      }
    });

    peer.on('connection', (conn) => {
      if (role !== 'host') {
        log(`connection entrante inattendue: ${conn.peer}`);
        conn.close();
        return;
      }
      attachConnection(conn, 'host');
    });

    peer.on('disconnected', (id) => {
      log(`peer signaling disconnected: ${id || ''}`);
      setStatus('Signalisation déconnectée');
    });

    peer.on('error', (error) => {
      log(`peer error: ${describeError(error)}`);
      setStatus('Erreur PeerJS');
    });

    peer.on('close', () => {
      log('peer close');
    });

    if (peerRole === 'guest') {
      peer.on('open', () => {
        elements.joinButton.disabled = true;
      });
    }
  }

  async function logEnvironment() {
    log(`browser=${navigator.userAgent}`);
    log(`platform=${navigator.platform || 'unknown'} language=${navigator.language}`);
    log(`origin=${location.origin} secureContext=${window.isSecureContext} online=${navigator.onLine}`);
    log(`PeerJS=${typeof window.Peer === 'function' ? 'loaded' : 'missing'} RTCPeerConnection=${typeof window.RTCPeerConnection}`);
    log(`ICE config: ${ICE_CONFIG.iceServers.length} STUN servers, pool=${ICE_CONFIG.iceCandidatePoolSize}, TURN=none`);

    if (navigator.permissions?.query) {
      try {
        const permission = await navigator.permissions.query({ name: 'local-network-access' });
        log(`permission local-network-access=${permission.state}`);
      } catch (error) {
        log(`permission local-network-access=not exposed (${error.name || 'unsupported'})`);
      }
    } else {
      log('permission API unavailable; check OS/browser settings manually');
    }
  }

  elements.hostButton.addEventListener('click', () => {
    createPeer({ peerId: randomRoomId(), peerRole: 'host' });
  });

  elements.joinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const hostId = elements.joinId.value.trim();
    if (!hostId) return;
    createPeer({ peerRole: 'guest', hostId });
  });

  elements.copyIdButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(elements.hostId.value);
      log('identifiant du salon copié');
    } catch (error) {
      log(`copie identifiant impossible: ${describeError(error)}`);
    }
  });

  elements.copyLogsButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(logLines.join('\n'));
      log('journal copié');
    } catch (error) {
      log(`copie du journal impossible: ${describeError(error)}`);
    }
  });

  elements.clearLogsButton.addEventListener('click', () => {
    logLines = [];
    elements.logs.textContent = '';
    log('journal réinitialisé');
  });

  elements.disconnectButton.addEventListener('click', disconnect);

  void logEnvironment();
})();
