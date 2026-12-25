import { signal } from '@preact/signals';

export const DISCONNECTED = 'Disconnected';

export const DISCONNECTED_NOTICE =
  'difftab has stopped. Run difftab again in the terminal to reopen this repository.';

export const disconnected = signal(false);
