import { expect, test, type Page } from '@playwright/test';
import { authSession, sessionUser, verifiedFactors } from '../fixtures/supabaseSession';
import { createE2eState, installE2eRoutes, seedE2eState } from './e2e-support';

/** The second sign-in step for staff (docs/decisions/0013-two-step-login.md). */

for (const [role, path] of [['admin', '/admin/institutions'], ['institution', '/dashboard/students']] as const) {
    test(`${role}: a password alone opens the second step, not the console`, async ({ page }) => {
        await seedE2eState(page, { ...createE2eState({ role }), aal: 'aal1' });
        await installE2eRoutes(page);
        const apiCalls: string[] = [];
        page.on('request', (request) => {
            if (/\/api\/(admin|institution)\//.test(request.url())) apiCalls.push(request.url());
        });

        await page.goto(path);

        await expect(page).toHaveURL(new RegExp(`/auth/two-step\\?next=${encodeURIComponent(path)}`));
        await expect(page.getByRole('navigation', { name: /navigation/i })).toHaveCount(0);
        expect(apiCalls).toEqual([]);
    });
}

/** Signs in through mocked Supabase Auth calls as staff with a confirmed authenticator. */
async function signInWithPassword(page: Page, correctCode: string) {
    const user = { ...sessionUser, factors: verifiedFactors };
    await page.route('https://placeholder.supabase.co/auth/v1/**', async (route) => {
        const { pathname } = new URL(route.request().url());
        if (pathname === '/auth/v1/token') return route.fulfill({ json: { ...authSession(3600, 'aal1'), user } });
        if (pathname === '/auth/v1/user') return route.fulfill({ json: user });
        if (pathname.endsWith('/challenge')) return route.fulfill({ json: { id: 'challenge', type: 'totp', expires_at: 0 } });
        if (pathname.endsWith('/verify')) {
            return route.request().postDataJSON().code === correctCode
                ? route.fulfill({ json: { ...authSession(3600, 'aal2'), user } })
                : route.fulfill({
                      status: 422,
                      json: { error_code: 'mfa_verification_failed', message: 'Invalid TOTP code entered' },
                  });
        }
        return route.fulfill({ status: 400, json: { message: 'Unexpected test auth request' } });
    });
    await page.route('**/rest/v1/profiles?*', (route) => route.fulfill({ json: { role: 'institution' } }));

    await page.goto('/auth/login?next=/dashboard/settings');
    await page.locator('#email').fill(sessionUser.email);
    await page.locator('#password').fill('fixture-password');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Enter your code' })).toBeVisible();
}

test('a wrong code is explained, and the right one opens the page asked for', async ({ page }) => {
    await signInWithPassword(page, '123456');
    const code = page.getByLabel('6-digit code');
    const submit = page.getByRole('button', { name: 'Continue', exact: true });

    await expect(submit).toBeDisabled();
    await code.fill('999 999');
    await submit.click();
    await expect(page.getByRole('alert').filter({ hasText: 'That code is not correct.' })).toBeVisible();
    await expect(code).toHaveValue('');

    await code.fill('123456');
    await submit.click();
    await expect(page).toHaveURL(/\/dashboard\/settings$/);
    await expect(page.getByRole('heading', { name: 'Two-step login' })).toBeVisible();
});
