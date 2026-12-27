import { SUITS, DECK, cardValue, calculateRound, describeRoundResult } from "./rules.js";
import { sortedMemoDeck, countTrumpCardsRemaining } from "./memo.js";
import { createInitialState, loadState, saveState } from "./storage.js";

const state = loadState();
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const teamColors = ["#27765b", "#8a5c0b"];
let editingRoundId = null;
let toastTimer;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function persist() {
  if (!saveState(state)) toast("Impossible d’enregistrer la partie sur cet appareil.");
}

function toast(message) {
  const node = $("#toast");
  node.textContent = message;
  node.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.remove("visible"), 2300);
}

function createSuitIcon(symbol) {
  const paths = {
    "♠": '<path d="M12 2C9 6 3 9 3 14a5 5 0 0 0 9 3v4H9v2h6v-2h-3v-4a5 5 0 0 0 9-3c0-5-6-8-9-12Z"/>',
    "♥": '<path d="M12 21S2 14 2 8a5 5 0 0 1 10-2 5 5 0 0 1 10 2c0 6-10 13-10 13Z"/>',
    "♦": '<path d="M12 1 22 12 12 23 2 12 12 1Z"/>',
    "♣": '<path d="M12 2a4 4 0 0 0-3.4 6.1A5 5 0 1 0 12 17v4H9v2h6v-2h-3v-4a5 5 0 1 0 3.4-8.9A4 4 0 0 0 12 2Z"/>'
  };
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("suit-mark");
  svg.innerHTML = paths[symbol];
  return svg;
}

function teamNames() {
  return state.settings.teams.map((name, index) => name.trim() || `Équipe ${index + 1}`);
}

function defaultPoints(taker) {
  return taker === 0 ? [82, 70] : [70, 82];
}

function newRound() {
  const taker = state.dealer;
  return {
    taker,
    trump: "♠",
    mode: state.settings.entryMode,
    points: defaultPoints(taker),
    autoComplement: true,
    takerCards: {},
    lastTrick: taker,
    beloteOwner: null,
    capot: false,
    capotWinner: taker
  };
}

function getTotals() {
  return state.rounds.reduce((totals, round) => {
    totals[0] += Number(round.scores?.[0]) || 0;
    totals[1] += Number(round.scores?.[1]) || 0;
    return totals;
  }, [0, 0]);
}

function renderScore() {
  const totals = getTotals();
  const goal = Math.max(100, Number(state.settings.target) || 1000);
  const lead = totals[0] === totals[1] ? -1 : (totals[0] > totals[1] ? 0 : 1);
  const scoreboard = $("#scoreboard");
  scoreboard.replaceChildren();

  totals.forEach((total, index) => {
    const card = document.createElement("article");
    card.className = `team-score${lead === index ? " leading" : ""}`;
    card.style.setProperty("--team-color", teamColors[index]);
    const name = document.createElement("span");
    name.className = "team-name";
    name.textContent = teamNames()[index];
    const amount = document.createElement("strong");
    amount.className = "team-total";
    amount.textContent = total.toLocaleString("fr-FR");
    const progress = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    progress.setAttribute("class", "team-progress");
    progress.setAttribute("viewBox", "0 0 100 4");
    progress.setAttribute("preserveAspectRatio", "none");
    progress.setAttribute("role", "progressbar");
    progress.setAttribute("aria-label", `Progression de ${teamNames()[index]}`);
    progress.setAttribute("aria-valuemin", "0");
    progress.setAttribute("aria-valuemax", String(goal));
    progress.setAttribute("aria-valuenow", String(total));
    const background = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    background.setAttribute("width", "100");
    background.setAttribute("height", "4");
    background.setAttribute("rx", "2");
    background.setAttribute("fill", "var(--line)");
    const fill = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    fill.setAttribute("width", String(Math.min(100, Math.max(0, total / goal * 100))));
    fill.setAttribute("height", "4");
    fill.setAttribute("rx", "2");
    fill.setAttribute("fill", teamColors[index]);
    progress.append(background, fill);
    const goalLabel = document.createElement("div");
    goalLabel.className = "team-target";
    goalLabel.textContent = `sur ${goal.toLocaleString("fr-FR")} pts`;
    card.append(name);
    if (lead === index) {
      const crown = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      crown.setAttribute("viewBox", "0 0 24 24");
      crown.setAttribute("width", "17");
      crown.setAttribute("height", "17");
      crown.setAttribute("aria-label", "En tête");
      crown.innerHTML = '<path fill="currentColor" d="m3 8 4 3 5-6 5 6 4-3-2 10H5L3 8Zm3 12h12v2H6z"/>';
      crown.style.cssText = "position:absolute;right:15px;top:17px;color:var(--gold)";
      card.append(crown);
    }
    card.append(amount, progress, goalLabel);
    scoreboard.append(card);
  });

  $("#goal-input").value = String(goal);
  $("#round-count").textContent = String(state.rounds.length);
  const dealer = teamNames()[state.dealer];
  const nextDealer = teamNames()[1 - state.dealer];
  $("#dealer-note").innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="currentColor" d="m3 8 4 3 5-6 5 6 4-3-2 10H5L3 8Zm3 12h12v2H6z"/></svg><span>Donneur : <strong>${escapeHtml(dealer)}</strong></span><svg class="rotation-arrow" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5m8-3a6 6 0 0 0-10-2L4 9m16 6-3 2a6 6 0 0 1-10-2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Ensuite : <strong>${escapeHtml(nextDealer)}</strong></span>`;
  $("#start-label").textContent = state.activeRound
    ? (editingRoundId ? "Reprendre la modification" : "Reprendre la manche")
    : "Démarrer une manche";
  $("#game-message").textContent = totals.some((total) => total >= goal)
    ? `${teamNames()[totals[0] >= goal && totals[0] >= totals[1] ? 0 : 1]} a atteint l’objectif.`
    : "";
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function renderOptionButtons(container, selectedValue, options, onSelect) {
  container.replaceChildren();
  options.forEach(({ value, label }) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.classList.toggle("selected", String(selectedValue) === String(value));
    button.setAttribute("aria-pressed", String(selectedValue) === String(value));
    button.addEventListener("click", () => onSelect(value));
    container.append(button);
  });
}

function renderTakerPicker() {
  const picker = $("#taker-picker");
  picker.replaceChildren();
  teamNames().forEach((name, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = name;
    button.classList.toggle("selected", state.activeRound.taker === index);
    button.setAttribute("aria-pressed", String(state.activeRound.taker === index));
    button.addEventListener("click", () => {
      state.activeRound.taker = index;
      renderRound();
      persist();
    });
    picker.append(button);
  });
}

function renderTrumpPicker() {
  const picker = $("#trump-picker");
  picker.replaceChildren();
  SUITS.forEach((suit) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `suit-button${suit.red ? " red" : ""}${state.activeRound.trump === suit.symbol ? " selected" : ""}`;
    button.append(createSuitIcon(suit.symbol));
    button.setAttribute("aria-label", suit.name);
    button.setAttribute("aria-pressed", String(state.activeRound.trump === suit.symbol));
    button.addEventListener("click", () => {
      state.activeRound.trump = suit.symbol;
      renderRound();
      renderMemo();
      persist();
    });
    picker.append(button);
  });
}

function createCardButton(card, selected, compact = false) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `card-tile${card.red ? " red" : ""}${card.suit === state.activeRound?.trump ? " trump-card" : ""}${selected ? " fallen" : ""}`;
  button.setAttribute("aria-pressed", String(selected));
  button.setAttribute("aria-label", `${card.rank} ${card.suit}, ${cardValue(card, state.activeRound?.trump || "♠")} points${selected ? ", tombée" : ""}`);
  const rank = document.createElement("span");
  rank.className = "card-rank";
  rank.textContent = card.rank;
  const suit = document.createElement("span");
  suit.className = "card-suit";
  suit.append(createSuitIcon(card.suit));
  if (!compact) {
    const value = document.createElement("span");
    value.className = "card-value";
    value.textContent = String(cardValue(card, state.activeRound?.trump || "♠"));
    suit.append(value);
  }
  button.append(rank, suit);
  return button;
}

function renderPointInputs() {
  const container = $("#point-inputs");
  container.replaceChildren();
  teamNames().forEach((name, index) => {
    const label = document.createElement("label");
    label.className = "point-field";
    const caption = document.createElement("span");
    caption.textContent = name;
    const input = document.createElement("input");
    input.type = "number";
    input.min = "0";
    input.step = "1";
    input.inputMode = "numeric";
    input.setAttribute("aria-label", `Points de ${name}`);
    input.value = String(state.activeRound.points[index] ?? 0);
    input.addEventListener("input", () => {
      const value = Number(input.value);
      state.activeRound.points[index] = Number.isFinite(value) ? value : 0;
      if (state.activeRound.autoComplement) {
        state.activeRound.points[1 - index] = 152 - state.activeRound.points[index];
        const pairedInput = container.querySelectorAll("input")[1 - index];
        pairedInput.value = String(state.activeRound.points[1 - index]);
      }
      updateRoundResult();
      persist();
    });
    label.append(caption, input);
    container.append(label);
  });
}

function renderCardEntry() {
  const grid = $("#round-card-grid");
  grid.replaceChildren();
  const selectedIds = Object.keys(state.activeRound.takerCards);
  const selectedPoints = DECK.reduce((value, card) => value + (state.activeRound.takerCards[card.id] ? cardValue(card, state.activeRound.trump) : 0), 0);
  DECK.forEach((card) => {
    const isSelected = Boolean(state.activeRound.takerCards[card.id]);
    const wouldExceedDeckPoints = !isSelected && selectedPoints + cardValue(card, state.activeRound.trump) > 152;
    const button = createCardButton(card, isSelected, true);
    button.disabled = !isSelected && (selectedIds.length >= DECK.length || wouldExceedDeckPoints);
    button.addEventListener("click", () => {
      if (state.activeRound.takerCards[card.id]) {
        delete state.activeRound.takerCards[card.id];
      } else {
        const currentPoints = DECK.reduce((value, deckCard) => value + (state.activeRound.takerCards[deckCard.id] ? cardValue(deckCard, state.activeRound.trump) : 0), 0);
        if (Object.keys(state.activeRound.takerCards).length >= DECK.length || currentPoints + cardValue(card, state.activeRound.trump) > 152) {
          toast("La sélection ne peut pas dépasser les 152 points des cartes.");
          return;
        }
        state.activeRound.takerCards[card.id] = true;
      }
      renderRound();
      persist();
    });
    grid.append(button);
  });
  const sum = DECK.reduce((value, card) => value + (state.activeRound.takerCards[card.id] ? cardValue(card, state.activeRound.trump) : 0), 0);
  const selected = Object.keys(state.activeRound.takerCards).length;
  $("#card-tally").textContent = `${teamNames()[state.activeRound.taker]} : ${sum} / 152 pts de cartes · ${selected} cartes sélectionnées.`;
}

function getRoundResult() {
  return calculateRound(state.activeRound, state.settings, state.reportPot);
}

function updateRoundResult() {
  const result = getRoundResult();
  const resultDescription = describeRoundResult(result, teamNames());
  $("#result-preview").innerHTML = `<strong>${result.scores[0]} — ${result.scores[1]}</strong><br>${escapeHtml(teamNames()[0])} · ${escapeHtml(teamNames()[1])}<br>${escapeHtml(resultDescription)}${result.reportPot > 0 ? `<br>Cagnotte reportée : ${result.reportPot} pts` : ""}`;
  const warning = $("#points-warning");
  const outOfBalance = result.pointTotal !== 162 && !state.activeRound.capot;
  warning.classList.toggle("hidden", !outOfBalance);
  warning.textContent = outOfBalance
    ? `Écart : ${result.pointTotal} points au total, au lieu de 162. La donne reste validable.`
    : "";
}

function renderRound() {
  if (!state.activeRound) return;
  const round = state.activeRound;
  const roundNumber = editingRoundId ? roundsIndex(editingRoundId) + 1 : state.rounds.length + 1;
  $("#round-title").textContent = editingRoundId ? "Modifier une donne" : "Manche en cours";
  $("#round-number").textContent = `Manche ${roundNumber}`;
  const banner = $("#round-banner");
  const suit = SUITS.find((entry) => entry.symbol === round.trump);
  banner.replaceChildren();
  const label = document.createElement("strong");
  label.textContent = `Atout ${suit.name} · Preneur : ${teamNames()[round.taker]}`;
  const symbol = document.createElement("span");
  symbol.className = `trump-symbol${suit.red ? " red" : ""}`;
  symbol.append(createSuitIcon(suit.symbol));
  banner.append(label, symbol);

  renderTakerPicker();
  renderTrumpPicker();
  $$(".entry-mode button").forEach((button) => {
    const selected = button.dataset.mode === round.mode;
    button.classList.toggle("selected", selected);
    button.setAttribute("aria-selected", String(selected));
  });
  const trumpName = suit.name;
  $("#entry-hint").textContent = round.mode === "points"
    ? "Saisissez les points de cartes de chaque camp (base : 152). Le dix de der est ajouté séparément."
    : `Sélectionnez les cartes du camp preneur. Les valeurs sont calculées selon l’atout ${trumpName}.`;
  $("#auto-complement").checked = Boolean(round.autoComplement);
  $("#auto-complement").closest("label").classList.toggle("hidden", round.mode !== "points");
  $("#point-inputs").classList.toggle("hidden", round.mode !== "points");
  $("#card-entry").classList.toggle("hidden", round.mode !== "cartes_plis");
  renderPointInputs();
  renderCardEntry();

  renderOptionButtons($("#last-trick-buttons"), round.lastTrick, teamNames().map((name, index) => ({ value: index, label: name })), (value) => {
    round.lastTrick = value;
    renderRound();
    persist();
  });
  renderOptionButtons($("#belote-owner-buttons"), round.beloteOwner, [
    { value: null, label: "Aucun" },
    ...teamNames().map((name, index) => ({ value: index, label: name }))
  ], (value) => {
    round.beloteOwner = value;
    renderRound();
    persist();
  });
  $("#capot-toggle").setAttribute("aria-pressed", String(Boolean(round.capot)));
  $("#capot-toggle").classList.toggle("selected", Boolean(round.capot));
  $("#capot-winner-wrap").classList.toggle("hidden", !round.capot);
  renderOptionButtons($("#capot-winner-buttons"), round.capotWinner, teamNames().map((name, index) => ({ value: index, label: name })), (value) => {
    round.capotWinner = value;
    renderRound();
    persist();
  });
  $("#validate-round").textContent = editingRoundId ? "Enregistrer la modification" : "Valider la donne";
  updateRoundResult();
}

function renderMemo() {
  const trump = state.activeRound?.trump || "♠";
  const remaining = countTrumpCardsRemaining(trump, state.fallenCards);
  const suitName = SUITS.find((suit) => suit.symbol === trump).name;
  $("#memo-trump-note").textContent = state.activeRound
    ? `Atout synchronisé avec la manche en cours : ${suitName}.`
    : `Choisissez l’atout de la prochaine donne dans la vue Manche. Affichage actuel : ${suitName}.`;
  $("#trump-remaining").textContent = String(remaining);
  $("#trump-progress").setAttribute("aria-valuenow", String(remaining));
  $("#trump-progress-fill").setAttribute("width", String(remaining / 8 * 100));
  const kingId = `R-${trump}`;
  const queenId = `D-${trump}`;
  $("#queen-jack-note").textContent = state.fallenCards.includes(kingId) && state.fallenCards.includes(queenId)
    ? "Le Roi et la Dame d’atout sont marqués comme tombés."
    : `Repère : ${state.fallenCards.includes(kingId) ? "Roi" : "R"} et ${state.fallenCards.includes(queenId) ? "Dame" : "D"} d’atout.`;
  const grid = $("#memo-card-grid");
  grid.replaceChildren();
  sortedMemoDeck(trump).forEach((card) => {
    const fallen = state.fallenCards.includes(card.id);
    const button = createCardButton(card, fallen);
    button.setAttribute("aria-label", `${card.rank} ${card.suit}, ${cardValue(card, trump)} points${fallen ? ", tombée" : ""}`);
    button.addEventListener("click", () => {
      if (fallen) state.fallenCards = state.fallenCards.filter((id) => id !== card.id);
      else state.fallenCards.push(card.id);
      renderMemo();
      persist();
    });
    grid.append(button);
  });
}

function formatDate(timestamp) {
  return new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(timestamp));
}

function roundBadges(round) {
  const badges = [];
  if (round.result.beloteOwner !== null) badges.push(["Belote", false]);
  if (round.result.capot) badges.push(["Capot", false]);
  if (round.result.inside && !round.result.dispute && !round.result.capot) badges.push(["Dedans", true]);
  if (round.result.dispute) badges.push(["Litige", true]);
  if (round.result.dispute && round.settings.disputeRule === "report") badges.push(["Report", true]);
  return badges;
}

function renderHistory() {
  const list = $("#history-list");
  list.replaceChildren();
  $("#history-empty").classList.toggle("hidden", state.rounds.length > 0);
  $("#undo-round").disabled = state.rounds.length === 0;
  $("#undo-round").style.opacity = state.rounds.length ? "1" : ".5";

  [...state.rounds].reverse().forEach((round) => {
    const entry = document.createElement("article");
    entry.className = "history-entry";
    const top = document.createElement("div");
    top.className = "history-top";
    const meta = document.createElement("span");
    meta.className = "history-meta";
    meta.textContent = `Donne ${roundsIndex(round.id) + 1} · ${formatDate(round.createdAt)} · Donneur : ${round.teamNames[round.dealer]}`;
    const trump = document.createElement("strong");
    trump.className = `history-trump${["♥", "♦"].includes(round.trump) ? " red" : ""}`;
    trump.append(createSuitIcon(round.trump));
    top.append(meta, trump);

    const scoreLine = document.createElement("div");
    scoreLine.className = "history-scores";
    [0, 1].forEach((team) => {
      const score = document.createElement("span");
      score.textContent = `${round.scores[team]} · ${round.teamNames[team]}`;
      scoreLine.append(score);
      if (team === 0) {
        const separator = document.createElement("em");
        separator.textContent = "—";
        scoreLine.append(separator);
      }
    });
    const badges = document.createElement("div");
    badges.className = "badges";
    roundBadges(round).forEach(([text, warning]) => {
      const badge = document.createElement("span");
      badge.className = `badge${warning ? " warning-badge" : ""}`;
      if (text === "Dedans") {
        const icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        icon.setAttribute("viewBox", "0 0 16 16");
        icon.setAttribute("aria-hidden", "true");
        icon.innerHTML = '<path d="M8 2v10m-4-4 4 4 4-4"/>';
        badge.append(icon);
      }
      badge.append(document.createTextNode(text));
      badges.append(badge);
    });
    const actions = document.createElement("div");
    actions.className = "history-actions";
    const edit = document.createElement("button");
    edit.className = "small-button";
    edit.type = "button";
    edit.textContent = "Modifier";
    edit.addEventListener("click", () => editRound(round.id));
    actions.append(edit);
    entry.append(top, scoreLine, badges, actions);
    list.append(entry);
  });
}

function roundsIndex(id) {
  return state.rounds.findIndex((round) => round.id === id);
}

function recalculateHistory() {
  let pot = 0;
  state.rounds.forEach((round) => {
    const result = calculateRound(round.input, round.settings, pot);
    round.result = result;
    round.scores = result.scores;
    round.reportPotBefore = pot;
    pot = result.reportPot;
  });
  state.reportPot = pot;
}

function editRound(id) {
  const round = state.rounds.find((entry) => entry.id === id);
  if (!round) return;
  editingRoundId = id;
  state.activeRound = clone(round.input);
  persist();
  navigate("round");
}

function validateRound() {
  if (!state.activeRound) return;
  const input = clone(state.activeRound);
  const inputResult = calculateRound(input, state.settings, state.reportPot);
  const oldIndex = editingRoundId ? roundsIndex(editingRoundId) : -1;
  const existing = oldIndex >= 0 ? state.rounds[oldIndex] : null;
  const entry = {
    id: existing?.id || `deal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: existing?.createdAt || Date.now(),
    dealer: existing?.dealer ?? state.dealer,
    teamNames: existing?.teamNames || teamNames(),
    taker: input.taker,
    trump: input.trump,
    mode: input.mode,
    input,
    settings: clone(state.settings),
    scores: inputResult.scores,
    result: inputResult,
    reportPotBefore: state.reportPot
  };

  if (existing) state.rounds[oldIndex] = entry;
  else state.rounds.push(entry);
  recalculateHistory();
  if (!existing) state.dealer = (state.dealer + 1) % 2;
  state.activeRound = null;
  state.fallenCards = [];
  editingRoundId = null;
  persist();
  renderAll();
  navigate("score");
  toast(existing ? "Donne recalculée et enregistrée." : "Donne validée, donneur tourné.");
}

function undoLastRound() {
  if (!state.rounds.length) return;
  const last = state.rounds.pop();
  state.dealer = last.dealer;
  recalculateHistory();
  persist();
  renderAll();
  toast("Dernière donne annulée.");
}

function navigate(viewName) {
  $$(".view").forEach((view) => view.classList.toggle("active", view.id === `view-${viewName}`));
  $$(".nav-item").forEach((button) => {
    const active = button.dataset.view === viewName;
    button.classList.toggle("active", active);
    if (active) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });
  if (viewName === "round" && !state.activeRound) {
    state.activeRound = newRound();
    editingRoundId = null;
    persist();
  }
  if (viewName === "round") renderRound();
  if (viewName === "memo") renderMemo();
  if (viewName === "history") renderHistory();
  if (viewName === "score") renderScore();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderSettings() {
  $("#team-0").value = state.settings.teams[0] || "";
  $("#team-1").value = state.settings.teams[1] || "";
  $("#game-mode").value = state.settings.gameMode;
  $("#dispute-rule").value = state.settings.disputeRule;
  $("#belote-rule").value = state.settings.beloteRule;
  $("#capot-bonus").value = String(state.settings.capotBonus);
}

function renderAll() {
  renderScore();
  renderHistory();
  renderSettings();
  renderMemo();
  if (state.activeRound) renderRound();
}

function bindEvents() {
  $$(".nav-item").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.view)));
  $("#start-round").addEventListener("click", () => {
    if (!state.activeRound) {
      state.activeRound = newRound();
      editingRoundId = null;
      persist();
    }
    navigate("round");
  });
  $("#goal-input").addEventListener("change", (event) => {
    state.settings.target = Math.max(100, Number(event.currentTarget.value) || 1000);
    persist();
    renderScore();
  });
  $("#start-new-game").addEventListener("click", () => {
    const hasGameData = state.rounds.length > 0 || state.activeRound !== null || state.reportPot > 0 || state.fallenCards.length > 0;
    if (hasGameData && !window.confirm("Commencer une nouvelle partie ? Les manches et le mémo de cartes de la partie actuelle seront effacés.")) return;
    state.rounds = [];
    state.activeRound = null;
    state.reportPot = 0;
    state.fallenCards = [];
    editingRoundId = null;
    persist();
    renderAll();
    navigate("score");
    toast("Nouvelle partie prête.");
  });

  $$(".entry-mode button").forEach((button) => button.addEventListener("click", () => {
    if (!state.activeRound) return;
    state.activeRound.mode = button.dataset.mode;
    state.settings.entryMode = button.dataset.mode;
    renderRound();
    persist();
  }));
  $("#auto-complement").addEventListener("change", (event) => {
    state.activeRound.autoComplement = event.currentTarget.checked;
    renderRound();
    persist();
  });
  $("#capot-toggle").addEventListener("click", () => {
    state.activeRound.capot = !state.activeRound.capot;
    renderRound();
    persist();
  });
  $("#validate-round").addEventListener("click", validateRound);
  $("#cancel-round").addEventListener("click", () => {
    state.activeRound = null;
    editingRoundId = null;
    persist();
    navigate("score");
  });
  $("#reset-memo").addEventListener("click", () => {
    state.fallenCards = [];
    renderMemo();
    persist();
    toast("Mémo réinitialisé.");
  });
  $("#undo-round").addEventListener("click", undoLastRound);

  ["team-0", "team-1"].forEach((id, index) => {
    $(`#${id}`).addEventListener("change", (event) => {
      state.settings.teams[index] = event.currentTarget.value.trim() || `Équipe ${index + 1}`;
      persist();
      renderAll();
    });
  });
  $("#game-mode").addEventListener("change", (event) => {
    state.settings.gameMode = event.currentTarget.value;
    persist();
  });
  $("#dispute-rule").addEventListener("change", (event) => {
    state.settings.disputeRule = event.currentTarget.value;
    persist();
  });
  $("#belote-rule").addEventListener("change", (event) => {
    state.settings.beloteRule = event.currentTarget.value;
    persist();
  });
  $("#capot-bonus").addEventListener("change", (event) => {
    state.settings.capotBonus = Number(event.currentTarget.value);
    persist();
  });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    window.deferredInstallPrompt = event;
  });
  if ("serviceWorker" in navigator) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("./sw.js", { scope: "./" })
        .catch((error) => {
          console.error("Échec de l’enregistrement du service worker.", error);
          toast("Le mode hors ligne n’a pas pu être activé.");
        });
    });
  }
}

function restoreCurrentView() {
  renderAll();
  if (state.activeRound) {
    navigate("round");
    $("#start-label").textContent = editingRoundId ? "Reprendre la modification" : "Reprendre la manche";
  } else {
    navigate("score");
  }
}

bindEvents();
restoreCurrentView();
