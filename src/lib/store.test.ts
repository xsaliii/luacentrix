const testModule = 'node:test'
const assertModule = 'node:assert/strict'
const storeModule = './store.ts'
const { test, beforeEach } = await import(testModule)
const { default: assert } = await import(assertModule)
const { PLANS, effectivePlan, useStore }: typeof import('./store') = await import(storeModule)

export {}

const initial = structuredClone({ users: useStore.getState().users, projects: useStore.getState().projects, scripts: useStore.getState().scripts, keys: useStore.getState().keys })
const store = () => useStore.getState()
const ownerProject = () => store().projects.find(p => p.ownerId === store().currentUserId)!
beforeEach(() => useStore.setState({ ...structuredClone(initial), currentUserId: initial.users.find(u => u.role === 'owner')!.id, activities: [], theme: 'dark', trash: null, projectMembers: [] }))

test('workspace session and access keys', () => {
  assert.ok(store().currentUserId)
  const owner = store().users.find(u => u.id === store().currentUserId)!
  assert.equal(owner.role, 'owner')
  store().logout()
  assert.equal(store().currentUserId, null)
  assert.throws(() => store().createProject('No session'))
  store().enterWorkspace()
  assert.equal(store().currentUserId, owner.id)
  assert.equal(store().loginApiKey('invalid'), false)
  store().addMember('Member', 'Starter')
  const member = store().users.find(u => u.role === 'member')!
  assert.equal(store().loginApiKey(member.apiKey), true)
  assert.equal(store().currentUserId, member.id)
  assert.throws(() => store().assignPlan(member.id, 'Advance'))
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, owner.id)
})

test('remote user adoption signs in and upserts by id', () => {
  store().logout()
  store().loginRemoteUser('remote-key-1', { id: 'remote-user-1', name: 'Remote User', email: 'REMOTE@example.com', discord_id: '12345', role: 'member', plan: 'Starter', plan_expires_at: 1767225600000 })
  assert.equal(store().currentUserId, 'remote-user-1')
  assert.equal(store().sessionMode, 'api')
  const adopted = store().users.find(u => u.id === 'remote-user-1')!
  assert.equal(adopted.email, 'remote@example.com')
  assert.equal(adopted.discordId, '12345')
  assert.equal(adopted.plan, 'Starter')
  assert.equal(adopted.planExpiresAt, 1767225600000)
  assert.equal(adopted.apiKey, 'remote-key-1')
  store().loginRemoteUser('remote-key-2', { id: 'remote-user-1', name: 'Remote Renamed', email: null, discord_id: null, role: 'owner', plan: 'Bogus' })
  assert.equal(store().users.filter(u => u.id === 'remote-user-1').length, 1)
  const updated = store().users.find(u => u.id === 'remote-user-1')!
  assert.equal(updated.name, 'Remote Renamed')
  assert.equal(updated.role, 'owner')
  assert.equal(updated.plan, 'Free')
  assert.equal(updated.apiKey, 'remote-key-2')
  assert.throws(() => store().loginRemoteUser('', { id: 'x', name: 'X', role: 'member', plan: 'Free' }))
})

test('remote workspace import upserts server data and preserves local data', () => {
  useStore.setState({ projectMembers: [] })
  const seedProject = store().projects[0]!
  const seedOwner = store().users.find(u => u.role === 'owner')!
  store().loginRemoteUser('remote-owner-key', { id: 'remote-owner', name: 'Remote Owner', discord_id: '999', role: 'owner', plan: 'Advance' }, {
    users: [
      { id: 'remote-owner', name: 'Remote Owner', discord_id: '999', role: 'owner', plan: 'Advance', api_key: 'remote-owner-key' },
      { id: 'remote-member', name: 'Member', discord_id: null, role: 'member', plan: 'Starter', api_key: 'remote-member-key' },
    ],
    projects: [{ id: 'srv-proj', owner_id: 'remote-owner', name: 'Server Project', webhook_url: '', hwid_cooldown: 12, checkpoints: JSON.stringify([{ label: 'Step 1', providers: ['Custom'], adLinks: { Custom: 'https://example.com/step' } }]), reward_hours: 48, place_ids: '123', lootlabs_tier: 2, lootlabs_tasks: 2 }],
    scripts: [{ id: 'srv-script', project_id: 'srv-proj', name: 'srv.lua', source: 'print(1)', enabled: 1, versions: JSON.stringify([{ id: 'srv-v1', source: 'print(1)', createdAt: 1000 }]), created_at: 1000 }],
    keys: [
      { id: 'srv-key', project_id: 'srv-proj', value: 'lc_key_server1', status: 'active', created_at: 1000, expires_at: 2000, note: 'Reward key', hwid: 'hw-1', last_reset_at: null, executions: 3, plan: 'Starter' },
      { id: 'srv-key2', project_id: 'srv-proj', value: 'lc_key_server2', status: 'revoked', created_at: 1000, expires_at: null, note: '', hwid: null, last_reset_at: null, executions: 0, plan: 'Free' },
    ],
    projectMembers: [{ project_id: 'srv-proj', user_id: 'remote-member', role: 'developer', created_at: 1000 }],
  })
  assert.equal(store().currentUserId, 'remote-owner')
  assert.ok(store().projects.some(p => p.id === seedProject.id))
  const proj = store().projects.find(p => p.id === 'srv-proj')!
  assert.equal(proj.name, 'Server Project')
  assert.equal(proj.checkpoints[0]?.label, 'Step 1')
  assert.equal(proj.rewardHours, 48)
  assert.equal(proj.lootlabsTier, 2)
  const script = store().scripts.find(s => s.id === 'srv-script')!
  assert.equal(script.enabled, true)
  assert.equal(script.versions[0]?.id, 'srv-v1')
  const importedKey = store().keys.find(k => k.id === 'srv-key')!
  assert.equal(importedKey.hwid, 'hw-1')
  assert.equal(importedKey.tier, 'premium')
  assert.equal(store().keys.find(k => k.id === 'srv-key2')!.status, 'banned')
  assert.equal(store().users.filter(u => u.role === 'owner').length, 1)
  assert.equal(store().users.find(u => u.id === seedOwner.id)!.role, 'member')
  assert.ok(store().projectMembers.some(m => m.userId === 'remote-member' && m.projectId === 'srv-proj'))
  useStore.setState({ projectMembers: [] })
})

test('project key system toggle defaults on and imports from server', () => {
  const createdId = store().createProject('Toggle Project')
  assert.equal(store().projects.find(p => p.id === createdId)!.keySystemEnabled, true)
  store().updateProject(createdId, { keySystemEnabled: false, hasCustomKeyUi: true, customKeyUiUpdatedAt: 12345 })
  const patched = store().projects.find(p => p.id === createdId)!
  assert.equal(patched.keySystemEnabled, false)
  assert.equal(patched.hasCustomKeyUi, true)
  assert.equal(patched.customKeyUiUpdatedAt, 12345)
  assert.throws(() => store().updateProject(createdId, JSON.parse('{"keySystemEnabled":"yes"}')))
  store().updateProject(createdId, { customKeyUiSourceLocal: 'getgenv().LuaCentrixKeyReady = true', customKeyUiNameLocal: 'key-ui.lua', keyPrefix: 'SHOPX' })
  const localSaved = store().projects.find(p => p.id === createdId)!
  assert.equal(localSaved.customKeyUiSourceLocal, 'getgenv().LuaCentrixKeyReady = true')
  assert.equal(localSaved.customKeyUiNameLocal, 'key-ui.lua')
  assert.equal(localSaved.keyPrefix, 'SHOPX')
  assert.equal(localSaved.keySystemEnabled, false)
  assert.throws(() => store().updateProject(createdId, JSON.parse('{"customKeyUiSourceLocal":123}')))
  store().loginRemoteUser('remote-key-9', { id: 'remote-owner-9', name: 'Remote Nine', role: 'owner', plan: 'Advance' }, {
    projects: [{ id: createdId, owner_id: 'remote-owner-9', name: 'Server Renamed', key_system_enabled: 1, has_custom_key_ui: 0, custom_key_ui_updated_at: null, key_prefix: 'lc' }],
  })
  const afterImport = store().projects.find(p => p.id === createdId)!
  assert.equal(afterImport.name, 'Server Renamed')
  assert.equal(afterImport.keySystemEnabled, true)
  assert.equal(afterImport.customKeyUiSourceLocal, 'getgenv().LuaCentrixKeyReady = true')
  assert.equal(afterImport.customKeyUiNameLocal, 'key-ui.lua')
  store().loginRemoteUser('remote-key-9', { id: 'remote-owner-9', name: 'Remote Nine', role: 'owner', plan: 'Advance' }, {
    projects: [{ id: 'srv-toggle-proj', owner_id: 'remote-owner-9', name: 'Server Toggle', key_system_enabled: 0, has_custom_key_ui: 1, custom_key_ui_updated_at: 777 }],
  })
  const imported = store().projects.find(p => p.id === 'srv-toggle-proj')!
  assert.equal(imported.keySystemEnabled, false)
  assert.equal(imported.hasCustomKeyUi, true)
  assert.equal(imported.customKeyUiUpdatedAt, 777)
})

test('project default key UI settings patch and import', () => {
  const createdId = store().createProject('KeyUI Project')
  const created = store().projects.find(p => p.id === createdId)!
  assert.equal(created.keyUiEnabled, true)
  assert.equal(created.keyUiTitle, '')
  assert.equal(created.keyUiIconUpdatedAt, null)
  store().updateProject(createdId, { keyUiEnabled: false, keyUiTitle: 'Shop Keys', keyUiDescription: 'Paste your key', keyUiPlaceholder: 'shop_...', keyUiGetButtonText: 'Free Key', keyUiRedeemButtonText: 'Unlock', hasKeyUiIcon: true, keyUiIconUpdatedAt: 555, keyUiIconLocal: 'data:image/png;base64,iVBORw0KGgo=' })
  const patched = store().projects.find(p => p.id === createdId)!
  assert.equal(patched.keyUiEnabled, false)
  assert.equal(patched.keyUiTitle, 'Shop Keys')
  assert.equal(patched.keyUiDescription, 'Paste your key')
  assert.equal(patched.keyUiPlaceholder, 'shop_...')
  assert.equal(patched.keyUiGetButtonText, 'Free Key')
  assert.equal(patched.keyUiRedeemButtonText, 'Unlock')
  assert.equal(patched.hasKeyUiIcon, true)
  assert.equal(patched.keyUiIconUpdatedAt, 555)
  assert.equal(patched.keyUiIconLocal, 'data:image/png;base64,iVBORw0KGgo=')
  assert.throws(() => store().updateProject(createdId, JSON.parse('{"keyUiEnabled":"yes"}')))
  store().updateProject(createdId, { keyUiIconLocal: 'data:image/jpeg;base64,/9j/4AAQ' })
  assert.equal(store().projects.find(p => p.id === createdId)!.keyUiIconLocal, 'data:image/jpeg;base64,/9j/4AAQ')
  store().updateProject(createdId, { customKeyUiSourceLocal: 'x'.repeat(2000000) })
  assert.equal(store().projects.find(p => p.id === createdId)!.customKeyUiSourceLocal!.length, 2000000)
  assert.throws(() => store().updateProject(createdId, { keyUiIconLocal: 'data:image/bmp;base64,AAAA' }))
  store().loginRemoteUser('remote-key-10', { id: 'remote-owner-10', name: 'Remote Ten', role: 'owner', plan: 'Advance' }, {
    projects: [{ id: createdId, owner_id: 'remote-owner-10', name: 'KeyUI Renamed', key_ui_enabled: 1, key_ui_title: 'Remote Title', key_ui_desc: 'Remote desc', key_ui_placeholder: 'remote_...', key_ui_get_button: 'Get', key_ui_redeem_button: 'Go', key_ui_icon: 'data:image/png;base64,iVBORw0KGgo=', key_ui_icon_updated_at: 999 }],
  })
  const afterImport = store().projects.find(p => p.id === createdId)!
  assert.equal(afterImport.keyUiEnabled, true)
  assert.equal(afterImport.keyUiTitle, 'Remote Title')
  assert.equal(afterImport.keyUiDescription, 'Remote desc')
  assert.equal(afterImport.keyUiPlaceholder, 'remote_...')
  assert.equal(afterImport.keyUiGetButtonText, 'Get')
  assert.equal(afterImport.keyUiRedeemButtonText, 'Go')
  assert.equal(afterImport.hasKeyUiIcon, true)
  assert.equal(afterImport.keyUiIconUpdatedAt, 999)
  assert.equal(afterImport.keyUiIconLocal, 'data:image/jpeg;base64,/9j/4AAQ')
})

test('project key prefix defaults to lc and imports from server', () => {
  const createdId = store().createProject('Prefix Project')
  assert.equal(store().projects.find(p => p.id === createdId)!.keyPrefix, 'lc')
  store().updateProject(createdId, { keyPrefix: 'MYAPP' })
  assert.equal(store().projects.find(p => p.id === createdId)!.keyPrefix, 'MYAPP')
  assert.throws(() => store().updateProject(createdId, { keyPrefix: 'x' }))
  assert.throws(() => store().updateProject(createdId, { keyPrefix: 'has space' }))
  store().loginRemoteUser('remote-key-9', { id: 'remote-owner-9', name: 'Remote Nine', role: 'owner', plan: 'Advance' }, {
    projects: [{ id: 'srv-prefix-proj', owner_id: 'remote-owner-9', name: 'Server Prefix', key_prefix: 'SHOP' }],
  })
  assert.equal(store().projects.find(p => p.id === 'srv-prefix-proj')!.keyPrefix, 'SHOP')
  const generated = store().generateKeys('srv-prefix-proj', 1, 24, '')
  assert.ok(generated[0]!.startsWith('SHOP_'))
})

test('owner plan assignment supports durations and account suspension', () => {
  const memberId = (() => { store().addMember('Duration Member', 'Starter'); return store().users.find(u => u.name === 'Duration Member')!.id })()
  const before = Date.now()
  store().assignPlan(memberId, 'Intermediate', 3)
  const assigned = store().users.find(u => u.id === memberId)!
  assert.equal(assigned.plan, 'Intermediate')
  assert.ok(assigned.planExpiresAt !== null && assigned.planExpiresAt > before + 80 * 86400000)
  store().assignPlan(memberId, 'Intermediate', 1)
  const extended = store().users.find(u => u.id === memberId)!
  assert.ok(extended.planExpiresAt! > assigned.planExpiresAt!)
  store().assignPlan(memberId, 'Starter')
  assert.equal(store().users.find(u => u.id === memberId)!.planExpiresAt, null)
  assert.throws(() => store().assignPlan(memberId, 'Advance', 0))
  store().updateUser(memberId, { status: 'suspended' })
  assert.equal(store().users.find(u => u.id === memberId)!.status, 'suspended')
  assert.throws(() => store().updateUser(memberId, { status: 'banned' }))
  store().updateUser(memberId, { status: 'active', planExpiresAt: before + 86400000 })
  assert.equal(store().users.find(u => u.id === memberId)!.planExpiresAt, before + 86400000)
  assert.equal(store().users.find(u => u.id === memberId)!.status, 'active')
})

test('profile avatar accepts images and URLs and rejects unsafe values', () => {
  const owner = store().users.find(u => u.role === 'owner')!
  assert.equal(owner.avatar, '')
  store().setAvatar('https://cdn.example.com/avatar.png')
  assert.equal(store().users.find(u => u.id === owner.id)!.avatar, 'https://cdn.example.com/avatar.png')
  store().setAvatar('data:image/png;base64,abc123==')
  assert.equal(store().users.find(u => u.id === owner.id)!.avatar, 'data:image/png;base64,abc123==')
  assert.throws(() => store().setAvatar('http://insecure.example.com/a.png'))
  assert.throws(() => store().setAvatar('javascript:alert(1)'))
  assert.throws(() => store().setAvatar('data:text/html;base64,abc'))
  assert.throws(() => store().setAvatar('x'.repeat(400000)))
  store().setAvatar('')
  assert.equal(store().users.find(u => u.id === owner.id)!.avatar, '')
})

test('account profile, password, and owner user management', async () => {
  const owner = store().users.find(u => u.role === 'owner')!
  store().updateProfile('Owner Renamed', 'Owner@Example.com')
  assert.equal(store().users.find(u => u.id === owner.id)!.name, 'Owner Renamed')
  assert.equal(store().users.find(u => u.id === owner.id)!.email, 'owner@example.com')
  assert.throws(() => store().updateProfile('x', 'not-an-email'))
  await assert.rejects(() => store().changePassword('whatever', 'newpassword1'))
  await store().createUser('Alex', 'alex@example.com', 'password123', 'member', 'Starter')
  const alex = store().users.find(u => u.name === 'Alex')!
  assert.ok(alex.passwordHash.includes(':'))
  assert.throws(() => store().updateProfile('y', 'alex@example.com'))
  store().updateUser(alex.id, { plan: 'Advance', role: 'member', email: 'alex2@example.com' })
  assert.equal(store().users.find(u => u.id === alex.id)!.plan, 'Advance')
  assert.equal(store().users.find(u => u.id === alex.id)!.email, 'alex2@example.com')
  await store().resetUserPassword(alex.id, 'anotherpass1')
  assert.notEqual(store().users.find(u => u.id === alex.id)!.passwordHash, alex.passwordHash)
  await assert.rejects(() => store().createUser('Bad', '', 'short', 'member', 'Starter'))
  assert.throws(() => store().deleteUser(owner.id))
  store().deleteUser(alex.id)
  assert.equal(store().users.some(u => u.id === alex.id), false)
})

test('project and script CRUD, versions, rollback and cascading deletion', () => {
  const projectId = store().createProject('A project')
  store().updateProject(projectId, { name: 'Renamed', webhookUrl: 'https://example.com/hook', hwidCooldown: 12, rewardHours: 48, checkpoints: [{ label: 'Step one', providers: ['LootLabs'], adLinks: {} }] })
  assert.equal(store().projects.find(p => p.id === projectId)?.name, 'Renamed')
  const scriptId = store().addScript(projectId, 'main.lua', 'print(1)')
  const first = store().scripts.find(s => s.id === scriptId)!.versions[0].id
  store().updateScript(scriptId, { source: 'print(2)', enabled: false, name: 'new.lua' })
  store().rollbackScript(scriptId, first)
  const script = store().scripts.find(s => s.id === scriptId)!
  assert.equal(script.source, 'print(1)')
  assert.equal(script.versions.length, 3)
  assert.equal(script.enabled, false)
  const disposable = store().addScript(projectId, 'delete.lua', '')
  store().deleteScript(disposable)
  assert.ok(!store().scripts.some(s => s.id === disposable))
  store().generateKeys(projectId, 2, null, '')
  store().deleteProject(projectId)
  assert.ok(!store().scripts.some(s => s.projectId === projectId))
  assert.ok(!store().keys.some(k => k.projectId === projectId))
})

test('keys use hours, support lifetime expiry, status updates and cooldown', () => {
  const p = ownerProject()
  store().generateKeys(p.id, 1, 2.5, 'Timed')
  const timed = store().keys.at(-1)!
  assert.equal(timed.expiresAt! - timed.createdAt, 2.5 * 3600000)
  store().generateKeys(p.id, 1, null, 'Lifetime')
  const k = store().keys.at(-1)!
  assert.equal(k.expiresAt, null)
  store().updateKey(k.id, { status: 'banned', expiresAt: Date.now() + 1000 })
  assert.equal(store().keys.at(-1)!.status, 'banned')
  store().resetHwid(k.id)
  assert.ok(store().keys.at(-1)!.lastResetAt)
  assert.throws(() => store().resetHwid(k.id))
  store().updateProject(p.id, { hwidCooldown: 0 })
  store().resetHwid(k.id)
  store().deleteKey(k.id)
  assert.ok(!store().keys.some(key => key.id === k.id))
})

test('all resource writes reject other workspaces including owner access', () => {
  store().addMember('Member', 'Starter')
  const member = store().users.find(u => u.role === 'member')!
  store().loginApiKey(member.apiKey)
  const p = store().createProject('Member project')
  const s = store().addScript(p, 'main.lua', 'print(1)')
  store().generateKeys(p, 1, null, '')
  const k = store().keys.find(key => key.projectId === p)!
  store().enterWorkspace()
  assert.ok(store().projects.some(project => project.id === p && project.ownerId === member.id))
  const actions = [
    () => store().updateProject(p, {}), () => store().deleteProject(p),
    () => store().addScript(p, 'x', ''), () => store().updateScript(s, {}),
    () => store().rollbackScript(s, store().scripts.find(script => script.id === s)!.versions[0].id), () => store().deleteScript(s),
    () => store().generateKeys(p, 1, null, ''), () => store().importKeys(p, '[{"value":"x"}]'),
    () => store().updateKey(k.id, {}), () => store().resetHwid(k.id), () => store().deleteKey(k.id),
  ]
  for (const action of actions) assert.throws(action)
})

test('plan downgrade preserves data and prevents new overquota resources', () => {
  const ownerId = store().currentUserId!
  const p = ownerProject()
  store().createProject('Third project')
  for (let n = 0; n < PLANS.Starter.scripts; n++) store().addScript(p.id, `script-${n}`, '')
  const projects = store().projects.length
  const scripts = store().scripts.length
  store().assignPlan(ownerId, 'Starter')
  assert.equal(store().projects.length, projects)
  assert.equal(store().scripts.length, scripts)
  assert.throws(() => store().createProject('Over quota'))
  assert.throws(() => store().addScript(p.id, 'Over quota', ''))
  store().updateScript(store().scripts.find(script => script.projectId === p.id)!.id, { source: 'Still editable' })
  store().assignPlan(ownerId, 'Advance')
  assert.ok(store().createProject('Upgraded'))
})

test('member management and API key rotation are local and scoped', () => {
  store().addMember('New member', 'Intermediate')
  const member = store().users.find(u => u.role === 'member')!
  const oldOwnerId = store().currentUserId!
  assert.equal(store().loginApiKey(member.apiKey), true)
  const p = store().createProject('Private')
  store().addScript(p, 'main', '')
  store().generateKeys(p, 1, null, '')
  const next = store().rotateApiKey()
  assert.notEqual(next, member.apiKey)
  assert.equal(store().loginApiKey(member.apiKey), false)
  assert.equal(store().loginApiKey(next), true)
  assert.throws(() => store().addMember('Forbidden', 'Starter'))
  assert.throws(() => store().revokeMember(member.id))
  store().enterWorkspace()
  assert.throws(() => store().revokeMember(oldOwnerId))
  store().revokeMember(member.id)
  assert.equal(store().loginApiKey(next), false)
  assert.ok(!store().projects.some(project => project.id === p))
  assert.ok(!store().scripts.some(script => script.projectId === p))
  assert.ok(!store().keys.some(key => key.projectId === p))
})

test('imports validate atomically, reject pollution and regenerate identifiers', () => {
  const p = ownerProject()
  store().importKeys(p.id, JSON.stringify([{ id: 'untrusted', value: 'imported-key', note: 'Imported', status: 'paused', expiresAt: null }]))
  const imported = store().keys.at(-1)!
  assert.notEqual(imported.id, 'untrusted')
  assert.equal(imported.projectId, p.id)
  assert.equal(imported.status, 'paused')
  const count = store().keys.length
  for (const json of [
    '{}', 'null', '[]', 'invalid', '[{"value":"x","__proto__":{"polluted":true}}]',
    '[{"value":"x","constructor":{}}]', '[{"value":"x","status":"invalid"}]',
    '[{"value":"x","projectId":"other"}]', '[{"value":"imported-key"}]',
    '[{"value":"x"},{"value":"x"}]', '[{"value":"x"},{"value":"y","executions":-1}]',
    '[{"value":"x","expiresAt":"tomorrow"}]',
  ]) { assert.throws(() => store().importKeys(p.id, json)); assert.equal(store().keys.length, count) }
  assert.equal(Object.hasOwn(Object.prototype, 'polluted'), false)
})

test('agreed plan limits and checkpoint configuration boundaries', () => {
  assert.deepEqual(PLANS, { Free: { projects: 1, scripts: 2, obfuscations: 0 }, Starter: { projects: 2, scripts: 10, obfuscations: 50 }, Intermediate: { projects: 3, scripts: 20, obfuscations: 100 }, Advance: { projects: 5, scripts: 30, obfuscations: 300 } })
  const p = ownerProject()
  for (const count of [1, 2, 3, 4]) {
    store().updateProject(p.id, { checkpoints: Array.from({ length: count }, (_, index) => ({ providers: [index % 2 ? 'LootLabs' : 'Linkvertise'] as ('LootLabs' | 'Linkvertise')[], adLinks: {}, label: `Checkpoint ${index + 1}` })) })
    assert.equal(store().projects.find(project => project.id === p.id)!.checkpoints.length, count)
  }
  assert.throws(() => store().updateProject(p.id, { checkpoints: Array.from({ length: 5 }, () => ({ providers: ['Linkvertise' as const], adLinks: {}, label: 'Extra' })) }))
  assert.throws(() => store().createProject('x'.repeat(51)))
  assert.throws(() => store().generateKeys(p.id, 1, 24, 'x'.repeat(201)))
})

test('premium keys require Starter plan or higher', () => {
  const p = ownerProject()
  const ownerId = store().currentUserId!
  store().assignPlan(ownerId, 'Free')
  assert.throws(() => store().generateKeys(p.id, 1, 24, '', 'premium'))
  store().generateKeys(p.id, 1, 24, '', 'free')
  assert.equal(store().keys.at(-1)!.tier, 'free')
  store().assignPlan(ownerId, 'Starter')
  store().generateKeys(p.id, 1, 24, '', 'premium')
  assert.equal(store().keys.at(-1)!.tier, 'premium')
  store().assignPlan(ownerId, 'Advance')
})

test('runtime boundaries validate enums, numbers, patches and text', () => {
  const p = ownerProject()
  store().generateKeys(p.id, 1, 24, '')
  const k = store().keys.at(-1)!
  for (const amount of [-1, 0, 1.5, 1001, NaN, Infinity]) assert.throws(() => store().generateKeys(p.id, amount, 1, ''))
  for (const hours of [-1, 0, NaN, Infinity, 87601]) assert.throws(() => store().generateKeys(p.id, 1, hours, ''))
  assert.throws(() => store().createProject('  '))
  assert.throws(() => store().updateProject(p.id, { webhookUrl: 'javascript:alert(1)' }))
  assert.throws(() => store().updateProject(p.id, { placeIds: Array.from({ length: 21 }, (_, index) => String(index + 1)).join(',') }), /20 place IDs/)
  assert.throws(() => store().updateProject(p.id, { hwidCooldown: -1 }))
  assert.throws(() => store().updateProject(p.id, JSON.parse('{"ownerId":"other"}')))
  assert.throws(() => store().updateKey(k.id, JSON.parse('{"status":"unknown"}')))
  assert.throws(() => store().assignPlan(store().currentUserId!, JSON.parse('"__proto__"')))
  store().setTheme('light')
  assert.equal(store().theme, 'light')
})

test('store keeps state in memory and has no browser persistence layer', () => {
  assert.equal((useStore as unknown as { persist?: unknown }).persist, undefined)
  store().setTheme('light')
  assert.equal(store().theme, 'light')
  store().setTheme('dark')
  assert.equal(store().theme, 'dark')
})

test('checkpoint configuration enforces multi-select providers and distinct ad links', () => {
  const p = ownerProject()
  const base = { label: 'One', providers: ['Linkvertise', 'LootLabs'] as ('Linkvertise' | 'LootLabs')[], adLinks: { Linkvertise: 'https://a.example/lv1', LootLabs: 'https://a.example/lt1' }, targetLink: 'https://lua.getcentrix.online/get/x' }
  store().updateProject(p.id, { checkpoints: [base] })
  const first = store().projects.find(item => item.id === p.id)!.checkpoints[0]!
  assert.equal(first.providers.length, 2)
  store().updateProject(p.id, { lootlabsTier: 2, lootlabsTasks: 5, lootlabsToken: 'token', linkvertiseToken: 'lvtoken', webhook: { url: 'https://a.example/hook', events: 'key.verified', secret: 's', enabled: true } })
  const project = store().projects.find(item => item.id === p.id)!
  assert.equal(project.lootlabsTier, 2)
  assert.equal(project.lootlabsTasks, 5)
  assert.ok(project.webhook?.enabled)
  store().updateProject(p.id, { checkpoints: [base, { ...base, label: 'Two', providers: ['Custom' as const], adLinks: { Custom: 'https://a.example/c2' } }, { ...base, label: 'Three', providers: ['Custom' as const], adLinks: { Custom: 'https://a.example/c3' } }, { ...base, label: 'Four', providers: ['Custom' as const], adLinks: { Custom: 'https://a.example/c4' } }] })
  assert.equal(store().projects.find(item => item.id === p.id)!.checkpoints.length, 4)
  assert.throws(() => store().updateProject(p.id, { checkpoints: [base, { ...base, label: 'Two', adLinks: { Linkvertise: 'https://a.example/lv1/' } }] }), /distinct ad link/)
  assert.throws(() => store().updateProject(p.id, { checkpoints: [base, { ...base, label: 'Two', targetLink: 'http://bad.example' }] }), /HTTPS/)
  store().updateProject(p.id, { checkpoints: [] })
  assert.equal(store().projects.find(item => item.id === p.id)!.checkpoints.length, 0)
  assert.throws(() => store().updateProject(p.id, { checkpoints: [base, base, base, base, base] }), /no more than 4/)
})

test('obfuscation limits follow the plan and the owner can reset usage', () => {
  useStore.setState({ updates: [] })
  const ownerId = store().currentUserId!
  store().addMember('Freebie', 'Free')
  const freebie = store().users.find(u => u.name === 'Freebie')!
  store().logout()
  assert.equal(store().loginApiKey(freebie.apiKey), true)
  assert.throws(() => store().recordObfuscation(), /limit/)
  assert.throws(() => store().resetObfuscationUsage(freebie.id))
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, ownerId)
  store().assignPlan(freebie.id, 'Starter')
  store().logout()
  assert.equal(store().loginApiKey(freebie.apiKey), true)
  store().recordObfuscation()
  store().recordObfuscation()
  assert.equal(store().users.find(u => u.id === freebie.id)!.obfuscationsUsed, 2)
  for (let i = 2; i < PLANS.Starter.obfuscations; i++) store().recordObfuscation()
  assert.throws(() => store().recordObfuscation(), /limit/)
  store().logout()
  store().enterWorkspace()
  store().resetObfuscationUsage(freebie.id)
  assert.equal(store().users.find(u => u.id === freebie.id)!.obfuscationsUsed, 0)
  store().assignPlan(freebie.id, 'Advance')
  store().logout()
  assert.equal(store().loginApiKey(freebie.apiKey), true)
  for (let i = 0; i < 3; i++) store().recordObfuscation()
  store().logout()
  store().enterWorkspace()
  store().resetAllObfuscationUsage()
  assert.ok(store().users.every(u => u.obfuscationsUsed === 0))
})

test('owner can publish and delete update posts, members cannot', () => {
  useStore.setState({ updates: [] })
  store().addMember('Poster', 'Starter')
  const member = store().users.find(u => u.name === 'Poster')!
  store().logout()
  assert.equal(store().loginApiKey(member.apiKey), true)
  assert.throws(() => store().publishUpdate({ title: 'News', body: '[+] Added things', image: '' }))
  store().logout()
  store().enterWorkspace()
  const postId = store().publishUpdate({ title: 'Release notes', body: '[+] Added export\n[-] Removed legacy path\n[/] Improved speed', image: '' })
  assert.equal(store().updates.length, 1)
  assert.equal(store().updates[0]!.id, postId)
  assert.throws(() => store().publishUpdate({ title: 'Bad', body: 'x', image: 'data:image/png;base64,!!!' }))
  assert.throws(() => store().publishUpdate({ title: '', body: 'x', image: '' }))
  store().deleteUpdate(postId)
  assert.equal(store().updates.length, 0)
})

test('owner resets workspaces and HWID bindings across projects', () => {
  const ownerId = store().currentUserId!
  store().addMember('Worker', 'Starter')
  const worker = store().users.find(u => u.name === 'Worker')!
  store().logout()
  assert.equal(store().loginApiKey(worker.apiKey), true)
  const projectId = store().createProject('Worker project')
  store().generateKeys(projectId, 2, 24, '')
  store().recordObfuscation()
  const bound = store().keys.filter(k => k.projectId === projectId)
  assert.equal(bound.length, 2)
  useStore.setState({ keys: useStore.getState().keys.map(k => k.projectId === projectId ? { ...k, hwid: 'device-1', lastResetAt: Date.now() } : k) })
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, ownerId)
  store().ownerResetHwid(bound[0]!.id)
  assert.equal(store().keys.find(k => k.id === bound[0]!.id)!.hwid, null)
  store().resetAllHwids()
  assert.ok(store().keys.every(k => k.hwid === null))
  store().resetUserWorkspace(worker.id)
  assert.equal(store().projects.some(p => p.id === projectId), false)
  assert.equal(store().keys.some(k => k.projectId === projectId), false)
  assert.equal(store().users.find(u => u.id === worker.id)!.obfuscationsUsed, 0)
})

test('manual purchase requests assign plans with expiry only on owner approval', () => {
  useStore.setState({ purchaseRequests: [] })
  const ownerId = store().currentUserId!
  store().addMember('Buyer', 'Free')
  const buyer = store().users.find(u => u.name === 'Buyer')!
  store().logout()
  assert.equal(store().loginApiKey(buyer.apiKey), true)
  assert.throws(() => store().requestPurchase({ plan: 'Free', months: 1, paymentRef: 'x', discordId: '' }))
  assert.throws(() => store().requestPurchase({ plan: 'Starter', months: 2, paymentRef: 'x', discordId: '' }))
  const requestId = store().requestPurchase({ plan: 'Starter', months: 3, paymentRef: 'txn-123', discordId: 'buyer#1' })
  assert.throws(() => store().requestPurchase({ plan: 'Advance', months: 1, paymentRef: 'y', discordId: '' }), /pending/)
  assert.throws(() => store().decidePurchaseRequest(requestId, true))
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, ownerId)
  store().decidePurchaseRequest(requestId, true, 1)
  const upgraded = store().users.find(u => u.id === buyer.id)!
  assert.equal(upgraded.plan, 'Starter')
  assert.ok(upgraded.planExpiresAt !== null && upgraded.planExpiresAt > Date.now())
  assert.equal(effectivePlan(upgraded), 'Starter')
  assert.equal(effectivePlan({ ...upgraded, planExpiresAt: Date.now() - 1000 }), 'Free')
  assert.throws(() => store().decidePurchaseRequest(requestId, false))
  store().logout()
  assert.equal(store().loginApiKey(buyer.apiKey), true)
  store().recordObfuscation()
  useStore.setState({ users: useStore.getState().users.map(u => u.id === buyer.id ? { ...u, planExpiresAt: Date.now() - 1000 } : u) })
  assert.equal(effectivePlan(store().users.find(u => u.id === buyer.id)!), 'Free')
  assert.throws(() => store().recordObfuscation(), /limit/)
  const rejectedId = store().requestPurchase({ plan: 'Advance', months: 1, paymentRef: 'txn-999', discordId: '' })
  store().logout()
  store().enterWorkspace()
  store().decidePurchaseRequest(rejectedId, false)
  assert.equal(store().purchaseRequests.find(r => r.id === rejectedId)!.status, 'rejected')
})

test('bug reports dedupe by script and first line, only project owner or site owner can manage', () => {
  useStore.setState({ bugReports: [] })
  const project = ownerProject()
  const base = { projectId: project.id, scriptId: 's1', scriptName: 'Main.lua', projectName: project.name, ownerId: store().currentUserId!, username: 'Builderman', placeId: 2753915549, executor: 'Synapse X', title: 'Runtime error', message: 'Main.lua:42: attempt to index nil', traceback: 'stack line 1', lineInfo: 's1:42' }
  const firstId = store().addBugReport(base)
  const againId = store().addBugReport({ ...base, username: 'OtherUser' })
  assert.equal(againId, firstId)
  assert.equal(store().bugReports.length, 1)
  assert.equal(store().bugReports[0]!.count, 2)
  store().addMember('Nosy', 'Starter')
  const member = store().users.find(u => u.name === 'Nosy')!
  store().logout()
  assert.equal(store().loginApiKey(member.apiKey), true)
  assert.throws(() => store().setBugReportStatus(firstId, 'resolved'))
  assert.throws(() => store().deleteBugReport(firstId))
  store().logout()
  store().enterWorkspace()
  store().setBugReportStatus(firstId, 'resolved')
  assert.equal(store().bugReports[0]!.status, 'resolved')
  store().deleteBugReport(firstId)
  assert.equal(store().bugReports.length, 0)
})

test('storefront local flow: plan gate, license and code fulfillment, moderation', async () => {
  const coreModule = './api-core.ts'
  const { hashToken } = await import(coreModule) as typeof import('./api-core')
  useStore.setState({ stores: [], storeProducts: [], storeStock: [], storeOrders: [], moderationLog: [] })
  const ownerId = store().currentUserId!
  store().addMember('Shopper', 'Free')
  const shopper = store().users.find(u => u.name === 'Shopper')!
  store().logout()
  assert.equal(store().loginApiKey(shopper.apiKey), true)
  assert.throws(() => store().createStore({ slug: 'buyer-shop', name: 'Buyer Shop', logo: '', currency: 'THB' }), /Intermediate/)
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, ownerId)
  const project = ownerProject()
  store().createStore({ slug: 'my-shop', name: 'My Shop', logo: '', currency: 'THB' })
  assert.throws(() => store().createStore({ slug: 'second', name: 'Second', logo: '', currency: 'THB' }))
  const licenseProduct = store().createStoreProduct({ projectId: project.id, type: 'license', title: '30-day key', description: '', priceMinor: 9900, image: '', fields: [{ key: 'roblox_username', label: 'Roblox username', required: true }], tier: 'free', durationHours: 720 })
  const codeProduct = store().createStoreProduct({ projectId: '', type: 'code', title: 'Code pack', description: '', priceMinor: 500, image: '', fields: [], tier: 'free', durationHours: null })
  assert.throws(() => store().placeStoreOrder({ slug: 'my-shop', productId: licenseProduct, quantity: 1, form: {}, method: 'slip' }), /Roblox username/)
  const keyCountBefore = store().keys.length
  const licenseOrder = store().placeStoreOrder({ slug: 'my-shop', productId: licenseProduct, quantity: 1, form: { roblox_username: 'bob' }, method: 'stripe' })
  assert.equal(store().keys.length, keyCountBefore + 1)
  const deliveredKey = store().keys.at(-1)!
  assert.equal(deliveredKey.projectId, project.id)
  assert.ok(deliveredKey.expiresAt !== null && deliveredKey.expiresAt > Date.now())
  const licenseRecord = store().storeOrders.find(o => o.id === licenseOrder.orderId)!
  assert.equal(licenseRecord.status, 'delivered')
  assert.equal(licenseRecord.delivered[0], deliveredKey.value)
  assert.equal(hashToken(licenseOrder.receiptToken), licenseRecord.receiptTokenHash)
  store().addStoreStock(codeProduct, 'CODE-1\nCODE-2')
  const codeOrder = store().placeStoreOrder({ slug: 'my-shop', productId: codeProduct, quantity: 1, form: {}, method: 'slip' })
  assert.equal(store().storeOrders.find(o => o.id === codeOrder.orderId)!.delivered[0], 'CODE-1')
  store().placeStoreOrder({ slug: 'my-shop', productId: codeProduct, quantity: 1, form: {}, method: 'slip' })
  assert.throws(() => store().placeStoreOrder({ slug: 'my-shop', productId: codeProduct, quantity: 1, form: {}, method: 'slip' }), /stock/i)
  assert.equal(store().storeProducts.find(p => p.id === codeProduct)!.soldCount, 2)
  store().logout()
  assert.equal(store().loginApiKey(shopper.apiKey), true)
  assert.throws(() => store().setStoreStatus(store().stores[0]!.id, 'suspended', 'abuse'))
  store().logout()
  store().enterWorkspace()
  store().moderateRemoveProduct(licenseProduct, 'Policy violation')
  assert.equal(store().storeProducts.find(p => p.id === licenseProduct)!.active, false)
  assert.match(store().moderationLog[0]!.action, /product\.remove/)
  store().setStoreStatus(store().stores[0]!.id, 'suspended', 'Policy review')
  assert.throws(() => store().placeStoreOrder({ slug: 'my-shop', productId: codeProduct, quantity: 1, form: {}, method: 'slip' }), /unavailable/)
})

test('store validation blocks reserved slugs, sensitive fields, and unsafe images', () => {
  useStore.setState({ stores: [], storeProducts: [], storeStock: [], storeOrders: [], moderationLog: [] })
  const project = ownerProject()
  assert.throws(() => store().createStore({ slug: 'official', name: 'Fake', logo: '', currency: 'THB' }), /reserved/)
  assert.throws(() => store().createStore({ slug: 'ok-shop', name: 'Ok', logo: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', currency: 'THB' }), /HTTPS/)
  store().createStore({ slug: 'ok-shop', name: 'Ok Shop', logo: 'https://example.com/logo.png', currency: 'THB' })
  assert.throws(() => store().createStoreProduct({ projectId: project.id, type: 'license', title: 'Bad field', description: '', priceMinor: 100, image: 'javascript:alert(1)', fields: [], tier: 'free', durationHours: null }), /HTTPS/)
  assert.throws(() => store().createStoreProduct({ projectId: project.id, type: 'license', title: 'Bad field 2', description: '', priceMinor: 100, image: '', fields: [{ key: 'password', label: 'Password', required: true }], tier: 'free', durationHours: null }), /passwords/)
})

test('project teams: developers work on scripts, admins manage keys/settings, owner keeps control', () => {
  useStore.setState({ projectMembers: [] })
  const ownerId = store().currentUserId!
  const project = ownerProject()
  store().addMember('Dev', 'Free')
  store().addMember('AdminA', 'Free')
  const dev = store().users.find(u => u.name === 'Dev')!
  const admin = store().users.find(u => u.name === 'AdminA')!
  store().inviteProjectMember(project.id, dev.discordId || dev.id, 'developer')
  store().inviteProjectMember(project.id, admin.email || admin.id, 'admin')
  assert.throws(() => store().inviteProjectMember(project.id, 'nobody@example.com', 'developer'))
  store().logout()
  assert.equal(store().loginApiKey(dev.apiKey), true)
  const scriptId = store().addScript(project.id, 'DevScript.lua', 'print(1)')
  store().generateKeys(project.id, 1, 24, '')
  const key = store().keys.at(-1)!
  assert.equal(key.projectId, project.id)
  useStore.setState({ keys: useStore.getState().keys.map(item => item.id === key.id ? { ...item, hwid: 'dev-device', lastResetAt: Date.now() } : item) })
  assert.throws(() => store().resetHwid(key.id))
  assert.throws(() => store().updateKey(key.id, { status: 'paused' }))
  assert.throws(() => store().updateProject(project.id, { name: 'Hijacked' }))
  assert.throws(() => store().deleteProject(project.id))
  assert.throws(() => store().inviteProjectMember(project.id, admin.id, 'admin'))
  const devBefore = store().users.find(u => u.id === dev.id)!.obfuscationsUsed
  const ownerBefore = store().users.find(u => u.id === ownerId)!.obfuscationsUsed
  store().recordObfuscationFor(project.id)
  assert.equal(store().users.find(u => u.id === ownerId)!.obfuscationsUsed, ownerBefore + 1)
  assert.equal(store().users.find(u => u.id === dev.id)!.obfuscationsUsed, devBefore)
  assert.ok(scriptId)
  store().logout()
  assert.equal(store().loginApiKey(admin.apiKey), true)
  store().updateProject(project.id, { name: project.name })
  store().updateKey(key.id, { status: 'paused' })
  assert.throws(() => store().deleteProject(project.id))
  store().logout()
  store().enterWorkspace()
  assert.equal(store().currentUserId, ownerId)
  store().setProjectMemberRole(project.id, dev.id, 'admin')
  assert.equal(store().projectMembers.find(m => m.userId === dev.id)!.role, 'admin')
  store().removeProjectMember(project.id, dev.id)
  assert.equal(store().projectMembers.some(m => m.userId === dev.id), false)
})

test('script channels tag new versions for stable and beta loaders', () => {
  const project = ownerProject()
  const scriptId = store().addScript(project.id, 'Channelled.lua', 'print("v1")')
  store().updateScript(scriptId, { source: 'print("v2")' })
  let script = store().scripts.find(item => item.id === scriptId)!
  assert.equal(script.versions.at(-1)!.channel, 'stable')
  store().updateScript(scriptId, { channel: 'beta' })
  store().updateScript(scriptId, { source: 'print("beta build")' })
  script = store().scripts.find(item => item.id === scriptId)!
  assert.equal(script.channel, 'beta')
  assert.equal(script.versions.at(-1)!.channel, 'beta')
  assert.equal(script.versions.at(-1)!.source, 'print("beta build")')
  assert.throws(() => store().updateScript(scriptId, { channel: 'nightly' as never }))
})