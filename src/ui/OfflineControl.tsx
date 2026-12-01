import { useEffect, useRef, useState } from 'preact/hooks';
import { useI18n } from '../i18n/index.ts';
import { offlineStatus, type OfflineStatus } from '../offline/client.ts';

export function OfflineControl() {
  const { t } = useI18n();
  const [status, setStatus] = useState<OfflineStatus | 'checking' | 'preparing'>('checking');
  const preparing = useRef(false);
  const statusRequest = useRef(0);
  useEffect(() => {
    let mounted = true;
    function refreshStatus() {
      if (preparing.current) return;
      const request = ++statusRequest.current;
      void offlineStatus().then((result) => {
        if (mounted && request === statusRequest.current) setStatus(result);
      });
    }
    const workers = navigator.serviceWorker;
    workers?.addEventListener('controllerchange', refreshStatus);
    refreshStatus();
    return () => {
      mounted = false;
      workers?.removeEventListener('controllerchange', refreshStatus);
    };
  }, []);

  const prepare = async () => {
    preparing.current = true;
    statusRequest.current++;
    setStatus('preparing');
    try {
      setStatus(await offlineStatus(true));
    } finally {
      preparing.current = false;
    }
  };
  const label = status === 'ready' ? 'offline.update'
    : status === 'error' || status === 'storage' ? 'offline.retry' : 'offline.prepare';
  return (
    <div class="offline-panel">
      <p class="hint" role="status" data-testid="offline-status">
        {status !== 'checking' && status !== 'idle' ? t(`offline.${status}`) : ''}
      </p>
      {status !== 'unsupported' && status !== 'waiting' && (
        <button class="button" type="button" onClick={prepare} disabled={status === 'checking' || status === 'preparing'}>
          {t(label)}
        </button>
      )}
    </div>
  );
}
