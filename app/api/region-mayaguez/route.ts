import { NextResponse } from 'next/server'
import { unstable_cache } from 'next/cache'
import { query } from '@/lib/redshift'
import { getEtlStatus, type EtlStatus } from '@/lib/etl-health'
import {
  REGION_MAYAGUEZ_GERENTES, REGION_MAYAGUEZ_META, REGION_MAYAGUEZ_START, REGION_MAYAGUEZ_END,
  ALLOWED_SALES_ROLES, ACTIVE_DEAL_SQL, POINTS_2027_FULL_SQL, POINTS_2027_PIPELINES_SQL,
} from '@/lib/config'

// ── Tipos de la respuesta ──────────────────────────────────────────────────────

export interface RegionSeller {
  zohoId: string
  name:   string
  points: number
  sales:  number
  active: boolean   // vendedor activo Consultor+ (cuenta para repartir la meta)
}

export interface RegionTeam {
  gerenteId:   string
  gerente:     string
  activos:     number
  meta:        number
  points:      number
  sales:       number
  pct:         number   // points / meta (0–1+)
  vsPace:      number   // points − meta × fracción del año transcurrida
  pointsToday: number
  pointsWeek:  number
  sellers:     RegionSeller[]   // con ventas o activos, mayor puntaje primero
}

export interface RegionSale {
  id:      string
  seller:  string
  team:    string
  product: string
  points:  number
  date:    string   // YYYY-MM-DD
}

export interface RegionResponse {
  meta:        number
  total:       number
  sales:       number
  pct:         number
  expected:    number   // puntos que "tocaría" tener hoy al ritmo de la meta
  projection:  number   // proyección al cierre al ritmo actual
  elapsed:     number   // fracción del año transcurrida (0–1)
  pointsToday: number
  pointsWeek:  number
  pointsMonth: number
  activos:     number
  teams:       RegionTeam[]
  daily:       Array<{ date: string; points: number; cum: number }>
  recent:      RegionSale[]
  etl:         EtlStatus | null
  start:       string
  end:         string
  today:       string
  computedAt:  string
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const PRODUCT: Record<string, string> = {
  'residential solar': 'Solar',
  'commercial solar':  'Solar Comercial',
  'roofing':           'Roofing',
  'water products':    'Agua',
  'pps':               'Anker',
}

// Fecha de hoy en Puerto Rico (UTC−4, sin horario de verano).
function prToday(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Puerto_Rico' }).format(new Date())
}

function addDays(d: string, n: number): string {
  const t = new Date(`${d}T12:00:00Z`)
  t.setUTCDate(t.getUTCDate() + n)
  return t.toISOString().slice(0, 10)
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000)
}

// Lunes de la semana de `d`.
function mondayOf(d: string): string {
  const dow = new Date(`${d}T12:00:00Z`).getUTCDay()  // 0 = domingo
  return addDays(d, -((dow + 6) % 7))
}

const isActive = (inactive: string | null) =>
  inactive == null || inactive === '' || inactive.toLowerCase() === 'false'

// Nombre corto para TV: primer nombre + primer apellido.
function shortName(full: string): string {
  const p = full.trim().split(/\s+/)
  if (p.length <= 2) return full.trim()
  // "Jose Luis Nogueras" → "Jose Nogueras"; "Joel Enrique Muniz Aybar" → "Joel Muniz"
  return p.length === 3 ? `${p[0]} ${p[2]}` : `${p[0]} ${p[p.length - 2]}`
}

interface MemberRow {
  member_id:  string
  sponsor_id: string | null
  full_name:  string | null
  sales_role: string | null
  inactive:   string | null
}

interface DealRow {
  id:         string
  member_id:  string
  pipeline:   string
  closed:     string
  pts:        string | number
}

// ── Cálculo ────────────────────────────────────────────────────────────────────

async function compute(): Promise<RegionResponse> {
  const [members, deals, etl] = await Promise.all([
    // Genealogía completa, SIN filtros: el árbol tiene que atravesar trainees e
    // inactivos (sus ventas suman al equipo). La jerarquía va por sponsor_id.
    query<MemberRow>(`
      SELECT member_id, sponsor_id, full_name, sales_role, inactive
      FROM dw_zoho.dim_sales_team_member
      WHERE member_id IS NOT NULL
    `),
    // Cada venta de la ventana con su punto 2027 (1 si ≥ $10k o roofing, ½ si no).
    // Se une al vendedor por dim_staff.sales_rep (= member_id), no por email.
    query<DealRow>(`
      SELECT fd.zoho_deal_id AS id,
             ds.sales_rep    AS member_id,
             LOWER(dp.pipeline) AS pipeline,
             fd.closing_date::varchar AS closed,
             CASE WHEN ${POINTS_2027_FULL_SQL} THEN 1 ELSE 0.5 END AS pts
      FROM dwh.fact_deals fd
      JOIN dwh.dim_profiles dp
        ON dp.id_profile = fd.id_profile
      JOIN dwh.dim_status_reason dsr
        ON dsr.id_status_reason = fd.id_status_reason AND dsr.is_current = true
      JOIN dwh.dim_staff ds
        ON ds.id_staff = fd.id_staff AND ds.is_current = true
      WHERE fd.closing_date >= $1
        AND fd.closing_date <= $2
        AND ${ACTIVE_DEAL_SQL}
        AND ${POINTS_2027_PIPELINES_SQL}
        AND ds.sales_rep IS NOT NULL
      ORDER BY fd.closing_date DESC, fd.id_fact_deal DESC
    `, [REGION_MAYAGUEZ_START, REGION_MAYAGUEZ_END]),
    getEtlStatus(),
  ])

  const byId: Record<string, MemberRow> = {}
  const kids: Record<string, string[]> = {}
  for (const m of members) {
    byId[m.member_id] = m
    if (m.sponsor_id) (kids[m.sponsor_id] ??= []).push(m.member_id)
  }

  // ── Grupos: DFS desde cada gerente raíz, cortando en otro gerente raíz ──────
  const roots = new Set(REGION_MAYAGUEZ_GERENTES)
  const teamOf: Record<string, string> = {}   // member_id → gerente raíz
  for (const root of REGION_MAYAGUEZ_GERENTES) {
    teamOf[root] = root
    const stack = [...(kids[root] ?? [])]
    const seen = new Set<string>([root])
    while (stack.length) {
      const id = stack.pop()!
      if (seen.has(id) || roots.has(id)) continue
      seen.add(id)
      teamOf[id] = root
      stack.push(...(kids[id] ?? []))
    }
  }

  const today   = prToday()
  const monday  = mondayOf(today)
  const month   = today.slice(0, 7)
  const allowed = new Set(ALLOWED_SALES_ROLES)
  const isSeller = (m: MemberRow | undefined) =>
    !!m && isActive(m.inactive) && !!m.sales_role
    && (allowed.has(m.sales_role) || m.sales_role.toLowerCase().includes('elite'))

  // ── Puntos por vendedor ───────────────────────────────────────────────────
  const pts:   Record<string, number> = {}
  const cnt:   Record<string, number> = {}
  const ptsToday: Record<string, number> = {}
  const ptsWeek:  Record<string, number> = {}
  const dailyMap: Record<string, number> = {}
  const recent: RegionSale[] = []
  let pointsMonth = 0

  for (const d of deals) {
    const team = teamOf[d.member_id]
    if (!team) continue
    const p = Number(d.pts)
    const date = String(d.closed).slice(0, 10)
    pts[d.member_id] = (pts[d.member_id] ?? 0) + p
    cnt[d.member_id] = (cnt[d.member_id] ?? 0) + 1
    if (date === today) ptsToday[d.member_id] = (ptsToday[d.member_id] ?? 0) + p
    if (date >= monday && date <= today) ptsWeek[d.member_id] = (ptsWeek[d.member_id] ?? 0) + p
    if (date.slice(0, 7) === month) pointsMonth += p
    dailyMap[date] = (dailyMap[date] ?? 0) + p
    if (recent.length < 25) {
      recent.push({
        id:      d.id,
        seller:  shortName(byId[d.member_id]?.full_name ?? '—'),
        team:    shortName(byId[team]?.full_name ?? '—'),
        product: PRODUCT[d.pipeline] ?? d.pipeline,
        points:  p,
        date,
      })
    }
  }

  // ── Ritmo ─────────────────────────────────────────────────────────────────
  const yearDays = daysBetween(REGION_MAYAGUEZ_START, REGION_MAYAGUEZ_END) + 1
  const daysIn   = Math.min(Math.max(daysBetween(REGION_MAYAGUEZ_START, today) + 1, 0), yearDays)
  const elapsed  = daysIn / yearDays

  // ── Equipos ───────────────────────────────────────────────────────────────
  const teamMembers: Record<string, string[]> = {}
  for (const [id, root] of Object.entries(teamOf)) (teamMembers[root] ??= []).push(id)

  const activosOf = (root: string) => teamMembers[root].filter(id => isSeller(byId[id])).length
  const activosTotal = REGION_MAYAGUEZ_GERENTES.reduce((a, r) => a + activosOf(r), 0)

  const teams: RegionTeam[] = REGION_MAYAGUEZ_GERENTES.map(root => {
    const ids = teamMembers[root]
    const activos = activosOf(root)
    const meta = activosTotal ? REGION_MAYAGUEZ_META * activos / activosTotal : 0
    const sum = (m: Record<string, number>) => ids.reduce((a, id) => a + (m[id] ?? 0), 0)
    const points = sum(pts)
    const sellers: RegionSeller[] = ids
      .filter(id => (pts[id] ?? 0) > 0 || isSeller(byId[id]))
      .map(id => ({
        zohoId: id,
        name:   shortName(byId[id]?.full_name ?? '—'),
        points: pts[id] ?? 0,
        sales:  cnt[id] ?? 0,
        active: isSeller(byId[id]),
      }))
      .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name))
    return {
      gerenteId:   root,
      gerente:     shortName(byId[root]?.full_name ?? '—'),
      activos,
      meta:        Math.round(meta * 10) / 10,
      points,
      sales:       sum(cnt),
      pct:         meta ? points / meta : 0,
      vsPace:      points - meta * elapsed,
      pointsToday: sum(ptsToday),
      pointsWeek:  sum(ptsWeek),
      sellers,
    }
  }).sort((a, b) => b.pct - a.pct)

  const total = teams.reduce((a, t) => a + t.points, 0)

  // Acumulado por día desde el inicio hasta hoy (o el fin, lo que llegue antes).
  const daily: RegionResponse['daily'] = []
  const lastDay = today < REGION_MAYAGUEZ_END ? today : REGION_MAYAGUEZ_END
  let cum = 0
  for (let d = REGION_MAYAGUEZ_START; d <= lastDay; d = addDays(d, 1)) {
    cum += dailyMap[d] ?? 0
    daily.push({ date: d, points: dailyMap[d] ?? 0, cum })
  }

  return {
    meta:        REGION_MAYAGUEZ_META,
    total,
    sales:       teams.reduce((a, t) => a + t.sales, 0),
    pct:         total / REGION_MAYAGUEZ_META,
    expected:    REGION_MAYAGUEZ_META * elapsed,
    projection:  elapsed > 0 ? total / elapsed : 0,
    elapsed,
    pointsToday: teams.reduce((a, t) => a + t.pointsToday, 0),
    pointsWeek:  teams.reduce((a, t) => a + t.pointsWeek, 0),
    pointsMonth,
    activos:     activosTotal,
    teams,
    daily,
    recent,
    etl,
    start:       REGION_MAYAGUEZ_START,
    end:         REGION_MAYAGUEZ_END,
    today,
    computedAt:  new Date().toISOString(),
  }
}

// Pantalla en vivo: se recalcula como mucho cada 60 s (todas las TVs comparten la caché).
const fetchRegion = unstable_cache(compute, ['region-mayaguez'], { revalidate: 60 })

export async function GET() {
  try {
    return NextResponse.json(await fetchRegion())
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 })
  }
}
