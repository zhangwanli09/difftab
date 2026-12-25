// 图标来自 Lucide（ISC，Copyright Lucide Contributors）。
import {
  Cloud,
  FileCode,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  GitCompare,
  type LucideIcon,
  Tag,
} from 'lucide-preact';
import type { RefEntry } from '../../server/shared/protocol';
import type { EditorKind } from '../state/editors';

export function Icon({
  icon: Glyph,
  size = 16,
  class: className,
}: {
  icon: LucideIcon;
  size?: number;
  class?: string;
}) {
  return <Glyph size={size} aria-hidden="true" class={className} />;
}

export const KIND_ICON: Record<EditorKind, LucideIcon> = {
  diff: FileDiff,
  file: FileCode,
  commit: GitCommitHorizontal,
  'commit-changes': GitCompare,
  changes: GitCompare,
};

export const REF_ICON: Record<RefEntry['kind'], LucideIcon> = {
  local: GitBranch,
  remote: Cloud,
  tag: Tag,
};
