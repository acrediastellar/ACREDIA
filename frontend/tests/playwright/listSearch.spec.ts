import { expect, test } from '@playwright/test';
import { createE2eState, installE2eRoutes, seedE2eState } from './e2e-support';

/**
 * The credential lists search while the person types. They used to search only
 * on Enter or when the box lost focus, so typing appeared to do nothing.
 */
test('searches as the person types, and keeps the cursor in the box', async ({ page }) => {
    await seedE2eState(page, createE2eState());
    await installE2eRoutes(page);
    const searches: string[] = [];
    await page.route('**/api/institution/credentials?*', (route) => {
        const search = new URL(route.request().url()).searchParams.get('search') ?? '';
        searches.push(search);
        return route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({ success: true, credentials: [], total: search ? 1 : 2, totalPages: 1 }),
        });
    });

    await page.goto('/dashboard/issued');
    await expect(page.getByText('2 credentials')).toBeVisible();

    const box = page.getByRole('searchbox', { name: /Search by name/ });
    await box.pressSequentially('physics', { delay: 40 });
    await expect(page.getByText('1 credential', { exact: true })).toBeVisible();
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('physics');
    // One request for the word, not one per letter.
    expect(searches.filter(Boolean)).toEqual(['physics']);

    await page.getByRole('button', { name: 'Clear filters' }).first().click();
    await expect(box).toHaveValue('');
    await expect(page.getByText('2 credentials')).toBeVisible();
});
