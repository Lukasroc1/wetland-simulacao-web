import { HistoryPoint } from '../simulation/WetlandModel';

export function renderProcessChart(
  canvas: HTMLCanvasElement,
  history: HistoryPoint[],
  config: {
    yMin: number;
    yMax: number;
    yUnit: string;
    getValue: (p: HistoryPoint) => number;
    thresholdY?: number;
    thresholdLabel?: string;
    lineColor: string;
    fillRgba: string;
  }
): void {
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(220, Math.floor(rect.width));
  const h = Math.max(110, Math.floor(rect.height));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const padL = 36;
  const padR = 10;
  const padT = 12;
  const padB = 22;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.fillStyle = '#94a3b8';

  const ticks = 4;
  for (let i = 0; i <= ticks; i++) {
    const frac = i / ticks;
    const y = padT + plotH * (1 - frac);
    const val = config.yMin + (config.yMax - config.yMin) * frac;
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(w - padR, y);
    ctx.stroke();
    ctx.textAlign = 'right';
    ctx.fillText(`${Math.round(val)}${config.yUnit}`, padL - 5, y + 3);
  }

  if (config.thresholdY !== undefined) {
    const ty =
      padT +
      plotH * (1 - (config.thresholdY - config.yMin) / (config.yMax - config.yMin));
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padL, ty);
    ctx.lineTo(w - padR, ty);
    ctx.stroke();
    ctx.restore();
    if (config.thresholdLabel) {
      ctx.fillStyle = '#fde047';
      ctx.textAlign = 'right';
      ctx.fillText(config.thresholdLabel, w - padR - 2, ty - 4);
    }
  }

  if (history.length < 2) {
    ctx.fillStyle = '#64748b';
    ctx.textAlign = 'center';
    ctx.fillText('Aguardando dados temporais...', padL + plotW / 2, padT + plotH / 2);
    ctx.restore();
    return;
  }

  const maxDay = Math.max(60, history[history.length - 1].day);
  const minDay = history[0].day;
  const spanDay = Math.max(1, maxDay - minDay);

  const toX = (day: number) => padL + ((day - minDay) / spanDay) * plotW;
  const toY = (val: number) => {
    const c = Math.max(config.yMin, Math.min(config.yMax, val));
    return padT + plotH * (1 - (c - config.yMin) / (config.yMax - config.yMin));
  };

  ctx.fillStyle = '#94a3b8';
  ctx.textAlign = 'left';
  ctx.fillText(`Dia ${Math.round(minDay)}`, padL, h - 5);
  ctx.textAlign = 'center';
  ctx.fillText(`Dia ${Math.round((minDay + maxDay) / 2)}`, padL + plotW / 2, h - 5);
  ctx.textAlign = 'right';
  ctx.fillText(`Dia ${Math.round(maxDay)}`, w - padR, h - 5);

  ctx.save();
  const grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
  grad.addColorStop(0, config.fillRgba);
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.0)');

  ctx.beginPath();
  history.forEach((p, idx) => {
    const x = toX(p.day);
    const y = toY(config.getValue(p));
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.lineTo(toX(history[history.length - 1].day), padT + plotH);
  ctx.lineTo(toX(history[0].day), padT + plotH);
  ctx.closePath();
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.strokeStyle = config.lineColor;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  history.forEach((p, idx) => {
    const x = toX(p.day);
    const y = toY(config.getValue(p));
    if (idx === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();

  const last = history[history.length - 1];
  const lx = toX(last.day);
  const ly = toY(config.getValue(last));
  ctx.fillStyle = config.lineColor;
  ctx.beginPath();
  ctx.arc(lx, ly, 3.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}
