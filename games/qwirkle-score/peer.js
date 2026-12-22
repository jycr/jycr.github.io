export function createPeerSync({ onStatus, onRemoteState }) {
	let peer = null;
	let connections = [];
	let isHost = false;

	function broadcastState(state) {
		if (connections.length === 0) return;
		const payload = { type: 'SYNC_STATE', state };
		connections.forEach((conn) => {
			if (conn.open) conn.send(payload);
		});
	}

	function attachConnection(conn, getState) {
		connections.push(conn);

		conn.on('open', () => {
			onStatus(true, 'Connecté', `Connecté (${connections.length} appareil(s))`);
			if (isHost) conn.send({ type: 'SYNC_STATE', state: getState() });
		});

		conn.on('data', (data) => {
			if (data && data.type === 'SYNC_STATE' && data.state) {
				onRemoteState(data.state);
				if (isHost) broadcastState(data.state);
			}
		});

		conn.on('close', () => {
			connections = connections.filter((c) => c !== conn);
			if (connections.length === 0) {
				onStatus(false, 'Synchroniser', 'Connexion fermée.');
			}
		});
	}

	function hostGame(onHostReady) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.');
			return;
		}

		const code = `QWK-${Math.floor(1000 + Math.random() * 9000)}`;
		isHost = true;
		peer = new window.Peer(code);

		peer.on('open', (id) => {
			onHostReady(id);
			onStatus(true, 'Hôte actif', 'En attente des autres joueurs...');
		});

		peer.on('connection', (conn) => attachConnection(conn, onHostReady.getState));
		peer.on('error', (err) => onStatus(false, 'Erreur', err.message));
	}

	function startHost({ getState, onRoomReady }) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.');
			return;
		}

		const code = `QWK-${Math.floor(1000 + Math.random() * 9000)}`;
		isHost = true;
		peer = new window.Peer(code);

		peer.on('open', (id) => {
			onRoomReady(id);
			onStatus(true, 'Hôte actif', 'En attente des autres joueurs...');
		});

		peer.on('connection', (conn) => attachConnection(conn, getState));
		peer.on('error', (err) => onStatus(false, 'Erreur', err.message));
	}

	function joinGame(code, getState) {
		if (typeof window.Peer === 'undefined') {
			onStatus(false, 'Erreur', 'PeerJS non chargé.');
			return;
		}

		isHost = false;
		peer = new window.Peer();

		peer.on('open', () => {
			const conn = peer.connect(code.trim().toUpperCase());
			attachConnection(conn, getState);
		});

		peer.on('error', (err) => onStatus(false, 'Erreur', err.message));
	}

	return {
		hostGame,
		startHost,
		joinGame,
		broadcastState,
	};
}
