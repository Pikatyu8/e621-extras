const test = require('node:test');
const assert = require('node:assert/strict');
const { loadModule } = require('./helpers/load_module.js');

test('treeData.buildHierarchy builds sorted multi-level tree and attaches orphans to root', () => {
  const TreeData = loadModule('scripts/tree/data.js', { net: {} });

  const postsMap = new Map([
    [10, { id: 10, relationships: { parent_id: null } }],
    [30, { id: 30, relationships: { parent_id: 10 } }],
    [20, { id: 20, relationships: { parent_id: 10 } }],
    [25, { id: 25, relationships: { parent_id: 20 } }],
    [99, { id: 99, relationships: { parent_id: 999 } }]
  ]);

  const root = TreeData.buildHierarchy(10, postsMap);
  assert.equal(root.post.id, 10);
  assert.deepEqual(root.children.map(c => c.post.id), [20, 30, 99]);
  assert.deepEqual(root.children[0].children.map(c => c.post.id), [25]);
  assert.equal(TreeData.buildHierarchy(404, postsMap), null);
});

test('treeData.fetchFullTree walks to root, fetches descendants and guards cycles', async () => {
  const db = {
    1: { id: 1, relationships: { parent_id: null, has_children: true, children: [2] } },
    2: { id: 2, relationships: { parent_id: 1, has_children: true, children: [3] } },
    3: { id: 3, relationships: { parent_id: 2, has_children: false, children: [] } }
  };

  const mockNet = {
    async fetchJson(url) {
      if (url.startsWith('/posts/')) {
        const id = Number(url.match(/\/posts\/(\d+)\.json/)[1]);
        return { post: db[id] };
      }
      if (url.includes('tags=id:')) {
        const ids = url.match(/tags=id:([^&]+)/)[1].split(',').map(Number);
        return { posts: ids.map(id => db[id]).filter(Boolean) };
      }
      return { posts: [] };
    }
  };

  const TreeData = loadModule('scripts/tree/data.js', { net: mockNet });
  const result = await TreeData.fetchFullTree(3);

  assert.equal(result.rootId, 1);
  assert.deepEqual([...result.postsMap.keys()].sort((a, b) => a - b), [1, 2, 3]);
  assert.deepEqual(result.warnings, []);
});

test('treeData.fetchFullTree records warnings on partial child fetch failure', async () => {
  const mockNet = {
    async fetchJson(url) {
      if (url === '/posts/10.json') {
        return { post: { id: 10, relationships: { parent_id: null, has_children: true, children: [11] } } };
      }
      throw new Error('HTTP 503');
    }
  };

  const TreeData = loadModule('scripts/tree/data.js', { net: mockNet });
  const result = await TreeData.fetchFullTree(10);

  assert.equal(result.rootId, 10);
  assert.equal(result.postsMap.size, 1);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /children of #10: HTTP 503/);
});

test('treeData.fetchFullTree handles e621ng BasicPost has.children schema', async () => {
  const db = {
    6416898: {
      id: 6416898,
      has: { parent: false, children: true },
      relationships: { parent_id: null, children: [6416900] }
    },
    6416900: {
      id: 6416900,
      has: { parent: true, children: false },
      relationships: { parent_id: 6416898, children: [] }
    }
  };

  const mockNet = {
    async fetchJson(url) {
      if (url.startsWith('/posts/')) {
        const id = Number(url.match(/\/posts\/(\d+)\.json/)[1]);
        return db[id];
      }
      if (url.includes('tags=id:')) {
        const ids = url.match(/tags=id:([^&]+)/)[1].split(',').map(Number);
        return ids.map(id => db[id]).filter(Boolean);
      }
      return [];
    }
  };

  const TreeData = loadModule('scripts/tree/data.js', { net: mockNet });
  const result = await TreeData.fetchFullTree(6416898);

  assert.equal(result.rootId, 6416898);
  assert.deepEqual([...result.postsMap.keys()].sort((a, b) => a - b), [6416898, 6416900]);
  assert.deepEqual(result.warnings, []);
});