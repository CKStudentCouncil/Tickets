// 購票收據 of an order, printed or downloaded as a PDF, the same for buyers
// (src/pages/OrderDetailPage.vue) and staff (src/pages/AdminOrderDetailPage.vue)
import { EVENT_DATE_LONG, EVENT_VENUE } from 'src/config/app'
import { formatDateTime } from 'src/utils/datetime'
import { downloadElementAsPdf } from 'src/utils/pdf'
import { escapeHtml } from 'src/utils/text'

// Styles for the plain receipt used by both the print window and the PDF,
// all scoped to .receipt-doc
export const RECEIPT_STYLES = `
  .receipt-doc,
  .receipt-doc * {
    box-sizing: border-box;
  }

  .receipt-doc {
    width: 100%;
    max-width: 760px;
    margin: 0 auto;
    background: #fff;
    color: #111;
    font-family:
      Arial,
      "Noto Sans TC",
      sans-serif;
    line-height: 1.4;
  }

  /* the PDF copy sits on the site page, so undo Quasar's heading type */
  .receipt-doc h1,
  .receipt-doc h2 {
    font-weight: 700;
    line-height: 1.3;
    letter-spacing: normal;
  }

  .receipt-doc .head {
    display: flex;
    justify-content: space-between;
    gap: 24px;
    padding-bottom: 24px;
    border-bottom: 2px solid #111;
  }

  .receipt-doc .eyebrow {
    margin-bottom: 8px;
    font-size: 11px;
    letter-spacing: .16em;
    text-transform: uppercase;
  }

  .receipt-doc h1 {
    margin: 0;
    font-size: 28px;
  }

  .receipt-doc .order-id {
    text-align: right;
    font-size: 12px;
    color: #555;
  }

  .receipt-doc .section {
    padding: 24px 0;
    border-bottom: 1px solid #ccc;
  }

  .receipt-doc .section h2 {
    margin: 0 0 16px;
    font-size: 15px;
  }

  .receipt-doc .info {
    display: grid;
    grid-template-columns: 120px 1fr;
    gap: 8px 16px;
    font-size: 13px;
  }

  .receipt-doc .info .label {
    color: #666;
  }

  .receipt-doc table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .receipt-doc th,
  .receipt-doc td {
    padding: 10px 0;
    border-bottom: 1px solid #ddd;
    text-align: left;
  }

  .receipt-doc th {
    font-size: 11px;
    color: #666;
  }

  .receipt-doc .center {
    text-align: center;
  }

  .receipt-doc .right {
    text-align: right;
  }

  .receipt-doc .sub {
    margin-top: 4px;
    color: #666;
    font-size: 11px;
  }

  .receipt-doc .total {
    display: flex;
    justify-content: space-between;
    padding-top: 18px;
    font-size: 18px;
    font-weight: 700;
  }

  .receipt-doc .note {
    margin-top: 24px;
    padding: 16px;
    background: #f5f5f5;
    font-size: 11px;
    line-height: 1.7;
  }

  .receipt-doc .footer {
    display: flex;
    justify-content: space-between;
    margin-top: 32px;
    padding-top: 14px;
    border-top: 1px solid #111;
    font-size: 10px;
    color: #666;
  }
`

// the receipt of `currentOrder` as an HTML fragment, styled by RECEIPT_STYLES
export function receiptMarkup(currentOrder) {
  if (!currentOrder) {
    return ''
  }

  const items = (
    currentOrder.items || []
  )
    .map((item) => {
      const quantity =
        Number(item.quantity || 0)

      const price =
        Number(item.price || 0)

      const subtotal =
        quantity * price

      return `
        <tr>
          <td>
            ${escapeHtml(item.name)}
          </td>

          <td class="center">
            ${quantity}
          </td>

          <td class="right">
            NT$ ${subtotal.toLocaleString()}
          </td>
        </tr>
      `
    })
    .join('')

  const total = Number(currentOrder.finalTotal || 0)
  const buyerName = currentOrder.customerName || '—'
  const email = currentOrder.customerEmail || '—'
  const phone = currentOrder.customerPhone || '—'

  return `
  <div class="receipt-doc">
    <div class="head">
      <div>
        <div class="eyebrow">
          CK PARTY NIGHT
        </div>

        <h1>購票收據</h1>
      </div>

      <div class="order-id">
        <div>訂單編號</div>

        <strong>
          ${escapeHtml(
            currentOrder.id
          )}
        </strong>
      </div>
    </div>

    <div class="section">
      <h2>購票資訊</h2>

      <div class="info">
        <div class="label">購票人</div>
        <div>
          ${escapeHtml(buyerName)}
        </div>

        <div class="label">Email</div>
        <div>
          ${escapeHtml(email)}
        </div>

        <div class="label">聯絡電話</div>
        <div>
          ${escapeHtml(phone)}
        </div>

        <div class="label">學校</div>
        <div>
          ${escapeHtml(currentOrder.school || '—')}
        </div>
${
  currentOrder.class
    ? `
        <div class="label">班級 / 座號</div>
        <div>
          ${escapeHtml(currentOrder.class)} / ${escapeHtml(currentOrder.number || '—')}
        </div>
`
    : ''
}${
  currentOrder.office
    ? `
        <div class="label">辦公室</div>
        <div>
          ${escapeHtml(currentOrder.office)}
        </div>
`
    : ''
}
        <div class="label">建立時間</div>
        <div>
          ${escapeHtml(
            formatDateTime(
              currentOrder.createdAt
            )
          )}
        </div>

        <div class="label">領票狀態</div>
        <div>
          ${
            currentOrder.delivered
              ? '已領票'
              : '未領票'
          }
        </div>
      </div>
    </div>

    <div class="section">
      <h2>票券明細</h2>

      <table>
        <thead>
          <tr>
            <th>票券</th>
            <th class="center">
              數量
            </th>
            <th class="right">
              小計
            </th>
          </tr>
        </thead>

        <tbody>
          ${items}
        </tbody>
      </table>

      <div class="total">
        <span>應付總額</span>

        <span>
          NT$ ${total.toLocaleString()}
        </span>
      </div>
    </div>

    <div class="section">
      <h2>活動資訊</h2>

      <div class="info">
        <div class="label">活動</div>
        <div>CK PARTY NIGHT</div>

        <div class="label">日期</div>
        <div>${EVENT_DATE_LONG}</div>

        <div class="label">地點</div>
        <div>${EVENT_VENUE}</div>
      </div>
    </div>

    <div class="note">
      請依主辦單位公告之方式及時間辦理領票。
      入場時請依現場工作人員指示出示相關購票資訊。
    </div>

    <div class="footer">
      <span>
        臺北市立建國高級中學班聯會
      </span>

      <span>
        CK PARTY NIGHT 2026
      </span>
    </div>
  </div>
`
}

// a whole page for the print window
export function receiptHtml(order) {
  return `
<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<title>CK PARTY NIGHT 購票收據</title>

<style>
  body {
    margin: 0;
    padding: 40px;
    background: #fff;
  }

  @media print {
    body {
      padding: 0;
    }
  }

${RECEIPT_STYLES}</style>
</head>

<body>
${receiptMarkup(order)}</body>
</html>
  `
}

// html2pdf renders a copy of this off-page element; every rule in
// RECEIPT_STYLES is scoped to .receipt-doc so nothing leaks onto the page
export async function downloadReceipt(order) {
  const element = document.createElement('div')
  element.innerHTML = `<style>${RECEIPT_STYLES}</style>${receiptMarkup(order)}`
  await downloadElementAsPdf(element, `CK-PARTY-NIGHT-${order.id}.pdf`)
}

// false when the browser blocked the print window
export function printReceipt(order) {
  const printWindow = window.open('', '_blank', 'width=900,height=900')
  if (!printWindow) return false

  printWindow.document.open()
  printWindow.document.write(receiptHtml(order))
  printWindow.document.close()
  printWindow.focus()
  setTimeout(() => {
    printWindow.print()
  }, 300)
  return true
}
