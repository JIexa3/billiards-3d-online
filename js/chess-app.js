(function () {
  'use strict';

  const { ChessGame, CHESS_BOTS, chooseBestMove, FILES } = window.ChessEngine;

  // ===================== CRISP STAUNTON SVG PIECES =====================
  const PIECE_SVGS = {
    K: `<path d="M22.5 11.63V6M20 8h5" stroke-width="1.8" stroke-linecap="round"/><path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5" stroke-width="1.5"/><path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z" stroke-width="1.5"/><path d="M11.5 30c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0m-21 3.5c5.5-3 15.5-3 21 0" stroke-width="1.2" fill="none"/>`,
    Q: `<path d="M8 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zm16.5-4.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM41 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM16 8.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM33 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0z"/><path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z" stroke-width="1.5"/><path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z" stroke-width="1.5"/>`,
    R: `<path d="M9 39h27v-3H9v3zm3-3v-4h21v4H12zm-1-22V9h4v2h5V9h5v2h5V9h4v5" stroke-width="1.5"/><path d="M34 14l-3 3H14l-3-3" stroke-width="1.5"/><path d="M31 17v12.5H14V17" stroke-width="1.5"/><path d="M31 29.5l1.5 2.5h-20l1.5-2.5" stroke-width="1.5"/>`,
    B: `<g stroke-width="1.5"><path d="M9 36c3.39-.97 10.11.43 13.5-2 3.39 2.43 10.11 1.03 13.5 2 0 0 1.65.54 3 2-.68.97-1.65.99-3 .5-3.39-.97-10.11.46-13.5-1-3.39 1.46-10.11.03-13.5 1-1.35.49-2.32.47-3-.5 1.35-1.46 3-2 3-2z"/><path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/><path d="M25 8a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0z"/></g><path d="M17.5 26h10M15 30h15m-7.5-14.5v5M20 18h5" stroke-width="1.4" fill="none" stroke-linecap="round"/>`,
    N: `<path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21" stroke-width="1.5"/><path d="M24 18c.38 2.91-5.55 7.37-8 9-3 2-2.82 4.34-5 4-1.042-.94 1.41-3.04 0-3-1 0 .19 1.23-1 2-1 0-4.003 1-4-4 0-2 6-12 6-12s1.89-1.9 2-3.5c-.73-.994-.5-2-.5-3 1-1 3 2.5 3 2.5h2s.78-1.992 2.5-3c1 0 1 3 1 3" stroke-width="1.5"/><circle cx="9.5" cy="25.5" r=".8"/><circle cx="14.9" cy="15.7" r="1"/>`,
    P: `<path d="M22.5 9c-2.21 0-4 1.79-4 4 0 .89.29 1.71.78 2.38C17.33 16.5 16 18.59 16 21c0 2.03.94 3.84 2.41 5.03-3 1.06-7.41 5.55-7.41 13.47h23c0-7.92-4.41-12.41-7.41-13.47 1.47-1.19 2.41-3 2.41-5.03 0-2.41-1.33-4.5-3.28-5.62.49-.67.78-1.49.78-2.38 0-2.21-1.79-4-4-4z" stroke-width="1.5"/>`
  };

  function renderPieceSvg(code) {
    if (!code) return '';
    const isWhite = code[0] === 'w';
    const type = code[1];
    const fill = isWhite ? '#ffffff' : '#181f2c';
    const stroke = isWhite ? '#111827' : '#f1f5f9';
    return `<svg viewBox="0 0 45 45" class="piece-svg" fill="${fill}" stroke="${stroke}" stroke-linejoin="round">${PIECE_SVGS[type] || ''}</svg>`;
  }

  const UNICODE_MINI = {
    wP: '♙', wN: '♘', wB: '♗', wR: '♖', wQ: '♕',
    bP: '♟', bN: '♞', bB: '♝', bR: '♜', bQ: '♛'
  };

  // ===================== PROCEDURAL CHESS SOUND =====================
  class ChessSound {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }
    ensure() {
      if (!this.enabled) return null;
      if (!this.ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (AC) this.ctx = new AC();
      }
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }
    tone(freq, dur, type = 'triangle', gainVal = 0.14, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime + delay;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(gainVal, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur);
    }
    move() { this.tone(195, 0.075, 'triangle', 0.18); }
    capture() { this.tone(140, 0.09, 'sawtooth', 0.16); this.tone(250, 0.07, 'triangle', 0.14, 0.03); }
    castle() { this.move(); setTimeout(() => this.move(), 85); }
    check() { this.tone(580, 0.14, 'sine', 0.18); this.tone(760, 0.18, 'sine', 0.15, 0.08); }
    gameOver() {
      this.tone(440, 0.16, 'triangle', 0.16, 0);
      this.tone(554, 0.16, 'triangle', 0.16, 0.12);
      this.tone(659, 0.28, 'triangle', 0.18, 0.24);
    }
  }

  const sfx = new ChessSound();
  const net = new window.Pool3D.OnlineNetworkClient();
  const game = new ChessGame();

  // ===================== APP STATE =====================
  const state = {
    mode: 'bot',             // 'bot' | 'online' | 'local'
    selectedBot: 1,
    colorPref: 'w',          // 'w' | 'b' | 'random'
    playerColor: 'w',        // local player's color in bot or online mode ('spectator' if watching)
    flipped: false,
    autoFlipLocal: false,
    themeIdx: 0,
    themes: ['theme-wood', 'theme-emerald', 'theme-slate'],

    baseSec: 600,
    incSec: 0,
    clocks: { w: 600, b: 600 },
    clockActive: false,
    lastTickAt: 0,

    whiteName: 'Вы',
    blackName: 'Любитель Вера ★2',

    selectedSq: null,
    legalFromSelected: [],
    pendingPromo: null,      // { from, to }

    botThinking: false,
    onlineRoom: null
  };

  // ===================== DOM REFS =====================
  const boardEl = document.getElementById('chessBoard');
  const promoModal = document.getElementById('promotionModal');
  const promoChoices = document.getElementById('promotionChoices');
  const menuOverlay = document.getElementById('chessMenuOverlay');
  const overModal = document.getElementById('chessOverModal');
  const statusBanner = document.getElementById('statusBanner');
  const movesListEl = document.getElementById('movesList');
  const moveCountLabel = document.getElementById('moveCountLabel');
  const toastEl = document.getElementById('chessToast');

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 3200);
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function formatClock(sec) {
    if (state.baseSec <= 0) return '∞';
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${m}:${rem < 10 ? '0' : ''}${rem}`;
  }

  // ===================== RENDER BOARD & HUD =====================
  function renderBoard() {
    const lastMove = game.moveHistory.length > 0 ? game.moveHistory[game.moveHistory.length - 1] : null;
    const checkSq = game.status === 'playing' && game.isInCheck(game.turn) ? game.getKingSquare(game.turn) : -1;
    const legalTargets = new Map();
    state.legalFromSelected.forEach((m) => legalTargets.set(m.to, m));

    let html = '';
    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const r = state.flipped ? (7 - vr) : vr;
        const c = state.flipped ? (7 - vc) : vc;
        const sq = r * 8 + c;
        const isLight = ((r + c) & 1) === 0;
        const piece = game.board[sq];

        let cls = `sq ${isLight ? 'light' : 'dark'}`;
        if (lastMove && (lastMove.from === sq || lastMove.to === sq)) cls += ' last-move';
        if (state.selectedSq === sq) cls += ' selected';
        if (checkSq === sq) cls += ' in-check';

        let inner = '';
        if (vc === 0) inner += `<span class="coord-rank">${8 - r}</span>`;
        if (vr === 7) inner += `<span class="coord-file">${FILES[c]}</span>`;

        if (piece) {
          inner += renderPieceSvg(piece);
        }

        if (legalTargets.has(sq)) {
          inner += piece ? '<span class="legal-ring"></span>' : '<span class="legal-dot"></span>';
        }

        html += `<div class="${cls}" data-sq="${sq}">${inner}</div>`;
      }
    }
    boardEl.innerHTML = html;
  }

  function renderHud() {
    const bottomColor = state.flipped ? 'b' : 'w';
    const topColor = bottomColor === 'w' ? 'b' : 'w';

    document.getElementById('bottomAvatar').textContent = bottomColor === 'w' ? '♔' : '♚';
    document.getElementById('bottomAvatar').className = `p-avatar ${bottomColor === 'w' ? 'white-av' : 'black-av'}`;
    document.getElementById('topAvatar').textContent = topColor === 'w' ? '♔' : '♚';
    document.getElementById('topAvatar').className = `p-avatar ${topColor === 'w' ? 'white-av' : 'black-av'}`;

    document.getElementById('bottomPlayerName').textContent = bottomColor === 'w' ? state.whiteName : state.blackName;
    document.getElementById('topPlayerName').textContent = topColor === 'w' ? state.whiteName : state.blackName;

    const bottomCap = bottomColor === 'w' ? game.capturedByWhite : game.capturedByBlack;
    const topCap = topColor === 'w' ? game.capturedByWhite : game.capturedByBlack;
    document.getElementById('bottomCapturedRow').textContent = bottomCap.map((p) => UNICODE_MINI[p] || '').join('');
    document.getElementById('topCapturedRow').textContent = topCap.map((p) => UNICODE_MINI[p] || '').join('');

    const bottomTurn = game.status === 'playing' && game.turn === bottomColor;
    const topTurn = game.status === 'playing' && game.turn === topColor;

    document.getElementById('bottomPlayerBar').classList.toggle('active-turn', bottomTurn);
    document.getElementById('topPlayerBar').classList.toggle('active-turn', topTurn);
    document.getElementById('bottomTurnDot').classList.toggle('hidden', !bottomTurn);
    document.getElementById('topTurnDot').classList.toggle('hidden', !topTurn);

    const bClockEl = document.getElementById('bottomClock');
    const tClockEl = document.getElementById('topClock');
    bClockEl.textContent = formatClock(state.clocks[bottomColor]);
    tClockEl.textContent = formatClock(state.clocks[topColor]);
    bClockEl.classList.toggle('low-time', state.baseSec > 0 && state.clocks[bottomColor] <= 20);
    tClockEl.classList.toggle('low-time', state.baseSec > 0 && state.clocks[topColor] <= 20);

    // Status Banner
    if (game.status !== 'playing') {
      statusBanner.textContent = game.reason || 'Партия завершена';
    } else if (state.botThinking) {
      statusBanner.textContent = `🤖 ${state.blackName && state.playerColor === 'w' ? state.blackName : state.whiteName} обдумывает ход...`;
    } else {
      const checkPrefix = game.isInCheck(game.turn) ? '⚠️ ШАХ! ' : '';
      statusBanner.textContent = `${checkPrefix}Ход ${game.turn === 'w' ? 'Белых' : 'Чёрных'}`;
    }

    // Move History
    moveCountLabel.textContent = `Ход ${game.fullMoveNumber}`;
    let mHtml = '';
    for (let i = 0; i < game.moveHistory.length; i += 2) {
      const num = (i >> 1) + 1;
      const wSan = game.moveHistory[i] ? game.moveHistory[i].san : '';
      const bSan = game.moveHistory[i + 1] ? game.moveHistory[i + 1].san : '';
      mHtml += `<div class="move-pair-row"><span class="move-num">${num}.</span><span class="move-san">${escapeHtml(wSan)}</span><span class="move-san">${escapeHtml(bSan)}</span></div>`;
    }
    movesListEl.innerHTML = mHtml || '<div class="empty-note">Сделайте первый ход</div>';
    movesListEl.scrollTop = movesListEl.scrollHeight;

    // Action Buttons visibility
    const isOnline = state.mode === 'online';
    const playing = game.status === 'playing';
    document.getElementById('undoMoveBtn').classList.toggle('hidden', isOnline || !playing);
    document.getElementById('offerDrawBtn').classList.toggle('hidden', !isOnline || !playing || state.playerColor === 'spectator');
    document.getElementById('resignBtn').classList.toggle('hidden', !playing || state.playerColor === 'spectator');
    document.getElementById('rematchChessBtn').classList.toggle('hidden', playing);
    document.getElementById('chessChatBox').classList.toggle('hidden', !isOnline);
    document.getElementById('chessRoomBadge').classList.toggle('hidden', !isOnline || !state.onlineRoom);
  }

  function renderAll() {
    renderBoard();
    renderHud();
  }

  // ===================== INTERACTION: CLICK & DRAG-AND-DROP =====================
  function canHumanMoveColor(color) {
    if (game.status !== 'playing' || state.pendingPromo || state.botThinking) return false;
    if (game.turn !== color) return false;
    if (state.mode === 'local') return true;
    if (state.mode === 'bot') return color === state.playerColor;
    if (state.mode === 'online') return color === state.playerColor;
    return false;
  }

  function tryExecutePlayerMove(from, to, promo = null) {
    const legal = game.getLegalMovesFrom(from).filter((m) => m.to === to);
    if (legal.length === 0) return false;

    if (legal[0].promotion && !promo) {
      state.pendingPromo = { from, to, color: game.turn };
      openPromotionPicker(game.turn);
      return true;
    }

    if (state.mode === 'online') {
      net.send({
        type: 'chess_move',
        from,
        to,
        promotion: promo || null
      });
      state.selectedSq = null;
      state.legalFromSelected = [];
      renderBoard();
      return true;
    }

    const rec = game.makeMove(from, to, promo);
    if (!rec) return false;

    if (state.baseSec > 0 && game.status === 'playing') {
      const movedColor = game.turn === 'w' ? 'b' : 'w';
      state.clocks[movedColor] += state.incSec;
      state.clockActive = true;
      state.lastTickAt = performance.now();
    }

    playMoveSound(rec);
    state.selectedSq = null;
    state.legalFromSelected = [];

    if (state.mode === 'local' && state.autoFlipLocal && game.status === 'playing') {
      state.flipped = game.turn === 'b';
    }

    renderAll();

    if (game.status !== 'playing') {
      showGameOverDialog();
    } else if (state.mode === 'bot' && game.turn !== state.playerColor) {
      triggerBotTurn();
    }
    return true;
  }

  function playMoveSound(rec) {
    if (game.status !== 'playing') sfx.gameOver();
    else if (rec.inCheck) sfx.check();
    else if (rec.isCastle) sfx.castle();
    else if (rec.captured) sfx.capture();
    else sfx.move();
  }

  function openPromotionPicker(color) {
    promoChoices.innerHTML = ['Q', 'R', 'B', 'N'].map((t) => `
      <button type="button" class="promo-btn" data-promo="${t}">${renderPieceSvg(color + t)}</button>
    `).join('');
    promoModal.classList.remove('hidden');

    promoChoices.querySelectorAll('.promo-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pr = btn.dataset.promo;
        const pending = state.pendingPromo;
        state.pendingPromo = null;
        promoModal.classList.add('hidden');
        if (pending) {
          tryExecutePlayerMove(pending.from, pending.to, pr);
        }
      });
    });
  }

  // Pointer Events on Board (Mouse + Touch Drag & Click)
  let dragState = null;

  function getSquareFromPoint(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    if (!el) return -1;
    const sqEl = el.closest('.sq');
    return sqEl ? parseInt(sqEl.dataset.sq, 10) : -1;
  }

  boardEl.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button !== 0) return;
    sfx.ensure();
    const sqEl = e.target.closest('.sq');
    if (!sqEl) return;
    const sq = parseInt(sqEl.dataset.sq, 10);
    const piece = game.board[sq];

    // Clicking a highlighted destination square completes the move
    if (state.selectedSq !== null && state.legalFromSelected.some((m) => m.to === sq)) {
      tryExecutePlayerMove(state.selectedSq, sq);
      return;
    }

    if (piece && canHumanMoveColor(piece[0])) {
      state.selectedSq = sq;
      state.legalFromSelected = game.getLegalMovesFrom(sq);
      renderBoard();

      // Start drag ghost
      const ghost = document.createElement('div');
      ghost.className = 'floating-drag-piece';
      ghost.innerHTML = renderPieceSvg(piece);
      ghost.style.left = `${e.clientX}px`;
      ghost.style.top = `${e.clientY}px`;
      document.body.appendChild(ghost);

      dragState = {
        fromSq: sq,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
        ghost
      };
      try { boardEl.setPointerCapture(e.pointerId); } catch (_) {}
    } else {
      state.selectedSq = null;
      state.legalFromSelected = [];
      renderBoard();
    }
  });

  boardEl.addEventListener('pointermove', (e) => {
    if (!dragState) return;
    if (Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 6) {
      dragState.moved = true;
    }
    dragState.ghost.style.left = `${e.clientX}px`;
    dragState.ghost.style.top = `${e.clientY}px`;
  });

  function finishPointerDrag(e) {
    if (!dragState) return;
    const ds = dragState;
    dragState = null;
    if (ds.ghost && ds.ghost.parentNode) ds.ghost.parentNode.removeChild(ds.ghost);

    if (ds.moved) {
      const targetSq = getSquareFromPoint(e.clientX, e.clientY);
      if (targetSq !== -1 && targetSq !== ds.fromSq) {
        tryExecutePlayerMove(ds.fromSq, targetSq);
      }
    }
  }

  boardEl.addEventListener('pointerup', finishPointerDrag);
  boardEl.addEventListener('pointercancel', finishPointerDrag);

  // ===================== BOT TURN =====================
  function triggerBotTurn() {
    if (state.mode !== 'bot' || game.status !== 'playing') return;
    state.botThinking = true;
    renderHud();

    setTimeout(() => {
      if (state.mode !== 'bot' || game.status !== 'playing') {
        state.botThinking = false;
        return;
      }
      const best = chooseBestMove(game, state.selectedBot);
      state.botThinking = false;
      if (best) {
        const rec = game.makeMove(best.from, best.to, best.promotion || null);
        if (rec) {
          if (state.baseSec > 0 && game.status === 'playing') {
            const movedColor = game.turn === 'w' ? 'b' : 'w';
            state.clocks[movedColor] += state.incSec;
            state.clockActive = true;
            state.lastTickAt = performance.now();
          }
          playMoveSound(rec);
        }
      }
      renderAll();
      if (game.status !== 'playing') {
        showGameOverDialog();
      }
    }, 280);
  }

  // ===================== LOCAL & BOT CLOCK LOOP =====================
  setInterval(() => {
    if (state.mode === 'online') return; // online clocks ticked/synced with server
    if (!state.clockActive || state.baseSec <= 0 || game.status !== 'playing') return;

    const now = performance.now();
    const dt = (now - state.lastTickAt) / 1000;
    state.lastTickAt = now;

    const active = game.turn;
    state.clocks[active] = Math.max(0, state.clocks[active] - dt);
    if (state.clocks[active] <= 0) {
      game.flagTimeout(active);
      sfx.gameOver();
      renderAll();
      showGameOverDialog();
    } else {
      renderHud();
    }
  }, 200);

  // Smooth visual countdown between server updates in Online Mode
  setInterval(() => {
    if (state.mode !== 'online' || state.baseSec <= 0 || game.status !== 'playing' || game.moveHistory.length === 0) return;
    state.clocks[game.turn] = Math.max(0, state.clocks[game.turn] - 0.25);
    renderHud();
  }, 250);

  function showGameOverDialog() {
    document.getElementById('chessOverIcon').textContent = game.winner === 'draw' ? '🤝' : '🏆';
    document.getElementById('chessOverTitle').textContent =
      game.winner === 'draw' ? 'Ничья!' : (game.winner === 'w' ? 'Победа Белых!' : 'Победа Чёрных!');
    document.getElementById('chessOverReason').textContent = game.reason || '';
    overModal.classList.remove('hidden');
  }

  // ===================== SETUP MENU CONTROLS =====================
  function buildBotCards() {
    const grid = document.getElementById('chessBotsGrid');
    grid.innerHTML = CHESS_BOTS.map((b) => `
      <button type="button" class="bot-card ${b.id === state.selectedBot ? 'active' : ''}" data-bot-id="${b.id}">
        <div class="bot-card-top">
          <span>🤖 ${escapeHtml(b.name)}</span>
          <span class="bot-stars">${'★'.repeat(b.stars)}</span>
        </div>
        <div class="bot-desc">${escapeHtml(b.desc)}</div>
      </button>
    `).join('');

    grid.querySelectorAll('.bot-card').forEach((card) => {
      card.addEventListener('click', () => {
        state.selectedBot = parseInt(card.dataset.botId, 10);
        buildBotCards();
      });
    });
  }
  buildBotCards();

  function parseTimeControl(tcStr) {
    const [b, inc] = String(tcStr || '600+0').split('+').map((n) => parseInt(n, 10) || 0);
    state.baseSec = b;
    state.incSec = inc;
  }

  document.querySelectorAll('#timeControlChips .c-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#timeControlChips .c-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      parseTimeControl(chip.dataset.tc);
      if (state.mode === 'online' && state.onlineRoom && state.onlineRoom.hostToken === net.token) {
        net.send({ type: 'update_settings', settings: { baseSec: state.baseSec, incSec: state.incSec } });
      }
    });
  });

  document.querySelectorAll('#colorChips .c-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      document.querySelectorAll('#colorChips .c-chip').forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      state.colorPref = chip.dataset.color || 'w';
      if (state.mode === 'online' && state.onlineRoom && state.onlineRoom.hostToken === net.token) {
        net.send({ type: 'update_settings', settings: { hostColorPref: state.colorPref } });
      }
    });
  });

  function switchSetupTab(tabMode) {
    state.mode = tabMode;
    document.querySelectorAll('.mode-tab').forEach((t) => t.classList.toggle('active', t.dataset.chessMode === tabMode));
    document.getElementById('botSetupPanel').classList.toggle('hidden', tabMode !== 'bot');
    document.getElementById('onlineSetupPanel').classList.toggle('hidden', tabMode !== 'online');
    document.getElementById('localSetupPanel').classList.toggle('hidden', tabMode !== 'local');
    document.getElementById('colorChoiceGroup').classList.toggle('hidden', tabMode === 'local');

    if (tabMode === 'online') {
      fetchChessPublicRooms();
    }
  }

  document.querySelectorAll('.mode-tab').forEach((tab) => {
    tab.addEventListener('click', () => switchSetupTab(tab.dataset.chessMode));
  });

  function startOfflineBotGame() {
    if (state.onlineRoom) {
      net.send({ type: 'leave_room' });
      state.onlineRoom = null;
    }
    state.mode = 'bot';
    const chosenColor = state.colorPref === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : state.colorPref;
    state.playerColor = chosenColor;
    state.flipped = chosenColor === 'b';

    const botProf = CHESS_BOTS[state.selectedBot] || CHESS_BOTS[1];
    const myNick = net.loadSavedName() || 'Вы';
    state.whiteName = chosenColor === 'w' ? myNick : `${botProf.name} ★${botProf.stars}`;
    state.blackName = chosenColor === 'b' ? myNick : `${botProf.name} ★${botProf.stars}`;

    game.reset();
    state.clocks = { w: state.baseSec, b: state.baseSec };
    state.clockActive = false;
    state.selectedSq = null;
    state.legalFromSelected = [];
    state.botThinking = false;

    document.getElementById('chessModeBadge').textContent = `🤖 Против ИИ: ${botProf.shortName} ★${botProf.stars}`;
    document.getElementById('closeMenuModalBtn').classList.remove('hidden');
    menuOverlay.classList.add('hidden');
    overModal.classList.add('hidden');

    renderAll();
    if (state.playerColor === 'b') {
      triggerBotTurn();
    }
  }

  function startLocalTwoPlayerGame() {
    if (state.onlineRoom) {
      net.send({ type: 'leave_room' });
      state.onlineRoom = null;
    }
    state.mode = 'local';
    state.playerColor = 'w';
    state.flipped = false;
    state.autoFlipLocal = document.getElementById('autoFlipCheck').checked;
    state.whiteName = document.getElementById('localWhiteName').value.trim() || 'Белые';
    state.blackName = document.getElementById('localBlackName').value.trim() || 'Чёрные';

    game.reset();
    state.clocks = { w: state.baseSec, b: state.baseSec };
    state.clockActive = false;
    state.selectedSq = null;
    state.legalFromSelected = [];

    document.getElementById('chessModeBadge').textContent = '👥 Партия вдвоём на 1 экране';
    document.getElementById('closeMenuModalBtn').classList.remove('hidden');
    menuOverlay.classList.add('hidden');
    overModal.classList.add('hidden');
    renderAll();
  }

  document.getElementById('startBotChessBtn').addEventListener('click', startOfflineBotGame);
  document.getElementById('startLocalChessBtn').addEventListener('click', startLocalTwoPlayerGame);

  // Topbar & Action Buttons
  document.getElementById('openChessMenuBtn').addEventListener('click', () => menuOverlay.classList.remove('hidden'));
  document.getElementById('closeMenuModalBtn').addEventListener('click', () => menuOverlay.classList.add('hidden'));
  document.getElementById('flipBoardBtn').addEventListener('click', () => {
    state.flipped = !state.flipped;
    renderAll();
  });
  document.getElementById('cycleThemeBtn').addEventListener('click', () => {
    document.body.classList.remove(...state.themes);
    state.themeIdx = (state.themeIdx + 1) % state.themes.length;
    document.body.classList.add(state.themes[state.themeIdx]);
  });
  document.getElementById('toggleSoundBtn').addEventListener('click', (e) => {
    sfx.enabled = !sfx.enabled;
    e.currentTarget.textContent = sfx.enabled ? '🔊' : '🔇';
  });

  document.getElementById('undoMoveBtn').addEventListener('click', () => {
    if (state.mode === 'online' || game.status !== 'playing' || state.botThinking) return;
    if (state.mode === 'bot') {
      // Undo both bot move and player move
      game.undoMove();
      if (game.turn !== state.playerColor) game.undoMove();
    } else {
      game.undoMove();
    }
    state.selectedSq = null;
    state.legalFromSelected = [];
    renderAll();
  });

  document.getElementById('resignBtn').addEventListener('click', () => {
    if (game.status !== 'playing') return;
    if (state.mode === 'online') {
      net.send({ type: 'chess_resign' });
    } else {
      const loser = state.mode === 'bot' ? state.playerColor : game.turn;
      game.resign(loser);
      sfx.gameOver();
      renderAll();
      showGameOverDialog();
    }
  });

  function triggerRematch() {
    overModal.classList.add('hidden');
    if (state.mode === 'online') {
      net.send({ type: 'chess_rematch' });
      showToast('Запрос на реванш отправлен!');
    } else if (state.mode === 'bot') {
      state.colorPref = state.playerColor === 'w' ? 'b' : 'w';
      startOfflineBotGame();
    } else {
      const tmp = state.whiteName;
      state.whiteName = state.blackName;
      state.blackName = tmp;
      game.reset();
      state.clocks = { w: state.baseSec, b: state.baseSec };
      state.clockActive = false;
      renderAll();
    }
  }

  document.getElementById('rematchChessBtn').addEventListener('click', triggerRematch);
  document.getElementById('modalRematchBtn').addEventListener('click', triggerRematch);
  document.getElementById('modalSetupBtn').addEventListener('click', () => {
    overModal.classList.add('hidden');
    menuOverlay.classList.remove('hidden');
  });

  // ===================== ONLINE MULTIPLAYER WIRING =====================
  const nickInp = document.getElementById('chessNickInput');
  nickInp.value = net.loadSavedName() || '';
  nickInp.addEventListener('input', () => net.saveName(nickInp.value.trim().slice(0, 16)));

  async function fetchChessPublicRooms() {
    const box = document.getElementById('chessPublicRooms');
    try {
      const res = await fetch(`${net.resolveHttpBaseUrl()}/api/rooms`, { cache: 'no-store' });
      const data = await res.json();
      const chessRooms = (data.rooms || []).filter((r) => r.gameType === 'chess');
      if (!chessRooms.length) {
        box.innerHTML = '<div class="empty-note">Сейчас нет открытых столов — нажмите «Создать стол» и пригласите друга!</div>';
        return;
      }
      box.innerHTML = chessRooms.map((r) => `
        <div class="open-room-row">
          <span>♟️ <strong>${escapeHtml(r.hostName)}</strong> • ${escapeHtml(r.summary || 'Шахматы')} (${r.players}/${r.maxPlayers})</span>
          <button type="button" class="c-chip active" data-join-chess="${escapeHtml(r.code)}">Войти</button>
        </div>
      `).join('');
      box.querySelectorAll('[data-join-chess]').forEach((b) => {
        b.addEventListener('click', () => joinChessRoom(b.dataset.joinChess));
      });
    } catch (_) {
      box.innerHTML = '<div class="empty-note">Сервер недоступен — запустите node server.js</div>';
    }
  }

  document.getElementById('refreshChessRoomsBtn').addEventListener('click', fetchChessPublicRooms);

  function createChessRoom() {
    const name = nickInp.value.trim() || net.loadSavedName() || 'Шахматист';
    net.saveName(name);
    net.connect(() => {
      net.send({
        type: 'create_room',
        gameType: 'chess',
        token: net.token,
        name,
        isPublic: true,
        settings: {
          baseSec: state.baseSec,
          incSec: state.incSec,
          hostColorPref: state.colorPref
        }
      });
    });
  }

  function joinChessRoom(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) {
      showToast('Введите код комнаты');
      return;
    }
    const name = nickInp.value.trim() || net.loadSavedName() || 'Шахматист';
    net.saveName(name);
    net.connect(() => {
      net.send({
        type: 'join_room',
        code,
        token: net.token,
        name
      });
    });
  }

  document.getElementById('createChessRoomBtn').addEventListener('click', createChessRoom);
  document.getElementById('joinChessRoomBtn').addEventListener('click', () => {
    joinChessRoom(document.getElementById('chessJoinCodeInput').value);
  });

  function copyInviteLink() {
    if (!state.onlineRoom) return;
    const url = net.buildInviteLink(state.onlineRoom.code, '/chess.html');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('📋 Ссылка скопирована! Отправьте её другу'));
    } else {
      prompt('Скопируйте ссылку для друга:', url);
    }
  }

  document.getElementById('copyChessInviteBtn').addEventListener('click', copyInviteLink);
  document.getElementById('hudCopyLinkBtn').addEventListener('click', copyInviteLink);

  document.getElementById('leaveChessRoomBtn').addEventListener('click', () => {
    net.send({ type: 'leave_room' });
    state.onlineRoom = null;
    document.getElementById('chessOnlineEntry').classList.remove('hidden');
    document.getElementById('chessWaitingRoom').classList.add('hidden');
    fetchChessPublicRooms();
  });

  document.getElementById('hostStartChessBtn').addEventListener('click', () => {
    net.send({ type: 'start_match' });
  });

  document.getElementById('offerDrawBtn').addEventListener('click', () => {
    net.send({ type: 'chess_offer_draw' });
    showToast('Предложение ничьей отправлено');
  });
  document.getElementById('acceptDrawBtn').addEventListener('click', () => {
    document.getElementById('drawOfferBanner').classList.add('hidden');
    net.send({ type: 'chess_respond_draw', accept: true });
  });
  document.getElementById('declineDrawBtn').addEventListener('click', () => {
    document.getElementById('drawOfferBanner').classList.add('hidden');
    net.send({ type: 'chess_respond_draw', accept: false });
  });

  // Chat
  function appendChatLine(text, sender, isSystem) {
    const box = document.getElementById('chessChatMessages');
    const div = document.createElement('div');
    div.className = 'chat-line' + (isSystem ? ' sys' : '');
    div.innerHTML = isSystem ? escapeHtml(text) : `<strong>${escapeHtml(sender)}:</strong> ${escapeHtml(text)}`;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;
  }

  document.getElementById('chessChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('chessChatInput');
    const text = inp.value.trim();
    if (!text) return;
    net.send({ type: 'chat', text });
    inp.value = '';
  });

  document.querySelectorAll('.quick-emojis button').forEach((btn) => {
    btn.addEventListener('click', () => {
      net.send({ type: 'chat', text: btn.dataset.emoji });
    });
  });

  function renderOnlineLobby(room) {
    state.onlineRoom = room;
    state.mode = 'online';
    document.getElementById('chessOnlineEntry').classList.add('hidden');
    document.getElementById('chessWaitingRoom').classList.remove('hidden');
    document.getElementById('waitRoomCode').textContent = room.code;
    document.getElementById('hudRoomCode').textContent = room.code;

    const seatsBox = document.getElementById('chessSeatsBox');
    const p1 = room.players[0];
    const p2 = room.players[1];
    const isHost = room.hostToken === net.token;

    seatsBox.innerHTML = `
      <div class="seat-card">
        <strong>Игрок 1 (Хост)</strong>
        <span>${p1 ? '🟢 ' + escapeHtml(p1.name) : 'Свободно'}</span>
      </div>
      <div class="seat-card">
        <strong>Игрок 2 (Соперник)</strong>
        <span>${p2 ? (p2.isBot ? '🤖 ' : '🟢 ') + escapeHtml(p2.name) : '⏳ Ожидание друга (или ИИ)...'}</span>
        ${isHost && !p2 ? '<button id="addOnlineChessBotBtn" type="button" class="c-chip">+ Поставить ИИ-бота</button>' : ''}
      </div>
    `;

    const addBotBtn = document.getElementById('addOnlineChessBotBtn');
    if (addBotBtn) {
      addBotBtn.addEventListener('click', () => net.send({ type: 'add_bot', botLevel: state.selectedBot }));
    }

    const startBtn = document.getElementById('hostStartChessBtn');
    startBtn.disabled = !isHost;
    startBtn.textContent = isHost
      ? (p2 ? '♟️ Начать онлайн-партию!' : '♟️ Начать (с ИИ, если друг ещё не зашёл)')
      : '⏳ Ожидание запуска хостом...';

    const specLabel = document.getElementById('spectatorsLabel');
    specLabel.textContent = room.spectatorsCount > 0 ? `👁 Зрителей: ${room.spectatorsCount}` : '';
  }

  function applyOnlineGameSnapshot(g, playSoundFlag) {
    if (!g) return;
    const prevMoves = game.moveHistory.length;
    game.loadSerialized(g);

    state.baseSec = g.baseSec || 0;
    state.incSec = g.incSec || 0;
    state.clocks = { w: g.clocks.w, b: g.clocks.b };
    state.whiteName = g.whitePlayer ? g.whitePlayer.name : 'Белые';
    state.blackName = g.blackPlayer ? g.blackPlayer.name : 'Чёрные';

    if (g.whitePlayer && g.whitePlayer.token === net.token) {
      state.playerColor = 'w';
    } else if (g.blackPlayer && g.blackPlayer.token === net.token) {
      state.playerColor = 'b';
    } else {
      state.playerColor = 'spectator';
    }

    document.getElementById('chessModeBadge').textContent =
      state.playerColor === 'spectator' ? '👁 Режим зрителя' : '🌐 Онлайн-партия';
    document.getElementById('closeMenuModalBtn').classList.remove('hidden');
    document.getElementById('drawOfferBanner').classList.toggle(
      'hidden',
      !(g.drawOfferedBy && g.drawOfferedBy !== state.playerColor && state.playerColor !== 'spectator')
    );

    if (playSoundFlag && game.moveHistory.length > prevMoves) {
      playMoveSound(game.moveHistory[game.moveHistory.length - 1]);
    }

    renderAll();
    if (game.status !== 'playing') {
      showGameOverDialog();
    }
  }

  net.on('room_joined', (msg) => {
    if (msg.room && msg.room.gameType && msg.room.gameType !== 'chess') {
      window.location.href = `${msg.room.gameType === 'durak' ? 'durak.html' : 'billiards.html'}?room=${encodeURIComponent(msg.room.code)}`;
      return;
    }
    switchSetupTab('online');
    renderOnlineLobby(msg.room);
    if (msg.game) {
      state.flipped = msg.game.blackPlayer && msg.game.blackPlayer.token === net.token;
      menuOverlay.classList.add('hidden');
      overModal.classList.add('hidden');
      applyOnlineGameSnapshot(msg.game, false);
    }
  });

  net.on('room_state', (msg) => {
    renderOnlineLobby(msg.room);
  });

  net.on('chess_started', (msg) => {
    renderOnlineLobby(msg.room);
    state.flipped = msg.game.blackPlayer && msg.game.blackPlayer.token === net.token;
    state.selectedSq = null;
    state.legalFromSelected = [];
    menuOverlay.classList.add('hidden');
    overModal.classList.add('hidden');
    applyOnlineGameSnapshot(msg.game, false);
    sfx.move();
  });

  net.on('chess_state', (msg) => {
    applyOnlineGameSnapshot(msg.game, true);
  });

  net.on('chat_msg', (msg) => {
    appendChatLine(msg.text, msg.sender, msg.system);
  });

  net.on('error_msg', (msg) => {
    showToast(msg.message || 'Ошибка сервера');
  });

  // Auto-join if URL has `?room=CODE`
  renderAll();
  const urlParams = new URLSearchParams(window.location.search);
  const autoCode = urlParams.get('room');
  if (autoCode) {
    switchSetupTab('online');
    joinChessRoom(autoCode);
  }
})();
