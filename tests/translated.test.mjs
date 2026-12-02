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

// A game whose translation was word-wrapped at a column (39 here): no cut punctuation.
const wrapped = [];
for (let i = 0; i < 25; i++) {
  wrapped.push(...say('', 'The quick brown fox jumps over the lazy\ndog and then keeps on running until it',
    'reaches the far side of the quiet old\nforest.'));
}

test('lines wrapped word by word at a column are joined; the author\'s breaks stay', () => {
  const run = setup(wrapped);
  assert.equal(run('translatedWraps()'), true);
  const msg = (...lines) => {
    run('globalThis').__m = say('', ...lines);
    return plain(run('sceneTimeline(__m)'))[0].msg;
  };
  const a = msg('The river was wide and cold, and nobody\nwanted to be the first to cross it, but', 'then came the others.');
  assert.equal(a.text, 'The river was wide and cold, and nobody wanted to be the first to cross it, but then came the others.');
  assert.equal(a.flow, true);
  assert.equal(msg('We walked all the way back to old Stone\nBridge before dark.').text, 'We walked all the way back to old Stone Bridge before dark.');
  assert.equal(msg('Shopping list\nApples\nPears').text, 'Shopping list\nApples\nPears');
  assert.equal(msg('Wait.\nWhat was that?').text, 'Wait.\nWhat was that?');
  // An ellipsis that opens a wrapped line is a word of its own, not punctuation cut off.
  assert.equal(msg('He looked at me for a while and said\n...nothing at all.').text, 'He looked at me for a while and said ...nothing at all.');
});

test('a few lines opening with an ellipsis do not hide the word wrap column', () => {
  const list = [];
  for (let i = 0; i < 40; i++) list.push(...wrapped);
  for (let i = 0; i < 25; i++) list.push(...say('', '...Well, I would rather not talk about\n...that, if you do not mind me saying so.'));
  const run = setup(list);
  assert.equal(run('translatedInfo().column'), 39);
});

test('lines broken where the sense does are no column wrap', () => {
  const list = [];
  for (let i = 0; i < 30; i++) list.push(...say('', 'Good morning to you,', 'did you sleep at all last night?', 'Yes.'));
  assert.equal(setup(list)('translatedWraps()'), false);
});
