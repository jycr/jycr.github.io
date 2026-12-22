function randomToken(bytesLength = 12) {
	const bytes = new Uint8Array(bytesLength);
	crypto.getRandomValues(bytes);
	return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function timingSafeEqual(a, b) {
	if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i += 1) {
		diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	}
	return diff === 0;
}

export function createPeerSync({ onStatus, onRemoteState }) {
	let peer = null;
	let role = null; // 'host' | 'client' | null
	let roomId = null;
	let roomToken = null;
	let getStateRef = null;
	let manualDisconnect = false;
	let reconnectTimer = null;
	let reconnectAttempts = 0;

	// Map<DataConnection, { authenticated: boolean }>
	const peers = new Map();
	const MAX_RECONNECT_ATTEMPTS = 6;
	const MAX_PAYLOAD_BYTES = 256 * 1024;

	function clearReconnectTimer() {
		if (reconnectTimer !== null) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
	}

	function cleanupPeer() {
		clearReconnectTimer();
		for (const conn of peers.keys()) {
			try {
				conn.close();
			} catch { }
		}
		peers.clear();
		if (peer) {
			try {
				peer.destroy();
			} catch { }
			peer = null;
		}
	}

	function broadcastState(state) {
		const payload = { type: 'SYNC_STATE', token: roomToken, state };
		for (const [conn, meta] of peers.entries()) {
			if (!conn.open) continue;
			if (role === 'host' && !meta.authenticated) continue;
			conn.send(payload);
		}
	}

	function scheduleReconnect(reasonLabel) {
		if (manualDisconnect || role !== 'client' || !roomId || !roomToken || !getStateRef) return;
		if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
			onStatus(false, 'Hors ligne', 'Reconnexion abandonnée.', { activeSession: true });
			return;
		}
		reconnectAttempts += 1;
		const delayMs = Math.min(15000, 1000 * 2 ** (reconnectAttempts - 1));
		onStatus(
			false,
			'Reconnexion...',
			`${reasonLabel} (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})...`,
			{ activeSession: true }
		);
		clearReconnectTimer();
		reconnectTimer = setTimeout(() => {
			if (!manualDisconnect && role === 'client') {
				openClientPeer(roomId, roomToken, getStateRef, true);
			}
		}, delayMs);
	}

	function attachConnection(conn, getState) {
		peers.set(conn, { authenticated: false });

		conn.on('open', () => {
			if (role === 'client') {
				conn.send({ type: 'AUTH', token: roomToken });
			}
		});

		conn.on('data', (data) => {
			if (!data || typeof data !== 'object') return;
			const estimatedSize = JSON.stringify(data).length;
			if (estimatedSize > MAX_PAYLOAD_BYTES) return;

			if (role === 'host') {
				if (data.type === 'AUTH') {
					if (timingSafeEqual(data.token, roomToken)) {
						peers.set(conn, { authenticated: true });
						const authCount = Array.from(peers.values()).filter((m) => m.authenticated).length;
						onStatus(true, 'Hôte connecté', `Connecté (${authCount} appareil(s))`, {
							activeSession: true,
						});
						if (conn.open) conn.send({ type: 'AUTH_OK' });
						conn.send({ type: 'SYNC_STATE', token: roomToken, state: getState() });
					} else {
						if (conn.open) conn.send({ type: 'AUTH_FAIL' });
						conn.close();
					}
					return;
				}
				const meta = peers.get(conn);
				if (!meta?.authenticated) {
					conn.close();
					return;
				}
				if (data.type === 'SYNC_STATE' && data.state) {
					onRemoteState(data.state);
					broadcastState(data.state);
				}
			} else if (role === 'client') {
				if (data.type === 'AUTH_OK') {
					peers.set(conn, { authenticated: true });
					reconnectAttempts = 0;
					clearReconnectTimer();
					onStatus(true, 'Connecté', 'Synchronisation sécurisée active.', { activeSession: true });
					return;
				}
				if (data.type === 'AUTH_FAIL') {
					manualDisconnect = true;
					cleanupPeer();
					onStatus(false, 'Refusé', 'Jeton d’invitation invalide.', { activeSession: false });
					return;
				}
				if (data.type === 'SYNC_STATE' && timingSafeEqual(data.token, roomToken) && data.state) {
					peers.set(conn, { authenticated: true });
					onRemoteState(data.state);
				}
			}
		});

		conn.on('close', () => {
			peers.delete(conn);
			if (manualDisconnect) return;
			if (role === 'host') {
				const authCount = Array.from(peers.values()).filter((m) => m.authenticated).length;
				onStatus(
					authCount > 0,
					authCount > 0 ? 'Hôte actif' : 'En attente',
					`Pairs authentifiés : ${authCount}`,
					{ activeSession: true }
				);
			} else if (role === 'client' && peers.size === 0) {
				scheduleReconnect('Connexion interrompue');
			}
		});

		conn.on('error', () => {
			if (!manualDisconnect && role === 'client') scheduleReconnect('Erreur de liaison');
		});
	}

	function startHost({ getState, onRoomReady }) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.', { activeSession: false });
			return;
		}
		manualDisconnect = false;
		role = 'host';
		getStateRef = getState;
		reconnectAttempts = 0;
		cleanupPeer();

		roomId = `QWK-${randomToken(6)}`;
		roomToken = randomToken(16);
		peer = new window.Peer(roomId);

		peer.on('open', (id) => {
			onRoomReady({ roomId: id, token: roomToken });
			onStatus(true, 'Hôte actif', 'En attente des autres joueurs...', { activeSession: true });
		});

		peer.on('connection', (conn) => {
			attachConnection(conn, getState);
		});

		peer.on('disconnected', () => {
			if (!manualDisconnect && peer) {
				try {
					peer.reconnect();
				} catch { }
			}
		});

		peer.on('error', (err) => {
			if (!manualDisconnect) {
				onStatus(false, 'Erreur', err.message || 'Erreur PeerJS.', { activeSession: true });
			}
		});
	}

	function openClientPeer(id, token, getState, isRetry = false) {
		cleanupPeer();
		peer = new window.Peer();
		peer.on('open', () => {
			if (manualDisconnect) return;
			const conn = peer.connect(id, { reliable: true });
			attachConnection(conn, getState);
		});
		peer.on('disconnected', () => {
			if (!manualDisconnect && role === 'client') scheduleReconnect('Signalisation perdue');
		});
		peer.on('error', (err) => {
			if (manualDisconnect) return;
			if (!isRetry && err?.type === 'peer-unavailable') {
				onStatus(false, 'Introuvable', 'Salon introuvable ou hôte hors ligne.', {
					activeSession: true,
				});
			}
			scheduleReconnect(err?.message || 'Erreur PeerJS');
		});
	}

	function joinGame(inviteInput, getState) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.', { activeSession: false });
			return;
		}
		const raw = String(inviteInput || '').trim();
		const [idPart, tokenPart] = raw.split(':');
		const id = (idPart || '').trim();
		const token = (tokenPart || '').trim();
		if (!id || !token) {
			onStatus(false, 'Erreur', 'Format attendu : SALON:JETON (via le QR code).', {
				activeSession: false,
			});
			return;
		}
		manualDisconnect = false;
		role = 'client';
		roomId = id;
		roomToken = token;
		getStateRef = getState;
		reconnectAttempts = 0;
		onStatus(false, 'Connexion...', 'Vérification du jeton...', { activeSession: true });
		openClientPeer(id, token, getState, false);
	}

	function disconnect() {
		manualDisconnect = true;
		role = null;
		roomId = null;
		roomToken = null;
		reconnectAttempts = 0;
		cleanupPeer();
		onStatus(false, 'Synchroniser', 'Déconnecté.', { activeSession: false });
	}

	return { startHost, joinGame, broadcastState, disconnect };
}
