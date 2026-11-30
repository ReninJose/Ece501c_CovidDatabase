import { useEffect, useId, useRef, useState } from "react";
import { isISODate } from "../route";

/** A real calendar date with a four-digit year (>= 1000): what a user means once they finish typing. */
export const isCompleteDate = (v: string) => isISODate(v) && Number(v.slice(0, 4)) >= 1000;

const dateFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeZone: "UTC" });

interface Props {
  label: string;
  value: string;
  min?: string;
  max?: string;
  disabled?: boolean;
  /** Called with a complete date, or null when the field is cleared. Never with a partial date. */
  onCommit: (v: string | null) => void;
}

/**
 * A native date input that only commits complete dates within [min, max]. Chrome reports a value on
 * every keystroke while a year is typed (0002, 0020, 0202, 2021), and typing into a year that is
 * already complete shifts digits through it (2021 -> 0211 -> 2119), so the field keeps its own draft:
 * partial or out-of-range dates never reach onCommit, the field is marked invalid while it holds one,
 * and on blur it reverts to `value`. Calendar picks and in-range arrow-key steps commit at once.
 *
 * `value` can change on its own (U.S. Map playback steps the date every frame). The draft follows it,
 * except while the field has focus and holds an uncommitted draft, so a frame cannot wipe what the
 * user is typing.
 */
export default function DateField({ label, value, min, max, disabled, onCommit }: Props) {
  const hintId = useId();
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);
  const committable = (v: string) => isCompleteDate(v) && (!min || v >= min) && (!max || v <= max);
  useEffect(() => {
    setDraft((d) => (focused.current && !committable(d) ? d : value));
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new value resets the draft
  const invalid = draft !== "" && !committable(draft);
  const rangeMessage = isCompleteDate(draft)
    ? max && draft > max
      ? `Latest available date is ${dateFormat.format(new Date(max))}.`
      : min && draft < min
        ? `Earliest available date is ${dateFormat.format(new Date(min))}.`
        : null
    : null;
  return (
    <label className="date">
      {label}
      <input
        type="date" value={draft} min={min} max={max} disabled={disabled}
        aria-invalid={invalid || undefined}
        aria-describedby={rangeMessage ? hintId : undefined}
        onChange={(e) => {
          const v = e.target.value;
          setDraft(v);
          if (v === "") onCommit(null);
          else if (committable(v)) onCommit(v);
        }}
        onFocus={() => { focused.current = true; }}
        onBlur={() => {
          focused.current = false;
          setDraft(value);
        }}
      />
      {rangeMessage && <span id={hintId} className="date-range-message" role="status">{rangeMessage}</span>}
    </label>
  );
}
