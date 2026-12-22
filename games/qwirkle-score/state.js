export const STORAGE_KEY = 'qwirkle_pwa_state_v2';

export const DEFAULT_COLORS = [
	'#ef4444', // Rouge
	'#3b82f6', // Bleu
	'#10b981', // Vert
	'#f59e0b', // Jaune/Orange
	'#a855f7', // Violet
	'#06b6d4', // Cyan
];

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
	};
}

export function normalizeState(rawState) {
	const base = defaultState();
	if (!rawState || typeof rawState !== 'object') return base;

	const players = Array.isArray(rawState.players) ? rawState.players : base.players;
	players.forEach((p, idx) => {
		if (!p.color) p.color = DEFAULT_COLORS[idx % DEFAULT_COLORS.length];
	});

	return {
		players,
		rounds: Array.isArray(rawState.rounds) ? rawState.rounds : [],
		activePlayerIndex: Number.isInteger(rawState.activePlayerIndex) ? rawState.activePlayerIndex : 0,
		history: Array.isArray(rawState.history) ? rawState.history : [],
	};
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
	localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export function getActivePlayers(state) {
	return state.players.filter((p) => p.active);
}

export function getPlayerTotal(state, playerId) {
	return state.rounds.reduce((sum, round) => sum + (Number(round[playerId]) || 0), 0);
}

export function getPlayerColor(player, index = 0) {
	return player.color || DEFAULT_COLORS[index % DEFAULT_COLORS.length];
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
		id: `g_${Date.now()}`,
		playedAt: new Date().toISOString(),
		roundsCount: state.rounds.length,
		standings,
		rounds: structuredClone(state.rounds),
	};

	return [entry, ...(state.history || [])].slice(0, 50);
}
