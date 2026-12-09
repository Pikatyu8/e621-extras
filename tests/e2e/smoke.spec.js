const { test, expect, installMockRoutes } = require('./fixtures.js');

async function getTargetTabId(serviceWorker, urlPrefix) {
  return serviceWorker.evaluate(async (prefix) => {
    const tabs = await chrome.tabs.query({ url: `${prefix}*` });
    return tabs[0]?.id || null;
  }, urlPrefix);
}

test('smoke: popup controls, flags page, and live Enable Tag Protection toggle', async ({ context, serviceWorker, extensionId }) => {
  await installMockRoutes(context);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', err => pageErrors.push(err.message));

  await page.goto('https://e621.net/posts?tags=fox');

  // Right-click a rule in sidebar blacklist to protect it
  const badRule = page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'bad_tag' });
  await expect(badRule).toBeVisible();
  await badRule.click({ button: 'right' });

  const protectedGroup = page.locator('section.blacklist-ui li.e621x-blacklist-protected-group');
  await expect(protectedGroup).toBeVisible();
  await expect(protectedGroup.locator('li.e621x-blacklist-protected')).toContainText('bad_tag');

  // Open popup wired to the active e621 tab
  const tabId = await getTargetTabId(serviceWorker, 'https://e621.net/');
  expect(tabId).toBeTruthy();

  const popup = await context.newPage();
  const popupErrors = [];
  popup.on('pageerror', err => popupErrors.push(err.message));
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tab=${tabId}`);

  await expect(popup.locator('#btnVersion')).toHaveText(/^v\d+\.\d+\.\d+/);

  // Clicking version opens flags.html
  const [flagsPage] = await Promise.all([
    context.waitForEvent('page'),
    popup.locator('#btnVersion').click()
  ]);
  await expect(flagsPage.locator('#flagsVersion')).toHaveText(/^v\d+\.\d+\.\d+/);
  await flagsPage.close();

  // Toggle Enable Tag Protection OFF and verify sidebar updates live
  await popup.locator('.tab-btn[data-tab="blck"]').click();
  await expect(popup.locator('#tagProtectionBadge')).toHaveText('ON');
  await expect(popup.locator('#tagProtectionDesc')).toContainText('1 protected');

  await popup.locator('#btnTagProtectionToggle').click();
  await expect(popup.locator('#tagProtectionBadge')).toHaveText('OFF');
  await expect(protectedGroup).toHaveCount(0);

  // Re-enable and verify protection returns automatically
  await popup.locator('#btnTagProtectionToggle').click();
  await expect(popup.locator('#tagProtectionBadge')).toHaveText('ON');
  await expect(protectedGroup).toBeVisible();

  expect(pageErrors).toEqual([]);
  expect(popupErrors).toEqual([]);
});

test('smoke: blacklist protection locks rules, renders quick-edit side panel, and restores on save/settings', async ({ context }) => {
  await installMockRoutes(context);
  const page = await context.newPage();
  await page.goto('https://e621.net/posts?tags=fox');

  // Protect enabled 'prot_rule' and disabled 'off_rule'
  await page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'prot_rule' }).click({ button: 'right' });
  await page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'off_rule' }).click({ button: 'right' });

  await expect(page.locator('article.thumbnail[data-id="1001"]')).toHaveClass(/e621x-protected-blacklisted/);

  // Disable All Filters only toggles unprotected bad_tag; protected rules keep their exact states
  await page.locator('button.blacklist-toggle-all').click();
  await expect(page.locator('section.blacklist-ui li', { hasText: 'bad_tag' })).toHaveAttribute('enabled', 'false');
  await expect(page.locator('section.blacklist-ui li.e621x-blacklist-protected', { hasText: 'prot_rule' })).toHaveAttribute('enabled', 'true');
  await expect(page.locator('section.blacklist-ui li.e621x-blacklist-protected', { hasText: 'off_rule' })).toHaveAttribute('enabled', 'false');

  // Open Quick Edit dialog -> protected rules move to side panel
  await page.locator('#blacklist-edit-link').click();
  const dialog = page.locator('#dialog-container .dialog');
  await expect(dialog).toHaveClass(/e621x-dialog-with-protected/);
  await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  await expect(page.locator('#blacklist-edit')).toHaveValue('bad_tag');

  // Edit unprotected list and Save -> protected rules are restored in CurrentUser.blacklist
  await page.locator('#blacklist-edit').fill('bad_tag\nnew_unprotected');
  await page.locator('#blacklist-save').click();

  const savedList = await page.evaluate(() => window.__e621SavedBlacklist);
  expect(savedList).toContain('prot_rule');
  expect(savedList).toContain('off_rule');
  expect(savedList).toContain('new_unprotected');

  // Reopen Quick Edit -> side panel stays intact across reopen cycles
  await page.locator('#blacklist-edit-link').click();
  await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  await expect(page.locator('#blacklist-edit')).toHaveValue('bad_tag\nnew_unprotected');

  // Check /users/settings textarea + formdata restoration
  await page.goto('https://e621.net/users/settings');
  await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  await expect(page.locator('#user_blacklisted_tags')).toHaveValue('bad_tag');

  const submittedTags = await page.evaluate(() => {
    const form = document.getElementById('settings-form');
    return new FormData(form).get('user[blacklisted_tags]');
  });
  expect(submittedTags).toBe('bad_tag\nprot_rule\noff_rule');
});

test('smoke: hover zoom, post page uploader + AI heuristics + post tree modal', async ({ context }) => {
  await installMockRoutes(context);
  const page = await context.newPage();
  await page.goto('https://e621.net/posts?tags=fox');

  // Hover Zoom while holding Shift
  const thumb = page.locator('article.thumbnail[data-id="1002"]');
  await thumb.hover();
  await page.keyboard.down('Shift');
  const zoom = page.locator('#e621x-zoom-container');
  await expect(zoom).not.toHaveClass(/is-hidden/);
  await page.keyboard.up('Shift');
  await expect(zoom).toHaveClass(/is-hidden/);

  // Navigate to post page with NovelAI PNG header
  await page.goto('https://e621.net/posts/1001');
  await expect(page.locator('#post-info-extra-uploader')).toContainText('ArtistOne');
  await expect(page.locator('#post-info-extra-ai .e621x-ai-badge--danger')).toContainText('AI Detected');

  // Open Post Tree modal and verify SVG tree + Escape close
  await page.locator('#btn-show-post-tree').click();
  const treeDialog = page.locator('.e621x-tree-dialog');
  await expect(treeDialog).toBeVisible();
  await expect(treeDialog.locator('.e621x-tree-tier')).toHaveCount(2);
  await expect(treeDialog.locator('.e621x-tree-line')).toHaveCount(1);

  await page.keyboard.press('Escape');
  await expect(treeDialog).toHaveCount(0);
});

test('smoke: tag script Ctrl preview, 429 queue, /posts/timeouted and background processing', async ({ context, serviceWorker, extensionId }) => {
  const routeState = { patchReturn429: true };
  await installMockRoutes(context, routeState);

  const page = await context.newPage();
  await page.goto('https://e621.net/posts?tags=fox');

  // Enable Queued Tag Scripts via popup
  const tabId = await getTargetTabId(serviceWorker, 'https://e621.net/');
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tab=${tabId}`);
  await popup.locator('.tab-btn[data-tab="tagscr"]').click();
  await popup.locator('#btnQueueToggle').click();
  await expect(popup.locator('#queueBadge')).toHaveText('ON');
  await popup.close();

  // Switch to Tag Script mode and configure script
  await page.locator('#mode-box-mode').selectOption('tag-script-ext');
  const field = page.locator('#e621x-tag-script-field');
  await expect(field).toBeVisible();
  await field.fill('cat -dog');
  await field.blur();

  // Hold Ctrl to verify diff preview tooltip
  const thumb = page.locator('article.thumbnail[data-id="1002"]');
  await thumb.hover();
  await page.keyboard.down('Control');
  const preview = page.locator('#e621x-ts-preview');
  await expect(preview).not.toHaveClass(/is-hidden/);
  await expect(preview).toContainText('cat');
  await page.keyboard.up('Control');

  // Click thumbnail -> hits 429 (initial + 1 retry in net.js) -> queued with yellow outline
  const consoleLogs = [];
  const pageErrors = [];
  page.on('console', m => {
    if (m.type() === 'error' || m.type() === 'warning') consoleLogs.push(`[${m.type()}] ${m.text()}`);
  });
  page.on('pageerror', e => pageErrors.push(e.message));

  await thumb.click();
  try {
    await expect(thumb).toHaveClass(/e621x-thumb-queued/, { timeout: 10000 });
  } catch (err) {
    const toasts = await page.locator('.e621x-toast').allTextContents();
    const modeVal = await page.locator('#mode-box-mode').inputValue();
    const fieldVal = await page.locator('#e621x-tag-script-field').inputValue();
    const storageDump = await serviceWorker.evaluate(() => chrome.storage.local.get(null));
    throw new Error(
      `${err.message}\nDiagnostics:\n` +
      `- mode: ${modeVal}, field: ${JSON.stringify(fieldVal)}\n` +
      `- allRequests: ${JSON.stringify(routeState.allRequests)}\n` +
      `- patchRequests: ${JSON.stringify(routeState.patchRequests)}\n` +
      `- toasts: ${JSON.stringify(toasts)}\n` +
      `- consoleLogs: ${JSON.stringify(consoleLogs)}\n` +
      `- pageErrors: ${JSON.stringify(pageErrors)}\n` +
      `- storage: ${JSON.stringify(storageDump)}`
    );
  }
  await expect(page.locator('#e621x-tag-script-queue-link')).toHaveText('Queue (1)');

  // Open /posts/timeouted and verify timeout state + queued card
  await page.goto('https://e621.net/posts/timeouted');
  await expect(page.locator('.e621x-queue-card-wrap[data-post-id="1002"]')).toBeVisible();
  await expect(page.locator('.e621x-queue-diff')).toContainText('cat -dog');
  await expect(page.locator('#e621x-queue-status-pill')).toHaveClass(/is-timeout/);

  // Simulate rate-limit window expiring, then process queue via background service worker
  routeState.patchReturn429 = false;
  await serviceWorker.evaluate(() => chrome.storage.local.set({ e621_queue_timeout_until: Date.now() - 1000 }));
  await page.locator('#e621x-btn-process-queue').click();
  await expect(page.locator('.e621x-queue-empty')).toBeVisible();
  expect(routeState.patchRequests.length).toBe(3);
});

test('smoke: user profile Specific Post Edits & Tag Update Statistics modal', async ({ context }) => {
  await installMockRoutes(context);
  const page = await context.newPage();
  await page.goto('https://e621.net/users/42');

  const statsTrigger = page.locator('.e621x-specific-edits-trigger', { hasText: 'view tag update statistics' });
  await expect(statsTrigger).toBeVisible();
  await statsTrigger.click();

  const modal = page.locator('#e621x-tag-stats-modal');
  await expect(modal).toBeVisible();
  await expect(modal.locator('.e621x-stats-table tbody tr')).not.toHaveCount(0);
  await expect(modal.locator('.e621x-stats-tag-link', { hasText: 'fox' })).toBeVisible();
});