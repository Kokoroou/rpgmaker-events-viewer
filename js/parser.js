/* ── RPG Maker MV/MZ event parser ────────────────────── */

// A Conditional Branch (111) in words, with its comparison: "If [Variable #3: Level] ≥ 10",
// "If has [Item #1: Potion]". Names come from the game's data (System.json, Actors.json,
// Items/Weapons/Armors/Skills/States/Classes.json via S.db); an unknown one keeps its id.
const COND_OPS_VAR   = ['=', '≥', '≤', '>', '<', '≠'];
const COND_OPS_GOLD  = ['≥', '≤', '<'];
const COND_DIRS      = { 2: 'down', 4: 'left', 6: 'right', 8: 'up' };
const COND_VEHICLES  = ['Boat', 'Ship', 'Airship'];
const COND_BUTTONS   = { ok: 'OK', cancel: 'Cancel', shift: 'Shift', down: 'Down', left: 'Left', right: 'Right',
  up: 'Up', pageup: 'Page Up', pagedown: 'Page Down' };
const COND_PRESS     = ['is pressed', 'is triggered', 'is repeated'];

function describeCondition(params) {
  if (!params || !params.length) return 'Condition';
  const p = params, type = p[0];
  const hasS = typeof S !== 'undefined';
  const list = key => (hasS && S[key]) || [];
  const db = key => (hasS && S.db && S.db[key]) || [];
  // [Kind: Name] for switches and actors, [Kind #id] without a name.
  const named = (kind, names, id) => names[id] ? `[${kind}: ${names[id]}]` : `[${kind} #${id}]`;
  // [Kind #id: Name] for variables and database entries.
  const withId = (kind, names, id) => names[id] ? `[${kind} #${id}: ${names[id]}]` : `[${kind} #${id}]`;
  const entry = (kind, key, id) => withId(kind, db(key), id);
  const onOff = v => (v === 1 ? 'is OFF' : 'is ON');
  switch (type) {
    case 0: return `If ${named('Switch', list('switches'), p[1])} ${onOff(p[2])}`;
    case 1: {
      const op = COND_OPS_VAR[p[4]] || '?';
      const v = id => {
        const name = parserVariable(id);
        return name ? `[Variable #${id}: ${name}]` : `[Variable #${id}]`;
      };
      return `If ${v(p[1])} ${op} ${p[2] === 1 ? v(p[3]) : String(p[3])}`;
    }
    case 2: return `If [Self Switch ${p[1]}] ${onOff(p[2])}`;
    case 3: {
      const sec = Number(p[1]) || 0;
      return `If [Timer] ${p[2] === 1 ? '≤' : '≥'} ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
    }
    case 4: {
      const actor = named('Actor', list('actors'), p[1]);
      switch (p[2]) {
        case 0: return `If ${actor} is in the party`;
        case 1: return `If ${actor} is named "${p[3] ?? ''}"`;
        case 2: return `If ${actor} is ${entry('Class', 'classes', p[3])}`;
        case 3: return `If ${actor} knows ${entry('Skill', 'skills', p[3])}`;
        case 4: return `If ${actor} has ${entry('Weapon', 'weapons', p[3])} equipped`;
        case 5: return `If ${actor} has ${entry('Armor', 'armors', p[3])} equipped`;
        case 6: return `If ${actor} is ${entry('State', 'states', p[3])}`;
        default: return `If ${actor}`;
      }
    }
    case 5: {
      const enemy = `[Enemy #${(Number(p[1]) || 0) + 1}]`;
      return p[2] === 1 ? `If ${enemy} is ${entry('State', 'states', p[3])}` : `If ${enemy} has appeared`;
    }
    case 6: {
      const who = p[1] < 0 ? '[Player]' : p[1] === 0 ? '[This Event]' : `[Event #${p[1]}]`;
      return `If ${who} faces ${COND_DIRS[p[2]] || p[2]}`;
    }
    case 7: return `If [Gold] ${COND_OPS_GOLD[p[2]] || '?'} ${p[1]}`;
    case 8: return `If ${p[2] === 1 ? 'does not have' : 'has'} ${entry('Item', 'items', p[1])}`;   // p[2]: RM2k only (lcf.js)
    case 9:
    case 10: {
      const it = type === 9 ? entry('Weapon', 'weapons', p[1]) : entry('Armor', 'armors', p[1]);
      return `If has ${it}${p[2] ? ' (equipped counts)' : ''}`;
    }
    case 11: {
      const b = COND_BUTTONS[p[1]] || p[1];
      return `If [Button: ${b}] ${COND_PRESS[p[2]] || COND_PRESS[0]}`;
    }
    case 12: {
      const code = String(p[1] ?? '').trim();
      return code ? `If [Script] ${code}` : 'If [Script]';
    }
    case 13: return `If [Vehicle: ${COND_VEHICLES[p[1]] || '#' + p[1]}] is driven`;
    default: return `If [${CONDITION_TYPES[type] ?? 'Cond'}]`;
  }
}

// Names by id from a database file (Items.json …: [null, {id, name}, …]), for describeCondition().
function dbNames(text) {
  let arr;
  try { arr = typeof text === 'string' ? JSON.parse(text.replace(/^\uFEFF/, '')) : text; } catch { return []; }
  if (!Array.isArray(arr)) return [];
  const out = [];
  arr.forEach((it, i) => { if (it && it.name) out[typeof it.id === 'number' ? it.id : i] = String(it.name); });
  return out;
}

// A variable's display name: the default name / Player for a name-input placeholder
// (constants.js), else the variable's name in System data.
function parserVariable(id) {
  if (typeof variableLabel === 'function') return variableLabel(id);
  return (typeof S !== 'undefined' && S.variables && S.variables[id]) || '';
}

function resolveTextCodes(str) {
  if (typeof locText === 'function') str = locText(str);   // plugin text keys (loc.js)
  if (!str || typeof S === 'undefined') return str ? textTags(str) : '';
  return textTags(str)
    .replace(/\\[Nn]\[(\d+)\]/g, (_, n) => parserName(S.actors[+n]) || `\\N[${n}]`)
    .replace(/\\[Vv]\[(\d+)\]/g, (_, n) => {
      const name = parserVariable(+n);
      return name ? `${name}(${n})` : `\\V[${n}]`;
    });
}

// A name in a translated game (translated.js).
function parserName(name) { return name && typeof translatedName === 'function' ? translatedName(name) : name; }

// MPP_ChoiceEX writes a choice's rule inside its text: "if(cond)" hides it when false,
// "en(cond)" greys it out; cond reads switches as s[n] and variables as v[n].
// Returns the text without the rules and a plain-words hint for each.
function choiceParts(str) {
  const hints = [];
  const text = String(str == null ? '' : str).replace(/\s*\b(if|en)\(([^)]*)\)/g, (_, kind, cond) => {
    hints.push((kind === 'if' ? 'shown if ' : 'enabled if ') + choiceCondition(cond));
    return '';
  }).trim();
  return { text, hints };
}

function choiceCondition(cond) {
  const hasS = typeof S !== 'undefined';
  const name = (list, n, word) => (hasS && list && list[n]) || `${word} #${n}`;
  const bare = cond.trim().match(/^(!?)\s*s\[(\d+)\]$/);
  if (bare) return `${name(hasS && S.switches, +bare[2], 'switch')} is ${bare[1] ? 'OFF' : 'ON'}`;
  const words = { '==': ' = ', '===': ' = ', '!=': ' ≠ ', '!==': ' ≠ ', '>=': ' ≥ ', '<=': ' ≤ ', '<': ' < ', '>': ' > ', '&&': ' and ', '||': ' or ' };
  return cond.trim()
    .replace(/\bs\[(\d+)\]/g, (_, n) => name(hasS && S.switches, +n, 'switch'))
    .replace(/\bv\[(\d+)\]/g, (_, n) => parserVariable(+n) || `variable #${n}`)
    .replace(/\s*(===?|!==?|>=|<=|<|>|&&|\|\|)\s*/g, (_, op) => words[op])
    .replace(/\s+/g, ' ');
}

// Parse a single event page command list → { nodes, edges }
// prefix: unique string to namespace node IDs
function parseEventPage(list, prefix) {
  const nodes = [];
  const edges = [];
  let seq = 0;
  const labelMap  = {};  // label name → node id
  const jumpQueue = [];  // {id, target} to resolve after

  function nid() { return `${prefix}_${seq++}`; }

  function parseBlock(startIdx, indent) {
    let i = startIdx;
    let first = null;
    // Where the flow comes from when the next node is added: the previous node, or every
    // branch end of a choice / condition (labelled when the branch itself was empty).
    let tails = [];

    function add(node) {
      nodes.push(node);
      for (const t of tails) edges.push(t.label ? { source: t.id, target: node.id, label: t.label } : { source: t.id, target: node.id });
      if (!first) first = node.id;
      tails = [{ id: node.id }];
    }

    while (i < list.length) {
      const cmd = list[i];

      if (cmd.indent < indent) break;
      // Branch-boundary codes at the same indent belong to the parent caller
      if (cmd.indent === indent &&
          (cmd.code === CMD.WHEN_CHOICE || cmd.code === CMD.CHOICE_END ||
           cmd.code === CMD.ELSE        || cmd.code === CMD.IF_END)) break;
      if (cmd.indent > indent) { i++; continue; }

      switch (cmd.code) {

        case CMD.SHOW_TEXT_CFG: {
          const id = nid();
          const speaker = parserName(sanitizeName((cmd.parameters && cmd.parameters[4]) || ''));
          const faceFile = (cmd.parameters && cmd.parameters[0]) || '';
          const listStart = i;
          const lines = [];
          i++;
          while (i < list.length && list[i].code === CMD.SHOW_TEXT) {
            lines.push(list[i].parameters[0] || '');
            i++;
          }
          add({ id, type: 'dialogue', speaker, faceFile, lines, listStart, listEnd: i });
          break;
        }

        case CMD.SHOW_CHOICES: {
          const id = nid();
          const allChoices = (cmd.parameters && cmd.parameters[0]) || [];
          const choices = allChoices.filter(c => c !== '').map(c => choiceParts(c).text);
          const hints = allChoices.filter(c => c !== '').map(c => choiceParts(c).hints);
          add({ id, type: 'choice', choices, hints, at: i });
          i++;
          const ends = [];

          while (i < list.length) {
            const c = list[i];
            if (c.code === CMD.CHOICE_END && c.indent === indent) { i++; break; }
            if (c.code === CMD.WHEN_CHOICE && c.indent === indent) {
              const ci    = c.parameters[0];
              // Index into the unfiltered list: a blank choice before this one must not shift it.
              const clabel = choiceParts(allChoices[ci] || c.parameters[1] || '').text || `Choice ${ci + 1}`;
              i++;
              const sub = parseBlock(i, indent + 1);
              i = sub.nextIdx;
              if (sub.first) { edges.push({ source: id, target: sub.first, label: clabel }); ends.push(...sub.tails); }
              else ends.push({ id, label: clabel });
            } else {
              i++;
            }
          }
          tails = ends; // the branches meet again after "End"
          break;
        }

        case CMD.IF_CONDITION: {
          const id = nid();
          add({ id, type: 'condition', label: describeCondition(cmd.parameters), params: cmd.parameters, at: i });
          i++;

          const tb = parseBlock(i, indent + 1);
          i = tb.nextIdx;
          const ends = [];
          if (tb.first) { edges.push({ source: id, target: tb.first, label: 'True' }); ends.push(...tb.tails); }
          else ends.push({ id, label: 'True' });
          let hasElse = false;

          if (i < list.length && list[i].code === CMD.ELSE && list[i].indent === indent) {
            i++;
            hasElse = true;
            const eb = parseBlock(i, indent + 1);
            i = eb.nextIdx;
            if (eb.first) { edges.push({ source: id, target: eb.first, label: 'Else' }); ends.push(...eb.tails); }
            else ends.push({ id, label: 'Else' });
          }
          if (!hasElse) ends.push({ id, label: 'Else' }); // false: straight on
          if (i < list.length && list[i].code === CMD.IF_END && list[i].indent === indent) i++;

          tails = ends;
          break;
        }

        case CMD.LABEL: {
          const id = nid();
          const name = cmd.parameters[0];
          add({ id, type: 'label', name, at: i });
          labelMap[name] = id;
          i++;
          break;
        }

        case CMD.JUMP_TO_LABEL: {
          const id = nid();
          const target = cmd.parameters[0];
          add({ id, type: 'jump', target, at: i });
          jumpQueue.push({ id, target });
          i++;
          break;
        }

        case CMD.EVENT_END: { i++; break; }
        default:            { i++; break; }
      }
    }

    return { nextIdx: i, first, tails };
  }

  parseBlock(0, 0);

  // Resolve label jumps
  for (const j of jumpQueue) {
    if (labelMap[j.target]) {
      edges.push({ source: j.id, target: labelMap[j.target], label: '↩ jump', isJump: true });
    }
  }

  return { nodes, edges };
}

// Parse Map###.json → array of { mapId, mapName, events }
// Each event: { id, name, x, y, pages: [{pageIndex, list}] }
function parseMapJson(json, mapId, mapInfos) {
  const mapName = (mapInfos && mapInfos[mapId]?.name) || `Map${String(mapId).padStart(3,'0')}`;
  const events = [];
  for (const ev of (json.events || [])) {
    if (!ev) continue;
    const pages = (ev.pages || []).map((page, pi) => {
      const out = { pageIndex: pi, trigger: page.trigger, list: page.list || [] };
      const c = page.conditions;
      if (c && c.switch1Valid) out.switchId = c.switch1Id;   // its first condition switch
      return out;
    });
    events.push({ id: ev.id, name: ev.name || `EV${ev.id}`, x: ev.x, y: ev.y, pages });
  }
  return { mapId, mapName, events };
}

// Parse CommonEvents.json → array of { id, name, list }
function parseCommonEvents(json) {
  return (json || [])
    .filter(ev => ev && ev.id)
    .map(ev => ({ id: ev.id, name: ev.name || `Common Event ${ev.id}`, list: ev.list || [] }));
}
