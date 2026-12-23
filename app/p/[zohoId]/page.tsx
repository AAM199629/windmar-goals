import { Fragment } from 'react'
import GoalCard from '@/components/GoalCard'
import PromotorDashboardClient from '@/components/PromotorDashboardClient'
import { getMetrics, getCruiseRankings, getCruiseRanks, getComptesaRankings, getGerenteAccionistaRankings, getCLideresRankings } from '@/lib/kv'
import { query } from '@/lib/redshift'
import { getEtlStatus } from '@/lib/etl-health'
import { COMPTESLA_CORTE, COMPTESLA_CORTE_NOTE, comptesaCardVisible } from '@/lib/comptesla-corte'
import { GRAD_POINTS, CRUISE_TOP_N, COMPTESLA_MIN_VENTAS, GERENTEA_PRIMARY, GERENTEA_DEV_TARGET, GERENTEA_SALES_TARGET, CLIDERES_MIN_POINTS, CLIDERES_TOP_N, CLIDERES_PRIZES, isPromotor, cruiseCardVisible, cruiseFrozen, isElitePeriod, todayPR, GRAD_2027, ELITE_RULES, ELITE_PERKS, POINTS_2027_THRESHOLD, careerInstallLevelsFor, CAREER_INSTALL_SOLAR_MIN_W } from '@/lib/config'
import type { EliteMetrics, GraduacionMetrics, CareerInstallMetrics } from '@/lib/metrics'

// ── Rules text generators (server-side, role-aware) ───────────────────────────

function plinkoRules(role: string, target: number, weekStart: string): string {
  return `META SEMANAL (lunes–domingo)
Semana desde: ${weekStart}

Productos elegibles:
  • Solar (con o sin batería) — 1 pto
  • Roofing — 1 pto
  • Anker (PPS) — ½ pto
  • Water — ½ pto

Tu meta (${role}): ${target} ventas semanales

⚠️ La lista final y oficial del Plinko se
enviará en los respectivos chats.`
}

function ruletaRules(role: string, target: number): string {
  return `META MENSUAL

Productos elegibles:
  • Solar (con o sin batería)
  • Roofing

Tu meta (${role}): ${target} ventas

⚠️ La lista oficial y final se publicará
en los respectivos chats.
Dudas: comunícate con la Office Manager
o Asistente Administrativa.`
}

function graduacionRules(role: string, target: number): string {
  const pts = GRAD_POINTS[role] ?? GRAD_POINTS.trainee
  return `META MENSUAL: ${target} puntos

Puntos por venta (${role}):
  • Solar/Batería: ${pts['residential solar']} pt
  • Roofing: ${pts['roofing']} pt
  • PPS/Anker: ${pts['pps']} pt
  • Agua: ${pts['water products']} pt`
}

// ── Plan de carrera 2027 ───────────────────────────────────────────────────────

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']
function mesLabel(yyyymm: string): string {
  const [y, m] = yyyymm.split('-')
  return `${MESES[Number(m) - 1] ?? m} ${y}`
}
const fmtPts = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1))
const ROL_LABEL: Record<string, string> = { consultor: 'Consultor', lider: 'Líder', gerente: 'Gerente' }
const MONTO_2027 = `$${POINTS_2027_THRESHOLD.toLocaleString('en-US')}`

function graduacion2027Rules(role: string, g: NonNullable<GraduacionMetrics['v2027']>): string {
  const rule = GRAD_2027[role as 'lider' | 'gerente']
  const lineas = rule.lines === 2 ? 'propios + 1ª y 2ª línea' : 'propios + 1ª línea'
  const segunda = g.lines === 2 ? `\n  2ª línea:   ${fmtPts(g.secondLine)}` : ''
  return `META MES CALENDARIO: ${rule.total} puntos
(${lineas})
Incluye mínimo ${rule.personal} puntos PERSONALES.

Puntos por venta (cualquier producto):
  • Venta de ${MONTO_2027} o más: 1 pt
  • Roofing: 1 pt (siempre)
  • Venta de menos de ${MONTO_2027}: ½ pt

Tu progreso este mes:
  Personales: ${fmtPts(g.personal)} / ${g.personalTarget}
    (${g.ge10k} ventas de 1 pt · ${g.lt10k} ventas de ½ pt)
  1ª línea:   ${fmtPts(g.firstLine)}${segunda}

Mantenimiento: volver a calificar dentro de los
últimos 3 meses calendario completos
(gracia: 3 meses).`
}

function eliteRules(e: EliteMetrics): string {
  const nombre = `${ROL_LABEL[e.tier]} Elite`
  const head = e.maintenance
    ? `YA ERES ${nombre.toUpperCase()} — para mantenerte:`
    : `CÓMO LLEGAR A ${nombre.toUpperCase()}`
  let req: string
  if (e.tier === 'consultor') {
    req = `En un mes calendario:
  • ${ELITE_RULES.consultor.personalMonth} puntos PERSONALES`
  } else {
    const r = ELITE_RULES[e.tier]
    req = `En los últimos 3 meses (${mesLabel(e.windowStart)} – ${mesLabel(e.windowEnd)}):
  • ${r.personal3m} puntos PERSONALES (suma de los 3 meses)
  • Desarrollar ${r.trainees} trainee${r.trainees > 1 ? 's' : ''} de tu 1ª línea
    (su 1ª venta dentro de la ventana)
  • Desarrollar ${r.consultores} consultor de tu 1ª línea
    (graduado a consultor dentro de la ventana)`
  }
  const progreso = e.requisitos
    .map(r => `  ${r.done ? '✅' : '⬜'} ${r.label}: ${fmtPts(r.current)} / ${r.target}`)
    .join('\n')
  const perks = ELITE_PERKS[e.tier].map(p => `  • ${p}`).join('\n')
  return `${head}

${req}

Puntos por venta (cualquier producto):
  • ${MONTO_2027} o más: 1 pt · Roofing: 1 pt
  • Menos de ${MONTO_2027}: ½ pt

Tu progreso:
${progreso}

LO QUE GANAS
${perks}`
}

function eliteSublabel(e: EliteMetrics): string {
  if (e.tier === 'consultor') return `${mesLabel(e.windowEnd)} · ${ELITE_RULES.consultor.personalMonth} pts personales`
  const [p, t, c] = e.requisitos
  return `Pers ${fmtPts(p.current)}/${p.target} · Trainees ${t.current}/${t.target} · Cons ${c.current}/${c.target}`
}

function competenciaTeslaRules(): string {
  return `01 julio – 15 octubre 2026
(corte final: +6 días)

Criterio: cantidad de Tesla que vendas.

Sistema de puntos:
  • Batería con solar: 1 pt
  • Batería sola: 0.5 pt
  • Venta asistida: 0.5 pt
    (primeras 4 ventas de un trainee,
     solo productos con Tesla)

Ganadores: top 10 consultores,
10 líderes y 10 gerentes.

Requisitos:
  • 10 ventas mínimo en el periodo
  • Mínimo 1 venta al mes
    (si un mes queda en cero → descalificado)`
}

function gerenteAccionistaRules(): string {
  return `AÑO 2026 · máximo 2 ganadores
(promociones ≤ 31 dic 2026)

FORMATO PRIMARIO (2·4·6)
Graduar en tu línea directa:
  • ${GERENTEA_PRIMARY.gerentes} gerentes
  • ${GERENTEA_PRIMARY.lideres} líderes
  • ${GERENTEA_PRIMARY.consultores} consultores

FORMATO SECUNDARIO
  • ${GERENTEA_DEV_TARGET}+ pts de desarrollo, Y
  • ${GERENTEA_SALES_TARGET}+ ventas personales (ponderadas)

Pts de desarrollo (por promoción 1ª línea):
  • Gerente: 5 · Líder: 2 · Consultor: 0.5

Pts por venta personal:
  • Solar/Roofing: 1 · Water/Anker: 0.5
  • Venta asistida: 1
    (1ª–4ª venta de un trainee)

SELECCIÓN
Solo 2 personas. El Primario tiene prioridad
sobre el Secundario. Solo cuentan promociones
de 1ª línea; transferidos no aplican.`
}

function careerInstallRules(role: string | null | undefined): string {
  const levels = careerInstallLevelsFor(role)
    .map(l => `  • ${l.n} → ${l.name}: ${l.prize}`)
    .join('\n')
  return `CAREER INSTALLS BONUS
Instalaciones de tus VENTAS PERSONALES
desde que comenzaste en WindMar.

CUENTAN
  • Solar de 8+ placas (con o sin batería)
    (sistema ≥ ${(CAREER_INSTALL_SOLAR_MIN_W / 1000).toFixed(1)} kW)
  • Roofing
  • Batería Tesla sola
NO cuentan: Water ni Anker.

NIVELES
${levels}

REGLAS
  • Bronce / Plata / Oro NO son retroactivos:
    solo si llegaste al nivel el 19 feb 2025
    o después.
  • Diamante y Platino SÍ son retroactivos.
  • Diamante Elite / Platino Elite / Titanium:
    únicamente gerentes.
  • Debes estar ACTIVO.
  • Mínimo de ventas netas al mes para
    seguir cobrando: Diamante 2 · Platino 3
    · Platino Elite 4.`
}

function careerInstallSublabel(c: CareerInstallMetrics): string {
  const b = c.breakdown
  const desglose = `Solar ${b.solar} · Roofing ${b.roofing} · Tesla ${b.tesla}`
  const actual = c.currentLevel ? c.currentLevel.name : 'Sin nivel aún'
  if (!c.nextLevel) return `${actual} — nivel máximo · ${desglose}`
  return `${actual} · faltan ${c.remaining} para ${c.nextLevel.name} (${c.nextLevel.prize}) · ${desglose}`
}

function money(n: number): string {
  return `$${n.toLocaleString('en-US')}`
}

function competenciaLideresRules(): string {
  const premios = CLIDERES_PRIZES
    .map((p, i) => `  ${String(i + 1).padStart(2, ' ')}° ${money(p)}`)
    .join('\n')

  return `01 agosto – 31 diciembre 2026
(fecha de corte: 06 enero 2027)

Competencia individual entre líderes.
$50,000 repartidos en el TOP ${CLIDERES_TOP_N}.

Puntos por venta — tu venta y la de tu
trainee valen exactamente lo mismo:
  • Solar: 1 pt
  • Roofing: 1 pt
  • Water: ½ pt
  • Anker: ½ pt

Venta de trainee = las 4 primeras ventas
de un trainee de tu línea directa.

Requisito:
  • Mínimo ${CLIDERES_MIN_POINTS} puntos en el periodo
    para poder calificar como ganador

PREMIOS
${premios}
  TOTAL $50,000

Solo cuentan ventas netas (documentos
completos y al día). Confírmalo con las
asistentes de documentos.`
}

const COMPTESLA_TOP_SHOWN = 15  // filas del ranking Tesla en la tarjeta (ganan 10)

function rankBadge(rank: number): string {
  if (rank === 1) return '🥇'
  if (rank === 2) return '🥈'
  if (rank === 3) return '🥉'
  return String(rank)
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ zohoId: string }>
}) {
  const { zohoId } = await params
  const metrics    = await getMetrics(zohoId)

  if (!metrics) {
    // Los promotores no se sincronizan a KV: detectarlos por rol y mostrar su
    // dashboard propio (leads / citas) en vez del de vendedor.
    const rows = await query<{ full_name: string; sales_role: string | null }>(
      `SELECT full_name, sales_role FROM dw_zoho.dim_sales_team_member WHERE member_id = $1`,
      [zohoId],
    )
    if (rows.length > 0 && isPromotor(rows[0].sales_role)) {
      return <PromotorDashboardClient zohoId={zohoId} name={rows[0].full_name} />
    }

    return (
      <main className="not-found">
        <div className="not-found-box">
          <h1>Dashboard no disponible</h1>
          <p>No se encontraron datos para este perfil.<br />
            Puedes buscar otro vendedor en el directorio.</p>
          <a href="/search" className="search-btn">
            🔍 Buscar vendedor
          </a>
        </div>
      </main>
    )
  }

  const { tesla, cruise, monthly, teamBuilder } = metrics
  const plinko     = metrics.plinko
  const ruleta     = metrics.ruleta
  const graduacion = metrics.graduacion
  // Plan de carrera 2027: solo existe en snapshots sincronizados desde ELITE_START.
  const elite = metrics.elite ?? null
  const careerInstall = metrics.careerInstall ?? null
  const grad2027 = graduacion?.v2027 ?? null
  // Competencia Tesla: con el corte congelado se lee la foto (no KV), y pasado
  // COMPTESLA_CARD_UNTIL la tarjeta desaparece para todos.
  const teslaFrozen = COMPTESLA_CORTE?.rows.find(r => r.zohoId === zohoId) ?? null
  const competenciaTesla = !comptesaCardVisible() ? null
    : COMPTESLA_CORTE ? teslaFrozen
    : metrics.competenciaTesla
  const gerenteAccionista = metrics.gerenteAccionista
  const competenciaLideres = metrics.competenciaLideres

  // Top 50 del crucero: un solo ranking para todos (la tarjeta la ve todo vendedor,
  // así que no va condicionado a ninguna competencia).
  const cruiseRanking = (await getCruiseRankings()) ?? []

  // Puesto propio dentro del roster completo. Un snapshot viejo de KV puede no
  // traerlo todavía; en ese caso simplemente no se muestra la posición.
  const cruiseRanks      = await getCruiseRanks()
  const myCruiseRank     = cruiseRanks?.ranks?.[zohoId] ?? null
  const cruiseRosterSize = cruiseRanks?.rosterSize ?? 0

  // Top 15 por rol para la Competencia Tesla (idéntico para todos los del mismo rol).
  // Con el corte congelado sale de la foto, con el rol que tenía en el corte.
  const myRole   = teslaFrozen?.role ?? plinko?.role ?? 'trainee'
  const frozenRoleRows = COMPTESLA_CORTE?.rows.filter(r => r.role === myRole) ?? []
  const rankings = competenciaTesla && !COMPTESLA_CORTE ? await getComptesaRankings() : null
  const compTop: { zohoId: string; name: string; points: number; epc?: number }[] =
    COMPTESLA_CORTE ? frozenRoleRows.slice(0, COMPTESLA_TOP_SHOWN) : rankings?.[myRole] ?? []
  // Puesto propio si queda fuera del top mostrado (solo con la foto, que trae a todos).
  const myTeslaRank = frozenRoleRows.findIndex(r => r.zohoId === zohoId) + 1

  // Ranking de gerentes para la tarjeta Gerente Accionista
  const gaRanking = gerenteAccionista ? (await getGerenteAccionistaRankings() ?? []) : []

  // Top 15 de la Competencia Líderes (idéntico para todos los líderes)
  const clRanking = competenciaLideres ? (await getCLideresRankings() ?? []) : []

  // Guard: old KV records may be missing new fields entirely
  if (!plinko || !graduacion) {
    return (
      <main className="not-found">
        <div className="not-found-box">
          <h1>Datos desactualizados</h1>
          <p>El perfil de {metrics.name} necesita actualizarse.<br />
            Pide al administrador que corra el sync.</p>
        </div>
      </main>
    )
  }

  // Sello de frescura: las tarjetas leen el snapshot de KV que escribe el sync
  // (cada hora), mientras el leaderboard consulta Redshift en vivo. Mostrar la
  // hora del snapshot arriba hace explícito ese desfase en vez de parecer un
  // descuadre de datos.
  const stamp = new Date(metrics.updatedAt).toLocaleString('es-PR', {
    timeZone: 'America/Puerto_Rico',
    day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
  })

  // Si la carga Zoho → Redshift está atrasada, la hora del sync engaña: el sync
  // corrió, pero con datos viejos. Se avisa con la hora real de las ventas.
  const etl = await getEtlStatus()
  const etlStamp = etl?.stale && etl.lastRun
    ? new Date(etl.lastRun).toLocaleString('es-PR', {
        timeZone: 'America/Puerto_Rico',
        day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
      })
    : null

  const cbd = cruise.breakdown ?? {} as any
  // Meta prorrateada: quien firmó su 1ª venta en 2026 tiene meta proporcional a
  // los meses que le quedaban; quien entró después de junio no participa.
  const cruiseEligible  = cruise.eligible !== false
  const cruiseProrated  = cruiseEligible && cruise.months != null && cruise.months < 12 && !!cruise.entryMonth
  const cruiseEntryName = cruise.entryMonth
    ? ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][Number(cruise.entryMonth.slice(5, 7)) - 1]
    : ''
  const cruiseGradPts = (cbd.consultor ?? 0) + (cbd.lider ?? 0) + (cbd.gerente ?? 0)
  // Crucero 2026: congelado desde el día después de CRUISE_CUTOFF y fuera del
  // perfil después de CRUISE_CARD_UNTIL.
  const showCruise   = cruiseCardVisible()
  // Team Builder Club se elimina con el plan de carrera 2027. `teamBuilder` se
  // sigue calculando porque también marca a los gerentes (no ven Graduación).
  const showTeamBuilder = !!teamBuilder && !isElitePeriod(todayPR().slice(0, 7))
  const cruiseFinal  = cruiseFrozen()
  const cruiseSublabel = [
    cruiseFinal ? 'Resultados finales · corte 8 ene' : null,
    cruiseProrated ? `Meta ajustada · entró en ${cruiseEntryName}` : null,
    cruiseGradPts > 0 ? `${cruiseGradPts.toFixed(1)} pts grad.` : null,
  ].filter(Boolean).join(' · ') || undefined
  const cruiseFaltaTotal    = Math.max(0, cruise.target - (cruise.total ?? 0))
  const cruiseFaltaPersonal = Math.max(0, (cruise.personalTarget ?? 0) - (cruise.personal ?? 0))
  const cruiseMet = cruiseEligible && cruiseFaltaTotal === 0 && cruiseFaltaPersonal === 0

  return (
    <main className="dashboard">
      {/* Header */}
      <header className="dashboard-header">
        <img src="/windmar-logo-rev.png" alt="Windmar" className="header-logo" />
        <div className="header-divider" />
        <div className="header-meta">
          <span className="header-label-top">Metas de Ventas</span>
          <span className="header-name">{metrics.name}</span>
        </div>
      </header>

      <div className="dashboard-stamp">
        <span className="stamp-dot" />
        Datos al {stamp} · se actualizan cada hora
      </div>
      {etlStamp && (
        <div className="dashboard-stamp stamp-stale" role="status">
          <span className="stamp-dot" />
          Atraso en Zoho: ventas y cambios de estado al {etlStamp}. Lo entrado después todavía no se refleja; no se han perdido puntos.
        </div>
      )}

      {/* Cards grid — main goals */}
      <div className="section-eyebrow">01 — Progreso de Metas</div>
      <section className="cards-grid">
        <GoalCard
          title="TESLA MODEL Y"
          current={tesla.current}
          target={tesla.target}
          label={`Tesla ${tesla.target}`}
          bgImage="/Tesla2.jpeg"
          bgPosition="center top"
          bgSize="contain"
          progressIcon="🚗"
        />

        {showCruise && cruiseEligible && <GoalCard
          title="CRUISE COMPETITION"
          current={cruise.total ?? 0}
          target={cruise.target}
          label={`${cruise.target} pts`}
          sublabel={cruiseSublabel}
          bgImage="/Crucero2.jpeg"
          bgPosition="center top"
          bgSize="contain"
          unit="pts"
          progressIcon="🚢"
        />}

        {competenciaTesla && (
          <GoalCard
            title="COMPETENCIA TESLA"
            current={Number(competenciaTesla.points.toFixed(1))}
            target={1}
            noBar
            label="01 jul – 15 oct 2026"
            sublabel={`${competenciaTesla.ventas} / ${COMPTESLA_MIN_VENTAS} ventas`}
            bgImage="/fabrica_tesla.png"
            bgPosition="center center"
            bgSize="cover"
            unit="pts"
            progressIcon="⚡"
            rules={competenciaTeslaRules()}
          />
        )}

        {gerenteAccionista && (
          <GoalCard
            title="GERENTE ACCIONISTA"
            current={gerenteAccionista.primary.metasCumplidas}
            target={3}
            label="Formato Primario 2·4·6"
            sublabel={`Ger ${gerenteAccionista.primary.gerentes}/${gerenteAccionista.primary.target.gerentes} · Líd ${gerenteAccionista.primary.lideres}/${gerenteAccionista.primary.target.lideres} · Cons ${gerenteAccionista.primary.consultores}/${gerenteAccionista.primary.target.consultores}`}
            gradient="linear-gradient(155deg, #1a1408 0%, #3a2c10 45%, #8a6a1e 100%)"
            progressIcon="👔"
            rules={gerenteAccionistaRules()}
          />
        )}

        {competenciaLideres && (
          <GoalCard
            title="COMPETENCIA LÍDERES"
            current={Number(competenciaLideres.points.toFixed(1))}
            target={competenciaLideres.minPoints}
            label={`${competenciaLideres.minPoints} pts mínimo`}
            sublabel={`01 ago – 31 dic 2026 · Top ${CLIDERES_TOP_N} · $50,000`}
            gradient="linear-gradient(155deg, #08251A 0%, #10502F 45%, #C9A227 100%)"
            unit="pts"
            progressIcon="🏅"
            rules={competenciaLideresRules()}
          />
        )}

        <GoalCard
          title="MONTHLY TOTAL SALES"
          current={monthly.current}
          target={monthly.target}
          label={String(monthly.target)}
          bgImage="/Solar.jpeg"
          bgPosition="center top"
          bgSize="contain"
          progressIcon="☀️"
        />
      </section>

      {/* Detail section */}
      <div className="section-eyebrow">02 — Desglose</div>
      <section className="detail-section">
        <div className="detail-card">
          <h3>Tesla — Desglose</h3>
          <dl>
            <dt>Personales</dt><dd>{tesla.personal}</dd>
            <dt>Equipo (hasta 4 líneas)</dt><dd>{tesla.team}</dd>
            <dt>Total</dt><dd className="highlight">{tesla.current} / {tesla.target}</dd>
          </dl>
        </div>

        {showCruise && (<div className="detail-card">
          <h3>Crucero — Puntos{cruiseFinal ? ' (final)' : ''}</h3>
          <dl>
            <dt>Solar</dt><dd>{(cbd.solar ?? 0).toFixed(1)}</dd>
            <dt>Roofing</dt><dd>{(cbd.roofing ?? 0).toFixed(1)}</dd>
            <dt>Anker (PPS)</dt><dd>{(cbd.pps ?? 0).toFixed(1)}</dd>
            <dt>Agua</dt><dd>{(cbd.water ?? 0).toFixed(1)}</dd>
            <dt>Asistidas</dt><dd>{(cbd.asistida ?? 0).toFixed(1)}</dd>
            <dt>Grad. Consultor</dt><dd>{(cbd.consultor ?? 0).toFixed(1)}</dd>
            <dt>Grad. Líder</dt><dd>{(cbd.lider ?? 0).toFixed(1)}</dd>
            <dt>Grad. Gerente</dt><dd>{(cbd.gerente ?? 0).toFixed(1)}</dd>
            {cruiseEligible ? (
              <>
                <dt>Pts personales</dt><dd>{(cruise.personal ?? 0).toFixed(1)} / {cruise.personalTarget ?? '—'}</dd>
                <dt>Total</dt><dd className="highlight">{(cruise.total ?? 0).toFixed(1)} / {cruise.target}</dd>
                {cruiseProrated && (
                  <>
                    <dt>Meta ajustada</dt>
                    <dd>Entró en {cruiseEntryName} · {cruise.months} meses</dd>
                  </>
                )}
                <dt>Faltan</dt>
                <dd>{cruiseMet
                  ? '✓ Meta cumplida'
                  : [
                      cruiseFaltaTotal > 0 ? `${cruiseFaltaTotal.toFixed(1)} pts` : null,
                      cruiseFaltaPersonal > 0 ? `${cruiseFaltaPersonal.toFixed(1)} personales` : null,
                    ].filter(Boolean).join(' · ')}</dd>
              </>
            ) : (
              <>
                <dt>Crucero</dt>
                <dd>No participa — su 1ª venta fue en {cruiseEntryName} (solo participan quienes entraron hasta junio)</dd>
              </>
            )}
            {myCruiseRank !== null && (
              <>
                <dt>Posición</dt>
                <dd className="highlight">#{myCruiseRank} de {cruiseRosterSize}</dd>
              </>
            )}
          </dl>

          {/* Top 50 — un solo ranking para todos los vendedores (no va por rol) */}
          <div style={{ marginTop: '1rem', borderTop: '1px solid #edf0f8', paddingTop: '0.85rem' }}>
            <div style={{
              fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
              letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
              marginBottom: '0.6rem',
            }}>
              Top {CRUISE_TOP_N} — Crucero
            </div>

            {cruiseRanking.length === 0 ? (
              <p style={{ fontFamily: 'var(--font-cond)', fontSize: '0.8rem', color: 'var(--gray)', margin: 0 }}>
                Ranking disponible tras el próximo sync.
              </p>
            ) : (
              <>
              {/* Caja del alto de ~10 filas con scroll interno: el top 50 completo
                  no cabe sin estirar la tarjeta, así que el resto se baja dentro. */}
              <div style={{ maxHeight: '22rem', overflowY: 'auto', overscrollBehavior: 'contain' }}>
              <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {cruiseRanking.map((r, i) => {
                  const isMe = r.zohoId === metrics.zohoId
                  return (
                    <li key={r.zohoId} style={{
                      display: 'flex', alignItems: 'center', gap: '0.6rem',
                      padding: '0.4rem 0.55rem', borderRadius: 7,
                      background: isMe ? 'rgba(245,166,35,0.14)' : i % 2 === 0 ? '#fafbff' : 'transparent',
                      border: isMe ? '1px solid rgba(245,166,35,0.45)' : '1px solid transparent',
                    }}>
                      <span style={{
                        width: '1.5rem', textAlign: 'center', flexShrink: 0,
                        fontFamily: i < 3 ? 'inherit' : 'var(--font-bebas)',
                        fontSize: i < 3 ? '1rem' : '0.85rem', color: 'var(--gray)',
                      }}>{rankBadge(i + 1)}</span>
                      <a href={`/p/${r.zohoId}`} style={{
                        flex: 1, minWidth: 0, fontFamily: 'var(--font-body)', fontWeight: isMe ? 700 : 500,
                        fontSize: '0.82rem', color: 'var(--navy)', textDecoration: 'none',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>{r.name}{isMe && ' (tú)'}</a>
                      {/* Estar en el top 50 no es lo mismo que ir al crucero: se va
                          llegando a los 70 pts, así que se marca quién ya clasificó. */}
                      {r.qualified && (
                        <span title="Ya llegó a su meta" style={{
                          flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                          fontSize: '0.66rem', color: '#1a7f4b',
                        }}>✓</span>
                      )}
                      <span style={{
                        flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                        fontSize: '0.82rem', color: 'var(--orange)',
                      }}>{r.total.toFixed(1)} pts</span>
                    </li>
                  )
                })}
              </ol>
              </div>

              {/* Fuera del top 50: tu propia fila queda fija debajo de la caja (fuera
                  del scroll) con tu puesto real, para no dejarte sin referencia. */}
              {myCruiseRank !== null && myCruiseRank > CRUISE_TOP_N && (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                    <li aria-hidden style={{
                      textAlign: 'center', color: '#c3cad8', fontSize: '0.7rem',
                      lineHeight: 1, padding: '0.15rem 0',
                    }}>⋯</li>
                    <li style={{
                      display: 'flex', alignItems: 'center', gap: '0.6rem',
                      padding: '0.4rem 0.55rem', borderRadius: 7,
                      background: 'rgba(245,166,35,0.14)',
                      border: '1px solid rgba(245,166,35,0.45)',
                    }}>
                      <span style={{
                        width: '1.5rem', textAlign: 'center', flexShrink: 0,
                        fontFamily: 'var(--font-bebas)', fontSize: '0.85rem', color: 'var(--gray)',
                      }}>{myCruiseRank}</span>
                      <span style={{
                        flex: 1, minWidth: 0, fontFamily: 'var(--font-body)', fontWeight: 700,
                        fontSize: '0.82rem', color: 'var(--navy)',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }}>{metrics.name} (tú)</span>
                      {cruiseMet && (
                        <span title="Ya llegó a su meta" style={{
                          flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                          fontSize: '0.66rem', color: '#1a7f4b',
                        }}>✓</span>
                      )}
                      <span style={{
                        flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                        fontSize: '0.82rem', color: 'var(--orange)',
                      }}>{(cruise.total ?? 0).toFixed(1)} pts</span>
                    </li>
                </ol>
              )}
              </>
            )}
          </div>
        </div>)}

        {competenciaTesla && (
          <div className="detail-card">
            <h3>Competencia Tesla — Desglose</h3>
            <dl>
              <dt>Batería con solar</dt><dd>{competenciaTesla.bateriaConSolar} <span style={{ color: 'var(--gray)' }}>(×1)</span></dd>
              <dt>Batería sola</dt><dd>{competenciaTesla.bateriaSola} <span style={{ color: 'var(--gray)' }}>(×0.5)</span></dd>
              <dt>Asistidas Tesla</dt><dd>{competenciaTesla.asistida} <span style={{ color: 'var(--gray)' }}>(×0.5)</span></dd>
              <dt>Total puntos</dt><dd className="highlight">{competenciaTesla.points.toFixed(1)} pts</dd>
            </dl>

            {/* Top 10 por rol */}
            <div style={{ marginTop: '1rem', borderTop: '1px solid #edf0f8', paddingTop: '0.85rem' }}>
              <div style={{
                fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
                letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
                marginBottom: '0.6rem',
              }}>
                Top {COMPTESLA_CORTE ? COMPTESLA_TOP_SHOWN : 10} — {myRole.charAt(0).toUpperCase() + myRole.slice(1)}
              </div>

              {myRole === 'trainee' ? (
                <p style={{ fontFamily: 'var(--font-cond)', fontSize: '0.8rem', color: 'var(--gray)', margin: 0 }}>
                  Los trainees no participan en el ranking de esta competencia.
                </p>
              ) : compTop.length === 0 ? (
                <p style={{ fontFamily: 'var(--font-cond)', fontSize: '0.8rem', color: 'var(--gray)', margin: 0 }}>
                  Ranking disponible al iniciar la competencia.
                </p>
              ) : (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {compTop.map((r, i) => {
                    const isMe = r.zohoId === metrics.zohoId
                    return (
                      <Fragment key={r.zohoId}>
                      {i === 10 && (
                        <li style={{
                          textAlign: 'center', padding: '0.2rem 0', fontFamily: 'var(--font-cond)', fontWeight: 800,
                          fontSize: '0.55rem', letterSpacing: '0.18em', textTransform: 'uppercase',
                          color: '#aab4cc', borderTop: '1px dashed #d7deec', marginTop: '0.2rem',
                        }}>corte top 10</li>
                      )}
                      <li style={{
                        display: 'flex', alignItems: 'center', gap: '0.6rem',
                        padding: '0.4rem 0.55rem', borderRadius: 7,
                        background: isMe ? 'rgba(245,166,35,0.14)' : i % 2 === 0 ? '#fafbff' : 'transparent',
                        border: isMe ? '1px solid rgba(245,166,35,0.45)' : '1px solid transparent',
                      }}>
                        <span style={{
                          width: '1.5rem', textAlign: 'center', flexShrink: 0,
                          fontFamily: i < 3 ? 'inherit' : 'var(--font-bebas)',
                          fontSize: i < 3 ? '1rem' : '0.85rem', color: 'var(--gray)',
                        }}>{rankBadge(i + 1)}</span>
                        <a href={`/p/${r.zohoId}`} style={{
                          flex: 1, fontFamily: 'var(--font-body)', fontWeight: isMe ? 700 : 500,
                          fontSize: '0.82rem', color: 'var(--navy)', textDecoration: 'none',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>{r.name}{isMe && ' (tú)'}</a>
                        <span style={{
                          flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                          fontSize: '0.82rem', color: 'var(--orange)',
                        }}>{r.points.toFixed(1)} pts</span>
                        {r.epc !== undefined && (
                          <span style={{
                            flexShrink: 0, width: '5.2rem', textAlign: 'right', fontFamily: 'var(--font-cond)',
                            fontWeight: 600, fontSize: '0.75rem', color: 'var(--gray)',
                          }}>{money(Math.round(r.epc))}</span>
                        )}
                      </li>
                      </Fragment>
                    )
                  })}
                  {COMPTESLA_CORTE && teslaFrozen && myTeslaRank > COMPTESLA_TOP_SHOWN && (
                    <li style={{
                      display: 'flex', alignItems: 'center', gap: '0.6rem', marginTop: '0.3rem',
                      padding: '0.4rem 0.55rem', borderRadius: 7,
                      background: 'rgba(245,166,35,0.14)', border: '1px solid rgba(245,166,35,0.45)',
                    }}>
                      <span style={{ width: '1.5rem', textAlign: 'center', flexShrink: 0, fontFamily: 'var(--font-bebas)', fontSize: '0.85rem', color: 'var(--gray)' }}>{myTeslaRank}</span>
                      <span style={{ flex: 1, fontFamily: 'var(--font-body)', fontWeight: 700, fontSize: '0.82rem', color: 'var(--navy)' }}>{teslaFrozen.name} (tú)</span>
                      <span style={{ flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700, fontSize: '0.82rem', color: 'var(--orange)' }}>{teslaFrozen.points.toFixed(1)} pts</span>
                      <span style={{ flexShrink: 0, width: '5.2rem', textAlign: 'right', fontFamily: 'var(--font-cond)', fontWeight: 600, fontSize: '0.75rem', color: 'var(--gray)' }}>{money(Math.round(teslaFrozen.epc))}</span>
                    </li>
                  )}
                </ol>
              )}
              {COMPTESLA_CORTE && (
                <p style={{ margin: '0.7rem 0 0', fontFamily: 'var(--font-cond)', fontSize: '0.62rem', color: 'var(--gray)', lineHeight: 1.4 }}>
                  Empate en puntos → gana el mayor EPC (columna derecha).<br />
                  {COMPTESLA_CORTE_NOTE}
                </p>
              )}
            </div>
          </div>
        )}

        {gerenteAccionista && (
          <div className="detail-card">
            <h3>Gerente Accionista — Desglose</h3>

            {/* Formato Primario 2·4·6 */}
            <div style={{
              fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
              letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
              marginBottom: '0.5rem',
            }}>
              Formato Primario {gerenteAccionista.primary.done ? '✓' : ''}
            </div>
            <dl>
              <dt>Gerentes graduados</dt><dd>{gerenteAccionista.primary.gerentes} / {gerenteAccionista.primary.target.gerentes}</dd>
              <dt>Líderes graduados</dt><dd>{gerenteAccionista.primary.lideres} / {gerenteAccionista.primary.target.lideres}</dd>
              <dt>Consultores graduados</dt><dd>{gerenteAccionista.primary.consultores} / {gerenteAccionista.primary.target.consultores}</dd>
              <dt>Metas cumplidas</dt><dd className="highlight">{gerenteAccionista.primary.metasCumplidas} / 3</dd>
            </dl>

            {/* Formato Secundario */}
            <div style={{
              fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
              letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
              margin: '0.9rem 0 0.5rem',
            }}>
              Formato Secundario {gerenteAccionista.secondaryDone ? '✓' : ''}
            </div>
            <dl>
              <dt>Pts de desarrollo</dt><dd>{gerenteAccionista.dev.points.toFixed(1)} / {gerenteAccionista.dev.target}</dd>
              <dt>Solar</dt><dd>{gerenteAccionista.sales.breakdown.solar.toFixed(1)}</dd>
              <dt>Roofing</dt><dd>{gerenteAccionista.sales.breakdown.roofing.toFixed(1)}</dd>
              <dt>Anker (PPS)</dt><dd>{gerenteAccionista.sales.breakdown.pps.toFixed(1)}</dd>
              <dt>Agua</dt><dd>{gerenteAccionista.sales.breakdown.water.toFixed(1)}</dd>
              <dt>Asistidas</dt><dd>{gerenteAccionista.sales.breakdown.asistida.toFixed(1)}</dd>
              <dt>Ventas personales</dt><dd className="highlight">{gerenteAccionista.sales.points.toFixed(1)} / {gerenteAccionista.sales.target}</dd>
            </dl>

            {/* Ranking de gerentes */}
            <div style={{ marginTop: '1rem', borderTop: '1px solid #edf0f8', paddingTop: '0.85rem' }}>
              <div style={{
                fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
                letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
                marginBottom: '0.6rem',
              }}>
                Top 10 Gerentes — pts de desarrollo
              </div>

              {gaRanking.length === 0 ? (
                <p style={{ fontFamily: 'var(--font-cond)', fontSize: '0.8rem', color: 'var(--gray)', margin: 0 }}>
                  Ranking disponible tras el próximo sync.
                </p>
              ) : (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {gaRanking.map((r, i) => {
                    const isMe = r.zohoId === metrics.zohoId
                    return (
                      <li key={r.zohoId} style={{
                        display: 'flex', alignItems: 'center', gap: '0.6rem',
                        padding: '0.4rem 0.55rem', borderRadius: 7,
                        background: isMe ? 'rgba(245,166,35,0.14)' : i % 2 === 0 ? '#fafbff' : 'transparent',
                        border: isMe ? '1px solid rgba(245,166,35,0.45)' : '1px solid transparent',
                      }}>
                        <span style={{
                          width: '1.5rem', textAlign: 'center', flexShrink: 0,
                          fontFamily: i < 3 ? 'inherit' : 'var(--font-bebas)',
                          fontSize: i < 3 ? '1rem' : '0.85rem', color: 'var(--gray)',
                        }}>{rankBadge(i + 1)}</span>
                        <a href={`/p/${r.zohoId}`} style={{
                          flex: 1, fontFamily: 'var(--font-body)', fontWeight: isMe ? 700 : 500,
                          fontSize: '0.82rem', color: 'var(--navy)', textDecoration: 'none',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>{r.name}{isMe && ' (tú)'}</a>
                        <span style={{
                          flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                          fontSize: '0.82rem', color: 'var(--orange)',
                        }}>{r.primaryDone ? 'Primario ✓' : `${r.devPoints.toFixed(1)} pts`}</span>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          </div>
        )}

        {competenciaLideres && (
          <div className="detail-card">
            <h3>Competencia Líderes — Desglose</h3>

            <div style={{
              fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
              letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
              marginBottom: '0.5rem',
            }}>
              Tus ventas
            </div>
            <dl>
              <dt>Solar</dt><dd>{competenciaLideres.breakdown.solar.toFixed(1)}</dd>
              <dt>Roofing</dt><dd>{competenciaLideres.breakdown.roofing.toFixed(1)}</dd>
              <dt>Agua</dt><dd>{competenciaLideres.breakdown.water.toFixed(1)}</dd>
              <dt>Anker (PPS)</dt><dd>{competenciaLideres.breakdown.pps.toFixed(1)}</dd>
              <dt>Subtotal</dt><dd>{competenciaLideres.personalPoints.toFixed(1)} pts</dd>
            </dl>

            <div style={{
              fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
              letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
              margin: '0.9rem 0 0.5rem',
            }}>
              Ventas de tus trainees (1ª–4ª)
            </div>
            <dl>
              <dt>Solar</dt><dd>{competenciaLideres.traineeBreakdown.solar.toFixed(1)}</dd>
              <dt>Roofing</dt><dd>{competenciaLideres.traineeBreakdown.roofing.toFixed(1)}</dd>
              <dt>Agua</dt><dd>{competenciaLideres.traineeBreakdown.water.toFixed(1)}</dd>
              <dt>Anker (PPS)</dt><dd>{competenciaLideres.traineeBreakdown.pps.toFixed(1)}</dd>
              <dt>Subtotal</dt><dd>{competenciaLideres.traineePoints.toFixed(1)} pts</dd>
            </dl>

            <dl style={{ marginTop: '0.9rem' }}>
              <dt>Total puntos</dt>
              <dd className="highlight">
                {competenciaLideres.points.toFixed(1)} / {competenciaLideres.minPoints} pts mínimo
                {competenciaLideres.qualified && ' ✓'}
              </dd>
            </dl>

            {/* Top 15 */}
            <div style={{ marginTop: '1rem', borderTop: '1px solid #edf0f8', paddingTop: '0.85rem' }}>
              <div style={{
                fontFamily: 'var(--font-cond)', fontWeight: 800, fontSize: '0.62rem',
                letterSpacing: '0.16em', textTransform: 'uppercase', color: 'var(--orange)',
                marginBottom: '0.6rem',
              }}>
                Top {CLIDERES_TOP_N} — Líderes
              </div>

              {clRanking.length === 0 ? (
                <p style={{ fontFamily: 'var(--font-cond)', fontSize: '0.8rem', color: 'var(--gray)', margin: 0 }}>
                  Ranking disponible tras el próximo sync.
                </p>
              ) : (
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  {clRanking.map((r, i) => {
                    const isMe = r.zohoId === metrics.zohoId
                    return (
                      <li key={r.zohoId} style={{
                        display: 'flex', alignItems: 'center', gap: '0.4rem',
                        padding: '0.4rem 0.45rem', borderRadius: 7,
                        background: isMe ? 'rgba(245,166,35,0.14)' : i % 2 === 0 ? '#fafbff' : 'transparent',
                        border: isMe ? '1px solid rgba(245,166,35,0.45)' : '1px solid transparent',
                      }}>
                        <span style={{
                          width: '1.3rem', textAlign: 'center', flexShrink: 0,
                          fontFamily: i < 3 ? 'inherit' : 'var(--font-bebas)',
                          fontSize: i < 3 ? '1rem' : '0.85rem', color: 'var(--gray)',
                        }}>{rankBadge(i + 1)}</span>
                        <a href={`/p/${r.zohoId}`} style={{
                          flex: 1, minWidth: 0, fontFamily: 'var(--font-body)', fontWeight: isMe ? 700 : 500,
                          fontSize: '0.82rem', color: 'var(--navy)', textDecoration: 'none',
                          whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                        }}>{r.name}{isMe && ' (tú)'}</a>
                        {/* Premio de la posición. Se muestra siempre para que se vea qué
                            está en juego, pero atenuado hasta llegar al mínimo de puntos:
                            sin los 9 pts no se puede cobrar aunque se esté en el top 15. */}
                        <span
                          title={r.qualified ? 'Clasificado' : `Necesita ${CLIDERES_MIN_POINTS} pts para clasificar`}
                          style={{
                            flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                            fontSize: '0.66rem', color: r.qualified ? '#1a7f4b' : '#c3cad8',
                          }}
                        >{money(CLIDERES_PRIZES[i] ?? 0)}</span>
                        <span style={{
                          flexShrink: 0, fontFamily: 'var(--font-cond)', fontWeight: 700,
                          fontSize: '0.8rem', color: 'var(--orange)', minWidth: '3rem', textAlign: 'right',
                        }}>{r.points.toFixed(1)}</span>
                      </li>
                    )
                  })}
                </ol>
              )}
            </div>
          </div>
        )}

        <div className="detail-card">
          <h3>Meta Mensual</h3>
          {(() => {
            const bd: Record<string, number> = (monthly as any).breakdown ?? {}
            return (
              <dl>
                <dt>Mes</dt><dd>{monthly.month}</dd>
                <dt>Solar</dt>
                <dd>{(bd['residential solar'] ?? 0) + (bd['commercial solar'] ?? 0)}</dd>
                <dt>Roofing</dt>
                <dd>{bd['roofing'] ?? 0}</dd>
                <dt>PPS/Anker</dt>
                <dd>{bd['pps'] ?? 0}</dd>
                <dt>Agua</dt>
                <dd>{bd['water products'] ?? 0}</dd>
                <dt>Total</dt><dd className="highlight">{Number.isInteger(monthly.current) ? monthly.current : monthly.current.toFixed(1)} / {monthly.target}</dd>
              </dl>
            )
          })()}
        </div>
      </section>

      {/* Premiaciones */}
      <div className="section-eyebrow">03 — Premiaciones</div>
      <section className="cards-grid">
        <GoalCard
          title="PLINKO"
          current={plinko.current}
          target={plinko.target}
          label={`Meta: ${plinko.target} ventas`}
          sublabel={`Semana del ${plinko.weekStart}`}
          bgImage="/Plinko.jpeg"
          bgPosition="center center"
          bgSize="cover"
          progressIcon="🎯"
          rules={plinkoRules(plinko.role, plinko.target, plinko.weekStart)}
        />

        {ruleta && (
          <GoalCard
            title="RULETA WINDMAR"
            current={ruleta.current}
            target={ruleta.target}
            label={`Meta: ${ruleta.target} ventas`}
            sublabel={ruleta.month}
            bgImage="/Ruleta.png"
            bgPosition="center center"
            bgSize="cover"
            progressIcon="🎡"
            rules={ruletaRules(ruleta.role, ruleta.target)}
          />
        )}

        {!teamBuilder && (
          <GoalCard
            title="GRADUACIÓN"
            current={Number(graduacion.current.toFixed(1))}
            target={graduacion.target}
            label={`${graduacion.target} pts`}
            sublabel={`${graduacion.role.charAt(0).toUpperCase() + graduacion.role.slice(1)} — ${graduacion.month}`}
            bgImage="/bierrete.png"
            bgPosition="center center"
            bgSize="cover"
            unit="pts"
            progressIcon="🎓"
            rules={grad2027
              ? graduacion2027Rules(graduacion.role, grad2027)
              : graduacionRules(graduacion.role, graduacion.target)}
          />
        )}

        {elite && (
          <GoalCard
            title={`${ROL_LABEL[elite.tier].toUpperCase()} ELITE`}
            current={elite.tier === 'consultor' ? Number(elite.requisitos[0].current.toFixed(1)) : elite.cumplidos}
            target={elite.tier === 'consultor' ? elite.requisitos[0].target : elite.total}
            label={elite.tier === 'consultor'
              ? `${elite.requisitos[0].target} pts personales`
              : `${elite.total} requisitos${elite.maintenance ? ' · mantenimiento' : ''}`}
            sublabel={eliteSublabel(elite)}
            gradient="linear-gradient(155deg, #2a1a05 0%, #7a4c10 45%, #D9902F 100%)"
            unit={elite.tier === 'consultor' ? 'pts' : undefined}
            progressIcon="💎"
            rules={eliteRules(elite)}
          />
        )}

        {careerInstall && (
          <GoalCard
            title="CAREER BONUS"
            current={careerInstall.installs}
            target={careerInstall.nextLevel?.n ?? Math.max(careerInstall.installs, 1)}
            label={careerInstall.nextLevel
              ? `${careerInstall.nextLevel.n} instalaciones`
              : 'Nivel máximo'}
            sublabel={careerInstallSublabel(careerInstall)}
            gradient="linear-gradient(155deg, #0b1440 0%, #1e2f8a 55%, #E8862A 100%)"
            progressIcon="🚀"
            rules={careerInstallRules(careerInstall.role)}
          />
        )}

        {showTeamBuilder && teamBuilder && (
          <GoalCard
            title="TEAM BUILDER"
            current={teamBuilder.current}
            target={teamBuilder.target}
            label="10 pts"
            sublabel={`${teamBuilder.breakdown.gerentes} Ger · ${teamBuilder.breakdown.liders} Líd en línea directa`}
            gradient="linear-gradient(155deg, #1A237E 0%, #283593 55%, #3949AB 100%)"
            unit="pts"
            progressIcon="🏆"
            rules={`META: 10 pts (línea directa)

Puntos por miembro activo:
  • Gerente: 5 pts c/u
  • Líder:   2 pts c/u

Solo cuenta tu línea directa (1er nivel).

Tu progreso:
  ${teamBuilder.breakdown.gerentes} gerentes × 5 = ${teamBuilder.breakdown.gerentes * 5} pts
  ${teamBuilder.breakdown.liders} líderes  × 2 = ${teamBuilder.breakdown.liders * 2} pts`}
          />
        )}
      </section>

      {/* Graduation detail */}
      <div className="section-eyebrow">04 — Desglose Premiaciones</div>
      <section className="detail-section">
        <div className="detail-card">
          <h3>Plinko — Semana</h3>
          <dl>
            <dt>Solar</dt>
            <dd>{(plinko.weeklyPipelines['residential solar'] || 0) + (plinko.weeklyPipelines['commercial solar'] || 0) || '—'}</dd>
            <dt>Roofing</dt>
            <dd>{plinko.weeklyPipelines['roofing'] || '—'}</dd>
            <dt>Anker (½)</dt>
            <dd>{plinko.weeklyPipelines['pps'] || '—'}</dd>
            <dt>Water (½)</dt>
            <dd>{plinko.weeklyPipelines['water products'] || '—'}</dd>
            <dt>Semana</dt><dd>{plinko.weekStart}</dd>
            <dt>Total pts</dt>
            <dd className="highlight">{plinko.current} / {plinko.target}</dd>
          </dl>
        </div>

        {ruleta && (
          <div className="detail-card">
            <h3>Ruleta — Mes</h3>
            <dl>
              <dt>Solar</dt>
              <dd>{ruleta.monthlyPipelines['residential solar'] || '—'}</dd>
              <dt>Roofing</dt>
              <dd>{ruleta.monthlyPipelines['roofing'] || '—'}</dd>
              <dt>Mes</dt><dd>{ruleta.month}</dd>
              <dt>Total elegibles</dt>
              <dd className="highlight">{ruleta.current} / {ruleta.target}</dd>
            </dl>
          </div>
        )}

        {!teamBuilder && grad2027 && (
          <div className="detail-card">
            <h3>Graduación — {graduacion.role}</h3>
            <dl>
              <dt>Ventas de 1 pt (≥ $10k o roofing)</dt>
              <dd>{grad2027.ge10k}</dd>
              <dt>Ventas de ½ pt (&lt; $10k)</dt>
              <dd>{grad2027.lt10k}</dd>
              <dt>Personales</dt>
              <dd>{fmtPts(grad2027.personal)} / {grad2027.personalTarget} pts</dd>
              <dt>1ª línea</dt>
              <dd>{fmtPts(grad2027.firstLine)} pts</dd>
              {grad2027.lines === 2 && (<><dt>2ª línea</dt><dd>{fmtPts(grad2027.secondLine)} pts</dd></>)}
              <dt>Total</dt>
              <dd className="highlight">{fmtPts(graduacion.current)} / {graduacion.target}</dd>
            </dl>
          </div>
        )}

        {elite && (
          <div className="detail-card">
            <h3>{ROL_LABEL[elite.tier]} Elite — Desglose</h3>
            <dl>
              {elite.personalByMonth.map(m => (
                <Fragment key={m.month}>
                  <dt>{mesLabel(m.month)}</dt>
                  <dd>{fmtPts(m.points)} pts ({m.ge10k} de 1 pt · {m.lt10k} de ½ pt)</dd>
                </Fragment>
              ))}
              {elite.tier !== 'consultor' && (
                <>
                  <dt>Trainees desarrollados</dt>
                  <dd>{elite.trainees.length ? elite.trainees.map(t => `${t.name} (${t.date})`).join(', ') : '—'}</dd>
                  <dt>Consultores desarrollados</dt>
                  <dd>{elite.consultores.length ? elite.consultores.map(c => `${c.name} (${c.date})`).join(', ') : '—'}</dd>
                </>
              )}
              <dt>Requisitos</dt>
              <dd className="highlight">{elite.cumplidos} / {elite.total}</dd>
            </dl>
          </div>
        )}

        {!teamBuilder && !grad2027 && (
          <div className="detail-card">
            <h3>Graduación — {graduacion.role}</h3>
            {(() => {
              const gb: Record<string, number> = (graduacion as any).breakdown ?? {}
              return (
                <dl>
                  <dt>Solar</dt>
                  <dd>{((gb['residential solar'] ?? 0) + (gb['commercial solar'] ?? 0)).toFixed(1)} pts</dd>
                  <dt>Roofing</dt>
                  <dd>{(gb['roofing'] ?? 0).toFixed(1)} pts</dd>
                  <dt>PPS/Anker</dt>
                  <dd>{(gb['pps'] ?? 0).toFixed(1)} pts</dd>
                  <dt>Agua</dt>
                  <dd>{(gb['water products'] ?? 0).toFixed(1)} pts</dd>
                  <dt>Total</dt>
                  <dd className="highlight">{graduacion.current.toFixed(1)} / {graduacion.target}</dd>
                </dl>
              )
            })()}
          </div>
        )}

        {showTeamBuilder && teamBuilder && (
          <div className="detail-card">
            <h3>Team Builder</h3>
            <dl>
              <dt>Gerentes en línea directa</dt>
              <dd>{teamBuilder.breakdown.gerentes} × 5 pts = {teamBuilder.breakdown.gerentes * 5} pts</dd>
              <dt>Líderes en línea directa</dt>
              <dd>{teamBuilder.breakdown.liders} × 2 pts = {teamBuilder.breakdown.liders * 2} pts</dd>
              <dt>Total</dt>
              <dd className="highlight">{teamBuilder.current} / {teamBuilder.target} pts</dd>
            </dl>
          </div>
        )}
      </section>

      <footer className="dashboard-footer">
        Actualizado: {new Date(metrics.updatedAt).toLocaleString('es-PR', { timeZone: 'America/Puerto_Rico' })}
        {' · '}Las ventas cerradas después de esa hora aparecen en el próximo sync
      </footer>
    </main>
  )
}
