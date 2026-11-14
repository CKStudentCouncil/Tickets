// Python is loaded only when a super admin selects it. Keeping the runtime
// external avoids bundling the Pyodide distribution into the main app.
export const PYTHON_RUNTIME_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/pyodide.js'
export const PYTHON_RUNTIME_INDEX_URL = 'https://cdn.jsdelivr.net/pyodide/v0.27.2/full/'

export const DEFAULT_PYTHON_ORDER_SCRIPT = `# ── 程式搜尋（Python）──────────────────────────────
# 這段程式是函式內容，會對「目前篩選＋搜尋結果」的每筆訂單各跑一次。
#
# 參數
#   order
#     這筆訂單（dict）；時間欄位是 ISO 文字
#   ticket_types
#     票種設定（dict），格式是 {票種 id: {name, price, ...}}
#   print(...)
#     印到下方「輸出」區
#
# order 的常用欄位
#   id                     訂單編號
#   createdAt              建立時間（ISO 文字）
#   customerName / customerEmail / customerPhone
#   customerBirthday       民國 yyy/mm/dd
#   school / class / number / office
#   buyerType              "student" 學校帳號 | "public" 社會人士
#   studentDeclared        有沒有簽切結書
#   studentDeclaration     {name, school, studentId, reason}
#   items                  [{ticketTypeId, name, price, quantity}]
#   finalTotal             金額
#   paid / delivered       已付款 / 已領票
#   paymentUpdatedAt       付款更新時間（ISO 文字）
#   paymentUpdatedByName   付款更新者
#   deliveryUpdatedAt      領票更新時間（ISO 文字）
#   deliveryUpdatedByName  領票更新者
#   ticketSerials          紙本票號 [{stack, serials: [...]}]
#   emailStatus            確認信狀態
#   complimentary          公關票
#   streetSale             路宣
#   promoterName           路宣推廣人
#   samePersonOrderIds     同一人其他帳號的訂單編號
#
# 回傳
#   True / False
#     列出 / 不列出
#   字串
#     列出，並把字串顯示在那筆訂單上
#
# 注意
#   Python 搜尋目前只提供訂單資料，不提供 history()。
#   需要讀取訂單紀錄時，請切回 JavaScript；history() 會回傳由舊到新的紀錄。
#   每筆訂單的程式執行環境會重新使用這段函式內容，請從 order 開始判斷。

if order.get("delivered"):
    return False

names = [
    (ticket_types.get(item.get("ticketTypeId")) or {}).get("name", item.get("name", ""))
    for item in (order.get("items") or [])
]
print(order.get("id"), names)
return True
`
