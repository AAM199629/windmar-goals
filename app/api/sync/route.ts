import { NextResponse } from 'next/server'
import { query } from '@/lib/redshift'
import { setMetrics, setMembersList, setCruiseRankings, setCruiseRanks, setCruiseFinal, getCruiseFinal, setComptesaRankings, setGerenteAccionistaRankings, setCLideresRankings, type CruiseRankEntry, type ComptesaRankings, type GerenteAccionistaRankEntry, type CLideresRankEntry } from '@/lib/kv'
import { buildMetrics, type GoalsMetrics, type RepMember, type PipelineCounts, type Career2027Input, type CareerInstallCounts } from '@/lib/metrics'
import { TESLA_START, TESLA_END, CRUISE_START, CRUISE_END, CRUISE_TOP_N, COMPTESLA_START, COMPTESLA_END, compareComptesla, CLIDERES_START, CLIDERES_END, CLIDERES_TOP_N, ACTIVE_DEAL_SQL, TRAINEE_ORDINAL_JOIN, TRAINEE_SALE_SQL, ALLOWED_ROLES_SQL, FIRST_SALE_SQL, cruiseFrozen, PROMOTOR_ROLES_SQL, promotorActiveSql, isElitePeriod, ELITE_WINDOW_MONTHS, POINTS_2027_FULL_SQL, POINTS_2027_PIPELINES_SQL, points2027, applyCruiseManualSales, CAREER_INSTALL_CATEGORY_SQL } from '@/lib/config'
import type { MemberEntry } from '@/lib/kv'
import { checkEtlHealth } from '@/lib/etl-health'

function currentYYYYMM() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function monthRange(yyyymm: string): { first: string; last: string } {
  const [year, mm] = yyyymm.split('-')
  const lastDay = new Date(Number(year), Number(mm), 0).getDate()
  return { first: `${year}-${mm}-01`, last: `${year}-${mm}-${lastDay}` }
}

// Los últimos `n` meses terminando en `yyyymm` (incluido), del más viejo al más nuevo.
function lastMonths(yyyymm: string, n: number): string[] {
  const [y, m] = yyyymm.split('-').map(Number)
  const out: string[] = []
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1)
    out.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  return out
}

function currentWeekRange(): { monday: string; sunday: string } {
  const now  = new Date()
  const day  = now.getDay() // 0=Sun … 6=Sat
  const diff = day === 0 ? -6 : 1 - day
  const mon  = new Date(now)
  mon.setDate(now.getDate() + diff)
  const sun = new Date(mon)
  sun.setDate(mon.getDate() + 6)
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return { monday: fmt(mon), sunday: fmt(sun) }
}

// Rows returned by the pipeline-count queries
interface PipelineRow {
  member_id: string
  pipeline:  string | null
  cnt:       string | number
}

interface MonthlyRow {
  member_id:   string
  monthly_cnt: string | number
}

interface AsistidaRow {
  mentor_id: string
  cnt:       string | number
}

// Build a map: member_id → PipelineCounts from raw rows
function toPipelineMap(rows: PipelineRow[]): Record<string, PipelineCounts> {
  const map: Record<string, PipelineCounts> = {}
  for (const row of rows) {
    if (!row.member_id) continue
    const pipeline = (row.pipeline ?? 'unknown').toLowerCase()
    if (!map[row.member_id]) map[row.member_id] = {}
    map[row.member_id][pipeline] = (map[row.member_id][pipeline] ?? 0) + Number(row.cnt)
  }
  return map
}

// Meta Tesla Model Y: las ventas del equipo cuentan hasta 4 líneas de profundidad.
const TEAM_LEVELS = 4

// Reparte los conteos personales de cada vendedor entre sus uplines (hasta
// TEAM_LEVELS niveles), subiendo por la cadena de sponsor_id.
//
// OJO: `upline_level_1–4` de dim_sales_team_member NO sirven para esto — guardan
// el NOMBRE del upline ('Kenneth La Quay'), no su member_id. Agrupar por esas
// columnas y luego buscar por member_id daba 0 matches, así que el equipo salía
// en 0 para TODOS. `sponsor_id` sí es un member_id real.
function buildTeamMap(
  personal:  Record<string, PipelineCounts>,
  sponsorOf: Record<string, string>,
): Record<string, PipelineCounts> {
  const team: Record<string, PipelineCounts> = {}
  for (const [sellerId, counts] of Object.entries(personal)) {
    let current = sellerId
    const seen  = new Set([sellerId])  // corta ciclos en sponsor_id
    for (let level = 0; level < TEAM_LEVELS; level++) {
      const upline = sponsorOf[current]
      if (!upline || seen.has(upline)) break
      seen.add(upline)
      const bucket = (team[upline] ??= {})
      for (const [pipeline, n] of Object.entries(counts)) {
        bucket[pipeline] = (bucket[pipeline] ?? 0) + n
      }
      current = upline
    }
  }
  return team
}

async function runSync(month: string) {
    const { first, last } = monthRange(month)
    const { monday, sunday } = currentWeekRange()

    // ── 0. ¿Está al día la carga de deals de Redshift? Guarda el estado para la
    // tarjeta y avisa por Teams si se atrasó (ver lib/etl-health.ts). Nunca falla.
    const etl = await checkEtlHealth()

    // ── 1. All active team members with hierarchy + graduation dates ───────────
    const members = await query<RepMember>(`
      SELECT
        member_id, full_name, email, status, sales_role,
        sponsor_id,
        consultor_start_date, lider_start_date, gerente_start_date
      FROM dw_zoho.dim_sales_team_member
      WHERE (inactive IS NULL OR inactive = '' OR LOWER(inactive) = 'false')
        AND member_id IS NOT NULL
        AND email IS NOT NULL
        AND ${ALLOWED_ROLES_SQL}
    `)

    if (members.length === 0) {
      throw new Error('No team members found in dw_zoho.dim_sales_team_member')
    }

    // ── 1b. Genealogía completa (member_id → sponsor_id) ───────────────────────
    // SIN filtros de rol ni de estado, a propósito: la cadena de upline tiene que
    // poder atravesar trainees, promotores e inactivos. Si se cortara en ellos se
    // perdería toda su descendencia (p. ej. las líneas 3 y 4 que cuelgan de un
    // trainee). Solo se usa para armar el árbol, no para mostrar a nadie.
    const genealogyRows = await query<{ member_id: string; sponsor_id: string | null; full_name: string | null; consultor_start_date: string | null }>(`
      SELECT member_id, sponsor_id, full_name, consultor_start_date
      FROM dw_zoho.dim_sales_team_member
      WHERE member_id IS NOT NULL
    `)
    const sponsorOf: Record<string, string> = {}
    for (const g of genealogyRows) {
      if (g.sponsor_id) sponsorOf[g.member_id] = g.sponsor_id
    }

    // ── 2. Personal deal counts by pipeline for Tesla period ──────────────────
    const personalTeslaRows = await query<PipelineRow>(`
      SELECT stm.member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, LOWER(dp.pipeline)
    `, [TESLA_START, TESLA_END])

    // ── 3. (eliminada) Las ventas de equipo ya no se piden a Redshift: se derivan
    // en memoria de los conteos personales (bloque 2) subiendo por `sponsorOf`.
    // Ver buildTeamMap(); el bloque 2 incluye a TODOS los que vendieron (sin filtro
    // de rol), que es justo lo que hay que repartir entre los uplines.

    // ── 4. Personal deal counts by pipeline for Cruise period ─────────────────
    const personalCruiseRows = await query<PipelineRow>(`
      SELECT stm.member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, LOWER(dp.pipeline)
    `, [CRUISE_START, CRUISE_END])

    // ── 4b. Primera venta firmada de cada vendedor → prorratea la meta del crucero
    const cruiseFirstSaleRows = await query<{ member_id: string; first_sale: string | null }>(FIRST_SALE_SQL)
    const firstSaleOf: Record<string, string> = {}
    for (const r of cruiseFirstSaleRows) {
      if (r.member_id && r.first_sale) firstSaleOf[r.member_id] = String(r.first_sale).slice(0, 10)
    }

    // ── 5. Asistida: count trainee (1st–4th) sales per mentor within Cruise period ─
    const asistidaRows = await query<AsistidaRow>(`
      SELECT stm_mentor.member_id AS mentor_id, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      ${TRAINEE_ORDINAL_JOIN}
      LEFT JOIN dw_zoho.dim_sales_team_member stm_trainee
        ON stm_trainee.member_id = ds.sales_rep
      LEFT JOIN dw_zoho.dim_sales_team_member stm_mentor
        ON stm_mentor.member_id = stm_trainee.sponsor_id
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND ${TRAINEE_SALE_SQL}
        AND stm_mentor.member_id IS NOT NULL
      GROUP BY stm_mentor.member_id
    `, [CRUISE_START, CRUISE_END])

    // ── 6. Monthly total count per rep (for Monthly Sales card) ───────────────
    const monthlyRows = await query<MonthlyRow>(`
      SELECT stm.member_id, COUNT(*) AS monthly_cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id
    `, [first, last])

    // ── 7. Weekly pipeline counts (Plinko) ────────────────────────────────────
    const weeklyPipelineRows = await query<PipelineRow>(`
      SELECT stm.member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, LOWER(dp.pipeline)
    `, [monday, sunday])

    // ── 8. Monthly pipeline counts (Ruleta + Graduación) ─────────────────────
    const monthlyPipelineRows = await query<PipelineRow>(`
      SELECT stm.member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, LOWER(dp.pipeline)
    `, [first, last])

    // ── 8b. Competencia Tesla: batería con solar / sola (ventas propias) ───────
    // Batería Tesla = battery_qty > 0 AND battery_type contiene 'tesla'.
    // Con solar (1 pt) = system_size_kw1 > 0 · Sola (0.5 pt) = system_size_kw1 en 0/null.
    // Los PUNTOS se cuentan por cantidad de baterías (× battery_qty); las VENTAS
    // (hacia el mínimo de 10) se cuentan por deal, sin importar cuántas baterías.
    // EPC = suma de fd.amount de esas mismas ventas; solo sirve de desempate.
    const teslaCompRows = await query<{ member_id: string; bateria_con_solar: string | number; bateria_sola: string | number; ventas: string | number; epc: string | number }>(`
      SELECT
        stm.member_id,
        SUM(CASE WHEN COALESCE(fd.system_size_kw1, 0) > 0 THEN COALESCE(fd.battery_qty, 0) ELSE 0 END) AS bateria_con_solar,
        SUM(CASE WHEN COALESCE(fd.system_size_kw1, 0) = 0 THEN COALESCE(fd.battery_qty, 0) ELSE 0 END) AS bateria_sola,
        COUNT(*) AS ventas,
        SUM(COALESCE(fd.amount, 0)) AS epc
      FROM dwh.fact_deals fd
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
        AND COALESCE(fd.battery_qty, 0) > 0
        AND LOWER(fd.battery_type) LIKE '%tesla%'
      GROUP BY stm.member_id
    `, [COMPTESLA_START, COMPTESLA_END])

    // ── 8c. Competencia Tesla: asistidas (1ª–4ª venta Tesla de un trainee → mentor) ─
    const teslaAsistidaRows = await query<AsistidaRow>(`
      SELECT stm_mentor.member_id AS mentor_id, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm_trainee
        ON stm_trainee.member_id = ds.sales_rep
      LEFT JOIN dw_zoho.dim_sales_team_member stm_mentor
        ON stm_mentor.member_id = stm_trainee.sponsor_id
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND ds.trainee_sales IN ('1st Sale', '2nd Sale', '3rd Sale', '4th Sale')
        AND COALESCE(fd.battery_qty, 0) > 0
        AND LOWER(fd.battery_type) LIKE '%tesla%'
        AND stm_mentor.member_id IS NOT NULL
      GROUP BY stm_mentor.member_id
    `, [COMPTESLA_START, COMPTESLA_END])

    // ── 8d. Competencia Líderes: ventas personales por pipeline (01 ago – 31 dic) ─
    const lideresRows = await query<PipelineRow>(`
      SELECT stm.member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, LOWER(dp.pipeline)
    `, [CLIDERES_START, CLIDERES_END])

    // ── 8e. Competencia Líderes: ventas de trainee (1ª–4ª) POR PIPELINE ─────────
    // A diferencia de la asistida del crucero (conteo plano × 0.5), aquí la venta
    // del trainee se pondera por producto igual que la personal, así que hace falta
    // el desglose por pipeline. El mentor es el sponsor_id del trainee.
    // Se alias-ea mentor_id AS member_id para poder reusar toPipelineMap().
    const lideresTraineeRows = await query<PipelineRow>(`
      SELECT stm_mentor.member_id AS member_id, LOWER(dp.pipeline) AS pipeline, COUNT(*) AS cnt
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      ${TRAINEE_ORDINAL_JOIN}
      LEFT JOIN dw_zoho.dim_sales_team_member stm_trainee
        ON stm_trainee.member_id = ds.sales_rep
      LEFT JOIN dw_zoho.dim_sales_team_member stm_mentor
        ON stm_mentor.member_id = stm_trainee.sponsor_id
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND ${TRAINEE_SALE_SQL}
        AND stm_mentor.member_id IS NOT NULL
      GROUP BY stm_mentor.member_id, LOWER(dp.pipeline)
    `, [CLIDERES_START, CLIDERES_END])

    const teslaCompMap: Record<string, { bateriaConSolar: number; bateriaSola: number; asistida: number; ventas: number; epc: number }> = {}
    for (const r of teslaCompRows) {
      if (!r.member_id) continue
      teslaCompMap[r.member_id] = {
        bateriaConSolar: Number(r.bateria_con_solar) || 0,
        bateriaSola:     Number(r.bateria_sola)      || 0,
        asistida:        0,
        ventas:          Number(r.ventas)            || 0,
        epc:             Number(r.epc)               || 0,
      }
    }
    for (const r of teslaAsistidaRows) {
      if (!r.mentor_id) continue
      const e = teslaCompMap[r.mentor_id] ?? { bateriaConSolar: 0, bateriaSola: 0, asistida: 0, ventas: 0, epc: 0 }
      e.asistida = Number(r.cnt) || 0
      teslaCompMap[r.mentor_id] = e
    }

    // ── 8b-2. Career Installs Bonus: instalaciones personales de toda la carrera ─
    // Instalado = installation_completion_date (o date_deal_in_service si falta),
    // ya ocurrido. Producto según CAREER_INSTALL_CATEGORY_SQL (solar 8+ placas,
    // roofing, Tesla sola; sin Water ni Anker). Un deal cuenta una vez.
    const careerInstallRows = await query<{ member_id: string; cat: string; cnt: string | number }>(`
      SELECT stm.member_id, d.cat, COUNT(DISTINCT d.zoho_deal_id) AS cnt
      FROM (
        SELECT fd.zoho_deal_id, ds.sales_rep, ${CAREER_INSTALL_CATEGORY_SQL} AS cat
        FROM dwh.fact_deals fd
        JOIN dwh.dim_profiles dp
          ON dp.id_profile = fd.id_profile
        JOIN dwh.dim_timeline dt
          ON dt.id_timeline = fd.id_timeline AND dt.is_current = true
        JOIN dwh.dim_status_reason dsr
          ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
        JOIN dwh.dim_staff ds
          ON ds.id_staff = fd.id_staff AND ds.is_current = true
        WHERE ${ACTIVE_DEAL_SQL}
          AND COALESCE(dt.installation_completion_date, dt.date_deal_in_service) <= GETDATE()
      ) d
      JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = d.sales_rep
      WHERE d.cat <> ''
      GROUP BY stm.member_id, d.cat
    `)
    const careerInstallMap: Record<string, CareerInstallCounts> = {}
    for (const r of careerInstallRows) {
      if (!r.member_id) continue
      const e = careerInstallMap[r.member_id] ?? { solar: 0, roofing: 0, tesla: 0 }
      if (r.cat === 'solar' || r.cat === 'roofing' || r.cat === 'tesla') e[r.cat] = Number(r.cnt) || 0
      careerInstallMap[r.member_id] = e
    }

    // ── 8c. Plan de carrera 2027 (Graduación nueva + Elite) ──────────────────
    // Solo desde ELITE_START. Puntos 2027 = 1 por venta ≥ $10k (o roofing), ½ por
    // venta menor, en cualquier pipeline de venta. Se agrupa por vendedor (ds.sales_rep, ver
    // memoria "atribución sales_rep") y por mes de cierre, para toda la ventana de
    // ELITE_WINDOW_MONTHS meses. Incluye a los trainees: sus ventas suman a la 1ª
    // línea de su sponsor.
    const elite2027  = isElitePeriod(month)
    const eliteMonths = elite2027 ? lastMonths(month, ELITE_WINDOW_MONTHS) : []
    const eliteStart  = eliteMonths.length ? `${eliteMonths[0]}-01` : first
    const career2027PtsRows = elite2027 ? await query<{ member_id: string; mes: string; ge10k: string | number; lt10k: string | number }>(`
      SELECT stm.member_id,
             TO_CHAR(fd.closing_date, 'YYYY-MM') AS mes,
             SUM(CASE WHEN ${POINTS_2027_FULL_SQL} THEN 1 ELSE 0 END) AS ge10k,
             SUM(CASE WHEN ${POINTS_2027_FULL_SQL} THEN 0 ELSE 1 END) AS lt10k
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      LEFT JOIN dw_zoho.dim_sales_team_member stm
        ON stm.member_id = ds.sales_rep
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND ${ACTIVE_DEAL_SQL}
        AND ${POINTS_2027_PIPELINES_SQL}
        AND stm.member_id IS NOT NULL
      GROUP BY stm.member_id, TO_CHAR(fd.closing_date, 'YYYY-MM')
    `, [eliteStart, last]) : []

    // 1ª venta de toda la carrera por vendedor (cualquier pipeline de venta), solo
    // los que la hicieron dentro de la ventana → "trainee desarrollado" para su sponsor.
    const eliteFirstSaleRows = elite2027 ? await query<{ member_id: string; first_sale: string }>(`
      SELECT ds.sales_rep AS member_id, MIN(fd.closing_date)::varchar AS first_sale
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      WHERE fd.closing_date IS NOT NULL
        AND ${ACTIVE_DEAL_SQL}
        AND ${POINTS_2027_PIPELINES_SQL}
        AND ds.sales_rep IS NOT NULL
      GROUP BY ds.sales_rep
      HAVING MIN(fd.closing_date) >= $1 AND MIN(fd.closing_date) <= $2
    `, [eliteStart, last]) : []

    // Árbol por sponsor_id (genealogía completa, incluye trainees) + nombres.
    const career2027Of: Record<string, Career2027Input> = {}
    if (elite2027) {
      const personalByMember: Record<string, Record<string, { ge10k: number; lt10k: number }>> = {}
      for (const r of career2027PtsRows) {
        ;(personalByMember[r.member_id] ??= {})[r.mes] = { ge10k: Number(r.ge10k) || 0, lt10k: Number(r.lt10k) || 0 }
      }
      const monthPts = (id: string) => {
        const c = personalByMember[id]?.[month]
        return c ? points2027(c.ge10k, c.lt10k) : 0
      }
      const eliteFirstSaleOf: Record<string, string> = {}
      for (const r of eliteFirstSaleRows) eliteFirstSaleOf[r.member_id] = String(r.first_sale).slice(0, 10)

      const childrenOf: Record<string, string[]> = {}
      const genInfo: Record<string, { name: string; consultorStart: string | null }> = {}
      for (const g of genealogyRows) {
        genInfo[g.member_id] = { name: g.full_name ?? g.member_id, consultorStart: g.consultor_start_date }
        if (g.sponsor_id && g.sponsor_id !== g.member_id) (childrenOf[g.sponsor_id] ??= []).push(g.member_id)
      }
      const winEnd = last
      for (const m of members) {
        const firstLine  = childrenOf[m.member_id] ?? []
        const secondLine = firstLine.flatMap(c => childrenOf[c] ?? []).filter(id => id !== m.member_id)
        const traineesDeveloped = firstLine
          .filter(id => eliteFirstSaleOf[id])
          .map(id => ({ name: genInfo[id]?.name ?? id, date: eliteFirstSaleOf[id] }))
        const consultoresDeveloped = firstLine
          .map(id => ({ id, d: (genInfo[id]?.consultorStart ?? '').slice(0, 10) }))
          .filter(x => x.d && x.d >= eliteStart && x.d <= winEnd)
          .map(x => ({ name: genInfo[x.id]?.name ?? x.id, date: x.d }))
        career2027Of[m.member_id] = {
          windowMonths:     eliteMonths,
          personalByMonth:  personalByMember[m.member_id] ?? {},
          firstLineMonth:   firstLine.reduce((a, id) => a + monthPts(id), 0),
          secondLineMonth:  secondLine.reduce((a, id) => a + monthPts(id), 0),
          traineesDeveloped,
          consultoresDeveloped,
        }
      }
    }

    // ── 9. Build lookup maps ──────────────────────────────────────────────────
    const teslaPipelineMap    = toPipelineMap(personalTeslaRows)
    const teamPipelineMap     = buildTeamMap(teslaPipelineMap, sponsorOf)
    const cruisePipelineMap   = applyCruiseManualSales(toPipelineMap(personalCruiseRows))
    const weeklyPipelineMap   = toPipelineMap(weeklyPipelineRows)
    const monthlyPipelineMap  = toPipelineMap(monthlyPipelineRows)
    const lideresMap          = toPipelineMap(lideresRows)
    const lideresTraineeMap   = toPipelineMap(lideresTraineeRows)

    const monthlyMap: Record<string, number> = {}
    for (const r of monthlyRows) {
      if (r.member_id) monthlyMap[r.member_id] = Number(r.monthly_cnt)
    }

    const asistidaMap: Record<string, number> = {}
    for (const r of asistidaRows) {
      if (r.mentor_id) asistidaMap[r.mentor_id] = Number(r.cnt)
    }

    // Pre-build: sponsor_id es el member_id del reclutador (1ª línea directa).
    const directReportsOf: Record<string, RepMember[]> = {}
    for (const m of members) {
      if (m.sponsor_id) {
        if (!directReportsOf[m.sponsor_id]) directReportsOf[m.sponsor_id] = []
        directReportsOf[m.sponsor_id].push(m)
      }
    }

    const directLineMembersOf = directReportsOf

    // ── 10. Build and persist metrics for each member ─────────────────────────
    const results: Array<{ zohoId: string; name: string; ok: boolean; error?: string }> = []
    const cruiseRank: CruiseRankEntry[] = []
    // Crucero 2026 congelado: desde el día después de CRUISE_CUTOFF se muestra la
    // copia final guardada en el último sync antes del corte. Si por alguna razón
    // no existe, se sigue calculando en vivo.
    const frozenCruise = cruiseFrozen() ? await getCruiseFinal() : null
    const cruiseByMember: Record<string, GoalsMetrics['cruise']> = {}
    const comptesla: Array<{ zohoId: string; name: string; role: string; points: number; ventas: number; epc: number }> = []
    const gerentea: GerenteAccionistaRankEntry[] = []
    const clideres: CLideresRankEntry[] = []

    await Promise.all(
      members.map(async (member) => {
        try {
          const metrics = buildMetrics({
            member,
            teslaCounts:       teslaPipelineMap[member.member_id]      ?? {},
            teamCounts:        teamPipelineMap[member.member_id]       ?? {},
            cruiseCounts:      cruisePipelineMap[member.member_id]     ?? {},
            teamMembers:       directReportsOf[member.member_id] ?? [],
            directLineMembers: directLineMembersOf[member.member_id]   ?? [],
            asistidaCount:     asistidaMap[member.member_id]           ?? 0,
            monthlyCount:      monthlyMap[member.member_id]            ?? 0,
            weeklyPipelines:   weeklyPipelineMap[member.member_id]     ?? {},
            monthlyPipelines:  monthlyPipelineMap[member.member_id]    ?? {},
            teslaCompCounts:   teslaCompMap[member.member_id]          ?? { bateriaConSolar: 0, bateriaSola: 0, asistida: 0, ventas: 0, epc: 0 },
            lideresCounts:        lideresMap[member.member_id]         ?? {},
            lideresTraineeCounts: lideresTraineeMap[member.member_id]  ?? {},
            currentMonth:      month,
            weekStart:         monday,
            cruiseStart:       CRUISE_START,
            cruiseEnd:         CRUISE_END,
            firstSaleDate:     firstSaleOf[member.member_id] ?? null,
            career2027:        career2027Of[member.member_id] ?? null,
            careerInstalls:    careerInstallMap[member.member_id] ?? null,
          })

          const frozen = frozenCruise?.byMember[member.member_id]
          if (frozen) metrics.cruise = frozen
          cruiseByMember[member.member_id] = metrics.cruise

          await setMetrics(member.member_id, metrics)
          // Crucero: participan todos los vendedores activos sin filtro de rol,
          // EXCEPTO quien firmó su 1ª venta después de junio (cruiseGoalFor). Cada
          // quien clasifica contra SU meta (prorrateada si entró en 2026), y la
          // meta incluye el mínimo de puntos personales.
          const c = metrics.cruise
          if (c.eligible !== false) {
            cruiseRank.push({
              zohoId:    member.member_id,
              name:      member.full_name,
              total:     c.total,
              personal:  c.personal,
              qualified: c.total >= c.target && c.personal >= c.personalTarget,
            })
          }
          if (metrics.competenciaTesla) {
            comptesla.push({
              zohoId: member.member_id,
              name:   member.full_name,
              role:   metrics.plinko.role,
              points: metrics.competenciaTesla.points,
              ventas: metrics.competenciaTesla.ventas,
              epc:    metrics.competenciaTesla.epc,
            })
          }
          if (metrics.gerenteAccionista) {
            const ga = metrics.gerenteAccionista
            gerentea.push({
              zohoId:      member.member_id,
              name:        member.full_name,
              gerentes:    ga.primary.gerentes,
              lideres:     ga.primary.lideres,
              consultores: ga.primary.consultores,
              devPoints:   ga.dev.points,
              salesPoints: ga.sales.points,
              primaryDone: ga.primary.done,
            })
          }
          if (metrics.competenciaLideres) {
            const cl = metrics.competenciaLideres
            clideres.push({
              zohoId:         member.member_id,
              name:           member.full_name,
              points:         cl.points,
              personalPoints: cl.personalPoints,
              traineePoints:  cl.traineePoints,
              qualified:      cl.qualified,
            })
          }
          results.push({ zohoId: member.member_id, name: member.full_name, ok: true })
        } catch (e) {
          results.push({ zohoId: member.member_id, name: member.full_name, ok: false, error: String(e) })
        }
      }),
    )

    // ── 10a. Crucero: top 50 general (todos los roles en una sola tabla) ──────
    // Desempate por puntos personales y luego por nombre, para que el orden no
    // baile entre syncs cuando dos vendedores están empatados en total.
    cruiseRank.sort((a, b) =>
      b.total - a.total || b.personal - a.personal || a.name.localeCompare(b.name))

    // El puesto de TODOS (no solo el de los 15 primeros): la tarjeta le muestra a
    // cada quien en qué número va del roster completo aunque esté fuera del top.
    const cruiseRanks: Record<string, number> = {}
    cruiseRank.forEach((c, i) => { cruiseRanks[c.zohoId] = i + 1 })

    if (frozenCruise) {
      // Después del corte: se re-publican las listas congeladas (las llaves con
      // TTL vencerían si no se reescriben).
      await setCruiseRankings(frozenCruise.rankings)
      await setCruiseRanks(frozenCruise.ranks)
    } else {
      const rankings = cruiseRank.slice(0, CRUISE_TOP_N)
      const ranks    = { rosterSize: cruiseRank.length, ranks: cruiseRanks }
      await setCruiseRankings(rankings)
      await setCruiseRanks(ranks)
      // Hasta el corte, cada sync deja la copia final al día.
      if (!cruiseFrozen()) {
        await setCruiseFinal({ takenAt: new Date().toISOString(), byMember: cruiseByMember, rankings, ranks })
      }
    }

    // ── 10b. Competencia Tesla: top 10 por rol (trainees NO participan) ────────
    const rankings: ComptesaRankings = {}
    for (const role of ['consultor', 'lider', 'gerente']) {
      rankings[role] = comptesla
        .filter(c => c.role === role)
        .sort(compareComptesla)
        .slice(0, 10)
        .map(({ zohoId, name, points, ventas, epc }) => ({ zohoId, name, points, ventas, epc }))
    }
    await setComptesaRankings(rankings)

    // ── 10c. Gerente Accionista: top 10 gerentes (orden por pts de desarrollo) ─
    gerentea.sort((a, b) => b.devPoints - a.devPoints || b.salesPoints - a.salesPoints)
    await setGerenteAccionistaRankings(gerentea.slice(0, 10))

    // ── 10d. Competencia Líderes: top 15 por puntos (solo líderes) ─────────────
    clideres.sort((a, b) => b.points - a.points)
    await setCLideresRankings(clideres.slice(0, CLIDERES_TOP_N))

    const succeeded = results.filter(r => r.ok).length
    const failed    = results.filter(r => !r.ok).length

    // Promotores: no tienen métricas de vendedor, pero deben ser descubribles en
    // la búsqueda y enrutar a su dashboard de promotor (/p/[zohoId] hace el branch).
    const promotores = await query<{ member_id: string; full_name: string }>(`
      SELECT member_id, full_name
      FROM dw_zoho.dim_sales_team_member
      WHERE member_id IS NOT NULL AND email IS NOT NULL
        AND ${PROMOTOR_ROLES_SQL}
        AND ${promotorActiveSql()}
    `)

    // Save compact members index for the directory/search page
    const membersList: MemberEntry[] = [
      ...results.filter(r => r.ok).map(r => ({ zohoId: r.zohoId, name: r.name })),
      ...promotores.map(p => ({ zohoId: p.member_id, name: p.full_name, role: 'promotor' as const })),
    ].sort((a, b) => a.name.localeCompare(b.name))
    await setMembersList(membersList)

  return {
    ok: true,
    month,
    weekRange: { monday, sunday },
    total: members.length,
    succeeded,
    failed,
    errors:    results.filter(r => !r.ok),
    etl,
    updatedAt: new Date().toISOString(),
  }
}

export async function GET(req: Request) {
  const cronSecret = (process.env.CRON_SECRET ?? '').trim()
  const authHeader = req.headers.get('authorization') ?? ''
  if (cronSecret && authHeader !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const result = await runSync(currentYYYYMM())
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json(
      { error: String(e), stack: e instanceof Error ? e.stack : undefined },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const url    = new URL(req.url)
  const token  = (url.searchParams.get('token') ?? '').trim()
  const secret = (process.env.ADMIN_TOKEN ?? '').trim()
  if (secret && token !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const month  = url.searchParams.get('month') ?? currentYYYYMM()
    const result = await runSync(month)
    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json(
      { error: String(e), stack: e instanceof Error ? e.stack : undefined },
      { status: 500 },
    )
  }
}
