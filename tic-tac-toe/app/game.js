/* Rules and computer player. No DOM, no storage, no timers. */
(function (root) {
  "use strict";

  var LINES = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];

  function empty() {
    return ["", "", "", "", "", "", "", "", ""];
  }

  function result(board) {
    for (var i = 0; i < LINES.length; i++) {
      var l = LINES[i];
      var m = board[l[0]];
      if (m && m === board[l[1]] && m === board[l[2]]) {
        return { state: "won", winner: m, line: l.slice() };
      }
    }
    for (var j = 0; j < 9; j++) {
      if (!board[j]) return { state: "playing", winner: null, line: null };
    }
    return { state: "draw", winner: null, line: null };
  }

  function turn(board) {
    if (result(board).state !== "playing") return null;
    var x = 0;
    var o = 0;
    for (var i = 0; i < 9; i++) {
      if (board[i] === "X") x++;
      else if (board[i] === "O") o++;
    }
    return x === o ? "X" : "O";
  }

  function play(board, index) {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index > 8) return null;
    if (board[index]) return null;
    var mark = turn(board);
    if (!mark) return null;
    var next = board.slice();
    next[index] = mark;
    return next;
  }

  function free(board) {
    var out = [];
    for (var i = 0; i < 9; i++) if (!board[i]) out.push(i);
    return out;
  }

  function pick(list, random) {
    var k = Math.floor(random() * list.length);
    if (!(k >= 0)) k = 0;
    if (k >= list.length) k = list.length - 1;
    return list[k];
  }

  function completes(board, index, mark) {
    var next = board.slice();
    next[index] = mark;
    return result(next).winner === mark;
  }

  // Value for the side to move; a quicker win (more empty cells left) is worth more.
  var memo = {};
  function value(board) {
    var key = board.join("-");
    if (memo[key] !== undefined) return memo[key];
    var r = result(board);
    var v;
    if (r.state === "won") {
      v = -(1 + free(board).length);
    } else if (r.state === "draw") {
      v = 0;
    } else {
      v = -Infinity;
      var f = free(board);
      for (var i = 0; i < f.length; i++) {
        var c = -value(play(board, f[i]));
        if (c > v) v = c;
      }
    }
    memo[key] = v;
    return v;
  }

  function choose(board, level, random) {
    random = random || Math.random;
    var mover = turn(board);
    if (!mover) return null;
    var moves = free(board);
    var other = mover === "X" ? "O" : "X";
    var i;
    if (level === "easy") return pick(moves, random);
    if (level === "medium") {
      for (i = 0; i < moves.length; i++) if (completes(board, moves[i], mover)) return moves[i];
      for (i = 0; i < moves.length; i++) if (completes(board, moves[i], other)) return moves[i];
      return pick(moves, random);
    }
    var best = -Infinity;
    var bests = [];
    for (i = 0; i < moves.length; i++) {
      var v = -value(play(board, moves[i]));
      if (v > best) {
        best = v;
        bests = [moves[i]];
      } else if (v === best) {
        bests.push(moves[i]);
      }
    }
    return pick(bests, random);
  }

  var XO = { empty: empty, turn: turn, result: result, play: play, choose: choose };
  root.XO = XO;
  if (typeof module !== "undefined" && module.exports) module.exports = XO;
})(typeof globalThis !== "undefined" ? globalThis : this);
