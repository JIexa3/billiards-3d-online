(function (root) {
  'use strict';
  const Pool3D = root.Pool3D = root.Pool3D || {};

  // Official WPA tournament ball colors
  const BALL_COLORS = {
    0: '#f8fafc',  // Cue ball
    1: '#eab308',  // 1 Yellow
    2: '#2563eb',  // 2 Blue
    3: '#dc2626',  // 3 Red
    4: '#7e22ce',  // 4 Purple
    5: '#ea580c',  // 5 Orange
    6: '#16a34a',  // 6 Green
    7: '#881337',  // 7 Maroon / Burgundy
    8: '#111827',  // 8 Black
    9: '#eab308',  // 9 Yellow stripe
    10: '#2563eb', // 10 Blue stripe
    11: '#dc2626', // 11 Red stripe
    12: '#7e22ce', // 12 Purple stripe
    13: '#ea580c', // 13 Orange stripe
    14: '#16a34a', // 14 Green stripe
    15: '#881337'  // 15 Maroon stripe
  };

  function identityMat3() {
    return [
      1, 0, 0,
      0, 1, 0,
      0, 0, 1
    ];
  }

  // Rotate 3x3 column-major / row-major orientation matrix around world axis (ax, ay, az) by angle
  function rotateMat3World(m, ax, ay, az, angle) {
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    const t = 1 - c;

    // Rotation matrix R (row-major)
    const r00 = t * ax * ax + c;
    const r01 = t * ax * ay - s * az;
    const r02 = t * ax * az + s * ay;

    const r10 = t * ax * ay + s * az;
    const r11 = t * ay * ay + c;
    const r12 = t * ay * az - s * ax;

    const r20 = t * ax * az - s * ay;
    const r21 = t * ay * az + s * ax;
    const r22 = t * az * az + c;

    // New orientation = R * M
    const n00 = r00 * m[0] + r01 * m[3] + r02 * m[6];
    const n01 = r00 * m[1] + r01 * m[4] + r02 * m[7];
    const n02 = r00 * m[2] + r01 * m[5] + r02 * m[8];

    const n10 = r10 * m[0] + r11 * m[3] + r12 * m[6];
    const n11 = r10 * m[1] + r11 * m[4] + r12 * m[7];
    const n12 = r10 * m[2] + r11 * m[5] + r12 * m[8];

    const n20 = r20 * m[0] + r21 * m[3] + r22 * m[6];
    const n21 = r20 * m[1] + r21 * m[4] + r22 * m[7];
    const n22 = r20 * m[2] + r21 * m[5] + r22 * m[8];

    m[0] = n00; m[1] = n01; m[2] = n02;
    m[3] = n10; m[4] = n11; m[5] = n12;
    m[6] = n20; m[7] = n21; m[8] = n22;
  }

  const POCKET_PROFILES = {
    american: {
      key: 'american',
      label: 'Американские (широкие)',
      cornerMouth: 0.092,
      sideMouth: 0.076,
      cornerBevel: 0.044,
      sideBevel: 0.018,
      cornerOffset: 0.022,
      sideOffset: 0.038,
      cornerCaptureR: 0.071,
      sideCaptureR: 0.069,
      cornerVisualR: 0.075,
      sideVisualR: 0.073,
      jawRestitution: 0.56
    },
    tournament: {
      key: 'tournament',
      label: 'Турнирные (средние)',
      cornerMouth: 0.075,
      sideMouth: 0.060,
      cornerBevel: 0.038,
      sideBevel: 0.011,
      cornerOffset: 0.020,
      sideOffset: 0.036,
      cornerCaptureR: 0.059,
      sideCaptureR: 0.057,
      cornerVisualR: 0.063,
      sideVisualR: 0.061,
      jawRestitution: 0.64
    },
    russian: {
      key: 'russian',
      label: 'Русский бильярд (узкие)',
      cornerMouth: 0.056,
      sideMouth: 0.044,
      cornerBevel: 0.064,
      sideBevel: 0.005,
      cornerOffset: 0.018,
      sideOffset: 0.034,
      cornerCaptureR: 0.050,
      sideCaptureR: 0.048,
      cornerVisualR: 0.053,
      sideVisualR: 0.051,
      jawRestitution: 0.74
    }
  };

  class BilliardPhysics {
    constructor(pocketProfileKey = 'american') {
      // 9-foot tournament pool table dimensions (meters)
      this.PLAY_L = 2.54;
      this.PLAY_W = 1.27;
      this.HALF_L = this.PLAY_L / 2; // 1.27
      this.HALF_W = this.PLAY_W / 2; // 0.635
      this.BALL_R = 0.032;

      this.pocketProfileKey = POCKET_PROFILES[pocketProfileKey] ? pocketProfileKey : 'american';
      this.RAIL_DEPTH = 0.068;

      this.HEAD_STRING_X = -this.HALF_L * 0.5; // -0.635
      this.FOOT_SPOT_X = this.HALF_L * 0.5;    // +0.635

      // Physical parameters
      this.GRAVITY = 9.81;
      this.MU_SLIDE = 0.20;         // cloth sliding friction
      this.ROLL_DECEL = 0.115;      // rolling resistance (m/s^2)
      this.SPIN_Z_DECEL = 11.5;     // vertical english decay (rad/s^2)
      this.RESTITUTION_BALL = 0.955;
      this.RESTITUTION_RAIL = 0.78;
      this.jawRestitution = 0.58;
      this.STOP_EPS = 0.0045;

      this.pockets = [];
      this.cushionPolys = [];   // 6 3D cushion trapezoids (shared with 3D mesh generator!)
      this.segments = [];       // collision line segments (noses + pocket jaws)
      this.setPocketProfile(this.pocketProfileKey);
    }

    setPocketProfile(profileKey) {
      const prof = POCKET_PROFILES[profileKey] || POCKET_PROFILES.american;
      this.pocketProfileKey = prof.key;
      this.CORNER_MOUTH = prof.cornerMouth;
      this.SIDE_MOUTH = prof.sideMouth;
      this.jawRestitution = prof.jawRestitution;
      this.activeProfile = prof;
      this.buildTableGeometry();
    }

    buildTableGeometry() {
      const HL = this.HALF_L;
      const HW = this.HALF_W;
      const prof = this.activeProfile || POCKET_PROFILES.american;
      const CM = prof.cornerMouth;
      const SM = prof.sideMouth;
      const CB = prof.cornerBevel;
      const SB = prof.sideBevel;
      const CO = prof.cornerOffset;
      const SO = prof.sideOffset;
      const RD = this.RAIL_DEPTH;
      const aimInset = prof.key === 'russian' ? 0.010 : 0.018;

      // 6 Pockets: 4 corners + 2 sides
      this.pockets = [
        { id: 0, name: 'Верхняя левая',  x: -HL - CO, y:  HW + CO, captureR: prof.cornerCaptureR, visualR: prof.cornerVisualR, isCorner: true,  aimX: -HL + aimInset, aimY:  HW - aimInset },
        { id: 1, name: 'Верхняя средняя', x:  0,       y:  HW + SO, captureR: prof.sideCaptureR,   visualR: prof.sideVisualR,   isCorner: false, aimX:  0,             aimY:  HW - 0.008 },
        { id: 2, name: 'Верхняя правая', x:  HL + CO, y:  HW + CO, captureR: prof.cornerCaptureR, visualR: prof.cornerVisualR, isCorner: true,  aimX:  HL - aimInset, aimY:  HW - aimInset },
        { id: 3, name: 'Нижняя левая',   x: -HL - CO, y: -HW - CO, captureR: prof.cornerCaptureR, visualR: prof.cornerVisualR, isCorner: true,  aimX: -HL + aimInset, aimY: -HW + aimInset },
        { id: 4, name: 'Нижняя средняя',  x:  0,       y: -HW - SO, captureR: prof.sideCaptureR,   visualR: prof.sideVisualR,   isCorner: false, aimX:  0,             aimY: -HW + 0.008 },
        { id: 5, name: 'Нижняя правая',  x:  HL + CO, y: -HW - CO, captureR: prof.cornerCaptureR, visualR: prof.cornerVisualR, isCorner: true,  aimX:  HL - aimInset, aimY: -HW + aimInset }
      ];

      // 6 Cushion Trapezoids (oriented counter-clockwise, noseA -> noseB facing playing bed)
      this.cushionPolys = [
        // 1. Top-Left rail (y = +HW)
        {
          noseA:  { x: -SM,           y:  HW },
          noseB:  { x: -HL + CM,      y:  HW },
          outerB: { x: -HL + CM - CB, y:  HW + RD },
          outerA: { x: -SM + SB,      y:  HW + RD }
        },
        // 2. Top-Right rail (y = +HW)
        {
          noseA:  { x:  HL - CM,      y:  HW },
          noseB:  { x:  SM,           y:  HW },
          outerB: { x:  SM - SB,      y:  HW + RD },
          outerA: { x:  HL - CM + CB, y:  HW + RD }
        },
        // 3. Bottom-Left rail (y = -HW)
        {
          noseA:  { x: -HL + CM,      y: -HW },
          noseB:  { x: -SM,           y: -HW },
          outerB: { x: -SM + SB,      y: -HW - RD },
          outerA: { x: -HL + CM - CB, y: -HW - RD }
        },
        // 4. Bottom-Right rail (y = -HW)
        {
          noseA:  { x:  SM,           y: -HW },
          noseB:  { x:  HL - CM,      y: -HW },
          outerB: { x:  HL - CM + CB, y: -HW - RD },
          outerA: { x:  SM - SB,      y: -HW - RD }
        },
        // 5. Left Head rail (x = -HL)
        {
          noseA:  { x: -HL,           y:  HW - CM },
          noseB:  { x: -HL,           y: -HW + CM },
          outerB: { x: -HL - RD,      y: -HW + CM - CB },
          outerA: { x: -HL - RD,      y:  HW - CM + CB }
        },
        // 6. Right Foot rail (x = +HL)
        {
          noseA:  { x:  HL,           y: -HW + CM },
          noseB:  { x:  HL,           y:  HW - CM },
          outerB: { x:  HL + RD,      y:  HW - CM + CB },
          outerA: { x:  HL + RD,      y: -HW + CM - CB }
        }
      ];

      // Build collision segments: each cushion has 1 straight nose + 2 pocket-jaw bevels
      this.segments = [];
      this.cushionPolys.forEach((poly) => {
        this.addSegment(poly.noseA, poly.noseB, false);
        this.addSegment(poly.outerA, poly.noseA, true);
        this.addSegment(poly.noseB, poly.outerB, true);
      });
    }

    addSegment(a, b, isJaw) {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy);
      this.segments.push({
        ax: a.x,
        ay: a.y,
        bx: b.x,
        by: b.y,
        lenSq: len * len,
        isJaw
      });
    }

    createBall(id, x, y) {
      const rot = identityMat3();
      // Give racked balls slight natural random initial orientation while keeping number visible
      rotateMat3World(rot, 0, 0, 1, (id * 1.17) % (Math.PI * 2));
      rotateMat3World(rot, 1, 0, 0, ((id % 5) - 2) * 0.18);

      return {
        id,
        x,
        y,
        z: this.BALL_R,
        vx: 0,
        vy: 0,
        wx: 0, // angular velocity around world X
        wy: 0, // angular velocity around world Y
        wz: 0, // angular velocity around world Z (sidespin / english)
        active: true,
        pocketing: false,
        pocketAnim: 0,
        pocketTarget: null,
        color: BALL_COLORS[id] || '#ffffff',
        isStripe: id >= 9 && id <= 15,
        rot
      };
    }

    // Build rack for '8ball' (15-ball triangle), '9ball' (9-ball diamond), or 'free' (15-ball)
    createRack(mode = '8ball') {
      const balls = [];
      const R = this.BALL_R;
      // Cue ball behind head string
      balls.push(this.createBall(0, this.HEAD_STRING_X, 0));

      const spacingX = R * Math.sqrt(3) * 1.012;
      const spacingY = R * 2.012;
      const apexX = this.FOOT_SPOT_X;

      if (mode === '9ball') {
        // 9-ball diamond: 1 at apex, 9 in center (row 2, col 1), others randomized around
        const others = [2, 3, 4, 5, 6, 7, 8];
        for (let i = others.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [others[i], others[j]] = [others[j], others[i]];
        }
        // Diamond row counts: 1, 2, 3, 2, 1
        const rows = [1, 2, 3, 2, 1];
        let oIdx = 0;
        rows.forEach((count, r) => {
          const rx = apexX + r * spacingX;
          for (let c = 0; c < count; c++) {
            const ry = (c - (count - 1) / 2) * spacingY + (Math.random() - 0.5) * 0.0004;
            let id;
            if (r === 0) id = 1;
            else if (r === 2 && c === 1) id = 9;
            else id = others[oIdx++];
            balls.push(this.createBall(id, rx, ry));
          }
        });
      } else {
        // Official 8-Ball 15-ball triangle:
        // Apex = 1 (or solid), Row 2 middle = 8-ball, one back corner = solid, other back corner = stripe!
        const solids = [1, 2, 3, 4, 5, 6, 7];
        const stripes = [9, 10, 11, 12, 13, 14, 15];
        const apexId = solids.shift(); // 1 at apex
        const cornerSolid = solids.pop();
        const cornerStripe = stripes.pop();
        const pool = [...solids, ...stripes];
        for (let i = pool.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [pool[i], pool[j]] = [pool[j], pool[i]];
        }

        let pIdx = 0;
        for (let r = 0; r < 5; r++) {
          const rx = apexX + r * spacingX;
          for (let c = 0; c <= r; c++) {
            const ry = (c - r / 2) * spacingY + (Math.random() - 0.5) * 0.0004;
            let id;
            if (r === 0 && c === 0) id = apexId;
            else if (r === 2 && c === 1) id = 8;
            else if (r === 4 && c === 0) id = cornerSolid;
            else if (r === 4 && c === 4) id = cornerStripe;
            else id = pool[pIdx++];
            balls.push(this.createBall(id, rx, ry));
          }
        }
      }

      balls.sort((a, b) => a.id - b.id);
      return balls;
    }

    // Strike cue ball along aim angle `yaw` with speed `v0` and normalized tip offset (tipX, tipY in [-1, 1])
    // tipX > 0: Right English; tipY > 0: Topspin (Follow); tipY < 0: Backspin (Draw)
    strikeCueBall(cueBall, yaw, speed, tipX = 0, tipY = 0) {
      const dx = Math.cos(yaw);
      const dy = Math.sin(yaw);

      cueBall.vx = dx * speed;
      cueBall.vy = dy * speed;

      // Rigid sphere impulse torque: ω = (5 / (2 * R)) * (offset / R) * v0 = (2.5 * maxTipRatio / R) * speed
      const maxTipFactor = 0.62; // max safe non-miscue offset fraction of R
      const spinScale = (2.5 * maxTipFactor * speed) / this.BALL_R;

      // Pure forward roll around perpendicular horizontal axis (-dy, dx, 0) corresponds to tipY * spinScale:
      // Note: moving along (dx, dy), rolling forward gives wx = -dy * omegaRoll, wy = +dx * omegaRoll
      const topOmega = tipY * spinScale * 1.15;
      cueBall.wx = -dy * topOmega;
      cueBall.wy = dx * topOmega;

      // Right English (tipX > 0) produces +wz!
      cueBall.wz = tipX * spinScale * 1.05;
    }

    areBallsMoving(balls) {
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.pocketing) return true;
        if (!b.active) continue;
        if (Math.hypot(b.vx, b.vy) > this.STOP_EPS || Math.abs(b.wz) > 0.35) {
          return true;
        }
      }
      return false;
    }

    isCuePlacementValid(balls, x, y, kitchenOnly = false) {
      const R = this.BALL_R;
      const maxX = kitchenOnly ? (this.HEAD_STRING_X - 0.002) : (this.HALF_L - R - 0.004);
      const minX = -this.HALF_L + R + 0.004;
      const maxY = this.HALF_W - R - 0.004;

      if (x < minX || x > maxX || y < -maxY || y > maxY) return false;

      // Keep clear of pocket mouths
      for (let p = 0; p < this.pockets.length; p++) {
        const pk = this.pockets[p];
        if (Math.hypot(x - pk.x, y - pk.y) < pk.captureR + R * 0.6) return false;
      }

      // Keep clear of all active object balls
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.id === 0 || !b.active) continue;
        if (Math.hypot(x - b.x, y - b.y) < R * 2.06) return false;
      }
      return true;
    }

    // Analytical raycast for Ghost Ball aiming preview!
    computeAimPreview(balls, cueBall, yaw) {
      const dx = Math.cos(yaw);
      const dy = Math.sin(yaw);
      const R = this.BALL_R;
      const twoR = R * 2;

      let bestT = Infinity;
      let hitBall = null;

      // 1. Ray vs active object balls (circle of radius 2*R around each object ball)
      for (let i = 0; i < balls.length; i++) {
        const b = balls[i];
        if (b.id === 0 || !b.active || b.pocketing) continue;

        const ocx = b.x - cueBall.x;
        const ocy = b.y - cueBall.y;
        const proj = ocx * dx + ocy * dy;
        if (proj <= 0) continue;

        const perpSq = (ocx * ocx + ocy * ocy) - proj * proj;
        if (perpSq >= twoR * twoR) continue;

        const thc = Math.sqrt(twoR * twoR - perpSq);
        const t = proj - thc;
        if (t > 0 && t < bestT) {
          bestT = t;
          hitBall = b;
        }
      }

      // 2. Ray vs straight boundary cushions (offset inward by R) if no closer ball hit
      let railNormal = null;
      const checkPlane = (t, nx, ny) => {
        if (t > 0.001 && t < bestT) {
          const hx = cueBall.x + dx * t;
          const hy = cueBall.y + dy * t;
          if (Math.abs(hx) <= this.HALF_L + 0.01 && Math.abs(hy) <= this.HALF_W + 0.01) {
            bestT = t;
            hitBall = null;
            railNormal = { x: nx, y: ny };
          }
        }
      };

      if (Math.abs(dx) > 1e-5) {
        checkPlane(((this.HALF_L - R) - cueBall.x) / dx, -1, 0);
        checkPlane(((-this.HALF_L + R) - cueBall.x) / dx, 1, 0);
      }
      if (Math.abs(dy) > 1e-5) {
        checkPlane(((this.HALF_W - R) - cueBall.y) / dy, 0, -1);
        checkPlane(((-this.HALF_W + R) - cueBall.y) / dy, 0, 1);
      }

      if (!isFinite(bestT)) bestT = 2.5;

      const ghostX = cueBall.x + dx * bestT;
      const ghostY = cueBall.y + dy * bestT;

      let objDir = null;
      let cueDeflectDir = null;

      if (hitBall) {
        const nx = (hitBall.x - ghostX) / twoR;
        const ny = (hitBall.y - ghostY) / twoR;
        objDir = { x: nx, y: ny };

        // Tangent deflection direction of cue ball after elastic impact
        const dot = dx * nx + dy * ny;
        let tx = dx - dot * nx;
        let ty = dy - dot * ny;
        const tLen = Math.hypot(tx, ty);
        if (tLen > 0.03) {
          cueDeflectDir = { x: tx / tLen, y: ty / tLen, factor: Math.min(1, tLen * 1.4) };
        }
      } else if (railNormal) {
        const dot = dx * railNormal.x + dy * railNormal.y;
        cueDeflectDir = {
          x: dx - 2 * dot * railNormal.x,
          y: dy - 2 * dot * railNormal.y,
          factor: 0.65
        };
      }

      return {
        ghostX,
        ghostY,
        dist: bestT,
        hitBall,
        objDir,
        cueDeflectDir
      };
    }

    // Step simulation with 12 substeps per frame for rock-solid multi-ball collisions & spin
    step(balls, dt, events) {
      const subSteps = 12;
      const subDt = dt / subSteps;
      const R = this.BALL_R;
      const twoR = R * 2;
      const aSlide = this.MU_SLIDE * this.GRAVITY;

      for (let step = 0; step < subSteps; step++) {
        // 1. Advance positions, cloth slip/roll friction, and 3D rotation matrices
        for (let i = 0; i < balls.length; i++) {
          const b = balls[i];

          if (b.pocketing) {
            b.pocketAnim += subDt * 3.4;
            const pk = b.pocketTarget;
            b.x += (pk.x - b.x) * Math.min(1, subDt * 14);
            b.y += (pk.y - b.y) * Math.min(1, subDt * 14);
            b.z = R - Math.min(1, b.pocketAnim) * 0.115;
            rotateMat3World(b.rot, 1, 0.5, 0, subDt * 8);
            if (b.pocketAnim >= 1) {
              b.pocketing = false;
              b.active = false;
              b.vx = b.vy = b.wx = b.wy = b.wz = 0;
            }
            continue;
          }

          if (!b.active) continue;

          // Cloth contact point slip velocity: u = (vx - R * wy, vy + R * wx)
          const ux = b.vx - R * b.wy;
          const uy = b.vy + R * b.wx;
          const uMag = Math.hypot(ux, uy);

          if (uMag > 0.014) {
            // Sliding regime: kinetic friction converts slip into pure rolling (Follow / Stun / Draw!)
            const dvMax = uMag / 3.5; // exact impulse cap so slip doesn't overshoot zero!
            const dv = Math.min(dvMax, aSlide * subDt);
            const nx = ux / uMag;
            const ny = uy / uMag;

            b.vx -= nx * dv;
            b.vy -= ny * dv;

            const dOmega = (2.5 * dv) / R;
            b.wy += nx * dOmega;
            b.wx -= ny * dOmega;
          } else {
            // Pure rolling regime: rolling resistance slows ball smoothly to rest
            const spd = Math.hypot(b.vx, b.vy);
            if (spd > this.STOP_EPS) {
              const newSpd = Math.max(0, spd - this.ROLL_DECEL * subDt);
              const ratio = newSpd / spd;
              b.vx *= ratio;
              b.vy *= ratio;
              b.wy = b.vx / R;
              b.wx = -b.vy / R;
            } else {
              b.vx = 0;
              b.vy = 0;
              b.wx = 0;
              b.wy = 0;
            }
          }

          // Vertical sidespin (English) decay on cloth
          if (Math.abs(b.wz) > 0.05) {
            const signZ = b.wz > 0 ? 1 : -1;
            b.wz -= signZ * Math.min(Math.abs(b.wz), this.SPIN_Z_DECEL * subDt);
          } else {
            b.wz = 0;
          }

          // Integrate linear position
          b.x += b.vx * subDt;
          b.y += b.vy * subDt;
          b.z = R;

          // Integrate 3D ball orientation matrix around angular velocity vector (wx, wy, wz)
          const wMag = Math.hypot(b.wx, b.wy, b.wz);
          if (wMag > 0.001) {
            rotateMat3World(b.rot, b.wx / wMag, b.wy / wMag, b.wz / wMag, wMag * subDt);
          }
        }

        // 2. Check Pocket Captures BEFORE rail collisions so balls drop cleanly into pocket throats
        for (let i = 0; i < balls.length; i++) {
          const b = balls[i];
          if (!b.active || b.pocketing) continue;

          for (let p = 0; p < this.pockets.length; p++) {
            const pk = this.pockets[p];
            const dist = Math.hypot(b.x - pk.x, b.y - pk.y);
            if (dist < pk.captureR) {
              b.pocketing = true;
              b.pocketAnim = 0;
              b.pocketTarget = pk;
              b.vx *= 0.25;
              b.vy *= 0.25;
              if (events && events.onPocket) {
                events.onPocket(b, pk);
              }
              break;
            }
          }
        }

        // 3. Cushion & Pocket-Jaw Line Segment Collisions
        for (let i = 0; i < balls.length; i++) {
          const b = balls[i];
          if (!b.active || b.pocketing) continue;

          for (let s = 0; s < this.segments.length; s++) {
            const seg = this.segments[s];
            const abx = seg.bx - seg.ax;
            const aby = seg.by - seg.ay;
            const t = Math.max(0, Math.min(1, ((b.x - seg.ax) * abx + (b.y - seg.ay) * aby) / seg.lenSq));
            const qx = seg.ax + t * abx;
            const qy = seg.ay + t * aby;

            const dx = b.x - qx;
            const dy = b.y - qy;
            const dist = Math.hypot(dx, dy);

            if (dist < R && dist > 1e-6) {
              const nx = dx / dist;
              const ny = dy / dist;

              // Separate ball out of cushion
              b.x = qx + nx * R;
              b.y = qy + ny * R;

              const vn = b.vx * nx + b.vy * ny;
              if (vn < 0) {
                const impactSpd = -vn;
                const e = seg.isJaw ? this.jawRestitution : this.RESTITUTION_RAIL;

                // Tangent vector tau = (-ny, nx): Right English (wz > 0) throws along +tau!
                const tx = -ny;
                const ty = nx;
                const vt = b.vx * tx + b.vy * ty;
                const englishThrow = b.wz * R * 0.24;
                const newVt = vt * 0.90 + englishThrow;
                const newVn = impactSpd * e;

                b.vx = nx * newVn + tx * newVt;
                b.vy = ny * newVn + ty * newVt;
                b.wz *= 0.62;

                if (events && events.onRailHit) {
                  events.onRailHit(b, impactSpd);
                }
              }
            }
          }
        }

        // 4. Ball-Ball Elastic Collisions (2 relaxation passes for tight 15-ball rack break stability)
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < balls.length; i++) {
            const a = balls[i];
            if (!a.active || a.pocketing) continue;

            for (let j = i + 1; j < balls.length; j++) {
              const b = balls[j];
              if (!b.active || b.pocketing) continue;

              const dx = b.x - a.x;
              const dy = b.y - a.y;
              const dist = Math.hypot(dx, dy);

              if (dist < twoR && dist > 1e-7) {
                const nx = dx / dist;
                const ny = dy / dist;

                // Positional separation (50% each)
                const overlap = (twoR - dist) * 0.502;
                a.x -= nx * overlap;
                a.y -= ny * overlap;
                b.x += nx * overlap;
                b.y += ny * overlap;

                // Relative velocity along collision normal
                const rvx = b.vx - a.vx;
                const rvy = b.vy - a.vy;
                const relVn = rvx * nx + rvy * ny;

                if (relVn < 0) {
                  const jImpulse = -(1 + this.RESTITUTION_BALL) * relVn * 0.5;
                  a.vx -= jImpulse * nx;
                  a.vy -= jImpulse * ny;
                  b.vx += jImpulse * nx;
                  b.vy += jImpulse * ny;

                  // Slight spin-induced throw between phenolic balls
                  const tx = -ny;
                  const ty = nx;
                  const spinThrow = (a.wz - b.wz) * R * 0.025;
                  a.vx += tx * spinThrow;
                  a.vy += ty * spinThrow;
                  b.vx -= tx * spinThrow;
                  b.vy -= ty * spinThrow;

                  if (pass === 0 && events && events.onBallHit) {
                    events.onBallHit(a, b, -relVn);
                  }
                }
              }
            }
          }
        }
      }
    }
  }

  Pool3D.BALL_COLORS = BALL_COLORS;
  Pool3D.POCKET_PROFILES = POCKET_PROFILES;
  Pool3D.BilliardPhysics = BilliardPhysics;

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { BALL_COLORS, POCKET_PROFILES, BilliardPhysics };
  }
})(typeof window !== 'undefined' ? window : globalThis);
