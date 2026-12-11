import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

// The inspector's "Play from here": the timeline goes the way to one command of the list.
function setup() {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js']);
  run(`var S = { actors: [''], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  const from = (list, at) => {
    const t = run('sceneTimelineFrom')(list, () => null, {}, at);
    return { start: t.start, steps: plain(t.steps) };
  };
  return { run, from };
}

const pic = (id, name, indent = 0) => c(231, indent, [id, name, 0, 0, 0, 0, 100, 100, 255, 0]);
const say = (text, indent = 0) => [c(101, indent, ['', 0, 0, 2]), c(401, indent, [text])];
const text = s => s.msg ? s.msg.text : null;

test('opens on the message of the node, with the pictures shown before it', () => {
  const { from } = setup();
  const list = [pic(1, 'bg'), ...say('One'), ...say('Two'), pic(2, 'girl'), ...say('Three'), c(0, 0)];
  const { start, steps } = from(list, 6);
  assert.equal(text(steps[start]), 'Three');
  assert.deepEqual(Object.keys(steps[start].pics).sort(), ['1', '2']);
  assert.equal(text(steps[0]), 'One');   // the steps before stay
});

test('takes the Else branch that holds the node', () => {
  const { from } = setup();
  const list = [
    c(111, 0, [0, 1, 0]), ...say('Yes side', 1), c(0, 1),
    c(411, 0, []), pic(3, 'else', 1), ...say('No side', 1), c(0, 1),
    c(412, 0, []), ...say('After'), c(0, 0),
  ];
  const at = list.findIndex(x => x.code === 401 && x.parameters[0] === 'No side') - 1;
  const { start, steps } = from(list, at);
  assert.equal(text(steps[start]), 'No side');
  assert.ok(steps[start].pics[3]);
  assert.deepEqual(steps.map(text), ['No side', 'After']);
});

test('takes the choice branch that holds the node, nested in a condition', () => {
  const { from } = setup();
  const list = [
    c(111, 0, [0, 1, 0]),
    ...say('Pick', 1), c(102, 1, [['A', 'B'], -1, 0, 2, 0]),
    c(402, 1, [0, 'A']), ...say('Took A', 2), c(0, 2),
    c(402, 1, [1, 'B']), ...say('Took B', 2), c(0, 2),
    c(404, 1, []), c(0, 1),
    c(412, 0, []), c(0, 0),
  ];
  const at = list.findIndex(x => x.code === 401 && x.parameters[0] === 'Took B') - 1;
  const { start, steps } = from(list, at);
  assert.equal(text(steps[start]), 'Took B');
  assert.equal(steps[start - 1].choices.chosen, 1);
});

test('a condition node opens on the first message after it', () => {
  const { from } = setup();
  const list = [...say('Before'), c(111, 0, [0, 5, 1]), ...say('Inside', 1), c(0, 1), c(412, 0, []), c(0, 0)];
  const { start, steps } = from(list, 2);
  assert.equal(text(steps[start]), 'Inside');
});

test('every node carries where it starts in the list', () => {
  const { run } = setup();
  const list = [c(118, 0, ['L']), c(111, 0, [0, 1, 0]), c(0, 1), c(412, 0, []), ...say('Hi'),
    c(102, 0, [['A'], -1, 0, 2, 0]), c(402, 0, [0, 'A']), c(0, 1), c(404, 0, []), c(119, 0, ['L']), c(0, 0)];
  const { nodes } = plain(run('parseEventPage')(list, 'p'));
  assert.deepEqual(nodes.map(n => n.type === 'dialogue' ? n.listStart : n.at), [0, 1, 4, 6, 10]);
});
