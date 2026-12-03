// Categorical series colours, one fixed slot per county (validated for CVD separation and the
// normal-vision floor against #ffffff and #191919). A county keeps its slot while it stays selected,
// so adding or removing another county never repaints it. Light-mode slots 2-5 are below 3:1 against
// the surface, which is why the view also has a summary table and the legend names every line.
export const SERIES_LIGHT = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
export const SERIES_DARK = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
