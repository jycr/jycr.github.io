import { DECK, SUITS, cardValue } from "./rules.js";

export function sortedMemoDeck(trump) {
  return [...DECK].sort((a, b) => {
    const suitOrder = SUITS.map((suit) => suit.symbol);
    const bySuit = suitOrder.indexOf(a.suit) - suitOrder.indexOf(b.suit);
    if (bySuit !== 0) return bySuit;
    if (a.suit === trump) {
      const trumpOrder = ["V", "9", "A", "10", "R", "D", "8", "7"];
      return trumpOrder.indexOf(a.rank) - trumpOrder.indexOf(b.rank);
    }
    const plainOrder = ["A", "10", "R", "D", "V", "9", "8", "7"];
    return plainOrder.indexOf(a.rank) - plainOrder.indexOf(b.rank);
  });
}

export function countTrumpCardsRemaining(trump, fallenCards = []) {
  return DECK.filter((card) => card.suit === trump && !fallenCards.includes(card.id)).length;
}
