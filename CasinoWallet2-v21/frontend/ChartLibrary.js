// Cargamos solamente las piezas utilizadas por los reportes actuales.
import { init, use, getInstanceByDom } from "echarts/core";
import { BarChart, LineChart } from "echarts/charts";
import {
    GridComponent,
    TooltipComponent,
    LegendComponent,
    DataZoomComponent,
    DatasetComponent,
    TitleComponent,
    ToolboxComponent,
} from "echarts/components";
import { CanvasRenderer } from "echarts/renderers";
use([
    BarChart,
    LineChart,
    GridComponent,
    TooltipComponent,
    LegendComponent,
    DataZoomComponent,
    DatasetComponent,
    TitleComponent,
    ToolboxComponent,
    CanvasRenderer,
]);
export { init, getInstanceByDom };
