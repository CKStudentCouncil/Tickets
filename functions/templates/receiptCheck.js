import {
  escapeHtml,
  escapeHtmlPreserveBreaks,
  renderEmail,
  intro,
  card,
  cardSection,
  sectionHeading,
  detailList,
  cardNote,
  cardFooter,
  actions
} from './shared.js';
import { getReceiptUrl } from '../lib/constants.js';

// 領票確認 (lib/receiptChecks.js): one order's buyer is asked whether they
// have their paper tickets. Two links answer on /receipt/:key without
// signing in; 已領到 then asks for the ticket numbers and a photo.

export const receiptCheckSubject = (orderId) => `【建中舞會購票系統】領票狀況確認 - 票券編號：${orderId}`;

const REASON_TEXT = {
  undelivered:
    '系統目前顯示這筆訂單<strong>尚未領票</strong>。如果您其實已經拿到紙本票券，可能是現場人潮較多、登記時有所疏漏，還請您花幾秒鐘告訴我們，我們會盡快更正。',
  serials:
    '這筆訂單已完成領票，但系統中還沒有登記完整的<strong>紙本票號</strong>。登記票號能讓入場驗票更順利，也能在票券遺失或遭人冒用時保障您的權益。'
};

export function generateReceiptCheckHTML({ orderId, order = {}, key, reason, message = '' }) {
  const items = (Array.isArray(order.items) ? order.items : [])
    .filter((item) => Number(item?.quantity) > 0)
    .map((item) => `${escapeHtml(item.name)} × ${Number(item.quantity)}`)
    .join('<br>');
  const name = String(order.customerName || '').trim();
  const known = REASON_TEXT[reason] ? reason : 'undelivered';

  const details = cardSection(`
          ${sectionHeading('01', '訂單資訊')}
          ${detailList([
            ['票券編號', escapeHtml(orderId), { mono: true }],
            name ? ['購票人', escapeHtml(name)] : null,
            items ? ['票種', items] : null
          ].filter(Boolean))}`);

  const how = cardSection(`
          ${sectionHeading('02', '怎麼回覆')}
          ${detailList([
            ['已領到', '點選「我已經領到票」，再填上票券上的票號、拍一張票券照片，幫助我們核對'],
            ['還沒領到', '點選「我還沒領到票」，我們會再通知您領票的時間與地點'],
            ['不需登入', '按鈕連結專屬於這筆訂單，打開就能回覆，之後也能再修改']
          ])}`);

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
      <tr>
        <td style="padding:0;">
          ${intro({
            eyebrow: 'Ticket check',
            heading: '領票狀況確認',
            lead: `${name ? `${escapeHtml(name)} 您好：` : '親愛的購票者您好：'}<br>為了確保您的權益，我們想跟您確認這筆訂單的領票狀況。${REASON_TEXT[known]}`
          })}
        </td>
      </tr>
      <tr>
        <td style="padding:32px 0 0;">
          ${card(details + how + (message ? cardNote(escapeHtmlPreserveBreaks(message)) : '') + cardFooter())}
        </td>
      </tr>
      <tr>
        <td style="padding:40px 0 0;">
          ${actions(
            [
              { href: getReceiptUrl(key, 'received'), label: '我已經領到票' },
              { href: getReceiptUrl(key, 'not_received'), label: '我還沒領到票' }
            ],
            '回覆只需要幾秒鐘，非常感謝您的協助！如果您已經回覆過，可以忽略這封信。'
          )}
        </td>
      </tr>
    </table>`;

  return renderEmail({
    title: '領票狀況確認 - 2026 CK PARTY NIGHT',
    preheader: `為了確保您的權益，想跟您確認訂單 ${escapeHtml(orderId)} 的領票狀況，點一下就能回覆`,
    content
  });
}
