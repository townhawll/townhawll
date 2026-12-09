"use client";

import { useId, useState } from "react";
import { Select, type SelectOption } from "@townhawll/ui";

const empty = "__empty__";

export function FilterSelect({
  name,
  label,
  defaultValue,
  options,
}: {
  name: string;
  label: string;
  defaultValue?: string | undefined;
  options: readonly SelectOption[];
}) {
  const id = useId();
  return (
    <div className="grid gap-1.5 text-sm">
      <span id={id}>{label}</span>
      <FilterSelectInput
        key={defaultValue ?? ""}
        {...{ name, id, defaultValue, options }}
      />
    </div>
  );
}

function FilterSelectInput({
  name,
  id,
  defaultValue,
  options,
}: {
  name: string;
  id: string;
  defaultValue: string | undefined;
  options: readonly SelectOption[];
}) {
  const [value, setValue] = useState(defaultValue ?? options[0]?.value ?? "");
  return (
    <>
      <input type="hidden" name={name} value={value} />
      <Select
        aria-labelledby={id}
        value={value || empty}
        options={options.map((option) => ({
          ...option,
          value: option.value || empty,
        }))}
        onValueChange={(next) => setValue(next === empty ? "" : next)}
      />
    </>
  );
}
