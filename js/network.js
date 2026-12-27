(function () {
  'use strict';
  window.Pool3D = window.Pool3D || {};

  class OnlineNetworkClient {
    constructor() {
      this.ws = null;
      this.connected = false;
      this.connecting = false;
      this.customServerUrl = this.loadSavedServerUrl();
      this.token = this.loadOrCreateToken();
      this.playerName = this.loadSavedName();
      this.roomCode = null;
      this.handlers = {};
      this.pingTimer = null;
      this.lastAimSentAt = 0;
      this.latencyMs = null;
    }

    loadOrCreateToken() {
      try {
        let t = sessionStorage.getItem('pool3d_token');
        if (!t) {
          t = 'p_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
          sessionStorage.setItem('pool3d_token', t);
        }
        return t;
      } catch (_) {
        return 'p_' + Math.random().toString(36).slice(2);
      }
    }

    loadSavedName() {
      try {
        return localStorage.getItem('pool3d_nickname') || '';
      } catch (_) {
        return '';
      }
    }

    saveName(name) {
      this.playerName = name;
      try {
        localStorage.setItem('pool3d_nickname', name);
      } catch (_) {}
    }

    loadSavedServerUrl() {
      try {
        return localStorage.getItem('pool3d_server_url') || '';
      } catch (_) {
        return '';
      }
    }

    saveServerUrl(url) {
      this.customServerUrl = (url || '').trim();
      try {
        localStorage.setItem('pool3d_server_url', this.customServerUrl);
      } catch (_) {}
    }

    isHostedHttp() {
      return window.location.protocol === 'http:' || window.location.protocol === 'https:';
    }

    resolveWsUrl() {
      if (this.customServerUrl) {
        let u = this.customServerUrl.trim().replace(/\/+$/, '');
        if (u.startsWith('https://')) u = 'wss://' + u.slice(8);
        else if (u.startsWith('http://')) u = 'ws://' + u.slice(7);
        else if (!u.startsWith('ws://') && !u.startsWith('wss://')) {
          u = (u.includes('localhost') || u.includes('127.0.0.1') ? 'ws://' : 'wss://') + u;
        }
        if (!u.endsWith('/ws')) u += '/ws';
        return u;
      }

      if (this.isHostedHttp()) {
        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        return `${proto}//${window.location.host}/ws`;
      }

      return 'ws://localhost:3000/ws';
    }

    resolveHttpBaseUrl() {
      if (this.customServerUrl) {
        let base = this.customServerUrl.trim().replace(/\/ws$/, '').replace(/\/+$/, '');
        if (base.startsWith('wss://')) base = 'https://' + base.slice(6);
        else if (base.startsWith('ws://')) base = 'http://' + base.slice(5);
        else if (!base.startsWith('http')) base = 'https://' + base;
        return base;
      }
      if (this.isHostedHttp()) {
        return window.location.origin;
      }
      return 'http://localhost:3000';
    }

    buildInviteLink(roomCode, explicitPage) {
      const currentFile = explicitPage || (
        window.location.pathname && window.location.pathname !== '/'
          ? window.location.pathname
          : '/'
      );
      if (this.isHostedHttp() && !this.customServerUrl) {
        return `${window.location.origin}${currentFile}?room=${encodeURIComponent(roomCode)}`;
      }
      if (this.customServerUrl) {
        const base = this.resolveHttpBaseUrl();
        const page = currentFile.startsWith('/') ? currentFile : '/' + currentFile;
        return `${base}${page}?room=${encodeURIComponent(roomCode)}`;
      }
      return `${currentFile}?room=${encodeURIComponent(roomCode)}`;
    }

    on(event, fn) {
      this.handlers[event] = fn;
    }

    emitLocal(event, data) {
      if (this.handlers[event]) {
        this.handlers[event](data);
      }
    }

    connect(onOpenCallback) {
      if (this.ws && this.connected && this.ws.readyState === WebSocket.OPEN) {
        if (onOpenCallback) onOpenCallback();
        return;
      }

      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
      }

      const url = this.resolveWsUrl();
      this.connecting = true;
      this.emitLocal('status', { state: 'connecting', url });

      let ws;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        this.connecting = false;
        this.emitLocal('status', { state: 'error', message: 'Некорректный адрес сервера' });
        return;
      }

      this.ws = ws;

      ws.onopen = () => {
        this.connected = true;
        this.connecting = false;
        this.emitLocal('status', { state: 'connected', url });

        if (this.pingTimer) clearInterval(this.pingTimer);
        this.send({ type: 'ping_app', t: Date.now() });
        this.pingTimer = setInterval(() => {
          this.send({ type: 'ping_app', t: Date.now() });
        }, 12000);

        if (onOpenCallback) onOpenCallback();
      };

      ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch (_) {
          return;
        }
        if (msg.type === 'pong_app' && typeof msg.t === 'number') {
          this.latencyMs = Math.max(1, Date.now() - msg.t);
          this.emitLocal('ping_update', this.latencyMs);
          return;
        }
        if (msg.type === 'room_joined' && msg.token) {
          this.token = msg.token;
          this.roomCode = msg.room ? msg.room.code : null;
        }
        this.emitLocal(msg.type, msg);
      };

      ws.onerror = () => {
        this.connecting = false;
      };

      ws.onclose = () => {
        const wasConnected = this.connected;
        this.connected = false;
        this.connecting = false;
        if (this.pingTimer) {
          clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.emitLocal('status', {
          state: 'disconnected',
          wasConnected,
          roomCode: this.roomCode
        });
      };
    }

    disconnect() {
      this.roomCode = null;
      if (this.pingTimer) {
        clearInterval(this.pingTimer);
        this.pingTimer = null;
      }
      if (this.ws) {
        try { this.ws.close(); } catch (_) {}
        this.ws = null;
      }
      this.connected = false;
    }

    send(payload) {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify(payload));
        return true;
      }
      return false;
    }

    sendAimThrottled(data) {
      const now = performance.now();
      if (now - this.lastAimSentAt < 65) return;
      this.lastAimSentAt = now;
      this.send({
        type: 'aim_sync',
        yaw: Number(data.yaw.toFixed(4)),
        pullPower: Number(data.pullPower.toFixed(3)),
        spinX: Number(data.spinX.toFixed(3)),
        spinY: Number(data.spinY.toFixed(3)),
        cueX: data.cueX !== undefined ? Number(data.cueX.toFixed(4)) : undefined,
        cueY: data.cueY !== undefined ? Number(data.cueY.toFixed(4)) : undefined
      });
    }
  }

  window.Pool3D.OnlineNetworkClient = OnlineNetworkClient;
})();
