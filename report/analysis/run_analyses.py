"""Run Analyses 1-3 against database/covid.db (read-only) and write results, figures and LaTeX tables.

Every number in the report comes from the SQL files in report/sql/. This script only executes
them, computes the Spearman correlation and density quintiles for Analysis 3, and formats output.

Usage (from the project root, .venv active):
    python report/analysis/run_analyses.py
"""
import csv
import json
import sqlite3
from datetime import date
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.dates as mdates  # noqa: E402
import matplotlib.pyplot as plt  # noqa: E402
from matplotlib.ticker import StrMethodFormatter  # noqa: E402
import numpy as np  # noqa: E402
from matplotlib.colors import LinearSegmentedColormap  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
DB_URI = f"file:{ROOT / 'database' / 'covid.db'}?mode=ro"
REPORT = ROOT / "report"
SQL = REPORT / "sql"
RESULTS = REPORT / "results"
FIGURES = REPORT / "figures"
GENERATED = REPORT / "generated"

# Reference palette (dataviz skill): categorical slots 1-3 validate all-pairs for CVD.
SERIES = {"005": "#257de0", "013": "#f47230", "019": "#00b894"}  # Coconino, Maricopa, Pima
TEXT, TEXT_2, GRID, MUTED = "#191919", "#666666", "#e6e6e6", "#b3b3b3"
BLUE_RAMP = ["#cce3fd", "#9dc8f7", "#6aabf1", "#338ced", "#2370cd", "#1757ac", "#0e3d7e"]

WAVES = [  # must match the VALUES lists in a2_windows.sql / a2_county_ranks.sql
    ("W1", "2020-05-24", "2020-09-13"),
    ("W2", "2020-09-13", "2021-03-21"),
    ("W3", "2021-06-06", "2021-12-26"),
    ("W4", "2021-12-26", "2022-03-06"),
]
DATA_END = "2023-03-23"

plt.rcParams.update({
    "font.family": "serif", "font.size": 8, "axes.titlesize": 8, "axes.labelsize": 8,
    "xtick.labelsize": 7, "ytick.labelsize": 7, "legend.fontsize": 7,
    "axes.edgecolor": MUTED, "axes.labelcolor": TEXT, "xtick.color": TEXT_2, "ytick.color": TEXT_2,
    "text.color": TEXT, "axes.spines.top": False, "axes.spines.right": False,
    "pdf.fonttype": 42, "savefig.dpi": 200,
})


def query(name):
    conn = sqlite3.connect(DB_URI, uri=True)
    conn.row_factory = sqlite3.Row
    try:
        rows = [dict(r) for r in conn.execute((SQL / name).read_text()).fetchall()]
    finally:
        conn.close()
    stem = Path(name).stem
    if rows:
        with open(RESULTS / f"{stem}.csv", "w", newline="") as f:
            w = csv.DictWriter(f, fieldnames=rows[0].keys())
            w.writeheader()
            w.writerows(rows)
    return rows


def d(s):
    return date.fromisoformat(s)


def short_name(name):
    return name.replace(" County", "")


def fmt_int(x):
    return f"{x:,.0f}".replace(",", "{,}")


def fmt1(x):
    return f"{x:,.1f}".replace(",", "{,}")


def fmt2(x):
    return f"{x:,.2f}".replace(",", "{,}")


def savefig(fig, stem):
    fig.savefig(FIGURES / f"{stem}.pdf", bbox_inches="tight")
    fig.savefig(FIGURES / f"{stem}.png", bbox_inches="tight")
    plt.close(fig)


# --------------------------------------------------------------------------- Analysis 1
def analysis1():
    weekly = query("a1_weekly.sql")
    peaks = query("a1_peaks.sql")

    fig, ax = plt.subplots(figsize=(5.5, 2.6))
    for label, t0, t1 in WAVES:
        ax.axvspan(d(t0), d(t1), color="#f2f2f2", zorder=0, lw=0)
        ax.text(d(t0) + (d(t1) - d(t0)) / 2, 1.0, label, transform=ax.get_xaxis_transform(),
                ha="center", va="bottom", fontsize=7, color=TEXT_2)
    ax.axvspan(d("2023-01-01"), d(DATA_END), facecolor="none", hatch="////", edgecolor=GRID, lw=0, zorder=0)
    ax.text(d("2023-02-10"), 0.93, "2023\npartial", transform=ax.get_xaxis_transform(),
            ha="center", va="top", fontsize=6, color=TEXT_2)

    for fips, color in SERIES.items():
        rows = [r for r in weekly if r["county_fips"] == fips]
        ax.plot([d(r["week_end"]) for r in rows], [r["rate_per_100k"] for r in rows],
                color=color, lw=1.2, label=short_name(rows[0]["county_name"]), zorder=3)
    for p in peaks:
        x, y = d(p["week_end"]), p["rate_per_100k"]
        ax.plot(x, y, "o", ms=4, color=SERIES[p["county_fips"]], mec="white", mew=0.8, zorder=4)
    top = max(peaks, key=lambda p: p["rate_per_100k"])
    ax.annotate(f"{short_name(top['county_name'])} peak {top['rate_per_100k']:,.0f}",
                (d(top["week_end"]), top["rate_per_100k"]), xytext=(8, -2), textcoords="offset points",
                fontsize=6.5, color=TEXT, va="center")

    ax.axhline(0, color=MUTED, lw=0.6, zorder=1)
    ax.set_ylabel("Weekly net reported cases\nper 100,000")
    ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
    ax.yaxis.grid(True, color=GRID, lw=0.5)
    ax.set_axisbelow(True)
    ax.xaxis.set_major_locator(mdates.MonthLocator(bymonth=[1, 7]))
    ax.xaxis.set_major_formatter(mdates.DateFormatter("%b %Y"))
    ax.set_xlim(d("2020-03-01"), d(DATA_END))
    ax.legend(loc="upper left", frameon=False, ncol=3, bbox_to_anchor=(0, 0.97))
    savefig(fig, "a1_weekly")

    lines = [r"\begin{tabular}{lrlrrr}", r"\toprule",
             r"County & Pop.\ (Apr 2020) & Peak week (first -- last day) & Net cases & Per 100k & Weeks (neg.) \\",
             r"\midrule"]
    for p in peaks:
        lines.append(f"{short_name(p['county_name'])} & {fmt_int(p['population'])} & "
                     f"{p['week_first_day']} -- {p['week_end']} & {fmt_int(p['net_cases'])} & "
                     f"{fmt1(p['rate_per_100k'])} & {p['n_weeks']} ({p['n_negative_weeks']}) \\\\")
    lines += [r"\bottomrule", r"\end{tabular}"]
    (GENERATED / "a1_peaks.tex").write_text("\n".join(lines) + "\n")
    return {"peaks": peaks, "n_weekly_rows": len(weekly)}


# --------------------------------------------------------------------------- Analysis 2
def analysis2():
    windows = query("a2_windows.sql")
    ranks = query("a2_county_ranks.sql")

    by_county = {}
    for r in ranks:
        by_county.setdefault(r["county_fips"], {"name": short_name(r["county_name"])})[r["label"]] = r
    labels = [w[0] for w in WAVES]
    order = sorted(by_county, key=lambda f: (np.mean([by_county[f][l]["rank"] for l in labels]), by_county[f]["name"]))

    mat = np.array([[by_county[f][l]["rate_per_100k"] for l in labels] for f in order])
    cmap = LinearSegmentedColormap.from_list("blue", BLUE_RAMP)
    fig, ax = plt.subplots(figsize=(4.2, 4.1))
    im = ax.imshow(mat, cmap=cmap, aspect="auto", vmin=0, vmax=mat.max())
    for i, f in enumerate(order):
        for j, l in enumerate(labels):
            r = by_county[f][l]
            dark = mat[i, j] > 0.55 * mat.max()
            ax.text(j, i, f"{r['rate_per_100k']:,.0f}  #{r['rank']}", ha="center", va="center",
                    fontsize=6.3, color="white" if dark else TEXT)
    ax.set_xticks(range(len(labels)))
    ax.set_xticklabels([f"{l}\n{t0}\nto {t1}" for l, t0, t1 in WAVES], fontsize=6.3)
    ax.xaxis.tick_top()
    ax.set_yticks(range(len(order)))
    ax.set_yticklabels([by_county[f]["name"] for f in order])
    ax.tick_params(length=0)
    for s in ax.spines.values():
        s.set_visible(False)
    ax.set_xticks(np.arange(-0.5, len(labels)), minor=True)
    ax.set_yticks(np.arange(-0.5, len(order)), minor=True)
    ax.grid(which="minor", color="white", lw=1.5)
    ax.tick_params(which="minor", length=0)
    cb = fig.colorbar(im, ax=ax, fraction=0.04, pad=0.03)
    cb.set_label("Net reported cases per 100,000 in window", fontsize=7)
    cb.outline.set_visible(False)
    cb.ax.tick_params(labelsize=6.5)
    savefig(fig, "a2_heatmap")

    # Window summary table
    county_rates = {l: [by_county[f][l]["rate_per_100k"] for f in by_county] for l in labels}
    lines = [r"\begin{tabular}{llrrrrrr}", r"\toprule",
             r" & Window ($t_0 \to t_1$) & Days & Eligible & Net cases & Per 100k & Avg.\ weekly & County range \\",
             r"\midrule"]
    for w in windows:
        rates = county_rates[w["label"]]
        lines.append(f"{w['label']} & {w['t0']} $\\to$ {w['t1']} & {w['duration_days']} & "
                     f"{w['counties_eligible']}/{w['counties_denominator']} & {fmt_int(w['net_cases'])} & "
                     f"{fmt_int(w['az_rate_per_100k'])} & {fmt1(w['az_avg_weekly_rate'])} & "
                     f"{fmt_int(min(rates))}--{fmt_int(max(rates))} \\\\")
    lines += [r"\bottomrule", r"\end{tabular}"]
    (GENERATED / "a2_windows.tex").write_text("\n".join(lines) + "\n")

    # Rank-change table
    def chg(x):
        if x is None:
            return ""
        return f"$+{x}$" if x > 0 else (f"$-{-x}$" if x < 0 else "0")

    lines = [r"\begin{tabular}{lrrrrrrr}", r"\toprule",
             r" & \multicolumn{4}{c}{Rank (1 = highest rate)} & \multicolumn{3}{c}{Rank change} \\",
             r"\cmidrule(lr){2-5}\cmidrule(lr){6-8}",
             r"County & W1 & W2 & W3 & W4 & W1$\to$W2 & W2$\to$W3 & W3$\to$W4 \\", r"\midrule"]
    for f in sorted(by_county, key=lambda f: by_county[f]["name"]):
        c = by_county[f]
        lines.append(f"{c['name']} & " + " & ".join(str(c[l]["rank"]) for l in labels) + " & " +
                     " & ".join(chg(c[l]["rank_change"]) for l in labels[1:]) + r" \\")
    lines += [r"\bottomrule", r"\end{tabular}"]
    (GENERATED / "a2_ranks.tex").write_text("\n".join(lines) + "\n")

    # Spearman rank correlation of county rates between consecutive waves (descriptive)
    rho = {}
    for a, b in zip(labels, labels[1:]):
        rho[f"{a}-{b}"] = spearman([by_county[f][a]["rate_per_100k"] for f in by_county],
                                   [by_county[f][b]["rate_per_100k"] for f in by_county])
    biggest = sorted(((by_county[f]["name"], l, by_county[f][l]["rank_change"]) for f in by_county
                      for l in labels[1:]), key=lambda t: -abs(t[2]))[:4]
    top = {l: by_county[min(by_county, key=lambda f: by_county[f][l]["rank"])]["name"] for l in labels}
    return {"windows": windows, "n_eligible_all": len(by_county), "rho_consecutive": rho,
            "largest_rank_changes": biggest, "rank1": top}


# --------------------------------------------------------------------------- Analysis 3
def rankdata(x):
    x = np.asarray(x, dtype=float)
    order = np.argsort(x, kind="mergesort")
    ranks = np.empty(len(x))
    ranks[order] = np.arange(1, len(x) + 1)
    for v in np.unique(x):  # average ranks for ties
        m = x == v
        if m.sum() > 1:
            ranks[m] = ranks[m].mean()
    return ranks


def spearman(a, b):
    return float(np.corrcoef(rankdata(a), rankdata(b))[0, 1])


def analysis3():
    cov = query("a3_coverage.sql")[0]
    nyc = query("a3_nyc_exclusion.sql")
    rows = query("a3_density.sql")
    dens = np.array([r["population_density"] for r in rows])
    rate = np.array([r["rate_per_100k"] for r in rows])
    rho = spearman(dens, rate)

    # Density quintiles (equal-count groups by density rank)
    idx = np.argsort(dens, kind="mergesort")
    groups = np.array_split(idx, 5)
    quint = []
    for q, g in enumerate(groups, 1):
        rq = rate[g]
        quint.append({"q": q, "n": len(g), "dens_min": dens[g].min(), "dens_max": dens[g].max(),
                      "median": float(np.median(rq)), "p25": float(np.percentile(rq, 25)),
                      "p75": float(np.percentile(rq, 75))})

    az = [r for r in rows if r["state_fips"] == "04"]
    srt = sorted(rows, key=lambda r: r["rate_per_100k"])
    outliers = srt[:1] + srt[-3:]  # lowest and three highest rates

    fig, ax = plt.subplots(figsize=(5.5, 3.0))
    other = [r for r in rows if r["state_fips"] != "04"]
    ax.scatter([r["population_density"] for r in other], [r["rate_per_100k"] for r in other],
               s=5, color="#9c9c9c", alpha=0.45, lw=0, label=f"Other counties (n = {len(other):,})", zorder=2)
    ax.scatter([r["population_density"] for r in az], [r["rate_per_100k"] for r in az],
               s=22, color=SERIES["005"], edgecolor="white", lw=0.8,
               label=f"Arizona counties (n = {len(az)})", zorder=3)
    offsets = {0: (6, 6), 1: (6, -2), 2: (6, -2), 3: (6, -2)}
    for k, r in enumerate(outliers):
        ax.annotate(f"{short_name(r['county_name'])}, {r['state_name']} (pop. {r['population']:,})",
                    (r["population_density"], r["rate_per_100k"]), xytext=offsets[k],
                    textcoords="offset points", fontsize=6, color=TEXT, va="center")
    for r in az:
        if r["county_fips"] in ("013", "019"):
            ax.annotate(short_name(r["county_name"]), (r["population_density"], r["rate_per_100k"]),
                        xytext=(5, -7), textcoords="offset points", fontsize=6, color=SERIES["005"])
    ax.set_xscale("log")
    ax.set_xlabel("Population density, April 2020 (people per km$^2$, log scale)")
    ax.set_ylabel("Net reported cases per 100,000\n2020-12-31 to 2021-12-26")
    ax.yaxis.grid(True, color=GRID, lw=0.5)
    ax.set_axisbelow(True)
    ax.yaxis.set_major_formatter(StrMethodFormatter("{x:,.0f}"))
    ax.legend(loc="lower left", bbox_to_anchor=(0, 1.0), ncol=2, frameon=False,
              title=f"{cov['eligible']:,} of {cov['denominator']:,} counties (50 states + DC)",
              title_fontsize=7, alignment="left")
    savefig(fig, "a3_density")

    lines = [r"\begin{tabular}{crrrr}", r"\toprule",
             r"Density quintile & Counties & Density range (per km$^2$) & Median rate & IQR \\", r"\midrule"]
    for q in quint:
        lines.append(f"Q{q['q']} & {fmt_int(q['n'])} & {fmt2(q['dens_min'])}--{fmt2(q['dens_max'])} & "
                     f"{fmt_int(q['median'])} & {fmt_int(q['p25'])}--{fmt_int(q['p75'])} \\\\")
    lines += [r"\bottomrule", r"\end{tabular}"]
    (GENERATED / "a3_quintiles.tex").write_text("\n".join(lines) + "\n")

    small = sum(1 for r in rows if r["population"] < 10000)
    top1 = sorted(rows, key=lambda r: -r["rate_per_100k"])[: max(1, len(rows) // 100)]
    nyc_pop = sum(r["population"] for r in nyc)
    nyc_summary = {"population": nyc_pop, "denominator_population": nyc[0]["denominator_population"],
                   "denominator_counties": nyc[0]["denominator_counties"],
                   "share_pct": 100.0 * nyc_pop / nyc[0]["denominator_population"],
                   "max_plotted_density": nyc[0]["max_plotted_density"],
                   "boroughs_above_max": sum(r["exceeds_max_plotted"] for r in nyc)}
    return {"coverage": cov, "spearman_rho": rho, "quintiles": quint, "nyc_exclusion": nyc_summary,
            "outliers": [{k: r[k] for k in ("state_name", "county_name", "population", "population_density",
                                            "net_cases", "rate_per_100k")} for r in outliers],
            "negative_net": int((rate < 0).sum()),
            "median_rate_all": float(np.median(rate)),
            "counties_pop_lt_10k": small,
            "top1pct_n": len(top1), "top1pct_pop_lt_10k": sum(1 for r in top1 if r["population"] < 10000),
            "arizona": [{k: r[k] for k in ("county_name", "population_density", "rate_per_100k")} for r in az]}


def main():
    for p in (RESULTS, FIGURES, GENERATED):
        p.mkdir(parents=True, exist_ok=True)
    summary = {"analysis1": analysis1(), "analysis2": analysis2(), "analysis3": analysis3()}
    (RESULTS / "summary.json").write_text(json.dumps(summary, indent=2, default=str) + "\n")
    print(json.dumps(summary, indent=2, default=str))


if __name__ == "__main__":
    main()
