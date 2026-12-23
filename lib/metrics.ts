import {
  CRUISE_POINTS,
  GRADUATION_POINTS,
  cruiseManualGradPts,
  TESLA_TARGET,
  TESLA_PIPELINES,
  cruiseGoalFor,
  ASISTIDA_POINTS,
  monthlyTarget,
  normalizeRole,
  nextGradRole,
  plinkoTarget,
  ruletaTarget,
  GRAD_POINTS,
  GRAD_TARGET,
  PREMIO_PIPELINES,
  PLINKO_POINTS,
  COMPTESLA_POINTS,
  COMPTESLA_START,
  COMPTESLA_END,
  isComptesaParticipant,
  GERENTEA_START,
  GERENTEA_END,
  GERENTEA_PRIMARY,
  GERENTEA_DEV_POINTS,
  GERENTEA_DEV_TARGET,
  GERENTEA_SALES_POINTS,
  GERENTEA_ASISTIDA_POINTS,
  GERENTEA_SALES_TARGET,
  CLIDERES_START,
  CLIDERES_END,
  CLIDERES_CUTOFF,
  CLIDERES_POINTS,
  CLIDERES_MIN_POINTS,
  isCLideresParticipant,
  GRAD_2027,
  ELITE_RULES,
  isEliteRole,
  careerInstallLevelsFor,
  type CareerInstallLevel,
} from './config'

const TEAM_BUILDER_TARGET = 10

// ── Types from Redshift ────────────────────────────────────────────────────────

export interface RepMember {
  member_id:            string
  full_name:            string
  email:                string
  status:               string | null
  sales_role:           string | null
  // La jerarquía se recorre SOLO por sponsor_id (member_id del reclutador).
  // Las columnas upline_level_1–4 de dim_sales_team_member existen pero guardan
  // NOMBRES, no member_id — no las expongas aquí: usarlas para unir por id daba
  // 0 matches y dejaba las ventas de equipo en 0 para todos.
  sponsor_id:           string | null
  consultor_start_date: string | null
  lider_start_date:     string | null
  gerente_start_date:   string | null
}

// Map of pipeline → count for one member
export type PipelineCounts = Record<string, number>

// ── Output types ───────────────────────────────────────────────────────────────

export interface CruiseBreakdown {
  solar:     number
  roofing:   number
  water:     number
  pps:       number
  asistida:  number
  consultor: number
  lider:     number
  gerente:   number
}

export interface PlinkoMetrics {
  current:        number
  target:         number
  role:           string
  weekStart:      string
  weeklyPipelines: Record<string, number>
}

export interface RuletaMetrics {
  current:         number
  target:          number
  role:            string
  month:           string
  monthlyPipelines: Record<string, number>
}

export interface GraduacionMetrics {
  current:   number
  target:    number
  role:      string
  breakdown: Record<string, number>
  month:     string
  // Solo desde ELITE_START (reglas 2027): propios + 1ª (+ 2ª) línea, con mínimo
  // de puntos personales. `breakdown` queda vacío en ese modo.
  v2027?: {
    personal:       number
    personalTarget: number
    firstLine:      number
    secondLine:     number
    lines:          1 | 2
    ge10k:          number   // ventas personales ≥ $10k del mes (1 pt c/u)
    lt10k:          number   // ventas personales < $10k del mes (½ pt c/u)
    done:           boolean  // total ≥ meta Y personales ≥ mínimo
  }
}

// ── Plan de carrera 2027 ──────────────────────────────────────────────────────

// Lo que el sync calcula por vendedor para las reglas 2027 (null antes de ELITE_START).
export interface Career2027Input {
  windowMonths:     string[]   // YYYY-MM, del más viejo al mes en curso
  personalByMonth:  Record<string, { ge10k: number; lt10k: number }>
  firstLineMonth:   number     // puntos 2027 de la 1ª línea en el mes en curso
  secondLineMonth:  number     // puntos 2027 de la 2ª línea en el mes en curso
  traineesDeveloped:    Array<{ name: string; date: string }>  // 1ª venta en la ventana
  consultoresDeveloped: Array<{ name: string; date: string }>  // consultor_start_date en la ventana
}

export interface EliteRequisito {
  key:     'personal' | 'trainees' | 'consultores'
  label:   string
  current: number
  target:  number
  done:    boolean
}

export interface EliteMetrics {
  tier:        'consultor' | 'lider' | 'gerente'
  maintenance: boolean          // ya es Elite en Zoho → la tarjeta es "para mantenerte"
  requisitos:  EliteRequisito[]
  cumplidos:   number
  total:       number
  done:        boolean
  windowStart: string           // YYYY-MM
  windowEnd:   string           // YYYY-MM (mes en curso)
  personalByMonth: Array<{ month: string; points: number; ge10k: number; lt10k: number }>
  trainees:    Array<{ name: string; date: string }>
  consultores: Array<{ name: string; date: string }>
}

export interface TeamBuilderMetrics {
  current:   number
  target:    number
  breakdown: { gerentes: number; liders: number }
}

export interface CompetenciaTeslaMetrics {
  points:          number   // número grande de la tarjeta
  ventas:          number   // total deals Tesla (hacia el mínimo de 10) — por venta, no por batería
  bateriaConSolar: number   // cantidad de baterías Tesla con solar (suma de battery_qty)
  bateriaSola:     number   // cantidad de baterías Tesla solas (suma de battery_qty)
  asistida:        number   // deals asistidos (1ª–4ª venta de un trainee) — por venta
  epc:             number   // suma de fd.amount de sus ventas Tesla — desempate (ver compareComptesla)
  start:           string
  end:             string
}

export interface GerenteAccionistaMetrics {
  primary: {
    gerentes:       number
    lideres:        number
    consultores:    number
    target:         { gerentes: number; lideres: number; consultores: number }
    metasCumplidas: number   // 0–3 (cuántas de las 3 cuotas cumplidas) → número grande / barra
    done:           boolean   // 2·4·6 completo
  }
  dev: { points: number; target: number; done: boolean }
  sales: {
    points:    number
    target:    number
    done:      boolean
    breakdown: { solar: number; roofing: number; water: number; pps: number; asistida: number }
  }
  secondaryDone: boolean      // dev.done && sales.done
  start: string
  end:   string
}

// Desglose de puntos por producto (mismo shape para ventas personales y de trainee).
export interface CLideresBreakdown {
  solar:   number
  roofing: number
  water:   number
  pps:     number
}

export interface CompetenciaLideresMetrics {
  points:           number   // personales + trainee → número grande de la tarjeta
  personalPoints:   number
  traineePoints:    number
  minPoints:        number   // mínimo para calificar (9)
  qualified:        boolean  // points >= minPoints
  breakdown:        CLideresBreakdown  // puntos de ventas personales
  traineeBreakdown: CLideresBreakdown  // puntos de ventas de trainee (1ª–4ª)
  start:            string
  end:              string
  cutoff:           string
}

// Career Installs Bonus: instalaciones personales de toda la carrera.
export interface CareerInstallCounts {
  solar:   number
  roofing: number
  tesla:   number
}

export interface CareerInstallMetrics {
  role:         string                      // rol normalizado (los tiers 300+ son solo de gerente)
  installs:     number
  breakdown:    CareerInstallCounts
  currentLevel: CareerInstallLevel | null   // último tier alcanzado
  nextLevel:    CareerInstallLevel | null   // null = ya está en el tope de su rol
  remaining:    number                      // instalaciones que faltan para nextLevel
}

export function buildCareerInstall(role: string | null | undefined, counts: CareerInstallCounts): CareerInstallMetrics {
  const installs = counts.solar + counts.roofing + counts.tesla
  const levels   = careerInstallLevelsFor(role)
  const reached  = levels.filter(l => installs >= l.n)
  const nextLevel = levels.find(l => installs < l.n) ?? null
  return {
    role:         normalizeRole(role),
    installs,
    breakdown:    counts,
    currentLevel: reached.length ? reached[reached.length - 1] : null,
    nextLevel,
    remaining:    nextLevel ? nextLevel.n - installs : 0,
  }
}

export interface GoalsMetrics {
  zohoId:  string
  name:    string
  email:   string
  tesla: {
    current:  number
    target:   number
    personal: number
    team:     number
  }
  cruise: {
    total:          number
    personal:       number
    target:         number
    personalTarget: number
    breakdown:      CruiseBreakdown
    // Meta prorrateada (ver cruiseGoalFor). Ausentes en métricas viejas del KV.
    eligible?:      boolean          // false = entró después de junio, no participa
    months?:        number | null    // meses que cuenta la meta (12 = completa)
    entryMonth?:    string | null    // 'YYYY-MM' de la 1ª venta si está prorrateada
  }
  monthly: {
    current:   number
    target:    number
    month:     string
    breakdown: Record<string, number>
  }
  plinko:      PlinkoMetrics
  ruleta:      RuletaMetrics | null
  graduacion:  GraduacionMetrics
  teamBuilder: TeamBuilderMetrics | null
  competenciaTesla: CompetenciaTeslaMetrics | null
  gerenteAccionista: GerenteAccionistaMetrics | null
  competenciaLideres: CompetenciaLideresMetrics | null
  elite?:      EliteMetrics | null
  // Ausente en métricas viejas del KV.
  careerInstall?: CareerInstallMetrics | null
  updatedAt:   string
}

// ── Helpers ────────────────────────────────────────────────────────────────────

function dateInRange(dateStr: string | null, start: string, end: string): boolean {
  if (!dateStr) return false
  const d = dateStr.slice(0, 10)
  return d >= start && d <= end
}

function sumPipelinesFor(counts: PipelineCounts, pipelines: string[]): number {
  return pipelines.reduce((acc, p) => acc + (counts[p] ?? 0), 0)
}

// Suma ponderada: cada pipeline aporta (conteo × puntos). Usado por Plinko,
// donde Solar + Roofing valen 1 pto y Anker + Water valen ½ pto.
function sumWeightedPipelines(counts: PipelineCounts, weights: Record<string, number>): number {
  return Object.entries(weights).reduce((acc, [p, w]) => acc + (counts[p] ?? 0) * w, 0)
}

// Desglose de puntos por producto para la Competencia Líderes. Solar suma las dos
// variantes (residencial + comercial), que valen lo mismo.
function calcCLideresBreakdown(counts: PipelineCounts): CLideresBreakdown {
  return {
    solar:   ((counts['residential solar'] ?? 0) + (counts['commercial solar'] ?? 0))
      * CLIDERES_POINTS['residential solar'],
    roofing: (counts['roofing']        ?? 0) * CLIDERES_POINTS['roofing'],
    water:   (counts['water products'] ?? 0) * CLIDERES_POINTS['water products'],
    pps:     (counts['pps']            ?? 0) * CLIDERES_POINTS['pps'],
  }
}

function calcCruisePts(counts: PipelineCounts): number {
  return Object.entries(CRUISE_POINTS).reduce(
    (acc, [pipeline, pts]) => acc + (counts[pipeline] ?? 0) * pts,
    0,
  )
}

// Graduaciones que suman al crucero: las que caen dentro de la ventana del
// crucero (no "el año actual": en enero 2027 se seguía cerrando el crucero 2026
// y se habrían perdido todas las graduaciones de 2026).
function calcGraduationPts(
  member: RepMember,
  yearStart: string,
  yearEnd: string,
): { consultor: number; lider: number; gerente: number } {
  return {
    consultor: dateInRange(member.consultor_start_date, yearStart, yearEnd)
      ? GRADUATION_POINTS.consultor : 0,
    lider:     dateInRange(member.lider_start_date, yearStart, yearEnd)
      ? GRADUATION_POINTS.lider : 0,
    gerente:   dateInRange(member.gerente_start_date, yearStart, yearEnd)
      ? GRADUATION_POINTS.gerente : 0,
  }
}

// ── Main builder ───────────────────────────────────────────────────────────────

export function buildMetrics(params: {
  member:             RepMember
  teslaCounts:        PipelineCounts
  teamCounts:         PipelineCounts
  cruiseCounts:       PipelineCounts
  teamMembers:        RepMember[]
  directLineMembers:  RepMember[]
  asistidaCount:      number
  monthlyCount:       number
  weeklyPipelines:    PipelineCounts
  monthlyPipelines:   PipelineCounts
  teslaCompCounts:    { bateriaConSolar: number; bateriaSola: number; asistida: number; ventas: number; epc: number }
  // Competencia Líderes: ventas propias y ventas de trainee (1ª–4ª), ambas por
  // pipeline porque aquí la venta del trainee se pondera por producto, no plana.
  lideresCounts:        PipelineCounts
  lideresTraineeCounts: PipelineCounts
  currentMonth:       string
  weekStart:          string
  cruiseStart:        string
  cruiseEnd:          string
  // Fecha de la 1ª venta firmada (como trainee): prorratea la meta del crucero.
  firstSaleDate?:     string | null
  // Reglas 2027 (Graduación nueva + Elite). null/ausente = todavía no aplica.
  career2027?:        Career2027Input | null
  // Career Installs Bonus: instalaciones personales (solar 8+, roofing, Tesla sola).
  careerInstalls?:    CareerInstallCounts | null
}): GoalsMetrics {
  const {
    member, teslaCounts, teamCounts, cruiseCounts, teamMembers, directLineMembers,
    asistidaCount, monthlyCount, weeklyPipelines, monthlyPipelines, teslaCompCounts,
    lideresCounts, lideresTraineeCounts,
    currentMonth, weekStart, cruiseStart, cruiseEnd, firstSaleDate, career2027,
    careerInstalls,
  } = params

  const role = normalizeRole(member.sales_role)
  const mm   = Number(currentMonth.slice(5, 7))

  // ── Tesla ──────────────────────────────────────────────────────────────────
  const teslaPersonal = sumPipelinesFor(teslaCounts, TESLA_PIPELINES)
  const teslaTeam     = sumPipelinesFor(teamCounts,  TESLA_PIPELINES)

  // ── Cruise ─────────────────────────────────────────────────────────────────
  const cruisePtsPersonal = calcCruisePts(cruiseCounts)

  const cruiseBreakdown: CruiseBreakdown = {
    solar:    ((cruiseCounts['residential solar'] ?? 0) + (cruiseCounts['commercial solar'] ?? 0)) * 1,
    roofing:  (cruiseCounts['roofing']        ?? 0) * 1,
    water:    (cruiseCounts['water products'] ?? 0) * 0.5,
    pps:      (cruiseCounts['pps']            ?? 0) * 0.5,
    asistida: asistidaCount * ASISTIDA_POINTS,
    consultor: 0,
    lider:     0,
    gerente:   0,
  }

  for (const tm of teamMembers) {
    const grad = calcGraduationPts(tm, cruiseStart, cruiseEnd)
    cruiseBreakdown.consultor += grad.consultor
    cruiseBreakdown.lider     += grad.lider
    cruiseBreakdown.gerente   += grad.gerente
  }
  const manualGrad = cruiseManualGradPts(member.member_id, new Set(teamMembers.map(t => t.member_id)))
  cruiseBreakdown.consultor += manualGrad.consultor
  cruiseBreakdown.lider     += manualGrad.lider
  cruiseBreakdown.gerente   += manualGrad.gerente

  const cruiseGoal = cruiseGoalFor(firstSaleDate)

  const cruiseTotal = cruisePtsPersonal
    + cruiseBreakdown.asistida
    + cruiseBreakdown.consultor
    + cruiseBreakdown.lider
    + cruiseBreakdown.gerente

  // ── Plinko ─────────────────────────────────────────────────────────────────
  const plinko: PlinkoMetrics = {
    current:         sumWeightedPipelines(weeklyPipelines, PLINKO_POINTS),
    target:          plinkoTarget(member.sales_role),
    role,
    weekStart,
    weeklyPipelines,
  }

  // ── Ruleta ─────────────────────────────────────────────────────────────────
  const ruletaCurrent = sumPipelinesFor(monthlyPipelines, PREMIO_PIPELINES)
  const ruletaTgt     = ruletaTarget(member.sales_role, mm)
  const ruleta: RuletaMetrics | null = ruletaTgt !== null
    ? { current: ruletaCurrent, target: ruletaTgt, role, month: currentMonth, monthlyPipelines }
    : null

  // ── Graduación (progress toward NEXT level, not current) ──────────────────
  const targetRole = nextGradRole(role)  // trainee→consultor, consultor→lider, lider→gerente
  const gradPts = GRAD_POINTS[targetRole] ?? GRAD_POINTS.consultor
  const gradBreakdown: Record<string, number> = {}
  let gradTotal = 0
  for (const [pipeline, pts] of Object.entries(gradPts)) {
    const earned = (monthlyPipelines[pipeline] ?? 0) * pts
    gradBreakdown[pipeline] = earned
    gradTotal += earned
  }

  const graduacion: GraduacionMetrics = {
    current:   gradTotal,
    target:    GRAD_TARGET[targetRole] ?? 20,
    role:      targetRole,  // shows the level they're working toward
    breakdown: gradBreakdown,
    month:     currentMonth,
  }

  // ── Reglas 2027: Graduación nueva + rangos Elite ────────────────────────────
  let elite: EliteMetrics | null = null
  if (career2027) {
    const pm = career2027.personalByMonth[currentMonth] ?? { ge10k: 0, lt10k: 0 }
    const personalMonth = pm.ge10k + pm.lt10k * 0.5

    // Graduación (Consultor → Líder, Líder → Gerente). Trainee → Consultor no
    // aplica: los trainees no tienen dashboard.
    if (targetRole === 'lider' || targetRole === 'gerente') {
      const rule       = GRAD_2027[targetRole]
      const firstLine  = career2027.firstLineMonth
      const secondLine = rule.lines === 2 ? career2027.secondLineMonth : 0
      const total      = personalMonth + firstLine + secondLine
      graduacion.current   = total
      graduacion.target    = rule.total
      graduacion.breakdown = {}
      graduacion.v2027 = {
        personal:       personalMonth,
        personalTarget: rule.personal,
        firstLine,
        secondLine,
        lines:          rule.lines,
        ge10k:          pm.ge10k,
        lt10k:          pm.lt10k,
        done:           total >= rule.total && personalMonth >= rule.personal,
      }
    }

    // Elite: el rango Elite del rango actual.
    if (role === 'consultor' || role === 'lider' || role === 'gerente') {
      const months = career2027.windowMonths
      const personalByMonth = months.map(m => {
        const c = career2027.personalByMonth[m] ?? { ge10k: 0, lt10k: 0 }
        return { month: m, points: c.ge10k + c.lt10k * 0.5, ge10k: c.ge10k, lt10k: c.lt10k }
      })
      const requisitos: EliteRequisito[] = []
      if (role === 'consultor') {
        const t = ELITE_RULES.consultor.personalMonth
        requisitos.push({ key: 'personal', label: 'Puntos personales del mes', current: personalMonth, target: t, done: personalMonth >= t })
      } else {
        const r = ELITE_RULES[role]
        const personal3m = personalByMonth.reduce((a, x) => a + x.points, 0)
        const nT = career2027.traineesDeveloped.length
        const nC = career2027.consultoresDeveloped.length
        requisitos.push(
          { key: 'personal',    label: 'Puntos personales (3 meses)', current: personal3m, target: r.personal3m,  done: personal3m >= r.personal3m },
          { key: 'trainees',    label: 'Trainees desarrollados',      current: nT,         target: r.trainees,    done: nT >= r.trainees },
          { key: 'consultores', label: 'Consultores desarrollados',   current: nC,         target: r.consultores, done: nC >= r.consultores },
        )
      }
      const cumplidos = requisitos.filter(r => r.done).length
      elite = {
        tier:        role,
        maintenance: isEliteRole(member.sales_role),
        requisitos,
        cumplidos,
        total:       requisitos.length,
        done:        cumplidos === requisitos.length,
        windowStart: months[0] ?? currentMonth,
        windowEnd:   currentMonth,
        personalByMonth,
        trainees:    career2027.traineesDeveloped,
        consultores: career2027.consultoresDeveloped,
      }
    }
  }

  // ── Team Builder (gerentes only) ────────────────────────────────────────────
  let teamBuilder: TeamBuilderMetrics | null = null
  if (role === 'gerente') {
    let tbPts = 0; let gerenteCount = 0; let liderCount = 0
    for (const dm of directLineMembers) {
      const dmRole = normalizeRole(dm.sales_role)
      if (dmRole === 'gerente') { tbPts += 5; gerenteCount++ }
      else if (dmRole === 'lider') { tbPts += 2; liderCount++ }
    }
    teamBuilder = { current: tbPts, target: TEAM_BUILDER_TARGET, breakdown: { gerentes: gerenteCount, liders: liderCount } }
  }

  // ── Competencia Tesla ────────────────────────────────────────────────────────
  // Solo participan los líderes/gerentes del allow-list + todos los consultores.
  // Un no-participante recibe `null`: sin tarjeta ni desglose en su página, y
  // excluido del ranking (el sync solo hace push si competenciaTesla != null).
  const competenciaTesla: CompetenciaTeslaMetrics | null =
    isComptesaParticipant(member.member_id, role)
      ? {
          bateriaConSolar: teslaCompCounts.bateriaConSolar,
          bateriaSola:     teslaCompCounts.bateriaSola,
          asistida:        teslaCompCounts.asistida,
          // Ventas hacia el mínimo /10: por deal Tesla, NO por cantidad de baterías.
          ventas:          teslaCompCounts.ventas,
          epc:             teslaCompCounts.epc,
          points:
            teslaCompCounts.bateriaConSolar * COMPTESLA_POINTS.bateriaConSolar +
            teslaCompCounts.bateriaSola     * COMPTESLA_POINTS.bateriaSola +
            teslaCompCounts.asistida        * COMPTESLA_POINTS.asistida,
          start: COMPTESLA_START,
          end:   COMPTESLA_END,
        }
      : null

  // ── Gerente Accionista (solo gerentes: Gerente / Empleado - Gerente / Gerente Accionista) ──
  let gerenteAccionista: GerenteAccionistaMetrics | null = null
  if (role === 'gerente') {
    let gerentes = 0; let lideres = 0; let consultores = 0; let devPoints = 0
    for (const dm of directLineMembers) {
      if (dateInRange(dm.gerente_start_date, GERENTEA_START, GERENTEA_END)) {
        gerentes++; devPoints += GERENTEA_DEV_POINTS.gerente
      }
      if (dateInRange(dm.lider_start_date, GERENTEA_START, GERENTEA_END)) {
        lideres++; devPoints += GERENTEA_DEV_POINTS.lider
      }
      if (dateInRange(dm.consultor_start_date, GERENTEA_START, GERENTEA_END)) {
        consultores++; devPoints += GERENTEA_DEV_POINTS.consultor
      }
    }

    const salesBreakdown = {
      solar:    ((cruiseCounts['residential solar'] ?? 0) + (cruiseCounts['commercial solar'] ?? 0)) * GERENTEA_SALES_POINTS['residential solar'],
      roofing:  (cruiseCounts['roofing']        ?? 0) * GERENTEA_SALES_POINTS['roofing'],
      water:    (cruiseCounts['water products'] ?? 0) * GERENTEA_SALES_POINTS['water products'],
      pps:      (cruiseCounts['pps']            ?? 0) * GERENTEA_SALES_POINTS['pps'],
      asistida: asistidaCount * GERENTEA_ASISTIDA_POINTS,
    }
    const salesPoints = salesBreakdown.solar + salesBreakdown.roofing
      + salesBreakdown.water + salesBreakdown.pps + salesBreakdown.asistida

    const metasCumplidas =
      (gerentes    >= GERENTEA_PRIMARY.gerentes    ? 1 : 0) +
      (lideres     >= GERENTEA_PRIMARY.lideres     ? 1 : 0) +
      (consultores >= GERENTEA_PRIMARY.consultores ? 1 : 0)
    const primaryDone = metasCumplidas === 3
    const devDone     = devPoints  >= GERENTEA_DEV_TARGET
    const salesDone   = salesPoints >= GERENTEA_SALES_TARGET

    gerenteAccionista = {
      primary: {
        gerentes, lideres, consultores,
        target:         { ...GERENTEA_PRIMARY },
        metasCumplidas,
        done:           primaryDone,
      },
      dev:   { points: devPoints, target: GERENTEA_DEV_TARGET, done: devDone },
      sales: { points: salesPoints, target: GERENTEA_SALES_TARGET, done: salesDone, breakdown: salesBreakdown },
      secondaryDone: devDone && salesDone,
      start: GERENTEA_START,
      end:   GERENTEA_END,
    }
  }

  // ── Competencia Líderes (solo líderes: Lider / Empleado - Lider) ─────────────
  // La venta del trainee (1ª–4ª) vale lo mismo que la personal, ponderada por
  // producto. Un no-líder recibe `null`: sin tarjeta y fuera del ranking (el sync
  // solo hace push si competenciaLideres != null).
  let competenciaLideres: CompetenciaLideresMetrics | null = null
  if (isCLideresParticipant(role)) {
    const breakdown        = calcCLideresBreakdown(lideresCounts)
    const traineeBreakdown = calcCLideresBreakdown(lideresTraineeCounts)
    const personalPoints   = sumWeightedPipelines(lideresCounts,        CLIDERES_POINTS)
    const traineePoints    = sumWeightedPipelines(lideresTraineeCounts, CLIDERES_POINTS)
    const points           = personalPoints + traineePoints

    competenciaLideres = {
      points,
      personalPoints,
      traineePoints,
      minPoints: CLIDERES_MIN_POINTS,
      qualified: points >= CLIDERES_MIN_POINTS,
      breakdown,
      traineeBreakdown,
      start:  CLIDERES_START,
      end:    CLIDERES_END,
      cutoff: CLIDERES_CUTOFF,
    }
  }

  // PPS/Anker = 0.5 per sale; all other pipelines = 1
  const weightedMonthly = Object.entries(monthlyPipelines).reduce(
    (acc, [p, cnt]) => acc + cnt * (p === 'pps' ? 0.5 : 1),
    0,
  )

  return {
    zohoId: member.member_id,
    name:   member.full_name,
    email:  member.email,
    tesla: {
      current:  teslaPersonal + teslaTeam,
      target:   TESLA_TARGET,
      personal: teslaPersonal,
      team:     teslaTeam,
    },
    cruise: {
      total:          cruiseTotal,
      personal:       cruisePtsPersonal,
      target:         cruiseGoal.target,
      personalTarget: cruiseGoal.personalTarget,
      breakdown:      cruiseBreakdown,
      eligible:       cruiseGoal.eligible,
      months:         cruiseGoal.months,
      entryMonth:     cruiseGoal.entryMonth,
    },
    monthly: {
      current:   weightedMonthly,
      target:    monthlyTarget(currentMonth),
      month:     currentMonth,
      breakdown: monthlyPipelines,
    },
    plinko,
    ruleta,
    graduacion,
    teamBuilder,
    competenciaTesla,
    gerenteAccionista,
    competenciaLideres,
    elite,
    careerInstall: buildCareerInstall(
      member.sales_role,
      careerInstalls ?? { solar: 0, roofing: 0, tesla: 0 },
    ),
    updatedAt: new Date().toISOString(),
  }
}
