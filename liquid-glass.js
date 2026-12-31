/*
 * liquid-glass.js — Galeria Lenara v112
 * Puro, sem bibliotecas.
 *
 * - Um listener de ponteiro por delegação no document (closest('.lg')).
 * - Escrita no DOM só via requestAnimationFrame (1x por frame).
 * - Atualiza --x/--y (px) no .lg sob o dedo/mouse.
 * - Classe .is-pressed para a compressão ao toque.
 * - Refração SVG feDisplacementMap como melhoria progressiva:
 *   só onde backdrop-filter: url(...) funciona de verdade;
 *   Safari/iOS ficam no blur/saturate do CSS, sem quebrar.
 * - prefers-reduced-motion desliga tracking, compressão e refração.
 */
(function () {
  'use strict';

  var SELECTOR = '.lg';
  var PRESSED_CLASS = 'is-pressed';
  var REFRACTION_CLASS = 'lg-refraction';
  var FILTER_ID = 'lg-refraction';

  var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  var initialized = false;
  var rafId = 0;

  /* Estado do ponteiro ativo (só um comanda por vez). */
  var activePointerId = null; // ponteiro pressionado que "trava" o elemento
  var lockedEl = null;        // .lg travado durante o arrasto pressionado
  var hoverEl = null;         // .lg sob o mouse sem pressionar
  var pressedEl = null;       // .lg com .is-pressed agora

  /* Última posição conhecida; o rAF é quem aplica. */
  var pendingEl = null;
  var pendingX = 0;
  var pendingY = 0;

  /* ------------------------------------------------------------------ */
  /* Refração SVG (melhoria progressiva)                                 */
  /* ------------------------------------------------------------------ */

  function isAppleWebKit() {
    var ua = navigator.userAgent || '';
    // Todo navegador no iOS é WebKit por baixo (CriOS/FxiOS/EdgiOS inclusos).
    if (/iP(hone|ad|od)/.test(ua)) return true;
    // Safari de desktop: tem "Safari" mas não é Chrome/Chromium/Edge.
    return /Safari/.test(ua) && !/(Chrome|Chromium|Edg|OPR)\//.test(ua);
  }

  function supportsSvgBackdropFilter() {
    if (isAppleWebKit()) return false; // Safari: blur/saturate e pronto.
    if (!window.CSS || typeof CSS.supports !== 'function') return false;
    if (!CSS.supports('backdrop-filter', 'url("#' + FILTER_ID + '")')) {
      return false;
    }
    // Teste real: o valor precisa sobreviver ao estilo computado.
    var probe = document.createElement('div');
    probe.style.backdropFilter = 'url("#' + FILTER_ID + '")';
    if (!probe.style.backdropFilter) return false;
    probe.className = 'lg-probe';
    document.documentElement.appendChild(probe);
    var computed = window.getComputedStyle(probe).backdropFilter || '';
    probe.remove();
    return computed.indexOf('url(') !== -1;
  }

  function injectFilterSvg() {
    if (document.getElementById(FILTER_ID)) return;
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    // NUNCA display:none — desliga o filtro em alguns navegadores.
    svg.setAttribute('class', 'lg-filter-svg');

    var defs = document.createElementNS(NS, 'defs');
    var filter = document.createElementNS(NS, 'filter');
    filter.setAttribute('id', FILTER_ID);
    filter.setAttribute('x', '-20%');
    filter.setAttribute('y', '-20%');
    filter.setAttribute('width', '140%');
    filter.setAttribute('height', '140%');
    filter.setAttribute('color-interpolation-filters', 'sRGB');

    var turbulence = document.createElementNS(NS, 'feTurbulence');
    turbulence.setAttribute('type', 'fractalNoise');
    turbulence.setAttribute('baseFrequency', '0.008 0.012');
    turbulence.setAttribute('numOctaves', '2');
    turbulence.setAttribute('seed', '7');
    turbulence.setAttribute('result', 'noise');

    var blur = document.createElementNS(NS, 'feGaussianBlur');
    blur.setAttribute('in', 'noise');
    blur.setAttribute('stdDeviation', '2');
    blur.setAttribute('result', 'softNoise');

    var displacement = document.createElementNS(NS, 'feDisplacementMap');
    displacement.setAttribute('in', 'SourceGraphic');
    displacement.setAttribute('in2', 'softNoise');
    displacement.setAttribute('scale', '24');
    displacement.setAttribute('xChannelSelector', 'R');
    displacement.setAttribute('yChannelSelector', 'G');

    filter.appendChild(turbulence);
    filter.appendChild(blur);
    filter.appendChild(displacement);
    defs.appendChild(filter);
    svg.appendChild(defs);
    (document.body || document.documentElement).appendChild(svg);
  }

  function removeFilterSvg() {
    var filter = document.getElementById(FILTER_ID);
    if (filter) {
      var svg = filter.closest('svg');
      if (svg) svg.remove();
      else filter.remove();
    }
  }

  function applyRefraction() {
    var root = document.documentElement;
    if (reducedMotion.matches || !supportsSvgBackdropFilter()) {
      root.classList.remove(REFRACTION_CLASS);
      return;
    }
    injectFilterSvg();
    root.classList.add(REFRACTION_CLASS);
  }

  /* ------------------------------------------------------------------ */
  /* Ponteiro: delegação + rAF                                           */
  /* ------------------------------------------------------------------ */

  function clamp(value, min, max) {
    return value < min ? min : value > max ? max : value;
  }

  function schedule(el, clientX, clientY) {
    pendingEl = el;
    pendingX = clientX;
    pendingY = clientY;
    if (!rafId) rafId = requestAnimationFrame(flush);
  }

  function flush() {
    rafId = 0;
    var el = pendingEl;
    pendingEl = null;
    if (!el || !el.isConnected) return;
    var rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var x = clamp(pendingX - rect.left, 0, rect.width);
    var y = clamp(pendingY - rect.top, 0, rect.height);
    el.style.setProperty('--x', x.toFixed(1) + 'px');
    el.style.setProperty('--y', y.toFixed(1) + 'px');
  }

  function setPressed(el) {
    if (pressedEl === el) return;
    if (pressedEl) pressedEl.classList.remove(PRESSED_CLASS);
    pressedEl = el;
    if (pressedEl) pressedEl.classList.add(PRESSED_CLASS);
  }

  function clearPointerState() {
    activePointerId = null;
    lockedEl = null;
    hoverEl = null;
    setPressed(null);
  }

  function closestLg(target) {
    return target && typeof target.closest === 'function'
      ? target.closest(SELECTOR)
      : null;
  }

  /* Um único handler para todos os eventos de ponteiro (delegação). */
  function onPointer(event) {
    if (reducedMotion.matches) return;

    var type = event.type;

    if (type === 'pointerdown') {
      if (activePointerId !== null) return; // multi-toque: o 1º comanda
      var downEl = closestLg(event.target);
      if (!downEl) return;
      activePointerId = event.pointerId;
      lockedEl = downEl;
      hoverEl = downEl;
      setPressed(downEl);
      schedule(downEl, event.clientX, event.clientY);
      return;
    }

    if (type === 'pointermove') {
      if (activePointerId !== null) {
        // Arrastando pressionado: só o ponteiro dono, elemento travado.
        if (event.pointerId !== activePointerId || !lockedEl) return;
        var rect = lockedEl.getBoundingClientRect();
        var inside =
          event.clientX >= rect.left &&
          event.clientX <= rect.right &&
          event.clientY >= rect.top &&
          event.clientY <= rect.bottom;
        // Saiu do elemento segurando: descomprime; voltou: comprime.
        setPressed(inside ? lockedEl : null);
        schedule(lockedEl, event.clientX, event.clientY);
        return;
      }
      // Hover (mouse/caneta sem pressionar): segue o .lg sob o cursor.
      if (event.pointerType === 'touch') return;
      var moveEl = closestLg(event.target);
      hoverEl = moveEl;
      if (moveEl) schedule(moveEl, event.clientX, event.clientY);
      return;
    }

    if (
      type === 'pointerup' ||
      type === 'pointercancel' ||
      type === 'pointerleave'
    ) {
      if (activePointerId !== null && event.pointerId === activePointerId) {
        // Última posição antes de soltar (brilho fica onde o dedo saiu).
        if (lockedEl && type === 'pointerup') {
          schedule(lockedEl, event.clientX, event.clientY);
        }
        clearPointerState();
      } else if (type === 'pointerleave' && activePointerId === null) {
        hoverEl = null;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Reduced motion ao vivo                                              */
  /* ------------------------------------------------------------------ */

  function onReducedMotionChange() {
    if (reducedMotion.matches) {
      clearPointerState();
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
      pendingEl = null;
      document.documentElement.classList.remove(REFRACTION_CLASS);
    } else {
      applyRefraction();
    }
  }

  /* ------------------------------------------------------------------ */
  /* Init / destroy                                                      */
  /* ------------------------------------------------------------------ */

  var EVENTS = [
    'pointerdown',
    'pointermove',
    'pointerup',
    'pointercancel',
    'pointerleave'
  ];

  function init() {
    if (initialized) return;
    initialized = true;
    EVENTS.forEach(function (type) {
      document.addEventListener(type, onPointer, { passive: true });
    });
    if (typeof reducedMotion.addEventListener === 'function') {
      reducedMotion.addEventListener('change', onReducedMotionChange);
    } else if (typeof reducedMotion.addListener === 'function') {
      reducedMotion.addListener(onReducedMotionChange); // Safari antigo
    }
    applyRefraction();
  }

  function destroy() {
    if (!initialized) return;
    initialized = false;
    EVENTS.forEach(function (type) {
      document.removeEventListener(type, onPointer, { passive: true });
    });
    if (typeof reducedMotion.removeEventListener === 'function') {
      reducedMotion.removeEventListener('change', onReducedMotionChange);
    } else if (typeof reducedMotion.removeListener === 'function') {
      reducedMotion.removeListener(onReducedMotionChange);
    }
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    pendingEl = null;
    clearPointerState();
    document.documentElement.classList.remove(REFRACTION_CLASS);
    removeFilterSvg();
  }

  window.LiquidGlass = { init: init, destroy: destroy };

  // Delegação funciona mesmo com o script no <head>; o SVG espera o body
  // se ele ainda não existir.
  if (document.body) {
    init();
  } else {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  }
})();

/* v112 — onde a classe .lg entra (só botões/ícones clicáveis).
   Lista fechada do inventário frentes-v112/frente1-seletores.md.
   Cartões, fundos, fotos, textos, modais e cabeçalhos NÃO estão aqui.
   No HTML, os arquivos entram assim:
   <link rel="stylesheet" href="../liquid-glass.css?v=112">
   <script src="../liquid-glass.js?v=112" defer></script> */
(function () {
  'use strict';
  var SELECTORS = [
    '.nav-item', '#publishFab', '#notifBtn', '#showcaseSkip', '.chat-new-btn',
    '.action-btn', '.post-menu', '.comment-form button', '.comment-reply-cancel',
    '.reaction-chip', '.reaction-picker button', '.sync-retry-badge', '.video-play',
    '#storyLike', '#storyClose', '#storyDelete',
    '#profileBack', '#settingsBtn', '.ig-btn', '#viewVitor', '#viewLenara',
    '.profile-tabs button', '#searchClear',
    '.lb-btn', '.lb-actions button', '#postViewBack',
    '#chatClose', '#notifClose', '#cfgBack', '#chatPhotoClose', '.gate-legal-close',
    '.primary-btn', '.ghost-btn', '.google-btn', '.import-label', '.chip-btn',
    'a.map-btn', '.type-tab', '.preview-remove',
    '#chatAttachBtn', '#chatMicBtn', '#chatSendBtn', '.chat-attach-retro',
    '.chat-attach-menu > label', '.chat-record-bar button', '#chatReplyCancel',
    '.chat-reply-btn', '.chat-voice-btn', '.chat-older',
    '.gate-enter-btn', '.gate-google', '.gate-email-btn', '.gate-gold-btn',
    '.gate-copy-btn', '.gate-style-btn',
    '.dazz-btn', '.dazz-shutter', '.gif-btn'
  ].join(',');
  function apply(root) {
    if (!root || !root.querySelectorAll) return;
    if (root.matches && root.matches(SELECTORS)) root.classList.add('lg');
    root.querySelectorAll(SELECTORS).forEach(function (el) { el.classList.add('lg'); });
  }
  function start() {
    apply(document);
    if (typeof MutationObserver === 'function') {
      var queued = false;
      new MutationObserver(function () {
        if (queued) return;
        queued = true;
        requestAnimationFrame(function () { queued = false; apply(document); });
      }).observe(document.body, { childList: true, subtree: true });
    }
  }
  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
