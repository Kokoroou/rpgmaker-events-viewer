import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const atlas = `
hero.png
size: 256,256
format: RGBA8888
filter: Linear,Linear
repeat: none
body
  rotate: false
  xy: 2, 3
  size: 10, 20
  orig: 12, 24
  offset: 1, 2
  index: -1
hat
  rotate: true
  xy: 40, 50
  size: 8, 4
  orig: 8, 4
  offset: 0, 0
  index: -1
`;

const skeleton = {
  bones: [{ name: 'root' }, { name: 'head', parent: 'root', x: 100, y: 200 }],
  slots: [
    { name: 'body', bone: 'root', attachment: 'body' },
    { name: 'hat', bone: 'head', color: 'ffffff00', attachment: 'hat' },
  ],
  skins: [{ name: 'default', attachments: {
    body: { body: { x: 50, y: -50, width: 12, height: 24 } },
    hat: { hat: { width: 8, height: 4 } },
  } }],
  animations: {
    'wear/hat': { slots: { hat: { color: [{ color: 'ffffffff' }] } } },
    'jump': { bones: { root: { translate: [{ y: 5 }, { time: 1, y: 0 }] } } },
    'blank': {},
  },
};

const plugins = on => 'var $plugins = ' + JSON.stringify([
  { name: 'PictureSpine', status: on, parameters: { 'json file': JSON.stringify(['chars/hero']) } },
]) + ';';

function setup() {
  const run = load(['constants.js', 'scenes.js', 'skit.js', 'spine.js', 'scene-script.js']);
  run(`var S = { actors: [], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__a = atlas;
  run('globalThis').__s = skeleton;
  return run;
}

test('PictureSpine settings: the listed files, a name matched by its end; off without the plugin', () => {
  const run = setup();
  run('globalThis').__p = plugins(true);
  assert.deepEqual(plain(run('spineConfig(__p)')), { files: ['chars/hero'] });
  assert.equal(run('spineFile(spineConfig(__p), "hero")'), 'chars/hero');
  run('globalThis').__off = plugins(false);
  assert.equal(run('spineConfig(__off)'), null);
});

test('a pose: stripped whitespace, hidden slots shown by an animation, rotated regions', () => {
  const run = setup();
  const pose = plain(run('spinePose(__s, spineAtlas(__a), spineNew("hero"))'));
  assert.equal(pose.parts.length, 1);
  // body: 12×24 centred on (50, -50) y up, the packed 10×20 part 1 right and 2 up of its corner.
  assert.deepEqual([pose.x, pose.y, pose.w, pose.h], [45, 40, 10, 20]);
  const hat = plain(run('spinePose(__s, spineAtlas(__a), spineApply(spineNew("hero"), "setAnimation", [0, "hat"]))'));
  assert.equal(hat.parts.length, 2);
  const p = hat.parts[1];
  assert.deepEqual([p.sx, p.sy, p.sw, p.sh], [40, 50, 4, 8]);
  // The page rectangle's bottom-left corner is the region's top-left one (on screen: head, 8×4).
  const at = (u, v) => [p.m[0] * u + p.m[1] * v + p.m[4], p.m[2] * u + p.m[3] * v + p.m[5]].map(Math.round);
  assert.deepEqual(at(0, 8), [96, -202]);
  assert.deepEqual(at(0, 0), [104, -202]);
});

test('a looping animation rests at its start, a one-shot at its end; an empty one clears the track', () => {
  const run = setup();
  const y = args => run(`spinePose(__s, spineAtlas(__a), spineApply(spineNew("hero"), "setAnimation", ${JSON.stringify(args)})).y`);
  assert.equal(y([0, 'jump']), 35);
  assert.equal(y([0, 'jump', 'none', true]), 40);
  assert.equal(y([0, 'blank']), 40);
});

test('the script on an empty picture puts a character on stage, S-in fades it in, Erase removes it', () => {
  const run = setup();
  run('globalThis').__p = plugins(true);
  run('S.spine = spineConfig(__p)');
  const say = t => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [t])];
  run('globalThis').__l = [
    c(231, 0, [4, '', 0, 0, 150, -60, 35, 35, 255, 0]),
    c(355, 0, ["$gameScreen.spine(4).setSkeleton('hero');"]),
    c(355, 0, ['$gameScreen.spine(4)']),
    c(655, 0, [".setAnimation(3, 'blank')"]),
    c(655, 0, ['.setColor(1, 1, 1, 0)']),
    c(655, 0, ['.setMix(0.2);']),
    ...say('one'),
    c(357, 0, ['EventCommandByCode', 'execute', '', { code: '356', parameters: '["S-in 4 20"]' }]),
    c(355, 0, ["$gameScreen.spine(4).setAnimation(0, ['blank', 'hat'], 'sequential', 'none');"]),
    ...say('two'),
    c(235, 0, [4]),
    ...say('three'),
  ];
  const steps = plain(run('sceneTimeline(__l)'));
  const a = steps[0].pics[4], b = steps[1].pics[4];
  assert.equal(a.name, 'spine:hero');
  assert.deepEqual([a.x, a.y, a.sx], [150, -60, 35]);
  assert.equal(a.spine.color[3], 0);
  assert.equal(b.spine.color[3], 1);
  assert.deepEqual(b.spine.tracks['0'], { name: 'hat', end: true });
  assert.equal(a.spine.tracks['0'], undefined);
  assert.equal(steps[2].pics[4], undefined);
});

test('without the plugin an empty Show Picture still clears and the script is ignored', () => {
  const run = setup();
  run('globalThis').__l = [
    c(231, 0, [4, '', 0, 0, 0, 0, 100, 100, 255, 0]),
    c(355, 0, ["$gameScreen.spine(4).setSkeleton('hero');"]),
    c(101, 0, ['', 0, 0, 2]), c(401, 0, ['hi']),
  ];
  assert.deepEqual(plain(run('sceneTimeline(__l)'))[0].pics, {});
});
