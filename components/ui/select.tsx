import * as React from "react";
import { Select as SelectPrimitive } from "@base-ui/react/select";
import { Check, ChevronsUpDown } from "lucide-react";

import { cn } from "@/lib/utils";

export interface SelectOption {
  value: string;
  label: string;
  triggerLabel?: string;
}

interface SelectProps {
  value?: string;
  onValueChange?: (value: string) => void;
  options: SelectOption[];
  placeholder?: string;
  className?: string;
  id?: string;
  disabled?: boolean;
}

function Select({
  value,
  onValueChange,
  options,
  placeholder = "Select",
  className,
  id,
  disabled,
}: SelectProps) {
  const selectedOption = React.useMemo(
    () => options.find((option) => option.value === value),
    [options, value],
  );

  return (
    <SelectPrimitive.Root
      value={value ?? null}
      onValueChange={(next) => onValueChange?.(String(next))}
      items={options}
      disabled={disabled}
    >
      <SelectPrimitive.Trigger
        id={id}
        data-slot="select-trigger"
        className={cn(
          "group inline-flex h-8 w-full items-center justify-between rounded-lg border border-input bg-background px-2.5 text-sm text-foreground outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={placeholder}>
          {selectedOption
            ? (selectedOption.triggerLabel ?? selectedOption.label)
            : undefined}
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon>
          <ChevronsUpDown className="size-4 text-muted-foreground" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>

      <SelectPrimitive.Portal>
        <SelectPrimitive.Positioner
          sideOffset={6}
          className="z-50 outline-none"
        >
          <SelectPrimitive.Popup className="max-h-72 min-w-(--anchor-width) overflow-auto rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-md outline-none">
            <SelectPrimitive.List>
              {options.map((option) => (
                <SelectPrimitive.Item
                  key={option.value}
                  value={option.value}
                  className="relative flex cursor-pointer items-center gap-2 rounded-md py-1.5 pr-2 pl-7 text-sm outline-none transition-colors data-highlighted:bg-muted"
                >
                  <SelectPrimitive.ItemIndicator className="absolute left-2 inline-flex items-center justify-center">
                    <Check className="size-3.5" />
                  </SelectPrimitive.ItemIndicator>
                  <SelectPrimitive.ItemText>
                    {option.label}
                  </SelectPrimitive.ItemText>
                </SelectPrimitive.Item>
              ))}
            </SelectPrimitive.List>
          </SelectPrimitive.Popup>
        </SelectPrimitive.Positioner>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}

export { Select };
