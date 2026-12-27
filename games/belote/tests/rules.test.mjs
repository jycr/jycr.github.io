import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../js/rules.js", import.meta.url), "utf8");
const { DECK, calculateRound, cardValue } = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

const settings = { disputeRule: "report", beloteRule: "inviolable", capotBonus: 90 };
const round = (overrides = {}) => ({
  taker: 0, trump: "♠", mode: "points", points: [100, 52],
  lastTrick: 0, beloteOwner: null, capot: false, capotWinner: 0,
  ...overrides
});

assert.equal(cardValue({ rank: "V", suit: "♠" }, "♠"), 20);
assert.equal(cardValue({ rank: "9", suit: "♠" }, "♠"), 14);
assert.equal(DECK.reduce((sum, card) => sum + cardValue(card, "♠"), 0), 152);
const fullDeck = calculateRound(round({
  mode: "cartes_plis",
  takerCards: Object.fromEntries(DECK.map((card) => [card.id, true]))
}), settings);
assert.equal(fullDeck.cardPointsTotal, 152);
assert.deepEqual(fullDeck.scores, [162, 0]);

const inviolable = calculateRound(round({ points: [70, 82], beloteOwner: 0 }), settings);
assert.equal(inviolable.inside, true);
assert.equal(inviolable.scores[0], 20);
assert.equal(inviolable.scores[1], 162);

const beloteInDispute = calculateRound(round({ points: [71, 81], beloteOwner: 0 }), settings);
assert.equal(beloteInDispute.dispute, true);
assert.equal(beloteInDispute.scores[0], 20);
assert.equal(beloteInDispute.reportPot, 162);
const contractBeloteInDispute = calculateRound(round({ points: [71, 81], beloteOwner: 0 }), { ...settings, beloteRule: "contrat" });
assert.equal(contractBeloteInDispute.scores[0], 0);
const contractBeloteSuccessful = calculateRound(round({ points: [100, 52], lastTrick: 1, beloteOwner: 0 }), { ...settings, beloteRule: "contrat" });
assert.equal(contractBeloteSuccessful.scores[0], 120);
const defensiveBeloteLinkedToContract = calculateRound(round({ points: [100, 52], lastTrick: 1, beloteOwner: 1 }), { ...settings, beloteRule: "contrat" });
assert.equal(defensiveBeloteLinkedToContract.scores[1], 62);

const capot = calculateRound(round({ capot: true, capotWinner: 1, beloteOwner: 1 }), settings);
assert.deepEqual(capot.scores, [0, 272]);
const linkedCapotBelote = calculateRound(round({ capot: true, capotWinner: 1, beloteOwner: 0 }), { ...settings, beloteRule: "contrat" });
assert.deepEqual(linkedCapotBelote.scores, [0, 252]);

const dedans = calculateRound(round({ points: [70, 82], lastTrick: 1 }), settings);
assert.equal(dedans.scores[0], 0);
assert.equal(dedans.scores[1], 162);

const tied = round({ points: [71, 81], lastTrick: 0 });
assert.equal(calculateRound(tied, { ...settings, disputeRule: "report" }).reportPot, 162);
assert.deepEqual(calculateRound(tied, { ...settings, disputeRule: "annule_partage" }).scores, [81, 81]);
assert.deepEqual(calculateRound(tied, { ...settings, disputeRule: "defense_gagne" }).scores, [0, 162]);
assert.deepEqual(calculateRound(tied, { ...settings, disputeRule: "preneur_gagne" }).scores, [162, 0]);
const potWinner = calculateRound(round({ points: [100, 52], lastTrick: 1 }), settings, 162);
assert.equal(potWinner.scores[0], 262);
assert.equal(potWinner.reportPot, 0);
const potWinnerAfterRuleChange = calculateRound(
  round({ points: [100, 52], lastTrick: 1 }),
  { ...settings, disputeRule: "defense_gagne" },
  162
);
assert.equal(potWinnerAfterRuleChange.scores[0], 262);
assert.equal(potWinnerAfterRuleChange.reportPot, 0);

console.log("Tests du moteur de règles : OK");
