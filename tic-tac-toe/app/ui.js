/* The page's behaviour. */
(function () {
  "use strict";

  var KEY = "xo-v1";
  var $ = function (s) { return document.querySelector(s); };
  var boardEl = $("#board");
  var statusEl = $("#status");
  var undoEl = $("#undo");
  var winEl = boardEl.querySelector("svg.win");
  var cells = Array.prototype.slice.call(boardEl.querySelectorAll("[data-cell]"));

  var X_VARIANTS = [
    ["M22 20 C40 38 60 62 79 81", "M78 20 C60 40 40 60 21 80"],
    ["M20 23 Q50 50 80 78", "M80 19 Q52 48 24 82"],
    ["M24 18 L77 80", "M79 24 C60 44 38 62 20 77"]
  ];
  var O_VARIANTS = [
    "M52 18 C28 16 16 38 20 58 C24 80 46 84 64 78 C84 70 86 40 70 26 C62 19 52 17 44 20",
    "M48 16 C72 14 84 40 80 60 C76 82 50 86 34 76 C16 64 16 34 34 22 C42 17 54 15 60 18",
    "M56 20 C30 18 18 44 24 64 C30 84 62 86 76 68 C88 52 80 26 58 18 C50 15 42 17 38 22"
  ];

  var state;
  var timer = null;
  var token = 0;
  var busy = false;
  var winKey = "";

  function fresh() {
    return { mode: "computer", level: "medium", side: "X", moves: [], score: { x: 0, o: 0, d: 0 }, scored: null };
  }

  function boardOf(moves) {
    var b = XO.empty();
    for (var i = 0; i < moves.length; i++) {
      b = XO.play(b, moves[i]);
      if (!b) return null;
    }
    return b;
  }

  function oneOf(v, list) { return list.indexOf(v) >= 0; }
  function count(n) { return typeof n === "number" && Number.isInteger(n) && n >= 0 && n < 1000000; }

  function validate(d) {
    if (!d || typeof d !== "object") return null;
    if (!oneOf(d.mode, ["computer", "two"]) || !oneOf(d.level, ["easy", "medium", "hard"]) || !oneOf(d.side, ["X", "O"])) return null;
    if (!Array.isArray(d.moves) || d.moves.length > 9) return null;
    var s = d.score;
    if (!s || typeof s !== "object" || !count(s.x) || !count(s.o) || !count(s.d)) return null;
    var b = boardOf(d.moves);
    if (!b) return null;
    var r = XO.result(b);
    var scored = d.scored === undefined ? null : d.scored;
    if (r.state === "playing" && scored !== null) return null;
    if (scored !== null && !oneOf(scored, ["x", "o", "d"])) return null;
    return { mode: d.mode, level: d.level, side: d.side, moves: d.moves.slice(), score: { x: s.x, o: s.o, d: s.d }, scored: scored };
  }

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) return fresh();
      return validate(JSON.parse(raw)) || fresh();
    } catch (e) {
      return fresh();
    }
  }

  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* no storage */ }
  }

  function markOfMove(k) { return k % 2 ? "O" : "X"; }

  function canUndo() {
    if (state.mode === "two") return state.moves.length > 0;
    for (var k = 0; k < state.moves.length; k++) if (markOfMove(k) === state.side) return true;
    return false;
  }

  function cancel() {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    token++;
    busy = false;
  }

  function settle() {
    var r = XO.result(boardOf(state.moves));
    if (r.state === "playing") return;
    var key = r.state === "draw" ? "d" : r.winner === "X" ? "x" : "o";
    state.score[key]++;
    state.scored = key;
  }

  function think() {
    cancel();
    var t = XO.turn(boardOf(state.moves));
    if (state.mode !== "computer" || t === null || t === state.side) return;
    busy = true;
    var mine = ++token;
    timer = setTimeout(function () {
      if (mine !== token) return;
      timer = null;
      busy = false;
      var idx = XO.choose(boardOf(state.moves), state.level);
      if (idx !== null && idx !== undefined) {
        state.moves.push(idx);
        settle();
      }
      render();
      save();
    }, 300 + Math.random() * 400);
  }

  function svgOf(mark, variant) {
    var paths = "";
    if (mark === "X") {
      X_VARIANTS[variant].forEach(function (d) { paths += '<path d="' + d + '" pathLength="1"/>'; });
    } else {
      paths = '<path d="' + O_VARIANTS[variant] + '" pathLength="1"/>';
    }
    return '<svg class="mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false">' + paths + "</svg>";
  }

  function tally(n) {
    if (n <= 0) return "";
    var groups = Math.ceil(n / 5);
    var out = "";
    for (var g = 0; g < groups; g++) {
      var inGroup = Math.min(5, n - g * 5);
      var x0 = g * 40;
      for (var k = 0; k < Math.min(4, inGroup); k++) {
        var x = x0 + 5 + k * 8;
        out += '<path d="M' + x + " 4 C" + (x - 1) + " 12 " + (x + 1) + " 20 " + x + ' 28"/>';
      }
      if (inGroup === 5) out += '<path d="M' + (x0 + 0) + " 24 C" + (x0 + 12) + " 18 " + (x0 + 24) + " 12 " + (x0 + 36) + ' 6"/>';
    }
    return '<svg class="tally" viewBox="0 0 ' + (groups * 40) + ' 32" width="' + (groups * 30) + '" height="24" aria-hidden="true" focusable="false">' + out + "</svg>";
  }

  function setScore(id, n) {
    var el = $(id);
    el.setAttribute("data-count", String(n));
    el.innerHTML = tally(n) + (n > 0 ? '<span class="num">' + n + "</span>" : "");
  }

  function center(i) { return [50 + 100 * (i % 3), 50 + 100 * Math.floor(i / 3)]; }

  function render() {
    var board = boardOf(state.moves);
    var r = XO.result(board);
    var over = r.state !== "playing";
    var turn = XO.turn(board);

    cells.forEach(function (cell, i) {
      var mark = board[i];
      var variant = (i + Math.max(0, state.moves.indexOf(i))) % 3;
      var key = mark + variant;
      if (cell._key !== key) {
        cell._key = key;
        cell.innerHTML = mark ? svgOf(mark, variant) : "";
      }
      cell.setAttribute("data-mark", mark);
      cell.setAttribute("aria-disabled", mark || over ? "true" : "false");
      if (r.line && r.line.indexOf(i) >= 0) cell.setAttribute("data-win", ""); else cell.removeAttribute("data-win");
      var what = mark === "X" ? "хрестик" : mark === "O" ? "нолик" : "порожньо";
      cell.setAttribute("aria-label", "Рядок " + (Math.floor(i / 3) + 1) + ", стовпець " + (i % 3 + 1) + ": " + what);
    });

    var wk = r.line ? r.winner + r.line.join("") : "";
    if (wk !== winKey) {
      winKey = wk;
      if (r.line) {
        var a = center(r.line[0]);
        var b = center(r.line[2]);
        var dx = b[0] - a[0];
        var dy = b[1] - a[1];
        var x1 = a[0] - dx * 0.17;
        var y1 = a[1] - dy * 0.17;
        var x2 = b[0] + dx * 0.17;
        var y2 = b[1] + dy * 0.17;
        var mx = (x1 + x2) / 2 + dy * 0.03;
        var my = (y1 + y2) / 2 - dx * 0.03;
        winEl.setAttribute("data-winner", r.winner);
        winEl.innerHTML = '<path d="M' + x1.toFixed(1) + " " + y1.toFixed(1) + " Q" + mx.toFixed(1) + " " + my.toFixed(1) + " " + x2.toFixed(1) + " " + y2.toFixed(1) + '" pathLength="1"/>';
      } else {
        winEl.removeAttribute("data-winner");
        winEl.innerHTML = "";
      }
    }

    var text;
    var st;
    if (over) {
      st = r.state === "draw" ? "draw" : r.winner === "X" ? "x-wins" : "o-wins";
      if (r.state === "draw") text = "Нічия";
      else if (state.mode === "computer") text = r.winner === state.side ? "Ви виграли!" : "Комп’ютер виграв";
      else text = r.winner === "X" ? "Виграли хрестики!" : "Виграли нолики!";
    } else {
      st = turn === "X" ? "x-turn" : "o-turn";
      if (state.mode === "computer") text = turn === state.side ? "Ваш хід" : "Комп’ютер думає…";
      else text = turn === "X" ? "Хід хрестиків" : "Хід ноликів";
    }
    statusEl.setAttribute("data-state", st);
    if (statusEl.textContent !== text) statusEl.textContent = text;

    boardEl.setAttribute("aria-busy", busy ? "true" : "false");

    ["mode", "level", "side"].forEach(function (name) {
      var input = document.querySelector('input[name="' + name + '"][value="' + state[name] + '"]');
      if (input && !input.checked) input.checked = true;
    });
    ["level", "side"].forEach(function (name) {
      document.querySelector('input[name="' + name + '"]').closest("fieldset").hidden = state.mode === "two";
    });

    setScore("#score-x", state.score.x);
    setScore("#score-o", state.score.o);
    setScore("#score-draw", state.score.d);
    undoEl.disabled = !canUndo();
  }

  function newGame() {
    state.moves = [];
    state.scored = null;
    think();
    render();
    save();
  }

  boardEl.addEventListener("click", function (e) {
    var cell = e.target.closest("[data-cell]");
    if (!cell || busy) return;
    var board = boardOf(state.moves);
    var t = XO.turn(board);
    if (t === null) return;
    if (state.mode === "computer" && t !== state.side) return;
    var index = Number(cell.getAttribute("data-cell"));
    if (!XO.play(board, index)) return;
    state.moves.push(index);
    settle();
    think();
    render();
    save();
  });

  boardEl.addEventListener("keydown", function (e) {
    var cell = e.target.closest ? e.target.closest("[data-cell]") : null;
    if (!cell) return;
    var i = Number(cell.getAttribute("data-cell"));
    var row = Math.floor(i / 3);
    var col = i % 3;
    if (e.key === "ArrowLeft") col--;
    else if (e.key === "ArrowRight") col++;
    else if (e.key === "ArrowUp") row--;
    else if (e.key === "ArrowDown") row++;
    else return;
    e.preventDefault();
    if (col < 0 || col > 2 || row < 0 || row > 2) return;
    cells[row * 3 + col].focus();
  });

  $("#new").addEventListener("click", newGame);

  undoEl.addEventListener("click", function () {
    if (!canUndo()) return;
    var r = XO.result(boardOf(state.moves));
    if (r.state !== "playing" && state.scored) {
      state.score[state.scored] = Math.max(0, state.score[state.scored] - 1);
    }
    state.scored = null;
    cancel();
    var last = state.moves.length - 1;
    state.moves.pop();
    if (state.mode === "computer" && markOfMove(last) !== state.side) state.moves.pop();
    think();
    render();
    save();
  });

  $("#reset").addEventListener("click", function () {
    state.score = { x: 0, o: 0, d: 0 };
    state.scored = null;
    render();
    save();
  });

  document.addEventListener("change", function (e) {
    var input = e.target;
    if (!input || input.type !== "radio") return;
    if (input.name === "level") {
      state.level = input.value;
      save();
      return;
    }
    if (input.name === "mode") state.mode = input.value;
    else if (input.name === "side") state.side = input.value;
    else return;
    newGame();
  });

  state = load();
  think();
  render();
  save();
})();
