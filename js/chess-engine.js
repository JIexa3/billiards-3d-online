(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ChessEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const RUS_PIECE = { K: 'Кр', Q: 'Ф', R: 'Л', B: 'С', N: 'К', P: '' };
  const PIECE_VALUES = { P: 100, N: 320, B: 330, R: 500, Q: 900, K: 20000 };

  // Piece-Square Tables (from White perspective, index 0 = a8 .. 63 = h1)
  const PST = {
    P: [
       0,  0,  0,  0,  0,  0,  0,  0,
      50, 50, 50, 50, 50, 50, 50, 50,
      10, 10, 20, 30, 30, 20, 10, 10,
       5,  5, 10, 27, 27, 10,  5,  5,
       0,  0,  0, 24, 24,  0,  0,  0,
       5, -5,-10,  0,  0,-10, -5,  5,
       5, 10, 10,-22,-22, 10, 10,  5,
       0,  0,  0,  0,  0,  0,  0,  0
    ],
    N: [
      -50,-40,-30,-30,-30,-30,-40,-50,
      -40,-20,  0,  0,  0,  0,-20,-40,
      -30,  0, 10, 15, 15, 10,  0,-30,
      -30,  5, 15, 20, 20, 15,  5,-30,
      -30,  0, 15, 20, 20, 15,  0,-30,
      -30,  5, 10, 15, 15, 10,  5,-30,
      -40,-20,  0,  5,  5,  0,-20,-40,
      -50,-40,-30,-30,-30,-30,-40,-50
    ],
    B: [
      -20,-10,-10,-10,-10,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5, 10, 10,  5,  0,-10,
      -10,  5,  5, 10, 10,  5,  5,-10,
      -10,  0, 10, 10, 10, 10,  0,-10,
      -10, 10, 10, 10, 10, 10, 10,-10,
      -10,  5,  0,  0,  0,  0,  5,-10,
      -20,-10,-10,-10,-10,-10,-10,-20
    ],
    R: [
        0,  0,  0,  0,  0,  0,  0,  0,
        5, 10, 10, 10, 10, 10, 10,  5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
       -5,  0,  0,  0,  0,  0,  0, -5,
        0,  0,  0,  5,  5,  0,  0,  0
    ],
    Q: [
      -20,-10,-10, -5, -5,-10,-10,-20,
      -10,  0,  0,  0,  0,  0,  0,-10,
      -10,  0,  5,  5,  5,  5,  0,-10,
       -5,  0,  5,  5,  5,  5,  0, -5,
        0,  0,  5,  5,  5,  5,  0, -5,
      -10,  5,  5,  5,  5,  5,  0,-10,
      -10,  0,  5,  0,  0,  0,  0,-10,
      -20,-10,-10, -5, -5,-10,-10,-20
    ],
    K: [
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -30,-40,-40,-50,-50,-40,-40,-30,
      -20,-30,-30,-40,-40,-30,-30,-20,
      -10,-20,-20,-20,-20,-20,-20,-10,
       20, 20,  0,  0,  0,  0, 20, 20,
       20, 30, 10,  0,  0, 10, 30, 20
    ]
  };

  const CHESS_BOTS = [
    { id: 0, name: 'Новичок Паша', shortName: 'Паша', stars: 1, depth: 1, noise: 95, desc: 'Учится ходить и иногда зевает фигуры' },
    { id: 1, name: 'Любитель Вера', shortName: 'Вера', stars: 2, depth: 2, noise: 25, desc: 'Контролирует центр и видит тактику в 2 хода' },
    { id: 2, name: 'КМС Виктор', shortName: 'Виктор', stars: 3, depth: 3, noise: 6, desc: 'Строгий позиционный расчёт и комбинации' },
    { id: 3, name: 'Гроссмейстер Каспар-ИИ', shortName: 'Каспар-ИИ', stars: 4, depth: 4, noise: 0, desc: 'Глубокий Alpha-Beta поиск и форсирование взятий' }
  ];

  function sqToAlgebraic(sq) {
    const r = (sq >> 3);
    const c = (sq & 7);
    return FILES[c] + (8 - r);
  }

  function algebraicToSq(str) {
    if (!str || str.length < 2) return -1;
    const c = FILES.indexOf(str[0].toLowerCase());
    const rank = parseInt(str[1], 10);
    if (c === -1 || isNaN(rank) || rank < 1 || rank > 8) return -1;
    return (8 - rank) * 8 + c;
  }

  function createInitialBoard() {
    return [
      'bR', 'bN', 'bB', 'bQ', 'bK', 'bB', 'bN', 'bR',
      'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP', 'bP',
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      null, null, null, null, null, null, null, null,
      'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP', 'wP',
      'wR', 'wN', 'wB', 'wQ', 'wK', 'wB', 'wN', 'wR'
    ];
  }

  const KNIGHT_DELTAS = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
  const KING_DELTAS   = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];
  const ORTHO_DIRS    = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const DIAG_DIRS     = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

  function isSquareAttacked(board, sq, byColor) {
    const r = sq >> 3;
    const c = sq & 7;

    // 1. Pawn attacks
    const pawnRow = byColor === 'w' ? r + 1 : r - 1;
    if (pawnRow >= 0 && pawnRow < 8) {
      const targetPawn = byColor + 'P';
      if (c > 0 && board[pawnRow * 8 + (c - 1)] === targetPawn) return true;
      if (c < 7 && board[pawnRow * 8 + (c + 1)] === targetPawn) return true;
    }

    // 2. Knight attacks
    const targetKnight = byColor + 'N';
    for (let i = 0; i < 8; i++) {
      const nr = r + KNIGHT_DELTAS[i][0];
      const nc = c + KNIGHT_DELTAS[i][1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        if (board[nr * 8 + nc] === targetKnight) return true;
      }
    }

    // 3. King attacks
    const targetKing = byColor + 'K';
    for (let i = 0; i < 8; i++) {
      const nr = r + KING_DELTAS[i][0];
      const nc = c + KING_DELTAS[i][1];
      if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        if (board[nr * 8 + nc] === targetKing) return true;
      }
    }

    // 4. Rook / Queen orthogonal rays
    const targetRook = byColor + 'R';
    const targetQueen = byColor + 'Q';
    for (let d = 0; d < 4; d++) {
      let nr = r + ORTHO_DIRS[d][0];
      let nc = c + ORTHO_DIRS[d][1];
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr * 8 + nc];
        if (p) {
          if (p === targetRook || p === targetQueen) return true;
          break;
        }
        nr += ORTHO_DIRS[d][0];
        nc += ORTHO_DIRS[d][1];
      }
    }

    // 5. Bishop / Queen diagonal rays
    const targetBishop = byColor + 'B';
    for (let d = 0; d < 4; d++) {
      let nr = r + DIAG_DIRS[d][0];
      let nc = c + DIAG_DIRS[d][1];
      while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
        const p = board[nr * 8 + nc];
        if (p) {
          if (p === targetBishop || p === targetQueen) return true;
          break;
        }
        nr += DIAG_DIRS[d][0];
        nc += DIAG_DIRS[d][1];
      }
    }

    return false;
  }

  function findKingSquare(board, color) {
    const target = color + 'K';
    for (let i = 0; i < 64; i++) {
      if (board[i] === target) return i;
    }
    return -1;
  }

  function applyRawMoveToBoard(board, move) {
    const next = board.slice();
    const piece = next[move.from];
    next[move.from] = null;

    if (move.isEnPassant) {
      const capRow = move.from >> 3;
      const capCol = move.to & 7;
      next[capRow * 8 + capCol] = null;
    }

    if (move.isCastle === 'wK') {
      next[63] = null;
      next[61] = 'wR';
    } else if (move.isCastle === 'wQ') {
      next[56] = null;
      next[59] = 'wR';
    } else if (move.isCastle === 'bK') {
      next[7] = null;
      next[5] = 'bR';
    } else if (move.isCastle === 'bQ') {
      next[0] = null;
      next[3] = 'bR';
    }

    next[move.to] = move.promotion ? (piece[0] + move.promotion) : piece;
    return next;
  }

  function generatePseudoMoves(board, turn, castling, epSquare) {
    const moves = [];
    const opp = turn === 'w' ? 'b' : 'w';

    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (!p || p[0] !== turn) continue;

      const type = p[1];
      const r = sq >> 3;
      const c = sq & 7;

      if (type === 'P') {
        const dir = turn === 'w' ? -1 : 1;
        const startRow = turn === 'w' ? 6 : 1;
        const promoRow = turn === 'w' ? 0 : 7;
        const nr = r + dir;

        if (nr >= 0 && nr < 8) {
          const fwd1 = nr * 8 + c;
          if (!board[fwd1]) {
            if (nr === promoRow) {
              ['Q', 'R', 'B', 'N'].forEach((pr) => {
                moves.push({ from: sq, to: fwd1, piece: p, captured: null, promotion: pr });
              });
            } else {
              moves.push({ from: sq, to: fwd1, piece: p, captured: null, promotion: null });
              if (r === startRow) {
                const fwd2 = (r + dir * 2) * 8 + c;
                if (!board[fwd2]) {
                  moves.push({ from: sq, to: fwd2, piece: p, captured: null, promotion: null, isDoublePawn: true });
                }
              }
            }
          }

          // Diagonal captures & En Passant
          for (let dc = -1; dc <= 1; dc += 2) {
            const nc = c + dc;
            if (nc < 0 || nc > 7) continue;
            const diagSq = nr * 8 + nc;
            const target = board[diagSq];
            if (target && target[0] === opp) {
              if (nr === promoRow) {
                ['Q', 'R', 'B', 'N'].forEach((pr) => {
                  moves.push({ from: sq, to: diagSq, piece: p, captured: target, promotion: pr });
                });
              } else {
                moves.push({ from: sq, to: diagSq, piece: p, captured: target, promotion: null });
              }
            } else if (epSquare !== null && diagSq === epSquare) {
              const epCapPiece = board[r * 8 + nc];
              if (epCapPiece === opp + 'P') {
                moves.push({ from: sq, to: diagSq, piece: p, captured: epCapPiece, promotion: null, isEnPassant: true });
              }
            }
          }
        }
      } else if (type === 'N') {
        for (let i = 0; i < 8; i++) {
          const nr = r + KNIGHT_DELTAS[i][0];
          const nc = c + KNIGHT_DELTAS[i][1];
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const to = nr * 8 + nc;
            const target = board[to];
            if (!target || target[0] === opp) {
              moves.push({ from: sq, to, piece: p, captured: target || null, promotion: null });
            }
          }
        }
      } else if (type === 'K') {
        for (let i = 0; i < 8; i++) {
          const nr = r + KING_DELTAS[i][0];
          const nc = c + KING_DELTAS[i][1];
          if (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const to = nr * 8 + nc;
            const target = board[to];
            if (!target || target[0] === opp) {
              moves.push({ from: sq, to, piece: p, captured: target || null, promotion: null });
            }
          }
        }

        // Castling
        if (turn === 'w' && sq === 60) {
          if (castling.wK && board[63] === 'wR' && !board[61] && !board[62]) {
            if (!isSquareAttacked(board, 60, 'b') && !isSquareAttacked(board, 61, 'b') && !isSquareAttacked(board, 62, 'b')) {
              moves.push({ from: 60, to: 62, piece: 'wK', captured: null, promotion: null, isCastle: 'wK' });
            }
          }
          if (castling.wQ && board[56] === 'wR' && !board[57] && !board[58] && !board[59]) {
            if (!isSquareAttacked(board, 60, 'b') && !isSquareAttacked(board, 59, 'b') && !isSquareAttacked(board, 58, 'b')) {
              moves.push({ from: 60, to: 58, piece: 'wK', captured: null, promotion: null, isCastle: 'wQ' });
            }
          }
        } else if (turn === 'b' && sq === 4) {
          if (castling.bK && board[7] === 'bR' && !board[5] && !board[6]) {
            if (!isSquareAttacked(board, 4, 'w') && !isSquareAttacked(board, 5, 'w') && !isSquareAttacked(board, 6, 'w')) {
              moves.push({ from: 4, to: 6, piece: 'bK', captured: null, promotion: null, isCastle: 'bK' });
            }
          }
          if (castling.bQ && board[0] === 'bR' && !board[1] && !board[2] && !board[3]) {
            if (!isSquareAttacked(board, 4, 'w') && !isSquareAttacked(board, 3, 'w') && !isSquareAttacked(board, 2, 'w')) {
              moves.push({ from: 4, to: 2, piece: 'bK', captured: null, promotion: null, isCastle: 'bQ' });
            }
          }
        }
      } else {
        const dirs = type === 'R' ? ORTHO_DIRS : (type === 'B' ? DIAG_DIRS : ORTHO_DIRS.concat(DIAG_DIRS));
        for (let d = 0; d < dirs.length; d++) {
          let nr = r + dirs[d][0];
          let nc = c + dirs[d][1];
          while (nr >= 0 && nr < 8 && nc >= 0 && nc < 8) {
            const to = nr * 8 + nc;
            const target = board[to];
            if (!target) {
              moves.push({ from: sq, to, piece: p, captured: null, promotion: null });
            } else {
              if (target[0] === opp) {
                moves.push({ from: sq, to, piece: p, captured: target, promotion: null });
              }
              break;
            }
            nr += dirs[d][0];
            nc += dirs[d][1];
          }
        }
      }
    }

    return moves;
  }

  function generateLegalMoves(board, turn, castling, epSquare) {
    const pseudo = generatePseudoMoves(board, turn, castling, epSquare);
    const opp = turn === 'w' ? 'b' : 'w';
    const legal = [];

    for (let i = 0; i < pseudo.length; i++) {
      const m = pseudo[i];
      const nextBoard = applyRawMoveToBoard(board, m);
      const myKingSq = findKingSquare(nextBoard, turn);
      if (myKingSq !== -1 && !isSquareAttacked(nextBoard, myKingSq, opp)) {
        legal.push(m);
      }
    }
    return legal;
  }

  function isInsufficientMaterial(board) {
    const minors = [];
    for (let i = 0; i < 64; i++) {
      const p = board[i];
      if (!p) continue;
      const t = p[1];
      if (t === 'P' || t === 'R' || t === 'Q') return false;
      if (t === 'N' || t === 'B') {
        const sqColor = ((i >> 3) + (i & 7)) & 1;
        minors.push({ color: p[0], type: t, sqColor });
      }
    }
    if (minors.length <= 1) return true; // K vs K, K+N vs K, K+B vs K
    if (minors.length === 2 && minors[0].type === 'B' && minors[1].type === 'B') {
      if (minors[0].color !== minors[1].color && minors[0].sqColor === minors[1].sqColor) {
        return true; // K+B vs K+B on same-colored squares
      }
    }
    return false;
  }

  class ChessGame {
    constructor() {
      this.reset();
    }

    reset() {
      this.board = createInitialBoard();
      this.turn = 'w';
      this.castling = { wK: true, wQ: true, bK: true, bQ: true };
      this.epSquare = null;
      this.halfMoveClock = 0;
      this.fullMoveNumber = 1;
      this.moveHistory = [];
      this.snapshots = [];
      this.capturedByWhite = [];
      this.capturedByBlack = [];
      this.status = 'playing';
      this.winner = null;
      this.reason = '';
      this.positionCounts = {};
      const key = this.computePositionKey();
      this.positionCounts[key] = 1;
    }

    computePositionKey() {
      const bStr = this.board.map((p) => p || '..').join('');
      const cStr = `${this.castling.wK ? 'K' : ''}${this.castling.wQ ? 'Q' : ''}${this.castling.bK ? 'k' : ''}${this.castling.bQ ? 'q' : ''}`;
      const epStr = this.epSquare !== null ? String(this.epSquare) : '-';
      return `${bStr}|${this.turn}|${cStr}|${epStr}`;
    }

    isInCheck(color = this.turn) {
      const kSq = findKingSquare(this.board, color);
      if (kSq === -1) return false;
      return isSquareAttacked(this.board, kSq, color === 'w' ? 'b' : 'w');
    }

    getKingSquare(color = this.turn) {
      return findKingSquare(this.board, color);
    }

    getLegalMoves() {
      if (this.status !== 'playing') return [];
      return generateLegalMoves(this.board, this.turn, this.castling, this.epSquare);
    }

    getLegalMovesFrom(fromSq) {
      return this.getLegalMoves().filter((m) => m.from === fromSq);
    }

    formatSAN(move, allLegalBefore, givesCheck, givesMate) {
      let san = '';
      if (move.isCastle === 'wK' || move.isCastle === 'bK') {
        san = 'O-O';
      } else if (move.isCastle === 'wQ' || move.isCastle === 'bQ') {
        san = 'O-O-O';
      } else {
        const type = move.piece[1];
        const toAlg = sqToAlgebraic(move.to);
        if (type === 'P') {
          if (move.captured) {
            san = FILES[move.from & 7] + 'x' + toAlg;
          } else {
            san = toAlg;
          }
          if (move.promotion) {
            san += '=' + RUS_PIECE[move.promotion];
          }
        } else {
          san = RUS_PIECE[type];
          const ambiguous = allLegalBefore.filter(
            (other) => other.from !== move.from && other.to === move.to && other.piece === move.piece
          );
          if (ambiguous.length > 0) {
            const fromFile = move.from & 7;
            const fromRank = move.from >> 3;
            const sameFile = ambiguous.some((o) => (o.from & 7) === fromFile);
            const sameRank = ambiguous.some((o) => (o.from >> 3) === fromRank);
            if (!sameFile) san += FILES[fromFile];
            else if (!sameRank) san += String(8 - fromRank);
            else san += sqToAlgebraic(move.from);
          }
          if (move.captured) san += 'x';
          san += toAlg;
        }
      }

      if (givesMate) san += '#';
      else if (givesCheck) san += '+';
      return san;
    }

    makeMove(from, to, promotion = null) {
      if (this.status !== 'playing') return null;

      const legal = this.getLegalMoves();
      const promoUpper = promotion ? String(promotion).toUpperCase() : null;
      let match = legal.find((m) =>
        m.from === from &&
        m.to === to &&
        (!m.promotion || m.promotion === (promoUpper || 'Q'))
      );
      if (!match) return null;

      // Save undo snapshot
      this.snapshots.push({
        board: this.board.slice(),
        turn: this.turn,
        castling: Object.assign({}, this.castling),
        epSquare: this.epSquare,
        halfMoveClock: this.halfMoveClock,
        fullMoveNumber: this.fullMoveNumber,
        capturedByWhite: this.capturedByWhite.slice(),
        capturedByBlack: this.capturedByBlack.slice(),
        status: this.status,
        winner: this.winner,
        reason: this.reason,
        positionCounts: Object.assign({}, this.positionCounts)
      });

      const movingColor = this.turn;
      const oppColor = movingColor === 'w' ? 'b' : 'w';

      // Apply move
      this.board = applyRawMoveToBoard(this.board, match);

      // Update captured lists
      if (match.captured) {
        if (movingColor === 'w') this.capturedByWhite.push(match.captured);
        else this.capturedByBlack.push(match.captured);
      }

      // Update castling rights
      if (match.piece === 'wK') { this.castling.wK = false; this.castling.wQ = false; }
      if (match.piece === 'bK') { this.castling.bK = false; this.castling.bQ = false; }
      if (match.from === 63 || match.to === 63) this.castling.wK = false;
      if (match.from === 56 || match.to === 56) this.castling.wQ = false;
      if (match.from === 7  || match.to === 7)  this.castling.bK = false;
      if (match.from === 0  || match.to === 0)  this.castling.bQ = false;

      // Update En Passant square
      if (match.isDoublePawn) {
        const midRow = ((match.from >> 3) + (match.to >> 3)) >> 1;
        this.epSquare = midRow * 8 + (match.from & 7);
      } else {
        this.epSquare = null;
      }

      // Update clocks
      if (match.piece[1] === 'P' || match.captured) {
        this.halfMoveClock = 0;
      } else {
        this.halfMoveClock++;
      }
      if (movingColor === 'b') {
        this.fullMoveNumber++;
      }

      this.turn = oppColor;

      // Check end-game states
      const nextLegal = generateLegalMoves(this.board, this.turn, this.castling, this.epSquare);
      const inCheck = this.isInCheck(this.turn);
      const isMate = inCheck && nextLegal.length === 0;
      const isStalemate = !inCheck && nextLegal.length === 0;

      const posKey = this.computePositionKey();
      this.positionCounts[posKey] = (this.positionCounts[posKey] || 0) + 1;

      if (isMate) {
        this.status = 'checkmate';
        this.winner = movingColor;
        this.reason = movingColor === 'w'
          ? 'Шах и мат! Победа Белых!'
          : 'Шах и мат! Победа Чёрных!';
      } else if (isStalemate) {
        this.status = 'stalemate';
        this.winner = 'draw';
        this.reason = 'Пат на доске — ничья!';
      } else if (isInsufficientMaterial(this.board)) {
        this.status = 'draw_material';
        this.winner = 'draw';
        this.reason = 'Ничья: недостаточно фигур для мата';
      } else if (this.positionCounts[posKey] >= 3) {
        this.status = 'draw_repetition';
        this.winner = 'draw';
        this.reason = 'Ничья: троекратное повторение позиции';
      } else if (this.halfMoveClock >= 100) {
        this.status = 'draw_50move';
        this.winner = 'draw';
        this.reason = 'Ничья по правилу 50 ходов';
      }

      const san = this.formatSAN(match, legal, inCheck, isMate);
      const record = {
        from: match.from,
        to: match.to,
        piece: match.piece,
        captured: match.captured,
        promotion: match.promotion || null,
        isCastle: match.isCastle || null,
        isEnPassant: !!match.isEnPassant,
        inCheck,
        isMate,
        san
      };
      this.moveHistory.push(record);
      return record;
    }

    undoMove() {
      if (this.snapshots.length === 0) return false;
      const snap = this.snapshots.pop();
      this.board = snap.board;
      this.turn = snap.turn;
      this.castling = snap.castling;
      this.epSquare = snap.epSquare;
      this.halfMoveClock = snap.halfMoveClock;
      this.fullMoveNumber = snap.fullMoveNumber;
      this.capturedByWhite = snap.capturedByWhite;
      this.capturedByBlack = snap.capturedByBlack;
      this.status = snap.status;
      this.winner = snap.winner;
      this.reason = snap.reason;
      this.positionCounts = snap.positionCounts;
      this.moveHistory.pop();
      return true;
    }

    resign(color) {
      if (this.status !== 'playing') return;
      this.status = 'resigned';
      this.winner = color === 'w' ? 'b' : 'w';
      this.reason = color === 'w' ? 'Белые сдались. Победа Чёрных!' : 'Чёрные сдались. Победа Белых!';
    }

    agreeDraw() {
      if (this.status !== 'playing') return;
      this.status = 'draw_agreed';
      this.winner = 'draw';
      this.reason = 'Ничья по соглашению сторон';
    }

    flagTimeout(color) {
      if (this.status !== 'playing') return;
      this.status = 'timeout';
      this.winner = color === 'w' ? 'b' : 'w';
      this.reason = color === 'w'
        ? 'Время Белых истекло! Победа Чёрных!'
        : 'Время Чёрных истекло! Победа Белых!';
    }

    serialize() {
      return {
        board: this.board,
        turn: this.turn,
        castling: this.castling,
        epSquare: this.epSquare,
        halfMoveClock: this.halfMoveClock,
        fullMoveNumber: this.fullMoveNumber,
        moveHistory: this.moveHistory,
        capturedByWhite: this.capturedByWhite,
        capturedByBlack: this.capturedByBlack,
        inCheck: this.isInCheck(this.turn),
        status: this.status,
        winner: this.winner,
        reason: this.reason
      };
    }

    loadSerialized(data) {
      this.board = data.board.slice();
      this.turn = data.turn;
      this.castling = Object.assign({}, data.castling);
      this.epSquare = data.epSquare;
      this.halfMoveClock = data.halfMoveClock || 0;
      this.fullMoveNumber = data.fullMoveNumber || 1;
      this.moveHistory = (data.moveHistory || []).slice();
      this.capturedByWhite = (data.capturedByWhite || []).slice();
      this.capturedByBlack = (data.capturedByBlack || []).slice();
      this.status = data.status || 'playing';
      this.winner = data.winner || null;
      this.reason = data.reason || '';
    }
  }

  // ===================== MINIMAX + ALPHA-BETA CHESS AI =====================
  function evaluateBoardStatic(board) {
    let score = 0; // positive favors White
    for (let sq = 0; sq < 64; sq++) {
      const p = board[sq];
      if (!p) continue;
      const color = p[0];
      const type = p[1];
      const base = PIECE_VALUES[type] || 0;
      const pstIdx = color === 'w' ? sq : ((7 - (sq >> 3)) * 8 + (sq & 7));
      const bonus = PST[type] ? PST[type][pstIdx] : 0;
      if (color === 'w') score += base + bonus;
      else score -= base + bonus;
    }
    return score;
  }

  function scoreMoveOrder(m) {
    let s = 0;
    if (m.captured) {
      s += 10 * (PIECE_VALUES[m.captured[1]] || 100) - ((PIECE_VALUES[m.piece[1]] || 100) >> 3);
    }
    if (m.promotion) {
      s += PIECE_VALUES[m.promotion] || 800;
    }
    if (m.isCastle) s += 60;
    return s;
  }

  function searchAlphaBeta(board, turn, castling, epSquare, depth, alpha, beta, deadline) {
    if (depth <= 0 || Date.now() > deadline) {
      const rawEval = evaluateBoardStatic(board);
      return turn === 'w' ? rawEval : -rawEval;
    }

    const moves = generateLegalMoves(board, turn, castling, epSquare);
    if (moves.length === 0) {
      const kSq = findKingSquare(board, turn);
      const inCheck = kSq !== -1 && isSquareAttacked(board, kSq, turn === 'w' ? 'b' : 'w');
      if (inCheck) return -19000 - depth * 50; // prefer faster mates
      return 0; // stalemate
    }

    moves.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));

    const opp = turn === 'w' ? 'b' : 'w';
    let best = -Infinity;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const nextBoard = applyRawMoveToBoard(board, m);
      const nextCastling = {
        wK: castling.wK && m.piece !== 'wK' && m.from !== 63 && m.to !== 63,
        wQ: castling.wQ && m.piece !== 'wK' && m.from !== 56 && m.to !== 56,
        bK: castling.bK && m.piece !== 'bK' && m.from !== 7  && m.to !== 7,
        bQ: castling.bQ && m.piece !== 'bK' && m.from !== 0  && m.to !== 0
      };
      const nextEp = m.isDoublePawn ? ((((m.from >> 3) + (m.to >> 3)) >> 1) * 8 + (m.from & 7)) : null;

      const val = -searchAlphaBeta(nextBoard, opp, nextCastling, nextEp, depth - 1, -beta, -alpha, deadline);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (alpha >= beta) break;
    }

    return best;
  }

  function chooseBestMove(game, botLevel = 1) {
    const profile = CHESS_BOTS[Math.max(0, Math.min(CHESS_BOTS.length - 1, botLevel))] || CHESS_BOTS[1];
    const moves = game.getLegalMoves();
    if (moves.length === 0) return null;
    if (moves.length === 1) return moves[0];

    moves.sort((a, b) => scoreMoveOrder(b) - scoreMoveOrder(a));

    const turn = game.turn;
    const opp = turn === 'w' ? 'b' : 'w';
    const deadline = Date.now() + 450;

    let bestMove = moves[0];
    let bestScore = -Infinity;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const nextBoard = applyRawMoveToBoard(game.board, m);
      const nextCastling = {
        wK: game.castling.wK && m.piece !== 'wK' && m.from !== 63 && m.to !== 63,
        wQ: game.castling.wQ && m.piece !== 'wK' && m.from !== 56 && m.to !== 56,
        bK: game.castling.bK && m.piece !== 'bK' && m.from !== 7  && m.to !== 7,
        bQ: game.castling.bQ && m.piece !== 'bK' && m.from !== 0  && m.to !== 0
      };
      const nextEp = m.isDoublePawn ? ((((m.from >> 3) + (m.to >> 3)) >> 1) * 8 + (m.from & 7)) : null;

      let val = -searchAlphaBeta(nextBoard, opp, nextCastling, nextEp, profile.depth - 1, -30000, 30000, deadline);
      if (profile.noise > 0) {
        val += (Math.random() - 0.5) * profile.noise * 2;
      }

      if (val > bestScore) {
        bestScore = val;
        bestMove = m;
      }
    }

    return bestMove;
  }

  return {
    FILES,
    CHESS_BOTS,
    PIECE_VALUES,
    ChessGame,
    chooseBestMove,
    sqToAlgebraic,
    algebraicToSq,
    isSquareAttacked,
    findKingSquare
  };
});
