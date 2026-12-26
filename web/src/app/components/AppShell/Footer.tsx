'use client';

import { useI18n } from '../../i18n/useI18n';

// Read as a literal `process.env.NEXT_PUBLIC_X` expression, the only form Next's static export inlines.
const PRIVACY_URL = `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/privacy/`;
// The operator of nobuddy.org, which serves this app too.
const LEGAL_URL = 'https://nobuddy.org/about';
const SOURCE_URL = 'https://github.com/nobuddyorg/ExposureBuddy';
const LINK_CLASSES =
  'inline-flex min-h-11 items-center underline decoration-control-border underline-offset-4 hover:text-foreground';

/** The privacy line every screen ends with, and the links to the privacy page, the legal notice and the source. */
export function Footer() {
  const { t } = useI18n();

  return (
    <footer className="border-t border-border pb-[max(1.25rem,env(safe-area-inset-bottom))]">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 py-5 text-sm text-muted-foreground">
        <p data-testid="footer-privacy">{t('footer.privacy')}</p>
        <div className="flex flex-wrap gap-x-6">
          {/* Not a next/link: only leaving the document asks before an unsaved result or a run is lost (useLeaveWarning). */}
          <a
            href={PRIVACY_URL}
            data-testid="privacy-link"
            className={LINK_CLASSES}
          >
            {t('footer.privacy_link')}
          </a>
          <a
            href={LEGAL_URL}
            data-testid="legal-link"
            rel="noopener noreferrer"
            className={LINK_CLASSES}
          >
            {t('footer.legal_link')}
          </a>
          <a
            href={SOURCE_URL}
            rel="noopener noreferrer"
            className={LINK_CLASSES}
          >
            {t('footer.source')}
          </a>
        </div>
      </div>
    </footer>
  );
}
