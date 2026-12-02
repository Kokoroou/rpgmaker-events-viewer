import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

function setup() {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'skit.js', 'tachie.js', 'scene-script.js']);
  run(`var S = { actors: [null, 'Mira'], variables: [], switches: [], commonEvents: [], maps: new Map(), tachie: true }`);
  return run;
}
const cmd = text => c(356, 0, [text]);
const js = text => c(355, 0, [text]);
const say = text => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [text])];
function timeline(run, list) {
  run('globalThis').__l = [...list, c(0)];
  return plain(run('sceneTimeline(__l, () => null)'));
}
const names = step => Object.keys(step.pics).sort((a, b) => a - b).map(k => step.pics[k].name);

test('chat face: the speaker folder and layer commands become portrait pictures', () => {
  const run = setup();
  const steps = timeline(run, [
    js('$gameActors.actor(ACTOR_CHAT_FACE_ID).setPose(CHAT_FOLDER_GUIDE);'),
    cmd('Tachie body 2 1'), cmd('Tachie face 2 4'), cmd('Tachie showLeft 2 0 0 80'), ...say('One.'),
    cmd('Tachie face 2 2'), cmd('Tachie sweat 2 1'), ...say('Two.'),
    cmd('Tachie hideLeft'), ...say('Three.'),
  ]);
  assert.deepEqual(names(steps[0]), ['guide/body_1', 'guide/face_4']);
  assert.deepEqual(names(steps[1]), ['guide/body_1', 'guide/sweat_1', 'guide/face_2']);
  assert.deepEqual(names(steps[2]), []);
  const pic = Object.values(steps[0].pics)[0];
  assert.equal(pic.dir, 'img/chatface');
  assert.equal(pic.x, 0);
  assert.equal(steps[0].standee, false);
});

test('chat face: the chat window mode moves the left place', () => {
  const run = setup();
  const steps = timeline(run, [
    js('$gameScreen.setRemLowerBordersChat();'),
    js("$gameActors.actor(2).setPose('guide');"),
    cmd('Tachie body 2 1'), cmd('Tachie showLeft 2 5 10'), ...say('One.'),
  ]);
  const pic = Object.values(steps[0].pics)[0];
  assert.deepEqual([pic.x, pic.y], [-75, 10]);
});

test('chat face: the folder with separate clothes uses its dressed layers', () => {
  const run = setup();
  const layers = (ext, body) => {
    run(`globalThis.__t = Object.assign(tachieState(), { pose: 'host', ext: '${ext}', body: ${body} })`);
    return plain(run('tachieLayers(__t)'));
  };
  assert.deepEqual(layers('warden_', 1),
    ['rightarm_warden_1', 'body_warden_1', 'hips_1', 'face_1', 'hair_purple_1', 'leftarm_warden_1', 'boobs_warden_reg_1', 'hat_1']);
  assert.deepEqual(layers('secretary_', 3), ['body_secretary_3', 'face_1', 'hair_purple_1']);
});

test('another actor\'s stand picture is reported as not drawn', () => {
  const run = setup();
  const steps = timeline(run, [cmd('Tachie showRight 1 0 0 80'), ...say('One.')]);
  assert.equal(steps[0].standee, true);
  assert.deepEqual(names(steps[0]), []);
});
