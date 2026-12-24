import {
	buildStandings,
	getActivePlayers,
	getPlayerColor,
	getPlayerTotal,
} from './state.js';

export function createRenderer(els, tpls, callbacks) {
	function renderScoreboard(state) {
		const activePlayers = getActivePlayers(state);
		els.scoreboardList.replaceChildren();
		els.stickyScoreboardList.replaceChildren();

		if (activePlayers.length === 0) {
			return;
		}

		if (state.activePlayerIndex >= activePlayers.length) {
			state.activePlayerIndex = 0;
		}

		const standings = buildStandings(state);
		const leaderScore = standings[0]?.total;
		const mainFrag = document.createDocumentFragment();
		const stickyFrag = document.createDocumentFragment();
		let activePillEl = null;

		activePlayers.forEach((player, idx) => {
			const color = getPlayerColor(player, idx);
			const total = getPlayerTotal(state, player.id);
			const isActive = idx === state.activePlayerIndex;

			// Grande carte (flux normal)
			const clone = tpls.scoreCard.content.cloneNode(true);
			const card = clone.querySelector('.score-card');
			card.style.setProperty('--player-color', color);
			card.setAttribute('aria-pressed', String(isActive));
			if (isActive) card.classList.add('active');
			card.querySelector('.player-order').textContent = `#${idx + 1}`;
			card.querySelector('.player-name-text').textContent = player.name;
			card.querySelector('.leader-emoji').hidden = total !== leaderScore;
			card.querySelector('.player-total').textContent = total;
			card.addEventListener('click', () => callbacks.onSelectActivePlayer(idx));
			mainFrag.appendChild(clone);

			// Pastille compacte (barre sticky au défilement)
			const pillClone = tpls.stickyScorePill.content.cloneNode(true);
			const pill = pillClone.querySelector('.sticky-score-pill');
			pill.style.setProperty('--player-color', color);
			pill.setAttribute('aria-pressed', String(isActive));
			if (isActive) {
				pill.classList.add('active');
				activePillEl = pill;
			}
			pill.querySelector('.sticky-name-text').textContent = player.name;
			pill.querySelector('.leader-emoji').hidden = total !== leaderScore;
			pill.querySelector('.sticky-total').textContent = total;
			pill.addEventListener('click', () => callbacks.onSelectActivePlayer(idx));
			stickyFrag.appendChild(pillClone);
		});

		els.scoreboardList.appendChild(mainFrag);
		els.stickyScoreboardList.appendChild(stickyFrag);

		if (activePillEl && !els.stickyScoreboard.classList.contains('hidden')) {
			activePillEl.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' });
		}
	}

	function renderHistory(state) {
		const activePlayers = getActivePlayers(state);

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
			if (idx === state.activePlayerIndex) thEl.classList.add('active');
			thEl.style.setProperty('--player-color', getPlayerColor(player, idx));
			headFrag.appendChild(th);
		});
		els.historyHeadRow.appendChild(headFrag);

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
					callbacks.onEditRoundScore(roundIdx, player.id, e.target.value);
				});

				tr.appendChild(cellClone);
			});

			bodyFrag.appendChild(rowClone);
		});

		els.historyBody.appendChild(bodyFrag);
	}

	function renderSetupList(state) {
		els.setupPlayersList.replaceChildren();
		const frag = document.createDocumentFragment();

		state.players.forEach((player, idx) => {
			const clone = tpls.setupPlayerItem.content.cloneNode(true);

			const checkbox = clone.querySelector('.js-toggle-player');
			checkbox.checked = player.active;
			checkbox.addEventListener('change', () => callbacks.onTogglePlayer(idx, checkbox.checked));

			const colorInput = clone.querySelector('.js-player-color');
			colorInput.value = getPlayerColor(player, idx);
			colorInput.addEventListener('change', (e) => callbacks.onChangeColor(idx, e.target.value));

			const nameInput = clone.querySelector('.js-player-name-input');
			nameInput.value = player.name;
			nameInput.addEventListener('change', (e) => callbacks.onRenamePlayer(idx, e.target));

			clone.querySelector('.js-move-up').addEventListener('click', () => callbacks.onMovePlayer(idx, -1));
			clone.querySelector('.js-move-down').addEventListener('click', () => callbacks.onMovePlayer(idx, 1));
			clone.querySelector('.js-delete-player').addEventListener('click', () => callbacks.onDeletePlayer(idx));

			frag.appendChild(clone);
		});

		els.setupPlayersList.appendChild(frag);
	}

	function renderPodium(standingsOrState) {
		const ranked = Array.isArray(standingsOrState)
			? standingsOrState
			: buildStandings(standingsOrState);

		els.podiumList.replaceChildren();
		const frag = document.createDocumentFragment();

		let previousScore = null;
		let previousRank = 0;
		const leaderScore = ranked[0]?.total;
		const leaderCount = leaderScore === undefined
			? 0
			: ranked.filter((entry) => entry.total === leaderScore).length;

		ranked.forEach((entry, idx) => {
			const rank = entry.total === previousScore
				? previousRank
				: idx + 1;
			const isTie = idx > 0 && entry.total === previousScore;
			const isLeaderTie = rank === 1 && leaderCount > 1;
			const isLeader = rank === 1;
			const clone = tpls.podiumItem.content.cloneNode(true);
			clone.querySelector('.podium-item').style.setProperty('--player-color', entry.color);
			clone.querySelector('.js-rank').textContent =
				`#${rank}${isTie || isLeaderTie ? ' ex æquo' : ''}`;
			clone.querySelector('.js-name').textContent = isLeader ? `🏆 ${entry.name}` : entry.name;
			clone.querySelector('.js-score').textContent = `${entry.total} pts`;
			frag.appendChild(clone);
			previousScore = entry.total;
			previousRank = rank;
		});

		els.podiumList.appendChild(frag);
	}

	function formatGameDate(isoDate) {
		try {
			return new Intl.DateTimeFormat('fr-FR', {
				dateStyle: 'medium',
				timeStyle: 'short',
			}).format(new Date(isoDate));
		} catch {
			return isoDate;
		}
	}

	function renderGamesHistory(state) {
		els.gamesHistoryList.replaceChildren();
		const games = state.history || [];

		if (games.length === 0) {
			const empty = document.createElement('li');
			empty.className = 'hint text-center';
			empty.textContent = 'Aucune partie archivée pour le moment.';
			els.gamesHistoryList.appendChild(empty);
			return;
		}

		const frag = document.createDocumentFragment();

		games.forEach((game) => {
			const clone = tpls.gameHistoryItem.content.cloneNode(true);

			clone.querySelector('.js-game-date').textContent = formatGameDate(game.playedAt);
			clone.querySelector('.js-game-rounds-count').textContent = `${game.roundsCount} manche(s)`;

			clone.querySelector('.js-delete-game').addEventListener('click', () => {
				callbacks.onDeleteArchivedGame(game.id);
			});

			const scoresBox = clone.querySelector('.js-game-scores');
			game.standings.forEach((entry, idx) => {
				const pill = document.createElement('span');
				pill.className = 'game-score-pill';
				pill.style.setProperty('--player-color', entry.color);
				pill.textContent = `#${idx + 1} ${entry.name} : ${entry.total}`;
				scoresBox.appendChild(pill);
			});

			const headRow = clone.querySelector('.js-detail-head-row');
			const roundTh = tpls.historyTh.content.cloneNode(true);
			roundTh.querySelector('.js-th-text').textContent = '#';
			headRow.appendChild(roundTh);

			game.standings.forEach((entry) => {
				const th = tpls.historyTh.content.cloneNode(true);
				const thEl = th.querySelector('.js-th-text');
				thEl.textContent = entry.name;
				thEl.classList.add('player-th');
				thEl.style.setProperty('--player-color', entry.color);
				headRow.appendChild(th);
			});

			const body = clone.querySelector('.js-detail-body');
			(game.rounds || []).forEach((roundData, rIdx) => {
				const rowClone = tpls.historyRow.content.cloneNode(true);
				const tr = rowClone.querySelector('tr');
				rowClone.querySelector('.js-round-num').textContent = rIdx + 1;

				game.standings.forEach((entry) => {
					const cellClone = tpls.gameDetailCell.content.cloneNode(true);
					cellClone.querySelector('.js-detail-cell').textContent = roundData[entry.id] ?? '—';
					tr.appendChild(cellClone);
				});

				body.appendChild(rowClone);
			});

			frag.appendChild(clone);
		});

		els.gamesHistoryList.appendChild(frag);
	}

	function renderAll(state) {
		renderScoreboard(state);
		renderHistory(state);
		renderSetupList(state);
	}

	return { renderAll, renderPodium, renderGamesHistory };
}
