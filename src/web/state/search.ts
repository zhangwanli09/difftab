import { signal } from '@preact/signals';
import type { SearchPayload } from '../../server/shared/protocol';
import { getJson, latestWins, singleFlight, toMessage } from './http';
import { toggleIn } from './immutable';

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

export async function runSearch(): Promise<void> {
  clearTimeout(timer);
  const ticket = tickets.claim();
  const query = searchQuery.value;
  if (query === '') {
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
    const payload = await getJson<SearchPayload>(`/api/search?${params}`);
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

const refreshOnce = singleFlight(runSearch);

let stale = false;

export function refreshSearch(visible: boolean): Promise<void> {
  if (searchQuery.value === '') return Promise.resolve();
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
  searchQuery.value = '';
  matchCase.value = false;
  wholeWord.value = false;
  searchResult.value = null;
  searchError.value = null;
  searching.value = false;
  collapsedResults.value = new Set();
}
