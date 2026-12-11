/* ── RPG Maker MV/MZ event parser ────────────────────── */

function describeCondition(params) {
  if (!params || !params.length) return 'Condition';
  const type = params[0];
  const typeName = CONDITION_TYPES[type] ?? 'Cond';
  let detail = '';
  if (type === 0 && typeof S !== 'undefined') {
    const sw = S.switches[params[1]];
    detail = sw ? `: ${sw}` : ` #${params[1]}`;
  } else if (type === 1 && typeof S !== 'undefined') {
    const v = S.variables[params[1]];
    detail = v ? `: ${v}` : ` #${params[1]}`;
  } else if (type === 4 && typeof S !== 'undefined') {
    const a = S.actors[params[1]];
    detail = a ? `: ${a}` : ` #${params[1]}`;
  }
  return `If [${typeName}${detail}]`;
}

function resolveTextCodes(str) {
  if (typeof locText === 'function') str = locText(str);   // plugin text keys (loc.js)
  if (!str || typeof S === 'undefined') return str ? textTags(str) : '';
  return textTags(str)
    .replace(/\\[Nn]\[(\d+)\]/g, (_, n) => parserName(S.actors[+n]) || `\\N[${n}]`)
    .replace(/\\[Vv]\[(\d+)\]/g, (_, n) => {
      const name = S.variables[+n];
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
    .replace(/\bv\[(\d+)\]/g, (_, n) => name(hasS && S.variables, +n, 'variable'))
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
