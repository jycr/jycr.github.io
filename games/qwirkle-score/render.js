import { getActivePlayers, getPlayerColor, getPlayerTotal } from './state.js';

export function createRenderer(els, tpls, callbacks) {
	function renderScoreboard(state) {
		const activePlayers = getActivePlayers(state);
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

			card.style.setProperty('--player-color', getPlayerColor(player, idx));
			if (idx === state.activePlayerIndex) card.classList.add('active');
			card.querySelector('.player-order').textContent = `#${idx + 1}`;
			card.querySelector('.player-name').textContent = player.name;
			card.querySelector('.player-total').textContent = getPlayerTotal(state, player.id);

			card.addEventListener('click', () => callbacks.onSelectActivePlayer(idx));
			fragment.appendChild(clone);
		});

		els.scoreboardList.appendChild(fragment);
		els.activePlayerName.textContent = activePlayers[state.activePlayerIndex].name;
		els.roundIndicator.textContent = `Tour ${state.rounds.length + 1}`;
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

	function renderPodium(state) {
		const ranked = getActivePlayers(state)
			.map((p, idx) => ({
				name: p.name,
				color: getPlayerColor(p, idx),
				total: getPlayerTotal(state, p.id),
			}))
			.sort((a, b) => b.total - a.total);

		els.podiumList.replaceChildren();
		const frag = document.createDocumentFragment();

		ranked.forEach((entry, idx) => {
			const clone = tpls.podiumItem.content.cloneNode(true);
			clone.querySelector('.podium-item').style.setProperty('--player-color', entry.color);
			clone.querySelector('.js-rank').textContent = `#${idx + 1}`;
			clone.querySelector('.js-name').textContent = entry.name;
			clone.querySelector('.js-score').textContent = `${entry.total} pts`;
			frag.appendChild(clone);
		});

		els.podiumList.appendChild(frag);
	}

	function renderAll(state) {
		renderScoreboard(state);
		renderHistory(state);
		renderSetupList(state);
	}

	return { renderAll, renderPodium };
}
