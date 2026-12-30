import { signal } from '@preact/signals';
import type { SearchPayload } from '../../server/shared/protocol';
import { getJson, latestWins, singleFlight, toMessage } from './http';
import { toggleIn } from './immutable';
import { scopeFile, workspaces, workspaceUrl } from './workspaces';

export const searchQuery = signal('');
export const matchCase = signal(false);
export const wholeWord = signal(false);

export const searchResult = signal<SearchPayload | null>(null);
export const searchError = signal<string | null>(null);
export const searching = signal(false);

export const collapsedResults = signal<ReadonlySet<string>>(new Set());

export function toggleResult(path: string): void {
  collapsedResults.value = toggleIn(collapsedResults.value, path);
}

export const searchFocusRequest = signal(0);

export function focusSearch(): void {
  searchFocusRequest.value += 1;
}

export const DEBOUNCE_MS = 300;

const tickets = latestWins();
let timer: ReturnType<typeof setTimeout> | undefined;
let lastBody = '';

export function setSearchQuery(value: string): void {
  searchQuery.value = value;
  clearTimeout(timer);
  if (value === '') {
    void runSearch();
    return;
  }
  timer = setTimeout(() => void runSearch(), DEBOUNCE_MS);
}

export function toggleMatchCase(): void {
  matchCase.value = !matchCase.value;
  void runSearch();
}

export function toggleWholeWord(): void {
  wholeWord.value = !wholeWord.value;
  void runSearch();
}

const results = new Map<string, SearchPayload>();
const dirty = new Set<string>();
let lastQuery = '';
export const failedSearches = signal<string[]>([]);

export async function runSearch(changed?: Set<string>): Promise<void> {
  clearTimeout(timer);
  const ticket = tickets.claim();
  const query = searchQuery.value;
  if (query === '') {
    failedSearches.value = [];
    results.clear();
    lastQuery = '';
    dirty.clear();
    searchResult.value = null;
    searchError.value = null;
    searching.value = false;
    tickets.release(ticket);
    return;
  }
  searching.value = true;
  try {
    const params = new URLSearchParams({ q: query });
    if (matchCase.value) params.set('case', '1');
    if (wholeWord.value) params.set('word', '1');
    const url = `/api/search?${params}`;
    let payload: SearchPayload;
    const list = workspaces.value;
    if (list.length) {
      const ids = list.map(({ id }) => id);
      const requested = lastQuery === url && changed ? ids.filter((id) => changed.has(id)) : ids;
      const pages = await Promise.allSettled(
        requested.map((id) => getJson<SearchPayload>(workspaceUrl(url, id))),
      );
      if (!tickets.isCurrent(ticket)) return;
      if (pages.length === ids.length && pages.every((page) => page.status === 'rejected')) {
        lastQuery = '';
        throw pages[0]?.reason;
      }
      lastQuery = url;
      payload = mergeWorkspaceResults(ids, requested, pages);
    } else {
      payload = await getJson<SearchPayload>(url);
    }
    if (!tickets.isCurrent(ticket)) return;
    const body = JSON.stringify(payload);
    if (body !== lastBody || searchResult.value === null) {
      lastBody = body;
      searchResult.value = payload;
    }
    searchError.value = null;
  } catch (cause) {
    if (!tickets.isCurrent(ticket)) return;
    searchResult.value = null;
    searchError.value = toMessage(cause);
  } finally {
    if (tickets.isCurrent(ticket)) searching.value = false;
    tickets.release(ticket);
  }
}

function mergeWorkspaceResults(
  ids: string[],
  requested: string[],
  pages: PromiseSettledResult<SearchPayload>[],
): SearchPayload {
  for (const [index, id] of requested.entries()) {
    const page = pages[index];
    if (page?.status !== 'fulfilled') {
      results.delete(id);
      continue;
    }
    results.set(id, {
      ...page.value,
      files: page.value.files.map((file) => scopeFile(id, file)),
    });
  }
  failedSearches.value = ids.filter((id) => !results.has(id));
  return {
    files: ids.flatMap((id) => results.get(id)?.files ?? []),
    truncated: ids.some((id) => results.get(id)?.truncated),
  };
}

const refreshOnce = singleFlight(() => {
  const changed = new Set(dirty);
  dirty.clear();
  return runSearch(changed);
});

let stale = false;

export function refreshSearch(visible: boolean, id = ''): Promise<void> {
  if (searchQuery.value === '') return Promise.resolve();
  dirty.add(id);
  if (!visible) {
    stale = true;
    return Promise.resolve();
  }
  stale = false;
  return refreshOnce();
}

export function ensureSearchFresh(): void {
  if (!stale) return;
  stale = false;
  if (searchQuery.value !== '') void refreshOnce();
}

export function resetSearch(): void {
  clearTimeout(timer);
  tickets.claim();
  stale = false;
  lastBody = '';
  lastQuery = '';
  results.clear();
  dirty.clear();
  failedSearches.value = [];
  searchQuery.value = '';
  matchCase.value = false;
  wholeWord.value = false;
  searchResult.value = null;
  searchError.value = null;
  searching.value = false;
  collapsedResults.value = new Set();
}
