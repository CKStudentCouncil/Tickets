import { defineRouter } from '#q-app/wrappers'
import {
  createRouter,
  createMemoryHistory,
  createWebHistory,
  createWebHashHistory
} from 'vue-router'
import routes from './routes'
import { useAuthStore } from 'src/stores/auth'
import { useShopStore } from 'src/stores/shop'
import { safeRedirect } from 'src/utils/redirect'
import { prefetchStorefront } from 'src/services/ticketTypeService'
import { SHOP_ALWAYS_OPEN } from 'src/config/app'
import { ensureStaffSession, hasStaffSession } from 'src/services/staffSession'
import { startServerClock } from 'src/utils/serverClock'

export default defineRouter(function () {
  const createHistory = process.env.SERVER
    ? createMemoryHistory
    : process.env.VUE_ROUTER_MODE === 'history'
      ? createWebHistory
      : createWebHashHistory

  const Router = createRouter({
    scrollBehavior: () => ({ left: 0, top: 0 }),
    routes,
    history: createHistory(process.env.VUE_ROUTER_BASE)
  })

  Router.beforeEach(async (to) => {
    const authStore = useAuthStore()
    const shopStore = useShopStore()

    // Download the page (and ask for the home page's tickets) while the
    // checks below wait on Firestore, not after them. A lazy route component
    // is a function returning import(), and the router's own call later
    // gets the module already downloaded. A staff page's code is served only
    // with the staff cookie (src/services/staffSession.js), so it waits for
    // the checks unless that is already set.
    const prefetch = !to.meta.isAdminSection || hasStaffSession()
    for (const record of prefetch ? to.matched : []) {
      const component = record.components?.default
      if (typeof component === 'function') {
        const loading = component()
        if (typeof loading?.catch === 'function') loading.catch(() => {})
      }
    }
    if (to.name === 'home') prefetchStorefront()

    // The sign-in state loads in the background. The home page needs it only
    // to let staff past a closed shop, so while the shop is open for sure it
    // shows at once (MainLayout.vue doesn't wait for it either).
    const authReady = authStore.init()
    // Sale windows go by the server's clock, not the device's. The home page
    // shows at once and corrects itself when the time arrives; the other
    // shop pages wait for it (a moment at most) alongside the sign-in state,
    // so the order form never shows early or late on a device with a wrong
    // clock.
    const clockReady = startServerClock()
    if (to.meta.authOptional && SHOP_ALWAYS_OPEN) return true

    // load the opening time while the sign-in state resolves, not after
    if (to.meta.shop && !SHOP_ALWAYS_OPEN) shopStore.init()
    await Promise.all([authReady, to.meta.shop ? clockReady : null])

    if (to.meta.isAdminSection) {
      if (!authStore.isLoggedIn) {
        return { name: 'login', query: { redirect: to.fullPath } }
      }
      if (!authStore.isManager) {
        return { name: 'home' }
      }
    }

    if (to.meta.requiresAdmin && !authStore.isAdmin) {
      return { name: 'admin' }
    }

    if (to.meta.requiresSuperAdmin && !authStore.isSuperAdmin) {
      return { name: 'admin' }
    }

    if (to.meta.isAdminSection) await ensureStaffSession()

    // already signed in: go where the login was meant to lead
    if (to.name === 'login' && authStore.isLoggedIn) {
      return safeRedirect(to.query.redirect, authStore.isManager ? '/admin' : '/')
    }

    if (to.meta.shop && !SHOP_ALWAYS_OPEN && !authStore.isManager) {
      await shopStore.init()

      if (!shopStore.isOpen()) {
        // /comingsoon brings the visitor back here once the shop opens
        return { name: 'comingsoon', query: to.fullPath === '/' ? {} : { redirect: to.fullPath } }
      }
    }

    if (to.meta.requiresAuth && !authStore.isLoggedIn) {
      return { name: 'login', query: { redirect: to.fullPath } }
    }

    return true
  })

  // A page's code that fails to load (a staff page's without the staff
  // cookie, or an old file after a new deploy) loads once more with the
  // whole page, which sets the cookie again and gets the current files.
  Router.onError((error, to) => {
    const message = String(error?.message || error)
    if (!/dynamically imported module|Importing a module script failed|error loading dynamically/i.test(message)) return
    const key = `reloaded:${to.fullPath}`
    try {
      if (sessionStorage.getItem(key)) return
      sessionStorage.setItem(key, '1')
    } catch {
      return
    }
    window.location.assign(to.fullPath)
  })

  Router.afterEach((to, _from, failure) => {
    if (failure) return
    try {
      sessionStorage.removeItem(`reloaded:${to.fullPath}`)
    } catch {
      // nothing to clear
    }
  })

  return Router
})
