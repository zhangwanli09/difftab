import { computed, effect } from '@preact/signals';
import { repoState } from './store';
import { workspaces } from './workspaces';

export const PRODUCT_NAME = 'difftab';

export function titleFor(repoName: string): string {
  return repoName ? `${repoName} · ${PRODUCT_NAME}` : PRODUCT_NAME;
}

const repoName = computed(() =>
  workspaces.value.length
    ? `${workspaces.value[0]?.name} +${workspaces.value.length - 1}`
    : (repoState.value?.repoName ?? ''),
);

export function syncDocumentTitle(): () => void {
  return effect(() => {
    document.title = titleFor(repoName.value);
  });
}
