'use strict';

const { createCanvas } = require('@napi-rs/canvas');

const {drawDotPage}=require('./dots');

const clockStyles = [
  { id: 'pulse', name: '默认 Pulse' },
  { id: 'pulseLarge', name: 'Pulse 大字' },
  { id: 'pulseMono', name: 'Pulse 纵向' },
  { id: 'retro', name: '复古掌机' },
  { id: 'retroLarge', name: '掌机大字' },
  { id: 'terminal', name: '终端监视' },
];
const clockStyleIds = new Set(clockStyles.map(s => s.id));

const two = n => String(n).padStart(2, '0');
const DAYS_EN = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function utcOffsetLabel(date) {
  const mins = -date.getTimezoneOffset();
  const sign = mins >= 0 ? '+' : '-';
  const abs = Math.abs(mins);
  return 'UTC' + sign + two(Math.floor(abs / 60));
}

// ---------------------------------------------------------
// 10 复古掌机 (Retro LCD / Casio + Game Boy)
// ---------------------------------------------------------
const SEG_MAP = {
  '0': 'abcdef', '1': 'bc', '2': 'abged', '3': 'abgcd', '4': 'fgbc',
  '5': 'afgcd', '6': 'afgecd', '7': 'abc', '8': 'abcdefg', '9': 'abfgcd',
};

function draw7Seg(c, x, y, w, h, t, ch, activeCol, ghostCol) {
  const gap = Math.max(1.5, t / 3);
  const hm = h / 2;
  const segs = {
    a: [[x + gap, y], [x + w - gap, y], [x + w - gap - t, y + t], [x + gap + t, y + t]],
    d: [[x + gap + t, y + h - t], [x + w - gap - t, y + h - t], [x + w - gap, y + h], [x + gap, y + h]],
    g: [
      [x + gap + t / 2, y + hm - t / 2], [x + w - gap - t / 2, y + hm - t / 2],
      [x + w - gap, y + hm], [x + w - gap - t / 2, y + hm + t / 2],
      [x + gap + t / 2, y + hm + t / 2], [x + gap, y + hm],
    ],
    f: [[x, y + gap], [x + t, y + gap + t], [x + t, y + hm - gap - t / 2], [x, y + hm - gap]],
    b: [[x + w, y + gap], [x + w, y + hm - gap], [x + w - t, y + hm - gap - t / 2], [x + w - t, y + gap + t]],
    e: [[x, y + hm + gap], [x + t, y + hm + gap + t / 2], [x + t, y + h - gap - t], [x, y + h - gap]],
    c: [[x + w, y + hm + gap], [x + w, y + h - gap], [x + w - t, y + h - gap - t], [x + w - t, y + hm + gap + t / 2]],
  };
  const lit = SEG_MAP[ch] || '';
  for (const [k, pts] of Object.entries(segs)) {
    c.fillStyle = lit.includes(k) ? activeCol : ghostCol;
    c.beginPath();
    c.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) c.lineTo(pts[i][0], pts[i][1]);
    c.closePath();
    c.fill();
  }
}

function retroBase(c, split=false) {
  const lcdBg = '#a2b384', ink = '#1c2616', ghost = '#91a175', bezel = '#343c2c';
  c.fillStyle = bezel;
  c.fillRect(0, 0, 240, 240);

  // Outer plastic bezel frame
  c.fillStyle = '#48523e';
  c.strokeStyle = '#1e241a';
  c.lineWidth = 2;
  c.beginPath();
  c.roundRect(8, 8, 224, 224, 10);
  c.fill();
  c.stroke();

  // Recessed LCD glass
  c.fillStyle = lcdBg;
  c.beginPath();
  c.roundRect(15, 15, 210, 210, 5);
  c.fill();

  // Subtle top/left inner LCD shadow
  c.fillStyle = '#86966c';
  c.fillRect(15, 15, 210, 4);
  c.fillRect(15, 15, 4, 210);

  // Subtle horizontal LCD scanlines (RLE-friendly!)
  c.fillStyle = '#9aa97d';
  for (let y = 22; y < 222; y += 4) c.fillRect(19, y, 202, 1);

  c.fillStyle = ink;
  if (split) c.fillRect(24, 119, 192, 2);
  else {
    c.fillRect(24, 49, 192, 2);
    c.fillRect(24, 173, 192, 2);
  }
}

function renderRetro(c, date) {
  const lcdBg = "#a2b384", ink = "#1c2616", ghost = "#91a175";
  retroBase(c);
  // Top status bar
  c.fillStyle = ink;
  c.beginPath();
  c.roundRect(24, 26, 34, 16, 2);
  c.fill();
  c.fillStyle = lcdBg;
  c.font = 'bold 11px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.fillText('24H', 41, 34);

  // Signal bars
  c.fillStyle = ink;
  for (let i = 0; i < 4; i++) {
    const bh = 4 + i * 3;
    c.fillRect(66 + i * 5, 42 - bh, 3, bh);
  }

  c.font = 'bold 13px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'right';
  c.fillText(`${DAYS_EN[date.getDay()]} ${two(date.getMonth() + 1)}-${two(date.getDate())}`, 214, 34);

  // Main 7-segment HH:MM
  const hh = two(date.getHours()), mm = two(date.getMinutes()), ss = two(date.getSeconds());
  const sec = date.getSeconds();
  draw7Seg(c, 25, 74, 36, 84, 8, hh[0], ink, ghost);
  draw7Seg(c, 69, 74, 36, 84, 8, hh[1], ink, ghost);

  // Blinking colon every second
  c.fillStyle = sec % 2 === 0 ? ink : ghost;
  c.fillRect(116, 96, 8, 8);
  c.fillRect(116, 128, 8, 8);

  draw7Seg(c, 135, 74, 36, 84, 8, mm[0], ink, ghost);
  draw7Seg(c, 179, 74, 36, 84, 8, mm[1], ink, ghost);

  // Bottom segmented seconds bar + mini 7-seg seconds
  c.font = 'bold 11px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'left';
  c.fillText('SEC', 24, 186);

  const filled = Math.floor(((sec + 1) * 15) / 60);
  for (let i = 0; i < 15; i++) {
    c.fillStyle = i < filled ? ink : ghost;
    c.fillRect(24 + i * 9, 198, 6, 14);
  }

  draw7Seg(c, 170, 182, 20, 32, 4, ss[0], ink, ghost);
  draw7Seg(c, 195, 182, 20, 32, 4, ss[1], ink, ghost);
}

// ---------------------------------------------------------
// 12 终端监视 (Cyber Terminal / 绿屏终端)
// ---------------------------------------------------------
let terminalDigits;
function glowingTime(hhmm) {
  if (terminalDigits?.time === hhmm) return terminalDigits.canvas;

  // Only the digits emit light. Bake the two glow radii once per minute.
  const canvas = createCanvas(216, 88), g = canvas.getContext('2d');
  g.font = 'bold 58px Consolas, "Cascadia Mono", monospace';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillStyle = '#000';
  g.fillRect(0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'lighter';
  for (const [blur, color] of [[5.5, '#009c00'], [2.2, '#00ff00']]) {
    g.filter = 'blur(' + blur + 'px)';
    g.fillStyle = color;
    g.fillText(hhmm, 108, 44);
  }
  g.filter = 'none';
  g.globalCompositeOperation = 'source-over';

  // The panel lifts near-black greens. Compress the tails and dither only
  // the first RGB565 green step so the edge fades instead of forming a band.
  const glow = g.getImageData(0, 0, canvas.width, canvas.height);
  const p = glow.data;
  const thresholds = [1, 2.5, 3, 1.5];
  for (let i = 0; i < p.length; i += 4) {
    const level = p[i + 1];
    if (!level) continue;
    const intensity = 252 * (level / 255) ** 1.28;
    const step = intensity < 16 ? 4 : intensity < 48 ? 8 : 16;
    const pixel = i >> 2;
    const phase = (pixel & 1) + 2 * (Math.floor(pixel / canvas.width) & 1);
    const v = intensity < 4 ? (intensity > thresholds[phase] ? 4 : 0)
      : Math.min(252, Math.round(intensity / step) * step);
    p[i + 1] = v;
    p[i + 2] = Math.round(v * 0.42 / 8) * 8;
  }
  g.putImageData(glow, 0, 0);
  g.fillStyle = '#d8ffeb';
  g.fillText(hhmm, 108, 44);
  terminalDigits = { time: hhmm, canvas };
  return canvas;
}

// Reuse the same green shades across anti-aliased text and instrument lines.
// Keep the pale digit cores and dark halo intact.
function compactTerminalGreens(c) {
  const image = c.getImageData(0, 0, 240, 240);
  const p = image.data;
  for (let i = 0; i < p.length; i += 4) {
    const green = p[i + 1];
    if (p[i + 2] >= green || green < p[i] * 1.2 || (p[i] === 0 && green < 112)) continue;
    const level = Math.min(252, Math.round(green / 16) * 16);
    p[i] = level < 48 ? 0 : Math.round(level * 0.16);
    p[i + 1] = level;
    p[i + 2] = Math.round(level * 0.58);
  }
  c.putImageData(image, 0, 0);
}

function renderTerminal(c, date) {
  c.fillStyle = '#000';
  c.fillRect(0, 0, 240, 240);

  const green = '#22e888', dimG = '#26ac64', darkG = '#041c10';

  // Header bar
  c.font = 'bold 11px Consolas, "Cascadia Mono", monospace';
  c.textBaseline = 'middle';
  c.textAlign = 'left';
  c.fillStyle = green;
  c.fillText('> SYS://TIME', 20, 26);

  c.fillStyle = '#002414';
  c.strokeStyle = green;
  c.lineWidth = 1;
  c.beginPath();
  c.roundRect(174, 18, 46, 16, 3);
  c.fill();
  c.stroke();
  c.fillStyle = green;
  c.font = 'bold 10px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'center';
  c.fillText('SYNC', 197, 26);

  c.fillStyle = '#146438';
  c.fillRect(18, 41, 204, 1);

  // Keep the seconds readout and other labels outside the glow layer.
  const hhmm = `${two(date.getHours())}:${two(date.getMinutes())}`;
  c.drawImage(glowingTime(hhmm), 12, 52);

  // Progress bar label + 20-block bar
  const sec = date.getSeconds();
  c.font = 'bold 11px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'left';
  c.fillStyle = dimG;
  c.fillText('SEC_TICK', 20, 144);
  c.textAlign = 'right';
  c.fillStyle = green;
  c.fillText(`00:${two(sec)} / 60`, 220, 144);

  const filled = Math.floor(((sec + 1) * 20) / 60);
  for (let i = 0; i < 20; i++) {
    const x = 20 + i * 10;
    if (i < filled) {
      c.fillStyle = green;
      c.fillRect(x, 156, 7, 14);
    } else {
      c.fillStyle = darkG;
      c.fillRect(x, 156, 7, 14);
      c.strokeStyle = '#165530';
      c.lineWidth = 1;
      c.strokeRect(x + 0.5, 156.5, 6, 13);
    }
  }

  // Bottom metadata
  c.fillStyle = '#146438';
  c.fillRect(18, 182, 204, 1);

  c.font = 'bold 11px Consolas, "Cascadia Mono", monospace';
  c.textAlign = 'left';
  c.fillStyle = '#8cf5b4';
  const ymd = `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${DAYS_EN[date.getDay()]}`;
  c.fillText(`DATE : ${ymd}`, 20, 198);
  c.fillStyle = dimG;
  c.fillText(`ZONE : ${utcOffsetLabel(date)}  [OK]`, 20, 214);

  // Blinking cursor block
  c.fillStyle = sec % 2 === 0 ? green : darkG;
  c.fillRect(210, 208, 8, 12);

  compactTerminalGreens(c);
}

// ---------------------------------------------------------
// Keep the three moving regions clear for boards with a vertical clock player.
function renderStacked(c, date, native = false, progress = 1) {
  const white = '#f7f8fa', ice = '#a8b8ff';
  c.save();
  c.fillStyle = '#000';
  c.fillRect(0, 0, 240, 240);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillStyle = white;
  c.font = 'bold 100px Arial';
  for (const [value, y] of [[date.getHours(), 15], [date.getMinutes(), 129]]) {
    const str = two(value), m = c.measureText(str);
    c.save();
    c.translate(14, y);
    c.scale(135 / (m.actualBoundingBoxLeft + m.actualBoundingBoxRight),
      96 / (m.actualBoundingBoxAscent + m.actualBoundingBoxDescent));
    c.fillText(str, m.actualBoundingBoxLeft, m.actualBoundingBoxAscent);
    c.restore();
  }
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.font = 'bold 14px Arial';
  c.fillStyle = ice;
  c.fillText(DAYS_EN[date.getDay()], 207, 74);
  c.fillStyle = white;
  c.font = 'bold 20px Arial';
  c.fillText(two(date.getMonth()+1), 207, 103);
  c.fillText(two(date.getDate()), 207, 129);
  if (!native) drawStackedMotion(c, date, progress);
  c.restore();
}

// Mirror pulse::Player::number for older boards, including its digit stagger.
function drawStackedMotion(c, date, progress) {
  const sec = date.getSeconds(), phase = Math.floor(date.getMilliseconds()/100);
  c.fillStyle = '#a8b8ff';
  for (let i = 0; i < 3; i++) {
    const h = Math.round(5.5 + 2*Math.sin(date.getTime()*.006-i*1.3));
    c.fillRect(199+5*i, 22-h, 3, 2*h);
  }
  for (let i = 0; i < 60; i++) {
    const delta = i-sec;
    let width = delta===0 ? 23 : i%5 ? 6 : 13;
    if (delta>0 && delta<=4) width += Math.max(0,10-Math.abs(delta*3-phase)*2);
    c.fillStyle = delta===0 ? '#f7f8fa' : delta<0 ? '#a8b8ff' : '#303236';
    c.fillRect(172-(width>>1), 17+Math.round(i*204/59), width, 2);
  }
  const before = two((sec+59)%60), current = two(sec);
  c.beginPath();
  c.rect(186, 194, 42, 30);
  c.clip();
  c.fillStyle = '#a8b8ff';
  c.font = 'bold 30px Arial';
  for (let j=0; j<2; j++) {
    const t = Math.min(1, Math.max(0, progress*1.45-j*.08));
    const shift = before[j]===current[j] ? 0 : Math.floor(30*(1-t)**3);
    const x = 198+j*18;
    if (shift) c.fillText(before[j], x, 179+shift);
    c.fillText(current[j], x, 209+shift);
  }
}

function renderClock(c, style, now = Date.now()) {
  const date = new Date(now);
  if (style === 'retro' || style === 'retroLarge') renderRetro(c, date);
  else if (style === 'pulseMono') renderStacked(c, date);
  else if (style === 'dots') drawDotPage(c,{id:'clock'},{},now);
  else if (style === 'terminal') renderTerminal(c, date);
  else return false;
  return true;
}

module.exports = { renderStacked, clockStyles, clockStyleIds, renderClock, retroBase, draw7Seg, compactTerminalGreens };
