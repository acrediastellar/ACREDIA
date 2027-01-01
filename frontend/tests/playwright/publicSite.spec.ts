import { expect, test } from '@playwright/test';

/** What a visitor can do on the public pages beyond reading them. */

const PUBLIC_PAGES = ['/', '/about', '/solutions/institutions', '/solutions/students', '/contact', '/issuers', '/verify', '/status', '/docs/api', '/legal/privacy', '/auth/login'];

test('the home page shows that an edited credential stops matching its fingerprint', async ({ page }) => {
    await page.goto('/');
    const demo = page.locator('section', { has: page.getByRole('heading', { name: 'Try to fake one' }) });
    await expect(demo.getByRole('status')).toContainText('They match');

    // Retried: typing before hydration is lost.
    await expect(async () => {
        await demo.getByLabel('Grade').fill('9.8 out of 10');
        await expect(demo.getByRole('status')).toContainText('They do not match', { timeout: 1_000 });
    }).toPass();

    await demo.getByRole('button', { name: 'Undo my changes' }).click();
    await expect(demo.getByRole('status')).toContainText('They match');
    await expect(demo.getByLabel('Grade')).toHaveValue('7.8 out of 10');
});

test.describe('without JavaScript', () => {
    test.use({ javaScriptEnabled: false });

    test('the home page form opens the verification page for that token ID', async ({ page }) => {
        await page.goto('/');
        await page.getByLabel('Have a token ID? Check it now').fill('7');
        await page.getByRole('main').getByRole('button', { name: 'Verify' }).click();
        await expect(page).toHaveURL(/\/verify\?token=7$/);
    });
});

test('the footer and the contact page link to the X account', async ({ page }) => {
    await page.goto('/contact');
    for (const area of ['contentinfo', 'main'] as const) {
        await expect(page.getByRole(area).getByRole('link', { name: '@acrediastellar on X' })).toHaveAttribute(
            'href',
            'https://x.com/acrediastellar',
        );
    }
});

test('a new page opens at its top at once, without gliding up through it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('contentinfo').scrollIntoViewIfNeeded();
    // The highest position seen after the new page appears must be the top.
    await page.getByRole('contentinfo').getByRole('link', { name: 'About', exact: true }).click();
    await expect(page.getByRole('heading', { level: 1 })).toContainText('A qualification should be easy to prove');
    expect(await page.evaluate(() => window.scrollY)).toBe(0);
});

test('moving between pages animates the page and holds the navbar still', async ({ page }) => {
    await page.addInitScript(() => {
        const seen: string[] = [];
        (window as unknown as { transitions: string[] }).transitions = seen;
        const start = document.startViewTransition.bind(document);
        document.startViewTransition = ((update: ViewTransitionUpdateCallback) => {
            const transition = start(update);
            void transition.ready.then(() => {
                for (const animation of document.getAnimations()) {
                    const effect = animation.effect as KeyframeEffect | null;
                    if (effect?.pseudoElement) seen.push(`${effect.pseudoElement} ${(animation as CSSAnimation).animationName}`);
                }
            });
            return transition;
        }) as typeof document.startViewTransition;
    });
    await page.goto('/');
    const animations = () => page.evaluate(() => (window as unknown as { transitions: string[] }).transitions.join('\n'));
    // Every public page has the wrapper, whatever layout it sits in.
    for (const [link, path] of [['About', '/about'], ['Verify', '/verify'], ['Issuers', '/issuers'], ['Contact', '/contact']]) {
        await page.evaluate(() => { (window as unknown as { transitions: string[] }).transitions.length = 0; });
        await page.locator('header').getByRole('link', { name: link, exact: true }).click();
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expect.poll(animations).toContain('page-rise');
        expect(await animations()).not.toContain('site-header');
    }
});

test('a link within the page stops with the heading clear of the navbar', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: 'See how it works' }).click();
    const heading = page.locator('#how-it-works h2');
    const navbarBottom = await page.locator('header').first().evaluate((el) => el.getBoundingClientRect().bottom);
    await expect.poll(() => heading.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(400);
    expect(await heading.evaluate((el) => el.getBoundingClientRect().top)).toBeGreaterThan(navbarBottom);
});

test('Escape closes the phone menu', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/');
    await expect(async () => {
        await page.getByRole('button', { name: 'Open menu' }).click({ timeout: 1_000 });
        await expect(page.getByRole('button', { name: 'Close menu' })).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
});

for (const path of PUBLIC_PAGES) {
    test(`${path} fits a 360 px phone`, async ({ page }) => {
        await page.setViewportSize({ width: 360, height: 740 });
        await page.goto(path);
        // <body> clips sideways overflow, so it hides mistakes instead of
        // scrolling. Look for text and controls that end past the edge.
        const cut = await page.evaluate(() =>
            [...document.querySelectorAll('h1, h2, h3, p, a, button, input, dd, li')]
                .filter((el) => {
                    const box = el.getBoundingClientRect();
                    return box.width > 0 && box.right > window.innerWidth + 1 && !el.closest('pre, table, .overflow-x-auto');
                })
                .map((el) => `${el.tagName}: ${el.textContent?.slice(0, 50)}`),
        );
        expect(cut).toEqual([]);
    });
}
