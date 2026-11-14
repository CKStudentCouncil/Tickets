// order.emailStatus for people to read. Their own module so that public pages
// using them (src/utils/invalidOrders.js, src/pages/OfficerPage.vue) don't
// load the staff order search and backup (src/utils/orderSearch.js,
// src/utils/orderBackup.js), which re-export them.

// as shown in the 確認信 column and the 公關票 lists
export const EMAIL_STATUS = {
  sent: '郵件服務已接受',
  accepted: '郵件服務已接受',
  retry: '等待重試',
  queued: '已排入寄送佇列',
  sending: '寄送中',
  uncertain: '寄送結果待查',
  failed: '寄送失敗',
  pending: '尚未寄出',
  skipped: '無 Email'
}

// 確認信 choices of the admin filter, each a set of order.emailStatus values
export const EMAIL_STATUS_GROUPS = {
  failed: ['failed'],
  pending: ['pending', 'queued', 'sending', 'retry'],
  uncertain: ['uncertain'],
  accepted: ['accepted', 'sent']
}
