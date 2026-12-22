import { useState } from "react";
import { Input } from "~/components/ui/input";
import { Select } from "~/components/ui/select";
import { cn } from "~/lib/utils";

const CUSTOM_OPTION_VALUE = "__custom__";

export function SymbolPicker({
  ariaLabel,
  value,
  knownSymbols,
  disabled = false,
  className,
  onChange,
}: {
  ariaLabel: string;
  value: string;
  knownSymbols: string[];
  disabled?: boolean;
  className?: string;
  onChange: (nextSymbol: string) => void;
}) {
  const cleanValue = value.trim().toUpperCase();
  const isUnknownPreset = Boolean(cleanValue) && !knownSymbols.includes(cleanValue);
  const [customMode, setCustomMode] = useState(() => knownSymbols.length === 0 || isUnknownPreset);
  const showCustomInput = customMode || knownSymbols.length === 0 || isUnknownPreset;

  if (showCustomInput) {
    return (
      <div className="inline-flex items-center gap-1.5">
        <Input
          aria-label={ariaLabel}
          value={value}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value.toUpperCase().trim().slice(0, 12))}
          placeholder="输入代码如 NVDA"
          className={cn("h-8 w-36 font-mono text-xs uppercase", className)}
        />
        {knownSymbols.length > 0 && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setCustomMode(false);
              if (!cleanValue || !knownSymbols.includes(cleanValue)) {
                onChange(knownSymbols[0] ?? "");
              }
            }}
            className="h-8 shrink-0 rounded-lg px-2 text-[11px] font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200 disabled:opacity-50"
          >
            列表
          </button>
        )}
      </div>
    );
  }

  return (
    <Select
      aria-label={ariaLabel}
      value={knownSymbols.includes(cleanValue) ? cleanValue : ""}
      disabled={disabled}
      onChange={(e) => {
        const next = e.target.value;
        if (next === CUSTOM_OPTION_VALUE) {
          setCustomMode(true);
          return;
        }
        onChange(next);
      }}
      className={cn("h-8 w-36 font-mono text-xs", className)}
    >
      {!cleanValue && <option value="">选择标的</option>}
      {knownSymbols.map((sym) => (
        <option key={sym} value={sym}>
          {sym}
        </option>
      ))}
      <option value={CUSTOM_OPTION_VALUE}>手动输入代码…</option>
    </Select>
  );
}
