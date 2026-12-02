import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const pic = (id, name, x = 0, opacity = 255) => c(231, 0, [id, name, 0, 0, x, 0, 100, 100, opacity, 0]);
const say = text => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [text])];
const plugin = (command, args) => c(357, 0, ['pack/advanced_pictures', command, command, args]);
const attach = (parent, ...kids) => plugin('attachChildren', { parentId: String(parent), childrenIds: JSON.stringify(kids.map(String)) });
const fade = (from, to, wait = true) => plugin('transition', { oldPictureId: String(from), newPictureId: String(to), duration: '90', waitForCompletion: String(wait) });

// Two bodies with a head each: body 2 starts hidden, so its head must be too.
const poses = [pic(1, 'bodyA'), pic(2, 'bodyB', 0, 0), pic(3, 'headA'), pic(4, 'headB'), attach(1, 3), attach(2, 4)];

function timeline(list) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run('var S = { actors: [], actorStart: [], actorDb: [], variables: [], switches: [], party: [1], commonEvents: [], maps: new Map() }');
  return plain(run('sceneTimeline')(list, () => null));
}
const opacities = s => Object.fromEntries(Object.values(s.pics).map(p => [p.name, p.opacity]));

test('a child picture fades with its parent', () => {
  const steps = timeline([...poses, ...say('one'), fade(1, 2), ...say('two'), fade(2, 1, false), ...say('three'), c(0, 0)]);
  assert.deepEqual(opacities(steps[0]), { bodyA: 255, bodyB: 0, headA: 255, headB: 0 });
  assert.deepEqual(opacities(steps[1]), { bodyA: 0, bodyB: 255, headA: 0, headB: 255 });
  assert.deepEqual(opacities(steps[2]), { bodyA: 255, bodyB: 0, headA: 255, headB: 0 });
  assert.equal(steps[1].anim[0].wait, 90);
  assert.equal(steps[1].pics[4].dur, 90);
});

test('a picture shown again keeps its parent, and moves with it', () => {
  const move = c(232, 0, [1, 0, 0, 0, 50, 0, 100, 100, 128, 0, 30, false]);
  const steps = timeline([...poses, pic(3, 'headSmile', 10), move, ...say('one'), c(0, 0)]);
  const head = steps[0].pics[3];
  assert.equal(head.name, 'headSmile');
  assert.equal(head.x, 60);
  assert.equal(head.opacity, 128);
});

test('erasing a parent erases its children', () => {
  const steps = timeline([...poses, c(235, 0, [1]), ...say('one'), c(0, 0)]);
  assert.deepEqual(Object.keys(steps[0].pics), ['2', '4']);
});

test('copyPictureHierarchy copies the children too, and transferPictureToId moves a picture', () => {
  const copy = plugin('copyPictureHierarchy', { copyIdSrc: '1', copyIdDst: '41', copyOpacity: '0' });
  const move = plugin('transferPictureToId', { srcId: '1', dstId: '2' });
  const steps = timeline([...poses, copy, ...say('one'), move, ...say('two'), c(0, 0)]);
  assert.equal(steps[0].pics[43].name, 'headA');
  assert.equal(steps[0].pics[43].opacity, 0);
  assert.equal(steps[1].pics[2].name, 'bodyA');
  assert.equal(steps[1].pics[1].opacity, 0);
});

test('$gameScreen.clearPictures() empties the stage', () => {
  const steps = timeline([...poses, ...say('one'), c(355, 0, ['$gameScreen.clearPictures();']), ...say('two'), c(0, 0)]);
  assert.equal(Object.keys(steps[0].pics).length, 4);
  assert.deepEqual(steps[1].pics, {});
});
