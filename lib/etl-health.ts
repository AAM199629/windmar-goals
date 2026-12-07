// ── Salud de la carga de deals (Zoho → Redshift) ──────────────────────────────
// El sync de la app corre cada hora, pero solo puede mostrar lo que hay en
// Redshift. Del 3 al 7 dic 2026 el job de deals del equipo de data se quedó
// trancado 4 días: el sync seguía corriendo "bien" y las tarjetas decían
// "Datos al <hoy>", pero faltaban todas las ventas nuevas y los cambios de
// estado. Nos enteramos por reclamos de vendedores.
//
// Este módulo:
//   1. Lee `dwh.etl_watermark` (source = 'deals') en cada sync.
//   2. Guarda el estado en KV para que la tarjeta muestre "Ventas de Zoho al …"
//      cuando la carga está atrasada (en vez de la hora del sync).
//   3. Avisa por Teams al atrasarse, repite cada ALERT_REPEAT_HOURS mientras
//      siga atrasada, y avisa cuando se recupera.
//
// Nada de esto puede tumbar el sync: cualquier error se traga y se loguea.

import { Redis } from '@upstash/redis'
import { query } from './redshift'

const redis = new Redis({
  url:   process.env.KV_REST_API_URL!,
  token: process.env.KV_REST_API_TOKEN!,
})

// La carga corre cada hora; 3 h sin correr ya es una anomalía.
export const ETL_STALE_MINUTES  = 180
const ALERT_REPEAT_HOURS        = 6

const STATUS_KEY = 'goals:etl:deals'
const ALERT_KEY  = 'goals:etl:deals:alert'

export interface EtlStatus {
  lastRun:    string | null   // ISO UTC de la última corrida de la carga de deals
  minutesAgo: number | null
  status:     string | null   // 'success' | 'failed' | …
  stale:      boolean
  checkedAt:  string
}

interface AlertState { since: string; lastSent: string }

export async function getEtlStatus(): Promise<EtlStatus | null> {
  try { return await redis.get<EtlStatus>(STATUS_KEY) } catch { return null }
}

// `last_run` se guarda en UTC sin zona; DATEDIFF contra GETDATE() (también UTC)
// evita depender de cómo el driver interpreta el timestamp.
async function readWatermark(): Promise<EtlStatus> {
  const rows = await query<{ last_run: string | null; status: string | null; mins: string | null }>(`
    SELECT TO_CHAR(last_run, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') AS last_run,
           status,
           DATEDIFF(minute, last_run, GETDATE()) AS mins
    FROM dwh.etl_watermark
    WHERE source = 'deals'
  `)
  const r = rows[0]
  const minutesAgo = r?.mins == null ? null : Number(r.mins)
  const failed = !!r?.status && r.status.toLowerCase() !== 'success'
  return {
    lastRun:    r?.last_run ?? null,
    minutesAgo,
    status:     r?.status ?? null,
    stale:      minutesAgo == null || minutesAgo > ETL_STALE_MINUTES || failed,
    checkedAt:  new Date().toISOString(),
  }
}

function fmtPR(iso: string | null): string {
  if (!iso) return 'desconocida'
  return new Date(iso).toLocaleString('es-PR', {
    timeZone: 'America/Puerto_Rico',
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })
}

function fmtAgo(min: number | null): string {
  if (min == null) return '¿?'
  if (min < 120) return `${min} min`
  const h = Math.round(min / 60)
  return h < 48 ? `${h} horas` : `${Math.round(h / 24)} días`
}

// Teams: webhook de un flujo de Workflows ("Post to a channel when a webhook
// request is received"). Ese formato también lo aceptan los conectores viejos.
async function postTeams(title: string, lines: string[], color: 'Attention' | 'Good'): Promise<void> {
  const url = (process.env.TEAMS_WEBHOOK_URL ?? '').trim()
  if (!url) return
  const card = {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'TextBlock', text: title, weight: 'Bolder', size: 'Medium', color, wrap: true },
      ...lines.map(text => ({ type: 'TextBlock', text, wrap: true, spacing: 'Small' })),
    ],
  }
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      type: 'message',
      attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', content: card }],
    }),
  })
  if (!res.ok) throw new Error(`Teams webhook ${res.status}: ${await res.text().catch(() => '')}`)
}

export async function checkEtlHealth(): Promise<EtlStatus | null> {
  try {
    const s = await readWatermark()
    await redis.set(STATUS_KEY, s)

    const alert = await redis.get<AlertState>(ALERT_KEY)
    const now = Date.now()

    if (s.stale) {
      const due = !alert || now - Date.parse(alert.lastSent) >= ALERT_REPEAT_HOURS * 3600_000
      if (due) {
        await postTeams('⚠️ Dashboard de metas: la carga de deals está atrasada', [
          `Última carga de deals a Redshift: **${fmtPR(s.lastRun)}** (hace ${fmtAgo(s.minutesAgo)})` +
            (s.status && s.status.toLowerCase() !== 'success' ? ` · estado: **${s.status}**` : ''),
          'Las ventas nuevas y los cambios de estado (cancelaciones, holds) que se hayan entrado en Zoho desde entonces **no aparecen** en el crucero, Líderes ni ninguna tarjeta.',
          'Hay que escalar al equipo de data (job de deals → `dwh.etl_watermark`).',
        ], 'Attention')
        await redis.set(ALERT_KEY, { since: alert?.since ?? s.checkedAt, lastSent: new Date().toISOString() })
      }
    } else if (alert) {
      await postTeams('✅ Dashboard de metas: la carga de deals se recuperó', [
        `Última carga: **${fmtPR(s.lastRun)}**. Estuvo atrasada desde ${fmtPR(alert.since)}.`,
        'El próximo sync de la app (cada hora) ya trae las ventas acumuladas.',
      ], 'Good')
      await redis.del(ALERT_KEY)
    }
    return s
  } catch (e) {
    console.error('[etl-health]', e)
    return null
  }
}
