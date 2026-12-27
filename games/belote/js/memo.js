import { DECK, SUITS, cardValue } from "./rules.js";

export function sortedMemoDeck(trump) {
  return [...DECK].sort((a, b) => {
    const aTrump = a.suit === trump;
    const bTrump = b.suit === trump;
    if (aTrump !== bTrump) return aTrump ? -1 : 1;
    if (aTrump) return cardValue(b, trump) - cardValue(a, trump);
    const suitOrder = SUITS.map((suit) => suit.symbol);
    const bySuit = suitOrder.indexOf(a.suit) - suitOrder.indexOf(b.suit);
    if (bySuit !== 0) return bySuit;
    const plainOrder = ["A", "10", "R", "D", "V", "9", "8", "7"];
    return plainOrder.indexOf(a.rank) - plainOrder.indexOf(b.rank);
  });
}

export function countTrumpCardsRemaining(trump, fallenCards = []) {
  return DECK.filter((card) => card.suit === trump && !fallenCards.includes(card.id)).length;
}
