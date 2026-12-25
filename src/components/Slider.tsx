import { NumberInput } from './NumberInput';

interface Props {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  title?: string;
  /** Shown as a small reset button when provided and value differs from `defaultValue`. */
  onReset?: () => void;
  defaultValue?: number;
  resetLabel?: string;
  onChange: (v: number) => void;
}

export function Slider({ label, value, min, max, step = 1, disabled, title, onReset, defaultValue, resetLabel, onChange }: Props) {
  const showReset = !!onReset && defaultValue !== undefined && value !== defaultValue;
  return (
    <div className={`slider${disabled ? ' is-disabled' : ''}`} title={title}>
      <div className="slider-head">
        <span className="slider-label">{label}</span>
        <span className="slider-value">
          <NumberInput value={value} min={min} max={max} step={step} disabled={disabled} aria-label={label} onChange={onChange} />
          {showReset && (
            <button type="button" className="param-reset" title={resetLabel} aria-label={resetLabel} onClick={onReset}>
              ↺
            </button>
          )}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}
