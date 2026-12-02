/* Pure board logic shared by the webview (window.BoardLogic) and the tests (require). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) { module.exports = factory(); }
  else { root.BoardLogic = factory(); }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /**
   * Where a dropped card goes in the project's global order.
   * cellIds:  item ids currently rendered in the target cell, top to bottom
   *           (may include the dragged item when reordering inside one cell).
   * draggedId: the moved item.
   * beforeId:  the card right below the insertion line, or null for the end.
   * Returns afterId (null = top of the project) and whether a position write is needed.
   */
  function computeDrop(cellIds, draggedId, beforeId) {
    var list = cellIds.filter(function (id) { return id !== draggedId; });
    if (list.length === 0) { return { afterId: null, positionChange: false, index: 0 }; }
    var orig = cellIds.indexOf(draggedId);
    // A line directly above the dragged card means "the card that follows it".
    if (beforeId === draggedId) { beforeId = orig >= 0 && orig + 1 < cellIds.length ? cellIds[orig + 1] : null; }
    var idx = beforeId == null ? -1 : list.indexOf(beforeId);
    if (idx < 0) { idx = list.length; }
    var afterId = idx === 0 ? null : list[idx - 1];
    if (orig >= 0) {
      var origAfter = orig === 0 ? null : cellIds[orig - 1];
      if (origAfter === afterId) { return { afterId: afterId, positionChange: false, index: idx }; }
    }
    return { afterId: afterId, positionChange: true, index: idx };
  }

  /** Reorder an items array the way the server will after setPosition. */
  function applyPosition(items, itemId, afterId) {
    var from = items.findIndex(function (i) { return i.id === itemId; });
    if (from < 0) { return items; }
    var out = items.slice();
    var moved = out.splice(from, 1)[0];
    if (afterId == null) { out.unshift(moved); return out; }
    var at = out.findIndex(function (i) { return i.id === afterId; });
    out.splice(at < 0 ? out.length : at + 1, 0, moved);
    return out;
  }

  function fieldKey(name) { return String(name).toLowerCase().replace(/\s+/g, '-'); }

  function parseFilter(text) {
    var tokens = String(text || '').match(/(-?[\w-]+:("[^"]*"|\S+))|("[^"]*")|\S+/g) || [];
    return tokens.map(function (t) {
      var neg = t.charAt(0) === '-' && t.indexOf(':') > 0;
      var body = neg ? t.slice(1) : t;
      var m = body.match(/^([\w-]+):(.*)$/);
      if (!m) { return { kind: 'text', value: body.replace(/"/g, '').toLowerCase() }; }
      return {
        kind: 'field', neg: neg, key: m[1].toLowerCase(),
        values: m[2].replace(/"/g, '').split(',').map(function (s) { return s.toLowerCase(); }).filter(Boolean)
      };
    });
  }

  /** String form of an item's value for a field (option name, number, date, text) or null. */
  function valueText(model, item, field) {
    var v = item.values[field.id];
    if (!v) { return null; }
    if (v.optionId !== undefined) {
      var o = (field.options || []).find(function (x) { return x.id === v.optionId; });
      return o ? o.name : null;
    }
    if (v.number !== undefined) { return String(v.number); }
    if (v.date !== undefined) { return v.date; }
    if (v.text !== undefined) { return v.text; }
    return null;
  }

  function filterValues(model, item, key) {
    if (key === 'assignee') { return item.assignees.map(function (a) { return a.login.toLowerCase(); }); }
    if (key === 'repo') { return item.repo ? [item.repo.toLowerCase()] : []; }
    if (key === 'is') {
      var out = [item.state];
      out.push(item.type === 'DraftIssue' ? 'draft' : item.type === 'Issue' ? 'issue' : 'pr');
      return out;
    }
    var f = model.fields.find(function (x) { return fieldKey(x.name) === key; });
    if (!f || (f.type !== 'SINGLE_SELECT' && f.type !== 'NUMBER' && f.type !== 'DATE' && f.type !== 'TEXT')) { return null; }
    var t = valueText(model, item, f);
    return t === null ? [] : [t.toLowerCase()];
  }

  function matches(model, item, q) {
    for (var i = 0; i < q.length; i++) {
      var t = q[i];
      if (t.kind === 'text') {
        var hay = (item.title + ' #' + (item.number || '') + ' ' + (item.repo || '')).toLowerCase();
        if (hay.indexOf(t.value) < 0) { return false; }
        continue;
      }
      if (t.key === 'no') {
        var empty = t.values.every(function (k) { var v = filterValues(model, item, k); return v !== null && v.length === 0; });
        if (empty === t.neg) { return false; }
        continue;
      }
      var vals = filterValues(model, item, t.key);
      if (vals === null) { continue; }
      var exact = t.key === 'is' || t.key === 'assignee';
      var hit = t.values.some(function (want) {
        return vals.some(function (x) { return exact ? x === want : x === want || x.indexOf(want) >= 0; });
      });
      if (hit === t.neg) { return false; }
    }
    return true;
  }

  function filterItems(model, text) {
    var q = parseFilter(text);
    if (!q.length) { return model.items.slice(); }
    return model.items.filter(function (it) { return matches(model, it, q); });
  }

  function optionOf(item, fieldId) {
    var v = item.values[fieldId];
    return v && v.optionId !== undefined ? v.optionId : null;
  }

  /** Columns (or lanes) for a single-select field: its options, plus "No X" when needed. */
  function groupsOf(model, fieldId, allItems) {
    var f = model.fields.find(function (x) { return x.id === fieldId; });
    if (!f) { return []; }
    var groups = (f.options || []).map(function (o) {
      return { optionId: o.id, name: o.name, color: o.color, description: o.description };
    });
    if (allItems.some(function (it) { return optionOf(it, fieldId) === null; })) {
      groups.push({ optionId: null, name: 'No ' + f.name, color: 'GRAY', description: '' });
    }
    return groups;
  }

  /** Segmented progress: at most 20 segments, `on` scaled to the completion ratio. */
  function segments(total, completed) {
    if (!total) { return { n: 0, on: 0 }; }
    var n = Math.min(total, 20);
    var on = Math.round((Math.min(completed, total) / total) * n);
    return { n: n, on: on };
  }

  var NUMBER_RE = /^-?\d+(\.\d+)?$/;
  /** Parse number input: {ok:true, value:number} or {ok:false, error}. Empty is an error; clearing is explicit. */
  function parseNumber(s) {
    var t = String(s == null ? '' : s).trim();
    if (!t) { return { ok: false, error: 'Enter a number or use Clear' }; }
    if (!NUMBER_RE.test(t)) { return { ok: false, error: 'Not a number' }; }
    var n = Number(t);
    if (!isFinite(n)) { return { ok: false, error: 'Not a number' }; }
    return { ok: true, value: n };
  }

  function isValidDate(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) { return false; }
    var d = new Date(s + 'T00:00:00Z');
    return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
  }

  var COLORS = ['GRAY', 'BLUE', 'GREEN', 'YELLOW', 'ORANGE', 'RED', 'PINK', 'PURPLE'];
  function colorClass(color) { return 'c-' + (COLORS.indexOf(color) >= 0 ? color : 'GRAY'); }

  return {
    computeDrop: computeDrop, applyPosition: applyPosition, parseFilter: parseFilter,
    matches: matches, filterItems: filterItems, valueText: valueText, optionOf: optionOf,
    groupsOf: groupsOf, segments: segments, parseNumber: parseNumber, isValidDate: isValidDate,
    colorClass: colorClass, fieldKey: fieldKey
  };
});
