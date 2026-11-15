<template>
  <div
    v-if="!canAccessAdmin"
    class="state"
  >
    <h2>權限不足</h2>
    <button
      type="button"
      class="btn"
      @click="$router.push('/')"
    >
      回到首頁
    </button>
  </div>

  <div
    v-else-if="loading"
    class="state"
  >
    載入中...
  </div>

  <div
    v-else
    class="account-page"
  >
    <div class="header-row">
      <h1>帳號管理</h1>
      <div class="header-actions">
        <button
          type="button"
          class="btn-outline"
          @click="openCreateModal"
        >
          新增使用者
        </button>
        <button
          type="button"
          class="btn-outline danger-outline"
          @click="openDeleteAllModal"
        >
          刪除所有使用者
        </button>
        <button
          type="button"
          class="btn-outline"
          @click="$router.push('/admin')"
        >
          返回後台
        </button>
      </div>
    </div>

    <div class="stats">
      <div class="stat-card"><strong class="num">{{ users.length }}</strong><span>總使用者</span></div>
      <div
        v-for="r in ROLES_HIGH_FIRST"
        :key="r.value"
        class="stat-card"
      >
        <strong class="num">{{ roleCounts[r.value] || 0 }}</strong><span>{{ r.label }}</span>
      </div>
    </div>

    <div class="filters panel">
      <input
        v-model="searchTerm"
        type="search"
        placeholder="搜尋使用者 (Email 或姓名)"
      >
      <select v-model="filterRole">
        <option value="all">全部角色</option>
        <option
          v-for="r in ROLES_HIGH_FIRST"
          :key="r.value"
          :value="r.value"
        >
          {{ r.label }}
        </option>
      </select>
    </div>

    <div class="panel table-wrap">
      <table>
        <thead>
          <tr>
            <th>Email</th>
            <th>姓名</th>
            <th>角色</th>
            <th>狀態</th>
            <th>操作</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="u in filteredUsers"
            :key="u.id"
          >
            <td class="mono">{{ u.email }}</td>
            <td>{{ u.name || u.displayName || '未設定' }}</td>
            <td>{{ roleLabel(u.role) }}</td>
            <td>
              <span v-if="u.pending" class="badge pending">待啟用</span>
              <span v-else class="badge active">已啟用</span>
            </td>
            <td>
              <button
                type="button"
                class="btn-sm"
                @click="openModal(u)"
              >
                管理
              </button>
            </td>
          </tr>
        </tbody>
      </table>
      <p v-if="filteredUsers.length === 0" class="empty">找不到符合條件的使用者</p>
    </div>

    <!-- 使用者管理 Modal -->
    <div
      v-if="showModal && selectedUser"
      class="modal-overlay"
      @click.self="closeModal"
    >
      <div class="modal">
        <h2>使用者管理</h2>
        <p><strong>Email：</strong><span class="mono">{{ selectedUser.email }}</span></p>
        <p><strong>姓名：</strong>{{ selectedUser.name || selectedUser.displayName || '未設定' }}</p>
        <p v-if="selectedUser.pending" class="hint warn">
          此帳號尚未啟用，使用者需以此 Email 透過 Google 登入才會建立實際登入身分並自動綁定此角色。
        </p>

        <label class="field-label" for="role-select">角色</label>
        <select
          id="role-select"
          v-model="pendingRole"
          :disabled="selectedUser.id === auth.user?.uid || !canManage(selectedUser)"
        >
          <option
            v-for="option in roleOptionsFor(selectedUser)"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>
        <p v-if="selectedUser.id === auth.user?.uid" class="hint">
          無法變更自己的角色或刪除自己的帳號
        </p>
        <p v-else-if="!canManage(selectedUser)" class="hint warn">
          只有開發者可以變更或刪除開發者
        </p>

        <button
          type="button"
          class="btn"
          :disabled="!canApplyRole"
          @click="applyRole(selectedUser.id)"
        >
          套用角色變更
        </button>

        <button
          type="button"
          class="btn danger"
          :disabled="selectedUser.id === auth.user?.uid || !canManage(selectedUser)"
          @click="deleteUser(selectedUser.id)"
        >
          刪除使用者
        </button>
        <button
          type="button"
          class="btn-outline"
          @click="closeModal"
        >
          取消
        </button>
      </div>
    </div>

    <!-- 新增使用者 Modal -->
    <div
      v-if="showCreateModal"
      class="modal-overlay"
      @click.self="closeCreateModal"
    >
      <div class="modal">
        <h2>新增使用者</h2>
        <p class="hint">
          這裡不會設定密碼。系統會建立一筆「待啟用」的使用者資料，
          該使用者需使用此 Email 透過 <strong>Google 登入</strong>，
          系統會在登入當下自動將其 Firebase Authentication 帳號與這筆角色資料綁定並啟用。
        </p>

        <label class="field-label" for="new-email">Email</label>
        <input
          id="new-email"
          v-model="newUser.email"
          type="email"
          placeholder="user@example.com"
        >

        <label class="field-label" for="new-name">姓名（選填）</label>
        <input
          id="new-name"
          v-model="newUser.name"
          type="text"
          placeholder="顯示名稱"
        >

        <label class="field-label" for="new-role">角色</label>
        <select id="new-role" v-model="newUser.role">
          <option
            v-for="option in assignableRoles"
            :key="option.value"
            :value="option.value"
          >
            {{ option.label }}
          </option>
        </select>

        <p v-if="createError" class="hint warn">{{ createError }}</p>

        <button
          type="button"
          class="btn"
          :disabled="creating || !isValidEmail(newUser.email)"
          @click="createUser"
        >
          {{ creating ? '建立中...' : '建立待啟用帳號' }}
        </button>
        <button
          type="button"
          class="btn-outline"
          :disabled="creating"
          @click="closeCreateModal"
        >
          取消
        </button>
      </div>
    </div>

    <!-- 刪除所有使用者 Modal -->
    <div
      v-if="showDeleteAllModal"
      class="modal-overlay"
      @click.self="closeDeleteAllModal"
    >
      <div class="modal">
        <h2>刪除所有使用者</h2>
        <p class="hint warn">
          此操作將刪除所有幹部帳號與待啟用邀請（舞會總副召與開發者會保留），且無法復原。
          請注意：這只會刪除資料庫中的使用者資料，不會刪除 Firebase
          Authentication 中已綁定 Google 登入的帳號（需要後端 Admin SDK / Cloud Function
          才能一併刪除登入帳號，避免產生無法登入卻仍存在的孤兒帳號）。
        </p>
        <p>
          請輸入 <strong class="mono">DELETE ALL</strong> 以確認：
        </p>
        <input
          v-model="deleteAllConfirmText"
          type="text"
          placeholder="DELETE ALL"
        >
        <button
          type="button"
          class="btn danger"
          :disabled="deleteAllConfirmText !== 'DELETE ALL' || deletingAll"
          @click="deleteAllUsers"
        >
          {{ deletingAll ? '刪除中...' : '確認刪除所有使用者' }}
        </button>
        <button
          type="button"
          class="btn-outline"
          :disabled="deletingAll"
          @click="closeDeleteAllModal"
        >
          取消
        </button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { askConfirm } from 'src/stores/confirm'
import { ref, computed, onMounted } from 'vue'

import {
  collection,
  getDocs,
  doc,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch
} from 'firebase/firestore'
import { db } from 'src/boot/firebase'
import { useAuthStore } from 'src/stores/auth'
import { useToastStore } from 'src/stores/toast'
import { STAFF_ROLES, roleLabel } from 'src/data/roles'

const auth = useAuthStore()
const canAccessAdmin = computed(() => auth.isSuperAdmin)
const toast = useToastStore()

const users = ref([])
const loading = ref(true)
const searchTerm = ref('')
const filterRole = ref('all')
const selectedUser = ref(null)
const showModal = ref(false)
const pendingRole = ref('manager')

const showCreateModal = ref(false)
const creating = ref(false)
const createError = ref('')
const newUser = ref({ email: '', name: '', role: 'manager' })

const showDeleteAllModal = ref(false)
const deleteAllConfirmText = ref('')
const deletingAll = ref(false)

const filteredUsers = computed(() =>
  users.value.filter((user) => {
    const q = searchTerm.value.toLowerCase()
    const matchesSearch =
      !q ||
      user.email?.toLowerCase().includes(q) ||
      user.name?.toLowerCase().includes(q) ||
      user.displayName?.toLowerCase().includes(q)
    const matchesRole = filterRole.value === 'all' || user.role === filterRole.value
    return matchesSearch && matchesRole
  })
)

// the stats cards and the role filter list the highest rank first
const ROLES_HIGH_FIRST = [...STAFF_ROLES].reverse()

const roleCounts = computed(() => {
  const counts = {}
  for (const u of users.value) counts[u.role] = (counts[u.role] || 0) + 1
  return counts
})

// Kept by 刪除所有使用者
const PROTECTED_ROLES = ['super_admin', 'developer']

// Only developers may grant the developer role, or change or delete a
// developer; firestore.rules enforce the same. Nobody may change their own
// role or delete themselves, and since the viewer always stays a 舞會總副召
// or 開發者, the page can never remove the last one with access to it.
const assignableRoles = computed(() =>
  STAFF_ROLES.filter((r) => r.value !== 'developer' || auth.isDeveloper)
)

// A developer's own role must stay listed so the disabled select still shows it
function roleOptionsFor(user) {
  return STAFF_ROLES.filter((r) => r.value !== 'developer' || auth.isDeveloper || user.role === 'developer')
}

function canManage(user) {
  return user.role !== 'developer' || auth.isDeveloper
}

const canApplyRole = computed(() => {
  if (!selectedUser.value) return false
  if (selectedUser.value.id === auth.user?.uid) return false
  if (!canManage(selectedUser.value)) return false
  if (!assignableRoles.value.some((r) => r.value === pendingRole.value)) return false
  return pendingRole.value !== selectedUser.value.role
})

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((email || '').trim())
}

onMounted(async () => {
  if (!canAccessAdmin.value) {
    loading.value = false
    return
  }
  await loadUsers()
})

async function fetchUsers() {
  const [userSnap, pendingSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'pendingUsers'))
  ])

  return [
    ...userSnap.docs.map((d) => ({ ...d.data(), id: d.id, role: d.data().role || 'manager', pending: false })),
    ...pendingSnap.docs.map((d) => ({ ...d.data(), id: d.id, role: d.data().role || 'manager', pending: true }))
  ]
}

async function loadUsers() {
  loading.value = true
  try {
    users.value = await fetchUsers()
  } catch {
    toast.error('獲取使用者資料失敗')
  } finally {
    loading.value = false
  }
}

function openModal(user) {
  selectedUser.value = user
  pendingRole.value = user.role || 'manager'
  showModal.value = true
}

function closeModal() {
  showModal.value = false
  selectedUser.value = null
}

// Invites live in pendingUsers/{email}; activated accounts in users/{uid}
function accountRef(user) {
  return doc(db, user.pending ? 'pendingUsers' : 'users', user.id)
}

async function applyRole(userId) {
  const user = users.value.find((u) => u.id === userId)
  if (!user) return
  const newRole = pendingRole.value
  try {
    await updateDoc(accountRef(user), {
      role: newRole,
      updatedAt: new Date().toISOString()
    })
    users.value = users.value.map((u) => (u.id === userId ? { ...u, role: newRole } : u))
    if (selectedUser.value?.id === userId) {
      selectedUser.value = { ...selectedUser.value, role: newRole }
    }
    toast.show(`角色已更新為${roleLabel(newRole)}`)
  } catch {
    toast.error('更新權限失敗')
  }
}

async function deleteUser(userId) {
  const user = users.value.find((u) => u.id === userId)
  if (!user || !(await askConfirm({ message: `確定要刪除${roleLabel(user.role)} ${user.email} 嗎？`, confirmLabel: '刪除帳號', destructive: true }))) return
  try {
    await deleteDoc(accountRef(user))
    users.value = users.value.filter((u) => u.id !== userId)
    closeModal()
    toast.show('使用者已刪除')
  } catch {
    toast.error('刪除失敗')
  }
}

function openCreateModal() {
  newUser.value = { email: '', name: '', role: 'manager' }
  createError.value = ''
  showCreateModal.value = true
}

function closeCreateModal() {
  if (creating.value) return
  showCreateModal.value = false
}

async function createUser() {
  createError.value = ''
  const email = newUser.value.email.trim().toLowerCase()

  if (!isValidEmail(email)) {
    createError.value = 'Email 格式不正確'
    return
  }
  if (users.value.some((u) => u.email?.toLowerCase() === email)) {
    createError.value = '此 Email 已建立過帳號'
    return
  }

  creating.value = true
  try {
    // keyed by email so the login page and the Firestore rules can look it up
    const record = {
      email,
      name: newUser.value.name.trim(),
      role: newUser.value.role,
      createdAt: new Date().toISOString()
    }
    await setDoc(doc(db, 'pendingUsers', email), record)

    users.value = [...users.value, { ...record, id: email, pending: true }]

    toast.show('已建立待啟用帳號，該使用者需以此 Email 使用 Google 登入以啟用')
    showCreateModal.value = false
  } catch {
    createError.value = '建立帳號失敗，請稍後再試'
  } finally {
    creating.value = false
  }
}

function openDeleteAllModal() {
  deleteAllConfirmText.value = ''
  showDeleteAllModal.value = true
}

function closeDeleteAllModal() {
  if (deletingAll.value) return
  showDeleteAllModal.value = false
}

// Firestore batches accept at most 500 writes
const BATCH_SIZE = 450

// Removes every manager / admin account and invite. Super admins and
// developers (including yourself) are kept so the system can never be left
// without one.
async function deleteAllUsers() {
  if (deleteAllConfirmText.value !== 'DELETE ALL') return
  deletingAll.value = true

  // Re-read the accounts first: one made a developer since the page loaded
  // would have the rules reject a super admin's whole batch
  try {
    users.value = await fetchUsers()
  } catch {
    toast.error('獲取使用者資料失敗')
    deletingAll.value = false
    return
  }

  const targets = users.value.filter((u) => !PROTECTED_ROLES.includes(u.role) && u.id !== auth.user?.uid)
  const deletedIds = new Set()

  try {
    for (let i = 0; i < targets.length; i += BATCH_SIZE) {
      const chunk = targets.slice(i, i + BATCH_SIZE)
      const batch = writeBatch(db)
      chunk.forEach((u) => batch.delete(accountRef(u)))
      await batch.commit()
      chunk.forEach((u) => deletedIds.add(u.id))
    }

    showDeleteAllModal.value = false
    toast.show(`已刪除 ${deletedIds.size} 位使用者的資料（舞會總副召與開發者已保留）`)
  } catch {
    toast.show(`刪除中斷：已刪除 ${deletedIds.size} / ${targets.length} 位`)
  } finally {
    users.value = users.value.filter((u) => !deletedIds.has(u.id))
    deletingAll.value = false
  }
}
</script>

<style scoped>
@import 'src/css/accountpage.scss';
</style>