<template>
  <div class="app-shell">
    <header class="site-header">
      <div class="blur-container" aria-hidden="true">
        <div class="blur-filter" />
        <div class="blur-filter" />
        <div class="blur-filter" />
        <div class="blur-filter" />
        <div class="blur-filter" />
      </div>

      <router-link to="/" class="brand" aria-label="建中舞會購票系統首頁">
        <span>CK Tickets</span>
      </router-link>

      <div class="header-actions">
        <!-- named by their visible words, so Voice Control's "tap Lineup"
             finds them; the menu pairs each with its Chinese name -->
        <router-link to="/about" class="about-link" lang="en">
          About
        </router-link>
        <router-link to="/intro" class="intro-link" lang="en">
          Intro
        </router-link>
        <router-link to="/performer" class="order-link" lang="en">
          Lineup
        </router-link>

        <button
          v-if="!route.meta.isAdminSection"
          class="help-toggle"
          type="button"
          aria-label="購票教學"
          title="購票教學"
          @click="buyGuideOpen = true"
        >
          <CircleQuestionMark :size="18" :stroke-width="1.75" aria-hidden="true" />
        </button>

        <div class="menu-wrapper">
          <button
            ref="menuToggle"
            class="menu-toggle"
            type="button"
            aria-label="切換導覽選單"
            aria-haspopup="true"
            aria-controls="site-menu"
            :aria-expanded="menuOpen"
            @click.stop="toggleMenu"
          >
            <component :is="menuOpen ? X : Menu" class="icon" :size="21" :stroke-width="1.75" aria-hidden="true" />
          </button>

          <!-- phones: dims the page behind the drawer, a tap closes it -->
          <div class="nav-scrim" :class="{ open: menuOpen }" aria-hidden="true" @click="closeMenu()" />

          <nav
            id="site-menu"
            class="primary-nav"
            :class="{ open: menuOpen, 'show-art': menuOpened, 'has-staff': staffSections.length > 0 }"
            aria-label="主要導覽"
          >
            <div class="nav-head">
              <p class="nav-kicker">CK PARTY NIGHT · 2026</p>
              <button
                ref="menuClose"
                type="button"
                class="nav-close"
                aria-label="關閉選單"
                @click="closeMenu(true)"
              >
                <X :size="18" :stroke-width="1.75" aria-hidden="true" />
              </button>
            </div>

            <!-- the poster's lettering and orbit line, as on the home page -->
            <svg class="nav-wordmark" viewBox="124 1232 818 108" aria-hidden="true" focusable="false">
              <defs>
                <clipPath id="nav-cosmos-letters">
                  <rect x="124" y="1232" width="818" height="76" />
                </clipPath>
                <linearGradient id="nav-cosmos-orbit" x1="0" x2="1" y1="0" y2="0">
                  <stop offset="0" stop-color="#f2f0e9" stop-opacity="0" />
                  <stop offset="0.5" stop-color="#f2f0e9" stop-opacity="0.85" />
                  <stop offset="1" stop-color="#f2f0e9" stop-opacity="0" />
                </linearGradient>
              </defs>
              <image
                href="/cosmos-wordmark.png"
                x="124"
                y="1232"
                width="818"
                height="80"
                clip-path="url(#nav-cosmos-letters)"
              />
              <path
                class="nav-orbit"
                d="M 318 1300 Q 540 1362 762 1300"
                stroke="url(#nav-cosmos-orbit)"
              />
            </svg>

            <!-- desktop: the staff tools are a second column (mainlayout.scss) -->
            <div class="nav-columns">
              <div class="nav-public">
                <div
                  v-for="(group, groupIndex) in navGroups"
                  :key="group.key"
                  class="nav-group"
                  :style="{ '--g': groupIndex }"
                >
                  <p class="nav-caption">{{ group.caption }}</p>
                  <div class="nav-links">
                    <router-link
                      v-for="link in group.links"
                      :key="link.to"
                      :to="link.to"
                      exact-active-class="is-active"
                      @click="closeMenu()"
                    >
                      <span class="nav-label">{{ link.label }}</span>
                      <span v-if="link.en" class="nav-en" lang="en">{{ link.en }}</span>
                    </router-link>
                  </div>
                </div>
              </div>

              <div v-if="staffSections.length" class="nav-group nav-staff" :style="{ '--g': navGroups.length }">
                <p class="nav-caption">STAFF</p>
                <section
                  v-for="section in staffSections"
                  :key="section.label"
                  class="nav-section"
                  :aria-label="section.label"
                >
                  <p class="nav-section-label" aria-hidden="true">{{ section.label }}</p>
                  <div class="nav-links">
                    <router-link
                      v-for="link in section.links"
                      :key="link.to"
                      :to="link.to"
                      exact-active-class="is-active"
                      @click="closeMenu()"
                    >
                      <span class="nav-label">{{ link.label }}</span>
                    </router-link>
                  </div>
                </section>
              </div>
            </div>

            <div class="nav-account" :style="{ '--g': navGroups.length + 1 }">
              <template v-if="auth.isLoggedIn">
                <button type="button" class="nav-signout" @click="handleSignOut">
                  <span>登出</span>
                  <LogOut :size="16" :stroke-width="1.75" aria-hidden="true" />
                </button>
              </template>

              <router-link
                v-else
                :to="{ name: 'login', query: { redirect: $route.fullPath } }"
                class="nav-signin"
                @click="closeMenu()"
              >
                <span>登入</span>
                <ArrowRight :size="16" :stroke-width="1.75" aria-hidden="true" />
              </router-link>
            </div>
          </nav>
        </div>
      </div>
    </header>

    <main class="page-container">
      <!-- a new page for another query, except where the page keeps its own
           state in the query (meta.keepOnQueryChange) -->
      <router-view
        v-if="!auth.loading || route.meta.authOptional"
        :key="route.meta.keepOnQueryChange ? route.path : route.fullPath"
      />
      <div v-else class="loading-screen" role="status">載入中…</div>
    </main>

    <footer class="site-footer">
      <div class="footer-grid">
        <div class="footer-col">
          <p class="footer-heading">Navigation</p>
          <nav class="footer-links">
            <router-link to="/">首頁</router-link>
            <router-link to="/orders">已購門票</router-link>
            <router-link to="/report">檢舉黃牛</router-link>
            <router-link to="/scalpers">黃牛列表</router-link>
            <router-link to="/policy">銷售條款</router-link>
            <router-link to="/terms">使用者條款</router-link>
            <router-link to="/survey">使用者問卷</router-link>
          </nav>
        </div>

        <div class="footer-col">
          <p class="footer-heading">Introduction</p>
          <nav class="footer-links">
            <router-link to="/about">關於我們</router-link>
            <router-link to="/intro">舞會介紹</router-link>
            <router-link to="/performer">社團與藝人</router-link>
          </nav>
        </div>

        <div class="footer-col">
          <p class="footer-heading">Links</p>
          <nav class="footer-links">
            <a href="https://cksc.tw" target="_blank">建中班聯會</a>
            <a href="https://cktfgpromo.cksc.tw" target="_blank">建北特約官網</a>
            <a href="https://souvenir.cksc.tw" target="_blank">建中校慶紀念品</a>
            <a href="https://www.instagram.com/cksc.81st/" target="_blank" rel="noopener">CKSC Instagram</a>
            <a href="https://www.instagram.com/ck_party_night/" target="_blank" rel="noopener">CK Party Night Instagram</a>
          </nav>
        </div>

        <div class="footer-col footer-brand">
          <div class="footer-logo">
            <span>建中舞會購票系統</span>
          </div>
          <p class="footer-meta">Taipei Municipal Chien Kuo High School Student Council</p>
          <p class="footer-meta">Developed by Chris Sun, Jim Tang and Dong Chen</p>
        </div>
      </div>
      <div class="footer-bottom text-center">
        <span>© <span class="num">{{ currentYear }}</span> CK Tickets. All rights reserved.</span>
      </div>
    </footer>

    <GuideDialog
      v-model="buyGuideOpen"
      :steps="BUY_GUIDE_STEPS"
      label="購票教學"
      finish-label="我知道了"
      @hide="markGuideSeen(BUY_GUIDE_SEEN_KEY)"
    />
  </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, onBeforeUnmount, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from 'src/stores/auth'
import { useShopStore } from 'src/stores/shop'
import { useToastStore } from 'src/stores/toast'
import { ensureStaffSession, hasStaffSession } from 'src/services/staffSession'
import { ArrowRight, CircleQuestionMark, LogOut, Menu, X } from 'lucide-vue-next'
import { EVENT_DATE, EVENT_VENUE } from 'src/config/app'
import GuideDialog from 'src/components/GuideDialog.vue'
import { BUY_GUIDE_STEPS } from 'src/data/buyGuide'
import { isGuideSeen, markGuideSeen } from 'src/utils/guideSeen'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const shop = useShopStore()
const toast = useToastStore()

// A tab receiving a phone's scans (/admin/scan/desk) keeps receiving after a
// reload, whichever admin page it is on. Its code is staff-only
// (cloudflare/README.md, lazyModules in quasar.config.js): loaded once the
// staff cookie is set
watch(
  () => auth.isManager,
  async (isManager) => {
    if (!isManager) return
    try {
      await ensureStaffSession()
      if (!hasStaffSession()) return
      const { useScanDeskStore } = await import('src/stores/scanDesk')
      if (auth.isManager) useScanDeskStore().resume(router)
    } catch (error) {
      console.warn('Scan desk:', error)
    }
  },
  { immediate: true }
)

// The router guard checks the opening time on the way in. A visitor already
// in the shop goes back to Coming Soon if it turns out to be later: the
// settings arrived after the guard stopped waiting, or a super admin
// postponed the opening.
watch(
  () => route.meta.shop && !auth.isManager && shop.loaded && !shop.isOpenNow,
  (mustLeave) => {
    if (mustLeave) router.replace({ name: 'comingsoon', query: { redirect: route.fullPath } })
  }
)

const menuOpen = ref(false)
// the drawer's poster art (mainlayout.scss) is loaded on first opening, not
// with every page: the drawer is in the page, only hidden, on phones
const menuOpened = ref(false)
const menuToggle = ref(null)
const menuClose = ref(null)

// One list feeds the desktop dropdown and the phone drawer; `en` is the
// drawer's small English label. Every target is a page of its own, so a
// link is marked only on exactly that page.
const navGroups = computed(() => {
  const groups = [
    {
      key: 'explore',
      caption: 'EXPLORE',
      links: [
        { to: '/', label: '首頁', en: 'Home' },
        { to: '/intro', label: '舞會介紹', en: 'Intro' },
        { to: '/about', label: '關於我們', en: 'About' },
        { to: '/performer', label: '社團與藝人', en: 'Lineup' },
      ]
    },
    {
      key: 'tickets',
      caption: 'TICKETS',
      links: [
        { to: '/orders', label: '已購門票', en: 'My Tickets' },
        { to: '/report', label: '檢舉黃牛', en: 'Report Scalpers' },
        { to: '/scalpers', label: '黃牛列表', en: 'Scalper Count' },
        ...(auth.isSeller ? [{ to: '/sell', label: '登記賣票', en: 'Sell' }] : []),
        ...(auth.isOfficer ? [{ to: '/officer', label: '發公關票', en: 'Guest Tickets' }] : []),
        ...(auth.isPromoter ? [{ to: '/street', label: '路宣登記', en: 'Street Promotion' }] : [])
      ]
    },
    {
      key: 'info',
      caption: 'INFO',
      links: [
        { to: '/policy', label: '銷售條款', en: 'Policy' },
        { to: '/terms', label: '使用者條款', en: 'Terms' },
        { to: '/survey', label: '使用者問卷', en: 'Survey' }
      ]
    }
  ]

  return groups
})

// Staff tools, grouped by the job they're for; a section shows when the
// account can open at least one of its pages
const staffSections = computed(() => {
  const sections = [
    {
      label: '現場',
      links: [
        auth.isManager && { to: '/admin/scan', label: '領票掃描' },
        auth.isManager && { to: '/admin/entry', label: '入場驗票' }
      ]
    },
    {
      label: '訂單',
      links: [
        auth.isManager && !auth.isAdmin && { to: '/admin', label: '通知管理' },
        auth.isAdmin && { to: '/admin', label: '後台管理' },
        auth.isSuperAdmin && { to: '/super_admin/receipt-check', label: '領票確認' },
        auth.isSuperAdmin && { to: '/super_admin/serialstock', label: '票號清點' },
        auth.isSuperAdmin && { to: '/admin/cancel', label: '取消與退款' }
      ]
    },
    {
      label: '票務',
      links: [
        auth.isSuperAdmin && { to: '/admin/management', label: '票務管理' },
        auth.isSuperAdmin && { to: '/super_admin/guests', label: '公關票管理' },
        auth.isAdmin && { to: '/admin/sellers', label: '學弟賣票管理' }
        //auth.isAdmin && { to: '/admin/street', label: '路宣登記' },
        //auth.isSuperAdmin && { to: '/super_admin/street', label: '路宣管理' },
      ]
    },
    {
      label: '財務',
      links: [
        auth.isSuperAdmin && { to: '/super_admin/analytics', label: '銷售報表' },
        auth.isSuperAdmin && { to: '/super_admin/history', label: '歷年資料' },
        auth.isAdmin && { to: '/admin/reimburse', label: '報帳申請' },
        auth.isSuperAdmin && { to: '/super_admin/reimbursements', label: '報帳管理' }
      ]
    },
    {
      label: '黃牛',
      links: [
        auth.isSuperAdmin && { to: '/super_admin/trace', label: '截圖追查' },
        auth.isSuperAdmin && { to: '/super_admin/scalpers', label: '黃牛注記管理' },
        auth.isSuperAdmin && { to: '/super_admin/scalper-tips', label: '黃牛檢舉管理' }
      ]
    },
    {
      label: '內容',
      links: [
        auth.isSuperAdmin && { to: '/admin/intromanagement', label: '舞會介紹管理' },
        auth.isSuperAdmin && { to: '/super_admin/survey', label: '系統問卷管理' },
        auth.isSuperAdmin && { to: '/admin/performer', label: '社團與藝人管理' },
        auth.isSuperAdmin && { to: '/admin/party-survey', label: '舞會滿意度調查' }
      ]
    },
    {
      label: '系統',
      links: [
        auth.isSuperAdmin && { to: '/admin/account', label: '帳號管理' },
        auth.isSuperAdmin && { to: '/super_admin/mcp', label: 'AI資料連線' }
      ]
    }
  ]

  return sections
    .map((section) => ({ ...section, links: section.links.filter(Boolean) }))
    .filter((section) => section.links.length)
})

// 購票教學 opens by itself on a device's first visit to the shop side
// (not on pages for staff, nor those marked noBuyGuide)
const BUY_GUIDE_SEEN_KEY = 'cksc.buyGuideSeen'
const buyGuideOpen = ref(false)
watch(
  () => !auth.loading && !!route.name && !route.meta.isAdminSection && !route.meta.noBuyGuide,
  (ready) => {
    if (ready && !isGuideSeen(BUY_GUIDE_SEEN_KEY)) buyGuideOpen.value = true
  },
  { immediate: true }
)
const currentYear = computed(() => new Date().getFullYear())

const isPhone = () => window.matchMedia('(max-width: 640px)').matches

async function toggleMenu() {
  menuOpen.value = !menuOpen.value

  // the drawer covers the toggle, so focus moves to its close button
  if (menuOpen.value && isPhone()) {
    await nextTick()
    menuClose.value?.focus({ preventScroll: true })
  }
}

// `restoreFocus` hands focus back to the toggle (close button, Escape)
function closeMenu(restoreFocus = false) {
  if (!menuOpen.value) return
  menuOpen.value = false
  if (restoreFocus) menuToggle.value?.focus({ preventScroll: true })
}

function handleClickOutside(event) {
  const menu = document.querySelector('.menu-wrapper')

  if (menu && !menu.contains(event.target)) {
    closeMenu()
  }
}

function handleKeydown(event) {
  if (event.key === 'Escape' && menuOpen.value) closeMenu(true)
}

// the page behind the phone drawer stays put (app.scss: html.menu-open)
watch(menuOpen, (open) => {
  document.documentElement.classList.toggle('menu-open', open)
  if (open) menuOpened.value = true
})

watch(() => route.fullPath, () => {
  closeMenu()
  toast.leavePage()
})

onMounted(() => {
  // the first page is ready: take away the loading screen of index.html
  document.getElementById('app-splash')?.remove()
  document.addEventListener('click', handleClickOutside)
  document.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  document.removeEventListener('click', handleClickOutside)
  document.removeEventListener('keydown', handleKeydown)
  document.documentElement.classList.remove('menu-open')
})

async function handleSignOut() {
  await auth.signOut()
  closeMenu()

  toast.show('已登出')
  router.push('/')
}
</script>

<style scoped>
@import 'src/css/mainlayout.scss';
</style>
