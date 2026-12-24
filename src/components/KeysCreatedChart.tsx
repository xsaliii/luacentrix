import { useId, useRef, useState } from 'react'
import { formatNumber } from './ui'

type Point = { date: Date; total: number }

const LEFT = 44
const RIGHT = 740
const TOP = 24
const BASE = 190
const PLOT_W = RIGHT - LEFT
const PLOT_H = BASE - TOP

function niceCeiling(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 4
  if (value <= 4) return 4
  const pow = Math.pow(10, Math.floor(Math.log10(value)))
  const n = value / pow
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10
  return step * pow
}

function dateLabel(date: Date): string {
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function KeysCreatedChart({ history, days }: { history: Point[]; days: number }) {
  const gradientId = `keys-created-${useId().replace(/:/g, '')}`
  const totals = history.map(point => point.total)
  const total = totals.reduce((sum, value) => sum + value, 0)
  const peak = Math.max(0, ...totals)
  const ceiling = niceCeiling(peak)
  const n = history.length
  const span = Math.max(1, n - 1)
  const xAt = (index: number) => LEFT + (index / span) * PLOT_W
  const yAt = (value: number) => BASE - (value / ceiling) * PLOT_H
  const linePoints = history.map((point, index) => `${xAt(index)},${yAt(point.total)}`)
  const areaPath = n > 0
    ? `M ${xAt(0)},${BASE} L ${linePoints.join(' L ')} L ${xAt(n - 1)},${BASE} Z`
    : ''
  const empty = total === 0
  const lastIndex = n - 1
  const lastPoint = history[lastIndex]
  const labelEvery = days <= 7 ? 1 : Math.max(1, Math.ceil(days / 6))
  const yTicks = [0, 1, 2, 3, 4].map(step => ({ value: ceiling - step * (ceiling / 4), y: TOP + step * (PLOT_H / 4) }))
  const svgRef = useRef<SVGSVGElement>(null)
  const [activeIndex, setActiveIndex] = useState<number | null>(null)
  const titleText = `Keys created in the last ${days} days`
  const descText = empty
    ? `No keys created in the last ${days} days.`
    : `${total} keys created in the last ${days} days. Daily counts range from 0 to ${peak}. Latest day ${dateLabel(lastPoint.date)} has ${lastPoint.total}.`

  return <div className="chart-wrap">
    <svg key={`${days}-${total}`} ref={svgRef} className="execution-chart" viewBox="0 0 770 245" role="img" aria-label={titleText} preserveAspectRatio="xMidYMid meet" onMouseMove={event => { const rect = svgRef.current?.getBoundingClientRect(); if (!rect || !history.length) return; const x = (event.clientX - rect.left) / rect.width * 770; const nearest = Math.round(((x - LEFT) / PLOT_W) * span); setActiveIndex(Math.max(0, Math.min(history.length - 1, nearest))) }} onMouseLeave={() => setActiveIndex(null)}>
      <title>{titleText}</title>
      <desc>{descText}</desc>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      {yTicks.map((tick, index) => <g key={index}>
        <line x1={LEFT} y1={tick.y} x2={RIGHT} y2={tick.y} className="chart-grid" />
        <text x={LEFT - 8} y={tick.y + 4} textAnchor="end" className="chart-label chart-axis-label">{formatNumber(Math.round(tick.value))}</text>
      </g>)}
      <line x1={LEFT} y1={BASE} x2={RIGHT} y2={BASE} className="chart-baseline" />
      {!empty && <>
        <path d={areaPath} className="chart-area" fill={`url(#${gradientId})`} />
        <polyline points={linePoints.join(' ')} fill="none" className="chart-line" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" />
        {activeIndex !== null && history[activeIndex] && <><line x1={xAt(activeIndex)} y1={TOP} x2={xAt(activeIndex)} y2={BASE} className="chart-crosshair" /><circle cx={xAt(activeIndex)} cy={yAt(history[activeIndex].total)} r={6} className="chart-point-active" /></>}
        {history.map((point, index) => {
          const cx = xAt(index)
          const cy = yAt(point.total)
          const isLast = index === lastIndex
          const label = `${dateLabel(point.date)}: ${point.total} key${point.total === 1 ? '' : 's'}`
          return <g key={index}>
            <circle cx={cx} cy={cy} r={isLast ? 5 : 3.5} className="chart-point" tabIndex={0} role="img" aria-label={label} onFocus={() => setActiveIndex(index)} onBlur={() => setActiveIndex(null)}>
              <title>{label}</title>
            </circle>
            {(index % labelEvery === 0 || isLast) && <text x={cx} y={218} textAnchor={index === 0 ? 'start' : isLast ? 'end' : 'middle'} className="chart-label">{dateLabel(point.date)}</text>}
          </g>
        })}
        {lastPoint && <text x={Math.min(xAt(lastIndex) + 8, RIGHT)} y={Math.max(yAt(lastPoint.total) - 10, TOP + 8)} textAnchor="end" className="chart-label chart-callout">{formatNumber(lastPoint.total)}</text>}
      </>}
      {empty && <text x={(LEFT + RIGHT) / 2} y={(TOP + BASE) / 2} textAnchor="middle" className="chart-label">No keys created in this period</text>}
    </svg>
    {activeIndex !== null && history[activeIndex] && <div className="chart-tooltip" style={{ left: `${(xAt(activeIndex) / 770) * 100}%`, top: `${(yAt(history[activeIndex].total) / 245) * 100}%`, transform: `translate(${xAt(activeIndex) / 770 < 0.18 ? '-12%' : xAt(activeIndex) / 770 > 0.82 ? '-88%' : '-50%'}, -130%)` }} role="status"><strong>{formatNumber(history[activeIndex].total)} keys</strong><span>{dateLabel(history[activeIndex].date)}</span></div>}
    {empty && <p className="chart-empty" role="status">No keys created in the last {days} days. Generate keys to see activity here.</p>}
    <table className="sr-only">
      <caption>Keys created per day in the last {days} days</caption>
      <thead><tr><th scope="col">Date</th><th scope="col">Keys created</th></tr></thead>
      <tbody>{history.map((point, index) => <tr key={index}><th scope="row">{point.date.toLocaleDateString()}</th><td>{point.total}</td></tr>)}</tbody>
    </table>
  </div>
}
