export const SUITS = [
  { symbol: "♠", name: "Pique", red: false },
  { symbol: "♥", name: "Cœur", red: true },
  { symbol: "♦", name: "Carreau", red: true },
  { symbol: "♣", name: "Trèfle", red: false }
];

export const RANKS = ["7", "8", "9", "10", "V", "D", "R", "A"];
export const DECK = SUITS.flatMap((suit) => RANKS.map((rank) => ({
  id: `${rank}-${suit.symbol}`,
  rank,
  suit: suit.symbol,
  red: suit.red
})));

const TRUMP_VALUES = { "7": 0, "8": 0, "9": 14, "10": 10, V: 20, D: 3, R: 4, A: 11 };
const PLAIN_VALUES = { "7": 0, "8": 0, "9": 0, "10": 10, V: 2, D: 3, R: 4, A: 11 };

export function cardValue(card, trump) {
  return card.suit === trump ? TRUMP_VALUES[card.rank] : PLAIN_VALUES[card.rank];
}

export function cardPointsForTaker(round) {
  if (round.mode === "cartes_plis") {
    return DECK.reduce((sum, card) => sum + (round.takerCards?.[card.id] ? cardValue(card, round.trump) : 0), 0);
  }
  return Number(round.points?.[round.taker]) || 0;
}

export function calculateRound(round, settings, reportPot = 0) {
  const taker = round.taker === 1 ? 1 : 0;
  const defense = 1 - taker;
  const takerCards = Math.max(0, cardPointsForTaker({ ...round, taker }));
  const defenseCards = round.mode === "points"
    ? Math.max(0, Number(round.points?.[defense]) || 0)
    : Math.max(0, 152 - takerCards);
  const raw = [0, 0];
  raw[taker] = takerCards;
  raw[defense] = defenseCards;
  const lastTrick = round.lastTrick === 1 ? 1 : 0;
  raw[lastTrick] += 10;

  const scores = [0, 0];
  const tied = raw[taker] === raw[defense];
  const inside = raw[taker] <= raw[defense];
  const capot = Boolean(round.capot);
  const capotWinner = round.capotWinner === 1 ? 1 : 0;
  const dispute = tied && !capot;
  let winner;
  let nextReportPot = Number(reportPot) || 0;

  if (capot) {
    scores[capotWinner] = 162 + Number(settings.capotBonus || 90);
    winner = capotWinner;
  } else if (dispute) {
    if (settings.disputeRule === "annule_partage") {
      scores[0] = 81;
      scores[1] = 81;
    } else if (settings.disputeRule === "defense_gagne") {
      scores[defense] = 162;
      winner = defense;
    } else if (settings.disputeRule === "preneur_gagne") {
      scores[taker] = 162;
      winner = taker;
    } else {
      nextReportPot += 162;
    }
  } else if (inside) {
    scores[defense] = 162;
    winner = defense;
  } else {
    scores[0] = raw[0];
    scores[1] = raw[1];
    winner = taker;
  }

  const beloteOwner = round.beloteOwner === 1 ? 1 : (round.beloteOwner === 0 ? 0 : null);
  const beloteValid = beloteOwner !== null && (
    settings.beloteRule === "inviolable" ||
    (beloteOwner === taker && (capot ? capotWinner === taker : (!inside && !dispute)))
  );
  if (beloteValid) scores[beloteOwner] += 20;

  if (!dispute && reportPot > 0 && winner !== undefined) {
    scores[winner] += Number(reportPot);
    nextReportPot = 0;
  }

  return {
    scores,
    raw,
    winner: winner ?? null,
    inside,
    dispute,
    capot,
    beloteOwner: beloteValid ? beloteOwner : null,
    reportPot: nextReportPot,
    cardPointsTotal: takerCards + defenseCards,
    pointTotal: raw[0] + raw[1]
  };
}

export function describeRoundResult(result, teams) {
  if (result.capot) return `Capot : ${teams[result.winner]} remporte la manche.`;
  if (result.dispute) return "Litige : la variante choisie s’applique.";
  if (result.inside) return `Dedans : ${teams[result.winner]} remporte la manche.`;
  return `${teams[result.winner]} réussit son contrat.`;
}
