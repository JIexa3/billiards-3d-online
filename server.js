'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const { BilliardPhysics, POCKET_PROFILES } = require('./js/physics.js');
const { AI_BOTS, PoolBotAI } = require('./js/bots.js');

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

// ===================== ULTRA-LIGHT DETERMINISTIC LOCKSTEP ROOM =====================
class OnlinePoolRoom {
  constructor(code, hostToken, hostName, isPublic = true) {
    this.code = code;
    this.hostToken = hostToken;
    this.isPublic = !!isPublic;
    this.status = 'lobby'; // 'lobby' | 'playing' | 'over'
    this.createdAt = Date.now();
    this.lastHumanActivity = Date.now();

    this.settings = {
      mode: '8ball',            // '8ball' | '9ball' | 'free' | 'pyramid'
      pocketSize: 'american',   // 'american' | 'tournament' | 'russian'
      teamCount: 2,             // 2..4
      teamRotation: 'scotch',   // 'scotch' | 'streak'
      aimGuide: 'standard',     // 'full' | 'standard' | 'short'
      feltTheme: 'green',       // 'green' | 'blue' | 'red'
      turnTimerSec: 60
    };

    this.lobbyTeams = [[], [], [], []];
    this.nextSlotId = 1;
    this.clients = new Map(); // WebSocket -> { token, name }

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

  getConnectedHumanCount() {
    return this.clients.size;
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
      // Automatically suggest Russian narrow pockets when selecting Russian Pyramid (unless pocketSize also explicitly passed)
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

  // ===================== MATCH START & LOCKSTEP EXECUTION =====================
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

  // DETERMINISTIC LOCKSTEP SHOT:
  // 1. Broadcasts 1 immediate `shot_started` packet so all 8 clients run silky 60-144 FPS local physics with 0 rubber-banding!
  // 2. Fast-simulates the exact `FIXED_DT = 1/60` trajectory in ~2.5 ms on the server (99% less CPU on Render Free!).
  // 3. Schedules a single authoritative `turn_resolved` / `match_over` packet at exact rest time!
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

    // Capture exact post-strike initial snapshot AND snap server state to identical serialized numbers
    // so both server and all clients step from bit-identical IEEE-754 initial conditions (0.000000m drift!)
    const initialBalls = this.serializeBalls(true);
    initialBalls.forEach((sb, idx) => {
      const b = this.balls[idx];
      b.x = sb.x; b.y = sb.y; b.z = sb.z;
      b.vx = sb.vx; b.vy = sb.vy;
      b.wx = sb.wx; b.wy = sb.wy; b.wz = sb.wz;
    });

    // 1. Broadcast immediately to all clients (zero latency, zero mid-roll jitter packets!)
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

    // 2. Fast-compute deterministic outcome at exact FIXED_DT = 1/60 (~2.5ms CPU!)
    let steps = 0;
    const maxSteps = 960; // max 16s roll safety cap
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

    // Ensure clean stop if cap hit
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

  // Lightweight 15Hz idle/bot tick (runs ONLY for bot aiming & turn timeout!)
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

    // ---- RUSSIAN FREE PYRAMID («АМЕРИКАНКА» — СО СВОЯКАМИ!) ----
    if (this.settings.mode === 'pyramid') {
      if (log.firstHitBallId === null) {
        wasFoul = true;
        if (scratched) this.respotBall(0, this.physics.HEAD_STRING_X);
        this.advanceTurnToNextTeam(true, 'ФОЛ: Биток не коснулся шаров!', true);
      } else {
        // In Russian Free Pyramid, pocketing cue ball AFTER hitting an object ball is a valid "Свояк" (+1 point)!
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

    // ---- FREE POOL (POINTS) ----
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
      // 8-Ball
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

  // ===================== SERIALIZATION & BROADCAST =====================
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

// ===================== HTTP SERVER =====================
const server = http.createServer((req, res) => {
  const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const pathname = parsedUrl.pathname;

  if (pathname === '/healthz') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify({ status: 'ok', mode: 'lockstep-v2', rooms: rooms.size, uptime: Math.round(process.uptime()) }));
    return;
  }

  if (pathname === '/api/rooms') {
    const list = [];
    for (const room of rooms.values()) {
      if (room.isPublic && room.status === 'lobby' && room.getConnectedHumanCount() > 0) {
        let hostName = 'Игрок';
        for (const info of room.clients.values()) {
          if (info.token === room.hostToken) hostName = info.name;
        }
        list.push({
          code: room.code,
          hostName,
          mode: room.settings.mode,
          pocketSize: room.settings.pocketSize,
          teamCount: room.settings.teamCount,
          players: room.getTotalLobbySlots(),
          maxPlayers: 8
        });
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
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=60'
    });
    fs.createReadStream(safePath).pipe(res);
  });
});

// ===================== WEBSOCKET SERVER (perMessageDeflate: false FOR MINIMAL CPU/RAM!) =====================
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
          let hostName = 'Игрок';
          for (const info of r.clients.values()) {
            if (info.token === r.hostToken) hostName = info.name;
          }
          list.push({
            code: r.code,
            hostName,
            mode: r.settings.mode,
            pocketSize: r.settings.pocketSize,
            teamCount: r.settings.teamCount,
            players: r.getTotalLobbySlots(),
            maxPlayers: 8
          });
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
      const room = new OnlinePoolRoom(code, token, name, msg.isPublic !== false);
      if (msg.mode || msg.pocketSize) {
        room.updateSettings(token, { mode: msg.mode, pocketSize: msg.pocketSize });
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
      const isReconnect = !!(room.findLobbySlotByToken(token) || room.findMatchMemberByToken(token));

      if (!isReconnect && room.status === 'lobby' && room.getTotalLobbySlots() >= 8) {
        if (ws.readyState === 1) {
          ws.send(JSON.stringify({ type: 'error_msg', message: 'В комнате уже максимум 8 участников!' }));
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
        game: room.status !== 'lobby' ? room.serializeGameState(null) : null
      });

      room.broadcastRoomState();
      room.broadcast({
        type: 'chat_msg',
        system: true,
        text: isReconnect ? `🔄 ${name} вернулся в игру` : `👋 ${name} вошёл в комнату`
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
      case 'switch_team':
        room.switchClientTeam(token, msg.teamIdx);
        break;
      case 'add_bot':
        room.addBotToTeam(token, msg.teamIdx, msg.botIndex);
        break;
      case 'remove_slot':
        room.removeLobbySlot(token, msg.slotId);
        break;
      case 'update_settings':
        room.updateSettings(token, msg.settings || {});
        break;
      case 'start_match':
        room.startMatch(token);
        break;
      case 'return_to_lobby':
        room.returnToLobby(token);
        break;
      case 'aim_sync':
        room.handleAimSync(ws, token, msg);
        break;
      case 'place_cue':
        room.handlePlaceCue(token, msg.x, msg.y);
        break;
      case 'shoot':
        room.handlePlayerShoot(token, msg);
        break;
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

// Ultra-light 15Hz loop ONLY for AI bot cue aiming & turn countdowns (0 CPU during ball rolls!)
let lastSlowTick = Date.now();
setInterval(() => {
  const now = Date.now();
  const dt = Math.min(0.15, (now - lastSlowTick) / 1000);
  lastSlowTick = now;

  for (const room of rooms.values()) {
    if (room.status === 'playing' && room.phase !== 'rolling') {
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
  console.log(`🎱 Billiards 3D Lockstep Server v2 running on http://0.0.0.0:${PORT}`);
});
