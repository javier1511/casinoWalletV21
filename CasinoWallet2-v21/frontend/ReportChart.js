import * as echarts from "./ChartLibrary.js";
import { createFrameResize } from "./FrameResize.js";

/* =========================================================
   REPORT CHART

   Objetivo: representar series de reportes largos sin perder
   legibilidad. Nunca modifica importes recibidos del API.

   Parámetros:
   - labels: fechas, meses o categorías.
   - series: {name, data, type} por indicador.
   - currency: muestra unidades MXN cuando corresponde.
   - initialVisible: cantidad inicial de indicadores visibles.
   - horizontal: compara categorías mediante barras horizontales.

   El zoom y la leyenda sólo modifican la visualización.
========================================================= */
class ReportChart {
    constructor(container) {
        this.container = container;
        this.chart = null;
        this.observer = null;
        this.resizeFrame = null;
        this.resize = () => this.resizeFrame?.schedule();
    }
    render({
        labels = [],
        series = [],
        currency = true,
        initialVisible = 3,
        horizontal = false,
        unit = "",
        decimals = 0,
        title = "",
        description = "",
    }) {
        if (!this.container) {
            return;
        }
        this.container.classList.add("report-chart-view");
        if (title && !this.heading) {
            this.heading = document.createElement("h2");
            this.heading.className = "report-chart-title";
            this.note = document.createElement("p");
            this.note.className = "analytics-chart-note";
            this.container.before(this.heading, this.note);
        }
        if (this.heading) {
            this.heading.textContent = title;
            this.note.textContent = description;
        }
        if (!this.chart) {
            this.chart =
                echarts.getInstanceByDom(this.container) ??
                echarts.init(this.container);
            const view = this.container.ownerDocument.defaultView;
            this.view = view;
            this.resizeFrame = createFrameResize(view, () => {
                const { clientWidth, clientHeight } = this.container;
                return clientWidth > 0 && clientHeight > 0
                    ? `${clientWidth}:${clientHeight}:${view.devicePixelRatio || 1}`
                    : null;
            }, () => this.chart?.resize());
            view.addEventListener("resize", this.resize, {
                passive: true,
            });
            if (typeof view.ResizeObserver !== "undefined") {
                this.observer = new view.ResizeObserver(this.resize);
                this.observer.observe(this.container);
            }
        }
        const money = (value) => {
            if (value == null || !Number.isFinite(Number(value))) {
                return "Sin verificar";
            } else {
                return (
                    new Intl.NumberFormat("es-MX", {
                        style: currency ? "currency" : "decimal",
                        ...(currency
                            ? {
                                  currency: "MXN",
                              }
                            : {
                                  maximumFractionDigits: decimals,
                              }),
                    }).format(Number(value)) + (unit ? ` ${unit}` : "")
                );
            }
        };
        const visibleSeries = Math.max(
            1,
            Math.min(initialVisible, series.length),
        );
        const categoryWidth = Math.max(
            110,
            visibleSeries * (currency ? 95 : 65),
        );
        const visibleItems = horizontal
            ? Math.max(
                  2,
                  Math.floor(
                      ((this.container.clientHeight || 460) - 150) /
                          (visibleSeries * 28),
                  ),
              )
            : Math.max(
                  1,
                  Math.min(
                      10,
                      Math.floor(
                          ((this.container.clientWidth || 900) - 140) /
                              categoryWidth,
                      ),
                  ),
              );
        const many = labels.length > visibleItems;
        const visible = Object.fromEntries(
            series.map((s, index) => {
                return [s.name, index < initialVisible];
            }),
        );
        const axis = {
            type: "category",
            data: labels,
            axisLabel: {
                interval: many ? "auto" : 0,
                rotate: many && !horizontal ? 30 : 0,
                hideOverlap: false,
            },
        };
        const valueAxis = {
            type: "value",
            max: (extent) => {
                if (!Number.isFinite(extent.max) || extent.max <= 0) return null;
                const padded = extent.max * 1.18;
                const magnitude = 10 ** Math.floor(Math.log10(padded));
                const step = magnitude / 2;
                return Number((Math.ceil(padded / step) * step).toFixed(6));
            },
            axisLabel: {
                formatter: money,
            },
        };
        this.chart.setOption(
            {
                animationDuration: 350,
                color: ["#9d7014", "#594324", "#338276", "#744e80", "#385b78", "#a34e38"],
                tooltip: {
                    trigger: "axis",
                    confine: true,
                    valueFormatter: money,
                },
                legend: {
                    type: "scroll",
                    top: 4,
                    selected: visible,
                },
                toolbox: {
                    right: 8,
                    top: 34,
                    feature: {
                        restore: {},
                        saveAsImage: {
                            pixelRatio: 2,
                        },
                    },
                },
                grid: {
                    top: 108,
                    right: horizontal ? 115 : 44,
                    left: 18,
                    bottom: many ? 95 : 45,
                    containLabel: true,
                },
                xAxis: horizontal ? valueAxis : axis,
                yAxis: horizontal
                    ? {
                          ...axis,
                          inverse: true,
                      }
                    : valueAxis,
                dataZoom: many
                    ? horizontal
                        ? [
                              {
                                  type: "inside",
                                  yAxisIndex: 0,
                                  start: 0,
                                  end: Math.min(
                                      100,
                                      (visibleItems * 100) / labels.length,
                                  ),
                              },
                              {
                                  type: "slider",
                                  yAxisIndex: 0,
                                  width: 14,
                                  right: 5,
                                  start: 0,
                                  end: Math.min(
                                      100,
                                      (visibleItems * 100) / labels.length,
                                  ),
                              },
                          ]
                        : [
                              {
                                  type: "inside",
                                  xAxisIndex: 0,
                                  start: 0,
                                  end: Math.min(
                                      100,
                                      (visibleItems * 100) / labels.length,
                                  ),
                              },
                              {
                                  type: "slider",
                                  xAxisIndex: 0,
                                  height: 18,
                                  bottom: 10,
                                  start: 0,
                                  end: Math.min(
                                      100,
                                      (visibleItems * 100) / labels.length,
                                  ),
                              },
                          ]
                    : [],
                series: series.map((item) => {
                    const isLine = item.type === "line";
                    return {
                        name: item.name,
                        type: item.type || "bar",
                        barMaxWidth: labels.length <= 2 ? 56 : 34,
                        barGap: "28%",
                        smooth: isLine,
                        showSymbol: true,
                        symbolSize: isLine ? 8 : 6,
                        z: isLine ? 5 : 2,
                        data: item.data.map((value) => {
                            if (
                                value == null ||
                                !Number.isFinite(Number(value))
                            ) {
                                return null;
                            } else {
                                return Number(value);
                            }
                        }),
                        label: {
                            show: true,
                            position: horizontal ? "right" : "top",
                            distance: isLine ? 14 : 6,
                            fontSize: 12,
                            ...(isLine
                                ? {
                                      fontWeight: 700,
                                      color: "#1e5c52",
                                      backgroundColor: "rgba(255, 255, 255, 0.94)",
                                      borderColor: "#338276",
                                      borderWidth: 1,
                                      borderRadius: 4,
                                      padding: [2, 6],
                                  }
                                : {
                                      color: "#334155",
                                  }),
                            formatter: (p) => {
                                return money(p.value);
                            },
                        },
                        labelLayout: {
                            hideOverlap: false,
                            moveOverlap: horizontal ? "shiftX" : "shiftY",
                        },
                        emphasis: {
                            focus: "series",
                        },
                    };
                }),
            },
            {
                notMerge: true,
            },
        );
        this.resizeFrame?.schedule(true);
    }

    // Libera observadores al retirar una gráfica del documento.
    dispose() {
        this.view?.removeEventListener("resize", this.resize);
        this.observer?.disconnect();
        this.observer = null;
        this.resizeFrame?.dispose();
        this.resizeFrame = null;
        this.chart?.dispose();
        this.chart = null;
    }
}
export default ReportChart;
