(function (root) {
  'use strict';
  const Pool3D = root.Pool3D = root.Pool3D || {};

  const AI_BOTS = [
    {
      id: 'dan',
      name: 'Дэн «Новичок»',
      shortName: 'Дэн',
      title: 'Любитель из бара',
      stars: 1,
      color: '#22c55e',
      avatar: 'ДН',
      desc: 'Бьёт прямолинейно, не использует винты и иногда промахивается на тонких резках.',
      aimJitter: 0.030,     // radians max error (~1.7 deg)
      maxCutCos: 0.36,      // avoids very thin cuts
      usesSpin: false,
      thinkTime: 1.05
    },
    {
      id: 'sophie',
      name: 'Софи «Снайпер»',
      shortName: 'Софи',
      title: 'Клубный игрок',
      stars: 2,
      color: '#38bdf8',
      avatar: 'СС',
      desc: 'Аккуратно выбирает открытые лузы, уверенно забивает средние шары и контролирует силу удара.',
      aimJitter: 0.014,     // ~0.8 deg
      maxCutCos: 0.24,
      usesSpin: true,
      thinkTime: 1.15
    },
    {
      id: 'marco',
      name: 'Марко «Профи»',
      shortName: 'Марко',
      title: 'Мастер турниров',
      stars: 3,
      color: '#a855f7',
      avatar: 'МП',
      desc: 'Точная резка на всей длине стола, применяет оттяжку и накат для выхода под следующий шар.',
      aimJitter: 0.0058,    // ~0.33 deg
      maxCutCos: 0.15,
      usesSpin: true,
      thinkTime: 1.2
    },
    {
      id: 'ray',
      name: 'Рэй «Акула»',
      shortName: 'Акула Рэй',
      title: 'Гроссмейстер пула',
      stars: 4,
      color: '#facc15',
      avatar: 'РА',
      desc: 'Легенда бильярда: собирает партии с кия, избегает падения битка в лузу и почти не даёт шансов.',
      aimJitter: 0.0019,    // ~0.11 deg
      maxCutCos: 0.10,
      usesSpin: true,
      thinkTime: 1.25
    }
  ];

  class PoolBotAI {
    constructor(profile) {
      this.profile = profile || AI_BOTS[1];
      this.phase = 'idle'; // 'idle' | 'thinking' | 'pulling'
      this.timer = 0;
      this.plan = null;
      this.startYaw = 0;
    }

    setProfile(profile) {
      this.profile = profile;
      this.phase = 'idle';
    }

    // Check if straight corridor from (ax, ay) to (bx, by) is free of other balls
    isPathClear(balls, ax, ay, bx, by, ignoreId1, ignoreId2, clearanceR) {
      const dx = bx - ax;
      const dy = by - ay;
      const lenSq = dx * dx + dy * dy;
      if (lenSq < 1e-6) return true;

      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (!b.active || b.pocketing || b.id === ignoreId1 || b.id === ignoreId2) continue;

        const t = ((b.x - ax) * dx + (b.y - ay) * dy) / lenSq;
        if (t <= 0.02 || t >= 0.98) continue;

        const px = ax + t * dx;
        const py = ay + t * dy;
        if (Math.hypot(b.x - px, b.y - py) < clearanceR) {
          return false;
        }
      }
      return true;
    }

    // Choose optimal Ball-in-Hand placement for the bot
    placeCueBallInHand(game) {
      const { physics, balls } = game;
      const kitchenOnly = game.isBreakShot;
      const legalTargets = game.getLegalTargetIdsForCurrentPlayer();

      if (kitchenOnly) {
        const yOff = (Math.random() - 0.5) * 0.36;
        return { x: physics.HEAD_STRING_X - 0.06, y: yOff };
      }

      // Search candidate positions near straight-in lines behind target balls to pockets!
      let bestSpot = null;
      let bestScore = -Infinity;

      for (let i = 0; i < balls.length; i++) {
        const tb = balls[i];
        if (!tb.active || !legalTargets.includes(tb.id)) continue;

        for (let p = 0; p < physics.pockets.length; p++) {
          const pk = physics.pockets[p];
          const toPkX = pk.aimX - tb.x;
          const toPkY = pk.aimY - tb.y;
          const distToPk = Math.hypot(toPkX, toPkY);
          if (distToPk < 0.05) continue;

          if (!this.isPathClear(balls, tb.x, tb.y, pk.aimX, pk.aimY, tb.id, 0, physics.BALL_R * 1.98)) {
            continue;
          }

          const nx = toPkX / distToPk;
          const ny = toPkY / distToPk;
          const candX = tb.x - nx * 0.34;
          const candY = tb.y - ny * 0.34;

          if (physics.isCuePlacementValid(balls, candX, candY, false) &&
              this.isPathClear(balls, candX, candY, tb.x, tb.y, 0, tb.id, physics.BALL_R * 2.02)) {
            const score = 10 - distToPk;
            if (score > bestScore) {
              bestScore = score;
              bestSpot = { x: candX, y: candY };
            }
          }
        }
      }

      if (bestSpot) return bestSpot;

      // Fallback grid scan for any valid spot
      for (let tries = 0; tries < 80; tries++) {
        const rx = (Math.random() - 0.5) * (physics.PLAY_L - 0.22);
        const ry = (Math.random() - 0.5) * (physics.PLAY_W - 0.22);
        if (physics.isCuePlacementValid(balls, rx, ry, false)) {
          return { x: rx, y: ry };
        }
      }
      return { x: physics.HEAD_STRING_X, y: 0 };
    }

    planShot(game) {
      const { physics, balls } = game;
      const cueBall = balls[0];
      const R = physics.BALL_R;
      const twoR = R * 2;

      // 1. Opening Break Shot!
      if (game.isBreakShot) {
        const targetApexX = physics.FOOT_SPOT_X;
        const targetApexY = (Math.random() - 0.5) * 0.012;
        const yaw = Math.atan2(targetApexY - cueBall.y, targetApexX - cueBall.x);
        return {
          yaw,
          power: 0.90 + Math.random() * 0.09,
          tipX: (Math.random() - 0.5) * 0.15,
          tipY: -0.18
        };
      }

      const legalIds = game.getLegalTargetIdsForCurrentPlayer();
      const candidates = balls.filter((b) => b.active && !b.pocketing && legalIds.includes(b.id));

      let bestShot = null;
      let bestScore = -Infinity;

      // 2. Evaluate direct pocket shots for all legal target balls
      for (let i = 0; i < candidates.length; i++) {
        const ob = candidates[i];

        for (let p = 0; p < physics.pockets.length; p++) {
          const pk = physics.pockets[p];
          const toPkX = pk.aimX - ob.x;
          const toPkY = pk.aimY - ob.y;
          const distObPk = Math.hypot(toPkX, toPkY);
          if (distObPk < 0.02) continue;

          const pnx = toPkX / distObPk;
          const pny = toPkY / distObPk;

          // Required Ghost Ball position behind object ball
          const gx = ob.x - pnx * twoR;
          const gy = ob.y - pny * twoR;

          // Ghost ball must be inside cushions
          if (Math.abs(gx) > physics.HALF_L - R * 0.85 || Math.abs(gy) > physics.HALF_W - R * 0.85) {
            continue;
          }

          const toGx = gx - cueBall.x;
          const toGy = gy - cueBall.y;
          const distCueGhost = Math.hypot(toGx, toGy);
          if (distCueGhost < 0.02) continue;

          const cnx = toGx / distCueGhost;
          const cny = toGy / distCueGhost;

          // Cosine of cut angle: 1.0 = dead straight, 0 = 90 deg impossible cut
          const cutCos = cnx * pnx + cny * pny;
          if (cutCos < this.profile.maxCutCos) continue;

          // Verify line of sight: Cue -> Ghost AND Object Ball -> Pocket
          const clearCue = this.isPathClear(balls, cueBall.x, cueBall.y, gx, gy, 0, ob.id, twoR * 0.98);
          if (!clearCue) continue;

          const clearObj = this.isPathClear(balls, ob.x, ob.y, pk.aimX, pk.aimY, ob.id, 0, twoR * 0.96);

          // Side pockets require cleaner approach angle into the jaws
          let pocketEntrancePenalty = 0;
          if (!pk.isCorner) {
            const intoRailCos = Math.abs(pny); // 1 = perpendicular into side pocket, 0 = parallel along rail
            if (intoRailCos < 0.42) continue;
            pocketEntrancePenalty = (1 - intoRailCos) * 1.4;
          }

          const score =
            cutCos * 4.5 -
            distCueGhost * 0.85 -
            distObPk * 1.15 -
            pocketEntrancePenalty +
            (clearObj ? 3.5 : -4.2);

          if (score > bestScore) {
            bestScore = score;
            const idealYaw = Math.atan2(toGy, toGx);
            // Difficulty-scaled human angular jitter (harder shots get slightly more jitter)
            const difficultyMult = 1 + (1 - cutCos) * 0.8 + (distCueGhost + distObPk) * 0.22;
            const err = (Math.random() - 0.5) * 2 * this.profile.aimJitter * difficultyMult;

            // Smart power & spin selection
            const totalDist = distCueGhost + distObPk;
            let power = Math.min(0.84, Math.max(0.28, 0.24 + totalDist * 0.20 + (1 - cutCos) * 0.14));
            let tipX = 0;
            let tipY = 0;

            if (this.profile.usesSpin) {
              // On nearly straight shots, apply slight draw (-0.45) or follow (+0.35) to avoid scratching into the same pocket!
              if (cutCos > 0.88) {
                tipY = distCueGhost > 0.7 ? -0.45 : -0.32;
                power = Math.min(0.82, power + 0.08);
              } else {
                tipY = (Math.random() - 0.45) * 0.45;
                tipX = (Math.random() - 0.5) * 0.35;
              }
            }

            bestShot = {
              yaw: idealYaw + err,
              power,
              tipX,
              tipY
            };
          }
        }
      }

      if (bestShot) return bestShot;

      // 3. Fallback safety / contact shot: hit nearest visible legal target ball cleanly to avoid foul!
      for (let i = 0; i < candidates.length; i++) {
        const ob = candidates[i];
        if (this.isPathClear(balls, cueBall.x, cueBall.y, ob.x, ob.y, 0, ob.id, twoR * 0.96)) {
          const yaw = Math.atan2(ob.y - cueBall.y, ob.x - cueBall.x) + (Math.random() - 0.5) * 0.04;
          return { yaw, power: 0.52, tipX: 0, tipY: 0 };
        }
      }

      // 4. Blocked behind obstacle ball -> kick shot off top or bottom cushion toward nearest legal ball!
      if (candidates.length > 0) {
        const ob = candidates[0];
        const mirrorY = cueBall.y >= 0 ? (-physics.HALF_W * 2 - ob.y) : (physics.HALF_W * 2 - ob.y);
        const yaw = Math.atan2(mirrorY - cueBall.y, ob.x - cueBall.x);
        return { yaw, power: 0.68, tipX: 0, tipY: 0.2 };
      }

      return { yaw: 0, power: 0.5, tipX: 0, tipY: 0 };
    }

    startTurn(game) {
      if (game.ballInHand) {
        const spot = this.placeCueBallInHand(game);
        game.balls[0].x = spot.x;
        game.balls[0].y = spot.y;
        game.balls[0].z = game.physics.BALL_R;
        game.balls[0].active = true;
        game.ballInHand = false;
      }

      this.plan = this.planShot(game);
      this.startYaw = game.aimYaw;
      this.phase = 'thinking';
      this.timer = 0;
    }

    update(dt, game) {
      if (this.phase === 'idle' || !this.plan) return;

      this.timer += dt;

      if (this.phase === 'thinking') {
        const dur = this.profile.thinkTime;
        const t = Math.min(1, this.timer / dur);
        // Smooth ease-in-out rotation of cue stick toward bot's planned angle
        const ease = t * t * (3 - 2 * t);
        let diff = this.plan.yaw - this.startYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;

        game.aimYaw = this.startYaw + diff * ease;
        game.spin.x = this.plan.tipX * ease;
        game.spin.y = this.plan.tipY * ease;
        if (game.updateSpinIndicatorUI) game.updateSpinIndicatorUI();

        if (t >= 1) {
          this.phase = 'pulling';
          this.timer = 0;
        }
      } else if (this.phase === 'pulling') {
        // Visibly pull cue stick back before striking
        const pullDur = 0.52;
        const t = Math.min(1, this.timer / pullDur);
        game.pullPower = this.plan.power * (t * t);
        if (game.updatePowerUI) game.updatePowerUI();

        if (t >= 1) {
          const finalPower = this.plan.power;
          this.phase = 'idle';
          game.executeCueShot(finalPower);
        }
      }
    }
  }

  Pool3D.AI_BOTS = AI_BOTS;
  Pool3D.PoolBotAI = PoolBotAI;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { AI_BOTS, PoolBotAI };
  }
})(typeof window !== 'undefined' ? window : globalThis);
