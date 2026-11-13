// 編輯購票資訊 (functions/lib/orderEdit.js, super admins): the details the
// buyer typed at checkout. Keep in sync with ORDER_DETAIL_FIELDS there
export const ORDER_DETAIL_FIELDS = ['customerName', 'customerPhone', 'customerBirthday', 'school', 'class', 'number', 'office']
export const ORDER_EDIT_NOTE_MAX = 500

export const ORDER_DETAIL_LABELS = {
  customerName: '姓名',
  customerPhone: '電話',
  customerBirthday: '生日',
  school: '學校 / 身分',
  class: '班級',
  number: '座號',
  office: '辦公室'
}

// what the order holds of each field, '' for none
export function orderDetailsOf(order) {
  return Object.fromEntries(ORDER_DETAIL_FIELDS.map((field) => [field, typeof order?.[field] === 'string' ? order[field] : '']))
}

// 公關票 and 路宣 keep their school, and have no class, seat or office
export function hasFixedSchool(order) {
  return order?.complimentary === true || order?.streetSale === true
}
