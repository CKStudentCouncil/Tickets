import { configure } from 'quasar/wrappers'
import staffChunks from './cloudflare/staffChunks.js'

export default configure(() => ({
  boot: ['firebase'],

  css: ['app.scss'],

  // no icon font: the site's icons are lucide-vue-next SVGs, so it doesn't
  // download Material Icons (~130 KB) for them
  extras: [],

  build: {
    target: {
      browser: ['es2022', 'firefox115', 'chrome115', 'safari14'],
      node: 'node20'
    },

    vueRouterMode: 'history',

    publicPath: '/',

    distDir: 'dist/spa',

    // Set by `yarn test:site`: use the local Firebase emulators
    env: {
      FIREBASE_EMULATORS: process.env.FIREBASE_EMULATORS === 'true' ? 'true' : ''
    },

    // staff pages' code goes under assets/admin/<rank>/, which the Cloudflare
    // Pages worker serves to staff only (cloudflare/_worker.js). Modules here
    // are imported lazily by public code, for staff of that rank only.
    extendViteConf(viteConf) {
      viteConf.plugins.push(staffChunks({ lazyModules: { 'src/stores/scanDesk.js': 1 } }))
    }
  },

  devServer: {
    open: true
  },

  framework: {
    // sets <html lang="zh-TW">: screen readers pick their voice by it, and
    // the default pack would say en-US
    lang: 'zh-TW',
    config: {},
    plugins: ['Notify']
  }
}))
