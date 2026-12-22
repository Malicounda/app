import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { fr } from "date-fns/locale";
import { Calendar as CalendarIcon, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

const MONTHS_FR = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];

function parseIsoDate(iso?: string | null): Date | undefined {
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return undefined;
  const [y, m, d] = iso.split("-").map(Number);
  const dt = new Date(y, m - 1, d);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    return undefined;
  }
  return dt;
}

function formatIsoDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function isoToDisplay(iso?: string | null): string {
  const dt = parseIsoDate(iso);
  if (!dt) return "";
  const d = String(dt.getDate()).padStart(2, "0");
  const m = String(dt.getMonth() + 1).padStart(2, "0");
  const y = dt.getFullYear();
  return `${d}/${m}/${y}`;
}

export interface DatePickerInputProps {
  value?: string;
  onChange: (isoDate: string) => void;
  onBlur?: () => void;
  placeholder?: string;
  disabled?: boolean;
  minDate?: Date;
  maxDate?: Date;
  fromYear?: number;
  toYear?: number;
  showTodayShortcut?: boolean;
  className?: string;
  id?: string;
  name?: string;
}

export function DatePickerInput({
  value = "",
  onChange,
  onBlur,
  placeholder = "JJ/MM/AAAA",
  disabled = false,
  minDate,
  maxDate,
  fromYear = 1925,
  toYear = new Date().getFullYear() + 20,
  showTodayShortcut = true,
  className,
  id,
  name,
}: DatePickerInputProps) {
  const selectedDate = useMemo(() => parseIsoDate(value), [value]);
  const [textValue, setTextValue] = useState<string>(() => isoToDisplay(value));
  const [open, setOpen] = useState(false);

  const initialMonth = useMemo(() => {
    if (selectedDate) return new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1);
    if (maxDate && maxDate < new Date()) return new Date(maxDate.getFullYear(), maxDate.getMonth(), 1);
    return new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  }, [selectedDate, maxDate]);

  const [viewMonth, setViewMonth] = useState<Date>(initialMonth);

  useEffect(() => {
    setTextValue(isoToDisplay(value));
    if (selectedDate) {
      setViewMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
    }
  }, [value, selectedDate]);

  const years = useMemo(() => {
    const start = Math.min(fromYear, toYear);
    const end = Math.max(fromYear, toYear);
    const list: number[] = [];
    for (let y = end; y >= start; y--) list.push(y);
    return list;
  }, [fromYear, toYear]);

  const handleTextChange = (rawInput: string) => {
    const digits = rawInput.replace(/\D/g, "").slice(0, 8);
    let formatted = digits;
    if (digits.length > 4) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}`;
    } else if (digits.length > 2) {
      formatted = `${digits.slice(0, 2)}/${digits.slice(2)}`;
    }
    setTextValue(formatted);

    if (digits.length === 0) {
      onChange("");
      return;
    }

    if (digits.length === 8) {
      const dd = Number(digits.slice(0, 2));
      const mm = Number(digits.slice(2, 4));
      const yyyy = Number(digits.slice(4, 8));
      const candidate = new Date(yyyy, mm - 1, dd);
      if (
        !Number.isNaN(candidate.getTime()) &&
        candidate.getFullYear() === yyyy &&
        candidate.getMonth() === mm - 1 &&
        candidate.getDate() === dd &&
        !isDateDisabled(candidate)
      ) {
        setViewMonth(new Date(yyyy, mm - 1, 1));
        onChange(formatIsoDate(candidate));
      }
    }
  };

  const handleSelectCalendar = (date: Date | undefined) => {
    if (!date) return;
    const iso = formatIsoDate(date);
    setTextValue(isoToDisplay(iso));
    setViewMonth(new Date(date.getFullYear(), date.getMonth(), 1));
    onChange(iso);
    setOpen(false);
  };

  const isDateDisabled = (date: Date) => {
    const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    if (minDate) {
      const minDay = new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate());
      if (day < minDay) return true;
    }
    if (maxDate) {
      const maxDay = new Date(maxDate.getFullYear(), maxDate.getMonth(), maxDate.getDate());
      if (day > maxDay) return true;
    }
    return false;
  };

  const todayAllowed = !isDateDisabled(new Date());

  return (
    <div className={cn("relative flex items-center w-full", className)}>
      <Input
        id={id}
        name={name}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        placeholder={placeholder}
        value={textValue}
        disabled={disabled}
        onBlur={onBlur}
        onChange={(e) => handleTextChange(e.target.value)}
        className={cn(
          "pr-16 font-medium tabular-nums bg-white",
          disabled && "bg-slate-100 text-slate-500 cursor-not-allowed"
        )}
      />

      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
        {textValue && !disabled && (
          <button
            type="button"
            tabIndex={-1}
            onClick={() => {
              setTextValue("");
              onChange("");
            }}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors"
            title="Effacer la date"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}

        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <button
              type="button"
              disabled={disabled}
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-slate-600 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 transition-colors"
              title="Ouvrir le calendrier"
            >
              <CalendarIcon className="h-4 w-4" />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="end"
            className="w-auto p-2.5 z-[10050] rounded-xl border border-slate-200 shadow-xl bg-white max-w-[calc(100vw-1.5rem)]"
          >
            {/* Sélecteurs rapides Mois & Année */}
            <div className="flex items-center justify-between gap-2 pb-2 mb-1 border-b border-slate-100">
              <select
                aria-label="Mois"
                value={viewMonth.getMonth()}
                onChange={(e) =>
                  setViewMonth(new Date(viewMonth.getFullYear(), Number(e.target.value), 1))
                }
                className="flex-1 h-8 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {MONTHS_FR.map((label, idx) => (
                  <option key={label} value={idx}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="Année"
                value={viewMonth.getFullYear()}
                onChange={(e) =>
                  setViewMonth(new Date(Number(e.target.value), viewMonth.getMonth(), 1))
                }
                className="w-24 h-8 rounded-md border border-slate-200 bg-slate-50 px-2 text-xs font-semibold text-slate-800 tabular-nums focus:outline-none focus:ring-2 focus:ring-emerald-600"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <Calendar
              mode="single"
              locale={fr}
              month={viewMonth}
              onMonthChange={setViewMonth}
              selected={selectedDate}
              onSelect={handleSelectCalendar}
              disabled={isDateDisabled}
              className="p-0"
            />

            {showTodayShortcut && todayAllowed && (
              <div className="pt-2 mt-1 border-t border-slate-100 flex justify-end">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2.5 text-xs text-emerald-700 hover:bg-emerald-50 hover:text-emerald-800 whitespace-nowrap"
                  onClick={() => handleSelectCalendar(new Date())}
                >
                  Aujourd&apos;hui
                </Button>
              </div>
            )}
          </PopoverContent>
        </Popover>
      </div>
    </div>
  );
}
