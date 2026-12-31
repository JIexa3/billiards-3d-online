'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const { BilliardPhysics, POCKET_PROFILES } = require('./js/physics.js');
const { AI_BOTS, PoolBotAI } = require('./js/bots.js');
const { ChessGame, CHESS_BOTS, chooseBestMove } = require('./js/chess-engine.js');
const { DurakGame, DURAK_BOT_NAMES, chooseBotAction } = require('./js/durak-engine.js');

const PORT = parseInt(process.env.PORT || '3000', 10);
const PUBLIC_DIR = __dirname;
const FIXED_DT = 1 / 60;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

const TEAM_PALETTE = [
  { id: 0, name: 'Команда «Синие»',   shortName: 'Синие',   color: '#38bdf8', rgba: [0.22, 0.74, 0.97, 1] },
  { id: 1, name: 'Команда «Золотые»', shortName: 'Золотые', color: '#f59e0b', rgba: [0.96, 0.62, 0.04, 1] },
  { id: 2, name: 'Команда «Изумруд»', shortName: 'Изумруд', color: '#10b981', rgba: [0.06, 0.73, 0.51, 1] },
  { id: 3, name: 'Команда «Рубин»',   shortName: 'Рубин',   color: '#f43f5e', rgba: [0.96, 0.25, 0.37, 1] }
];

const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 50; attempt++) {
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += chars[Math.floor(Math.random() * chars.length)];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
}

function cleanText(str, maxLen = 18) {
  return String(str || '').replace(/[\r\n\t<>]/g, '').trim().slice(0, maxLen);
}

// ============================================================================
// 1. BILLIARDS 3D — DETERMINISTIC LOCKSTEP ROOM (UP TO 8 PLAYERS)
// ============================================================================
class OnlinePoolRoom {
  constructor(code, hostToken, hostName, isPublic = true) {
    this.gameType = 'billiards';
    this.code = code;
    this.hostToken = hostToken;
    this.isPublic = !!isPublic;
    this.status = 'lobby';
    this.createdAt = Date.now();
    this.lastHumanActivity = Date.now();

    this.settings = {
      mode: '8ball',
      pocketSize: 'american',
      teamCount: 2,
      teamRotation: 'scotch',
      aimGuide: 'standard',
      feltTheme: 'green',
      turnTimerSec: 60
    };

    this.lobbyTeams = [[], [], [], []];
    this.nextSlotId = 1;
    this.clients = new Map();

    this.physics = new BilliardPhysics(this.settings.pocketSize);
    this.botAI = new PoolBotAI(AI_BOTS[1]);
    this.balls = this.physics.createRack('8ball');
    this.teams = [];
    this.currentTeamIdx = 0;
    this.groupsAssigned = false;
    this.shotsTaken = 0;
    this.tieBreakActive = false;
    this.isBreakShot = true;
    this.kitchenOnlyPlacement = false;
    this.ballInHand = false;
    this.phase = 'aiming';

    this.aimYaw = 0;
    this.pullPower = 0;
    this.spin = { x: 0, y: 0 };
    this.turnTimeLeft = 0;
    this.rollTimer = null;

    this.shotLog = {
      firstHitBallId: null,
      pocketedIds: [],
      railHits: 0,
      legalTargetsBefore: [],
      wasBreakShot: false
    };

    this.lastMatchSummary = null;
  }

  clearRollTimer() {
    if (this.rollTimer) {
      clearTimeout(this.rollTimer);
      this.rollTimer = null;
    }
  }

  getTotalLobbySlots() {
    let total = 0;
    for (let t = 0; t < this.settings.teamCount; t++) {
      total += this.lobbyTeams[t].length;
    }
    return total;
  }

  getMaxPlayers() {
    return 8;
  }

  getConnectedHumanCount() {
    return this.clients.size;
  }

  getHostName() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return info.name;
    }
    return 'Игрок';
  }

  getPublicRoomSummary() {
    const modeNames = { '8ball': '8-Ball', '9ball': '9-Ball', pyramid: 'Русская пирамида', free: 'Свободный' };
    const pockNames = { american: 'Амер. лузы', tournament: 'Турнирные', russian: 'Рус. узкие лузы' };
    return {
      code: this.code,
      gameType: 'billiards',
      hostName: this.getHostName(),
      mode: this.settings.mode,
      pocketSize: this.settings.pocketSize,
      teamCount: this.settings.teamCount,
      players: this.getTotalLobbySlots(),
      maxPlayers: 8,
      summary: `${modeNames[this.settings.mode] || '8-Ball'} • ${pockNames[this.settings.pocketSize] || 'Амер. лузы'}`
    };
  }

  hasReconnectToken(token) {
    return !!(this.findLobbySlotByToken(token) || this.findMatchMemberByToken(token));
  }

  findLobbySlotByToken(token) {
    for (let t = 0; t < 4; t++) {
      for (let i = 0; i < this.lobbyTeams[t].length; i++) {
        const slot = this.lobbyTeams[t][i];
        if (!slot.isBot && slot.token === token) {
          return { teamIdx: t, slotIdx: i, slot };
        }
      }
    }
    return null;
  }

  findMatchMemberByToken(token) {
    for (let t = 0; t < this.teams.length; t++) {
      const team = this.teams[t];
      for (let m = 0; m < team.members.length; m++) {
        const mem = team.members[m];
        if (!mem.isBot && mem.token === token) {
          return { teamIdx: t, memberIdx: m, member: mem };
        }
      }
    }
    return null;
  }

  addOrReconnectClient(ws, token, rawName) {
    const name = cleanText(rawName, 16) || 'Игрок';
    this.lastHumanActivity = Date.now();

    for (const [oldWs, info] of this.clients.entries()) {
      if (info.token === token && oldWs !== ws) {
        this.clients.delete(oldWs);
        try { oldWs.close(); } catch (_) {}
      }
    }
    this.clients.set(ws, { token, name });

    const existingLobby = this.findLobbySlotByToken(token);
    if (existingLobby) {
      existingLobby.slot.connected = true;
      existingLobby.slot.name = name;
    } else if (this.status === 'lobby' && this.getTotalLobbySlots() < 8) {
      let bestTeam = 0;
      let minLen = Infinity;
      for (let t = 0; t < this.settings.teamCount; t++) {
        if (this.lobbyTeams[t].length < minLen) {
          minLen = this.lobbyTeams[t].length;
          bestTeam = t;
        }
      }
      this.lobbyTeams[bestTeam].push({
        slotId: this.nextSlotId++,
        isBot: false,
        token,
        name,
        connected: true
      });
    }

    const existingMatch = this.findMatchMemberByToken(token);
    if (existingMatch) {
      existingMatch.member.connected = true;
      existingMatch.member.name = name;
    }

    this.ensureValidHost();
  }

  removeClient(ws) {
    const info = this.clients.get(ws);
    this.clients.delete(ws);
    this.lastHumanActivity = Date.now();
    if (!info) return;

    for (const other of this.clients.values()) {
      if (other.token === info.token) return;
    }

    const lobbyEntry = this.findLobbySlotByToken(info.token);
    if (lobbyEntry) {
      if (this.status === 'lobby') {
        this.lobbyTeams[lobbyEntry.teamIdx].splice(lobbyEntry.slotIdx, 1);
      } else {
        lobbyEntry.slot.connected = false;
      }
    }

    const matchEntry = this.findMatchMemberByToken(info.token);
    if (matchEntry) {
      matchEntry.member.connected = false;
    }

    this.ensureValidHost();
    this.broadcastRoomState();
  }

  ensureValidHost() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return;
    }
    const first = this.clients.values().next().value;
    if (first) this.hostToken = first.token;
  }

  switchClientTeam(token, targetTeamIdx) {
    if (this.status !== 'lobby') return;
    const tIdx = Math.max(0, Math.min(this.settings.teamCount - 1, parseInt(targetTeamIdx, 10) || 0));
    const found = this.findLobbySlotByToken(token);
    if (!found) {
      if (this.getTotalLobbySlots() >= 8) return;
      let name = 'Игрок';
      for (const info of this.clients.values()) {
        if (info.token === token) name = info.name;
      }
      this.lobbyTeams[tIdx].push({
        slotId: this.nextSlotId++,
        isBot: false,
        token,
        name,
        connected: true
      });
    } else if (found.teamIdx !== tIdx) {
      const [slot] = this.lobbyTeams[found.teamIdx].splice(found.slotIdx, 1);
      this.lobbyTeams[tIdx].push(slot);
    }
    this.broadcastRoomState();
  }

  addBotToTeam(token, teamIdx, botIndex = 1) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    if (this.getTotalLobbySlots() >= 8) return;
    const tIdx = Math.max(0, Math.min(this.settings.teamCount - 1, parseInt(teamIdx, 10) || 0));
    const bIdx = Math.max(0, Math.min(AI_BOTS.length - 1, parseInt(botIndex, 10) || 1));
    const prof = AI_BOTS[bIdx];

    this.lobbyTeams[tIdx].push({
      slotId: this.nextSlotId++,
      isBot: true,
      botIndex: bIdx,
      name: `${prof.shortName} ★${prof.stars}`,
      connected: true
    });
    this.broadcastRoomState();
  }

  removeLobbySlot(token, slotId) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    for (let t = 0; t < 4; t++) {
      const idx = this.lobbyTeams[t].findIndex((s) => s.slotId === slotId);
      if (idx !== -1) {
        const slot = this.lobbyTeams[t][idx];
        if (!slot.isBot && slot.token === this.hostToken) return;
        this.lobbyTeams[t].splice(idx, 1);
        this.broadcastRoomState();
        return;
      }
    }
  }

  updateSettings(token, patch) {
    if (token !== this.hostToken || this.status !== 'lobby') return;

    if (patch.mode && ['8ball', '9ball', 'free', 'pyramid'].includes(patch.mode)) {
      this.settings.mode = patch.mode;
      if (patch.mode === '8ball' && this.settings.teamCount > 2) {
        this.rebalanceTeamCount(2);
      }
      if (patch.mode === 'pyramid' && !patch.pocketSize) {
        this.settings.pocketSize = 'russian';
        this.physics.setPocketProfile('russian');
      }
    }

    if (patch.pocketSize && POCKET_PROFILES[patch.pocketSize]) {
      this.settings.pocketSize = patch.pocketSize;
      this.physics.setPocketProfile(patch.pocketSize);
    }

    if (patch.teamCount !== undefined) {
      const tc = Math.max(2, Math.min(4, parseInt(patch.teamCount, 10) || 2));
      if (tc > 2 && this.settings.mode === '8ball') {
        this.settings.mode = 'free';
      }
      this.rebalanceTeamCount(tc);
    }

    if (patch.teamRotation && ['scotch', 'streak'].includes(patch.teamRotation)) {
      this.settings.teamRotation = patch.teamRotation;
    }
    if (patch.aimGuide && ['full', 'standard', 'short'].includes(patch.aimGuide)) {
      this.settings.aimGuide = patch.aimGuide;
    }
    if (patch.feltTheme && ['green', 'blue', 'red'].includes(patch.feltTheme)) {
      this.settings.feltTheme = patch.feltTheme;
    }
    if (patch.turnTimerSec !== undefined && [0, 45, 60].includes(patch.turnTimerSec)) {
      this.settings.turnTimerSec = patch.turnTimerSec;
    }
    if (patch.isPublic !== undefined) {
      this.isPublic = !!patch.isPublic;
    }

    this.broadcastRoomState();
  }

  rebalanceTeamCount(newCount) {
    const oldCount = this.settings.teamCount;
    this.settings.teamCount = newCount;
    if (newCount < oldCount) {
      const overflow = [];
      for (let t = newCount; t < 4; t++) {
        while (this.lobbyTeams[t].length > 0) {
          overflow.push(this.lobbyTeams[t].shift());
        }
      }
      overflow.forEach((slot, idx) => {
        if (this.getTotalLobbySlots() < 8) {
          this.lobbyTeams[idx % newCount].push(slot);
        }
      });
    }
  }

  returnToLobby(token) {
    if (token !== this.hostToken) return;
    this.clearRollTimer();
    this.status = 'lobby';
    for (let t = 0; t < 4; t++) {
      this.lobbyTeams[t] = this.lobbyTeams[t].filter((s) => s.isBot || s.connected);
    }
    this.broadcastRoomState();
  }

  startMatch(token) {
    if (token !== this.hostToken) return;
    this.clearRollTimer();
    this.physics.setPocketProfile(this.settings.pocketSize);

    const count = this.settings.mode === '8ball' ? 2 : this.settings.teamCount;

    let populatedTeams = 0;
    for (let t = 0; t < count; t++) {
      if (this.lobbyTeams[t].length > 0) populatedTeams++;
    }
    if (populatedTeams < 2) {
      for (let t = 0; t < count && populatedTeams < 2; t++) {
        if (this.lobbyTeams[t].length === 0) {
          const prof = AI_BOTS[1];
          this.lobbyTeams[t].push({
            slotId: this.nextSlotId++,
            isBot: true,
            botIndex: 1,
            name: `${prof.shortName} ★${prof.stars}`,
            connected: true
          });
          populatedTeams++;
        }
      }
    }

    this.teams = [];
    for (let t = 0; t < count; t++) {
      if (this.lobbyTeams[t].length === 0) continue;
      const pal = TEAM_PALETTE[t];
      const members = this.lobbyTeams[t].map((s) => ({
        slotId: s.slotId,
        name: s.name,
        isBot: s.isBot,
        botIndex: s.botIndex || 0,
        token: s.token || null,
        connected: s.connected !== false,
        shots: 0,
        potted: 0
      }));
      this.teams.push({
        id: this.teams.length,
        paletteId: t,
        name: pal.name,
        shortName: pal.shortName,
        color: pal.color,
        rgba: pal.rgba,
        group: null,
        score: 0,
        nextMemberIdx: 0,
        members
      });
    }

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
    this.pullPower = 0;
    this.spin = { x: 0, y: 0 };
    this.status = 'playing';
    this.lastMatchSummary = null;

    const team = this.getActiveTeam();
    const shooter = this.getActiveMember();
    this.beginTurn(false, `🎱 Матч начался! Разбивает: ${shooter.name} (${team.shortName})`);
    this.broadcast({
      type: 'match_started',
      room: this.serializeRoomState(),
      game: this.serializeGameState(`🎱 Разбивает: ${shooter.name} (${team.shortName})`)
    });
  }

  getActiveTeam() {
    return this.teams[this.currentTeamIdx] || this.teams[0];
  }

  getActiveMember() {
    const team = this.getActiveTeam();
    return team.members[team.nextMemberIdx] || team.members[0];
  }

  canTokenControlTurn(token) {
    if (this.status !== 'playing') return false;
    if (this.phase !== 'aiming' && this.phase !== 'ball_in_hand') return false;
    const team = this.getActiveTeam();
    const shooter = this.getActiveMember();
    if (shooter.isBot) return false;
    if (shooter.token === token) return true;
    if (!shooter.connected) {
      const isTeammate = team.members.some((m) => !m.isBot && m.connected && m.token === token);
      if (isTeammate || token === this.hostToken) return true;
    }
    return false;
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

  handleAimSync(ws, token, msg) {
    if (!this.canTokenControlTurn(token)) return;

    if (typeof msg.yaw === 'number' && isFinite(msg.yaw)) {
      this.aimYaw = msg.yaw;
    }
    if (typeof msg.pullPower === 'number' && isFinite(msg.pullPower)) {
      this.pullPower = Math.max(0, Math.min(1, msg.pullPower));
    }
    if (typeof msg.spinX === 'number' && typeof msg.spinY === 'number') {
      let sx = msg.spinX, sy = msg.spinY;
      const mag = Math.hypot(sx, sy);
      if (mag > 1) { sx /= mag; sy /= mag; }
      this.spin.x = sx;
      this.spin.y = sy;
    }

    let cueValid = true;
    const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
    if (this.phase === 'ball_in_hand' && typeof msg.cueX === 'number' && typeof msg.cueY === 'number') {
      const R = this.physics.BALL_R;
      const maxX = kitchenReq ? (this.physics.HEAD_STRING_X - 0.003) : (this.physics.HALF_L - R - 0.005);
      const minX = -this.physics.HALF_L + R + 0.005;
      const maxY = this.physics.HALF_W - R - 0.005;
      const cx = Math.max(minX, Math.min(maxX, msg.cueX));
      const cy = Math.max(-maxY, Math.min(maxY, msg.cueY));
      this.balls[0].x = cx;
      this.balls[0].y = cy;
      this.balls[0].z = R;
      this.balls[0].active = true;
      cueValid = this.physics.isCuePlacementValid(this.balls, cx, cy, kitchenReq);
    }

    this.broadcastExcept(ws, {
      type: 'remote_aim',
      yaw: this.aimYaw,
      pullPower: this.pullPower,
      spinX: this.spin.x,
      spinY: this.spin.y,
      cueX: this.balls[0].x,
      cueY: this.balls[0].y,
      cueValid
    });
  }

  handlePlaceCue(token, x, y) {
    if (!this.canTokenControlTurn(token) || this.phase !== 'ball_in_hand') return;
    if (typeof x !== 'number' || typeof y !== 'number' || !isFinite(x) || !isFinite(y)) return;

    const R = this.physics.BALL_R;
    const kitchenReq = this.isBreakShot || this.kitchenOnlyPlacement;
    const maxX = kitchenReq ? (this.physics.HEAD_STRING_X - 0.003) : (this.physics.HALF_L - R - 0.005);
    const minX = -this.physics.HALF_L + R + 0.005;
    const maxY = this.physics.HALF_W - R - 0.005;
    const cx = Math.max(minX, Math.min(maxX, x));
    const cy = Math.max(-maxY, Math.min(maxY, y));

    if (!this.physics.isCuePlacementValid(this.balls, cx, cy, kitchenReq)) {
      return;
    }

    this.balls[0].x = cx;
    this.balls[0].y = cy;
    this.balls[0].z = R;
    this.balls[0].active = true;
    this.ballInHand = false;
    this.kitchenOnlyPlacement = false;
    this.phase = 'aiming';

    this.broadcast({
      type: 'cue_placed',
      x: cx,
      y: cy,
      yaw: this.aimYaw
    });
  }

  handlePlayerShoot(token, msg) {
    if (!this.canTokenControlTurn(token) || this.phase !== 'aiming') return;

    if (typeof msg.yaw === 'number' && isFinite(msg.yaw)) this.aimYaw = msg.yaw;
    if (typeof msg.spinX === 'number' && typeof msg.spinY === 'number') {
      let sx = msg.spinX, sy = msg.spinY;
      const mag = Math.hypot(sx, sy);
      if (mag > 1) { sx /= mag; sy /= mag; }
      this.spin.x = sx;
      this.spin.y = sy;
    }
    const power = Math.max(0.035, Math.min(1, Number(msg.power) || 0.35));
    this.executeCueShot(power);
  }

  executeCueShot(powerNorm) {
    const cueBall = this.balls[0];
    if (!cueBall.active) return;

    this.clearRollTimer();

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

    this.shotsTaken++;
    this.isBreakShot = false;
    this.kitchenOnlyPlacement = false;
    this.pullPower = 0;
    this.phase = 'rolling';

    const initialBalls = this.serializeBalls(true);
    initialBalls.forEach((sb, idx) => {
      const b = this.balls[idx];
      b.x = sb.x; b.y = sb.y; b.z = sb.z;
      b.vx = sb.vx; b.vy = sb.vy;
      b.wx = sb.wx; b.wy = sb.wy; b.wz = sb.wz;
    });

    this.broadcast({
      type: 'shot_started',
      yaw: this.aimYaw,
      power: powerNorm,
      spinX: this.spin.x,
      spinY: this.spin.y,
      shotsTaken: this.shotsTaken,
      pocketSize: this.settings.pocketSize,
      balls: initialBalls
    });

    let steps = 0;
    const maxSteps = 960;
    while (this.physics.areBallsMoving(this.balls) && steps < maxSteps) {
      this.physics.step(this.balls, FIXED_DT, {
        onBallHit: (a, b) => {
          if (this.shotLog.firstHitBallId === null) {
            if (a.id === 0) this.shotLog.firstHitBallId = b.id;
            else if (b.id === 0) this.shotLog.firstHitBallId = a.id;
          }
        },
        onRailHit: () => {
          this.shotLog.railHits++;
        },
        onPocket: (b) => {
          this.shotLog.pocketedIds.push(b.id);
        }
      });
      steps++;
    }

    this.balls.forEach((b) => {
      b.vx = b.vy = b.wx = b.wy = b.wz = 0;
      if (b.pocketing) {
        b.pocketing = false;
        b.active = false;
      }
    });

    const rollDurationMs = Math.max(180, Math.round(steps * FIXED_DT * 1000));
    this.rollTimer = setTimeout(() => {
      this.rollTimer = null;
      if (this.status === 'playing' && this.phase === 'rolling') {
        this.evaluateShotOutcome();
      }
    }, rollDurationMs + 80);
  }

  stepSlowTick(dt) {
    if (this.status !== 'playing' || this.phase === 'rolling') return;

    if (this.phase === 'bot_turn') {
      this.botAI.update(dt, this);
      if (this.phase === 'bot_turn') {
        this.broadcast({
          type: 'remote_aim',
          yaw: this.aimYaw,
          pullPower: this.pullPower,
          spinX: this.spin.x,
          spinY: this.spin.y,
          cueX: this.balls[0].x,
          cueY: this.balls[0].y,
          cueValid: true
        });
      }
      return;
    }

    if (this.phase === 'aiming' || this.phase === 'ball_in_hand') {
      if (this.settings.turnTimerSec > 0 && this.turnTimeLeft > 0) {
        this.turnTimeLeft -= dt;
        if (this.turnTimeLeft <= 0) {
          this.advanceTurnToNextTeam(true, '⏰ Время на удар истекло!');
          this.broadcast({
            type: 'turn_resolved',
            foul: true,
            game: this.serializeGameState(this.lastBannerMsg)
          });
        }
      }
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

    if (this.settings.teamRotation === 'scotch' && team.members.length > 1) {
      team.nextMemberIdx = (team.nextMemberIdx + 1) % team.members.length;
      const nextShooter = this.getActiveMember();
      const prefix = extraNote ? `${extraNote} • ` : '';
      this.beginTurn(withBallInHand, `🎯 ${prefix}${team.shortName} продолжают! Бьёт: ${nextShooter.name}`);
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
      this.beginTurn(false, `🎱 Переход хода → ${nextShooter.name} (${nextTeam.shortName})`);
    }
  }

  beginTurn(withBallInHand, bannerMsg) {
    this.ballInHand = !!withBallInHand;
    this.lastBannerMsg = bannerMsg || null;
    this.turnTimeLeft = this.settings.turnTimerSec || 0;

    const member = this.getActiveMember();
    if (member.isBot) {
      this.botAI.setProfile(AI_BOTS[member.botIndex] || AI_BOTS[1]);
      this.phase = 'bot_turn';
      this.botAI.startTurn(this);
    } else {
      this.phase = this.ballInHand ? 'ball_in_hand' : 'aiming';
      if (!this.ballInHand) {
        this.autoAlignCue();
      }
    }
  }

  autoAlignCue() {
    const cue = this.balls[0];
    if (this.isBreakShot) {
      this.aimYaw = Math.atan2(0 - cue.y, this.physics.FOOT_SPOT_X - cue.x);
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

  evaluateShotOutcome() {
    const meIdx = this.currentTeamIdx;
    const team = this.getActiveTeam();
    const shooter = this.getActiveMember();
    const log = this.shotLog;
    const scratched = log.pocketedIds.includes(0);
    const pocketedObjs = log.pocketedIds.filter((id) => id !== 0);
    let wasFoul = false;

    this.spin = { x: 0, y: 0 };

    if (this.settings.mode === 'pyramid') {
      if (log.firstHitBallId === null) {
        wasFoul = true;
        if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
        this.advanceTurnToNextTeam(true, 'ФОЛ: Биток не коснулся шаров!', true);
      } else {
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

        if (team.score >= winTarget || remObjs.length <= (this.tieBreakActive ? 0 : 1)) {
          let best = -1;
          this.teams.forEach((t) => { if (t.score > best) best = t.score; });
          const leaders = this.teams.filter((t) => t.score === best);
          if (team.score >= winTarget || leaders.length === 1) {
            const wTeam = team.score >= winTarget ? team : leaders[0];
            this.finishOnlineMatch(wTeam.id, `${wTeam.name} выиграла партию в Русскую пирамиду (${wTeam.score} шар.)!`);
            return;
          }
          this.tieBreakActive = true;
          if (remObjs.length === 0) this.respotBall(8, this.physics.FOOT_SPOT_X);
          this.advanceTurnOnKeep('⚖ Контрольный шар за победу!', scratched, scratched);
        } else if (totalScored > 0) {
          const note = scratched ? `СВОЯК! +${totalScored}` : `+${totalScored} шар.`;
          this.advanceTurnOnKeep(note, scratched, scratched);
        } else {
          this.advanceTurnToNextTeam(false);
        }
      }

      this.broadcast({
        type: 'turn_resolved',
        foul: wasFoul,
        game: this.serializeGameState(this.lastBannerMsg)
      });
      return;
    }

    if (this.settings.mode === 'free') {
      if (scratched) {
        wasFoul = true;
        this.respotBall(0, this.physics.HEAD_STRING_X);
        pocketedObjs.forEach((id) => this.respotBall(id, this.physics.FOOT_SPOT_X));
        this.advanceTurnToNextTeam(true, 'ФОЛ: Биток в лузе!');
      } else if (log.firstHitBallId === null) {
        wasFoul = true;
        this.advanceTurnToNextTeam(true, 'ФОЛ: Промах мимо шаров!');
      } else {
        if (pocketedObjs.length > 0) {
          team.score += pocketedObjs.length;
          shooter.potted += pocketedObjs.length;
        }
        const rem = this.balls.filter((b) => b.id !== 0 && b.active);
        if (rem.length === 0) {
          let best = -1;
          this.teams.forEach((t) => { if (t.score > best) best = t.score; });
          const leaders = this.teams.filter((t) => t.score === best);
          if (leaders.length === 1) {
            this.finishOnlineMatch(leaders[0].id, `${leaders[0].name} побеждает по очкам (${best})!`);
            return;
          }
          this.tieBreakActive = true;
          this.respotBall(8, this.physics.FOOT_SPOT_X);
          this.advanceTurnOnKeep('⚖ Ничья! Золотой шар №8 решает победу');
        } else if (pocketedObjs.length > 0) {
          this.advanceTurnOnKeep(`+${pocketedObjs.length} очк.`);
        } else {
          this.advanceTurnToNextTeam(false);
        }
      }
    } else if (this.settings.mode === '9ball') {
      const mustHitId = log.legalTargetsBefore[0];
      let foulReason = null;
      if (scratched) foulReason = 'ФОЛ: Биток упал в лузу!';
      else if (log.firstHitBallId === null) foulReason = 'ФОЛ: Промах мимо шаров!';
      else if (log.firstHitBallId !== mustHitId) foulReason = `ФОЛ: Нужно было бить шар №${mustHitId}!`;

      if (pocketedObjs.includes(9)) {
        if (!foulReason) {
          team.score += pocketedObjs.length;
          shooter.potted += pocketedObjs.length;
          this.finishOnlineMatch(meIdx, `${shooter.name} (${team.name}) забил 9-й шар по правилам!`);
          return;
        }
        this.respotBall(9, this.physics.FOOT_SPOT_X);
      }

      if (foulReason) {
        wasFoul = true;
        if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
        this.advanceTurnToNextTeam(true, foulReason);
      } else if (pocketedObjs.length > 0) {
        team.score += pocketedObjs.length;
        shooter.potted += pocketedObjs.length;
        this.advanceTurnOnKeep();
      } else {
        this.advanceTurnToNextTeam(false);
      }
    } else {
      const oppIdx = 1 - meIdx;
      const pocketed8 = pocketedObjs.includes(8);
      const wasShootingAt8 = log.legalTargetsBefore.length === 1 && log.legalTargetsBefore[0] === 8;

      if (pocketed8 && log.wasBreakShot) {
        this.respotBall(8, this.physics.FOOT_SPOT_X);
        if (scratched) {
          wasFoul = true;
          this.respotBall(0, this.physics.HEAD_STRING_X);
          this.advanceTurnToNextTeam(true, '8-ка выставлена, биток в лузе — фол!');
          this.broadcast({ type: 'turn_resolved', foul: true, game: this.serializeGameState(this.lastBannerMsg) });
          return;
        }
      } else if (pocketed8) {
        if (!wasShootingAt8) {
          this.finishOnlineMatch(oppIdx, `${shooter.name} (${team.shortName}) досрочно забил восьмёрку!`);
          return;
        }
        if (scratched || log.firstHitBallId !== 8) {
          this.finishOnlineMatch(oppIdx, `Фол на решающей восьмёрке (${shooter.name})!`);
          return;
        }
        shooter.potted++;
        team.score++;
        this.finishOnlineMatch(meIdx, `${shooter.name} принёс победу команде «${team.shortName}», забив шар №8!`);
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
        wasFoul = true;
        if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
        this.advanceTurnToNextTeam(true, foulReason);
      } else {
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
          if (this.teams[oppIdx]) {
            this.teams[oppIdx].group = myGroup === 'solids' ? 'stripes' : 'solids';
          }
          const rusGrp = myGroup === 'solids' ? 'СПЛОШНЫЕ (1–7)' : 'ПОЛОСАТЫЕ (9–15)';
          groupAnnouncement = `${team.shortName} играют ${rusGrp}`;
        }

        const legalCount = !this.groupsAssigned
          ? (pockSolids.length + pockStripes.length)
          : (team.group === 'solids' ? pockSolids.length : pockStripes.length);

        if (legalCount > 0) {
          shooter.potted += legalCount;
          team.score += legalCount;
          this.advanceTurnOnKeep(groupAnnouncement);
        } else {
          this.advanceTurnToNextTeam(false);
        }
      }
    }

    this.broadcast({
      type: 'turn_resolved',
      foul: wasFoul,
      game: this.serializeGameState(this.lastBannerMsg)
    });
  }

  finishOnlineMatch(winnerTeamIdx, reason) {
    this.clearRollTimer();
    this.status = 'over';
    this.lastMatchSummary = { winnerTeamIdx, reason };
    this.broadcast({
      type: 'match_over',
      winnerTeamIdx,
      reason,
      game: this.serializeGameState(reason)
    });
  }

  serializeBalls(includeRot = true) {
    return this.balls.map((b) => {
      const obj = {
        id: b.id,
        x: Number(b.x.toFixed(5)),
        y: Number(b.y.toFixed(5)),
        z: Number(b.z.toFixed(5)),
        vx: Number(b.vx.toFixed(4)),
        vy: Number(b.vy.toFixed(4)),
        wx: Number(b.wx.toFixed(3)),
        wy: Number(b.wy.toFixed(3)),
        wz: Number(b.wz.toFixed(3)),
        active: b.active,
        pocketing: b.pocketing
      };
      if (includeRot) {
        obj.rot = b.rot.map((v) => Number(v.toFixed(4)));
      }
      return obj;
    });
  }

  serializeRoomState() {
    return {
      code: this.code,
      gameType: 'billiards',
      hostToken: this.hostToken,
      isPublic: this.isPublic,
      status: this.status,
      settings: this.settings,
      connectedCount: this.clients.size,
      lobbyTeams: this.lobbyTeams.slice(0, this.settings.teamCount).map((slots, idx) => ({
        teamIdx: idx,
        name: TEAM_PALETTE[idx].name,
        shortName: TEAM_PALETTE[idx].shortName,
        color: TEAM_PALETTE[idx].color,
        slots: slots.map((s) => ({
          slotId: s.slotId,
          name: s.name,
          isBot: s.isBot,
          botIndex: s.botIndex || 0,
          isHost: !s.isBot && s.token === this.hostToken,
          token: s.token || null,
          connected: s.connected !== false
        }))
      }))
    };
  }

  serializeGameState(bannerMsg = null) {
    return {
      status: this.status,
      phase: this.phase,
      settings: this.settings,
      currentTeamIdx: this.currentTeamIdx,
      groupsAssigned: this.groupsAssigned,
      shotsTaken: this.shotsTaken,
      tieBreakActive: this.tieBreakActive,
      isBreakShot: this.isBreakShot,
      kitchenOnlyPlacement: this.kitchenOnlyPlacement,
      ballInHand: this.ballInHand,
      aimYaw: this.aimYaw,
      pullPower: this.pullPower,
      spin: this.spin,
      turnTimeLeft: Math.ceil(this.turnTimeLeft),
      bannerMsg,
      lastMatchSummary: this.lastMatchSummary,
      teams: this.teams.map((t) => ({
        id: t.id,
        name: t.name,
        shortName: t.shortName,
        color: t.color,
        rgba: t.rgba,
        group: t.group,
        score: t.score,
        nextMemberIdx: t.nextMemberIdx,
        members: t.members.map((m) => ({
          slotId: m.slotId,
          name: m.name,
          isBot: m.isBot,
          botIndex: m.botIndex,
          token: m.token,
          connected: m.connected,
          shots: m.shots,
          potted: m.potted
        }))
      })),
      balls: this.serializeBalls(true)
    };
  }

  serializeGameForClient(_token) {
    return this.status !== 'lobby' ? this.serializeGameState(null) : null;
  }

  sendTo(ws, payload) {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.clients.keys()) {
      if (ws.readyState === 1) ws.send(raw);
    }
  }

  broadcastExcept(skipWs, payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.clients.keys()) {
      if (ws !== skipWs && ws.readyState === 1) ws.send(raw);
    }
  }

  broadcastRoomState() {
    this.broadcast({
      type: 'room_state',
      room: this.serializeRoomState()
    });
  }
}

// ============================================================================
// 2. CHESS FIDE — AUTHORITATIVE MULTIPLAYER & SPECTATOR ROOM
// ============================================================================
class OnlineChessRoom {
  constructor(code, hostToken, hostName, isPublic = true) {
    this.gameType = 'chess';
    this.code = code;
    this.hostToken = hostToken;
    this.isPublic = !!isPublic;
    this.status = 'lobby'; // 'lobby' | 'playing' | 'over'
    this.createdAt = Date.now();
    this.lastHumanActivity = Date.now();

    this.settings = {
      baseSec: 600,
      incSec: 0,
      hostColorPref: 'w'
    };

    this.clients = new Map(); // ws -> { token, name }
    this.players = [];        // up to 2: [{ slotId, token, name, isBot, botLevel, connected }]
    this.nextSlotId = 1;

    this.chess = new ChessGame();
    this.whitePlayer = null;
    this.blackPlayer = null;
    this.clocks = { w: 600, b: 600 };
    this.drawOfferedBy = null;
    this.botTimer = null;
  }

  clearRollTimer() {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  getConnectedHumanCount() {
    return this.clients.size;
  }

  getTotalLobbySlots() {
    return this.players.length;
  }

  getMaxPlayers() {
    // Allow spectators even when 2 seats are taken!
    return 16;
  }

  getHostName() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return info.name;
    }
    return this.players[0] ? this.players[0].name : 'Шахматист';
  }

  getPublicRoomSummary() {
    const tc = this.settings.baseSec > 0
      ? `${Math.round(this.settings.baseSec / 60)}+${this.settings.incSec}`
      : 'Без часов';
    return {
      code: this.code,
      gameType: 'chess',
      hostName: this.getHostName(),
      players: Math.min(2, this.players.length),
      maxPlayers: 2,
      summary: `ФИДЕ • Таймер ${tc}`
    };
  }

  hasReconnectToken(token) {
    return this.players.some((p) => !p.isBot && p.token === token);
  }

  addOrReconnectClient(ws, token, rawName) {
    const name = cleanText(rawName, 16) || 'Шахматист';
    this.lastHumanActivity = Date.now();

    for (const [oldWs, info] of this.clients.entries()) {
      if (info.token === token && oldWs !== ws) {
        this.clients.delete(oldWs);
        try { oldWs.close(); } catch (_) {}
      }
    }
    this.clients.set(ws, { token, name });

    const existing = this.players.find((p) => !p.isBot && p.token === token);
    if (existing) {
      existing.connected = true;
      existing.name = name;
    } else if (this.status === 'lobby') {
      // If Seat 2 was a placeholder bot and a real friend joins, replace the bot!
      const botIdx = this.players.findIndex((p) => p.isBot);
      if (this.players.length < 2) {
        this.players.push({ slotId: this.nextSlotId++, token, name, isBot: false, connected: true });
      } else if (botIdx !== -1) {
        this.players[botIdx] = { slotId: this.nextSlotId++, token, name, isBot: false, connected: true };
      }
    }

    if (this.whitePlayer && this.whitePlayer.token === token) this.whitePlayer.name = name;
    if (this.blackPlayer && this.blackPlayer.token === token) this.blackPlayer.name = name;

    this.ensureValidHost();
  }

  removeClient(ws) {
    const info = this.clients.get(ws);
    this.clients.delete(ws);
    this.lastHumanActivity = Date.now();
    if (!info) return;

    for (const other of this.clients.values()) {
      if (other.token === info.token) return;
    }

    const idx = this.players.findIndex((p) => !p.isBot && p.token === info.token);
    if (idx !== -1) {
      if (this.status === 'lobby') {
        this.players.splice(idx, 1);
      } else {
        this.players[idx].connected = false;
      }
    }

    this.ensureValidHost();
    this.broadcastRoomState();
  }

  ensureValidHost() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return;
    }
    const first = this.clients.values().next().value;
    if (first) this.hostToken = first.token;
  }

  addBot(token, botLevel = 1) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    if (this.players.length >= 2) return;
    const lvl = Math.max(0, Math.min(CHESS_BOTS.length - 1, parseInt(botLevel, 10) || 1));
    const prof = CHESS_BOTS[lvl];
    this.players.push({
      slotId: this.nextSlotId++,
      token: null,
      name: `${prof.shortName} ★${prof.stars}`,
      isBot: true,
      botLevel: lvl,
      connected: true
    });
    this.broadcastRoomState();
  }

  updateSettings(token, patch) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    if (typeof patch.baseSec === 'number' && [0, 180, 300, 600, 900].includes(patch.baseSec)) {
      this.settings.baseSec = patch.baseSec;
    }
    if (typeof patch.incSec === 'number' && [0, 2, 5, 10].includes(patch.incSec)) {
      this.settings.incSec = patch.incSec;
    }
    if (patch.hostColorPref && ['w', 'b', 'random'].includes(patch.hostColorPref)) {
      this.settings.hostColorPref = patch.hostColorPref;
    }
    this.broadcastRoomState();
  }

  startMatch(token, swapColors = false) {
    if (!swapColors && token !== this.hostToken) return;
    this.clearRollTimer();

    if (this.players.length < 2) {
      this.addBot(this.hostToken, 1);
    }

    if (swapColors && this.whitePlayer && this.blackPlayer) {
      const tmp = this.whitePlayer;
      this.whitePlayer = this.blackPlayer;
      this.blackPlayer = tmp;
    } else {
      const hostSeat = this.players[0];
      const oppSeat = this.players[1];
      const pref = this.settings.hostColorPref;
      const hostIsWhite = pref === 'random' ? (Math.random() < 0.5) : (pref !== 'b');
      this.whitePlayer = hostIsWhite ? hostSeat : oppSeat;
      this.blackPlayer = hostIsWhite ? oppSeat : hostSeat;
    }

    this.chess.reset();
    this.clocks = { w: this.settings.baseSec, b: this.settings.baseSec };
    this.drawOfferedBy = null;
    this.status = 'playing';

    this.broadcast({
      type: 'chess_started',
      room: this.serializeRoomState(),
      game: this.serializeGameState()
    });

    this.maybeScheduleBotMove();
  }

  getColorForToken(token) {
    if (this.whitePlayer && !this.whitePlayer.isBot && this.whitePlayer.token === token) return 'w';
    if (this.blackPlayer && !this.blackPlayer.isBot && this.blackPlayer.token === token) return 'b';
    return null;
  }

  handleChessMove(token, from, to, promotion) {
    if (this.status !== 'playing') return;
    const myColor = this.getColorForToken(token);
    if (!myColor || myColor !== this.chess.turn) return;

    const rec = this.chess.makeMove(Number(from), Number(to), promotion || null);
    if (!rec) return;

    if (this.settings.baseSec > 0 && this.chess.status === 'playing') {
      this.clocks[myColor] += this.settings.incSec;
    }
    this.drawOfferedBy = null;

    if (this.chess.status !== 'playing') {
      this.status = 'over';
    }

    this.broadcast({
      type: 'chess_state',
      game: this.serializeGameState()
    });

    this.maybeScheduleBotMove();
  }

  maybeScheduleBotMove() {
    if (this.status !== 'playing' || this.chess.status !== 'playing') return;
    const activePlayer = this.chess.turn === 'w' ? this.whitePlayer : this.blackPlayer;
    if (!activePlayer || !activePlayer.isBot) return;

    this.clearRollTimer();
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.status !== 'playing' || this.chess.status !== 'playing') return;
      const move = chooseBestMove(this.chess, activePlayer.botLevel || 1);
      if (!move) return;
      const movingColor = this.chess.turn;
      this.chess.makeMove(move.from, move.to, move.promotion || null);
      if (this.settings.baseSec > 0 && this.chess.status === 'playing') {
        this.clocks[movingColor] += this.settings.incSec;
      }
      if (this.chess.status !== 'playing') {
        this.status = 'over';
      }
      this.broadcast({
        type: 'chess_state',
        game: this.serializeGameState()
      });
    }, 320);
  }

  handleOfferDraw(token) {
    if (this.status !== 'playing') return;
    const col = this.getColorForToken(token);
    if (!col) return;
    const opp = col === 'w' ? this.blackPlayer : this.whitePlayer;
    if (opp && opp.isBot) return;
    this.drawOfferedBy = col;
    this.broadcast({ type: 'chess_state', game: this.serializeGameState() });
  }

  handleRespondDraw(token, accept) {
    if (this.status !== 'playing' || !this.drawOfferedBy) return;
    const col = this.getColorForToken(token);
    if (!col || col === this.drawOfferedBy) return;
    this.drawOfferedBy = null;
    if (accept) {
      this.chess.agreeDraw();
      this.status = 'over';
    }
    this.broadcast({ type: 'chess_state', game: this.serializeGameState() });
  }

  handleResign(token) {
    if (this.status !== 'playing') return;
    const col = this.getColorForToken(token);
    if (!col) return;
    this.chess.resign(col);
    this.status = 'over';
    this.broadcast({ type: 'chess_state', game: this.serializeGameState() });
  }

  handleRematch(token) {
    if (this.status !== 'over') return;
    const col = this.getColorForToken(token);
    if (!col && token !== this.hostToken) return;
    this.startMatch(this.hostToken, true);
  }

  stepSlowTick(dt) {
    if (this.status !== 'playing' || this.chess.status !== 'playing') return;
    if (this.settings.baseSec <= 0 || this.chess.moveHistory.length === 0) return;

    const turn = this.chess.turn;
    this.clocks[turn] = Math.max(0, this.clocks[turn] - dt);
    if (this.clocks[turn] <= 0) {
      this.chess.flagTimeout(turn);
      this.status = 'over';
      this.broadcast({ type: 'chess_state', game: this.serializeGameState() });
    }
  }

  serializeRoomState() {
    const seatedHumans = this.players.filter((p) => !p.isBot && p.connected).length;
    return {
      code: this.code,
      gameType: 'chess',
      hostToken: this.hostToken,
      isPublic: this.isPublic,
      status: this.status,
      settings: this.settings,
      players: this.players,
      spectatorsCount: Math.max(0, this.clients.size - seatedHumans)
    };
  }

  serializeGameState() {
    const base = this.chess.serialize();
    base.baseSec = this.settings.baseSec;
    base.incSec = this.settings.incSec;
    base.clocks = {
      w: Math.max(0, Number(this.clocks.w.toFixed(1))),
      b: Math.max(0, Number(this.clocks.b.toFixed(1)))
    };
    base.whitePlayer = this.whitePlayer;
    base.blackPlayer = this.blackPlayer;
    base.drawOfferedBy = this.drawOfferedBy;
    return base;
  }

  serializeGameForClient(_token) {
    return this.status !== 'lobby' ? this.serializeGameState() : null;
  }

  sendTo(ws, payload) {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.clients.keys()) {
      if (ws.readyState === 1) ws.send(raw);
    }
  }

  broadcastRoomState() {
    this.broadcast({ type: 'room_state', room: this.serializeRoomState() });
  }
}

// ============================================================================
// 3. DURAK CARD GAME — ANTI-CHEAT MULTIPLAYER ROOM (2 TO 6 PLAYERS & 2x2)
// ============================================================================
class OnlineDurakRoom {
  constructor(code, hostToken, hostName, isPublic = true) {
    this.gameType = 'durak';
    this.code = code;
    this.hostToken = hostToken;
    this.isPublic = !!isPublic;
    this.status = 'lobby';
    this.createdAt = Date.now();
    this.lastHumanActivity = Date.now();

    this.settings = {
      variant: 'podkidnoy',
      deckSize: 36,
      playerCount: 2,
      teamMode: false
    };

    this.clients = new Map(); // ws -> { token, name }
    this.seats = [];          // up to 6: [{ slotId, token, name, isBot, connected }]
    this.nextSlotId = 1;

    this.durak = new DurakGame(this.settings);
    this.botTimer = null;
  }

  clearRollTimer() {
    if (this.botTimer) {
      clearTimeout(this.botTimer);
      this.botTimer = null;
    }
  }

  getConnectedHumanCount() {
    return this.clients.size;
  }

  getTotalLobbySlots() {
    return this.seats.length;
  }

  getMaxPlayers() {
    return 6;
  }

  getHostName() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return info.name;
    }
    return this.seats[0] ? this.seats[0].name : 'Игрок';
  }

  getPublicRoomSummary() {
    const vName = this.settings.variant === 'perevodnoy' ? 'Переводной' : 'Подкидной';
    const tName = this.settings.teamMode ? ' • 2×2' : '';
    return {
      code: this.code,
      gameType: 'durak',
      hostName: this.getHostName(),
      players: this.seats.length,
      maxPlayers: Math.max(this.seats.length, this.settings.playerCount || 6),
      summary: `${vName} • ${this.settings.deckSize} карт${tName}`
    };
  }

  hasReconnectToken(token) {
    return this.seats.some((s) => !s.isBot && s.token === token);
  }

  addOrReconnectClient(ws, token, rawName) {
    const name = cleanText(rawName, 16) || 'Игрок';
    this.lastHumanActivity = Date.now();

    for (const [oldWs, info] of this.clients.entries()) {
      if (info.token === token && oldWs !== ws) {
        this.clients.delete(oldWs);
        try { oldWs.close(); } catch (_) {}
      }
    }
    this.clients.set(ws, { token, name });

    const existing = this.seats.find((s) => !s.isBot && s.token === token);
    if (existing) {
      existing.connected = true;
      existing.name = name;
      if (this.durak && this.durak.players) {
        const dp = this.durak.players.find((p) => p.token === token);
        if (dp) {
          dp.connected = true;
          dp.name = name;
        }
      }
    } else if (this.status === 'lobby' && this.seats.length < 6) {
      this.seats.push({
        slotId: this.nextSlotId++,
        token,
        name,
        isBot: false,
        connected: true
      });
    }

    this.ensureValidHost();
  }

  removeClient(ws) {
    const info = this.clients.get(ws);
    this.clients.delete(ws);
    this.lastHumanActivity = Date.now();
    if (!info) return;

    for (const other of this.clients.values()) {
      if (other.token === info.token) return;
    }

    const idx = this.seats.findIndex((s) => !s.isBot && s.token === info.token);
    if (idx !== -1) {
      if (this.status === 'lobby') {
        this.seats.splice(idx, 1);
      } else {
        this.seats[idx].connected = false;
      }
    }

    this.ensureValidHost();
    this.broadcastRoomState();
  }

  ensureValidHost() {
    for (const info of this.clients.values()) {
      if (info.token === this.hostToken) return;
    }
    const first = this.clients.values().next().value;
    if (first) this.hostToken = first.token;
  }

  addBot(token) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    if (this.seats.length >= 6) return;
    const bName = DURAK_BOT_NAMES[this.seats.length % DURAK_BOT_NAMES.length];
    this.seats.push({
      slotId: this.nextSlotId++,
      token: null,
      name: bName,
      isBot: true,
      connected: true
    });
    this.broadcastRoomState();
  }

  removeLobbySlot(token, slotId) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    const idx = this.seats.findIndex((s) => s.slotId === slotId);
    if (idx !== -1) {
      if (!this.seats[idx].isBot && this.seats[idx].token === this.hostToken) return;
      this.seats.splice(idx, 1);
      this.broadcastRoomState();
    }
  }

  updateSettings(token, patch) {
    if (token !== this.hostToken || this.status !== 'lobby') return;
    if (patch.variant && ['podkidnoy', 'perevodnoy'].includes(patch.variant)) {
      this.settings.variant = patch.variant;
    }
    if (patch.deckSize && [36, 52].includes(Number(patch.deckSize))) {
      this.settings.deckSize = Number(patch.deckSize);
    }
    if (patch.playerCount !== undefined) {
      this.settings.playerCount = Math.max(2, Math.min(6, parseInt(patch.playerCount, 10) || 2));
    }
    if (patch.teamMode !== undefined) {
      this.settings.teamMode = !!patch.teamMode;
      if (this.settings.teamMode) this.settings.playerCount = 4;
    }
    this.broadcastRoomState();
  }

  startMatch(token) {
    if (token !== this.hostToken && this.status === 'lobby') return;
    this.clearRollTimer();

    const targetCount = this.settings.teamMode
      ? 4
      : Math.max(2, Math.min(6, Math.max(this.seats.length, this.settings.playerCount || 2)));

    while (this.seats.length < targetCount) {
      const bName = DURAK_BOT_NAMES[this.seats.length % DURAK_BOT_NAMES.length];
      this.seats.push({
        slotId: this.nextSlotId++,
        token: null,
        name: bName,
        isBot: true,
        connected: true
      });
    }

    const activeSeats = this.seats.slice(0, targetCount);
    this.durak.configure(this.settings);
    this.durak.startRound(activeSeats);
    this.status = 'playing';

    this.broadcastPersonalizedState('durak_started');
    this.maybeScheduleDurakBot();
  }

  findSeatIdxByToken(token) {
    if (!this.durak || !this.durak.players) return -1;
    return this.durak.players.findIndex((p) => !p.isBot && p.token === token);
  }

  handleDurakAction(ws, token, msg) {
    if (this.status !== 'playing' || this.durak.status !== 'playing') return;
    const seatIdx = this.findSeatIdxByToken(token);
    if (seatIdx === -1) return;

    let res = { ok: false, error: 'Неизвестное действие' };
    if (msg.action === 'attack') res = this.durak.playAttack(seatIdx, msg.cardId);
    else if (msg.action === 'defend') res = this.durak.playDefense(seatIdx, msg.cardId, msg.pairIdx);
    else if (msg.action === 'transfer') res = this.durak.playTransfer(seatIdx, msg.cardId);
    else if (msg.action === 'take') res = this.durak.declareTake(seatIdx);
    else if (msg.action === 'pass') res = this.durak.passOrBito(seatIdx);

    if (!res.ok) {
      this.sendTo(ws, { type: 'error_msg', message: res.error || 'Недопустимый ход' });
      return;
    }

    if (this.durak.status === 'over') {
      this.status = 'over';
    }

    this.broadcastPersonalizedState('durak_state');
    this.maybeScheduleDurakBot();
  }

  maybeScheduleDurakBot() {
    if (this.status !== 'playing' || this.durak.status !== 'playing') return;

    // 1. If bout is in its visual "Бито / Беру" review showcase, hold cards on table before clearing!
    if (this.durak.pendingResolution) {
      const waitMs = this.durak.resolutionDelayMs || 2400;
      this.clearRollTimer();
      this.botTimer = setTimeout(() => {
        this.botTimer = null;
        if (this.status !== 'playing' || !this.durak.pendingResolution) return;
        this.durak.finalizeBoutResolution();
        if (this.durak.status === 'over') {
          this.status = 'over';
        }
        this.broadcastPersonalizedState('durak_state');
        this.maybeScheduleDurakBot();
      }, waitMs);
      return;
    }

    // 2. Otherwise schedule next AI Bot move if applicable
    const nextAct = chooseBotAction(this.durak);
    if (!nextAct) return;

    const delayMs = nextAct.type === 'pass' ? 1150 : 760;
    this.clearRollTimer();
    this.botTimer = setTimeout(() => {
      this.botTimer = null;
      if (this.status !== 'playing' || this.durak.status !== 'playing' || this.durak.pendingResolution) return;
      const act = chooseBotAction(this.durak);
      if (!act) return;

      if (act.type === 'attack') this.durak.playAttack(act.seatIdx, act.cardId);
      else if (act.type === 'defend') this.durak.playDefense(act.seatIdx, act.cardId, act.pairIdx);
      else if (act.type === 'transfer') this.durak.playTransfer(act.seatIdx, act.cardId);
      else if (act.type === 'take') this.durak.declareTake(act.seatIdx);
      else if (act.type === 'pass') this.durak.passOrBito(act.seatIdx);

      if (this.durak.status === 'over') {
        this.status = 'over';
      }

      this.broadcastPersonalizedState('durak_state');
      this.maybeScheduleDurakBot();
    }, delayMs);
  }

  stepSlowTick(_dt) {
    // Durak uses event-driven timers (`maybeScheduleDurakBot`), 0 idle CPU!
  }

  serializeRoomState() {
    return {
      code: this.code,
      gameType: 'durak',
      hostToken: this.hostToken,
      isPublic: this.isPublic,
      status: this.status,
      settings: this.settings,
      seats: this.seats
    };
  }

  serializeGameForClient(token) {
    if (this.status === 'lobby') return null;
    const seatIdx = this.findSeatIdxByToken(token);
    return this.durak.serializeForSeat(seatIdx);
  }

  broadcastPersonalizedState(eventType) {
    const roomSnap = eventType === 'durak_started' ? this.serializeRoomState() : undefined;
    for (const [ws, info] of this.clients.entries()) {
      if (ws.readyState !== 1) continue;
      const seatIdx = this.findSeatIdxByToken(info.token);
      ws.send(JSON.stringify({
        type: eventType,
        room: roomSnap,
        game: this.durak.serializeForSeat(seatIdx)
      }));
    }
  }

  sendTo(ws, payload) {
    if (ws.readyState === 1) ws.send(JSON.stringify(payload));
  }

  broadcast(payload) {
    const raw = JSON.stringify(payload);
    for (const ws of this.clients.keys()) {
      if (ws.readyState === 1) ws.send(raw);
    }
  }

  broadcastRoomState() {
    this.broadcast({ type: 'room_state', room: this.serializeRoomState() });
  }
}

// ============================================================================
// HTTP SERVER + MULTI-GAME ROOM DISCOVERY API
// ============================================================================
const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({
      status: 'ok',
      portal: 'Grand Game Club v4',
      games: ['billiards', 'chess', 'durak'],
      rooms: rooms.size,
      uptime: Math.round(process.uptime())
    }));
    return;
  }

  if (pathname === '/api/room-info') {
    const code = cleanText(parsedUrl.searchParams.get('code'), 10).toUpperCase();
    const room = rooms.get(code);
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });
    if (!room) {
      res.end(JSON.stringify({ found: false }));
    } else {
      res.end(JSON.stringify({
        found: true,
        code: room.code,
        gameType: room.gameType,
        status: room.status
      }));
    }
    return;
  }

  if (pathname === '/api/rooms') {
    const list = [];
    for (const room of rooms.values()) {
      if (room.isPublic && room.status === 'lobby' && room.getConnectedHumanCount() > 0) {
        list.push(room.getPublicRoomSummary());
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Access-Control-Allow-Origin': '*'
    });
    res.end(JSON.stringify({ rooms: list }));
    return;
  }

  let relPath = pathname === '/' ? '/index.html' : pathname;
  const safePath = path.normalize(path.join(PUBLIC_DIR, relPath));

  if (!safePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  fs.stat(safePath, (err, stats) => {
    if (err || !stats.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not Found');
      return;
    }

    const ext = path.extname(safePath).toLowerCase();
    const mime = MIME_TYPES[ext] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'no-cache, must-revalidate'
    });
    fs.createReadStream(safePath).pipe(res);
  });
});

// ============================================================================
// WEBSOCKET SERVER (`/ws`, perMessageDeflate: false FOR MINIMAL CPU/RAM)
// ============================================================================
const wss = new WebSocketServer({
  server,
  path: '/ws',
  perMessageDeflate: false
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.currentRoom = null;
  ws.playerToken = null;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (rawBuf) => {
    let msg;
    try {
      msg = JSON.parse(String(rawBuf));
    } catch (_) {
      return;
    }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'ping_app') {
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'pong_app', t: msg.t }));
      return;
    }

    if (msg.type === 'list_rooms') {
      const list = [];
      for (const r of rooms.values()) {
        if (r.isPublic && r.status === 'lobby' && r.getConnectedHumanCount() > 0) {
          if (!msg.gameType || r.gameType === msg.gameType) {
            list.push(r.getPublicRoomSummary());
          }
        }
      }
      if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'rooms_list', rooms: list }));
      return;
    }

    if (msg.type === 'create_room') {
      if (ws.currentRoom) ws.currentRoom.removeClient(ws);

      const token = cleanText(msg.token, 48) || crypto.randomBytes(12).toString('hex');
      const name = cleanText(msg.name, 16) || 'Игрок 1';
      const code = generateRoomCode();
      const gType = ['billiards', 'chess', 'durak'].includes(msg.gameType) ? msg.gameType : 'billiards';

      let room;
      if (gType === 'chess') {
        room = new OnlineChessRoom(code, token, name, msg.isPublic !== false);
        if (msg.settings) room.updateSettings(token, msg.settings);
      } else if (gType === 'durak') {
        room = new OnlineDurakRoom(code, token, name, msg.isPublic !== false);
        if (msg.settings) room.updateSettings(token, msg.settings);
      } else {
        room = new OnlinePoolRoom(code, token, name, msg.isPublic !== false);
        if (msg.mode || msg.pocketSize) {
          room.updateSettings(token, { mode: msg.mode, pocketSize: msg.pocketSize });
        }
      }

      rooms.set(code, room);
      ws.currentRoom = room;
      ws.playerToken = token;
      room.addOrReconnectClient(ws, token, name);

      room.sendTo(ws, {
        type: 'room_joined',
        token,
        room: room.serializeRoomState(),
        game: null
      });
      return;
    }

    if (msg.type === 'join_room') {
      const code = cleanText(msg.code, 10).toUpperCase();
      const room = rooms.get(code);
      if (!room) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error_msg', message: `Комната «${code}» не найдена` }));
        }
        return;
      }

      const token = cleanText(msg.token, 48) || crypto.randomBytes(12).toString('hex');
      const name = cleanText(msg.name, 16) || 'Игрок';
      const isReconnect = room.hasReconnectToken(token);

      if (!isReconnect && room.status === 'lobby' && room.getTotalLobbySlots() >= room.getMaxPlayers()) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error_msg', message: 'За этим столом уже нет свободных мест!' }));
        }
        return;
      }

      if (ws.currentRoom && ws.currentRoom !== room) {
        ws.currentRoom.removeClient(ws);
      }

      ws.currentRoom = room;
      ws.playerToken = token;
      room.addOrReconnectClient(ws, token, name);

      room.sendTo(ws, {
        type: 'room_joined',
        token,
        room: room.serializeRoomState(),
        game: room.serializeGameForClient(token)
      });

      room.broadcastRoomState();
      room.broadcast({
        type: 'chat_msg',
        system: true,
        text: isReconnect ? `🔄 ${name} вернулся за стол` : `👋 ${name} вошёл в комнату`
      });
      return;
    }

    const room = ws.currentRoom;
    const token = ws.playerToken;
    if (!room || !token) return;

    switch (msg.type) {
      case 'leave_room':
        room.removeClient(ws);
        ws.currentRoom = null;
        if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'left_room' }));
        break;
      case 'update_settings':
        room.updateSettings(token, msg.settings || {});
        break;
      case 'start_match':
        room.startMatch(token);
        break;
      case 'add_bot':
        if (room.gameType === 'billiards') room.addBotToTeam(token, msg.teamIdx, msg.botIndex);
        else if (room.gameType === 'chess') room.addBot(token, msg.botLevel);
        else if (room.gameType === 'durak') room.addBot(token);
        break;
      case 'remove_slot':
        if (room.removeLobbySlot) room.removeLobbySlot(token, msg.slotId);
        break;

      // Billiards-specific messages
      case 'switch_team':
        if (room.gameType === 'billiards') room.switchClientTeam(token, msg.teamIdx);
        break;
      case 'return_to_lobby':
        if (room.gameType === 'billiards') room.returnToLobby(token);
        break;
      case 'aim_sync':
        if (room.gameType === 'billiards') room.handleAimSync(ws, token, msg);
        break;
      case 'place_cue':
        if (room.gameType === 'billiards') room.handlePlaceCue(token, msg.x, msg.y);
        break;
      case 'shoot':
        if (room.gameType === 'billiards') room.handlePlayerShoot(token, msg);
        break;

      // Chess-specific messages
      case 'chess_move':
        if (room.gameType === 'chess') room.handleChessMove(token, msg.from, msg.to, msg.promotion);
        break;
      case 'chess_offer_draw':
        if (room.gameType === 'chess') room.handleOfferDraw(token);
        break;
      case 'chess_respond_draw':
        if (room.gameType === 'chess') room.handleRespondDraw(token, !!msg.accept);
        break;
      case 'chess_resign':
        if (room.gameType === 'chess') room.handleResign(token);
        break;
      case 'chess_rematch':
        if (room.gameType === 'chess') room.handleRematch(token);
        break;

      // Durak-specific messages
      case 'durak_action':
        if (room.gameType === 'durak') room.handleDurakAction(ws, token, msg);
        break;

      // Shared room chat across all 3 games
      case 'chat': {
        const sender = room.clients.get(ws);
        const text = cleanText(msg.text, 120);
        if (!sender || !text) break;
        room.broadcast({
          type: 'chat_msg',
          system: false,
          sender: sender.name,
          text
        });
        break;
      }
    }
  });

  ws.on('close', () => {
    if (ws.currentRoom) {
      ws.currentRoom.removeClient(ws);
      ws.currentRoom = null;
    }
  });
});

// Ultra-light 15Hz loop for Billiards bot aiming & Chess clocks
let lastSlowTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.15, (now - lastSlowTick) / 1000);
  lastSlowTick = now;

  for (const room of rooms.values()) {
    if (room.status === 'playing') {
      room.stepSlowTick(dt);
    }
  }
}, 66);

// Keep-alive WebSocket ping & idle empty room garbage collector (every 25s)
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch (_) {}
      return;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) {}
  });

  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.getConnectedHumanCount() === 0 && now - room.lastHumanActivity > 5 * 60 * 1000) {
      room.clearRollTimer();
      rooms.delete(code);
    }
  }
}, 25000);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🏆 Grand Game Club Server v4 (Бильярд 3D • Шахматы • Дурак) running on http://0.0.0.0:${PORT}`);
});
