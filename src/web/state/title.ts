import { computed, effect } from '@preact/signals';
import { repoState } from './store';

export const PRODUCT_NAME = 'difftab';

export function titleFor(repoName: string): string {
  return repoName ? `${repoName} · ${PRODUCT_NAME}` : PRODUCT_NAME;
}

const repoName = computed(() => repoState.value?.repoName ?? '');

export function syncDocumentTitle(): () => void {
  return effect(() => {
    document.title = titleFor(repoName.value);
  });
}
