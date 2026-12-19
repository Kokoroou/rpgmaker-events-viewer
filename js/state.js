/* ── Global state ─────────────────────────────────────── */
const S = {
  maps:             new Map(),  // mapId → { mapId, mapName, events } (read, with events)
  mapFiles:         new Map(),  // mapId → Map###.json not read yet (loader.js)
  bgDone:           null,       // Promise: background map reading finished
  commonEvents:     [],
  mapInfos:         {},         // mapId → {name, parentId, order, expanded}
  selectedMapId:    null,
  selectedEvId:     null,
  selectedPage:     0,
  detailOpen:       false,
  actors:           [],         // index → actor name
  actorDb:          [],         // index → actor name in Actors.json, untouched ($dataActors)
  actorStart:       [],         // index → { name, classId, equips } at the start (Actors.json)
  startMapId:       0,          // the map the game starts on (System.json)
  party:            [],         // actor ids in the starting party (System.json)
  variables:        [],         // index → variable name
  switches:         [],         // index → switch name
  db:               null,       // MV / MZ database names by id: { items, weapons, armors, skills, states, classes } (loader.js)
  currentNodes:     [],
  currentPage:      null,       // current page object {list} (read-only)
  collapsedFolders: new Set(),  // mapIds the user has manually collapsed
  scenesExpanded:   false,      // sidebar lists every scene, not the first few
  search:           '',         // sidebar search box (search.js); results replace the tree
  searchExpanded:   { scenes: false, events: false },   // every result, not the first few
  folderHandle:     null,       // directory handle of the open folder, for the switch to Assets (memory only; js/handoff.js)
  sceneEntry:       null,       // the page on screen as a scene: what the Play buttons play (app.js, player.js)
  selectedAdv:      null,       // the scenario shown in the Scenes list, if any (adv.js)
  adv:              null,       // TS_ADVsystem settings of the open game (adv.js; null when not used)
  advScenes:        [],         // TS_ADVsystem scenario scenes: { id, name, list, stats } (adv.js)
  skit:             null,       // TRP_Skit portrait settings from js/plugins.js (skit.js)
  troops:           null,       // MV / MZ: per troop its battle event pages' lists (Troops.json, scenes.js)
  menuCommons:      null,       // common events a menu plugin runs in a menu screen, from js/plugins.js (scenes.js)
  tachie:           false,      // Saba_Tachie is enabled: its conversations are scenes (scenes.js)
  msgRows:          0,          // lines of the game's message window, from js/plugins.js (0 = the engine's 4)
  spine:            null,       // PictureSpine's skeleton files, from js/plugins.js (spine.js)
  loc:              null,       // plugin text keys → text, from the game's loc/ files (loc.js)
  save:             null,       // an open save file (save.js): switches, variables, self switches, actors, party (memory only)
};
