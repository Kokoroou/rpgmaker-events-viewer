import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

function setup() {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run(`var S = { actors: ['', 'Harold'], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  const timeline = list => plain(run('sceneTimeline')(list, () => null));
  return { run, timeline };
}

const pic = (id, name, x = 0) => c(231, 0, [id, name, 0, 0, x, 0, 100, 100, 255, 0]);
const say = lines => [c(101, 0, ['', 0, 0, 2]), ...lines.map(l => c(401, 0, [l]))];

test('a text variable set by a script string literal shows its text in choices, copied through another variable', () => {
  const { timeline } = setup();
  const steps = timeline([
    c(122, 0, [85, 85, 0, 4, "'\\\\I[71]\\\\C[2]Fire Sword'"]),
    c(122, 0, [82, 82, 0, 1, 85]),
    c(122, 0, [85, 85, 0, 4, '"Heaven\\\'s Rift"']),
    c(122, 0, [83, 83, 0, 1, 85]),
    c(102, 0, [['\\V[82]', '\\V[83]'], 0, -1, 1, 2]),
    c(402, 0, [0, '\\V[82]']), c(0, 1), c(404, 0),
    c(0, 0),
  ]);
  assert.deepEqual(steps[0].choices.items, ['Fire Sword', "Heaven's Rift"]);
});

test('a common event that shows many CGs and has messages is not taken for the dress event', () => {
  const { run, timeline } = setup();
  const cg = [pic(2, 'cg_a'), ...say(['One']), pic(2, 'cg_b'), ...say(['Two']), pic(2, 'cg_c'), ...say(['Three']), pic(50, 'hud')];
  run(`S.commonEvents = [{ id: 7, name: 'x', list: ${JSON.stringify(cg)} }]`);
  const steps = timeline([pic(3, 'face', 860), ...say(['Hello']), c(0, 0)]);
  assert.deepEqual(Object.keys(steps[0].pics), ['3']);
});

test('a dress event far below the scene\'s pictures is not its base layer', () => {
  const { run, timeline } = setup();
  const dress = [pic(1, 'a'), pic(1, 'b'), pic(1, 'c')];
  run(`S.commonEvents = [{ id: 7, name: 'x', list: ${JSON.stringify(dress)} }]`);
  const steps = timeline([pic(30, 'x'), ...say(['Hello']), c(0, 0)]);
  assert.deepEqual(Object.keys(steps[0].pics), ['30']);
});
