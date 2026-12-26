(function () {
  'use strict';
  window.Pool3D = window.Pool3D || {};

  // ===================== 4x4 MATRIX UTILITIES =====================
  function mat4Create() {
    const m = new Float32Array(16);
    m[0] = m[5] = m[10] = m[15] = 1;
    return m;
  }

  function mat4Perspective(out, fovy, aspect, near, far) {
    const f = 1.0 / Math.tan(fovy * 0.5);
    const nf = 1.0 / (near - far);
    out.fill(0);
    out[0] = f / aspect;
    out[5] = f;
    out[10] = (far + near) * nf;
    out[11] = -1;
    out[14] = 2 * far * near * nf;
    return out;
  }

  function mat4LookAt(out, eye, target, up) {
    let zx = eye[0] - target[0];
    let zy = eye[1] - target[1];
    let zz = eye[2] - target[2];
    let len = Math.hypot(zx, zy, zz) || 1;
    zx /= len; zy /= len; zz /= len;

    let xx = up[1] * zz - up[2] * zy;
    let xy = up[2] * zx - up[0] * zz;
    let xz = up[0] * zy - up[1] * zx;
    len = Math.hypot(xx, xy, xz) || 1;
    xx /= len; xy /= len; xz /= len;

    const yx = zy * xz - zz * xy;
    const yy = zz * xx - zx * xz;
    const yz = zx * xy - zy * xx;

    out[0] = xx; out[1] = yx; out[2] = zx; out[3] = 0;
    out[4] = xy; out[5] = yy; out[6] = zy; out[7] = 0;
    out[8] = xz; out[9] = yz; out[10] = zz; out[11] = 0;
    out[12] = -(xx * eye[0] + xy * eye[1] + xz * eye[2]);
    out[13] = -(yx * eye[0] + yy * eye[1] + yz * eye[2]);
    out[14] = -(zx * eye[0] + zy * eye[1] + zz * eye[2]);
    out[15] = 1;
    return out;
  }

  function mat4Multiply(out, a, b) {
    const a00 = a[0], a01 = a[1], a02 = a[2], a03 = a[3];
    const a10 = a[4], a11 = a[5], a12 = a[6], a13 = a[7];
    const a20 = a[8], a21 = a[9], a22 = a[10], a23 = a[11];
    const a30 = a[12], a31 = a[13], a32 = a[14], a33 = a[15];

    for (let c = 0; c < 4; c++) {
      const b0 = b[c * 4], b1 = b[c * 4 + 1], b2 = b[c * 4 + 2], b3 = b[c * 4 + 3];
      out[c * 4]     = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
      out[c * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
      out[c * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
      out[c * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
    }
    return out;
  }

  // ===================== PROCEDURAL TEXTURE GENERATORS =====================
  const FELT_THEMES = {
    green: { main: '#146c43', cushion: '#0f5736', dark: '#0b4228' },
    blue:  { main: '#155e95', cushion: '#104a78', dark: '#0b3559' },
    red:   { main: '#7f1d2d', cushion: '#661523', dark: '#4c0f1a' }
  };

  function createBallCanvasTexture(ballId, hexColor) {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 256;
    const ctx = cv.getContext('2d');

    // Ivory phenolic base
    ctx.fillStyle = '#f8f6f0';
    ctx.fillRect(0, 0, 512, 256);

    if (ballId === 0) {
      // Aramith Pro-Cup Measles Cue Ball (6 red dots so player sees 3D spin clearly!)
      ctx.fillStyle = '#dc2626';
      [[64, 128], [192, 128], [320, 128], [448, 128]].forEach(([cx, cy]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 13, 0, Math.PI * 2);
        ctx.fill();
      });
      // Polar caps
      ctx.fillRect(0, 0, 512, 12);
      ctx.fillRect(0, 244, 512, 12);
      return cv;
    }

    const isStripe = ballId >= 9;
    if (!isStripe) {
      // Solid colored sphere
      ctx.fillStyle = hexColor;
      ctx.fillRect(0, 0, 512, 256);
    } else {
      // Equatorial colored stripe band
      ctx.fillStyle = hexColor;
      ctx.fillRect(0, 128 - 58, 512, 116);
    }

    // Two opposite white number discs on equator (u = 0.25 -> x=128, u = 0.75 -> x=384)
    [128, 384].forEach((cx) => {
      ctx.beginPath();
      ctx.arc(cx, 128, 40, 0, Math.PI * 2);
      ctx.fillStyle = '#fbfaf5';
      ctx.fill();

      ctx.fillStyle = '#0f172a';
      ctx.font = '900 40px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ballId), cx, 129);

      // Classic underline under 6 and 9
      if (ballId === 6 || ballId === 9) {
        ctx.fillRect(cx - 13, 151, 26, 4);
      }
    });

    return cv;
  }

  function createPyramidBallCanvasTexture(ballId) {
    const cv = document.createElement('canvas');
    cv.width = 512;
    cv.height = 256;
    const ctx = cv.getContext('2d');

    if (ballId === 0) {
      // Classic Russian Pyramid dark-ruby cue ball with subtle spin dots
      ctx.fillStyle = '#7f1d1d';
      ctx.fillRect(0, 0, 512, 256);
      ctx.fillStyle = '#fca5a5';
      [[64, 128], [192, 128], [320, 128], [448, 128]].forEach(([cx, cy]) => {
        ctx.beginPath();
        ctx.arc(cx, cy, 8, 0, Math.PI * 2);
        ctx.fill();
      });
      return cv;
    }

    // Classic ivory-bone Russian Pyramid object ball (1..15)
    ctx.fillStyle = '#f6f1e3';
    ctx.fillRect(0, 0, 512, 256);

    [128, 384].forEach((cx) => {
      ctx.beginPath();
      ctx.arc(cx, 128, 38, 0, Math.PI * 2);
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#0f172a';
      ctx.font = '900 38px "Segoe UI", Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(ballId), cx, 129);
      if (ballId === 6 || ballId === 9) {
        ctx.fillRect(cx - 12, 150, 24, 3.5);
      }
    });
    return cv;
  }
  function createFeltCanvas(baseHex) {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = baseHex;
    ctx.fillRect(0, 0, 256, 256);

    // Subtle worsted wool weave micro-grain
    for (let i = 0; i < 3800; i++) {
      const x = Math.random() * 256;
      const y = Math.random() * 256;
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,255,255,0.032)' : 'rgba(0,0,0,0.038)';
      ctx.fillRect(x, y, 2, 2);
    }
    return cv;
  }

  function createWoodCanvas() {
    const cv = document.createElement('canvas');
    cv.width = 256;
    cv.height = 256;
    const ctx = cv.getContext('2d');

    const grad = ctx.createLinearGradient(0, 0, 256, 256);
    grad.addColorStop(0, '#4a1f10');
    grad.addColorStop(0.5, '#5c2815');
    grad.addColorStop(1, '#3c170b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    for (let i = 0; i < 110; i++) {
      const y = (i / 110) * 256;
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(25, 8, 2, 0.24)' : 'rgba(140, 72, 35, 0.14)';
      ctx.lineWidth = 1 + Math.random() * 2.2;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.bezierCurveTo(85, y + (Math.random() - 0.5) * 10, 170, y + (Math.random() - 0.5) * 10, 256, y);
      ctx.stroke();
    }
    return cv;
  }

  function createShadowCanvas() {
    const cv = document.createElement('canvas');
    cv.width = 128;
    cv.height = 128;
    const ctx = cv.getContext('2d');
    const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
    g.addColorStop(0, 'rgba(0, 0, 0, 0.65)');
    g.addColorStop(0.45, 'rgba(0, 0, 0, 0.32)');
    g.addColorStop(1, 'rgba(0, 0, 0, 0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
    return cv;
  }

  // ===================== MESH BUILDER HELPER =====================
  class MeshBuilder {
    constructor() {
      this.positions = [];
      this.normals = [];
      this.uvs = [];
      this.indices = [];
    }

    addVertex(px, py, pz, nx, ny, nz, u, v) {
      const idx = this.positions.length / 3;
      this.positions.push(px, py, pz);
      this.normals.push(nx, ny, nz);
      this.uvs.push(u, v);
      return idx;
    }

    addQuad(p0, p1, p2, p3, uvScale = 1) {
      const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2];
      const vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
      let nx = uy * vz - uz * vy;
      let ny = uz * vx - ux * vz;
      let nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;

      const uLen = Math.hypot(ux, uy, uz) * uvScale;
      const vLen = Math.hypot(vx, vy, vz) * uvScale;

      const i0 = this.addVertex(p0[0], p0[1], p0[2], nx, ny, nz, 0, 0);
      const i1 = this.addVertex(p1[0], p1[1], p1[2], nx, ny, nz, uLen, 0);
      const i2 = this.addVertex(p2[0], p2[1], p2[2], nx, ny, nz, uLen, vLen);
      const i3 = this.addVertex(p3[0], p3[1], p3[2], nx, ny, nz, 0, vLen);

      this.indices.push(i0, i1, i2, i0, i2, i3);
    }

    addBox(minX, minY, minZ, maxX, maxY, maxZ, uvScale = 1.5) {
      // Top (+Z)
      this.addQuad([minX, minY, maxZ], [maxX, minY, maxZ], [maxX, maxY, maxZ], [minX, maxY, maxZ], uvScale);
      // Bottom (-Z)
      this.addQuad([minX, maxY, minZ], [maxX, maxY, minZ], [maxX, minY, minZ], [minX, minY, minZ], uvScale);
      // Front (-Y)
      this.addQuad([minX, minY, minZ], [maxX, minY, minZ], [maxX, minY, maxZ], [minX, minY, maxZ], uvScale);
      // Back (+Y)
      this.addQuad([maxX, maxY, minZ], [minX, maxY, minZ], [minX, maxY, maxZ], [maxX, maxY, maxZ], uvScale);
      // Left (-X)
      this.addQuad([minX, maxY, minZ], [minX, minY, minZ], [minX, minY, maxZ], [minX, maxY, maxZ], uvScale);
      // Right (+X)
      this.addQuad([maxX, minY, minZ], [maxX, maxY, minZ], [maxX, maxY, maxZ], [maxX, minY, maxZ], uvScale);
    }

    addDisc(cx, cy, cz, r, segments = 24) {
      const centerIdx = this.addVertex(cx, cy, cz, 0, 0, 1, 0.5, 0.5);
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        this.addVertex(cx + c * r, cy + s * r, cz, 0, 0, 1, 0.5 + c * 0.5, 0.5 + s * 0.5);
        if (i > 0) {
          this.indices.push(centerIdx, centerIdx + i, centerIdx + i + 1);
        }
      }
    }

    addCylinderZ(cx, cy, z0, z1, r0, r1, segments = 20) {
      const base = this.positions.length / 3;
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        const u = i / segments;
        this.addVertex(cx + c * r0, cy + s * r0, z0, c, s, 0, u, 0);
        this.addVertex(cx + c * r1, cy + s * r1, z1, c, s, 0, u, 1);
      }
      for (let i = 0; i < segments; i++) {
        const k = base + i * 2;
        this.indices.push(k, k + 2, k + 3, k, k + 3, k + 1);
      }
    }

    // Tapered cylinder along +X axis (for 3D Cue Stick: x0..x1)
    addCylinderX(x0, x1, r0, r1, u0, u1, segments = 18) {
      const base = this.positions.length / 3;
      for (let i = 0; i <= segments; i++) {
        const a = (i / segments) * Math.PI * 2;
        const c = Math.cos(a), s = Math.sin(a);
        const v = i / segments;
        this.addVertex(x0, c * r0, s * r0, 0, c, s, u0, v);
        this.addVertex(x1, c * r1, s * r1, 0, c, s, u1, v);
      }
      for (let i = 0; i < segments; i++) {
        const k = base + i * 2;
        this.indices.push(k, k + 1, k + 3, k, k + 3, k + 2);
      }
    }

    buildGL(gl) {
      const posBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.positions), gl.STATIC_DRAW);

      const normBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, normBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.normals), gl.STATIC_DRAW);

      const uvBuf = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, uvBuf);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(this.uvs), gl.STATIC_DRAW);

      const idxBuf = gl.createBuffer();
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(this.indices), gl.STATIC_DRAW);

      return {
        posBuf,
        normBuf,
        uvBuf,
        idxBuf,
        count: this.indices.length
      };
    }
  }

  function buildSphereGL(gl, radius, latBands = 26, lonBands = 36) {
    const mb = new MeshBuilder();
    for (let lat = 0; lat <= latBands; lat++) {
      const v = lat / latBands;
      const phi = (0.5 - v) * Math.PI; // +pi/2 at v=0 (north) down to -pi/2 at v=1
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);

      for (let lon = 0; lon <= lonBands; lon++) {
        const u = lon / lonBands;
        const theta = u * Math.PI * 2;
        const nx = cosPhi * Math.cos(theta);
        const ny = cosPhi * Math.sin(theta);
        const nz = sinPhi;
        mb.addVertex(nx * radius, ny * radius, nz * radius, nx, ny, nz, u, v);
      }
    }

    const stride = lonBands + 1;
    for (let lat = 0; lat < latBands; lat++) {
      for (let lon = 0; lon < lonBands; lon++) {
        const first = lat * stride + lon;
        const second = first + stride;
        mb.indices.push(first, second, first + 1);
        mb.indices.push(second, second + 1, first + 1);
      }
    }
    return mb.buildGL(gl);
  }

  // ===================== MAIN 3D RENDERER CLASS =====================
  class BilliardRenderer3D {
    constructor(glCanvas, hudCanvas, physics) {
      this.glCanvas = glCanvas;
      this.hudCanvas = hudCanvas;
      this.ctx2d = hudCanvas.getContext('2d');
      this.physics = physics;

      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      this.gl = glCanvas.getContext('webgl', { antialias: true, alpha: false }) ||
                glCanvas.getContext('experimental-webgl', { antialias: true, alpha: false });

      this.feltTheme = 'green';
      this.floatingTexts = [];

      // Camera orbit state
      this.cam = {
        target: [0, 0, physics.BALL_R],
        desiredTarget: [0, 0, physics.BALL_R],
        yaw: 0,           // looking along +X
        pitch: 0.44,      // ~25 deg classic 3D angle
        dist: 1.85,
        topView: false,
        savedPitch: 0.44,
        savedDist: 1.85,
        eye: [-1.6, 0, 0.8],
        fov: 44 * (Math.PI / 180),
        activeFov: 44 * (Math.PI / 180),
        projMat: mat4Create(),
        viewMat: mat4Create(),
        vpMat: mat4Create(),
        modelMat: mat4Create(),
        normMat: new Float32Array(9)
      };

      this.resize();
      if (this.gl) {
        this.initWebGL();
      }
    }

    resize() {
      this.width = window.innerWidth;
      this.height = window.innerHeight;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);

      const pw = Math.floor(this.width * this.dpr);
      const ph = Math.floor(this.height * this.dpr);

      [this.glCanvas, this.hudCanvas].forEach((c) => {
        c.width = pw;
        c.height = ph;
        c.style.width = this.width + 'px';
        c.style.height = this.height + 'px';
      });

      if (this.gl) {
        this.gl.viewport(0, 0, pw, ph);
      }
    }

    initWebGL() {
      const gl = this.gl;

      const vsSource = `
        attribute vec3 aPos;
        attribute vec3 aNormal;
        attribute vec2 aUV;

        uniform mat4 uVP;
        uniform mat4 uModel;
        uniform mat3 uNormalMat;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying vec2 vUV;

        void main() {
          vec4 wp = uModel * vec4(aPos, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(uNormalMat * aNormal);
          vUV = aUV;
          gl_Position = uVP * wp;
        }
      `;

      const fsSource = `
        precision mediump float;

        varying vec3 vWorldPos;
        varying vec3 vNormal;
        varying vec2 vUV;

        uniform vec3 uEyePos;
        uniform vec4 uBaseColor;
        uniform float uRoughness;
        uniform float uMetallic;
        uniform float uUseTex;
        uniform float uUnlit;
        uniform sampler2D uTex;

        vec3 evalLight(vec3 lightPos, vec3 lightCol, vec3 N, vec3 V, vec3 albedo, float rough, float metal) {
          vec3 Lvec = lightPos - vWorldPos;
          float dist = length(Lvec);
          vec3 L = Lvec / max(dist, 0.001);
          vec3 H = normalize(L + V);

          float atten = 1.0 / (1.0 + 0.14 * dist * dist);
          float NdotL = max(dot(N, L), 0.0);

          float shininess = mix(220.0, 8.0, rough);
          float specPow = pow(max(dot(N, H), 0.0), shininess);
          float specStrength = mix(0.95, 0.04, rough);

          vec3 specCol = mix(vec3(1.0), albedo, metal);
          vec3 diffCol = albedo * (1.0 - metal * 0.75);

          return (diffCol * NdotL + specCol * specPow * specStrength * NdotL) * lightCol * atten;
        }

        void main() {
          vec4 texSample = uUseTex > 0.5 ? texture2D(uTex, vUV) : vec4(1.0);
          vec3 albedo = uBaseColor.rgb * texSample.rgb;
          float alpha = uBaseColor.a * texSample.a;

          if (uUnlit > 0.5) {
            gl_FragColor = vec4(albedo, alpha);
            return;
          }

          vec3 N = normalize(vNormal);
          vec3 V = normalize(uEyePos - vWorldPos);

          // Hemisphere ambient (warm overhead lamp glow + subtle green table bounce underneath)
          vec3 skyAmb = vec3(0.24, 0.25, 0.29);
          vec3 groundAmb = vec3(0.08, 0.15, 0.12);
          vec3 ambient = albedo * mix(groundAmb, skyAmb, N.z * 0.5 + 0.5);

          // Twin overhead billiard table lamps
          vec3 l1 = evalLight(vec3(-0.68, 0.0, 1.48), vec3(1.18, 1.14, 1.06), N, V, albedo, uRoughness, uMetallic);
          vec3 l2 = evalLight(vec3( 0.68, 0.0, 1.48), vec3(1.18, 1.14, 1.06), N, V, albedo, uRoughness, uMetallic);

          vec3 color = ambient + l1 + l2;

          // Glossy clearcoat Fresnel sheen for phenolic balls & brass
          if (uRoughness < 0.22) {
            float fresnel = pow(1.0 - max(dot(N, V), 0.0), 3.6);
            color += vec3(0.20, 0.23, 0.28) * fresnel * (1.0 - uRoughness * 3.5);
          }

          // Rectangular overhead pool-lamp vignette across room floor / outer table
          float tableDist = max(abs(vWorldPos.x) / 1.85, abs(vWorldPos.y) / 1.25);
          float spotVignette = 1.0 - smoothstep(0.85, 2.35, tableDist) * 0.68;
          color *= spotVignette;

          gl_FragColor = vec4(color, alpha);
        }
      `;

      const compile = (type, src) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
          console.error('Shader error:', gl.getShaderInfoLog(sh));
        }
        return sh;
      };

      const prog = gl.createProgram();
      gl.attachShader(prog, compile(gl.VERTEX_SHADER, vsSource));
      gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fsSource));
      gl.linkProgram(prog);
      gl.useProgram(prog);
      this.prog = prog;

      this.attribs = {
        pos: gl.getAttribLocation(prog, 'aPos'),
        norm: gl.getAttribLocation(prog, 'aNormal'),
        uv: gl.getAttribLocation(prog, 'aUV')
      };
      gl.enableVertexAttribArray(this.attribs.pos);
      gl.enableVertexAttribArray(this.attribs.norm);
      gl.enableVertexAttribArray(this.attribs.uv);

      this.uniforms = {
        vp: gl.getUniformLocation(prog, 'uVP'),
        model: gl.getUniformLocation(prog, 'uModel'),
        normMat: gl.getUniformLocation(prog, 'uNormalMat'),
        eye: gl.getUniformLocation(prog, 'uEyePos'),
        baseColor: gl.getUniformLocation(prog, 'uBaseColor'),
        roughness: gl.getUniformLocation(prog, 'uRoughness'),
        metallic: gl.getUniformLocation(prog, 'uMetallic'),
        useTex: gl.getUniformLocation(prog, 'uUseTex'),
        unlit: gl.getUniformLocation(prog, 'uUnlit'),
        tex: gl.getUniformLocation(prog, 'uTex')
      };

      // Build procedural textures (Pool set + Russian Pyramid set!)
      this.ballTextures = {};
      this.pyramidBallTextures = {};
      for (let id = 0; id <= 15; id++) {
        const cv = createBallCanvasTexture(id, window.Pool3D.BALL_COLORS[id]);
        this.ballTextures[id] = this.uploadCanvasTexture(cv, false);
        const pcv = createPyramidBallCanvasTexture(id);
        this.pyramidBallTextures[id] = this.uploadCanvasTexture(pcv, false);
      }

      this.woodTex = this.uploadCanvasTexture(createWoodCanvas(), true);
      this.shadowTex = this.uploadCanvasTexture(createShadowCanvas(), false);
      this.feltTextures = {
        green: this.uploadCanvasTexture(createFeltCanvas(FELT_THEMES.green.main), true),
        blue:  this.uploadCanvasTexture(createFeltCanvas(FELT_THEMES.blue.main), true),
        red:   this.uploadCanvasTexture(createFeltCanvas(FELT_THEMES.red.main), true)
      };

      this.buildSceneMeshes();
    }

    uploadCanvasTexture(canvas, repeat = true) {
      const gl = this.gl;
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, canvas);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const wrap = repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      return tex;
    }

    buildSceneMeshes() {
      const gl = this.gl;
      const p = this.physics;
      const HL = p.HALF_L;
      const HW = p.HALF_W;
      const RD = p.RAIL_DEPTH;
      const railOuterL = HL + 0.185;
      const railOuterW = HW + 0.185;
      const railTopZ = 0.056;
      const noseZ = 0.041;

      // 1. Sphere Mesh for all 16 Billiard Balls
      this.sphereMesh = buildSphereGL(gl, p.BALL_R, 26, 36);

      // 2. Unit Shadow Quad Mesh
      const shadowMB = new MeshBuilder();
      const sr = p.BALL_R * 1.48;
      shadowMB.addQuad([-sr, -sr, 0], [sr, -sr, 0], [sr, sr, 0], [-sr, sr, 0], 1 / (2 * sr));
      this.shadowMesh = shadowMB.buildGL(gl);

      // 3. Lounge Room Floor
      const floorMB = new MeshBuilder();
      floorMB.addQuad([-4.2, -3.2, -0.78], [4.2, -3.2, -0.78], [4.2, 3.2, -0.78], [-4.2, 3.2, -0.78], 0.8);
      this.floorMesh = floorMB.buildGL(gl);

      // 4. Playing Felt Bed + Table Lines
      const feltMB = new MeshBuilder();
      feltMB.addQuad(
        [-HL - RD - 0.02, -HW - RD - 0.02, 0],
        [ HL + RD + 0.02, -HW - RD - 0.02, 0],
        [ HL + RD + 0.02,  HW + RD + 0.02, 0],
        [-HL - RD - 0.02,  HW + RD + 0.02, 0],
        1.8
      );
      this.feltMesh = feltMB.buildGL(gl);

      // Head string baulk line & foot spot marker
      const markingsMB = new MeshBuilder();
      markingsMB.addQuad(
        [p.HEAD_STRING_X - 0.0025, -HW, 0.0008],
        [p.HEAD_STRING_X + 0.0025, -HW, 0.0008],
        [p.HEAD_STRING_X + 0.0025,  HW, 0.0008],
        [p.HEAD_STRING_X - 0.0025,  HW, 0.0008],
        1
      );
      markingsMB.addDisc(p.FOOT_SPOT_X, 0, 0.0009, 0.010, 16);
      markingsMB.addDisc(p.HEAD_STRING_X, 0, 0.0009, 0.008, 16);
      this.markingsMesh = markingsMB.buildGL(gl);

      // 5–8. Dynamic Cushions, Pockets, Wood Rails & Brass Castings (morphs with American / Russian pocket size!)
      this.rebuildPocketGeometry();

      // 9. 18 Mother-of-Pearl Diamond Sights along rails
      const inL = HL + RD;
      const inW = HW + RD;
      const sightsMB = new MeshBuilder();
      const addDiamond = (cx, cy) => {
        const r = 0.0085;
        sightsMB.addQuad(
          [cx - r, cy, railTopZ + 0.001],
          [cx, cy - r, railTopZ + 0.001],
          [cx + r, cy, railTopZ + 0.001],
          [cx, cy + r, railTopZ + 0.001],
          1
        );
      };
      const railMidY = (inW + railOuterW) * 0.5;
      const railMidX = (inL + railOuterL) * 0.5;
      [-3, -2, -1, 1, 2, 3].forEach((k) => {
        const sx = (k / 4) * HL;
        addDiamond(sx, railMidY);
        addDiamond(sx, -railMidY);
      });
      [-1, 0, 1].forEach((k) => {
        const sy = (k / 2) * HW;
        addDiamond(-railMidX, sy);
        addDiamond(railMidX, sy);
      });
      this.sightsMesh = sightsMB.buildGL(gl);

      // 10. 3D Cue Stick (segmented along -X from tip x=0 back to butt x=-1.46)
      // Tip (blue chalk), Ferrule (ivory), Shaft (warm maple), Butt (dark rosewood/wrap)
      const tipMB = new MeshBuilder();
      tipMB.addCylinderX(-0.014, 0.0, 0.0064, 0.0060, 0, 1);
      this.cueTipMesh = tipMB.buildGL(gl);

      const ferruleMB = new MeshBuilder();
      ferruleMB.addCylinderX(-0.036, -0.014, 0.0067, 0.0064, 0, 1);
      this.cueFerruleMesh = ferruleMB.buildGL(gl);

      const shaftMB = new MeshBuilder();
      shaftMB.addCylinderX(-0.78, -0.036, 0.0108, 0.0067, 0, 1);
      this.cueShaftMesh = shaftMB.buildGL(gl);

      const buttMB = new MeshBuilder();
      buttMB.addCylinderX(-1.46, -0.78, 0.0160, 0.0108, 0, 1);
      this.cueButtMesh = buttMB.buildGL(gl);

      // Colored team grip wrap band on the cue stick butt
      const wrapMB = new MeshBuilder();
      wrapMB.addCylinderX(-1.28, -0.88, 0.0149, 0.0117, 0, 1);
      this.cueWrapMesh = wrapMB.buildGL(gl);
    }

    disposeMesh(mesh) {
      if (!mesh || !this.gl) return;
      const gl = this.gl;
      if (gl.deleteBuffer) {
        if (mesh.posBuf) gl.deleteBuffer(mesh.posBuf);
        if (mesh.normBuf) gl.deleteBuffer(mesh.normBuf);
        if (mesh.uvBuf) gl.deleteBuffer(mesh.uvBuf);
        if (mesh.idxBuf) gl.deleteBuffer(mesh.idxBuf);
      }
    }

    // Dynamically rebuild 3D rubber cushions, pocket jaws & holes whenever American/Tournament/Russian pocket size changes!
    rebuildPocketGeometry() {
      const gl = this.gl;
      if (!gl) return;

      this.disposeMesh(this.cushionsMesh);
      this.disposeMesh(this.pocketsMesh);
      this.disposeMesh(this.woodMesh);
      this.disposeMesh(this.brassMesh);

      const p = this.physics;
      const HL = p.HALF_L;
      const HW = p.HALF_W;
      const RD = p.RAIL_DEPTH;
      const railOuterL = HL + 0.185;
      const railOuterW = HW + 0.185;
      const railTopZ = 0.056;
      const noseZ = 0.041;

      const cushMB = new MeshBuilder();
      p.cushionPolys.forEach((poly) => {
        const nA = poly.noseA, nB = poly.noseB, oB = poly.outerB, oA = poly.outerA;
        cushMB.addQuad([nA.x, nA.y, noseZ], [nB.x, nB.y, noseZ], [oB.x, oB.y, railTopZ - 0.002], [oA.x, oA.y, railTopZ - 0.002], 2.2);
        cushMB.addQuad([nB.x, nB.y, noseZ], [nA.x, nA.y, noseZ], [oA.x, oA.y, 0.002], [oB.x, oB.y, 0.002], 2.2);
        cushMB.addQuad([oA.x, oA.y, 0], [nA.x, nA.y, 0.002], [nA.x, nA.y, noseZ], [oA.x, oA.y, railTopZ - 0.002], 2.2);
        cushMB.addQuad([nB.x, nB.y, 0.002], [oB.x, oB.y, 0], [oB.x, oB.y, railTopZ - 0.002], [nB.x, nB.y, noseZ], 2.2);
      });
      this.cushionsMesh = cushMB.buildGL(gl);

      const pocketMB = new MeshBuilder();
      p.pockets.forEach((pk) => {
        pocketMB.addDisc(pk.x, pk.y, 0.0018, pk.visualR, 28);
        pocketMB.addCylinderZ(pk.x, pk.y, -0.05, 0.048, pk.visualR * 0.98, pk.visualR * 1.02, 24);
      });
      this.pocketsMesh = pocketMB.buildGL(gl);

      const woodMB = new MeshBuilder();
      const inL = HL + RD;
      const inW = HW + RD;
      const cornerGap = Math.max(0.055, p.CORNER_MOUTH + 0.008);
      const sideGap = Math.max(0.046, p.SIDE_MOUTH + 0.004);

      [-1, 1].forEach((sy) => {
        const yMin = sy > 0 ? inW : -railOuterW;
        const yMax = sy > 0 ? railOuterW : -inW;
        woodMB.addBox(-inL + cornerGap * 0.4, yMin, -0.04, -sideGap, yMax, railTopZ, 1.4);
        woodMB.addBox( sideGap, yMin, -0.04,  inL - cornerGap * 0.4, yMax, railTopZ, 1.4);
      });

      [-1, 1].forEach((sx) => {
        const xMin = sx > 0 ? inL : -railOuterL;
        const xMax = sx > 0 ? railOuterL : -inL;
        woodMB.addBox(xMin, -inW + cornerGap * 0.4, -0.04, xMax, inW - cornerGap * 0.4, railTopZ, 1.4);
      });

      woodMB.addBox(-railOuterL + 0.05, -railOuterW + 0.05, -0.24, railOuterL - 0.05, railOuterW - 0.05, -0.005, 1.1);

      [[-HL * 0.78, -HW * 0.74], [HL * 0.78, -HW * 0.74], [-HL * 0.78, HW * 0.74], [HL * 0.78, HW * 0.74]].forEach(([lx, ly]) => {
        woodMB.addCylinderZ(lx, ly, -0.78, -0.22, 0.058, 0.092, 18);
      });
      this.woodMesh = woodMB.buildGL(gl);

      const brassMB = new MeshBuilder();
      [-1, 1].forEach((sx) => {
        [-1, 1].forEach((sy) => {
          const cx0 = sx > 0 ? (inL - 0.04) : -railOuterL;
          const cx1 = sx > 0 ? railOuterL : (-inL + 0.04);
          const cy0 = sy > 0 ? (inW - 0.04) : -railOuterW;
          const cy1 = sy > 0 ? railOuterW : (-inW + 0.04);
          brassMB.addBox(cx0, cy0, -0.042, cx1, cy1, railTopZ + 0.002, 2);
        });
      });
      [-1, 1].forEach((sy) => {
        const y0 = sy > 0 ? (inW + 0.032) : -railOuterW;
        const y1 = sy > 0 ? railOuterW : (-inW - 0.032);
        brassMB.addBox(-sideGap, y0, -0.042, sideGap, y1, railTopZ + 0.002, 2);
      });
      [[-HL * 0.78, -HW * 0.74], [HL * 0.78, -HW * 0.74], [-HL * 0.78, HW * 0.74], [HL * 0.78, HW * 0.74]].forEach(([lx, ly]) => {
        brassMB.addCylinderZ(lx, ly, -0.78, -0.71, 0.062, 0.061, 18);
      });
      this.brassMesh = brassMB.buildGL(gl);
    }

    setFeltTheme(themeName) {
      if (FELT_THEMES[themeName]) {
        this.feltTheme = themeName;
      }
    }

    toggleTopView() {
      const c = this.cam;
      c.topView = !c.topView;
      if (c.topView) {
        c.savedPitch = c.pitch;
        c.savedDist = c.dist;
      } else {
        c.pitch = c.savedPitch;
        c.dist = c.savedDist;
      }
      return c.topView;
    }

    addFloatingText(text, x, y, z, color = '#facc15') {
      this.floatingTexts.push({
        text,
        x,
        y,
        z,
        life: 1.3,
        maxLife: 1.3,
        color
      });
    }

    updateCamera(game, dt) {
      const c = this.cam;
      const cueBall = game.balls[0];

      if (c.topView) {
        c.desiredTarget = [0, 0, 0];
        const targetPitch = 1.49; // ~85.4 deg overhead tactical view
        const targetDist = 2.68;
        c.pitch += (targetPitch - c.pitch) * Math.min(1, dt * 10);
        c.dist += (targetDist - c.dist) * Math.min(1, dt * 10);
      } else {
        if (game.phase === 'aiming' || game.phase === 'bot_turn') {
          c.desiredTarget = [cueBall.x, cueBall.y, this.physics.BALL_R];
          // Lock camera yaw behind cue stick smoothly
          let diff = game.aimYaw - c.yaw;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          c.yaw += diff * Math.min(1, dt * 22);
        } else if (game.phase === 'ball_in_hand') {
          c.desiredTarget = [cueBall.x * 0.45, cueBall.y * 0.45, this.physics.BALL_R];
        } else {
          // Balls rolling: gently pull camera target partway toward table center so player sees whole table action!
          const bx = cueBall.active ? cueBall.x * 0.35 : 0;
          const by = cueBall.active ? cueBall.y * 0.35 : 0;
          c.desiredTarget = [bx, by, this.physics.BALL_R];
        }
      }

      const lerpRate = Math.min(1, dt * 10);
      c.target[0] += (c.desiredTarget[0] - c.target[0]) * lerpRate;
      c.target[1] += (c.desiredTarget[1] - c.target[1]) * lerpRate;
      c.target[2] += (c.desiredTarget[2] - c.target[2]) * lerpRate;

      const aspect = Math.max(0.18, this.width / Math.max(1, this.height));
      const isPortrait = aspect < 0.95;

      // Widen vertical FOV slightly on narrow portrait phone screens so 3D balls & rails stay well-framed
      c.activeFov = isPortrait ? (54 * Math.PI / 180) : c.fov;
      const tanHalfFov = Math.tan(c.activeFov * 0.5);

      let activeDist;
      if (c.topView) {
        if (isPortrait) {
          // Table rotated vertically on portrait smartphones: fit 1.92m width horizontally & 3.45m length vertically!
          const distForWidth = 0.98 / Math.max(0.15, aspect * tanHalfFov);
          const distForHeight = 1.76 / tanHalfFov;
          activeDist = Math.max(distForWidth, distForHeight);
        } else {
          // Landscape / desktop top-down: fit 3.35m length horizontally & 1.95m width vertically
          const distForWidth = 1.72 / Math.max(0.3, aspect * tanHalfFov);
          const distForHeight = 1.02 / tanHalfFov;
          activeDist = Math.max(2.68, distForWidth, distForHeight);
        }
      } else {
        const baseDist = (game.phase === 'rolling') ? Math.max(c.dist, 2.25) : c.dist;
        const portraitBoost = isPortrait ? Math.min(1.42, 1.05 / Math.max(0.42, aspect)) : 1.0;
        activeDist = baseDist * portraitBoost;
      }

      const activePitch = (game.phase === 'rolling' && !c.topView)
        ? Math.max(c.pitch, 0.52)
        : (game.phase === 'ball_in_hand' && !c.topView)
          ? Math.max(c.pitch, 0.72)
          : c.pitch;

      let upVec = [0, 0, 1];
      if (c.topView) {
        if (isPortrait) {
          // Rotate overhead camera 90 deg on portrait phones so 2:1 pool table fills vertical phone screen!
          c.eye[0] = c.target[0] - 0.001;
          c.eye[1] = c.target[1];
          c.eye[2] = c.target[2] + activeDist;
          upVec = [1, 0, 0];
        } else {
          c.eye[0] = c.target[0];
          c.eye[1] = c.target[1] - 0.001;
          c.eye[2] = c.target[2] + activeDist;
        }
      } else {
        const cosP = Math.cos(activePitch);
        const sinP = Math.sin(activePitch);
        c.eye[0] = c.target[0] - Math.cos(c.yaw) * cosP * activeDist;
        c.eye[1] = c.target[1] - Math.sin(c.yaw) * cosP * activeDist;
        c.eye[2] = c.target[2] + sinP * activeDist;
      }

      mat4Perspective(c.projMat, c.activeFov, aspect, 0.06, 18.0);
      mat4LookAt(c.viewMat, c.eye, c.target, upVec);
      mat4Multiply(c.vpMat, c.projMat, c.viewMat);

      for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
        const ft = this.floatingTexts[i];
        ft.z += dt * 0.20;
        ft.life -= dt;
        if (ft.life <= 0) this.floatingTexts.splice(i, 1);
      }
    }

    // Project 3D world point (x, y, z) -> 2D screen pixels { x, y, visible, depth }
    projectToScreen(wx, wy, wz) {
      const m = this.cam.vpMat;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];

      if (cw <= 0.03) {
        return { x: 0, y: 0, visible: false, depth: cw };
      }
      const ndcX = cx / cw;
      const ndcY = cy / cw;
      return {
        x: (ndcX * 0.5 + 0.5) * this.width,
        y: (0.5 - ndcY * 0.5) * this.height,
        visible: true,
        depth: cw
      };
    }

    // Exact ray-plane intersection from 2D mouse pixel (sx, sy) onto world plane z = planeZ
    screenToWorldPlane(sx, sy, planeZ = 0.032) {
      const c = this.cam;
      const ndcX = (sx / this.width) * 2 - 1;
      const ndcY = 1 - (sy / this.height) * 2;

      const aspect = Math.max(0.18, this.width / Math.max(1, this.height));
      const tanHalf = Math.tan((c.activeFov || c.fov) * 0.5);

      // Extract camera basis from viewMat (transpose of upper 3x3)
      const vm = c.viewMat;
      const rx = vm[0], ry = vm[4], rz = vm[8];
      const ux = vm[1], uy = vm[5], uz = vm[9];
      const fx = -vm[2], fy = -vm[6], fz = -vm[10];

      const dirX = fx + rx * (ndcX * aspect * tanHalf) + ux * (ndcY * tanHalf);
      const dirY = fy + ry * (ndcX * aspect * tanHalf) + uy * (ndcY * tanHalf);
      const dirZ = fz + rz * (ndcX * aspect * tanHalf) + uz * (ndcY * tanHalf);

      if (Math.abs(dirZ) < 1e-5) return { x: 0, y: 0 };
      const t = (planeZ - c.eye[2]) / dirZ;
      if (t < 0) return { x: 0, y: 0 };

      return {
        x: c.eye[0] + dirX * t,
        y: c.eye[1] + dirY * t
      };
    }

    bindMesh(mesh) {
      const gl = this.gl;
      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.posBuf);
      gl.vertexAttribPointer(this.attribs.pos, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.normBuf);
      gl.vertexAttribPointer(this.attribs.norm, 3, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ARRAY_BUFFER, mesh.uvBuf);
      gl.vertexAttribPointer(this.attribs.uv, 2, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.idxBuf);
    }

    drawMesh(mesh, modelMat, normMat, opts) {
      const gl = this.gl;
      const u = this.uniforms;

      this.bindMesh(mesh);
      gl.uniformMatrix4fv(u.model, false, modelMat);
      gl.uniformMatrix3fv(u.normMat, false, normMat);
      gl.uniform4fv(u.baseColor, opts.color || [1, 1, 1, 1]);
      gl.uniform1f(u.roughness, opts.roughness !== undefined ? opts.roughness : 0.5);
      gl.uniform1f(u.metallic, opts.metallic || 0.0);
      gl.uniform1f(u.unlit, opts.unlit ? 1.0 : 0.0);

      if (opts.tex) {
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, opts.tex);
        gl.uniform1i(u.tex, 0);
        gl.uniform1f(u.useTex, 1.0);
      } else {
        gl.uniform1f(u.useTex, 0.0);
      }

      gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    }

    hexToRgba(hex, alpha = 1) {
      const v = parseInt(hex.slice(1), 16);
      return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255, alpha];
    }

    render(game) {
      if (this.gl) {
        this.renderWebGL(game);
      }
      this.render2DOverlay(game);
    }

    renderWebGL(game) {
      const gl = this.gl;
      const u = this.uniforms;
      const c = this.cam;

      gl.clearColor(0.035, 0.05, 0.09, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      gl.disable(gl.BLEND);

      gl.useProgram(this.prog);
      gl.uniformMatrix4fv(u.vp, false, c.vpMat);
      gl.uniform3fv(u.eye, c.eye);

      const idModel = mat4Create();
      const idNorm = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);

      const theme = FELT_THEMES[this.feltTheme] || FELT_THEMES.green;
      const feltTex = this.feltTextures[this.feltTheme] || this.feltTextures.green;

      // 1. Lounge Floor
      this.drawMesh(this.floorMesh, idModel, idNorm, {
        color: [0.11, 0.13, 0.19, 1],
        roughness: 0.78
      });

      // 2. Mahogany Wood Frame & Legs
      this.drawMesh(this.woodMesh, idModel, idNorm, {
        tex: this.woodTex,
        color: [1, 1, 1, 1],
        roughness: 0.30
      });

      // 3. Brass Corner & Side Plates
      this.drawMesh(this.brassMesh, idModel, idNorm, {
        color: [0.85, 0.68, 0.28, 1],
        roughness: 0.18,
        metallic: 0.72
      });

      // 4. Playing Felt Bed
      this.drawMesh(this.feltMesh, idModel, idNorm, {
        tex: feltTex,
        color: [1, 1, 1, 1],
        roughness: 0.90
      });

      // 5. Baulk Line & Spots
      this.drawMesh(this.markingsMesh, idModel, idNorm, {
        color: [1, 1, 1, 0.35],
        roughness: 0.9
      });

      // 6. Beveled Rubber Cushions
      this.drawMesh(this.cushionsMesh, idModel, idNorm, {
        tex: feltTex,
        color: [0.90, 0.93, 0.91, 1],
        roughness: 0.84
      });

      // 7. Sunken Black Pocket Wells
      this.drawMesh(this.pocketsMesh, idModel, idNorm, {
        color: [0.02, 0.02, 0.03, 1],
        unlit: true
      });

      // 8. Diamond Sights
      this.drawMesh(this.sightsMesh, idModel, idNorm, {
        color: [0.94, 0.92, 0.85, 1],
        roughness: 0.22
      });

      // 9. Soft Projected Ball Shadows on Felt (with Alpha Blending, Depth-Write off)
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.depthMask(false);

      const m = c.modelMat;
      this.bindMesh(this.shadowMesh);
      for (let i = 0; i < game.balls.length; i++) {
        const b = game.balls[i];
        if (!b.active || b.pocketing) continue;

        m.fill(0);
        m[0] = 1; m[5] = 1; m[10] = 1; m[15] = 1;
        // Slight outward offset from table center lamps for realistic overhead shadow
        m[12] = b.x + b.x * 0.012;
        m[13] = b.y + b.y * 0.015;
        m[14] = 0.0014;

        this.drawMesh(this.shadowMesh, m, idNorm, {
          tex: this.shadowTex,
          color: [1, 1, 1, 0.82],
          unlit: true
        });
      }

      gl.depthMask(true);
      gl.disable(gl.BLEND);

      // 10. All 16 Glossy 3D Rotating Billiard Balls!
      const nm = c.normMat;
      for (let i = 0; i < game.balls.length; i++) {
        const b = game.balls[i];
        if (!b.active && !b.pocketing) continue;

        const r = b.rot;
        // Convert row-major 3x3 orientation matrix `b.rot` to column-major WebGL mat4 & mat3
        m[0] = r[0]; m[1] = r[3]; m[2] = r[6]; m[3] = 0;
        m[4] = r[1]; m[5] = r[4]; m[6] = r[7]; m[7] = 0;
        m[8] = r[2]; m[9] = r[5]; m[10] = r[8]; m[11] = 0;
        m[12] = b.x; m[13] = b.y; m[14] = b.z; m[15] = 1;

        nm[0] = r[0]; nm[1] = r[3]; nm[2] = r[6];
        nm[3] = r[1]; nm[4] = r[4]; nm[5] = r[7];
        nm[6] = r[2]; nm[7] = r[5]; nm[8] = r[8];

        const isGhostPlacement = b.id === 0 && game.phase === 'ball_in_hand';
        if (isGhostPlacement) {
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        }

        const tint = isGhostPlacement
          ? (game.cuePlacementValid ? [0.75, 1.0, 0.85, 0.78] : [1.0, 0.45, 0.45, 0.75])
          : [1, 1, 1, 1];

        const activeTexSet = (game.settings && game.settings.mode === 'pyramid')
          ? this.pyramidBallTextures
          : this.ballTextures;

        this.drawMesh(this.sphereMesh, m, nm, {
          tex: activeTexSet[b.id],
          color: tint,
          roughness: 0.085,
          metallic: 0.0
        });

        if (isGhostPlacement) {
          gl.disable(gl.BLEND);
        }
      }

      // 11. 3D Tapered Cue Stick (visible during aiming, striking animation, or AI bot turn)
      if ((game.phase === 'aiming' || game.phase === 'bot_turn' || game.cueStrikeAnim > 0) &&
          game.balls[0].active) {
        this.renderCueStick3D(game);
      }
    }

    renderCueStick3D(game) {
      const cueBall = game.balls[0];
      const R = this.physics.BALL_R;
      const yaw = game.aimYaw;
      const cuePitch = 0.14; // ~8 deg upward clearance over wooden rails

      const cy = Math.cos(yaw), sy = Math.sin(yaw);
      const cp = Math.cos(cuePitch), sp = Math.sin(cuePitch);

      // Local +X of cue mesh points forward toward cue ball along (cy*cp, sy*cp, -sp)
      const fx = cy * cp, fy = sy * cp, fz = -sp;
      // Local +Y of cue mesh points horizontally right relative to aim: (sy, -cy, 0)
      const rx = sy, ry = -cy, rz = 0;
      // Local +Z = F x R (Wait: right-handed basis X=F, Y=Left=(-sy, cy, 0), Z=Up=(cy*sp, sy*sp, cp))
      const lx = -sy, ly = cy, lz = 0;
      const ux = cy * sp, uy = sy * sp, uz = cp;

      // Pullback distance + forward strike snap
      let pullback = 0.022 + game.pullPower * 0.44;
      if (game.cueStrikeAnim > 0) {
        pullback = Math.max(0.004, (game.cueStrikeAnim - 0.5) * 0.12);
      }

      // Apply English/Spin tip offset on cue ball face!
      // Right English (spin.x > 0) shifts cue tip along Right = (-lx, -ly)
      const tipOffR = game.spin.x * R * 0.56;
      const tipOffU = game.spin.y * R * 0.56;

      const tipWorldX = cueBall.x - fx * (R + pullback) - lx * tipOffR + ux * tipOffU;
      const tipWorldY = cueBall.y - fy * (R + pullback) - ly * tipOffR + uy * tipOffU;
      const tipWorldZ = cueBall.z - fz * (R + pullback) - lz * tipOffR + uz * tipOffU;

      const m = this.cam.modelMat;
      m[0] = fx; m[1] = fy; m[2] = fz; m[3] = 0;
      m[4] = lx; m[5] = ly; m[6] = lz; m[7] = 0;
      m[8] = ux; m[9] = uy; m[10] = uz; m[11] = 0;
      m[12] = tipWorldX; m[13] = tipWorldY; m[14] = tipWorldZ; m[15] = 1;

      const nm = this.cam.normMat;
      nm[0] = fx; nm[1] = fy; nm[2] = fz;
      nm[3] = lx; nm[4] = ly; nm[5] = lz;
      nm[6] = ux; nm[7] = uy; nm[8] = uz;

      // Blue chalk tip
      this.drawMesh(this.cueTipMesh, m, nm, { color: [0.15, 0.55, 0.92, 1], roughness: 0.75 });
      // White ivory ferrule
      this.drawMesh(this.cueFerruleMesh, m, nm, { color: [0.96, 0.95, 0.90, 1], roughness: 0.25 });
      // Warm Canadian maple shaft
      this.drawMesh(this.cueShaftMesh, m, nm, { color: [0.91, 0.76, 0.54, 1], roughness: 0.28 });
      // Dark rosewood butt with mahogany texture
      this.drawMesh(this.cueButtMesh, m, nm, { tex: this.woodTex, color: [0.75, 0.65, 0.62, 1], roughness: 0.24 });
      // Team-colored grip wrap so players immediately see which team's cue is active!
      const wrapCol = game.getActiveTeamColorRGBA ? game.getActiveTeamColorRGBA() : [0.22, 0.74, 0.97, 1];
      this.drawMesh(this.cueWrapMesh, m, nm, { color: wrapCol, roughness: 0.55 });
    }

    // ===================== 2D AIMING RAY, GHOST BALL & HUD OVERLAY =====================
    render2DOverlay(game) {
      const ctx = this.ctx2d;
      ctx.save();
      ctx.scale(this.dpr, this.dpr);
      ctx.clearRect(0, 0, this.width, this.height);

      const R = this.physics.BALL_R;
      const cueBall = game.balls[0];

      // 1. Highlight mandatory lowest ball in 9-Ball mode (or 8-Ball when on the 8!)
      if (game.state === 'playing') {
        const legalIds = game.getLegalTargetIdsForCurrentPlayer();
        if (legalIds.length === 1) {
          const mustHit = game.balls.find((b) => b.active && !b.pocketing && b.id === legalIds[0]);
          if (mustHit) {
            const sp = this.projectToScreen(mustHit.x, mustHit.y, R);
            if (sp.visible) {
              const pulse = 1 + Math.sin(performance.now() * 0.008) * 0.14;
              const ringR = Math.max(11, (540 / sp.depth) * R * 1.45 * pulse);
              ctx.beginPath();
              ctx.arc(sp.x, sp.y, ringR, 0, Math.PI * 2);
              ctx.strokeStyle = 'rgba(250, 204, 21, 0.82)';
              ctx.lineWidth = 2;
              ctx.setLineDash([5, 4]);
              ctx.stroke();
              ctx.setLineDash([]);
            }
          }
        }
      }

      // 2. Ball-in-Hand placement helper ring & kitchen boundary highlight
      if (game.state === 'playing' && game.phase === 'ball_in_hand' && !game.isCurrentTurnBot()) {
        if (game.isBreakShot) {
          const p1 = this.projectToScreen(this.physics.HEAD_STRING_X, -this.physics.HALF_W, 0.003);
          const p2 = this.projectToScreen(this.physics.HEAD_STRING_X,  this.physics.HALF_W, 0.003);
          if (p1.visible && p2.visible) {
            ctx.beginPath();
            ctx.moveTo(p1.x, p1.y);
            ctx.lineTo(p2.x, p2.y);
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
            ctx.lineWidth = 2;
            ctx.setLineDash([7, 5]);
            ctx.stroke();
            ctx.setLineDash([]);
          }
        }

        const cp = this.projectToScreen(cueBall.x, cueBall.y, R);
        if (cp.visible) {
          const rr = Math.max(14, (580 / cp.depth) * R * 1.55);
          ctx.beginPath();
          ctx.arc(cp.x, cp.y, rr, 0, Math.PI * 2);
          ctx.strokeStyle = game.cuePlacementValid ? '#22c55e' : '#ef4444';
          ctx.lineWidth = 2.5;
          ctx.stroke();

          ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.fillStyle = '#e0f2fe';
          ctx.fillText('ЛКМ — установить биток', cp.x, cp.y - rr - 10);
        }
      }

      // 3. Laser Aiming Trajectory + 3D Ghost Ball + Target Deflection Vectors!
      const showAim =
        game.state === 'playing' &&
        (game.phase === 'aiming' || (game.phase === 'bot_turn' && game.settings.aimGuide !== 'none')) &&
        cueBall.active &&
        game.settings.aimGuide !== 'none';

      if (showAim) {
        const preview = this.physics.computeAimPreview(game.balls, cueBall, game.aimYaw);
        const legalIds = game.getLegalTargetIdsForCurrentPlayer();
        const isLegalHit = !preview.hitBall || legalIds.includes(preview.hitBall.id);

        const pStart = this.projectToScreen(cueBall.x, cueBall.y, R);
        const pGhost = this.projectToScreen(preview.ghostX, preview.ghostY, R);

        if (pStart.visible && pGhost.visible) {
          const lineColor = isLegalHit ? 'rgba(248, 250, 252, 0.78)' : 'rgba(248, 113, 113, 0.85)';

          // Primary cue ball -> ghost ball trajectory ray
          ctx.beginPath();
          ctx.moveTo(pStart.x, pStart.y);
          ctx.lineTo(pGhost.x, pGhost.y);
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = 2;
          ctx.setLineDash([8, 6]);
          ctx.stroke();
          ctx.setLineDash([]);

          // Projected 3D Ghost Ball ring at contact point
          const ghostScreenR = Math.max(6, (this.cam.projMat[5] * this.height * 0.5 * R) / pGhost.depth);
          ctx.beginPath();
          ctx.arc(pGhost.x, pGhost.y, ghostScreenR, 0, Math.PI * 2);
          ctx.strokeStyle = isLegalHit ? 'rgba(56, 189, 248, 0.92)' : 'rgba(239, 68, 68, 0.95)';
          ctx.fillStyle = isLegalHit ? 'rgba(56, 189, 248, 0.16)' : 'rgba(239, 68, 68, 0.22)';
          ctx.lineWidth = 2;
          ctx.fill();
          ctx.stroke();

          // Extended deflection lines (Standard vs Full length)
          if (preview.hitBall && game.settings.aimGuide !== 'short') {
            const rayLen = game.settings.aimGuide === 'full' ? 0.95 : 0.42;
            const ob = preview.hitBall;
            const pObjStart = this.projectToScreen(ob.x, ob.y, R);
            const pObjEnd = this.projectToScreen(
              ob.x + preview.objDir.x * rayLen,
              ob.y + preview.objDir.y * rayLen,
              R
            );

            if (pObjStart.visible && pObjEnd.visible) {
              ctx.beginPath();
              ctx.moveTo(pObjStart.x, pObjStart.y);
              ctx.lineTo(pObjEnd.x, pObjEnd.y);
              ctx.strokeStyle = isLegalHit ? '#facc15' : '#ef4444';
              ctx.lineWidth = 2.4;
              ctx.stroke();
            }

            // Cue ball post-impact tangent deflection ray
            if (preview.cueDeflectDir) {
              const defLen = (game.settings.aimGuide === 'full' ? 0.44 : 0.22) * preview.cueDeflectDir.factor;
              const pDefEnd = this.projectToScreen(
                preview.ghostX + preview.cueDeflectDir.x * defLen,
                preview.ghostY + preview.cueDeflectDir.y * defLen,
                R
              );
              if (pDefEnd.visible) {
                ctx.beginPath();
                ctx.moveTo(pGhost.x, pGhost.y);
                ctx.lineTo(pDefEnd.x, pDefEnd.y);
                ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
                ctx.lineWidth = 1.8;
                ctx.stroke();
              }
            }

            // Floating target ball number badge above aimed ball so distant balls are 100% readable!
            const pBadge = this.projectToScreen(ob.x, ob.y, R * 2.55);
            if (pBadge.visible) {
              const label = !isLegalHit
                ? `⚠ Чужой №${ob.id}`
                : `№${ob.id}${ob.isStripe ? ' (пол.)' : ob.id === 8 ? ' (8)' : ' (спл.)'}`;
              ctx.font = '800 12px "Segoe UI", system-ui, sans-serif';
              const tw = ctx.measureText(label).width + 14;
              ctx.fillStyle = 'rgba(9, 15, 31, 0.85)';
              ctx.strokeStyle = isLegalHit ? ob.color : '#ef4444';
              ctx.lineWidth = 1.5;
              ctx.beginPath();
              if (ctx.roundRect) ctx.roundRect(pBadge.x - tw / 2, pBadge.y - 11, tw, 22, 11);
              else ctx.rect(pBadge.x - tw / 2, pBadge.y - 11, tw, 22);
              ctx.fill();
              ctx.stroke();

              ctx.fillStyle = '#f8fafc';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(label, pBadge.x, pBadge.y);
            }
          }
        }
      }

      // 4. Floating 3D Pocketed / Foul Callout Texts
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      this.floatingTexts.forEach((ft) => {
        const sp = this.projectToScreen(ft.x, ft.y, ft.z);
        if (!sp.visible) return;
        const alpha = Math.min(1, (ft.life / ft.maxLife) * 1.4);
        ctx.globalAlpha = Math.max(0, alpha);
        ctx.font = '800 17px "Segoe UI", system-ui, sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = 'rgba(2, 6, 23, 0.88)';
        ctx.strokeText(ft.text, sp.x, sp.y);
        ctx.fillStyle = ft.color;
        ctx.fillText(ft.text, sp.x, sp.y);
      });
      ctx.globalAlpha = 1;

      // 5. Custom clamped virtual cursor reticle when Pointer Lock ("Курсор в окне") is active!
      if (game.isPointerLocked && game.state === 'playing') {
        const vx = game.mouse.vx;
        const vy = game.mouse.vy;
        if (this.cam.topView || game.phase === 'ball_in_hand') {
          ctx.save();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.92)';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(vx, vy, 8, 0, Math.PI * 2);
          ctx.moveTo(vx - 13, vy); ctx.lineTo(vx - 4, vy);
          ctx.moveTo(vx + 4, vy);  ctx.lineTo(vx + 13, vy);
          ctx.moveTo(vx, vy - 13); ctx.lineTo(vx, vy - 4);
          ctx.moveTo(vx, vy + 4);  ctx.lineTo(vx, vy + 13);
          ctx.stroke();
          ctx.restore();
        }
      }

      ctx.restore();
    }
  }

  window.Pool3D.BilliardRenderer3D = BilliardRenderer3D;
})();
