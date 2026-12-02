import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const say = (name, ...lines) => [c(101, 0, ['', 0, 0, 2, name]), ...lines.map(l => c(401, 0, [l]))];

function setup(list) {
  const run = load(['constants.js', 'scenes.js', 'translated.js', 'parser.js', 'skit.js', 'scene-script.js']);
  run(`var S = { actors: ['', 'たろう'], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__c = [{ id: 1, list }];
  run('S.commonEvents = __c');
  return run;
}

// A game as a translation tool leaves it: names in kana, lines cut at a column.
const cut = [];
for (let i = 0; i < 25; i++) {
  cut.push(...say('サクラ', 'Sakura said that Taro should really', ' come along to the park with us .....', '..'));
}

test('kana to Hepburn romaji', () => {
  const run = setup([]);
  assert.deepEqual(plain(run("['サクラ', 'しゃしん', 'がっこう', 'ファナ', 'キョー', 'abc', '桜'].map(kanaRomaji)")),
    ['sakura', 'shashin', 'gakkou', 'fana', 'kyo', '', '']);
});

test('a kana name is shown in romaji only when the translated messages use that word', () => {
  const run = setup(cut);
  assert.equal(run("translatedName('サクラ')"), 'Sakura');
  assert.equal(run("translatedName('\\\\C[2]サクラ\\\\C[0]&たろう')"), '\\C[2]Sakura\\C[0]&Taro');   // ou → o
  assert.equal(run("translatedName('ハナコ')"), 'ハナコ');
  assert.equal(run("translatedName('サクラの声')"), 'サクラの声');
  assert.equal(run("resolveTextCodes('\\\\N[1]!')"), 'Taro!');
  assert.equal(run("parseEventPage(__c[0].list, 'p').nodes[0].speaker"), 'Sakura');
});

test('a Japanese game keeps its names', () => {
  const run = setup(say('サクラ', 'こんにちは。'));
  assert.equal(run("translatedName('サクラ')"), 'サクラ');
});

test('lines a tool cut at a column are joined; the breaks it kept stay', () => {
  const run = setup(cut);
  const msg = lines => {
    run('globalThis').__m = say('', ...lines);
    return plain(run('sceneTimeline(__m)'))[0].msg;
  };
  const a = msg(['Getting a lot of it is', ' one of the conditions of .....', '..']);
  assert.equal(a.text, 'Getting a lot of it is one of the conditions of .......');
  assert.equal(a.flow, true);
  assert.equal(msg(['Eh?', " Can't I live with you?"]).text, "Eh?\nCan't I live with you?");
  assert.equal(msg(['Hey you, did', 'Mom treat you nice', '?']).text, 'Hey you, did Mom treat you nice?');
  assert.equal(msg(['Next door, \\C[2] Sakura \\C[0', ']. Well']).text, 'Next door,  Sakura . Well');
});

test('a game whose author broke the lines is left alone', () => {
  const run = setup(say('', 'Roses are red', 'violets are blue'));
  assert.equal(run('translatedWraps()'), false);
  run('globalThis').__m = say('', 'Roses are red', 'violets are blue');
  assert.equal(plain(run('sceneTimeline(__m)'))[0].msg.text, 'Roses are red\nviolets are blue');
});
