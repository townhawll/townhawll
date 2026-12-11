"use client";

import { useRef, useState, type ComponentProps } from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "../lib/cn";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  disabled?: boolean;
}

export type SelectProps<T extends string = string> = Pick<
  ComponentProps<typeof SelectPrimitive.Trigger>,
  | "id"
  | "aria-label"
  | "aria-labelledby"
  | "aria-describedby"
  | "aria-invalid"
  | "className"
  | "onBlur"
> & {
  value: T;
  options: readonly SelectOption<T>[];
  onValueChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  name?: string;
};

export function Select<T extends string>({
  value,
  options,
  onValueChange,
  placeholder = "Select an option",
  disabled,
  required,
  name,
  className,
  ...triggerProps
}: SelectProps<T>) {
  const trigger = useRef<HTMLButtonElement>(null);
  const [container, setContainer] = useState<HTMLDialogElement | null>(null);
  const selected = options.find((option) => option.value === value);
  return (
    <SelectPrimitive.Root
      value={value}
      disabled={disabled}
      required={required}
      name={name}
      onOpenChange={(open) => {
        // Native modal dialogs live in the top layer; their menus must too.
        if (open) setContainer(trigger.current?.closest("dialog") ?? null);
      }}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (option && !option.disabled) onValueChange(option.value);
      }}
    >
      <SelectPrimitive.Trigger
        {...triggerProps}
        ref={trigger}
        data-slot="select"
        className={cn(
          "flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-border-default bg-surface-1 px-3 text-left text-[13px] font-medium text-foreground outline-none hover:border-border-strong focus-visible:border-border-strong focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-danger data-[state=open]:border-border-strong [&>span:first-child]:truncate",
          className,
        )}
      >
        <SelectPrimitive.Value placeholder={selected?.label ?? placeholder}>
          {selected?.label}
        </SelectPrimitive.Value>
        <SelectPrimitive.Icon asChild>
          <ChevronDown
            className="size-3.5 shrink-0 text-foreground-muted"
            aria-hidden="true"
          />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={container ?? undefined}>
        <SelectPrimitive.Content
          data-slot="select-content"
          position="popper"
          sideOffset={5}
          align="start"
          collisionPadding={8}
          className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-border-subtle bg-background text-foreground shadow-overlay"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-foreground-muted">
            <ChevronUp className="size-3.5" aria-hidden="true" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="p-1.5">
            {options.map((option) => (
              <SelectPrimitive.Item
                data-slot="select-item"
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                textValue={option.label}
                className="relative flex min-h-9 cursor-pointer items-center rounded-md px-3 py-2 text-[13px] leading-5 outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-40 data-[highlighted]:bg-surface-2 data-[state=checked]:bg-surface-2 data-[state=checked]:font-medium"
              >
                <SelectPrimitive.ItemText>
                  {option.label}
                </SelectPrimitive.ItemText>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
          <SelectPrimitive.ScrollDownButton className="flex h-6 items-center justify-center text-foreground-muted">
            <ChevronDown className="size-3.5" aria-hidden="true" />
          </SelectPrimitive.ScrollDownButton>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
