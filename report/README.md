# Course report

- `main.tex`: the report, written for the NeurIPS 2026 template.
- `references.bib`: bibliography.
- `sql/`: one query per reported result. `a1_*` is Analysis 1, `a2_*` is Analysis 2, `a3_*` is Analysis 3, and `coverage.sql` covers the coverage audit.
- `analysis/run_analyses.py`: runs the `a*.sql` queries on the database (read-only) and writes the outputs below.
  - `results/`: CSV output of each query, plus `summary.json`.
  - `figures/`: the figures, as PDF for LaTeX and PNG for previewing.
  - `generated/`: LaTeX tables that `main.tex` includes.
- `benchmark/benchmark_index.py`: the index benchmark. It runs on a copy of `database/covid.db`.
- `benchmark/results/`: benchmark output, plus `demo_transcript.txt`.
- `benchmark/DEMO.md` and `benchmark/demo.sql`: a live SQL demo of the benchmark, run on a temporary copy of the database.

## Rerunning

From the project root, with `.venv` active:

```bash
pip install -r report/requirements.txt                              # matplotlib (numpy is already installed)
python report/analysis/run_analyses.py                              # Analyses 1-3: results, figures, tables
```

To repeat the index benchmark on a temporary copy that is deleted afterwards, use the commands in `benchmark/DEMO.md`.

`database/covid.db` is only ever opened read-only (`mode=ro`). The benchmark adds its index to the copy, never to the original.

## Building the PDF

`overleaf_report.zip` is the ready-to-import project: in Overleaf choose **New Project → Upload Project** and select it. It holds ten files, with `main.tex` at the root:

- `main.tex`
- `references.bib`
- `neurips_2026.sty` (from the official NeurIPS 2026 template ZIP, unmodified)
- `figures/a1_weekly.pdf`
- `figures/a2_heatmap.pdf`
- `figures/a3_density.pdf`
- `generated/a1_peaks.tex`
- `generated/a2_windows.tex`
- `generated/a2_ranks.tex`
- `generated/a3_quintiles.tex`

Compile with pdfLaTeX and BibTeX. After rerunning the analyses, rebuild the ZIP from inside `report/`:

```bash
zip -X overleaf_report.zip main.tex references.bib neurips_2026.sty figures/*.pdf generated/*.tex
```
