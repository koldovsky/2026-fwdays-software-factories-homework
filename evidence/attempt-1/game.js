/* Rules and computer player. No DOM, no storage, no timers. */
(function (root) {
  "use strict";

  var LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

  function empty() {
    return ["", "", "", "", "", "", "", "", ""];
  }

  function freeCells(board) {
    var out = [];
    for (var i = 0; i < 9; i++) if (board[i] === "") out.push(i);
    return out;
  }

  function result(board) {
    for (var k = 0; k < LINES.length; k++) {
      var l = LINES[k];
      var m = board[l[0]];
      if (m !== "" && m === board[l[1]] && m === board[l[2]]) {
        return { state: "won", winner: m, line: l.slice() };
      }
    }
    if (freeCells(board).length === 0) return { state: "draw", winner: null, line: null };
    return { state: "playing", winner: null, line: null };
  }

  function turn(board) {
    if (result(board).state !== "playing") return null;
    var x = 0, o = 0;
    for (var i = 0; i < 9; i++) {
      if (board[i] === "X") x++;
      else if (board[i] === "O") o++;
    }
    return x <= o ? "X" : "O";
  }

  function play(board, index) {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > 8) return null;
    if (board[index] !== "") return null;
    var mark = turn(board);
    if (mark === null) return null;
    var next = board.slice();
    next[index] = mark;
    return next;
  }

  function pick(list, random) {
    var r = random();
    var i = Math.floor(r * list.length);
    if (!(i >= 0)) i = 0;
    if (i >= list.length) i = list.length - 1;
    return list[i];
  }

  // A move that completes a line for `mark`, or -1.
  function completing(board, mark) {
    for (var k = 0; k < LINES.length; k++) {
      var l = LINES[k], n = 0, hole = -1;
      for (var j = 0; j < 3; j++) {
        if (board[l[j]] === mark) n++;
        else if (board[l[j]] === "") hole = l[j];
      }
      if (n === 2 && hole !== -1) return hole;
    }
    return -1;
  }

  // Negamax value for the side to move; a quicker win is worth more. Depends on the board only.
  var memo = {};
  function value(board) {
    var key = board.join("-");
    if (memo[key] !== undefined) return memo[key];
    var r = result(board);
    var v;
    var filled = 9 - freeCells(board).length;
    if (r.state === "won") v = -(10 - filled);
    else if (r.state === "draw") v = 0;
    else {
      v = -Infinity;
      var free = freeCells(board);
      for (var i = 0; i < free.length; i++) {
        var s = -value(play(board, free[i]));
        if (s > v) v = s;
      }
    }
    memo[key] = v;
    return v;
  }

  function choose(board, level, random) {
    if (typeof random !== "function") random = Math.random;
    var me = turn(board);
    if (me === null) return null;
    var free = freeCells(board);
    if (level === "hard") {
      var best = -Infinity, moves = [];
      for (var i = 0; i < free.length; i++) {
        var s = -value(play(board, free[i]));
        if (s > best) { best = s; moves = [free[i]]; }
        else if (s === best) moves.push(free[i]);
      }
      return pick(moves, random);
    }
    if (level === "medium") {
      var other = me === "X" ? "O" : "X";
      var win = completing(board, me);
      if (win !== -1) return win;
      var block = completing(board, other);
      if (block !== -1) return block;
    }
    return pick(free, random);
  }

  var XO = { empty: empty, turn: turn, result: result, play: play, choose: choose };
  root.XO = XO;
  if (typeof module !== "undefined" && module.exports) module.exports = XO;
})(typeof window !== "undefined" ? window : globalThis);
