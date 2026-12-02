import { test } from 'node:test';
import assert from 'node:assert/strict';
import { c, load, plain } from './helpers.mjs';

const say = text => [c(101, 0, ['', 0, 0, 2]), c(401, 0, [text])];
const cmd = (plugin, name, args) => c(357, 0, [plugin, name, '', Object.assign({ volume: 'default', pitch: '100', pan: '0' }, args)]);
const bgm = id => cmd('SH_PlayBGMMZ', 'PlayBGM', { bgmid: id });
const bgs = (name, args) => cmd('SH_PlayBGSMZ', name, args);
const se = (name, id) => cmd('SH_PlaySEMZ', name, { seid: id });

const plugins = 'var $plugins = ' + JSON.stringify([
  { name: 'SH_PlayBGMMZ', status: true, parameters: { defvolume: '70', varvolume: '51' } },
  { name: 'SH_PlayBGSMZ', status: true, parameters: { defvolume: '10', defevevolume: '80', defbgvvolume: '60', bgvswitch: '3', varvolume: '52' } },
  { name: 'SH_PlaySEMZ', status: true, parameters: { defvolume: '80', voiceswitch: '4' } },
  { name: 'SH_PlayMEMZ', status: true, parameters: { defvolume: '75' } },
  { name: 'UniqueDataLoader', status: true, parameters: { UniqueDataList: JSON.stringify([JSON.stringify({ PropertyName: 'selist', JsonFileName: 'Sounds' })]) } },
]) + ';';

const files = {
  'data/BgmList.json': { THEME: 'song', QUIET: '' },
  'data/BgsList.json': { RAIN: 'rain', HUM: 'loops/hum' },
  'data/BgvList.json': { breath: { File: 'voice/breath', noLoopFlag: '' }, sigh: { File: 'voice/sigh', noLoopFlag: 'on' } },
  'data/Sounds.json': { DOOR: 'door' },
  'data/TalkList.json': { t1: 'talk/one' },
  'data/MeList.json': { Id: ['', 'WIN'], File: ['', 'fanfare'] },
};

async function setup() {
  const run = load(['constants.js', 'scenes.js', 'parser.js', 'skit.js', 'list-audio.js', 'scene-script.js']);
  run(`var S = { actors: [''], variables: [], switches: [], commonEvents: [], maps: new Map() }`);
  run('globalThis').__p = plugins;
  run('globalThis').__read = path => Promise.resolve(files[path] ? JSON.stringify(files[path]) : null);
  await run('S.listAudio = listAudioConfig(__p), listAudioLoad(S.listAudio, __read)');
  return list => {
    run('globalThis').__l = list;
    return plain(run('sceneTimeline(__l)'));
  };
}

test('without these plugins there are no settings', () => {
  const run = load(['list-audio.js']);
  assert.equal(run('listAudioConfig("var $plugins = [];")'), null);
});

test('ids become the files of the lists, with the plugins\' default volumes', async () => {
  const play = await setup();
  const [a, b] = play([bgm('THEME'), bgs('PlayBGS', { bgsid: 'RAIN' }), se('PlaySE', 'DOOR'), ...say('one'),
    bgm('QUIET'), cmd('SH_PlayMEMZ', 'PlayME', { meid: 'WIN', volume: '40' }), se('PlaySE', 'NOPE'), ...say('two')]);
  assert.deepEqual(a.bgm, { name: 'song', volume: 70, pitch: 100 });
  assert.deepEqual(a.bgs, { name: 'rain', volume: 10, pitch: 100 });
  assert.deepEqual(a.sounds, [{ kind: 'se', at: 0, name: 'door', volume: 80, pitch: 100 }]);
  assert.equal(b.bgm, null);
  assert.deepEqual(b.sounds, [{ kind: 'me', at: 0, name: 'fanfare', volume: 40, pitch: 100 }]);
});

test('the event BGS and the voice run on lines of their own', async () => {
  const play = await setup();
  const steps = play([bgs('PlayEventBGS', { bgsid: 'HUM' }), bgs('PlayBGV', { bgvid: 'breath' }), se('PlayVoice', 't1'), ...say('one'),
    bgs('StopEventBGS', {}), bgs('PlayBGV', { bgvid: 'sigh' }), ...say('two')]);
  assert.deepEqual(steps[0].lines, { 2: { name: 'loops/hum', volume: 80, pitch: 100 }, 5: { name: 'voice/breath', volume: 60, pitch: 100 } });
  assert.equal(steps[0].sounds[0].name, 'talk/one');
  assert.equal(steps[0].bgs, null);
  assert.deepEqual(steps[1].lines, {});
  assert.deepEqual(steps[1].sounds, [{ kind: 'voice', at: 0, name: 'voice/sigh', volume: 60, pitch: 100, dir: 'bgs' }]);
});

test('voices stay silent once their switches are turned off', async () => {
  const play = await setup();
  const [a] = play([c(121, 0, [3, 4, 1]), bgs('PlayBGV', { bgvid: 'breath' }), se('PlayVoice', 't1'), ...say('one')]);
  assert.equal(a.lines, null);
  assert.deepEqual(a.sounds, []);
});
