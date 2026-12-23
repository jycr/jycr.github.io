(() => {
  const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const MAX_MESSAGES = 200;
  const ICE_CONFIG = {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:global.stun.twilio.com:3478' },
    ],
  };
  const elements = {
    name: document.getElementById('name-input'),
    hostButton: document.getElementById('host-button'),
    joinForm: document.getElementById('join-form'),
    roomInput: document.getElementById('room-input'),
    status: document.getElementById('status'),
    invitePanel: document.getElementById('invite-panel'),
    inviteLink: document.getElementById('invite-link'),
    copyLinkButton: document.getElementById('copy-link-button'),
    qr: document.getElementById('qrcode'),
    members: document.getElementById('members-list'),
    memberCount: document.getElementById('member-count'),
    messages: document.getElementById('messages'),
    messageForm: document.getElementById('message-form'),
    messageInput: document.getElementById('message-input'),
    sendButton: document.getElementById('send-button'),
    disconnectButton: document.getElementById('disconnect-button'),
  };

  let peer = null;
  let role = null;
  let roomId = null;
  let localName = 'Invité';
  let chatReady = false;
  let history = [];
  let members = [];
  const connections = new Map();
  const seenMessages = new Set();

  function setStatus(message) {
    elements.status.textContent = message;
  }

  function makeId(length = 8) {
    const bytes = crypto.getRandomValues(new Uint8Array(length));
    return Array.from(bytes, (byte) => ALPHABET[byte % ALPHABET.length]).join('');
  }

  function cleanName(value) {
    return String(value || '').trim().slice(0, 24) || 'Invité';
  }

  function updateControls(active) {
    elements.hostButton.disabled = active;
    elements.joinForm.querySelector('button').disabled = active;
    elements.roomInput.disabled = active;
    elements.name.disabled = active;
    elements.disconnectButton.disabled = !active;
    elements.messageInput.disabled = !chatReady;
    elements.sendButton.disabled = !chatReady;
  }

  function renderMembers() {
    elements.members.replaceChildren();
    members.forEach((member) => {
      const item = document.createElement('li');
      item.textContent = member.name + (member.host ? ' (hôte)' : '');
      elements.members.append(item);
    });
    elements.memberCount.textContent = String(members.length);
  }

  function appendMessage(message) {
    if (!message || typeof message.id !== 'string' || seenMessages.has(message.id)) return;
    seenMessages.add(message.id);
    history.push(message);
    if (history.length > MAX_MESSAGES) {
      const removed = history.shift();
      seenMessages.delete(removed.id);
    }

    const item = document.createElement('li');
    item.className = 'message';
    const meta = document.createElement('div');
    meta.className = 'message-meta';
    const name = document.createElement('span');
    name.className = 'message-name';
    name.textContent = cleanName(message.name);
    const time = document.createElement('time');
    const date = new Date(message.createdAt);
    time.dateTime = Number.isNaN(date.getTime()) ? '' : date.toISOString();
    time.textContent = Number.isNaN(date.getTime())
      ? ''
      : date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    meta.append(name, time);

    const text = document.createElement('p');
    text.className = 'message-text';
    text.textContent = String(message.text || '').slice(0, 1000);
    item.append(meta, text);
    elements.messages.append(item);
    elements.messages.scrollTop = elements.messages.scrollHeight;
  }

  function renderHistory(messages) {
    history = [];
    seenMessages.clear();
    elements.messages.replaceChildren();
    (Array.isArray(messages) ? messages : []).slice(-MAX_MESSAGES).forEach(appendMessage);
  }

  function broadcast(packet) {
    connections.forEach((entry) => {
      if (entry.connection.open) entry.connection.send(packet);
    });
  }

  function updateRoster() {
    members = [
      { name: localName, host: role === 'host' },
      ...Array.from(connections.values())
        .filter((entry) => entry.joined)
        .map((entry) => ({ name: entry.name, host: false })),
    ];
    renderMembers();
    if (role === 'host') broadcast({ type: 'presence', members });
    setStatus(role === 'host'
      ? `Salon prêt · ${members.length} participant${members.length > 1 ? 's' : ''}.`
      : `Connecté au salon · ${members.length} participant${members.length > 1 ? 's' : ''}.`);
  }

  function makeInvite(room) {
    const url = new URL(location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', room);
    elements.inviteLink.value = url.href;
    elements.invitePanel.classList.remove('hidden');
    elements.qr.replaceChildren();
    if (typeof window.QRCode !== 'function') {
      setStatus('Salon créé, mais le générateur de QR code est indisponible.');
      return;
    }
    new window.QRCode(elements.qr, {
      text: url.href,
      width: 136,
      height: 136,
      correctLevel: window.QRCode.CorrectLevel.M,
    });
  }

  function handleHostData(connection, data) {
    const entry = connections.get(connection.peer);
    if (!entry || !data || typeof data !== 'object') return;

    if (data.type === 'join') {
      entry.name = cleanName(data.name);
      entry.joined = true;
      connection.send({ type: 'state', history, members });
      updateRoster();
      return;
    }

    if (data.type !== 'message' || !entry.joined || typeof data.text !== 'string') return;
    const text = data.text.trim().slice(0, 1000);
    if (!text) return;
    const message = {
      id: makeId(12),
      name: entry.name,
      text,
      createdAt: Date.now(),
    };
    appendMessage(message);
    broadcast({ type: 'message', message });
  }

  function attachHostConnection(connection) {
    connection.on('open', () => {
      connections.set(connection.peer, { connection, name: 'Invité', joined: false });
    });
    connection.on('data', (data) => handleHostData(connection, data));
    connection.on('close', () => {
      if (role !== 'host') return;
      connections.delete(connection.peer);
      updateRoster();
    });
    connection.on('error', () => {
      setStatus(`Erreur de connexion avec un participant.`);
    });
  }

  function createPeer(id) {
    if (typeof window.Peer !== 'function') {
      setStatus('PeerJS ne s’est pas chargé. Vérifiez votre connexion puis actualisez la page.');
      return false;
    }
    try {
      peer = id ? new window.Peer(id, { config: ICE_CONFIG }) : new window.Peer({ config: ICE_CONFIG });
    } catch (error) {
      setStatus(`Impossible de créer la connexion : ${error.message || 'erreur PeerJS'}`);
      return false;
    }

    updateControls(true);
    peer.on('error', (error) => {
      setStatus(error.type === 'peer-unavailable'
        ? 'Salon introuvable ou fermé.'
        : `Erreur PeerJS : ${error.type || error.message || 'connexion impossible'}`);
    });
    peer.on('disconnected', () => setStatus('Signalisation interrompue. Vérifiez votre connexion.'));
    peer.on('close', () => setStatus('Connexion fermée.'));
    return true;
  }

  function startHost() {
    role = 'host';
    localName = cleanName(elements.name.value);
    roomId = makeId();
    chatReady = false;
    if (!createPeer(roomId)) {
      role = null;
      updateControls(false);
      return;
    }
    setStatus('Création du salon…');
    peer.on('open', (id) => {
      roomId = id;
      chatReady = true;
      updateControls(true);
      makeInvite(id);
      updateRoster();
    });
    peer.on('connection', attachHostConnection);
  }

  function joinRoom(id) {
    const cleanedRoomId = String(id || '').trim();
    if (!cleanedRoomId) {
      setStatus('Saisissez un identifiant de salon valide.');
      return;
    }
    role = 'guest';
    roomId = cleanedRoomId;
    localName = cleanName(elements.name.value);
    chatReady = false;
    elements.invitePanel.classList.add('hidden');
    if (!createPeer()) {
      role = null;
      updateControls(false);
      return;
    }
    setStatus('Connexion au salon…');
    peer.on('open', () => {
      const connection = peer.connect(roomId, { reliable: true });
      connection.on('open', () => {
        connection.send({ type: 'join', name: localName });
        setStatus('Connexion au salon…');
      });
      connection.on('data', (data) => {
        if (!data || typeof data !== 'object') return;
        if (data.type === 'state') {
          renderHistory(data.history);
          members = Array.isArray(data.members) ? data.members : [];
          renderMembers();
          chatReady = true;
          updateControls(true);
          setStatus(`Connecté au salon · ${members.length} participant${members.length > 1 ? 's' : ''}.`);
        } else if (data.type === 'presence') {
          members = Array.isArray(data.members) ? data.members : [];
          renderMembers();
          setStatus(`Connecté au salon · ${members.length} participant${members.length > 1 ? 's' : ''}.`);
        } else if (data.type === 'message') {
          appendMessage(data.message);
        }
      });
      connection.on('close', () => {
        if (role !== 'guest') return;
        chatReady = false;
        updateControls(true);
        setStatus('Connexion au salon fermée.');
      });
      connection.on('error', () => setStatus('Erreur du canal de discussion.'));
      connections.set('host', { connection, name: 'Hôte', joined: true });
    });
  }

  function leaveRoom() {
    const oldPeer = peer;
    peer = null;
    role = null;
    roomId = null;
    chatReady = false;
    connections.forEach((entry) => entry.connection.close());
    connections.clear();
    oldPeer?.destroy();
    members = [];
    history = [];
    seenMessages.clear();
    elements.messages.replaceChildren();
    elements.members.replaceChildren();
    elements.memberCount.textContent = '0';
    elements.invitePanel.classList.add('hidden');
    updateControls(false);
    setStatus('Vous avez quitté le salon.');
  }

  elements.hostButton.addEventListener('click', startHost);
  elements.joinForm.addEventListener('submit', (event) => {
    event.preventDefault();
    joinRoom(elements.roomInput.value);
  });
  elements.messageForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = elements.messageInput.value.trim();
    if (!chatReady || !text) return;

    if (role === 'host') {
      const message = { id: makeId(12), name: localName, text: text.slice(0, 1000), createdAt: Date.now() };
      appendMessage(message);
      broadcast({ type: 'message', message });
    } else {
      const hostConnection = connections.get('host')?.connection;
      if (!hostConnection?.open) {
        setStatus('Le canal est fermé. Reconnectez-vous au salon.');
        return;
      }
      hostConnection.send({ type: 'message', text: text.slice(0, 1000) });
    }
    elements.messageInput.value = '';
    elements.messageInput.focus();
  });
  elements.copyLinkButton.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(elements.inviteLink.value);
      setStatus('Lien d’invitation copié.');
    } catch {
      elements.inviteLink.select();
      setStatus('Copie impossible : sélectionnez et copiez le lien.');
    }
  });
  elements.disconnectButton.addEventListener('click', leaveRoom);

  const roomFromUrl = new URL(location.href).searchParams.get('room');
  if (roomFromUrl) {
    elements.roomInput.value = roomFromUrl;
    joinRoom(roomFromUrl);
  } else {
    updateControls(false);
  }
})();
