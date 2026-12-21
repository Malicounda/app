import { Button } from '@/components/ui/button';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import { Check, ChevronsUpDown } from 'lucide-react';
import React, { useMemo, useState } from 'react';

export interface CitesCountryOption {
  code?: string;
  name: string;
  dialCode?: string;
}

interface CitesCountrySelectProps {
  value: string;
  onChange: (value: string) => void;
  countries: CitesCountryOption[];
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  hasError?: boolean;
}

export default function CitesCountrySelect({
  value,
  onChange,
  countries,
  placeholder = 'Sélectionner un pays...',
  disabled = false,
  className,
  hasError = false,
}: CitesCountrySelectProps) {
  const [open, setOpen] = useState(false);

  const sorted = useMemo(
    () =>
      [...countries].sort((a, b) => {
        if (a.name === 'Sénégal') return -1;
        if (b.name === 'Sénégal') return 1;
        return a.name.localeCompare(b.name, 'fr');
      }),
    [countries]
  );

  const active = useMemo(
    () => sorted.find((c) => c.name.toLowerCase() === String(value || '').trim().toLowerCase()),
    [sorted, value]
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn(
            'w-full h-10 md:h-9 justify-between font-normal px-2.5 bg-white border-slate-300 text-sm min-w-0',
            !value && 'text-slate-500',
            hasError && 'border-red-500 ring-1 ring-red-500/30',
            className
          )}
        >
          <span className="truncate">{active ? active.name : value || placeholder}</span>
          <ChevronsUpDown className="ml-1.5 h-3.5 w-3.5 shrink-0 opacity-50" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="p-0 w-[var(--radix-popover-trigger-width)] min-w-[220px] max-w-[calc(100vw-2rem)] z-[10050]"
      >
        <Command>
          <CommandInput placeholder="Rechercher un pays ou +221..." className="h-9 text-xs" />
          <CommandList className="max-h-60">
            <CommandEmpty className="py-4 text-center text-xs text-slate-500">
              Aucun pays trouvé.
            </CommandEmpty>
            <CommandGroup>
              {sorted.map((c) => {
                const selected = value.toLowerCase() === c.name.toLowerCase();
                return (
                  <CommandItem
                    key={c.code || c.name}
                    value={`${c.name} ${c.code || ''} ${c.dialCode || ''}`}
                    onSelect={() => {
                      onChange(c.name);
                      setOpen(false);
                    }}
                    className="text-xs flex items-center justify-between gap-2"
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <Check className={cn('h-3.5 w-3.5 shrink-0', selected ? 'opacity-100 text-teal-700' : 'opacity-0')} />
                      <span className="truncate">{c.name}</span>
                    </span>
                    {c.dialCode && (
                      <span className="text-[11px] text-slate-400 tabular-nums shrink-0">{c.dialCode}</span>
                    )}
                  </CommandItem>
                );
              })}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
