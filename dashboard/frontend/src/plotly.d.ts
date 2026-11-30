// Minimal types for the parts of plotly.js-basic-dist-min (4.x) this dashboard uses.
// (@types/plotly.js-basic-dist-min targets plotly.js 2.x.)
declare module "plotly.js-basic-dist-min" {
  export type PlotData = Record<string, unknown>;
  export type Layout = Record<string, unknown>;
  export type Config = Record<string, unknown>;
  const Plotly: {
    react(el: HTMLElement, data: PlotData[], layout: Layout, config?: Config): Promise<unknown>;
    purge(el: HTMLElement): void;
    Plots: { resize(el: HTMLElement): void };
  };
  export default Plotly;
}
