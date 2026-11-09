import { configure } from 'quasar/wrappers'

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
    }
  },

  devServer: {
    open: true
  },

  framework: {
    config: {},
    plugins: ['Notify']
  }
}))
