(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.DurakEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SUITS = ['S', 'C', 'D', 'H'];
  const SUIT_SYMBOL = { S: '♠', C: '♣', D: '♦', H: '♥' };
  const SUIT_COLOR  = { S: 'black', C: 'black', D: 'red', H: 'red' };
  const SUIT_RUS    = { S: 'Пики', C: 'Трефы', D: 'Бубны', H: 'Черви' };

  const RANK_LABEL = {
    2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', 10: '10',
    11: 'В', 12: 'Д', 13: 'К', 14: 'Т'
  };

  const DURAK_BOT_NAMES = ['Борис-ИИ', 'Катя-ИИ', 'Максим-ИИ', 'Ольга-ИИ', 'Денис-ИИ'];

  function createDeck(deckSize = 36) {
    const minRank = deckSize === 52 ? 2 : 6;
    const deck = [];
    for (let s = 0; s < SUITS.length; s++) {
      const suit = SUITS[s];
      for (let r = minRank; r <= 14; r++) {
        deck.push({
          id: `${r}${suit}`,
          rank: r,
          suit
        });
      }
    }
    return deck;
  }

  function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    return copy;
  }

  function canCardBeat(attackCard, defenseCard, trumpSuit) {
    if (!attackCard || !defenseCard) return false;
    if (defenseCard.suit === attackCard.suit) {
      return defenseCard.rank > attackCard.rank;
    }
    if (defenseCard.suit === trumpSuit && attackCard.suit !== trumpSuit) {
      return true;
    }
    return false;
  }

  function cardPowerValue(card, trumpSuit) {
    return (card.suit === trumpSuit ? 100 : 0) + card.rank;
  }

  function sortHand(hand, trumpSuit) {
    const suitOrder = { S: 0, C: 1, D: 2, H: 3 };
    return hand.slice().sort((a, b) => {
      const aTr = a.suit === trumpSuit ? 1 : 0;
      const bTr = b.suit === trumpSuit ? 1 : 0;
      if (aTr !== bTr) return aTr - bTr;
      if (a.rank !== b.rank) return a.rank - b.rank;
      return suitOrder[a.suit] - suitOrder[b.suit];
    });
  }

  class DurakGame {
    constructor(options = {}) {
      this.configure(options);
    }

    configure(options = {}) {
      this.variant = options.variant === 'perevodnoy' ? 'perevodnoy' : 'podkidnoy';
      this.deckSize = options.deckSize === 52 ? 52 : 36;
      this.teamMode = !!options.teamMode; // 2x2 partners [0,2] vs [1,3]
      this.players = [];
      this.deck = [];
      this.discardCount = 0;
      this.trumpCard = null;
      this.trumpSuit = 'H';
      this.attackerIdx = 0;
      this.defenderIdx = 1;
      this.tablePairs = []; // [{ attack: Card, defense: Card | null }]
      this.defenderTaking = false;
      this.firstDiscardDone = false;
      this.passedSeats = new Set();
      this.pendingResolution = null; // null | 'bito' | 'take'
      this.resolutionDelayMs = 0;
      this.outOrder = [];
      this.status = 'waiting'; // 'waiting' | 'playing' | 'over'
      this.winnerInfo = null;
      this.lastActionText = '';
    }

    startRound(seatConfigs) {
      // seatConfigs: [{ name, isBot, token, team }]
      const count = Math.max(2, Math.min(6, seatConfigs.length));
      if (count !== 4) {
        this.teamMode = false;
      }

      let rawDeck = shuffleArray(createDeck(this.deckSize));
      this.players = seatConfigs.slice(0, count).map((cfg, idx) => ({
        seatIdx: idx,
        name: cfg.name || `Игрок ${idx + 1}`,
        isBot: !!cfg.isBot,
        token: cfg.token || null,
        connected: cfg.connected !== false,
        team: this.teamMode ? (idx % 2) : idx,
        hand: [],
        isOut: false
      }));

      // Deal 6 cards to each player
      for (let round = 0; round < 6; round++) {
        for (let p = 0; p < count; p++) {
          if (rawDeck.length > 0) {
            this.players[p].hand.push(rawDeck.pop());
          }
        }
      }

      // Reveal trump card (bottom of deck, or last dealt card if 6 players x 36 cards)
      if (rawDeck.length > 0) {
        // Put trump card at index 0 of rawDeck so rawDeck.pop() draws it very last!
        this.trumpCard = rawDeck[0];
      } else {
        const lastHand = this.players[count - 1].hand;
        this.trumpCard = lastHand[lastHand.length - 1];
      }
      this.trumpSuit = this.trumpCard.suit;
      this.deck = rawDeck;

      this.players.forEach((p) => {
        p.hand = sortHand(p.hand, this.trumpSuit);
      });

      this.discardCount = 0;
      this.tablePairs = [];
      this.defenderTaking = false;
      this.firstDiscardDone = false;
      this.passedSeats = new Set();
      this.pendingResolution = null;
      this.resolutionDelayMs = 0;
      this.outOrder = [];
      this.status = 'playing';
      this.winnerInfo = null;

      // Determine lowest trump holder for first turn
      let bestSeat = 0;
      let lowestTrump = 99;
      for (let p = 0; p < count; p++) {
        for (let c = 0; c < this.players[p].hand.length; c++) {
          const card = this.players[p].hand[c];
          if (card.suit === this.trumpSuit && card.rank < lowestTrump) {
            lowestTrump = card.rank;
            bestSeat = p;
          }
        }
      }

      this.attackerIdx = bestSeat;
      this.defenderIdx = this.findNextDefender(this.attackerIdx);
      this.lastActionText = lowestTrump < 99
        ? `Младший козырь (${RANK_LABEL[lowestTrump]}${SUIT_SYMBOL[this.trumpSuit]}) у ${this.players[bestSeat].name} — ваш первый ход!`
        : `Первым ходит ${this.players[bestSeat].name}!`;
    }

    isSeatActiveWithCards(seatIdx) {
      const p = this.players[seatIdx];
      return !!(p && p.hand.length > 0);
    }

    findNextActiveSeat(fromIdx) {
      const n = this.players.length;
      for (let step = 1; step <= n; step++) {
        const idx = (fromIdx + step) % n;
        if (this.players[idx].hand.length > 0) return idx;
      }
      return fromIdx;
    }

    findNextDefender(attackerSeat) {
      const n = this.players.length;
      for (let step = 1; step < n; step++) {
        const idx = (attackerSeat + step) % n;
        if (this.players[idx].hand.length === 0) continue;
        if (this.teamMode && (idx % 2) === (attackerSeat % 2)) continue;
        return idx;
      }
      return this.findNextActiveSeat(attackerSeat);
    }

    getMaxBoutCap() {
      return this.firstDiscardDone ? 6 : 5;
    }

    getUndefendedCount() {
      let c = 0;
      for (let i = 0; i < this.tablePairs.length; i++) {
        if (!this.tablePairs[i].defense) c++;
      }
      return c;
    }

    areAllPairsDefended() {
      return this.tablePairs.length > 0 && this.getUndefendedCount() === 0;
    }

    getTableRanksSet() {
      const ranks = new Set();
      for (let i = 0; i < this.tablePairs.length; i++) {
        ranks.add(this.tablePairs[i].attack.rank);
        if (this.tablePairs[i].defense) ranks.add(this.tablePairs[i].defense.rank);
      }
      return ranks;
    }

    canAddMoreAttacks() {
      if (this.tablePairs.length >= this.getMaxBoutCap()) return false;
      const def = this.players[this.defenderIdx];
      if (!def) return false;
      return this.getUndefendedCount() < def.hand.length;
    }

    isSeatEligibleThrower(seatIdx) {
      if (this.status !== 'playing' || this.pendingResolution) return false;
      if (seatIdx === this.defenderIdx) return false;
      const p = this.players[seatIdx];
      if (!p || p.hand.length === 0) return false;
      if (this.teamMode && (seatIdx % 2) === (this.defenderIdx % 2)) return false;
      if (this.tablePairs.length === 0) return seatIdx === this.attackerIdx;
      return true;
    }

    canSeatPlayAttackCard(seatIdx, cardId) {
      if (!this.isSeatEligibleThrower(seatIdx)) return false;
      if (!this.canAddMoreAttacks()) return false;
      const p = this.players[seatIdx];
      const card = p.hand.find((c) => c.id === cardId);
      if (!card) return false;
      if (this.tablePairs.length === 0) {
        return seatIdx === this.attackerIdx;
      }
      const ranks = this.getTableRanksSet();
      return ranks.has(card.rank);
    }

    seatHasAnyThrowIn(seatIdx) {
      if (!this.isSeatEligibleThrower(seatIdx) || !this.canAddMoreAttacks()) return false;
      if (this.tablePairs.length === 0) return seatIdx === this.attackerIdx;
      const ranks = this.getTableRanksSet();
      return this.players[seatIdx].hand.some((c) => ranks.has(c.rank));
    }

    canDefenderTransferWith(cardId) {
      if (this.status !== 'playing' || this.pendingResolution) return false;
      if (this.variant !== 'perevodnoy') return false;
      if (this.defenderTaking) return false;
      if (this.tablePairs.length === 0 || this.tablePairs.length >= this.getMaxBoutCap()) return false;
      // Transfer is only legal BEFORE defending any card on the table
      if (this.tablePairs.some((pair) => pair.defense !== null)) return false;

      const def = this.players[this.defenderIdx];
      const card = def.hand.find((c) => c.id === cardId);
      if (!card) return false;
      if (card.rank !== this.tablePairs[0].attack.rank) return false;

      const nextDefIdx = this.findNextDefender(this.defenderIdx);
      if (nextDefIdx === this.defenderIdx) return false;
      const nextDef = this.players[nextDefIdx];
      return nextDef.hand.length >= this.tablePairs.length + 1;
    }

    // ===================== ACTIONS =====================
    playAttack(seatIdx, cardId) {
      if (!this.canSeatPlayAttackCard(seatIdx, cardId)) {
        return { ok: false, error: 'Этой картой сейчас нельзя ходить/подкидывать' };
      }

      const p = this.players[seatIdx];
      const idx = p.hand.findIndex((c) => c.id === cardId);
      const [card] = p.hand.splice(idx, 1);

      this.tablePairs.push({ attack: card, defense: null });
      this.passedSeats.clear();

      this.lastActionText = this.tablePairs.length === 1
        ? `${p.name} заходит с ${RANK_LABEL[card.rank]}${SUIT_SYMBOL[card.suit]}`
        : `${p.name} подкидывает ${RANK_LABEL[card.rank]}${SUIT_SYMBOL[card.suit]}`;

      this.checkImmediateVictoryOrAutoEnd();
      return { ok: true };
    }

    playDefense(seatIdx, cardId, pairIdx) {
      if (this.status !== 'playing' || this.pendingResolution || seatIdx !== this.defenderIdx || this.defenderTaking) {
        return { ok: false, error: 'Сейчас не ваша защита' };
      }
      const def = this.players[seatIdx];
      const cardIdx = def.hand.findIndex((c) => c.id === cardId);
      if (cardIdx === -1) return { ok: false, error: 'Карта не найдена' };
      const card = def.hand[cardIdx];

      // Auto-select pairIdx if omitted and unambiguous
      let targetIdx = typeof pairIdx === 'number' ? pairIdx : -1;
      if (targetIdx < 0 || targetIdx >= this.tablePairs.length || this.tablePairs[targetIdx].defense) {
        const candidates = [];
        for (let i = 0; i < this.tablePairs.length; i++) {
          if (!this.tablePairs[i].defense && canCardBeat(this.tablePairs[i].attack, card, this.trumpSuit)) {
            candidates.push(i);
          }
        }
        if (candidates.length === 0) {
          return { ok: false, error: 'Эта карта не бьёт атаку на столе' };
        }
        targetIdx = candidates[0];
      } else if (!canCardBeat(this.tablePairs[targetIdx].attack, card, this.trumpSuit)) {
        return { ok: false, error: 'Эта карта младше или не той масти' };
      }

      def.hand.splice(cardIdx, 1);
      this.tablePairs[targetIdx].defense = card;
      this.passedSeats.clear();

      const atk = this.tablePairs[targetIdx].attack;
      this.lastActionText = `${def.name} бьёт ${RANK_LABEL[atk.rank]}${SUIT_SYMBOL[atk.suit]} → ${RANK_LABEL[card.rank]}${SUIT_SYMBOL[card.suit]}`;

      this.checkImmediateVictoryOrAutoEnd('defense');
      return { ok: true };
    }

    playTransfer(seatIdx, cardId) {
      if (seatIdx !== this.defenderIdx || !this.canDefenderTransferWith(cardId)) {
        return { ok: false, error: 'Перевод невозможен' };
      }
      const def = this.players[seatIdx];
      const idx = def.hand.findIndex((c) => c.id === cardId);
      const [card] = def.hand.splice(idx, 1);

      const nextDefIdx = this.findNextDefender(this.defenderIdx);
      this.tablePairs.push({ attack: card, defense: null });
      this.attackerIdx = seatIdx;
      this.defenderIdx = nextDefIdx;
      this.passedSeats.clear();

      this.lastActionText = `🔁 ${def.name} перевёл (${RANK_LABEL[card.rank]}${SUIT_SYMBOL[card.suit]}) на ${this.players[nextDefIdx].name}!`;
      this.checkImmediateVictoryOrAutoEnd();
      return { ok: true };
    }

    declareTake(seatIdx) {
      if (this.status !== 'playing' || this.pendingResolution || seatIdx !== this.defenderIdx) {
        return { ok: false, error: 'Только отбивающийся может взять карты' };
      }
      if (this.tablePairs.length === 0 || this.areAllPairsDefended() || this.defenderTaking) {
        return { ok: false, error: 'Сейчас нельзя объявить «Беру»' };
      }
      this.defenderTaking = true;
      this.passedSeats.clear();
      this.lastActionText = `✋ ${this.players[seatIdx].name} берёт карты! Можно подкинуть вдогонку или нажать «Пас»`;

      this.checkIfBoutReadyToResolve('take');
      return { ok: true };
    }

    passOrBito(seatIdx) {
      if (this.status !== 'playing' || this.pendingResolution || this.tablePairs.length === 0) {
        return { ok: false, error: 'Стол пуст' };
      }
      if (!this.isSeatEligibleThrower(seatIdx)) {
        return { ok: false, error: 'Вы сейчас не подкидываете' };
      }
      if (!this.defenderTaking && !this.areAllPairsDefended()) {
        return { ok: false, error: 'Подождите, пока игрок отобьётся или возьмёт' };
      }

      this.passedSeats.add(seatIdx);
      this.lastActionText = this.defenderTaking
        ? `${this.players[seatIdx].name}: Пусть берёт`
        : `${this.players[seatIdx].name}: Бито`;

      this.checkIfBoutReadyToResolve('pass');
      return { ok: true };
    }

    checkImmediateVictoryOrAutoEnd(triggerSource = 'attack') {
      if (this.status !== 'playing' || this.pendingResolution) return;

      // Mark anyone who emptied hand when deck is empty
      if (this.deck.length === 0) {
        this.players.forEach((p) => {
          if (p.hand.length === 0 && !p.isOut) {
            p.isOut = true;
            this.outOrder.push(p.seatIdx);
          }
        });
      }

      // If defender ran out of cards after beating everything: enter Bito viewing showcase so everyone sees the defense!
      const def = this.players[this.defenderIdx];
      if (def.hand.length === 0 && this.areAllPairsDefended() && !this.defenderTaking) {
        this.beginBoutResolution('bito', 2600);
        return;
      }

      this.checkIfBoutReadyToResolve(triggerSource);
    }

    checkIfBoutReadyToResolve(triggerSource = 'pass') {
      if (this.status !== 'playing' || this.pendingResolution || this.tablePairs.length === 0) return;
      if (!this.defenderTaking && !this.areAllPairsDefended()) return;

      // Check if ANY eligible attacker who hasn't passed still holds a valid throw-in card
      for (let s = 0; s < this.players.length; s++) {
        if (!this.isSeatEligibleThrower(s)) continue;
        if (this.passedSeats.has(s)) continue;
        if (this.seatHasAnyThrowIn(s)) {
          return; // Still waiting for seat `s` to throw in or press Bito/Pass!
        }
      }

      // Enter comfortable visual showcase before clearing the table!
      if (this.defenderTaking) {
        this.beginBoutResolution('take', 1350);
      } else {
        // Give 2.6s when Bito happens automatically right as defender plays a card, or 1.8s after manual/bot Bito
        const pauseMs = triggerSource === 'defense' ? 2600 : 1800;
        this.beginBoutResolution('bito', pauseMs);
      }
    }

    beginBoutResolution(kind, delayMs) {
      if (this.pendingResolution) return;
      this.pendingResolution = kind; // 'bito' | 'take'
      this.resolutionDelayMs = delayMs;
      const def = this.players[this.defenderIdx];

      if (kind === 'bito') {
        const pairsSummary = this.tablePairs
          .map((pr) => `${RANK_LABEL[pr.attack.rank]}${SUIT_SYMBOL[pr.attack.suit]} ← ${RANK_LABEL[pr.defense.rank]}${SUIT_SYMBOL[pr.defense.suit]}`)
          .join('  •  ');
        this.lastActionText = `✅ ${def.name} отбился (${pairsSummary}) — уходит в Бито...`;
      } else {
        this.lastActionText = `📥 ${def.name} забирает карты со стола...`;
      }
    }

    finalizeBoutResolution() {
      if (!this.pendingResolution) return;
      this.pendingResolution = null;
      this.resolutionDelayMs = 0;
      this.resolveBout();
    }

    resolveBout() {
      const wasTaking = this.defenderTaking;
      const oldAttacker = this.attackerIdx;
      const oldDefender = this.defenderIdx;

      if (wasTaking) {
        const def = this.players[oldDefender];
        this.tablePairs.forEach((pair) => {
          def.hand.push(pair.attack);
          if (pair.defense) def.hand.push(pair.defense);
        });
        def.isOut = false;
      } else {
        this.tablePairs.forEach((pair) => {
          this.discardCount += pair.defense ? 2 : 1;
        });
        this.firstDiscardDone = true;
      }

      this.tablePairs = [];
      this.defenderTaking = false;
      this.passedSeats.clear();

      // Refill hands up to 6: main attacker first, clockwise others, defender LAST!
      const drawOrder = [];
      const n = this.players.length;
      for (let step = 0; step < n; step++) {
        const idx = (oldAttacker + step) % n;
        if (idx !== oldDefender) drawOrder.push(idx);
      }
      drawOrder.push(oldDefender);

      for (let i = 0; i < drawOrder.length; i++) {
        const p = this.players[drawOrder[i]];
        while (p.hand.length < 6 && this.deck.length > 0) {
          p.hand.push(this.deck.pop());
        }
        p.hand = sortHand(p.hand, this.trumpSuit);
        p.isOut = this.deck.length === 0 && p.hand.length === 0;
        if (p.isOut && !this.outOrder.includes(p.seatIdx)) {
          this.outOrder.push(p.seatIdx);
        }
      }

      // Check Game Over conditions!
      if (this.evaluateGameOver()) {
        return;
      }

      // Advance turn
      if (wasTaking) {
        this.attackerIdx = this.findNextActiveSeat(oldDefender);
      } else {
        this.attackerIdx = this.players[oldDefender].hand.length > 0
          ? oldDefender
          : this.findNextActiveSeat(oldDefender);
      }
      this.defenderIdx = this.findNextDefender(this.attackerIdx);

      this.lastActionText = wasTaking
        ? `📥 ${this.players[oldDefender].name} забрал карты. Ходит ${this.players[this.attackerIdx].name}!`
        : `✅ Бито! Следующий ход: ${this.players[this.attackerIdx].name} → под ${this.players[this.defenderIdx].name}`;
    }

    evaluateGameOver() {
      if (this.deck.length > 0) return false;

      const withCards = this.players.filter((p) => p.hand.length > 0);

      if (this.teamMode && this.players.length === 4) {
        const team0Cards = this.players[0].hand.length + this.players[2].hand.length;
        const team1Cards = this.players[1].hand.length + this.players[3].hand.length;

        if (team0Cards === 0 && team1Cards === 0) {
          this.status = 'over';
          this.winnerInfo = {
            draw: true,
            title: 'Боевая ничья (Розыгрыш)!',
            subtitle: 'Обе команды вышли из игры одновременно!'
          };
          this.lastActionText = this.winnerInfo.title;
          return true;
        }
        if (team0Cards === 0 || team1Cards === 0) {
          const winTeam = team0Cards === 0 ? 0 : 1;
          const winners = this.players.filter((p) => p.team === winTeam).map((p) => p.name).join(' и ');
          const losers = this.players.filter((p) => p.team !== winTeam).map((p) => p.name).join(' и ');
          this.status = 'over';
          this.winnerInfo = {
            draw: false,
            winningTeam: winTeam,
            title: `🏆 Команда «${winners}» победила!`,
            subtitle: `В дураках остались: ${losers}`
          };
          this.lastActionText = this.winnerInfo.title;
          return true;
        }
        return false;
      }

      if (withCards.length === 0) {
        this.status = 'over';
        this.winnerInfo = {
          draw: true,
          title: 'Ничья (Розыгрыш)!',
          subtitle: 'Все игроки скинули последние карты одновременно!'
        };
        this.lastActionText = this.winnerInfo.title;
        return true;
      }

      if (withCards.length === 1) {
        const loser = withCards[0];
        const firstWinner = this.players[this.outOrder[0]] || this.players.find((p) => p.seatIdx !== loser.seatIdx);
        this.status = 'over';
        this.winnerInfo = {
          draw: false,
          loserSeat: loser.seatIdx,
          loserName: loser.name,
          firstWinnerName: firstWinner ? firstWinner.name : '',
          title: `🃏 ${loser.name} остался в дураках!`,
          subtitle: firstWinner ? `Первым вышел из игры: ${firstWinner.name}` : 'Раунд завершён'
        };
        this.lastActionText = this.winnerInfo.title;
        return true;
      }

      return false;
    }

    // ===================== ANTI-CHEAT SERIALIZATION PER SEAT =====================
    serializeForSeat(viewerSeatIdx) {
      return {
        variant: this.variant,
        deckSize: this.deckSize,
        teamMode: this.teamMode,
        status: this.status,
        deckCount: this.deck.length,
        discardCount: this.discardCount,
        trumpCard: this.trumpCard, // visible face-up under deck (until drawn)
        trumpSuit: this.trumpSuit,
        attackerIdx: this.attackerIdx,
        defenderIdx: this.defenderIdx,
        defenderTaking: this.defenderTaking,
        firstDiscardDone: this.firstDiscardDone,
        pendingResolution: this.pendingResolution,
        resolutionDelayMs: this.resolutionDelayMs,
        tablePairs: this.tablePairs,
        passedSeats: Array.from(this.passedSeats),
        lastActionText: this.lastActionText,
        winnerInfo: this.winnerInfo,
        viewerSeatIdx,
        players: this.players.map((p) => ({
          seatIdx: p.seatIdx,
          name: p.name,
          isBot: p.isBot,
          team: p.team,
          connected: p.connected,
          isOut: p.isOut,
          cardCount: p.hand.length,
          // Anti-cheat: ONLY send actual card faces to the seat owner (or when game is over)!
          hand: (p.seatIdx === viewerSeatIdx || this.status === 'over') ? p.hand : null
        }))
      };
    }
  }

  // ===================== SMART DURAK AI BOT =====================
  function chooseBotAction(game) {
    if (game.status !== 'playing' || game.pendingResolution) return null;

    // 1. Check if defender is a Bot and needs to defend / transfer / take
    const def = game.players[game.defenderIdx];
    if (def && def.isBot && !game.defenderTaking && game.getUndefendedCount() > 0) {
      // Check Perevodnoy transfer first!
      if (game.variant === 'perevodnoy' && game.tablePairs.every((pr) => !pr.defense)) {
        const transferCandidates = def.hand
          .filter((c) => game.canDefenderTransferWith(c.id))
          .sort((a, b) => cardPowerValue(a, game.trumpSuit) - cardPowerValue(b, game.trumpSuit));

        if (transferCandidates.length > 0) {
          const bestTr = transferCandidates[0];
          // Always transfer with non-trump, or with low/mid trump if multiple attacks incoming
          if (bestTr.suit !== game.trumpSuit || bestTr.rank <= 11 || game.deck.length === 0) {
            return { type: 'transfer', seatIdx: def.seatIdx, cardId: bestTr.id };
          }
        }
      }

      // Find first undefended pair and beat it with lowest-cost card
      const pairIdx = game.tablePairs.findIndex((pr) => !pr.defense);
      if (pairIdx !== -1) {
        const atk = game.tablePairs[pairIdx].attack;
        const beating = def.hand
          .filter((c) => canCardBeat(atk, c, game.trumpSuit))
          .sort((a, b) => cardPowerValue(a, game.trumpSuit) - cardPowerValue(b, game.trumpSuit));

        if (beating.length === 0) {
          return { type: 'take', seatIdx: def.seatIdx };
        }

        const chosen = beating[0];
        // Tactical hold: don't burn Ace/King trump early in a big deck just to beat a single low non-trump
        if (
          game.deck.length > 12 &&
          chosen.suit === game.trumpSuit &&
          atk.suit !== game.trumpSuit &&
          chosen.rank >= 13 &&
          def.hand.length <= 5 &&
          game.tablePairs.length === 1
        ) {
          return { type: 'take', seatIdx: def.seatIdx };
        }

        return { type: 'defend', seatIdx: def.seatIdx, cardId: chosen.id, pairIdx };
      }
    }

    // 2. Empty table: Main Attacker Bot starts the bout
    const mainAtk = game.players[game.attackerIdx];
    if (game.tablePairs.length === 0 && mainAtk && mainAtk.isBot) {
      const sorted = mainAtk.hand.slice().sort((a, b) => {
        // Prefer ranks where bot has duplicates (pairs) among non-trumps
        const aDup = mainAtk.hand.filter((x) => x.rank === a.rank).length > 1 && a.suit !== game.trumpSuit ? -4 : 0;
        const bDup = mainAtk.hand.filter((x) => x.rank === b.rank).length > 1 && b.suit !== game.trumpSuit ? -4 : 0;
        return (cardPowerValue(a, game.trumpSuit) + aDup) - (cardPowerValue(b, game.trumpSuit) + bDup);
      });
      if (sorted.length > 0) {
        return { type: 'attack', seatIdx: mainAtk.seatIdx, cardId: sorted[0].id };
      }
    }

    // 3. Throw-ins or Bito/Pass by eligible Bot attackers
    if (game.tablePairs.length > 0) {
      // Order so main attacker considers throwing in first, then neighbors
      const order = [];
      for (let i = 0; i < game.players.length; i++) {
        order.push((game.attackerIdx + i) % game.players.length);
      }

      for (let idx = 0; idx < order.length; idx++) {
        const s = order[idx];
        const p = game.players[s];
        if (!p || !p.isBot || !game.isSeatEligibleThrower(s)) continue;
        if (!game.seatHasAnyThrowIn(s)) continue;

        const ranks = game.getTableRanksSet();
        const throwables = p.hand
          .filter((c) => ranks.has(c.rank))
          .sort((a, b) => cardPowerValue(a, game.trumpSuit) - cardPowerValue(b, game.trumpSuit));

        if (throwables.length > 0) {
          const cand = throwables[0];
          const isTrump = cand.suit === game.trumpSuit;
          const allowTrumpThrow = game.deck.length === 0 && (p.hand.length <= 2 || game.players[game.defenderIdx].hand.length <= 2);

          if (!isTrump || allowTrumpThrow) {
            // If defender is taking, don't throw high non-trumps > Queen while deck still has cards
            if (!game.defenderTaking || game.deck.length === 0 || cand.rank <= 11) {
              return { type: 'attack', seatIdx: s, cardId: cand.id };
            }
          }
        }

        // If bot decided not to throw its trump/high card AND all pairs are defended (or defender is taking), pass!
        if ((game.defenderTaking || game.areAllPairsDefended()) && !game.passedSeats.has(s)) {
          return { type: 'pass', seatIdx: s };
        }
      }
    }

    return null;
  }

  return {
    SUITS,
    SUIT_SYMBOL,
    SUIT_COLOR,
    SUIT_RUS,
    RANK_LABEL,
    DURAK_BOT_NAMES,
    DurakGame,
    canCardBeat,
    sortHand,
    chooseBotAction
  };
});
