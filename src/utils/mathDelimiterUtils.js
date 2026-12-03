/**
 * Chuẩn hóa cặp dấu phân cách toán học ($...$, $$...$$, \(...\), \[...\]),
 * làm sạch các dấu $ lồng nhau hoặc bị rách.
 */
export function normalizeMathDelimiters(text) {
  if (!text) return '';
  let s = String(text);

  // 1. Chuẩn hóa \[ ... \] thành $$ ... $$ (block math)
  s = s.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => {
    const clean = inner.replace(/\$/g, '').trim();
    return '$$' + clean + '$$';
  });

  // 2. Chuẩn hóa \( ... \) thành $ ... $ (inline math)
  s = s.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => {
    const clean = inner.replace(/\$/g, '').trim();
    return '$' + clean + '$';
  });

  // 3. Khắc phục các lỗi lồng nhau dạng $\( ... \)$ hoặc $\[ ... \]$
  s = s.replace(/\$\\\(([\s\S]*?)\\\)\$/g, (_, inner) => '$' + inner.replace(/\$/g, '').trim() + '$');
  s = s.replace(/\$\$\\\[([\s\S]*?)\\\]\$\$/g, (_, inner) => '$$' + inner.replace(/\$/g, '').trim() + '$$');

  // 4. Dọn dẹp dấu $ thừa: 3 dấu $ trở lên -> tối đa $$
  s = s.replace(/\${3,}/g, () => '$$');

  // 5. Xóa các cặp $$ rỗng hoặc $ $ rỗng
  s = s.replace(/\$\$\s*\$\$/g, '');
  s = s.replace(/(^|[^\$])\$\s+\$([^\$]|$)/g, '$1$2');

  return s;
}
