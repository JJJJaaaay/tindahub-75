import * as React from "react";
import * as echarts from "echarts/core";
import { BarChart, LineChart, PieChart } from "echarts/charts";
import { GridComponent, LegendComponent, TooltipComponent } from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";

echarts.use([BarChart, LineChart, PieChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer]);

const DARK_DEFAULTS = {
  color: ["#2dd4bf", "#38bdf8", "#fbbf24", "#a78bfa", "#fb7185", "#34d399"],
  textStyle: { fontFamily: "inherit", color: "#e6f1f4" },
  tooltip: {
    backgroundColor: "#0d1825",
    borderColor: "rgba(148,194,205,0.25)",
    textStyle: { color: "#e6f1f4", fontSize: 12 },
  },
  legend: { textStyle: { color: "#93aab8", fontSize: 11 } },
  categoryAxis: { axisLine: { lineStyle: { color: "rgba(148,194,205,0.2)" } }, axisLabel: { color: "#93aab8" }, splitLine: { show: false } },
  valueAxis: { axisLine: { show: false }, axisLabel: { color: "#93aab8" }, splitLine: { lineStyle: { color: "rgba(148,194,205,0.1)" } } },
};

export function Chart({ option, height = 260, label }: { option: echarts.EChartsCoreOption; height?: number; label: string }) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current);
    chart.setOption({ ...DARK_DEFAULTS, ...option } as echarts.EChartsCoreOption);
    const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => chart.resize()) : null;
    ro?.observe(ref.current);
    const onResize = () => chart.resize();
    window.addEventListener("resize", onResize);
    return () => { ro?.disconnect(); window.removeEventListener("resize", onResize); chart.dispose(); };
  }, [option]);
  return <div ref={ref} role="img" aria-label={label} style={{ height, width: "100%" }} />;
}
