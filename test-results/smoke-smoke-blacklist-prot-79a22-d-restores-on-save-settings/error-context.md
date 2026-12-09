# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: smoke.spec.js >> smoke: blacklist protection locks rules, renders quick-edit side panel, and restores on save/settings
- Location: tests\e2e\smoke.spec.js:64:1

# Error details

```
Error: expect(locator).toHaveAttribute(expected) failed

Locator:  locator('section.blacklist-ui li').filter({ hasText: 'bad_tag' })
Expected: "false"
Received: "true"
Timeout:  8000ms

Call log:
  - Expect "toHaveAttribute" locator('section.blacklist-ui li').filter({ hasText: 'bad_tag' }) with timeout 8000ms
  - waiting for locator('section.blacklist-ui li').filter({ hasText: 'bad_tag' })
    19 × locator resolved to <li enabled="true">…</li>
       - unexpected value "true"

```

```yaml
- listitem:
  - link "bad_tag":
    - /url: /posts?tags=bad_tag
```

# Test source

```ts
  1   | const { test, expect, installMockRoutes } = require('./fixtures.js');
  2   | 
  3   | async function getTargetTabId(serviceWorker, urlPrefix) {
  4   |   return serviceWorker.evaluate(async (prefix) => {
  5   |     const tabs = await chrome.tabs.query({ url: `${prefix}*` });
  6   |     return tabs[0]?.id || null;
  7   |   }, urlPrefix);
  8   | }
  9   | 
  10  | test('smoke: popup controls, flags page, and live Enable Tag Protection toggle', async ({ context, serviceWorker, extensionId }) => {
  11  |   await installMockRoutes(context);
  12  |   const page = await context.newPage();
  13  |   const pageErrors = [];
  14  |   page.on('pageerror', err => pageErrors.push(err.message));
  15  | 
  16  |   await page.goto('https://e621.net/posts?tags=fox');
  17  | 
  18  |   // Right-click a rule in sidebar blacklist to protect it
  19  |   const badRule = page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'bad_tag' });
  20  |   await expect(badRule).toBeVisible();
  21  |   await badRule.click({ button: 'right' });
  22  | 
  23  |   const protectedGroup = page.locator('section.blacklist-ui li.e621x-blacklist-protected-group');
  24  |   await expect(protectedGroup).toBeVisible();
  25  |   await expect(protectedGroup.locator('li.e621x-blacklist-protected')).toContainText('bad_tag');
  26  | 
  27  |   // Open popup wired to the active e621 tab
  28  |   const tabId = await getTargetTabId(serviceWorker, 'https://e621.net/');
  29  |   expect(tabId).toBeTruthy();
  30  | 
  31  |   const popup = await context.newPage();
  32  |   const popupErrors = [];
  33  |   popup.on('pageerror', err => popupErrors.push(err.message));
  34  |   await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tab=${tabId}`);
  35  | 
  36  |   await expect(popup.locator('#btnVersion')).toHaveText(/^v\d+\.\d+\.\d+/);
  37  | 
  38  |   // Clicking version opens flags.html
  39  |   const [flagsPage] = await Promise.all([
  40  |     context.waitForEvent('page'),
  41  |     popup.locator('#btnVersion').click()
  42  |   ]);
  43  |   await expect(flagsPage.locator('#flagsVersion')).toHaveText(/^v\d+\.\d+\.\d+/);
  44  |   await flagsPage.close();
  45  | 
  46  |   // Toggle Enable Tag Protection OFF and verify sidebar updates live
  47  |   await popup.locator('.tab-btn[data-tab="blck"]').click();
  48  |   await expect(popup.locator('#tagProtectionBadge')).toHaveText('ON');
  49  |   await expect(popup.locator('#tagProtectionDesc')).toContainText('1 protected');
  50  | 
  51  |   await popup.locator('#btnTagProtectionToggle').click();
  52  |   await expect(popup.locator('#tagProtectionBadge')).toHaveText('OFF');
  53  |   await expect(protectedGroup).toHaveCount(0);
  54  | 
  55  |   // Re-enable and verify protection returns automatically
  56  |   await popup.locator('#btnTagProtectionToggle').click();
  57  |   await expect(popup.locator('#tagProtectionBadge')).toHaveText('ON');
  58  |   await expect(protectedGroup).toBeVisible();
  59  | 
  60  |   expect(pageErrors).toEqual([]);
  61  |   expect(popupErrors).toEqual([]);
  62  | });
  63  | 
  64  | test('smoke: blacklist protection locks rules, renders quick-edit side panel, and restores on save/settings', async ({ context }) => {
  65  |   await installMockRoutes(context);
  66  |   const page = await context.newPage();
  67  |   await page.goto('https://e621.net/posts?tags=fox');
  68  | 
  69  |   // Protect enabled 'prot_rule' and disabled 'off_rule'
  70  |   await page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'prot_rule' }).click({ button: 'right' });
  71  |   await page.locator('section.blacklist-ui .blacklist-filters li', { hasText: 'off_rule' }).click({ button: 'right' });
  72  | 
  73  |   await expect(page.locator('article.thumbnail[data-id="1001"]')).toHaveClass(/e621x-protected-blacklisted/);
  74  | 
  75  |   // Disable All Filters only toggles unprotected bad_tag; protected rules keep their exact states
  76  |   await page.locator('button.blacklist-toggle-all').click();
> 77  |   await expect(page.locator('section.blacklist-ui li', { hasText: 'bad_tag' })).toHaveAttribute('enabled', 'false');
      |                                                                                 ^ Error: expect(locator).toHaveAttribute(expected) failed
  78  |   await expect(page.locator('section.blacklist-ui li.e621x-blacklist-protected', { hasText: 'prot_rule' })).toHaveAttribute('enabled', 'true');
  79  |   await expect(page.locator('section.blacklist-ui li.e621x-blacklist-protected', { hasText: 'off_rule' })).toHaveAttribute('enabled', 'false');
  80  | 
  81  |   // Open Quick Edit dialog -> protected rules move to side panel
  82  |   await page.locator('#blacklist-edit-link').click();
  83  |   const dialog = page.locator('#dialog-container .dialog');
  84  |   await expect(dialog).toHaveClass(/e621x-dialog-with-protected/);
  85  |   await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  86  |   await expect(page.locator('#blacklist-edit')).toHaveValue('bad_tag');
  87  | 
  88  |   // Edit unprotected list and Save -> protected rules are restored in CurrentUser.blacklist
  89  |   await page.locator('#blacklist-edit').fill('bad_tag\nnew_unprotected');
  90  |   await page.locator('#blacklist-save').click();
  91  | 
  92  |   const savedList = await page.evaluate(() => window.__e621SavedBlacklist);
  93  |   expect(savedList).toContain('prot_rule');
  94  |   expect(savedList).toContain('off_rule');
  95  |   expect(savedList).toContain('new_unprotected');
  96  | 
  97  |   // Reopen Quick Edit -> side panel stays intact across reopen cycles
  98  |   await page.locator('#blacklist-edit-link').click();
  99  |   await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  100 |   await expect(page.locator('#blacklist-edit')).toHaveValue('bad_tag\nnew_unprotected');
  101 | 
  102 |   // Check /users/settings textarea + formdata restoration
  103 |   await page.goto('https://e621.net/users/settings');
  104 |   await expect(page.locator('.e621x-blk-protected-panel-title')).toHaveText('Protected (2)');
  105 |   await expect(page.locator('#user_blacklisted_tags')).toHaveValue('bad_tag');
  106 | 
  107 |   const submittedTags = await page.evaluate(() => {
  108 |     const form = document.getElementById('settings-form');
  109 |     return new FormData(form).get('user[blacklisted_tags]');
  110 |   });
  111 |   expect(submittedTags).toBe('bad_tag\nprot_rule\noff_rule');
  112 | });
  113 | 
  114 | test('smoke: hover zoom, post page uploader + AI heuristics + post tree modal', async ({ context }) => {
  115 |   await installMockRoutes(context);
  116 |   const page = await context.newPage();
  117 |   await page.goto('https://e621.net/posts?tags=fox');
  118 | 
  119 |   // Hover Zoom while holding Shift
  120 |   const thumb = page.locator('article.thumbnail[data-id="1002"]');
  121 |   await thumb.hover();
  122 |   await page.keyboard.down('Shift');
  123 |   const zoom = page.locator('#e621x-zoom-container');
  124 |   await expect(zoom).not.toHaveClass(/is-hidden/);
  125 |   await page.keyboard.up('Shift');
  126 |   await expect(zoom).toHaveClass(/is-hidden/);
  127 | 
  128 |   // Navigate to post page with NovelAI PNG header
  129 |   await page.goto('https://e621.net/posts/1001');
  130 |   await expect(page.locator('#post-info-extra-uploader')).toContainText('ArtistOne');
  131 |   await expect(page.locator('#post-info-extra-ai .e621x-ai-badge--danger')).toContainText('AI Detected');
  132 | 
  133 |   // Open Post Tree modal and verify SVG tree + Escape close
  134 |   await page.locator('#btn-show-post-tree').click();
  135 |   const treeDialog = page.locator('.e621x-tree-dialog');
  136 |   await expect(treeDialog).toBeVisible();
  137 |   await expect(treeDialog.locator('.e621x-tree-tier')).toHaveCount(2);
  138 |   await expect(treeDialog.locator('.e621x-tree-line')).toHaveCount(1);
  139 | 
  140 |   await page.keyboard.press('Escape');
  141 |   await expect(treeDialog).toHaveCount(0);
  142 | });
  143 | 
  144 | test('smoke: tag script Ctrl preview, 429 queue, /posts/timeouted and background processing', async ({ context, serviceWorker, extensionId }) => {
  145 |   const routeState = { patchReturn429: true };
  146 |   await installMockRoutes(context, routeState);
  147 | 
  148 |   const page = await context.newPage();
  149 |   await page.goto('https://e621.net/posts?tags=fox');
  150 | 
  151 |   // Enable Queued Tag Scripts via popup
  152 |   const tabId = await getTargetTabId(serviceWorker, 'https://e621.net/');
  153 |   const popup = await context.newPage();
  154 |   await popup.goto(`chrome-extension://${extensionId}/popup/popup.html?tab=${tabId}`);
  155 |   await popup.locator('.tab-btn[data-tab="tagscr"]').click();
  156 |   await popup.locator('#btnQueueToggle').click();
  157 |   await expect(popup.locator('#queueBadge')).toHaveText('ON');
  158 |   await popup.close();
  159 | 
  160 |   // Switch to Tag Script mode and configure script
  161 |   await page.locator('#mode-box-mode').selectOption('tag-script-ext');
  162 |   const field = page.locator('#e621x-tag-script-field');
  163 |   await expect(field).toBeVisible();
  164 |   await field.fill('cat -dog');
  165 |   await field.blur();
  166 | 
  167 |   // Hold Ctrl to verify diff preview tooltip
  168 |   const thumb = page.locator('article.thumbnail[data-id="1002"]');
  169 |   await thumb.hover();
  170 |   await page.keyboard.down('Control');
  171 |   const preview = page.locator('#e621x-ts-preview');
  172 |   await expect(preview).not.toHaveClass(/is-hidden/);
  173 |   await expect(preview).toContainText('cat');
  174 |   await page.keyboard.up('Control');
  175 | 
  176 |   // Click thumbnail -> hits 429 (initial + 1 retry in net.js) -> queued with yellow outline
  177 |   await thumb.click();
```