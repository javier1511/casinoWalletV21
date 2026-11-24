import * as echarts from "./ChartLibrary.js";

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
        this.resize = () => {
            return this.chart?.resize();
        };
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
            window.addEventListener("resize", this.resize, {
                passive: true,
            });
            if (typeof ResizeObserver !== "undefined") {
                this.observer = new ResizeObserver(this.resize);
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
                    top: 92,
                    right: horizontal ? 115 : 40,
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
                    return {
                        name: item.name,
                        type: item.type || "bar",
                        barMaxWidth: 32,
                        smooth: item.type === "line",
                        showSymbol: true,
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
                            formatter: (p) => {
                                return money(p.value);
                            },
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
        this.resize();
    }

    // Libera observadores al retirar una gráfica del documento.
    dispose() {
        window.removeEventListener("resize", this.resize);
        this.observer?.disconnect();
        this.chart?.dispose();
        this.chart = null;
    }
}
export default ReportChart;
