(function () {
  'use strict';

  const net = new window.Pool3D.OnlineNetworkClient();

  const nickInput = document.getElementById('hubNickInput');
  const quickJoinForm = document.getElementById('quickJoinForm');
  const quickCodeInput = document.getElementById('quickRoomCodeInput');
  const serverBtn = document.getElementById('hubServerBtn');
  const serverDrawer = document.getElementById('hubServerDrawer');
  const serverUrlInput = document.getElementById('hubServerUrlInput');
  const saveServerUrlBtn = document.getElementById('saveServerUrlBtn');
  const statusDot = document.getElementById('serverStatusDot');
  const pingText = document.getElementById('serverPingText');
  const roomsListEl = document.getElementById('globalRoomsList');
  const refreshBtn = document.getElementById('refreshHubRoomsBtn');
  const toastEl = document.getElementById('hubToast');

  let activeFilter = 'all';
  let cachedRooms = [];

  const GAME_META = {
    billiards: { title: '🎱 Бильярд 3D', page: 'billiards.html', tagClass: 'tag-billiards' },
    chess:     { title: '♟️ Шахматы',    page: 'chess.html',     tagClass: 'tag-chess' },
    durak:     { title: '🃏 Дурак',      page: 'durak.html',     tagClass: 'tag-durak' }
  };

  function showToast(text) {
    if (!toastEl) return;
    toastEl.textContent = text;
    toastEl.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => toastEl.classList.add('hidden'), 3800);
  }

  function escapeHtml(str) {
    return String(str || '').replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch]));
  }

  // Sync Nickname across all 3 games
  if (nickInput) {
    nickInput.value = net.loadSavedName() || '';
    nickInput.addEventListener('input', () => {
      const clean = nickInput.value.trim().slice(0, 16);
      net.saveName(clean);
    });
  }

  if (serverUrlInput) {
    serverUrlInput.value = net.loadSavedServerUrl() || '';
  }

  if (serverBtn && serverDrawer) {
    serverBtn.addEventListener('click', () => {
      serverDrawer.classList.toggle('hidden');
    });
  }

  if (saveServerUrlBtn && serverUrlInput) {
    saveServerUrlBtn.addEventListener('click', () => {
      net.saveServerUrl(serverUrlInput.value);
      serverDrawer.classList.add('hidden');
      fetchOpenRooms();
    });
  }

  async function routeToRoomByCode(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (!code) {
      showToast('Введите 5-буквенный код комнаты');
      return;
    }
    try {
      const base = net.resolveHttpBaseUrl();
      const res = await fetch(`${base}/api/room-info?code=${encodeURIComponent(code)}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data && data.found) {
          const meta = GAME_META[data.gameType] || GAME_META.billiards;
          window.location.href = `${meta.page}?room=${encodeURIComponent(code)}`;
          return;
        }
      }
      showToast(`Комната «${code}» не найдена или уже закрыта`);
    } catch (_) {
      // Fallback to billiards if offline/custom
      window.location.href = `billiards.html?room=${encodeURIComponent(code)}`;
    }
  }

  // Auto-route if someone opened root URL `/?room=XXXXX`
  const params = new URLSearchParams(window.location.search);
  const urlRoom = params.get('room');
  if (urlRoom) {
    routeToRoomByCode(urlRoom);
  }

  if (quickJoinForm) {
    quickJoinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      routeToRoomByCode(quickCodeInput.value);
    });
  }

  document.querySelectorAll('.filter-chip[data-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.filter-chip[data-filter]').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeFilter = btn.dataset.filter || 'all';
      renderRooms();
    });
  });

  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => fetchOpenRooms());
  }

  function describeRoomRules(r) {
    const gt = r.gameType || 'billiards';
    if (gt === 'chess') {
      return r.summary || 'Классические шахматы ФИДЕ';
    }
    if (gt === 'durak') {
      return r.summary || 'Подкидной Дурак • 36 карт';
    }
    const modeNames = {
      '8ball': '8-Ball',
      '9ball': '9-Ball',
      'pyramid': 'Русская пирамида',
      'free': 'Свободный пул'
    };
    const pocketNames = {
      american: 'Амер. лузы',
      tournament: 'Турнирные',
      russian: 'Рус. узкие лузы'
    };
    return r.summary || `${modeNames[r.mode] || '8-Ball'} • ${pocketNames[r.pocketSize] || 'Амер. лузы'}`;
  }

  function renderRooms() {
    const counts = { billiards: 0, chess: 0, durak: 0 };
    cachedRooms.forEach((r) => {
      const gt = r.gameType || 'billiards';
      if (counts[gt] !== undefined) counts[gt]++;
    });

    document.querySelectorAll('[data-room-count]').forEach((pill) => {
      const gt = pill.dataset.roomCount;
      const c = counts[gt] || 0;
      pill.textContent = c > 0 ? `🟢 Столов: ${c}` : 'Готово к игре';
    });

    const filtered = activeFilter === 'all'
      ? cachedRooms
      : cachedRooms.filter((r) => (r.gameType || 'billiards') === activeFilter);

    if (!filtered.length) {
      roomsListEl.innerHTML = `<div class="empty-lobby-msg">Сейчас нет открытых публичных столов в выбранной категории — выберите любую игру выше и нажмите «Создать комнату»!</div>`;
      return;
    }

    roomsListEl.innerHTML = filtered.map((r) => {
      const gt = r.gameType || 'billiards';
      const meta = GAME_META[gt] || GAME_META.billiards;
      const href = `${meta.page}?room=${encodeURIComponent(r.code)}`;
      return `
        <div class="room-item-card">
          <div class="room-item-info">
            <div class="room-item-top">
              <span class="room-game-tag ${meta.tagClass}">${meta.title}</span>
              <span class="room-host-title">${escapeHtml(r.hostName)}</span>
            </div>
            <div class="room-meta-line">Код: <strong>${escapeHtml(r.code)}</strong> • ${escapeHtml(describeRoomRules(r))} • Игроков: ${Number(r.players) || 1}/${Number(r.maxPlayers) || 2}</div>
          </div>
          <a href="${href}" class="room-join-link">Войти →</a>
        </div>
      `;
    }).join('');
  }

  async function fetchOpenRooms() {
    const t0 = performance.now();
    try {
      const base = net.resolveHttpBaseUrl();
      const res = await fetch(`${base}/api/rooms`, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      const rtt = Math.max(1, Math.round(performance.now() - t0));

      cachedRooms = Array.isArray(data.rooms) ? data.rooms : [];
      if (statusDot) {
        statusDot.classList.add('online');
        statusDot.classList.remove('offline');
      }
      if (pingText) {
        pingText.textContent = `${rtt} мс`;
      }
      renderRooms();
    } catch (_) {
      if (statusDot) {
        statusDot.classList.remove('online');
        statusDot.classList.add('offline');
      }
      if (pingText) {
        pingText.textContent = 'Офлайн';
      }
      roomsListEl.innerHTML = `<div class="empty-lobby-msg">Локальный режим с ИИ доступен всегда. Запустите сервер (node server.js) для отображения онлайн-комнат.</div>`;
    }
  }

  fetchOpenRooms();
  setInterval(fetchOpenRooms, 7000);
})();
