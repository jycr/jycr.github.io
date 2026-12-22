import {
	DEFAULT_COLORS,
	archiveCurrentGame,
	buildStandings,
	getActivePlayers,
	loadState,
	normalizeState,
	saveState,
} from './state.js';
import { createRenderer } from './render.js';
import { createPeerSync } from './peer.js';

const SHARE_JOIN_URL_LABEL = "Partager l'invitation";
const COPY_INVITE_CODE_LABEL = 'Copier le code SALON:JETON';
const COPY_JOIN_URL_LABEL = "Copier le lien d'invitation";
const CAN_SHARE = typeof navigator.share === 'function';

let state = loadState();
let currentInput = '';
let currentInviteCode = '';
let currentJoinUrl = '';

const els = {
	topbar: document.querySelector('.topbar'),
	scoreboardSection: document.getElementById('scoreboard-section'),
	scoreboardList: document.getElementById('scoreboard-list'),
	stickyScoreboard: document.getElementById('sticky-scoreboard'),
	stickyScoreboardList: document.getElementById('sticky-scoreboard-list'),
	activePlayerBanner: document.querySelector('.active-player-banner'),
	activePlayerName: document.getElementById('active-player-name'),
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
	syncLog: document.getElementById('sync-log'),
	btnClearSyncLog: document.getElementById('btn-clear-sync-log'),
	btnCopySyncLog: document.getElementById('btn-copy-sync-log'),
	btnDisconnectPeer: document.getElementById('btn-disconnect-peer'),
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

const syncLogLines = [];

function appendSyncLog(message) {
	const time = new Date().toLocaleTimeString('fr-FR', { hour12: false });
	syncLogLines.push(`[${time}] ${message}`);
	if (syncLogLines.length > 16) {
		syncLogLines.shift();
	}
	if (els.syncLog) {
		els.syncLog.textContent = syncLogLines.join('\n');
		els.syncLog.scrollTop = els.syncLog.scrollHeight;
	}
}

function clearSyncLog() {
	syncLogLines.length = 0;
	if (els.syncLog) {
		els.syncLog.textContent = '';
	}
}

function setTopbarMenuOpen(open) {
	els.topbarMenu.classList.toggle('hidden', !open);
	els.btnTopbarMenu.setAttribute('aria-expanded', String(open));
}

function updateShareButtonVisibility(hasSession) {
	els.btnShareJoinUrl.classList.toggle('hidden', !(CAN_SHARE && hasSession));
}

const peerSync = createPeerSync({
	onLog: appendSyncLog,
	onStatus(online, label, message, { activeSession = false } = {}) {
		const dotClass = `status-dot ${online ? 'online' : 'offline'}`;
		els.syncStatusDot.className = dotClass;
		els.menuStatusDot.className = dotClass;
		els.menuSyncStatusDot.className = dotClass;
		els.syncLabel.textContent = label;
		els.menuSyncLabel.textContent = label;
		if (message) els.syncMessage.textContent = message;
		els.btnDisconnectPeer.classList.toggle('hidden', !activeSession);
		if (!activeSession) {
			els.hostInfo.classList.add('hidden');
			els.roomIdDisplay.textContent = '';
			els.roomTokenDisplay.textContent = '';
			currentInviteCode = '';
			currentJoinUrl = '';
			updateShareButtonVisibility(false);
			els.btnShareJoinUrl.textContent = SHARE_JOIN_URL_LABEL;
			els.btnCopyInviteCode.textContent = COPY_INVITE_CODE_LABEL;
			els.btnCopyJoinUrl.textContent = COPY_JOIN_URL_LABEL;
			els.qrcodeContainer.replaceChildren();
			els.qrcodeFullscreenContainer.replaceChildren();
		}
	},
	onRemoteState(incomingState) {
		state = normalizeState(incomingState);
		saveState(state);
		renderer.renderAll(state);
		renderer.renderGamesHistory(state);
	},
});

const renderer = createRenderer(els, tpls, {
	onSelectActivePlayer(idx) {
		state.activePlayerIndex = idx;
		commit();
	},
	onEditRoundScore(roundIdx, playerId, rawValue) {
		const val = parseInt(rawValue, 10);
		state.rounds[roundIdx][playerId] = Number.isNaN(val) ? 0 : Math.max(0, val);
		commit();
	},
	onTogglePlayer(idx, active) {
		state.players[idx].active = active;
		commit();
	},
	onChangeColor(idx, color) {
		state.players[idx].color = color;
		commit();
	},
	onRenamePlayer(idx, inputEl) {
		const updated = inputEl.value.trim();
		if (updated) {
			state.players[idx].name = updated;
			commit();
		} else {
			inputEl.value = state.players[idx].name;
		}
	},
	onMovePlayer(idx, delta) {
		const target = idx + delta;
		if (target < 0 || target >= state.players.length) return;
		[state.players[idx], state.players[target]] = [state.players[target], state.players[idx]];
		commit();
	},
	onDeletePlayer(idx) {
		state.players.splice(idx, 1);
		commit();
	},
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

function updateScoreInputDisplay() {
	els.scoreInput.value = currentInput;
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
	updateScoreInputDisplay();
	commit();
}

function submitCurrentScore() {
	const points = parseInt(currentInput || '0', 10);
	recordScore(points);
}

function skipCurrentTurn() {
	recordScore(0);
}

function finishAndArchiveGame({ openPodium = false } = {}) {
	const snapshotStandings = buildStandings(state);

	if (state.rounds.length > 0) {
		state.history = archiveCurrentGame(state);
	}

	state.rounds = [];
	state.activePlayerIndex = 0;
	currentInput = '';
	updateScoreInputDisplay();
	commit();

	if (openPodium) {
		renderer.renderPodium(snapshotStandings);
		document.getElementById('modal-podium').showModal();
	}
}

function initStickyScoreboardObserver() {
	if (!els.scoreboardSection || !els.stickyScoreboard) {
		return;
	}

	const updateStickyVisibility = () => {
		const topbarHeight = els.topbar ? els.topbar.getBoundingClientRect().height : 54;
		const rect = els.scoreboardSection.getBoundingClientRect();
		const shouldShowSticky = rect.top <= topbarHeight;
		const wasHidden = els.stickyScoreboard.classList.contains('hidden');
		els.stickyScoreboard.classList.toggle('hidden', !shouldShowSticky);

		if (shouldShowSticky && wasHidden) {
			const activePill = els.stickyScoreboardList.querySelector('.sticky-score-pill.active');
			activePill?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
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

	const joinInput = document.getElementById('join-code-input');
	if (joinInput) joinInput.value = rawInvite;

	const cleanUrl = new URL('./', window.location.href);
	window.history.replaceState(null, '', cleanUrl.pathname);

	document.getElementById('modal-sync').showModal();
	peerSync.joinGame(rawInvite, () => state);
}

function openSyncModal() {
	setTopbarMenuOpen(false);
	document.getElementById('modal-sync').showModal();
}

function openGamesHistoryModal() {
	setTopbarMenuOpen(false);
	renderer.renderGamesHistory(state);
	document.getElementById('modal-games-history').showModal();
}

function openSetupModal() {
	setTopbarMenuOpen(false);
	document.getElementById('modal-setup').showModal();
}

async function copyTextToClipboard(text) {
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

function bindCopyButton(button, getValue, defaultLabel, copiedLabel) {
	let resetTimer = null;
	button.addEventListener('click', async () => {
		const value = getValue();
		if (!value) return;
		if (resetTimer) window.clearTimeout(resetTimer);
		try {
			await copyTextToClipboard(value);
			button.textContent = copiedLabel;
		} catch {
			button.textContent = 'Copie impossible';
		}
		resetTimer = window.setTimeout(() => {
			button.textContent = defaultLabel;
		}, 1800);
	});
}

function bindShareButton(button) {
	if (!CAN_SHARE) {
		button.classList.add('hidden');
		return;
	}

	let resetTimer = null;
	button.addEventListener('click', async () => {
		if (!currentJoinUrl) return;
		if (resetTimer) window.clearTimeout(resetTimer);

		const shareData = {
			title: 'Qwirkle Score',
			text: currentInviteCode
				? `Rejoins ma partie Qwirkle (code ${currentInviteCode}) :`
				: 'Rejoins ma partie Qwirkle :',
			url: currentJoinUrl,
		};

		try {
			await navigator.share(shareData);
			button.textContent = 'Partagé ✓';
		} catch (err) {
			if (err?.name === 'AbortError') return;
			try {
				await copyTextToClipboard(currentJoinUrl);
				button.textContent = 'Lien copié ✓';
			} catch {
				button.textContent = 'Partage impossible';
			}
		}

		resetTimer = window.setTimeout(() => {
			button.textContent = SHARE_JOIN_URL_LABEL;
		}, 1800);
	});
}

function buildSvgQrCode(text) {
	const scratch = document.createElement('div');
	const instance = new window.QRCode(scratch, {
		text,
		width: 256,
		height: 256,
		correctLevel: window.QRCode.CorrectLevel.M,
	});

	const qr = instance._oQRCode || instance._htOption?.qr;
	const modules = qr?.modules;
	const count = qr?.moduleCount;

	if (!modules || !count) {
		return scratch;
	}

	const quietZone = 4;
	const total = count + quietZone * 2;
	const svgNs = 'http://www.w3.org/2000/svg';
	const svg = document.createElementNS(svgNs, 'svg');
	svg.setAttribute('viewBox', `0 0 ${total} ${total}`);
	svg.setAttribute('shape-rendering', 'crispEdges');
	svg.setAttribute('role', 'img');
	svg.setAttribute('aria-label', 'QR Code de synchronisation');

	const bg = document.createElementNS(svgNs, 'rect');
	bg.setAttribute('x', '0');
	bg.setAttribute('y', '0');
	bg.setAttribute('width', String(total));
	bg.setAttribute('height', String(total));
	bg.setAttribute('fill', '#ffffff');
	svg.appendChild(bg);

	const pathParts = [];
	for (let row = 0; row < count; row++) {
		let col = 0;
		while (col < count) {
			if (!modules[row][col]) {
				col++;
				continue;
			}
			const startCol = col;
			while (col < count && modules[row][col]) {
				col++;
			}
			pathParts.push(
				`M${startCol + quietZone} ${row + quietZone}h${col - startCol}v1h-${col - startCol}z`
			);
		}
	}

	const path = document.createElementNS(svgNs, 'path');
	path.setAttribute('d', pathParts.join(''));
	path.setAttribute('fill', '#0f172a');
	svg.appendChild(path);

	return svg;
}

function renderQrCodeSvg(text) {
	const svg = buildSvgQrCode(text);
	els.qrcodeContainer.replaceChildren(svg);
}

function openQrFullscreen() {
	const currentSvg = els.qrcodeContainer.firstElementChild;
	if (!currentSvg) return;
	els.qrcodeFullscreenContainer.replaceChildren(currentSvg.cloneNode(true));
	els.modalQrFullscreen.showModal();
}

function bindEvents() {
	document.addEventListener('securitypolicyviolation', (e) => {
		appendSyncLog(`CSP ${e.violatedDirective} : ${e.blockedURI || '(inline/eval)'}`);
	});

	els.btnTopbarMenu.addEventListener('click', (e) => {
		e.stopPropagation();
		const isOpen = !els.topbarMenu.classList.contains('hidden');
		setTopbarMenuOpen(!isOpen);
	});

	document.addEventListener('click', (e) => {
		if (!els.topbarMenu.classList.contains('hidden') && !e.target.closest('.topbar-menu-wrap')) {
			setTopbarMenuOpen(false);
		}
	});

	document.getElementById('btn-setup').addEventListener('click', openSetupModal);
	document.getElementById('menu-btn-setup').addEventListener('click', openSetupModal);

	document.getElementById('btn-sync').addEventListener('click', openSyncModal);
	document.getElementById('menu-btn-sync').addEventListener('click', openSyncModal);

	document.getElementById('btn-games-history').addEventListener('click', openGamesHistoryModal);
	document.getElementById('menu-btn-games-history').addEventListener('click', openGamesHistoryModal);

	document.getElementById('btn-end-game').addEventListener('click', () => {
		finishAndArchiveGame({ openPodium: true });
	});

	document.querySelectorAll('[data-close]').forEach((btn) => {
		btn.addEventListener('click', () => {
			document.getElementById(btn.dataset.close).close();
		});
	});

	els.btnClearSyncLog.addEventListener('click', clearSyncLog);
	bindCopyButton(
		els.btnCopySyncLog,
		() => syncLogLines.join('\n'),
		'Copier le journal',
		'Journal copié ✓'
	);

	bindShareButton(els.btnShareJoinUrl);
	bindCopyButton(
		els.btnCopyInviteCode,
		() => currentInviteCode,
		COPY_INVITE_CODE_LABEL,
		'Code copié ✓'
	);
	bindCopyButton(
		els.btnCopyJoinUrl,
		() => currentJoinUrl,
		COPY_JOIN_URL_LABEL,
		'Lien copié ✓'
	);

	els.btnQrFullscreen.addEventListener('click', openQrFullscreen);
	els.qrcodeContainer.addEventListener('click', openQrFullscreen);
	els.modalQrFullscreen.addEventListener('click', () => {
		els.modalQrFullscreen.close();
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

	els.btnSkipTurn.addEventListener('click', skipCurrentTurn);
	document.getElementById('btn-submit-score').addEventListener('click', submitCurrentScore);

	document.getElementById('form-add-player').addEventListener('submit', (e) => {
		e.preventDefault();
		const input = document.getElementById('new-player-name');
		const name = input.value.trim();
		if (!name) return;
		const color = DEFAULT_COLORS[state.players.length % DEFAULT_COLORS.length];
		state.players.push({ id: `p_${Date.now()}`, name, color, active: true });
		input.value = '';
		commit();
	});

	document.getElementById('btn-new-game').addEventListener('click', () => {
		finishAndArchiveGame({ openPodium: false });
		document.getElementById('modal-setup').close();
	});

	document.getElementById('btn-restart-from-podium').addEventListener('click', () => {
		document.getElementById('modal-podium').close();
	});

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
				currentInviteCode = invite;
				els.roomIdDisplay.textContent = roomId;
				els.roomTokenDisplay.textContent = `Jeton : ${token}`;
				els.hostInfo.classList.remove('hidden');
				updateShareButtonVisibility(true);
				const joinUrl = new URL('./', window.location.href);
				joinUrl.hash = `join=${encodeURIComponent(invite)}`;
				currentJoinUrl = joinUrl.toString();
				els.btnShareJoinUrl.textContent = SHARE_JOIN_URL_LABEL;
				els.btnCopyInviteCode.textContent = COPY_INVITE_CODE_LABEL;
				els.btnCopyJoinUrl.textContent = COPY_JOIN_URL_LABEL;
				renderQrCodeSvg(currentJoinUrl);
			},
		});
	});

	document.getElementById('form-join-game').addEventListener('submit', (e) => {
		e.preventDefault();
		const code = document.getElementById('join-code-input').value;
		peerSync.joinGame(code, () => state);
	});

	els.btnDisconnectPeer.addEventListener('click', () => {
		peerSync.disconnect();
	});
}

function registerServiceWorker() {
	if ('serviceWorker' in navigator) {
		window.addEventListener('load', () => {
			navigator.serviceWorker.register('./sw.js').catch(() => { });
		});
	}
}

bindEvents();
renderer.renderAll(state);
initStickyScoreboardObserver();
handleJoinFromUrl();
registerServiceWorker();
