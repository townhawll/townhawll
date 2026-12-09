"use client";
import { useRef, useState } from "react";
import { Check, Plus, Star, Trash2 } from "lucide-react";
import { Checkbox } from "@townhawll/ui";
import {
  editorialProviderVideos,
  editorialSeasonPromotion,
  editorialVideos,
} from "@townhawll/content/editorial";
import { videoCandidateKey } from "@townhawll/integrations/selection";
import { providerVideoThumbnailUrl } from "@townhawll/integrations/media-urls";
import { PreviewImage } from "../content-import/preview-image";
import {
  EditorButton as Button,
  TextField,
  SelectField,
  type SectionProps,
} from "./fields";
import { VideoPreview } from "./video-preview";
import {
  AddVideoDialog,
  type VideoReference,
  type VideoType,
} from "./add-video-dialog";

export function VideoEditor({ document, edits, onChange }: SectionProps) {
  const [activeKey, setActiveKey] = useState<string | null>(
    edits.primaryVideoKey ?? edits.selectedVideos[0] ?? null,
  );
  const dialog = useRef<HTMLDialogElement>(null);
  const shortlist = editorialProviderVideos(document);
  const keys = new Set([
    ...shortlist.map((v) => v.key),
    ...(edits.customVideos ?? []).map(videoCandidateKey),
  ]);
  const videos = editorialVideos({ ...document, edits }).filter((video) =>
    keys.has(videoCandidateKey(video)),
  );
  const active =
    videos.find((video) => videoCandidateKey(video) === activeKey) ?? videos[0];
  const key = active ? videoCandidateKey(active) : null;
  const selected = key !== null && edits.selectedVideos.includes(key);
  const assessment = shortlist.find((video) => video.key === key);
  const seasonal = key !== null && editorialSeasonPromotion(document, key);
  const custom =
    key !== null &&
    !!edits.customVideos?.some((row) => videoCandidateKey(row) === key);
  const types =
    document.source.title.type === "GAME"
      ? (["TRAILER", "TEASER", "GAMEPLAY", "OTHER"] as const)
      : (["TRAILER", "TEASER", "OTHER"] as const);

  function toggle(videoKey: string, checked: boolean) {
    if (
      checked &&
      !edits.selectedVideos.includes(videoKey) &&
      edits.selectedVideos.length >= 20
    )
      return;
    onChange({
      ...edits,
      selectedVideos: checked
        ? [...new Set([...edits.selectedVideos, videoKey])]
        : edits.selectedVideos.filter((value) => value !== videoKey),
      primaryVideoKey:
        !checked && edits.primaryVideoKey === videoKey
          ? null
          : edits.primaryVideoKey,
    });
  }
  function update(patch: { label?: string; type?: VideoType }) {
    if (!active || !key) return;
    onChange({
      ...edits,
      videoLabels: [
        ...(edits.videoLabels ?? []).filter((row) => row.key !== key),
        {
          key,
          label: active.name ?? "Video",
          type: active.type.state === "known" ? active.type.value : "OTHER",
          ...patch,
        },
      ],
    });
  }
  function add(
    reference: VideoReference,
    label: string,
    type: VideoType,
  ): string | null {
    const videoKey = videoCandidateKey(reference);
    const existing = editorialVideos({ ...document, edits }).find(
      (video) => videoCandidateKey(video) === videoKey,
    );
    const selection = document.source.recommendations?.video;
    const eligible = [
      ...(selection?.recommended ? [selection.recommended] : []),
      ...(selection?.alternatives ?? []),
    ].some((video) => video.key === videoKey);
    if (
      existing &&
      !eligible &&
      !edits.customVideos?.some(
        (video) => videoCandidateKey(video) === videoKey,
      )
    )
      return "This provider video was rejected. Choose another promotional video.";
    if (
      (!existing && (edits.customVideos?.length ?? 0) >= 20) ||
      (!edits.selectedVideos.includes(videoKey) &&
        edits.selectedVideos.length >= 20)
    )
      return "A draft can retain up to 20 videos.";
    onChange({
      ...edits,
      ...(existing
        ? {
            videoLabels: [
              ...(edits.videoLabels ?? []).filter(
                (row) => row.key !== videoKey,
              ),
              { key: videoKey, label: label.trim(), type },
            ],
          }
        : {
            customVideos: [
              ...(edits.customVideos ?? []),
              { ...reference, label: label.trim(), type },
            ],
          }),
      selectedVideos: [...new Set([...edits.selectedVideos, videoKey])],
    });
    setActiveKey(videoKey);
    return null;
  }
  return (
    <section
      aria-label="Videos"
      className="space-y-3 border-t border-border-subtle pt-5"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-baseline gap-2">
          <h3 className="text-xs font-medium">Videos</h3>
          <span className="text-[11px] text-foreground-muted">
            {edits.selectedVideos.length} selected
          </span>
        </div>
        <Button variant="secondary" onClick={() => dialog.current?.showModal()}>
          <Plus className="size-3.5" aria-hidden="true" />
          Add video
        </Button>
      </div>
      {active && key ? (
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(15rem,1fr)]">
          <div className="min-w-0 space-y-3">
            <VideoPreview video={active} />
            {seasonal && (
              <p className="text-xs text-foreground-muted">
                Season promotion. Available as a supporting video.
              </p>
            )}
            {assessment?.metadataVerified &&
              assessment.externalEvidence?.title &&
              assessment.externalEvidence.title !==
                assessment.candidate.name && (
                <p className="text-xs text-foreground-muted">
                  Video source title: {assessment.externalEvidence.title}
                </p>
              )}
            {assessment?.candidate.type.state === "known" &&
              assessment.candidate.type.certainty === "INFERRED" && (
                <p className="text-xs text-foreground-muted">
                  {assessment.candidate.type.evidence[0]}
                </p>
              )}
            <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_8rem]">
              <TextField
                label="Video label"
                value={active.name ?? ""}
                maxLength={200}
                onChange={(label) => update({ label })}
              />
              <SelectField
                label="Category"
                value={
                  active.type.state === "known" ? active.type.value : "OTHER"
                }
                options={types}
                onChange={(type) => update({ type })}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <label className="mr-auto flex min-h-8 cursor-pointer items-center gap-2 text-xs">
                <Checkbox
                  checked={selected}
                  disabled={!selected && edits.selectedVideos.length >= 20}
                  onCheckedChange={(checked) => toggle(key, checked === true)}
                />
                Use video
              </label>
              <Button
                variant="ghost"
                disabled={
                  seasonal || (!selected && edits.selectedVideos.length >= 20)
                }
                aria-pressed={edits.primaryVideoKey === key}
                onClick={() =>
                  onChange({
                    ...edits,
                    selectedVideos: [
                      ...new Set([...edits.selectedVideos, key]),
                    ],
                    primaryVideoKey: edits.primaryVideoKey === key ? null : key,
                  })
                }
              >
                <Star className="size-3.5" aria-hidden="true" />
                {edits.primaryVideoKey === key
                  ? "Primary video"
                  : "Make primary"}
              </Button>
              {custom && (
                <Button
                  variant="ghost"
                  aria-label="Remove added video"
                  onClick={() =>
                    onChange({
                      ...edits,
                      customVideos:
                        edits.customVideos?.filter(
                          (row) => videoCandidateKey(row) !== key,
                        ) ?? [],
                      videoLabels:
                        edits.videoLabels?.filter((row) => row.key !== key) ??
                        [],
                      selectedVideos: edits.selectedVideos.filter(
                        (value) => value !== key,
                      ),
                      primaryVideoKey:
                        edits.primaryVideoKey === key
                          ? null
                          : edits.primaryVideoKey,
                    })
                  }
                >
                  <Trash2 className="size-3.5" aria-hidden="true" />
                  Remove
                </Button>
              )}
            </div>
          </div>
          <div
            className="space-y-1.5"
            role="group"
            aria-label="Available videos"
          >
            {videos.map((video) => {
              const videoKey = videoCandidateKey(video),
                retained = edits.selectedVideos.includes(videoKey);
              const added = edits.customVideos?.some(
                (row) => videoCandidateKey(row) === videoKey,
              );
              const category =
                video.type.state === "known"
                  ? video.type.value.toLowerCase()
                  : "Video";
              return (
                <button
                  key={videoKey}
                  type="button"
                  aria-pressed={key === videoKey}
                  aria-label={`Preview ${video.name ?? "video"}`}
                  onClick={() => setActiveKey(videoKey)}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-md border p-2 text-left focus-visible:outline-2 focus-visible:outline-accent ${key === videoKey ? "border-accent/50 bg-accent-muted" : "border-border-subtle hover:bg-surface-2"}`}
                >
                  <PreviewImage
                    hero
                    className="w-24!"
                    src={providerVideoThumbnailUrl(video)}
                    title={video.name ?? "Video thumbnail"}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 block text-xs font-medium">
                      {video.name ?? "Untitled video"}
                    </span>
                    <span className="mt-1 block text-[11px] capitalize text-foreground-muted">
                      {category} ·{" "}
                      {added
                        ? "Added by editor"
                        : shortlist.find((v) => v.key === videoKey)?.state ===
                            "RECOMMENDED"
                          ? "Recommended"
                          : "Provider suggestion"}
                    </span>
                    {retained && (
                      <span className="mt-1 flex items-center gap-1 text-[11px] text-foreground-secondary">
                        <Check className="size-3" aria-hidden="true" />
                        {edits.primaryVideoKey === videoKey
                          ? "Primary"
                          : "Selected"}
                      </span>
                    )}
                  </span>
                </button>
              );
            })}
            <p className="pt-1 text-[11px] leading-4 text-foreground-muted">
              Preview suggestions before using them.
            </p>
          </div>
        </div>
      ) : (
        <div className="rounded-md border border-dashed border-border-default px-4 py-6 text-center">
          <p className="text-xs text-foreground-secondary">
            No videos available.
          </p>
          <p className="mt-1 text-xs text-foreground-muted">
            Add a YouTube or Vimeo link to get started.
          </p>
        </div>
      )}
      <AddVideoDialog dialogRef={dialog} types={types} onAdd={add} />
    </section>
  );
}
