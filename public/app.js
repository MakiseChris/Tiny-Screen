(() => {
  'use strict';

  const remote = !['localhost','127.0.0.1','[::1]'].includes(location.hostname);
  const headers = {};
  let viewCode = '';
  if (remote) {
    const incoming = new URLSearchParams(location.hash.slice(1)).get('view');
    if (incoming) history.replaceState(null,'',location.pathname);
    try { viewCode = incoming || localStorage.getItem('ts-view') || ''; }
    catch { viewCode = incoming || ''; }
    if (!/^[a-f0-9]{24}$/.test(viewCode)) {
      viewCode = (prompt('请输入电脑上「连接设备」页面的 24 位访问码') || '').trim();
    }
    if (!/^[a-f0-9]{24}$/.test(viewCode)) {
      document.body.textContent='请用电脑上的 TinyScreen 连接二维码打开，或刷新后输入访问码。';
      return;
    }
    try { localStorage.setItem('ts-view',viewCode); } catch {}
    headers['X-TinyScreen-View']=viewCode;
  }
  // === DOM References ===
  const screenEl = document.getElementById('screen');
  const themeColorMeta = document.getElementById('theme-color-meta');
  const topBarEl = document.querySelector('.top-bar');
  const topRightEl = document.querySelector('.top-right');
  const agentLockupEl = document.getElementById('agent-lockup');
  const agentIconEl = document.getElementById('agent-icon');
  const agentNameEl = document.getElementById('agent-name');
  const turnBadgeEl = document.getElementById('turn-badge');
  const idleClockEl = document.getElementById('idle-clock');
  const topClockEl = document.getElementById('top-clock');
  const heroTitleEl = document.getElementById('hero-title');
  const heroLine1El = document.getElementById('hero-line-1');
  const heroLine2El = document.getElementById('hero-line-2');
  const heroDetailEl = document.getElementById('hero-detail');
  const pillIconEl = document.getElementById('pill-icon');
  const pillViewportEl = document.getElementById('pill-text-viewport');
  const pillTextEl = document.getElementById('pill-text');
  const taskViewportEl = document.getElementById('task-text-viewport');
  const taskTextEl = document.getElementById('task-text');
  const dismissHintEl = document.getElementById('dismiss-hint');
  const wsDotEl = document.getElementById('ws-dot');
  const wakeLockDotEl = document.getElementById('wakelock-dot');
  const btnSound = document.getElementById('btn-sound');
  const btnFullscreen = document.getElementById('btn-fullscreen');
  const toastEl = document.getElementById('toast');

  // === Crisp Pixel / Geometric SVG Agent Icons ===
  const ICONS = {
    // OpenAI Codex circular >_ emblem
    codex: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9.4"/>
      <path d="M8.4 9.2L11.4 12L8.4 14.8"/>
      <line x1="12.8" y1="14.8" x2="16" y2="14.8"/>
    </svg>`,

    // Retro pixel mascot kept for Claude if ever used
    claude: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <rect x="4" y="5" width="16" height="10" rx="1.5"/>
      <rect x="1.5" y="9" width="2.5" height="3.5" rx="0.5"/>
      <rect x="20" y="9" width="2.5" height="3.5" rx="0.5"/>
      <rect x="7.5" y="8.2" width="2.6" height="2.6" fill="var(--bg)"/>
      <rect x="13.9" y="8.2" width="2.6" height="2.6" fill="var(--bg)"/>
      <rect x="6.5" y="15" width="2.2" height="4" rx="0.6"/>
      <rect x="10.9" y="15" width="2.2" height="4" rx="0.6"/>
      <rect x="15.3" y="15" width="2.2" height="4" rx="0.6"/>
    </svg>`,

    // Orbital levitating delta / spark glyph for Antigravity
    antigravity: `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 2.5L20.2 19.5H15.6L12 11.7L8.4 19.5H3.8L12 2.5Z" fill="currentColor"/>
      <ellipse cx="12" cy="14.5" rx="9.5" ry="3.2" stroke="currentColor" stroke-width="1.9" transform="rotate(-14 12 14.5)"/>
    </svg>`,

    // Generic geometric agent badge
    default: `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2.5L20.5 7.4V16.6L12 21.5L3.5 16.6V7.4L12 2.5Z"/>
      <circle cx="12" cy="12" r="3.4" fill="var(--bg)"/>
    </svg>`,

    // Hex-cube icon for idle pill (echoing Glance Box ready bar)
    ready: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linejoin="round" aria-hidden="true">
      <polygon points="12 2.8 20 7.4 20 16.6 12 21.2 4 16.6 4 7.4 12 2.8"/>
      <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>
    </svg>`,
  };

  // Theme color map for mobile browser status bar tinting
  const THEME_COLORS = {
    idle: { default: '#000000' },
    working: {
      codex: '#171d4d',
      antigravity: '#061329',
      default: '#0e1420',
    },
    your_turn: {
      codex: '#4f5ce0',
      antigravity: '#1ee6b8',
      default: '#ffc400',
    },
    error: { default: '#e01e26' },
  };

  // === App State ===

  let currentStatus = {
    agent: '',
    state: 'idle',
    reason: '',
    task: '',
    updatedAt: 0,
  };
  let hasReceivedInitialStatus = false;
  let soundEnabled = false; // Default muted per spec
  let audioCtx = null;
  let wakeLock = null;
  let ws = null;
  let reconnectTimer = null;
  let reconnectDelay = 1000;
  let toastTimer = null;

  // Initialize static idle pill icon
  pillIconEl.innerHTML = ICONS.ready;

  // === Clock ===
  function updateClock() {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const formatted = `${hh}:${mm}`;
    idleClockEl.textContent = formatted;
    let label = formatted;
    if (currentStatus.elapsed != null && currentStatus.state !== 'idle') {
      const running = currentStatus.state === 'working' || currentStatus.reason === 'approval';
      const seconds = currentStatus.elapsed + (running ? Math.floor((Date.now() - currentStatus.received) / 1000) : 0);
      const pad = n => String(n).padStart(2, '0');
      label = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
      if (currentStatus.count > 1) label = `${currentStatus.index}/${currentStatus.count}  ${label}`;
    }
    topClockEl.textContent = label;
  }
  updateClock();
  setInterval(updateClock, 1000);

  // === Toast Helper ===
  function showToast(text, duration = 2600) {
    toastEl.textContent = text;
    toastEl.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, duration);
  }

  // === Web Audio Chimes (Zero External Files) ===
  function ensureAudioContext() {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (AudioCtx) {
        audioCtx = new AudioCtx();
      }
    }
    if (audioCtx && audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  function playTone(freq, startOffset, duration, type = 'sine', peakGain = 0.16) {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime + startOffset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playChimeForState(state, agent, reason) {
    if (!soundEnabled) return;

    if (state === 'your_turn') {
      if (reason === 'approval') {
        // Distinct crisp double-tap + rise for approval / input needed
        const base = agent === 'antigravity' ? 880.0 : 783.99;
        playTone(base, 0, 0.12, 'triangle', 0.16);
        playTone(base, 0.15, 0.12, 'triangle', 0.16);
        playTone(base * 1.25, 0.3, 0.28, 'sine', 0.18);
      } else if (agent === 'antigravity') {
        // Soft resolving completion chime (G5 -> C6)
        playTone(783.99, 0, 0.22, 'sine', 0.14);
        playTone(1046.5, 0.14, 0.36, 'sine', 0.15);
      } else {
        // Warm resolving completion chime (E5 -> A5)
        playTone(659.25, 0, 0.22, 'sine', 0.14);
        playTone(880.0, 0.14, 0.36, 'sine', 0.15);
      }
    } else if (state === 'error') {
      // Low crisp double alert pulse (C4 -> A3)
      playTone(261.63, 0, 0.18, 'triangle', 0.18);
      playTone(220.0, 0.2, 0.28, 'triangle', 0.18);
    }
  }

  // === Screen Wake Lock API ===
  async function requestWakeLock() {
    if (!('wakeLock' in navigator) || !navigator.wakeLock) {
      wakeLockDotEl.classList.remove('active');
      return false;
    }
    if (document.visibilityState !== 'visible') {
      return false;
    }
    try {
      if (wakeLock && !wakeLock.released) {
        wakeLockDotEl.classList.add('active');
        return true;
      }
      wakeLock = await navigator.wakeLock.request('screen');
      wakeLockDotEl.classList.add('active');
      wakeLock.addEventListener('release', () => {
        wakeLockDotEl.classList.remove('active');
      });
      return true;
    } catch {
      wakeLockDotEl.classList.remove('active');
      return false;
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
      if (!ws || ws.readyState === WebSocket.CLOSED) {
        connectWebSocket();
      } else {
        fetchStatusFallback();
      }
      handleViewportChange();
    }
  });

  // Attempt Wake Lock immediately on load
  requestWakeLock();

  // === Fullscreen Control ===
  function isFullscreen() {
    return Boolean(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function syncFullscreenButton() {
    const active = isFullscreen();
    btnFullscreen.setAttribute('aria-pressed', String(active));
    btnFullscreen.title = active ? '退出全屏' : '全屏显示';
  }

  document.addEventListener('fullscreenchange', syncFullscreenButton);
  document.addEventListener('webkitfullscreenchange', syncFullscreenButton);

  btnFullscreen.addEventListener('click', async (e) => {
    e.stopPropagation();
    requestWakeLock();

    const docEl = document.documentElement;
    if (isFullscreen()) {
      const exitFn = document.exitFullscreen || document.webkitExitFullscreen;
      if (exitFn) {
        try {
          await exitFn.call(document);
        } catch {
          // ignore
        }
      }
      return;
    }

    const reqFn = docEl.requestFullscreen || docEl.webkitRequestFullscreen;
    if (!reqFn) {
      showToast('iOS Safari 请点击「分享 → 添加到主屏幕」获得全屏体验', 3400);
      return;
    }
    try {
      await reqFn.call(docEl);
    } catch {
      showToast('当前浏览器不支持直接全屏，可添加到主屏幕使用', 3000);
    }
  });

  // === Sound Toggle ===
  btnSound.addEventListener('click', (e) => {
    e.stopPropagation();
    requestWakeLock();

    soundEnabled = !soundEnabled;
    btnSound.setAttribute('aria-pressed', String(soundEnabled));
    btnSound.title = soundEnabled ? '提示音：已开启（点击静音）' : '提示音：已静音（点击开启）';

    if (soundEnabled) {
      ensureAudioContext();
      playTone(880, 0, 0.14, 'sine', 0.11);
      showToast('提示音已开启', 1400);
    } else {
      showToast('已静音', 1400);
    }
  });

  // === Render UI ===
  function getAgentKey(rawAgent) {
    const clean = (rawAgent || '').trim().toLowerCase();
    if (clean === 'codex' || clean === 'antigravity') return clean;
    return clean;
  }

  function getAgentDisplayName(rawAgent) {
    const clean = (rawAgent || '').trim();
    if (!clean) return 'AGENT';
    return clean.toUpperCase();
  }

  function getAgentIconSvg(agentKey) {
    if (agentKey === 'codex') return ICONS.codex;
    if (agentKey === 'antigravity') return ICONS.antigravity;
    if (agentKey === 'claude') return ICONS.claude;
    return ICONS.default;
  }

  function updateThemeColor(state, agentKey) {
    const stateMap = THEME_COLORS[state] || THEME_COLORS.idle;
    const hex = stateMap[agentKey] || stateMap.default || '#000000';
    themeColorMeta.setAttribute('content', hex);
  }

  function triggerAlertFlash() {
    screenEl.classList.remove('state-flash');
    void screenEl.offsetWidth; // restart animation
    screenEl.classList.add('state-flash');
  }

  function triggerStepEnter(viewportEl) {
    if (!viewportEl) return;
    viewportEl.classList.remove('step-enter');
    void viewportEl.offsetWidth;
    viewportEl.classList.add('step-enter');
  }

  function updateMarquee(viewportEl, textEl) {
    if (!viewportEl || !textEl) return;
    textEl.classList.remove('is-scrolling');
    viewportEl.classList.remove('is-overflowing');
    textEl.style.removeProperty('--scroll-dist');
    textEl.style.removeProperty('--scroll-duration');

    const available = viewportEl.clientWidth;
    const needed = textEl.scrollWidth;
    if (available > 0 && needed > available + 4) {
      const overflow = Math.ceil(needed - available) + 10;
      const durationSec = Math.max(4.8, Math.min(18, overflow / 38 + 3.2));
      textEl.style.setProperty('--scroll-dist', `-${overflow}px`);
      textEl.style.setProperty('--scroll-duration', `${durationSec.toFixed(2)}s`);
      viewportEl.classList.add('is-overflowing');
      void textEl.offsetWidth;
      textEl.classList.add('is-scrolling');
    }
  }

  const AGENT_FULL_ANTIGRAVITY = 'ANTIGRAVITY';
  const AGENT_SHORT_ANTIGRAVITY = 'AGY';

  function measureUnconstrainedTextWidth(el, text) {
    const prev = {
      text: el.textContent,
      position: el.style.position,
      visibility: el.style.visibility,
      left: el.style.left,
      top: el.style.top,
      width: el.style.width,
      maxWidth: el.style.maxWidth,
      overflow: el.style.overflow,
      textOverflow: el.style.textOverflow,
      whiteSpace: el.style.whiteSpace,
    };

    el.textContent = text;
    el.style.position = 'absolute';
    el.style.visibility = 'hidden';
    el.style.left = '0';
    el.style.top = '0';
    el.style.width = 'auto';
    el.style.maxWidth = 'none';
    el.style.overflow = 'visible';
    el.style.textOverflow = 'clip';
    el.style.whiteSpace = 'pre';

    const width = el.getBoundingClientRect().width;

    el.style.position = prev.position;
    el.style.visibility = prev.visibility;
    el.style.left = prev.left;
    el.style.top = prev.top;
    el.style.width = prev.width;
    el.style.maxWidth = prev.maxWidth;
    el.style.overflow = prev.overflow;
    el.style.textOverflow = prev.textOverflow;
    el.style.whiteSpace = prev.whiteSpace;
    el.textContent = prev.text;

    return width;
  }

  function fitTitle() {
    const width=heroTitleEl.clientWidth - 4;
    heroTitleEl.style.fontSize='';
    if (width>0 && currentStatus.state!=='idle') {
      const lines=currentStatus.state==='working'?[heroLine2El]:[heroLine1El,heroLine2El];
      const needed=Math.max(...lines.map(line=>measureUnconstrainedTextWidth(line,line.textContent)));
      if(needed>width) heroTitleEl.style.fontSize=(parseFloat(getComputedStyle(heroTitleEl).fontSize)*width/needed)+'px';
    }
    if (currentStatus.agent !== 'antigravity' || currentStatus.state === 'idle') {
      return;
    }

    // Center hero title (working state)
    if (currentStatus.state === 'working' && heroTitleEl && heroLine1El) {
      const maxHeroWidth = heroTitleEl.getBoundingClientRect().width;
      if (maxHeroWidth > 0) {
        const neededHeroWidth = measureUnconstrainedTextWidth(heroLine1El, AGENT_FULL_ANTIGRAVITY);
        heroLine1El.textContent =
          neededHeroWidth > maxHeroWidth - 4 ? AGENT_SHORT_ANTIGRAVITY : AGENT_FULL_ANTIGRAVITY;
      }
    }

    // Top-left header label (working, your_turn, error)
    if (agentNameEl && agentLockupEl && agentIconEl && turnBadgeEl && topBarEl && topRightEl) {
      const topBarWidth = topBarEl.getBoundingClientRect().width;
      if (topBarWidth > 0) {
        const topRightWidth = topRightEl.getBoundingClientRect().width;
        const topBarStyle = window.getComputedStyle(topBarEl);
        const topBarGap = parseFloat(topBarStyle.columnGap || topBarStyle.gap) || 0;
        const maxTopLeftWidth = topBarWidth - topRightWidth - topBarGap;

        const lockupStyle = window.getComputedStyle(agentLockupEl);
        const lockupGap = parseFloat(lockupStyle.columnGap || lockupStyle.gap) || 0;
        const lockupPad =
          (parseFloat(lockupStyle.paddingLeft) || 0) + (parseFloat(lockupStyle.paddingRight) || 0);
        const iconWidth = agentIconEl.getBoundingClientRect().width;
        const turnBadgeWidth = turnBadgeEl.getBoundingClientRect().width;
        const overhead =
          lockupPad + iconWidth + lockupGap + (turnBadgeWidth > 0 ? turnBadgeWidth + lockupGap : 0);
        const maxNameWidth = maxTopLeftWidth - overhead;

        const neededNameWidth = measureUnconstrainedTextWidth(agentNameEl, AGENT_FULL_ANTIGRAVITY);
        agentNameEl.textContent =
          maxNameWidth <= 0 || neededNameWidth > maxNameWidth - 2
            ? AGENT_SHORT_ANTIGRAVITY
            : AGENT_FULL_ANTIGRAVITY;
      }
    }
  }

  function syncMarquees({ refitTitle = false } = {}) {
    requestAnimationFrame(() => {
      if (refitTitle) {
        fitTitle();
      }
      updateMarquee(pillViewportEl, pillTextEl);
      updateMarquee(taskViewportEl, taskTextEl);
    });
  }

  const handleViewportChange = () => syncMarquees({ refitTitle: true });
  window.addEventListener('resize', handleViewportChange);
  window.addEventListener('orientationchange', handleViewportChange);
  if (typeof ResizeObserver === 'function' && screenEl) {
    new ResizeObserver(handleViewportChange).observe(screenEl);
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(handleViewportChange).catch(() => {});
  }

  function resolveTurnReason(state, rawReason, task) {
    if (state !== 'your_turn') return '';
    const cleaned = (rawReason || '').trim().toLowerCase();
    if (cleaned === 'approval' || cleaned === 'approve' || cleaned === 'permission' || cleaned === 'input' || cleaned === 'question') {
      return 'approval';
    }
    if (cleaned === 'done' || cleaned === 'completed' || cleaned === 'finished') {
      return 'done';
    }
    // Graceful inference when older servers omit `reason`
    if (/(等待审批|等待权限|需要审批|等待你的选择|等待选择|等待确认|approval)/i.test(task)) {
      return 'approval';
    }
    return 'done';
  }

  function renderStatus(next, { animate = false } = {}) {
    const prevState = currentStatus.state;
    const prevAgent = currentStatus.agent;
    const prevReason = currentStatus.reason;
    const prevTask = currentStatus.task;
    const prevUpdatedAt = currentStatus.updatedAt;

    const state = ['idle', 'working', 'your_turn', 'error'].includes(next.state)
      ? next.state
      : 'idle';
    const agentKey = getAgentKey(next.agent);
    const task = (next.task || '').trim();
    const reason = resolveTurnReason(state, next.reason, task);

    currentStatus = {
      agent: agentKey,
      state,
      reason,
      task,
      updatedAt: next.updatedAt || Date.now(),
      version: next.version,
      received: Date.now(),
      elapsed: next.elapsed,
      index: next.index,
      count: next.count,
    };
    updateClock();

    screenEl.dataset.state = state;
    screenEl.dataset.agent = agentKey;
    screenEl.dataset.reason = reason;
    updateThemeColor(state, agentKey);

    // Header Agent lockup
    const displayAgent = getAgentDisplayName(agentKey);
    agentIconEl.innerHTML = getAgentIconSvg(agentKey);
    agentNameEl.textContent = displayAgent;
    turnBadgeEl.textContent = '';

    // Reset detail text by default
    heroDetailEl.textContent = '';

    if (state === 'idle') {
      heroLine1El.textContent = 'all';
      heroLine2El.textContent = 'quiet.';
      pillTextEl.textContent = 'IDLE';
      taskTextEl.textContent = '';
      screenEl.setAttribute('aria-label', '空闲状态 IDLE');
    } else if (state === 'working') {
      heroLine1El.textContent = displayAgent;
      heroLine2El.textContent = next.headline || 'working.';
      pillTextEl.textContent = task || '正在处理任务...';
      taskTextEl.textContent = '';
      screenEl.setAttribute('aria-label', `${displayAgent} 工作中：${task || '处理中'}`);
      if (animate && prevState === 'working' && task && task !== prevTask) {
        triggerStepEnter(pillViewportEl);
      }
    } else if (state === 'your_turn') {
      if (reason === 'approval') {
        const badge = {choice:'需要选择',input:'需要回复'}[next.kind] || '需要审批';
        heroLine1El.textContent = '';
        heroLine2El.textContent = next.headline || 'approve?';
        turnBadgeEl.textContent = badge;
        taskTextEl.textContent = task || badge;
        screenEl.setAttribute('aria-label', displayAgent+' '+badge+' '+taskTextEl.textContent);
      } else {
        heroLine1El.textContent = 'all';
        heroLine2El.textContent = 'done.';
        turnBadgeEl.textContent = '任务结束';
        taskTextEl.textContent = task || '任务已完成';
        screenEl.setAttribute('aria-label', `${displayAgent} 任务结束：${task || '点击屏幕重置'}`);
      }
      dismissHintEl.textContent = 'tap to clear';
      if (animate && prevState === 'your_turn' && (task !== prevTask || reason !== prevReason)) {
        triggerStepEnter(taskViewportEl);
      }
    } else if (state === 'error') {
      heroLine1El.textContent = next.headline || 'error.';
      heroLine2El.textContent = '';
      heroDetailEl.textContent = task || '运行出现异常，请回到电脑查看终端日志';
      taskTextEl.textContent = `${displayAgent} · 需要介入`;
      dismissHintEl.textContent = 'tap to clear';
      screenEl.setAttribute('aria-label', `${displayAgent} 报错：${task}`);
    }

    if (state==='your_turn' && next.headline) {
      const words=next.headline.split(' ');
      heroLine1El.textContent=words.length>1?words.shift():'';
      heroLine2El.textContent=words.join(' ');
    }
    fitTitle();
    syncMarquees();

    // Play attention feedback only on real updates into your_turn / error
    const isFreshAlert =
      animate &&
      (state === 'your_turn' || state === 'error') &&
      (state !== prevState ||
        agentKey !== prevAgent ||
        reason !== prevReason ||
        currentStatus.updatedAt !== prevUpdatedAt);

    if (isFreshAlert) {
      triggerAlertFlash();
      playChimeForState(state, agentKey, reason);
    }
  }

  if (['localhost','127.0.0.1','[::1]'].includes(location.hostname)) {
    const settingsLink=document.getElementById('settings-link');
    settingsLink.hidden=false;
    settingsLink.addEventListener('click',event=>event.stopPropagation());
    settingsLink.addEventListener('keydown',event=>event.stopPropagation());
  }

  // === Tap Anywhere to Dismiss (your_turn / error -> idle) ===
  function resetToIdle({ feedback = true } = {}) {
    const version = currentStatus.version;
    if (feedback) {
      screenEl.classList.add('tap-feedback');
      setTimeout(() => screenEl.classList.remove('tap-feedback'), 160);
    }

    // The server selects the next session and owns the completion timeout.
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'reset', version }));
    } else {
      fetch('/api/reset', {
        method: 'POST', headers: { ...headers, 'X-TinyScreen-Version':version },
      }).then(fetchStatusFallback).catch(() => {});
    }
  }

  screenEl.addEventListener('click', () => {
    // Every user tap also helps acquire Wake Lock & unlock AudioContext on mobile
    requestWakeLock();
    if (soundEnabled) ensureAudioContext();

    if (currentStatus.state === 'your_turn' || currentStatus.state === 'error') {
      resetToIdle();
    }
  });

  screenEl.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && (currentStatus.state === 'your_turn' || currentStatus.state === 'error')) {
      e.preventDefault();
      resetToIdle();
    }
  });

  // === WebSocket with Auto-Reconnect ===
  function setWsIndicator(status) {
    wsDotEl.dataset.status = status;
    const labels = {
      connected: '已连接',
      connecting: '连接中...',
      reconnecting: '断线重连中...',
      disconnected: '已断开',
    };
    wsDotEl.title = `WebSocket: ${labels[status] || status}`;
  }

  async function fetchStatusFallback() {
    try {
      const res = await fetch('/api/status', { cache: 'no-store',headers });
      if(remote && res.status===403){
        try { localStorage.removeItem('ts-view'); } catch {}
        document.body.textContent='访问码失效。请重新扫描电脑上的二维码，或刷新后输入新码。';
        return;
      }
      if (!res.ok || ws?.readyState === WebSocket.OPEN) return;
      const json = await res.json();
      if (json && json.ok && json.status) {
        renderStatus(json.status, { animate: hasReceivedInitialStatus });
        hasReceivedInitialStatus = true;
      }
    } catch {
      // ignore while offline
    }
  }

  function scheduleReconnect() {
    clearTimeout(reconnectTimer);
    setWsIndicator('reconnecting');
    reconnectTimer = setTimeout(() => {
      connectWebSocket();
    }, reconnectDelay);
    reconnectDelay = Math.min(Math.round(reconnectDelay * 1.5), 6000);
  }

  function connectWebSocket() {
    clearTimeout(reconnectTimer);
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${proto}//${window.location.host}`;
    setWsIndicator(hasReceivedInitialStatus ? 'reconnecting' : 'connecting');

    try {
      ws = remote ? new WebSocket(wsUrl,'ts.'+viewCode) : new WebSocket(wsUrl);
    } catch {
      scheduleReconnect();
      return;
    }

    ws.addEventListener('open', () => {
      reconnectDelay = 1000;
      setWsIndicator('connected');
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(event.data);
        if (msg && msg.type === 'status' && msg.data) {
          renderStatus(msg.data, { animate: hasReceivedInitialStatus });
          hasReceivedInitialStatus = true;
        }
      } catch {
        // ignore invalid frames
      }
    });

    ws.addEventListener('close', () => {
      ws = null;
      scheduleReconnect();
    });

    ws.addEventListener('error', () => {
      if (ws) {
        try {
          ws.close();
        } catch {
          // ignore
        }
      }
    });
  }

  window.addEventListener('online', () => {
    reconnectDelay = 1000;
    connectWebSocket();
    fetchStatusFallback();
  });

  window.addEventListener('offline', () => {
    setWsIndicator('disconnected');
  });

  // Boot
  fetchStatusFallback();
  connectWebSocket();
})();
