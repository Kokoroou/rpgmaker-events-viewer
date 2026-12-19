import assert from 'node:assert/strict';
import { test } from 'node:test';
import { c, load, plain } from './helpers.mjs';

const enc = (text, key = 255) => {
  let out = '';
  for (let i = 0; i < text.length; i++) out += String.fromCharCode(text.charCodeAt(i) ^ key);
  return out;
};

function setup(extra = '') {
  const run = load(['constants.js', 'parser.js', 'scenes.js', 'scene-script.js', 'adv.js']);
  run(`var S = { actors: ['', 'Harold'], actorStart: [], actorDb: [], variables: [], switches: [], party: [],
    commonEvents: [], maps: new Map(), msgRows: 0 }; ${extra}`);
  const parse = (text, cfg, defaults) => run('advParse')(text, cfg || { screen: { width: 816, height: 624 } }, defaults || {});
  const timeline = list => plain(run('sceneTimeline')(list, () => null));
  return { run, parse, timeline };
}

const msgText = s => (s.msg ? s.msg.text : null);

test('advConfig: TS_ADVsystem settings, decode extension and key, screen size', () => {
  const run = load(['constants.js', 'media.js', 'adv.js']);
  const cfg = run('advConfig');
  const withDecode = JSON.stringify([
    { name: 'YEP_CoreEngine', status: true, parameters: { 'Screen Width': '1280', 'Screen Height': '720' } },
    { name: 'TS_ADVsystem', status: true, parameters: {} },
    { name: 'TS_Decode', status: true, parameters: { Decode: 'true', Key: '17' } },
  ]);
  assert.deepEqual(plain(cfg(withDecode)), { decode: true, key: 17, ext: '.sl', screen: { width: 1280, height: 720 } });
  const plainText = JSON.stringify([
    { name: 'TS_ADVsystem', status: true, parameters: {} },
    { name: 'TS_Decode', status: true, parameters: { Decode: 'false', Key: '255' } },
  ]);
  assert.deepEqual(plain(cfg(plainText)), { decode: false, key: 255, ext: '.txt', screen: null });
  assert.equal(cfg(JSON.stringify([{ name: 'TS_ADVsystem', status: false, parameters: {} }])), null);
  assert.equal(cfg(JSON.stringify([{ name: 'Other', status: true, parameters: {} }])), null);
  assert.equal(cfg('not json'), null);
});

test('advDecode: XOR of every character with the key', () => {
  const run = load(['constants.js', 'adv.js']);
  const dec = run('advDecode');
  const text = '[Hero:] Hello.\n@bs f=Hero@smile\n';
  assert.equal(dec(enc(text, 255), 255), text);
  assert.equal(dec(enc(text, 17), 17), text);
  assert.equal(dec(text, 0), text);
});

test('scenario: dialogue, speaker, voice, pictures, music, choices and fades become a timeline', () => {
  const { parse, timeline } = setup();
  const scenario = [
    '; a synthetic script',
    '@bg f=sky',
    '@bgm f=theme vol=70 t=0',
    '@se f=door',
    '@bs f=Hero@smile t=0',
    '@bs f=Rival@calm x=200 t=0',
    '@voice f=vm1',
    '@mes_win back=1 pos=1',
    '[Hero:]  Hello there.\\nWelcome.',
    ' A quiet narration.',
    '[Rival:/rival01]  Yours?\\nMaybe.',
    '@select s1=Stay/*stay s2=Leave/*leave',
    '*stay',
    '[Hero:] Staying.',
    '@end',
    '*leave',
    '[Hero:] Leaving.',
    'Still here.',
    '@fade type=out',
    '@end',
  ].join('\n');
  const list = parse(scenario, { screen: { width: 816, height: 624 } }, { body: 'Suit' });
  const steps = timeline(list);

  assert.equal(steps[0].msg.name, 'Hero');
  assert.equal(steps[0].msg.text, 'Hello there.\nWelcome.');
  assert.equal(steps[0].msg.background, 1);
  assert.equal(steps[0].msg.position, 1);
  assert.equal(steps[0].bgm.name, 'theme');
  assert.equal(steps[0].bgm.volume, 70);
  assert.deepEqual(steps[0].sounds.map(s => [s.kind, s.name]), [['se', 'door'], ['voice', 'vm1']]);
  assert.equal(steps[1].msg.name, '');
  assert.equal(steps[1].msg.text, 'A quiet narration.');
  assert.equal(steps[2].msg.name, 'Rival');
  assert.equal(steps[2].msg.text, 'Yours?\nMaybe.');
  assert.deepEqual(steps[2].sounds.map(s => [s.kind, s.name]), [['voice', 'rival01']]);

  const pics = steps[0].pics;
  assert.deepEqual(Object.keys(pics).map(Number).sort((a, b) => a - b), [1, 12, 15, 22, 25]);
  assert.equal(pics[1].name, 'sky');
  assert.equal(pics[1].center, true);
  assert.equal(pics[12].name, 'Hero_Suit');
  assert.equal(pics[15].name, 'Hero@smile');
  assert.equal(pics[15].center, true);
  assert.equal(pics[22].name, 'Rival_Suit');
  assert.equal(pics[25].name, 'Rival@calm');
  assert.equal(pics[25].x, 200);

  const ci = steps.findIndex(s => s.choices);
  assert.ok(ci >= 0);
  assert.deepEqual(steps[ci].choices.items, ['Stay', 'Leave']);
  assert.equal(steps[ci].choices.chosen, 1);   // the richer branch is preselected
  assert.equal(msgText(steps[ci + 1]), 'Leaving.');
  assert.equal(msgText(steps[ci + 2]), 'Still here.');
  assert.equal(steps[ci + 3].msg, null);
  assert.equal(steps[ci + 3].fade, true);

  // choosing the other branch follows its label and stops at its @end
  const { run, parse: parseAlt, timeline: timelineAlt } = setup();
  const list2 = parseAlt(scenario, { screen: { width: 816, height: 624 } }, { body: 'Suit' });
  const t = plain(timelineAlt(list2));
  const j = t.findIndex(s => s.choices);
  const alt = plain(run('sceneChoose')(t, j, 0, () => null));
  assert.equal(alt[ci + 1].msg.text, 'Staying.');
  assert.equal(alt.length, ci + 2);
});

test('waits and moves become animation frames (shown, moved, then erased)', () => {
  const { parse, timeline } = setup();
  const steps = timeline(parse([
    '@bs f=Hero@smile t=500',
    '@wait t=1000',
    '@move f=Hero@ x=100 y=0 w=120 h=80 opa=128 t=500 wt=1',
    '[Hero:] Moved.',
    '@move_f f=Hero@ out=l t=0 wt=0',
    'Gone.',
  ].join('\n'), {}, { body: 'Suit' }));
  assert.equal(steps[0].msg.text, 'Moved.');
  assert.equal(steps[0].anim.length, 2);
  assert.equal(steps[0].anim[0].wait, 30);
  assert.equal(steps[0].anim[1].wait, 30);
  const moved = steps[0].pics[15];
  assert.deepEqual([moved.x, moved.y, moved.sx, moved.sy, moved.opacity, moved.center], [100, 0, 120, 80, 128, true]);
  assert.equal(steps[1].msg.text, 'Gone.');
  assert.deepEqual(Object.keys(steps[1].pics), []);
});

test('@move_f in slides a profile in from outside the stage to a quarter of its width', () => {
  const { parse, timeline } = setup();
  const steps = timeline(parse([
    '@move_f f=Visitor@calm face=0 in=r t=0 wt=0',
    '[Hero:] Enter.',
  ].join('\n'), { screen: { width: 800, height: 600 } }));
  const pic = steps[0].pics[15];
  assert.equal(pic.name, 'Visitor@calm');
  assert.equal(pic.x, 800 / 4);
  assert.equal(pic.center, true);
});

test('macro expansions: @bgf shows an EV picture, @fin stops sound and shows its background', () => {
  const { parse, timeline } = setup();
  const steps = timeline(parse([
    '@bgf bg=scene1 t=0',
    'One.',
    '@fin bg=scene2 se=chime',
    'Two.',
  ].join('\n')));
  assert.equal(steps[0].pics[15].name, 'scene1');
  assert.equal(steps[1].pics[15].name, 'scene2');
  assert.ok(steps[1].sounds.some(s => s.kind === 'se' && s.name === 'chime'));
});

test('@if, @switches and @variables choose and jump between labels', () => {
  const { parse, timeline } = setup();
  const scenario = [
    '@switches id=4 val=1',
    '@if eval=s(4)==true ok=calc:set_v(7,5) bad=jump:*no',
    '[Hero:] Yes.',
    '@end',
    '*no',
    '[Hero:] No.',
    '@end',
  ].join('\n');
  const yes = timeline(parse(scenario));
  assert.equal(yes[0].msg.text, 'Yes.');
  assert.equal(yes[0].state.vars[7], 5);
  assert.equal(yes.length, 1);

  const no = timeline(parse(scenario.replace('val=1', 'val=0')));
  assert.equal(no[0].msg.text, 'No.');
  assert.equal(no.length, 1);

  const branch = timeline(parse([
    '@variables id=1 val=2',
    '@if eval=v(1)>=2 ok=jump:*high bad=jump:*low',
    '*low',
    'Low.',
    '@end',
    '*high',
    'High.',
    '@end',
  ].join('\n')));
  assert.equal(branch[0].msg.text, 'High.');
});

test('unknown macros and map-only commands are skipped, never thrown', () => {
  const { parse, timeline } = setup();
  const steps = timeline(parse([
    '@route route=down:4 id=AC0',
    '@invisible type=on',
    '@qk t=500',
    '@huki b=1',
    '@unknown_macro x=1',
    'Only line.',
  ].join('\n')));
  assert.equal(steps.length, 1);
  assert.equal(steps[0].msg.text, 'Only line.');
});

// TS_ADVsystem scenarios loaded from a folder pick: www/scenario and scenario/ beside it,
// plugin defaults, and the Scenes list.
function loaderSetup() {
  const calls = { status: [], sidebar: 0, selected: [], failed: [], committed: 0, closed: 0, counted: [] };
  const cls = () => ({ remove() {}, add() {} });
  const Loader = {
    active: false,
    open() { Loader.active = true; },
    step() {}, detail() {}, progress() {},
    commit() { calls.committed++; },
    fail(m) { calls.failed.push(m); },
    close() { Loader.active = false; calls.closed++; },
    check() {},
  };
  const get = load(['constants.js', 'parser.js', 'state.js', 'decrypt-rgssad.js', 'rgss.js', 'xyz.js', 'lcf.js',
    'scenes.js', 'scene-script.js', 'media.js', 'adv.js', 'report.js', 'analytics.js', 'loader.js'], {
    location: { hostname: 'localhost' }, navigator: {}, URLSearchParams,
    EL: { scanStatus: {}, switchTool: {}, sidebar: { classList: cls() }, sbResizer: { classList: cls() } },
    setTimeout, clearTimeout, DOMException, Loader, TextDecoder, TextEncoder, console,
  });
  get('globalThis').__calls = calls;
  get('setStatus = (k, h) => __calls.status.push([k, h]); renderSidebar = () => __calls.sidebar++; selectMap = id => __calls.selected.push(id);');
  get('countEvent = n => { __calls.counted.push(n); return Promise.resolve(); }');
  return { get, calls };
}

const fakeFile = (path, text) => ({
  name: path.split('/').pop(),
  webkitRelativePath: path,
  text: async () => text,
  arrayBuffer: async () => new TextEncoder().encode(text).buffer,
});

test('loads scenario scenes beside the www folder and lists them with the other scenes', async () => {
  const { get, calls } = loaderSetup();
  const plugins = JSON.stringify([
    { name: 'TS_ADVsystem', status: true, parameters: {} },
    { name: 'TS_Decode', status: true, parameters: { Decode: 'true', Key: '255' } },
  ]);
  const files = [
    fakeFile('Pack/www/data/MapInfos.json', JSON.stringify([null, { name: 'Field', parentId: 0, order: 1, expanded: true }])),
    fakeFile('Pack/www/data/Actors.json', JSON.stringify([null, { name: 'Harold', classId: 1, equips: [] }])),
    fakeFile('Pack/www/data/System.json', JSON.stringify({ switches: [], variables: [], partyMembers: [1] })),
    fakeFile('Pack/www/data/CommonEvents.json', JSON.stringify([null])),
    fakeFile('Pack/www/data/Map001.json', JSON.stringify({ events: [null, { id: 1, name: 'Guard', x: 0, y: 0,
      pages: [{ list: [c(101, 0, ['']), c(401, 0, ['Halt']), c(0, 0)] }] }] })),
    fakeFile('Pack/www/js/plugins.js', plugins),
    fakeFile('Pack/www/js/plugins/TS_ADVsystem.js', 'ADV_System.prototype.initialize = function() { this.DEFAULT_NAME = { BODY:"Suit", OP:"NO", OP2:"NO" }; };'),
    fakeFile('Pack/www/scenario/001.sl', enc('@bs f=Hero@smile t=0\n[Hero:] Hello from inside www.\n')),
    fakeFile('Pack/www/scenario/001.txt', 'not the preferred extension'),
    fakeFile('Pack/www/scenario/helper.sl', enc('@invisible type=on\n@through type=off\n')),
    fakeFile('Pack/scenario/002.sl', enc('@bg f=sky\n[Rival:] Hello from beside www.\n')),
  ];
  await get('loadFolder')(files);
  await get('S.bgDone');
  for (let i = 0; i < 100 && get('S.advScenes.length') < 2; i++) await new Promise(r => setTimeout(r, 5));

  const scenes = plain(get('findScenes()').map(s => ({ kind: s.kind, name: s.name, where: s.where, messages: s.stats.messages })));
  assert.deepEqual(scenes.filter(s => s.kind === 'adv'), [
    { kind: 'adv', name: '001', where: 'Scenario', messages: 1 },
    { kind: 'adv', name: '002', where: 'Scenario', messages: 1 },
  ]);
  assert.ok(calls.sidebar >= 2);
  const first = get('findScenes()').find(s => s.kind === 'adv' && s.name === '001');
  const steps = plain(get('sceneTimeline')(first.list, () => null));
  assert.equal(steps[0].msg.name, 'Hero');
  assert.equal(steps[0].msg.text, 'Hello from inside www.');
  assert.equal(steps[0].pics[12].name, 'Hero_Suit');   // DEFAULT_NAME.BODY read from the plugin source
  assert.equal(steps[0].pics[15].name, 'Hero@smile');
});

test('remote game link: the media root carries scenario files and the plugin source', async () => {
  const { get } = loaderSetup();
  const seen = [];
  const api = { blob: rel => { seen.push(rel); return Promise.resolve({ text: async () => 'x' }); } };
  const root = get('remoteMedia')({
    'scenario/001.sl': 10, 'js/plugins/TS_ADVsystem.js': 20, 'js/plugins.js': 30,
    'data/Map001.json': 40, 'img/pictures/a.png': 50, 'notes.txt': 60,
  }, api);
  const dir = await root.list('scenario');
  assert.deepEqual([...dir.keys()], ['001.sl']);
  assert.equal(await (await root.file(dir.get('001.sl'))).text(), 'x');
  assert.ok((await root.list('js/plugins')).has('ts_advsystem.js'));
  assert.equal((await root.list('data')).size, 0);
  assert.deepEqual(seen, ['scenario/001.sl']);
});
