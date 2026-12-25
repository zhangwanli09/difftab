import type { WatchState } from '../../server/shared/protocol';
import { Badge } from './Badge';

export function WatchBadge({ watch }: { watch: WatchState }) {
  if (watch.mode !== 'polling') return null;
  return (
    <Badge
      tone="text-description-foreground"
      title="Native file watching is not in use; working tree changes are picked up by polling and may take a second or two"
    >
      Polling
    </Badge>
  );
}
