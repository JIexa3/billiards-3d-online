(function () {
  'use strict';

  const {
    SUIT_SYMBOL,
    SUIT_COLOR,
    RANK_LABEL,
    DURAK_BOT_NAMES,
    DurakGame,
    canCardBeat,
    chooseBotAction
  } = window.DurakEngine;

  // ===================== PROCEDURAL CARD AUDIO =====================
  class CardAudio {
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
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return this.ctx;
    }
    play(freq, dur, type = 'triangle', vol = 0.14, delay = 0) {
      const ctx = this.ensure();
      if (!ctx) return;
      const t = ctx.currentTime + delay;
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(freq, t);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + dur);
      o.connect(g);
      g.connect(ctx.destination);
      o.start(t);
      o.stop(t + dur);
    }
    snap() { this.play(320, 0.06, 'triangle', 0.16); }
    transfer() { this.play(420, 0.08, 'sine', 0.16); this.play(580, 0.1, 'sine', 0.16, 0.06); }
    take() { this.play(190, 0.14, 'sawtooth', 0.13); }
    bito() { this.play(480, 0.09, 'triangle', 0.14); }
    finish() {
      this.play(440, 0.14, 'triangle', 0.15, 0);
      this.play(554, 0.14, 'triangle', 0.15, 0.1);
      this.play(659, 0.24, 'triangle', 0.17, 0.2);
    }
  }

  const sfx = new CardAudio();
  const net = new window.Pool3D.OnlineNetworkClient();
  const offlineGame = new DurakGame();

  const app = {
    mode: 'bot', // 'bot' | 'online'
    settings: {
      variant: 'podkidnoy',
      deckSize: 36,
      playerCount: 2,
      teamMode: false
    },
    selectedCardId: null,
    view: null,          // current serialized seat view
    onlineRoom: null,
    botTimer: null
  };

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  function showToast(text) {
    const el = document.getElementById('durakToast');
    el.textContent = text;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function renderCardHtml(card, trumpSuit, extraCls = '') {
    if (!card) return '';
    const sym = SUIT_SYMBOL[card.suit];
    const col = SUIT_COLOR[card.suit];
    const rnk = RANK_LABEL[card.rank];
    const isTr = card.suit === trumpSuit;
    return `
      <div class="p-card suit-${col} ${isTr ? 'is-trump' : ''} ${extraCls}" data-card-id="${escapeHtml(card.id)}">
        ${isTr ? '<span class="trump-star">★</span>' : ''}
        <div class="card-corner"><span>${rnk}</span><span>${sym}</span></div>
        <div class="card-center-pip">${sym}</div>
        <div class="card-corner bot"><span>${rnk}</span><span>${sym}</span></div>
      </div>
    `;
  }

  // ===================== VIEW HELPERS =====================
  function getMyHand(v) {
    if (!v || v.viewerSeatIdx < 0 || !v.players[v.viewerSeatIdx]) return [];
    return v.players[v.viewerSeatIdx].hand || [];
  }

  function canLocalCardTransfer(v, card) {
    if (!v || v.status !== 'playing' || v.pendingResolution || v.variant !== 'perevodnoy') return false;
    if (v.viewerSeatIdx !== v.defenderIdx || v.defenderTaking) return false;
    const maxCap = v.firstDiscardDone ? 6 : 5;
    if (v.tablePairs.length === 0 || v.tablePairs.length >= maxCap) return false;
    if (v.tablePairs.some((p) => p.defense !== null)) return false;
    if (card.rank !== v.tablePairs[0].attack.rank) return false;

    // Check next defender capacity
    const n = v.players.length;
    for (let step = 1; step < n; step++) {
      const idx = (v.defenderIdx + step) % n;
      if (v.players[idx].cardCount === 0) continue;
      if (v.teamMode && (idx % 2) === (v.defenderIdx % 2)) continue;
      return v.players[idx].cardCount >= v.tablePairs.length + 1;
    }
    return false;
  }

  function getUndefendedIndicesForCard(v, card) {
    if (!v || v.pendingResolution || v.viewerSeatIdx !== v.defenderIdx || v.defenderTaking) return [];
    const res = [];
    v.tablePairs.forEach((pr, idx) => {
      if (!pr.defense && canCardBeat(pr.attack, card, v.trumpSuit)) {
        res.push(idx);
      }
    });
    return res;
  }

  function canLocalAttackWith(v, card) {
    if (!v || v.status !== 'playing' || v.pendingResolution) return false;
    const me = v.viewerSeatIdx;
    if (me < 0 || me === v.defenderIdx) return false;
    if (v.teamMode && (me % 2) === (v.defenderIdx % 2)) return false;

    const maxCap = v.firstDiscardDone ? 6 : 5;
    const undefCount = v.tablePairs.filter((p) => !p.defense).length;
    const defCards = v.players[v.defenderIdx] ? v.players[v.defenderIdx].cardCount : 0;
    if (v.tablePairs.length >= maxCap || undefCount >= defCards) return false;

    if (v.tablePairs.length === 0) return me === v.attackerIdx;

    for (let i = 0; i < v.tablePairs.length; i++) {
      if (v.tablePairs[i].attack.rank === card.rank) return true;
      if (v.tablePairs[i].defense && v.tablePairs[i].defense.rank === card.rank) return true;
    }
    return false;
  }

  // ===================== RENDER TABLE =====================
  function renderView() {
    const v = app.view;
    if (!v) return;

    const varText = v.variant === 'perevodnoy' ? '🔁 Переводной' : '🃏 Подкидной';
    const teamText = v.teamMode ? ' • 2×2' : '';
    document.getElementById('durakRulesBadge').textContent = `${varText} • ${v.deckSize} карт${teamText}`;

    // Deck & Trump
    document.getElementById('trumpSuitWatermark').textContent = SUIT_SYMBOL[v.trumpSuit] || '♥';
    document.getElementById('trumpSuitWatermark').style.color = SUIT_COLOR[v.trumpSuit] === 'red' ? '#f87171' : '#e2e8f0';

    const trumpSlot = document.getElementById('trumpCardSlot');
    const deckSlot = document.getElementById('deckPileSlot');
    trumpSlot.innerHTML = v.deckCount > 0 && v.trumpCard ? renderCardHtml(v.trumpCard, v.trumpSuit) : '';
    deckSlot.classList.toggle('hidden', v.deckCount <= 1);
    document.getElementById('deckCountBadge').textContent = v.deckCount;

    const discVis = document.getElementById('discardVisual');
    discVis.classList.toggle('hidden', v.discardCount === 0);
    document.getElementById('discardCountLabel').textContent = `Бито: ${v.discardCount}`;

    const bannerEl = document.getElementById('durakActionBanner');
    bannerEl.textContent = v.lastActionText || '';
    bannerEl.classList.remove('resolving-bito-banner', 'resolving-take-banner');
    if (v.pendingResolution === 'bito') {
      bannerEl.style.setProperty('--resolve-ms', `${v.resolutionDelayMs || 2400}ms`);
      // Restart CSS progress animation cleanly
      void bannerEl.offsetWidth;
      bannerEl.classList.add('resolving-bito-banner');
    } else if (v.pendingResolution === 'take') {
      bannerEl.style.setProperty('--resolve-ms', `${v.resolutionDelayMs || 1350}ms`);
      void bannerEl.offsetWidth;
      bannerEl.classList.add('resolving-take-banner');
    }

    // Opponents Arc (ordered clockwise starting after viewerSeatIdx)
    const meIdx = v.viewerSeatIdx >= 0 ? v.viewerSeatIdx : 0;
    const oppOrder = [];
    for (let step = 1; step < v.players.length; step++) {
      oppOrder.push(v.players[(meIdx + step) % v.players.length]);
    }

    document.getElementById('opponentsArc').innerHTML = oppOrder.map((p) => {
      const isAtk = v.status === 'playing' && p.seatIdx === v.attackerIdx;
      const isDef = v.status === 'playing' && p.seatIdx === v.defenderIdx;
      const partnerTag = v.teamMode && (p.team === v.players[meIdx].team) ? ' 🤝 Напарник' : '';
      let roleTxt = p.isOut ? '✅ Вышел' : `Карт: ${p.cardCount}`;
      if (isAtk) roleTxt = '⚔️ Атакует';
      else if (isDef) roleTxt = v.defenderTaking ? '✋ Берёт!' : '🛡 Отбивается';

      return `
        <div class="opp-seat ${isAtk ? 'is-attacker' : ''} ${isDef ? 'is-defender' : ''}">
          <div class="opp-mini-fan">
            <div class="mini-back">${p.cardCount}</div>
          </div>
          <div class="opp-meta">
            <span class="opp-name">${p.isBot ? '🤖 ' : ''}${escapeHtml(p.name)}${partnerTag}</span>
            <span class="opp-role">${roleTxt}</span>
          </div>
        </div>
      `;
    }).join('');

    // Selected card inspection for highlighting beatable pairs on table
    const myHand = getMyHand(v);
    const selCard = myHand.find((c) => c.id === app.selectedCardId) || null;
    const beatableSet = new Set(selCard ? getUndefendedIndicesForCard(v, selCard) : []);

    // Bout Pairs on Table
    const pairsGrid = document.getElementById('boutPairsGrid');
    pairsGrid.classList.toggle('pairs-resolving-bito', v.pendingResolution === 'bito');
    pairsGrid.classList.toggle('pairs-resolving-take', v.pendingResolution === 'take');
    pairsGrid.innerHTML = v.tablePairs.map((pair, idx) => `
      <div class="bout-pair ${beatableSet.has(idx) ? 'beatable-target' : ''} ${pair.defense ? 'is-defended' : ''}" data-pair-idx="${idx}">
        <div class="attack-card">${renderCardHtml(pair.attack, v.trumpSuit)}</div>
        ${pair.defense ? `<div class="defense-card">${renderCardHtml(pair.defense, v.trumpSuit)}</div>` : ''}
      </div>
    `).join('');

    pairsGrid.querySelectorAll('.bout-pair').forEach((pairEl) => {
      pairEl.addEventListener('click', () => {
        const idx = parseInt(pairEl.dataset.pairIdx, 10);
        if (selCard && beatableSet.has(idx)) {
          sendPlayerAction({ type: 'defend', cardId: selCard.id, pairIdx: idx });
        }
      });
    });

    // Local Player Status & Buttons
    const me = v.players[meIdx];
    document.getElementById('myNameLabel').textContent = me ? me.name : 'Зритель';
    const roleBadge = document.getElementById('myRoleBadge');
    roleBadge.className = 'role-badge';

    if (v.status !== 'playing') {
      roleBadge.textContent = 'Раунд завершён';
    } else if (v.pendingResolution === 'bito') {
      roleBadge.textContent = '✅ Все карты отбиты — Бито!';
    } else if (v.pendingResolution === 'take') {
      roleBadge.textContent = '📥 Забирает карты...';
    } else if (v.viewerSeatIdx === v.defenderIdx) {
      roleBadge.classList.add('role-defend');
      roleBadge.textContent = v.defenderTaking ? '✋ Вы берёте карты...' : '🛡 Вы отбиваетесь!';
    } else if (v.viewerSeatIdx === v.attackerIdx) {
      roleBadge.classList.add('role-attack');
      roleBadge.textContent = v.tablePairs.length === 0 ? '⚔️ Ваш заход!' : '⚔️ Можете подкинуть';
    } else if (v.teamMode && me && (me.team === v.players[v.defenderIdx].team)) {
      roleBadge.textContent = '🤝 Ваш напарник отбивается';
    } else {
      roleBadge.textContent = v.tablePairs.length > 0 ? '🃏 Можете подкинуть' : 'Ожидание захода';
    }

    // Buttons: Take, Bito/Pass, Transfer
    const canTake = v.status === 'playing' &&
      !v.pendingResolution &&
      v.viewerSeatIdx === v.defenderIdx &&
      !v.defenderTaking &&
      v.tablePairs.some((p) => !p.defense);

    const allDefended = v.tablePairs.length > 0 && v.tablePairs.every((p) => p.defense !== null);
    const isEligibleThrower = v.status === 'playing' &&
      !v.pendingResolution &&
      v.viewerSeatIdx >= 0 &&
      v.viewerSeatIdx !== v.defenderIdx &&
      (!v.teamMode || (v.viewerSeatIdx % 2) !== (v.defenderIdx % 2)) &&
      me && me.cardCount > 0;

    const alreadyPassed = (v.passedSeats || []).includes(v.viewerSeatIdx);
    const canBitoOrPass = isEligibleThrower &&
      v.tablePairs.length > 0 &&
      (v.defenderTaking || allDefended) &&
      !alreadyPassed;

    const canTransferSelected = selCard && canLocalCardTransfer(v, selCard);

    const takeBtn = document.getElementById('takeCardsBtn');
    const bitoBtn = document.getElementById('bitoPassBtn');
    const transferBtn = document.getElementById('transferModeBtn');

    takeBtn.classList.toggle('hidden', !canTake);
    bitoBtn.classList.toggle('hidden', !canBitoOrPass);
    bitoBtn.textContent = v.defenderTaking ? '👌 Пусть берёт (Пас)' : '✅ Бито!';
    transferBtn.classList.toggle('hidden', !canTransferSelected);

    // Local Player Hand Fan
    const handEl = document.getElementById('myHandContainer');
    handEl.innerHTML = myHand.map((card) => {
      const playable = canLocalAttackWith(v, card) ||
        getUndefendedIndicesForCard(v, card).length > 0 ||
        canLocalCardTransfer(v, card);
      const isSel = card.id === app.selectedCardId;
      return renderCardHtml(card, v.trumpSuit, `${playable ? 'playable' : ''} ${isSel ? 'selected-card' : ''}`);
    }).join('');

    handEl.querySelectorAll('.p-card').forEach((cardEl) => {
      cardEl.addEventListener('click', () => onHandCardClicked(cardEl.dataset.cardId));
    });
  }

  // ===================== SMART 1-CLICK CARD PLAY =====================
  function onHandCardClicked(cardId) {
    sfx.ensure();
    const v = app.view;
    if (!v || v.status !== 'playing') return;
    const myHand = getMyHand(v);
    const card = myHand.find((c) => c.id === cardId);
    if (!card) return;

    // 1. If attacking / throwing in -> play immediately in 1 click!
    if (canLocalAttackWith(v, card)) {
      app.selectedCardId = null;
      sendPlayerAction({ type: 'attack', cardId });
      return;
    }

    // 2. If defending:
    if (v.viewerSeatIdx === v.defenderIdx && !v.defenderTaking) {
      const targets = getUndefendedIndicesForCard(v, card);
      const canTrans = canLocalCardTransfer(v, card);

      // If card can ONLY transfer (cannot beat any card on table), 1-click transfers!
      if (canTrans && targets.length === 0) {
        app.selectedCardId = null;
        sendPlayerAction({ type: 'transfer', cardId });
        return;
      }

      // If card can BOTH beat and transfer, or can beat 2+ different attack cards:
      // first tap selects the card (showing "🔁 Перевести" button & glowing target pairs),
      // second tap on the same card beats the first valid attack card!
      if ((canTrans && targets.length > 0) || targets.length > 1) {
        if (app.selectedCardId === cardId) {
          app.selectedCardId = null;
          sendPlayerAction({ type: 'defend', cardId, pairIdx: targets[0] });
        } else {
          app.selectedCardId = cardId;
          renderView();
        }
        return;
      }

      // Unambiguous single attack card -> instant 1-tap defense!
      if (targets.length === 1) {
        app.selectedCardId = null;
        sendPlayerAction({ type: 'defend', cardId, pairIdx: targets[0] });
        return;
      }
    }

    showToast('Этой картой сейчас нельзя сходить');
  }

  function sendPlayerAction(action) {
    app.selectedCardId = null;

    if (app.mode === 'online') {
      net.send({
        type: 'durak_action',
        action: action.type,
        cardId: action.cardId || null,
        pairIdx: action.pairIdx !== undefined ? action.pairIdx : null
      });
      return;
    }

    // Offline mode
    let res = { ok: false };
    if (action.type === 'attack') res = offlineGame.playAttack(0, action.cardId);
    else if (action.type === 'defend') res = offlineGame.playDefense(0, action.cardId, action.pairIdx);
    else if (action.type === 'transfer') res = offlineGame.playTransfer(0, action.cardId);
    else if (action.type === 'take') res = offlineGame.declareTake(0);
    else if (action.type === 'pass') res = offlineGame.passOrBito(0);

    if (!res.ok) {
      if (res.error) showToast(res.error);
      return;
    }

    playSoundForType(action.type);
    syncOfflineViewAndScheduleBots();
  }

  function playSoundForType(t) {
    if (t === 'transfer') sfx.transfer();
    else if (t === 'take') sfx.take();
    else if (t === 'pass') sfx.bito();
    else sfx.snap();
  }

  document.getElementById('takeCardsBtn').addEventListener('click', () => sendPlayerAction({ type: 'take' }));
  document.getElementById('bitoPassBtn').addEventListener('click', () => sendPlayerAction({ type: 'pass' }));
  document.getElementById('transferModeBtn').addEventListener('click', () => {
    if (app.selectedCardId) {
      sendPlayerAction({ type: 'transfer', cardId: app.selectedCardId });
    }
  });

  // ===================== OFFLINE BOT & BITO SHOWCASE LOOP =====================
  function syncOfflineViewAndScheduleBots() {
    clearTimeout(app.botTimer);
    app.view = offlineGame.serializeForSeat(0);
    renderView();

    if (offlineGame.status === 'over') {
      sfx.finish();
      showDurakOverModal(app.view.winnerInfo);
      return;
    }

    // Hold beaten cards visibly on the table so the player can inspect how each card was beaten!
    if (offlineGame.pendingResolution) {
      const kind = offlineGame.pendingResolution;
      const waitMs = offlineGame.resolutionDelayMs || 2400;
      app.botTimer = setTimeout(() => {
        if (app.mode !== 'bot' || !offlineGame.pendingResolution) return;
        offlineGame.finalizeBoutResolution();
        if (kind === 'bito') sfx.bito();
        else sfx.take();
        syncOfflineViewAndScheduleBots();
      }, waitMs);
      return;
    }

    const nextBotMove = chooseBotAction(offlineGame);
    if (nextBotMove) {
      const delayMs = nextBotMove.type === 'pass' ? 1150 : 760;
      app.botTimer = setTimeout(() => {
        if (app.mode !== 'bot' || offlineGame.status !== 'playing' || offlineGame.pendingResolution) return;
        const act = chooseBotAction(offlineGame);
        if (!act) return;

        if (act.type === 'attack') offlineGame.playAttack(act.seatIdx, act.cardId);
        else if (act.type === 'defend') offlineGame.playDefense(act.seatIdx, act.cardId, act.pairIdx);
        else if (act.type === 'transfer') offlineGame.playTransfer(act.seatIdx, act.cardId);
        else if (act.type === 'take') offlineGame.declareTake(act.seatIdx);
        else if (act.type === 'pass') offlineGame.passOrBito(act.seatIdx);

        playSoundForType(act.type);
        syncOfflineViewAndScheduleBots();
      }, delayMs);
    }
  }

  function showDurakOverModal(info) {
    if (!info) return;
    document.getElementById('durakOverTitle').textContent = info.title || 'Раунд окончен!';
    document.getElementById('durakOverSubtitle').textContent = info.subtitle || '';
    document.getElementById('durakOverModal').classList.remove('hidden');
  }

  // ===================== MENU & SETTINGS WIRING =====================
  const menuModal = document.getElementById('durakMenuModal');
  const overModal = document.getElementById('durakOverModal');

  function bindChips(containerId, dataAttr, onPick) {
    const box = document.getElementById(containerId);
    box.querySelectorAll('.d-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        box.querySelectorAll('.d-chip').forEach((c) => c.classList.remove('active'));
        chip.classList.add('active');
        onPick(chip.dataset[dataAttr]);
      });
    });
  }

  function pushOnlineSettingsIfHost() {
    if (app.mode === 'online' && app.onlineRoom && app.onlineRoom.hostToken === net.token) {
      net.send({ type: 'update_settings', settings: app.settings });
    }
  }

  bindChips('variantChips', 'variant', (val) => {
    app.settings.variant = val;
    pushOnlineSettingsIfHost();
  });
  bindChips('deckSizeChips', 'deck', (val) => {
    app.settings.deckSize = parseInt(val, 10) || 36;
    pushOnlineSettingsIfHost();
  });
  bindChips('playerCountChips', 'pcount', (val) => {
    app.settings.playerCount = parseInt(val, 10) || 2;
    if (app.settings.playerCount !== 4) {
      app.settings.teamMode = false;
      document.querySelectorAll('#teamModeChips .d-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.team === 'false');
      });
    }
    pushOnlineSettingsIfHost();
  });
  bindChips('teamModeChips', 'team', (val) => {
    const wantTeam = val === 'true';
    if (wantTeam && app.settings.playerCount !== 4) {
      app.settings.playerCount = 4;
      document.querySelectorAll('#playerCountChips .d-chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.pcount === '4');
      });
    }
    app.settings.teamMode = wantTeam;
    pushOnlineSettingsIfHost();
  });

  function switchDurakModeTab(m) {
    app.mode = m;
    document.querySelectorAll('.d-tab').forEach((t) => t.classList.toggle('active', t.dataset.dMode === m));
    document.getElementById('durakBotPanel').classList.toggle('hidden', m !== 'bot');
    document.getElementById('durakOnlinePanel').classList.toggle('hidden', m !== 'online');
    if (m === 'online') fetchDurakPublicRooms();
  }

  document.querySelectorAll('.d-tab').forEach((t) => {
    t.addEventListener('click', () => switchDurakModeTab(t.dataset.dMode));
  });

  function startOfflineDurak() {
    if (app.onlineRoom) {
      net.send({ type: 'leave_room' });
      app.onlineRoom = null;
    }
    app.mode = 'bot';
    clearTimeout(app.botTimer);

    const myName = net.loadSavedName() || 'Вы';
    const seats = [{ name: myName, isBot: false }];
    for (let i = 1; i < app.settings.playerCount; i++) {
      seats.push({ name: DURAK_BOT_NAMES[(i - 1) % DURAK_BOT_NAMES.length], isBot: true });
    }

    offlineGame.configure(app.settings);
    offlineGame.startRound(seats);

    document.getElementById('durakRoomPill').classList.add('hidden');
    document.getElementById('durakChatToggleBtn').classList.add('hidden');
    document.getElementById('durakChatDrawer').classList.add('hidden');
    document.getElementById('closeDurakMenuBtn').classList.remove('hidden');
    menuModal.classList.add('hidden');
    overModal.classList.add('hidden');

    sfx.snap();
    syncOfflineViewAndScheduleBots();
  }

  document.getElementById('startBotDurakBtn').addEventListener('click', startOfflineDurak);
  document.getElementById('openDurakMenuBtn').addEventListener('click', () => menuModal.classList.remove('hidden'));
  document.getElementById('closeDurakMenuBtn').addEventListener('click', () => menuModal.classList.add('hidden'));
  document.getElementById('durakSoundBtn').addEventListener('click', (e) => {
    sfx.enabled = !sfx.enabled;
    e.currentTarget.textContent = sfx.enabled ? '🔊' : '🔇';
  });

  document.getElementById('durakRematchBtn').addEventListener('click', () => {
    overModal.classList.add('hidden');
    if (app.mode === 'online') {
      net.send({ type: 'start_match' });
    } else {
      startOfflineDurak();
    }
  });
  document.getElementById('durakBackSetupBtn').addEventListener('click', () => {
    overModal.classList.add('hidden');
    menuModal.classList.remove('hidden');
  });

  // ===================== ONLINE MULTIPLAYER WIRING =====================
  const nickInp = document.getElementById('durakNickInput');
  nickInp.value = net.loadSavedName() || '';
  nickInp.addEventListener('input', () => net.saveName(nickInp.value.trim().slice(0, 16)));

  async function fetchDurakPublicRooms() {
    const listEl = document.getElementById('durakPublicRoomsList');
    try {
      const res = await fetch(`${net.resolveHttpBaseUrl()}/api/rooms`, { cache: 'no-store' });
      const data = await res.json();
      const dRooms = (data.rooms || []).filter((r) => r.gameType === 'durak');
      if (!dRooms.length) {
        listEl.innerHTML = '<div class="d-empty">Открытых столов нет — нажмите «Создать стол» и позовите друзей!</div>';
        return;
      }
      listEl.innerHTML = dRooms.map((r) => `
        <div class="d-room-row">
          <span>🃏 <strong>${escapeHtml(r.hostName)}</strong> • ${escapeHtml(r.summary || 'Дурак')} (${r.players}/${r.maxPlayers})</span>
          <button type="button" class="d-chip active" data-join-durak="${escapeHtml(r.code)}">Войти</button>
        </div>
      `).join('');
      listEl.querySelectorAll('[data-join-durak]').forEach((btn) => {
        btn.addEventListener('click', () => joinDurakRoom(btn.dataset.joinDurak));
      });
    } catch (_) {
      listEl.innerHTML = '<div class="d-empty">Сервер недоступен — запустите node server.js</div>';
    }
  }

  document.getElementById('refreshDurakRoomsBtn').addEventListener('click', fetchDurakPublicRooms);

  function createDurakRoom() {
    const name = nickInp.value.trim() || net.loadSavedName() || 'Игрок';
    net.saveName(name);
    net.connect(() => {
      net.send({
        type: 'create_room',
        gameType: 'durak',
        token: net.token,
        name,
        isPublic: true,
        settings: app.settings
      });
    });
  }

  function joinDurakRoom(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) {
      showToast('Введите код комнаты');
      return;
    }
    const name = nickInp.value.trim() || net.loadSavedName() || 'Игрок';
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

  document.getElementById('createDurakRoomBtn').addEventListener('click', createDurakRoom);
  document.getElementById('joinDurakRoomBtn').addEventListener('click', () => {
    joinDurakRoom(document.getElementById('durakJoinCodeInput').value);
  });

  function copyDurakLink() {
    if (!app.onlineRoom) return;
    const url = net.buildInviteLink(app.onlineRoom.code, '/durak.html');
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(() => showToast('📋 Ссылка скопирована! Отправьте друзьям'));
    } else {
      prompt('Скопируйте ссылку для друзей:', url);
    }
  }

  document.getElementById('copyDurakInviteBtn').addEventListener('click', copyDurakLink);
  document.getElementById('durakHudCopyBtn').addEventListener('click', copyDurakLink);

  document.getElementById('addDurakBotSeatBtn').addEventListener('click', () => {
    net.send({ type: 'add_bot' });
  });

  document.getElementById('leaveDurakRoomBtn').addEventListener('click', () => {
    net.send({ type: 'leave_room' });
    app.onlineRoom = null;
    document.getElementById('durakOnlineEntry').classList.remove('hidden');
    document.getElementById('durakWaitingLobby').classList.add('hidden');
    fetchDurakPublicRooms();
  });

  document.getElementById('hostStartDurakBtn').addEventListener('click', () => {
    net.send({ type: 'start_match' });
  });

  // Chat UI
  const chatDrawer = document.getElementById('durakChatDrawer');
  document.getElementById('durakChatToggleBtn').addEventListener('click', () => {
    chatDrawer.classList.toggle('hidden');
  });
  document.getElementById('closeDurakChatBtn').addEventListener('click', () => {
    chatDrawer.classList.add('hidden');
  });
  document.getElementById('durakChatForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = document.getElementById('durakChatInput');
    const text = inp.value.trim();
    if (!text) return;
    net.send({ type: 'chat', text });
    inp.value = '';
  });
  document.querySelectorAll('[data-d-emoji]').forEach((b) => {
    b.addEventListener('click', () => net.send({ type: 'chat', text: b.dataset.dEmoji }));
  });

  function appendDurakChat(text, sender, isSys) {
    const log = document.getElementById('durakChatLog');
    const item = document.createElement('div');
    item.className = 'd-chat-item' + (isSys ? ' sys' : '');
    item.innerHTML = isSys ? escapeHtml(text) : `<strong>${escapeHtml(sender)}:</strong> ${escapeHtml(text)}`;
    log.appendChild(item);
    log.scrollTop = log.scrollHeight;
  }

  function renderOnlineDurakLobby(room) {
    app.onlineRoom = room;
    app.mode = 'online';
    clearTimeout(app.botTimer);

    document.getElementById('durakOnlineEntry').classList.add('hidden');
    document.getElementById('durakWaitingLobby').classList.remove('hidden');
    document.getElementById('durakLobbyCode').textContent = room.code;
    document.getElementById('durakHudCode').textContent = room.code;
    document.getElementById('durakRoomPill').classList.remove('hidden');
    document.getElementById('durakChatToggleBtn').classList.remove('hidden');

    const isHost = room.hostToken === net.token;
    document.getElementById('addDurakBotSeatBtn').classList.toggle('hidden', !isHost || room.seats.length >= 6);

    const seatsEl = document.getElementById('durakLobbySeats');
    seatsEl.innerHTML = room.seats.map((s, idx) => {
      const teamLbl = room.settings.teamMode && room.seats.length <= 4 ? ` (Ком. ${(idx % 2) + 1})` : '';
      const rmBtn = isHost && (s.isBot || s.token !== room.hostToken)
        ? `<button type="button" class="d-chip danger" data-kick-slot="${s.slotId}">✕</button>`
        : '';
      return `
        <div class="d-seat-box">
          <span>${s.isBot ? '🤖' : '🟢'} <strong>${escapeHtml(s.name)}</strong>${teamLbl}</span>
          ${rmBtn}
        </div>
      `;
    }).join('');

    seatsEl.querySelectorAll('[data-kick-slot]').forEach((b) => {
      b.addEventListener('click', () => net.send({ type: 'remove_slot', slotId: parseInt(b.dataset.kickSlot, 10) }));
    });

    const startBtn = document.getElementById('hostStartDurakBtn');
    startBtn.disabled = !isHost;
    startBtn.textContent = isHost
      ? `🃏 Раздать карты (${room.seats.length} игр.; пустые места заполнит ИИ)`
      : '⏳ Ожидание раздачи хостом...';
  }

  net.on('room_joined', (msg) => {
    if (msg.room && msg.room.gameType && msg.room.gameType !== 'durak') {
      window.location.href = `${msg.room.gameType === 'chess' ? 'chess.html' : 'billiards.html'}?room=${encodeURIComponent(msg.room.code)}`;
      return;
    }
    switchDurakModeTab('online');
    renderOnlineDurakLobby(msg.room);
    if (msg.game) {
      app.view = msg.game;
      document.getElementById('closeDurakMenuBtn').classList.remove('hidden');
      menuModal.classList.add('hidden');
      overModal.classList.add('hidden');
      renderView();
    }
  });

  net.on('room_state', (msg) => {
    renderOnlineDurakLobby(msg.room);
  });

  net.on('durak_started', (msg) => {
    renderOnlineDurakLobby(msg.room);
    app.view = msg.game;
    app.selectedCardId = null;
    document.getElementById('closeDurakMenuBtn').classList.remove('hidden');
    menuModal.classList.add('hidden');
    overModal.classList.add('hidden');
    sfx.snap();
    renderView();
  });

  net.on('durak_state', (msg) => {
    app.view = msg.game;
    sfx.snap();
    renderView();
    if (app.view.status === 'over') {
      sfx.finish();
      showDurakOverModal(app.view.winnerInfo);
    }
  });

  net.on('chat_msg', (msg) => {
    appendDurakChat(msg.text, msg.sender, msg.system);
  });

  net.on('error_msg', (msg) => {
    showToast(msg.message || 'Ошибка');
  });

  // Auto-join if URL has `?room=CODE`
  const params = new URLSearchParams(window.location.search);
  const autoRoom = params.get('room');
  if (autoRoom) {
    switchDurakModeTab('online');
    joinDurakRoom(autoRoom);
  }
})();
