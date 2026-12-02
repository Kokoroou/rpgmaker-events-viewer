import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const say = (t, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [t])];
// "if variable 40 == 0: first language, else: second language", the same lines twice.
const twoLanguages = (a, b) => [
  c(111, 0, [1, 40, 0, 0, 0]), ...say(a, 1), ...say(a + '2', 1), c(411, 0), ...say(b, 1), ...say(b + '2', 1), c(412, 0),
];
const texts = steps => steps.map(s => s.msg.text);

function setup(extraEvents = [], checks = 25) {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'scene-script.js']);
  const checkList = [];
  for (let i = 0; i < checks; i++) checkList.push(c(111, 0, [1, 40, 0, 0, 0]), c(0, 1), c(412, 0));
  const maps = new Map([[1, { mapId: 1, mapName: 'm', events: [{ id: 1, name: 'e', pages: [{ list: [c(122, 0, [40, 40, 0, 0, 1]), ...checkList, ...extraEvents] }] }] }]]);
  run('globalThis').__maps = maps;
  run('var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: __maps }');
  return run;
}

test('a variable set once to a constant and tested often holds that value (a language setting)', () => {
  const run = setup();
  const steps = plain(run('sceneTimeline')([...twoLanguages('jp', 'en'), c(0, 0)], () => null));
  assert.deepEqual(texts(steps), ['en', 'en2']);
});

test('a variable set to two different values, or tested rarely, is still tried both ways', () => {
  const two = setup([c(122, 0, [40, 40, 0, 0, 0])]);
  assert.deepEqual(texts(plain(two('sceneTimeline')([...twoLanguages('jp', 'en'), c(0, 0)], () => null))), ['jp', 'jp2']);
  const few = setup([], 3);
  assert.deepEqual(texts(plain(few('sceneTimeline')([...twoLanguages('jp', 'en'), c(0, 0)], () => null))), ['jp', 'jp2']);
});

// plugins.js as the editor writes it: the list of pictures is a string of JSON strings.
const plugins = 'var $plugins = ' + JSON.stringify([{ name: 'LL_StandingPictureMV', status: true, parameters: {
  sPictures: JSON.stringify([
    JSON.stringify({ id: 'ann', imageName: 'ann_smile', origin: '0', x: '54', y: '580', x2: '900', y2: '580', scaleX: '40', scaleY: '40', reverse: '-1', opacity: '255' }),
    JSON.stringify({ id: 'bob', imageName: 'bob_calm', origin: '1', x: '100', y: '200', x2: '700', y2: '210', scaleX: '50', scaleY: '50', reverse: '1', opacity: '200' }),
  ]),
} }]) + ';';

function setupLL() {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'scene-script.js']);
  run('var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: new Map() }');
  run('globalThis').__t = plugins;
  run('S.ll = llConfig(__t)');
  return run;
}

test('LL_StandingPictureMV: pictures come from \\F codes, are placed per slot and drop with the message', () => {
  const run = setupLL();
  const steps = plain(run('sceneTimeline')([
    ...say('\\F[ann]\\FF[bob]Hello'), ...say('\\F[ann]Again'), ...say('None'), c(0, 0),
  ], () => null));
  const ll = s => Object.entries(s.pics).filter(([k]) => +k >= 21000).map(([, p]) => p);
  assert.equal(steps[0].msg.text, 'Hello');
  assert.deepEqual(ll(steps[0]).map(p => [p.name, p.x, p.y, p.sx]), [['ann_smile', 54, 580, 40], ['bob_calm', 700, 210, 50]]);
  assert.deepEqual(ll(steps[1]).map(p => p.name), ['ann_smile']);
  assert.deepEqual(ll(steps[2]), []);
});

test('LL_StandingPictureMV: \\FH[ON] keeps the pictures, \\FH[OFF] drops them, reverse flips places 2 and 4', () => {
  const run = setupLL();
  const steps = plain(run('sceneTimeline')([
    ...say('\\FF[ann]\\FH[ON]A'), ...say('B'), ...say('\\FH[OFF]C'), c(0, 0),
  ], () => null));
  const ll = s => Object.entries(s.pics).filter(([k]) => +k >= 21000).map(([, p]) => p);
  assert.deepEqual(ll(steps[0]).map(p => p.sx), [-40]);
  assert.equal(ll(steps[1]).length, 1);
  assert.equal(ll(steps[2]).length, 0);
});

test('LL_StandingPictureMV: its codes count as pictures when finding scenes', () => {
  const run = setupLL();
  const list = [...say('\\F[ann]a'), ...say('\\FF[bob]b'), ...say('c')];
  assert.equal(run('isSceneList')(list), true);
  run('S.ll = null');
  assert.equal(run('isSceneList')(list), false);
});
