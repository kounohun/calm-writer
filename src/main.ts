import './styles/main.css';
import { CalmWriterApp } from './app';
import { isTauriRuntime } from './services/fileIO';

function registerServiceWorker(): void {
  if (isTauriRuntime()) return;
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') {
    return;
  }

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      // Service Worker registration is best-effort for offline PWA support
    });
  });
}

async function bootstrap(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;

  const app = new CalmWriterApp(root);
  await app.init();
  registerServiceWorker();
}

void bootstrap();
