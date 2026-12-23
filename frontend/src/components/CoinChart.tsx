import { useEffect, useImperativeHandle, useRef, forwardRef } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type SeriesMarker,
  type Time,
  type UTCTimestamp,
  type WhitespaceData,
} from 'lightweight-charts';
import { isBuy, isNum, isSell, priceDecimals, signalLabel } from '../format';
import type { Analysis, Kline, TimeValue } from '../types';

/** Display chart times in the browser's local timezone (lightweight-charts renders UTC). */
const TZ_OFFSET = -new Date().getTimezoneOffset() * 60;
const toTime = (sec: number) => (sec + TZ_OFFSET) as UTCTimestamp;

const C = {
  bg: '#111823',
  grid: 'rgba(43, 49, 57, 0.55)',
  text: '#848e9c',
  border: '#2b3139',
  up: '#0ecb81',
  down: '#f6465d',
  upA: 'rgba(14, 203, 129, 0.35)',
  downA: 'rgba(246, 70, 93, 0.35)',
  ema20: '#f0b90b',
  ema50: '#38bdf8',
  ema200: '#fb923c',
  bb: 'rgba(132, 142, 156, 0.75)',
  bbMid: 'rgba(132, 142, 156, 0.4)',
  forecast: '#22d3ee',
  band: 'rgba(34, 211, 238, 0.55)',
  rsi: '#2dd4bf',
  macd: '#38bdf8',
  macdSig: '#f0b90b',
};

export interface ChartHandle {
  updateBar: (k: Kline) => void;
}

interface Props {
  klines: Kline[];
  analysis: Analysis | null;
  showEma: boolean;
  showBB: boolean;
  showForecast: boolean;
  showLevels: boolean;
  showMarkers: boolean;
  /** changes to this key reset the viewport (e.g. symbol+interval) */
  viewKey: string;
}

const baseOptions = (height: number) => ({
  height,
  layout: {
    background: { type: ColorType.Solid, color: C.bg },
    textColor: C.text,
    fontFamily: 'Inter Variable, IBM Plex Sans Arabic, system-ui, sans-serif',
    fontSize: 11,
  },
  grid: { vertLines: { color: C.grid }, horzLines: { color: C.grid } },
  crosshair: { mode: CrosshairMode.Normal },
  rightPriceScale: { borderColor: C.border, minimumWidth: 80 },
  timeScale: { borderColor: C.border, timeVisible: true, secondsVisible: false, rightOffset: 4 },
  localization: { locale: 'en-US' },
});

const line = (arr: TimeValue[] | undefined | null) =>
  (arr ?? []).filter((p) => p && isNum(p.value) && isNum(p.time)).map((p) => ({ time: toTime(p.time), value: p.value }));

function dedupeSorted<T extends { time: UTCTimestamp }>(arr: T[]): T[] {
  const sorted = [...arr].sort((a, b) => a.time - b.time);
  const out: T[] = [];
  for (const p of sorted) {
    if (out.length && out[out.length - 1].time === p.time) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

export const CoinChart = forwardRef<ChartHandle, Props>(function CoinChart(
  { klines, analysis, showEma, showBB, showForecast, showLevels, showMarkers, viewKey },
  ref,
) {
  const mainEl = useRef<HTMLDivElement>(null);
  const rsiEl = useRef<HTMLDivElement>(null);
  const macdEl = useRef<HTMLDivElement>(null);

  const s = useRef<{
    main: IChartApi;
    rsiChart: IChartApi;
    macdChart: IChartApi;
    candles: ISeriesApi<'Candlestick'>;
    volume: ISeriesApi<'Histogram'>;
    ema20: ISeriesApi<'Line'>;
    ema50: ISeriesApi<'Line'>;
    ema200: ISeriesApi<'Line'>;
    bbU: ISeriesApi<'Line'>;
    bbM: ISeriesApi<'Line'>;
    bbL: ISeriesApi<'Line'>;
    fc: ISeriesApi<'Line'>;
    fcL: ISeriesApi<'Line'>;
    fcU: ISeriesApi<'Line'>;
    rsi: ISeriesApi<'Line'>;
    rsiWs: ISeriesApi<'Line'>;
    rsiWsF: ISeriesApi<'Line'>;
    macd: ISeriesApi<'Line'>;
    macdSig: ISeriesApi<'Line'>;
    macdHist: ISeriesApi<'Histogram'>;
    macdWs: ISeriesApi<'Line'>;
    macdWsF: ISeriesApi<'Line'>;
    priceLines: IPriceLine[];
  } | null>(null);
  const lastView = useRef<string>('');
  const lastBarTime = useRef<number>(0);

  // Create charts once
  useEffect(() => {
    if (!mainEl.current || !rsiEl.current || !macdEl.current) return;
    const main = createChart(mainEl.current, { ...baseOptions(mainEl.current.clientHeight || 460), autoSize: true });
    const rsiChart = createChart(rsiEl.current, { ...baseOptions(rsiEl.current.clientHeight || 130), autoSize: true });
    const macdChart = createChart(macdEl.current, { ...baseOptions(macdEl.current.clientHeight || 130), autoSize: true });
    rsiChart.applyOptions({ timeScale: { visible: false } });
    macdChart.applyOptions({ timeScale: { visible: true } });
    main.applyOptions({ timeScale: { visible: true } });

    const candles = main.addCandlestickSeries({
      upColor: C.up,
      downColor: C.down,
      borderUpColor: C.up,
      borderDownColor: C.down,
      wickUpColor: C.up,
      wickDownColor: C.down,
    });
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.06, bottom: 0.22 } });

    const volume = main.addHistogramSeries({
      priceScaleId: 'vol',
      priceFormat: { type: 'volume' },
      lastValueVisible: false,
      priceLineVisible: false,
    });
    main.priceScale('vol').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 }, visible: false });

    const mk = (color: string, width: 1 | 2 | 3 | 4 = 1, style: LineStyle = LineStyle.Solid, title = '') =>
      main.addLineSeries({
        color,
        lineWidth: width,
        lineStyle: style,
        priceLineVisible: false,
        lastValueVisible: false,
        crosshairMarkerVisible: false,
        title,
      });

    const ema20 = mk(C.ema20, 1);
    const ema50 = mk(C.ema50, 1);
    const ema200 = mk(C.ema200, 2);
    const bbU = mk(C.bb, 1, LineStyle.Dotted);
    const bbM = mk(C.bbMid, 1, LineStyle.Dotted);
    const bbL = mk(C.bb, 1, LineStyle.Dotted);
    const fc = main.addLineSeries({
      color: C.forecast,
      lineWidth: 2,
      lineStyle: LineStyle.Dashed,
      priceLineVisible: false,
      lastValueVisible: true,
      title: 'توقع AI',
    });
    const fcL = mk(C.band, 1, LineStyle.SparseDotted);
    const fcU = mk(C.band, 1, LineStyle.SparseDotted);

    // RSI pane
    const rsiWs = rsiChart.addLineSeries({ visible: false });
    const rsiWsF = rsiChart.addLineSeries({ visible: false });
    const rsi = rsiChart.addLineSeries({ color: C.rsi, lineWidth: 2, priceLineVisible: false, title: 'RSI' });
    rsi.createPriceLine({ price: 70, color: C.downA, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
    rsi.createPriceLine({ price: 30, color: C.upA, lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: '' });
    rsi.createPriceLine({ price: 50, color: C.grid, lineStyle: LineStyle.Dotted, lineWidth: 1, axisLabelVisible: false, title: '' });
    rsi.applyOptions({ autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });

    // MACD pane
    const macdWs = macdChart.addLineSeries({ visible: false });
    const macdWsF = macdChart.addLineSeries({ visible: false });
    const macdHist = macdChart.addHistogramSeries({ priceLineVisible: false, lastValueVisible: false });
    const macd = macdChart.addLineSeries({ color: C.macd, lineWidth: 2, priceLineVisible: false, title: 'MACD' });
    const macdSig = macdChart.addLineSeries({ color: C.macdSig, lineWidth: 1, priceLineVisible: false, title: 'Signal' });

    s.current = {
      main, rsiChart, macdChart, candles, volume, ema20, ema50, ema200, bbU, bbM, bbL, fc, fcL, fcU,
      rsi, rsiWs, rsiWsF, macd, macdSig, macdHist, macdWs, macdWsF, priceLines: [],
    };

    // Sync time scales by logical range (all charts carry the same time points via whitespace series)
    const charts = [main, rsiChart, macdChart];
    let syncing = false;
    const unsubs = charts.map((src) => {
      const handler = (range: LogicalRange | null) => {
        if (syncing || !range) return;
        syncing = true;
        for (const c of charts) if (c !== src) c.timeScale().setVisibleLogicalRange(range);
        syncing = false;
      };
      src.timeScale().subscribeVisibleLogicalRangeChange(handler);
      return () => src.timeScale().unsubscribeVisibleLogicalRangeChange(handler);
    });

    // Crosshair sync
    const crossUnsubs = charts.map((src) => {
      const handler = (param: { time?: Time }) => {
        for (const c of charts) {
          if (c === src) continue;
          if (!param.time) {
            c.clearCrosshairPosition();
            continue;
          }
          const ser = c === main ? candles : c === rsiChart ? rsiWs : macdWs;
          try {
            c.setCrosshairPosition(NaN, param.time, ser);
          } catch {
            /* ignore */
          }
        }
      };
      src.subscribeCrosshairMove(handler);
      return () => src.unsubscribeCrosshairMove(handler);
    });

    return () => {
      unsubs.forEach((u) => u());
      crossUnsubs.forEach((u) => u());
      main.remove();
      rsiChart.remove();
      macdChart.remove();
      s.current = null;
    };
  }, []);

  // Data
  useEffect(() => {
    const r = s.current;
    if (!r) return;
    const bars = dedupeSorted(
      klines
        .filter((k) => isNum(k.time) && isNum(k.open) && isNum(k.close))
        .map((k) => ({ time: toTime(k.time), open: k.open, high: k.high, low: k.low, close: k.close, volume: k.volume })),
    );

    const lastPrice = bars.length ? bars[bars.length - 1].close : analysis?.price ?? null;
    const prec = priceDecimals(lastPrice);
    const fmt = { type: 'price' as const, precision: prec, minMove: Math.pow(10, -prec) };
    for (const ser of [r.candles, r.ema20, r.ema50, r.ema200, r.bbU, r.bbM, r.bbL, r.fc, r.fcL, r.fcU]) {
      ser.applyOptions({ priceFormat: fmt });
    }

    r.candles.setData(bars.map(({ volume: _v, ...b }) => b));
    r.volume.setData(bars.map((b) => ({ time: b.time, value: b.volume, color: b.close >= b.open ? C.upA : C.downA })));
    lastBarTime.current = bars.length ? bars[bars.length - 1].time : 0;

    const series = analysis?.indicators?.series ?? {};
    r.ema20.setData(dedupeSorted(line(series.ema20)));
    r.ema50.setData(dedupeSorted(line(series.ema50)));
    r.ema200.setData(dedupeSorted(line(series.ema200)));
    r.bbU.setData(dedupeSorted(line(series.bb_upper)));
    r.bbM.setData(dedupeSorted(line(series.bb_mid)));
    r.bbL.setData(dedupeSorted(line(series.bb_lower)));

    // Forecast: dashed line starting from last close extending into the future
    const fcRaw = (analysis?.forecast ?? []).filter((p) => p && isNum(p.time) && isNum(p.value));
    const lastT = lastBarTime.current;
    const future = fcRaw.map((p) => ({ ...p, t: toTime(p.time) })).filter((p) => !lastT || p.t > lastT);
    const anchor = lastT && lastPrice !== null && future.length ? [{ time: lastT as UTCTimestamp, value: lastPrice }] : [];
    r.fc.setData(dedupeSorted([...anchor, ...future.map((p) => ({ time: p.t, value: p.value }))]));
    r.fcL.setData(
      dedupeSorted([...anchor, ...future.filter((p) => isNum(p.lower)).map((p) => ({ time: p.t, value: p.lower as number }))]),
    );
    r.fcU.setData(
      dedupeSorted([...anchor, ...future.filter((p) => isNum(p.upper)).map((p) => ({ time: p.t, value: p.upper as number }))]),
    );

    // Sub panes: whitespace with all candle times + forecast times so logical indices align
    const ws: WhitespaceData[] = bars.map((b) => ({ time: b.time }));
    const wsF: WhitespaceData[] = dedupeSorted(future.map((p) => ({ time: p.t }))).map((p) => ({ time: p.time }));
    r.rsiWs.setData(ws);
    r.rsiWsF.setData(wsF);
    r.macdWs.setData(ws);
    r.macdWsF.setData(wsF);
    r.rsi.setData(dedupeSorted(line(series.rsi)));
    r.macd.setData(dedupeSorted(line(series.macd)));
    r.macdSig.setData(dedupeSorted(line(series.macd_signal)));
    r.macdHist.setData(
      dedupeSorted(line(series.macd_hist)).map((p) => ({ ...p, color: p.value >= 0 ? C.upA : C.downA })),
    );

    // Support / resistance
    r.priceLines.forEach((pl) => r.candles.removePriceLine(pl));
    r.priceLines = [];
    if (showLevels) {
      (analysis?.levels?.support ?? []).filter(isNum).forEach((p, i) => {
        r.priceLines.push(
          r.candles.createPriceLine({
            price: p,
            color: C.up,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `دعم ${i + 1}`,
          }),
        );
      });
      (analysis?.levels?.resistance ?? []).filter(isNum).forEach((p, i) => {
        r.priceLines.push(
          r.candles.createPriceLine({
            price: p,
            color: C.down,
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: `مقاومة ${i + 1}`,
          }),
        );
      });
    }

    // Markers: signal history + patterns
    const markers: SeriesMarker<Time>[] = [];
    if (showMarkers) {
      for (const m of analysis?.history_markers ?? []) {
        if (!m || !isNum(m.time)) continue;
        const buy = isBuy(m.type);
        const sell = isSell(m.type);
        if (!buy && !sell) continue;
        markers.push({
          time: toTime(m.time),
          position: buy ? 'belowBar' : 'aboveBar',
          color: buy ? C.up : C.down,
          shape: buy ? 'arrowUp' : 'arrowDown',
          text: signalLabel(m.type),
        });
      }
      for (const p of analysis?.patterns ?? []) {
        if (!p || !isNum(p.time)) continue;
        const bull = p.direction === 'bullish';
        markers.push({
          time: toTime(p.time),
          position: bull ? 'belowBar' : 'aboveBar',
          color: bull ? '#5eead4' : '#fda4af',
          shape: 'circle',
          text: p.name,
        });
      }
    }
    markers.sort((a, b) => (a.time as number) - (b.time as number));
    r.candles.setMarkers(markers);

    // Viewport: on symbol/interval change show the last ~160 candles + forecast
    if (lastView.current !== viewKey && bars.length) {
      lastView.current = viewKey;
      const total = bars.length + wsF.length;
      const from = Math.max(0, bars.length - (window.innerWidth < 650 ? 43 : 105));
      r.main.timeScale().setVisibleLogicalRange({ from, to: total + 3 });
    }
  }, [klines, analysis, showLevels, showMarkers, viewKey]);

  // Visibility toggles
  useEffect(() => {
    const r = s.current;
    if (!r) return;
    r.ema20.applyOptions({ visible: showEma });
    r.ema50.applyOptions({ visible: showEma });
    r.ema200.applyOptions({ visible: showEma });
    r.bbU.applyOptions({ visible: showBB });
    r.bbM.applyOptions({ visible: showBB });
    r.bbL.applyOptions({ visible: showBB });
    r.fc.applyOptions({ visible: showForecast });
    r.fcL.applyOptions({ visible: showForecast });
    r.fcU.applyOptions({ visible: showForecast });
  }, [showEma, showBB, showForecast]);

  useImperativeHandle(
    ref,
    () => ({
      updateBar: (k: Kline) => {
        const r = s.current;
        if (!r || !isNum(k.time) || !isNum(k.close)) return;
        const t = toTime(k.time);
        if (lastBarTime.current && t < lastBarTime.current) return; // stale
        try {
          r.candles.update({ time: t, open: k.open, high: k.high, low: k.low, close: k.close });
          r.volume.update({ time: t, value: k.volume, color: k.close >= k.open ? C.upA : C.downA });
          if (t > lastBarTime.current) {
            r.rsiWs.update({ time: t });
            r.macdWs.update({ time: t });
          }
          lastBarTime.current = t;
        } catch {
          /* ignore out-of-order updates */
        }
      },
    }),
    [],
  );

  return (
    <div className="chart-stack">
      <div className="chart-legend">
        {showEma&&<><span style={{ color: C.ema20 }}>EMA20</span>
        <span style={{ color: C.ema50 }}>EMA50</span>
        <span style={{ color: C.ema200 }}>EMA200</span></>}
        {showBB&&<span style={{ color: C.bb }}>Bollinger</span>}
        {showForecast&&<span style={{ color: C.forecast }}>توقع النموذج</span>}
      </div>
      <div ref={mainEl} className="chart-main" />
      <div className="pane-label">RSI (14)</div>
      <div ref={rsiEl} className="chart-sub" />
      <div className="pane-label">MACD</div>
      <div ref={macdEl} className="chart-sub" />
    </div>
  );
});
