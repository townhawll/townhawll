"use client";

import { useState } from "react";
import { franchiseTypeSchema } from "@townhawll/integrations/catalogue-candidates";
import { EditorButton as Button, SelectField } from "./fields";
import { OptionButtons } from "../catalogue/option-buttons";

export function ManualFranchiseChoice({
  name,
  onAdd,
  buttons = false,
}: {
  name: string;
  onAdd: (type: (typeof franchiseTypeSchema.options)[number]) => void;
  buttons?: boolean;
}) {
  const [type, setType] =
    useState<(typeof franchiseTypeSchema.options)[number]>("FRANCHISE");
  return (
    <div className="space-y-3 rounded-md border border-border-subtle p-3">
      <p className="text-foreground-secondary">
        If none of the results match, add{" "}
        <strong className="break-words">{name}</strong> to TownHawll.
      </p>
      {buttons ? (
        <OptionButtons
          label="New franchise type"
          value={type}
          options={franchiseTypeSchema.options}
          optionLabel={(option) =>
            option[0] + option.slice(1).toLowerCase().replaceAll("_", " ")
          }
          onChange={setType}
        />
      ) : (
        <div className="max-w-44">
          <SelectField
            label="New franchise type"
            value={type}
            options={franchiseTypeSchema.options}
            onChange={setType}
          />
        </div>
      )}
      <Button size="sm" variant="secondary" onClick={() => onAdd(type)}>
        Add manually
      </Button>
    </div>
  );
}
