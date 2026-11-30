import { useId, useMemo, useState } from 'react';
import useElementWidth from './useElementWidth.js';
import { formatCount, formatScore, RISK_THRESHOLDS, shortDate } from './dashboardModels.js';
import { formatDateOnly } from '../utils/dateTime.js';

const PAD = Object.freeze({ left: 36, right: 14, top: 14, bottom: 30 });
const isoDay = (day) => new Date(day * 86400000).toISOString().slice(0, 10);

function describe(point) {
  return `${formatDateOnly(point.date)}: average risk score ${formatScore(point.average)} out of 100; ${formatCount(point.high)} high, ${formatCount(point.medium)} medium, ${formatCount(point.low)} low; ${formatCount(point.alerts)} alerts created.`;
}

// Daily average risk score. Only days the backend reports an average for are
// plotted; lines connect consecutive days only, so gaps stay visible.
export default function RiskTrendChart({ model, period, label }) {
  const [ref, width] = useElementWidth(640);
  const [active, setActive] = useState(null);
  const [announce, setAnnounce] = useState('');
  const captionId = useId();
  const height = width < 520 ? 196 : 236;
  const innerWidth = Math.max(10, width - PAD.left - PAD.right);
  const innerHeight = height - PAD.top - PAD.bottom;
  const { observations, segments, start, end } = model;
  const span = Math.max(0, (end ?? 0) - (start ?? 0));
  const x = (day) => PAD.left + (span ? ((day - start) / span) * innerWidth : innerWidth / 2);
  const y = (value) => PAD.top + (1 - Math.min(100, Math.max(0, value)) / 100) * innerHeight;

  const geometry = useMemo(() => segments.map((segment) => {
    const points = segment.map((point) => [x(point.day), y(point.average)]);
    const line = points.map(([px, py], index) => `${index ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join(' ');
    const base = (PAD.top + innerHeight).toFixed(1);
    const area = points.length > 1 ? `${line} L${points.at(-1)[0].toFixed(1)},${base} L${points[0][0].toFixed(1)},${base} Z` : null;
    return { line: points.length > 1 ? line : null, area };
  }), [segments, width, start, end]); // geometry depends on the measured width

  const ticks = useMemo(() => {
    if (start === null || end === null) return [];
    const count = Math.min(span + 1, width < 520 ? 3 : 5);
    if (count <= 1) return [start];
    return Array.from({ length: count }, (_, index) => Math.round(start + (span * index) / (count - 1)));
  }, [start, end, span, width]);

  const focus = (index, fromKeyboard) => {
    const point = observations[index];
    if (!point) return;
    setActive(index);
    if (fromKeyboard) setAnnounce(describe(point));
  };
  const onPointerMove = (event) => {
    const box = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - box.left;
    let best = 0;
    observations.forEach((point, index) => { if (Math.abs(x(point.day) - px) < Math.abs(x(observations[best].day) - px)) best = index; });
    focus(best, false);
  };
  const onKeyDown = (event) => {
    const last = observations.length - 1;
    const current = active ?? last;
    const next = { ArrowLeft: current - 1, ArrowRight: current + 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    focus(Math.max(0, Math.min(last, next)), true);
  };
  const point = active !== null ? observations[active] : null;
  const showDots = observations.length <= 45;
  const tooltipLeft = point ? Math.min(Math.max(x(point.day), 96), width - 96) : 0;
  const tooltipBelow = point ? y(point.average) < 96 : false;

  return <figure className="trend-chart" aria-labelledby={captionId}>
    <figcaption id={captionId} className="sr-only">{label}. {observations.length} of {model.totalDays} days have risk observations. Use the arrow keys to read each day.</figcaption>
    <div ref={ref} className="trend-chart-canvas" tabIndex={0} role="group" aria-label={`${label}. Use left and right arrow keys to inspect days with observations.`}
      onKeyDown={onKeyDown} onFocus={() => { if (active === null) focus(observations.length - 1, true); }} onBlur={() => setActive(null)}
      onPointerMove={onPointerMove} onPointerLeave={() => setActive(null)}>
      <svg key={period} width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${captionId}-fill`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="var(--color-primary)" stopOpacity="0.16" />
            <stop offset="100%" stopColor="var(--color-primary)" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0, 25, 50, 75, 100].map((value) => <g key={value} className="trend-grid">
          <line x1={PAD.left} x2={width - PAD.right} y1={y(value)} y2={y(value)}
            className={value === RISK_THRESHOLDS.high ? 'is-high' : value === RISK_THRESHOLDS.medium ? 'is-medium' : undefined} />
          <text x={PAD.left - 8} y={y(value)} dy="0.32em" textAnchor="end">{value}</text>
        </g>)}
        {ticks.map((day, index) => <text key={day} className="trend-axis" x={x(day)} y={height - 8}
          textAnchor={ticks.length === 1 ? 'middle' : index === 0 ? 'start' : index === ticks.length - 1 ? 'end' : 'middle'}>{shortDate(isoDay(day))}</text>)}
        {geometry.map((shape, index) => shape.area && <path key={`a${index}`} className="trend-area" d={shape.area} fill={`url(#${captionId}-fill)`} />)}
        {geometry.map((shape, index) => shape.line && <path key={`l${index}`} className="trend-line" d={shape.line} pathLength="1" />)}
        {observations.map((item, index) => {
          const isolated = segments.some((segment) => segment.length === 1 && segment[0] === item);
          if (!showDots && !isolated && index !== active) return null;
          return <circle key={item.date} className={`trend-dot${isolated ? ' is-isolated' : ''}`} cx={x(item.day)} cy={y(item.average)} r={isolated ? 4.5 : 3} />;
        })}
        {point && <g className="trend-focus">
          <line x1={x(point.day)} x2={x(point.day)} y1={PAD.top} y2={PAD.top + innerHeight} />
          <circle cx={x(point.day)} cy={y(point.average)} r="6" />
        </g>}
      </svg>
      {point && <div className={`chart-tooltip${tooltipBelow ? ' is-below' : ''}`} style={{ left: tooltipLeft, top: y(point.average) }} aria-hidden="true">
        <strong>{formatDateOnly(point.date)}</strong>
        <span className="chart-tooltip-row"><span>Average risk score</span><b>{formatScore(point.average)}</b></span>
        <span className="chart-tooltip-levels">
          <span className="is-high">High {formatCount(point.high)}</span>
          <span className="is-medium">Medium {formatCount(point.medium)}</span>
          <span className="is-low">Low {formatCount(point.low)}</span>
        </span>
        <span className="chart-tooltip-row"><span>Alerts created</span><b>{formatCount(point.alerts)}</b></span>
      </div>}
    </div>
    <span className="sr-only" aria-live="polite">{announce}</span>
    <table className="sr-only">
      <caption>{label}</caption>
      <thead><tr><th scope="col">Date</th><th scope="col">Average risk score</th><th scope="col">High</th><th scope="col">Medium</th><th scope="col">Low</th><th scope="col">Alerts created</th></tr></thead>
      <tbody>{observations.map((item) => <tr key={item.date}><th scope="row">{formatDateOnly(item.date)}</th><td>{formatScore(item.average)}</td><td>{item.high}</td><td>{item.medium}</td><td>{item.low}</td><td>{item.alerts}</td></tr>)}</tbody>
    </table>
  </figure>;
}
