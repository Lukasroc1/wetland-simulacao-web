import './style.css';
import {
  AerationMode,
  EffluentPreset,
  WetlandSimulationEngine,
} from './simulation/WetlandModel';
import { CameraPreset, StreamColorMode, WetlandScene } from './scene/WetlandScene';
import { renderProcessChart } from './components/LiveCharts';

const engine = new WetlandSimulationEngine();
let panelsCollapsed = false;

const appRoot = document.getElementById('app')!;

appRoot.innerHTML = `
<div class="app-shell">
  <!-- TOP HEADER -->
  <header class="topbar">
    <div class="brand">
      <div class="brand-badge">UTFPR</div>
      <div class="brand-text">
        <div class="brand-title">Simulador 3D — Wetland Construída com Escoamento Serpentino e Descolmatação Pneumática</div>
        <div class="brand-sub">Lucas Leite da Rocha · Nayara Oliveira Euzebio · Eng. Ambiental e Sanitária (Câmpus Medianeira, 2026)</div>
      </div>
    </div>

    <div class="sim-clock">
      <span class="day-counter" id="day-counter">Dia 0</span>
      <button class="icon-btn active" id="btn-play" title="Pausar/Continuar (Espaço)">Pausar</button>
      <button class="icon-btn" id="btn-speed" title="Alternar velocidade temporal">12d/s</button>
      <button class="icon-btn" id="btn-reset" title="Reiniciar para Dia 0">Reset</button>
    </div>
  </header>

  <!-- WORKSPACE -->
  <div class="workspace">
    <!-- LEFT CONTROLS -->
    <aside class="sidebar" id="left-sidebar">
      <div class="panel-section">
        <div class="section-title">Descolmatação &amp; Operação</div>
        <button class="pulse-btn" id="btn-pulse">
          <span>⚡</span>
          <span>Disparar Pulso Pneumático (45°)</span>
        </button>
        <button class="purge-btn" id="btn-purge">
          <span>Registros Purga (4× DN 20)</span>
          <strong id="purge-state-label">FECHADOS</strong>
        </button>
        <div class="seg-group three" id="aeration-mode-group">
          <button class="seg-btn active" data-air="intermittent">Intermit.</button>
          <button class="seg-btn" data-air="continuous">Contínua</button>
          <button class="seg-btn" data-air="off">Deslig.</button>
        </div>
        <div class="control-row">
          <div class="control-header">
            <span>Vazão de Ar (Q_AR)</span>
            <span class="control-val" id="val-air">45 L/min</span>
          </div>
          <input type="range" id="sl-air" min="0" max="90" step="5" value="45" />
        </div>
        <div class="toggle-grid">
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-spray-op" checked />
            <span>15 Bicos 2 Fluidos</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-recirc-op" checked />
            <span>Recirc. (Azul)</span>
          </label>
        </div>
        <div class="control-row">
          <div class="control-header">
            <span>Fração Aspersão Superficial</span>
            <span class="control-val" id="val-spray-split">25%</span>
          </div>
          <input type="range" id="sl-spray-split" min="0" max="40" step="5" value="25" />
        </div>
      </div>

      <div class="panel-section">
        <div class="section-title">Cenário do Efluente (Entrada)</div>
        <div class="seg-group three" id="preset-group">
          <button class="seg-btn active" data-preset="domestic_uasb">Pós-UASB</button>
          <button class="seg-btn" data-preset="domestic_raw">Doméstico</button>
          <button class="seg-btn" data-preset="agro">Agropec.</button>
        </div>
        <div class="control-row">
          <div class="control-header">
            <span>Vazão Afluente (Q)</span>
            <span class="control-val" id="val-flow">1.20 m³/d</span>
          </div>
          <input type="range" id="sl-flow" min="0.4" max="3.0" step="0.1" value="1.2" />
        </div>
        <div class="control-row">
          <div class="control-header">
            <span>DBO Afluente</span>
            <span class="control-val" id="val-bod">160 mg/L</span>
          </div>
          <input type="range" id="sl-bod" min="60" max="600" step="10" value="160" />
        </div>
        <div class="control-row">
          <div class="control-header">
            <span>SST Afluente</span>
            <span class="control-val" id="val-tss">120 mg/L</span>
          </div>
          <input type="range" id="sl-tss" min="40" max="450" step="10" value="120" />
        </div>
      </div>

      <div class="panel-section">
        <div class="section-title">Câmeras Rápidas</div>
        <div class="cam-grid" id="cam-grid">
          <button class="cam-btn" data-cam="iso">Isométrica (Fig. 4)</button>
          <button class="cam-btn" data-cam="top">Vista Topo (Fig. 14)</button>
          <button class="cam-btn" data-cam="side">Corte "S" (Fig. 13)</button>
          <button class="cam-btn" data-cam="aeration">Aeração (Fig. 6)</button>
          <button class="cam-btn" data-cam="orifice">Zoom 45° (Fig. 7)</button>
          <button class="cam-btn" data-cam="purge">Purga/Reg. (Fig. 8/9)</button>
          <button class="cam-btn span-2" data-cam="spray">15 Bicos &amp; Recirculação Azul (Fig. 11)</button>
        </div>
      </div>

      <div class="panel-section">
        <div class="section-title">Camadas 3D &amp; Escala CFD</div>
        <div class="control-row">
          <div class="control-header">
            <span>Opacidade Substrato (Brita)</span>
            <span class="control-val" id="val-media">35%</span>
          </div>
          <input type="range" id="sl-media" min="0" max="90" step="5" value="35" />
        </div>
        <div class="seg-group three" id="color-mode-group">
          <button class="seg-btn active" data-cmode="velocity">Vel. Vy</button>
          <button class="seg-btn" data-cmode="bod">DBO</button>
          <button class="seg-btn" data-cmode="do">OD (O₂)</button>
        </div>
        <div class="toggle-grid">
          <label class="toggle-chip">
            <input type="checkbox" id="chk-cutaway" />
            <span>Corte Parede</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-plants" checked />
            <span>Macrófitas</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-streams" checked />
            <span>Linhas CFD</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-aeration" checked />
            <span>Rede Ar 45°</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-purge-vis" checked />
            <span>Col. Purga</span>
          </label>
          <label class="toggle-chip checked">
            <input type="checkbox" id="chk-spray-vis" checked />
            <span>Aspersão</span>
          </label>
        </div>
      </div>
    </aside>

    <!-- CENTER 3D VIEWPORT -->
    <main class="viewport-wrap">
      <div id="canvas-host"></div>

      <div class="hud-legend" id="hud-legend">
        <div class="legend-title" id="legend-title">Velocity (Y) [m/s]</div>
        <div class="legend-body">
          <div class="legend-bar velocity" id="legend-bar"></div>
          <div class="legend-labels" id="legend-labels">
            <span>+0.002</span>
            <span>+0.001</span>
            <span> 0.000</span>
            <span>-0.001</span>
            <span>-0.002</span>
          </div>
        </div>
      </div>

      <div class="hud-status ok" id="hud-status">
        <span>●</span>
        <span id="hud-status-text">Escoamento Serpentino Subsuperficial — CONAMA 430/2011 Atendida</span>
      </div>

      <div class="hud-viewport-tools">
        <button class="icon-btn" id="btn-toggle-panels" title="Expandir visualização 3D">Foco 3D</button>
      </div>

      <div class="hud-hint">
        Arraste: Orbitar 3D · Scroll: Zoom · Botão Direito: Mover · Tecla P: Pulso Pneumático · Espaço: Pausar
      </div>
    </main>

    <!-- RIGHT TELEMETRY & LIVE CHARTS -->
    <aside class="sidebar right" id="right-sidebar">
      <div class="panel-section">
        <div class="section-title">
          <span>Telemetria do Processo</span>
          <span class="badge-pill badge-ok" id="badge-conama">CONAMA 430 OK</span>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <span class="kpi-label">Condutividade Ks</span>
            <span class="kpi-val cyan" id="kpi-ks">480 m/d</span>
            <span class="kpi-sub" id="kpi-ks-pct">100% do inicial</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Porosidade Efetiva (ε)</span>
            <span class="kpi-val" id="kpi-porosity">0.40</span>
            <span class="kpi-sub" id="kpi-tdh">TDH: 1.50 d</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Remoção de DBO</span>
            <span class="kpi-val good" id="kpi-bod-rem">91.5%</span>
            <span class="kpi-sub" id="kpi-bod-out">Saída: 14 mg/L</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Remoção SST / NH₄⁺</span>
            <span class="kpi-val good" id="kpi-sst-nh4">92% / 84%</span>
            <span class="kpi-sub" id="kpi-do">OD: 4.8 mg/L</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">TAH / TAO</span>
            <span class="kpi-val" style="font-size:13.5px" id="kpi-tah-tao">0.19 / 30.5</span>
            <span class="kpi-sub">m³/m²·d | g/m²·d</span>
          </div>
          <div class="kpi-card">
            <span class="kpi-label">Risco Odor (H₂S)</span>
            <span class="kpi-val good" id="kpi-h2s">6%</span>
            <span class="kpi-sub" id="kpi-ponding">Subsuperficial OK</span>
          </div>
        </div>

        <div class="control-row" style="margin-top:2px;">
          <div class="control-header">
            <span>Colmatação Acumulada (Física + EPS)</span>
            <span class="control-val" id="val-clog-pct">5%</span>
          </div>
          <div class="meter-bar-bg">
            <div class="meter-seg-phys" id="bar-clog-phys" style="width:2%"></div>
            <div class="meter-seg-bio" id="bar-clog-bio" style="width:3%"></div>
          </div>
          <div style="display:flex; justify-content:space-between; font-size:10px; color:var(--text-dim);">
            <span>■ Física (SST)</span>
            <span id="pulse-counter-label">Pulsos: 0</span>
            <span>■ Biológica (EPS)</span>
          </div>
        </div>
      </div>

      <div class="chart-box">
        <div class="chart-head">
          <span>Condutividade Hidráulica Ks (% Inicial)</span>
        </div>
        <canvas class="chart-canvas" id="chart-ks"></canvas>
      </div>

      <div class="chart-box">
        <div class="chart-head">
          <span>Eficiência de Remoção de DBO (%)</span>
        </div>
        <canvas class="chart-canvas" id="chart-bod"></canvas>
      </div>
    </aside>
  </div>
</div>
`;

const canvasHost = document.getElementById('canvas-host')!;
const scene3d = new WetlandScene(canvasHost);

// Clock controls
const btnPlay = document.getElementById('btn-play')!;
btnPlay.addEventListener('click', () => {
  engine.running = !engine.running;
  btnPlay.textContent = engine.running ? 'Pausar' : 'Retomar';
  btnPlay.classList.toggle('active', engine.running);
});

const speeds = [2, 12, 30, 60];
let speedIdx = 1;
const btnSpeed = document.getElementById('btn-speed')!;
btnSpeed.addEventListener('click', () => {
  speedIdx = (speedIdx + 1) % speeds.length;
  engine.params.timeScaleDaysPerSec = speeds[speedIdx];
  btnSpeed.textContent = `${speeds[speedIdx]}d/s`;
});

document.getElementById('btn-reset')!.addEventListener('click', () => {
  engine.reset();
});

// Pneumatic Pulse Button
document.getElementById('btn-pulse')!.addEventListener('click', () => {
  engine.triggerPneumaticPulse();
});

// Purge Valves Button
const btnPurge = document.getElementById('btn-purge')!;
function syncPurgeButton(): void {
  const open = engine.params.purgeValvesOpen;
  btnPurge.classList.toggle('open', open);
  document.getElementById('purge-state-label')!.textContent = open ? 'ABERTOS (PURGA)' : 'FECHADOS';
}
btnPurge.addEventListener('click', () => {
  engine.params.purgeValvesOpen = !engine.params.purgeValvesOpen;
  syncPurgeButton();
  if (engine.params.purgeValvesOpen) {
    scene3d.setCameraPreset('purge');
  }
});

// Aeration mode buttons
document.querySelectorAll('#aeration-mode-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    engine.params.aerationMode = btn.getAttribute('data-air') as AerationMode;
    document.querySelectorAll('#aeration-mode-group .seg-btn').forEach((b) => {
      b.classList.toggle('active', b === btn);
    });
  });
});

// Sliders
const slAir = document.getElementById('sl-air') as HTMLInputElement;
slAir.addEventListener('input', () => {
  engine.params.aerationFlowLMin = Number(slAir.value);
  document.getElementById('val-air')!.textContent = `${slAir.value} L/min`;
});

const chkSprayOp = document.getElementById('chk-spray-op') as HTMLInputElement;
chkSprayOp.addEventListener('change', () => {
  engine.params.sprayEnabled = chkSprayOp.checked;
  chkSprayOp.parentElement?.classList.toggle('checked', chkSprayOp.checked);
});

const chkRecircOp = document.getElementById('chk-recirc-op') as HTMLInputElement;
chkRecircOp.addEventListener('change', () => {
  engine.params.recirculationOn = chkRecircOp.checked;
  chkRecircOp.parentElement?.classList.toggle('checked', chkRecircOp.checked);
});

const slSpraySplit = document.getElementById('sl-spray-split') as HTMLInputElement;
slSpraySplit.addEventListener('input', () => {
  engine.params.spraySplitPct = Number(slSpraySplit.value);
  document.getElementById('val-spray-split')!.textContent = `${slSpraySplit.value}%`;
});

// Effluent presets & sliders
const slFlow = document.getElementById('sl-flow') as HTMLInputElement;
const slBod = document.getElementById('sl-bod') as HTMLInputElement;
const slTss = document.getElementById('sl-tss') as HTMLInputElement;

function syncEffluentSliders(): void {
  slFlow.value = String(engine.params.flowRateM3Day);
  document.getElementById('val-flow')!.textContent = `${engine.params.flowRateM3Day.toFixed(2)} m³/d`;
  slBod.value = String(engine.params.influentBodMgL);
  document.getElementById('val-bod')!.textContent = `${engine.params.influentBodMgL} mg/L`;
  slTss.value = String(engine.params.influentTssMgL);
  document.getElementById('val-tss')!.textContent = `${engine.params.influentTssMgL} mg/L`;
}

document.querySelectorAll('#preset-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const preset = btn.getAttribute('data-preset') as EffluentPreset;
    document.querySelectorAll('#preset-group .seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    engine.applyPreset(preset);
    syncEffluentSliders();
  });
});

slFlow.addEventListener('input', () => {
  engine.params.flowRateM3Day = Number(slFlow.value);
  document.getElementById('val-flow')!.textContent = `${Number(slFlow.value).toFixed(2)} m³/d`;
});
slBod.addEventListener('input', () => {
  engine.params.influentBodMgL = Number(slBod.value);
  document.getElementById('val-bod')!.textContent = `${slBod.value} mg/L`;
});
slTss.addEventListener('input', () => {
  engine.params.influentTssMgL = Number(slTss.value);
  document.getElementById('val-tss')!.textContent = `${slTss.value} mg/L`;
});

// Camera presets
document.querySelectorAll('#cam-grid .cam-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cam = btn.getAttribute('data-cam') as CameraPreset;
    if (cam === 'orifice' || cam === 'aeration') {
      scene3d.options.mediaOpacity = 0.08;
      (document.getElementById('sl-media') as HTMLInputElement).value = '8';
      document.getElementById('val-media')!.textContent = '8%';
      scene3d.options.showAeration = true;
      (document.getElementById('chk-aeration') as HTMLInputElement).checked = true;
    }
    scene3d.setCameraPreset(cam);
    (document.getElementById('chk-cutaway') as HTMLInputElement).checked = scene3d.options.wallCutaway;
  });
});

// Layer controls & CFD Color Scale
const slMedia = document.getElementById('sl-media') as HTMLInputElement;
slMedia.addEventListener('input', () => {
  scene3d.options.mediaOpacity = Number(slMedia.value) / 100;
  document.getElementById('val-media')!.textContent = `${slMedia.value}%`;
  scene3d.applyVisualOptions();
});

function setStreamColorMode(mode: StreamColorMode): void {
  scene3d.options.colorMode = mode;
  document.querySelectorAll('#color-mode-group .seg-btn').forEach((b) => {
    b.classList.toggle('active', b.getAttribute('data-cmode') === mode);
  });
  const titleEl = document.getElementById('legend-title')!;
  const barEl = document.getElementById('legend-bar')!;
  const labelsEl = document.getElementById('legend-labels')!;
  barEl.className = `legend-bar ${mode}`;

  if (mode === 'velocity') {
    titleEl.textContent = 'Velocity (Y) [m/s]';
    labelsEl.innerHTML = '<span>+0.002</span><span>+0.001</span><span> 0.000</span><span>-0.001</span><span>-0.002</span>';
  } else if (mode === 'bod') {
    titleEl.textContent = 'DBO [mg/L]';
    const maxB = engine.params.influentBodMgL;
    labelsEl.innerHTML = `<span>${maxB}</span><span>${Math.round(maxB * 0.7)}</span><span>${Math.round(maxB * 0.4)}</span><span>${Math.round(maxB * 0.2)}</span><span>&lt;15</span>`;
  } else {
    titleEl.textContent = 'OD (O₂) [mg/L]';
    labelsEl.innerHTML = '<span>6.5+</span><span>4.5</span><span>3.0</span><span>1.5</span><span>&lt;0.5</span>';
  }
  scene3d.recolorStreamlines(Math.min(1, engine.proposed.doMgL / 6.5));
}

document.querySelectorAll('#color-mode-group .seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    setStreamColorMode(btn.getAttribute('data-cmode') as StreamColorMode);
  });
});

function bindLayerCheckbox(id: string, cb: (checked: boolean) => void): void {
  const el = document.getElementById(id) as HTMLInputElement;
  el.addEventListener('change', () => {
    cb(el.checked);
    el.parentElement?.classList.toggle('checked', el.checked);
    scene3d.applyVisualOptions();
  });
}

bindLayerCheckbox('chk-cutaway', (v) => (scene3d.options.wallCutaway = v));
bindLayerCheckbox('chk-plants', (v) => (scene3d.options.showMacrophytes = v));
bindLayerCheckbox('chk-streams', (v) => (scene3d.options.showStreamlines = v));
bindLayerCheckbox('chk-aeration', (v) => (scene3d.options.showAeration = v));
bindLayerCheckbox('chk-purge-vis', (v) => (scene3d.options.showPurge = v));
bindLayerCheckbox('chk-spray-vis', (v) => (scene3d.options.showSpray = v));

// Collapse Sidebars for Projector 3D Focus
const btnTogglePanels = document.getElementById('btn-toggle-panels')!;
btnTogglePanels.addEventListener('click', () => {
  panelsCollapsed = !panelsCollapsed;
  document.getElementById('left-sidebar')!.classList.toggle('collapsed-left', panelsCollapsed);
  document.getElementById('right-sidebar')!.classList.toggle('collapsed-right', panelsCollapsed);
  btnTogglePanels.textContent = panelsCollapsed ? 'Mostrar Painéis' : 'Foco 3D';
  btnTogglePanels.classList.toggle('active', panelsCollapsed);
  setTimeout(() => scene3d.resize(), 240);
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  if (e.code === 'Space') {
    e.preventDefault();
    btnPlay.click();
  } else if (e.key === 'p' || e.key === 'P') {
    engine.triggerPneumaticPulse();
  }
});

window.addEventListener('resize', () => scene3d.resize());

// Telemetry & Live Process Charts
const chartKs = document.getElementById('chart-ks') as HTMLCanvasElement;
const chartBod = document.getElementById('chart-bod') as HTMLCanvasElement;

function updateTelemetryUI(): void {
  document.getElementById('day-counter')!.textContent = `Dia ${Math.floor(engine.day)}`;

  const m = engine.proposed;

  const elKs = document.getElementById('kpi-ks')!;
  elKs.textContent = `${Math.round(m.ksMD)} m/d`;
  elKs.className = `kpi-val ${m.ksPercent > 60 ? 'cyan' : m.ksPercent > 30 ? 'warn' : 'bad'}`;
  document.getElementById('kpi-ks-pct')!.textContent = `${m.ksPercent.toFixed(0)}% do Ks inicial`;

  document.getElementById('kpi-porosity')!.textContent = m.porosity.toFixed(3);
  document.getElementById('kpi-tdh')!.textContent = `TDH: ${m.tdhDays.toFixed(2)} d`;

  const elBod = document.getElementById('kpi-bod-rem')!;
  elBod.textContent = `${m.bodRemovalPct.toFixed(1)}%`;
  elBod.className = `kpi-val ${m.bodRemovalPct >= 80 ? 'good' : m.bodRemovalPct >= 60 ? 'warn' : 'bad'}`;
  document.getElementById('kpi-bod-out')!.textContent = `Saída: ${m.effluentBodMgL.toFixed(1)} mg/L`;

  const elSst = document.getElementById('kpi-sst-nh4')!;
  elSst.textContent = `${m.tssRemovalPct.toFixed(0)}% / ${m.nh4RemovalPct.toFixed(0)}%`;
  elSst.className = `kpi-val ${m.tssRemovalPct >= 80 ? 'good' : 'warn'}`;
  document.getElementById('kpi-do')!.textContent = `OD: ${m.doMgL.toFixed(1)} mg/L`;

  document.getElementById('kpi-tah-tao')!.textContent = `${m.tahMD.toFixed(2)} / ${m.taoGM2D.toFixed(0)}`;

  const elH2s = document.getElementById('kpi-h2s')!;
  elH2s.textContent = `${Math.round(m.h2sRiskPct)}%`;
  elH2s.className = `kpi-val ${m.h2sRiskPct < 25 ? 'good' : m.h2sRiskPct < 55 ? 'warn' : 'bad'}`;
  document.getElementById('kpi-ponding')!.textContent = m.ponding
    ? '⚠ EMPOÇAMENTO!'
    : 'Subsuperficial OK';

  const badgeConama = document.getElementById('badge-conama')!;
  badgeConama.textContent = m.conamaCompliant ? 'CONAMA 430 OK' : 'FORA CONAMA';
  badgeConama.className = `badge-pill ${m.conamaCompliant ? 'badge-ok' : 'badge-bad'}`;

  const totalClogPct = Math.round(m.totalClogging * 100);
  document.getElementById('val-clog-pct')!.textContent = `${totalClogPct}%`;
  document.getElementById('bar-clog-phys')!.style.width = `${Math.min(100, m.cloggingPhysical * 115)}%`;
  document.getElementById('bar-clog-bio')!.style.width = `${Math.min(100, m.cloggingBiological * 115)}%`;
  document.getElementById('pulse-counter-label')!.textContent = `Pulsos: ${engine.pulseCount}`;

  // Floating 3D Status Pill
  const hudStatus = document.getElementById('hud-status')!;
  const hudStatusText = document.getElementById('hud-status-text')!;
  if (engine.params.purgeValvesOpen) {
    hudStatus.className = 'hud-status purge';
    hudStatusText.textContent = 'Modo Purga Ativo — 4 Registros DN 20 Abertos (Limpeza dos Ramais sem Escavação)';
  } else if (engine.pulseIntensity > 0.15) {
    hudStatus.className = 'hud-status pulse';
    hudStatusText.textContent = '⚡ Pulso de Descolmatação Pneumática Ativo — Cisalhamento de Biofilme/EPS via Furos 45°';
  } else if (m.ponding) {
    hudStatus.className = 'hud-status danger';
    hudStatusText.textContent = '⚠ Empoçamento Detectado! Reative a Aeração ou Dispare o Pulso Pneumático (Tecla P)';
  } else {
    hudStatus.className = 'hud-status ok';
    hudStatusText.textContent = `Operação Subsuperficial Estável · Ks ${m.ksPercent.toFixed(0)}% · Remoção DBO ${m.bodRemovalPct.toFixed(1)}% (CONAMA 430/2011)`;
  }

  // Render Live Time-Series Charts (Process Only)
  renderProcessChart(chartKs, engine.history, {
    yMin: 0,
    yMax: 100,
    yUnit: '%',
    getValue: (p) => p.propKsPct,
    thresholdY: 25,
    thresholdLabel: 'Risco Empoçamento',
    lineColor: '#22d3ee',
    fillRgba: 'rgba(34, 211, 238, 0.25)',
  });

  renderProcessChart(chartBod, engine.history, {
    yMin: 30,
    yMax: 100,
    yUnit: '%',
    getValue: (p) => p.propBodRem,
    thresholdY: 60,
    thresholdLabel: 'Mín. CONAMA 430',
    lineColor: '#34d399',
    fillRgba: 'rgba(52, 211, 153, 0.24)',
  });
}

// Main Animation Loop
let lastTime = performance.now();
let uiAccum = 0;

function animate(now: number): void {
  requestAnimationFrame(animate);
  const dtSec = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;

  engine.step(dtSec);
  scene3d.update(dtSec, engine);

  uiAccum += dtSec;
  if (uiAccum >= 0.12) {
    uiAccum = 0;
    updateTelemetryUI();
  }
}

updateTelemetryUI();
requestAnimationFrame(animate);
