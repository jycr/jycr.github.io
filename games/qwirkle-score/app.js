(() => {
	'use strict';

	const STORAGE_KEY = 'qwirkle_pwa_state_v2';
	const DEFAULT_COLORS = [
		'#ef4444', // Rouge
		'#3b82f6', // Bleu
		'#10b981', // Vert
		'#f59e0b', // Jaune/Orange
		'#a855f7', // Violet
		'#06b6d4', // Cyan
	];

	// État global unique (source de vérité)
	let state = loadState();
	let currentInput = '';

	// État réseau PeerJS
	let peer = null;
	let connections = [];
	let isHost = false;

	// Références DOM
	const els = {
		scoreboardList: document.getElementById('scoreboard-list'),
		roundIndicator: document.getElementById('round-indicator'),
		activePlayerName: document.getElementById('active-player-name'),
		scoreInput: document.getElementById('score-input'),
		historyHeadRow: document.getElementById('history-head-row'),
		historyBody: document.getElementById('history-body'),
		setupPlayersList: document.getElementById('setup-players-list'),
		podiumList: document.getElementById('podium-list'),
		syncStatusDot: document.getElementById('sync-status-dot'),
		syncLabel: document.getElementById('sync-label'),
		syncMessage: document.getElementById('sync-message'),
		hostInfo: document.getElementById('host-info'),
		roomCodeDisplay: document.getElementById('room-code-display'),
		qrcodeContainer: document.getElementById('qrcode-container'),
	};

	// Références Templates
	const tpls = {
		scoreCard: document.getElementById('tpl-score-card'),
		setupPlayerItem: document.getElementById('tpl-setup-player-item'),
		historyTh: document.getElementById('tpl-history-th'),
		historyRow: document.getElementById('tpl-history-row'),
		historyCell: document.getElementById('tpl-history-cell'),
		podiumItem: document.getElementById('tpl-podium-item'),
	};

	// ---------- Persistance ----------

	function defaultState() {
		return {
			players: [
				{ id: 'p1', name: 'Joueur 1', color: DEFAULT_COLORS[0], active: true },
				{ id: 'p2', name: 'Joueur 2', color: DEFAULT_COLORS[1], active: true },
				{ id: 'p3', name: 'Joueur 3', color: DEFAULT_COLORS[2], active: true },
			],
			rounds: [], // Tableau d'objets: { [playerId]: number }
			activePlayerIndex: 0,
		};
	}

	function loadState() {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (!raw) return defaultState();
			const parsed = JSON.parse(raw);
			parsed.players = Array.isArray(parsed.players) ? parsed.players : defaultState().players;
			parsed.players.forEach((p, idx) => {
				if (!p.color) p.color = DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
			});
			parsed.rounds = Array.isArray(parsed.rounds) ? parsed.rounds : [];
			parsed.activePlayerIndex = Number.isInteger(parsed.activePlayerIndex) ? parsed.activePlayerIndex : 0;
			return parsed;
		} catch {
			return defaultState();
		}
	}

	function saveAndBroadcast(broadcast = true) {
		localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
		render();
		if (broadcast) broadcastState();
	}

	// ---------- Sélecteurs utilitaires ----------

	function getActivePlayers() {
		return state.players.filter((p) => p.active);
	}

	function getPlayerTotal(playerId) {
		return state.rounds.reduce((sum, round) => sum + (Number(round[playerId]) || 0), 0);
	}

	// ---------- Rendu via <template> ----------

	function render() {
		renderScoreboard();
		renderHistory();
		renderSetupList();
	}

	function renderScoreboard() {
		const activePlayers = getActivePlayers();
		els.scoreboardList.replaceChildren();

		if (activePlayers.length === 0) {
			els.activePlayerName.textContent = 'Aucun joueur';
			els.roundIndicator.textContent = 'Tour —';
			return;
		}

		if (state.activePlayerIndex >= activePlayers.length) {
			state.activePlayerIndex = 0;
		}

		const fragment = document.createDocumentFragment();
		activePlayers.forEach((player, idx) => {
			const clone = tpls.scoreCard.content.cloneNode(true);
			const card = clone.querySelector('.score-card');

			card.style.setProperty('--player-color', player.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]);
			if (idx === state.activePlayerIndex) card.classList.add('active');
			card.querySelector('.player-order').textContent = `#${idx + 1}`;
			card.querySelector('.player-name').textContent = player.name;
			card.querySelector('.player-total').textContent = getPlayerTotal(player.id);

			card.addEventListener('click', () => {
				state.activePlayerIndex = idx;
				saveAndBroadcast();
			});

			fragment.appendChild(clone);
		});

		els.scoreboardList.appendChild(fragment);
		els.activePlayerName.textContent = activePlayers[state.activePlayerIndex].name;
		els.roundIndicator.textContent = `Tour ${state.rounds.length + 1}`;
	}

	function renderHistory() {
		const activePlayers = getActivePlayers();

		// En-tête
		els.historyHeadRow.replaceChildren();
		const headFrag = document.createDocumentFragment();

		const roundTh = tpls.historyTh.content.cloneNode(true);
		roundTh.querySelector('.js-th-text').textContent = '#';
		headFrag.appendChild(roundTh);

		activePlayers.forEach((player, idx) => {
			const th = tpls.historyTh.content.cloneNode(true);
			const thEl = th.querySelector('.js-th-text');
			thEl.textContent = player.name;
			thEl.classList.add('player-th');
			thEl.style.setProperty('--player-color', player.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length]);
			headFrag.appendChild(th);
		});
		els.historyHeadRow.appendChild(headFrag);

		// Corps
		els.historyBody.replaceChildren();
		const bodyFrag = document.createDocumentFragment();

		state.rounds.forEach((roundData, roundIdx) => {
			const rowClone = tpls.historyRow.content.cloneNode(true);
			const tr = rowClone.querySelector('tr');
			rowClone.querySelector('.js-round-num').textContent = roundIdx + 1;

			activePlayers.forEach((player) => {
				const cellClone = tpls.historyCell.content.cloneNode(true);
				const input = cellClone.querySelector('.js-history-input');
				input.value = roundData[player.id] ?? '';

				input.addEventListener('change', (e) => {
					const val = parseInt(e.target.value, 10);
					state.rounds[roundIdx][player.id] = Number.isNaN(val) ? 0 : Math.max(0, val);
					saveAndBroadcast();
				});

				tr.appendChild(cellClone);
			});

			bodyFrag.appendChild(rowClone);
		});

		els.historyBody.appendChild(bodyFrag);
	}

	function renderSetupList() {
		els.setupPlayersList.replaceChildren();
		const frag = document.createDocumentFragment();

		state.players.forEach((player, idx) => {
			const clone = tpls.setupPlayerItem.content.cloneNode(true);

			const checkbox = clone.querySelector('.js-toggle-player');
			checkbox.checked = player.active;
			checkbox.addEventListener('change', () => {
				player.active = checkbox.checked;
				saveAndBroadcast();
			});

			const colorInput = clone.querySelector('.js-player-color');
			colorInput.value = player.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
			colorInput.addEventListener('change', (e) => {
				player.color = e.target.value;
				saveAndBroadcast();
			});

			const nameInput = clone.querySelector('.js-player-name-input');
			nameInput.value = player.name;
			nameInput.addEventListener('change', (e) => {
				const updated = e.target.value.trim();
				if (updated) {
					player.name = updated;
					saveAndBroadcast();
				} else {
					e.target.value = player.name;
				}
			});

			clone.querySelector('.js-move-up').addEventListener('click', () => movePlayer(idx, -1));
			clone.querySelector('.js-move-down').addEventListener('click', () => movePlayer(idx, 1));
			clone.querySelector('.js-delete-player').addEventListener('click', () => {
				state.players.splice(idx, 1);
				saveAndBroadcast();
			});

			frag.appendChild(clone);
		});

		els.setupPlayersList.appendChild(frag);
	}

	function renderPodium() {
		const ranked = getActivePlayers()
			.map((p, idx) => ({
				name: p.name,
				color: p.color || DEFAULT_COLORS[idx % DEFAULT_COLORS.length],
				total: getPlayerTotal(p.id),
			}))
			.sort((a, b) => b.total - a.total);

		els.podiumList.replaceChildren();
		const frag = document.createDocumentFragment();

		ranked.forEach((entry, idx) => {
			const clone = tpls.podiumItem.content.cloneNode(true);
			const item = clone.querySelector('.podium-item');
			item.style.setProperty('--player-color', entry.color);
			clone.querySelector('.js-rank').textContent = `#${idx + 1}`;
			clone.querySelector('.js-name').textContent = entry.name;
			clone.querySelector('.js-score').textContent = `${entry.total} pts`;
			frag.appendChild(clone);
		});

		els.podiumList.appendChild(frag);
	}

	// ---------- Actions métier ----------

	function movePlayer(index, delta) {
		const target = index + delta;
		if (target < 0 || target >= state.players.length) return;
		[state.players[index], state.players[target]] = [state.players[target], state.players[index]];
		saveAndBroadcast();
	}

	function updateScoreInputDisplay() {
		els.scoreInput.value = currentInput;
	}

	function submitCurrentScore() {
		const activePlayers = getActivePlayers();
		if (activePlayers.length === 0) return;

		const points = parseInt(currentInput || '0', 10);
		const player = activePlayers[state.activePlayerIndex];

		let currentRound = state.rounds[state.rounds.length - 1];
		if (!currentRound || currentRound[player.id] !== undefined) {
			currentRound = {};
			state.rounds.push(currentRound);
		}

		currentRound[player.id] = Number.isNaN(points) ? 0 : points;
		state.activePlayerIndex = (state.activePlayerIndex + 1) % activePlayers.length;

		currentInput = '';
		updateScoreInputDisplay();
		saveAndBroadcast();
	}

	function resetGame() {
		state.rounds = [];
		state.activePlayerIndex = 0;
		currentInput = '';
		updateScoreInputDisplay();
		saveAndBroadcast();
	}

	// ---------- Synchronisation PeerJS ----------

	function setSyncUI(online, label, message = '') {
		els.syncStatusDot.className = `status-dot ${online ? 'online' : 'offline'}`;
		els.syncLabel.textContent = label;
		if (message) els.syncMessage.textContent = message;
	}

	function broadcastState() {
		if (connections.length === 0) return;
		const payload = { type: 'SYNC_STATE', state };
		connections.forEach((conn) => {
			if (conn.open) conn.send(payload);
		});
	}

	function handleIncomingData(data) {
		if (data && data.type === 'SYNC_STATE' && data.state) {
			state = data.state;
			localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
			render();
			if (isHost) broadcastState();
		}
	}

	function attachConnection(conn) {
		connections.push(conn);
		conn.on('open', () => {
			setSyncUI(true, 'Connecté', `Connecté (${connections.length} appareil(s))`);
			if (isHost) conn.send({ type: 'SYNC_STATE', state });
		});
		conn.on('data', handleIncomingData);
		conn.on('close', () => {
			connections = connections.filter((c) => c !== conn);
			if (connections.length === 0) setSyncUI(false, 'Synchroniser', 'Connexion fermée.');
		});
	}

	function hostGame() {
		if (typeof Peer === 'undefined') {
			setSyncUI(false, 'Erreur', 'PeerJS non chargé.');
			return;
		}
		const code = `QWK-${Math.floor(1000 + Math.random() * 9000)}`;
		isHost = true;
		peer = new Peer(code);

		peer.on('open', (id) => {
			els.roomCodeDisplay.textContent = id;
			els.hostInfo.classList.remove('hidden');
			els.qrcodeContainer.replaceChildren();
			new QRCode(els.qrcodeContainer, { text: id, width: 150, height: 150 });
			setSyncUI(true, 'Hôte actif', 'En attente des autres joueurs...');
		});

		peer.on('connection', attachConnection);
		peer.on('error', (err) => setSyncUI(false, 'Erreur', err.message));
	}

	function joinGame(code) {
		if (typeof Peer === 'undefined') return;
		isHost = false;
		peer = new Peer();
		peer.on('open', () => {
			const conn = peer.connect(code.trim().toUpperCase());
			attachConnection(conn);
		});
		peer.on('error', (err) => setSyncUI(false, 'Erreur', err.message));
	}

	// ---------- Écouteurs d'événements ----------

	function bindEvents() {
		document.getElementById('btn-setup').addEventListener('click', () => {
			document.getElementById('modal-setup').showModal();
		});
		document.getElementById('btn-sync').addEventListener('click', () => {
			document.getElementById('modal-sync').showModal();
		});
		document.getElementById('btn-end-game').addEventListener('click', () => {
			renderPodium();
			document.getElementById('modal-podium').showModal();
		});

		document.querySelectorAll('[data-close]').forEach((btn) => {
			btn.addEventListener('click', () => {
				document.getElementById(btn.dataset.close).close();
			});
		});

		document.querySelectorAll('.key[data-key]').forEach((btn) => {
			btn.addEventListener('click', () => {
				currentInput += btn.dataset.key;
				updateScoreInputDisplay();
			});
		});

		document.querySelectorAll('.btn-bonus').forEach((btn) => {
			btn.addEventListener('click', () => {
				const base = parseInt(currentInput || '0', 10);
				currentInput = String(base + parseInt(btn.dataset.bonus, 10));
				updateScoreInputDisplay();
			});
		});

		document.getElementById('btn-clear-score').addEventListener('click', () => {
			currentInput = currentInput.slice(0, -1);
			updateScoreInputDisplay();
		});

		document.getElementById('btn-submit-score').addEventListener('click', submitCurrentScore);

		document.getElementById('form-add-player').addEventListener('submit', (e) => {
			e.preventDefault();
			const input = document.getElementById('new-player-name');
			const name = input.value.trim();
			if (!name) return;
			const color = DEFAULT_COLORS[state.players.length % DEFAULT_COLORS.length];
			state.players.push({ id: `p_${Date.now()}`, name, color, active: true });
			input.value = '';
			saveAndBroadcast();
		});

		document.getElementById('btn-new-game').addEventListener('click', () => {
			resetGame();
			document.getElementById('modal-setup').close();
		});

		document.getElementById('btn-restart-from-podium').addEventListener('click', () => {
			resetGame();
			document.getElementById('modal-podium').close();
		});

		document.getElementById('btn-host-game').addEventListener('click', hostGame);
		document.getElementById('form-join-game').addEventListener('submit', (e) => {
			e.preventDefault();
			const code = document.getElementById('join-code-input').value;
			joinGame(code);
		});
	}

	// Initialisation
	bindEvents();
	render();
})();