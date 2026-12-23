export const TESLA_TARGET = 250

export const CRUISE_TARGET = 70
export const CRUISE_PERSONAL_TARGET = 50

// ── Meta del Crucero prorrateada para quien entró en 2026 ──────────────────────
// La meta de 70 (50 personales) es para los 12 meses. Quien entró durante 2026
// tiene una meta proporcional a los meses COMPLETOS que le quedaban del año: el
// mes de entrada no cuenta (entra en marzo → abr–dic = 9 meses → 70×9/12 = 52.5
// → 53, personales 53×50/70 = 37.9 → 38). Las personales mantienen la misma
// proporción 50/70 que la meta completa.
//
// "Entrada" = fecha de la PRIMERA VENTA que firmó (como trainee), sin importar si
// después se canceló: es cuando empezó a vender, no cuando graduó a consultor.
// Quien firmó su primera venta después de junio no participa del Crucero.
export const CRUISE_LAST_ENTRY_MONTH = 6

export interface CruiseGoal {
  eligible:       boolean
  target:         number
  personalTarget: number
  // Meses que cuenta la meta (12 = año completo). null si no participa.
  months:         number | null
  // Mes de entrada 'YYYY-MM' cuando la meta está prorrateada; null si es completa.
  entryMonth:     string | null
}

export function cruiseGoalFor(firstSaleDate: string | null | undefined): CruiseGoal {
  const full: CruiseGoal = {
    eligible: true, target: CRUISE_TARGET, personalTarget: CRUISE_PERSONAL_TARGET,
    months: 12, entryMonth: null,
  }
  const d = firstSaleDate?.slice(0, 10)
  // Sin venta registrada o entró antes del crucero → meta completa.
  if (!d || d < CRUISE_START) return full
  const month = Number(d.slice(5, 7))
  if (d > CRUISE_END || month > CRUISE_LAST_ENTRY_MONTH) {
    return { eligible: false, target: 0, personalTarget: 0, months: null, entryMonth: d.slice(0, 7) }
  }
  const months = 12 - month
  const target = Math.round(CRUISE_TARGET * months / 12)
  return {
    eligible:       true,
    target,
    personalTarget: Math.round(target * CRUISE_PERSONAL_TARGET / CRUISE_TARGET),
    months,
    entryMonth:     d.slice(0, 7),
  }
}

// Primera venta firmada por vendedor (cualquier estado, incluso cancelada), llave
// = dim_staff.sales_rep (= member_id). Insumo de cruiseGoalFor().
export const FIRST_SALE_SQL = `
  SELECT ds.sales_rep AS member_id, LEFT(MIN(fd.closing_date)::varchar, 10) AS first_sale
  FROM dwh.fact_deals fd
  JOIN dwh.dim_staff ds
    ON ds.id_staff = fd.id_staff AND ds.is_current = true
  WHERE fd.closing_date IS NOT NULL
    AND ds.sales_rep IS NOT NULL
  GROUP BY ds.sales_rep`

function currentTeslaPeriod() {
  const now   = new Date()
  const year  = now.getFullYear()
  const month = now.getMonth() + 1 // 1–12
  return month <= 6
    ? { start: `${year}-01-01`, end: `${year}-06-30` }
    : { start: `${year}-07-01`, end: `${year}-12-31` }
}

const _tesla = currentTeslaPeriod()
export const TESLA_START = process.env.TESLA_START_DATE ?? _tesla.start
export const TESLA_END   = process.env.TESLA_END_DATE   ?? _tesla.end
// Fechas fijas de la competencia del crucero (01 ene – 31 dic 2026).
// Hardcodeadas a propósito: un env var rezagado (CRUISE_START_DATE=2025-11-01)
// sobrescribía este valor y desincronizaba el dashboard (en vivo) de las
// tarjetas (KV del sync), inflando los puntos de crucero. No usar env override.
export const CRUISE_START = '2026-01-01'
export const CRUISE_END   = '2026-12-31'

// Cierre del crucero 2026. Hasta CRUISE_CUTOFF (inclusive, hora de PR) se siguen
// recalculando las ventas cerradas en 2026 mientras se completan documentos, y en
// cada corrida se guarda una copia "final" en KV. Desde el día siguiente la
// tarjeta, el top 50 y /leaderboard muestran esa copia congelada. Después de
// CRUISE_CARD_UNTIL la tarjeta desaparece del perfil (si para entonces no hay
// reglas del crucero 2027).
export const CRUISE_CUTOFF     = '2027-01-08'
export const CRUISE_CARD_UNTIL = '2027-01-31'

export function todayPR(now = new Date()): string {
  return now.toLocaleDateString('en-CA', { timeZone: 'America/Puerto_Rico' }) // YYYY-MM-DD
}
export function cruiseFrozen(now = new Date()): boolean {
  return todayPR(now) > CRUISE_CUTOFF
}
export function cruiseCardVisible(now = new Date()): boolean {
  return todayPR(now) <= CRUISE_CARD_UNTIL
}

// Cuántos puestos muestra el mini-leaderboard del crucero en la tarjeta de
// /p/[zohoId]. A diferencia de la Competencia Tesla (top 10 POR ROL) aquí es un
// solo ranking para todos los vendedores activos: la meta de 70 pts es la misma
// para todo el mundo, así que dividir por rol no aplica.
export const CRUISE_TOP_N = 50

// Deals de prueba que quedaron activos en Zoho a nombre de vendedores reales y
// les sumaban puntos. Redshift no se entera si los borran en Zoho, así que se
// excluyen a mano. Decidido por Angel el 2026-12-07 (solo estos dos; los demás
// "test" están a nombre de cuentas internas que no compiten).
// IDs numéricos fijos → interpolarlos en SQL es seguro.
export const EXCLUDED_DEAL_IDS = [
  '4258103003262401235', // 100571 PRUEB PRUEBA Cash → Jonathan Torres Fernandez
  '4258103002636126083', // 81573 Juan Salas Test Cash → Gustavo Jose Bernard Rivera
]

// Ventas que se suman A MANO al crucero (solo al crucero, ninguna otra métrica).
// Caso típico: cliente que había cancelado y volvió a firmar; Zoho no le cambia
// el closing date para que no cuente en dos meses seguidos, así que la venta no
// aparece en 2026. Cada entrada = 1 deal más en ese pipeline (puntos según
// CRUISE_POINTS: solar/roofing 1, agua/PPS ½). Pipeline en minúscula.
export const CRUISE_MANUAL_SALES: { memberId: string; pipeline: string; note: string }[] = [
  // Decidido por Angel el 2026-12-14: cliente viejo que había cancelado.
  { memberId: '4258103001348331150', pipeline: 'residential solar', note: 'Carlos Enrique Ortiz De Hostos — cliente re-firmado' },
]

// Suma CRUISE_MANUAL_SALES a un mapa member_id → pipeline → conteo (lo muta).
export function applyCruiseManualSales(map: Record<string, Record<string, number>>) {
  for (const s of CRUISE_MANUAL_SALES) {
    const m = (map[s.memberId] ??= {})
    m[s.pipeline] = (m[s.pipeline] ?? 0) + 1
  }
  return map
}

// Graduaciones que se suman A MANO al crucero del sponsor. El cálculo normal solo
// mira la primera línea ACTIVA (y con rol permitido); un graduado que después se
// inactivó no le suma al que lo graduó. Se agregan aquí caso a caso. Si el
// graduado vuelve a aparecer en el conteo normal, no se suma dos veces.
export const CRUISE_MANUAL_GRADUATIONS: {
  sponsorId: string; graduateId: string; level: 'consultor' | 'lider' | 'gerente'; note: string
}[] = [
  // Decidido por Angel el 2026-12-16: Raul graduó a Consultor el 2026-06-02 y hoy está inactivo.
  { sponsorId: '4258103000191414267', graduateId: '4258103003222060888', level: 'consultor', note: 'Valerie Fonseca Rios ← Raul Martinez Santos' },
]

// Puntos de graduación manuales de un sponsor; `countedIds` = primera línea que
// ya sumó por el cálculo normal (para no duplicar).
export function cruiseManualGradPts(sponsorId: string, countedIds: Set<string>) {
  const pts = { consultor: 0, lider: 0, gerente: 0 }
  for (const g of CRUISE_MANUAL_GRADUATIONS) {
    if (g.sponsorId === sponsorId && !countedIds.has(g.graduateId)) pts[g.level] += GRADUATION_POINTS[g.level]
  }
  return pts
}

// Deals excluidos de TODA métrica de competencia: cancelados + en hold +
// EXCLUDED_DEAL_IDS.
// on_hold_status vive en dwh.dim_status_reason (alias `dsr` en todas las queries);
// es NULL para deals activos y cualquier valor no-nulo es un estado "On Hold - ...".
// Constante estática (no input de usuario) → interpolarla en SQL es seguro.
// Parametrizada por alias para poder reusarla dentro de subqueries que ya tienen
// un `dsr` en el scope exterior (ver TRAINEE_ORDINAL_JOIN).
export const activeDealSql = (dsr = 'dsr') =>
  `${dsr}.stage <> 'Cancelled' ` +
  `AND (${dsr}.on_hold_status IS NULL OR TRIM(${dsr}.on_hold_status) = '') ` +
  `AND ${dsr}.zoho_deal_id NOT IN (${EXCLUDED_DEAL_IDS.map(id => `'${id}'`).join(', ')})`

export const ACTIVE_DEAL_SQL = activeDealSql()

// ── Career Installs Bonus (comunicado 21 jul 2025) ─────────────────────────────
// Instalaciones de VENTAS PERSONALES de toda la carrera (decisión de Angel,
// 2026-12-22: ventana = carrera completa; recontar por deals, no el campo Zoho
// windmar_pro_instalaciones). Cuentan: batería Tesla sola, solar de 8+ placas
// (con o sin batería) y roofing. NO cuentan Water ni Anker (pps).
//
// No hay columna de cantidad de placas: fd.system_size_kw1 viene en VATIOS y las
// placas son de ~410 W (8 placas = 3,280 W; 8 × 415 = 3,320 W). Umbral 3,200 W
// para aceptar placas de 400–415 W y dejar fuera los sistemas de 4–7 placas
// (1,640 / 2,050 / 2,460 / 2,870 W).
export const CAREER_INSTALL_SOLAR_MIN_W = 3200

// Clasifica el deal (alias fd/dp). '' = no cuenta. Constantes estáticas → seguro.
export const CAREER_INSTALL_CATEGORY_SQL = `
  CASE
    WHEN LOWER(dp.pipeline) = 'roofing' THEN 'roofing'
    WHEN LOWER(dp.pipeline) LIKE '%solar%'
         AND COALESCE(fd.system_size_kw1, 0) >= ${CAREER_INSTALL_SOLAR_MIN_W} THEN 'solar'
    WHEN LOWER(dp.pipeline) LIKE '%solar%'
         AND COALESCE(fd.system_size_kw1, 0) = 0
         AND COALESCE(fd.battery_qty, 0) > 0
         AND LOWER(fd.battery_type) LIKE '%tesla%' THEN 'tesla'
    ELSE ''
  END`

export interface CareerInstallLevel {
  n:           number
  name:        string
  prize:       string
  gerenteOnly: boolean
}

export const CAREER_INSTALL_LEVELS: CareerInstallLevel[] = [
  { n: 25,  name: 'Vendedor Bronce',         prize: 'Viaje → $5,000',          gerenteOnly: false },
  { n: 50,  name: 'Vendedor Plata',          prize: 'Viaje → $10,000',         gerenteOnly: false },
  { n: 75,  name: 'Vendedor Oro',            prize: 'Viaje → $15,000',         gerenteOnly: false },
  { n: 100, name: 'Vendedor Diamante',       prize: '$250 semanales',          gerenteOnly: false },
  { n: 200, name: 'Líder/Gerente Platino',   prize: '$500 semanales',          gerenteOnly: false },
  { n: 300, name: 'Gerente Diamante Elite',  prize: 'Tesla Model Y',           gerenteOnly: true  },
  { n: 400, name: 'Gerente Platino Elite',   prize: '$1,000 semanales',        gerenteOnly: true  },
  { n: 500, name: 'Gerente Titanium',        prize: 'Cybertruck o Tesla Model X', gerenteOnly: true },
]

// Diamante Elite / Platino Elite / Titanium son únicamente para gerentes.
export function careerInstallLevelsFor(role: string | null | undefined): CareerInstallLevel[] {
  const isGerente = normalizeRole(role) === 'gerente'
  return CAREER_INSTALL_LEVELS.filter(l => isGerente || !l.gerenteOnly)
}

// ── Venta asistida: qué cuenta como "1ª–4ª venta de un trainee" ────────────────
// El criterio original era solo `dim_staff.trainee_sales IN ('1st Sale'…'4th Sale')`,
// un campo que se llena A MANO en Zoho. Muchas veces queda vacío aunque la venta sí
// sea la 1ª–4ª del trainee (p. ej. 105534, 1ª venta de Samuel Muniz → Merari
// Velazquez), y otras está puesto en Zoho pero el ETL no lo baja a `dim_staff`.
//
// Solución: seguir aceptando el campo cuando está puesto, y CAER a un ordinal
// calculado cuando está vacío. Es una unión, no un reemplazo — nadie pierde puntos
// que ya tenía visibles en su tarjeta, que en medio de una competencia viva importa
// más que la pureza del criterio.
//
// El ordinal se calcula sobre el historial COMPLETO de ventas activas del vendedor
// (no solo las del período de la competencia): si su 1ª venta fue en 2024, la de
// 2026 es la 2ª, no la 1ª.
//
// La guardia `consultor_start_date` es la que evita contarle a un veterano sus
// primeras 4 ventas: solo cuenta si la venta cerró ANTES o EL MISMO DÍA en que
// graduó a Consultor (la venta que lo gradúa suele cerrar ese día — p. ej. Raul
// Martinez Santos, 3ª y 4ª el 2026-06-02 = su consultor_start_date). No se filtra por `sales_role = 'Trainee'` actual porque el rol es
// estado presente — quien ya graduó perdería asistidas que hizo siendo trainee.
//
// La Competencia Tesla NO lo usa: ya cerró con corte congelado (comptesla-corte).
export const TRAINEE_ORDINAL_JOIN = `
  JOIN (
    SELECT fd_ord.id_staff,
           ROW_NUMBER() OVER (
             PARTITION BY ds_ord.sales_rep
             ORDER BY fd_ord.closing_date, fd_ord.zoho_deal_id
           ) AS n
    FROM dwh.fact_deals fd_ord
    JOIN dwh.dim_status_reason dsr_ord
      ON dsr_ord.id_status_reason = fd_ord.id_status_reason AND dsr_ord.is_current = true
    JOIN dwh.dim_staff ds_ord
      ON ds_ord.id_staff = fd_ord.id_staff AND ds_ord.is_current = true
    WHERE fd_ord.closing_date IS NOT NULL
      AND ${activeDealSql('dsr_ord')}
  ) trainee_ord ON trainee_ord.id_staff = fd.id_staff`

// Requiere TRAINEE_ORDINAL_JOIN en el FROM y los alias `ds` (dim_staff),
// `fd` (fact_deals) y `stm_trainee` (dim_sales_team_member del vendedor).
export const TRAINEE_SALE_SQL = `(
    ds.trainee_sales IN ('1st Sale', '2nd Sale', '3rd Sale', '4th Sale')
    OR (
      trainee_ord.n <= 4
      AND (
        stm_trainee.consultor_start_date IS NULL
        OR stm_trainee.consultor_start_date = ''
        OR fd.closing_date <= LEFT(stm_trainee.consultor_start_date, 10)::date
      )
    )
  )`

// Únicos sales_role que se muestran en el dashboard (los 7 roles de venta válidos).
// Excluye Trainee, Otro/Empleado, Canvassing Coordinator, Supervisor Regional,
// Promotor y null. Aplica a las 3 queries de selección de miembros de
// dw_zoho.dim_sales_team_member (leaderboard, leaderboard-tesla, sync).
export const ALLOWED_SALES_ROLES = [
  'Consultor',
  'Empleado - Consultor',
  'Empleado - Gerente',
  'Empleado - Lider',
  'Gerente',
  'Gerente Accionista',
  'Lider',
]

// Fragmento SQL para filtrar por rol permitido. La columna sales_role va sin alias
// (las queries de miembros seleccionan de dim_sales_team_member sin alias).
// Valores estáticos → interpolación segura.
// Los rangos Elite (desde ene 2027) todavía no existen en Zoho y no sabemos el
// nombre exacto que les van a dar ("Consultor Elite", "Empleado - Lider Elite"…),
// así que cualquier sales_role que contenga "elite" también entra.
export const ALLOWED_ROLES_SQL =
  `(sales_role IN (${ALLOWED_SALES_ROLES.map(r => `'${r}'`).join(', ')}) OR LOWER(sales_role) LIKE '%elite%')`

// ── Promotores ─────────────────────────────────────────────────────────────────
// Los promotores NO venden: generan leads para que un vendedor cierre. Están
// EXCLUIDOS de ALLOWED_SALES_ROLES (leaderboards/premios) y tienen su propia vista.
// En el warehouse, el promotor se conserva en dwh.dim_employee.sales_rep_email
// durante todo el ciclo del lead (incluso citas y casos vendidos), así que sus
// leads/citas se rastrean por ese campo. Valores estáticos → interpolación segura.
export const PROMOTOR_ROLES = ['Promotor']
export const PROMOTOR_ROLES_SQL =
  `sales_role IN (${PROMOTOR_ROLES.map(r => `'${r}'`).join(', ')})`

export function isPromotor(role: string | null | undefined): boolean {
  return PROMOTOR_ROLES.some(r => r.toLowerCase() === (role ?? '').toLowerCase())
}

// Un promotor "activo" = Status 'Activo' Y el check "Inactive" sin marcar
// (inactive = 'False'/vacío/null). Pásale el alias de dim_sales_team_member
// usado en la query (p. ej. 'stm'); sin alias para queries sin alias.
export function promotorActiveSql(alias = ''): string {
  const p = alias ? `${alias}.` : ''
  return `LOWER(${p}status) = 'activo' ` +
    `AND (${p}inactive IS NULL OR ${p}inactive = '' OR LOWER(${p}inactive) = 'false')`
}

// lead_status (dwh.dim_lead_status_extended) que representan una cita generada.
export const CITA_LEAD_STATUSES = [
  'Cita Coordinada', 'Cita Confirmada', 'Cita Realizada', 'Cita en Espera', 'Caso Vendido',
]
export const SOLD_LEAD_STATUS = 'Caso Vendido'

// Pipeline field values from dwh.dim_profiles (lowercase)
// Tesla: only solar + roofing count
export const TESLA_PIPELINES = ['residential solar', 'commercial solar', 'roofing']

// Cruise points by pipeline value
export const CRUISE_POINTS: Record<string, number> = {
  'residential solar': 1,
  'commercial solar':  1,
  'roofing':           1,
  'water products':    0.5,
  'pps':               0.5,
}

export const ASISTIDA_POINTS = 0.5

export const GRADUATION_POINTS: Record<'consultor' | 'lider' | 'gerente', number> = {
  consultor: 1,
  lider:     5,
  gerente:   10,
}

// Monthly sales targets: April(4)–September(9) = 5; October(10)–March(3) = 3
export function monthlyTarget(yyyymm: string): number {
  const mm = Number(yyyymm.slice(5, 7))
  return mm >= 4 && mm <= 9 ? 5 : 3
}

// ── Premios: Plinko, Ruleta, Graduación ───────────────────────────────────────

export function normalizeRole(role: string | null | undefined): 'trainee' | 'consultor' | 'lider' | 'gerente' {
  const r = (role ?? '').toLowerCase().replace('empleado-', '').replace('empleado - ', '').trim()
  if (r.includes('gerente'))               return 'gerente'
  if (r.includes('líder') || r.includes('lider')) return 'lider'
  if (r.includes('consultor'))             return 'consultor'
  return 'trainee'
}

// Next level in the career path (used for graduation goal targeting)
export function nextGradRole(role: 'trainee' | 'consultor' | 'lider' | 'gerente'): 'consultor' | 'lider' | 'gerente' {
  if (role === 'trainee')   return 'consultor'
  if (role === 'consultor') return 'lider'
  return 'gerente' // lider → gerente; gerente stays at gerente (won't show graduation card)
}

// Pipelines that qualify for Ruleta prizes (Solar + Roofing, 1 venta c/u)
export const PREMIO_PIPELINES = ['residential solar', 'commercial solar', 'roofing']

// Plinko: puntos de venta por pipeline. Solar + Roofing = 1 pto;
// Anker (pps) + Water = ½ pto. (Ruleta sigue contando solo Solar + Roofing.)
export const PLINKO_POINTS: Record<string, number> = {
  'residential solar': 1,
  'commercial solar':  1,
  'roofing':           1,
  'water products':    0.5,
  'pps':               0.5,
}

// Pipelines elegibles para Plinko (incluye Anker + Water a ½ pto)
export const PLINKO_PIPELINES = Object.keys(PLINKO_POINTS)

// Plinko: weekly qualifying sales target by role (year-round)
export function plinkoTarget(role: string | null | undefined): number {
  const r = normalizeRole(role)
  if (r === 'lider' || r === 'gerente') return 3
  return 2  // trainee / consultor
}

// Ruleta: monthly qualifying sales target (null = trainee, not eligible)
export function ruletaTarget(role: string | null | undefined, month: number): number | null {
  const r  = normalizeRole(role)
  if (r === 'trainee') return null
  const hi = month >= 4 && month <= 9
  if (r === 'consultor') return hi ? 6 : 4
  if (r === 'lider')     return hi ? 8 : 6
  return hi ? 10 : 8  // gerente
}

// Graduation points per pipeline per normalized role
export const GRAD_POINTS: Record<string, Record<string, number>> = {
  trainee:   { 'residential solar': 1, 'commercial solar': 1, 'roofing': 1, 'pps': 0.5, 'water products': 0.5 },
  consultor: { 'residential solar': 1, 'commercial solar': 1, 'roofing': 1, 'pps': 0.5, 'water products': 0.5 },
  lider:     { 'residential solar': 1, 'commercial solar': 1, 'roofing': 0.5, 'pps': 0.5, 'water products': 0.5 },
  gerente:   { 'residential solar': 1, 'commercial solar': 1, 'roofing': 0.5, 'pps': 0.5, 'water products': 0.5 },
}

export const GRAD_TARGET: Record<string, number> = {
  trainee: 20, consultor: 20, lider: 20, gerente: 40,
}

// ── Plan de carrera 2027 (rangos Elite + Graduación nueva) ─────────────────────
// Desde ELITE_START la tarjeta GRADUACIÓN usa las reglas nuevas y aparecen las
// tarjetas CONSULTOR / LÍDER / GERENTE ELITE. Antes de esa fecha todo sigue igual.
// Para probarlo antes de enero: ELITE_START_DATE=2026-09-01 en el entorno.
export const ELITE_START = process.env.ELITE_START_DATE ?? '2027-01-01'

// `month` = YYYY-MM del sync. El periodo arranca el mes que contiene ELITE_START.
export function isElitePeriod(month: string): boolean {
  return month >= ELITE_START.slice(0, 7)
}

// Puntos 2027: toda venta activa vale 1 pt si es ≥ $10k y ½ pt si es menor, sin
// importar el producto. Solo los pipelines de VENTA: 'service' y los de O&M no
// tienen monto (y no son ventas), así que se excluyen. Un deal sin monto (null/0)
// cae a ½ pt.
// Excepción: ROOFING siempre vale 1 pt. Cuando el roofing va con solar, Zoho le
// pasa el monto completo al caso solar y el deal de roofing queda con monto bajo
// o vacío (~20% sin monto en nov 2026), así que el monto no sirve para roofing.
export const POINTS_2027_THRESHOLD = 10000
export const POINTS_2027_PIPELINES = ['residential solar', 'commercial solar', 'roofing', 'pps', 'water products']
export const POINTS_2027_FULL_PIPELINES = ['roofing']
export const POINTS_2027_PIPELINES_SQL =
  `LOWER(dp.pipeline) IN (${POINTS_2027_PIPELINES.map(p => `'${p}'`).join(', ')})`
// Condición SQL de "vale 1 pt completo" (requiere alias fd y dp).
export const POINTS_2027_FULL_SQL =
  `(COALESCE(fd.amount, 0) >= ${POINTS_2027_THRESHOLD} OR LOWER(dp.pipeline) IN (${POINTS_2027_FULL_PIPELINES.map(p => `'${p}'`).join(', ')}))`
export const points2027 = (ge10k: number, lt10k: number) => ge10k + lt10k * 0.5

// Graduación 2027 (mes calendario). `lines` = cuántas líneas de equipo suman:
// Líder = propios + 1ª línea · Gerente = propios + 1ª + 2ª línea. En ambos casos
// el total tiene que incluir `personal` puntos propios.
export const GRAD_2027: Record<'lider' | 'gerente', { total: number; personal: number; lines: 1 | 2 }> = {
  lider:   { total: 15, personal: 5, lines: 1 },
  gerente: { total: 30, personal: 5, lines: 2 },
}

// Rangos Elite. Consultor Elite se califica en un mes calendario; Líder y Gerente
// Elite en una ventana de los últimos ELITE_WINDOW_MONTHS meses (mes en curso + 2
// anteriores, en vivo). "Desarrollar un trainee" = alguien de tu 1ª línea
// (sponsor_id) que hizo su 1ª venta dentro de la ventana; "desarrollar un
// consultor" = alguien de tu 1ª línea con consultor_start_date dentro de la ventana.
export const ELITE_WINDOW_MONTHS = 3
export const ELITE_RULES = {
  consultor: { personalMonth: 8 },
  lider:     { personal3m: 5, trainees: 1, consultores: 1 },
  gerente:   { personal3m: 5, trainees: 2, consultores: 1 },
} as const

// Lo que gana cada rango Elite (tabla del plan de carrera 2027). Solo texto para
// las reglas de la tarjeta.
export const ELITE_PERKS: Record<'consultor' | 'lider' | 'gerente', string[]> = {
  consultor: [
    'Comisión personal 5.5% (vs 5%)',
    'Primera línea 0.5%',
    'Marketing Match leads: $250/mes',
    'Mantenimiento: recalificar en los últimos 3 meses calendario completos · sin gracia',
  ],
  lider: [
    'Comisión personal 6.5% · 1ª línea 1% · 2ª línea 0.5%',
    'Company Leads + Company Recruits',
    'Bono de Ruleta por Graduación',
    'Marketing Match: leads $500/mes · reclutamiento $250/mes',
    'SPIFF Budget $500/mes',
    'Mantenimiento: últimos 3 meses calendario completos · gracia 1 mes',
  ],
  gerente: [
    'Comisión personal 7.5% · 1ª línea 2% · 2ª línea 0.5%',
    'Company Leads + Company Recruits + Promotores',
    'Career Installs: ventas de trainees cuentan ½ punto',
    'Bono de Ruleta por Graduación',
    'Marketing Match: leads $1,000/mes · reclutamiento $1,000/mes',
    'SPIFF Budget $2,000/mes',
    'Mantenimiento: últimos 3 meses calendario completos · gracia 1 mes',
  ],
}

// ¿Ya tiene el rango Elite en Zoho? (sales_role contiene "elite")
export function isEliteRole(role: string | null | undefined): boolean {
  return (role ?? '').toLowerCase().includes('elite')
}

// ── Competencia Tesla (01 jul – 15 oct 2026; corte final +6 días) ──────────────
export const COMPTESLA_START = process.env.COMPTESLA_START_DATE ?? '2026-07-01'
export const COMPTESLA_END   = process.env.COMPTESLA_END_DATE   ?? '2026-10-15'

export const COMPTESLA_POINTS = {
  bateriaConSolar: 1,
  bateriaSola:     0.5,
  asistida:        0.5,   // primeras 4 ventas de un trainee, solo productos con Tesla
}
export const COMPTESLA_MIN_VENTAS = 10  // requisito mínimo para clasificar

// Desempate (oct 2026, regla del negocio): a igualdad de puntos gana quien tenga
// mayor EPC sumado en sus ventas Tesla válidas. El EPC de Zoho NO baja a Redshift,
// así que se usa `fact_deals.amount` como EPC. Último recurso: nombre, para que el
// orden sea estable entre syncs (antes un empate en el corte salía al azar).
export function compareComptesla(
  a: { points: number; epc?: number; name: string },
  b: { points: number; epc?: number; name: string },
): number {
  return b.points - a.points || (b.epc ?? 0) - (a.epc ?? 0) || a.name.localeCompare(b.name)
}

// ── Participantes de la Competencia Tesla (líderes y gerentes) ─────────────────
// Solo un subconjunto específico de líderes/gerentes participa en el viaje de
// Tesla. Los consultores NO se filtran (todos compiten); los trainees nunca
// participan. Un líder/gerente que NO esté en este set queda fuera del leaderboard
// (dashboard general + mini top-10 de tarjetas) y NO ve la tarjeta "Competencia
// Tesla" en su página (`competenciaTesla` = null en buildMetrics).
//
// El set contiene `member_id` (dw_zoho.dim_sales_team_member.member_id), resueltos
// una sola vez desde la hoja de asistencia — más robusto que match por nombre
// (evita acentos y segundos apellidos). Comentario = nombre de la hoja → nombre en BD.
// Para actualizar la lista, reconciliar los nombres nuevos contra Redshift y añadir
// su member_id aquí. Ver [[competencia-tesla]].
//
// Revisión ago 2026 (el rol/status en el warehouse cambia después de reconciliar,
// así que el set se desfasa de la hoja): Johnnathan Perez Ruiz pasó de Consultor a
// Empleado - Lider → añadido (como consultor competía sin estar en el set, como
// líder habría perdido la tarjeta). Rosalisse Torres volvió a Activo → añadida.
// Brian Mangual Sanchez renunció → quitado.
export const COMPTESLA_PARTICIPANT_IDS = new Set<string>([
  '4258103000030093001', // Merari Velazquez → Merari Velazquez Aldarondo
  '4258103000319926145', // Wilson Morales → Wilson Morales Ruiz
  '4258103000297004045', // Anibal Colon → Anibal Jose Colon Colon
  '4258103000003350229', // Hector Villanueva → Hector Daniel Villanueva Marrero
  '4258103000000711093', // Isabel Echevarria → Isabel Echevarria Garcia
  '4258103000029953767', // Francisco Armando Sanchez → Francisco Armando Sanchez Zayas
  '4258103000698213054', // Nathalia Cordova → Nathalia Cristina Cordova Moran
  '4258103000552938725', // Edwin Ruiz → Edwin Ruiz Vazquez
  '4258103001936980056', // Jonathan Torres → Jonathan Torres Fernandez
  '4258103000798572632', // Jose Bethancourt → Jose Luis Betancourt Torres
  '4258103000606852282', // Reynaldo Rodriguez → Reynaldo Hommy Rodriguez Sanchez
  '4258103000000711063', // Ramonita Echevarria → Ramonita Echevarria Roman
  '4258103001246393100', // Jose David Berrios → Jose David Berrios Borges
  '4258103000372901245', // Yiviana Cruz → Yiviana Cruz Marrero
  '4258103001114234830', // Axel Gomez → Axel Fabian Gomez Rivera
  '4258103000487530798', // Ricardo Gomez → Ricardo Gomez Martinez
  '4258103000542544907', // Franchesca Carradero → Fransheska Carradero Roldan
  '4258103000777019267', // Aneudy Bonilla → Aneudy Luis Bonilla Gonzalez
  '4258103000000711132', // Brayan Sanchez → Brayan Sanchez Ortiz
  '4258103000079696794', // Miguel Soto → Miguel A Soto Nunez
  '4258103000058172003', // Victor Sarriera → Victor Daniel Sarriera Morales
  '4258103000424185134', // Yaritza Villoch → Yaritza Villoch Tirado
  '4258103000000711050', // Kenneth La Quay → Kenneth La Quay
  '4258103000000711078', // Emmanuel Ortiz → Emmanuel Ortiz De Jesus
  '4258103000046246223', // Joel Muniz → Joel Enrique Muniz Aybar
  '4258103000591573726', // Michelle Saez → Michelle Marie Saez Pabon
  '4258103001135562364', // Rosiris Cruz → Rosiris Cruz Ortiz
  '4258103000065985237', // Edward Ruiz → Edward Ruiz Medina
  '4258103000381339494', // Hector Cruz → Hector Manuel Cruz Rodriguez
  '4258103000000711103', // Zoribeth Burgos → Zoribeth Burgos
  '4258103000381109258', // Marie Lee Jaime → Marie Lee Jaime Fernandez
  '4258103000490205959', // Jorge Serrano → Jorge Enrique Serrano Gonzalez
  '4258103002494500689', // Derek Martinez → Derek Martinez Alejandrino
  '4258103000487219001', // Giovanni Rivera → Giovanni Roberto Rivera Orengo
  '4258103000009138346', // Elliot Rodriguez → Elliot Gabriel Rodriguez Gonzalez
  '4258103000090738287', // Alfredo Delgado → Alfredo Delgado Alvarado
  '4258103000142039373', // Gustavo Bernard → Gustavo Jose Bernard Rivera
  '4258103000438489001', // Edward Cintron → Edward Cintron Martinez
  '4258103000873701964', // Abimelec Martinez → Abimelec Martinez Munoz
  '4258103000083843121', // David Fonseca → David E Fonseca Rios
  '4258103000119369585', // Yesenia Rodriguez → Yesenia Rodriguez Berrios
  '4258103000049421231', // Feranza Colon → Feranza Colon Bonilla
  '4258103000168427704', // Brian Sanchez → Brian E Sanchez Rivera
  '4258103000271491139', // Carlos Alejandro → Carlos Emmanuel Alejandro Mercado
  '4258103000103726294', // Odette Perez → Odette Perez Morales
  '4258103000003350226', // Rafael Garces → Rafael Garces Morales
  '4258103000119369678', // Angel Marrero → Angel Marrero Luciano
  '4258103000003350209', // Raul Deya → Raul Deya
  '4258103000000711054', // Norbert Cruz → Norbert Cruz Cabrera
  '4258103000131582166', // Briand Ramos → Briand Steven Ramos Diaz
  '4258103000000711056', // Roberto Pacheco → Roberto Pacheco
  '4258103000010650145', // Ernesto Aguayo → Ernesto Aguayo Mendoza
  '4258103000585111028', // Carlos Velez → Carlos Alberto Velez Rivera
  '4258103000000711085', // Edwin Colon → Edwin Colon
  '4258103000003350206', // Jose Luis Nogueras → Jose Luis Nogueras
  '4258103000076368798', // Adriana Rodriguez → Adriana Paola Rodriguez Lopez
  '4258103000000711117', // Karina Bobe → Karina N Bobe
  '4258103000162151017', // Luis Fortuno → Luis Manuel Fortuno Ortiz
  '4258103000300554469', // Miguel Mercado → Miguel Antonio Mercado Bruno
  '4258103000173090001', // Xavier Musa → Xavier Omar Musa Matos
  '4258103000000711059', // Joselyne Soto → Joselyne Soto Gonzalez
  '4258103000744329794', // Alex S. Rios → Alex Samuel Rios Ethna
  '4258103000096372924', // Angel Gonzalez → Angel Francisco Gonzalez Ramos
  '4258103000468695900', // Jonathan Perez → Johnnathan Perez Ruiz (ahora Empleado - Lider)
  '4258103000003350227', // Rosalisse Torres → Rosalisse Torres (reactivada)
  '4258103000434527526', // Raiza Albino → Raiza Albino Mattei (Lider)
  '4258103000420825369', // Cynthia Rivera → Cinthia Rivera Pagan (Empleado - Lider; se llama 'Cinthia' con i en la BD)

  // Añadida oct 2026 a petición (angel.alverio@windmarhome.com): calificaba por puntos
  // (23 pts, #6 de Líderes al 2026-10-13) pero no estaba en la lista original.
  '4258103000564586177', // Natalia Mercado Vega (Lider)
])

// Gate de participación en la Competencia Tesla. Consultores: todos compiten.
// Líderes/gerentes: solo los del allow-list. Trainees: nunca.
export function isComptesaParticipant(
  memberId: string,
  role: 'trainee' | 'consultor' | 'lider' | 'gerente',
): boolean {
  if (role === 'consultor') return true
  if (role === 'lider' || role === 'gerente') return COMPTESLA_PARTICIPANT_IDS.has(memberId)
  return false // trainee
}

// ── Gerente Accionista (año 2026; promociones ≤ 31 dic 2026) ───────────────────
// Tarjeta solo para gerentes (Gerente, Empleado - Gerente, Gerente Accionista).
export const GERENTEA_START = process.env.GERENTEA_START_DATE ?? '2026-01-01'
export const GERENTEA_END   = process.env.GERENTEA_END_DATE   ?? '2026-12-31'

// Formato Primario 2·4·6 (graduaciones de primera línea durante el periodo)
export const GERENTEA_PRIMARY = { gerentes: 2, lideres: 4, consultores: 6 }

// Formato Secundario: puntos de desarrollo ≥ 11 Y ventas personales ponderadas ≥ 40
export const GERENTEA_DEV_POINTS = { gerente: 5, lider: 2, consultor: 0.5 } // por promoción de 1ª línea
export const GERENTEA_DEV_TARGET = 11
export const GERENTEA_SALES_POINTS: Record<string, number> = {
  'residential solar': 1, 'commercial solar': 1, 'roofing': 1,
  'water products': 0.5, 'pps': 0.5,
}
export const GERENTEA_ASISTIDA_POINTS = 1  // venta asistida (1ª–4ª venta del trainee → mentor)
export const GERENTEA_SALES_TARGET    = 40

// ── Competencia Líderes 2026 (01 ago – 31 dic 2026; corte 06 ene 2027) ─────────
// Comunicado "Competencia Lideres 2026" (José Alicea, VP de Ventas, 08/01/2026):
// $50,000 repartidos entre los 15 líderes con más puntos al cierre.
export const CLIDERES_START  = process.env.CLIDERES_START_DATE ?? '2026-08-01'
export const CLIDERES_END    = process.env.CLIDERES_END_DATE   ?? '2026-12-31'
// Fecha de corte: los deals cerrados dentro de la ventana siguen entrando al conteo
// hasta esta fecha mientras se completan documentos. No amplía la ventana de cierre.
export const CLIDERES_CUTOFF = '2027-01-06'

// La venta del trainee vale EXACTAMENTE lo mismo que la personal (así lo dice el
// comunicado), por eso una sola tabla de puntos sirve para las dos mitades.
export const CLIDERES_POINTS: Record<string, number> = {
  'residential solar': 1,
  'commercial solar':  1,
  'roofing':           1,
  'water products':    0.5,
  'pps':               0.5,
}

export const CLIDERES_MIN_POINTS = 9   // mínimo para poder calificar como ganador

// Premios por posición (índice 0 = 1er lugar). Total: $50,000.
export const CLIDERES_PRIZES = [
  10000, 8000, 6500, 5250, 4250, 3500, 2750, 2250,
  1750, 1500, 1250, 1000, 800, 700, 500,
]

// Ganan los 15 primeros. Se deriva de la tabla de premios para que no se
// desincronicen si el año que viene cambia la cantidad de posiciones premiadas.
export const CLIDERES_TOP_N = CLIDERES_PRIZES.length

// Participan TODOS los líderes activos (Lider y Empleado - Lider). A diferencia de
// la Competencia Tesla no hay allow-list: el comunicado dice "todo líder activo".
// El filtro de activo (check `Inactive` sin marcar) ya lo aplican el sync y el
// leaderboard al seleccionar miembros.
export function isCLideresParticipant(
  role: 'trainee' | 'consultor' | 'lider' | 'gerente',
): boolean {
  return role === 'lider'
}

// ── Top Vendedores / Product Champions (rankings mensuales, sin meta) ──────────
// Dos vistas de la página de premiaciones que NO reparten premio: solo rankean.
// Agrupan los pipelines del warehouse en los 4 productos que se venden.
//
// Solar aquí es SOLO residencial: las ventas comerciales no cuentan en estos
// rankings (sí siguen contando en Ruleta y Plinko, que son premios con sus
// propias reglas — ver PREMIO_PIPELINES / PLINKO_PIPELINES). Al quedar fuera de
// PRODUCT_PIPELINES, 'commercial solar' queda excluido también del total de Top
// Vendedores y del desglose de los dos modos.
// Valores estáticos → interpolación segura en SQL.
export type ProductKey = 'solar' | 'roofing' | 'pps' | 'water'

export const PRODUCT_PIPELINES: Record<ProductKey, string[]> = {
  solar:   ['residential solar'],
  roofing: ['roofing'],
  pps:     ['pps'],
  water:   ['water products'],
}

export const PRODUCT_LABELS: Record<ProductKey, string> = {
  solar:   'Solar residencial',
  roofing: 'Roofing',
  pps:     'Baterías Anker (PPS)',
  water:   'Water',
}

// Peso de cada producto en el total de Top Vendedores: igual que Plinko —
// Solar y Roofing 1 pto, Anker (PPS) y Water ½ pto. Product Champions NO usa
// esta tabla: ahí se rankea por unidades vendidas de cada producto.
export const PRODUCT_POINTS: Record<ProductKey, number> = {
  solar:   1,
  roofing: 1,
  pps:     0.5,
  water:   0.5,
}

export const PRODUCT_KEYS = Object.keys(PRODUCT_PIPELINES) as ProductKey[]

// La unión de los 4 productos = universo del ranking de Top Vendedores.
export const ALL_PRODUCT_PIPELINES = PRODUCT_KEYS.flatMap(k => PRODUCT_PIPELINES[k])

export function isProductKey(k: string): k is ProductKey {
  return (PRODUCT_KEYS as string[]).includes(k)
}

// Pipeline de dwh.dim_profiles → producto premiado (null si no es ninguno).
export function productOf(pipeline: string | null | undefined): ProductKey | null {
  const p = (pipeline ?? '').toLowerCase().trim()
  return PRODUCT_KEYS.find(k => PRODUCT_PIPELINES[k].includes(p)) ?? null
}

// Cuántos puestos muestran los rankings de Top Vendedores y Product Champions.
export const PREMIOS_TOP_N = 10

// ── Región Mayagüez 2027 (dashboard de TV en /region-mayaguez) ─────────────────
// En Zoho no hay campo de región para vendedores: la región = estos gerentes y
// sus equipos (bajando por sponsor_id). Si al bajar el árbol se llega a otro
// gerente de la lista, ahí empieza SU grupo (Joel cuelga de Nogueras pero tiene
// grupo propio). Decidido por Angel el 2026-12-14. Para cambiar la región, editar
// esta lista.
export const REGION_MAYAGUEZ_GERENTES: string[] = [
  '4258103000000711110', // Joshua Miguel Lopez Morales
  '4258103000000711119', // Luis Angel Torres Velazquez
  '4258103000003350209', // Raul Deya
  '4258103000046246223', // Joel Enrique Muniz Aybar
  '4258103000003350206', // Jose Luis Nogueras
]
// Meta de la región en puntos (regla 2027: 1 pt ≥ $10k o roofing, ½ pt < $10k).
// Se reparte por equipo según sus vendedores activos (Consultor en adelante),
// recalculado en cada actualización.
export const REGION_MAYAGUEZ_META  = 1700
// Para probar con otra ventana (p. ej. 2026): REGION_MAYAGUEZ_START_DATE=2026-01-01
export const REGION_MAYAGUEZ_START = process.env.REGION_MAYAGUEZ_START_DATE ?? '2027-01-01'
export const REGION_MAYAGUEZ_END   = process.env.REGION_MAYAGUEZ_END_DATE   ?? '2027-12-31'
