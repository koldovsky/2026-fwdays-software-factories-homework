(function () {
  "use strict";

  var KEY = "xo-v1";
  var $ = function (s) { return document.querySelector(s); };
  var boardEl = $("#board");
  var cells = Array.prototype.slice.call(boardEl.querySelectorAll("[data-cell]"));
  var statusEl = $("#status");
  var undoBtn = $("#undo");
  var strike = $("#strike");

  var X_VARIANTS = [
    ["M22 20 Q50 48 78 80", "M78 18 Q50 52 22 82"],
    ["M20 24 Q52 50 80 78", "M80 22 Q48 48 24 80"],
    ["M24 18 Q46 52 76 84", "M76 22 Q52 46 20 78"]
  ];
  var O_VARIANTS = [
    ["M52 16 C24 14 14 44 20 66 C28 90 66 92 80 66 C90 44 76 16 46 20"],
    ["M48 18 C22 22 12 52 24 74 C36 92 72 86 82 60 C88 34 70 12 52 14"],
    ["M56 17 C30 12 16 40 19 62 C24 88 62 94 79 70 C91 46 80 20 52 22"]
  ];
  var NAMES = { X: "хрестик", O: "нулик" };

  var state = null;
  var board = null;
  var gen = 0;
  var timer = null;
  var busy = false;
  var shown = [];

  function fresh() {
    return { mode: "computer", level: "medium", side: "X", score: { x: 0, o: 0, d: 0 }, moves: [], pointed: null };
  }

  function replay(moves) {
    var b = XO.empty();
    for (var i = 0; i < moves.length; i++) {
      b = XO.play(b, moves[i]);
      if (!b) return null;
    }
    return b;
  }

  function count(n) { return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 1e9; }

  function load() {
    try {
      var raw = window.localStorage.getItem(KEY);
      if (!raw) return null;
      var d = JSON.parse(raw);
      if (!d || typeof d !== "object") return null;
      if (["computer", "two"].indexOf(d.mode) < 0) return null;
      if (["easy", "medium", "hard"].indexOf(d.level) < 0) return null;
      if (["X", "O"].indexOf(d.side) < 0) return null;
      if (!d.score || !count(d.score.x) || !count(d.score.o) || !count(d.score.d)) return null;
      if (!Array.isArray(d.moves) || d.moves.length > 9) return null;
      if ([null, "x", "o", "d"].indexOf(d.pointed) < 0) return null;
      var b = replay(d.moves);
      if (!b) return null;
      if (XO.result(b).state === "playing") d.pointed = null;
      return {
        mode: d.mode, level: d.level, side: d.side,
        score: { x: d.score.x, o: d.score.o, d: d.score.d },
        moves: d.moves.slice(), pointed: d.pointed
      };
    } catch (e) {
      return null;
    }
  }

  function save() {
    try { window.localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
  }

  function computerMark() { return state.side === "X" ? "O" : "X"; }

  function isComputerTurn() {
    return state.mode === "computer" && XO.turn(board) === computerMark();
  }

  function invalidate() {
    gen++;
    if (timer !== null) { clearTimeout(timer); timer = null; }
    busy = false;
  }

  function schedule() {
    if (timer !== null) { clearTimeout(timer); timer = null; }
    if (!isComputerTurn()) { busy = false; return; }
    busy = true;
    var g = gen;
    timer = setTimeout(function () {
      timer = null;
      if (g !== gen) return;
      busy = false;
      var i = XO.choose(board, state.level);
      if (i !== null) apply(i);
      save();
      render();
      schedule();
    }, 300 + Math.floor(Math.random() * 400));
  }

  function apply(i) {
    var next = XO.play(board, i);
    if (!next) return false;
    state.moves.push(i);
    board = next;
    var r = XO.result(board);
    if (r.state !== "playing" && state.pointed === null) {
      state.pointed = r.winner === "X" ? "x" : r.winner === "O" ? "o" : "d";
      state.score[state.pointed]++;
    }
    return true;
  }

  function onCell(i) {
    if (busy) return;
    if (state.mode === "computer" && XO.turn(board) !== state.side) return;
    if (!apply(i)) return;
    save();
    render();
    schedule();
  }

  function newGame() {
    invalidate();
    state.moves = [];
    state.pointed = null;
    board = XO.empty();
    save();
    render();
    schedule();
  }

  function lastHuman() {
    if (state.mode === "two") return state.moves.length - 1;
    for (var k = state.moves.length - 1; k >= 0; k--) {
      if ((k % 2 === 0 ? "X" : "O") === state.side) return k;
    }
    return -1;
  }

  function undo() {
    var k = lastHuman();
    if (k < 0) return;
    invalidate();
    if (state.pointed !== null) {
      state.score[state.pointed] = Math.max(0, state.score[state.pointed] - 1);
      state.pointed = null;
    }
    state.moves = state.moves.slice(0, k);
    board = replay(state.moves) || XO.empty();
    save();
    render();
    schedule();
  }

  function reset() {
    state.score = { x: 0, o: 0, d: 0 };
    state.pointed = null;
    save();
    render();
  }

  /* ---------- drawing ---------- */

  function markSvg(mark) {
    var set = mark === "X" ? X_VARIANTS : O_VARIANTS;
    var v = set[Math.floor(Math.random() * set.length)];
    var turnDeg = Math.round((Math.random() - 0.5) * 12);
    var paths = "";
    for (var i = 0; i < v.length; i++) {
      paths += '<path pathLength="1" style="animation-delay:' + (i * 0.12) + 's" d="' + v[i] + '"/>';
    }
    return '<svg class="mark" viewBox="0 0 100 100" aria-hidden="true" focusable="false" style="transform:rotate(' +
      turnDeg + 'deg)">' + paths + "</svg>";
  }

  function tallyHtml(n) {
    if (n === 0) return "";
    var html = '<span class="strokes">';
    var groups = Math.ceil(n / 5);
    for (var g = 0; g < groups; g++) {
      var k = Math.min(5, n - g * 5);
      var s = '<svg viewBox="0 0 44 36" aria-hidden="true" focusable="false">';
      for (var j = 0; j < Math.min(k, 4); j++) {
        var x = 6 + j * 10;
        s += '<path d="M' + x + " 4 Q" + (x + (j % 2 ? 1.5 : -1.5)) + " 18 " + (x + 0.5) + ' 32"/>';
      }
      if (k === 5) s += '<path d="M2 28 Q22 18 42 8"/>';
      html += s + "</svg>";
    }
    return html + '</span><span class="num">' + n + "</span>";
  }

  function strikePath(line) {
    var c = function (i) { return [(i % 3) * 100 + 50, Math.floor(i / 3) * 100 + 50]; };
    var a = c(line[0]), b = c(line[2]);
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var len = Math.sqrt(dx * dx + dy * dy);
    var ux = dx / len, uy = dy / len;
    var sx = a[0] - ux * 30, sy = a[1] - uy * 30;
    var ex = b[0] + ux * 30, ey = b[1] + uy * 30;
    var mx = (sx + ex) / 2 - uy * 5, my = (sy + ey) / 2 + ux * 5;
    return "M" + sx.toFixed(1) + " " + sy.toFixed(1) + " Q" + mx.toFixed(1) + " " + my.toFixed(1) +
      " " + ex.toFixed(1) + " " + ey.toFixed(1);
  }

  function statusText(r) {
    var computer = state.mode === "computer";
    if (r.state === "won") {
      if (computer) return r.winner === state.side ? "Ви виграли!" : "Комп’ютер виграв";
      return r.winner === "X" ? "Хрестики виграли!" : "Нулики виграли!";
    }
    if (r.state === "draw") return "Нічия";
    var t = XO.turn(board);
    if (computer) {
      if (t !== state.side) return "Комп’ютер думає…";
      return "Ваш хід: " + (t === "X" ? "хрестики" : "нулики");
    }
    return t === "X" ? "Хід хрестиків" : "Хід нуликів";
  }

  function render() {
    var r = XO.result(board);
    var over = r.state !== "playing";

    for (var i = 0; i < 9; i++) {
      var c = cells[i];
      var m = board[i];
      if (shown[i] !== m) {
        shown[i] = m;
        c.setAttribute("data-mark", m);
        c.innerHTML = m ? markSvg(m) : "";
      }
      var pos = "Рядок " + (Math.floor(i / 3) + 1) + ", стовпець " + ((i % 3) + 1) + ": ";
      c.setAttribute("aria-label", pos + (m ? NAMES[m] : "порожньо"));
      if (m !== "" || over) c.setAttribute("aria-disabled", "true");
      else c.removeAttribute("aria-disabled");
      if (r.line && r.line.indexOf(i) >= 0) c.setAttribute("data-win", "");
      else c.removeAttribute("data-win");
    }

    if (r.line) {
      if (strike.getAttribute("data-line") !== r.line.join("")) {
        strike.setAttribute("data-line", r.line.join(""));
        strike.setAttribute("d", strikePath(r.line));
        strike.parentNode.setAttribute("data-winner", r.winner);
        strike.parentNode.style.display = "block";
        strike.style.animation = "none";
        void strike.getBoundingClientRect();
        strike.style.animation = "";
      }
    } else {
      strike.setAttribute("data-line", "");
      strike.setAttribute("d", "");
      strike.parentNode.style.display = "none";
    }

    var st = over ? (r.winner ? r.winner.toLowerCase() + "-wins" : "draw") : (XO.turn(board) === "X" ? "x-turn" : "o-turn");
    statusEl.setAttribute("data-state", st);
    var text = statusText(r);
    if (statusEl.textContent !== text) statusEl.textContent = text;

    boardEl.setAttribute("aria-busy", busy ? "true" : "false");
    boardEl.setAttribute("data-over", over ? "true" : "false");
    undoBtn.disabled = lastHuman() < 0;

    [["x", "#score-x"], ["o", "#score-o"], ["d", "#score-draw"]].forEach(function (p) {
      var el = $(p[1]);
      var n = state.score[p[0]];
      if (el.getAttribute("data-count") !== String(n) || el.getAttribute("data-built") !== String(n)) {
        el.setAttribute("data-count", String(n));
        el.setAttribute("data-built", String(n));
        el.innerHTML = tallyHtml(n);
      }
    });

    ["mode", "level", "side"].forEach(function (name) {
      var input = document.querySelector('input[name="' + name + '"][value="' + state[name] + '"]');
      if (input && !input.checked) input.checked = true;
    });
    var two = state.mode === "two";
    $("#level-set").hidden = two;
    $("#side-set").hidden = two;
  }

  /* ---------- events ---------- */

  cells.forEach(function (c, i) {
    c.addEventListener("click", function () { onCell(i); });
    c.addEventListener("focus", function () {
      cells.forEach(function (o) { o.setAttribute("tabindex", o === c ? "0" : "-1"); });
    });
  });

  boardEl.addEventListener("keydown", function (e) {
    var t = e.target && e.target.closest ? e.target.closest("[data-cell]") : null;
    if (!t) return;
    var i = Number(t.getAttribute("data-cell"));
    var row = Math.floor(i / 3), col = i % 3;
    if (e.key === "ArrowLeft") col--;
    else if (e.key === "ArrowRight") col++;
    else if (e.key === "ArrowUp") row--;
    else if (e.key === "ArrowDown") row++;
    else return;
    e.preventDefault();
    if (col < 0 || col > 2 || row < 0 || row > 2) return;
    cells[row * 3 + col].focus();
  });

  $("#settings").addEventListener("change", function (e) {
    var input = e.target;
    if (!input || input.type !== "radio") return;
    if (input.name === "level") {
      state.level = input.value;
      save();
    } else if (input.name === "mode" || input.name === "side") {
      state[input.name] = input.value;
      newGame();
    }
  });

  $("#new").addEventListener("click", newGame);
  undoBtn.addEventListener("click", undo);
  $("#reset").addEventListener("click", reset);

  /* ---------- start ---------- */

  state = load() || fresh();
  board = replay(state.moves) || XO.empty();
  boardEl.setAttribute("data-still", "");
  render();
  schedule();
  setTimeout(function () { boardEl.removeAttribute("data-still"); }, 80);
})();
