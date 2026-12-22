import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'crypto_ai_install_dismissed_v1';

export function InstallAppBanner() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [installed, setInstalled] = useState(false);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    setIsStandalone(Boolean(standalone));
    const ua = window.navigator.userAgent.toLowerCase();
    setIsIos(/iphone|ipad|ipod/.test(ua) && !/crios|fxios/.test(ua));

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
    };
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (isStandalone || installed || dismissed) return null;
  if (!deferred && !isIos) return null;

  const handleInstall = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const res = await deferred.userChoice;
    if (res.outcome === 'accepted') setInstalled(true);
    setDeferred(null);
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="install-banner">
      <img src="./icons/icon-192.png" alt="كريبتو AI" className="install-icon" />
      <div className="install-text">
        <div className="install-title">ثبّت «كريبتو AI» كتطبيق على موبايلك</div>
        <div className="muted small">
          {deferred
            ? 'افتحه بضغطة واحدة من الشاشة الرئيسية زي أي تطبيق أصلي بدون شريط المتصفح.'
            : 'في Safari: اضغط زر المشاركة (↑) ثم «إضافة إلى الشاشة الرئيسية».'}
        </div>
      </div>
      <div className="install-actions">
        {deferred && (
          <button type="button" className="btn primary small" onClick={handleInstall}>
            تثبيت الآن
          </button>
        )}
        <button
          type="button"
          className="install-close"
          onClick={handleDismiss}
          aria-label="إغلاق"
        >
          ×
        </button>
      </div>
    </div>
  );
}
