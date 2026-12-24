import {
	DEFAULT_COLORS, archiveCurrentGame, buildStandings, getActivePlayers,
	loadState, normalizeState, saveState,
} from './state.js';
import { createRenderer } from './render.js';
import { createPeerSync } from './peer.js';
import { buildSvgQrCode } from './qr.js';
import { createSyncUiController } from './sync-ui.js';

let state = loadState();
let currentInput = '';
let syncModalCloseTimer = null;
let guestSessionConnected = false;

const els = {
	topbar: document.querySelector('.topbar'),
	scoreboardSection: document.getElementById('scoreboard-section'),
	scoreboardList: document.getElementById('scoreboard-list'),
	stickyScoreboard: document.getElementById('sticky-scoreboard'),
	stickyScoreboardList: document.getElementById('sticky-scoreboard-list'),
	scoreInput: document.getElementById('score-input'),
	btnSkipTurn: document.getElementById('btn-skip-turn'),
	historyHeadRow: document.getElementById('history-head-row'),
	historyBody: document.getElementById('history-body'),
	setupPlayersList: document.getElementById('setup-players-list'),
	gamesHistoryList: document.getElementById('games-history-list'),
	podiumList: document.getElementById('podium-list'),
	syncStatusDot: document.getElementById('sync-status-dot'),
	syncLabel: document.getElementById('sync-label'),
	menuStatusDot: document.getElementById('menu-status-dot'),
	menuSyncStatusDot: document.getElementById('menu-sync-status-dot'),
	menuSyncLabel: document.getElementById('menu-sync-label'),
	btnTopbarMenu: document.getElementById('btn-topbar-menu'),
	topbarMenu: document.getElementById('topbar-menu'),
	syncMessage: document.getElementById('sync-message'),
	modalSync: document.getElementById('modal-sync'),
	syncLog: document.getElementById('sync-log'),
	btnClearSyncLog: document.getElementById('btn-clear-sync-log'),
	btnCopySyncLog: document.getElementById('btn-copy-sync-log'),
	btnDisconnectPeer: document.getElementById('btn-disconnect-peer'),
	joinCodeInput: document.getElementById('join-code-input'),
	btnScanQr: document.getElementById('btn-scan-qr'),
	qrScanner: document.getElementById('qr-scanner'),
	qrScanVideo: document.getElementById('qr-scan-video'),
	qrScanStatus: document.getElementById('qr-scan-status'),
	btnStopQrScan: document.getElementById('btn-stop-qr-scan'),
	qrCameraSelect: document.getElementById('qr-camera-select'),
	qrCameraQuality: document.getElementById('qr-camera-quality'),
	qrCameraZoom: document.getElementById('qr-camera-zoom'),
	qrCameraZoomStatus: document.getElementById('qr-camera-zoom-status'),
	hostInfo: document.getElementById('host-info'),
	roomIdDisplay: document.getElementById('room-id-display'),
	roomTokenDisplay: document.getElementById('room-token-display'),
	btnShareJoinUrl: document.getElementById('btn-share-join-url'),
	btnCopyInviteCode: document.getElementById('btn-copy-invite-code'),
	btnCopyJoinUrl: document.getElementById('btn-copy-join-url'),
	qrcodeContainer: document.getElementById('qrcode-container'),
	btnQrFullscreen: document.getElementById('btn-qrcode-fullscreen'),
	modalQrFullscreen: document.getElementById('modal-qrcode-fullscreen'),
	qrcodeFullscreenContainer: document.getElementById('qrcode-fullscreen-container'),
	hostConnectionCount: document.getElementById('host-connection-count'),
};

const tpls = {
	scoreCard: document.getElementById('tpl-score-card'),
	stickyScorePill: document.getElementById('tpl-sticky-score-pill'),
	setupPlayerItem: document.getElementById('tpl-setup-player-item'),
	historyTh: document.getElementById('tpl-history-th'),
	historyRow: document.getElementById('tpl-history-row'),
	historyCell: document.getElementById('tpl-history-cell'),
	podiumItem: document.getElementById('tpl-podium-item'),
	gameHistoryItem: document.getElementById('tpl-game-history-item'),
	gameDetailCell: document.getElementById('tpl-game-detail-cell'),
};

const syncUi = createSyncUiController(els, {
	buildSvgQrCode,
	onInviteScanned(inviteCode) {
		els.joinCodeInput.value = inviteCode;
		peerSync.joinGame(inviteCode, () => state);
	},
});

const peerSync = createPeerSync({
	onLog: syncUi.appendLog,
	onPeerCount: syncUi.setConnectedPeerCount,
	onStatus(online, label, message, {
		activeSession = false,
		connectionConfirmed = false,
		isHost = false,
	} = {}) {
		if (isHost || !activeSession) guestSessionConnected = false;
		else if (connectionConfirmed) guestSessionConnected = true;
		const dotClass = `status-dot ${online ? 'online' : 'offline'}`;
		els.syncStatusDot.className = dotClass;
		els.menuStatusDot.className = dotClass;
		els.menuSyncStatusDot.className = dotClass;
		els.syncLabel.textContent = label;
		els.menuSyncLabel.textContent = label;
		if (message) els.syncMessage.textContent = message;
		els.btnDisconnectPeer.classList.toggle('hidden', !activeSession);
		if (!activeSession) syncUi.resetHostInvite();
		if (connectionConfirmed && els.modalSync.open) {
			clearTimeout(syncModalCloseTimer);
			if (isHost) {
				syncModalCloseTimer = setTimeout(() => {
					syncModalCloseTimer = null;
					if (els.modalSync.open && els.syncLabel.textContent === 'Synchronisé') {
						els.modalSync.close();
					}
				}, 5000);
			} else {
				els.modalSync.close();
			}
		} else if (!connectionConfirmed || !online) {
			clearTimeout(syncModalCloseTimer);
			syncModalCloseTimer = null;
		}
	},
	onRemoteState(incomingState) {
		const previousFinishedGameId = state.lastFinishedGameId;
		const hadActiveGame = state.rounds.length > 0;
		state = normalizeState(incomingState);
		saveState(state);
		renderer.renderAll(state);
		renderer.renderGamesHistory(state);
		if (hadActiveGame && state.lastFinishedGameId !== previousFinishedGameId) {
			const finishedGame = state.history.find((game) => game.id === state.lastFinishedGameId);
			if (finishedGame) showPodium(finishedGame.standings);
		}
	},
});

const renderer = createRenderer(els, tpls, {
	onSelectActivePlayer(idx) { state.activePlayerIndex = idx; commit(); },
	onEditRoundScore(roundIdx, playerId, rawValue) {
		const val = parseInt(rawValue, 10);
		state.rounds[roundIdx][playerId] = Number.isNaN(val) ? 0 : Math.max(0, val);
		commit();
	},
	onTogglePlayer(idx, active) { state.players[idx].active = active; commit(); },
	onChangeColor(idx, color) { state.players[idx].color = color; commit(); },
	onRenamePlayer(idx, inputEl) {
		const updated = inputEl.value.trim();
		if (updated) { state.players[idx].name = updated; commit(); }
		else inputEl.value = state.players[idx].name;
	},
	onMovePlayer(idx, delta) {
		const target = idx + delta;
		if (target < 0 || target >= state.players.length) return;
		[state.players[idx], state.players[target]] = [state.players[target], state.players[idx]];
		commit();
	},
	onDeletePlayer(idx) { state.players.splice(idx, 1); commit(); },
	onDeleteArchivedGame(gameId) {
		state.history = (state.history || []).filter((g) => g.id !== gameId);
		commit();
		renderer.renderGamesHistory(state);
	},
});

function commit(broadcast = true) {
	saveState(state);
	renderer.renderAll(state);
	if (broadcast) peerSync.broadcastState(state);
}

function recordScore(points) {
	const activePlayers = getActivePlayers(state);
	if (activePlayers.length === 0) return;
	const player = activePlayers[state.activePlayerIndex];
	let currentRound = state.rounds[state.rounds.length - 1];
	if (!currentRound || currentRound[player.id] !== undefined) {
		currentRound = {};
		state.rounds.push(currentRound);
	}
	currentRound[player.id] = Number.isNaN(points) ? 0 : Math.max(0, points);
	state.activePlayerIndex = (state.activePlayerIndex + 1) % activePlayers.length;
	currentInput = '';
	els.scoreInput.value = '';
	commit();
}

function addEndBonus(playerId) {
	if (!playerId) return;
	if (state.rounds.length === 0) state.rounds.push({});
	let targetRound = null;
	for (let i = state.rounds.length - 1; i >= 0; i -= 1) {
		if (state.rounds[i][playerId] !== undefined) {
			targetRound = state.rounds[i];
			break;
		}
	}
	if (!targetRound) targetRound = state.rounds[state.rounds.length - 1];
	targetRound[playerId] = Math.max(0, (Number(targetRound[playerId]) || 0) + 6);
}

function openEndGameModal() {
	const select = document.getElementById('end-player-select');
	select.replaceChildren();
	const noneOption = document.createElement('option');
	noneOption.value = '';
	noneOption.textContent = 'Personne / fin manuelle';
	select.append(noneOption);
	getActivePlayers(state).forEach((player) => {
		const option = document.createElement('option');
		option.value = player.id;
		option.textContent = player.name;
		select.append(option);
	});
	document.getElementById('modal-end-game').showModal();
}

function finishAndArchiveGame({ openPodium = false, endPlayerId = '' } = {}) {
	addEndBonus(endPlayerId);
	const snapshotStandings = buildStandings(state);
	if (state.rounds.length > 0) state.history = archiveCurrentGame(state);
	if (openPodium && state.rounds.length > 0) {
		state.lastFinishedGameId = state.history[0].id;
	}
	state.rounds = [];
	state.activePlayerIndex = 0;
	currentInput = '';
	els.scoreInput.value = '';
	commit();
	if (openPodium) showPodium(snapshotStandings);
}

function showPodium(standings) {
	renderer.renderPodium(standings);
	const modal = document.getElementById('modal-podium');
	if (!modal.open) modal.showModal();
}

function initStickyScoreboardObserver() {
	if (!els.scoreboardSection || !els.stickyScoreboard) return;
	const updateStickyVisibility = () => {
		const topbarHeight = els.topbar ? els.topbar.getBoundingClientRect().height : 54;
		const rect = els.scoreboardSection.getBoundingClientRect();
		const shouldShowSticky = rect.top <= topbarHeight;
		const wasHidden = els.stickyScoreboard.classList.contains('hidden');
		els.stickyScoreboard.classList.toggle('hidden', !shouldShowSticky);
		if (shouldShowSticky && wasHidden) {
			els.stickyScoreboardList.querySelector('.sticky-score-pill.active')
				?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
		}
	};
	window.addEventListener('scroll', updateStickyVisibility, { passive: true });
	window.addEventListener('resize', updateStickyVisibility, { passive: true });
	updateStickyVisibility();
}

function handleJoinFromUrl() {
	const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
	const queryParams = new URLSearchParams(window.location.search);
	const rawInvite = hashParams.get('join') || queryParams.get('join');
	if (!rawInvite) return;
	document.getElementById('join-code-input').value = rawInvite;
	window.history.replaceState(null, '', new URL('./', window.location.href).pathname);
	document.getElementById('modal-sync').showModal();
	peerSync.joinGame(rawInvite, () => state);
}

function setTopbarMenuOpen(open) {
	els.topbarMenu.classList.toggle('hidden', !open);
	els.btnTopbarMenu.setAttribute('aria-expanded', String(open));
}

function bindEvents() {
	syncUi.bindEvents();
	window.addEventListener('beforeunload', (event) => {
		if (!guestSessionConnected) return;
		event.preventDefault();
		event.returnValue = 'En actualisant, vous risquez de perdre les données de la session.';
	});
	els.modalSync.addEventListener('close', () => {
		clearTimeout(syncModalCloseTimer);
		syncModalCloseTimer = null;
	});
	document.addEventListener('securitypolicyviolation', (e) => {
		syncUi.appendLog(`CSP ${e.violatedDirective} : ${e.blockedURI || '(inline/eval)'}`);
	});
	els.btnTopbarMenu.addEventListener('click', (e) => {
		e.stopPropagation();
		setTopbarMenuOpen(els.topbarMenu.classList.contains('hidden'));
	});
	document.addEventListener('click', (e) => {
		if (!els.topbarMenu.classList.contains('hidden') && !e.target.closest('.topbar-menu-wrap')) {
			setTopbarMenuOpen(false);
		}
	});
	const openModal = (id) => () => { setTopbarMenuOpen(false); document.getElementById(id).showModal(); };
	document.getElementById('btn-setup').addEventListener('click', openModal('modal-setup'));
	document.getElementById('menu-btn-setup').addEventListener('click', openModal('modal-setup'));
	document.getElementById('btn-sync').addEventListener('click', openModal('modal-sync'));
	document.getElementById('menu-btn-sync').addEventListener('click', openModal('modal-sync'));
	document.getElementById('btn-games-history').addEventListener('click', () => {
		setTopbarMenuOpen(false);
		renderer.renderGamesHistory(state);
		document.getElementById('modal-games-history').showModal();
	});
	document.getElementById('menu-btn-games-history').addEventListener('click', () => {
		setTopbarMenuOpen(false);
		renderer.renderGamesHistory(state);
		document.getElementById('modal-games-history').showModal();
	});
	document.getElementById('btn-end-game').addEventListener('click', openEndGameModal);
	document.getElementById('form-end-game').addEventListener('submit', (e) => {
		e.preventDefault();
		const endPlayerId = document.getElementById('end-player-select').value;
		document.getElementById('modal-end-game').close();
		finishAndArchiveGame({ openPodium: true, endPlayerId });
	});
	document.querySelectorAll('[data-close]').forEach((btn) => {
		btn.addEventListener('click', () => document.getElementById(btn.dataset.close).close());
	});
	document.querySelectorAll('.key[data-key]').forEach((btn) => {
		btn.addEventListener('click', () => { currentInput += btn.dataset.key; els.scoreInput.value = currentInput; });
	});
	document.querySelectorAll('.btn-bonus').forEach((btn) => {
		btn.addEventListener('click', () => {
			currentInput = String(parseInt(currentInput || '0', 10) + parseInt(btn.dataset.bonus, 10));
			els.scoreInput.value = currentInput;
		});
	});
	document.getElementById('btn-clear-score').addEventListener('click', () => {
		currentInput = currentInput.slice(0, -1);
		els.scoreInput.value = currentInput;
	});
	els.btnSkipTurn.addEventListener('click', () => recordScore(0));
	document.getElementById('btn-submit-score').addEventListener('click', () => recordScore(parseInt(currentInput || '0', 10)));
	document.getElementById('form-add-player').addEventListener('submit', (e) => {
		e.preventDefault();
		const input = document.getElementById('new-player-name');
		const name = input.value.trim();
		if (!name) return;
		state.players.push({ id: `p_${Date.now()}`, name, color: DEFAULT_COLORS[state.players.length % DEFAULT_COLORS.length], active: true });
		input.value = '';
		commit();
	});
	document.getElementById('btn-new-game').addEventListener('click', () => {
		finishAndArchiveGame({ openPodium: false });
		document.getElementById('modal-setup').close();
	});
	document.getElementById('btn-restart-from-podium').addEventListener('click', () => document.getElementById('modal-podium').close());
	document.getElementById('btn-clear-games-history').addEventListener('click', () => {
		state.history = [];
		commit();
		renderer.renderGamesHistory(state);
	});
	document.getElementById('btn-host-game').addEventListener('click', () => {
		peerSync.startHost({
			getState: () => state,
			onRoomReady({ roomId, token }) {
				const invite = `${roomId}:${token}`;
				const joinUrl = new URL('./', window.location.href);
				joinUrl.hash = `join=${encodeURIComponent(invite)}`;
				syncUi.setHostInvite({ roomId, token, joinUrl: joinUrl.toString() });
			},
		});
	});
	document.getElementById('form-join-game').addEventListener('submit', (e) => {
		e.preventDefault();
		peerSync.joinGame(document.getElementById('join-code-input').value, () => state);
	});
	els.btnDisconnectPeer.addEventListener('click', () => peerSync.disconnect());
}

if ('serviceWorker' in navigator) {
	window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => { }));
}

bindEvents();
renderer.renderAll(state);
initStickyScoreboardObserver();
handleJoinFromUrl();
