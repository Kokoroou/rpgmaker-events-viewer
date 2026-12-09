// Games that write their speakers as "Name: text" on one line, wrap long lines with a
// plugin, and play animations on the picture numbers below a scene's own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const say = (...lines) => [c(101, 0, ['', 0, 0, 2, '']), ...lines.map(l => c(401, 0, [l]))];
// As a translation writes them: a blank first line, then a centring code and the text.
const line = text => say('', '\\CT[1]' + text);

function setup({ habit = 20, extra = '' } = {}) {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  const common = [];
  for (let i = 0; i < habit; i++) common.push(...line('\\n[1]: Hello.'));
  for (let i = 0; i < 2; i++) common.push(...line('Old man: Hm.'), ...line('Pupil of the North Hall: Yes.'), ...line('Guard (night): Halt.'), ...line('One of them said with a smile: no.'));
  run(`var S = { actors: ['', 'Mira Vale'], variables: [], switches: [], maps: new Map(), commonEvents: [{ id: 1, list: ${JSON.stringify(common)} }]${extra} }`);
  const msgs = (...lines) => plain(run('sceneTimeline')(lines.flatMap(line), () => null)).map(s => [s.msg.name, s.msg.text]);
  return { run, msgs };
}

test('"Name: text" on one line goes to the name box in a game that writes speakers so', () => {
  const { msgs } = setup();
  assert.deepEqual(msgs('\\n[1]: Who is there?', 'Old man: Me.', 'Mira Vale:(Strange…)', 'Pupil of the North Hall: Wait!', 'Guard (night): Stop.', 'Porter: Move!', '？？？: Ah.'), [
    ['Mira Vale', 'Who is there?'],
    ['Old man', 'Me.'],
    ['Mira Vale', '(Strange…)'],
    ['Pupil of the North Hall', 'Wait!'],
    ['Guard (night)', 'Stop.'],
    ['Porter', 'Move!'],
    ['？？？', 'Ah.'],
  ]);
});

test('notices and narration with a colon stay in the text', () => {
  const { msgs } = setup();
  const texts = ['Reward: 200 gold.', 'Experience: \\V[3]', 'One of them said with a smile: no.', 'Be careful: it bites.', 'She asked. Then: silence.'];
  assert.deepEqual(msgs(...texts).map(m => m[0]), ['', '', '', '', '']);
});

test('without that habit a colon on one line splits nothing', () => {
  const { msgs } = setup({ habit: 3 });
  assert.deepEqual(msgs('Old man: Me.'), [['', 'Old man: Me.']]);
});

test('a speech bubble tag is not text, in the player or the graph', () => {
  const { run, msgs } = setup();
  const steps = plain(run('sceneTimeline')(say('<qp:0,600,>\\n[1]: Done.'), () => null));
  assert.deepEqual([steps[0].msg.name, steps[0].msg.text], ['Mira Vale', 'Done.']);
  assert.equal(run('resolveTextCodes')('<qp:12,600,0,0>Hello'), 'Hello');
});

test('with a word-wrap plugin a long line is left for the window to wrap', () => {
  const flow = extra => {
    const { run } = setup({ extra });
    return plain(run('sceneTimeline')(line('A very long line.'), () => null))[0].msg.flow;
  };
  assert.equal(flow(', autoWrap: true'), true);
  assert.equal(flow(''), false);
});

test('an animation below the scene\'s pictures is not its base layer', () => {
  const pic = (id, name) => c(231, 0, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
  const clip = ['a', 'b', 'c', 'b', 'c'].flatMap(n => [pic(1, n), c(230, 0, [30])]);
  const dress = [pic(1, 'x'), pic(1, 'y'), pic(1, 'z'), c(230, 0, [1])];
  const first = list => {
    const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
    run(`var S = { actors: [''], variables: [], switches: [], maps: new Map(), commonEvents: [{ id: 7, list: ${JSON.stringify(list)} }] }`);
    return plain(run('sceneTimeline')([...say('Hi'), pic(2, 'cg'), ...say('Look'), c(0, 0)], () => null))[0];
  };
  const quiet = first(clip);
  assert.deepEqual([Object.keys(quiet.pics), quiet.anim ?? null], [[], null]);
  assert.deepEqual(Object.keys(first(dress).pics), ['1']);
});

test('brackets around a speaker name are dropped, the name stays', () => {
  const { run } = setup();
  const clean = run('sanitizeName');
  assert.equal(clean('[Uncle strange]'), 'Uncle strange');
  assert.equal(clean('[ MyName ]'), 'MyName');
  assert.equal(clean('{Mira Vale}'), 'Mira Vale');
  assert.equal(clean('Guard [night]'), 'Guard [night]');
  assert.equal(clean('Mira Vale'), 'Mira Vale');
  assert.equal(clean('[]'), '');
  const say1 = (name, extra = []) => plain(run('sceneTimeline')([c(101, 0, ['', 0, 0, 2, name]), c(401, 0, ['Hi.']), ...extra], () => null))[0].msg.name;
  assert.equal(say1('[Uncle strange]'), 'Uncle strange');
  // as a VX Ace message writes it: the name alone on the first line (it opens several
  // messages of the game), colour codes around it
  const msg = ['\\C[2] [Uncle strange] \\C[0]', 'Hi.'];
  const list = [0, 1, 2].flatMap(() => [c(101, 0, ['', 0, 0, 2]), ...msg.map(l => c(401, 0, [l]))]);
  const r = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  r(`var S = { actors: [''], variables: [], switches: [], maps: new Map(), commonEvents: [{ id: 1, list: ${JSON.stringify(list)} }] }`);
  const first = plain(r('sceneTimeline')(list, () => null))[0].msg;
  assert.equal(first.name, 'Uncle strange');
  assert.equal(first.text, 'Hi.');
});
