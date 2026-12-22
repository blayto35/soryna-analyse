// Tests de l'activation de l'API de replay dans game.cfg : node test/replay.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { enableReplayApi, replayApiEnabled } = require('../src/replay');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soryna-lol-'));
const cfg = path.join(dir, 'Config', 'game.cfg');
fs.mkdirSync(path.dirname(cfg));

// 1. Section [General] existante, fins de ligne Windows conservées
fs.writeFileSync(cfg, '[General]\r\nWindowMode=2\r\n[HUD]\r\nShowTimestamps=1\r\n');
assert.strictEqual(replayApiEnabled(dir), false);
enableReplayApi(dir);
assert.strictEqual(fs.readFileSync(cfg, 'utf8'), '[General]\r\nEnableReplayApi=1\r\nWindowMode=2\r\n[HUD]\r\nShowTimestamps=1\r\n');
assert.ok(replayApiEnabled(dir));
assert.ok(fs.existsSync(`${cfg}.soryna.bak`), 'copie de sauvegarde');
console.log('✓ ajout dans [General]');

// 2. Valeur à 0 remplacée, une seule ligne
fs.writeFileSync(cfg, '[General]\nEnableReplayApi=0\nWindowMode=2\n');
enableReplayApi(dir);
assert.strictEqual(fs.readFileSync(cfg, 'utf8'), '[General]\nEnableReplayApi=1\nWindowMode=2\n');
console.log('✓ valeur 0 remplacée');

// 3. Fichier sans section [General]
fs.writeFileSync(cfg, '[HUD]\nShowTimestamps=1\n');
enableReplayApi(dir);
assert.ok(fs.readFileSync(cfg, 'utf8').startsWith('[General]\nEnableReplayApi=1\n[HUD]'));
console.log('✓ section créée');

fs.rmSync(dir, { recursive: true, force: true });
console.log('\n3 tests OK');
