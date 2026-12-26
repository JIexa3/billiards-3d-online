(function () {
  'use strict';
  window.Pool3D = window.Pool3D || {};

  const FIXED_DT = 1 / 60;

  const TEAM_PALETTE = [
    { id: 0, name: 'Команда «Синие»',   shortName: 'Синие',   color: '#38bdf8', rgba: [0.22, 0.74, 0.97, 1] },
    { id: 1, name: 'Команда «Золотые»', shortName: 'Золотые', color: '#f59e0b', rgba: [0.96, 0.62, 0.04, 1] },
    { id: 2, name: 'Команда «Изумруд»', shortName: 'Изумруд', color: '#10b981', rgba: [0.06, 0.73, 0.51, 1] },
    { id: 3, name: 'Команда «Рубин»',   shortName: 'Рубин',   color: '#f43f5e', rgba: [0.96, 0.25, 0.37, 1] }
  ];

  const SLOT_TYPES = [
    { key: 'human', label: '🧑 Человек', isBot: false, botIndex: 0 },
    { key: 'bot0',  label: '🤖 Бот ★1',  isBot: true,  botIndex: 0 },
    { key: 'bot1',  label: '🤖 Бот ★2',  isBot: true,  botIndex: 1 },
    { key: 'bot2',  label: '🤖 Бот ★3',  isBot: true,  botIndex: 2 },
    { key: 'bot3',  label: '🤖 Бот ★4',  isBot: true,  botIndex: 3 }
  ];

  class BilliardsGame {
    constructor() {
      this.glCanvas = document.getElementById('glCanvas');
      this.hudCanvas = document.getElementById('hudCanvas');

      this.physics = new window.Pool3D.BilliardPhysics('american');
      this.renderer = new window.Pool3D.BilliardRenderer3D(this.glCanvas, this.hudCanvas, this.physics);
      this.botAI = new window.Pool3D.PoolBotAI(window.Pool3D.AI_BOTS[1]);
      this.net = new window.Pool3D.OnlineNetworkClient();

      // Detect coarse touch screen (smartphones / tablets)
      this.isTouchDevice = !!(
        ('ontouchstart' in window) &&
        window.matchMedia &&
        window.matchMedia('(pointer: coarse)').matches
      );

      this.settings = {
        mode: '8ball',            // '8ball' | '9ball' | 'free' | 'pyramid'
        pocketSize: 'american',   // 'american' | 'tournament' | 'russian'
        opponent: 'online',       // 'online' | 'teams' | 'bot' | 'solo'
        teamRotation: 'scotch',
        botIndex: 1,
        aimGuide: 'standard',
        feltTheme: 'green',
        lockCursor: !this.isTouchDevice
      };

      // Multi-monitor Pointer Lock state
      this.isPointerLocked = false;
      this.pointerLockWarmup = 0;

      // Mobile touch & drawer UI state
      this.fineAimActive = false;
      this.mobileSpinOpen = false;
      this.mobileChatOpen = false;
      this.unreadChatCount = 0;
      this.activeTouches = new Map(); // pointerId -> { x, y }
      this.lastPinchDist = 0;

      // Online match state
      this.isOnlineMatch = false;
      this.onlineRoom = null;
      this.remoteAimTarget = null;
      this.onlinePhysAccum = 0;
      this.turnTimeLeft = 0;

      // Offline Lobby Team Roster Configuration (up to 8 players)
      this.lobbyTeamCount = 2;
      this.lobbyTeams = [];
      this.applyTeamPreset('4v4');

      this.state = 'menu';        // 'menu' | 'playing' | 'paused' | 'over'
      this.phase = 'aiming';      // 'ball_in_hand' | 'aiming' | 'rolling' | 'bot_turn'

      this.balls = this.physics.createRack('8ball');
      this.teams = [];
      this.currentTeamIdx = 0;
      this.groupsAssigned = false;
      this.shotsTaken = 0;
      this.tieBreakActive = false;

      this.isBreakShot = true;
      this.kitchenOnlyPlacement = false;
      this.ballInHand = false;
      this.cuePlacementValid = true;

      this.aimYaw = 0;
      this.pullPower = 0;
      this.cueStrikeAnim = 0;
      this.spin = { x: 0, y: 0 };

      this.mouse = {
        x: window.innerWidth * 0.5,
        y: window.innerHeight * 0.5,
        vx: window.innerWidth * 0.5,
        vy: window.innerHeight * 0.5,
        pullingCue: false,
        pullAccumX: 0,
        pullAccumY: 0,
        rightDragging: false,
        middleSpinDragging: false,
        spaceSpinHeld: false,
        orbitDragging: false,
        lastX: window.innerWidth * 0.5,
        lastY: window.innerHeight * 0.5,
        shiftFine: false
      };

      this.shotLog = {
        firstHitBallId: null,
        pocketedIds: [],
        railHits: 0,
        legalTargetsBefore: [],
        wasBreakShot: false
      };

      this.buildMatchTeamsFromSettings();

      this.lastTime = performance.now();
      this.bindInput();
      this.bindUI();
      this.bindNetworkEvents();
      this.renderBotCards();
      this.renderTeamLobbyUI();
      this.checkInviteUrlParam();
      this.syncMobileBodyClass();
      this.updateHUD();

      requestAnimationFrame((t) => this.loop(t));
    }

    syncMobileBodyClass() {
      document.body.classList.toggle('is-touch-device', this.isTouchDevice);
    }

    // ===================== MULTI-MONITOR BULLETPROOF POINTER LOCK =====================
    // Uses Win32/OS hardware cursor confinement (`requestPointerLock`) synchronously inside user gestures
    // so the cursor NEVER crosses onto a 2nd or 3rd monitor in either windowed or fullscreen mode!
    tryEngagePointerLock(forceEvenBeforePlaying = false) {
      if (this.isTouchDevice || !this.settings.lockCursor) return;
      if (!forceEvenBeforePlaying && this.state !== 'playing') return;
      if (document.pointerLockElement === this.hudCanvas) return;
      if (!this.hudCanvas.requestPointerLock) return;

      try {
        if (this.hudCanvas.focus) this.hudCanvas.focus({ preventScroll: true });
        // Try raw unadjusted mouse movement first, falling back automatically to standard Pointer Lock
        const req = this.hudCanvas.requestPointerLock({ unadjustedMovement: true });
        if (req && typeof req.catch === 'function') {
          req.catch(() => {
            try {
              const fb = this.hudCanvas.requestPointerLock();
              if (fb && typeof fb.catch === 'function') fb.catch(() => {});
            } catch (_) {}
          });
        }
      } catch (_) {
        try {
          const fb = this.hudCanvas.requestPointerLock();
          if (fb && typeof fb.catch === 'function') fb.catch(() => {});
        } catch (__) {}
      }
    }

    releasePointerLock() {
      if (document.pointerLockElement && document.exitPointerLock) {
        try { document.exitPointerLock(); } catch (_) {}
      }
    }

    syncPointerLockUI() {
      const nowLocked = document.pointerLockElement === this.hudCanvas;
      if (nowLocked && !this.isPointerLocked) {
        // Ignore Chromium's initial 2 center-warp frames so aim never jumps when locking!
        this.pointerLockWarmup = 2;
      }
      this.isPointerLocked = nowLocked;

      const hudLockBtn = document.getElementById('cursorLockHudBtn');
      if (hudLockBtn) {
        hudLockBtn.classList.toggle('active-cam', this.settings.lockCursor && this.isPointerLocked);
        hudLockBtn.textContent = this.settings.lockCursor
          ? (this.isPointerLocked ? '🔒 На экране (L)' : '🔒 Захват (L)')
          : '🔓 Своб. (L)';
      }

      const menuLockBtn = document.getElementById('menuLockCursorBtn');
      if (menuLockBtn) {
        menuLockBtn.classList.toggle('active', this.settings.lockCursor);
        menuLockBtn.textContent = this.settings.lockCursor ? '🔒 ВКЛ (защита для 2+ мониторов)' : '🔓 ВЫКЛ';
      }

      this.updateLockPromptBanner();
    }

    updateLockPromptBanner() {
      const promptEl = document.getElementById('pointerLockPrompt');
      if (!promptEl) return;
      const shouldShow =
        this.state === 'playing' &&
        !this.isTouchDevice &&
        this.settings.lockCursor &&
        !this.isPointerLocked;
      promptEl.classList.toggle('hidden', !shouldShow);
    }

    updateBallInHandConfirmBtn() {
      const btn = document.getElementById('confirmCuePlaceBtn');
      if (!btn) return;
      const show =
        this.state === 'playing' &&
        this.phase === 'ball_in_hand' &&
        this.canControlActiveTurn();
      btn.classList.toggle('hidden', !show);
      if (show) {
        btn.disabled = !this.cuePlacementValid;
        btn.textContent = this.cuePlacementValid
          ? '✅ Поставить биток сюда'
          : '⚠ Нельзя ставить на шар / за линию';
      }
    }

    toggleFullscreen() {
      const docEl = document.documentElement;
      if (!document.fullscreenElement) {
        if (docEl.requestFullscreen) {
          docEl.requestFullscreen().then(() => {
            if (this.state === 'playing') this.tryEngagePointerLock();
          }).catch(() => {});
        }
      } else if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
      }
    }

    setPocketSizeProfile(pocketKey, sendToServer = true) {
      if (!window.Pool3D.POCKET_PROFILES[pocketKey]) return;
      const changed = this.physics.pocketProfileKey !== pocketKey || this.settings.pocketSize !== pocketKey;
      this.settings.pocketSize = pocketKey;
      if (changed) {
        this.physics.setPocketProfile(pocketKey);
        this.renderer.rebuildPocketGeometry();
      }
      document.querySelectorAll('[data-pocket-opt]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-pocket-opt') === pocketKey);
      });

      if (sendToServer && this.settings.opponent === 'online' && this.onlineRoom && this.isOnlineHost()) {
        this.net.send({ type: 'update_settings', settings: { pocketSize: pocketKey } });
      }
    }

    // ===================== ONLINE MULTIPLAYER NETWORKING =====================
    checkInviteUrlParam() {
      const nickInput = document.getElementById('onlineNickInput');
      if (nickInput && this.net.playerName) nickInput.value = this.net.playerName;

      const srvInput = document.getElementById('customServerInput');
      const srvRow = document.getElementById('customServerRow');
      if (srvInput) srvInput.value = this.net.customServerUrl;
      if (srvRow && !this.net.isHostedHttp()) srvRow.classList.remove('hidden');

      try {
        const params = new URLSearchParams(window.location.search);
        const roomParam = (params.get('room') || '').trim().toUpperCase();
        if (roomParam) {
          this.selectOpponentTabUI('online');
          const codeInput = document.getElementById('joinCodeInput');
          if (codeInput) codeInput.value = roomParam;
          this.setOnlineStatusText(`Приглашение в комнату ${roomParam} — введите ник и нажмите «Войти»!`, '#38bdf8');
        }
      } catch (_) {}

      if (this.net.isHostedHttp()) {
        this.refreshPublicRoomsList();
      }
    }

    setOnlineStatusText(text, color = '#94a3b8') {
      const el = document.getElementById('onlineConnStatus');
      if (el) {
        el.textContent = text;
        el.style.color = color;
      }
    }

    isOnlineHost() {
      return !!(this.onlineRoom && this.onlineRoom.hostToken === this.net.token);
    }

    canControlActiveTurn() {
      if (this.state !== 'playing') return false;
      if (this.phase !== 'aiming' && this.phase !== 'ball_in_hand') return false;

      if (!this.isOnlineMatch) {
        return !this.isCurrentTurnBot();
      }

      const team = this.getActiveTeam();
      const shooter = this.getActiveMember();
      if (!shooter || shooter.isBot) return false;
      if (shooter.token === this.net.token) return true;
      if (shooter.connected === false) {
        const isTeammate = team.members.some((m) => !m.isBot && m.connected !== false && m.token === this.net.token);
        if (isTeammate || this.isOnlineHost()) return true;
      }
      return false;
    }

    bindNetworkEvents() {
      this.net.on('ping_update', () => {
        if (this.isOnlineMatch) this.updateHUD();
      });

      this.net.on('status', (st) => {
        if (st.state === 'connecting') {
          this.setOnlineStatusText(`Подключение к серверу...`, '#facc15');
        } else if (st.state === 'connected') {
          this.setOnlineStatusText(`● Онлайн подключён`, '#22c55e');
        } else if (st.state === 'error') {
          this.setOnlineStatusText(`Ошибка подключения: проверьте адрес сервера`, '#ef4444');
        } else if (st.state === 'disconnected') {
          this.setOnlineStatusText(`Соединение закрыто`, '#f87171');
          if (this.isOnlineMatch && st.roomCode) {
            this.showBanner('Связь прервана — переподключение...', '#f59e0b');
            setTimeout(() => {
              if (this.isOnlineMatch && !this.net.connected && st.roomCode) {
                this.net.connect(() => {
                  this.net.send({
                    type: 'join_room',
                    code: st.roomCode,
                    name: this.net.playerName || 'Игрок',
                    token: this.net.token
                  });
                });
              }
            }, 1500);
          }
        }
      });

      this.net.on('error_msg', (msg) => {
        this.setOnlineStatusText(msg.message, '#ef4444');
        this.showBanner(msg.message, '#ef4444');
      });

      this.net.on('rooms_list', (msg) => {
        this.renderPublicRoomsList(msg.rooms || []);
      });

      this.net.on('room_joined', (msg) => {
        this.onlineRoom = msg.room;
        if (msg.room && msg.room.settings && msg.room.settings.pocketSize) {
          this.setPocketSizeProfile(msg.room.settings.pocketSize, false);
        }
        this.renderOnlineWaitingRoom();

        document.getElementById('onlineEntryPanel').classList.add('hidden');
        document.getElementById('onlineRoomLobby').classList.remove('hidden');
        this.setChatVisibility(true);

        if (this.net.isHostedHttp()) {
          try { window.history.replaceState({}, '', `?room=${msg.room.code}`); } catch (_) {}
        }

        if (msg.game && msg.room.status !== 'lobby') {
          this.enterOnlineMatchFromServer(msg.game);
        }
      });

      this.net.on('room_state', (msg) => {
        this.onlineRoom = msg.room;
        if (msg.room && msg.room.settings && msg.room.settings.pocketSize) {
          this.setPocketSizeProfile(msg.room.settings.pocketSize, false);
        }
        if (msg.room.status === 'lobby' && this.isOnlineMatch) {
          this.releasePointerLock();
          this.isOnlineMatch = false;
          this.state = 'menu';
          document.getElementById('gameOverModal').classList.add('hidden');
          document.getElementById('pauseModal').classList.add('hidden');
          document.getElementById('gameHUD').classList.add('hidden');
          document.getElementById('menuOverlay').classList.remove('hidden');
          this.updateLockPromptBanner();
        }
        this.renderOnlineWaitingRoom();
      });

      this.net.on('left_room', () => {
        this.leaveOnlineRoomLocal();
      });

      this.net.on('match_started', (msg) => {
        this.onlineRoom = msg.room;
        this.enterOnlineMatchFromServer(msg.game);
      });

      this.net.on('remote_aim', (msg) => {
        if (!this.isOnlineMatch || this.canControlActiveTurn()) return;
        this.remoteAimTarget = msg;
        if (this.phase === 'ball_in_hand' && typeof msg.cueX === 'number') {
          this.balls[0].x = msg.cueX;
          this.balls[0].y = msg.cueY;
          this.balls[0].z = this.physics.BALL_R;
          this.balls[0].active = true;
          this.cuePlacementValid = msg.cueValid !== false;
        }
      });

      this.net.on('cue_placed', (msg) => {
        if (!this.isOnlineMatch) return;
        this.balls[0].x = msg.x;
        this.balls[0].y = msg.y;
        this.balls[0].z = this.physics.BALL_R;
        this.balls[0].active = true;
        this.ballInHand = false;
        this.kitchenOnlyPlacement = false;
        this.phase = 'aiming';
        window.Pool3D.sound.playRailBounce(0.9);
        this.updateBallInHandConfirmBtn();
        this.updateHUD();
      });

      this.net.on('shot_started', (msg) => {
        if (!this.isOnlineMatch) return;
        if (msg.pocketSize) {
          this.setPocketSizeProfile(msg.pocketSize, false);
        }
        this.remoteAimTarget = null;
        this.aimYaw = msg.yaw;
        this.spin.x = msg.spinX || 0;
        this.spin.y = msg.spinY || 0;
        this.shotsTaken = msg.shotsTaken || (this.shotsTaken + 1);
        this.isBreakShot = false;
        this.kitchenOnlyPlacement = false;
        this.onlinePhysAccum = 0;

        this.applyServerBallsSnapshot(msg.balls, true);

        window.Pool3D.sound.playCueStrike(msg.power || 0.6);
        this.cueStrikeAnim = 1.0;
        this.pullPower = 0;
        this.updatePowerUI();
        this.updateSpinIndicatorUI();
        this.phase = 'rolling';
        this.updateBallInHandConfirmBtn();
        this.updateHUD();
      });

      this.net.on('turn_resolved', (msg) => {
        if (!this.isOnlineMatch) return;
        if (msg.foul) window.Pool3D.sound.playFoul();
        this.applyAuthoritativeGameState(msg.game);
      });

      this.net.on('match_over', (msg) => {
        if (!this.isOnlineMatch) return;
        this.applyAuthoritativeGameState(msg.game);
        this.endMatch(msg.winnerTeamIdx, msg.reason);
      });

      this.net.on('chat_msg', (msg) => {
        this.appendChatMessage(msg);
      });
    }

    setChatVisibility(enabled) {
      const chatWidget = document.getElementById('chatWidget');
      const mobileChatBtn = document.getElementById('mobileChatToggleBtn');
      if (mobileChatBtn) {
        mobileChatBtn.classList.toggle('hidden', !enabled);
      }
      if (!enabled) {
        chatWidget.classList.add('hidden');
        this.mobileChatOpen = false;
        return;
      }
      // On narrow mobile screens during gameplay, keep chat collapsed into drawer until tapped
      if (this.isMobileViewport() && this.state === 'playing' && !this.mobileChatOpen) {
        chatWidget.classList.add('hidden');
      } else {
        chatWidget.classList.remove('hidden');
      }
    }

    isMobileViewport() {
      return window.innerWidth <= 860 || window.innerHeight <= 500 || this.isTouchDevice;
    }

    enterOnlineMatchFromServer(gameSnap) {
      this.isOnlineMatch = true;
      this.settings.opponent = 'online';
      this.state = gameSnap.status === 'over' ? 'over' : 'playing';
      this.applyAuthoritativeGameState(gameSnap);

      if (!this.renderer.cam.topView) {
        this.renderer.cam.pitch = 0.42;
        this.renderer.cam.dist = 1.88;
        this.renderer.cam.yaw = this.aimYaw;
      }

      document.getElementById('menuOverlay').classList.add('hidden');
      document.getElementById('gameOverModal').classList.add('hidden');
      document.getElementById('pauseModal').classList.add('hidden');
      document.getElementById('gameHUD').classList.remove('hidden');

      this.mobileChatOpen = false;
      this.setChatVisibility(true);
      this.syncPointerLockUI();

      if (gameSnap.status === 'over' && gameSnap.lastMatchSummary) {
        this.endMatch(gameSnap.lastMatchSummary.winnerTeamIdx, gameSnap.lastMatchSummary.reason);
      }
      this.updateHUD();
    }

    applyAuthoritativeGameState(g) {
      if (!g) return;
      this.remoteAimTarget = null;
      this.onlinePhysAccum = 0;

      if (g.settings.pocketSize) {
        this.setPocketSizeProfile(g.settings.pocketSize, false);
      }
      this.settings.mode = g.settings.mode;
      this.settings.teamRotation = g.settings.teamRotation;
      this.settings.aimGuide = g.settings.aimGuide;
      this.settings.feltTheme = g.settings.feltTheme;
      this.renderer.setFeltTheme(this.settings.feltTheme);

      if (Array.isArray(g.balls) && g.balls.length !== this.balls.length) {
        this.balls = this.physics.createRack(g.settings.mode === '9ball' ? '9ball' : '8ball');
      }

      this.teams = g.teams;
      this.currentTeamIdx = g.currentTeamIdx;
      this.groupsAssigned = g.groupsAssigned;
      this.shotsTaken = g.shotsTaken;
      this.tieBreakActive = g.tieBreakActive;
      this.isBreakShot = g.isBreakShot;
      this.kitchenOnlyPlacement = !!g.kitchenOnlyPlacement;
      this.ballInHand = g.ballInHand;
      this.phase = g.phase;
      this.aimYaw = g.aimYaw;
      this.pullPower = g.pullPower || 0;
      this.spin = { x: (g.spin && g.spin.x) || 0, y: (g.spin && g.spin.y) || 0 };
      this.turnTimeLeft = g.turnTimeLeft || 0;

      this.applyServerBallsSnapshot(g.balls, true);
      if (this.phase === 'ball_in_hand') {
        const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
        this.cuePlacementValid = this.physics.isCuePlacementValid(
          this.balls, this.balls[0].x, this.balls[0].y, kitchenReq
        );
      }
      this.updatePowerUI();
      this.updateSpinIndicatorUI();
      this.updateBallInHandConfirmBtn();

      const activeTeam = this.getActiveTeam();
      if (this.canControlActiveTurn()) {
        this.showBanner(g.bannerMsg || `🔔 ВАШ ХОД! (${activeTeam.shortName})`, '#22c55e');
      } else if (g.bannerMsg) {
        this.showBanner(g.bannerMsg, activeTeam ? activeTeam.color : '#38bdf8');
      }

      this.updateHUD();
    }

    applyServerBallsSnapshot(serverBalls, hardSnap = true) {
      if (!Array.isArray(serverBalls)) return;
      serverBalls.forEach((sb) => {
        const local = this.balls.find((b) => b.id === sb.id);
        if (!local) return;

        local.active = sb.active;
        local.pocketing = sb.pocketing;
        if (!sb.pocketing) local.pocketAnim = 0;
        local.vx = sb.vx;
        local.vy = sb.vy;
        local.wx = sb.wx;
        local.wy = sb.wy;
        local.wz = sb.wz;

        if (hardSnap) {
          local.x = sb.x;
          local.y = sb.y;
          local.z = sb.z;
        }

        if (Array.isArray(sb.rot) && sb.rot.length === 9) {
          for (let k = 0; k < 9; k++) local.rot[k] = sb.rot[k];
        }
      });
    }

    refreshPublicRoomsList() {
      if (this.net.connected) {
        this.net.send({ type: 'list_rooms' });
        return;
      }
      if (this.net.isHostedHttp() && !this.net.customServerUrl) {
        fetch('/api/rooms')
          .then((r) => r.json())
          .then((data) => this.renderPublicRoomsList(data.rooms || []))
          .catch(() => {});
      }
    }

    renderPublicRoomsList(roomsList) {
      const box = document.getElementById('publicRoomsList');
      if (!box) return;
      if (!roomsList.length) {
        box.innerHTML = `<div class="empty-rooms">Пока нет открытых комнат — нажмите «Создать комнату» и скиньте ссылку друзьям!</div>`;
        return;
      }
      const modeNames = { '8ball': '8-Ball', '9ball': '9-Ball', 'free': 'Свободный', 'pyramid': 'Рус. пирамида' };
      const pockNames = { american: 'Амер. лузы', tournament: 'Турнир.', russian: 'Рус. узкие' };
      box.innerHTML = roomsList.map((r) => `
        <div class="pub-room-row">
          <span class="pub-code">${r.code}</span>
          <span>Хост: <strong>${r.hostName}</strong> • ${modeNames[r.mode] || r.mode} • ${pockNames[r.pocketSize] || ''}</span>
          <span class="pub-cnt">${r.players}/${r.maxPlayers} чел.</span>
          <button type="button" class="chip active" data-quick-join="${r.code}">Войти</button>
        </div>
      `).join('');

      box.querySelectorAll('[data-quick-join]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const code = btn.getAttribute('data-quick-join');
          document.getElementById('joinCodeInput').value = code;
          this.joinOnlineRoomUI();
        });
      });
    }

    createOnlineRoomUI() {
      const name = this.readAndSaveOnlineNick();
      this.readAndSaveCustomServer();
      this.net.connect(() => {
        this.net.send({
          type: 'create_room',
          name,
          token: this.net.token,
          mode: this.settings.mode,
          pocketSize: this.settings.pocketSize,
          isPublic: true
        });
      });
    }

    joinOnlineRoomUI() {
      const code = (document.getElementById('joinCodeInput').value || '').trim().toUpperCase();
      if (!code) {
        this.setOnlineStatusText('Введите 5-буквенный код комнаты!', '#f59e0b');
        return;
      }
      const name = this.readAndSaveOnlineNick();
      this.readAndSaveCustomServer();
      this.net.connect(() => {
        this.net.send({
          type: 'join_room',
          code,
          name,
          token: this.net.token
        });
      });
    }

    readAndSaveOnlineNick() {
      const inp = document.getElementById('onlineNickInput');
      const val = ((inp && inp.value) || '').trim() || `Игрок ${Math.floor(10 + Math.random() * 89)}`;
      if (inp) inp.value = val;
      this.net.saveName(val);
      return val;
    }

    readAndSaveCustomServer() {
      const inp = document.getElementById('customServerInput');
      if (inp) this.net.saveServerUrl(inp.value);
    }

    leaveOnlineRoomLocal() {
      this.releasePointerLock();
      this.net.send({ type: 'leave_room' });
      this.onlineRoom = null;
      this.isOnlineMatch = false;
      document.getElementById('onlineRoomLobby').classList.add('hidden');
      document.getElementById('onlineEntryPanel').classList.remove('hidden');
      this.setChatVisibility(false);
      if (this.net.isHostedHttp()) {
        try { window.history.replaceState({}, '', window.location.pathname); } catch (_) {}
      }
      this.refreshPublicRoomsList();
    }

    renderOnlineWaitingRoom() {
      const room = this.onlineRoom;
      if (!room) return;

      const isHost = this.isOnlineHost();
      document.getElementById('lobbyRoomCodeLabel').textContent = room.code;

      let totalSlots = 0;
      room.lobbyTeams.forEach((t) => { totalSlots += t.slots.length; });
      document.getElementById('onlinePlayersCountBadge').textContent = `В комнате: ${totalSlots} / 8`;

      document.querySelectorAll('[data-online-teamcount]').forEach((b) => {
        const tc = parseInt(b.getAttribute('data-online-teamcount'), 10);
        b.classList.toggle('active', tc === room.settings.teamCount);
        b.disabled = !isHost;
      });
      document.querySelectorAll('[data-online-rot]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-online-rot') === room.settings.teamRotation);
        b.disabled = !isHost;
      });
      document.querySelectorAll('[data-game-mode]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-game-mode') === room.settings.mode);
      });
      document.querySelectorAll('[data-pocket-opt]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-pocket-opt') === room.settings.pocketSize);
      });

      const startBtn = document.getElementById('startMatchBtn');
      if (this.settings.opponent === 'online') {
        startBtn.disabled = !isHost;
        startBtn.textContent = isHost
          ? '🎱 Запустить онлайн-матч для всех'
          : '⏳ Ожидание запуска хостом комнаты...';
      }

      const cols = document.getElementById('onlineTeamsGrid');
      cols.innerHTML = '';

      room.lobbyTeams.forEach((t) => {
        const myInThisTeam = t.slots.some((s) => !s.isBot && s.token === this.net.token);
        const col = document.createElement('div');
        col.className = 'team-lobby-col';
        col.style.setProperty('--tcol', t.color);

        const slotsHTML = t.slots.map((s) => {
          const meBadge = (!s.isBot && s.token === this.net.token) ? ' <small class="gold">(Вы)</small>' : '';
          const hostCrown = s.isHost ? '👑 ' : (s.isBot ? '🤖 ' : '🧑 ');
          const kickBtn = (isHost && !(s.token === this.net.token && !s.isBot))
            ? `<button type="button" class="slot-del-btn" data-kick-slot="${s.slotId}" title="Убрать">✕</button>`
            : '';
          return `
            <div class="online-slot-pill">
              <span>${hostCrown}<strong>${s.name}</strong>${meBadge}</span>
              ${kickBtn}
            </div>
          `;
        }).join('') || `<div class="empty-team-note">Свободно</div>`;

        const joinTeamBtn = (!myInThisTeam && totalSlots <= 8)
          ? `<button type="button" class="add-slot-btn" data-switch-team="${t.teamIdx}">➡ Перейти за «${t.shortName}»</button>`
          : '';

        const addBotBtn = (isHost && totalSlots < 8)
          ? `<button type="button" class="add-slot-btn" data-add-bot-team="${t.teamIdx}">+ 🤖 Добавить ИИ-бота</button>`
          : '';

        col.innerHTML = `
          <div class="team-col-head">
            <span class="team-dot" style="background:${t.color}"></span>
            <strong>${t.name}</strong>
            <span class="team-cnt">${t.slots.length} чел.</span>
          </div>
          <div class="team-slots-list">${slotsHTML}</div>
          ${joinTeamBtn}
          ${addBotBtn}
        `;
        cols.appendChild(col);
      });

      cols.querySelectorAll('[data-switch-team]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.net.send({ type: 'switch_team', teamIdx: parseInt(btn.getAttribute('data-switch-team'), 10) });
        });
      });
      cols.querySelectorAll('[data-add-bot-team]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.net.send({ type: 'add_bot', teamIdx: parseInt(btn.getAttribute('data-add-bot-team'), 10), botIndex: 2 });
        });
      });
      cols.querySelectorAll('[data-kick-slot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.net.send({ type: 'remove_slot', slotId: parseInt(btn.getAttribute('data-kick-slot'), 10) });
        });
      });
    }

    appendChatMessage(msg) {
      const log = document.getElementById('chatMessages');
      if (!log) return;
      const div = document.createElement('div');
      div.className = 'chat-line' + (msg.system ? ' sys' : '');
      if (msg.system) {
        div.textContent = msg.text;
      } else {
        const strong = document.createElement('strong');
        strong.textContent = msg.sender + ': ';
        div.appendChild(strong);
        div.appendChild(document.createTextNode(msg.text));

        if (this.state === 'playing' && msg.text.length <= 16) {
          this.showBanner(`${msg.sender}: ${msg.text}`, '#38bdf8');
        }
      }
      log.appendChild(div);
      while (log.children.length > 35) log.removeChild(log.firstChild);
      log.scrollTop = log.scrollHeight;

      const chatWidget = document.getElementById('chatWidget');
      if (chatWidget && chatWidget.classList.contains('hidden') && !msg.system) {
        this.unreadChatCount++;
        this.updateChatUnreadBadge();
      }
    }

    updateChatUnreadBadge() {
      const btn = document.getElementById('mobileChatToggleBtn');
      if (!btn) return;
      btn.textContent = this.unreadChatCount > 0 ? `💬 ${this.unreadChatCount}` : '💬';
      btn.classList.toggle('has-unread', this.unreadChatCount > 0);
    }

    // ===================== OFFLINE TEAM PRESETS & ROSTER =====================
    applyTeamPreset(presetKey) {
      const makeSlot = (num, typeKey = 'human') => ({ name: `Игрок ${num}`, typeKey });

      if (presetKey === '1v1') {
        this.lobbyTeamCount = 2;
        this.lobbyTeams = [[makeSlot(1)], [makeSlot(2)]];
      } else if (presetKey === '2v2') {
        this.lobbyTeamCount = 2;
        this.lobbyTeams = [[makeSlot(1), makeSlot(3)], [makeSlot(2), makeSlot(4)]];
      } else if (presetKey === '3v3') {
        this.lobbyTeamCount = 2;
        this.lobbyTeams = [[makeSlot(1), makeSlot(3), makeSlot(5)], [makeSlot(2), makeSlot(4), makeSlot(6)]];
      } else if (presetKey === '4v4') {
        this.lobbyTeamCount = 2;
        this.lobbyTeams = [
          [makeSlot(1), makeSlot(3), makeSlot(5), makeSlot(7)],
          [makeSlot(2), makeSlot(4), makeSlot(6), makeSlot(8)]
        ];
      } else if (presetKey === '2v2v2') {
        this.lobbyTeamCount = 3;
        this.lobbyTeams = [[makeSlot(1), makeSlot(4)], [makeSlot(2), makeSlot(5)], [makeSlot(3), makeSlot(6)]];
      } else if (presetKey === '2v2v2v2') {
        this.lobbyTeamCount = 4;
        this.lobbyTeams = [
          [makeSlot(1), makeSlot(5)], [makeSlot(2), makeSlot(6)],
          [makeSlot(3), makeSlot(7)], [makeSlot(4), makeSlot(8)]
        ];
      }

      while (this.lobbyTeams.length < 4) {
        this.lobbyTeams.push([makeSlot(this.getTotalLobbyPlayers() + 1)]);
      }

      if (this.lobbyTeamCount > 2 && this.settings.mode === '8ball') {
        this.setGameModeUI('free');
      }
    }

    getTotalLobbyPlayers() {
      let sum = 0;
      for (let t = 0; t < this.lobbyTeamCount; t++) {
        sum += (this.lobbyTeams[t] ? this.lobbyTeams[t].length : 0);
      }
      return sum;
    }

    addPlayerToLobbyTeam(teamIdx) {
      if (this.getTotalLobbyPlayers() >= 8) return;
      this.lobbyTeams[teamIdx].push({ name: `Игрок ${this.getTotalLobbyPlayers() + 1}`, typeKey: 'human' });
      this.renderTeamLobbyUI();
    }

    removePlayerFromLobbyTeam(teamIdx, memberIdx) {
      if (this.lobbyTeams[teamIdx].length <= 1) return;
      this.lobbyTeams[teamIdx].splice(memberIdx, 1);
      this.renderTeamLobbyUI();
    }

    cycleLobbySlotType(teamIdx, memberIdx) {
      const slot = this.lobbyTeams[teamIdx][memberIdx];
      const currIdx = SLOT_TYPES.findIndex((s) => s.key === slot.typeKey);
      slot.typeKey = SLOT_TYPES[(currIdx + 1) % SLOT_TYPES.length].key;
      this.renderTeamLobbyUI();
    }

    buildMatchTeamsFromSettings() {
      this.teams = [];

      if (this.settings.opponent === 'solo') {
        const pal = TEAM_PALETTE[0];
        this.teams.push({
          id: 0, name: 'Соло-тренировка', shortName: 'Тренировка',
          color: pal.color, rgba: pal.rgba, group: null, score: 0, nextMemberIdx: 0,
          members: [{ name: 'Вы', isBot: false, botIndex: 0, shots: 0, potted: 0 }]
        });
        return;
      }

      if (this.settings.opponent === 'bot') {
        const botProf = window.Pool3D.AI_BOTS[this.settings.botIndex];
        this.teams.push({
          id: 0, name: 'Команда Игрока', shortName: 'Вы',
          color: TEAM_PALETTE[0].color, rgba: TEAM_PALETTE[0].rgba, group: null, score: 0, nextMemberIdx: 0,
          members: [{ name: 'Вы', isBot: false, botIndex: 0, shots: 0, potted: 0 }]
        });
        this.teams.push({
          id: 1, name: botProf.name, shortName: botProf.shortName,
          color: botProf.color, rgba: this.renderer.hexToRgba(botProf.color, 1), group: null, score: 0, nextMemberIdx: 0,
          members: [{ name: botProf.shortName, isBot: true, botIndex: this.settings.botIndex, shots: 0, potted: 0 }]
        });
        return;
      }

      const count = this.settings.mode === '8ball' ? 2 : this.lobbyTeamCount;
      for (let t = 0; t < count; t++) {
        const pal = TEAM_PALETTE[t];
        const rawMembers = (this.lobbyTeams[t] && this.lobbyTeams[t].length)
          ? this.lobbyTeams[t]
          : [{ name: `Игрок ${t + 1}`, typeKey: 'human' }];

        const members = rawMembers.map((slot, mIdx) => {
          const st = SLOT_TYPES.find((s) => s.key === slot.typeKey) || SLOT_TYPES[0];
          return {
            name: (slot.name || '').trim() || `Игрок ${t + 1}.${mIdx + 1}`,
            isBot: st.isBot,
            botIndex: st.botIndex,
            shots: 0,
            potted: 0
          };
        });

        this.teams.push({
          id: t, name: pal.name, shortName: pal.shortName,
          color: pal.color, rgba: pal.rgba, group: null, score: 0, nextMemberIdx: 0, members
        });
      }
    }

    getActiveTeam() {
      return this.teams[this.currentTeamIdx] || this.teams[0];
    }

    getActiveMember() {
      const team = this.getActiveTeam();
      return (team && (team.members[team.nextMemberIdx] || team.members[0])) || { name: 'Игрок', isBot: false };
    }

    getActiveTeamColorRGBA() {
      const team = this.getActiveTeam();
      return (team && team.rgba) ? team.rgba : [0.22, 0.74, 0.97, 1];
    }

    isCurrentTurnBot() {
      const member = this.getActiveMember();
      return !!(member && member.isBot);
    }

    getActiveShooterLabel() {
      const team = this.getActiveTeam();
      const member = this.getActiveMember();
      if (!this.isOnlineMatch && this.settings.opponent !== 'teams') return member.name;
      return `${member.name} (${team.shortName})`;
    }

    getLegalTargetIdsForTeam(teamIdx) {
      const activeObjs = this.balls.filter((b) => b.id !== 0 && b.active && !b.pocketing);
      if (activeObjs.length === 0) return [];
      if (this.settings.mode === 'free' || this.settings.mode === 'pyramid' || this.tieBreakActive) {
        return activeObjs.map((b) => b.id);
      }

      if (this.settings.mode === '9ball') {
        let minId = 99;
        activeObjs.forEach((b) => { if (b.id < minId) minId = b.id; });
        return [minId];
      }

      if (!this.groupsAssigned) {
        const nonEight = activeObjs.filter((b) => b.id !== 8).map((b) => b.id);
        return nonEight.length > 0 ? nonEight : [8];
      }

      const grp = this.teams[teamIdx] ? this.teams[teamIdx].group : null;
      const own = activeObjs.filter((b) =>
        grp === 'solids' ? (b.id >= 1 && b.id <= 7) : (b.id >= 9 && b.id <= 15)
      );
      return own.length > 0 ? own.map((b) => b.id) : [8];
    }

    getLegalTargetIdsForCurrentPlayer() {
      return this.getLegalTargetIdsForTeam(this.currentTeamIdx);
    }

    confirmBallInHandPlacement() {
      if (this.state !== 'playing' || this.phase !== 'ball_in_hand' || !this.canControlActiveTurn()) return;
      const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
      this.cuePlacementValid = this.physics.isCuePlacementValid(
        this.balls, this.balls[0].x, this.balls[0].y, kitchenReq
      );
      if (!this.cuePlacementValid) {
        this.showBanner('Здесь нельзя ставить биток!', '#ef4444');
        this.updateBallInHandConfirmBtn();
        return;
      }

      if (this.isOnlineMatch) {
        this.net.send({ type: 'place_cue', x: this.balls[0].x, y: this.balls[0].y });
      } else {
        this.ballInHand = false;
        this.kitchenOnlyPlacement = false;
        this.phase = 'aiming';
        this.autoAlignCueToBestTarget();
        window.Pool3D.sound.playRailBounce(0.9);
        this.updateBallInHandConfirmBtn();
        this.updateHUD();
      }
    }

    // ===================== DESKTOP MOUSE (POINTER LOCK) + MOBILE TOUCH INPUT =====================
    bindInput() {
      window.addEventListener('resize', () => {
        this.renderer.resize();
        this.mouse.vx = Math.min(this.renderer.width - 12, Math.max(12, this.mouse.vx));
        this.mouse.vy = Math.min(this.renderer.height - 12, Math.max(12, this.mouse.vy));
      });

      document.addEventListener('pointerlockchange', () => {
        this.syncPointerLockUI();
      });

      this.hudCanvas.addEventListener('contextmenu', (e) => e.preventDefault());

      // Retry Pointer Lock on click/mouseup as well (survives Chromium's 1.25s Esc cooldown!)
      this.hudCanvas.addEventListener('click', (e) => {
        if (this.state === 'playing' && !this.isTouchDevice && this.settings.lockCursor) {
          this.tryEngagePointerLock();
        }
      });

      const lockPrompt = document.getElementById('pointerLockPrompt');
      if (lockPrompt) {
        lockPrompt.addEventListener('click', () => {
          this.tryEngagePointerLock();
        });
      }

      // Unified Pointer Down (separates Touch gestures on smartphones from Mouse on desktop!)
      this.hudCanvas.addEventListener('pointerdown', (e) => {
        window.Pool3D.sound.init();
        if (this.state !== 'playing') return;

        // ---- A. SMARTPHONE / TABLET TOUCH GESTURES ----
        if (e.pointerType === 'touch') {
          if (!this.isTouchDevice) {
            this.isTouchDevice = true;
            this.settings.lockCursor = false;
            this.syncMobileBodyClass();
            this.updateLockPromptBanner();
          }

          this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });
          try { this.hudCanvas.setPointerCapture(e.pointerId); } catch (_) {}

          if (this.activeTouches.size === 2) {
            const pts = [...this.activeTouches.values()];
            this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            return;
          }

          // Single finger on mobile Ball-in-Hand: move cue ball smoothly under finger
          if (this.phase === 'ball_in_hand' && this.canControlActiveTurn()) {
            this.updateBallInHandFromMouse(e.clientX, e.clientY);
            this.updateBallInHandConfirmBtn();
            this.syncMyOnlineAim();
          } else if (this.phase === 'aiming' && this.canControlActiveTurn() && this.renderer.cam.topView) {
            const wp = this.renderer.screenToWorldPlane(e.clientX, e.clientY, this.physics.BALL_R);
            const cueBall = this.balls[0];
            if (Math.hypot(wp.x - cueBall.x, wp.y - cueBall.y) > 0.04) {
              this.aimYaw = Math.atan2(wp.y - cueBall.y, wp.x - cueBall.x);
              this.syncMyOnlineAim();
            }
          }
          return;
        }

        // ---- B. DESKTOP MOUSE ----
        const wasLocked = document.pointerLockElement === this.hudCanvas;
        if (this.settings.lockCursor && !wasLocked) {
          this.mouse.vx = e.clientX;
          this.mouse.vy = e.clientY;
          this.tryEngagePointerLock();
        }

        this.mouse.lastX = e.clientX;
        this.mouse.lastY = e.clientY;

        // Middle mouse button: adjust Cue Spin directly with mouse without going near screen edges!
        if (e.button === 1) {
          e.preventDefault();
          this.mouse.middleSpinDragging = true;
          return;
        }

        if (e.button === 2) {
          this.mouse.rightDragging = true;
          if (this.mouse.pullingCue) {
            this.mouse.pullingCue = false;
            this.pullPower = 0;
            this.updatePowerUI();
            this.syncMyOnlineAim();
          }
          return;
        }

        if (e.button !== 0) return;

        if (this.phase === 'rolling' || !this.canControlActiveTurn()) {
          this.mouse.orbitDragging = true;
          return;
        }

        if (this.phase === 'ball_in_hand') {
          const px = wasLocked ? this.mouse.vx : e.clientX;
          const py = wasLocked ? this.mouse.vy : e.clientY;
          this.updateBallInHandFromMouse(px, py);
          this.confirmBallInHandPlacement();
          return;
        }

        if (this.phase === 'aiming') {
          this.mouse.pullingCue = true;
          this.mouse.pullAccumX = 0;
          this.mouse.pullAccumY = 0;
          this.pullPower = 0;
          this.updatePowerUI();
        }
      });

      // Touch move handler (1-finger 3D aim + pitch, 2-finger pinch zoom!)
      this.hudCanvas.addEventListener('pointermove', (e) => {
        if (e.pointerType !== 'touch') return;
        if (this.state !== 'playing' || !this.activeTouches.has(e.pointerId)) return;

        const prev = this.activeTouches.get(e.pointerId);
        const dx = e.clientX - prev.x;
        const dy = e.clientY - prev.y;
        this.activeTouches.set(e.pointerId, { x: e.clientX, y: e.clientY });

        // 2-Finger Pinch-to-Zoom!
        if (this.activeTouches.size >= 2) {
          const pts = [...this.activeTouches.values()];
          const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
          if (this.lastPinchDist > 10 && !this.renderer.cam.topView) {
            const delta = this.lastPinchDist - dist;
            this.renderer.cam.dist = Math.max(0.95, Math.min(3.55, this.renderer.cam.dist + delta * 0.0065));
          }
          this.lastPinchDist = dist;
          return;
        }

        // 1-Finger Touch while watching opponent / balls rolling -> orbit 3D camera freely
        if (this.phase === 'rolling' || !this.canControlActiveTurn()) {
          if (!this.renderer.cam.topView) {
            this.renderer.cam.yaw -= dx * 0.0065;
            this.renderer.cam.pitch = Math.max(0.16, Math.min(1.42, this.renderer.cam.pitch + dy * 0.0055));
          }
          return;
        }

        // 1-Finger Touch in Ball-in-Hand -> drag cue ball on felt, then tap "✅ Поставить биток"
        if (this.phase === 'ball_in_hand') {
          this.updateBallInHandFromMouse(e.clientX, e.clientY);
          this.updateBallInHandConfirmBtn();
          this.syncMyOnlineAim();
          return;
        }

        // 1-Finger Touch in Aiming -> smooth cue aim + camera pitch!
        if (this.phase === 'aiming') {
          if (this.renderer.cam.topView) {
            const wp = this.renderer.screenToWorldPlane(e.clientX, e.clientY, this.physics.BALL_R);
            const cueBall = this.balls[0];
            if (Math.hypot(wp.x - cueBall.x, wp.y - cueBall.y) > 0.03) {
              this.aimYaw = Math.atan2(wp.y - cueBall.y, wp.x - cueBall.x);
            }
          } else {
            const sens = this.fineAimActive ? 0.0011 : 0.0052;
            this.aimYaw -= dx * sens;
            // Vertical drag smoothly adjusts 3D camera elevation!
            if (Math.abs(dy) > Math.abs(dx) * 1.15) {
              this.renderer.cam.pitch = Math.max(0.16, Math.min(1.42, this.renderer.cam.pitch + dy * 0.0045));
            }
          }
          this.syncMyOnlineAim();
        }
      });

      const endTouch = (e) => {
        if (e.pointerType !== 'touch') return;
        this.activeTouches.delete(e.pointerId);
        if (this.activeTouches.size < 2) this.lastPinchDist = 0;
      };
      this.hudCanvas.addEventListener('pointerup', endTouch);
      this.hudCanvas.addEventListener('pointercancel', endTouch);

      // Canonical Desktop MouseMove (handles BOTH active Pointer Lock `movementX/Y` AND unlocked fallback!)
      const handleDesktopMouseMove = (e) => {
        if (e.pointerType === 'touch') return;

        const locked = document.pointerLockElement === this.hudCanvas;
        let dx, dy;

        if (locked) {
          if (this.pointerLockWarmup > 0) {
            this.pointerLockWarmup--;
            return;
          }
          dx = e.movementX || 0;
          dy = e.movementY || 0;
          // Reject single-frame OS center-warp spikes (> 480px jump in 1 tick)
          if (Math.abs(dx) > 480 || Math.abs(dy) > 480) return;
        } else {
          dx = e.clientX - this.mouse.lastX;
          dy = e.clientY - this.mouse.lastY;
        }

        this.mouse.lastX = e.clientX;
        this.mouse.lastY = e.clientY;
        this.mouse.x = e.clientX;
        this.mouse.y = e.clientY;

        if (locked) {
          this.mouse.vx = Math.max(12, Math.min(this.renderer.width - 12, this.mouse.vx + dx));
          this.mouse.vy = Math.max(12, Math.min(this.renderer.height - 12, this.mouse.vy + dy));
        } else {
          this.mouse.vx = Math.max(12, Math.min(this.renderer.width - 12, e.clientX));
          this.mouse.vy = Math.max(12, Math.min(this.renderer.height - 12, e.clientY));
        }

        if (this.state !== 'playing') return;

        // Middle mouse drag OR holding Space + mouse move = adjust Cue Ball Spin without unlocking cursor!
        if ((this.mouse.middleSpinDragging || this.mouse.spaceSpinHeld) && this.canControlActiveTurn()) {
          this.spin.x += dx * 0.009;
          this.spin.y -= dy * 0.009;
          const mag = Math.hypot(this.spin.x, this.spin.y);
          if (mag > 1) {
            this.spin.x /= mag;
            this.spin.y /= mag;
          }
          this.updateSpinIndicatorUI();
          this.syncMyOnlineAim();
          return;
        }

        if (this.mouse.rightDragging) {
          if (!this.renderer.cam.topView) {
            this.renderer.cam.pitch = Math.max(0.16, Math.min(1.42, this.renderer.cam.pitch + dy * 0.0055));
          }
          if (this.phase === 'aiming' && this.canControlActiveTurn()) {
            this.aimYaw -= dx * 0.0012;
            this.syncMyOnlineAim();
          } else {
            this.renderer.cam.yaw -= dx * 0.005;
          }
          return;
        }

        if (this.mouse.orbitDragging) {
          if (!this.renderer.cam.topView) {
            this.renderer.cam.yaw -= dx * 0.0055;
            this.renderer.cam.pitch = Math.max(0.16, Math.min(1.42, this.renderer.cam.pitch + dy * 0.005));
          }
          return;
        }

        if (!this.canControlActiveTurn()) return;

        if (this.phase === 'ball_in_hand') {
          this.updateBallInHandFromMouse(this.mouse.vx, this.mouse.vy);
          this.updateBallInHandConfirmBtn();
          this.syncMyOnlineAim();
          return;
        }

        if (this.phase === 'aiming' && this.mouse.pullingCue) {
          this.mouse.pullAccumX += dx;
          this.mouse.pullAccumY += dy;

          const cueBall = this.balls[0];
          const pBall = this.renderer.projectToScreen(cueBall.x, cueBall.y, this.physics.BALL_R);
          const pBehind = this.renderer.projectToScreen(
            cueBall.x - Math.cos(this.aimYaw) * 0.5,
            cueBall.y - Math.sin(this.aimYaw) * 0.5,
            this.physics.BALL_R
          );

          const dirX = pBehind.x - pBall.x;
          const dirY = pBehind.y - pBall.y;
          const dirLen = Math.hypot(dirX, dirY);

          const dragX = this.mouse.pullAccumX;
          const dragY = this.mouse.pullAccumY;

          let pullPx;
          if (dirLen > 12) {
            const projAlongCue = (dragX * dirX + dragY * dirY) / dirLen;
            pullPx = Math.max(projAlongCue, dragY * 0.85);
          } else {
            pullPx = dragY;
          }

          this.pullPower = Math.max(0, Math.min(1, pullPx / 210));
          this.updatePowerUI();
          this.syncMyOnlineAim();
          return;
        }

        if (this.phase === 'aiming' && !this.mouse.pullingCue && (locked || e.target === this.hudCanvas)) {
          if (this.renderer.cam.topView) {
            const wp = this.renderer.screenToWorldPlane(this.mouse.vx, this.mouse.vy, this.physics.BALL_R);
            const cueBall = this.balls[0];
            if (Math.hypot(wp.x - cueBall.x, wp.y - cueBall.y) > 0.03) {
              this.aimYaw = Math.atan2(wp.y - cueBall.y, wp.x - cueBall.x);
            }
          } else {
            const fine = e.shiftKey || this.mouse.shiftFine || this.fineAimActive;
            const sens = fine ? 0.00075 : 0.0036;
            this.aimYaw -= dx * sens;
          }
          this.syncMyOnlineAim();
        }
      };

      // Use `mousemove` for reliable desktop Pointer Lock delta delivery across all browsers
      window.addEventListener('mousemove', handleDesktopMouseMove);

      window.addEventListener('pointerup', (e) => {
        if (e.pointerType === 'touch') return;
        if (e.button === 1) this.mouse.middleSpinDragging = false;
        if (e.button === 2) this.mouse.rightDragging = false;
        if (e.button === 0) {
          this.mouse.orbitDragging = false;
          if (this.mouse.pullingCue) {
            this.mouse.pullingCue = false;
            if (this.pullPower >= 0.035 && this.phase === 'aiming' && this.canControlActiveTurn()) {
              this.triggerPlayerShot(this.pullPower);
            } else {
              this.pullPower = 0;
              this.updatePowerUI();
              this.syncMyOnlineAim();
            }
          }
        }
      });

      this.hudCanvas.addEventListener('wheel', (e) => {
        if (this.state !== 'playing') return;
        e.preventDefault();
        if (!this.renderer.cam.topView) {
          this.renderer.cam.dist = Math.max(0.95, Math.min(3.45, this.renderer.cam.dist + e.deltaY * 0.0014));
        }
      }, { passive: false });

      window.addEventListener('keydown', (e) => {
        if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
        if (e.key === 'Shift') this.mouse.shiftFine = true;
        if (e.code === 'Space') {
          this.mouse.spaceSpinHeld = true;
          if (this.state === 'playing') e.preventDefault();
        }

        if (e.code === 'KeyL') {
          this.toggleCursorLockSetting();
          return;
        }
        if (e.code === 'KeyF') {
          if (this.state === 'playing') this.toggleFullscreen();
          return;
        }

        if (this.state === 'playing' && this.canControlActiveTurn()) {
          let spinChanged = false;
          const step = 0.16;
          if (e.code === 'KeyW' || e.code === 'ArrowUp')    { this.spin.y += step; spinChanged = true; }
          if (e.code === 'KeyS' || e.code === 'ArrowDown')  { this.spin.y -= step; spinChanged = true; }
          if (e.code === 'KeyA' || e.code === 'ArrowLeft')  { this.spin.x -= step; spinChanged = true; }
          if (e.code === 'KeyD' || e.code === 'ArrowRight') { this.spin.x += step; spinChanged = true; }
          if (e.code === 'KeyR') { this.spin.x = 0; this.spin.y = 0; spinChanged = true; }

          if (spinChanged) {
            e.preventDefault();
            const mag = Math.hypot(this.spin.x, this.spin.y);
            if (mag > 1) {
              this.spin.x /= mag;
              this.spin.y /= mag;
            }
            this.updateSpinIndicatorUI();
            this.syncMyOnlineAim();
            return;
          }
        }

        if (e.code === 'KeyV') {
          if (this.state === 'playing') this.toggleCameraViewUI();
        } else if (e.code === 'Escape' || e.code === 'KeyP') {
          if (this.state === 'playing') {
            if (this.mouse.pullingCue) {
              this.mouse.pullingCue = false;
              this.pullPower = 0;
              this.updatePowerUI();
              this.syncMyOnlineAim();
            } else {
              this.togglePause(true);
            }
          } else if (this.state === 'paused') {
            this.togglePause(false);
          }
        } else if (e.code === 'KeyM') {
          this.toggleSoundUI();
        }
      });

      window.addEventListener('keyup', (e) => {
        if (e.key === 'Shift') this.mouse.shiftFine = false;
        if (e.code === 'Space') this.mouse.spaceSpinHeld = false;
      });
    }

    toggleCursorLockSetting() {
      this.settings.lockCursor = !this.settings.lockCursor;
      if (!this.settings.lockCursor) {
        this.releasePointerLock();
      } else if (this.state === 'playing') {
        this.tryEngagePointerLock();
      }
      this.syncPointerLockUI();
      this.showBanner(
        this.settings.lockCursor
          ? '🔒 Курсор заблокирован внутри монитора игры (Esc или L — освободить)'
          : '🔓 Свободный курсор включён',
        '#38bdf8'
      );
    }

    syncMyOnlineAim() {
      if (!this.isOnlineMatch || !this.canControlActiveTurn()) return;
      this.net.sendAimThrottled({
        yaw: this.aimYaw,
        pullPower: this.pullPower,
        spinX: this.spin.x,
        spinY: this.spin.y,
        cueX: this.phase === 'ball_in_hand' ? this.balls[0].x : undefined,
        cueY: this.phase === 'ball_in_hand' ? this.balls[0].y : undefined
      });
    }

    triggerPlayerShot(power) {
      if (this.isOnlineMatch) {
        this.net.send({
          type: 'shoot',
          yaw: this.aimYaw,
          power,
          spinX: this.spin.x,
          spinY: this.spin.y
        });
        this.pullPower = 0;
        this.updatePowerUI();
      } else {
        this.executeCueShot(power);
      }
    }

    updateBallInHandFromMouse(clientX, clientY) {
      const wp = this.renderer.screenToWorldPlane(clientX, clientY, this.physics.BALL_R);
      const R = this.physics.BALL_R;
      const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
      const maxX = kitchenReq ? (this.physics.HEAD_STRING_X - 0.003) : (this.physics.HALF_L - R - 0.005);
      const minX = -this.physics.HALF_L + R + 0.005;
      const maxY = this.physics.HALF_W - R - 0.005;

      const cx = Math.max(minX, Math.min(maxX, wp.x));
      const cy = Math.max(-maxY, Math.min(maxY, wp.y));

      const cue = this.balls[0];
      cue.active = true;
      cue.pocketing = false;
      cue.x = cx;
      cue.y = cy;
      cue.z = R;

      this.cuePlacementValid = this.physics.isCuePlacementValid(this.balls, cx, cy, kitchenReq);
    }

    autoAlignCueToBestTarget() {
      const cue = this.balls[0];
      if (this.isBreakShot) {
        this.aimYaw = Math.atan2(0 - cue.y, this.physics.FOOT_SPOT_X - cue.x);
        this.renderer.cam.yaw = this.aimYaw;
        return;
      }

      const legalIds = this.getLegalTargetIdsForCurrentPlayer();
      let nearest = null;
      let bestDist = Infinity;
      this.balls.forEach((b) => {
        if (b.active && !b.pocketing && legalIds.includes(b.id)) {
          const d = Math.hypot(b.x - cue.x, b.y - cue.y);
          if (d < bestDist) {
            bestDist = d;
            nearest = b;
          }
        }
      });
      if (nearest) {
        this.aimYaw = Math.atan2(nearest.y - cue.y, nearest.x - cue.x);
      }
    }

    // ===================== UI & LOBBY BINDINGS =====================
    selectOpponentTabUI(oppType) {
      this.settings.opponent = oppType;
      document.querySelectorAll('[data-opp-type]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-opp-type') === oppType);
      });

      document.getElementById('onlineSection').classList.toggle('hidden', oppType !== 'online');
      document.getElementById('teamBuilderSection').classList.toggle('hidden', oppType !== 'teams');
      document.getElementById('botCardsSection').classList.toggle('hidden', oppType !== 'bot');

      const startBtn = document.getElementById('startMatchBtn');
      if (oppType === 'online') {
        if (this.onlineRoom) {
          this.renderOnlineWaitingRoom();
        } else {
          startBtn.disabled = false;
          startBtn.textContent = '🌐 Создать онлайн-комнату';
          this.refreshPublicRoomsList();
        }
      } else {
        startBtn.disabled = false;
        startBtn.textContent = '🎱 Разбить пирамиду';
      }
    }

    setGameModeUI(mode) {
      this.settings.mode = mode;
      document.querySelectorAll('[data-game-mode]').forEach((b) => {
        b.classList.toggle('active', b.getAttribute('data-game-mode') === mode);
      });

      if (mode === 'pyramid' && this.settings.pocketSize !== 'russian') {
        this.setPocketSizeProfile('russian', false);
      } else if (mode === '8ball' && this.settings.pocketSize === 'russian') {
        this.setPocketSizeProfile('american', false);
      }

      if (this.settings.opponent === 'online' && this.onlineRoom && this.isOnlineHost()) {
        this.net.send({
          type: 'update_settings',
          settings: { mode, pocketSize: this.settings.pocketSize }
        });
        return;
      }

      if (mode === '8ball' && this.settings.opponent === 'teams' && this.lobbyTeamCount > 2) {
        const allSlots = [];
        for (let t = 0; t < this.lobbyTeamCount; t++) {
          this.lobbyTeams[t].forEach((s) => allSlots.push(s));
        }
        const trimmed = allSlots.slice(0, 8);
        this.lobbyTeamCount = 2;
        this.lobbyTeams[0] = [];
        this.lobbyTeams[1] = [];
        trimmed.forEach((slot, idx) => this.lobbyTeams[idx % 2].push(slot));
        if (!this.lobbyTeams[1].length) this.lobbyTeams[1].push({ name: 'Игрок 2', typeKey: 'human' });
        this.renderTeamLobbyUI();
      }
    }

    bindUI() {
      document.querySelectorAll('[data-game-mode]').forEach((btn) => {
        btn.addEventListener('click', () => this.setGameModeUI(btn.getAttribute('data-game-mode')));
      });

      document.querySelectorAll('[data-pocket-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.setPocketSizeProfile(btn.getAttribute('data-pocket-opt'), true);
        });
      });

      document.querySelectorAll('[data-opp-type]').forEach((btn) => {
        btn.addEventListener('click', () => this.selectOpponentTabUI(btn.getAttribute('data-opp-type')));
      });

      const menuLockBtn = document.getElementById('menuLockCursorBtn');
      if (menuLockBtn) {
        menuLockBtn.addEventListener('click', () => this.toggleCursorLockSetting());
      }
      const hudLockBtn = document.getElementById('cursorLockHudBtn');
      if (hudLockBtn) {
        hudLockBtn.addEventListener('click', () => this.toggleCursorLockSetting());
      }
      const fsBtn = document.getElementById('fullscreenHudBtn');
      if (fsBtn) {
        fsBtn.addEventListener('click', () => this.toggleFullscreen());
      }

      // Mobile / Touch HUD Toggles: Fine Aim, Spin Drawer, Chat Drawer, Ball-in-Hand Confirm
      const fineBtn = document.getElementById('fineAimHudBtn');
      if (fineBtn) {
        fineBtn.addEventListener('click', () => {
          this.fineAimActive = !this.fineAimActive;
          fineBtn.classList.toggle('active-cam', this.fineAimActive);
          this.showBanner(
            this.fineAimActive ? '🎯 Точный снайперский прицел: ВКЛ' : '🎯 Обычная скорость прицела',
            '#38bdf8'
          );
        });
      }

      const spinToggleBtn = document.getElementById('mobileSpinToggleBtn');
      const spinPanel = document.getElementById('spinPanelBox');
      if (spinToggleBtn && spinPanel) {
        spinToggleBtn.addEventListener('click', () => {
          this.mobileSpinOpen = !this.mobileSpinOpen;
          spinPanel.classList.toggle('mobile-open', this.mobileSpinOpen);
          spinToggleBtn.classList.toggle('active-cam', this.mobileSpinOpen);
        });
      }

      const chatToggleBtn = document.getElementById('mobileChatToggleBtn');
      if (chatToggleBtn) {
        chatToggleBtn.addEventListener('click', () => {
          this.mobileChatOpen = !this.mobileChatOpen;
          const cw = document.getElementById('chatWidget');
          cw.classList.toggle('hidden', !this.mobileChatOpen);
          chatToggleBtn.classList.toggle('active-cam', this.mobileChatOpen);
          if (this.mobileChatOpen) {
            this.unreadChatCount = 0;
            this.updateChatUnreadBadge();
          }
        });
      }

      const confirmPlaceBtn = document.getElementById('confirmCuePlaceBtn');
      if (confirmPlaceBtn) {
        confirmPlaceBtn.addEventListener('click', () => this.confirmBallInHandPlacement());
      }

      // Online Lobby Buttons
      document.getElementById('createRoomBtn').addEventListener('click', () => {
        window.Pool3D.sound.init();
        this.createOnlineRoomUI();
      });
      document.getElementById('joinRoomBtn').addEventListener('click', () => {
        window.Pool3D.sound.init();
        this.joinOnlineRoomUI();
      });
      document.getElementById('refreshRoomsBtn').addEventListener('click', () => {
        this.readAndSaveCustomServer();
        this.net.connect(() => this.net.send({ type: 'list_rooms' }));
      });
      document.getElementById('toggleServerInputBtn').addEventListener('click', () => {
        document.getElementById('customServerRow').classList.toggle('hidden');
      });

      document.getElementById('copyInviteBtn').addEventListener('click', () => {
        if (!this.onlineRoom) return;
        const url = this.net.buildInviteLink(this.onlineRoom.code);
        const btn = document.getElementById('copyInviteBtn');
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(() => {
            btn.textContent = '✅ Скопировано!';
            setTimeout(() => { btn.textContent = '📋 Ссылка'; }, 2000);
          }).catch(() => {});
        } else {
          window.prompt('Скопируйте ссылку для друзей:', url);
        }
      });

      document.getElementById('leaveRoomBtn').addEventListener('click', () => this.leaveOnlineRoomLocal());

      document.querySelectorAll('[data-online-teamcount]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.isOnlineHost()) return;
          const teamCount = parseInt(btn.getAttribute('data-online-teamcount'), 10);
          this.net.send({ type: 'update_settings', settings: { teamCount } });
        });
      });

      document.querySelectorAll('[data-online-rot]').forEach((btn) => {
        btn.addEventListener('click', () => {
          if (!this.isOnlineHost()) return;
          const teamRotation = btn.getAttribute('data-online-rot');
          this.net.send({ type: 'update_settings', settings: { teamRotation } });
        });
      });

      const sendChat = (text) => {
        const clean = (text || '').trim();
        if (!clean) return;
        this.net.send({ type: 'chat', text: clean });
      };
      document.getElementById('chatSendBtn').addEventListener('click', () => {
        const inp = document.getElementById('chatInput');
        sendChat(inp.value);
        inp.value = '';
      });
      document.getElementById('chatInput').addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          sendChat(e.target.value);
          e.target.value = '';
        }
      });
      document.querySelectorAll('[data-quick-react]').forEach((btn) => {
        btn.addEventListener('click', () => sendChat(btn.getAttribute('data-quick-react')));
      });

      document.querySelectorAll('[data-team-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const preset = btn.getAttribute('data-team-preset');
          document.querySelectorAll('[data-team-preset]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          this.applyTeamPreset(preset);
          this.renderTeamLobbyUI();
        });
      });

      document.querySelectorAll('[data-rot-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.settings.teamRotation = btn.getAttribute('data-rot-opt');
          document.querySelectorAll('[data-rot-opt]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
        });
      });

      document.querySelectorAll('[data-aim-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const aimGuide = btn.getAttribute('data-aim-opt');
          this.settings.aimGuide = aimGuide;
          document.querySelectorAll('[data-aim-opt]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          if (this.settings.opponent === 'online' && this.onlineRoom && this.isOnlineHost()) {
            this.net.send({ type: 'update_settings', settings: { aimGuide } });
          }
        });
      });

      document.querySelectorAll('[data-felt-opt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const feltTheme = btn.getAttribute('data-felt-opt');
          this.settings.feltTheme = feltTheme;
          this.renderer.setFeltTheme(feltTheme);
          document.querySelectorAll('[data-felt-opt]').forEach((b) => b.classList.remove('active'));
          btn.classList.add('active');
          if (this.settings.opponent === 'online' && this.onlineRoom && this.isOnlineHost()) {
            this.net.send({ type: 'update_settings', settings: { feltTheme } });
          }
        });
      });

      document.getElementById('startMatchBtn').addEventListener('click', () => {
        window.Pool3D.sound.init();
        if (this.settings.opponent === 'online') {
          if (!this.onlineRoom) {
            this.createOnlineRoomUI();
          } else if (this.isOnlineHost()) {
            // Engage Pointer Lock synchronously inside host's click gesture BEFORE WS message roundtrip!
            this.tryEngagePointerLock(true);
            this.net.send({ type: 'start_match' });
          }
          return;
        }
        this.startNewMatch();
        // Engage Pointer Lock synchronously right as offline match starts so cursor NEVER drifts onto Monitor 2!
        this.tryEngagePointerLock();
      });

      document.getElementById('camToggleBtn').addEventListener('click', () => this.toggleCameraViewUI());
      document.getElementById('soundToggleBtn').addEventListener('click', () => this.toggleSoundUI());
      document.getElementById('pauseBtn').addEventListener('click', () => this.togglePause(true));

      // Ergonomic Left Cue Power Slider (Primary shoot control on Smartphones + secondary on PC!)
      const powerPanel = document.getElementById('powerPanelBox');
      const powerTrack = document.getElementById('powerTrack');
      let draggingSlider = false;
      const updateSliderPower = (clientY) => {
        const rect = powerTrack.getBoundingClientRect();
        this.pullPower = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
        this.updatePowerUI();
        this.syncMyOnlineAim();
      };

      const startSliderDrag = (e) => {
        window.Pool3D.sound.init();
        if (this.state !== 'playing' || this.phase !== 'aiming' || !this.canControlActiveTurn()) return;
        e.preventDefault();
        draggingSlider = true;
        try { powerPanel.setPointerCapture(e.pointerId); } catch (_) {}
        updateSliderPower(e.clientY);
      };

      powerPanel.addEventListener('pointerdown', startSliderDrag);
      powerPanel.addEventListener('pointermove', (e) => {
        if (draggingSlider) updateSliderPower(e.clientY);
      });
      const finishSliderDrag = () => {
        if (!draggingSlider) return;
        draggingSlider = false;
        if (this.pullPower >= 0.04 && this.phase === 'aiming' && this.canControlActiveTurn()) {
          this.triggerPlayerShot(this.pullPower);
        } else {
          this.pullPower = 0;
          this.updatePowerUI();
          this.syncMyOnlineAim();
        }
      };
      powerPanel.addEventListener('pointerup', finishSliderDrag);
      powerPanel.addEventListener('pointercancel', finishSliderDrag);

      // Interactive Cue-Ball Spin Widget
      const spinPad = document.getElementById('spinBallPad');
      let draggingSpin = false;
      const updateSpinFromEvent = (e) => {
        const rect = spinPad.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const maxR = rect.width * 0.38;
        let dx = (e.clientX - cx) / maxR;
        let dy = -(e.clientY - cy) / maxR;
        const mag = Math.hypot(dx, dy);
        if (mag > 1) { dx /= mag; dy /= mag; }
        this.spin.x = dx;
        this.spin.y = dy;
        this.updateSpinIndicatorUI();
        this.syncMyOnlineAim();
      };

      spinPad.addEventListener('pointerdown', (e) => {
        if (!this.canControlActiveTurn()) return;
        draggingSpin = true;
        try { spinPad.setPointerCapture(e.pointerId); } catch (_) {}
        updateSpinFromEvent(e);
      });
      spinPad.addEventListener('pointermove', (e) => {
        if (draggingSpin) updateSpinFromEvent(e);
      });
      spinPad.addEventListener('pointerup', () => { draggingSpin = false; });
      spinPad.addEventListener('pointercancel', () => { draggingSpin = false; });

      document.getElementById('resetSpinBtn').addEventListener('click', () => {
        if (!this.canControlActiveTurn()) return;
        this.spin.x = 0;
        this.spin.y = 0;
        this.updateSpinIndicatorUI();
        this.syncMyOnlineAim();
      });

      document.getElementById('resumeGameBtn').addEventListener('click', () => {
        this.togglePause(false);
        this.tryEngagePointerLock();
      });
      document.getElementById('restartGameBtn').addEventListener('click', () => {
        document.getElementById('pauseModal').classList.add('hidden');
        if (this.isOnlineMatch) {
          if (this.isOnlineHost()) {
            this.tryEngagePointerLock(true);
            this.net.send({ type: 'start_match' });
          } else {
            this.showBanner('Только хост комнаты может перезапустить матч', '#f59e0b');
          }
          this.state = 'playing';
        } else {
          this.startNewMatch();
          this.tryEngagePointerLock();
        }
      });
      document.getElementById('backToMenuBtn').addEventListener('click', () => this.returnToMenu());

      document.getElementById('rematchBtn').addEventListener('click', () => {
        if (this.isOnlineMatch) {
          if (this.isOnlineHost()) {
            this.tryEngagePointerLock(true);
            this.net.send({ type: 'start_match' });
          } else {
            this.showBanner('Ожидаем запуска реванша хостом...', '#38bdf8');
          }
          return;
        }
        document.getElementById('gameOverModal').classList.add('hidden');
        this.startNewMatch();
        this.tryEngagePointerLock();
      });
      document.getElementById('overMenuBtn').addEventListener('click', () => this.returnToMenu());
    }

    renderTeamLobbyUI() {
      const container = document.getElementById('teamColumnsGrid');
      const countBadge = document.getElementById('totalPlayersBadge');
      if (!container) return;

      const totalPlayers = this.getTotalLobbyPlayers();
      if (countBadge) {
        countBadge.textContent = `Участников: ${totalPlayers} / 8 • Команд: ${this.lobbyTeamCount}`;
      }

      container.innerHTML = '';

      for (let t = 0; t < this.lobbyTeamCount; t++) {
        const pal = TEAM_PALETTE[t];
        const members = this.lobbyTeams[t];

        const col = document.createElement('div');
        col.className = 'team-lobby-col';
        col.style.setProperty('--tcol', pal.color);

        const head = document.createElement('div');
        head.className = 'team-col-head';
        head.innerHTML = `
          <span class="team-dot" style="background:${pal.color}"></span>
          <strong>${pal.name}</strong>
          <span class="team-cnt">${members.length} чел.</span>
        `;
        col.appendChild(head);

        const list = document.createElement('div');
        list.className = 'team-slots-list';

        members.forEach((slot, mIdx) => {
          const st = SLOT_TYPES.find((s) => s.key === slot.typeKey) || SLOT_TYPES[0];
          const row = document.createElement('div');
          row.className = 'player-slot-row';

          const inp = document.createElement('input');
          inp.type = 'text';
          inp.className = 'slot-name-input';
          inp.maxLength = 16;
          inp.value = slot.name;
          inp.addEventListener('input', () => { slot.name = inp.value; });

          const typeBtn = document.createElement('button');
          typeBtn.type = 'button';
          typeBtn.className = 'slot-type-btn' + (st.isBot ? ' is-bot' : '');
          typeBtn.textContent = st.label;
          typeBtn.addEventListener('click', () => this.cycleLobbySlotType(t, mIdx));

          row.appendChild(inp);
          row.appendChild(typeBtn);

          if (members.length > 1) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'slot-del-btn';
            delBtn.textContent = '✕';
            delBtn.addEventListener('click', () => this.removePlayerFromLobbyTeam(t, mIdx));
            row.appendChild(delBtn);
          }

          list.appendChild(row);
        });

        col.appendChild(list);

        if (totalPlayers < 8 && members.length < 6) {
          const addBtn = document.createElement('button');
          addBtn.type = 'button';
          addBtn.className = 'add-slot-btn';
          addBtn.textContent = '+ Добавить игрока';
          addBtn.addEventListener('click', () => this.addPlayerToLobbyTeam(t));
          col.appendChild(addBtn);
        }

        container.appendChild(col);
      }
    }

    renderBotCards() {
      const grid = document.getElementById('botCardsGrid');
      if (!grid) return;
      grid.innerHTML = '';
      window.Pool3D.AI_BOTS.forEach((bot, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'bot-card' + (idx === this.settings.botIndex ? ' selected' : '');
        btn.style.setProperty('--bot-accent', bot.color);
        const stars = '★'.repeat(bot.stars) + '☆'.repeat(4 - bot.stars);
        btn.innerHTML = `
          <div class="bot-top">
            <div class="bot-badge" style="background:${bot.color}">${bot.avatar}</div>
            <div>
              <div class="bot-name">${bot.name}</div>
              <div class="bot-sub">${bot.title} • <span class="gold">${stars}</span></div>
            </div>
          </div>
          <p class="bot-desc">${bot.desc}</p>
        `;
        btn.addEventListener('click', () => {
          this.settings.botIndex = idx;
          grid.querySelectorAll('.bot-card').forEach((c) => c.classList.remove('selected'));
          btn.classList.add('selected');
        });
        grid.appendChild(btn);
      });
    }

    toggleCameraViewUI() {
      const isTop = this.renderer.toggleTopView();
      const btn = document.getElementById('camToggleBtn');
      btn.textContent = isTop ? '🎥 3D' : '📷 2D';
      btn.classList.toggle('active-cam', isTop);
    }

    toggleSoundUI() {
      const on = window.Pool3D.sound.toggle();
      document.getElementById('soundToggleBtn').textContent = on ? '🔊' : '🔇';
    }

    togglePause(pause) {
      if (pause) {
        this.releasePointerLock();
        if (!this.isOnlineMatch) this.state = 'paused';
        document.getElementById('pauseModal').classList.remove('hidden');
      } else {
        if (!this.isOnlineMatch) this.state = 'playing';
        document.getElementById('pauseModal').classList.add('hidden');
        this.lastTime = performance.now();
      }
      this.updateLockPromptBanner();
    }

    returnToMenu() {
      this.releasePointerLock();
      if (this.isOnlineMatch) {
        if (this.isOnlineHost()) {
          this.net.send({ type: 'return_to_lobby' });
        } else {
          this.leaveOnlineRoomLocal();
        }
      }
      this.isOnlineMatch = false;
      this.state = 'menu';
      document.getElementById('pauseModal').classList.add('hidden');
      document.getElementById('gameOverModal').classList.add('hidden');
      document.getElementById('gameHUD').classList.add('hidden');
      document.getElementById('menuOverlay').classList.remove('hidden');
      this.updateLockPromptBanner();
      this.updateBallInHandConfirmBtn();
    }

    updatePowerUI() {
      const pct = Math.round(this.pullPower * 100);
      document.getElementById('powerFill').style.height = pct + '%';
      document.getElementById('powerHandle').style.top = pct + '%';
      document.getElementById('powerLabel').textContent = pct + '%';
    }

    updateSpinIndicatorUI() {
      const dot = document.getElementById('spinTipDot');
      const offsetX = this.spin.x * 36;
      const offsetY = -this.spin.y * 36;
      dot.style.transform = `translate(calc(-50% + ${offsetX.toFixed(1)}px), calc(-50% + ${offsetY.toFixed(1)}px))`;

      const lbl = document.getElementById('spinTextLabel');
      const parts = [];
      if (this.spin.y > 0.22) parts.push('Накат');
      else if (this.spin.y < -0.22) parts.push('Оттяжка');
      if (this.spin.x > 0.22) parts.push('Прав. винт');
      else if (this.spin.x < -0.22) parts.push('Лев. винт');
      lbl.textContent = parts.length ? parts.join(' + ') : 'Центр';
    }

    // ===================== OFFLINE MATCH FLOW & RULES ENGINE =====================
    startNewMatch() {
      this.isOnlineMatch = false;
      this.setChatVisibility(false);
      this.physics.setPocketProfile(this.settings.pocketSize);
      this.renderer.rebuildPocketGeometry();
      this.renderer.setFeltTheme(this.settings.feltTheme);
      this.buildMatchTeamsFromSettings();

      const rackMode = this.settings.mode === '9ball' ? '9ball' : '8ball';
      this.balls = this.physics.createRack(rackMode);
      this.currentTeamIdx = 0;
      this.groupsAssigned = false;
      this.shotsTaken = 0;
      this.tieBreakActive = false;

      this.isBreakShot = true;
      this.kitchenOnlyPlacement = false;
      this.ballInHand = false;

      this.aimYaw = 0;
      this.renderer.cam.yaw = 0;
      if (!this.renderer.cam.topView) {
        this.renderer.cam.pitch = 0.42;
        this.renderer.cam.dist = 1.88;
      }

      this.pullPower = 0;
      this.spin = { x: 0, y: 0 };
      this.updatePowerUI();
      this.updateSpinIndicatorUI();

      document.getElementById('menuOverlay').classList.add('hidden');
      document.getElementById('gameOverModal').classList.add('hidden');
      document.getElementById('pauseModal').classList.add('hidden');
      document.getElementById('gameHUD').classList.remove('hidden');

      this.state = 'playing';
      this.syncPointerLockUI();
      const team = this.getActiveTeam();
      const shooter = this.getActiveMember();
      this.beginTurn(false, `🎱 Разбой пирамиды! Бьёт: ${shooter.name} (${team.shortName})`);
    }

    executeCueShot(powerNorm) {
      const cueBall = this.balls[0];
      if (!cueBall.active) return;

      const minSpd = 0.48;
      const maxSpd = 8.95;
      const curvedPower = 0.32 * powerNorm + 0.68 * (powerNorm * powerNorm);
      const speed = minSpd + curvedPower * (maxSpd - minSpd);

      const shooter = this.getActiveMember();
      shooter.shots++;

      this.shotLog = {
        firstHitBallId: null,
        pocketedIds: [],
        railHits: 0,
        legalTargetsBefore: this.getLegalTargetIdsForCurrentPlayer(),
        wasBreakShot: this.isBreakShot
      };

      this.physics.strikeCueBall(cueBall, this.aimYaw, speed, this.spin.x, this.spin.y);
      window.Pool3D.sound.playCueStrike(powerNorm);

      this.shotsTaken++;
      this.isBreakShot = false;
      this.kitchenOnlyPlacement = false;
      this.cueStrikeAnim = 1.0;
      this.pullPower = 0;
      this.updatePowerUI();
      this.phase = 'rolling';
      this.updateBallInHandConfirmBtn();
      this.updateHUD();
    }

    onBallHitEvent(a, b, relSpeed) {
      window.Pool3D.sound.playBallCollide(relSpeed);
      if (!this.isOnlineMatch && this.shotLog.firstHitBallId === null) {
        if (a.id === 0) this.shotLog.firstHitBallId = b.id;
        else if (b.id === 0) this.shotLog.firstHitBallId = a.id;
      }
    }

    onRailHitEvent(ball, impactSpeed) {
      if (!this.isOnlineMatch) this.shotLog.railHits++;
      window.Pool3D.sound.playRailBounce(impactSpeed);
    }

    onPocketEvent(ball, pocket) {
      if (!this.isOnlineMatch) {
        this.shotLog.pocketedIds.push(ball.id);
      }
      window.Pool3D.sound.playPocketDrop();

      const team = this.getActiveTeam();
      if (ball.id === 0) {
        const isPyramidSvoyak = this.settings.mode === 'pyramid';
        this.renderer.addFloatingText(
          isPyramidSvoyak ? 'СВОЯК!' : 'БИТОК В ЛУЗЕ!',
          pocket.x * 0.85,
          pocket.y * 0.85,
          0.08,
          isPyramidSvoyak ? '#facc15' : '#ef4444'
        );
      } else {
        this.renderer.addFloatingText(`+Шар №${ball.id}`, pocket.x * 0.85, pocket.y * 0.85, 0.08, team ? team.color : '#facc15');
      }
    }

    respotBall(ballId, preferredX = this.physics.FOOT_SPOT_X) {
      const b = this.balls.find((item) => item.id === ballId);
      if (!b) return;
      b.active = true;
      b.pocketing = false;
      b.pocketAnim = 0;
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      b.z = this.physics.BALL_R;

      for (let step = 0; step < 30; step++) {
        const testX = Math.min(this.physics.HALF_L - this.physics.BALL_R * 1.4, preferredX + step * 0.036);
        let overlap = false;
        for (let i = 0; i < this.balls.length; i++) {
          const other = this.balls[i];
          if (other.id === ballId || !other.active) continue;
          if (Math.hypot(other.x - testX, other.y) < this.physics.BALL_R * 2.08) {
            overlap = true;
            break;
          }
        }
        if (!overlap) {
          b.x = testX;
          b.y = 0;
          return;
        }
      }
      b.x = preferredX;
      b.y = 0;
    }

    advanceTurnOnKeep(extraNote = '', withBallInHand = false, kitchenOnly = false) {
      const team = this.getActiveTeam();
      const prevShooter = this.getActiveMember();
      this.kitchenOnlyPlacement = kitchenOnly;

      if (this.settings.opponent === 'teams' &&
          this.settings.teamRotation === 'scotch' &&
          team.members.length > 1) {
        team.nextMemberIdx = (team.nextMemberIdx + 1) % team.members.length;
        const nextShooter = this.getActiveMember();
        const prefix = extraNote ? `${extraNote} • ` : '';
        this.beginTurn(withBallInHand, `🎯 ${prefix}${team.shortName} продолжают! Бьёт напарник: ${nextShooter.name}`);
      } else {
        const msg = extraNote || `🔥 ${prevShooter.name} (${team.shortName}) продолжает серию!`;
        this.beginTurn(withBallInHand, msg);
      }
    }

    advanceTurnToNextTeam(withBallInHand, foulPrefix = '', kitchenOnly = false) {
      const outgoingTeam = this.getActiveTeam();
      if (outgoingTeam.members.length > 1) {
        outgoingTeam.nextMemberIdx = (outgoingTeam.nextMemberIdx + 1) % outgoingTeam.members.length;
      }
      if (this.teams.length > 1) {
        this.currentTeamIdx = (this.currentTeamIdx + 1) % this.teams.length;
      }
      this.kitchenOnlyPlacement = kitchenOnly;

      const nextTeam = this.getActiveTeam();
      const nextShooter = this.getActiveMember();

      if (withBallInHand) {
        this.beginTurn(true, `${foulPrefix} Биток в руке → ${nextShooter.name} (${nextTeam.shortName})`);
      } else {
        const showHandoff = this.teams.length > 1 || nextTeam.members.length > 1;
        this.beginTurn(false, showHandoff ? `🎱 Переход хода → ${nextShooter.name} (${nextTeam.shortName})` : null);
      }
    }

    evaluateShotOutcome() {
      const meIdx = this.currentTeamIdx;
      const team = this.getActiveTeam();
      const shooter = this.getActiveMember();
      const log = this.shotLog;
      const scratched = log.pocketedIds.includes(0);
      const pocketedObjs = log.pocketedIds.filter((id) => id !== 0);

      this.spin.x = 0;
      this.spin.y = 0;
      this.updateSpinIndicatorUI();

      if (this.settings.mode === 'pyramid') {
        if (log.firstHitBallId === null) {
          window.Pool3D.sound.playFoul();
          if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
          this.advanceTurnToNextTeam(true, 'ФОЛ: Биток не коснулся шаров!', true);
          return;
        }

        const totalScored = pocketedObjs.length + (scratched ? 1 : 0);
        if (totalScored > 0) {
          team.score += totalScored;
          shooter.potted += totalScored;
        }
        if (scratched) {
          this.respotBall(0, this.physics.HEAD_STRING_X);
        }

        const winTarget = this.teams.length === 2 ? 8 : 99;
        const remObjs = this.balls.filter((b) => b.id !== 0 && b.active);

        if ((this.settings.opponent !== 'solo' && team.score >= winTarget) || remObjs.length <= (this.tieBreakActive ? 0 : 1)) {
          if (this.settings.opponent === 'solo') {
            this.endMatch(0, `Пирамида собрана за ${this.shotsTaken} уд.!`);
            return;
          }
          let best = -1;
          this.teams.forEach((t) => { if (t.score > best) best = t.score; });
          const leaders = this.teams.filter((t) => t.score === best);
          if (team.score >= winTarget || leaders.length === 1) {
            const wTeam = team.score >= winTarget ? team : leaders[0];
            this.endMatch(wTeam.id, `${wTeam.name} выиграла партию в Русскую пирамиду (${wTeam.score} шар.)!`);
            return;
          }
          this.tieBreakActive = true;
          if (remObjs.length === 0) this.respotBall(8, this.physics.FOOT_SPOT_X);
          this.advanceTurnOnKeep('⚖ Контрольный шар за победу!', scratched, scratched);
          return;
        }

        if (totalScored > 0 || this.settings.opponent === 'solo') {
          const note = scratched ? `СВОЯК! +${totalScored}` : (totalScored > 0 ? `+${totalScored} шар.` : '');
          this.advanceTurnOnKeep(note, scratched, scratched);
        } else {
          this.advanceTurnToNextTeam(false);
        }
        return;
      }

      if (this.settings.mode === 'free') {
        if (scratched) {
          window.Pool3D.sound.playFoul();
          this.respotBall(0, this.physics.HEAD_STRING_X);
          pocketedObjs.forEach((id) => this.respotBall(id, this.physics.FOOT_SPOT_X));
          this.advanceTurnToNextTeam(true, 'ФОЛ: Биток в лузе!');
          return;
        }
        if (log.firstHitBallId === null) {
          window.Pool3D.sound.playFoul();
          this.advanceTurnToNextTeam(true, 'ФОЛ: Промах мимо шаров!');
          return;
        }
        if (pocketedObjs.length > 0) {
          team.score += pocketedObjs.length;
          shooter.potted += pocketedObjs.length;
        }

        const remainingObjs = this.balls.filter((b) => b.id !== 0 && b.active);
        if (remainingObjs.length === 0) {
          if (this.settings.opponent === 'solo') {
            this.endMatch(0, `Все 15 шаров забиты за ${this.shotsTaken} уд.!`);
            return;
          }
          let bestScore = -1;
          this.teams.forEach((t) => { if (t.score > bestScore) bestScore = t.score; });
          const leaders = this.teams.filter((t) => t.score === bestScore);
          if (leaders.length === 1) {
            this.endMatch(leaders[0].id, `${leaders[0].name} побеждает по очкам (${bestScore})!`);
            return;
          }
          this.tieBreakActive = true;
          this.respotBall(8, this.physics.FOOT_SPOT_X);
          this.advanceTurnOnKeep('⚖ Ничья по очкам! Золотой шар №8 решает победу');
          return;
        }

        if (pocketedObjs.length > 0 || this.settings.opponent === 'solo') {
          this.advanceTurnOnKeep(pocketedObjs.length > 0 ? `+${pocketedObjs.length} очк.` : '');
        } else {
          this.advanceTurnToNextTeam(false);
        }
        return;
      }

      if (this.settings.mode === '9ball') {
        const mustHitId = log.legalTargetsBefore[0];
        let foulReason = null;
        if (scratched) foulReason = 'ФОЛ: Биток упал в лузу!';
        else if (log.firstHitBallId === null) foulReason = 'ФОЛ: Промах мимо шаров!';
        else if (log.firstHitBallId !== mustHitId) foulReason = `ФОЛ: Нужно было бить шар №${mustHitId}!`;

        if (pocketedObjs.includes(9)) {
          if (!foulReason) {
            team.score += pocketedObjs.length;
            shooter.potted += pocketedObjs.length;
            this.endMatch(meIdx, `${shooter.name} (${team.name}) забил 9-й шар по правилам!`);
            return;
          }
          this.respotBall(9, this.physics.FOOT_SPOT_X);
        }
        if (foulReason) {
          window.Pool3D.sound.playFoul();
          if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
          this.advanceTurnToNextTeam(true, foulReason);
          return;
        }
        if (pocketedObjs.length > 0) {
          team.score += pocketedObjs.length;
          shooter.potted += pocketedObjs.length;
          this.advanceTurnOnKeep();
        } else {
          this.advanceTurnToNextTeam(false);
        }
        return;
      }

      const oppIdx = 1 - meIdx;
      const pocketed8 = pocketedObjs.includes(8);
      const wasShootingAt8 = log.legalTargetsBefore.length === 1 && log.legalTargetsBefore[0] === 8;

      if (pocketed8 && log.wasBreakShot) {
        this.respotBall(8, this.physics.FOOT_SPOT_X);
        if (scratched) {
          window.Pool3D.sound.playFoul();
          this.respotBall(0, this.physics.HEAD_STRING_X);
          this.advanceTurnToNextTeam(true, '8-ка выставлена, биток в лузе — фол!');
          return;
        }
      } else if (pocketed8) {
        if (!wasShootingAt8) {
          this.endMatch(oppIdx, `${shooter.name} (${team.shortName}) досрочно забил восьмёрку!`);
          return;
        }
        if (scratched || log.firstHitBallId !== 8) {
          this.endMatch(oppIdx, `Фол на решающей восьмёрке (${shooter.name})!`);
          return;
        }
        shooter.potted++;
        team.score++;
        this.endMatch(meIdx, `${shooter.name} принёс победу команде «${team.shortName}», забив шар №8!`);
        return;
      }

      let foulReason = null;
      if (scratched) foulReason = 'ФОЛ: Биток упал в лузу!';
      else if (log.firstHitBallId === null) foulReason = 'ФОЛ: Биток не коснулся шаров!';
      else if (!log.wasBreakShot && !log.legalTargetsBefore.includes(log.firstHitBallId)) {
        foulReason = log.firstHitBallId === 8
          ? 'ФОЛ: Преждевременный удар по восьмёрке!'
          : 'ФОЛ: Касание чужого шара первым!';
      }

      if (foulReason) {
        window.Pool3D.sound.playFoul();
        if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
        this.advanceTurnToNextTeam(true, foulReason);
        return;
      }

      const pockSolids = pocketedObjs.filter((id) => id >= 1 && id <= 7);
      const pockStripes = pocketedObjs.filter((id) => id >= 9 && id <= 15);
      let groupAnnouncement = '';

      if (!this.groupsAssigned && !log.wasBreakShot && (pockSolids.length > 0 || pockStripes.length > 0)) {
        let myGroup = 'solids';
        if (pockStripes.length > 0 && pockSolids.length === 0) myGroup = 'stripes';
        else if (pockSolids.length > 0 && pockStripes.length > 0) {
          myGroup = log.firstHitBallId >= 9 ? 'stripes' : 'solids';
        }
        this.groupsAssigned = true;
        this.teams[meIdx].group = myGroup;
        if (this.teams[oppIdx]) this.teams[oppIdx].group = myGroup === 'solids' ? 'stripes' : 'solids';
        groupAnnouncement = `${team.shortName} играют ${myGroup === 'solids' ? 'СПЛОШНЫЕ (1–7)' : 'ПОЛОСАТЫЕ (9–15)'}`;
      }

      const legalPottedCount = !this.groupsAssigned
        ? (pockSolids.length + pockStripes.length)
        : (team.group === 'solids' ? pockSolids.length : pockStripes.length);

      if (legalPottedCount > 0) {
        shooter.potted += legalPottedCount;
        team.score += legalPottedCount;
        this.advanceTurnOnKeep(groupAnnouncement);
      } else {
        this.advanceTurnToNextTeam(false);
      }
    }

    beginTurn(withBallInHand, bannerMsg) {
      this.ballInHand = !!withBallInHand;
      const team = this.getActiveTeam();
      const member = this.getActiveMember();

      if (member.isBot) {
        this.botAI.setProfile(window.Pool3D.AI_BOTS[member.botIndex] || window.Pool3D.AI_BOTS[1]);
        this.phase = 'bot_turn';
        if (bannerMsg) this.showBanner(bannerMsg, team.color);
        this.botAI.startTurn(this);
      } else {
        if (this.ballInHand) {
          this.phase = 'ball_in_hand';
          const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
          this.cuePlacementValid = this.physics.isCuePlacementValid(
            this.balls, this.balls[0].x, this.balls[0].y, kitchenReq
          );
          this.showBanner(
            bannerMsg || `Биток в руке — ${member.name} (${team.shortName})`,
            team.color
          );
        } else {
          this.phase = 'aiming';
          this.autoAlignCueToBestTarget();
          if (bannerMsg) this.showBanner(bannerMsg, team.color);
        }
      }
      this.updateBallInHandConfirmBtn();
      this.updateHUD();
    }

    endMatch(winnerTeamIdx, reason) {
      this.releasePointerLock();
      this.state = 'over';
      this.updateLockPromptBanner();
      this.updateBallInHandConfirmBtn();

      const winTeam = this.teams[winnerTeamIdx] || this.teams[0];
      const hasHumanWinner = winTeam.members.some((m) => !m.isBot);
      window.Pool3D.sound.playWin(hasHumanWinner);

      const title = document.getElementById('overTitle');
      const sub = document.getElementById('overSubtitle');
      const leaderboard = document.getElementById('overLeaderboard');

      if (!this.isOnlineMatch && this.settings.opponent === 'solo') {
        title.textContent = '🏆 Тренировка завершена!';
        title.style.color = '#22c55e';
      } else if (!this.isOnlineMatch && this.settings.opponent === 'bot') {
        title.textContent = winnerTeamIdx === 0 ? '🏆 ПОБЕДА!' : 'Поражение в партии';
        title.style.color = winnerTeamIdx === 0 ? '#22c55e' : '#f87171';
      } else {
        title.textContent = `🏆 Победила ${winTeam.name}!`;
        title.style.color = winTeam.color;
      }

      sub.textContent = reason;

      const rematchBtn = document.getElementById('rematchBtn');
      if (this.isOnlineMatch && !this.isOnlineHost()) {
        rematchBtn.textContent = '⏳ Ожидание реванша от хоста';
      } else {
        rematchBtn.textContent = '🎱 Реванш этими же составами';
      }

      if (leaderboard) {
        const allPlayers = [];
        this.teams.forEach((t) => {
          t.members.forEach((m) => {
            allPlayers.push({
              name: m.name,
              isBot: m.isBot,
              shots: m.shots,
              potted: m.potted,
              teamName: t.shortName,
              teamColor: t.color,
              isWinnerTeam: t.id === winTeam.id
            });
          });
        });

        allPlayers.sort((a, b) => (b.potted - a.potted) || (Number(b.isWinnerTeam) - Number(a.isWinnerTeam)) || (a.shots - b.shots));

        leaderboard.innerHTML = allPlayers.map((p, idx) => {
          const isMvp = idx === 0 && p.potted > 0 && allPlayers.length > 1;
          return `
            <div class="lb-row ${p.isWinnerTeam ? 'win-row' : ''}">
              <span class="lb-dot" style="background:${p.teamColor}"></span>
              <span class="lb-name">${p.isBot ? '🤖' : '🧑'} <strong>${p.name}</strong> <small>(${p.teamName})</small></span>
              ${isMvp ? '<span class="mvp-tag">⭐ MVP</span>' : ''}
              <span class="lb-stat">Шаров: <strong>${p.potted}</strong> • Уд: ${p.shots}</span>
            </div>
          `;
        }).join('');
      }

      document.getElementById('gameOverModal').classList.remove('hidden');
      this.updateHUD();
    }

    showBanner(text, color = '#38bdf8') {
      const el = document.getElementById('toastBanner');
      el.textContent = text;
      el.style.borderColor = color;
      el.classList.remove('show');
      void el.offsetWidth;
      el.classList.add('show');
    }

    // ===================== DYNAMIC MULTI-TEAM SCOREBOARD HUD =====================
    buildMiniBallsHTML(ballIds) {
      return ballIds.map((id) => {
        const b = this.balls.find((item) => item.id === id);
        const alive = b && b.active;
        const cls = 'mini-ball' + (id >= 9 ? ' stripe' : '') + (!alive ? ' pocketed' : '');
        const col = window.Pool3D.BALL_COLORS[id];
        return `<span class="${cls}" style="--bcol:${col}">${id}</span>`;
      }).join('');
    }

    updateHUD() {
      const board = document.getElementById('teamsScoreboard');
      if (!board || !this.teams.length) return;

      const activeTeam = this.getActiveTeam();
      const activeMember = this.getActiveMember();

      const pingTxt = (this.isOnlineMatch && this.net.latencyMs) ? ` • ${this.net.latencyMs}мс` : '';
      let modeTitle = this.isOnlineMatch
        ? `${this.onlineRoom ? this.onlineRoom.code : 'ONLINE'}${pingTxt}`
        : '8-BALL';
      if (!this.isOnlineMatch) {
        if (this.settings.mode === '9ball') modeTitle = '9-BALL';
        else if (this.settings.mode === 'pyramid') modeTitle = 'РУС. ПИРАМИДА';
        else if (this.settings.mode === 'free') modeTitle = this.tieBreakActive ? 'ЗОЛОТОЙ ШАР!' : 'СВОБОДНЫЙ';
      }

      let statusText;
      if (this.phase === 'rolling') {
        statusText = 'Движение...';
      } else if (this.isOnlineMatch && this.canControlActiveTurn()) {
        statusText = this.phase === 'ball_in_hand' ? '🔔 ВАША РУКА' : '🔔 ВАШ УДАР!';
      } else if (this.phase === 'ball_in_hand') {
        statusText = `Рука: ${activeMember.name}`;
      } else if (activeMember.isBot) {
        statusText = `🤖 ${activeMember.name}`;
      } else {
        statusText = `🎱 ${activeMember.name}`;
      }

      const cardsHTML = this.teams.map((t, tIdx) => {
        const isTurn = tIdx === this.currentTeamIdx;
        let groupText = '';
        let rackHTML = '';

        if (this.settings.mode === '8ball') {
          if (!this.groupsAssigned) {
            groupText = 'Откр.';
            rackHTML = this.buildMiniBallsHTML(tIdx === 0 ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15]);
          } else {
            const ids = t.group === 'solids' ? [1, 2, 3, 4, 5, 6, 7] : [9, 10, 11, 12, 13, 14, 15];
            const rem = ids.filter((id) => {
              const b = this.balls.find((x) => x.id === id);
              return b && b.active;
            });
            groupText = rem.length === 0 ? '№8!' : (t.group === 'solids' ? '1–7' : '9–15');
            rackHTML = this.buildMiniBallsHTML(rem.length === 0 ? [8] : ids);
          }
        } else if (this.settings.mode === '9ball') {
          const legal = this.getLegalTargetIdsForCurrentPlayer();
          groupText = `${t.score} • Цель №${legal[0] || 9}`;
        } else if (this.settings.mode === 'pyramid') {
          groupText = this.teams.length === 2 ? `${t.score}/8` : `${t.score}`;
        } else {
          groupText = `${t.score} очк.`;
        }

        const rosterHTML = t.members.map((m, mIdx) => {
          const isShooter = isTurn && mIdx === t.nextMemberIdx;
          const isNextOnTeam = !isTurn && mIdx === t.nextMemberIdx && t.members.length > 1;
          const isMe = this.isOnlineMatch && !m.isBot && m.token === this.net.token;
          const offlineClass = (this.isOnlineMatch && !m.isBot && m.connected === false) ? ' offline' : '';
          const cls = 'roster-pill' +
            (isShooter ? ' active-shooter' : '') +
            (isNextOnTeam ? ' next-up' : '') +
            offlineClass;
          const icon = isShooter ? '🎱' : (m.isBot ? '🤖' : '🧑');
          return `<span class="${cls}" title="Ударов: ${m.shots}, Забито: ${m.potted}">${icon} ${m.name}${isMe ? '★' : ''}</span>`;
        }).join('');

        return `
          <div class="team-hud-card ${isTurn ? 'active-turn' : ''}" style="--tcol:${t.color}">
            <div class="team-hud-top">
              <span class="team-crest" style="background:${t.color}">${t.shortName[0]}</span>
              <span class="p-name">${t.shortName}</span>
              <span class="p-group">${groupText}</span>
            </div>
            ${rackHTML ? `<div class="balls-rack">${rackHTML}</div>` : ''}
            <div class="team-roster-strip">${rosterHTML}</div>
          </div>
        `;
      });

      const midIndex = Math.ceil(cardsHTML.length / 2);
      const centerHTML = `
        <div class="match-center">
          <div class="mode-badge">${modeTitle}</div>
          <div class="turn-status" style="color:${activeTeam.color}">${statusText}</div>
        </div>
      `;
      cardsHTML.splice(midIndex, 0, centerHTML);
      board.innerHTML = cardsHTML.join('');
    }

    // ===================== MAIN LOOP =====================
    stepSimulation(dt) {
      if (this.cueStrikeAnim > 0) {
        this.cueStrikeAnim = Math.max(0, this.cueStrikeAnim - dt * 7.5);
      }

      if (this.state === 'playing') {
        if (this.isOnlineMatch) {
          if (this.remoteAimTarget && !this.canControlActiveTurn() && this.phase !== 'rolling') {
            const tgt = this.remoteAimTarget;
            let diff = tgt.yaw - this.aimYaw;
            while (diff > Math.PI) diff -= Math.PI * 2;
            while (diff < -Math.PI) diff += Math.PI * 2;
            const blend = Math.min(1, dt * 18);
            this.aimYaw += diff * blend;
            this.pullPower += (tgt.pullPower - this.pullPower) * blend;
            this.spin.x += (tgt.spinX - this.spin.x) * blend;
            this.spin.y += (tgt.spinY - this.spin.y) * blend;
            this.updatePowerUI();
            this.updateSpinIndicatorUI();
          }

          if (this.phase === 'rolling') {
            this.onlinePhysAccum += dt;
            while (this.onlinePhysAccum >= FIXED_DT) {
              this.onlinePhysAccum -= FIXED_DT;
              if (this.physics.areBallsMoving(this.balls)) {
                this.physics.step(this.balls, FIXED_DT, {
                  onBallHit: (a, b, spd) => this.onBallHitEvent(a, b, spd),
                  onRailHit: (b, spd) => this.onRailHitEvent(b, spd),
                  onPocket: (b, pk) => this.onPocketEvent(b, pk)
                });
              }
            }
          }
        } else {
          if (this.phase === 'bot_turn') {
            this.botAI.update(dt, this);
          } else if (this.phase === 'rolling') {
            this.physics.step(this.balls, dt, {
              onBallHit: (a, b, spd) => this.onBallHitEvent(a, b, spd),
              onRailHit: (b, spd) => this.onRailHitEvent(b, spd),
              onPocket: (b, pk) => this.onPocketEvent(b, pk)
            });

            if (!this.physics.areBallsMoving(this.balls) && this.cueStrikeAnim <= 0) {
              this.evaluateShotOutcome();
            }
          }
        }
      }

      this.renderer.updateCamera(this, dt);
    }

    loop(now) {
      const rawDt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;

      let rem = rawDt;
      while (rem > 0.0001) {
        const chunk = Math.min(0.016, rem);
        this.stepSimulation(chunk);
        rem -= chunk;
      }

      this.renderer.render(this);
      requestAnimationFrame((t) => this.loop(t));
    }
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.Pool3D.game = new BilliardsGame();
  });
})();
