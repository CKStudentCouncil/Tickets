const routes = [
  {
    path: '/',
    component: () => import('layouts/MainLayout.vue'),
    children: [
      // meta.shop: hidden behind /comingsoon until the shop opens (router guard)
      {
        path: '',
        name: 'home',
        component: () => import('pages/HomePage.vue'),
        // shows before the sign-in state has loaded (router/index.js)
        meta: { shop: true, authOptional: true }
      },
      {
        path: 'survey',
        name: 'survey',
        component: () => import('pages/SurveyPage.vue')
      },
      // 舞會滿意度調查: answers only while super admins have this year's open, from
      // signed-in accounts (submitPartySurvey checks too)
      {
        path: 'party-survey',
        name: 'party-survey',
        component: () => import('pages/PartySurveyPage.vue'),
        meta: { requiresAuth: true }
      },
      // 檢舉黃牛: anyone signed in reports a scalper with links or
      // screenshots; open before the shop is (functions/lib/scalperTips.js)
      {
        path: 'report',
        name: 'scalper-tip',
        component: () => import('pages/ScalperTipPage.vue'),
        meta: { requiresAuth: true }
      },
      // 黃牛列表: how many 黃牛票 were caught, for everyone, signed in or
      // not; open before the shop is (functions/lib/scalperStats.js)
      {
        path: 'scalpers',
        name: 'scalper-stats',
        component: () => import('pages/ScalperStatsPage.vue')
      },
      // 領票確認: a buyer answers whether they have their tickets from the
      // email's links, without signing in (functions/lib/receiptChecks.js)
      {
        path: 'receipt/:key',
        name: 'receipt-check',
        component: () => import('pages/ReceiptCheckPage.vue'),
        meta: { noBuyGuide: true }
      },
      {
        path: 'policy',
        name: 'policy',
        component: () => import('pages/SalesPolicyPage.vue')
      },
      {
        path: 'product/:id',
        name: 'product',
        component: () => import('pages/ProductPage.vue'),
        meta: { shop: true }
      },
      // buyers see their orders only while signed in (firestore.rules)
      {
        path: 'order-success',
        name: 'order-success',
        component: () => import('pages/OrderSuccessPage.vue'),
        meta: { shop: true, requiresAuth: true }
      },
      {
        path: 'orders',
        name: 'orders',
        component: () => import('pages/OrdersPage.vue'),
        meta: { shop: true, requiresAuth: true }
      },
      {
        path: 'orders/:id',
        name: 'order-detail',
        component: () => import('pages/OrderDetailPage.vue'),
        meta: { shop: true, requiresAuth: true }
      },
      {
        // one Google sign-in for buyers and staff
        path: 'login',
        name: 'login',
        component: () => import('pages/LoginPage.vue')
      },
      {
        path: 'terms',
        name: 'terms',
        component: () => import('pages/TermsPage.vue')
      },
      {
        path: 'intro',
        name: 'intro',
        component: () => import('pages/IntroPage.vue')
      },
      {
        path: 'performer',
        name: 'performer',
        component: () => import('pages/PerformerPage.vue')
      },
      {
        path: 'about',
        name: 'about',
        component: () => import('pages/AboutPage.vue')
      },
      {
        // 學弟登記賣票; the page itself tells those not on the list
        path: 'sell',
        name: 'sell',
        component: () => import('pages/SellerPage.vue'),
        meta: { requiresAuth: true }
      },
      {
        // 公關票: officers (幹部) give out tickets from their quota; the page
        // itself tells those not on the list
        path: 'officer',
        name: 'officer',
        component: () => import('pages/OfficerPage.vue'),
        meta: { requiresAuth: true }
      },
      {
        // 公關票: a guest claims an officer's one-time invite link. Open
        // before the shop is.
        path: 'invite/:id',
        name: 'invite',
        component: () => import('pages/InvitePage.vue'),
        meta: { requiresAuth: true }
      },
      {
        // 公關票登記連結: one link for a group; each person signs up and gets
        // a ticket once a super admin approves and sends it. Open before the
        // shop is.
        path: 'join/:id',
        name: 'guest-signup',
        component: () => import('pages/GuestSignupPage.vue'),
        meta: { requiresAuth: true }
      },
      {
        // MCP 唯讀連線: an AI tool's sign-in, approved by a super admin or
        // developer (the page and mcpAuthorization check the role)
        path: 'mcp/authorize',
        name: 'mcp-authorize',
        component: () => import('pages/McpAuthorizePage.vue'),
        // the 購票教學 would cover the page a super admin came to approve on
        meta: { requiresAuth: true, noBuyGuide: true }
      },
      {
        path: 'comingsoon',
        name: 'comingsoon',
        component: () => import('pages/ComingSoonPage.vue')
      },
      {
        // where a page goes when its 截圖浮水印 was taken off or hidden
        // (src/composables/useWatermark.js); named so as not to say so
        path: 'error',
        name: 'page-error',
        component: () => import('pages/ErrorPage.vue')
      }
    ]
  },

  {
    path: '/admin',
    component: () => import('layouts/MainLayout.vue'),
    // children inherit this meta; the router guard requires manager or above
    meta: {
      isAdminSection: true
    },
    children: [
      {
        path: '',
        name: 'admin',
        component: () => import('pages/AdminPage.vue'),
        // its search and filters are in the query (useAdminOrders): changing
        // them must not open the page anew and read every order again
        meta: { keepOnQueryChange: true }
      },
      {
        path: 'management',
        name: 'management',
        component: () => import('pages/ManagementPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      },
      {
        path: 'intromanagement',
        name: 'intro-management',
        component: () => import('pages/IntroManagementPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      },
      {
        path: 'performer',
        name: 'performer-management',
        component: () => import('pages/PerformerManagementPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      },
      {
        // in-page camera scanner for ticket QR codes (no phone scanner app)
        path: 'scan',
        name: 'admin-scan',
        component: () => import('pages/ScanPage.vue')
      },
      {
        // 手機掃描、電腦處理: a computer shows a pairing QR code; a phone that
        // scans it on /admin/scan sends its scans here (src/stores/scanDesk.js)
        path: 'scan/desk',
        name: 'admin-scan-desk',
        component: () => import('pages/ScanDeskPage.vue')
      },
      {
        // 入場驗票: at the party's door, read each paper ticket's number,
        // see whose it is, and let it in once; 黃牛票 and tickets of
        // cancelled, invalid or unpaid orders are refused
        // (functions/lib/ticketEntries.js)
        path: 'entry',
        name: 'admin-entry',
        component: () => import('pages/EntryPage.vue')
      },
      {
        path: 'orders/:id',
        name: 'admin-order-detail',
        // door staff (managers) scan ticket QR codes into this page; buyers
        // see theirs on /orders/:id
        component: () => import('pages/AdminOrderDetailPage.vue')
      },
      {
        path: 'account',
        name: 'admin-account',
        component: () => import('pages/AccountPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      },
      {
        path: 'sellers',
        name: 'admin-sellers',
        component: () => import('pages/SellerAdminPage.vue'),
        meta: {
          requiresAdmin: true
        }
      },
      /*{
        // 路宣登記: tickets sold for cash on the street, handed over as paper
        // tickets at once; the totals are on /super_admin/street (路宣管理)
        path: 'street',
        name: 'admin-street',
        component: () => import('pages/StreetSalePage.vue'),
        meta: {
          requiresAdmin: true
        }
      },*/
      {
        // 違規、取消與退款 (super admins): cancel orders (one, several picked
        // together, 逾期 ones after their notices, or 同名同生日 ones), send
        // 無效訂單通知 to the 同名同生日, and mark refunds handed back
        // (functions/lib/orderCancel.js, invalidOrders.js)
        path: 'cancel',
        name: 'admin-cancel',
        component: () => import('pages/OrderCancelPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      },
      {
        // 報帳申請: admins claim back what they spent; super admins review
        // the claims on /super_admin/reimbursements (報帳管理)
        path: 'reimburse',
        name: 'admin-reimburse',
        component: () => import('pages/ReimbursePage.vue'),
        meta: {
          requiresAdmin: true
        }
      },
      {
        path: 'party-survey',
        name: 'admin-party-survey',
        component: () => import('pages/PartySurveyAdminPage.vue'),
        meta: {
          requiresSuperAdmin: true
        }
      }
    ]
  },

  {
    path: '/super_admin',
    component: () => import('layouts/MainLayout.vue'),
    // the router guard requires a super admin; firestore.rules guard the data
    meta: {
      isAdminSection: true,
      requiresSuperAdmin: true
    },
    children: [
      {
        path: '',
        redirect: { name: 'super-admin-analytics' }
      },
      {
        // live sales dashboard and the archived years (salesArchives)
        path: 'analytics',
        name: 'super-admin-analytics',
        component: () => import('pages/AnalyticsPage.vue')
      },
      {
        // 歷年資料: each year's archived orders, surveys, 報帳 and 學弟賣票, as
        // Excel, long after 清除所有訂單
        path: 'history',
        name: 'super-admin-history',
        component: () => import('pages/HistoryPage.vue')
      },
      {
        // 公關票: the officers and their quotas, and sends by name and email
        path: 'guests',
        name: 'super-admin-guests',
        component: () => import('pages/GuestAdminPage.vue')
      },
      {
        path: 'survey',
        name: 'super-admin-survey',
        component: () => import('pages/SurveyAdminPage.vue')
      },
      {
        // 報帳管理: review the claims and the party's profit (sales less
        // approved claims)
        path: 'reimbursements',
        name: 'super-admin-reimbursements',
        component: () => import('pages/ReimbursementAdminPage.vue')
      },
      {
        // 黃牛紀錄: notes on orders and paper ticket numbers suspected of
        // being resold; only notes, they never change an order
        path: 'scalpers',
        name: 'super-admin-scalpers',
        component: () => import('pages/ScalperPage.vue')
      },
      {
        // 黃牛檢舉: the tips sent from /report; their status and a reply
        // the reporter sees
        path: 'scalper-tips',
        name: 'super-admin-scalper-tips',
        component: () => import('pages/ScalperTipAdminPage.vue')
      },
      {
        // 同名同生日 (once 違規訂單查詢) is a tab of 違規、取消與退款
        path: 'same-person',
        redirect: { name: 'admin-cancel', query: { tab: 'same' } }
      },
      {
        // 截圖追查: read the 截圖浮水印 code from a leaked screenshot and
        // see whose it was; also who took it off or hid it
        path: 'trace',
        name: 'super-admin-trace',
        component: () => import('pages/TracePage.vue')
      },
      {
        // AI 資料連線: the MCP address, how to connect an AI tool, and
        // revoking this account's grants (functions/lib/mcp)
        path: 'mcp',
        name: 'super-admin-mcp',
        component: () => import('pages/McpPage.vue')
      },
      {
        // 票號清點: the paper tickets' number ranges against the numbers
        // recorded at the desk; which are still to be handed out, and which
        // were recorded twice or on the wrong orders
        path: 'serialstock',
        name: 'super-admin-serialstock',
        component: () => import('pages/SerialStockPage.vue')
      },
      {
        // 領票確認: email the buyers of orders not collected, or collected
        // without every ticket number, and read what they answered
        path: 'receipt-check',
        name: 'super-admin-receipt-check',
        component: () => import('pages/ReceiptCheckAdminPage.vue')
      }
      /*{
        // 路宣管理: every street sale and its totals, each seller's cash, and
        // opening it
        path: 'street',
        name: 'super-admin-street',
        component: () => import('pages/StreetSaleAdminPage.vue')
      }*/
    ]
  },

  {
    // old staff login address
    path: '/admin/login',
    redirect: (to) => ({ name: 'login', query: to.query })
  },

  {
    path: '/:catchAll(.*)*',
    redirect: '/'
  }
]

export default routes
