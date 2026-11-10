import { renderEmail, intro, card, cardSection, cardNote, cardFooter, C, MONO } from './shared.js';

// 學校信箱驗證碼登入 (functions/lib/loginCodes.js): the 8-character code that
// signs a student in with their school email when their school blocks
// Google sign-in. `code` is capitals and digits; `minutes` how long it lasts.
export function generateLoginCodeHTML(code, minutes) {
  const digits = String(code).replace(/[^0-9A-Z]/g, '');

  const codeBlock = cardSection(
    `
          <p style="margin:0;font-family:${MONO};font-size:34px;font-weight:700;line-height:1.2;letter-spacing:.2em;color:${C.text};text-align:center;">
            ${digits}
          </p>`,
    { padding: '36px 32px' }
  );

  const content = `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;">
      <tr>
        <td style="padding:0;">
          ${intro({
            eyebrow: 'Sign-in code',
            heading: '登入驗證碼',
            lead: `請在建中舞會購票系統的登入頁輸入以下驗證碼，${minutes} 分鐘內有效`
          })}
        </td>
      </tr>
      <tr>
        <td style="padding:32px 0 0;">
          ${card(
            codeBlock +
              cardNote('驗證碼只能使用一次，請勿提供給任何人，班聯會不會向您索取驗證碼。若您沒有要登入，請忽略這封信，您的帳號不會有任何變動') +
              cardFooter()
          )}
        </td>
      </tr>
    </table>`;

  return renderEmail({
    title: '建中舞會購票系統登入驗證碼',
    preheader: `您的登入驗證碼是 ${digits}，${minutes} 分鐘內有效`,
    content
  });
}

export function generateLoginCodeText(code, minutes) {
  return [
    `您的建中舞會購票系統登入驗證碼是：${code}`,
    '',
    `請在登入頁輸入這組驗證碼，${minutes} 分鐘內有效，只能使用一次。`,
    '請勿提供給任何人，班聯會不會向您索取驗證碼。若您沒有要登入，請忽略這封信。',
    '',
    '臺北市立建國高級中學班聯會'
  ].join('\n');
}
