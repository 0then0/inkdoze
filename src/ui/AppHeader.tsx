import { useEffect, useRef } from 'preact/hooks';
import { LOCALES, LOCALE_NAMES, useI18n, type Locale } from '../i18n/index.ts';
import type { TextKey } from '../i18n/keys.ts';
import { Icon, Logo } from './Icon.tsx';

export const TOOL_LABELS = {
  manual: 'settings.manual',
  profiles: 'profiles.title',
  draft: 'draft.title',
  offline: 'offline.menu',
  install: 'install.title',
} as const satisfies Record<string, TextKey>;

export type AppTool = keyof typeof TOOL_LABELS;

interface Props {
  locale: Locale;
  hasOffline: boolean;
  hasInstallGuide: boolean;
  onLocale: (locale: Locale) => void;
  onTool: (tool: AppTool) => void;
}

export function AppHeader({ locale, hasOffline, hasInstallGuide, onLocale, onTool }: Props) {
  const { t } = useI18n();
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);

  const closeAndFocus = () => {
    if (menu.current) menu.current.open = false;
    trigger.current?.focus();
  };

  useEffect(() => {
    const dismissOutside = (event: PointerEvent) => {
      const details = menu.current;
      if (details?.open && event.target instanceof Node && !details.contains(event.target)) details.open = false;
    };
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !menu.current?.open) return;
      event.preventDefault();
      menu.current.open = false;
      trigger.current?.focus();
    };
    document.addEventListener('pointerdown', dismissOutside);
    document.addEventListener('keydown', dismissWithEscape);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside);
      document.removeEventListener('keydown', dismissWithEscape);
    };
  }, []);

  const tools: AppTool[] = ['manual', 'profiles', 'draft'];
  if (hasInstallGuide) tools.push('install');
  if (hasOffline) tools.push('offline');

  return (
    <header class="topbar">
      <div class="brand">
        <Logo />
        <div>
          <h1>InkDoze</h1>
          <p class="tagline">{t('app.tagline')}</p>
        </div>
      </div>
      <p class="topbar-privacy small">{t('app.offline')}</p>
      <details class="app-menu" ref={menu} onFocusOut={({ currentTarget, relatedTarget }) => {
        if (relatedTarget instanceof Node && !currentTarget.contains(relatedTarget)) currentTarget.open = false;
      }}>
        <summary class="button app-menu-toggle" ref={trigger} tabIndex={0} data-testid="app-menu">
          {t('app.menu')}
          <Icon name="down" size={15} />
        </summary>
        <div class="app-menu-panel" data-testid="app-menu-panel">
          <div class="app-menu-tools">
            {tools.map((tool) => (
              <button key={tool} type="button" class="button ghost" data-tool={tool}
                aria-haspopup={tool === 'manual' ? undefined : 'dialog'} onClick={() => {
                  closeAndFocus();
                  onTool(tool);
                }}>
                {t(TOOL_LABELS[tool])}
                <Icon name="right" size={15} />
              </button>
            ))}
            <a class="button ghost" href="https://github.com/0then0/inkdoze"
              target="_blank" rel="noopener noreferrer" onClick={closeAndFocus}>
              {t('app.repository')}
              <Icon name="external" size={15} />
            </a>
          </div>
          <label class="field app-menu-language">
            <span class="field-label">{t('app.language')}</span>
            <select value={locale} data-testid="locale" onChange={(e) => onLocale(e.currentTarget.value as Locale)}>
              {LOCALES.map((l) => <option key={l} value={l} lang={l}>{LOCALE_NAMES[l]}</option>)}
            </select>
          </label>
        </div>
      </details>
    </header>
  );
}
