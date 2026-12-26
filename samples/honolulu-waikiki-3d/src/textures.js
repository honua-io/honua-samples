function seededRand(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function makeCanvas(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

const PALETTES = Object.freeze({
  royal_pink: {
    base: "#e18d8a",
    slab: "#d27370",
    frame: "#9e4b4c",
    glass: "#394858",
    glassAlt: "#4b5b6b",
    lit: "#ffdfa3",
    cols: 12,
    rows: 10,
    seed: 11,
  },
  banyan_cream: {
    base: "#ece3d1",
    slab: "#d8cbb6",
    frame: "#9d907c",
    glass: "#3f5363",
    glassAlt: "#506779",
    lit: "#ffe2aa",
    cols: 12,
    rows: 12,
    seed: 23,
  },
  rainbow_tower: {
    base: "#e8e4da",
    slab: "#d1cbc0",
    frame: "#8d969f",
    glass: "#2f4e68",
    glassAlt: "#3c617f",
    lit: "#ffe5b0",
    cols: 14,
    rows: 20,
    seed: 37,
    rainbowStripe: true,
  },
  coastal_glass: {
    base: "#c8d5de",
    slab: "#9fb0bd",
    frame: "#6a7e8f",
    glass: "#2c506b",
    glassAlt: "#3f6a8a",
    lit: "#ffdfa0",
    cols: 16,
    rows: 22,
    seed: 53,
  },
  ivory_glass: {
    base: "#e4e0d6",
    slab: "#c9c3b6",
    frame: "#8e8c87",
    glass: "#375063",
    glassAlt: "#49657b",
    lit: "#ffe6b8",
    cols: 14,
    rows: 20,
    seed: 71,
  },
  warm_limestone: {
    base: "#ddd3c2",
    slab: "#c1b4a0",
    frame: "#8b7f6d",
    glass: "#3e4e5c",
    glassAlt: "#526373",
    lit: "#ffdc99",
    cols: 12,
    rows: 16,
    seed: 89,
  },
  terracotta_sand: {
    base: "#d4b59a",
    slab: "#b89578",
    frame: "#7d604b",
    glass: "#3b4651",
    glassAlt: "#4f5c69",
    lit: "#ffd893",
    cols: 12,
    rows: 14,
    seed: 103,
  },
  stucco_palm: {
    base: "#e3dbc9",
    slab: "#c8beaa",
    frame: "#928978",
    glass: "#404d57",
    glassAlt: "#53626e",
    lit: "#ffe3ac",
    cols: 10,
    rows: 8,
    seed: 127,
  },
  coral_white: {
    base: "#eae7e1",
    slab: "#d2cec6",
    frame: "#9c9890",
    glass: "#455563",
    glassAlt: "#5a6c7b",
    lit: "#ffdfa3",
    cols: 10,
    rows: 8,
    seed: 151,
  },
});

function paintRainbowBand(ctx, width, height) {
  const bands = ["#e64c44", "#f1963a", "#f4d142", "#47a86b", "#2d7ec7", "#6f53a6"];
  const x0 = Math.round(width * 0.34);
  const bandW = Math.round(width * 0.32);
  const segH = Math.ceil(height / bands.length);
  for (let i = 0; i < bands.length; i += 1) {
    ctx.fillStyle = bands[i];
    ctx.fillRect(x0, i * segH, bandW, segH + 1);
  }
}

function paintFacadeSet(palette) {
  const size = 512;
  const albedo = makeCanvas(size, size);
  const emissive = makeCanvas(size, size);
  const ctxA = albedo.getContext("2d");
  const ctxE = emissive.getContext("2d");
  const rand = seededRand(palette.seed);

  ctxA.fillStyle = palette.base;
  ctxA.fillRect(0, 0, size, size);
  ctxE.fillStyle = "#000000";
  ctxE.fillRect(0, 0, size, size);

  if (palette.rainbowStripe) {
    paintRainbowBand(ctxA, size, size);
  }

  const rowH = size / palette.rows;
  const colW = size / palette.cols;

  for (let r = 0; r < palette.rows; r += 1) {
    const y = r * rowH;
    // Recessed horizontal lanai slab shadow
    ctxA.fillStyle = palette.slab;
    ctxA.fillRect(0, y, size, Math.max(1.4, rowH * 0.22));
    ctxA.fillStyle = "rgba(255,255,255,0.16)";
    ctxA.fillRect(0, y + rowH * 0.22, size, 1);

    // Subtle floor occupancy variation for realistic Honolulu night skyline
    const floorHeat = 0.22 + rand() * 0.56;
    for (let c = 0; c < palette.cols; c += 1) {
      const x = c * colW;
      const padX = colW * 0.14;
      const padY = rowH * 0.31;
      const winW = colW - padX * 2;
      const winH = rowH - padY - rowH * 0.12;
      if (winW < 1 || winH < 1) continue;

      if (palette.rainbowStripe && x > size * 0.32 && x < size * 0.68) {
        ctxA.fillStyle = "rgba(20, 32, 46, 0.22)";
        ctxA.fillRect(x + padX, y + padY, winW, winH);
        continue;
      }

      const shade = rand();
      ctxA.fillStyle = shade > 0.45 ? palette.glass : palette.glassAlt;
      ctxA.fillRect(x + padX, y + padY, winW, winH);

      // Subtle sky glint gradient in window
      ctxA.fillStyle = `rgba(210, 232, 248, ${(0.08 + rand() * 0.14).toFixed(2)})`;
      ctxA.fillRect(x + padX, y + padY, winW * 0.55, winH * 0.45);

      // Balcony railing bar
      ctxA.fillStyle = palette.frame;
      ctxA.fillRect(x + padX, y + padY + winH - Math.max(1, winH * 0.2), winW, 1);

      // Warm glowing window at night
      if (rand() < floorHeat) {
        const bright = 0.52 + rand() * 0.48;
        const tint = rand() > 0.22 ? palette.lit : "#ffd187";
        ctxE.globalAlpha = bright;
        ctxE.fillStyle = tint;
        ctxE.fillRect(x + padX, y + padY, winW, winH);
        ctxE.globalAlpha = 1;
      }
    }
  }

  // Fine plaster/concrete micro-grain
  ctxA.fillStyle = "rgba(255,255,255,0.025)";
  for (let i = 0; i < 420; i += 1) {
    ctxA.fillRect(rand() * size, rand() * size, 2, 1);
  }

  return {
    albedoUrl: albedo.toDataURL("image/png"),
    emissiveUrl: emissive.toDataURL("image/png"),
    roofColor: palette.slab,
  };
}

export function createFacadeTextureLibrary() {
  const lib = {};
  for (const [style, palette] of Object.entries(PALETTES)) {
    lib[style] = paintFacadeSet(palette);
  }
  return lib;
}

export function createPalmCanopyTexture() {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);
  const frondCount = 9;
  for (let i = 0; i < frondCount; i += 1) {
    const angle = (i / frondCount) * Math.PI * 2 + 0.2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    const grad = ctx.createLinearGradient(0, 0, 56, 0);
    grad.addColorStop(0, "#21401e");
    grad.addColorStop(0.45, "#3b6e2f");
    grad.addColorStop(1, "#5e8f3c");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.quadraticCurveTo(26, -11, 56, -2);
    ctx.quadraticCurveTo(26, 11, 0, 0);
    ctx.fill();
    ctx.restore();
  }

  ctx.fillStyle = "#4d3522";
  ctx.beginPath();
  ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
  ctx.fill();

  return canvas.toDataURL("image/png");
}

export function createSoftGlowTexture() {
  const size = 128;
  const canvas = makeCanvas(size, size);
  const ctx = canvas.getContext("2d");
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, "rgba(255, 214, 138, 0.92)");
  grad.addColorStop(0.28, "rgba(255, 178, 92, 0.42)");
  grad.addColorStop(0.65, "rgba(255, 146, 62, 0.11)");
  grad.addColorStop(1, "rgba(255, 130, 50, 0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  return canvas.toDataURL("image/png");
}
