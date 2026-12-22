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
