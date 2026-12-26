import { expect, test } from '../fixture';

test.describe('the privacy page', () => {
  test.describe('in English', () => {
    test.use({ locale: 'en-GB' });

    test('opens from the footer, says what stays on the device, and leads back to the app', async ({
      on,
      page,
    }) => {
      const app = on(page);
      await app.picker.do.open();
      await app.privacy.do.openFromFooter();
      await expect(app.privacy.locators.heading).toHaveText('Privacy');
      await expect(page).toHaveTitle('Privacy · ExposureBuddy');
      await expect(page).toHaveURL(/\/privacy\/$/);
      await expect(app.privacy()).toContainText('no cookies');
      await expect(app.privacy.locators.stored).toContainText('output size');
      await expect(app.privacy()).toContainText('GitHub Pages');

      await app.privacy.do.back();
      await expect(app.picker()).toBeVisible();
      await expect(page).toHaveTitle('ExposureBuddy');
    });

    test('opens on its own address, as a bookmark or a shared link would', async ({
      on,
      page,
    }) => {
      await page.goto('privacy/', { waitUntil: 'networkidle' });
      await expect(on(page).privacy.locators.heading).toHaveText('Privacy');
    });

    test('has the legal notice next to it in the footer', async ({
      on,
      page,
    }) => {
      const app = on(page);
      await app.picker.do.open();
      await expect(app.privacy.locators.legalLink).toHaveText('Legal notice');
      await expect(app.privacy.locators.legalLink).toHaveAttribute(
        'href',
        'https://nobuddy.org/about',
      );
    });
  });

  test.describe('in German', () => {
    test.use({ locale: 'de-DE' });

    test('speaks the visitor’s language', async ({ on, page }) => {
      const app = on(page);
      await app.picker.do.open();
      await expect(app.privacy.locators.legalLink).toHaveText('Impressum');
      await app.privacy.do.openFromFooter();
      await expect(app.privacy.locators.heading).toHaveText('Datenschutz');
      await expect(page).toHaveTitle('Datenschutz · ExposureBuddy');
      await expect(app.privacy()).toContainText('keine Cookies');
      await expect(app.privacy.locators.stored).toContainText('Ausgabegröße');
    });
  });
});
