# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: smoke.spec.js >> smoke: tag script Ctrl preview, 429 queue, /posts/timeouted and background processing
- Location: tests\e2e\smoke.spec.js:144:1

# Error details

```
Error: expect(locator).toHaveClass(expected) failed

Locator: locator('article.thumbnail[data-id="1002"]')
Expected pattern: /e621x-thumb-queued/
Received string:  "thumbnail rating-safe"
Timeout: 10000ms

Call log:
  - Expect "toHaveClass" locator('article.thumbnail[data-id="1002"]') with timeout 10000ms
  - waiting for locator('article.thumbnail[data-id="1002"]')
    23 × locator resolved to <article data-id="1002" data-rating="s" data-score="20" data-fav-count="8" data-file-ext="png" data-comment-count="2" data-tags="wolf solo dog" class="thumbnail rating-safe" data-file-url="https://static1.e621.net/data/thumb.png" data-sample-url="https://static1.e621.net/data/thumb.png" data-preview-url="https://static1.e621.net/data/thumb.png">…</article>
       - unexpected value "thumbnail rating-safe"

```

```yaml
- article:
  - 'link "post #1002"':
    - /url: /posts/1002
```

# Test source

```ts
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
> 178 |   await expect(thumb).toHaveClass(/e621x-thumb-queued/, { timeout: 10000 });
      |                       ^ Error: expect(locator).toHaveClass(expected) failed
  179 |   await expect(page.locator('#e621x-tag-script-queue-link')).toHaveText('Queue (1)');
  180 | 
  181 |   // Open /posts/timeouted and verify timeout state + queued card
  182 |   await page.goto('https://e621.net/posts/timeouted');
  183 |   await expect(page.locator('.e621x-queue-card-wrap[data-post-id="1002"]')).toBeVisible();
  184 |   await expect(page.locator('.e621x-queue-diff')).toContainText('cat -dog');
  185 |   await expect(page.locator('#e621x-queue-status-pill')).toHaveClass(/is-timeout/);
  186 | 
  187 |   // Simulate rate-limit window expiring, then process queue via background service worker
  188 |   routeState.patchReturn429 = false;
  189 |   await serviceWorker.evaluate(() => chrome.storage.local.set({ e621_queue_timeout_until: Date.now() - 1000 }));
  190 |   await page.locator('#e621x-btn-process-queue').click();
  191 |   await expect(page.locator('.e621x-queue-empty')).toBeVisible();
  192 |   expect(routeState.patchRequests.length).toBe(3);
  193 | });
  194 | 
  195 | test('smoke: user profile Specific Post Edits & Tag Update Statistics modal', async ({ context }) => {
  196 |   await installMockRoutes(context);
  197 |   const page = await context.newPage();
  198 |   await page.goto('https://e621.net/users/42');
  199 | 
  200 |   const statsTrigger = page.locator('.e621x-specific-edits-trigger', { hasText: 'view tag update statistics' });
  201 |   await expect(statsTrigger).toBeVisible();
  202 |   await statsTrigger.click();
  203 | 
  204 |   const modal = page.locator('#e621x-tag-stats-modal');
  205 |   await expect(modal).toBeVisible();
  206 |   await expect(modal.locator('.e621x-stats-table tbody tr')).not.toHaveCount(0);
  207 |   await expect(modal.locator('.e621x-stats-tag-link', { hasText: 'fox' })).toBeVisible();
  208 | });
```