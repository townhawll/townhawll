"use client";

import type { editorialCollectionsAdmin } from "@townhawll/content/editorial-collections";
import {
  Button,
  CollectionCoverPicker,
  CoverProcessingStatus,
  Input,
} from "@townhawll/ui";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";

import { searchEditorialTitles, updateEditorialCollection } from "../actions";
import { changeEditorialCover } from "../cover-upload";
import { EditorialCover } from "../shared";

type Collection = NonNullable<
  Awaited<ReturnType<typeof editorialCollectionsAdmin.read>>
>;
type Title = Awaited<
  ReturnType<typeof editorialCollectionsAdmin.searchTitles>
>[number];

export function EditorialCollectionEditor({
  collection,
}: {
  collection: Collection;
}) {
  const router = useRouter();
  const [feedback, setFeedback] = useState("");
  const [pending, start] = useTransition();
  const [searching, startSearch] = useTransition();
  const [results, setResults] = useState<Title[] | null>(null);
  const [cover, setCover] = useState<File | null>(null);
  const [removeCover, setRemoveCover] = useState(false);
  const [coverMessage, setCoverMessage] = useState<{
    text: string;
    error?: boolean;
  } | null>(null);
  const [coverVersion, setCoverVersion] = useState(0);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const members = new Set(collection.items.map(({ card }) => card.id));
  const order = collection.items
    .filter(({ available }) => available)
    .map(({ card }) => card.id);
  const published = Boolean(collection.publishedAt);

  function save(command: Record<string, unknown>) {
    setFeedback("");
    start(async () => {
      const error = await updateEditorialCollection(collection.id, command);
      setFeedback(error || "Changes saved.");
    });
  }

  function move(id: string, offset: number) {
    const index = order.indexOf(id);
    const next = index + offset;
    if (index < 0 || next < 0 || next >= order.length) return;
    const updated = [...order];
    [updated[index], updated[next]] = [updated[next]!, updated[index]!];
    save({ action: "reorder", titleIds: updated });
  }

  function changeCover(cancel = false) {
    if (pending || (!cancel && !cover && !removeCover)) return;
    setCoverMessage(null);
    start(async () => {
      const error = await changeEditorialCover(
        collection.id,
        cancel ? undefined : (cover ?? undefined),
        cancel,
      );
      if (error) {
        setCoverMessage({ text: error, error: true });
        return;
      }
      router.refresh();
      setCoverVersion((old) => old + 1);
      setCover(null);
      setRemoveCover(false);
      setCoverMessage({
        text: cancel
          ? "Cover upload cancelled."
          : cover
            ? "Cover queued for processing."
            : "Cover removed.",
      });
    });
  }

  return (
    <div className="space-y-6">
      <p
        role="status"
        className={feedback ? "text-sm text-foreground-secondary" : "sr-only"}
      >
        {feedback}
      </p>

      <section
        className="scroll-mt-6 space-y-3"
        id="custom-cover"
        aria-label="Custom cover"
      >
        <div className="max-w-xl space-y-3">
          <CollectionCoverPicker
            label="Custom cover"
            labelClassName="text-lg font-semibold"
            optional={false}
            cover={cover}
            currentCoverUrl={
              collection.coverUrl && `${collection.coverUrl}?v=${coverVersion}`
            }
            removeCover={removeCover}
            busy={pending}
            onSelect={(file) => {
              setCover(file);
              if (file) setRemoveCover(false);
              setCoverMessage(null);
            }}
            onToggleRemove={() => {
              setRemoveCover((value) => !value);
              setCoverMessage(null);
            }}
            renderPreview={(url) => <EditorialCover src={url} />}
          />
          <CoverProcessingStatus
            endpoint={`/api/editorial-collections/${encodeURIComponent(collection.id)}/cover`}
            version={coverVersion}
            disabled={pending}
            onCancel={() => changeCover(true)}
            onReady={() => {
              router.refresh();
              setCoverMessage({ text: "Cover ready." });
            }}
          />
          {(cover || removeCover) && (
            <Button size="sm" disabled={pending} onClick={() => changeCover()}>
              {removeCover
                ? "Remove cover"
                : collection.coverUrl
                  ? "Replace cover"
                  : "Upload cover"}
            </Button>
          )}
          {coverMessage && (
            <p
              role={coverMessage.error ? "alert" : "status"}
              className={
                coverMessage.error
                  ? "text-sm text-danger"
                  : "text-sm text-foreground-secondary"
              }
            >
              {coverMessage.text}
            </p>
          )}
        </div>
      </section>

      <section
        className="space-y-3 border-t border-border-subtle pt-5"
        aria-labelledby="editorial-details"
      >
        <h2 id="editorial-details" className="text-lg font-semibold">
          Details
        </h2>
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            save({
              action: "edit",
              name: form.get("name"),
              description: form.get("description"),
            });
          }}
        >
          <label className="grid gap-1.5 text-sm">
            Name
            <Input
              name="name"
              required
              defaultValue={collection.name}
              maxLength={100}
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            Description (optional)
            <textarea
              name="description"
              defaultValue={collection.description ?? ""}
              maxLength={2000}
              rows={4}
              className="rounded-md border border-border-default bg-background p-2"
            />
          </label>
          <Button className="w-fit" type="submit" disabled={pending}>
            Save details
          </Button>
        </form>
      </section>

      <section
        className="space-y-3 border-t border-border-subtle pt-5"
        aria-labelledby="editorial-items"
      >
        <h2 id="editorial-items" className="text-lg font-semibold">
          Titles Â· {collection.items.length}/200
        </h2>
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const input = new FormData(event.currentTarget).get("title");
            const query = typeof input === "string" ? input.trim() : "";
            if (query.length < 2) return;
            startSearch(async () => {
              const response = await searchEditorialTitles(query);
              if (response.items) setResults(response.items);
              else setFeedback(response.error ?? "Catalogue search failed.");
            });
          }}
        >
          <label className="grid flex-1 gap-1.5 text-sm">
            Search published catalogue
            <Input
              required
              minLength={2}
              maxLength={150}
              name="title"
              placeholder="Search games, movies and shows"
            />
          </label>
          <Button type="submit" variant="secondary" disabled={searching}>
            {searching ? "Searchingâ€¦" : "Search"}
          </Button>
        </form>
        {results?.length === 0 && (
          <p className="text-sm text-foreground-muted">No matching titles.</p>
        )}
        {results && results.length > 0 && (
          <ul className="divide-y divide-border-subtle rounded-md border border-border-subtle px-3">
            {results.map((title) => (
              <li
                key={title.id}
                className="flex items-center justify-between gap-2 py-2 text-sm"
              >
                <span>
                  {title.title}{" "}
                  <span className="text-foreground-muted">
                    Â· {title.isAnime ? "ANIME" : title.kind}
                  </span>
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  disabled={pending || members.has(title.id)}
                  onClick={() => save({ action: "add", titleIds: [title.id] })}
                >
                  {members.has(title.id) ? "Added" : "Add"}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {collection.items.length === 0 && (
          <p className="text-sm text-foreground-muted">
            This collection has no titles yet.
          </p>
        )}
        <ol className="divide-y divide-border-subtle">
          {collection.items.map(({ card, available }) => {
            const index = order.indexOf(card.id);
            return (
              <li
                key={card.id}
                className="flex items-center gap-2 py-2 text-sm"
              >
                <span className="min-w-0 flex-1">
                  {card.title}
                  {!available && (
                    <span className="text-foreground-muted">
                      {" "}
                      Â· Unavailable
                    </span>
                  )}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="px-2"
                  aria-label={`Move ${card.title} up`}
                  disabled={pending || index <= 0}
                  onClick={() => move(card.id, -1)}
                >
                  <ArrowUp className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="px-2"
                  aria-label={`Move ${card.title} down`}
                  disabled={pending || index < 0 || index === order.length - 1}
                  onClick={() => move(card.id, 1)}
                >
                  <ArrowDown className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  className="px-2"
                  aria-label={`Remove ${card.title}`}
                  disabled={pending}
                  onClick={() => save({ action: "remove", titleId: card.id })}
                >
                  <X className="size-4" />
                </Button>
              </li>
            );
          })}
        </ol>
      </section>

      <section
        className="space-y-3 border-t border-border-subtle pt-5"
        aria-labelledby="editorial-publication"
      >
        <h2 id="editorial-publication" className="text-lg font-semibold">
          Publication
        </h2>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={pending}
            onClick={() =>
              save({ action: published ? "unpublish" : "publish" })
            }
          >
            {published ? "Unpublish" : "Publish"}
          </Button>
          {published && (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                save({ action: collection.featured ? "unfeature" : "feature" })
              }
            >
              {collection.featured ? "Unfeature" : "Feature"}
            </Button>
          )}
          <Button
            type="button"
            variant="destructive"
            disabled={pending}
            onClick={() => deleteDialog.current?.showModal()}
          >
            Delete collection
          </Button>
        </div>
        <dialog
          ref={deleteDialog}
          aria-labelledby="delete-collection-heading"
          className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-lg border border-border-default bg-background p-5 text-foreground backdrop:bg-black/70"
        >
          <h3 id="delete-collection-heading" className="font-semibold">
            Delete this collection?
          </h3>
          <p className="mt-2 text-sm text-foreground-secondary">
            It will be removed from the public site and the editorial list.
          </p>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => deleteDialog.current?.close()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                deleteDialog.current?.close();
                save({ action: "delete" });
              }}
            >
              Delete collection
            </Button>
          </div>
        </dialog>
      </section>
    </div>
  );
}
