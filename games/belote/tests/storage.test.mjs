import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const storedValues = new Map();
globalThis.localStorage = {
  getItem(key) { return storedValues.get(key) ?? null; },
  setItem(key, value) { storedValues.set(key, value); },
  removeItem(key) { storedValues.delete(key); }
};

const source = await readFile(new URL("../js/storage.js", import.meta.url), "utf8");
const storage = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

assert.equal(storage.loadState().settings.entryMode, "points");

const current = storage.loadState();
current.settings.entryMode = "cartes_plis";
storage.saveState(current);
assert.equal(storage.loadState().settings.entryMode, "cartes_plis");

storedValues.set("belote-pwa-state-v1", JSON.stringify({
  settings: { teams: ["Nord", "Sud"], defaultMode: "cartes_plis", theme: "dark" }
}));
const migrated = storage.loadState();
assert.equal(migrated.settings.entryMode, "cartes_plis");
assert.equal("defaultMode" in migrated.settings, false);
assert.equal("theme" in migrated.settings, false);

console.log("Tests du stockage et de migration : OK");
