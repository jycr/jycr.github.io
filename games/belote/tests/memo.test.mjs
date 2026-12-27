import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const rulesSource = await readFile(new URL("../js/rules.js", import.meta.url), "utf8");
const rulesUrl = `data:text/javascript;base64,${Buffer.from(rulesSource).toString("base64")}`;
const memoSource = (await readFile(new URL("../js/memo.js", import.meta.url), "utf8"))
  .replace('"./rules.js"', JSON.stringify(rulesUrl));
const { sortedMemoDeck } = await import(`data:text/javascript;base64,${Buffer.from(memoSource).toString("base64")}`);

const deck = sortedMemoDeck("♠");
assert.deepEqual(
  [...new Set(deck.map((card) => card.suit))],
  ["♠", "♥", "♣", "♦"]
);
assert.deepEqual(
  deck.slice(0, 8).map((card) => card.rank),
  ["V", "9", "A", "10", "R", "D", "8", "7"]
);
assert.deepEqual(
  deck.slice(8, 16).map((card) => card.rank),
  ["A", "10", "R", "D", "V", "9", "8", "7"]
);

console.log("Tests du mémo cartes : OK");
