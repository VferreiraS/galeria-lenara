/*
 * Galeria Lenara — camera-fx.js (v56, câmera retrô)
 * Estética de câmera de filme/CCD/descartável, sem marca nem assets de terceiros.
 * Tudo vanilla, sem rede e sem custo.
 *
 * CAMINHO PRINCIPAL (WebGL, prévia + captura, 1 passagem):
 *   const fx = window.GaleriaCameraFx;
 *   // compilar fx.SHADER.vertex + fx.SHADER.fragment, quad com
 *   // a_position (vec2, -1..1) e a_texCoord (vec2, 0..1),
 *   // textura do vídeo/foto em u_image (unidade 0).
 *   const u = fx.SHADER.uniformsFor("ccd", { time: tSegundos, resolution: [w, h] });
 *   // enviar cada u.* com gl.uniform1f / uniform2f / uniform3f conforme o tipo.
 *   // Orientação: com UNPACK_FLIP_Y_WEBGL=true, v_texCoord (0,0) é o canto
 *   // inferior esquerdo da imagem (convenção WebGL); leakPos já vem convertido.
 *   // Fisheye radial leve (u_fisheye <= 0.15) com clamp nas bordas, grão
 *   // procedural hash fixo, vinheta e light leak fixo (v101: sem
 *   // animações; u_time é aceito por compatibilidade, mas ignorado)
 *   // estão todos no fragment shader.
 *   // Carimbo de data NÃO vai no shader (texto): depois de ler o frame do
 *   // WebGL para um canvas 2D, chamar fx.drawDateStamp(canvas) — laranja,
 *   // monoespaçado, canto inferior direito.
 *
 * FALLBACK 2D (sem WebGL; ctx.filter não é confiável no Safari):
 *   fx.FILTERS[i].css  -> aproximação p/ preview (video.style.filter) onde houver suporte.
 *   fx.previewOverlay(wrapperEl, filterId, { dateStamp: true }) -> vinheta/grão/leak/moldura/carimbo sobre o preview.
 *   Captura: desenhar a foto no canvas e chamar
 *     fx.applyToCanvas(canvas, filterId, { dateStamp: true })
 *   que desenha grão/vinheta/leak/moldura/carimbo POR CIMA da foto já filtrada.
 *   Se a foto ainda não foi filtrada (Safari sem ctx.filter), passar
 *   { grade: true } para aplicar a correção de cor por pixel (mesma matemática
 *   do shader) junto da distorção fisheye, numa passada só.
 *   Se a foto veio do WebGL e só falta o carimbo:
 *     fx.applyToCanvas(canvas, filterId, { dateStamp: true, effects: false })
 *   ou direto fx.drawDateStamp(canvas).
 *
 * Custo: grão usa tile 256x256 pré-gerado e reutilizado. A passada por pixel
 * (fisheye e/ou grade) é limitada a ~2 MP; acima disso processa reduzido e
 * amplia de volta (leve suavização, sem travar aparelho fraco).
 */
(function () {
  const root = typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this;

  /* ------------------------------------------------------------------ */
  /* Presets                                                             */
  /* ------------------------------------------------------------------ */

  // css = aproximação do grade p/ preview/fallback onde ctx.filter funciona.
  // A fonte de verdade da cor é o shader (CONFIG abaixo).
  const FILTERS = [
    { id: "original", name: "Sem filtro", css: "none" },
    {
      id: "classico",
      name: "Filme clássico",
      css: "sepia(0.35) saturate(1.15) contrast(1.08) brightness(1.03) hue-rotate(-8deg)",
    },
    {
      id: "ccd",
      name: "CCD anos 2000",
      css: "saturate(1.35) contrast(1.18) brightness(1.08) hue-rotate(-4deg)",
    },
    {
      id: "descartavel",
      name: "Descartável",
      css: "sepia(0.22) saturate(1.25) contrast(1.12) brightness(1.05) hue-rotate(-10deg)",
    },
    { id: "pb", name: "Preto e branco", css: "grayscale(1) contrast(1.18) brightness(1.02)" },
    {
      id: "quente",
      name: "Quente vintage",
      css: "sepia(0.45) saturate(1.3) contrast(1.05) brightness(1.04) hue-rotate(-12deg)",
    },
    { id: "frio", name: "Frio", css: "saturate(0.9) contrast(1.08) brightness(1.03) hue-rotate(12deg)" },
    { id: "fisheye", name: "Fisheye", css: "saturate(1.25) contrast(1.15) brightness(1.04)" },
  ];

  // Parâmetros por preset (shader + fallback 2D leem daqui).
  // leakPos em coordenadas de tela (origem canto superior esquerdo, 0..1);
  // uniformsFor converte o Y para a convenção do shader.
  // frame = espessura da moldura como fração do menor lado (0 = sem moldura).
  const CONFIG = {
    original: {
      saturation: 1,
      contrast: 1,
      brightness: 1,
      sepia: 0,
      hue: 0,
      grayscale: 0,
      tint: [1, 1, 1],
      tintAmount: 0,
      fade: 0,
      flash: 0,
      grain: 0,
      vignette: 0,
      leak: 0,
      leakColor: [1, 0.6, 0.3],
      leakPos: [0.85, 0.1],
      frame: 0,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0,
    },
    classico: {
      saturation: 1.15,
      contrast: 1.08,
      brightness: 1.03,
      sepia: 0.35,
      hue: -8,
      grayscale: 0,
      tint: [1.04, 1.0, 0.94],
      tintAmount: 0.6,
      fade: 0.06,
      flash: 0,
      grain: 0.055,
      vignette: 0.38,
      leak: 0.2,
      leakColor: [1.0, 0.62, 0.28],
      leakPos: [0.92, 0.04],
      frame: 0.012,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0,
    },
    ccd: {
      saturation: 1.35,
      contrast: 1.18,
      brightness: 1.08,
      sepia: 0,
      hue: -4,
      grayscale: 0,
      tint: [0.96, 1.02, 1.05],
      tintAmount: 0.5,
      fade: 0,
      flash: 0.14,
      grain: 0.028,
      vignette: 0.22,
      leak: 0.1,
      leakColor: [0.75, 0.88, 1.0],
      leakPos: [0.5, 0.0],
      frame: 0,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0,
    },
    descartavel: {
      saturation: 1.25,
      contrast: 1.12,
      brightness: 1.05,
      sepia: 0.22,
      hue: -10,
      grayscale: 0,
      tint: [1.05, 0.99, 0.92],
      tintAmount: 0.6,
      fade: 0.08,
      flash: 0.06,
      grain: 0.075,
      vignette: 0.48,
      leak: 0.38,
      leakColor: [1.0, 0.45, 0.18],
      leakPos: [0.02, 0.06],
      frame: 0.028,
      frameColor: [0.97, 0.94, 0.88],
      fisheye: 0,
    },
    pb: {
      saturation: 1,
      contrast: 1.18,
      brightness: 1.02,
      sepia: 0,
      hue: 0,
      grayscale: 1,
      tint: [1, 1, 1],
      tintAmount: 0,
      fade: 0.04,
      flash: 0,
      grain: 0.085,
      vignette: 0.52,
      leak: 0,
      leakColor: [1, 1, 1],
      leakPos: [0.5, 0],
      frame: 0.01,
      frameColor: [0.97, 0.97, 0.97],
      fisheye: 0,
    },
    quente: {
      saturation: 1.3,
      contrast: 1.05,
      brightness: 1.04,
      sepia: 0.45,
      hue: -12,
      grayscale: 0,
      tint: [1.07, 1.0, 0.9],
      tintAmount: 0.7,
      fade: 0.05,
      flash: 0,
      grain: 0.05,
      vignette: 0.4,
      leak: 0.32,
      leakColor: [1.0, 0.66, 0.24],
      leakPos: [0.95, 0.12],
      frame: 0,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0,
    },
    frio: {
      saturation: 0.9,
      contrast: 1.08,
      brightness: 1.03,
      sepia: 0,
      hue: 12,
      grayscale: 0,
      tint: [0.92, 1.0, 1.12],
      tintAmount: 0.7,
      fade: 0.03,
      flash: 0,
      grain: 0.038,
      vignette: 0.34,
      leak: 0.18,
      leakColor: [0.45, 0.65, 1.0],
      leakPos: [0.05, 0.02],
      frame: 0,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0,
    },
    fisheye: {
      saturation: 1.25,
      contrast: 1.15,
      brightness: 1.04,
      sepia: 0,
      hue: 0,
      grayscale: 0,
      tint: [1, 1, 1],
      tintAmount: 0,
      fade: 0,
      flash: 0,
      grain: 0.042,
      vignette: 0.58,
      leak: 0.1,
      leakColor: [1.0, 0.7, 0.35],
      leakPos: [0.9, 0.05],
      frame: 0,
      frameColor: [0.96, 0.93, 0.87],
      fisheye: 0.15,
    },
  };

  function configFor(filterId) {
    return CONFIG[filterId] || CONFIG.original;
  }

  function clamp(v, lo, hi) {
    return v < lo ? lo : Math.min(v, hi);
  }

  /* ------------------------------------------------------------------ */
  /* Shader GLSL ES 1.0 — 1 passagem                                     */
  /* ------------------------------------------------------------------ */

  const VERTEX_SHADER = [
    "attribute vec2 a_position;",
    "attribute vec2 a_texCoord;",
    "varying vec2 v_texCoord;",
    "void main() {",
    "  v_texCoord = a_texCoord;",
    "  gl_Position = vec4(a_position, 0.0, 1.0);",
    "}",
  ].join("\n");

  const FRAGMENT_SHADER = [
    "precision mediump float;",
    "",
    "uniform sampler2D u_image;",
    "uniform vec2 u_resolution;",
    "uniform float u_time;",
    "uniform float u_fisheye;",
    "uniform float u_grain;",
    "uniform float u_vignette;",
    "uniform float u_leak;",
    "uniform vec3 u_leakColor;",
    "uniform vec2 u_leakPos;",
    "uniform float u_saturation;",
    "uniform float u_contrast;",
    "uniform float u_brightness;",
    "uniform float u_sepia;",
    "uniform float u_hue;",
    "uniform float u_grayscale;",
    "uniform vec3 u_tint;",
    "uniform float u_tintAmount;",
    "uniform float u_fade;",
    "uniform float u_flash;",
    "uniform float u_frame;",
    "uniform vec3 u_frameColor;",
    "",
    "varying vec2 v_texCoord;",
    "",
    "float hash(vec2 p) {",
    "  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);",
    "}",
    "",
    "vec3 hueRotate(vec3 col, float deg) {",
    "  float a = radians(deg);",
    "  float c = cos(a);",
    "  float s = sin(a);",
    "  mat3 m = mat3(",
    "    0.299 + 0.701 * c + 0.168 * s, 0.587 - 0.587 * c + 0.330 * s, 0.114 - 0.114 * c - 0.500 * s,",
    "    0.299 - 0.299 * c - 0.328 * s, 0.587 + 0.413 * c + 0.035 * s, 0.114 - 0.114 * c + 0.292 * s,",
    "    0.299 - 0.300 * c + 1.250 * s, 0.587 - 0.588 * c - 1.050 * s, 0.114 + 0.886 * c - 0.203 * s);",
    "  return col * m;",
    "}",
    "",
    "void main() {",
    "  float aspect = u_resolution.x / max(u_resolution.y, 1.0);",
    "  vec2 uv = v_texCoord;",
    "",
    "  // Coordenadas centradas normalizadas (-1..1 no menor eixo).",
    "  vec2 p = (uv - 0.5) * 2.0;",
    "  p.x *= aspect;",
    "  p /= max(aspect, 1.0);",
    "  float r2 = dot(p, p);",
    "",
    "  // Fisheye radial leve (barrel): amostra mais longe do centro nas",
    "  // bordas e faz clamp do UV p/ nao abrir buraco preto.",
    "  vec2 sampleUv = 0.5 + (uv - 0.5) * (1.0 + u_fisheye * r2);",
    "  sampleUv = clamp(sampleUv, vec2(0.001), vec2(0.999));",
    "  vec3 col = texture2D(u_image, sampleUv).rgb;",
    "",
    "  // Grade de cor (mesma ordem do fallback 2D).",
    "  col *= u_brightness;",
    "  col = (col - 0.5) * u_contrast + 0.5;",
    "  float luma = dot(col, vec3(0.299, 0.587, 0.114));",
    "  col = mix(vec3(luma), col, u_saturation);",
    "  if (abs(u_hue) > 0.01) col = hueRotate(col, u_hue);",
    "  vec3 sepiaCol = vec3(",
    "    dot(col, vec3(0.393, 0.769, 0.189)),",
    "    dot(col, vec3(0.349, 0.686, 0.168)),",
    "    dot(col, vec3(0.272, 0.534, 0.131)));",
    "  col = mix(col, sepiaCol, u_sepia);",
    "  luma = dot(col, vec3(0.299, 0.587, 0.114));",
    "  col = mix(col, vec3(luma), u_grayscale);",
    "  col = mix(col, col * u_tint, u_tintAmount);",
    "  col = col * (1.0 - u_fade) + u_fade * vec3(0.09, 0.075, 0.06);",
    "",
    "  // Flash central (CCD/descartavel).",
    "  col += u_flash * (1.0 - smoothstep(0.0, 1.1, sqrt(r2))) * vec3(1.0, 0.98, 0.94);",
    "",
    "  // Light leak: gradiente radial fixo em screen (v101, sem animação).",
    "  vec2 leakP = vec2(u_leakPos.x * aspect, u_leakPos.y) / max(aspect, 1.0);",
    "  vec2 uvP = vec2(uv.x * aspect, uv.y) / max(aspect, 1.0);",
    "  float leakDist = distance(uvP, leakP);",
    "  float breathe = 0.86;",
    "  float leakAmt = pow(clamp(1.0 - leakDist / 0.95, 0.0, 1.0), 2.2) * u_leak * breathe;",
    "  col = 1.0 - (1.0 - col) * (1.0 - u_leakColor * leakAmt);",
    "",
    "  // Vinheta.",
    "  float vig = smoothstep(0.35, 1.45, r2) * u_vignette;",
    "  col *= 1.0 - vig;",
    "",
    "  // Grao procedural fixo (hash da posicao), mais visivel nos meios-tons.",
    "  float noise = hash(gl_FragCoord.xy);",
    "  luma = dot(col, vec3(0.299, 0.587, 0.114));",
    "  col += (noise - 0.5) * u_grain * (1.0 - abs(luma - 0.5) * 0.8);",
    "",
    "  // Moldura (descartavel/classico/pb), espessura pelo menor lado.",
    "  if (u_frame > 0.0) {",
    "    float fx = u_frame * min(1.0, 1.0 / aspect);",
    "    float fy = u_frame * min(1.0, aspect);",
    "    float edge = min(min(uv.x, 1.0 - uv.x) / max(fx, 0.0001),",
    "                     min(uv.y, 1.0 - uv.y) / max(fy, 0.0001));",
    "    col = mix(u_frameColor, col, smoothstep(0.92, 1.0, edge));",
    "  }",
    "",
    "  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);",
    "}",
  ].join("\n");

  // Uniforms prontos p/ enviar ao programa. Tipos: u_image/u_time e os
  // demais u_* escalares = float (uniform1f; u_image = uniform1i),
  // u_resolution/u_leakPos = vec2 (uniform2f), cores/tint = vec3 (uniform3f).
  function uniformsFor(filterId, opts) {
    const cfg = configFor(filterId);
    opts = opts || {};
    // v101 sem animações: tempo sempre 0 (grão/leak fixos na prévia e na
    // captura); opts.time segue aceito só por compatibilidade da API.
    const time = 0;
    let res = [1, 1];
    if (opts.resolution) {
      if (typeof opts.resolution.length === "number") res = [opts.resolution[0] || 1, opts.resolution[1] || 1];
      else res = [opts.resolution.width || 1, opts.resolution.height || 1];
    }
    return {
      u_image: 0,
      u_resolution: res,
      u_time: time,
      u_fisheye: clamp(cfg.fisheye, 0, 0.15),
      u_grain: cfg.grain,
      u_vignette: cfg.vignette,
      u_leak: cfg.leak,
      u_leakColor: cfg.leakColor.slice(),
      // tela (origem topo-esquerda) -> shader (origem baixo-esquerda)
      u_leakPos: [cfg.leakPos[0], 1 - cfg.leakPos[1]],
      u_saturation: cfg.saturation,
      u_contrast: cfg.contrast,
      u_brightness: cfg.brightness,
      u_sepia: cfg.sepia,
      u_hue: cfg.hue,
      u_grayscale: cfg.grayscale,
      u_tint: cfg.tint.slice(),
      u_tintAmount: cfg.tintAmount,
      u_fade: cfg.fade,
      u_flash: cfg.flash,
      u_frame: cfg.frame,
      u_frameColor: cfg.frameColor.slice(),
    };
  }

  const presetUniforms = {};
  FILTERS.forEach(function (f) {
    presetUniforms[f.id] = uniformsFor(f.id, { time: 0, resolution: [1, 1] });
  });

  const SHADER = {
    vertex: VERTEX_SHADER,
    fragment: FRAGMENT_SHADER,
    uniforms: presetUniforms, // por preset, sem tempo/resolução reais
    uniformsFor: uniformsFor, // (filterId, { time, resolution }) -> objeto completo
  };

  /* ------------------------------------------------------------------ */
  /* Carimbo de data/hora                                                */
  /* ------------------------------------------------------------------ */

  function pad2(n) {
    return (n < 10 ? "0" : "") + n;
  }

  // stampText(date?) -> "DD/MM/AAAA HH:MM" (hora local). Sem arg = agora.
  function stampText(date) {
    let d = date instanceof Date ? date : date != null ? new Date(date) : new Date();
    if (Number.isNaN(d.getTime())) d = new Date();
    return (
      pad2(d.getDate()) +
      "/" +
      pad2(d.getMonth() + 1) +
      "/" +
      d.getFullYear() +
      " " +
      pad2(d.getHours()) +
      ":" +
      pad2(d.getMinutes())
    );
  }

  // Carimbo laranja monoespaçado no canto inferior direito do canvas 2D.
  // insetPx = margem extra (ex.: espessura da moldura). Retorna o canvas.
  function drawDateStamp(canvas, date, insetPx) {
    if (!canvas?.getContext) return canvas;
    const ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    const w = canvas.width;
    const h = canvas.height;
    const minSide = Math.min(w, h);
    const size = Math.max(13, Math.round(minSide * 0.034));
    const margin = Math.round(minSide * 0.035) + (insetPx || 0);
    ctx.save();
    ctx.font = "700 " + size + 'px "Courier New", ui-monospace, Menlo, monospace';
    try {
      ctx.letterSpacing = Math.max(1, Math.round(size * 0.08)) + "px";
    } catch {
      /* Safari antigo */
    }
    ctx.textAlign = "right";
    ctx.textBaseline = "bottom";
    ctx.shadowColor = "rgba(255, 110, 0, 0.85)";
    ctx.shadowBlur = Math.max(2, size * 0.18);
    ctx.fillStyle = "#ffa02e";
    const text = stampText(date);
    ctx.fillText(text, w - margin, h - margin);
    ctx.shadowBlur = 0;
    ctx.fillStyle = "#ffb84d";
    ctx.fillText(text, w - margin, h - margin);
    ctx.restore();
    return canvas;
  }

  /* ------------------------------------------------------------------ */
  /* Fallback 2D — passada por pixel (fisheye e/ou grade)                */
  /* ------------------------------------------------------------------ */

  const MAX_PIXELS = 2100000; // teto da passada por pixel (~2 MP; cobre 1080x1920 sem reduzir)

  function makeCanvas(w, h) {
    if (typeof document === "undefined" || !document.createElement) return null;
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    return c;
  }

  // Mesma matemática do fragment shader, em JS.
  function pixelPass(canvas, cfg, doGrade, doFisheye) {
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return;
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    const pw = Math.max(1, Math.round(w * scale));
    const ph = Math.max(1, Math.round(h * scale));
    const tmp = makeCanvas(pw, ph);
    if (!tmp) return;
    const tctx = tmp.getContext("2d", { willReadFrequently: true });
    const ctx = canvas.getContext("2d");
    if (!tctx || !ctx) return;
    tctx.drawImage(canvas, 0, 0, pw, ph);

    let img;
    try {
      img = tctx.getImageData(0, 0, pw, ph);
    } catch {
      return; // canvas "tainted" etc.: deixa a foto como está
    }
    const src = new Uint8ClampedArray(img.data);
    const dst = img.data;
    const aspect = pw / ph;
    const norm = Math.max(aspect, 1);
    const k = doFisheye === false ? 0 : clamp(cfg.fisheye, 0, 0.15);

    // Coeficientes do grade (pré-calculados fora do loop).
    const hueA = (cfg.hue * Math.PI) / 180;
    const hc = Math.cos(hueA);
    const hs = Math.sin(hueA);
    const m00 = 0.299 + 0.701 * hc + 0.168 * hs,
      m01 = 0.587 - 0.587 * hc + 0.33 * hs,
      m02 = 0.114 - 0.114 * hc - 0.5 * hs;
    const m10 = 0.299 - 0.299 * hc - 0.328 * hs,
      m11 = 0.587 + 0.413 * hc + 0.035 * hs,
      m12 = 0.114 - 0.114 * hc + 0.292 * hs;
    const m20 = 0.299 - 0.3 * hc + 1.25 * hs,
      m21 = 0.587 - 0.588 * hc - 1.05 * hs,
      m22 = 0.114 + 0.886 * hc - 0.203 * hs;
    const doHue = doGrade && Math.abs(cfg.hue) > 0.01;

    for (let y = 0; y < ph; y++) {
      const v = (y + 0.5) / ph;
      const py = ((v - 0.5) * 2) / norm;
      for (let x = 0; x < pw; x++) {
        const u = (x + 0.5) / pw;
        const px = ((u - 0.5) * 2 * aspect) / norm;
        const r2 = px * px + py * py;
        const f = 1 + k * r2;
        // clamp nas bordas, igual ao shader
        const su = clamp(0.5 + (u - 0.5) * f, 0, 1) * pw - 0.5;
        const sv = clamp(0.5 + (v - 0.5) * f, 0, 1) * ph - 0.5;
        const x0 = Math.floor(su);
        const y0 = Math.floor(sv);
        const tx = su - x0;
        const ty = sv - y0;
        const xa = clamp(x0, 0, pw - 1),
          xb = clamp(x0 + 1, 0, pw - 1);
        const ya = clamp(y0, 0, ph - 1),
          yb = clamp(y0 + 1, 0, ph - 1);
        const i00 = (ya * pw + xa) * 4,
          i10 = (ya * pw + xb) * 4;
        const i01 = (yb * pw + xa) * 4,
          i11 = (yb * pw + xb) * 4;
        let r = (src[i00] * (1 - tx) + src[i10] * tx) * (1 - ty) + (src[i01] * (1 - tx) + src[i11] * tx) * ty;
        let g =
          (src[i00 + 1] * (1 - tx) + src[i10 + 1] * tx) * (1 - ty) + (src[i01 + 1] * (1 - tx) + src[i11 + 1] * tx) * ty;
        let b =
          (src[i00 + 2] * (1 - tx) + src[i10 + 2] * tx) * (1 - ty) + (src[i01 + 2] * (1 - tx) + src[i11 + 2] * tx) * ty;

        if (doGrade) {
          r /= 255;
          g /= 255;
          b /= 255;
          r *= cfg.brightness;
          g *= cfg.brightness;
          b *= cfg.brightness;
          r = (r - 0.5) * cfg.contrast + 0.5;
          g = (g - 0.5) * cfg.contrast + 0.5;
          b = (b - 0.5) * cfg.contrast + 0.5;
          let luma = 0.299 * r + 0.587 * g + 0.114 * b;
          r = luma + (r - luma) * cfg.saturation;
          g = luma + (g - luma) * cfg.saturation;
          b = luma + (b - luma) * cfg.saturation;
          if (doHue) {
            const hr = r * m00 + g * m10 + b * m20;
            const hg = r * m01 + g * m11 + b * m21;
            const hb = r * m02 + g * m12 + b * m22;
            r = hr;
            g = hg;
            b = hb;
          }
          if (cfg.sepia > 0) {
            const sr = 0.393 * r + 0.769 * g + 0.189 * b;
            const sg = 0.349 * r + 0.686 * g + 0.168 * b;
            const sb = 0.272 * r + 0.534 * g + 0.131 * b;
            r += (sr - r) * cfg.sepia;
            g += (sg - g) * cfg.sepia;
            b += (sb - b) * cfg.sepia;
          }
          if (cfg.grayscale > 0) {
            luma = 0.299 * r + 0.587 * g + 0.114 * b;
            r += (luma - r) * cfg.grayscale;
            g += (luma - g) * cfg.grayscale;
            b += (luma - b) * cfg.grayscale;
          }
          if (cfg.tintAmount > 0) {
            r += (r * cfg.tint[0] - r) * cfg.tintAmount;
            g += (g * cfg.tint[1] - g) * cfg.tintAmount;
            b += (b * cfg.tint[2] - b) * cfg.tintAmount;
          }
          if (cfg.fade > 0) {
            r = r * (1 - cfg.fade) + cfg.fade * 0.09;
            g = g * (1 - cfg.fade) + cfg.fade * 0.075;
            b = b * (1 - cfg.fade) + cfg.fade * 0.06;
          }
          r *= 255;
          g *= 255;
          b *= 255;
        }

        const di = (y * pw + x) * 4;
        dst[di] = r;
        dst[di + 1] = g;
        dst[di + 2] = b;
        dst[di + 3] = 255;
      }
    }
    tctx.putImageData(img, 0, 0);
    ctx.save();
    ctx.globalCompositeOperation = "source-over";
    ctx.drawImage(tmp, 0, 0, w, h);
    ctx.restore();
  }

  /* ------------------------------------------------------------------ */
  /* Fallback 2D — grão / vinheta / leak / moldura por cima              */
  /* ------------------------------------------------------------------ */

  let grainTile = null;
  let grainDataUrl = null;

  function getGrainTile() {
    if (grainTile) return grainTile;
    const c = makeCanvas(256, 256);
    if (!c?.getContext) return null;
    const ctx = c.getContext("2d");
    if (!ctx?.createImageData) return null;
    const img = ctx.createImageData(256, 256);
    const d = img.data;
    for (let i = 0; i < d.length; i += 4) {
      const v = (Math.random() * 256) | 0;
      d[i] = v;
      d[i + 1] = v;
      d[i + 2] = v;
      d[i + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    grainTile = c;
    return c;
  }

  function getGrainDataUrl() {
    if (grainDataUrl) return grainDataUrl;
    const tile = getGrainTile();
    if (!tile?.toDataURL) return null;
    try {
      grainDataUrl = tile.toDataURL();
    } catch {
      grainDataUrl = null;
    }
    return grainDataUrl;
  }

  function rgba(c, a) {
    return (
      "rgba(" + Math.round(c[0] * 255) + "," + Math.round(c[1] * 255) + "," + Math.round(c[2] * 255) + "," + a + ")"
    );
  }

  /*
   * applyToCanvas(canvas, filterId, { dateStamp, grade, effects, date })
   * Desenha os efeitos por cima da foto JÁ filtrada (shader ou css).
   * - grade: true  -> aplica também a correção de cor por pixel (foto crua).
   * - effects: false -> só o carimbo (foto vinda do WebGL).
   * - fisheye: false -> pula só a distorção (o shader WebGL já distorceu).
   * Retorna o próprio canvas.
   */
  function applyToCanvas(canvas, filterId, opts) {
    if (!canvas?.getContext) return canvas;
    opts = opts || {};
    const cfg = configFor(filterId);
    let ctx = canvas.getContext("2d");
    if (!ctx) return canvas;
    const w = canvas.width;
    const h = canvas.height;
    if (!w || !h) return canvas;
    const minSide = Math.min(w, h);
    const framePx = Math.round(cfg.frame * minSide);

    if (opts.effects !== false) {
      // 1) Distorção fisheye e/ou grade por pixel (antes dos overlays).
      // fisheye:false = a distorção já veio do shader (não aplicar 2x).
      const doFisheye = cfg.fisheye > 0 && opts.fisheye !== false;
      if (doFisheye || opts.grade) pixelPass(canvas, cfg, !!opts.grade, doFisheye);
      ctx = canvas.getContext("2d");

      ctx.save();

      // 2) Flash central (CCD/descartável).
      if (cfg.flash > 0) {
        const fr = Math.sqrt(w * w + h * h) / 2;
        const fg = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, fr);
        fg.addColorStop(0, "rgba(255,250,240," + cfg.flash + ")");
        fg.addColorStop(0.65, "rgba(255,250,240,0)");
        ctx.globalCompositeOperation = "screen";
        ctx.fillStyle = fg;
        ctx.fillRect(0, 0, w, h);
      }

      // 3) Light leak (screen), gradiente a partir do canto do preset.
      if (cfg.leak > 0) {
        const lx = cfg.leakPos[0] * w;
        const ly = cfg.leakPos[1] * h;
        const lr = Math.max(w, h) * 0.95;
        const lg = ctx.createRadialGradient(lx, ly, 0, lx, ly, lr);
        lg.addColorStop(0, rgba(cfg.leakColor, clamp(cfg.leak, 0, 1)));
        lg.addColorStop(0.45, rgba(cfg.leakColor, cfg.leak * 0.35));
        lg.addColorStop(1, rgba(cfg.leakColor, 0));
        ctx.globalCompositeOperation = "screen";
        ctx.fillStyle = lg;
        ctx.fillRect(0, 0, w, h);
      }

      // 4) Vinheta.
      if (cfg.vignette > 0) {
        const vr = Math.sqrt(w * w + h * h) / 2;
        const vg = ctx.createRadialGradient(w / 2, h / 2, vr * 0.42, w / 2, h / 2, vr);
        vg.addColorStop(0, "rgba(0,0,0,0)");
        vg.addColorStop(1, "rgba(0,0,0," + clamp(cfg.vignette, 0, 0.85) + ")");
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = vg;
        ctx.fillRect(0, 0, w, h);
      }

      // 5) Grão de filme (tile pré-gerado, deslocamento aleatório por foto).
      if (cfg.grain > 0) {
        const tile = getGrainTile();
        if (tile && ctx.createPattern) {
          const pattern = ctx.createPattern(tile, "repeat");
          if (pattern) {
            ctx.globalCompositeOperation = "overlay";
            ctx.globalAlpha = clamp(cfg.grain * 1.6, 0, 0.22);
            ctx.fillStyle = pattern;
            ctx.translate(-((Math.random() * 256) | 0), -((Math.random() * 256) | 0));
            ctx.fillRect(0, 0, w + 256, h + 256);
            ctx.globalAlpha = 1;
          }
        }
      }
      ctx.restore();

      // 6) Moldura/borda (descartável, clássico, P&B).
      if (framePx > 0) {
        ctx.save();
        ctx.strokeStyle = rgba(cfg.frameColor, 1);
        ctx.lineWidth = framePx * 2; // metade cai fora; sobra framePx p/ dentro
        ctx.strokeRect(0, 0, w, h);
        ctx.strokeStyle = "rgba(0,0,0,0.18)";
        ctx.lineWidth = Math.max(1, Math.round(minSide * 0.002));
        ctx.strokeRect(framePx, framePx, w - framePx * 2, h - framePx * 2);
        ctx.restore();
      }
    }

    // 7) Carimbo data/hora estilo câmera antiga.
    if (opts.dateStamp) drawDateStamp(canvas, opts.date, opts.effects === false ? 0 : framePx);
    return canvas;
  }

  /* ------------------------------------------------------------------ */
  /* Preview overlay (fallback DOM; no caminho WebGL é opcional)         */
  /* ------------------------------------------------------------------ */

  /*
   * previewOverlay(el, filterId, { dateStamp })
   * el = elemento que envolve o preview (wrapper). Se passar o próprio
   * <video>/<canvas>/<img>, usa o pai dele. Cria/reusa uma camada absoluta
   * com pointer-events:none (leak + vinheta + grão + moldura + carimbo),
   * atualiza ao trocar de filtro e some no "original" sem carimbo.
   * Obs.: no preview 2D o fisheye é aproximado (vinheta forte); a distorção
   * de verdade sai no shader ou na captura via applyToCanvas.
   * Retorna o elemento da camada (ou null).
   */
  function previewOverlay(el, filterId, opts) {
    if (!el || typeof document === "undefined") return null;
    opts = opts || {};
    const cfg = configFor(filterId);
    const tag = (el.tagName || "").toUpperCase();
    const host = tag === "VIDEO" || tag === "CANVAS" || tag === "IMG" ? el.parentElement : el;
    if (!host) return null;

    let overlay = null;
    for (let i = 0; i < host.children.length; i++) {
      if (host.children[i].getAttribute && host.children[i].getAttribute("data-galeria-camera-fx") === "1") {
        overlay = host.children[i];
        break;
      }
    }

    const showStamp = !!opts.dateStamp;
    const isOriginal = !CONFIG[filterId] || filterId === "original";

    if (!overlay) {
      if (isOriginal && !showStamp) return null;
      overlay = document.createElement("div");
      overlay.setAttribute("data-galeria-camera-fx", "1");
      overlay.setAttribute("aria-hidden", "true");
      overlay.className = "galeria-camera-fx";
      ["flash", "leak", "vignette", "grain", "frame", "stamp"].forEach(function (name) {
        const layer = document.createElement("div");
        layer.setAttribute("data-gcfx-layer", name);
        layer.style.cssText = "position:absolute;inset:0;pointer-events:none;";
        overlay.appendChild(layer);
      });
      host.appendChild(overlay);
    }

    if (typeof getComputedStyle === "function" && getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }
    overlay.style.cssText =
      "position:absolute;inset:0;pointer-events:none;overflow:hidden;border-radius:inherit;z-index:2;";

    function layer(name) {
      for (let j = 0; j < overlay.children.length; j++) {
        if (overlay.children[j].getAttribute("data-gcfx-layer") === name) return overlay.children[j];
      }
      return null;
    }

    const flashEl = layer("flash");
    const leakEl = layer("leak");
    const vigEl = layer("vignette");
    const grainEl = layer("grain");
    const frameEl = layer("frame");
    const stampEl = layer("stamp");

    // Flash central (CCD/descartável) também na prévia, como sai na foto.
    if (flashEl) {
      flashEl.style.background =
        cfg.flash > 0
          ? "radial-gradient(circle at 50% 50%, rgba(255,250,240," + cfg.flash + ") 0%, rgba(255,250,240,0) 65%)"
          : "none";
      flashEl.style.mixBlendMode = "screen";
    }
    if (leakEl) {
      leakEl.style.background =
        cfg.leak > 0
          ? "radial-gradient(circle at " +
            cfg.leakPos[0] * 100 +
            "% " +
            cfg.leakPos[1] * 100 +
            "%, " +
            rgba(cfg.leakColor, clamp(cfg.leak, 0, 1)) +
            " 0%, " +
            rgba(cfg.leakColor, cfg.leak * 0.35) +
            " 38%, " +
            rgba(cfg.leakColor, 0) +
            " 68%)"
          : "none";
      leakEl.style.mixBlendMode = "screen";
    }
    if (vigEl) {
      vigEl.style.background =
        cfg.vignette > 0
          ? "radial-gradient(ellipse at center, rgba(0,0,0,0) 52%, rgba(0,0,0," +
            clamp(cfg.vignette, 0, 0.85) +
            ") 100%)"
          : "none";
    }
    if (grainEl) {
      const url = cfg.grain > 0 ? getGrainDataUrl() : null;
      grainEl.style.backgroundImage = url ? "url(" + url + ")" : "none";
      grainEl.style.backgroundSize = "140px 140px";
      grainEl.style.opacity = url ? String(clamp(cfg.grain * 1.6, 0, 0.22)) : "0";
      grainEl.style.mixBlendMode = "overlay";
    }
    if (frameEl) {
      frameEl.style.boxSizing = "border-box";
      frameEl.style.border =
        cfg.frame > 0
          ? "clamp(3px," + (cfg.frame * 100).toFixed(2) + "vmin,20px) solid " + rgba(cfg.frameColor, 1)
          : "none";
      frameEl.style.boxShadow = cfg.frame > 0 ? "inset 0 0 0 1px rgba(0,0,0,0.18)" : "none";
    }
    if (stampEl) {
      if (overlay._gcfxStampTimer) {
        clearInterval(overlay._gcfxStampTimer);
        overlay._gcfxStampTimer = null;
      }
      stampEl.style.inset = "auto";
      stampEl.style.right = "4%";
      stampEl.style.bottom = "3.5%";
      stampEl.style.color = "#ffa02e";
      stampEl.style.font = '700 clamp(11px,2.6vmin,20px) "Courier New", ui-monospace, Menlo, monospace';
      stampEl.style.letterSpacing = "0.08em";
      stampEl.style.textShadow = "0 0 6px rgba(255,110,0,0.85)";
      stampEl.style.display = showStamp ? "block" : "none";
      if (showStamp) {
        stampEl.textContent = stampText();
        overlay._gcfxStampTimer = setInterval(function () {
          stampEl.textContent = stampText();
        }, 20000);
      }
    }

    overlay.style.display = isOriginal && !showStamp ? "none" : "block";
    return overlay;
  }

  /* ------------------------------------------------------------------ */

  const api = {
    FILTERS: FILTERS,
    SHADER: SHADER,
    applyToCanvas: applyToCanvas,
    previewOverlay: previewOverlay,
    stampText: stampText,
    drawDateStamp: drawDateStamp,
  };

  root.GaleriaCameraFx = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
