"use client";
import { Input } from "@townhawll/ui";
import { editorialField, missing } from "@townhawll/content/editorial";
import { providerIdentityKey } from "@townhawll/integrations/identity";
import { Field, TextField, fieldValue, type SectionProps } from "./fields";

type Person = SectionProps["candidate"]["people"][number];

export function PersonDetailsFields({
  person,
  edits,
  onChange,
  includeDeathDate = false,
}: Pick<SectionProps, "edits" | "onChange"> & {
  person: Person;
  includeDeathDate?: boolean;
}) {
  const identity = providerIdentityKey(person.identity);
  function update(
    patch: Partial<
      Pick<Person, "name" | "placeOfBirth" | "birthday" | "deathday">
    >,
  ) {
    onChange({
      ...edits,
      changes: {
        ...edits.changes,
        people: [
          ...(edits.changes.people ?? []).filter(
            (row) => providerIdentityKey(row.identity) !== identity,
          ),
          { ...person, ...patch },
        ],
      },
    });
  }
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <TextField
        label="Name"
        value={person.name}
        onChange={(name) => update({ name })}
      />
      <TextField
        label="Birthplace"
        value={fieldValue(person.placeOfBirth) ?? ""}
        onChange={(value) =>
          update({
            placeOfBirth: value.trim()
              ? editorialField(value, person.provenance)
              : missing,
          })
        }
      />
      {(includeDeathDate
        ? (["birthday", "deathday"] as const)
        : (["birthday"] as const)
      ).map((key) => (
        <Field key={key} label={key === "birthday" ? "Born" : "Died"}>
          {(id) => (
            <Input
              id={id}
              type="date"
              value={fieldValue(person[key]) ?? ""}
              onChange={(event) =>
                update({
                  [key]: event.target.value
                    ? editorialField(event.target.value, person.provenance)
                    : missing,
                })
              }
            />
          )}
        </Field>
      ))}
    </div>
  );
}
