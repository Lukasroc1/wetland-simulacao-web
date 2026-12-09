export type AerationMode = 'intermittent' | 'continuous' | 'off';
export type EffluentPreset = 'domestic_uasb' | 'domestic_raw' | 'agro';

export interface SimParams {
  flowRateM3Day: number;       // Q (m3/d)
  influentBodMgL: number;      // DBO entrada (mg/L)
  influentTssMgL: number;      // SST entrada (mg/L)
  influentNh4MgL: number;      // NH4+ entrada (mg/L)
  aerationFlowLMin: number;    // Q_AR (L/min)
  aerationMode: AerationMode;
  sprayEnabled: boolean;       // 15 bicos espargidores 2 fluidos
  spraySplitPct: number;       // % do efluente nos bicos superiores (0-40%)
  recirculationOn: boolean;    // Ramal externo de recirculação (azul)
  purgeValvesOpen: boolean;    // 4 registros de esfera DN 20 abertos para limpeza
  temperatureC: number;        // Temperatura (°C)
  timeScaleDaysPerSec: number; // Velocidade da simulação (dias/s)
}

export interface SystemMetrics {
  porosity: number;            // Porosidade efetiva (0.08 - 0.42)
  ksMD: number;                // Condutividade hidráulica saturada Ks (m/d)
  ksPercent: number;           // % de Ks inicial preservado
  tdhDays: number;             // Tempo de detenção hidráulica efetivo (dias)
  tahMD: number;               // Taxa de aplicação hidráulica (m3/m2.d)
  taoGM2D: number;             // Taxa de aplicação orgânica (g DBO/m2.d)
  doMgL: number;               // Oxigênio dissolvido médio (mg/L)
  effluentBodMgL: number;      // DBO saída (mg/L)
  bodRemovalPct: number;       // Eficiência remoção DBO (%)
  effluentTssMgL: number;      // SST saída (mg/L)
  tssRemovalPct: number;       // Eficiência remoção SST (%)
  effluentNh4MgL: number;      // NH4+ saída (mg/L)
  nh4RemovalPct: number;       // Eficiência nitrificação (%)
  cloggingPhysical: number;    // Colmatação física acumulada (0 - 1)
  cloggingBiological: number;  // Colmatação biológica / EPS (0 - 1)
  totalClogging: number;       // Colmatação total (0 - 1)
  waterLevelRatio: number;     // 0.78 = subsuperficial ideal, >1.0 = empoçamento superficial!
  ponding: boolean;            // Empoçamento superficial ativo?
  h2sRiskPct: number;          // Risco de geração de H2S / odores (0 - 100%)
  conamaCompliant: boolean;    // Atende CONAMA 430/2011 (DBO <= 120 ou remoção >= 60%)
  hydraulicEfficiency: number; // Eficiência hidráulica (sem zonas mortas)
}

export interface HistoryPoint {
  day: number;
  propKsPct: number;
  convKsPct: number;
  propPorosity: number;
  convPorosity: number;
  propBodRem: number;
  convBodRem: number;
  propDo: number;
  convDo: number;
}

export const REACTOR_SPECS = {
  lengthM: 3.0,
  widthM: 2.1,
  mediaDepthM: 0.70,     // 15 cm brita 4 + 55 cm brita 1
  totalWallHeightM: 0.85,
  surfaceAreaM2: 3.0 * 2.1, // 6.30 m2
  grossVolumeM3: 3.0 * 2.1 * 0.70, // 4.41 m3
  initialPorosity: 0.42,
  initialKsMD: 480.0,    // m/d típico de brita 1/2 limpa
  serpentinePathFactor: 3.35, // aumento do percurso efetivo (3 canais + chicanas S)
};

export const EFFLUENT_PRESETS: Record<
  EffluentPreset,
  { label: string; desc: string; flow: number; bod: number; tss: number; nh4: number }
> = {
  domestic_uasb: {
    label: 'Esgoto Pós-UASB / Fossa Séptica',
    desc: 'Tratamento secundário/terciário típico (CONAMA 430/2011)',
    flow: 1.2,
    bod: 160,
    tss: 120,
    nh4: 38,
  },
  domestic_raw: {
    label: 'Esgoto Doméstico Bruto (Alta Carga)',
    desc: 'Carga orgânica e sólidos elevados — teste de estresse de colmatação',
    flow: 1.6,
    bod: 320,
    tss: 260,
    nh4: 52,
  },
  agro: {
    label: 'Efluente Agropecuário (Suinocultura/Laticínio)',
    desc: 'Carga orgânica severa e alto nitrogênio amoniacal (Seção 2.2)',
    flow: 1.4,
    bod: 540,
    tss: 360,
    nh4: 85,
  },
};

export class WetlandSimulationEngine {
  public params: SimParams;
  public day = 0;
  public running = true;

  // Pneumatic pulse transient state (0..1)
  public pulseIntensity = 0;
  public pulseCount = 0;

  // Intermittent aeration cycle clock (hours)
  public aerationCyclePhase = 0;
  public aerationActiveNow = true;

  // Internal state for Proposed system vs Conventional HSSF reference
  private propClogPhys = 0.02;
  private propClogBio = 0.03;
  private convClogPhys = 0.02;
  private convClogBio = 0.03;

  public proposed: SystemMetrics;
  public conventional: SystemMetrics;
  public history: HistoryPoint[] = [];
  private lastHistoryDay = -10;

  constructor() {
    this.params = {
      flowRateM3Day: 1.2,
      influentBodMgL: 160,
      influentTssMgL: 120,
      influentNh4MgL: 38,
      aerationFlowLMin: 45,
      aerationMode: 'intermittent',
      sprayEnabled: true,
      spraySplitPct: 25,
      recirculationOn: true,
      purgeValvesOpen: false,
      temperatureC: 23,
      timeScaleDaysPerSec: 12,
    };

    this.proposed = this.computeMetrics(true, this.propClogPhys, this.propClogBio);
    this.conventional = this.computeMetrics(false, this.convClogPhys, this.convClogBio);
    this.recordHistory();
  }

  public applyPreset(preset: EffluentPreset): void {
    const p = EFFLUENT_PRESETS[preset];
    this.params.flowRateM3Day = p.flow;
    this.params.influentBodMgL = p.bod;
    this.params.influentTssMgL = p.tss;
    this.params.influentNh4MgL = p.nh4;
    this.recomputeNow();
  }

  public reset(): void {
    this.day = 0;
    this.propClogPhys = 0.02;
    this.propClogBio = 0.03;
    this.convClogPhys = 0.02;
    this.convClogBio = 0.03;
    this.pulseIntensity = 0;
    this.pulseCount = 0;
    this.history = [];
    this.lastHistoryDay = -10;
    this.recomputeNow();
    this.recordHistory();
  }

  /**
   * Dispara um pulso de descolmatação pneumática (injeção pressurizada pelos furos a 45°)
   */
  public triggerPneumaticPulse(): void {
    if (this.params.purgeValvesOpen) {
      // Com registros abertos, a pressão sai pela purga (limpa tubulação, mas não agita o leito)
      this.pulseIntensity = 0.35;
      return;
    }
    this.pulseIntensity = 1.0;
    this.pulseCount += 1;
    // Cisalhamento pelas bolhas ascendentes desprende biofilme/EPS e sólidos nos poros
    this.propClogBio = Math.max(0.025, this.propClogBio * 0.32);
    this.propClogPhys = Math.max(0.02, this.propClogPhys * 0.48);
    this.recomputeNow();
    this.recordHistory(true);
  }

  public recomputeNow(): void {
    this.proposed = this.computeMetrics(true, this.propClogPhys, this.propClogBio);
    this.conventional = this.computeMetrics(false, this.convClogPhys, this.convClogBio);
  }

  public step(dtSec: number): void {
    // Decay visual pneumatic pulse smoothly
    if (this.pulseIntensity > 0) {
      this.pulseIntensity = Math.max(0, this.pulseIntensity - dtSec * 0.45);
    }

    // Update intermittent aeration duty cycle (visual + operational)
    this.aerationCyclePhase = (this.aerationCyclePhase + dtSec * 0.25) % 1.0;
    if (this.params.aerationMode === 'off' || this.params.aerationFlowLMin <= 0.5) {
      this.aerationActiveNow = false;
    } else if (this.params.aerationMode === 'continuous') {
      this.aerationActiveNow = true;
    } else {
      // Intermitente: 65% ligado, 35% repouso (ou ligado durante pulso pneumático)
      this.aerationActiveNow = this.aerationCyclePhase < 0.65 || this.pulseIntensity > 0.1;
    }

    if (!this.running || this.params.timeScaleDaysPerSec <= 0) {
      this.recomputeNow();
      return;
    }

    const dDays = dtSec * this.params.timeScaleDaysPerSec;
    this.day += dDays;

    const area = REACTOR_SPECS.surfaceAreaM2;
    const tssLoad = (this.params.flowRateM3Day * this.params.influentTssMgL) / area; // g/m2.d
    const bodLoad = (this.params.flowRateM3Day * this.params.influentBodMgL) / area; // g/m2.d

    // --- 1. Conventional HSSF Wetland (No baffles, no forced aeration, no surface spray) ---
    // Concentrated solids near inlet + unchecked anaerobic EPS biofilm growth
    const convPhysGrowth = (tssLoad / 45000) * dDays * 1.45;
    const convBioGrowth = (bodLoad / 55000) * dDays * 1.35;
    const convNaturalDecay = 0.00045 * dDays; // slow endogenous decay + root channeling
    this.convClogPhys = clamp(this.convClogPhys + convPhysGrowth - convNaturalDecay * 0.3, 0.02, 0.44);
    this.convClogBio = clamp(this.convClogBio + convBioGrowth - convNaturalDecay, 0.02, 0.44);

    // --- 2. Proposed System (Serpentine S-baffles + 45° Forced Aeration + 2-Fluid Spray) ---
    // Spray distributes solids uniformly across cells -> reduces localized inlet clogging
    const sprayDistributionFactor =
      this.params.sprayEnabled && this.params.recirculationOn
        ? 1 - 0.38 * (this.params.spraySplitPct / 40)
        : this.params.sprayEnabled
          ? 1 - 0.25 * (this.params.spraySplitPct / 40)
          : 1.0;

    // Effective aeration factor (only enters media when purge valves are CLOSED!)
    const dutyFactor =
      this.params.aerationMode === 'continuous'
        ? 1.0
        : this.params.aerationMode === 'intermittent'
          ? 0.78
          : 0.0;
    const sealFactor = this.params.purgeValvesOpen ? 0.12 : 1.0;
    const effectiveAir = (this.params.aerationFlowLMin / 60) * dutyFactor * sealFactor;

    // Serpentine hydraulics homogenize organic load -> lower peak localized clogging
    const propPhysGrowth = (tssLoad / 45000) * dDays * 0.68 * sprayDistributionFactor;
    const propBioGrowth = (bodLoad / 55000) * dDays * 0.72 * sprayDistributionFactor;

    // Bubble micro-turbulence & shear detaches excess biofilm/EPS and flushes fine pores
    const airScourBio = (0.0052 * effectiveAir + 0.0006) * dDays * (0.4 + this.propClogBio * 4.5);
    const airScourPhys = (0.0036 * effectiveAir + 0.00025) * dDays * (0.3 + this.propClogPhys * 4.2);

    this.propClogPhys = clamp(this.propClogPhys + propPhysGrowth - airScourPhys, 0.02, 0.40);
    this.propClogBio = clamp(this.propClogBio + propBioGrowth - airScourBio, 0.025, 0.40);

    this.recomputeNow();

    if (this.day - this.lastHistoryDay >= 3.0 || this.history.length === 0) {
      this.recordHistory();
    }
  }

  private computeMetrics(isProposed: boolean, clogPhys: number, clogBio: number): SystemMetrics {
    const { surfaceAreaM2, grossVolumeM3, initialPorosity, initialKsMD } = REACTOR_SPECS;
    const q = this.params.flowRateM3Day;
    const totalClogging = clamp(clogPhys + clogBio, 0, 0.82);

    // Effective porosity decreases with accumulated solids + EPS biofilm
    const porosity = clamp(initialPorosity * (1 - totalClogging * 0.88), 0.06, initialPorosity);

    // Kozeny-Carman porous media permeability law (Lei de Darcy)
    const epsRatio = porosity / initialPorosity;
    const solidRatio = (1 - initialPorosity) / (1 - porosity);
    const ksMD = clamp(initialKsMD * Math.pow(epsRatio, 3) * Math.pow(solidRatio, 2), 4.0, initialKsMD);
    const ksPercent = (ksMD / initialKsMD) * 100;

    // Hydraulic efficiency: serpentine S-baffles eliminate dead zones & short-circuiting
    const baseHydEff = isProposed ? 0.93 : 0.61;
    const hydraulicEfficiency = clamp(baseHydEff * (1 - totalClogging * (isProposed ? 0.16 : 0.48)), 0.25, 0.96);

    // Effective TDH (days)
    const tdhDays = (grossVolumeM3 * porosity * hydraulicEfficiency) / Math.max(0.05, q);

    // TAH & TAO
    const tahMD = q / surfaceAreaM2;
    const taoGM2D = (q * this.params.influentBodMgL) / surfaceAreaM2;

    // Dissolved Oxygen (mg/L)
    let doMgL = 0.65; // macrophyte ROL baseline in anoxic HSSF
    if (isProposed) {
      const dutyFactor =
        this.params.aerationMode === 'continuous'
          ? 1.0
          : this.params.aerationMode === 'intermittent'
            ? 0.72
            : 0.0;
      const sealFactor = this.params.purgeValvesOpen ? 0.12 : 1.0;
      const airO2 = 4.6 * Math.min(1.4, this.params.aerationFlowLMin / 50) * dutyFactor * sealFactor;
      const sprayO2 = this.params.sprayEnabled
        ? 1.35 * (this.params.spraySplitPct / 30) * (this.params.recirculationOn ? 1.0 : 0.75)
        : 0;
      const pulseO2 = this.pulseIntensity * 1.4;
      const organicDemand = Math.min(2.0, taoGM2D / 90);
      doMgL = clamp(0.85 + airO2 + sprayO2 + pulseO2 - organicDemand * 0.45, 0.4, 7.8);
    } else {
      // Conventional HSSF: predominantly anoxic/anaerobic (Seção 1.2.2)
      doMgL = clamp(0.75 * (1 - totalClogging * 0.65), 0.12, 0.9);
    }

    // First-order kinetic degradation (Kadlec & Knight k-C* model, T-adjusted)
    const theta = 1.04;
    const tempFactor = Math.pow(theta, this.params.temperatureC - 20);
    const oxygenBoost = 1 + 0.34 * Math.sqrt(doMgL);
    const contactBoost = isProposed ? 1.32 : 0.85; // serpentine increases biofilm contact

    // BOD removal
    const kBod = 0.62 * tempFactor * oxygenBoost * contactBoost;
    const cStarBod = 4.0;
    const effluentBodMgL =
      cStarBod + (this.params.influentBodMgL - cStarBod) * Math.exp(-kBod * tdhDays);
    const bodRemovalPct = clamp(
      ((this.params.influentBodMgL - effluentBodMgL) / Math.max(1, this.params.influentBodMgL)) * 100,
      15,
      97.5
    );

    // TSS removal (mechanical filtration + sedimentation, degrades if ponding/short-circuiting occurs)
    const pondingPenalty = ksPercent < 25 ? (25 - ksPercent) * 0.9 : 0;
    const kTss = (isProposed ? 1.35 : 0.95) * hydraulicEfficiency;
    const cStarTss = 3.5;
    const rawEffTss =
      cStarTss + (this.params.influentTssMgL - cStarTss) * Math.exp(-kTss * Math.max(0.25, tdhDays));
    const tssRemovalPct = clamp(
      ((this.params.influentTssMgL - rawEffTss) / Math.max(1, this.params.influentTssMgL)) * 100 -
        pondingPenalty,
      20,
      96.5
    );
    const effluentTssMgL = this.params.influentTssMgL * (1 - tssRemovalPct / 100);

    // NH4+ Nitrification (strongly dependent on DO > 1.5 mg/L for autotrophic nitrifiers)
    const nitrifOxygenFactor = doMgL / (doMgL + 1.2);
    const kNh4 = (isProposed ? 0.78 : 0.28) * tempFactor * nitrifOxygenFactor * contactBoost;
    const effluentNh4MgL = this.params.influentNh4MgL * Math.exp(-kNh4 * tdhDays);
    const nh4RemovalPct = clamp(
      ((this.params.influentNh4MgL - effluentNh4MgL) / Math.max(1, this.params.influentNh4MgL)) * 100,
      8,
      94
    );

    // Hydraulic head & Surface Ponding risk (Darcy gradient increases as Ks drops)
    // Normal subsurface water level is at ~0.78 of media height; exceeds 1.0 when Ks < 22%
    const headRise = (tahMD / Math.max(0.05, ksMD / 180)) * 0.32 + totalClogging * 0.42;
    const waterLevelRatio = clamp(0.74 + headRise, 0.74, 1.12);
    const ponding = waterLevelRatio >= 0.99;

    // H2S & Odor generation risk (anaerobic + ponding)
    const anaerobicFactor = clamp((1.5 - doMgL) / 1.5, 0, 1);
    const h2sRiskPct = clamp(
      (ponding ? 48 : 0) + anaerobicFactor * 42 + totalClogging * 22,
      2,
      98
    );

    // CONAMA 430/2011: DBO <= 120 mg/L OR removal >= 60%
    const conamaCompliant = effluentBodMgL <= 120 || bodRemovalPct >= 60;

    return {
      porosity,
      ksMD,
      ksPercent,
      tdhDays,
      tahMD,
      taoGM2D,
      doMgL,
      effluentBodMgL,
      bodRemovalPct,
      effluentTssMgL,
      tssRemovalPct,
      effluentNh4MgL,
      nh4RemovalPct,
      cloggingPhysical: clogPhys,
      cloggingBiological: clogBio,
      totalClogging,
      waterLevelRatio,
      ponding,
      h2sRiskPct,
      conamaCompliant,
      hydraulicEfficiency,
    };
  }

  private recordHistory(force = false): void {
    if (!force && this.history.length > 0 && this.day - this.lastHistoryDay < 2.5) return;
    this.lastHistoryDay = this.day;
    this.history.push({
      day: this.day,
      propKsPct: this.proposed.ksPercent,
      convKsPct: this.conventional.ksPercent,
      propPorosity: this.proposed.porosity,
      convPorosity: this.conventional.porosity,
      propBodRem: this.proposed.bodRemovalPct,
      convBodRem: this.conventional.bodRemovalPct,
      propDo: this.proposed.doMgL,
      convDo: this.conventional.doMgL,
    });
    if (this.history.length > 260) {
      this.history.shift();
    }
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}
