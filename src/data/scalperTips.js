// 檢舉黃牛: anyone signed in reports a scalper (/report); super admins and
// developers handle the tips (/super_admin/scalper-tips, 黃牛檢舉) and note
// down the ones they look into in 黃牛紀錄 (/super_admin/scalpers)

// Keep in sync with functions/lib/scalperTips.js
export const TIP_PLATFORMS = ['Instagram', 'Threads', 'Dcard', 'Facebook', 'LINE', 'Discord', '旋轉拍賣', '蝦皮', '當面', '其他']
export const TIP_LIMITS = {
  seller: 100,
  price: 100000,
  orderId: 40,
  serials: 20,
  description: 1000,
  links: 5,
  link: 500,
  photos: 6,
  reply: 300
}
export const MAX_TIPS_PER_DAY = 10
export const ORDER_ID_PATTERN = /^[A-Z0-9][A-Z0-9-]{3,39}$/

// Screenshots: saved to the council's Google Drive by submitScalperTip,
// shrunk in the browser first (src/utils/invoiceFiles.js); together they
// must fit one call (7 MB before base64)
export const MAX_TIP_PHOTO_BYTES = 7 * 1024 * 1024
export const TIP_PHOTO_ACCEPT = 'image/*'
export const TIP_DRIVE_OWNER = 'ckhssc@gl.ck.tp.edu.tw'
export const TIP_FOLDER_NAME = 'CK Party Night 黃牛檢舉'

// Keep in sync with firestore.rules (scalperTips). The reporter sees the
// status and the reply on /report.
export const TIP_STATUSES = ['new', 'reviewing', 'confirmed', 'dismissed']
export const TIP_STATUS_LABELS = {
  new: '待處理',
  reviewing: '處理中',
  confirmed: '確認黃牛',
  dismissed: '不成立'
}
// still to be dealt with
export const OPEN_TIP_STATUSES = ['new', 'reviewing']

export const TIP_STEPS = [
  '選擇在哪裡看到，留下賣家的帳號或名稱和開價',
  '附上貼文連結或對話截圖，至少一項',
  '知道訂單編號或票號的話一起填，不知道也沒關係',
  '總副召查核後，處理進度和回覆會顯示在「我的檢舉」'
]

// 黃牛紀錄's screenshots: put in the same Drive by addScalperReportPhotos
// (functions/lib/scalperReports.js), each year in its own folder. Keep in
// sync with that file; those added at once must fit one call.
export const MAX_REPORT_PHOTOS = 10
export const MAX_REPORT_PHOTO_BYTES = 7 * 1024 * 1024
export const REPORT_FOLDER_NAME = 'CK Party Night 黃牛紀錄'
