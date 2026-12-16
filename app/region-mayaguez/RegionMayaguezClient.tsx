'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { RegionResponse, RegionTeam, RegionSale } from '@/app/api/region-mayaguez/route'

// Pantalla de TV para la oficina de Mayagüez. Pensada para 16:9 a pantalla
// completa, sin scroll y sin que nadie la toque: se actualiza sola cada minuto,
// rota el equipo destacado y celebra cada venta nueva.

const POLL_MS     = 60_000
const ROTATE_MS   = 12_000
const PIN_MS      = 60_000            // al darle click a un equipo, se queda fijo 1 min
const RELOAD_MS   = 6 * 60 * 60_000   // recarga completa para tomar deploys nuevos
const TEAM_COLORS = ['#F5A623', '#2196F3', '#22D3EE', '#A78BFA', '#34D399', '#F472B6']

const EMOJI: Record<string, string> = {
  'Solar': '☀️', 'Solar Comercial': '🏢', 'Roofing': '🏠', 'Agua': '💧', 'Anker': '🔋',
}

function fmt(n: number): string {
  const r = Math.round(n * 2) / 2
  return r % 1 === 0 ? r.toLocaleString('en-US') : r.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
}

function pct(n: number): string {
  return `${Math.round(n * 100)}%`
}

function initials(name: string): string {
  return name.split(/\s+/).map(p => p[0]).slice(0, 2).join('').toUpperCase()
}

function dayLabel(date: string, today: string): string {
  if (date === today) return 'Hoy'
  const d = new Date(`${date}T12:00:00Z`)
  const t = new Date(`${today}T12:00:00Z`)
  if ((t.getTime() - d.getTime()) / 86_400_000 === 1) return 'Ayer'
  return d.toLocaleDateString('es-PR', { day: 'numeric', month: 'short', timeZone: 'UTC' })
}

// Número que sube animado hasta `value` (desde donde iba).
function useCountUp(value: number, ms = 1800): number {
  const [v, setV] = useState(0)
  const cur = useRef(0)
  useEffect(() => {
    const from = cur.current
    const t0 = performance.now()
    let raf = 0
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms)
      const x = from + (value - from) * (1 - Math.pow(1 - k, 3))
      cur.current = x
      setV(x)
      if (k < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    // Respaldo: si el navegador no pinta frames (pestaña en segundo plano,
    // TV en ahorro), igual se queda con el valor final.
    const done = setTimeout(() => { cur.current = value; setV(value) }, ms + 150)
    return () => { cancelAnimationFrame(raf); clearTimeout(done) }
  }, [value, ms])
  return v
}

function useNow(ms = 1000): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

// Pseudo-aleatorio determinista (mismo resultado en server y cliente).
function rnd(i: number, salt = 1): number {
  const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453
  return x - Math.floor(x)
}

// ── Fondo con partículas ──────────────────────────────────────────────────────

function Particles() {
  return (
    <div className="rm-particles" aria-hidden>
      {Array.from({ length: 36 }).map((_, i) => (
        <span
          key={i}
          style={{
            left:              `${rnd(i) * 100}%`,
            width:             `${2 + rnd(i, 2) * 4}px`,
            height:            `${2 + rnd(i, 2) * 4}px`,
            animationDuration: `${14 + rnd(i, 3) * 22}s`,
            animationDelay:    `${-rnd(i, 4) * 30}s`,
            opacity:           0.25 + rnd(i, 5) * 0.5,
          }}
        />
      ))}
    </div>
  )
}

// ── Anillo principal ──────────────────────────────────────────────────────────

function Ring({ data, pulse }: { data: RegionResponse; pulse: boolean }) {
  const total = useCountUp(data.total)
  const p     = Math.min(data.total / data.meta, 1)
  const over  = Math.max(Math.min(data.total / data.meta - 1, 1), 0)
  const R = 44
  const C = 2 * Math.PI * R
  const paceAngle = Math.min(data.elapsed, 1) * 360 - 90
  const rad = (a: number) => (a * Math.PI) / 180
  const ahead = data.total - data.expected

  return (
    <div className={`rm-ring ${pulse ? 'rm-ring--pulse' : ''}`}>
      <svg viewBox="0 0 100 100">
        <defs>
          <linearGradient id="rmRingGrad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%"   stopColor="#F5A623" />
            <stop offset="55%"  stopColor="#E88B0C" />
            <stop offset="100%" stopColor="#FF5E3A" />
          </linearGradient>
        </defs>
        {/* pista + hitos cada 10% */}
        <circle cx="50" cy="50" r={R} className="rm-ring-track" />
        {Array.from({ length: 10 }).map((_, i) => {
          const a = rad(i * 36 - 90)
          return (
            <line key={i}
              x1={50 + Math.cos(a) * (R - 5.5)} y1={50 + Math.sin(a) * (R - 5.5)}
              x2={50 + Math.cos(a) * (R - 4)}   y2={50 + Math.sin(a) * (R - 4)}
              className="rm-ring-tick" />
          )
        })}
        <circle cx="50" cy="50" r={R} className="rm-ring-fill"
          stroke="url(#rmRingGrad)"
          strokeDasharray={`${C * p} ${C}`} transform="rotate(-90 50 50)" />
        {over > 0 && (
          <circle cx="50" cy="50" r={R} className="rm-ring-over"
            strokeDasharray={`${C * over} ${C}`} transform="rotate(-90 50 50)" />
        )}
        {/* cometa que da vueltas sobre lo logrado */}
        {p > 0.02 && (
          <circle cx="50" cy="50" r={R} className="rm-ring-comet"
            strokeDasharray={`2 ${C}`} transform="rotate(-90 50 50)"
            style={{ ['--rm-len' as string]: `${C * p}` }} />
        )}
        {/* marca de ritmo esperado */}
        {data.elapsed > 0 && data.elapsed < 1 && (
          <g className="rm-ring-pace">
            <line
              x1={50 + Math.cos(rad(paceAngle)) * (R - 7)} y1={50 + Math.sin(rad(paceAngle)) * (R - 7)}
              x2={50 + Math.cos(rad(paceAngle)) * (R + 6)} y2={50 + Math.sin(rad(paceAngle)) * (R + 6)} />
            <circle cx={50 + Math.cos(rad(paceAngle)) * (R + 6)} cy={50 + Math.sin(rad(paceAngle)) * (R + 6)} r="1.4" />
          </g>
        )}
      </svg>
      <div className="rm-ring-center">
        <div className="rm-ring-label">PUNTOS 2027</div>
        <div className="rm-ring-num">{fmt(total)}</div>
        <div className="rm-ring-meta">de <b>{data.meta.toLocaleString('en-US')}</b> · {pct(data.total / data.meta)}</div>
        {data.elapsed > 0 && (
          <div className={`rm-chip ${ahead >= 0 ? 'rm-chip--up' : 'rm-chip--down'}`}>
            {ahead >= 0 ? '▲' : '▼'} {fmt(Math.abs(ahead))} pts {ahead >= 0 ? 'adelantados' : 'por debajo del ritmo'}
          </div>
        )}
      </div>
    </div>
  )
}

// ── Stats que rotan bajo el anillo ────────────────────────────────────────────

function RotatingStat({ data }: { data: RegionResponse }) {
  const [i, setI] = useState(0)
  const endDate   = new Date(`${data.end}T12:00:00Z`)
  const todayDate = new Date(`${data.today}T12:00:00Z`)
  const startDate = new Date(`${data.start}T12:00:00Z`)
  const from      = todayDate < startDate ? startDate : todayDate
  const daysLeft  = Math.max(1, Math.round((endDate.getTime() - from.getTime()) / 86_400_000) + 1)
  const missing   = Math.max(0, data.meta - data.total)
  const perDay    = missing / daysLeft
  const perWeek   = perDay * 7

  const stats = [
    { k: 'Faltan',            v: `${fmt(missing)} pts` },
    { k: 'Ritmo necesario',   v: `${perWeek.toFixed(1)} pts / semana` },
    { k: 'Por vendedor',      v: data.activos ? `${(perWeek / data.activos).toFixed(2)} pts / semana` : '—' },
    { k: 'Proyección al 31 dic', v: data.elapsed > 0.02 ? `${fmt(data.projection)} pts` : '—' },
    { k: 'Días restantes',    v: `${daysLeft}` },
  ]
  useEffect(() => {
    const id = setInterval(() => setI(x => (x + 1) % stats.length), 5000)
    return () => clearInterval(id)
  }, [stats.length])
  const s = stats[i]
  return (
    <div className="rm-rot">
      <div key={i} className="rm-rot-inner">
        <span className="rm-rot-k">{s.k}</span>
        <span className="rm-rot-v">{s.v}</span>
      </div>
    </div>
  )
}

function MiniStat({ label, value }: { label: string; value: number }) {
  const v = useCountUp(value, 1200)
  return (
    <div className="rm-mini">
      <div className="rm-mini-v">{fmt(v)}</div>
      <div className="rm-mini-k">{label}</div>
    </div>
  )
}

// ── Carrera de equipos ────────────────────────────────────────────────────────

function Race({ teams, elapsed, colors, focus, onPick }: {
  teams: RegionTeam[]
  elapsed: number
  colors: Record<string, string>
  focus: string | null
  onPick: (id: string) => void
}) {
  const laneH = 100 / Math.max(teams.length, 1)
  return (
    <div className="rm-race">
      {elapsed > 0 && elapsed < 1 && (
        <div className="rm-race-pace" style={{ left: `calc(var(--rm-lane-x) + (100% - var(--rm-lane-x) - var(--rm-lane-r) - 1.4vw) * ${elapsed})` }}>
          <span>RITMO</span>
        </div>
      )}
      {teams.map((t, i) => {
        const w = Math.min(t.pct, 1)
        const c = colors[t.gerenteId]
        return (
          <div key={t.gerenteId}
            className={`rm-lane ${focus === t.gerenteId ? 'rm-lane--focus' : ''}`}
            style={{ top: `${i * laneH}%`, height: `${laneH}%`, ['--c' as string]: c }}
            onClick={() => onPick(t.gerenteId)}>
            <div className="rm-lane-pos">{i + 1}</div>
            <div className="rm-lane-info">
              <div className="rm-lane-name">{t.gerente}</div>
              <div className="rm-lane-sub">{t.activos} activos · meta {fmt(t.meta)}</div>
            </div>
            <div className="rm-lane-track">
              <div className="rm-lane-bar" style={{ width: `${w * 100}%` }}>
                <div className="rm-lane-runner" style={{ animationDelay: `${-i * 0.37}s` }}>{initials(t.gerente)}</div>
              </div>
              <div className="rm-lane-flag">🏁</div>
            </div>
            <div className="rm-lane-score">
              <div className="rm-lane-pts">{fmt(t.points)}</div>
              <div className={`rm-lane-vs ${t.vsPace >= 0 ? 'up' : 'down'}`}>{pct(t.pct)}{t.pointsToday > 0 ? ` · +${fmt(t.pointsToday)} hoy` : ''}</div>
            </div>
          </div>
        )
      })}
    </div>
  )
}

// ── Gráfica de ritmo ──────────────────────────────────────────────────────────

function PaceChart({ data }: { data: RegionResponse }) {
  const W = 600, H = 200, PL = 8, PR = 8, PT = 12, PB = 20
  const yearDays = Math.round((Date.parse(`${data.end}T12:00:00Z`) - Date.parse(`${data.start}T12:00:00Z`)) / 86_400_000) + 1
  const yMax = Math.max(data.meta, data.total) * 1.08
  const x = (d: number) => PL + (d / yearDays) * (W - PL - PR)
  const y = (v: number) => H - PB - (v / yMax) * (H - PT - PB)

  const pts = data.daily.map((d, i) => `${x(i + 1).toFixed(1)},${y(d.cum).toFixed(1)}`)
  const line = pts.length ? `M${x(0)},${y(0)} L${pts.join(' L')}` : ''
  const area = pts.length ? `${line} L${x(data.daily.length).toFixed(1)},${y(0)} L${x(0)},${y(0)} Z` : ''
  const lastX = x(data.daily.length)
  const lastY = y(data.daily.at(-1)?.cum ?? 0)
  const projY = y(Math.min(data.projection, yMax))

  const months = ['E', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D']
  return (
    <div className="rm-chart">
      <div className="rm-panel-title">RITMO DEL AÑO <span>real vs. meta</span></div>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none">
        <defs>
          <linearGradient id="rmArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#E88B0C" stopOpacity="0.45" />
            <stop offset="100%" stopColor="#E88B0C" stopOpacity="0" />
          </linearGradient>
        </defs>
        {months.map((m, i) => (
          <g key={i}>
            <line x1={x((i * yearDays) / 12)} x2={x((i * yearDays) / 12)} y1={PT} y2={H - PB} className="rm-grid" />
            <text x={x(((i + 0.5) * yearDays) / 12)} y={H - 5} className="rm-axis">{m}</text>
          </g>
        ))}
        <line x1={x(0)} y1={y(data.meta)} x2={x(yearDays)} y2={y(data.meta)} className="rm-goal-line" />
        <line x1={x(0)} y1={y(0)} x2={x(yearDays)} y2={y(data.meta)} className="rm-ideal" />
        {data.elapsed > 0.02 && data.elapsed < 1 && (
          <line x1={lastX} y1={lastY} x2={x(yearDays)} y2={projY} className="rm-proj" />
        )}
        {area && <path d={area} fill="url(#rmArea)" className="rm-area" />}
        {line && (
          <g key={data.computedAt}>
            <clipPath id="rmReveal">
              <rect x="0" y="0" width="0" height={H}>
                <animate attributeName="width" from="0" to={W} dur="2.8s" fill="freeze" calcMode="spline" keyTimes="0;1" keySplines=".4 0 .2 1" />
              </rect>
            </clipPath>
            <path d={line} className="rm-actual" clipPath="url(#rmReveal)" />
          </g>
        )}
        {pts.length > 0 && (
          <g>
            <circle cx={lastX} cy={lastY} r="9" className="rm-dot-halo" />
            <circle cx={lastX} cy={lastY} r="4" className="rm-dot" />
          </g>
        )}
      </svg>
      <div className="rm-chart-legend">
        <span><i className="l-real" />Real</span>
        <span><i className="l-ideal" />Ritmo meta</span>
        <span><i className="l-proj" />Proyección</span>
      </div>
    </div>
  )
}

// ── Spotlight del equipo ──────────────────────────────────────────────────────

function Spotlight({ team, color, rank, progressKey, rotating }: {
  team: RegionTeam; color: string; rank: number; progressKey: string; rotating: boolean
}) {
  const pts  = useCountUp(team.points, 1200)
  const top  = team.sellers.slice(0, 7)
  const best = Math.max(...top.map(s => s.points), 1)
  return (
    <div className="rm-spot" style={{ ['--c' as string]: color }}>
      <div className="rm-spot-timer">
        {rotating && <div key={progressKey} className="rm-spot-timer-bar" style={{ animationDuration: `${ROTATE_MS}ms` }} />}
      </div>
      <div key={team.gerenteId} className="rm-spot-body">
        <div className="rm-panel-title">EQUIPO DESTACADO <span>#{rank}</span></div>
        <div className="rm-spot-head">
          <div className="rm-spot-avatar">{initials(team.gerente)}</div>
          <div>
            <div className="rm-spot-name">{team.gerente}</div>
            <div className="rm-spot-sub">{team.activos} vendedores activos</div>
          </div>
        </div>
        <div className="rm-spot-score">
          <span className="rm-spot-pts">{fmt(pts)}</span>
          <span className="rm-spot-meta">/ {fmt(team.meta)} pts</span>
        </div>
        <div className="rm-spot-bar"><div style={{ width: `${Math.min(team.pct, 1) * 100}%` }} /></div>
        <div className="rm-spot-kpis">
          <div><b>{fmt(team.pointsToday)}</b><span>hoy</span></div>
          <div><b>{fmt(team.pointsWeek)}</b><span>semana</span></div>
          <div className={team.vsPace >= 0 ? 'up' : 'down'}><b>{team.vsPace >= 0 ? '+' : '−'}{fmt(Math.abs(team.vsPace))}</b><span>vs ritmo</span></div>
        </div>
        <div className="rm-spot-list">
          {top.length === 0 && <div className="rm-empty">Todavía sin ventas — ¡el primero se lleva la gloria!</div>}
          {top.map((s, i) => (
            <div key={s.zohoId} className="rm-seller" style={{ animationDelay: `${i * 90}ms` }}>
              <span className="rm-seller-pos">{i === 0 && s.points > 0 ? '👑' : i + 1}</span>
              <span className="rm-seller-name">{s.name}</span>
              <span className="rm-seller-bar"><i style={{ width: `${(s.points / best) * 100}%`, animationDelay: `${300 + i * 90}ms` }} /></span>
              <span className="rm-seller-pts">{fmt(s.points)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

// ── Ticker de ventas ──────────────────────────────────────────────────────────

function Ticker({ sales, today }: { sales: RegionSale[]; today: string }) {
  const items = sales.length
    ? sales.map(s => (
        <span key={s.id} className="rm-tick">
          <span className="rm-tick-emoji">{EMOJI[s.product] ?? '⚡'}</span>
          <b>{s.seller}</b> · {s.product} · <span className="rm-tick-pts">+{fmt(s.points)} pt</span>
          <span className="rm-tick-team">Equipo {s.team}</span>
          <span className="rm-tick-day">{dayLabel(s.date, today)}</span>
        </span>
      ))
    : [<span key="empty" className="rm-tick">⚡ <b>¡A vender!</b> La primera venta de 2027 abre el marcador de la región</span>]
  const dur = Math.max(30, items.length * 7)
  return (
    <div className="rm-ticker">
      <div className="rm-ticker-label"><span className="rm-live-dot" />ÚLTIMAS VENTAS</div>
      <div className="rm-ticker-viewport">
        <div className="rm-ticker-track" style={{ animationDuration: `${dur}s` }}>
          <div className="rm-ticker-group">{items}</div>
          <div className="rm-ticker-group" aria-hidden>{items}</div>
        </div>
      </div>
    </div>
  )
}

// ── Celebración ───────────────────────────────────────────────────────────────

function Celebration({ sales, gained }: { sales: RegionSale[]; gained: number }) {
  const colors = ['#F5A623', '#E88B0C', '#2196F3', '#22D3EE', '#ffffff', '#34D399']
  return (
    <div className="rm-celebrate">
      <div className="rm-confetti" aria-hidden>
        {Array.from({ length: 90 }).map((_, i) => (
          <i key={i} style={{
            left:              `${rnd(i, 7) * 100}%`,
            background:        colors[i % colors.length],
            animationDelay:    `${rnd(i, 8) * 1.2}s`,
            animationDuration: `${2.6 + rnd(i, 9) * 2}s`,
            ['--rm-x' as string]: `${(rnd(i, 10) - 0.5) * 30}vw`,
            ['--rm-r' as string]: `${rnd(i, 11) * 1080}deg`,
          }} />
        ))}
      </div>
      <div className="rm-toast">
        <div className="rm-toast-title">¡NUEVA VENTA!</div>
        <div className="rm-toast-pts">+{fmt(gained)} {gained === 1 ? 'pt' : 'pts'}</div>
        {sales.slice(0, 3).map(s => (
          <div key={s.id} className="rm-toast-line">{EMOJI[s.product] ?? '⚡'} <b>{s.seller}</b> · {s.product} · Equipo {s.team}</div>
        ))}
      </div>
    </div>
  )
}

// ── Cuenta regresiva (antes del 1 ene) ────────────────────────────────────────

function Countdown({ start, now }: { start: string; now: Date }) {
  // Medianoche en Puerto Rico (UTC−4).
  const target = Date.parse(`${start}T04:00:00Z`)
  const ms = Math.max(0, target - now.getTime())
  const d = Math.floor(ms / 86_400_000)
  const h = Math.floor(ms / 3_600_000) % 24
  const m = Math.floor(ms / 60_000) % 60
  const s = Math.floor(ms / 1000) % 60
  const p = (n: number) => String(n).padStart(2, '0')
  return (
    <div className="rm-countdown">
      <span>ARRANCA EN</span>
      <b>{d}<small>d</small> {p(h)}<small>h</small> {p(m)}<small>m</small> {p(s)}<small>s</small></b>
    </div>
  )
}

// ── Principal ─────────────────────────────────────────────────────────────────

export default function RegionMayaguezClient() {
  const [data, setData]       = useState<RegionResponse | null>(null)
  const [error, setError]     = useState<string | null>(null)
  const [spot, setSpot]       = useState(0)
  const [spotTick, setTick]   = useState(0)
  const [pinnedUntil, setPin] = useState(0)
  const [celebrate, setCeleb] = useState<{ sales: RegionSale[]; gained: number; key: number } | null>(null)
  const [pulse, setPulse]     = useState(false)
  const [idle, setIdle]       = useState(false)
  const [mounted, setMounted] = useState(false)
  const prev = useRef<RegionResponse | null>(null)
  const now  = useNow()

  useEffect(() => setMounted(true), [])

  // Polling. Si un poll falla, se queda con los últimos datos.
  useEffect(() => {
    let alive = true
    const demo = new URLSearchParams(window.location.search).has('celebrar')
    const load = async () => {
      try {
        const r = await fetch('/api/region-mayaguez', { cache: 'no-store' })
        const j = await r.json()
        if (!r.ok || j.error) throw new Error(j.error ?? `HTTP ${r.status}`)
        if (!alive) return
        const d = j as RegionResponse
        const old = prev.current
        if ((old && d.total > old.total) || (!old && demo && d.recent.length)) {
          const seen = new Set(old?.recent.map(s => s.id) ?? [])
          const fresh = old ? d.recent.filter(s => !seen.has(s.id)) : d.recent.slice(0, 1)
          const gained = old ? d.total - old.total : fresh[0]?.points ?? 1
          setCeleb({ sales: fresh, gained, key: Date.now() })
          setPulse(true)
          setTimeout(() => setPulse(false), 2500)
          setTimeout(() => setCeleb(null), 7000)
        }
        prev.current = d
        setData(d)
        setError(null)
      } catch (e) {
        if (alive) setError(String(e))
      }
    }
    load()
    const poll   = setInterval(load, POLL_MS)
    const reload = setTimeout(() => window.location.reload(), RELOAD_MS)
    return () => { alive = false; clearInterval(poll); clearTimeout(reload) }
  }, [])

  // Rotación del equipo destacado.
  const teamCount = data?.teams.length ?? 0
  useEffect(() => {
    if (!teamCount) return
    const id = setInterval(() => {
      if (Date.now() < pinnedUntil) return
      setSpot(s => (s + 1) % teamCount)
      setTick(t => t + 1)
    }, ROTATE_MS)
    return () => clearInterval(id)
  }, [teamCount, pinnedUntil])

  // Esconde el cursor cuando nadie mueve el mouse (TV).
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>
    const wake = () => { setIdle(false); clearTimeout(t); t = setTimeout(() => setIdle(true), 3000) }
    wake()
    window.addEventListener('mousemove', wake)
    return () => { window.removeEventListener('mousemove', wake); clearTimeout(t) }
  }, [])

  // Colores fijos por gerente (no cambian cuando se reordena la carrera).
  const colors = useMemo(() => {
    const ids = [...(data?.teams.map(t => t.gerenteId) ?? [])].sort()
    return Object.fromEntries(ids.map((id, i) => [id, TEAM_COLORS[i % TEAM_COLORS.length]]))
  }, [data?.teams])

  const pick = (id: string) => {
    if (!data) return
    const i = data.teams.findIndex(t => t.gerenteId === id)
    if (i < 0) return
    setSpot(i)
    setTick(t => t + 1)
    setPin(Date.now() + PIN_MS)
  }

  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else document.documentElement.requestFullscreen?.()
  }

  const team    = data?.teams[spot % Math.max(teamCount, 1)]
  const updated = data ? Math.max(0, Math.round((now.getTime() - Date.parse(data.computedAt)) / 1000)) : 0
  const notYet  = data ? data.today < data.start : false

  // El reloj depende de la hora del navegador: no se pinta en el server (evita
  // el desajuste de hidratación).
  if (!mounted) return <div style={{ position: 'fixed', inset: 0, background: '#040826' }} />

  return (
    <div className={`rm-root ${idle ? 'rm-idle' : ''}`}>
      <style>{CSS}</style>
      <div className="rm-bg" aria-hidden><i /><i /><i /></div>
      <Particles />

      {/* ── Encabezado ── */}
      <header className="rm-header">
        <div className="rm-brand">
          <div className="rm-brand-mark">W</div>
          <div>
            <div className="rm-brand-top">WINDMAR · REGIÓN</div>
            <div className="rm-brand-title">MAYAGÜEZ <span>META 2027</span></div>
          </div>
        </div>
        {data && notYet && <Countdown start={data.start} now={now} />}
        <div className="rm-header-right">
          {data?.etl?.stale && <div className="rm-warn">⚠ Carga de ventas atrasada</div>}
          {error && data && <div className="rm-warn">Reconectando…</div>}
          <div className="rm-live"><span className="rm-live-dot" />EN VIVO</div>
          <div className="rm-clock">
            {now.toLocaleTimeString('es-PR', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Puerto_Rico' })}
            <span>{now.toLocaleDateString('es-PR', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'America/Puerto_Rico' })}</span>
          </div>
          <button className="rm-fs" onClick={fullscreen} title="Pantalla completa">⛶</button>
        </div>
      </header>

      {!data ? (
        <div className="rm-loading">
          {error ? <>No se pudo cargar la data<br /><small>{error}</small></> : <><div className="rm-spinner" />Cargando la región…</>}
        </div>
      ) : (
        <main className="rm-main">
          {/* ── Columna izquierda: anillo ── */}
          <section className="rm-panel rm-hero">
            <Ring data={data} pulse={pulse} />
            <RotatingStat data={data} />
            <div className="rm-minis">
              <MiniStat label="HOY" value={data.pointsToday} />
              <MiniStat label="SEMANA" value={data.pointsWeek} />
              <MiniStat label="MES" value={data.pointsMonth} />
              <MiniStat label="VENTAS" value={data.sales} />
            </div>
          </section>

          {/* ── Centro: carrera + ritmo ── */}
          <section className="rm-center">
            <div className="rm-panel rm-race-panel">
              <div className="rm-panel-title">CARRERA DE EQUIPOS <span>% de la meta de cada equipo</span></div>
              <Race teams={data.teams} elapsed={data.elapsed} colors={colors}
                focus={team?.gerenteId ?? null} onPick={pick} />
            </div>
            <div className="rm-panel rm-chart-panel">
              <PaceChart data={data} />
            </div>
          </section>

          {/* ── Derecha: spotlight ── */}
          <section className="rm-panel rm-spot-panel">
            {team && (
              <Spotlight team={team} color={colors[team.gerenteId]} rank={(spot % teamCount) + 1}
                progressKey={`${spotTick}`} rotating={Date.now() >= pinnedUntil} />
            )}
          </section>
        </main>
      )}

      {data && <Ticker sales={data.recent} today={data.today} />}

      <div className="rm-updated">Actualizado hace {updated < 60 ? `${updated}s` : `${Math.floor(updated / 60)} min`} · Meta repartida entre {data?.activos ?? '—'} vendedores activos</div>

      {celebrate && <Celebration key={celebrate.key} sales={celebrate.sales} gained={celebrate.gained} />}
    </div>
  )
}

// ── Estilos ───────────────────────────────────────────────────────────────────
// Todo en vh/vw para que escale igual en cualquier TV 16:9.

const CSS = `
.rm-root {
  --bg: #040826; --panel: rgba(255,255,255,0.045); --line: rgba(255,255,255,0.09);
  --txt: #EEF2FF; --mute: #8C96C3; --orange: #E88B0C; --gold: #F5A623; --sky: #2196F3;
  --up: #34D399; --down: #F87171;
  position: fixed; inset: 0; overflow: hidden; background: var(--bg); color: var(--txt);
  font-family: var(--font-body); display: grid;
  grid-template-rows: 9vh minmax(0, 1fr) 7vh 2.6vh;
  padding: 1.6vh 1.6vw 0.6vh; gap: 1.4vh; box-sizing: border-box;
}
.rm-root *, .rm-root *::before, .rm-root *::after { box-sizing: border-box; }
.rm-idle, .rm-idle * { cursor: none !important; }

/* fondo vivo */
.rm-bg { position: absolute; inset: 0; z-index: 0; overflow: hidden; }
.rm-bg i { position: absolute; border-radius: 50%; filter: blur(9vh); opacity: .55; }
.rm-bg i:nth-child(1) { width: 60vw; height: 60vw; background: radial-gradient(circle, #13207a 0%, transparent 65%); left: -15vw; top: -25vw; animation: rmBlob1 38s ease-in-out infinite alternate; }
.rm-bg i:nth-child(2) { width: 50vw; height: 50vw; background: radial-gradient(circle, rgba(232,139,12,.35) 0%, transparent 65%); right: -15vw; bottom: -25vw; animation: rmBlob2 46s ease-in-out infinite alternate; }
.rm-bg i:nth-child(3) { width: 40vw; height: 40vw; background: radial-gradient(circle, rgba(33,150,243,.28) 0%, transparent 65%); left: 35vw; top: 30vh; animation: rmBlob3 52s ease-in-out infinite alternate; }
@keyframes rmBlob1 { to { transform: translate(18vw, 22vh) scale(1.15); } }
@keyframes rmBlob2 { to { transform: translate(-22vw, -18vh) scale(1.2); } }
@keyframes rmBlob3 { to { transform: translate(-20vw, -15vh) scale(.85); } }
.rm-particles { position: absolute; inset: 0; z-index: 0; pointer-events: none; }
.rm-particles span { position: absolute; bottom: -2vh; border-radius: 50%; background: #FFD08A; box-shadow: 0 0 8px #F5A623; animation-name: rmFloat; animation-timing-function: linear; animation-iteration-count: infinite; }
@keyframes rmFloat { from { transform: translate(0, 0); } 50% { transform: translate(2vw, -55vh); } to { transform: translate(-1vw, -110vh); } }

.rm-header, .rm-main, .rm-ticker, .rm-updated, .rm-loading { position: relative; z-index: 1; }

/* encabezado */
.rm-header { display: flex; align-items: center; justify-content: space-between; gap: 2vw; }
.rm-brand { display: flex; align-items: center; gap: 1vw; }
.rm-brand-mark { width: 7vh; height: 7vh; border-radius: 1.6vh; display: grid; place-items: center; font-family: var(--font-bebas); font-size: 5vh; color: #fff; background: linear-gradient(135deg, var(--gold), var(--orange)); box-shadow: 0 0 3vh rgba(232,139,12,.5); animation: rmGlow 3s ease-in-out infinite; }
@keyframes rmGlow { 50% { box-shadow: 0 0 5vh rgba(232,139,12,.85); } }
.rm-brand-top { font-family: var(--font-cond); font-weight: 700; letter-spacing: .3em; color: var(--mute); font-size: 1.7vh; }
.rm-brand-title { font-family: var(--font-bebas); font-size: 5.6vh; line-height: 1; letter-spacing: .04em; }
.rm-brand-title span { font-size: .55em; color: var(--gold); margin-left: .6vw; letter-spacing: .12em; }
.rm-header-right { display: flex; align-items: center; gap: 1.4vw; }
.rm-live { display: flex; align-items: center; gap: .6vw; font-family: var(--font-cond); font-weight: 800; letter-spacing: .25em; font-size: 2vh; color: #fff; padding: .8vh 1vw; border-radius: 99px; background: rgba(248,113,113,.15); border: 1px solid rgba(248,113,113,.4); }
.rm-live-dot { width: 1.2vh; height: 1.2vh; border-radius: 50%; background: #FF4D4D; box-shadow: 0 0 0 0 rgba(255,77,77,.7); animation: rmLive 1.6s infinite; display: inline-block; }
@keyframes rmLive { 70% { box-shadow: 0 0 0 1.2vh rgba(255,77,77,0); } 100% { box-shadow: 0 0 0 0 rgba(255,77,77,0); } }
.rm-clock { font-family: var(--font-bebas); font-size: 4.6vh; line-height: 1; text-align: right; }
.rm-clock span { display: block; font-family: var(--font-cond); font-size: 1.6vh; color: var(--mute); letter-spacing: .08em; text-transform: capitalize; }
.rm-warn { font-family: var(--font-cond); font-weight: 700; font-size: 1.8vh; color: #FFD08A; background: rgba(245,166,35,.12); border: 1px solid rgba(245,166,35,.4); padding: .6vh .8vw; border-radius: 1vh; }
.rm-fs { background: none; border: 1px solid var(--line); color: var(--mute); font-size: 2.4vh; border-radius: 1vh; padding: .3vh .6vw; cursor: pointer; }
.rm-countdown { font-family: var(--font-cond); text-align: center; padding: .6vh 1.6vw; border-radius: 1.4vh; background: rgba(245,166,35,.12); border: 1px solid rgba(245,166,35,.45); }
.rm-countdown span { display: block; letter-spacing: .35em; font-weight: 700; font-size: 1.6vh; color: var(--gold); }
.rm-countdown b { font-family: var(--font-bebas); font-size: 4.4vh; font-weight: 400; letter-spacing: .05em; }
.rm-countdown small { font-size: .5em; color: var(--mute); margin-left: .15em; }

/* layout */
.rm-main { display: grid; grid-template-columns: 1fr 1.45fr 1fr; gap: 1.4vw; min-height: 0; }
.rm-center { display: grid; grid-template-rows: 1.25fr 1fr; gap: 1.4vh; min-height: 0; }
.rm-panel { background: var(--panel); border: 1px solid var(--line); border-radius: 2vh; backdrop-filter: blur(6px); padding: 1.8vh 1.2vw; min-height: 0; overflow: hidden; position: relative; }
.rm-panel-title { font-family: var(--font-cond); font-weight: 800; letter-spacing: .22em; font-size: 1.7vh; color: var(--mute); margin-bottom: 1vh; }
.rm-panel-title span { letter-spacing: .05em; font-weight: 600; margin-left: .5vw; color: rgba(140,150,195,.7); }

/* hero */
.rm-hero { display: flex; flex-direction: column; align-items: center; justify-content: space-between; gap: 1vh; }
.rm-ring { position: relative; width: min(100%, 44vh); aspect-ratio: 1; flex: 0 0 auto; }
.rm-ring svg { width: 100%; height: 100%; overflow: visible; }
.rm-ring-track { fill: none; stroke: rgba(255,255,255,.07); stroke-width: 7; }
.rm-ring-tick { stroke: rgba(255,255,255,.25); stroke-width: .5; }
.rm-ring-fill { fill: none; stroke-width: 7; stroke-linecap: round; transition: stroke-dasharray 2.2s cubic-bezier(.2,.8,.2,1); filter: drop-shadow(0 0 2px rgba(232,139,12,.9)); }
.rm-ring-over { fill: none; stroke: #fff; stroke-width: 2.5; stroke-linecap: round; opacity: .8; transition: stroke-dasharray 2.2s; }
.rm-ring-comet { fill: none; stroke: #fff; stroke-width: 7.5; stroke-linecap: round; filter: drop-shadow(0 0 3px #fff); animation: rmComet 4s cubic-bezier(.5,0,.5,1) infinite; }
@keyframes rmComet { from { stroke-dashoffset: 0; opacity: 0; } 10% { opacity: 1; } 90% { opacity: 1; } to { stroke-dashoffset: calc(-1 * var(--rm-len)); opacity: 0; } }
.rm-ring-pace line { stroke: var(--sky); stroke-width: 1.2; stroke-linecap: round; }
.rm-ring-pace circle { fill: var(--sky); animation: rmBlink 1.4s ease-in-out infinite; }
@keyframes rmBlink { 50% { opacity: .25; } }
.rm-ring--pulse { animation: rmPulse 1.2s ease-out 2; }
@keyframes rmPulse { 30% { transform: scale(1.06); filter: brightness(1.5); } }
.rm-ring-center { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; }
.rm-ring-label { font-family: var(--font-cond); font-weight: 800; letter-spacing: .3em; font-size: 1.6vh; color: var(--mute); }
.rm-ring-num { font-family: var(--font-bebas); font-size: 12vh; line-height: .95; background: linear-gradient(180deg, #fff 30%, #FFD08A); -webkit-background-clip: text; background-clip: text; color: transparent; }
.rm-ring-meta { font-family: var(--font-cond); font-size: 2.2vh; color: var(--mute); }
.rm-ring-meta b { color: #fff; }
.rm-chip { margin-top: 1vh; font-family: var(--font-cond); font-weight: 700; font-size: 1.7vh; padding: .5vh .8vw; border-radius: 99px; }
.rm-chip--up { color: var(--up); background: rgba(52,211,153,.12); border: 1px solid rgba(52,211,153,.35); }
.rm-chip--down { color: #FCA5A5; background: rgba(248,113,113,.1); border: 1px solid rgba(248,113,113,.3); }

.rm-rot { width: 100%; height: 7vh; overflow: hidden; text-align: center; border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); display: grid; place-items: center; }
.rm-rot-inner { animation: rmSlideUp .6s cubic-bezier(.2,.8,.2,1); display: flex; flex-direction: column; }
@keyframes rmSlideUp { from { transform: translateY(100%); opacity: 0; } }
.rm-rot-k { font-family: var(--font-cond); letter-spacing: .25em; font-weight: 700; font-size: 1.5vh; color: var(--mute); text-transform: uppercase; }
.rm-rot-v { font-family: var(--font-bebas); font-size: 3.8vh; color: var(--gold); letter-spacing: .03em; }

.rm-minis { display: grid; grid-template-columns: repeat(4, 1fr); gap: .6vw; width: 100%; }
.rm-mini { text-align: center; background: rgba(255,255,255,.04); border-radius: 1.2vh; padding: 1vh 0; }
.rm-mini-v { font-family: var(--font-bebas); font-size: 4vh; line-height: 1; }
.rm-mini-k { font-family: var(--font-cond); font-weight: 700; font-size: 1.3vh; letter-spacing: .2em; color: var(--mute); }

/* carrera */
.rm-race-panel { display: flex; flex-direction: column; }
.rm-race { --rm-lane-x: 27%; --rm-lane-r: 12%; position: relative; flex: 1; min-height: 0; }
.rm-race-pace { position: absolute; top: -.5vh; bottom: 0; width: 0; border-left: 2px dashed rgba(33,150,243,.7); z-index: 2; pointer-events: none; transition: left 2s; }
.rm-race-pace span { position: absolute; top: -1.8vh; left: 0; transform: translateX(-50%); font-family: var(--font-cond); font-weight: 800; font-size: 1.2vh; letter-spacing: .2em; color: var(--sky); }
.rm-lane { position: absolute; left: 0; right: 0; display: grid; grid-template-columns: 3vh calc(var(--rm-lane-x) - 3vh) 1fr var(--rm-lane-r); align-items: center; transition: top 1.4s cubic-bezier(.2,.8,.2,1); cursor: pointer; border-radius: 1.2vh; }
.rm-lane--focus { background: linear-gradient(90deg, color-mix(in srgb, var(--c) 18%, transparent), transparent 70%); }
.rm-lane-pos { font-family: var(--font-bebas); font-size: 3vh; color: var(--c); text-align: center; }
.rm-lane-info { padding-left: .5vw; min-width: 0; }
.rm-lane-name { font-family: var(--font-cond); font-weight: 800; font-size: 2.2vh; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rm-lane-sub { font-family: var(--font-cond); font-size: 1.4vh; color: var(--mute); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rm-lane-track { position: relative; height: 3.4vh; background: rgba(255,255,255,.06); border-radius: 99px; margin-right: 1.4vw; }
.rm-lane-bar { position: relative; height: 100%; min-width: 3.4vh; border-radius: 99px; background: repeating-linear-gradient(115deg, var(--c) 0 1.4vh, color-mix(in srgb, var(--c) 70%, #000) 1.4vh 2.8vh); background-size: 200% 100%; animation: rmStripes 1.6s linear infinite; transition: width 2.2s cubic-bezier(.2,.8,.2,1); box-shadow: 0 0 2vh color-mix(in srgb, var(--c) 55%, transparent); }
@keyframes rmStripes { to { background-position: -3.06vh 0; } }
.rm-lane-runner { position: absolute; right: -2.4vh; top: 50%; width: 4.8vh; height: 4.8vh; margin-top: -2.4vh; border-radius: 50%; background: #0b1240; border: .35vh solid var(--c); display: grid; place-items: center; font-family: var(--font-cond); font-weight: 800; font-size: 1.7vh; color: #fff; box-shadow: 0 0 1.6vh var(--c); animation: rmBob .9s ease-in-out infinite; }
@keyframes rmBob { 50% { transform: translateY(-.6vh) rotate(-4deg); } }
.rm-lane-flag { position: absolute; right: -1.2vw; top: 50%; transform: translateY(-50%); font-size: 2.2vh; }
.rm-lane-score { text-align: right; }
.rm-lane-pts { font-family: var(--font-bebas); font-size: 3.6vh; line-height: 1; }
.rm-lane-vs { font-family: var(--font-cond); font-weight: 700; font-size: 1.5vh; }
.rm-lane-vs.up { color: var(--up); } .rm-lane-vs.down { color: #FCA5A5; }

/* gráfica */
.rm-chart-panel { display: flex; }
.rm-chart { display: flex; flex-direction: column; width: 100%; min-height: 0; }
.rm-chart svg { flex: 1; width: 100%; min-height: 0; }
.rm-grid { stroke: rgba(255,255,255,.05); stroke-width: 1; vector-effect: non-scaling-stroke; }
.rm-axis { fill: var(--mute); font-size: 11px; text-anchor: middle; font-family: var(--font-cond); }
.rm-goal-line { stroke: rgba(245,166,35,.35); stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.rm-ideal { stroke: var(--sky); stroke-width: 2; stroke-dasharray: 6 5; vector-effect: non-scaling-stroke; opacity: .8; animation: rmDash 3s linear infinite; }
@keyframes rmDash { to { stroke-dashoffset: -22; } }
.rm-proj { stroke: rgba(255,255,255,.45); stroke-width: 1.5; stroke-dasharray: 2 5; vector-effect: non-scaling-stroke; }
.rm-actual { fill: none; stroke: var(--orange); stroke-width: 3; vector-effect: non-scaling-stroke; stroke-linejoin: round; filter: drop-shadow(0 0 4px rgba(232,139,12,.8)); }
@keyframes rmDraw { to { stroke-dashoffset: 0; } }
.rm-area { opacity: 0; animation: rmFade 1.5s 1.2s forwards; }
@keyframes rmFade { to { opacity: 1; } }
.rm-dot { fill: #fff; }
.rm-dot-halo { fill: rgba(232,139,12,.5); transform-box: fill-box; transform-origin: center; animation: rmHalo 1.8s ease-out infinite; }
@keyframes rmHalo { from { transform: scale(.4); opacity: 1; } to { transform: scale(2.2); opacity: 0; } }
.rm-chart-legend { display: flex; gap: 1.4vw; font-family: var(--font-cond); font-size: 1.4vh; color: var(--mute); margin-top: .4vh; }
.rm-chart-legend i { display: inline-block; width: 1.8vw; height: 0; vertical-align: middle; margin-right: .4vw; border-top: 3px solid; }
.l-real { border-color: var(--orange) !important; } .l-ideal { border-color: var(--sky) !important; border-top-style: dashed !important; } .l-proj { border-color: rgba(255,255,255,.5) !important; border-top-style: dotted !important; }

/* spotlight */
.rm-spot-panel { padding-top: 0; }
.rm-spot { height: 100%; display: flex; flex-direction: column; }
.rm-spot-timer { height: .5vh; margin: 0 -1.2vw 1.6vh; background: rgba(255,255,255,.05); }
.rm-spot-timer-bar { height: 100%; background: var(--c); animation: rmTimer linear forwards; box-shadow: 0 0 1vh var(--c); }
@keyframes rmTimer { from { width: 0; } to { width: 100%; } }
.rm-spot-body { display: flex; flex-direction: column; flex: 1; min-height: 0; animation: rmSpotIn .8s cubic-bezier(.2,.8,.2,1); }
@keyframes rmSpotIn { from { opacity: 0; transform: translateX(4vw); } }
.rm-spot-head { display: flex; align-items: center; gap: 1vw; }
.rm-spot-avatar { width: 8vh; height: 8vh; border-radius: 50%; display: grid; place-items: center; font-family: var(--font-bebas); font-size: 4vh; color: #0b1240; background: var(--c); box-shadow: 0 0 0 .5vh color-mix(in srgb, var(--c) 30%, transparent), 0 0 3vh var(--c); animation: rmGlowC 2.4s ease-in-out infinite; }
@keyframes rmGlowC { 50% { box-shadow: 0 0 0 1vh color-mix(in srgb, var(--c) 15%, transparent), 0 0 5vh var(--c); } }
.rm-spot-name { font-family: var(--font-bebas); font-size: 4.4vh; line-height: 1; }
.rm-spot-sub { font-family: var(--font-cond); color: var(--mute); font-size: 1.7vh; }
.rm-spot-score { margin-top: 1.4vh; }
.rm-spot-pts { font-family: var(--font-bebas); font-size: 7vh; color: var(--c); line-height: 1; }
.rm-spot-meta { font-family: var(--font-cond); font-size: 2.2vh; color: var(--mute); margin-left: .5vw; }
.rm-spot-bar { height: 1.2vh; border-radius: 99px; background: rgba(255,255,255,.07); overflow: hidden; margin-top: .6vh; }
.rm-spot-bar div { height: 100%; border-radius: 99px; background: linear-gradient(90deg, color-mix(in srgb, var(--c) 60%, transparent), var(--c)); animation: rmGrow 1.6s cubic-bezier(.2,.8,.2,1); }
@keyframes rmGrow { from { width: 0 !important; } }
.rm-spot-kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: .5vw; margin: 1.4vh 0; }
.rm-spot-kpis div { background: rgba(255,255,255,.04); border-radius: 1vh; padding: .7vh .5vw; text-align: center; }
.rm-spot-kpis b { display: block; font-family: var(--font-bebas); font-size: 3vh; font-weight: 400; }
.rm-spot-kpis span { font-family: var(--font-cond); font-size: 1.3vh; letter-spacing: .15em; color: var(--mute); text-transform: uppercase; }
.rm-spot-kpis .up b { color: var(--up); } .rm-spot-kpis .down b { color: #FCA5A5; }
.rm-spot-list { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: flex-start; gap: .55vh; overflow: hidden; }
.rm-seller { display: grid; grid-template-columns: 3.2vh 1fr 22% 5vh; align-items: center; gap: .5vw; font-family: var(--font-cond); font-size: 2vh; padding: .35vh .4vw; border-radius: .8vh; background: rgba(255,255,255,.025); animation: rmRowIn .6s cubic-bezier(.2,.8,.2,1) backwards; }
@keyframes rmRowIn { from { opacity: 0; transform: translateY(1.5vh); } }
.rm-seller-pos { font-family: var(--font-bebas); color: var(--mute); text-align: center; font-size: 2.2vh; }
.rm-seller-name { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rm-seller-bar { height: .9vh; background: rgba(255,255,255,.06); border-radius: 99px; overflow: hidden; }
.rm-seller-bar i { display: block; height: 100%; background: var(--c); border-radius: 99px; animation: rmGrow 1.2s cubic-bezier(.2,.8,.2,1) backwards; }
.rm-seller-pts { font-family: var(--font-bebas); font-size: 2.6vh; text-align: right; }
.rm-empty { font-family: var(--font-cond); color: var(--mute); font-size: 2vh; text-align: center; margin-top: 3vh; }

/* ticker */
.rm-ticker { display: flex; align-items: stretch; border-radius: 1.6vh; overflow: hidden; background: rgba(255,255,255,.05); border: 1px solid var(--line); }
.rm-ticker-label { flex: 0 0 auto; display: flex; align-items: center; gap: .7vw; padding: 0 1.4vw; font-family: var(--font-cond); font-weight: 800; letter-spacing: .2em; font-size: 1.9vh; background: linear-gradient(135deg, var(--orange), #C2410C); color: #fff; }
.rm-ticker-viewport { flex: 1; overflow: hidden; position: relative; mask-image: linear-gradient(90deg, transparent, #000 4%, #000 96%, transparent); }
.rm-ticker-track { display: flex; width: max-content; height: 100%; animation: rmTicker linear infinite; }
.rm-ticker-group { display: flex; align-items: center; }
@keyframes rmTicker { to { transform: translateX(-50%); } }
.rm-tick { display: inline-flex; align-items: center; gap: .5vw; padding: 0 2.4vw; font-family: var(--font-cond); font-size: 2.4vh; white-space: nowrap; border-right: 1px solid var(--line); }
.rm-tick-emoji { font-size: 2.8vh; }
.rm-tick-pts { color: var(--gold); font-weight: 800; }
.rm-tick-team { color: var(--mute); font-size: .8em; }
.rm-tick-day { font-size: .7em; font-weight: 700; letter-spacing: .1em; padding: .2vh .5vw; border-radius: .6vh; background: rgba(255,255,255,.08); color: var(--mute); text-transform: uppercase; }

.rm-updated { font-family: var(--font-cond); font-size: 1.4vh; color: rgba(140,150,195,.6); text-align: right; letter-spacing: .05em; }

/* carga */
.rm-loading { grid-row: 2 / 4; display: grid; place-items: center; align-content: center; gap: 2vh; font-family: var(--font-cond); font-size: 3vh; color: var(--mute); text-align: center; }
.rm-loading small { font-size: 1.6vh; }
.rm-spinner { width: 8vh; height: 8vh; border-radius: 50%; border: .8vh solid rgba(255,255,255,.1); border-top-color: var(--orange); animation: rmSpin 1s linear infinite; }
@keyframes rmSpin { to { transform: rotate(360deg); } }

/* celebración */
.rm-celebrate { position: fixed; inset: 0; z-index: 50; pointer-events: none; display: grid; place-items: center; }
.rm-confetti i { position: absolute; top: -3vh; width: 1vh; height: 1.8vh; border-radius: .2vh; animation-name: rmConfetti; animation-timing-function: cubic-bezier(.3,.6,.5,1); animation-fill-mode: both; }
@keyframes rmConfetti { to { transform: translate(var(--rm-x), 110vh) rotate(var(--rm-r)); } }
.rm-toast { text-align: center; padding: 4vh 5vw; border-radius: 3vh; background: rgba(4,8,38,.88); border: .3vh solid var(--gold); box-shadow: 0 0 10vh rgba(245,166,35,.6); animation: rmToast 7s cubic-bezier(.2,.8,.2,1) forwards; }
@keyframes rmToast { 0% { transform: scale(.3); opacity: 0; } 8% { transform: scale(1.08); opacity: 1; } 12% { transform: scale(1); } 88% { opacity: 1; transform: scale(1); } 100% { opacity: 0; transform: scale(.9); } }
.rm-toast-title { font-family: var(--font-bebas); font-size: 11vh; line-height: 1; background: linear-gradient(180deg, #fff, var(--gold)); -webkit-background-clip: text; background-clip: text; color: transparent; letter-spacing: .04em; }
.rm-toast-pts { font-family: var(--font-bebas); font-size: 6vh; color: var(--gold); }
.rm-toast-line { font-family: var(--font-cond); font-size: 2.8vh; margin-top: .6vh; }

@media (prefers-reduced-motion: reduce) {
  .rm-root *, .rm-root *::before, .rm-root *::after { animation-duration: .01ms !important; animation-iteration-count: 1 !important; }
}
`
