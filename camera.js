/* Galeria Lenara — câmera retrô (v56)
   - Overlay próprio, sem framework e sem marca/assets de terceiros.
   - Prévia e captura usam o MESMO shader WebGL (video oculto vira textura),
     para a foto sair igual ao que se vê. Captura no lado maior <= 1080.
   - Sem WebGL: prévia com filter CSS no <video> e captura 2D com os mesmos
     parâmetros aplicados pixel a pixel (ctx.filter NÃO é usado: é
     inconsistente no Safari).
   - Filtros vêm de window.GaleriaCameraFx.FILTERS [{id, name, css, params?,
     shader?}] quando existe; senão usa a lista mínima daqui.
     params (opcional, sobrescreve o css): {brightness, contrast, saturation
     (1 = neutro), sepia, grayscale, invert, fade, grain, vignette (0..1),
     hue (graus), warmth (-1..1)}.
     shader (opcional): fragment shader GLSL próprio; recebe v_uv/v_texCoord
     e os uniforms u_texture (aliases u_tex/u_image/u_sampler), u_resolution,
     u_time, u_mirror. Sem precision declarada, ela é acrescentada.
   - GaleriaCameraFx.previewOverlay(el, filterId), se existir, desenha o
     overlay da prévia (grão/vinheta); nesse caso o shader não soma grão/
     vinheta próprios. GaleriaCameraFx.applyToCanvas(canvas, filterId,
     {dateStamp, mirrored, facingMode, source}), se existir, faz o pós na
     captura (incluindo o carimbo de data quando dateStamp=true); sem ele,
     o carimbo laranja monoespaçado é desenhado aqui no canto inferior
     direito.
   - Contrato: window.GaleriaCamera = { open, close, isSupported }
     open({onCapture, onFallback, onClose}) — chamar a partir de um gesto
     do usuário (o getUserMedia só é pedido aí dentro, sem áudio).
     onCapture(file) ao usar a foto; onFallback(erro) uma única vez se não
     houver câmera/permissão (a integração abre o input nativo + aviso);
     onClose() ao fechar sem foto (X, Esc ou close()). */
window.GaleriaCamera = (() => {
  const MAX_SIDE = 1080; // lado maior da foto final
  const JPEG_QUALITY = 0.92;

  const FALLBACK_FILTERS = [
    { id: "original", name: "Original", css: "none", params: { grain: 0, vignette: 0 } },
    {
      id: "quente",
      name: "Quente",
      css: "sepia(0.35) saturate(1.25) contrast(1.05) brightness(1.03)",
      params: { warmth: 0.12, grain: 0.03, vignette: 0.22 },
    },
    {
      id: "filme",
      name: "Filme",
      css: "contrast(0.92) brightness(1.06) saturate(0.82) sepia(0.18)",
      params: { fade: 0.18, grain: 0.09, vignette: 0.38 },
    },
    {
      id: "vintage",
      name: "Vintage",
      css: "sepia(0.55) contrast(0.95) brightness(1.02) saturate(0.75)",
      params: { fade: 0.12, grain: 0.06, vignette: 0.45 },
    },
    {
      id: "pb",
      name: "P&B",
      css: "grayscale(1) contrast(1.12) brightness(1.02)",
      params: { grain: 0.05, vignette: 0.3 },
    },
    {
      id: "desbotado",
      name: "Desbotado",
      css: "brightness(1.12) contrast(0.85) saturate(0.7)",
      params: { fade: 0.28, grain: 0.04, vignette: 0.2 },
    },
  ];

  /* ---------------- estado (singleton) ---------------- */
  const state = {
    open: false,
    callbacks: {},
    fallbackFired: false,
    els: null,
    stream: null,
    facing: "environment",
    mirrored: false,
    torchOn: false,
    filters: [],
    filter: null,
    dateStamp: true,
    previewFile: null,
    previewUrl: null,
    inPreview: false,
    suspended: false,
    busy: false,
    session: 0, // invalida getUserMedia atrasado após fechar/trocar
    raf: 0,
    dateTimer: 0,
    lastVideoTime: -1,
    previewRenderer: null,
    captureRenderer: null,
    webglOk: false,
    previouslyFocused: null,
    switching: false,
    lastDrawAt: 0,
    overlayKey: "",
    historyPushed: false,
    swallowPop: false,
    swallowTimer: 0,
  };

  const fx = () => window.GaleriaCameraFx || null;

  function isSupported() {
    return !!(
      window.isSecureContext !== false &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === "function"
    );
  }

  /* ---------------- parâmetros do filtro (css -> números) ---------------- */
  function defaultParams() {
    return {
      brightness: 1,
      contrast: 1,
      saturation: 1,
      sepia: 0,
      grayscale: 0,
      hue: 0,
      invert: 0,
      warmth: 0,
      fade: 0,
      grain: 0,
      vignette: 0,
    };
  }

  function parseCssParams(css, params) {
    if (!css || css === "none") return params;
    const re = /([a-z-]+)\(\s*([^)]+)\)/gi;
    let m = re.exec(css);
    while (m) {
      const fn = m[1].toLowerCase();
      const raw = m[2].trim();
      const num = Number.parseFloat(raw);
      if (Number.isFinite(num)) {
        const ratio = raw.endsWith("%") ? num / 100 : num;
        if (fn === "brightness") params.brightness = ratio;
        else if (fn === "contrast") params.contrast = ratio;
        else if (fn === "saturate") params.saturation = ratio;
        else if (fn === "sepia") params.sepia = ratio;
        else if (fn === "grayscale") params.grayscale = ratio;
        else if (fn === "invert") params.invert = ratio;
        else if (fn === "hue-rotate") {
          if (raw.endsWith("rad")) params.hue = (num * 180) / Math.PI;
          else if (raw.endsWith("turn")) params.hue = num * 360;
          else params.hue = num;
        }
        // blur() e afins: ignorados de propósito (caro e borra a foto).
      }
      m = re.exec(css);
    }
    return params;
  }

  function filterParams(filter) {
    const params = parseCssParams(filter && filter.css, defaultParams());
    const extra = (filter && filter.params) || {};
    const aliases = { saturate: "saturation", temperature: "warmth", warm: "warmth" };
    Object.keys(extra).forEach((key) => {
      const target = aliases[key] || key;
      if (target in params && Number.isFinite(Number(extra[key]))) params[target] = Number(extra[key]);
    });
    // Filtro externo sem grão/vinheta declarados: um toque retrô, a menos
    // que o Fx já cuide disso no overlay/pós (aí não somar duas vezes).
    const f = fx();
    const fxHandlesTexture = !!(f && (f.applyToCanvas || f.previewOverlay));
    const id = String((filter && filter.id) || "").toLowerCase();
    const isOriginal = id === "original" || id === "normal" || id === "none" || id === "sem-filtro";
    if (!fxHandlesTexture && !isOriginal && extra.grain === undefined && extra.vignette === undefined) {
      params.grain = Math.max(params.grain, 0.03);
      params.vignette = Math.max(params.vignette, 0.22);
    }
    if (fxHandlesTexture && extra.grain === undefined && extra.vignette === undefined) {
      params.grain = 0;
      params.vignette = 0;
    }
    return params;
  }

  // Fisheye do preset (camera-fx CONFIG via uniformsFor): o shader da
  // prévia/captura distorce igual ao pixelPass do Fx, então prévia = foto.
  function fisheyeFor(filter) {
    const f = fx();
    if (!filter || !f || !f.SHADER || typeof f.SHADER.uniformsFor !== "function") return 0;
    try {
      const value = Number(f.SHADER.uniformsFor(filter.id, { time: 0, resolution: [1, 1] }).u_fisheye);
      return Number.isFinite(value) ? Math.max(0, Math.min(0.15, value)) : 0;
    } catch {
      return 0;
    }
  }

  function loadFilters() {
    const f = fx();
    const list = f && Array.isArray(f.FILTERS) ? f.FILTERS.filter((item) => item && item.id) : [];
    return list.length ? list : FALLBACK_FILTERS;
  }

  /* ---------------- WebGL: um shader p/ prévia e captura ---------------- */
  const VERTEX_SHADER = [
    "attribute vec2 a_position;",
    "attribute vec2 a_uv;",
    "varying vec2 v_uv;",
    "varying vec2 v_texCoord;",
    "void main() {",
    "  v_uv = a_uv;",
    "  v_texCoord = a_uv;",
    "  gl_Position = vec4(a_position, 0.0, 1.0);",
    "}",
  ].join("\n");

  const FRAGMENT_SHADER = [
    "precision mediump float;",
    "varying vec2 v_uv;",
    "uniform sampler2D u_texture;",
    "uniform vec2 u_resolution;",
    "uniform float u_time;",
    "uniform float u_brightness;",
    "uniform float u_contrast;",
    "uniform float u_saturation;",
    "uniform float u_sepia;",
    "uniform float u_grayscale;",
    "uniform float u_hue;",
    "uniform float u_invert;",
    "uniform float u_warmth;",
    "uniform float u_fade;",
    "uniform float u_grain;",
    "uniform float u_vignette;",
    "uniform float u_fisheye;",
    "float hash(vec2 p) {",
    "  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);",
    "}",
    "vec3 hueRotate(vec3 color, float angle) {",
    "  float c = cos(angle);",
    "  float s = sin(angle);",
    "  mat3 m = mat3(",
    "    0.213 + c * 0.787 - s * 0.213, 0.715 - c * 0.715 - s * 0.715, 0.072 - c * 0.072 + s * 0.928,",
    "    0.213 - c * 0.213 + s * 0.143, 0.715 + c * 0.285 + s * 0.140, 0.072 - c * 0.072 - s * 0.283,",
    "    0.213 - c * 0.213 - s * 0.787, 0.715 - c * 0.715 + s * 0.715, 0.072 + c * 0.928 + s * 0.072);",
    "  return color * m;",
    "}",
    "void main() {",
    "  vec2 suv = v_uv;",
    "  if (u_fisheye > 0.0001) {",
    "    float asp = u_resolution.x / max(u_resolution.y, 1.0);",
    "    vec2 fp = (v_uv - 0.5) * 2.0;",
    "    fp.x *= asp;",
    "    fp /= max(asp, 1.0);",
    "    suv = clamp(0.5 + (v_uv - 0.5) * (1.0 + u_fisheye * dot(fp, fp)), vec2(0.001), vec2(0.999));",
    "  }",
    "  vec3 color = texture2D(u_texture, suv).rgb;",
    "  color *= u_brightness;",
    "  color = (color - 0.5) * u_contrast + 0.5;",
    "  float luma = dot(color, vec3(0.2126, 0.7152, 0.0722));",
    "  color = mix(vec3(luma), color, u_saturation);",
    "  vec3 sepia = vec3(",
    "    dot(color, vec3(0.393, 0.769, 0.189)),",
    "    dot(color, vec3(0.349, 0.686, 0.168)),",
    "    dot(color, vec3(0.272, 0.534, 0.131)));",
    "  color = mix(color, sepia, clamp(u_sepia, 0.0, 1.0));",
    "  luma = dot(color, vec3(0.2126, 0.7152, 0.0722));",
    "  color = mix(color, vec3(luma), clamp(u_grayscale, 0.0, 1.0));",
    "  if (abs(u_hue) > 0.0001) color = hueRotate(color, u_hue);",
    "  color = mix(color, 1.0 - color, clamp(u_invert, 0.0, 1.0));",
    "  color.r += u_warmth * 0.12;",
    "  color.b -= u_warmth * 0.12;",
    "  color = color * (1.0 - u_fade * 0.35) + u_fade * 0.14;",
    "  if (u_grain > 0.001) {",
    "    vec2 cell = floor(v_uv * u_resolution / 2.0);",
    "    float noise = hash(cell + fract(u_time) * 271.0) - 0.5;",
    "    color += noise * u_grain;",
    "  }",
    "  if (u_vignette > 0.001) {",
    "    vec2 centered = v_uv - 0.5;",
    "    centered.x *= u_resolution.x / max(u_resolution.y, 1.0);",
    "    float dist = length(centered);",
    "    color *= 1.0 - smoothstep(0.45, 0.95, dist) * u_vignette;",
    "  }",
    "  gl_FragColor = vec4(clamp(color, 0.0, 1.0), 1.0);",
    "}",
  ].join("\n");

  function customShaderSource(filter) {
    const f = fx();
    let source = null;
    if (filter && typeof filter.shader === "string") source = filter.shader;
    else if (filter && typeof filter.fragmentShader === "string") source = filter.fragmentShader;
    else if (filter && typeof filter.glsl === "string") source = filter.glsl;
    else if (f && typeof f.shaderFor === "function") source = f.shaderFor(filter && filter.id);
    else if (f && typeof f.getShader === "function") source = f.getShader(filter);
    if (!source || typeof source !== "string") return null;
    return /precision\s+\w+\s+float/.test(source) ? source : "precision mediump float;\n" + source;
  }

  function compileShader(gl, type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function createRenderer(canvas) {
    let gl = null;
    try {
      gl =
        canvas.getContext("webgl", { alpha: false, antialias: false, preserveDrawingBuffer: false }) ||
        canvas.getContext("experimental-webgl", { alpha: false, antialias: false });
    } catch {
      gl = null;
    }
    if (!gl) return null;

    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    const buffer = gl.createBuffer();
    const programs = new Map();

    function programFor(filter) {
      const custom = customShaderSource(filter);
      const key = custom || "__builtin__";
      if (programs.has(key)) return programs.get(key);
      let entry = null;
      const vertex = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
      const fragment = compileShader(gl, gl.FRAGMENT_SHADER, custom || FRAGMENT_SHADER);
      if (vertex && fragment) {
        const program = gl.createProgram();
        gl.attachShader(program, vertex);
        gl.attachShader(program, fragment);
        gl.linkProgram(program);
        if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
          entry = { program: program, uniforms: {}, custom: !!custom };
        }
      }
      // Shader externo quebrado não derruba a câmera: cai no embutido.
      if (!entry && custom) entry = programFor(null);
      programs.set(key, entry);
      return entry;
    }

    function uniform(entry, name) {
      if (!(name in entry.uniforms)) {
        entry.uniforms[name] = gl.getUniformLocation(entry.program, name);
      }
      return entry.uniforms[name];
    }

    function setFloat(entry, name, value) {
      const loc = uniform(entry, name);
      if (loc) gl.uniform1f(loc, value);
    }

    // rect: área do canvas onde o quadro entra (contain na prévia, cheia na captura).
    function draw(video, filter, options) {
      // Contexto perdido: texImage2D/drawArrays viram no-op e a foto sairia
      // preta. Devolve false para cair no caminho 2D.
      if (typeof gl.isContextLost === "function" && gl.isContextLost()) return false;
      const entry = programFor(filter);
      if (!entry) return false;
      const width = canvas.width;
      const height = canvas.height;
      const rect = options.rect || { x: 0, y: 0, w: width, h: height };
      const params = filterParams(filter);

      gl.viewport(0, 0, width, height);
      gl.clearColor(0.05, 0.04, 0.03, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.viewport(rect.x, rect.y, rect.w, rect.h);
      gl.useProgram(entry.program);

      // Quad com UV espelhado na frontal (prévia e captura iguais).
      const u0 = options.mirrored ? 1 : 0;
      const u1 = options.mirrored ? 0 : 1;
      const verts = new Float32Array([-1, -1, u0, 0, 1, -1, u1, 0, -1, 1, u0, 1, 1, 1, u1, 1]);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, verts, gl.DYNAMIC_DRAW);
      const posLoc = gl.getAttribLocation(entry.program, "a_position");
      const uvLoc = gl.getAttribLocation(entry.program, "a_uv");
      if (posLoc >= 0) {
        gl.enableVertexAttribArray(posLoc);
        gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 16, 0);
      }
      if (uvLoc >= 0) {
        gl.enableVertexAttribArray(uvLoc);
        gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 16, 8);
      }

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      } catch {
        return false;
      }
      ["u_texture", "u_tex", "u_image", "u_sampler"].forEach((name) => {
        const loc = uniform(entry, name);
        if (loc) gl.uniform1i(loc, 0);
      });
      const resLoc = uniform(entry, "u_resolution");
      if (resLoc) gl.uniform2f(resLoc, rect.w, rect.h);
      setFloat(entry, "u_time", options.time || 0);
      setFloat(entry, "u_mirror", options.mirrored ? 1 : 0);
      setFloat(entry, "u_brightness", params.brightness);
      setFloat(entry, "u_contrast", params.contrast);
      setFloat(entry, "u_saturation", params.saturation);
      setFloat(entry, "u_sepia", params.sepia);
      setFloat(entry, "u_grayscale", params.grayscale);
      setFloat(entry, "u_hue", (params.hue * Math.PI) / 180);
      setFloat(entry, "u_invert", params.invert);
      setFloat(entry, "u_warmth", params.warmth);
      setFloat(entry, "u_fade", params.fade);
      setFloat(entry, "u_grain", params.grain);
      setFloat(entry, "u_vignette", params.vignette);
      setFloat(entry, "u_fisheye", entry.custom ? 0 : fisheyeFor(filter));

      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      return true;
    }

    // Libera o contexto na hora (o Safari limita contextos ativos e, ao
    // passar do limite, derruba o mais antigo — inclusive o da sessão atual).
    function release() {
      try {
        const ext = gl.getExtension("WEBGL_lose_context");
        if (ext && !gl.isContextLost()) ext.loseContext();
      } catch {
        /* nada a liberar */
      }
    }

    return { canvas: canvas, gl: gl, draw: draw, release: release, usable: !!programFor(null) };
  }

  /* ---------------- DOM ---------------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function button(className, label, ariaLabel) {
    const btn = el("button", className, label);
    btn.type = "button";
    if (ariaLabel) btn.setAttribute("aria-label", ariaLabel);
    return btn;
  }

  function buildDom() {
    const root = el("div", "dazz-cam");
    root.setAttribute("role", "dialog");
    root.setAttribute("aria-modal", "true");
    root.setAttribute("aria-label", "Câmera retrô");

    const topbar = el("div", "dazz-topbar");
    const closeBtn = button("dazz-btn dazz-close", "✕", "Fechar a câmera");
    const title = el("div", "dazz-title", "Câmera retrô 🌻");
    const torchBtn = button("dazz-btn dazz-torch", "⚡", "Ligar ou desligar o flash");
    torchBtn.setAttribute("aria-pressed", "false");
    // Só aparece se getCapabilities disser que há torch (iOS em geral não
    // tem). visibility (não display) mantém o título centralizado.
    torchBtn.style.visibility = "hidden";
    torchBtn.disabled = true;
    topbar.append(closeBtn, title, torchBtn);

    const wrap = el("div", "dazz-video-wrap");
    wrap.style.position = "relative";

    const video = el("video", "dazz-video");
    video.setAttribute("playsinline", "");
    video.setAttribute("webkit-playsinline", "");
    video.playsInline = true;
    video.muted = true;
    video.autoplay = true;
    video.setAttribute("aria-label", "Prévia da câmera");
    video.setAttribute("muted", "");
    video.setAttribute("autoplay", "");
    // Quadro inteiro (igual à foto), não "cover" do CSS, que cortava as
    // bordas no caminho sem WebGL.
    video.style.objectFit = "contain";

    const glCanvas = el("canvas", "dazz-gl");
    glCanvas.setAttribute("aria-hidden", "true");
    glCanvas.style.position = "absolute";
    glCanvas.style.inset = "0";
    glCanvas.style.width = "100%";
    glCanvas.style.height = "100%";
    glCanvas.style.display = "none";

    const fxOverlay = el("div", "dazz-fx-overlay");
    fxOverlay.setAttribute("aria-hidden", "true");
    fxOverlay.style.position = "absolute";
    fxOverlay.style.inset = "0";
    fxOverlay.style.pointerEvents = "none";

    const datePreview = el("div", "dazz-date-preview");
    datePreview.setAttribute("aria-hidden", "true");
    datePreview.style.position = "absolute";
    datePreview.style.right = "12px";
    datePreview.style.bottom = "10px";
    datePreview.style.pointerEvents = "none";
    datePreview.style.color = "#ff8c1a";
    datePreview.style.fontFamily = "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    datePreview.style.fontWeight = "700";
    datePreview.style.fontSize = "15px";
    datePreview.style.letterSpacing = "0.04em";
    datePreview.style.textShadow = "0 1px 3px rgba(0,0,0,0.65)";

    const msg = el("div", "dazz-msg");
    msg.setAttribute("role", "status");
    msg.setAttribute("aria-live", "polite");
    msg.style.display = "none";

    const preview = el("div", "dazz-preview");
    preview.style.display = "none";
    const previewImg = el("img", "dazz-preview-img");
    previewImg.alt = "Foto capturada — prévia";
    const actions = el("div", "dazz-actions");
    const retakeBtn = button("dazz-btn dazz-retake", "Refazer", "Descartar e tirar outra foto");
    const useBtn = button("dazz-btn dazz-use", "Usar foto", "Usar esta foto");
    actions.append(retakeBtn, useBtn);
    preview.append(previewImg, actions);

    // Erro com ação: o input nativo de câmera só abre a partir de um toque
    // (iOS/Android bloqueiam click() fora do gesto), então quando o pedido
    // da câmera falha depois (permissão negada, câmera ocupada) o usuário
    // escolhe aqui e o fallback roda dentro desse toque.
    const errorBox = el("div", "dazz-error");
    errorBox.setAttribute("role", "alertdialog");
    errorBox.setAttribute("aria-live", "assertive");
    errorBox.style.display = "none";
    const errorText = el("p", "dazz-error-text");
    const errorActions = el("div", "dazz-error-actions");
    const retryBtn = button("dazz-btn dazz-error-retry", "Tentar de novo", "Tentar abrir a câmera retrô de novo");
    const nativeBtn = button("dazz-btn dazz-error-native", "Usar câmera do aparelho", "Abrir a câmera normal do aparelho");
    errorActions.append(retryBtn, nativeBtn);
    errorBox.append(errorText, errorActions);

    wrap.append(video, glCanvas, fxOverlay, datePreview, msg, errorBox, preview);

    const filtersBar = el("div", "dazz-filters");
    filtersBar.setAttribute("role", "radiogroup");
    filtersBar.setAttribute("aria-label", "Filtros");

    // Filtros e controles dentro da barra inferior (que é absoluta no CSS):
    // fora dela a fileira de filtros ficava coberta e sem toque.
    const bottom = el("div", "dazz-bottom");
    const controls = el("div", "dazz-controls");
    const dateToggle = button("dazz-btn dazz-date-toggle is-on", "Data", "Carimbar data e hora na foto");
    dateToggle.setAttribute("aria-pressed", "true");
    const shutter = button("dazz-shutter", "", "Tirar foto");
    shutter.append(el("span", "dazz-shutter-ring"));
    const switchBtn = button("dazz-btn dazz-switch", "🔄", "Trocar entre câmera frontal e traseira");
    controls.append(dateToggle, shutter, switchBtn);
    bottom.append(filtersBar, controls);

    root.append(topbar, wrap, bottom);
    return {
      root: root,
      closeBtn: closeBtn,
      torchBtn: torchBtn,
      wrap: wrap,
      video: video,
      glCanvas: glCanvas,
      fxOverlay: fxOverlay,
      datePreview: datePreview,
      msg: msg,
      errorBox: errorBox,
      errorText: errorText,
      retryBtn: retryBtn,
      nativeBtn: nativeBtn,
      preview: preview,
      previewImg: previewImg,
      retakeBtn: retakeBtn,
      useBtn: useBtn,
      filtersBar: filtersBar,
      dateToggle: dateToggle,
      shutter: shutter,
      switchBtn: switchBtn,
      filterBtns: [],
    };
  }

  function showMsg(text) {
    if (!state.els) return;
    if (text) {
      state.els.msg.textContent = text;
      state.els.msg.style.display = "";
    } else {
      state.els.msg.textContent = "";
      state.els.msg.style.display = "none";
    }
  }

  /* ---------------- filtros / overlay / data ---------------- */
  function selectFilter(filter, focusButton) {
    state.filter = filter;
    state.els.filterBtns.forEach((btn) => {
      const active = btn.dataset.filterId === String(filter.id);
      btn.classList.toggle("is-active", active);
      btn.classList.toggle("active", active); // classe que o CSS estiliza
      btn.setAttribute("aria-checked", active ? "true" : "false");
      btn.tabIndex = active ? 0 : -1;
      if (active && focusButton) btn.focus();
    });
    applyPreviewLook();
  }

  function applyPreviewLook() {
    if (!state.els || !state.filter) return;
    // Sem WebGL a prévia é o próprio <video> com filter CSS; com WebGL o
    // shader já aplica a cor e o vídeo fica oculto.
    state.els.video.style.filter = state.webglOk ? "" : state.filter.css || "none";
    state.els.video.style.transform = state.mirrored && !state.webglOk ? "scaleX(-1)" : "";
    const f = fx();
    state.els.fxOverlay.innerHTML = "";
    state.els.fxOverlay.removeAttribute("style");
    state.els.fxOverlay.style.position = "absolute";
    state.els.fxOverlay.style.inset = "0";
    state.els.fxOverlay.style.pointerEvents = "none";
    if (f && typeof f.previewOverlay === "function") {
      try {
        f.previewOverlay(state.els.fxOverlay, state.filter.id);
      } catch {
        /* overlay é enfeite: nunca derruba a câmera */
      }
    }
    state.overlayKey = "";
    layoutOverlay();
    state.lastVideoTime = -1; // força redesenhar o próximo quadro
  }

  function buildFilters() {
    state.filters = loadFilters();
    state.els.filtersBar.innerHTML = "";
    state.els.filterBtns = state.filters.map((filter) => {
      const btn = button("dazz-filter", "", "Filtro " + (filter.name || filter.id));
      btn.dataset.filterId = String(filter.id);
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.append(el("span", "dazz-filter-name", filter.name || filter.id));
      btn.addEventListener("click", () => {
        if (!state.inPreview) selectFilter(filter, false);
      });
      state.els.filtersBar.append(btn);
      return btn;
    });
    const preferred =
      state.filters.find((f) => ["original", "normal", "none"].includes(String(f.id).toLowerCase())) ||
      state.filters[0];
    selectFilter(preferred, false);
  }

  function dateStampText(date) {
    const d = date || new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return (
      pad(d.getDate()) +
      "/" +
      pad(d.getMonth() + 1) +
      "/" +
      d.getFullYear() +
      " " +
      pad(d.getHours()) +
      ":" +
      pad(d.getMinutes())
    );
  }

  function refreshDatePreview() {
    if (!state.els) return;
    state.els.datePreview.textContent = state.dateStamp ? dateStampText() : "";
    state.els.datePreview.style.display = state.dateStamp && !state.inPreview ? "" : "none";
  }

  function drawDateStamp(ctx, width, height) {
    const size = Math.max(18, Math.round(width * 0.034));
    ctx.save();
    ctx.font = "700 " + size + "px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.shadowColor = "rgba(0,0,0,0.65)";
    ctx.shadowBlur = Math.max(2, size * 0.12);
    ctx.shadowOffsetY = 1;
    ctx.fillStyle = "#ff8c1a";
    ctx.fillText(dateStampText(), width - Math.round(width * 0.035), height - Math.round(height * 0.025));
    ctx.restore();
  }

  /* ---------------- stream ---------------- */
  function stopTracks() {
    if (state.stream) {
      state.stream.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          /* track já parado */
        }
      });
      state.stream = null;
    }
    if (state.els) state.els.video.srcObject = null;
    state.torchOn = false;
    if (state.els) {
      state.els.torchBtn.setAttribute("aria-pressed", "false");
      state.els.torchBtn.classList.remove("is-on");
    }
  }

  function stopLoop() {
    if (state.raf) cancelAnimationFrame(state.raf);
    state.raf = 0;
  }

  function updateTorchVisibility() {
    const track = state.stream && state.stream.getVideoTracks()[0];
    let supported = false;
    if (track && typeof track.getCapabilities === "function") {
      try {
        supported = track.getCapabilities().torch === true;
      } catch {
        supported = false;
      }
    }
    setTorchVisible(supported);
    if (!supported) state.torchOn = false;
  }

  function setTorchVisible(visible) {
    if (!state.els) return;
    state.els.torchBtn.style.visibility = visible ? "" : "hidden";
    state.els.torchBtn.disabled = !visible;
  }

  /* Overlay (grão/vinheta/moldura) e carimbo da prévia no retângulo real
     do quadro (contain), não nas bordas da tela: senão a moldura/vinheta e
     a data caíam na faixa preta e não batiam com a foto. */
  function layoutOverlay() {
    if (!state.els) return;
    const video = state.els.video;
    const wrap = state.els.wrap;
    const ww = wrap.clientWidth;
    const wh = wrap.clientHeight;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!ww || !wh || !vw || !vh) return;
    const key = ww + "x" + wh + ":" + vw + "x" + vh;
    if (key === state.overlayKey) return;
    state.overlayKey = key;
    const r = containRect(ww, wh, vw, vh);
    const o = state.els.fxOverlay.style;
    o.left = r.x + "px";
    o.top = r.y + "px";
    o.width = r.w + "px";
    o.height = r.h + "px";
    o.right = "auto";
    o.bottom = "auto";
    const d = state.els.datePreview.style;
    d.right = Math.max(0, ww - (r.x + r.w)) + 12 + "px";
    d.bottom = Math.max(0, wh - (r.y + r.h)) + 10 + "px";
  }

  function onLayoutChange() {
    state.overlayKey = "";
    layoutOverlay();
  }

  function waitForVideo(video) {
    if (video.videoWidth > 0 && video.readyState >= 2) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        clearTimeout(timer);
        video.removeEventListener("loadedmetadata", done);
        video.removeEventListener("canplay", done);
        resolve();
      };
      const timer = setTimeout(done, 2500);
      video.addEventListener("loadedmetadata", done);
      video.addEventListener("canplay", done);
    });
  }

  function startStream(facing) {
    const session = ++state.session;
    stopTracks(); // trocar de câmera: para os tracks antes de pedir o novo
    const constraints = {
      audio: false,
      video: {
        facingMode: { ideal: facing },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
      },
    };
    // Chamado de forma síncrona a partir do gesto (open/clique em Virar).
    let request;
    try {
      request = navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      return Promise.reject(err);
    }
    return Promise.resolve(request)
      .catch((err) => {
        if (err && err.name === "OverconstrainedError" && session === state.session && state.open) {
          return navigator.mediaDevices.getUserMedia({
            audio: false,
            video: { facingMode: { ideal: facing } },
          });
        }
        throw err;
      })
      .then((stream) => {
        if (!state.open || session !== state.session) {
          stream.getTracks().forEach((track) => {
            track.stop();
          });
          throw Object.assign(new Error("câmera fechada"), { name: "AbortError", silent: true });
        }
        state.stream = stream;
        state.facing = facing;
        const track = stream.getVideoTracks()[0];
        const settings = track && typeof track.getSettings === "function" ? track.getSettings() : {};
        // Espelha conforme a câmera REAL (frontal = espelhada, igual selfie).
        state.mirrored = settings.facingMode ? settings.facingMode === "user" : facing === "user";
        if (track) {
          track.addEventListener("ended", () => {
            if (state.open && session === state.session && !state.suspended) {
              failAsync(Object.assign(new Error("A câmera foi desconectada."), { name: "NotReadableError" }));
            }
          });
        }
        const video = state.els.video;
        video.srcObject = stream;
        updateTorchVisibility();
        applyPreviewLook();
        const playing = video.play();
        if (playing && typeof playing.catch === "function") playing.catch(() => {});
        startLoop();
        // Só resolve com dimensões reais (videoWidth/Height), p/ a captura
        // imediata não cair no "carregando"; teto de espera p/ não travar.
        return waitForVideo(video).then(() => {
          if (!state.open || session !== state.session) {
            stream.getTracks().forEach((t) => {
              t.stop();
            });
            throw Object.assign(new Error("câmera fechada"), { name: "AbortError", silent: true });
          }
          showMsg("");
          return stream;
        });
      });
  }

  /* ---------------- prévia WebGL (rAF só com a câmera aberta) ---------------- */
  function resizeGlCanvas() {
    const canvas = state.els.glCanvas;
    const wrap = state.els.wrap;
    const cssW = wrap.clientWidth || window.innerWidth || 360;
    const cssH = wrap.clientHeight || window.innerHeight || 480;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    let w = Math.round(cssW * dpr);
    let h = Math.round(cssH * dpr);
    const longest = Math.max(w, h);
    if (longest > 1440) {
      w = Math.round((w * 1440) / longest);
      h = Math.round((h * 1440) / longest);
    }
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      state.lastVideoTime = -1;
    }
  }

  function containRect(canvasW, canvasH, videoW, videoH) {
    // Quadro inteiro visível (sem corte): o que se vê é o que sai na foto.
    const scale = Math.min(canvasW / videoW, canvasH / videoH);
    const w = Math.max(1, Math.round(videoW * scale));
    const h = Math.max(1, Math.round(videoH * scale));
    return { x: Math.round((canvasW - w) / 2), y: Math.round((canvasH - h) / 2), w: w, h: h };
  }

  function startLoop() {
    stopLoop();
    if (!state.webglOk || !state.previewRenderer) return;
    const tick = (now) => {
      state.raf = 0;
      if (!state.open || state.suspended || document.hidden) return;
      const video = state.els.video;
      if (state.inPreview) return; // revisando a foto: sem rAF (retake religa)
      if (video.readyState >= 2 && video.videoWidth > 0) {
        resizeGlCanvas();
        layoutOverlay();
        // Redesenha a cada quadro novo; e no máximo a cada 100 ms mesmo se
        // currentTime não andar (alguns Android não avançam em MediaStream).
        if (video.currentTime !== state.lastVideoTime || now - state.lastDrawAt > 100) {
          state.lastVideoTime = video.currentTime;
          state.lastDrawAt = now;
          const canvas = state.els.glCanvas;
          const ok = state.previewRenderer.draw(video, state.filter, {
            mirrored: state.mirrored,
            time: now / 1000,
            rect: containRect(canvas.width, canvas.height, video.videoWidth, video.videoHeight),
          });
          if (!ok) disableWebgl();
        }
      }
      if (state.open && state.webglOk) state.raf = requestAnimationFrame(tick);
    };
    state.raf = requestAnimationFrame(tick);
  }

  function disableWebgl() {
    // Contexto perdido/erro de desenho: segue no caminho 2D/CSS.
    state.webglOk = false;
    stopLoop();
    if (state.els) {
      state.els.glCanvas.style.display = "none";
      applyPreviewLook();
    }
  }

  function setupWebgl() {
    const canvas = state.els.glCanvas;
    state.previewRenderer = createRenderer(canvas);
    state.webglOk = !!(state.previewRenderer && state.previewRenderer.usable);
    // O <video> NUNCA fica display:none: o WebKit do iOS pausa vídeo
    // autoplay/muted invisível e a textura congelava/ficava preta. Ele fica
    // por baixo do canvas opaco, tocando.
    canvas.style.display = state.webglOk ? "" : "none";
    canvas.addEventListener("webglcontextlost", (event) => {
      event.preventDefault(); // permite o "restored"
      // Só reage ao canvas da sessão atual (contexto antigo derrubado pelo
      // navegador não pode desligar o WebGL da câmera aberta agora).
      if (state.els && state.els.glCanvas === canvas) disableWebgl();
    });
    canvas.addEventListener("webglcontextrestored", () => {
      if (!state.open || !state.els || state.els.glCanvas !== canvas) return;
      const renderer = createRenderer(canvas);
      if (!renderer || !renderer.usable) return;
      state.previewRenderer = renderer;
      state.captureRenderer = null;
      state.webglOk = true;
      canvas.style.display = "";
      applyPreviewLook();
      if (!state.inPreview && state.stream) startLoop();
    });
  }

  /* ---------------- captura ---------------- */
  function outputSize(video) {
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(vw, vh));
    return {
      width: Math.max(1, Math.round(vw * scale)),
      height: Math.max(1, Math.round(vh * scale)),
    };
  }

  // Fallback 2D: mesmos parâmetros, pixel a pixel (sem ctx.filter).
  function applyParams2d(ctx, width, height, params) {
    let image;
    try {
      image = ctx.getImageData(0, 0, width, height);
    } catch {
      return;
    }
    const data = image.data;
    const hueRad = (params.hue * Math.PI) / 180;
    const cosH = Math.cos(hueRad);
    const sinH = Math.sin(hueRad);
    for (let i = 0; i < data.length; i += 4) {
      let r = data[i] / 255;
      let g = data[i + 1] / 255;
      let b = data[i + 2] / 255;
      r *= params.brightness;
      g *= params.brightness;
      b *= params.brightness;
      r = (r - 0.5) * params.contrast + 0.5;
      g = (g - 0.5) * params.contrast + 0.5;
      b = (b - 0.5) * params.contrast + 0.5;
      let luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * params.saturation;
      g = luma + (g - luma) * params.saturation;
      b = luma + (b - luma) * params.saturation;
      if (params.sepia > 0) {
        const sr = 0.393 * r + 0.769 * g + 0.189 * b;
        const sg = 0.349 * r + 0.686 * g + 0.168 * b;
        const sb = 0.272 * r + 0.534 * g + 0.131 * b;
        r += (sr - r) * params.sepia;
        g += (sg - g) * params.sepia;
        b += (sb - b) * params.sepia;
      }
      if (params.grayscale > 0) {
        luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r += (luma - r) * params.grayscale;
        g += (luma - g) * params.grayscale;
        b += (luma - b) * params.grayscale;
      }
      if (params.hue) {
        const hr =
          r * (0.213 + cosH * 0.787 - sinH * 0.213) +
          g * (0.715 - cosH * 0.715 - sinH * 0.715) +
          b * (0.072 - cosH * 0.072 + sinH * 0.928);
        const hg =
          r * (0.213 - cosH * 0.213 + sinH * 0.143) +
          g * (0.715 + cosH * 0.285 + sinH * 0.14) +
          b * (0.072 - cosH * 0.072 - sinH * 0.283);
        const hb =
          r * (0.213 - cosH * 0.213 - sinH * 0.787) +
          g * (0.715 - cosH * 0.715 + sinH * 0.715) +
          b * (0.072 + cosH * 0.928 + sinH * 0.072);
        r = hr;
        g = hg;
        b = hb;
      }
      if (params.invert > 0) {
        r += (1 - r - r) * params.invert;
        g += (1 - g - g) * params.invert;
        b += (1 - b - b) * params.invert;
      }
      r += params.warmth * 0.12;
      b -= params.warmth * 0.12;
      const fadeScale = 1 - params.fade * 0.35;
      const fadeLift = params.fade * 0.14;
      r = r * fadeScale + fadeLift;
      g = g * fadeScale + fadeLift;
      b = b * fadeScale + fadeLift;
      data[i] = Math.max(0, Math.min(255, Math.round(r * 255)));
      data[i + 1] = Math.max(0, Math.min(255, Math.round(g * 255)));
      data[i + 2] = Math.max(0, Math.min(255, Math.round(b * 255)));
    }
    ctx.putImageData(image, 0, 0);
    // Grão/vinheta do fallback (o shader faz os dele no caminho WebGL).
    if (params.vignette > 0) {
      const grad = ctx.createRadialGradient(
        width / 2,
        height / 2,
        Math.min(width, height) * 0.42,
        width / 2,
        height / 2,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, "rgba(0,0,0,0)");
      grad.addColorStop(1, "rgba(0,0,0," + Math.min(0.85, params.vignette).toFixed(3) + ")");
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);
    }
    if (params.grain > 0) {
      const noise = ctx.createImageData(width, height);
      const nd = noise.data;
      for (let i = 0; i < nd.length; i += 4) {
        const v = Math.random() * 255;
        nd[i] = v;
        nd[i + 1] = v;
        nd[i + 2] = v;
        nd[i + 3] = Math.round(params.grain * 90);
      }
      const noiseCanvas = document.createElement("canvas");
      noiseCanvas.width = width;
      noiseCanvas.height = height;
      noiseCanvas.getContext("2d").putImageData(noise, 0, 0);
      ctx.save();
      ctx.globalCompositeOperation = "overlay";
      ctx.drawImage(noiseCanvas, 0, 0);
      ctx.restore();
    }
  }

  function captureCanvas() {
    const video = state.els.video;
    const size = outputSize(video);
    const canvas = document.createElement("canvas");
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d");
    let source = "2d";

    let rendered = false;
    if (state.webglOk) {
      if (!state.captureRenderer) {
        state.captureRenderer = createRenderer(document.createElement("canvas"));
        if (state.captureRenderer && !state.captureRenderer.usable) state.captureRenderer = null;
      }
      if (state.captureRenderer) {
        const glCanvas = state.captureRenderer.canvas;
        glCanvas.width = size.width;
        glCanvas.height = size.height;
        rendered = state.captureRenderer.draw(video, state.filter, {
          mirrored: state.mirrored,
          time: performance.now() / 1000,
          rect: { x: 0, y: 0, w: size.width, h: size.height },
        });
        if (rendered) {
          // Mesmo tick do render: dispensa preserveDrawingBuffer.
          ctx.drawImage(glCanvas, 0, 0);
          source = "webgl";
        }
      }
    }
    if (!rendered) {
      ctx.save();
      if (state.mirrored) {
        ctx.translate(size.width, 0);
        ctx.scale(-1, 1);
      }
      ctx.drawImage(video, 0, 0, size.width, size.height);
      ctx.restore();
      applyParams2d(ctx, size.width, size.height, filterParams(state.filter));
    }

    // Pós do Fx (grão/vinheta/carimbo) ou carimbo próprio — nunca os dois.
    const f = fx();
    let stampedByFx = false;
    if (f && typeof f.applyToCanvas === "function") {
      try {
        f.applyToCanvas(canvas, state.filter.id, {
          dateStamp: state.dateStamp,
          mirrored: state.mirrored,
          facingMode: state.facing,
          source: source,
          // No WebGL o shader já distorceu (fisheye); não distorcer 2x.
          fisheye: source !== "webgl",
        });
        stampedByFx = true;
      } catch {
        stampedByFx = false;
      }
    }
    if (!stampedByFx && state.dateStamp) drawDateStamp(ctx, size.width, size.height);
    return canvas;
  }

  function capture() {
    if (state.busy || state.inPreview || !state.stream) return;
    const video = state.els.video;
    if (!video.videoWidth || !video.videoHeight || video.readyState < 2) {
      showMsg("A câmera ainda está carregando… tenta de novo em um instante.");
      return;
    }
    state.busy = true;
    state.els.shutter.disabled = true;
    showMsg("");
    let canvas;
    try {
      canvas = captureCanvas();
    } catch {
      state.busy = false;
      state.els.shutter.disabled = false;
      showMsg("Não deu para tirar a foto agora. Tenta de novo.");
      return;
    }
    canvas.toBlob(
      (blob) => {
        state.busy = false;
        if (!state.open) return;
        if (!blob) {
          state.els.shutter.disabled = false;
          showMsg("Não deu para gerar a foto. Tenta de novo.");
          return;
        }
        const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15);
        state.previewFile = new File([blob], "galeria-camera-" + stamp + ".jpg", {
          type: "image/jpeg",
          lastModified: Date.now(),
        });
        if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
        state.previewUrl = URL.createObjectURL(blob);
        state.els.previewImg.src = state.previewUrl;
        state.inPreview = true;
        stopTracks(); /* v59: câmera desliga na prévia; Refazer religa */
        state.els.preview.style.display = "";
        state.els.root.classList.add("is-preview");
        state.els.filterBtns.forEach((btn) => {
          btn.disabled = true;
        });
        state.els.dateToggle.disabled = true;
        refreshDatePreview();
        state.els.useBtn.focus();
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  }

  function retake() {
    state.inPreview = false;
    state.previewFile = null;
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
    state.els.previewImg.removeAttribute("src");
    state.els.preview.style.display = "none";
    state.els.root.classList.remove("is-preview");
    state.els.shutter.disabled = false;
    state.els.filterBtns.forEach((btn) => {
      btn.disabled = false;
    });
    state.els.dateToggle.disabled = false;
    refreshDatePreview();
    state.lastVideoTime = -1;
    if (!state.stream && !state.suspended) {
      showMsg("Abrindo a câmera…");
      startStream(state.facing).catch((err) => {
        if (!err || !err.silent) failAsync(err);
      });
    } else {
      startLoop();
    }
    state.els.shutter.focus();
  }

  /* ---------------- abrir / fechar / fallback ---------------- */
  function teardown(fromPop) {
    state.session += 1;
    stopLoop();
    if (state.dateTimer) clearInterval(state.dateTimer);
    state.dateTimer = 0;
    stopTracks();
    document.removeEventListener("keydown", onKeydown, true);
    document.removeEventListener("visibilitychange", onVisibilityChange);
    window.removeEventListener("pagehide", onPagehide);
    window.removeEventListener("resize", onLayoutChange);
    if (state.els) state.els.video.removeEventListener("resize", onLayoutChange);
    if (state.previewUrl) URL.revokeObjectURL(state.previewUrl);
    state.previewUrl = null;
    state.previewFile = null;
    state.inPreview = false;
    state.suspended = false;
    state.busy = false;
    state.switching = false;
    state.overlayKey = "";
    if (state.captureRenderer) state.captureRenderer.release();
    if (state.previewRenderer) state.previewRenderer.release();
    state.captureRenderer = null;
    state.previewRenderer = null;
    if (state.els && state.els.root.parentNode) state.els.root.parentNode.removeChild(state.els.root);
    state.els = null;
    state.open = false;
    // Desfaz a entrada de histórico da câmera (botão voltar do Android).
    // O popstate gerado aqui é engolido por handlePop().
    if (state.historyPushed) {
      state.historyPushed = false;
      if (!fromPop && history.state && history.state.galeriaCamera) {
        state.swallowPop = true;
        clearTimeout(state.swallowTimer);
        state.swallowTimer = setTimeout(() => {
          state.swallowPop = false;
        }, 1500);
        try {
          history.back();
        } catch {
          state.swallowPop = false;
        }
      }
    }
    const target = state.previouslyFocused;
    state.previouslyFocused = null;
    if (target && document.contains(target) && typeof target.focus === "function") target.focus();
  }

  function fireFallback(error) {
    if (state.fallbackFired) return;
    state.fallbackFired = true;
    const callback = state.callbacks.onFallback;
    if (state.open) teardown();
    state.callbacks = {};
    if (typeof callback === "function") callback(error || new Error("Câmera indisponível."));
  }

  function errorMessage(error) {
    const name = String((error && error.name) || "");
    if (name === "NotAllowedError" || name === "PermissionDeniedError" || name === "SecurityError")
      return "Sem permissão para usar a câmera. iPhone: Ajustes › Safari › Câmera › Permitir. Android: cadeado da barra de endereço › Permissões › Câmera.";
    if (name === "NotFoundError" || name === "DevicesNotFoundError" || name === "OverconstrainedError")
      return "Não encontrei câmera neste aparelho.";
    if (name === "NotReadableError" || name === "TrackStartError" || name === "AbortError")
      return "A câmera está ocupada (outro app ou ligação usando). Feche o outro app e tente de novo.";
    return "Não deu para abrir a câmera retrô agora.";
  }

  // Falha depois do gesto inicial (promessa do getUserMedia, câmera caiu,
  // volta do segundo plano): mostra o aviso com botões em vez de chamar o
  // fallback direto, porque o input nativo só abre dentro de um toque.
  function failAsync(error) {
    if (!state.open || !state.els) {
      fireFallback(error);
      return;
    }
    state.session += 1;
    state.switching = false;
    stopLoop();
    stopTracks();
    showMsg("");
    state.els.errorText.textContent = errorMessage(error);
    state.els.errorBox.style.display = "";
    state.els.errorBox._error = error;
    state.els.shutter.disabled = true;
    state.els.switchBtn.disabled = true;
    setTorchVisible(false);
    state.els.nativeBtn.focus();
  }

  function hideError() {
    if (!state.els) return;
    state.els.errorBox.style.display = "none";
    state.els.errorBox._error = null;
    state.els.shutter.disabled = false;
    state.els.switchBtn.disabled = false;
  }

  // Chamado pelo popstate do app.js antes de fechar folhas: true = evento
  // era da câmera (fechou a câmera ou é o "voltar" que ela mesma fez).
  function handlePop() {
    if (state.swallowPop) {
      state.swallowPop = false;
      clearTimeout(state.swallowTimer);
      return true;
    }
    if (!state.open) return false;
    const callback = state.callbacks.onClose;
    state.historyPushed = false;
    teardown(true);
    state.callbacks = {};
    if (typeof callback === "function") callback();
    return true;
  }

  function close() {
    if (!state.open) return;
    const callback = state.callbacks.onClose;
    teardown();
    state.callbacks = {};
    if (typeof callback === "function") callback();
  }

  function usePhoto() {
    if (!state.previewFile) return;
    const file = state.previewFile;
    const callback = state.callbacks.onCapture;
    try {
      if (typeof callback === "function") callback(file);
    } finally {
      // Publicar/usar também para todos os tracks e fecha (sem onClose).
      teardown();
      state.callbacks = {};
    }
  }

  function onKeydown(event) {
    if (!state.open) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== "Tab" || !state.els) return;
    const focusable = Array.from(state.els.root.querySelectorAll("button:not([disabled])")).filter(
      (node) => node.offsetParent !== null || node === document.activeElement,
    );
    if (!focusable.length) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onVisibilityChange() {
    if (!state.open) return;
    if (document.hidden) {
      // Escondeu a página: para tracks e rAF na hora (privacidade/bateria).
      state.suspended = true;
      state.session += 1;
      stopLoop();
      stopTracks();
    } else if (state.suspended) {
      state.suspended = false;
      if (!state.inPreview) {
        showMsg("Abrindo a câmera…");
        startStream(state.facing).catch((err) => {
          if (!err || !err.silent) failAsync(err);
        });
      }
    }
  }

  function onPagehide() {
    if (!state.open) return;
    state.historyPushed = false; // não mexe no histórico na saída
    teardown(); // página indo embora (inclusive bfcache): sem onClose
    state.callbacks = {};
  }

  function open(options) {
    if (state.open) return Promise.resolve(false);
    const callbacks = options || {};
    state.callbacks = callbacks;
    state.fallbackFired = false;

    if (!isSupported()) {
      // Síncrono, ainda dentro do gesto: a integração consegue abrir o
      // input nativo de câmera/arquivo sem o navegador bloquear.
      const error = new Error("Câmera não suportada neste navegador.");
      error.name = "NotSupportedError";
      fireFallback(error);
      return Promise.resolve(false);
    }

    state.open = true;
    state.facing = "environment";
    state.mirrored = false;
    state.dateStamp = true;
    state.inPreview = false;
    state.suspended = false;
    state.previouslyFocused = document.activeElement;
    try {
      state.els = buildDom();
      document.body.append(state.els.root);
      setupWebgl();
      buildFilters();
    } catch (err) {
      /* v76: exceção síncrona não deixa overlay preso nem câmera aberta. */
      try { teardown(); } catch (e) {}
      state.open = false;
      fireFallback(err);
      return Promise.resolve(false);
    }
    refreshDatePreview();
    state.dateTimer = setInterval(refreshDatePreview, 20000);
    showMsg("Abrindo a câmera…");

    state.els.closeBtn.addEventListener("click", close);
    state.els.shutter.addEventListener("click", capture);
    state.els.useBtn.addEventListener("click", usePhoto);
    state.els.retakeBtn.addEventListener("click", retake);
    state.els.dateToggle.addEventListener("click", () => {
      state.dateStamp = !state.dateStamp;
      state.els.dateToggle.classList.toggle("is-on", state.dateStamp);
      state.els.dateToggle.setAttribute("aria-pressed", state.dateStamp ? "true" : "false");
      refreshDatePreview();
    });
    state.els.switchBtn.addEventListener("click", () => {
      // Um pedido por vez: toques rápidos em "Virar" geravam getUserMedia
      // concorrentes (NotReadableError no iOS e câmera presa).
      if (state.busy || state.inPreview || state.switching) return;
      const next = state.facing === "environment" ? "user" : "environment";
      const previous = state.facing;
      state.switching = true;
      showMsg("Trocando de câmera…");
      startStream(next)
        .then(() => {
          state.switching = false;
        })
        .catch((err) => {
          if (err && err.silent) return;
          // Não conseguiu virar: tenta voltar para a câmera anterior.
          return startStream(previous)
            .then(() => {
              state.switching = false;
              showMsg("Não deu para virar a câmera neste aparelho.");
              setTimeout(() => {
                if (state.els && state.els.msg.textContent === "Não deu para virar a câmera neste aparelho.") showMsg("");
              }, 3000);
            })
            .catch((retryErr) => {
              state.switching = false;
              if (!retryErr || !retryErr.silent) failAsync(retryErr || err);
            });
        });
    });
    state.els.torchBtn.addEventListener("click", () => {
      const track = state.stream && state.stream.getVideoTracks()[0];
      if (!track || typeof track.applyConstraints !== "function") return;
      const next = !state.torchOn;
      const session = state.session;
      track
        .applyConstraints({ advanced: [{ torch: next }] })
        .then(() => {
          if (!state.els || session !== state.session) return; // fechou/trocou no meio
          state.torchOn = next;
          state.els.torchBtn.setAttribute("aria-pressed", next ? "true" : "false");
          state.els.torchBtn.classList.toggle("is-on", next);
        })
        .catch(() => {
          if (!state.els || session !== state.session) return;
          setTorchVisible(false);
          showMsg("O flash não está disponível nesta câmera.");
        });
    });
    state.els.retryBtn.addEventListener("click", () => {
      // Novo toque = novo gesto: pode pedir a câmera de novo.
      hideError();
      showMsg("Abrindo a câmera…");
      startStream(state.facing).catch((err) => {
        if (!err || !err.silent) failAsync(err);
      });
    });
    state.els.nativeBtn.addEventListener("click", () => {
      const error = state.els && state.els.errorBox._error;
      fireFallback(error || new Error("Câmera indisponível.")); // dentro do toque
    });
    state.els.video.addEventListener("resize", onLayoutChange);
    window.addEventListener("resize", onLayoutChange);
    state.els.filtersBar.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      const index = state.filters.indexOf(state.filter);
      const delta = event.key === "ArrowRight" ? 1 : -1;
      const next = state.filters[(index + delta + state.filters.length) % state.filters.length];
      if (!state.inPreview) selectFilter(next, true);
    });

    document.addEventListener("keydown", onKeydown, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPagehide);
    // Entrada no histórico: o "voltar" do Android/gesto do iOS fecha a
    // câmera (app.js chama handlePop no popstate) em vez da folha de baixo.
    try {
      history.pushState({ galeriaCamera: 1 }, "");
      state.historyPushed = true;
    } catch {
      state.historyPushed = false;
    }
    state.els.closeBtn.focus();

    return startStream("environment")
      .then(() => {
        if (state.open) state.els.shutter.focus();
        return true;
      })
      .catch((err) => {
        if (err && err.silent) return false;
        // Erro já fora do gesto (ex.: permissão negada no prompt): aviso
        // com botões; o fallback nativo abre no toque do usuário.
        failAsync(err);
        return false;
      });
  }

  return {
    open: open,
    close: close,
    isSupported: isSupported,
    handlePop: handlePop,
    isOpen: () => state.open,
  };
})();
