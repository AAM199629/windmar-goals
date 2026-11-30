import { Redis } from '@upstash/redis'
import type { GoalsMetrics } from './metrics'

const redis = new Redis({
  url:   process.env.KV_REST_API_URL!,
  token: process.env.KV_REST_API_TOKEN!,
})

const PREFIX = 'goals'

function key(zohoId: string) {
  return `${PREFIX}:metrics:${zohoId}`
}

export async function getMetrics(zohoId: string): Promise<GoalsMetrics | null> {
  return redis.get<GoalsMetrics>(key(zohoId))
}

export async function setMetrics(zohoId: string, metrics: GoalsMetrics): Promise<void> {
  // TTL 25 hours — expires before next daily sync
  await redis.set(key(zohoId), metrics, { ex: 60 * 60 * 25 })
}

export async function getAllMetricKeys(): Promise<string[]> {
  return redis.keys(`${PREFIX}:metrics:*`)
}

export interface MemberEntry { zohoId: string; name: string; role?: 'promotor' }

export async function setMembersList(members: MemberEntry[]): Promise<void> {
  await redis.set(`${PREFIX}:members`, members, { ex: 60 * 60 * 25 })
}

export async function getMembersList(): Promise<MemberEntry[]> {
  return (await redis.get<MemberEntry[]>(`${PREFIX}:members`)) ?? []
}

// ── Crucero: top 50 general ────────────────────────────────────────────────────
// Un solo ranking para todos los vendedores activos (sin dividir por rol): la
// meta de 70 pts es igual para todos. `qualified` = ya llegó a la meta.
export interface CruiseRankEntry {
  zohoId:    string
  name:      string
  total:     number
  personal:  number
  qualified: boolean
}

export async function setCruiseRankings(list: CruiseRankEntry[]): Promise<void> {
  await redis.set(`${PREFIX}:cruise:rankings`, list, { ex: 60 * 60 * 25 })
}

export async function getCruiseRankings(): Promise<CruiseRankEntry[] | null> {
  return redis.get<CruiseRankEntry[]>(`${PREFIX}:cruise:rankings`)
}

// Posición de CADA vendedor en el roster completo, no solo la del top 15: quien
// va en el puesto 30 tiene que poder verlo en su tarjeta. Se guarda aparte del
// top 15 (un mapa zohoId → puesto) en vez de dentro de las métricas de cada uno,
// porque el puesto solo se conoce al terminar de calcular a todo el mundo y
// reescribir las N métricas costaría otra pasada completa de escrituras.
export interface CruiseRanks {
  rosterSize: number
  ranks:      Record<string, number>  // zohoId → puesto (1 = primero)
}

export async function setCruiseRanks(r: CruiseRanks): Promise<void> {
  await redis.set(`${PREFIX}:cruise:ranks`, r, { ex: 60 * 60 * 25 })
}

export async function getCruiseRanks(): Promise<CruiseRanks | null> {
  return redis.get<CruiseRanks>(`${PREFIX}:cruise:ranks`)
}

// ── Crucero: copia final para el corte (CRUISE_CUTOFF) ─────────────────────────
// Sin TTL a propósito: se reescribe en cada sync hasta el corte y después se
// queda quieta. Es lo que se muestra del crucero desde el día después del corte.
export interface CruiseFinal {
  takenAt:   string
  byMember:  Record<string, GoalsMetrics['cruise']>
  rankings:  CruiseRankEntry[]
  ranks:     CruiseRanks
}

export async function setCruiseFinal(f: CruiseFinal): Promise<void> {
  await redis.set(`${PREFIX}:cruise:final`, f)
}

export async function getCruiseFinal(): Promise<CruiseFinal | null> {
  return redis.get<CruiseFinal>(`${PREFIX}:cruise:final`)
}

// Respuesta completa de /api/leaderboard congelada al corte (sin TTL).
export async function setCruiseLeaderboardFinal<T>(data: T): Promise<void> {
  await redis.set(`${PREFIX}:cruise:leaderboard:final`, data)
}

export async function getCruiseLeaderboardFinal<T>(): Promise<T | null> {
  return redis.get<T>(`${PREFIX}:cruise:leaderboard:final`)
}

// ── Competencia Tesla: top 10 por rol ──────────────────────────────────────────
export interface ComptesaRankEntry { zohoId: string; name: string; points: number; ventas: number; epc?: number }
export type ComptesaRankings = Record<string, ComptesaRankEntry[]>  // role → top 10

export async function setComptesaRankings(r: ComptesaRankings): Promise<void> {
  await redis.set(`${PREFIX}:comptesla:rankings`, r, { ex: 60 * 60 * 25 })
}

export async function getComptesaRankings(): Promise<ComptesaRankings | null> {
  return redis.get<ComptesaRankings>(`${PREFIX}:comptesla:rankings`)
}

// ── Gerente Accionista: ranking de gerentes ─────────────────────────────────────
export interface GerenteAccionistaRankEntry {
  zohoId:      string
  name:        string
  gerentes:    number
  lideres:     number
  consultores: number
  devPoints:   number
  salesPoints: number
  primaryDone: boolean
}

export async function setGerenteAccionistaRankings(list: GerenteAccionistaRankEntry[]): Promise<void> {
  await redis.set(`${PREFIX}:gerentea:rankings`, list, { ex: 60 * 60 * 25 })
}

export async function getGerenteAccionistaRankings(): Promise<GerenteAccionistaRankEntry[] | null> {
  return redis.get<GerenteAccionistaRankEntry[]>(`${PREFIX}:gerentea:rankings`)
}

// ── Competencia Líderes: top 15 ────────────────────────────────────────────────
export interface CLideresRankEntry {
  zohoId:         string
  name:           string
  points:         number
  personalPoints: number
  traineePoints:  number
  qualified:      boolean
}

export async function setCLideresRankings(list: CLideresRankEntry[]): Promise<void> {
  await redis.set(`${PREFIX}:clideres:rankings`, list, { ex: 60 * 60 * 25 })
}

export async function getCLideresRankings(): Promise<CLideresRankEntry[] | null> {
  return redis.get<CLideresRankEntry[]>(`${PREFIX}:clideres:rankings`)
}

export async function getAllMetrics(): Promise<GoalsMetrics[]> {
  const keys = await getAllMetricKeys()
  if (!keys.length) return []
  const results = await redis.mget<GoalsMetrics[]>(...keys)
  return results.filter((r): r is GoalsMetrics => r !== null)
}
