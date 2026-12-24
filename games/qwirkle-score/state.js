export const STORAGE_KEY = 'qwirkle_pwa_state_v2';

export const DEFAULT_COLORS = [
	'#ef4444',
	'#3b82f6',
	'#10b981',
	'#f59e0b',
	'#a855f7',
	'#06b6d4',
];

const MAX_PLAYERS = 12;
const MAX_ROUNDS = 500;
const MAX_HISTORY_GAMES = 50;
const MAX_SCORE = 999;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function isSafeKey(key) {
	return (
		typeof key === 'string' &&
		key.length > 0 &&
		key.length <= 32 &&
		key !== '__proto__' &&
		key !== 'constructor' &&
		key !== 'prototype'
	);
}

function clampScore(value) {
	const num = Number(value);
	if (!Number.isFinite(num)) return 0;
	return Math.min(MAX_SCORE, Math.max(0, Math.trunc(num)));
}

function sanitizeColor(color, fallback) {
	return typeof color === 'string' && HEX_COLOR_RE.test(color) ? color : fallback;
}

function sanitizePlayer(raw, idx) {
	if (!raw || typeof raw !== 'object') return null;
	const fallbackColor = DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
	const id = isSafeKey(raw.id) ? raw.id : `p_${idx + 1}`;
	const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 20) : '';
	return {
		id,
		name: name || `Joueur ${idx + 1}`,
		color: sanitizeColor(raw.color, fallbackColor),
		active: Boolean(raw.active),
	};
}

function sanitizeRounds(rawRounds, allowedPlayerIds) {
	if (!Array.isArray(rawRounds)) return [];
	return rawRounds.slice(0, MAX_ROUNDS).map((round) => {
		const clean = {};
		if (!round || typeof round !== 'object') return clean;
		for (const [k, v] of Object.entries(round)) {
			if (!isSafeKey(k)) continue;
			if (allowedPlayerIds && !allowedPlayerIds.has(k)) continue;
			clean[k] = clampScore(v);
		}
		return clean;
	});
}

export function defaultState() {
	return {
		players: [
			{ id: 'p1', name: 'Joueur 1', color: DEFAULT_COLORS[0], active: true },
			{ id: 'p2', name: 'Joueur 2', color: DEFAULT_COLORS[1], active: true },
			{ id: 'p3', name: 'Joueur 3', color: DEFAULT_COLORS[2], active: true },
		],
		rounds: [],
		activePlayerIndex: 0,
		history: [],
		lastFinishedGameId: null,
	};
}

export function normalizeState(rawState) {
	const base = defaultState();
	if (!rawState || typeof rawState !== 'object') return base;

	const rawPlayers = Array.isArray(rawState.players)
		? rawState.players.slice(0, MAX_PLAYERS)
		: base.players;
	const players = rawPlayers.map(sanitizePlayer).filter(Boolean);
	if (players.length === 0) players.push(...base.players);

	const playerIds = new Set(players.map((p) => p.id));
	const rounds = sanitizeRounds(rawState.rounds, playerIds);

	const activeCount = players.filter((p) => p.active).length;
	const rawIdx = Number.isInteger(rawState.activePlayerIndex) ? rawState.activePlayerIndex : 0;
	const activePlayerIndex =
		activeCount > 0 ? ((rawIdx % activeCount) + activeCount) % activeCount : 0;

	const history = Array.isArray(rawState.history)
		? rawState.history
			.slice(0, MAX_HISTORY_GAMES)
			.map((entry, gIdx) => {
				if (!entry || typeof entry !== 'object') return null;
				const standings = Array.isArray(entry.standings)
					? entry.standings.slice(0, MAX_PLAYERS).map((s, sIdx) => ({
						id: isSafeKey(s?.id) ? s.id : `p_${sIdx + 1}`,
						name:
							typeof s?.name === 'string'
								? s.name.trim().slice(0, 20) || `Joueur ${sIdx + 1}`
								: `Joueur ${sIdx + 1}`,
						color: sanitizeColor(s?.color, DEFAULT_COLORS[sIdx % DEFAULT_COLORS.length]),
						total: clampScore(s?.total),
					}))
					: [];
				const entryIds = new Set(standings.map((s) => s.id));
				const entryRounds = sanitizeRounds(entry.rounds, entryIds.size ? entryIds : null);
				const ts = Date.parse(entry.playedAt);
				return {
					id:
						typeof entry.id === 'string' && /^g_[a-zA-Z0-9_-]{1,32}$/.test(entry.id)
							? entry.id
							: `g_${gIdx}`,
					playedAt: Number.isFinite(ts) ? new Date(ts).toISOString() : new Date(0).toISOString(),
					roundsCount: entryRounds.length,
					standings,
					rounds: entryRounds,
				};
			})
			.filter(Boolean)
		: [];

	const lastFinishedGameId =
		typeof rawState.lastFinishedGameId === 'string' &&
		/^g_[a-zA-Z0-9_-]{1,32}$/.test(rawState.lastFinishedGameId)
			? rawState.lastFinishedGameId
			: null;

	return { players, rounds, activePlayerIndex, history, lastFinishedGameId };
}

export function loadState() {
	try {
		const raw = localStorage.getItem(STORAGE_KEY);
		return raw ? normalizeState(JSON.parse(raw)) : defaultState();
	} catch {
		return defaultState();
	}
}

export function saveState(state) {
	localStorage.setItem(STORAGE_KEY, JSON.stringify(normalizeState(state)));
}

export function getActivePlayers(state) {
	return state.players.filter((p) => p.active);
}

export function getPlayerTotal(state, playerId) {
	return state.rounds.reduce((sum, round) => sum + (Number(round[playerId]) || 0), 0);
}

export function getPlayerColor(player, index = 0) {
	return sanitizeColor(player.color, DEFAULT_COLORS[index % DEFAULT_COLORS.length]);
}

export function buildStandings(state) {
	return getActivePlayers(state)
		.map((p, idx) => ({
			id: p.id,
			name: p.name,
			color: getPlayerColor(p, idx),
			total: getPlayerTotal(state, p.id),
		}))
		.sort((a, b) => b.total - a.total);
}

export function archiveCurrentGame(state) {
	if (!state.rounds.length) return state.history || [];
	const standings = buildStandings(state);
	const entry = {
		id: `g_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
		playedAt: new Date().toISOString(),
		roundsCount: state.rounds.length,
		standings,
		rounds: structuredClone(state.rounds),
	};
	return [entry, ...(state.history || [])].slice(0, MAX_HISTORY_GAMES);
}
