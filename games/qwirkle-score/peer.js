export function createPeerSync({ onStatus, onRemoteState }) {
	let peer = null;
	let connections = [];
	let role = null; // 'host' | 'client' | null
	let targetRoomCode = null;
	let getStateRef = null;
	let manualDisconnect = false;
	let reconnectTimer = null;
	let reconnectAttempts = 0;

	const MAX_RECONNECT_ATTEMPTS = 6;

	function clearReconnectTimer() {
		if (reconnectTimer !== null) {
			clearTimeout(reconnectTimer);
			reconnectTimer = null;
		}
	}

	function cleanupPeer() {
		clearReconnectTimer();
		connections.forEach((conn) => {
			try {
				conn.close();
			} catch { }
		});
		connections = [];

		if (peer) {
			try {
				peer.destroy();
			} catch { }
			peer = null;
		}
	}

	function broadcastState(state) {
		if (connections.length === 0) return;
		const payload = { type: 'SYNC_STATE', state };
		connections.forEach((conn) => {
			if (conn.open) conn.send(payload);
		});
	}

	function scheduleReconnect(reasonLabel) {
		if (manualDisconnect || role !== 'client' || !targetRoomCode || !getStateRef) return;
		if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
			onStatus(false, 'Hors ligne', 'Reconnexion abandonnée. Réessayez manuellement.', {
				activeSession: true,
			});
			return;
		}

		reconnectAttempts += 1;
		const delayMs = Math.min(15000, 1000 * 2 ** (reconnectAttempts - 1));
		onStatus(
			false,
			'Reconnexion...',
			`${reasonLabel} — tentative ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS} dans ${Math.round(delayMs / 1000)}s...`,
			{ activeSession: true }
		);

		clearReconnectTimer();
		reconnectTimer = setTimeout(() => {
			if (manualDisconnect || role !== 'client') return;
			openClientPeer(targetRoomCode, getStateRef, true);
		}, delayMs);
	}

	function attachConnection(conn, getState) {
		connections.push(conn);

		conn.on('open', () => {
			reconnectAttempts = 0;
			clearReconnectTimer();
			const count = connections.filter((c) => c.open).length || connections.length;
			onStatus(
				true,
				role === 'host' ? 'Hôte connecté' : 'Connecté',
				role === 'host' ? `Connecté (${count} appareil(s))` : `Synchronisé avec ${targetRoomCode}`,
				{ activeSession: true }
			);
			if (role === 'host') {
				conn.send({ type: 'SYNC_STATE', state: getState() });
			}
		});

		conn.on('data', (data) => {
			if (data && data.type === 'SYNC_STATE' && data.state) {
				onRemoteState(data.state);
				if (role === 'host') broadcastState(data.state);
			}
		});

		conn.on('close', () => {
			connections = connections.filter((c) => c !== conn);
			if (manualDisconnect) return;

			if (role === 'host') {
				onStatus(
					connections.length > 0,
					connections.length > 0 ? 'Hôte actif' : 'En attente',
					connections.length > 0
						? `Connecté (${connections.length} appareil(s))`
						: 'Un pair s’est déconnecté. En attente...',
					{ activeSession: true }
				);
			} else if (role === 'client' && connections.length === 0) {
				scheduleReconnect('Connexion interrompue');
			}
		});

		conn.on('error', () => {
			if (!manualDisconnect && role === 'client') {
				scheduleReconnect('Erreur de liaison');
			}
		});
	}

	function startHost({ getState, onRoomReady }) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.', { activeSession: false });
			return;
		}

		manualDisconnect = false;
		role = 'host';
		targetRoomCode = null;
		getStateRef = getState;
		reconnectAttempts = 0;
		cleanupPeer();

		const code = `QWK-${Math.floor(1000 + Math.random() * 9000)}`;
		peer = new window.Peer(code);

		peer.on('open', (id) => {
			targetRoomCode = id;
			onRoomReady(id);
			onStatus(true, 'Hôte actif', 'En attente des autres joueurs...', { activeSession: true });
		});

		peer.on('connection', (conn) => attachConnection(conn, getState));

		peer.on('disconnected', () => {
			if (manualDisconnect || !peer) return;
			onStatus(false, 'Reconnexion...', 'Signalisation perdue, reconnexion de l’hôte...', {
				activeSession: true,
			});
			try {
				peer.reconnect();
			} catch { }
		});

		peer.on('error', (err) => {
			if (manualDisconnect) return;
			onStatus(false, 'Erreur', err.message || 'Erreur PeerJS.', { activeSession: true });
		});
	}

	function openClientPeer(code, getState, isRetry = false) {
		cleanupPeer();
		peer = new window.Peer();

		peer.on('open', () => {
			if (manualDisconnect) return;
			const conn = peer.connect(code, { reliable: true });
			attachConnection(conn, getState);
		});

		peer.on('disconnected', () => {
			if (!manualDisconnect && role === 'client') {
				scheduleReconnect('Signalisation perdue');
			}
		});

		peer.on('error', (err) => {
			if (manualDisconnect) return;
			if (!isRetry && err?.type === 'peer-unavailable') {
				onStatus(false, 'Introuvable', `Salon ${code} introuvable ou hôte hors ligne.`, {
					activeSession: true,
				});
			}
			scheduleReconnect(err?.message || 'Erreur PeerJS');
		});
	}

	function joinGame(code, getState) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.', { activeSession: false });
			return;
		}

		const normalized = code.trim().toUpperCase();
		if (!normalized) return;

		manualDisconnect = false;
		role = 'client';
		targetRoomCode = normalized;
		getStateRef = getState;
		reconnectAttempts = 0;

		onStatus(false, 'Connexion...', `Connexion à ${normalized}...`, { activeSession: true });
		openClientPeer(normalized, getState, false);
	}

	function disconnect() {
		manualDisconnect = true;
		role = null;
		targetRoomCode = null;
		reconnectAttempts = 0;
		cleanupPeer();
		onStatus(false, 'Synchroniser', 'Déconnecté.', { activeSession: false });
	}

	return {
		startHost,
		joinGame,
		broadcastState,
		disconnect,
	};
}
