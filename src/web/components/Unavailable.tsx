import { refresh } from '../state/store';
import { workspaces } from '../state/workspaces';

export function Unavailable({ id }: { id: string }) {
  return (
    <div class="flex items-center gap-2 px-3 text-sm" role="alert">
      <span class="truncate">{workspaces.value.find((w) => w.id === id)?.name}</span>
      Unavailable
      <button class="underline" type="button" onClick={() => void refresh(id)}>
        Retry
      </button>
    </div>
  );
}
