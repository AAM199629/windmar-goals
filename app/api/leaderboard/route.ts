import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { query } from '@/lib/redshift'
import {
  CRUISE_START, CRUISE_END, CRUISE_TARGET, FIRST_SALE_SQL, cruiseGoalFor,
  applyCruiseManualSales, cruiseManualGradPts,
  ASISTIDA_POINTS, GRADUATION_POINTS, ACTIVE_DEAL_SQL, TRAINEE_ORDINAL_JOIN, TRAINEE_SALE_SQL, ALLOWED_ROLES_SQL, cruiseFrozen,
} from '@/lib/config'
import { getCruiseLeaderboardFinal, setCruiseLeaderboardFinal } from '@/lib/kv'

export interface LeaderboardRow {
  zohoId:         string
  name:           string
  total:          number
  personal:       number
  paceStartDate:  string  // effective start for monthly-pace calculation
  // Meta propia: 70/50, o prorrateada si firmó su 1ª venta en 2026 (cruiseGoalFor).
  target:         number
  personalTarget: number
  breakdown: {
    solar:     number
    roofing:   number
    water:     number
    pps:       number
    asistida:  number
    consultor: number
    lider:     number
    gerente:   number
  }
}

export interface LeaderboardResponse {
  rows:         LeaderboardRow[]
  cruiseTarget: number
  cruiseEnd:    string
  computedAt:   string
}

interface MemberRow {
  member_id:            string
  full_name:            string
  sponsor_id:           string | null
  consultor_start_date: string | null
  lider_start_date:     string | null
  gerente_start_date:   string | null
}

interface PipelineRow {
  member_id: string
  pipeline:  string | null
  cnt:       string | number
}

interface AsistidaRow {
  mentor_id: string
  cnt:       string | number
}

// Graduación dentro de la ventana del crucero (no "el año actual": en enero 2027
// se sigue cerrando el crucero 2026).
function dateInCruise(dateStr: string | null): boolean {
  if (!dateStr) return false
  const d = dateStr.slice(0, 10)
  return d >= CRUISE_START && d <= CRUISE_END
}

const fetchLeaderboard = unstable_cache(
  async (): Promise<LeaderboardResponse> => {
    // Run all 3 queries in parallel — each is independent
    const [members, cruiseDealRows, asistidaDealRows, firstSaleRows] = await Promise.all([

      // ── 1. Active members ──────────────────────────────────────────────────
      query<MemberRow>(`
        SELECT member_id, full_name, sponsor_id,
          consultor_start_date, lider_start_date, gerente_start_date
        FROM dw_zoho.dim_sales_team_member
        WHERE (inactive IS NULL OR inactive = '' OR LOWER(inactive) = 'false')
          AND member_id IS NOT NULL
          AND email    IS NOT NULL
          AND ${ALLOWED_ROLES_SQL}
      `),

      // ── 2. Personal deals during cruise period by pipeline ─────────────────
      query<PipelineRow>(`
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
      `, [CRUISE_START, CRUISE_END]),

      // ── 3. Asistida: trainee (1st–4th sale) per mentor ────────────────────
      query<AsistidaRow>(`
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
      `, [CRUISE_START, CRUISE_END]),

      // ── 4. Primera venta firmada → meta prorrateada / elegibilidad ─────────
      query<{ member_id: string; first_sale: string | null }>(FIRST_SALE_SQL),

    ])

    const firstSaleOf: Record<string, string> = {}
    for (const r of firstSaleRows) {
      if (r.member_id && r.first_sale) firstSaleOf[r.member_id] = String(r.first_sale).slice(0, 10)
    }

    // ── Build lookup maps ────────────────────────────────────────────────────
    const pipelineMap: Record<string, Record<string, number>> = {}
    for (const r of cruiseDealRows) {
      if (!r.member_id) continue
      const p = (r.pipeline ?? 'unknown').toLowerCase()
      if (!pipelineMap[r.member_id]) pipelineMap[r.member_id] = {}
      pipelineMap[r.member_id][p] = (pipelineMap[r.member_id][p] ?? 0) + Number(r.cnt)
    }
    applyCruiseManualSales(pipelineMap)

    const asistidaMap: Record<string, number> = {}
    for (const r of asistidaDealRows) {
      if (r.mentor_id) asistidaMap[r.mentor_id] = Number(r.cnt)
    }

    const directReportsOf: Record<string, MemberRow[]> = {}
    for (const m of members) {
      if (m.sponsor_id) {
        if (!directReportsOf[m.sponsor_id]) directReportsOf[m.sponsor_id] = []
        directReportsOf[m.sponsor_id].push(m)
      }
    }

    // ── Compute per-member cruise scores ─────────────────────────────────────
    // Quien firmó su 1ª venta después de junio no participa del crucero.
    const rows: LeaderboardRow[] = members
      .map(m => ({ m, goal: cruiseGoalFor(firstSaleOf[m.member_id]) }))
      .filter(({ goal }) => goal.eligible)
      .map(({ m, goal }) => {
      const counts = pipelineMap[m.member_id] ?? {}

      const solar   = ((counts['residential solar'] ?? 0) + (counts['commercial solar'] ?? 0)) * 1
      const roofing = (counts['roofing']        ?? 0) * 1
      const water   = (counts['water products'] ?? 0) * 0.5
      const pps     = (counts['pps']            ?? 0) * 0.5
      const asistida = (asistidaMap[m.member_id] ?? 0) * ASISTIDA_POINTS

      let consultor = 0, lider = 0, gerente = 0
      for (const tm of directReportsOf[m.member_id] ?? []) {
        if (dateInCruise(tm.consultor_start_date)) consultor += GRADUATION_POINTS.consultor
        if (dateInCruise(tm.lider_start_date))     lider     += GRADUATION_POINTS.lider
        if (dateInCruise(tm.gerente_start_date))   gerente   += GRADUATION_POINTS.gerente
      }
      const manualGrad = cruiseManualGradPts(m.member_id, new Set((directReportsOf[m.member_id] ?? []).map(t => t.member_id)))
      consultor += manualGrad.consultor
      lider     += manualGrad.lider
      gerente   += manualGrad.gerente

      const personal = solar + roofing + water + pps
      const total    = personal + asistida + consultor + lider + gerente

      // For 2026 joiners use their earliest role date; otherwise use competition start
      const roleDates = [m.consultor_start_date, m.lider_start_date, m.gerente_start_date]
        .filter((d): d is string => !!d)
        .map(d => d.slice(0, 10))
        .sort()
      const paceStartDate = roleDates.length > 0 && roleDates[0] > CRUISE_START
        ? roleDates[0]
        : CRUISE_START

      return { zohoId: m.member_id, name: m.full_name, total, personal, paceStartDate, target: goal.target, personalTarget: goal.personalTarget, breakdown: { solar, roofing, water, pps, asistida, consultor, lider, gerente } }
    })

    rows.sort((a, b) => b.total - a.total)

    return { rows, cruiseTarget: CRUISE_TARGET, cruiseEnd: CRUISE_END, computedAt: new Date().toISOString() }
  },
  ['cruise-leaderboard'],
  { revalidate: 3600 },
)

// computedAt de la última copia final guardada por esta instancia (evita
// reescribir KV en cada visita mientras el cache de 1h devuelve lo mismo).
let lastSavedAt: string | null = null

export async function GET() {
  try {
    // Después del corte del crucero se sirve la foto final, no el cálculo en vivo.
    if (cruiseFrozen()) {
      const final = await getCruiseLeaderboardFinal<LeaderboardResponse>()
      if (final) return NextResponse.json(final)
    }
    const data = await fetchLeaderboard()
    if (!cruiseFrozen() && data.computedAt !== lastSavedAt) {
      await setCruiseLeaderboardFinal(data)
      lastSavedAt = data.computedAt
    }
    return NextResponse.json(data)
  } catch (e) {
    return NextResponse.json(
      { error: String(e), stack: e instanceof Error ? e.stack : undefined },
      { status: 500 },
    )
  }
}
