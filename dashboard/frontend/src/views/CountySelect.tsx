import { useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { CountyOption } from "../api";

export const countyLabel = (c: Pick<CountyOption, "name" | "state">) => `${c.name}, ${c.state}`;

const MAX_RESULTS = 30;

interface Props {
  options: CountyOption[] | null; // null while loading
  selected: string[];
  onChange: (fips: string[]) => void;
  max: number;
  colorOf: (fips: string) => string;
}

/** Searchable multi-select (ARIA combobox + listbox). Selected counties are removable chips. */
export default function CountySelect({ options, selected, onChange, max, colorOf }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const byFips = useMemo(() => new Map((options ?? []).map((c) => [c.fips, c])), [options]);
  const full = selected.length >= max;

  const results = useMemo(() => {
    if (!options) return [];
    // Every query word must start a word of "County name, ST" or the FIPS code, so "pima", "king wa",
    // "king, wa", "st. louis" and "04019" all match. Punctuation other than . and ' separates words.
    const words = (s: string) => s.toLowerCase().split(/[^a-z0-9.'À-ɏ]+/).filter(Boolean);
    const q = words(query);
    const taken = new Set(selected);
    const out: CountyOption[] = [];
    for (const c of options) {
      if (taken.has(c.fips)) continue;
      const w = [...words(countyLabel(c)), c.fips];
      if (q.every((t) => w.some((x) => x.startsWith(t)))) out.push(c);
      if (out.length >= MAX_RESULTS) break;
    }
    return out;
  }, [options, query, selected]);

  const add = (c: CountyOption) => {
    if (full) return;
    onChange([...selected, c.fips]);
    setQuery("");
    setActive(0);
    input.current?.focus();
  };
  const remove = (fips: string) => onChange(selected.filter((f) => f !== fips));

  const onKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter") {
      if (open && results[active]) {
        e.preventDefault();
        add(results[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    } else if (e.key === "Backspace" && !query && selected.length) {
      remove(selected[selected.length - 1]);
    }
  };

  const listId = `${id}-list`;
  const showList = open && !full && options !== null;
  return (
    <div className="county-select">
      <label htmlFor={`${id}-input`} className="field-label">Counties <span className="muted">({selected.length} of {max})</span></label>
      {selected.length > 0 && (
        <ul className="chips" aria-label="Selected counties">
          {selected.map((f) => {
            const c = byFips.get(f);
            const label = c ? countyLabel(c) : f;
            return (
              <li key={f} className="chip">
                <span className="chip-swatch" style={{ background: colorOf(f) }} aria-hidden="true" />
                {label}
                <button type="button" className="chip-remove" aria-label={`Remove ${label}`} onClick={() => remove(f)}>×</button>
              </li>
            );
          })}
        </ul>
      )}
      <div className="combo">
        <input
          ref={input}
          id={`${id}-input`}
          type="text"
          role="combobox"
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList && results[active] ? `${id}-opt-${results[active].fips}` : undefined}
          aria-describedby={full ? `${id}-full` : undefined}
          autoComplete="off"
          placeholder={options === null ? "Loading counties…" : full ? "Limit reached" : "Search by county, state or FIPS"}
          disabled={options === null || full}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKey}
        />
        {showList && (
          <ul id={listId} role="listbox" className="combo-list" aria-label="Matching counties">
            {results.length === 0 && <li className="combo-empty">No matching county</li>}
            {results.map((c, i) => (
              <li
                key={c.fips}
                id={`${id}-opt-${c.fips}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? "active" : undefined}
                // mousedown, not click: the input's blur would close the list before a click lands.
                onMouseDown={(e) => {
                  e.preventDefault();
                  add(c);
                }}
                onMouseEnter={() => setActive(i)}
              >
                {countyLabel(c)} <span className="muted">{c.fips}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      {full && <p id={`${id}-full`} className="muted small">Up to {max} counties. Remove one to add another.</p>}
    </div>
  );
}
