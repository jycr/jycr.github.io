const STORAGE_KEY = "belote-pwa-state-v1";

export const DEFAULT_SETTINGS = Object.freeze({
  teams: ["Équipe 1", "Équipe 2"],
  target: 1000,
  entryMode: "points",
  gameMode: "classique",
  disputeRule: "report",
  beloteRule: "inviolable",
  capotBonus: 90
});

export function createInitialState() {
  return {
    settings: { ...DEFAULT_SETTINGS, teams: [...DEFAULT_SETTINGS.teams] },
    dealer: 0,
    activeRound: null,
    rounds: [],
    reportPot: 0,
    fallenCards: []
  };
}

export function loadState() {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return createInitialState();
    const parsed = JSON.parse(stored);
    const initial = createInitialState();
    const savedSettings = { ...(parsed.settings || {}) };
    const legacyMode = savedSettings.defaultMode;
    delete savedSettings.defaultMode;
    delete savedSettings.theme;
    return {
      ...initial,
      ...parsed,
      settings: {
        ...initial.settings,
        ...savedSettings,
        teams: Array.isArray(savedSettings.teams) ? savedSettings.teams : initial.settings.teams,
        entryMode: ["points", "cartes_plis"].includes(savedSettings.entryMode || legacyMode)
          ? savedSettings.entryMode || legacyMode
          : initial.settings.entryMode
      },
      rounds: Array.isArray(parsed.rounds) ? parsed.rounds : [],
      fallenCards: Array.isArray(parsed.fallenCards) ? parsed.fallenCards : [],
      dealer: parsed.dealer === 1 ? 1 : 0,
      reportPot: Number(parsed.reportPot) || 0
    };
  } catch (error) {
    console.error("Impossible de lire la partie enregistrée.", error);
    return createInitialState();
  }
}

export function saveState(state) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch (error) {
    console.error("Impossible d’enregistrer la partie sur cet appareil.", error);
    return false;
  }
}

export function clearSavedState() {
  localStorage.removeItem(STORAGE_KEY);
}
