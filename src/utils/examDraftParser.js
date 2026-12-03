// Tên file: src/utils/examDraftParser.js
import { normalizeMathDelimiters } from './mathDelimiterUtils.js';

const cleanLatexJunk = (text) => {
  if (!text) return text;
  const s = normalizeMathDelimiters(text);
  return s
    .replace(/\$\s*\\rightarrow\s*\$/g, '->')
    .replace(/\$\s*->\s*\$/g, '->')
    .replace(/\$\s*\\Rightarrow\s*\$/g, '=>')
    .replace(/\$\s*=>\s*\$/g, '=>')
    .replace(/\$\s*\\rightleftharpoons\s*\$/g, '<=>')
    .replace(/\$\s*\^\\circ C\s*\$/g, '°C')
    .replace(/\$\s*\\degree C\s*\$/g, '°C')
    .replace(/\$\s*t\^o\s*\$/g, 't°')
    .replace(/\$\s*t\^\\circ\s*\$/g, 't°')
    .replace(/\[cite_start\]/g, '')
    .replace(/\*\]/g, '')
    .replace(/\[cite_end\]/g, '');
};

const stripOuterMarkdown = (s) => {
  if (!s) return '';
  return s.replace(/^\s*(?:\*\*|__)\s*|\s*(?:\*\*|__)\s*$/g, '').trim();
};

const META_KEYWORD_RX = /(?:mức\s*độ|nhận\s*biết|thông\s*hiểu|vận\s*dụng|chủ\s*đề|đvkt|bài\b|giai\s*đoạn|trước\s*gk|sau\s*gk|nửa\s*đầu|nửa\s*sau|mã\s*năng\s*lực|mnl\b|chỉ\s*báo|kiến\s*thức|yccđ|điểm\b|0,\d+|1,\d+|\b(?:NT|TH|VD|CN|HH|VL|SH)\d+(?:\.\d+)?\b)/i;

function extractMetaInfo(metaStr) {
  const info = { maNangLuc: '', kienThuc: '', giaiDoan: '', mucDo: '' };
  if (!metaStr) return info;

  const mnMatch = metaStr.match(/(?:Mã năng lực|MNL|Chỉ báo)\s*[:=]\s*([A-Z]{1,4}\d+(?:\.\d+)?)/i)
    || metaStr.match(/\b((?:NT|TH|VD|HH|TD|CN|VL|SH)\d+(?:\.\d+)?)\b/);
  if (mnMatch) info.maNangLuc = mnMatch[1].trim();

  const ktMatch = metaStr.match(/Ki[eê]n\s*th[uứ]c\s*[:=]\s*([^,)\]]+)/i);
  if (ktMatch) {
    const v = ktMatch[1].trim();
    if (/h[ìi]nh/i.test(v)) info.kienThuc = 'hinh_hoc';
    else if (/[đd][ạa]i\s*s[ốo]/i.test(v)) info.kienThuc = 'dai_so';
  }

  if (/(?:trước\s*gk|nửa\s*đầu)/i.test(metaStr)) info.giaiDoan = 'dau';
  else if (/(?:sau\s*gk|nửa\s*sau)/i.test(metaStr)) info.giaiDoan = 'sau';

  if (/vận\s*dụng\s*cao/i.test(metaStr)) info.mucDo = 'Vận dụng cao';
  else if (/vận\s*dụng/i.test(metaStr)) info.mucDo = 'Vận dụng';
  else if (/thông\s*hiểu/i.test(metaStr)) info.mucDo = 'Thông hiểu';
  else if (/nhận\s*biết/i.test(metaStr)) info.mucDo = 'Nhận biết';

  return info;
}

/**
 * Nhận diện tiêu đề phần (Phần I / II / III / IV hoặc Phần A / B).
 * Trả về 1..4 nếu là dòng tiêu đề phần hợp lệ, ngược lại -1.
 */
export function detectLoaiFromLine(line) {
  if (!line || typeof line !== 'string') return -1;
  const stripped = line.replace(/[\*\_\#\[\]\(\)]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!stripped || stripped.length > 150) return -1;

  // Bỏ qua dòng bắt đầu bằng "Câu X..." hoặc ý "a)..."
  if (/^(?:[-*•]\s*)?câu\s*\d+\b/i.test(stripped)) return -1;
  if (/^(?:[-*•]\s*)?(?:ý\s+)?[a-d]\s*[\)\.:]/i.test(stripped)) return -1;

  // Chỉ nhận diện dòng có hình thức tiêu đề phần
  const looksLikeHeader = /^(?:[-=*•\s]*)(?:phần\b|loại\b|(?:iv|iii|ii|i|[1-4])\s*[.\):\-]|trắc\s*nghiệm\b|tự\s*luận\b|đúng\s*[\/.\-]?\s*sai\b|trả\s*lời\s*ngắn\b)/i.test(stripped);
  if (!looksLikeHeader) return -1;

  // Tiêu đề tổng "PHẦN A. TRẮC NGHIỆM KHÁCH QUAN" không tự ép sang loại 1 khi chưa vào I/II/III
  if (/^phần\s*a\b/.test(stripped) && !/(?:nhiều\s*(?:lựa\s*chọn|phương\s*án)|đúng\s*[\/.\-]?\s*sai|trả\s*lời\s*ngắn)/.test(stripped)) {
    return -1;
  }

  if (/(?:loại\s*4|phần\s*(?:iv|4|b)\b|^(?:iv|4)\s*[.\):\-]|tự\s*luận)/i.test(stripped)) return 4;
  if (/(?:loại\s*3|phần\s*(?:iii|3)\b|^(?:iii|3)\s*[.\):\-]|trả\s*lời\s*ngắn)/i.test(stripped)) return 3;
  if (/(?:loại\s*2|phần\s*(?:ii|2)\b|^(?:ii|2)\s*[.\):\-]|đúng\s*[\/.\-]?\s*sai)/i.test(stripped)) return 2;
  if (/(?:loại\s*1|phần\s*(?:i|1)\b|^(?:i|1)\s*[.\):\-]|nhiều\s*(?:lựa\s*chọn|phương\s*án)|trắc\s*nghiệm\s*nhiều)/i.test(stripped)) return 1;
  return -1;
}

/**
 * Tách một block câu hỏi thành { soCau, body, meta }.
 * Hỗ trợ đầy đủ cả header có "(Mức độ:..., Chủ đề:..., Mã năng lực:...):" lẫn header đơn giản "Câu 1:".
 */
function parseCauBlockHeader(blockText) {
  const m = blockText.match(/^\s*(?:#{1,4}\s*)?(?:\*\*|__)?Câu\s*(\d+)\b(?:\s*\*\*|\s*__)?/i);
  if (!m) return null;

  const soCau = m[1];
  let rest = blockText.slice(m[0].length);
  const meta = { maNangLuc: '', kienThuc: '', giaiDoan: '', mucDo: '' };

  const mergeMeta = (src) => {
    const parsed = extractMetaInfo(src);
    if (!meta.maNangLuc && parsed.maNangLuc) meta.maNangLuc = parsed.maNangLuc;
    if (!meta.kienThuc && parsed.kienThuc) meta.kienThuc = parsed.kienThuc;
    if (!meta.giaiDoan && parsed.giaiDoan) meta.giaiDoan = parsed.giaiDoan;
    if (!meta.mucDo && parsed.mucDo) meta.mucDo = parsed.mucDo;
  };

  // Vòng lặp bóc mọi ngoặc metadata đầu dòng (VD: (Mức độ: NB - Sau GK) [NT1]:)
  let guard = 0;
  while (guard < 4) {
    guard++;
    const bracketMatch = rest.match(/^\s*(?:\*\*|__)?\s*([\(\[][^)\]]+[\)\]])\s*(?:\*\*|__)?/);
    if (!bracketMatch) break;
    const inner = bracketMatch[1];
    if (!META_KEYWORD_RX.test(inner)) break;
    mergeMeta(inner);
    rest = rest.slice(bracketMatch[0].length);
  }

  // Bóc dấu hai chấm / dấu chấm / markdown bold còn sót sau "Câu N (...):"
  rest = rest.replace(/^\s*(?:\*\*|__)?\s*[:.\)\]]?\s*(?:\*\*|__)?\s*/, '');
  return { soCau, body: rest, meta };
}

const stripInlineMetaPrefix = (s) => {
  if (!s) return s;
  return s
    .replace(/^\s*(?:\*\*|__)?\s*[\(\[](?=[^)\]]*(?:mức\s*độ|mã\s*năng\s*lực|mnl|chỉ\s*báo|chủ\s*đề|đvkt|giai\s*đoạn|trước\s*gk|sau\s*gk|kiến\s*thức|điểm))[^)\]]*[\)\]]\s*(?:\*\*|__)?\s*[:.]?\s*/i, '')
    .trim();
};

const Y_MARKER = (letter) =>
  new RegExp(`(?:^|\\n)\\s*(?:\\*\\*|__)?(?:[\\*\\-\\+]\\s*)?(?:Ý\\s+|Câu\\s+)?(?:\\*\\*|__)?${letter}(?:\\)|\\.|:)\\s*(?:\\*\\*|__)?\\s*(?:[\\(\\[,]?\\s*(?:Mức độ|Mã năng lực|MNL|Chỉ báo|Giai đoạn)[^)\\]]*[\\)\\]]*\\s*[:.]?\\s*)?`, 'i');

const Y_LOOK = (letter) =>
  `(?:^|\\n)\\s*(?:\\*\\*|__)?(?:[\\*\\-\\+]\\s*)?(?:Ý\\s+|Câu\\s+)?(?:\\*\\*|__)?${letter}(?:\\)|\\.|:)`;

function extractY(p, letter, nextLetter) {
  const markerRx = Y_MARKER(letter);
  const markerMatch = p.match(markerRx);
  if (!markerMatch) return { content: '', maNangLuc: '' };

  const startIdx = p.search(markerRx) + markerMatch[0].length;
  const remaining = p.slice(startIdx);

  const answerBoundaryRx = /(?:^|\n|\s)\*\*\s*(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án|Trả lời|Hướng dẫn giải|Hướng dẫn chấm|Hướng dẫn|Giải thích)[^*]*\*\*|(?:^|\n)\s*(?:\*\*|__)?(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án|Trả lời|Hướng dẫn giải|Hướng dẫn chấm|Giải thích)\s*[:.)\]]?\s*(?:\*\*|__)?/i;

  let content;
  if (nextLetter) {
    const lookaheadRx = new RegExp(Y_LOOK(nextLetter), 'i');
    const endIdx = remaining.search(lookaheadRx);
    content = endIdx >= 0 ? remaining.slice(0, endIdx).trim() : remaining.trim();
  } else {
    const endIdx = remaining.search(answerBoundaryRx);
    content = endIdx >= 0 ? remaining.slice(0, endIdx).trim() : remaining.trim();
  }

  const answerIdx = content.search(answerBoundaryRx);
  if (answerIdx >= 0) content = content.slice(0, answerIdx).trim();

  let maNangLuc = '';
  const mnMatch = markerMatch[0].match(/(?:Mã năng lực|MNL|Chỉ báo)\s*[:=]\s*([^,)\]]+)/i)
    || markerMatch[0].match(/\b((?:NT|TH|VD|HH|TD|CN|VL|SH)\d+(?:\.\d+)?)\b/);
  if (mnMatch) maNangLuc = mnMatch[1].trim();

  return { content, maNangLuc };
}

function extractAnswerAndExplanation(body) {
  const dapAnInlineMatch = body.match(/(?:^|\n)[ \t]*(?:\*\*|__)?Đáp án(?:\s*đúng)?(?:[ \t]*[:.\)])?[ \t]*(?:\*\*|__)?[ \t]*[:.\)]?[ \t]*([^\n]*)/i);
  let dapAnDung = dapAnInlineMatch ? stripOuterMarkdown(dapAnInlineMatch[1]) : '';

  // Nếu dòng "Đáp án đúng:" trống và các dòng tiếp theo liệt kê a) Đúng, b) Sai...
  if (!dapAnDung && dapAnInlineMatch && dapAnInlineMatch.index !== undefined) {
    const tail = body.slice(dapAnInlineMatch.index + dapAnInlineMatch[0].length).split('\n');
    const tfParts = [];
    for (const ln of tail) {
      if (!ln.trim()) continue;
      const tfLine = ln.match(/^\s*(?:[-*•]\s*)?(?:\*\*|__)?(?:ý\s*)?([a-d])\s*[\)\.\-:]\s*(?:\*\*|__)?\s*(Đúng|Sai|Đ|S|True|False)\b/i);
      if (tfLine) {
        const val = /^(?:đúng|đ|true)$/i.test(tfLine[2]) ? 'Đ' : 'S';
        tfParts.push(`${tfLine[1].toLowerCase()}-${val}`);
      } else if (/^\s*(?:\*\*|__)?Giải thích/i.test(ln) || tfParts.length >= 4) {
        break;
      } else if (tfParts.length === 0) {
        dapAnDung = stripOuterMarkdown(ln.trim());
        break;
      }
    }
    if (tfParts.length > 0) dapAnDung = tfParts.join(', ');
  }

  // Fallback "Trả lời:" cho Trả lời ngắn
  if (!dapAnDung) {
    const tlMatch = body.match(/(?:^|\n)[ \t]*(?:\*\*|__)?Trả lời(?:\s*đúng)?(?:[ \t]*[:.\)])?[ \t]*(?:\*\*|__)?[ \t]*[:.\)]?[ \t]*([^\n]+)/i);
    if (tlMatch) dapAnDung = stripOuterMarkdown(tlMatch[1]);
  }

  const giaiThichMatch = body.match(/(?:^|\n)[ \t]*(?:\*\*|__)?Giải thích(?:[ \t]*[:.\)])?[ \t]*(?:\*\*|__)?[ \t]*[:.\)]?[ \t]*([\s\S]*)$/i);
  const giaiThich = giaiThichMatch ? giaiThichMatch[1].trim() : '';
  return { dapAnDung, giaiThich };
}

function parseLoai1Block(rawBlock) {
  const parsedHdr = parseCauBlockHeader(rawBlock);
  if (!parsedHdr) return [];
  const { soCau, body, meta } = parsedHdr;

  // Hỗ trợ cả lựa chọn xuống dòng VÀ lựa chọn trên cùng 1 dòng (cách nhau >= 2 khoảng trắng hoặc tab)
  const sepOpt = (letter) => `(?:(?:^|\\n)\\s*|[ \\t]{2,})(?:\\*\\*|__)?${letter}[.\\)]\\s*(?:\\*\\*|__)?`;
  const lookOpt = (letter) => `(?=(?:(?:^|\\n)\\s*|[ \\t]{2,})(?:\\*\\*|__)?${letter}[.\\)]\\s*)`;
  const lookAns = `(?=(?:^|\\n)\\s*(?:\\*\\*|__)?(?:Đáp án|Giải thích))`;

  const noiDungMatch = body.match(new RegExp(`^([\\s\\S]*?)${lookOpt('A')}`, 'i'));
  const noiDung = noiDungMatch ? noiDungMatch[1].trim() : body.trim();

  const dapAnA = body.match(new RegExp(`${sepOpt('A')}([\\s\\S]*?)${lookOpt('B')}`, 'i'))?.[1]?.trim() || '';
  const dapAnB = body.match(new RegExp(`${sepOpt('B')}([\\s\\S]*?)${lookOpt('C')}`, 'i'))?.[1]?.trim() || '';
  const dapAnC = body.match(new RegExp(`${sepOpt('C')}([\\s\\S]*?)${lookOpt('D')}`, 'i'))?.[1]?.trim() || '';
  const dapAnD = body.match(new RegExp(`${sepOpt('D')}([\\s\\S]*?)${lookAns}`, 'i'))?.[1]?.trim() || '';

  const { dapAnDung, giaiThich } = extractAnswerAndExplanation(body);

  if (!noiDung) return [];
  return [{
    loaiCauHoi: 1,
    soCau,
    noiDung,
    dapAnA,
    dapAnB,
    dapAnC,
    dapAnD,
    dapAnDung,
    giaiThich,
    maNangLuc: meta.maNangLuc,
    giaiDoan: meta.giaiDoan,
    mucDo: meta.mucDo,
  }];
}

function parseLoai2Block(rawBlock) {
  const parsedHdr = parseCauBlockHeader(rawBlock);
  if (!parsedHdr) return [];
  const { soCau, body, meta } = parsedHdr;

  let noiDung = '';
  const yAMarker = Y_MARKER('a');
  const yAStart = body.search(yAMarker);
  if (yAStart > 0) {
    noiDung = body.substring(0, yAStart).trim();
  }

  const extA = extractY(body, 'a', 'b');
  const extB = extractY(body, 'b', 'c');
  const extC = extractY(body, 'c', 'd');
  const extD = extractY(body, 'd', null);

  const allCodes = [meta.maNangLuc, extA.maNangLuc, extB.maNangLuc, extC.maNangLuc, extD.maNangLuc].filter(Boolean);
  const maNangLuc = allCodes[0] || '';

  const { dapAnDung, giaiThich } = extractAnswerAndExplanation(body);

  if (!(extA.content || extB.content || extC.content || extD.content)) return [];
  return [{
    loaiCauHoi: 2,
    soCau,
    noiDung,
    yA: extA.content,
    yB: extB.content,
    yC: extC.content,
    yD: extD.content,
    dapAnDung,
    giaiThich,
    maNangLuc,
    giaiDoan: meta.giaiDoan,
    mucDo: meta.mucDo,
  }];
}

function parseLoai3Block(rawBlock) {
  const parsedHdr = parseCauBlockHeader(rawBlock);
  if (!parsedHdr) return [];
  const { soCau, body, meta } = parsedHdr;

  const noiDungMatch = body.match(/^([\s\S]*?)(?=(?:^|\n)\s*(?:\*\*|__)?(?:Đáp án|Trả lời|Giải thích))/i);
  const noiDung = noiDungMatch ? noiDungMatch[1].trim() : body.trim();
  const { dapAnDung, giaiThich } = extractAnswerAndExplanation(body);

  if (!noiDung) return [];
  return [{
    loaiCauHoi: 3,
    soCau,
    noiDung,
    dapAnDung,
    giaiThich,
    maNangLuc: meta.maNangLuc,
    giaiDoan: meta.giaiDoan,
    mucDo: meta.mucDo,
  }];
}

function parseLoai4Block(rawBlock) {
  const parsedHdr = parseCauBlockHeader(rawBlock);
  if (!parsedHdr) return [];
  const { soCau, body, meta } = parsedHdr;

  const calcDiem = (block) => {
    if (!block) return '';
    let total = 0;
    block.split('\n').forEach(line => {
      const pm = line.match(/\|\|\s*([0-9.,]+)/);
      if (pm) { total += parseFloat(pm[1].replace(',', '.')) || 0; return; }
      const pa = line.match(/\(([0-9.,]+)\s*(?:điểm|đ)?\)\s*$/);
      if (pa) total += parseFloat(pa[1].replace(',', '.')) || 0;
    });
    return total > 0 ? (Math.round(total * 100) / 100).toString() : '';
  };

  const answerBdRx = /(?:^|\n)\s*(?:\*\*|__)?(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án(?:\s+ý\s+[a-c])?|Hướng dẫn giải|Hướng dẫn chấm)(?:\*\*|__)?\s*[:.\)]\s*(?:\*\*|__)?\s*/i;
  const giaiThichRx = /(?:^|\n)\s*(?:\*\*|__)?Giải thích(?:\*\*|__)?\s*[:.\)]\s*(?:\*\*|__)?\s*([\s\S]*)$/i;

  const yRx = /(?:^|\n)[ \t]*(?:\*\*|__)?(?:Ý\s+)?([a-cA-C])[):.][ \t]*/gi;
  const ySegments = [];
  let sm, lastEnd = 0, lastLabel = null;
  let firstYIndex = -1;
  while ((sm = yRx.exec(body)) !== null) {
    if (firstYIndex === -1) firstYIndex = sm.index;
    if (lastLabel !== null) {
      ySegments.push({ label: lastLabel, content: body.substring(lastEnd, sm.index) });
    }
    lastLabel = sm[1];
    lastEnd = sm.index + sm[0].length;
  }
  if (lastLabel !== null) ySegments.push({ label: lastLabel, content: body.substring(lastEnd) });

  let maNangLuc = meta.maNangLuc;
  if (!maNangLuc) {
    const mnMatch = body.match(/(?:Mã năng lực|MNL|Chỉ báo)\s*[:=]\s*([^,)\]]+)/i);
    if (mnMatch) maNangLuc = mnMatch[1].trim();
  }

  if (ySegments.length >= 2) {
    const multiYIntro = firstYIndex > 0 ? stripInlineMetaPrefix(body.substring(0, firstYIndex).trim()) : '';
    const result = {
      loaiCauHoi: 4,
      soCau,
      noiDung: multiYIntro,
      kienThuc: meta.kienThuc,
      maNangLuc,
      giaiDoan: meta.giaiDoan,
      mucDo: meta.mucDo,
    };
    let totalDiem = 0;
    let giaiThich = '';

    ySegments.forEach(({ label, content }) => {
      const L = label.toUpperCase();
      const gtMatch = content.match(giaiThichRx);
      if (gtMatch && !giaiThich) giaiThich = gtMatch[1].trim();
      const cleanContent = gtMatch ? content.substring(0, content.search(giaiThichRx)).trim() : content.trim();

      const bdIdx = cleanContent.search(answerBdRx);
      let yNoiDung = bdIdx >= 0 ? cleanContent.substring(0, bdIdx).trim() : cleanContent;
      const yAnswerPart = bdIdx >= 0 ? cleanContent.substring(bdIdx).trim() : '';

      const yDapAn = yAnswerPart.replace(/^\s*(?:\*\*|__)?(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án(?:\s+ý\s+[a-c])?|Hướng dẫn giải|Hướng dẫn chấm)\s*(?:[:.\)])?(?:\*\*|__)?\s*(?:[:.\)])?\s*/i, '').trim();

      yNoiDung = stripInlineMetaPrefix(yNoiDung);
      const yDiem = calcDiem(yDapAn);
      totalDiem += parseFloat(yDiem) || 0;

      result[`y${L}`] = yNoiDung;
      result[`dapAn${L}`] = yDapAn;
      result[`diem${L}`] = yDiem;
    });

    result.diem = totalDiem > 0 ? (Math.round(totalDiem * 100) / 100).toString() : '';
    result.giaiThich = giaiThich;
    return result.yA ? [result] : [];
  }

  const boundaryIndex = body.search(answerBdRx);
  let noiDung = boundaryIndex >= 0 ? body.substring(0, boundaryIndex).trim() : body.trim();
  const answerPart = boundaryIndex >= 0 ? body.substring(boundaryIndex).trim() : '';
  noiDung = stripInlineMetaPrefix(noiDung);

  let dapAn = answerPart.replace(/^\s*(?:\*\*|__)?(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án(?:\s+ý\s+[a-c])?|Hướng dẫn giải|Hướng dẫn chấm)\s*(?:[:.\)])?(?:\*\*|__)?\s*(?:[:.\)])?\s*/i, '').trim();
  const gtIdx2 = dapAn.search(/(?:^|\n)\s*(?:\*\*|__)?Giải thích\s*(?:[:.\)])?(?:\*\*|__)?\s*[:.\)]?/i);
  if (gtIdx2 >= 0) dapAn = dapAn.substring(0, gtIdx2).trim();
  const diem = calcDiem(dapAn);
  const gtMatch2 = answerPart.match(giaiThichRx) || body.match(giaiThichRx);
  const giaiThich = gtMatch2 ? gtMatch2[1].trim() : '';

  if (!noiDung) return [];
  return [{
    loaiCauHoi: 4,
    soCau,
    noiDung,
    dapAn: dapAn || answerPart,
    diem,
    giaiThich,
    kienThuc: meta.kienThuc,
    maNangLuc,
    giaiDoan: meta.giaiDoan,
    mucDo: meta.mucDo,
  }];
}

// =============================================================================
// HÀM BÓC TÁCH ĐỀ THI NHÁP: parseExamDraft(rawText)
// =============================================================================
export function parseExamDraft(rawText) {
  const results = [];
  try {
    if (!rawText || typeof rawText !== 'string' || rawText.trim() === '') {
      return results;
    }

    const text = cleanLatexJunk(rawText);
    const lines = text.split('\n');
    const cauRegex = /^\s*(?:#{1,4}\s*)?(?:\*\*|__)?Câu\s*(\d+)\b/i;

    let currentLoai = 1;
    const blocks = [];
    let currentBlock = null;

    for (const line of lines) {
      const detectedLoai = detectLoaiFromLine(line);
      if (detectedLoai > 0) {
        currentLoai = detectedLoai;
        continue;
      }

      const cauMatch = line.match(cauRegex);
      if (cauMatch) {
        if (currentBlock) blocks.push(currentBlock);
        currentBlock = { loai: currentLoai, soCau: cauMatch[1], lines: [line] };
        continue;
      }

      if (currentBlock) currentBlock.lines.push(line);
    }

    if (currentBlock) blocks.push(currentBlock);

    for (const block of blocks) {
      const blockText = block.lines.join('\n');
      let loai = block.loai;

      const hasTFAnswerA = /(?:^|\n|\s)(?:ý\s+)?a\s*[-:)\.]\s*(?:Đ|S|True|False|Đúng|Sai)(?:\s|,|\.|;|\||$)/i.test(blockText);
      const hasTFAnswerB = /(?:^|\n|\s)(?:ý\s+)?b\s*[-:)\.]\s*(?:Đ|S|True|False|Đúng|Sai)(?:\s|,|\.|;|\||$)/i.test(blockText);
      if (loai === 1 && hasTFAnswerA && hasTFAnswerB) {
        loai = 2;
      }

      try {
        let parsed = [];
        if (loai === 1) parsed = parseLoai1Block(blockText);
        else if (loai === 2) parsed = parseLoai2Block(blockText);
        else if (loai === 3) parsed = parseLoai3Block(blockText);
        else if (loai === 4) parsed = parseLoai4Block(blockText);

        if (parsed.length > 0) {
          results.push(...parsed);
        } else {
          const hasABCD = /(?:^|\n|[ \t]{2,})\s*(?:\*\*|__)?A[.)]\s*/i.test(blockText)
            && /(?:^|\n|[ \t]{2,})\s*(?:\*\*|__)?B[.)]\s*/i.test(blockText);
          const hasAbcd = extractY(blockText, 'a', 'b').content && extractY(blockText, 'b', 'c').content;
          const hasDiem = /\|\|\s*[0-9.,]+/.test(blockText);

          if (loai !== 1 && hasABCD) parsed = parseLoai1Block(blockText);
          else if (loai !== 4 && hasDiem) parsed = parseLoai4Block(blockText);
          else if (loai !== 2 && hasAbcd) parsed = parseLoai2Block(blockText);

          if (parsed.length > 0) {
            parsed.forEach(q => { q.loaiCauHoi = loai; });
            results.push(...parsed);
          }
        }
      } catch (e) {
        console.error('[parseExamDraft] Lỗi parse Câu ' + block.soCau + ' (Loại ' + loai + '):', e);
      }
    }
  } catch (error) {
    console.error('parseExamDraft: Lỗi khi bóc tách đề thi ->', error);
  }
  return results;
}

export function cleanYContent(text) {
  if (!text) return text;
  const inlineRx = /\s*\*\*\s*(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án|Trả lời|Hướng dẫn giải|Hướng dẫn chấm|Hướng dẫn|Giải thích)/i;
  const newlineRx = /\n\s*(?:\*\*|__)?(?:Đáp án đúng và biểu điểm|Đáp án đúng|Đáp án|Trả lời|Hướng dẫn giải|Hướng dẫn chấm|Giải thích)\s*[:.)\]]?\s*(?:\*\*|__)?/i;
  const idx1 = text.search(inlineRx);
  const idx2 = text.search(newlineRx);
  let cutIdx = -1;
  if (idx1 >= 0 && idx2 >= 0) cutIdx = Math.min(idx1, idx2);
  else if (idx1 >= 0) cutIdx = idx1;
  else if (idx2 >= 0) cutIdx = idx2;
  return cutIdx >= 0 ? text.slice(0, cutIdx).trim() : text;
}

export function mapTL4Draft(q) {
  const isMulti = Boolean(q.yB);
  return {
    loaiCauHoi: 4,
    noiDung: q.noiDung || '',
    yA: isMulti ? (q.yA || '') : (q.noiDung || q.yA || ''),
    dapAnA: isMulti ? (q.dapAnA || '') : (q.dapAn || q.dapAnA || ''),
    diemA: isMulti ? (q.diemA || '') : (q.diem || q.diemA || ''),
    yB: q.yB || '',
    dapAnB: q.dapAnB || '',
    diemB: q.diemB || '',
    yC: q.yC || '',
    dapAnC: q.dapAnC || '',
    diemC: q.diemC || '',
    giaiThich: q.giaiThich || '',
    kienThuc: q.kienThuc || '',
  };
}

/**
 * Bóc tách phản hồi YCCĐ từ AI thành từng khối theo ĐVKT, ưu tiên khớp tên bài học
 * trước khi fallback theo số thứ tự (tránh lệch bài khi một số ĐVKT có 0 câu hỏi).
 */
export function parseYccdBlocksForTopic(rawText, dvList = []) {
  const result = new Map();
  if (!rawText || typeof rawText !== 'string' || !Array.isArray(dvList) || dvList.length === 0) {
    return result;
  }

  const normalizeTitle = (s) => (s || '')
    .toLowerCase()
    .replace(/[\*_:#\[\]]+/g, ' ')
    .replace(/\((?:trước|sau)\s*(?:giữa\s*kì|gk)[^)]*\)/gi, ' ')
    .replace(/^bài\s*\d+\s*[:.\-]?\s*/i, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const lines = rawText.split('\n');
  const parsedBlocks = [];
  let curBlock = null;
  const hdrRx = /^\s*(?:#{1,4}\s*)?(?:[-*•]\s*)?(?:\*\*|__)?(\d+)(?:\.|\)|:)?(?:\*\*|__)?\s+(.*)$/;

  for (const line of lines) {
    const m = line.match(hdrRx);
    if (m) {
      if (curBlock) parsedBlocks.push(curBlock);
      curBlock = {
        num: parseInt(m[1], 10),
        titleNorm: normalizeTitle(m[2]),
        lines: [],
      };
    } else if (curBlock && line.trim() !== '') {
      // Bỏ qua dòng lặp lại nhãn giai đoạn từ prompt (nếu AI vô tình chép lại)
      if (/^\s*[-*•]?\s*Giai đoạn kiến thức\s*:/i.test(line)) continue;
      curBlock.lines.push(line.trim());
    }
  }
  if (curBlock) parsedBlocks.push(curBlock);

  const usedIndices = new Set();
  const dvNorms = dvList.map(dv => normalizeTitle(dv.noiDung));

  parsedBlocks.forEach((blk) => {
    if (blk.lines.length === 0) return;
    let matchedIdx = -1;

    // 1. Ưu tiên khớp tiêu đề bài học
    if (blk.titleNorm.length >= 3) {
      matchedIdx = dvNorms.findIndex((dn, idx) =>
        !usedIndices.has(idx) && dn.length >= 3 && (blk.titleNorm.includes(dn) || dn.includes(blk.titleNorm))
      );
    }

    // 2. Fallback theo số thứ tự (1-indexed)
    if (matchedIdx === -1 && blk.num >= 1 && blk.num <= dvList.length) {
      const idxByNum = blk.num - 1;
      if (!usedIndices.has(idxByNum)) matchedIdx = idxByNum;
    }

    if (matchedIdx !== -1) {
      usedIndices.add(matchedIdx);
      result.set(matchedIdx, blk.lines);
    }
  });

  return result;
}

