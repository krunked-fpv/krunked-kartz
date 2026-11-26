// ============================================================================
// KRUNKED KARTZ — APPLICATION ENTRYPOINT
// ============================================================================

import { GameApp } from './app/gameApp.js';

let activeApp: GameApp | null = null;

function bootstrap(): void {
  const root = document.getElementById('app') ?? document.body;
  if (activeApp) {
    activeApp.dispose();
  }
  activeApp = new GameApp(root);
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}

window.addEventListener('beforeunload', () => {
  activeApp?.dispose();
  activeApp = null;
});
