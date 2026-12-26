"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "../lib/cn";
import { useDropdownScrollDismissal } from "../lib/use-dropdown";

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
  const content = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [container, setContainer] = useState<HTMLDialogElement | null>(null);
  const selected = options.find((option) => option.value === value);
  const close = useCallback(() => setOpen(false), []);
  useDropdownScrollDismissal(open, trigger, close);

  useEffect(() => {
    if (!open) return;

    // Radix locks page scrolling while open. Dismiss on a scroll gesture
    // outside the list, even when the lock prevents a scroll event.
    function onScrollGesture(event: Event) {
      if (content.current && !event.composedPath().includes(content.current))
        close();
    }

    window.addEventListener("wheel", onScrollGesture, {
      capture: true,
      passive: true,
    });
    window.addEventListener("touchmove", onScrollGesture, {
      capture: true,
      passive: true,
    });
    return () => {
      window.removeEventListener("wheel", onScrollGesture, true);
      window.removeEventListener("touchmove", onScrollGesture, true);
    };
  }, [close, open]);

  function changeOpen(next: boolean) {
    // Native modal dialogs live in the top layer; their menus must too.
    if (next) setContainer(trigger.current?.closest("dialog") ?? null);
    setOpen(next);
  }

  return (
    <SelectPrimitive.Root
      value={value}
      disabled={disabled}
      required={required}
      name={name}
      open={open}
      onOpenChange={changeOpen}
      onValueChange={(next) => {
        const option = options.find((item) => item.value === next);
        if (option && !option.disabled) onValueChange(option.value);
      }}
    >
      <SelectPrimitive.Trigger
        {...triggerProps}
        ref={trigger}
        data-slot="select"
        style={open ? { pointerEvents: "auto" } : undefined}
        onPointerDown={(event) => {
          // Use click for mouse and touch so an opening press cannot also
          // close the select after Radix mounts the modal listbox.
          if (event.button === 0 && !event.ctrlKey) event.preventDefault();
        }}
        onClick={(event) => {
          event.preventDefault();
          changeOpen(!open);
        }}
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
          ref={content}
          data-slot="select-content"
          onPointerDownOutside={(event) => {
            if (
              trigger.current &&
              event.detail.originalEvent
                .composedPath()
                .includes(trigger.current)
            )
              event.preventDefault();
          }}
          position="popper"
          sideOffset={5}
          align="start"
          collisionPadding={8}
          className="z-50 max-h-[min(20rem,var(--radix-select-content-available-height))] min-w-[var(--radix-select-trigger-width)] max-w-[calc(100vw-1rem)] overflow-hidden rounded-lg border border-border-subtle bg-background text-foreground shadow-overlay"
        >
          <SelectPrimitive.ScrollUpButton className="flex h-6 items-center justify-center text-foreground-muted">
            <ChevronUp className="size-3.5" aria-hidden="true" />
          </SelectPrimitive.ScrollUpButton>
          <SelectPrimitive.Viewport className="overscroll-contain p-1.5">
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
