import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';
import type { FilePreview, ImagePreview, ImageSide } from '../../server/shared/protocol';
import { local, pathQuery, scoped } from '../state/workspaces';
import { formatSize, Notice } from './DiffView';

export function blobUrl(path: string, which: 'old' | 'new', version: string, sha?: string): string {
  const query = pathQuery(path);
  query.set('side', which);
  query.set('v', version);
  if (sha !== undefined) query.set('commit', local(sha));
  return `/api/blob?${query}`;
}

function ImageFigure({
  side,
  which,
  label,
  sha,
}: {
  side: ImageSide;
  which: 'old' | 'new';
  label: string | null;
  sha?: string | undefined;
}) {
  const [failed, setFailed] = useState(false);
  const [dimensions, setDimensions] = useState<string | null>(null);
  const size = side.size > 0 ? formatSize(side.size, true) : null;

  const lead = [label, dimensions].filter((part) => part !== null).join(' · ');

  return (
    <figure class="flex min-w-0 max-w-full flex-col gap-1">
      {failed ? (
        <Notice>Could not load the image.</Notice>
      ) : (
        <div class="checkerboard inline-block max-w-full self-end border border-panel-border">
          <img
            src={blobUrl(side.path, which, side.version, sha)}
            alt=""
            class="block h-auto max-h-[calc(100cqh-3.25rem-2px)] max-w-full [@container(height<8rem)]:max-h-none"
            onLoad={(event) => {
              const img = event.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setDimensions(`${img.naturalWidth} × ${img.naturalHeight}`);
              }
            }}
            onError={() => setFailed(true)}
          />
        </div>
      )}
      {(lead || size) && (
        <figcaption class="flex gap-2 self-end text-xs text-description-foreground">
          {lead && <span>{lead}</span>}
          {size && <span>{size}</span>}
        </figcaption>
      )}
    </figure>
  );
}

function ImageRow({ children }: { children: ComponentChildren }) {
  return (
    <div class="@container-size flex flex-1">
      <div class="m-auto flex flex-wrap items-start justify-center gap-4 p-4">{children}</div>
    </div>
  );
}

export function ImageDiff({
  sides,
  sha,
  id = '',
}: {
  id?: string;
  sides: ImagePreview;
  sha?: string | undefined;
}) {
  return (
    <ImageRow>
      {sides.old && (
        <ImageFigure
          key={sides.old.version}
          side={{ ...sides.old, path: scoped(id, sides.old.path) }}
          which="old"
          label="Before"
          sha={sha}
        />
      )}
      {sides.new && (
        <ImageFigure
          key={sides.new.version}
          side={{ ...sides.new, path: scoped(id, sides.new.path) }}
          which="new"
          label="After"
          sha={sha}
        />
      )}
    </ImageRow>
  );
}

export function ImageFile({ path, payload }: { path: string; payload: FilePreview }) {
  return (
    <ImageRow>
      <ImageFigure
        key={payload.version}
        side={{ path, size: payload.size, version: payload.version }}
        which="new"
        label={null}
      />
    </ImageRow>
  );
}
