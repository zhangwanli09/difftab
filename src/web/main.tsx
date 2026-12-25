import { render } from 'preact';

import { App } from './components/App';
import { connectEvents } from './state/events';
import { syncPanelSizes } from './state/sidebar';
import { loadState } from './state/store';
import { syncDocumentTheme } from './state/theme';
import { syncDocumentTitle } from './state/title';
import './styles/app.css';

const root = document.getElementById('app');
if (root) {
  syncDocumentTheme();
  syncPanelSizes();
  render(<App />, root);
  void loadState();
  connectEvents();
  syncDocumentTitle();
}
