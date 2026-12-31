import { expect, test } from '@playwright/test';
import {
    applyE2eState,
    createE2eState,
    installE2eRoutes,
    seedE2eState,
    soloTeam,
    type E2eStaffWallet,
} from './e2e-support';

/**
 * Staff who sign with their own wallet (docs/decisions/0015). The contract
 * decides who may issue; `staffWallets` in the E2E state stands in for it, and
 * leaving it out models a contract that knows only the main wallet.
 */
const mainWallet = createE2eState().institution!.walletAddress!;
const staffWallet = 'GAcrediaStaffWallet00000000000000000000000000000001';

const sam: E2eStaffWallet = {
    address: staffWallet,
    memberId: 'member-2',
    name: 'Sam Second',
    email: 'sam@acredia.test',
    isYou: false,
    mayIssue: true,
};
const team = [
    ...soloTeam(),
    { id: 'member-2', name: 'Sam Second', email: 'sam@acredia.test', role: 'issuer' as const, status: 'active' as const },
];

test('a member of staff links their own wallet and is told to wait for an owner', async ({ page }) => {
    await seedE2eState(page, createE2eState({ walletAddress: staffWallet, staffWallets: [] }));
    await installE2eRoutes(page, { role: 'issuer' });
    await page.goto('/dashboard/issue');

    const card = page.getByRole('main').getByRole('alert');
    await expect(card).toContainText('This wallet cannot issue for your institution yet');
    // Moving the whole institution to another wallet is an owner's decision.
    await expect(card.getByRole('button', { name: 'Change institution wallet' })).toHaveCount(0);

    await card.getByRole('button', { name: 'Link as my wallet' }).click();
    const dialog = page.getByRole('dialog', { name: 'Link this wallet as yours?' });
    await expect(dialog).toContainText('permanently');
    const linked = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith('/api/institution/staff-wallets'),
    );
    await dialog.getByRole('button', { name: 'Sign and link' }).click();
    expect((await linked).postDataJSON()).toMatchObject({ walletAddress: staffWallet, nonce: 'e2e-nonce' });

    await expect(card).toContainText('Your wallet is waiting to be added');
});

test('staff issue with their own wallet once it is on the contract', async ({ page }) => {
    await seedE2eState(page, createE2eState({ walletAddress: staffWallet, staffWallets: [staffWallet] }));
    await installE2eRoutes(page, { role: 'issuer' });
    await page.goto('/dashboard/issue');

    await page.getByRole('combobox', { name: 'Student' }).fill('ada');
    await page.getByRole('option', { name: /Ada Lovelace/ }).click();
    await page.locator('#degree').fill('Bachelor of Science');
    await page.locator('#fileUpload').setInputFiles({
        name: 'diploma.pdf',
        mimeType: 'application/pdf',
        buffer: Buffer.from('%PDF-1.4\n%%EOF'),
    });
    await expect(page.getByText('cannot issue for your institution')).toHaveCount(0);
    await page.locator('form').getByRole('button', { name: 'Issue Credential' }).click();
    await page.getByRole('button', { name: 'Confirm and Sign' }).click();
    await expect(page.getByText(/Credential issued\. Token ID: 1/)).toBeVisible();
});

test('only the main wallet can add a staff wallet, and remove it again', async ({ page }) => {
    const state = createE2eState({ walletAddress: null, staffWallets: [] });
    await seedE2eState(page, state);
    await installE2eRoutes(page, { team, staffWallets: [sam] });
    await page.goto('/dashboard/team');

    const row = page.getByRole('listitem').filter({ hasText: staffWallet });
    await expect(row).toContainText('Not added');
    await expect(row.getByRole('button', { name: 'Add Sam Second’s wallet' })).toBeDisabled();
    await expect(page.getByText('To add or remove one, connect your institution’s main wallet')).toBeVisible();

    await applyE2eState(page, { ...state, walletAddress: mainWallet });
    await row.getByRole('button', { name: 'Add Sam Second’s wallet' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Add wallet' }).click();
    await expect(row).toContainText('Can issue');
    await expect(page.getByText('1 of 20 in use')).toBeVisible();

    await row.getByRole('button', { name: 'Remove Sam Second’s wallet' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove wallet' }).click();
    await expect(row).toContainText('Not added');
});

test('removing a colleague says that their wallet still issues, before and after', async ({ page }) => {
    await seedE2eState(page, createE2eState({ staffWallets: [staffWallet] }));
    await installE2eRoutes(page, { team, staffWallets: [sam] });
    await page.goto('/dashboard/team');

    const member = page.getByRole('listitem').filter({ hasText: 'sam@acredia.test' });
    await member.getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(page.getByRole('dialog')).toContainText('Their staff wallet can still issue after this.');
    await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

    // Afterwards the server no longer finds them on the team.
    await page.route('**/api/institution/staff-wallets', (route) =>
        route.fulfill({ json: { success: true, wallets: [{ ...sam, memberId: null, mayIssue: false }] } }),
    );
    await page.reload();
    await expect(page.getByRole('listitem').filter({ hasText: staffWallet })).toContainText(
        'They are no longer on your team, but this wallet can still issue.',
    );
});

test('a contract without staff wallets looks as it did before', async ({ page }) => {
    await seedE2eState(page, createE2eState());
    await installE2eRoutes(page);
    await page.goto('/dashboard/team');
    await expect(page.getByText('Issuing also needs your institution’s Stellar wallet.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Staff wallets' })).toHaveCount(0);

    await applyE2eState(page, createE2eState({ walletAddress: staffWallet }));
    await page.goto('/dashboard');
    const card = page.getByRole('main').getByRole('alert');
    await expect(card).toContainText('This is not your institution');
    await expect(card.getByRole('button', { name: 'Link as my wallet' })).toHaveCount(0);
});
