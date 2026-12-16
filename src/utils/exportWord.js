import { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell, WidthType, AlignmentType, VerticalAlign, PageOrientation, HeadingLevel, TableLayoutType, BorderStyle, ImageRun, TabStopType, TabStopPosition, UnderlineType } from 'docx';
import { saveAs } from 'file-saver';
import { useExamStore, getTuLuanCauCount, getTopicTuLuanDiem } from '../store/useExamStore';
import { getActiveLevelsForDv, formatLevelDisplayName, getDisplayYccdMap } from './specTableHelper';
import { suggestKhtnCode, normalizeKhtnCode, getRowKhtnCode, isKhtnCodeAllowedForLevel } from '../data/khtnCompetencyData';
import { parseMixedTextToRuns } from './latexToDocxMath';
import { resolveExamStructureFlags } from './examPromptHelper';

// ═══════════════════════════════════════════════════════════════════
// HELPER: Vẽ đồ thị trên Canvas → PNG bytes (CLIENT-SIDE, không cần backend)
// ═══════════════════════════════════════════════════════════════════
import { renderGraphToBytes } from './renderGraphToBytes';

// Alias để giữ tên hàm cũ — tất cả chỗ gọi fetchGraphImage không cần sửa
async function fetchGraphImage(hinhAnh) {
  return renderGraphToBytes(hinhAnh);
}

// Helper: Tạo Paragraph chèn ảnh graph vào Word
function createGraphParagraph(imageData) {
  return new Paragraph({
    alignment: AlignmentType.CENTER,
    spacing: { before: 120, after: 200 },
    children: [
      new ImageRun({
        data: imageData,
        transformation: { width: 400, height: 300 },
        type: 'png',
      })
    ]
  });
}

const createCell = (text, bold = false, align = AlignmentType.CENTER, rowSpan = 1, colSpan = 1, bgColor = "", mathMode = 'normal') => {
  // NV2_P3: Xóa hiển thị số "0" trong Bảng Ma Trận & Đặc Tả
  const displayValue = (text === 0 || text === '0' || text === 0.0) ? "" : text;
  const strVal = String(displayValue !== undefined && displayValue !== null ? displayValue : "");

  let childrenRuns = [];
  if (mathMode !== 'normal' && (strVal.includes('$') || strVal.includes('\\') || /[²³⁴₀₁₂₃₄₅₆₇₈₉\^_\+\-\*\/=]/.test(strVal))) {
    childrenRuns = parseMixedTextToRuns(strVal, 26, "Times New Roman", mathMode, bold);
  } else {
    childrenRuns = [new TextRun({ text: strVal, bold: bold, font: "Times New Roman", size: 26 })];
  }

  return new TableCell({
    rowSpan: rowSpan,
    columnSpan: colSpan,
    verticalAlign: VerticalAlign.CENTER,
    shading: bgColor ? { fill: bgColor } : undefined,
    children: [
      new Paragraph({
        alignment: align,
        children: childrenRuns,
      }),
    ],
  });
};

// KHAI BÁO BỘ VIỀN BẢNG CHUẨN ĐẸP (Giống hệt ảnh mẫu)
const standardBorders = {
  top: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
  bottom: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
  left: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
  right: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
  insideHorizontal: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
  insideVertical: { style: BorderStyle.SINGLE, size: 1, color: "000000" },
};

const noBorders = {
  top: { style: BorderStyle.NONE, size: 0, color: "auto" },
  bottom: { style: BorderStyle.NONE, size: 0, color: "auto" },
  left: { style: BorderStyle.NONE, size: 0, color: "auto" },
  right: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideHorizontal: { style: BorderStyle.NONE, size: 0, color: "auto" },
  insideVertical: { style: BorderStyle.NONE, size: 0, color: "auto" },
};

// =================================================================
// BỘ DỊCH THUẬT MARKDOWN CỦA AI SANG ĐỊNH DẠNG WORD CHUẨN
// =================================================================
const parseMarkdownToDocx = (text) => {
  const paragraphs = [];
  const lines = text.split('\n');

  lines.forEach(line => {
    if (line.trim() === '') {
      paragraphs.push(new Paragraph({ text: "", spacing: { after: 120 } }));
      return;
    }

    let isHeader = false;
    let cleanLine = line;

    if (cleanLine.startsWith('### ')) {
      isHeader = true; cleanLine = cleanLine.replace('### ', '');
    } else if (cleanLine.startsWith('## ')) {
      isHeader = true; cleanLine = cleanLine.replace('## ', '');
    } else if (cleanLine.startsWith('# ')) {
      isHeader = true; cleanLine = cleanLine.replace('# ', '');
    }

    const parts = cleanLine.split('**');
    const textRuns = parts.map((part, index) => {
      return new TextRun({
        text: part,
        bold: isHeader || index % 2 === 1,
        size: isHeader ? 28 : 28,
        font: "Times New Roman"
      });
    });

    paragraphs.push(new Paragraph({
      children: textRuns,
      alignment: isHeader ? AlignmentType.CENTER : AlignmentType.LEFT,
      spacing: { after: 120 }
    }));
  });

  return paragraphs;
};

// Helper: Đảm bảo text kết thúc bằng dấu chấm
const ensureDotDocx = (s) => {
    if (!s) return s;
    const t = s.trim();
    if (!t || t.endsWith('.') || t.endsWith('?') || t.endsWith('!')) return t;
    return t + '.';
};

// Helper: Đo độ dài text thuần để xác định PA ngắn/dài
const plainTextLenDocx = (s) => {
    if (!s) return 0;
    return String(s).replace(/\$[^$]*\$/g, 'X').trim().length;
};

// Helper: Clean PA text
const cleanPA = (v) => String(v || '').replace(/^\s*\*\s*/, '').replace(/\s*\*\s*$/, '').trim();

// Helper: Tạo paragraphs cho phương án với layout thông minh (4PA/2PA/1PA mỗi dòng)
const buildOptionParagraphs = (dapAnA, dapAnB, dapAnC, dapAnD, fontSize = 28, isCauTruc4213 = false, dapAnDung = null, showAnswerUnderline = true, mathMode = 'normal') => {
    const a = cleanPA(dapAnA), b = cleanPA(dapAnB), c = cleanPA(dapAnC), d = cleanPA(dapAnD);
    const da = ensureDotDocx(a), db = ensureDotDocx(b), dc = ensureDotDocx(c), dd = ensureDotDocx(d);
    const maxLen = Math.max(plainTextLenDocx(a), plainTextLenDocx(b), plainTextLenDocx(c), plainTextLenDocx(d));
    const paras = [];
    
    const isCorrect = (label) => isCauTruc4213 && showAnswerUnderline && dapAnDung && dapAnDung.toUpperCase().trim() === label;
    const getLabelOpts = (text, isBold, labelKey) => {
        const opts = { text, bold: isBold, size: fontSize, font: 'Times New Roman' };
        if (isCorrect(labelKey)) {
            opts.color = 'FF0000';
            opts.underline = { type: UnderlineType.SINGLE, color: 'FF0000' };
        }
        return opts;
    };

    const renderRunsForOpt = (text) => {
        if (!text) return [new TextRun({ text: '', size: fontSize, font: 'Times New Roman' })];
        if (mathMode !== 'normal') {
            return parseMixedTextToRuns(text, fontSize, 'Times New Roman', mathMode);
        }
        return [new TextRun({ text: text || '', size: fontSize, font: 'Times New Roman' })];
    };
    
    if (maxLen <= 15 && da && db && dc && dd) {
        // 4 PA trên 1 dòng
        paras.push(new Paragraph({
            tabStops: [{ type: TabStopType.LEFT, position: 3500 }, { type: TabStopType.LEFT, position: 7000 }, { type: TabStopType.LEFT, position: 10500 }],
            children: [
                new TextRun(getLabelOpts('A. ', true, 'A')),
                ...renderRunsForOpt(da),
                new TextRun({ text: '\t', size: fontSize }),
                new TextRun(getLabelOpts('B. ', true, 'B')),
                ...renderRunsForOpt(db),
                new TextRun({ text: '\t', size: fontSize }),
                new TextRun(getLabelOpts('C. ', true, 'C')),
                ...renderRunsForOpt(dc),
                new TextRun({ text: '\t', size: fontSize }),
                new TextRun(getLabelOpts('D. ', true, 'D')),
                ...renderRunsForOpt(dd),
            ],
            spacing: { after: 120 }
        }));
    } else if (maxLen <= 30 && da && db && dc && dd) {
        // 2 PA trên 1 dòng
        paras.push(new Paragraph({
            tabStops: [{ type: TabStopType.LEFT, position: 7000 }],
            children: [
                new TextRun(getLabelOpts('A. ', true, 'A')),
                ...renderRunsForOpt(da),
                new TextRun({ text: '\t', size: fontSize }),
                new TextRun(getLabelOpts('B. ', true, 'B')),
                ...renderRunsForOpt(db),
            ],
            spacing: { after: 40 }
        }));
        paras.push(new Paragraph({
            tabStops: [{ type: TabStopType.LEFT, position: 7000 }],
            children: [
                new TextRun(getLabelOpts('C. ', true, 'C')),
                ...renderRunsForOpt(dc),
                new TextRun({ text: '\t', size: fontSize }),
                new TextRun(getLabelOpts('D. ', true, 'D')),
                ...renderRunsForOpt(dd),
            ],
            spacing: { after: 120 }
        }));
    } else {
        // 1 PA trên 1 dòng (giữ nguyên logic cũ)
        if (da) paras.push(new Paragraph({ children: [new TextRun(getLabelOpts('A. ', true, 'A')), ...renderRunsForOpt(da)], spacing: { after: 40 } }));
        if (db) paras.push(new Paragraph({ children: [new TextRun(getLabelOpts('B. ', true, 'B')), ...renderRunsForOpt(db)], spacing: { after: 40 } }));
        if (dc) paras.push(new Paragraph({ children: [new TextRun(getLabelOpts('C. ', true, 'C')), ...renderRunsForOpt(dc)], spacing: { after: 40 } }));
        if (dd) paras.push(new Paragraph({ children: [new TextRun(getLabelOpts('D. ', true, 'D')), ...renderRunsForOpt(dd)], spacing: { after: 120 } }));
    }
    return paras;
};

const getShortLevel = (lvl) => {
    if (!lvl) return '';
    const s = lvl.toLowerCase();
    if (s.includes('nhận biết') || s === 'biet' || s === 'nb') return 'BIẾT';
    if (s.includes('thông hiểu') || s === 'hieu' || s === 'th') return 'HIỂU';
    if (s.includes('vận dụng cao') || s === 'vandungcao' || s === 'vdc') return 'VẬN DỤNG CAO';
    if (s.includes('vận dụng') || s === 'vandung' || s === 'vd') return 'VẬN DỤNG';
    return '';
};

const formatChiBaoText = (lvl, cb) => {
    const sl = getShortLevel(lvl);
    if (!cb) return sl;
    if (cb.startsWith(sl + ' -')) return cb;
    if (cb.startsWith('NB -')) return cb.replace('NB -', 'BIẾT -');
    if (cb.startsWith('TH -')) return cb.replace('TH -', 'HIỂU -');
    if (cb.startsWith('VD -')) return cb.replace('VD -', 'VẬN DỤNG -');
    if (cb.startsWith('VDC -')) return cb.replace('VDC -', 'VẬN DỤNG CAO -');
    return sl ? `${sl} - ${cb}` : cb;
};

export const exportToWord = async (options = {}) => {
  const { mathMode = 'normal', returnBlob = false, fileName = null } = options;
  const { matrix, config, examConfig: rawExamConfig, examHeader, generatedExam, examSlots } = useExamStore.getState();
  const resolvedFlags = resolveExamStructureFlags(examHeader, rawExamConfig, config);
  const examConfig = {
    ...(rawExamConfig || {}),
    diemMoiCauP1: Number(rawExamConfig?.diemMoiCauP1) || 0.25,
    diemMoiYP2: Number(rawExamConfig?.diemMoiYP2) || 0.25,
    diemMoiYP3: Number(rawExamConfig?.diemMoiYP3) || 0.25,
    isCauTruc4213: resolvedFlags.isCauTruc4213,
    isCauTrucKHTNVao10: resolvedFlags.isCauTrucKHTNVao10,
    isCauTrucCongNghe8_7030: resolvedFlags.isCauTrucCongNghe8_7030,
    isCauTrucToan8_5050: resolvedFlags.isCauTrucToan8_5050,
    isCauTrucToan3223: resolvedFlags.isCauTrucToan3223,
  };
  const isMinistry = config.exportTemplate === 'ministry';
  const cleanMonHoc = (examHeader.monHoc || "").replace(/^Môn\s*:\s*|^Môn\s+/i, '').trim().toUpperCase();
  const cleanThoiGian = (examHeader.thoiGian || "").replace(/^(?:thời gian(?: làm bài)?\s*:\s*|làm bài\s*:\s*)/i, '').trim();

  // Phát hiện môn học để gắn mã năng lực chuyên môn (chuẩn hóa loại trừ cờ cũ)
  const isHoaMon = /hóa|hoá/i.test(examHeader?.monHoc || '');
  const isToanMon = resolvedFlags.isToanMon;
  const isSinhMon = /sinh/i.test(examHeader?.monHoc || '');
  const isKHTNMon = resolvedFlags.isKHTNMon;
  const isCauTrucKHTNVao10 = resolvedFlags.isCauTrucKHTNVao10;
  const isCauTrucToan8_5050 = resolvedFlags.isCauTrucToan8_5050;
  const isCauTrucToan3223 = resolvedFlags.isCauTrucToan3223;
  const isCauTrucCongNghe8_7030 = resolvedFlags.isCauTrucCongNghe8_7030;
  const hasSeparateVdc = (isKHTNMon && !isCauTrucKHTNVao10) || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030;
  const isNonKhtnSeparateVdc = isCauTrucToan8_5050 || isCauTrucCongNghe8_7030;
  const hasTL = Boolean(config.hasTuLuan);

  // Hàm phát hiện mã năng lực Hóa học từ nội dung YCCĐ (đồng bộ Step3_Specification)
  const getIndicatorForLevel = (text, level) => {
    if (!text || !isHoaMon || config.showCompetencyCode === false) return null;
    const lower = text.toLowerCase();
    const codes = [];
    if (level === 'biet') {
      if (/nhận biết|nêu được|gọi được tên|kể tên|liệt kê|nêu đặc điểm|phát biểu được|viết được|biểu diễn được|lập được|phân biệt được|nhận ra được/.test(lower)) codes.push('HH1.1');
      if (/xác định được|tra cứu được|tìm kiếm|tìm hiểu thông tin|sử dụng được.*bảng/.test(lower)) codes.push('HH1.1');
    }
    if (level === 'hieu') {
      if (/trình bày được|trình bày.*tính chất/.test(lower)) codes.push('HH1.2');
      if (/mô tả được|nhận xét được|mô tả.*thí nghiệm/.test(lower)) codes.push('HH1.3');
      if (/so sánh được|phân loại được|lựa chọn được/.test(lower)) codes.push('HH1.4');
      if (/phân tích được|phân tích.*khía cạnh/.test(lower)) codes.push('HH1.5');
      if (/giải thích được|giải thích|lập luận được|mối quan hệ/.test(lower)) codes.push('HH1.6');
      if (/dự đoán được|chứng minh được|viết được phương trình/.test(lower)) codes.push('HH1.6');
      if (/thực hiện được thí nghiệm|lắp ráp dụng cụ|tiến hành.*thí nghiệm|quan sát.*hiện tượng/.test(lower)) codes.push('HH1.3');
    }
    if (level === 'vanDung') {
      if (/từ khóa|thuật ngữ khoa học|kết nối.*thông tin|dàn ý|văn bản khoa học/.test(lower)) codes.push('HH1.7');
      if (/thảo luận|nhận định phê phán|phê phán/.test(lower)) codes.push('HH1.8');
      if (/đề xuất vấn đề|đặt được câu hỏi|phân tích.*bối cảnh/.test(lower)) codes.push('HH2.1');
      if (/phán đoán|giả thuyết|xây dựng.*giả thuyết/.test(lower)) codes.push('HH2.2');
      if (/lập kế hoạch|xây dựng.*khung logic|lựa chọn.*phương pháp/.test(lower)) codes.push('HH2.3');
      if (/thu thập|chứng cứ|thực nghiệm|phân tích.*dữ liệu|rút ra.*kết luận|thí nghiệm.*thực tiễn|đề xuất.*phương án thí nghiệm/.test(lower)) codes.push('HH2.4');
      if (/viết.*báo cáo|trình bày báo cáo|thảo luận.*kết quả|phản biện.*bảo vệ/.test(lower)) codes.push('HH2.5');
      if (/vận dụng.*giải thích|vận dụng.*tính toán|vận dụng.*công thức|hiện tượng tự nhiên|ứng dụng.*cuộc sống/.test(lower)) codes.push('HH3.1');
      if (/phản biện|đánh giá ảnh hưởng|vận dụng.*đánh giá/.test(lower)) codes.push('HH3.2');
      if (/đề xuất.*phương pháp|đề xuất.*biện pháp|đề xuất.*mô hình|đề xuất.*kế hoạch|giải quyết vấn đề.*thực tiễn/.test(lower)) codes.push('HH3.3');
      if (/định hướng.*nghề|ngành.*nghề/.test(lower)) codes.push('HH3.4');
      if (/ứng xử|phát triển bền vững|bảo vệ môi trường/.test(lower)) codes.push('HH3.5');
      if (codes.length === 0 && /vận dụng|giải quyết|thực tiễn|tính toán|thực hành/.test(lower)) codes.push('HH3.1');
    }
    const unique = [...new Set(codes)];
    return unique.length > 0 ? unique.join(', ') : null;
  };

  // Hàm phát hiện mã năng lực Toán học từ nội dung YCCĐ (đồng bộ Step3_Specification)
  const getMathIndicatorForLevel = (text, level) => {
    if (!text || !isToanMon || config.showCompetencyCode === false) return null;
    const lower = text.toLowerCase();
    const codes = [];
    if (level === 'biet') {
      if (/nhận biết|nhận dạng|nêu được|gọi được tên|kể tên|liệt kê|đọc được|viết được|nhận ra/.test(lower)) codes.push('TD1.1');
      if (/xác định được|tìm được|đo đạc|quan sát|thống kê/.test(lower)) codes.push('TD1.1');
      if (/sử dụng được ký hiệu|ngôn ngữ toán|biểu diễn/.test(lower)) codes.push('GT1.1');
    }
    if (level === 'hieu') {
      if (/trình bày được|giải thích được|nêu được khái niệm|mô tả được|chứng minh được/.test(lower)) codes.push('TD1.2');
      if (/so sánh được|phân loại được|phân tích được|lựa chọn được/.test(lower)) codes.push('TD2.1');
      if (/lập luận được|suy luận|suy diễn|chứng minh/.test(lower)) codes.push('TD2.1');
      if (/trình bày.*lập luận|diễn đạt.*toán học/.test(lower)) codes.push('GT2.1');
    }
    if (level === 'vanDung') {
      if (/vận dụng được|giải quyết|áp dụng|tính toán|giải.*phương trình|giải.*bất phương trình/.test(lower)) codes.push('TD2.2');
      if (/vận dụng.*thực tiễn|ứng dụng.*thực tế|tình huống thực tế|bối cảnh thực tiễn/.test(lower)) codes.push('GQ2.1');
      if (/đề xuất|phân tích tình huống|lựa chọn.*phương pháp|so sánh.*phương án/.test(lower)) codes.push('GQ2.2');
      if (/mô hình hoá|mô hình hóa|biểu diễn.*hàm số|xây dựng.*mô hình/.test(lower)) codes.push('MH2.1');
      if (/vận dụng.*đạo hàm|tối ưu|tốc độ.*thay đổi/.test(lower)) codes.push('GQ2.2');
      if (/vận dụng.*tích phân|diện tích|thể tích|tính.*công/.test(lower)) codes.push('MH3.1');
      if (/đánh giá|phản biện|nhận xét.*ảnh hưởng|so sánh.*giải pháp/.test(lower)) codes.push('GQ3.2');
      if (/sử dụng.*máy tính|công cụ|phần mềm|geogebra|desmos|excel|bảng tính/.test(lower)) codes.push('CC2.1');
      if (/sử dụng.*ngôn ngữ.*toán|biểu đồ|bảng.*số liệu|trình bày.*kết quả/.test(lower)) codes.push('GT3.1');
      if (codes.length === 0 && /vận dụng|giải quyết|thực tiễn|tính toán/.test(lower)) codes.push('TD2.2');
    }
    const unique = [...new Set(codes)];
    return unique.length > 0 ? unique.join(', ') : null;
  };

  const getBiologyIndicatorForLevel = (text, level) => {
    if (!text || !isSinhMon || config.showCompetencyCode === false) return null;
    if (level === 'biet') return 'NT1';
    if (level === 'hieu') return 'TH1';
    if (level === 'vanDung' || level === 'vanDungCao') return 'VD2';
    return null;
  };

  // Hàm lấy mã năng lực KHTN theo mức độ (đồng bộ Step3_Specification)
  const normalizeKhtnCode = (code) => {
    if (!code) return '';
    if (code === 'KHTN1.1') return 'NT1';
    if (code === 'KHTN1.2') return 'NT2';
    if (code === 'KHTN1.3') return 'NT3';
    if (code === 'KHTN1.4') return 'NT6';
    if (code === 'KHTN3.1') return 'VD1';
    if (code === 'KHTN2.4' || code === 'KHTN2.2') return 'VD2';
    return code;
  };

  // Hàm lấy mã năng lực KHTN theo mức độ (chuẩn CTGDPT 2018: NT1-NT7, TH1-TH6, VD1-VD2)
  const getKhtnIndicatorForLevel = (text, level) => {
    if (!text || !isKHTNMon || config.showCompetencyCode === false) return null;
    if (level === 'biet') return 'NT1';
    if (level === 'hieu') return 'NT3';
    if (level === 'vanDung') return 'VD1';
    if (level === 'vanDungCao') return 'VD2';
    return null;
  };

  // Helper: Lấy mã năng lực phù hợp theo môn
  const getCompetencyTag = (dv, level) => {
    let indicator = isToanMon ? getMathIndicatorForLevel(dv?.yeuCauCanDat, level) : null;
    if (!indicator && isKHTNMon) indicator = getKhtnIndicatorForLevel(dv?.yeuCauCanDat, level);
    if (!indicator) indicator = getIndicatorForLevel(dv?.yeuCauCanDat, level);
    if (indicator) return isKHTNMon ? normalizeKhtnCode(indicator) : indicator;
    return level === 'biet' ? 'NT' : level === 'hieu' ? 'TH' : (level === 'vanDungCao' ? 'VDC' : 'VD');
  };

  const getIndicatorsForCell = (dv, type, level) => {
    if (!dv || !dv.indicatorMap) return null;
    let count = type === 'dungSai' && level === 'vanDung' && !isKHTNMon
        ? ((Number(dv.dungSai?.vanDung) || 0) + (Number(dv.dungSai?.vanDungCao) || 0))
        : (Number(dv[type]?.[level]) || 0);
    
    if (count === 0) return null;
    
    const inds = [];
    for (let i = 0; i < count; i++) {
        const ind = dv.indicatorMap[`${type}_${level}_${i}`];
        if (ind) {
          let code = typeof ind === 'object' ? (ind.code || '') : ind;
          if (isKHTNMon) code = normalizeKhtnCode(code);
          if (code) inds.push(code);
        }
    }
    const unique = [...new Set(inds)];
    return unique.length > 0 ? unique.join(', ') : null;
  };

  const createCellWithIndicator = (val, level, dv, type) => {
    if (val === 0 || val === '0' || val === 0.0 || val === undefined) return createCell("");
    let indicator = getIndicatorsForCell(dv, type, level);
    if (!indicator) {
      if (isToanMon) indicator = getMathIndicatorForLevel(dv?.yeuCauCanDat, level);
      if (!indicator && isKHTNMon) indicator = getKhtnIndicatorForLevel(dv?.yeuCauCanDat, level);
      if (!indicator) indicator = getIndicatorForLevel(dv?.yeuCauCanDat, level);
    }
    
    let qLabels = null;
    if (dv && dv.indicatorMap) {
        const count = Number(dv[type]?.[level]) || 0;
        const labels = [];
        for(let i=0; i<count; i++) {
            const ind = dv.indicatorMap[`${type}_${level}_${i}`];
            if(ind && typeof ind === 'object' && ind.label) labels.push(ind.label);
        }
        if(labels.length > 0) qLabels = [...new Set(labels)].join(', ');
    }

    if (config.showCompetencySymbol === false) return createCell(val);
    
    const children = [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: String(val), font: 'Times New Roman', size: 26 })] })
    ];
    if (qLabels) {
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: qLabels, font: 'Times New Roman', size: 20, color: '0055CC', bold: true })] }));
    }
    if (indicator && config.showCompetencySymbol !== false) {
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `(${indicator})`, font: 'Times New Roman', size: 20, color: '555555' })] }));
    }

    return new TableCell({
      verticalAlign: VerticalAlign.CENTER,
      children
    });
  };

  const sumCount = (type, level) => matrix.reduce((sum, topic) => {
    return sum + (topic.donViKienThuc || []).reduce((s2, dv) => {
      if (type === 'tuLuan' && Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
        return s2 + dv.tuLuan.subItems.filter(s => s.level === level).length;
      }
      let count = Number(dv[type]?.[level]) || 0;
      if (type === 'dungSai' && level === 'vanDung' && !isKHTNMon) count += Number(dv.dungSai?.vanDungCao) || 0;
      return s2 + count;
    }, 0);
  }, 0);

  const getTopicSum = (topic, type, level) => (topic.donViKienThuc || []).reduce((s, dv) => {
    if (type === 'tuLuan' && Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
      return s + dv.tuLuan.subItems.filter(sub => sub.level === level).length;
    }
    let count = Number(dv[type]?.[level]) || 0;
    if (type === 'dungSai' && level === 'vanDung' && !isKHTNMon) count += Number(dv.dungSai?.vanDungCao) || 0;
    return s + count;
  }, 0);

  const getTopicLevelCount = (topic, level) => getTopicSum(topic, 'nhieuLuaChon', level) + getTopicSum(topic, 'dungSai', level) + (config.hasTraLoiNgan ? getTopicSum(topic, 'traLoiNgan', level) : 0) + getTopicSum(topic, 'tuLuan', level);
  const getLevelTotalQuestions = (level) => {
    const storeState = useExamStore.getState();
    const tlCau = config.hasTuLuan ? getTuLuanCauCount(matrix, level, storeState?.tuLuanConfig) : 0;
    return sumCount('nhieuLuaChon', level) + (sumCount('dungSai', level) * 0.25) + (config.hasTraLoiNgan ? sumCount('traLoiNgan', level) : 0) + tlCau;
  };
  const getLevelTotalItems = (level) => {
    return sumCount('nhieuLuaChon', level) + sumCount('dungSai', level) + (config.hasTraLoiNgan ? sumCount('traLoiNgan', level) : 0) + (config.hasTuLuan ? sumCount('tuLuan', level) : 0);
  };

  const getTopicTuLuanPoints = (topic) => (topic.donViKienThuc || []).reduce((s, dv) => s + (Number(dv.tuLuan?.diemBiet) || 0) + (Number(dv.tuLuan?.diemHieu) || 0) + (Number(dv.tuLuan?.diemVanDung) || 0) + (hasSeparateVdc ? (Number(dv.tuLuan?.diemVanDungCao) || 0) : 0), 0);

  const getColumnTotalPoints = (type) => {
    if (type === 'tuLuan') return matrix.reduce((sum, t) => sum + getTopicTuLuanPoints(t), 0);
    const totalCount = sumCount(type, 'biet') + sumCount(type, 'hieu') + sumCount(type, 'vanDung');
    if (type === 'nhieuLuaChon') return totalCount * examConfig.diemMoiCauP1;
    if (type === 'dungSai') return totalCount * examConfig.diemMoiYP2;
    if (type === 'traLoiNgan') return config.hasTraLoiNgan ? totalCount * examConfig.diemMoiYP3 : 0;
    return 0;
  };

  const getLevelTotalPoints = (level) => {
    const tlKey = level === 'biet' ? 'diemBiet' : level === 'hieu' ? 'diemHieu' : level === 'vanDung' ? 'diemVanDung' : 'diemVanDungCao';
    return matrix.reduce((sum, topic) => {
      return sum +
        getTopicSum(topic, 'nhieuLuaChon', level) * examConfig.diemMoiCauP1 +
        getTopicSum(topic, 'dungSai', level) * examConfig.diemMoiYP2 +
        (config.hasTraLoiNgan ? getTopicSum(topic, 'traLoiNgan', level) * examConfig.diemMoiYP3 : 0) +
        (config.hasTuLuan ? (topic.donViKienThuc || []).reduce((s, dv) => s + (Number(dv.tuLuan?.[tlKey]) || 0), 0) : 0);
    }, 0);
  };
  const getGrandTotalPoints = () => getLevelTotalPoints('biet') + getLevelTotalPoints('hieu') + getLevelTotalPoints('vanDung') + (hasSeparateVdc ? getLevelTotalPoints('vanDungCao') : 0);

  // Helper: Format giá trị kèm mã năng lực (hỗ trợ mã chuyên môn HH/TD/GQ...)
  const fmtNLC = (val, level, dv, type, rowActiveCode = null) => {
    const v = Number(val) || 0;
    if (v <= 0) return 0;
    if (config.showCompetencySymbol === false) return `${v}`;

    if (isKHTNMon) {
      const code = (rowActiveCode || getRowKhtnCode(dv, level) || '').replace(/[\[\]]/g, '').trim();
      return `${v} (${code})`;
    }

    let indicator = getIndicatorsForCell(dv, type, level);
    if (!indicator) {
      if (isToanMon) indicator = getMathIndicatorForLevel(dv?.yeuCauCanDat, level);
      if (!indicator) indicator = getIndicatorForLevel(dv?.yeuCauCanDat, level);
    }
    if (indicator) {
      return `${v} (${String(indicator).replace(/[\[\]]/g, '')})`;
    }

    const code = level === 'biet' ? 'NT' : level === 'hieu' ? 'TH' : 'VD';
    return `${v} (${code})`;
  };
  const fmtY = (val, level, dv, type, rowActiveCode = null) => {
    let v = Number(val) || 0;
    if (type === 'tuLuan' && v === 0 && Array.isArray(dv?.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
      v = dv.tuLuan.subItems.filter(s => s.level === level).length;
    }
    if (type === 'dungSai' && level === 'vanDung' && !isKHTNMon) {
      v += Number(dv.dungSai?.vanDungCao) || 0;
    }
    if (v <= 0) return 0;
    if (config.showCompetencySymbol === false) return `${v} ý`;

    if (isKHTNMon) {
      const code = (rowActiveCode || getRowKhtnCode(dv, level) || '').replace(/[\[\]]/g, '').trim();
      return `${v} ý (${code})`;
    }

    let indicator = getIndicatorsForCell(dv, type, level);
    if (!indicator) {
      if (isToanMon) indicator = getMathIndicatorForLevel(dv?.yeuCauCanDat, level);
      if (!indicator) indicator = getIndicatorForLevel(dv?.yeuCauCanDat, level);
    }
    if (indicator) {
      return `${v} ý (${indicator})`;
    }

    const code = level === 'biet' ? 'NT' : level === 'hieu' ? 'TH' : (level === 'vanDungCao' ? 'VDC' : 'VD');
    return `${v} ý (${code})`;
  };

  const fmtDsCauWord = (cnt) => {
    if (!cnt) return '';
    const c = cnt * 0.25;
    const cStr = c % 1 === 0 ? String(c) : Number(c.toFixed(2)).toString().replace('.', ',');
    return `${cStr} (${cnt} ý)`;
  };

  const fmtDsCauMatrix = (cnt) => {
    if (!cnt) return '';
    const c = cnt * 0.25;
    return c % 1 === 0 ? String(c) : Number(c.toFixed(2)).toString().replace('.', ',');
  };

  // === TÍNH MAP CÂU SỐ TRONG KHUNG ĐỀ CHO TỪNG Ô ===
  const qMap = {};
  const isCont = isCauTrucKHTNVao10
    ? false
    : (examConfig.isCauTruc4213
      ? (config.isContinuousNumbering !== false)
      : ((isKHTNMon || isCauTrucToan8_5050 || isCauTrucToan3223 || isCauTrucCongNghe8_7030) ? true : config.isContinuousNumbering));
  let nlcC = 1;
  matrix.forEach((t, ti) => {
    (t.donViKienThuc || []).forEach((dv, di) => {
      ['biet','hieu','vanDung'].forEach(lvl => {
        const n = Number(dv.nhieuLuaChon?.[lvl]) || 0;
        if (n > 0) {
          if (isKHTNMon || isCauTrucToan8_5050 || isCauTrucToan3223 || isCauTrucCongNghe8_7030) {
            let nums = [];
            for (let i = 0; i < n; i++) nums.push(`C${nlcC + i}`);
            qMap[`${ti}_${di}_nlc_${lvl}`] = nums.join(', ');
          } else {
            qMap[`${ti}_${di}_nlc_${lvl}`] = { s: nlcC, e: nlcC + n - 1 };
          }
          nlcC += n;
        }
      });
    });
  });
  const totalNLC = nlcC - 1;
  let dsCauCurrent = isCont ? totalNLC + 1 : 1;
  let totalDSCau = 0;

  if (isKHTNMon || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
    const buildDsChunks = (buckets) => {
      buckets.vanDung = [...buckets.vanDung, ...buckets.vanDungCao];
      buckets.vanDungCao = [];
      const totalItems = buckets.biet.length + buckets.hieu.length + buckets.vanDung.length;
      const numQ = Math.ceil(totalItems / 4);
      const chunks = [];
      for (let i = 0; i < numQ; i++) {
        const chunk = [];
        if (isCauTrucKHTNVao10) {
          if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
          if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
          if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
          if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
        } else if (isCauTrucCongNghe8_7030) {
          if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
          if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
          if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
          if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
        } else {
          if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
          if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
          if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
          if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
        }
        while (chunk.length < 4) {
          if (isCauTrucKHTNVao10) {
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            else if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
            else if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            else break;
          } else {
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            else if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            else if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
            else break;
          }
        }
        const order = { biet: 1, hieu: 2, vanDung: 3, vanDungCao: 4 };
        chunk.sort((a, b) => order[a.lvl] - order[b.lvl]);
        if (chunk.length > 0) chunks.push(chunk);
      }
      return chunks;
    };

    const allDsChunks = [];
    if (config.groupTfByTopic) {
      matrix.forEach((t, ti) => {
        const b = { biet: [], hieu: [], vanDung: [], vanDungCao: [] };
        (t.donViKienThuc || []).forEach((dv, di) => {
          ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach(lvl => {
            const cnt = Number(dv.dungSai?.[lvl]) || 0;
            for (let k = 0; k < cnt; k++) {
              b[lvl].push({ ti, di, lvl, outLvl: lvl === 'vanDungCao' ? 'vanDung' : lvl });
            }
          });
        });
        allDsChunks.push(...buildDsChunks(b));
      });
    } else {
      const b = { biet: [], hieu: [], vanDung: [], vanDungCao: [] };
      matrix.forEach((t, ti) => {
        (t.donViKienThuc || []).forEach((dv, di) => {
          ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach(lvl => {
            const cnt = Number(dv.dungSai?.[lvl]) || 0;
            for (let k = 0; k < cnt; k++) {
              b[lvl].push({ ti, di, lvl, outLvl: lvl === 'vanDungCao' ? 'vanDung' : lvl });
            }
          });
        });
      });
      allDsChunks.push(...buildDsChunks(b));
    }

    const groupedDsLabels = {};
    allDsChunks.forEach((chunk, qIdx) => {
      const cNum = dsCauCurrent + qIdx;
      chunk.forEach((it, yIdx) => {
        const mapKey = `${it.ti}_${it.di}_ds_${it.outLvl}`;
        const letter = ['a', 'b', 'c', 'd'][yIdx] || '';
        if (!groupedDsLabels[mapKey]) groupedDsLabels[mapKey] = {};
        if (!groupedDsLabels[mapKey][cNum]) groupedDsLabels[mapKey][cNum] = [];
        if (letter) groupedDsLabels[mapKey][cNum].push(letter);
      });
    });

    Object.entries(groupedDsLabels).forEach(([mapKey, byCau]) => {
      qMap[mapKey] = Object.entries(byCau)
        .map(([cNum, letters]) => `C${cNum} ý ${letters.join(', ')}`)
        .join('; ');
    });
    totalDSCau = allDsChunks.length;
  } else {
    matrix.forEach((t, ti) => {
      let topicDsYC = 0;
      (t.donViKienThuc || []).forEach((dv, di) => {
        ['biet','hieu','vanDung'].forEach(lvl => {
          let n = Number(dv.dungSai?.[lvl]) || 0;
          if (lvl === 'vanDung') n += Number(dv.dungSai?.vanDungCao) || 0;
          if (n > 0) {
            const sc = Math.floor(topicDsYC / 4) + dsCauCurrent;
            const ec = Math.floor((topicDsYC + n - 1) / 4) + dsCauCurrent;
            const sy = ['a','b','c','d'][topicDsYC % 4];
            const ey = ['a','b','c','d'][(topicDsYC + n - 1) % 4];
            qMap[`${ti}_${di}_ds_${lvl}`] = { s: sc, e: ec, sy, ey };
            topicDsYC += n;
          }
        });
      });
      if (topicDsYC > 0) {
        dsCauCurrent += Math.ceil(topicDsYC / 4);
      }
    });
    totalDSCau = dsCauCurrent - (isCont ? totalNLC + 1 : 1);
  }
  if (config.hasTraLoiNgan) {
    let tlnC = isCont ? (totalNLC + 1) + totalDSCau : 1;
    matrix.forEach((t, ti) => {
      (t.donViKienThuc || []).forEach((dv, di) => {
        ['biet','hieu','vanDung'].forEach(lvl => {
          const n = Number(dv.traLoiNgan?.[lvl]) || 0;
          if (n > 0) {
            if (isKHTNMon || isCauTrucToan8_5050 || isCauTrucToan3223) {
              let nums = [];
              for (let i = 0; i < n; i++) nums.push(`C${tlnC + i}`);
              qMap[`${ti}_${di}_tln_${lvl}`] = nums.join(', ');
            } else {
              qMap[`${ti}_${di}_tln_${lvl}`] = { s: tlnC, e: tlnC + n - 1 };
            }
            tlnC += n;
          }
        });
      });
    });
  }
  if (config.hasTuLuan) {
    const totalTLN = config.hasTraLoiNgan ? sumCount('traLoiNgan','biet') + sumCount('traLoiNgan','hieu') + sumCount('traLoiNgan','vanDung') : 0;
    const tlStart = isCont ? ((totalNLC + 1) + totalDSCau + totalTLN) : 1;

    // 1. Thu thập tất cả các item Tự luận từ ma trận theo thứ tự
    const allTLItems = [];
    matrix.forEach((t, ti) => {
      (t.donViKienThuc || []).forEach((dv, di) => {
        ['biet', 'hieu', 'vanDung', ...(hasSeparateVdc ? ['vanDungCao'] : [])].forEach(lvl => {
          const subList = Array.isArray(dv.tuLuan?.subItems)
            ? dv.tuLuan.subItems.filter(s => s.level === lvl)
            : [];
          const count = subList.length > 0 ? subList.length : (Number(dv.tuLuan?.[lvl]) || 0);
          for (let i = 0; i < count; i++) {
            const sub = subList[i] || {};
            allTLItems.push({
              ti,
              di,
              lvl,
              subIdx: i,
              id: sub.id,
              qId: sub.qId,
              qLabel: sub.qLabel,
              label: sub.label,
              diem: sub.diem || 1.0,
              dvkt: dv.noiDung || ''
            });
          }
        });
      });
    });

    if (allTLItems.length > 0) {
      // Helper: trích xuất số thứ tự câu từ chuỗi (ví dụ "Câu 1a" -> 1, "tl_q1" -> 1)
      const extractQNum = (it) => {
        if (!it) return null;
        const candidates = [it.qLabel, it.label, it.qId];
        for (const str of candidates) {
          if (!str) continue;
          const m = String(str).match(/(?:câu|tl_q|tl\.?)\s*(\d+)/i) || String(str).match(/\d+/);
          if (m) return parseInt(m[1] || m[0], 10);
        }
        return null;
      };

      // Helper: trích xuất ký tự ý (a, b, c...) nếu có
      const extractSubLetter = (str) => {
        if (!str) return '';
        const m = String(str).match(/(?:câu\s*\d+|tl\s*\d+)?([a-z])\b/i) || String(str).match(/([a-z])\)/i);
        return m ? m[1].toLowerCase() : '';
      };

      // 2. Gom nhóm theo câu hỏi lớn (đồng bộ Step4)
      const storeState = useExamStore.getState();
      const tuLuanConfig = storeState?.tuLuanConfig;
      const questionsConfig = tuLuanConfig?.questions || [];

      const grouped = {};
      const unnumbered = [];
      const usedIndices = new Set();

      if (questionsConfig.length > 0) {
        questionsConfig.forEach((q, qIdx) => {
          const qNum = extractQNum(q) || (qIdx + 1);
          const expectedPrefix = (q.label || `Câu ${qNum}`).toLowerCase().trim();
          const chunk = [];

          allTLItems.forEach((item, idx) => {
            if (usedIndices.has(idx)) return;
            const itemNum = extractQNum(item);
            const itemLabel = (item.label || item.qLabel || '').toLowerCase().trim();

            const isMatch = (item.qId && q.id && item.qId === q.id) ||
                            (itemNum !== null && itemNum === qNum) ||
                            (itemLabel && itemLabel.startsWith(expectedPrefix));
            if (isMatch) {
              chunk.push(item);
              usedIndices.add(idx);
            }
          });

          if (chunk.length > 0) {
            chunk.sort((a, b) => {
              const letterA = extractSubLetter(a.label);
              const letterB = extractSubLetter(b.label);
              if (letterA && letterB) return letterA.localeCompare(letterB);
              return (a.label || '').localeCompare(b.label || '');
            });
            grouped[qNum] = chunk;
          }
        });
      }

      // Quét các item chưa khớp theo config
      allTLItems.forEach((item, idx) => {
        if (usedIndices.has(idx)) return;
        const num = extractQNum(item);
        if (num !== null) {
          if (!grouped[num]) grouped[num] = [];
          grouped[num].push(item);
          usedIndices.add(idx);
        } else {
          unnumbered.push(item);
        }
      });

      const finalQuestions = [];
      const sortedNums = Object.keys(grouped).map(Number).sort((a, b) => a - b);
      sortedNums.forEach(num => {
        const chunk = grouped[num];
        chunk.sort((a, b) => {
          const letterA = extractSubLetter(a.label);
          const letterB = extractSubLetter(b.label);
          if (letterA && letterB) return letterA.localeCompare(letterB);
          return (a.label || '').localeCompare(b.label || '');
        });
        finalQuestions.push(chunk);
      });

      // Các item còn lại: gom theo ĐVKT (tối đa 2 ý/câu)
      if (unnumbered.length > 0) {
        const dvktGroups = {};
        unnumbered.forEach(item => {
          const key = item.dvkt || '_unknown';
          if (!dvktGroups[key]) dvktGroups[key] = [];
          dvktGroups[key].push(item);
        });
        Object.values(dvktGroups).forEach(grp => {
          for (let i = 0; i < grp.length; i += 2) {
            finalQuestions.push(grp.slice(i, i + 2));
          }
        });
      }

      // 3. Phân bổ nhãn câu hỏi (C23 ý a, C23 ý b... hoặc C23 ý a, b)
      const alphabet = ['a', 'b', 'c', 'd', 'e', 'f'];
      const cellMap = {}; // key: `${ti}_${di}_tl_${lvl}` -> array of { qNum, letter }

      finalQuestions.forEach((chunk, cIdx) => {
        const actualQNum = isCont ? (tlStart + cIdx) : (cIdx + 1);
        const isMulti = chunk.length > 1;

        chunk.forEach((item, iIdx) => {
          const letter = isMulti ? (extractSubLetter(item.label) || alphabet[iIdx] || '') : '';
          const key = `${item.ti}_${item.di}_tl_${item.lvl}`;
          if (!cellMap[key]) cellMap[key] = [];
          cellMap[key].push({ actualQNum, letter });
        });
      });

      // 4. Định dạng nhãn cho từng ô
      Object.keys(cellMap).forEach(key => {
        const items = cellMap[key];
        const byQNum = {};
        items.forEach(it => {
          if (!byQNum[it.actualQNum]) byQNum[it.actualQNum] = [];
          if (it.letter) byQNum[it.actualQNum].push(it.letter);
        });

        const labels = [];
        Object.keys(byQNum).map(Number).sort((a, b) => a - b).forEach(qNum => {
          const letters = byQNum[qNum];
          const prefix = (isKHTNMon || isCauTrucToan8_5050) ? `C${qNum}` : `TL.${qNum}`;
          if (letters.length === 0) {
            labels.push(prefix);
          } else if (letters.length === 1) {
            labels.push(`${prefix} ý ${letters[0]}`);
          } else {
            labels.push(`${prefix} ý ${letters.join(', ')}`);
          }
        });

        qMap[key] = labels.join(', ');
      });
    }
  }
  
  // Helper: Tạo ô có cả mã câu hỏi (VD: "C1-4" hoặc "C5a-b")
  const createCellWithQ = (val, qKey, isSpecTable = false) => {
    if (val === 0 || val === '0' || val === 0.0 || val === undefined) return createCell("");

    let qLabel = '';
    const q = qMap[qKey];
    if (typeof q === 'string') {
      qLabel = q;
    } else if (q && q.sy !== undefined) {
      if (q.s === q.e) {
        qLabel = q.sy === q.ey ? `Câu ${q.s}${q.sy}` : `Câu ${q.s}${q.sy}-${q.ey}`;
      } else {
        qLabel = `Câu ${q.s}${q.sy}-${q.e}${q.ey}`;
      }
    } else if (q && q.s !== undefined) {
      qLabel = q.s === q.e ? `Câu ${q.s}` : `Câu ${q.s}-${q.e}`;
    }

    let lines = [];
    let displayVal = String(val);

    if (isKHTNMon) {
      let rawCode = '';
      let num = displayVal.replace(' ý', '').trim();
      if (displayVal.includes('(')) {
        const match = displayVal.match(/(.*?)\s*\((.*?)\)/);
        if (match) {
          num = match[1].replace(' ý', '').trim();
          rawCode = match[2].trim();
        }
      }
      let cleanCode = normalizeKhtnCode(rawCode).replace(/[\[\]]/g, '').trim();
      const curLvl = qKey.includes('_biet') ? 'biet' : (qKey.includes('_hieu') ? 'hieu' : (qKey.includes('_vanDungCao') ? 'vanDungCao' : 'vanDung'));
      if (cleanCode && !isKhtnCodeAllowedForLevel(cleanCode, curLvl)) {
        cleanCode = curLvl === 'hieu' ? 'NT3' : (curLvl === 'biet' ? 'NT1' : (curLvl === 'vanDungCao' ? 'VD2' : 'VD1'));
      }

      if (!isSpecTable) {
        // BẢNG 1: MA TRẬN KHTN (Khớp 100% mẫu MA_TRAN_CUỐI_HK 2_KHTN7_YẾN 26-27_SUA.docx & ảnh media_1789318008907.png)
        // Chỉ hiện số câu/ý và mã NT1, NT2... không kèm ngoặc vuông hay Câu 1
        if (qKey.includes('_ds_')) {
          if (isCauTrucKHTNVao10) {
            if (qKey.includes('_ds_biet')) {
              if (num === '2' || Number(num) === 2) {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/2 ý", font: 'Times New Roman', size: 24 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "a, b", font: 'Times New Roman', size: 24 })] }));
              } else {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num ? `${num}/4 ý` : "1/4 ý", font: 'Times New Roman', size: 24 })] }));
              }
            } else if (qKey.includes('_ds_hieu')) {
              if (num === '2' || Number(num) === 2) {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/2 ý", font: 'Times New Roman', size: 24 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "a, b", font: 'Times New Roman', size: 24 })] }));
              } else {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num ? `${num}/4 ý` : "1/4 ý", font: 'Times New Roman', size: 24 })] }));
              }
            } else if (qKey.includes('_ds_vanDung')) {
              if (num === '2' || Number(num) === 2) {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/2 ý", font: 'Times New Roman', size: 24 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "c, d", font: 'Times New Roman', size: 24 })] }));
              } else {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num ? `${num}/4 ý` : "1/4 ý", font: 'Times New Roman', size: 24 })] }));
              }
            } else {
              lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num, font: 'Times New Roman', size: 24 })] }));
            }
          } else {
            if (qKey.includes('_ds_biet')) {
              if (num === '2' || Number(num) === 2) {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/2 ý", font: 'Times New Roman', size: 24 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "a, b", font: 'Times New Roman', size: 24 })] }));
              } else {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/4 ý", font: 'Times New Roman', size: 24 })] }));
              }
            } else if (qKey.includes('_ds_hieu')) {
              lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/4 ý c", font: 'Times New Roman', size: 24 })] }));
            } else if (qKey.includes('_ds_vanDung')) {
              lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "1/4 ý d", font: 'Times New Roman', size: 24 })] }));
            } else {
              lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num, font: 'Times New Roman', size: 24 })] }));
            }
          }
        } else {
          lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num, font: 'Times New Roman', size: 24 })] }));
        }

        if (cleanCode) {
          lines.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: cleanCode, font: 'Times New Roman', size: 24 })]
          }));
        }
        // Tuyệt đối không push qLabel trong Bảng 1 Ma Trận
      } else {
        // BẢNG 2: ĐẶC TẢ KHTN (Khớp 100% mẫu Table 2: chỉ hiện nhãn câu C1, C2 hoặc C17 ý a, b...)
        if (qLabel) {
          lines.push(new Paragraph({
            alignment: AlignmentType.CENTER,
            children: [new TextRun({ text: qLabel, font: 'Times New Roman', size: 24, bold: true })]
          }));
        }
      }

      return new TableCell({
        verticalAlign: VerticalAlign.CENTER,
        children: lines,
      });
    }

    if (examConfig.isCauTruc4213 && typeof val === 'string' && val.includes('(')) {
        const match = val.match(/(.*?)\s*\((.*?)\)/);
        if (match) {
            let num = match[1].replace(' ý', '');
            const rawCode = match[2];
            const cleanCode = String(rawCode || '').replace(/[\[\]]/g, '').trim();
            if (isSpecTable) {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num, font: 'Times New Roman', size: 26 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: cleanCode, font: 'Times New Roman', size: 26, color: 'FF0000', bold: true })] }));
            } else {
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: num, font: 'Times New Roman', size: 26 })] }));
                lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: cleanCode, font: 'Times New Roman', size: 26 })] }));
            }
        } else {
            lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: displayVal.replace(' ý', ''), font: 'Times New Roman', size: 26 })] }));
        }
    } else {
        if (examConfig.isCauTruc4213) displayVal = displayVal.replace(' ý', '');
        lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: displayVal, font: 'Times New Roman', size: 26 })] }));
    }
    
    lines.push(new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: qLabel, font: 'Times New Roman', size: 22, color: '555555', bold: true })] }));

    return new TableCell({
      verticalAlign: VerticalAlign.CENTER,
      children: lines,
    });
  };

  // ==================== BẢNG 1: MA TRẬN ====================
  const matrixRows = [];

  if (isKHTNMon) {
    const danhGiaColspan = 9 + (hasTL ? 3 : 0);

    // Header BẢNG 1: MA TRẬN KHTN (Khớp 100% mẫu MA_TRAN_CUỐI_HK 2_KHTN7_YẾN 26-27_SUA.docx & Tuyển sinh Vào 10)
    matrixRows.push(new TableRow({
      children: [
        createCell("TT", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Chủ đề/Chương", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Nội dung/đơn vị kiến thức", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Mức độ đánh giá", true, AlignmentType.CENTER, 1, danhGiaColspan, "E2E8F0"),
        createCell("Điểm theo mức độ", true, AlignmentType.CENTER, 3, 4, "E2E8F0"),
        createCell("Tỉ lệ % điểm", true, AlignmentType.CENTER, 4, 1, "E2E8F0")
      ]
    }));

    const r2Cells = [
      createCell("TNKQ", true, AlignmentType.CENTER, 1, 9, "DBEAFE")
    ];
    if (hasTL) {
      r2Cells.push(createCell("Tự luận", true, AlignmentType.CENTER, 2, 3, "DCFCE7"));
    }
    matrixRows.push(new TableRow({ children: r2Cells }));

    matrixRows.push(new TableRow({
      children: [
        createCell("Nhiều lựa chọn", true, AlignmentType.CENTER, 1, 3, "BFDBFE"),
        createCell("Đúng - Sai", true, AlignmentType.CENTER, 1, 3, "BFDBFE"),
        createCell("Trả lời ngắn", true, AlignmentType.CENTER, 1, 3, "BFDBFE"),
      ]
    }));

    const r4Cells = [
      createCell("Biết", false), createCell("Hiểu", false), createCell("Vận dụng", false),
      createCell("Biết", false), createCell("Hiểu", false), createCell("Vận dụng", false),
      createCell("Biết", false), createCell("Hiểu", false), createCell("Vận dụng", false),
    ];
    if (hasTL) {
      r4Cells.push(createCell("Hiểu", false), createCell("Vận dụng", false), createCell("VD cao", false));
    }
    r4Cells.push(
      createCell("Biết", false, AlignmentType.CENTER, 1, 1, "FFEDD5"),
      createCell("Hiểu", false, AlignmentType.CENTER, 1, 1, "FFEDD5"),
      createCell("Vận dụng", false, AlignmentType.CENTER, 1, 1, "FFEDD5"),
      createCell("VD cao", false, AlignmentType.CENTER, 1, 1, "FFEDD5")
    );
    matrixRows.push(new TableRow({ children: r4Cells }));
  } else {
    // Non-KHTN header (bao gồm cả cấu trúc Toán 8 50-50 và Công nghệ 8 70-30 có 4 mức độ nhận thức giống hệt Web UI)
    const tlCols = config.hasTuLuan ? (isNonKhtnSeparateVdc ? 4 : 3) : 0;
    const danhGiaCols = 9 + tlCols;
    const tongCols = isNonKhtnSeparateVdc ? 4 : 3;

    matrixRows.push(new TableRow({
      children: [
        createCell("TT", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Chủ đề/Chương", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Nội dung/Đơn vị KT", true, AlignmentType.CENTER, 4, 1, "E2E8F0"),
        createCell("Mức độ đánh giá", true, AlignmentType.CENTER, 1, danhGiaCols, "E2E8F0"),
        createCell(isNonKhtnSeparateVdc ? "Điểm theo mức độ" : "Tổng (Ý)", true, AlignmentType.CENTER, 3, tongCols, "E2E8F0"),
        createCell(isNonKhtnSeparateVdc ? "Tỉ lệ % điểm" : "Tỉ lệ %", true, AlignmentType.CENTER, 4, 1, "E2E8F0")
      ]
    }));
    const r2 = [createCell("TNKQ", true, AlignmentType.CENTER, 1, 9, "DBEAFE")];
    if (config.hasTuLuan) r2.push(createCell("Tự luận", true, AlignmentType.CENTER, 2, tlCols, "DCFCE7"));
    matrixRows.push(new TableRow({ children: r2 }));

    matrixRows.push(new TableRow({
      children: [
        createCell("Nhiều lựa chọn", true, AlignmentType.CENTER, 1, 3, "BFDBFE"),
        createCell("Đúng - Sai (Ý)", true, AlignmentType.CENTER, 1, 3, "BFDBFE"),
        createCell(examConfig.isCauTruc4213 ? "Trả lời ngắn (Câu)" : "Trả lời ngắn (Ý)", true, AlignmentType.CENTER, 1, 3, "BFDBFE")
      ]
    }));

    const r4 = [
      createCell("B", false), createCell("TH", false), createCell("VD", false),
      createCell("B", false), createCell("TH", false), createCell("VD", false),
      createCell("B", false), createCell("TH", false), createCell("VD", false)
    ];
    if (config.hasTuLuan) {
      if (isNonKhtnSeparateVdc) {
        r4.push(createCell("Biết", false), createCell("Hiểu", false), createCell("VD", false), createCell("VDC", false));
      } else {
        r4.push(createCell("B", false), createCell("TH", false), createCell("VD", false));
      }
    }
    r4.push(
      createCell("B", false, AlignmentType.CENTER, 1, 1, "FFEDD5"),
      createCell("TH", false, AlignmentType.CENTER, 1, 1, "FFEDD5"),
      createCell("VD", false, AlignmentType.CENTER, 1, 1, "FFEDD5")
    );
    if (isNonKhtnSeparateVdc) {
      r4.push(createCell("VDC", false, AlignmentType.CENTER, 1, 1, "FEE2E2"));
    }
    matrixRows.push(new TableRow({ children: r4 }));
  }

  // Helper: Format tổng per ĐVKT dạng "1c+ 2 ý" (NLC = câu, ĐS/TLN/TL = ý) — giống UI (dùng cho môn non-KHTN)
  const formatDvLevelSummaryWord = (dv, level) => {
    const nlc = Number(dv.nhieuLuaChon?.[level]) || 0;
    let ds = Number(dv.dungSai?.[level]) || 0;
    if (level === 'vanDung' && !(isKHTNMon || isCauTrucToan8_5050)) ds += Number(dv.dungSai?.vanDungCao) || 0;
    const tln = config.hasTraLoiNgan ? (Number(dv.traLoiNgan?.[level]) || 0) : 0;
    const tl = config.hasTuLuan
      ? (Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0
          ? dv.tuLuan.subItems.filter(s => s.level === level).length
          : (Number(dv.tuLuan?.[level]) || 0))
      : 0;
    let totalCau = nlc;
    let totalY = ds + tln + tl;
    if (examConfig.isCauTruc4213) {
      totalCau = nlc + tln;
      totalY = ds + tl;
    }
    if (totalCau === 0 && totalY === 0) return '';
    if (totalCau > 0 && totalY === 0) return `${totalCau}`;
    if (totalCau === 0 && totalY > 0) return `${totalY} ý`;
    return `${totalCau}c+ ${totalY} ý`;
  };

  // Helper: Tính tổng điểm của 1 ĐVKT
  const getDvTotalPoints = (dv) => {
    const nlc = ((Number(dv.nhieuLuaChon?.biet) || 0) + (Number(dv.nhieuLuaChon?.hieu) || 0) + (Number(dv.nhieuLuaChon?.vanDung) || 0)) * examConfig.diemMoiCauP1;
    const ds = ((Number(dv.dungSai?.biet) || 0) + (Number(dv.dungSai?.hieu) || 0) + (Number(dv.dungSai?.vanDung) || 0) + (!isKHTNMon ? (Number(dv.dungSai?.vanDungCao) || 0) : 0)) * examConfig.diemMoiYP2;
    const tln = config.hasTraLoiNgan ? ((Number(dv.traLoiNgan?.biet) || 0) + (Number(dv.traLoiNgan?.hieu) || 0) + (Number(dv.traLoiNgan?.vanDung) || 0)) * examConfig.diemMoiYP3 : 0;
    const tl = config.hasTuLuan ? (Number(dv.tuLuan?.diemBiet) || 0) + (Number(dv.tuLuan?.diemHieu) || 0) + (Number(dv.tuLuan?.diemVanDung) || 0) + ((isKHTNMon || isCauTrucToan8_5050) ? (Number(dv.tuLuan?.diemVanDungCao) || 0) : 0) : 0;
    return nlc + ds + tln + tl;
  };

  let matrixStt = 1;
  matrix.forEach((topic, index) => {
    const dvList = topic.donViKienThuc || [];
    const dvCount = dvList.length;
    if (dvCount === 0) return;

    dvList.forEach((dv, dvIdx) => {
      const isFirst = dvIdx === 0;
      const cells = [];

      if (isFirst) {
        cells.push(createCell(matrixStt++, false, AlignmentType.CENTER, dvCount, 1));
        cells.push(createCell(topic.tenChuDe, false, AlignmentType.LEFT, dvCount, 1));
      }

      cells.push(createCell(dv.noiDung ? `- ${dv.noiDung}` : '', false, AlignmentType.LEFT, 1, 1, "", mathMode));

      // Cột NLC
      cells.push(createCellWithQ(fmtNLC(dv.nhieuLuaChon?.biet, 'biet', dv, 'nhieuLuaChon'), `${index}_${dvIdx}_nlc_biet`));
      cells.push(createCellWithQ(fmtNLC(dv.nhieuLuaChon?.hieu, 'hieu', dv, 'nhieuLuaChon'), `${index}_${dvIdx}_nlc_hieu`));
      cells.push(createCellWithQ(fmtNLC(dv.nhieuLuaChon?.vanDung, 'vanDung', dv, 'nhieuLuaChon'), `${index}_${dvIdx}_nlc_vanDung`));
      // Cột ĐS
      cells.push(createCellWithQ(fmtY(dv.dungSai?.biet, 'biet', dv, 'dungSai'), `${index}_${dvIdx}_ds_biet`));
      cells.push(createCellWithQ(fmtY(dv.dungSai?.hieu, 'hieu', dv, 'dungSai'), `${index}_${dvIdx}_ds_hieu`));
      cells.push(createCellWithQ(fmtY(dv.dungSai?.vanDung, 'vanDung', dv, 'dungSai'), `${index}_${dvIdx}_ds_vanDung`));
      // Cột TLN
      cells.push(config.hasTraLoiNgan ? createCellWithQ(examConfig.isCauTruc4213 ? fmtNLC(dv.traLoiNgan?.biet, 'biet', dv, 'traLoiNgan') : fmtY(dv.traLoiNgan?.biet, 'biet', dv, 'traLoiNgan'), `${index}_${dvIdx}_tln_biet`) : createCell(0));
      cells.push(config.hasTraLoiNgan ? createCellWithQ(examConfig.isCauTruc4213 ? fmtNLC(dv.traLoiNgan?.hieu, 'hieu', dv, 'traLoiNgan') : fmtY(dv.traLoiNgan?.hieu, 'hieu', dv, 'traLoiNgan'), `${index}_${dvIdx}_tln_hieu`) : createCell(0));
      cells.push(config.hasTraLoiNgan ? createCellWithQ(examConfig.isCauTruc4213 ? fmtNLC(dv.traLoiNgan?.vanDung, 'vanDung', dv, 'traLoiNgan') : fmtY(dv.traLoiNgan?.vanDung, 'vanDung', dv, 'traLoiNgan'), `${index}_${dvIdx}_tln_vanDung`) : createCell(0));
      if (config.hasTuLuan) {
        if (isKHTNMon) {
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.hieu, 'hieu', dv, 'tuLuan'), `${index}_${dvIdx}_tl_hieu`));
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.vanDung, 'vanDung', dv, 'tuLuan'), `${index}_${dvIdx}_tl_vanDung`));
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.vanDungCao, 'vanDungCao', dv, 'tuLuan'), `${index}_${dvIdx}_tl_vanDungCao`));
        } else {
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.biet, 'biet', dv, 'tuLuan'), `${index}_${dvIdx}_tl_biet`));
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.hieu, 'hieu', dv, 'tuLuan'), `${index}_${dvIdx}_tl_hieu`));
          cells.push(createCellWithQ(fmtY(dv.tuLuan?.vanDung, 'vanDung', dv, 'tuLuan'), `${index}_${dvIdx}_tl_vanDung`));
          if (isNonKhtnSeparateVdc) {
            cells.push(createCellWithQ(fmtY(dv.tuLuan?.vanDungCao, 'vanDungCao', dv, 'tuLuan'), `${index}_${dvIdx}_tl_vanDungCao`));
          }
        }
      }

      if (isKHTNMon || isNonKhtnSeparateVdc) {
        const bietPts = (Number(dv.nhieuLuaChon?.biet) || 0) * examConfig.diemMoiCauP1 + (Number(dv.dungSai?.biet) || 0) * examConfig.diemMoiYP2 + (Number(dv.traLoiNgan?.biet) || 0) * examConfig.diemMoiYP3 + (Number(dv.tuLuan?.diemBiet) || 0);
        const hieuPts = (Number(dv.nhieuLuaChon?.hieu) || 0) * examConfig.diemMoiCauP1 + (Number(dv.dungSai?.hieu) || 0) * examConfig.diemMoiYP2 + (Number(dv.traLoiNgan?.hieu) || 0) * examConfig.diemMoiYP3 + (Number(dv.tuLuan?.diemHieu) || 0);
        const vdPts = (Number(dv.nhieuLuaChon?.vanDung) || 0) * examConfig.diemMoiCauP1 + (Number(dv.dungSai?.vanDung) || 0) * examConfig.diemMoiYP2 + (Number(dv.traLoiNgan?.vanDung) || 0) * examConfig.diemMoiYP3 + (Number(dv.tuLuan?.diemVanDung) || 0);
        const vdcPts = (Number(dv.dungSai?.vanDungCao) || 0) * examConfig.diemMoiYP2 + (Number(dv.traLoiNgan?.vanDungCao) || 0) * examConfig.diemMoiYP3 + (Number(dv.tuLuan?.diemVanDungCao) || 0);

        const fmtPts = (p) => {
          const val = Math.round(p * 100) / 100;
          if (val <= 0) return '';
          return Number(val.toFixed(2)).toString().replace('.', ',');
        };

        cells.push(createCell(fmtPts(bietPts), isNonKhtnSeparateVdc, AlignmentType.CENTER, 1, 1, isNonKhtnSeparateVdc ? "FFEDD5" : ""));
        cells.push(createCell(fmtPts(hieuPts), isNonKhtnSeparateVdc, AlignmentType.CENTER, 1, 1, isNonKhtnSeparateVdc ? "FFEDD5" : ""));
        cells.push(createCell(fmtPts(vdPts), isNonKhtnSeparateVdc, AlignmentType.CENTER, 1, 1, isNonKhtnSeparateVdc ? "FFEDD5" : ""));
        cells.push(createCell(fmtPts(vdcPts), isNonKhtnSeparateVdc, AlignmentType.CENTER, 1, 1, isNonKhtnSeparateVdc ? "FEE2E2" : ""));

        const dvTotalPoints = bietPts + hieuPts + vdPts + vdcPts;
        const pctNum = Number(((dvTotalPoints / 10) * 100).toFixed(2)).toString().replace('.', ',');
        const dvPercent = dvTotalPoints > 0 ? (isNonKhtnSeparateVdc ? `${pctNum}%` : pctNum) : '';
        cells.push(createCell(dvPercent, isNonKhtnSeparateVdc, AlignmentType.CENTER));
      } else {
        cells.push(createCell(formatDvLevelSummaryWord(dv, 'biet'), true, AlignmentType.CENTER, 1, 1, "FFEDD5"));
        cells.push(createCell(formatDvLevelSummaryWord(dv, 'hieu'), true, AlignmentType.CENTER, 1, 1, "FFEDD5"));
        cells.push(createCell(formatDvLevelSummaryWord(dv, 'vanDung'), true, AlignmentType.CENTER, 1, 1, "FFEDD5"));
        const dvTotalPoints = getDvTotalPoints(dv);
        const dvPercent = Number(((dvTotalPoints / 10) * 100).toFixed(2)).toString().replace('.', ',') + "%";
        cells.push(createCell(dvPercent, true, AlignmentType.CENTER));
      }

      matrixRows.push(new TableRow({ children: cells }));
    });
  });

  if (isKHTNMon) {
    // FOOTER BẢNG 1: KHTN (Khớp 100% mẫu MA_TRAN_CUỐI_HK 2_KHTN7_YẾN 26-27_SUA.docx)
    const nlcB = sumCount('nhieuLuaChon', 'biet');
    const nlcH = sumCount('nhieuLuaChon', 'hieu');
    const nlcVD = sumCount('nhieuLuaChon', 'vanDung');

    const dsB = sumCount('dungSai', 'biet');
    const dsH = sumCount('dungSai', 'hieu');
    const dsVD = sumCount('dungSai', 'vanDung');

    const tlnB = sumCount('traLoiNgan', 'biet');
    const tlnH = sumCount('traLoiNgan', 'hieu');
    const tlnVD = sumCount('traLoiNgan', 'vanDung');

    const storeState = useExamStore.getState();
    const fmtNum2 = (val) => {
      const v = Math.round((Number(val) || 0) * 100) / 100;
      if (v <= 0) return '';
      return Number(v.toFixed(2)).toString().replace('.', ',');
    };
    const fmtTLCauMatrix = (lvl) => {
      const c = getTuLuanCauCount(matrix, lvl, storeState?.tuLuanConfig);
      return fmtNum2(c);
    };
    const khtnGrandTotalCau = getLevelTotalQuestions('biet') + getLevelTotalQuestions('hieu') + getLevelTotalQuestions('vanDung') + getLevelTotalQuestions('vanDungCao');

    // Dòng 1: Tổng số câu/lệnh hỏi
    const row1Cells = [
      createCell("Tổng số câu/lệnh hỏi", true, AlignmentType.CENTER, 1, 3, "E2E8F0"),
      createCell(nlcB || ''), createCell(nlcH || ''), createCell(nlcVD || ''),
      createCell(isCauTrucKHTNVao10 ? fmtDsCauWord(dsB) : fmtDsCauMatrix(dsB)),
      createCell(isCauTrucKHTNVao10 ? fmtDsCauWord(dsH) : fmtDsCauMatrix(dsH)),
      createCell(isCauTrucKHTNVao10 ? fmtDsCauWord(dsVD) : fmtDsCauMatrix(dsVD)),
      createCell(tlnB || ''), createCell(tlnH || ''), createCell(tlnVD || '')
    ];
    if (hasTL) {
      row1Cells.push(createCell(fmtTLCauMatrix('hieu')), createCell(fmtTLCauMatrix('vanDung')), createCell(fmtTLCauMatrix('vanDungCao')));
    }
    row1Cells.push(
      createCell(fmtNum2(getLevelTotalQuestions('biet')), true),
      createCell(fmtNum2(getLevelTotalQuestions('hieu')), true),
      createCell(fmtNum2(getLevelTotalQuestions('vanDung')), true),
      createCell(fmtNum2(getLevelTotalQuestions('vanDungCao')), true),
      createCell(fmtNum2(khtnGrandTotalCau), true)
    );
    matrixRows.push(new TableRow({ children: row1Cells }));

    // Dòng 2: Tổng số điểm
    const ptsB = getLevelTotalPoints('biet');
    const ptsH = getLevelTotalPoints('hieu');
    const ptsVD = getLevelTotalPoints('vanDung');
    const ptsVDC = getLevelTotalPoints('vanDungCao');
    const ptsTotal = ptsB + ptsH + ptsVD + ptsVDC;

    const tlH = hasTL ? (matrix || []).reduce((sum, topic) => sum + getTopicTuLuanDiem(topic, 'diemHieu'), 0) : 0;
    const tlVD = hasTL ? (matrix || []).reduce((sum, topic) => sum + getTopicTuLuanDiem(topic, 'diemVanDung'), 0) : 0;
    const tlVDC = hasTL ? (matrix || []).reduce((sum, topic) => sum + getTopicTuLuanDiem(topic, 'diemVanDungCao'), 0) : 0;

    const row2Cells = [
      createCell("Tổng số điểm", true, AlignmentType.CENTER, 1, 3, "CBD5E1"),
      createCell(fmtNum2(nlcB * examConfig.diemMoiCauP1)),
      createCell(fmtNum2(nlcH * examConfig.diemMoiCauP1)),
      createCell(fmtNum2(nlcVD * examConfig.diemMoiCauP1)),
      createCell(fmtNum2(dsB * examConfig.diemMoiYP2)),
      createCell(fmtNum2(dsH * examConfig.diemMoiYP2)),
      createCell(fmtNum2(dsVD * examConfig.diemMoiYP2)),
      createCell(fmtNum2(tlnB * examConfig.diemMoiYP3)),
      createCell(fmtNum2(tlnH * examConfig.diemMoiYP3)),
      createCell(fmtNum2(tlnVD * examConfig.diemMoiYP3))
    ];
    if (hasTL) {
      row2Cells.push(
        createCell(fmtNum2(tlH)),
        createCell(fmtNum2(tlVD)),
        createCell(fmtNum2(tlVDC))
      );
    }
    row2Cells.push(
      createCell(fmtNum2(ptsB), true),
      createCell(fmtNum2(ptsH), true),
      createCell(fmtNum2(ptsVD), true),
      createCell(fmtNum2(ptsVDC), true),
      createCell(fmtNum2(ptsTotal), true)
    );
    matrixRows.push(new TableRow({ children: row2Cells }));

    // Dòng 3: Tỉ lệ %
    const row3Cells = [
      createCell("Tỉ lệ %", true, AlignmentType.CENTER, 1, 3, "E2E8F0"),
      createCell(fmtNum2((nlcB * examConfig.diemMoiCauP1 / 10) * 100)),
      createCell(fmtNum2((nlcH * examConfig.diemMoiCauP1 / 10) * 100)),
      createCell(fmtNum2((nlcVD * examConfig.diemMoiCauP1 / 10) * 100)),
      createCell(fmtNum2((dsB * examConfig.diemMoiYP2 / 10) * 100)),
      createCell(fmtNum2((dsH * examConfig.diemMoiYP2 / 10) * 100)),
      createCell(fmtNum2((dsVD * examConfig.diemMoiYP2 / 10) * 100)),
      createCell(fmtNum2((tlnB * examConfig.diemMoiYP3 / 10) * 100)),
      createCell(fmtNum2((tlnH * examConfig.diemMoiYP3 / 10) * 100)),
      createCell(fmtNum2((tlnVD * examConfig.diemMoiYP3 / 10) * 100))
    ];
    if (hasTL) {
      row3Cells.push(
        createCell(fmtNum2((tlH / 10) * 100)),
        createCell(fmtNum2((tlVD / 10) * 100)),
        createCell(fmtNum2((tlVDC / 10) * 100))
      );
    }
    row3Cells.push(
      createCell(fmtNum2((ptsB / 10) * 100), true),
      createCell(fmtNum2((ptsH / 10) * 100), true),
      createCell(fmtNum2((ptsVD / 10) * 100), true),
      createCell(fmtNum2((ptsVDC / 10) * 100), true),
      createCell("100", true)
    );
    matrixRows.push(new TableRow({ children: row3Cells }));
  } else {
    // Non-KHTN (bao gồm cả Toán 8 50-50 và Công nghệ 8 70-30): 4 dòng tổng t1, t2, t3, t4 khớp 100% Web UI (Step2_MatrixBuilder.jsx)
    const tlColSpan = isNonKhtnSeparateVdc ? 4 : 3;
    const fmtNumClean = (val) => {
      const v = Math.round((Number(val) || 0) * 100) / 100;
      return Number(v.toFixed(2)).toString().replace('.', ',');
    };
    const fmtPctClean = (val) => {
      const v = Math.round(((Number(val) || 0) / 10) * 100 * 100) / 100;
      return Number(v.toFixed(2)).toString().replace('.', ',') + "%";
    };

    const t1 = [
      createCell("Tổng (Ý)", true, AlignmentType.CENTER, 1, 3, "E2E8F0"),
      createCell(sumCount('nhieuLuaChon', 'biet')),
      createCell(sumCount('nhieuLuaChon', 'hieu')),
      createCell(sumCount('nhieuLuaChon', 'vanDung')),
      createCell(sumCount('dungSai', 'biet')),
      createCell(sumCount('dungSai', 'hieu')),
      createCell(sumCount('dungSai', 'vanDung')),
      createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'biet') : 0),
      createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'hieu') : 0),
      createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'vanDung') : 0)
    ];
    if (config.hasTuLuan) {
      t1.push(
        createCell(sumCount('tuLuan', 'biet')),
        createCell(sumCount('tuLuan', 'hieu')),
        createCell(sumCount('tuLuan', 'vanDung'))
      );
      if (isNonKhtnSeparateVdc) t1.push(createCell(sumCount('tuLuan', 'vanDungCao')));
    }
    t1.push(
      createCell(getLevelTotalItems('biet'), true, AlignmentType.CENTER),
      createCell(getLevelTotalItems('hieu'), true, AlignmentType.CENTER),
      createCell(getLevelTotalItems('vanDung'), true, AlignmentType.CENTER)
    );
    if (isNonKhtnSeparateVdc) t1.push(createCell(getLevelTotalItems('vanDungCao'), true, AlignmentType.CENTER));
    t1.push(createCell("", false));
    matrixRows.push(new TableRow({ children: t1 }));

    const fmtDsCau = (level) => {
      const y = sumCount('dungSai', level);
      if (y === 0) return '';
      const cau = y * 0.25;
      const cauStr = cau % 1 === 0 ? String(cau) : Number(cau.toFixed(2)).toString().replace('.', ',');
      return `${cauStr} (${y} \u00fd)`;
    };
    const storeState = useExamStore.getState();
    const fmtTongCau = (level) => {
      const tlCau = config.hasTuLuan ? getTuLuanCauCount(matrix, level, storeState?.tuLuanConfig) : 0;
      const nlc = sumCount('nhieuLuaChon', level);
      const tln = config.hasTraLoiNgan ? sumCount('traLoiNgan', level) : 0;
      const tlInt = Math.floor(tlCau);
      const c = nlc + tln + tlInt;

      let dsCount = sumCount('dungSai', level);
      if (level === 'vanDungCao') dsCount = 0;
      const y = dsCount;

      const tlRem = tlCau - tlInt;
      if (tlRem > 0) {
        const cauVal = Math.round((c + tlRem) * 100) / 100;
        const cauStr = cauVal % 1 === 0 ? String(cauVal) : Number(cauVal.toFixed(2)).toString().replace('.', ',');
        return y > 0 ? `${cauStr}c+ ${y} \u00fd` : `${cauStr}c`;
      }

      if (c === 0 && y === 0) return '';
      if (c > 0 && y === 0) return `${c}`;
      if (c === 0 && y > 0) return `${y} \u00fd`;
      return `${c}c+ ${y} \u00fd`;
    };
    const grandTotalCau = Math.round((
      getLevelTotalQuestions('biet') +
      getLevelTotalQuestions('hieu') +
      getLevelTotalQuestions('vanDung') +
      (isNonKhtnSeparateVdc ? getLevelTotalQuestions('vanDungCao') : 0)
    ) * 100) / 100;

    const t2 = [
      createCell("T\u1ed5ng s\u1ed1 c\u00e2u", true, AlignmentType.RIGHT, 1, 3, "F1F5F9"),
      createCell(sumCount('nhieuLuaChon', 'biet') || '', true, AlignmentType.CENTER),
      createCell(sumCount('nhieuLuaChon', 'hieu') || '', true, AlignmentType.CENTER),
      createCell(sumCount('nhieuLuaChon', 'vanDung') || '', true, AlignmentType.CENTER),
      createCell(fmtDsCau('biet'), true, AlignmentType.CENTER),
      createCell(fmtDsCau('hieu'), true, AlignmentType.CENTER),
      createCell(fmtDsCau('vanDung'), true, AlignmentType.CENTER),
      createCell(config.hasTraLoiNgan ? (sumCount('traLoiNgan', 'biet') || '') : '', true, AlignmentType.CENTER),
      createCell(config.hasTraLoiNgan ? (sumCount('traLoiNgan', 'hieu') || '') : '', true, AlignmentType.CENTER),
      createCell(config.hasTraLoiNgan ? (sumCount('traLoiNgan', 'vanDung') || '') : '', true, AlignmentType.CENTER)
    ];
    if (config.hasTuLuan) {
      const fmtTLCauMatrixNonKhtn = (lvl) => {
        const c = getTuLuanCauCount(matrix, lvl, storeState?.tuLuanConfig);
        if (c === 0) return '';
        const cStr = c % 1 === 0 ? String(c) : Number(c.toFixed(2)).toString().replace('.', ',');
        const tlKey = lvl === 'biet' ? 'diemBiet' : lvl === 'hieu' ? 'diemHieu' : lvl === 'vanDungCao' ? 'diemVanDungCao' : 'diemVanDung';
        const diem = Math.round((matrix || []).reduce((sum, topic) => sum + getTopicTuLuanDiem(topic, tlKey), 0) * 100) / 100;
        if (diem > 0) {
          const diemStr = String(diem).replace('.', ',');
          return `${cStr} (${diemStr} \u0111i\u1ec3m)`;
        }
        return cStr;
      };
      t2.push(
        createCell(fmtTLCauMatrixNonKhtn('biet'), true, AlignmentType.CENTER),
        createCell(fmtTLCauMatrixNonKhtn('hieu'), true, AlignmentType.CENTER),
        createCell(fmtTLCauMatrixNonKhtn('vanDung'), true, AlignmentType.CENTER)
      );
      if (isNonKhtnSeparateVdc) t2.push(createCell(fmtTLCauMatrixNonKhtn('vanDungCao'), true, AlignmentType.CENTER));
    }
    t2.push(
      createCell(fmtTongCau('biet'), true, AlignmentType.CENTER),
      createCell(fmtTongCau('hieu'), true, AlignmentType.CENTER),
      createCell(fmtTongCau('vanDung'), true, AlignmentType.CENTER)
    );
    if (isNonKhtnSeparateVdc) t2.push(createCell(fmtTongCau('vanDungCao'), true, AlignmentType.CENTER));
    t2.push(createCell(fmtNumClean(grandTotalCau), true, AlignmentType.CENTER));
    matrixRows.push(new TableRow({ children: t2 }));

    const t3 = [
      createCell("Tổng điểm", true, AlignmentType.CENTER, 1, 3, "CBD5E1"),
      createCell(fmtNumClean(getColumnTotalPoints('nhieuLuaChon')), true, AlignmentType.CENTER, 1, 3),
      createCell(fmtNumClean(getColumnTotalPoints('dungSai')), true, AlignmentType.CENTER, 1, 3),
      createCell(fmtNumClean(getColumnTotalPoints('traLoiNgan')), true, AlignmentType.CENTER, 1, 3)
    ];
    if (config.hasTuLuan) t3.push(createCell(fmtNumClean(getColumnTotalPoints('tuLuan')), true, AlignmentType.CENTER, 1, tlColSpan));
    t3.push(
      createCell(fmtNumClean(getLevelTotalPoints('biet')), true, AlignmentType.CENTER),
      createCell(fmtNumClean(getLevelTotalPoints('hieu')), true, AlignmentType.CENTER),
      createCell(fmtNumClean(getLevelTotalPoints('vanDung')), true, AlignmentType.CENTER)
    );
    if (isNonKhtnSeparateVdc) t3.push(createCell(fmtNumClean(getLevelTotalPoints('vanDungCao')), true, AlignmentType.CENTER));
    t3.push(createCell(fmtNumClean(getGrandTotalPoints()), true, AlignmentType.CENTER));
    matrixRows.push(new TableRow({ children: t3 }));

    const t4 = [
      createCell("Tỉ lệ %", true, AlignmentType.CENTER, 1, 3, "E2E8F0"),
      createCell(fmtPctClean(getColumnTotalPoints('nhieuLuaChon')), true, AlignmentType.CENTER, 1, 3),
      createCell(fmtPctClean(getColumnTotalPoints('dungSai')), true, AlignmentType.CENTER, 1, 3),
      createCell(config.hasTraLoiNgan ? fmtPctClean(getColumnTotalPoints('traLoiNgan')) : "0%", true, AlignmentType.CENTER, 1, 3)
    ];
    if (config.hasTuLuan) t4.push(createCell(fmtPctClean(getColumnTotalPoints('tuLuan')), true, AlignmentType.CENTER, 1, tlColSpan));
    t4.push(
      createCell(fmtPctClean(getLevelTotalPoints('biet')), true, AlignmentType.CENTER),
      createCell(fmtPctClean(getLevelTotalPoints('hieu')), true, AlignmentType.CENTER),
      createCell(fmtPctClean(getLevelTotalPoints('vanDung')), true, AlignmentType.CENTER)
    );
    if (isNonKhtnSeparateVdc) t4.push(createCell(fmtPctClean(getLevelTotalPoints('vanDungCao')), true, AlignmentType.CENTER));
    t4.push(createCell(fmtPctClean(getGrandTotalPoints()), true, AlignmentType.CENTER));
    matrixRows.push(new TableRow({ children: t4 }));
  }


  // ==================== BẢNG 2: ĐẶC TẢ ====================
  const specRows = [];
  specRows.push(new TableRow({ children: [
    createCell("TT", true, AlignmentType.CENTER, 4, 1, "E2E8F0"), createCell("Chủ đề/Chương", true, AlignmentType.CENTER, 4, 1, "E2E8F0"), createCell("Nội dung/Đơn vị KT", true, AlignmentType.CENTER, 4, 1, "E2E8F0"), createCell("Yêu cầu cần đạt", true, AlignmentType.CENTER, 4, 1, "FEF08A"), createCell("Số câu hỏi ở các mức độ", true, AlignmentType.CENTER, 1, config.hasTuLuan ? (hasSeparateVdc ? 13 : 12) : 9, "E2E8F0")
  ] }));
  const sr2 = [createCell("TNKQ", true, AlignmentType.CENTER, 1, 9, "DBEAFE")];
  if (config.hasTuLuan) sr2.push(createCell("Tự luận", true, AlignmentType.CENTER, 2, hasSeparateVdc ? 4 : 3, "DCFCE7"));
  specRows.push(new TableRow({ children: sr2 }));
  specRows.push(new TableRow({ children: [createCell("Nhiều lựa chọn", true, AlignmentType.CENTER, 1, 3, "BFDBFE"), createCell("Đúng - Sai (Ý)", true, AlignmentType.CENTER, 1, 3, "BFDBFE"), createCell(examConfig.isCauTruc4213 ? "Trả lời ngắn (Câu)" : "Trả lời ngắn (Ý)", true, AlignmentType.CENTER, 1, 3, "BFDBFE")] }));
  const sr4 = [createCell("B", false), createCell("TH", false), createCell("VD", false), createCell("B", false), createCell("TH", false), createCell("VD", false), createCell("B", false), createCell("TH", false), createCell("VD", false)];
  if (config.hasTuLuan) {
    sr4.push(createCell("B", false), createCell("TH", false), createCell("VD", false));
    if (hasSeparateVdc) sr4.push(createCell("VDC", false));
  }
  specRows.push(new TableRow({ children: sr4 }));

  let specStt = 1;
  matrix.forEach((topic, index) => {
    const dvList = topic.donViKienThuc || [];
    if (dvList.length === 0) return;

    const topicTotalRows = dvList.reduce((sum, dv) => {
      const active = getActiveLevelsForDv(dv, hasSeparateVdc, config.hasTraLoiNgan, config.hasTuLuan);
      return sum + active.length;
    }, 0) || 1;

    let isFirstTopicRow = true;

    dvList.forEach((dv, dvIdx) => {
      const activeLevels = getActiveLevelsForDv(dv, hasSeparateVdc, config.hasTraLoiNgan, config.hasTuLuan);
      const dvTotalRows = activeLevels.length;
      const { parsed: parsedYccd } = getDisplayYccdMap(dv.yeuCauCanDat || '', activeLevels);

      activeLevels.forEach((lvl, lvlIdx) => {
        const isFirstDvRow = lvlIdx === 0;
        const cells = [];

        if (isFirstTopicRow) {
          cells.push(createCell(specStt++, false, AlignmentType.CENTER, topicTotalRows, 1));
          cells.push(createCell(topic.tenChuDe, false, AlignmentType.LEFT, topicTotalRows, 1));
        }

        if (isFirstDvRow) {
          cells.push(createCell(dv.noiDung ? `- ${dv.noiDung}` : '', false, AlignmentType.LEFT, dvTotalRows, 1, "", mathMode));
        }

        const levelYccd = parsedYccd[lvl] || '';
        const rowActiveCode = isKHTNMon ? getRowKhtnCode(dv, lvl, levelYccd) : null;
        const cleanRowCode = rowActiveCode ? rowActiveCode.replace(/[\[\]]/g, '').trim() : '';
        const ycP = [
          new Paragraph({
            alignment: AlignmentType.LEFT,
            children: [
              new TextRun({
                text: isKHTNMon && cleanRowCode ? `* ${formatLevelDisplayName(lvl)} (${cleanRowCode}):` : `* ${formatLevelDisplayName(lvl)}:`,
                font: "Times New Roman",
                size: 26,
                bold: true
              })
            ]
          })
        ];
        if (levelYccd) {
          levelYccd.split('\n').forEach(line => {
            if (line.trim()) {
              const cleanLine = line.replace(/\[(NT[1-7]|TH[1-6]|VD[12])\]/g, '$1');
              ycP.push(new Paragraph({
                alignment: AlignmentType.LEFT,
                children: parseMixedTextToRuns(cleanLine, 26, "Times New Roman", mathMode)
              }));
            }
          });
        }
        cells.push(new TableCell({
          children: ycP
        }));

        // Cột NLC — chỉ điền nếu đúng level của dòng hiện tại
        cells.push(lvl === 'biet' ? createCellWithQ(fmtNLC(dv.nhieuLuaChon?.biet, 'biet', dv, 'nhieuLuaChon', rowActiveCode), `${index}_${dvIdx}_nlc_biet`, true) : createCell(""));
        cells.push(lvl === 'hieu' ? createCellWithQ(fmtNLC(dv.nhieuLuaChon?.hieu, 'hieu', dv, 'nhieuLuaChon', rowActiveCode), `${index}_${dvIdx}_nlc_hieu`, true) : createCell(""));
        cells.push(lvl === 'vanDung' ? createCellWithQ(fmtNLC(dv.nhieuLuaChon?.vanDung, 'vanDung', dv, 'nhieuLuaChon', rowActiveCode), `${index}_${dvIdx}_nlc_vanDung`, true) : createCell(""));

        // Cột ĐS — chỉ điền nếu đúng level của dòng hiện tại
        cells.push(lvl === 'biet' ? createCellWithQ(fmtY(dv.dungSai?.biet, 'biet', dv, 'dungSai', rowActiveCode), `${index}_${dvIdx}_ds_biet`, true) : createCell(""));
        cells.push(lvl === 'hieu' ? createCellWithQ(fmtY(dv.dungSai?.hieu, 'hieu', dv, 'dungSai', rowActiveCode), `${index}_${dvIdx}_ds_hieu`, true) : createCell(""));
        cells.push(lvl === 'vanDung' ? createCellWithQ(fmtY((dv.dungSai?.vanDung || 0) + (!isKHTNMon ? (dv.dungSai?.vanDungCao || 0) : 0), 'vanDung', dv, 'dungSai', rowActiveCode), `${index}_${dvIdx}_ds_vanDung`, true) : createCell(""));

        // Cột TLN — chỉ điền nếu đúng level của dòng hiện tại
        cells.push(config.hasTraLoiNgan ? (lvl === 'biet' ? createCellWithQ(fmtY(dv.traLoiNgan?.biet, 'biet', dv, 'traLoiNgan', rowActiveCode), `${index}_${dvIdx}_tln_biet`, true) : createCell("")) : createCell(0));
        cells.push(config.hasTraLoiNgan ? (lvl === 'hieu' ? createCellWithQ(fmtY(dv.traLoiNgan?.hieu, 'hieu', dv, 'traLoiNgan', rowActiveCode), `${index}_${dvIdx}_tln_hieu`, true) : createCell("")) : createCell(0));
        cells.push(config.hasTraLoiNgan ? (lvl === 'vanDung' ? createCellWithQ(fmtY(dv.traLoiNgan?.vanDung, 'vanDung', dv, 'traLoiNgan', rowActiveCode), `${index}_${dvIdx}_tln_vanDung`, true) : createCell("")) : createCell(0));

        // Cột TL — chỉ điền nếu đúng level của dòng hiện tại
        if (config.hasTuLuan) {
          cells.push(lvl === 'biet' ? createCellWithQ(fmtY(dv.tuLuan?.biet, 'biet', dv, 'tuLuan', rowActiveCode), `${index}_${dvIdx}_tl_biet`, true) : createCell(""));
          cells.push(lvl === 'hieu' ? createCellWithQ(fmtY(dv.tuLuan?.hieu, 'hieu', dv, 'tuLuan', rowActiveCode), `${index}_${dvIdx}_tl_hieu`, true) : createCell(""));
          cells.push(lvl === 'vanDung' ? createCellWithQ(fmtY(dv.tuLuan?.vanDung, 'vanDung', dv, 'tuLuan', rowActiveCode), `${index}_${dvIdx}_tl_vanDung`, true) : createCell(""));
          if (hasSeparateVdc) {
            cells.push(lvl === 'vanDungCao' ? createCellWithQ(fmtY(dv.tuLuan?.vanDungCao, 'vanDungCao', dv, 'tuLuan', rowActiveCode), `${index}_${dvIdx}_tl_vanDungCao`, true) : createCell(""));
          }
        }

        specRows.push(new TableRow({ children: cells }));
        isFirstTopicRow = false;
      });
    });
  });

  const tot1 = [
    createCell("Tổng (Ý)", true, AlignmentType.CENTER, 1, 4, "E2E8F0"), createCell(sumCount('nhieuLuaChon', 'biet')), createCell(sumCount('nhieuLuaChon', 'hieu')), createCell(sumCount('nhieuLuaChon', 'vanDung')), createCell(sumCount('dungSai', 'biet')), createCell(sumCount('dungSai', 'hieu')), createCell(sumCount('dungSai', 'vanDung')), createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'biet') : 0), createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'hieu') : 0), createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'vanDung') : 0)
  ];
  if (config.hasTuLuan) {
    tot1.push(createCell(sumCount('tuLuan', 'biet')), createCell(sumCount('tuLuan', 'hieu')), createCell(sumCount('tuLuan', 'vanDung')));
    if (hasSeparateVdc) tot1.push(createCell(sumCount('tuLuan', 'vanDungCao')));
  }
  specRows.push(new TableRow({ children: tot1 }));

  const tot2 = [
    createCell("Tổng số câu", true, AlignmentType.CENTER, 1, 4, "F1F5F9"),
    createCell(sumCount('nhieuLuaChon', 'biet')),
    createCell(sumCount('nhieuLuaChon', 'hieu')),
    createCell(sumCount('nhieuLuaChon', 'vanDung')),
    createCell((isCauTrucKHTNVao10 || !isKHTNMon) ? (fmtDsCauWord(sumCount('dungSai', 'biet')) || 0) : (fmtDsCauMatrix(sumCount('dungSai', 'biet')) || 0)),
    createCell((isCauTrucKHTNVao10 || !isKHTNMon) ? (fmtDsCauWord(sumCount('dungSai', 'hieu')) || 0) : (fmtDsCauMatrix(sumCount('dungSai', 'hieu')) || 0)),
    createCell((isCauTrucKHTNVao10 || !isKHTNMon) ? (fmtDsCauWord(sumCount('dungSai', 'vanDung')) || 0) : (fmtDsCauMatrix(sumCount('dungSai', 'vanDung')) || 0)),
    createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'biet') : 0),
    createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'hieu') : 0),
    createCell(config.hasTraLoiNgan ? sumCount('traLoiNgan', 'vanDung') : 0)
  ];
  if (config.hasTuLuan) {
    const storeState = useExamStore.getState();
    const formatTLCau = (lvl) => {
      const c = getTuLuanCauCount(matrix, lvl, storeState?.tuLuanConfig);
      if (c === 0) return "";
      const cStr = c % 1 === 0 ? String(c) : Number(c.toFixed(2)).toString().replace('.', ',');
      const tlKey = lvl === 'biet' ? 'diemBiet' : lvl === 'hieu' ? 'diemHieu' : lvl === 'vanDungCao' ? 'diemVanDungCao' : 'diemVanDung';
      const diem = Math.round((matrix || []).reduce((sum, topic) => sum + getTopicTuLuanDiem(topic, tlKey), 0) * 100) / 100;
      if (diem > 0) {
        const diemStr = String(diem).replace('.', ',');
        return `${cStr} (${diemStr} điểm)`;
      }
      return cStr;
    };
    tot2.push(createCell(formatTLCau('biet')), createCell(formatTLCau('hieu')), createCell(formatTLCau('vanDung')));
    if (hasSeparateVdc) tot2.push(createCell(formatTLCau('vanDungCao')));
  }
  specRows.push(new TableRow({ children: tot2 }));
  const specTotDiem = [
    createCell("Tổng điểm", true, AlignmentType.CENTER, 1, 4, "CBD5E1"), createCell(getColumnTotalPoints('nhieuLuaChon'), true, AlignmentType.CENTER, 1, 3), createCell(getColumnTotalPoints('dungSai'), true, AlignmentType.CENTER, 1, 3), createCell(config.hasTraLoiNgan ? getColumnTotalPoints('traLoiNgan') : 0, true, AlignmentType.CENTER, 1, 3)
  ];
  if (config.hasTuLuan) specTotDiem.push(createCell(getColumnTotalPoints('tuLuan'), true, AlignmentType.CENTER, 1, hasSeparateVdc ? 4 : 3));
  specRows.push(new TableRow({ children: specTotDiem }));

  const specTotTiLe = [
    createCell("Tỉ lệ %", true, AlignmentType.CENTER, 1, 4, "E2E8F0"), createCell(((getColumnTotalPoints('nhieuLuaChon') / 10) * 100).toFixed(1).replace('.0', '') + "%", true, AlignmentType.CENTER, 1, 3), createCell(((getColumnTotalPoints('dungSai') / 10) * 100).toFixed(1).replace('.0', '') + "%", true, AlignmentType.CENTER, 1, 3), createCell(config.hasTraLoiNgan ? ((getColumnTotalPoints('traLoiNgan') / 10) * 100).toFixed(1).replace('.0', '') + "%" : "0%", true, AlignmentType.CENTER, 1, 3)
  ];
  if (config.hasTuLuan) specTotTiLe.push(createCell(((getColumnTotalPoints('tuLuan') / 10) * 100).toFixed(1).replace('.0', '') + "%", true, AlignmentType.CENTER, 1, hasSeparateVdc ? 4 : 3));
  specRows.push(new TableRow({ children: specTotTiLe }));

  // ==================== BẢNG 3: KHUNG ĐỀ THI / ĐỀ THI AI ====================
  let examParagraphs = [
    new Paragraph({ text: "3. KHUNG ĐỀ KIỂM TRA", heading: HeadingLevel.HEADING_2, alignment: AlignmentType.CENTER, spacing: { before: 600, after: 300 } })
  ];

  const getTotalY = (typeKey) => {
    let total = 0;
    matrix.forEach(t => {
      (t.donViKienThuc || []).forEach(dv => {
        ['biet', 'hieu', 'vanDung'].forEach(lvl => {
          total += Number(dv[typeKey]?.[lvl]) || 0;
        });
      });
    });
    return total;
  };

  // Tính số câu TL theo logic nhóm ĐVKT, tối đa 2 ý/câu (đồng bộ Step4) hoặc theo Chủ đề nếu là Sinh đề nhanh
  const computeTLCauCount = () => {
    const storeState = useExamStore.getState();
    const tuLuanConfig = storeState.tuLuanConfig;
    if (isCauTrucToan8_5050) return 5;
    if (isCauTrucCongNghe8_7030) return 2;
    const hasManualTLConfig = tuLuanConfig?.enabled && tuLuanConfig?.questions?.length > 0 && tuLuanConfig.questions.some(q => q.subItems?.length > 0);
    if (hasManualTLConfig) {
        return tuLuanConfig.questions.length;
    }

    if (config?.isQuickFlow) {
      // Logic Sinh đề nhanh: Nhóm các ý tự luận theo Chủ đề, chunk bằng chunkTL
      const chunkTL = (items) => {
        const total = items.length;
        if (total === 0) return [];
        if (total === 1) return [items];
        if (total === 2) return [items];
        if (total === 3) return [items];
        if (total === 4) return [items.slice(0, 2), items.slice(2, 4)];
        if (total === 5) return [items.slice(0, 3), items.slice(3, 5)];
        const chunks = [];
        let i = 0;
        let remain = total;
        while (remain > 0) {
          if (remain === 4) {
            chunks.push(items.slice(i, i + 2));
            chunks.push(items.slice(i + 2, i + 4));
            break;
          } else if (remain === 2) {
            chunks.push(items.slice(i, i + 2));
            break;
          } else {
            const take = Math.min(3, remain);
            chunks.push(items.slice(i, i + take));
            i += take;
            remain -= take;
          }
        }
        return chunks;
      };

      const tlItems = [];
      matrix.forEach((topic) => {
        const tenChuDe = topic.tenChuDe || 'Chủ đề chưa đặt tên';
        (topic.donViKienThuc || []).forEach(dv => {
          ['biet', 'hieu', 'vanDung', ...(hasSeparateVdc ? ['vanDungCao'] : [])].forEach(lvl => {
            const count = Number(dv.tuLuan?.[lvl]) || 0;
            for (let i = 0; i < count; i++) {
              tlItems.push({ tenChuDe });
            }
          });
        });
      });

      if (tlItems.length === 0) return 0;

      const byChuDe = {};
      tlItems.forEach(item => {
        if (!byChuDe[item.tenChuDe]) byChuDe[item.tenChuDe] = [];
        byChuDe[item.tenChuDe].push(item);
      });

      let total = 0;
      Object.keys(byChuDe).forEach(chuDe => {
        const itemsInChuDe = byChuDe[chuDe];
        total += chunkTL(itemsInChuDe).length;
      });
      return total;
    }

    const items = [];
    matrix.forEach(t => {
      (t.donViKienThuc || []).forEach(dv => {
        ['biet', 'hieu', 'vanDung', ...(hasSeparateVdc ? ['vanDungCao'] : [])].forEach(lvl => {
          const count = Number(dv.tuLuan?.[lvl]) || 0;
          for (let i = 0; i < count; i++) items.push(dv.noiDung || '');
        });
      });
    });
    if (examConfig.isCauTruc4213 || isKHTNMon) return items.length;
    const groups = {};
    items.forEach(dvkt => {
      if (!groups[dvkt]) groups[dvkt] = 0;
      groups[dvkt]++;
    });
    let total = 0;
    Object.values(groups).forEach(cnt => { total += Math.ceil(cnt / 2); });
    return total;
  };

  if (generatedExam && generatedExam.trim() !== '') {
    const aiParagraphs = parseMarkdownToDocx(generatedExam);
    examParagraphs = examParagraphs.concat(aiParagraphs);
  } else {
    // ---- ĐÂY LÀ PHẦN XUẤT KHUNG ĐỀ (TỪ examSlots HOẶC PLACEHOLDER) ----
    const getFlatItems = (typeKey) => {
      if (typeKey === 'dungSai') {
        const buckets = { biet: [], hieu: [], vanDung: [], vanDungCao: [] };
        matrix.forEach(t => {
          (t.donViKienThuc || []).forEach(dv => {
            ['biet', 'hieu', 'vanDung', ...(isKHTNMon ? ['vanDungCao'] : [])].forEach(lvl => {
              const numQ = Number(dv[typeKey]?.[lvl]) || 0;
              for (let i = 0; i < numQ; i++) {
                let d = 1.0;
                let cb = '';
                const m = dv.indicatorMap?.[`${typeKey}_${lvl}_${i}`];
                if (m && m.code) cb = m.code;
                if (!cb) cb = getCompetencyTag(dv, lvl);
                const itemObj = {
                  topic: t.tenChuDe || "Chưa nhập",
                  dvkt: dv.noiDung || '',
                  level: lvl === 'biet' ? 'Nhận biết' : lvl === 'hieu' ? 'Thông hiểu' : (lvl === 'vanDungCao' ? 'Vận dụng cao' : 'Vận dụng'),
                  levelKey: lvl,
                  diem: d,
                  chiBao: cb
                };
                if (lvl === 'biet') buckets.biet.push(itemObj);
                else if (lvl === 'hieu') buckets.hieu.push(itemObj);
                else if (lvl === 'vanDung') buckets.vanDung.push(itemObj);
                else buckets.vanDungCao.push(itemObj);
              }
            });
          });
        });

        const combinedVanDung = [...buckets.vanDung, ...buckets.vanDungCao];
        buckets.vanDung = combinedVanDung;
        buckets.vanDungCao = [];

        const totalItems = buckets.biet.length + buckets.hieu.length + buckets.vanDung.length;
        const numQuestions = Math.ceil(totalItems / 4);
        const resultItems = [];

        for (let q = 0; q < numQuestions; q++) {
          const chunk = [];
          const isCauTrucKHTNVao10 = examConfig?.isCauTrucKHTNVao10 || (!config.hasTuLuan && isKHTNMon && examConfig?.tongDiemP1 === 5.5);
          if (isCauTrucKHTNVao10) {
            // Chuẩn QĐ 1038 Hải Phòng: 2 ý Thông hiểu, 2 ý Vận dụng
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
            if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
          } else if (isCauTrucCongNghe8_7030) {
            // Chuẩn Công nghệ 8: a, b mức Nhận biết; c, d mức Thông hiểu
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
          } else if (examConfig.isCauTruc4213 || isKHTNMon || isCauTrucToan8_5050) {
            // Chuẩn: a, b mức Nhận biết; c mức Thông hiểu; d mức Vận dụng
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
          } else {
            if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
            if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
            if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
            if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
          }
          while (chunk.length < 4) {
            if (isCauTrucKHTNVao10) {
              if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
              else if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
              else if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
              else break;
            } else if (isCauTrucCongNghe8_7030) {
              if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
              else if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
              else break;
            } else {
              if (buckets.biet.length > 0) chunk.push(buckets.biet.shift());
              else if (buckets.hieu.length > 0) chunk.push(buckets.hieu.shift());
              else if (buckets.vanDung.length > 0) chunk.push(buckets.vanDung.shift());
              else break;
            }
          }
          const order = { 'biet': 1, 'hieu': 2, 'vanDung': 3, 'vanDungCao': 4 };
          chunk.sort((a, b) => order[a.levelKey] - order[b.levelKey]);
          resultItems.push(...chunk);
        }
        return resultItems;
      }

      let items = [];
      matrix.forEach(t => {
        (t.donViKienThuc || []).forEach(dv => {
          ['biet', 'hieu', 'vanDung', ...(hasSeparateVdc ? ['vanDungCao'] : [])].forEach(lvl => {
            let numQ = 0;
            if (typeKey === 'tuLuan') numQ = dv.tuLuan?.subItems?.filter(s => s.level === lvl).length || Number(dv[typeKey]?.[lvl]) || 0;
            else numQ = Number(dv[typeKey]?.[lvl]) || 0;
            for (let i = 0; i < numQ; i++) {
              let d = 1.0;
              let cb = '';
              const m = dv.indicatorMap?.[`${typeKey}_${lvl}_${i}`];
              if (m) {
                 if (typeKey === 'tuLuan' && m.diem) d = m.diem;
                 if (m.code) cb = m.code;
              }
              if (!cb) cb = getCompetencyTag(dv, lvl);
              items.push({
                topic: t.tenChuDe || "Chưa nhập",
                dvkt: dv.noiDung || '',
                level: lvl === 'biet' ? 'Nhận biết' : lvl === 'hieu' ? 'Thông hiểu' : (lvl === 'vanDungCao' ? 'Vận dụng cao' : 'Vận dụng'),
                diem: d,
                chiBao: cb
              });
            }
          });
        });
      });
      return items;
    };

    const alphabet = ['a)', 'b)', 'c)', 'd)', 'e)', 'f)'];

    const cleanText = (str) => {
      if (!str) return '';
      let s = String(str);
      // Chuẩn hóa và sửa form-feed ASCII 12 (\x0crac -> \frac)
      s = s.replace(/\x0crac/g, '\\frac');
      // Loại bỏ các ký tự điều khiển cấm trong XML 1.0 (trừ \t, \n, \r)
      s = s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
      // Chuẩn hóa dạng LaTeX display \[ ... \] sang $$ ... $$ và \( ... \) sang $ ... $
      s = s.replace(/\\\[([\s\S]*?)\\\]/g, '$$$$1$$');
      s = s.replace(/\\\(([\s\S]*?)\\\)/g, '$$$1$$');
      // Xóa metadata dạng [Chủ đề: ..., Mức độ: ...] hoặc [Mã: ...] nhưng không xóa math
      s = s.replace(/\s*\[\s*(?:Chủ đề|Mức độ|Mã|NL|YCCĐ)[^\]]*\]\s*/gi, '');
      // Xóa các metadata do AI sinh sai định dạng ở đầu câu (ví dụ: , Mã năng lực: TD1.1):)
      s = s.replace(/^\s*[\(\[,]?\s*(?:Mức độ|Mã năng lực|MNL)[^)\]]*[\)\]]*\s*[:.]?\s*/i, '');
      // Xóa phần Đáp án / Giải thích bị dính inline (cùng dòng hoặc xuống dòng)
      // Pattern: **Đáp án đúng: ...** **Giải thích:** ... (hoặc không có **)
      s = s.replace(/\s*\*{0,2}\s*(?:Đáp án đúng|Đáp án|Trả lời|Giải thích|Hướng dẫn giải|Hướng dẫn chấm)\s*[:.)]*\s*\*{0,2}\s*[\s\S]*$/i, '');
      if (mathMode === 'normal') {
        s = s.replace(/\*\*/g, '');
      }
      return s.trim();
    };

    const extractABCD = (str) => {
      let s = String(str || '').trim().replace(/^(Đáp án:|Đáp án)\s*/i, '').replace(/\*/g, '');
      if (!s.match(/(?:a\)|a-)/i) && (s.includes('||') || s.includes(','))) {
          const parts = s.includes('||') ? s.split('||').map(x => x.trim()) : s.split(',').map(x => x.trim());
          return [parts[0] || '...', parts[1] || '...', parts[2] || '...', parts[3] || '...'];
      }
      const a = s.match(/(?:a\)|a-)\s*(.*?)(?=\s*(?:b\)|b-)|$)/i)?.[1] || '...';
      const b = s.match(/(?:b\)|b-)\s*(.*?)(?=\s*(?:c\)|c-)|$)/i)?.[1] || '...';
      const c = s.match(/(?:c\)|c-)\s*(.*?)(?=\s*(?:d\)|d-)|$)/i)?.[1] || '...';
      const d = s.match(/(?:d\)|d-)\s*(.*?)(?=\s*(?:e\)|e-)|$)/i)?.[1] || '...';
      return [a, b, c, d].map(x => x.trim());
    };

    // BIẾN ĐẾM TOÀN CỤC CHO ĐÁNH SỐ CÂU HỎI LIÊN TỤC (ĐỀ THI)
    let globalQuestionIndex = 1;
    const isContinuous = isCauTrucKHTNVao10
      ? false
      : (examConfig.isCauTruc4213
        ? (config.isContinuousNumbering !== false)
        : ((isCauTrucToan8_5050 || isCauTrucToan3223 || isCauTrucCongNghe8_7030) ? true : config.isContinuousNumbering));

    // === LOGIC TIÊU ĐỀ PHẦN ĐỘNG THEO TỰ LUẬN ===
    const hasTuLuanMode = config.hasTuLuan;

    if (examConfig.isCauTruc4213 && !isCauTrucKHTNVao10) {
        const diemP1 = getTotalY('nhieuLuaChon') * examConfig.diemMoiCauP1;
        const diemP2 = (getTotalY('dungSai') / 4) * (4 * examConfig.diemMoiYP2);
        const diemP3 = getTotalY('traLoiNgan') * examConfig.diemMoiYP3;
        const diemTN = diemP1 + diemP2 + diemP3;
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `PHẦN A. TRẮC NGHIỆM KHÁCH QUAN (${String(diemTN).replace('.',',')} ĐIỂM)`, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
    } else if (hasTuLuanMode && !isMinistry && !isCauTrucToan8_5050 && !isCauTrucToan3223 && !isCauTrucCongNghe8_7030) {
      examParagraphs.push(new Paragraph({ children: [new TextRun({ text: "PHẦN I. TRẮC NGHIỆM", bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
    }

    const totalMCQ = getTotalY('nhieuLuaChon');
    if (totalMCQ > 0) {
      if (!isContinuous) globalQuestionIndex = 1;
      let d1Title = hasTuLuanMode
        ? "DẠNG 1. Câu trắc nghiệm nhiều phương án lựa chọn"
        : "PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn";
      let d1Desc = "Học sinh khoanh tròn chữ cái đứng trước câu trả lời đúng:";
      if (isCauTrucCongNghe8_7030) {
        d1Title = `PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (3,0 điểm).`;
        d1Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalMCQ}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.`;
      } else if (isCauTrucToan8_5050) {
        d1Title = `PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (3,0 điểm).`;
        d1Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalMCQ}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.`;
      } else if (isCauTrucKHTNVao10) {
        const diemP1 = sumCount('nhieuLuaChon','biet')*examConfig.diemMoiCauP1 + sumCount('nhieuLuaChon','hieu')*examConfig.diemMoiCauP1 + sumCount('nhieuLuaChon','vanDung')*examConfig.diemMoiCauP1;
        const diemP1Str = String(diemP1).replace('.', ',');
        d1Title = `PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn (${diemP1Str} điểm).`;
        d1Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalMCQ}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.`;
      } else if (examConfig.isCauTruc4213) {
        const diemP1 = sumCount('nhieuLuaChon','biet')*examConfig.diemMoiCauP1 + sumCount('nhieuLuaChon','hieu')*examConfig.diemMoiCauP1 + sumCount('nhieuLuaChon','vanDung')*examConfig.diemMoiCauP1;
        const diemP1Str = String(diemP1).replace('.', ',');
        d1Title = `I. Trắc nghiệm nhiều lựa chọn (${diemP1Str} điểm).`;
        d1Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalMCQ}. Mỗi câu hỏi thí sinh chỉ chọn 1 phương án.`;
      } else if (isMinistry) {
        d1Title = "PHẦN I. Câu trắc nghiệm nhiều phương án lựa chọn.";
        d1Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalMCQ}. Mỗi câu hỏi thí sinh chỉ chọn một phương án.`;
      }

      if (examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
        examParagraphs.push(new Paragraph({
          children: [
            new TextRun({ text: d1Title, bold: true, size: 28, font: "Times New Roman" }),
            new TextRun({ text: d1Desc, size: 28, font: "Times New Roman" })
          ],
          spacing: { before: 300, after: 60 }
        }));
      } else {
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d1Title, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 60 } }));
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d1Desc, italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 200 } }));
      }
      const mcqFlatItems = getFlatItems('nhieuLuaChon');
      const diemMoiCauP1Str = String(examConfig.diemMoiCauP1).replace('.', ',');
      for (let i = 0; i < totalMCQ; i++) {
        const displayNum = isContinuous ? globalQuestionIndex++ : (i + 1);
        const slotKey = `phan1_cau${i + 1}`;
        const slotData = examSlots[slotKey];
        if (slotData) {
          const item = mcqFlatItems[i] || {};
          const qContent = cleanText(slotData.noiDung) || '';
          const qRuns = [
            new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }),
            ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP1Str} điểm). `, bold: true, size: 28, font: "Times New Roman" })),
            ...parseMixedTextToRuns(qContent, 28, "Times New Roman", mathMode)
          ];
          examParagraphs.push(new Paragraph({ children: qRuns, spacing: { after: 80 } }));
          const optParas = buildOptionParagraphs(slotData.dapAnA, slotData.dapAnB, slotData.dapAnC, slotData.dapAnD, 28, (examConfig.isCauTruc4213 || isCauTrucKHTNVao10), slotData.dapAnDung, config.showExamAnswerUnderline !== false, mathMode);
          optParas.forEach(p => examParagraphs.push(p));
          if (slotData.hinhAnh) {
            const imgData = await fetchGraphImage(slotData.hinhAnh);
            if (imgData) examParagraphs.push(createGraphParagraph(imgData));
          }
          if ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10) && (config.showExamRedMetadata !== false) && item.dvkt) {
            examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* Kiến thức: ${item.dvkt}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
            if (item.chiBao) {
                const chiBaoText = formatChiBaoText(item?.level, item?.chiBao);
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* NLTD/chỉ báo: ${chiBaoText}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
            }
          }
        } else {
          const item = mcqFlatItems[i];
          examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }), ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP1Str} điểm). `, bold: true, size: 28, font: "Times New Roman" })), new TextRun({ text: item ? `[${item.topic} - Mức độ: ${item.level}]` : '', italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 100 } }));
          examParagraphs.push(new Paragraph({ text: "(Ghi nội dung câu hỏi vào đây...)\n", spacing: { after: 200 } }));
        }
      }
    }

    const totalTF = getTotalY('dungSai');
    const soCauTF = Math.ceil(totalTF / 4);
    if (soCauTF > 0) {
      if (!isContinuous) globalQuestionIndex = 1;
      const diemMoiCauP2 = (4 * examConfig.diemMoiYP2);
      const diemMoiCauP2Str = String(diemMoiCauP2).replace('.', ',');
      let d2Title = hasTuLuanMode
        ? "DẠNG 2. Câu trắc nghiệm đúng/sai"
        : "PHẦN II. Câu trắc nghiệm đúng sai";
      let d2Desc = "Trong mỗi ý a), b), c), d) ở mỗi câu, học sinh chọn đúng ghi (Đ) hoặc sai ghi (S) vào bài làm.";
      
      const startQ = isContinuous ? globalQuestionIndex : 1;
      const endQ = startQ + soCauTF - 1;
      
      if (isCauTrucCongNghe8_7030) {
        d2Title = `PHẦN II. Câu trắc nghiệm đúng sai (4,0 điểm).`;
        d2Desc = ` Thí sinh trả lời từ câu 13 đến câu 16. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.`;
      } else if (isCauTrucToan8_5050) {
        d2Title = `PHẦN II. Câu trắc nghiệm đúng sai (1,0 điểm).`;
        d2Desc = ` Thí sinh trả lời câu 13. Trong mỗi ý a), b), c), d), thí sinh chọn đúng hoặc sai.`;
      } else if (isCauTrucKHTNVao10) {
        const diemP2 = (sumCount('dungSai','biet') + sumCount('dungSai','hieu') + sumCount('dungSai','vanDung') + sumCount('dungSai','vanDungCao'))/4 * (4*examConfig.diemMoiYP2);
        const diemP2Str = String(diemP2).replace('.', ',');
        d2Title = `PHẦN II. Câu trắc nghiệm đúng sai (${diemP2Str} điểm).`;
        d2Desc = ` Thí sinh trả lời từ câu 1 đến câu ${soCauTF}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.`;
      } else if (examConfig.isCauTruc4213) {
        const diemP2 = (sumCount('dungSai','biet') + sumCount('dungSai','hieu') + sumCount('dungSai','vanDung') + sumCount('dungSai','vanDungCao'))/4 * (4*examConfig.diemMoiYP2);
        const diemP2Str = String(diemP2).replace('.', ',');
        d2Title = `II. Trắc nghiệm đúng sai (${diemP2Str} điểm).`;
        d2Desc = ` Thí sinh trả lời từ câu ${startQ} đến câu ${endQ}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.`;
      } else if (isMinistry) {
        d2Title = "PHẦN II. Câu trắc nghiệm đúng sai.";
        d2Desc = ` Thí sinh trả lời từ câu ${startQ} đến câu ${endQ}. Trong mỗi ý a), b), c), d) ở mỗi câu, thí sinh chọn đúng hoặc sai.`;
      }
      if (examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
        examParagraphs.push(new Paragraph({
          children: [
            new TextRun({ text: d2Title, bold: true, size: 28, font: "Times New Roman" }),
            new TextRun({ text: d2Desc, size: 28, font: "Times New Roman" })
          ],
          spacing: { before: 300, after: 60 }
        }));
      } else {
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d2Title, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 60 } }));
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d2Desc, italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 200 } }));
      }
      const tfFlatItems = getFlatItems('dungSai');
      for (let i = 0; i < soCauTF; i++) {
        const displayNum = isContinuous ? globalQuestionIndex++ : (i + 1);
        const slotKey = `phan2_cau${i + 1}`;
        const slotData = examSlots[slotKey];
        if (slotData) {
          const tfPrompt = cleanText(slotData.noiDung) || '';
          const tfPromptRuns = [
            new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }),
            ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP2Str} điểm). `, bold: true, size: 28, font: "Times New Roman" })),
            ...parseMixedTextToRuns(tfPrompt, 28, "Times New Roman", mathMode)
          ];
          examParagraphs.push(new Paragraph({ children: tfPromptRuns, spacing: { after: 120 } }));
          if (slotData.hinhAnh) {
            const imgData = await fetchGraphImage(slotData.hinhAnh);
            if (imgData) examParagraphs.push(createGraphParagraph(imgData));
          }
          if (isMinistry || examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
            const answers = extractABCD(slotData.dapAnDung);
            const tfYKeys = [['a.', slotData.yA, 'a)', 0], ['b.', slotData.yB, 'b)', 1], ['c.', slotData.yC, 'c)', 2], ['d.', slotData.yD, 'd)', 3]];
            tfYKeys.forEach(([labelMin, content, label4213, idx]) => {
              const flatIdx = i * 4 + idx;
              const subItem = tfFlatItems[flatIdx] || {};

              const label = (examConfig.isCauTruc4213 || isCauTrucKHTNVao10) ? label4213 : labelMin;
              let runOptsLabel = { text: `${label} `, size: 28, font: "Times New Roman" };
              const subText = content ? cleanText(content) : '';
              if ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10) && (config.showExamAnswerUnderline !== false)) {
                  const ans = String(answers[idx] || '').trim().replace(/[,.;]+$/, '').toUpperCase();
                  if (ans === 'Đ' || ans === 'ĐÚNG' || ans === 'D') {
                      runOptsLabel.bold = true;
                      runOptsLabel.color = "FF0000";
                      runOptsLabel.underline = { type: UnderlineType.SINGLE, color: "FF0000" };
                  }
              }
              const subRuns = [
                new TextRun(runOptsLabel),
                ...parseMixedTextToRuns(subText, 28, "Times New Roman", mathMode)
              ];
              examParagraphs.push(new Paragraph({
                children: subRuns,
                indent: { left: 720 },
                spacing: { after: 60 }
              }));

              if ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10) && (config.showExamRedMetadata !== false) && subItem.dvkt) {
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* Kiến thức: ${subItem.dvkt}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                let chiBaoText = formatChiBaoText(subItem?.level, subItem?.chiBao);
                if (chiBaoText) {
                  examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* NLTD/chỉ báo: ${chiBaoText}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                }
              }
            });
          } else {
            const tfTableRows = [];
            tfTableRows.push(new TableRow({
              children: [
                new TableCell({ width: { size: 85, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Nhận định", bold: true, size: 28, font: "Times New Roman" })] })] }),
                new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Đ/S", bold: true, size: 28, font: "Times New Roman" })] })] }),
              ]
            }));
            const tfYKeys = [['a)', slotData.yA], ['b)', slotData.yB], ['c)', slotData.yC], ['d)', slotData.yD]];
            tfYKeys.forEach(([label, content]) => {
              const tableCellRuns = [
                new TextRun({ text: `${label} `, size: 28, font: "Times New Roman" }),
                ...parseMixedTextToRuns(content ? cleanText(content) : '', 28, "Times New Roman", mathMode)
              ];
              tfTableRows.push(new TableRow({
                children: [
                  new TableCell({ width: { size: 85, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: tableCellRuns, spacing: { after: 40 } })] }),
                  new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "", size: 28, font: "Times New Roman" })] })] }),
                ]
              }));
            });
            examParagraphs.push(new Table({
              rows: tfTableRows,
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: standardBorders,
            }));
          }
          if (!examConfig.isCauTruc4213 && !isCauTrucKHTNVao10 && !isCauTrucToan8_5050 && !isCauTrucCongNghe8_7030) {
            examParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
          }
        } else {
          examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }), ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP2Str} điểm). `, bold: true, size: 28, font: "Times New Roman" }))], spacing: { after: 100 } }));
          if (isMinistry || examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
            const tfYKeys = [['a.', 'a)', 0], ['b.', 'b)', 1], ['c.', 'c)', 2], ['d.', 'd)', 3]];
            tfYKeys.forEach(([labelMin, label4213, idx]) => {
              const flatIdx = i * 4 + idx;
              const item = tfFlatItems[flatIdx] || {};
              const label = (examConfig.isCauTruc4213 || isCauTrucKHTNVao10) ? label4213 : labelMin;
              examParagraphs.push(new Paragraph({
                children: [
                  new TextRun({ text: `${label} `, size: 28, font: "Times New Roman" }),
                  new TextRun({ text: `(Ghi nội dung ý ${label}... ${item.level ? `[Mức độ: ${item.level}]` : ''})`, italics: true, size: 28, font: "Times New Roman" })
                ],
                indent: { left: 720 },
                spacing: { after: 60 }
              }));

              if ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10) && (config.showExamRedMetadata !== false) && item.dvkt) {
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* Kiến thức: ${item.dvkt}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                let chiBaoText = formatChiBaoText(item?.level, item?.chiBao);
                if (chiBaoText) {
                  examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* NLTD/chỉ báo: ${chiBaoText}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                }
              }
            });
            examParagraphs.push(new Paragraph({ text: "", spacing: { after: 120 } }));
          } else {
            const tfPlaceholderRows = [];
            tfPlaceholderRows.push(new TableRow({
              children: [
                new TableCell({ width: { size: 85, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Nhận định", bold: true, size: 28, font: "Times New Roman" })] })] }),
                new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "Đ/S", bold: true, size: 28, font: "Times New Roman" })] })] }),
              ]
            }));
            for (let j = 0; j < 4; j++) {
              const flatIdx = i * 4 + j;
              const item = tfFlatItems[flatIdx];
              tfPlaceholderRows.push(new TableRow({
                children: [
                  new TableCell({ width: { size: 85, type: WidthType.PERCENTAGE }, children: [new Paragraph({ children: [new TextRun({ text: `${alphabet[j]} ${item ? `[${item.topic} - Mức độ: ${item.level}]` : ''}`, size: 28, font: "Times New Roman" })], spacing: { after: 40 } })] }),
                  new TableCell({ width: { size: 15, type: WidthType.PERCENTAGE }, verticalAlign: VerticalAlign.CENTER, children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: "", size: 28, font: "Times New Roman" })] })] }),
                ]
              }));
            }
            examParagraphs.push(new Table({
              rows: tfPlaceholderRows,
              width: { size: 100, type: WidthType.PERCENTAGE },
              borders: standardBorders,
            }));
            examParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
          }
        }
      }
    }

    if ((config.hasTraLoiNgan || (examConfig.isCauTruc4213 && getTotalY('traLoiNgan') > 0)) && !isCauTrucCongNghe8_7030) {
      const totalSA = getTotalY('traLoiNgan');
      // NÂNG CẤP: Dạng 3 giờ là câu hỏi ĐỘC LẬP, 1 câu = 1 noiDung + 1 dapAnDung
      if (totalSA > 0) {
        // Reset nếu không liên tục
        if (!isContinuous) globalQuestionIndex = 1;
        const diemMoiCauP3Str = String(examConfig.diemMoiYP3).replace('.', ',');
        const dotsFill = '.........................................';
        // Tiêu đề Dạng 3
        let d3Title = hasTuLuanMode
          ? "DẠNG 3. Câu trả lời ngắn"
          : "PHẦN III. Câu trắc nghiệm trả lời ngắn";
        let d3Desc = "Học sinh trả lời các câu hỏi bằng cách ghi lại kết quả bằng con số vào bài thi.";
        
        const startQ = isContinuous ? globalQuestionIndex : 1;
        const endQ = startQ + totalSA - 1;

        if (isCauTrucToan8_5050) {
          d3Title = `PHẦN III. Câu trắc nghiệm trả lời ngắn (1,0 điểm).`;
          d3Desc = ` Thí sinh trả lời từ câu 14 đến câu 17. Mỗi câu hỏi thí sinh trả lời bằng cách điền kết quả vào ô tương ứng.`;
        } else if (isCauTrucKHTNVao10) {
          const diemP3 = sumCount('traLoiNgan','biet')*examConfig.diemMoiYP3 + sumCount('traLoiNgan','hieu')*examConfig.diemMoiYP3 + sumCount('traLoiNgan','vanDung')*examConfig.diemMoiYP3;
          const diemP3Str = String(diemP3).replace('.', ',');
          d3Title = `PHẦN III. Câu trắc nghiệm trả lời ngắn (${diemP3Str} điểm).`;
          d3Desc = ` Thí sinh trả lời từ câu 1 đến câu ${totalSA}.`;
        } else if (examConfig.isCauTruc4213) {
          const diemP3 = sumCount('traLoiNgan','biet')*examConfig.diemMoiYP3 + sumCount('traLoiNgan','hieu')*examConfig.diemMoiYP3 + sumCount('traLoiNgan','vanDung')*examConfig.diemMoiYP3;
          const diemP3Str = String(diemP3).replace('.', ',');
          d3Title = `III. Trắc nghiệm trả lời ngắn (${diemP3Str} điểm).`;
          d3Desc = ` Thí sinh trả lời từ câu ${startQ} đến câu ${endQ}.`;
        } else if (isMinistry) {
          d3Title = "PHẦN III. Câu trắc nghiệm trả lời ngắn.";
          d3Desc = ` Thí sinh trả lời từ câu ${startQ} đến câu ${endQ}.`;
        }
        
        if (examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050) {
          examParagraphs.push(new Paragraph({
            children: [
              new TextRun({ text: d3Title, bold: true, size: 28, font: "Times New Roman" }),
              new TextRun({ text: d3Desc, size: 28, font: "Times New Roman" })
            ],
            spacing: { before: 300, after: 60 }
          }));
        } else {
          examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d3Title, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 60 } }));
          examParagraphs.push(new Paragraph({ children: [new TextRun({ text: d3Desc, italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 200 } }));
        }
        const saFlatItems = getFlatItems('traLoiNgan');
        for (let i = 0; i < totalSA; i++) {
          const displayNum = isContinuous ? globalQuestionIndex++ : (i + 1);
          const slotKey = `phan3_cau${i + 1}`;
          const slotData = examSlots[slotKey];
          if (slotData) {
            const saPrompt = cleanText(slotData.noiDung) || '';
            const saRuns = [
              new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }),
              ((examConfig.isCauTruc4213 || isCauTrucKHTNVao10 || isMinistry || isCauTrucToan8_5050) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP3Str} điểm). `, bold: true, size: 28, font: "Times New Roman" })),
              ...parseMixedTextToRuns(saPrompt, 28, "Times New Roman", mathMode)
            ];
            examParagraphs.push(new Paragraph({ children: saRuns, spacing: { after: 80 } }));
            // Chèn hình Matplotlib nếu câu Trả lời ngắn có hinhAnh
            if (slotData.hinhAnh) {
              const imgData = await fetchGraphImage(slotData.hinhAnh);
              if (imgData) examParagraphs.push(createGraphParagraph(imgData));
            }
            if (!isMinistry && !isCauTrucToan8_5050) {
              examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `   ${dotsFill}`, size: 28, font: "Times New Roman" })], spacing: { after: 200 } }));
            } else {
              examParagraphs.push(new Paragraph({ text: "", spacing: { after: 120 } }));
            }
            const item = saFlatItems[i] || {};
            if (examConfig.isCauTruc4213 || isCauTrucKHTNVao10) {
              if (config.showExamAnswerUnderline !== false && slotData.dapAnDung) {
                const cleanAnsLocal = String(slotData.dapAnDung || '').replace(/\*/g, '');
                const ansText = cleanText(cleanAnsLocal);
                const ansRuns = [
                  new TextRun({ text: `* Đáp án: `, italics: true, color: "FF0000", size: 22, font: "Times New Roman" }),
                  ...parseMixedTextToRuns(ansText, 22, "Times New Roman", mathMode, false, "FF0000")
                ];
                examParagraphs.push(new Paragraph({ children: ansRuns, spacing: { after: 40 } }));
              }
              if (config.showExamRedMetadata !== false && item.topic) {
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* Kiến thức: ${item.topic}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                if (item.chiBao) {
                const chiBaoText = formatChiBaoText(item?.level, item?.chiBao);
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* NLTD/chỉ báo: ${chiBaoText}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                }
              }
            }
          } else {
            const item = saFlatItems[i];
            examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" }), ((examConfig.isCauTruc4213 || isMinistry || isCauTrucToan8_5050) ? new TextRun({ text: '. ', bold: true, size: 28, font: "Times New Roman" }) : new TextRun({ text: `(${diemMoiCauP3Str} điểm). `, bold: true, size: 28, font: "Times New Roman" })), new TextRun({ text: item ? `[${item.topic} - Mức độ: ${item.level}]` : '', italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 80 } }));
            if (!isMinistry && !isCauTrucToan8_5050) {
              examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `   ${dotsFill}`, size: 28, font: "Times New Roman" })], spacing: { after: 200 } }));
            } else {
              // Add an empty paragraph for spacing
              examParagraphs.push(new Paragraph({ text: "", spacing: { after: 120 } }));
            }
          }
        }
      }
    }

    const soCauTL = computeTLCauCount();
    if (soCauTL > 0) {
      // Reset nếu không liên tục
      if (!isContinuous) globalQuestionIndex = 1;
      const phanTL = config.hasTraLoiNgan ? 4 : (isCauTrucCongNghe8_7030 ? 4 : 3);
      // PHẦN II: TỰ LUẬN (nếu có Tự luận) hoặc PHẦN IV/III (nếu không) — BỎ QUA wrapper khi mẫu Bộ 2025
      if (isCauTrucCongNghe8_7030) {
        examParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN IV. Tự luận (3,0 điểm)", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 300, after: 80 }
        }));
        examParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "Thí sinh trình bày lời giải chi tiết cho Câu 17 (2,0 điểm) và Câu 18 (1,0 điểm).", italics: true, size: 26, font: "Times New Roman" })],
          spacing: { after: 200 }
        }));
      } else if (isCauTrucToan8_5050) {
        examParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN IV. Tự luận (5,0 điểm)", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 300, after: 80 }
        }));
        examParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "Thí sinh trình bày lời giải chi tiết từ Câu 18 đến Câu 22 (mỗi câu gồm 2 phần/ý a, b, mỗi phần 0,5 điểm).", italics: true, size: 26, font: "Times New Roman" })],
          spacing: { after: 200 }
        }));
      } else if (examConfig.isCauTruc4213) {
        const diemP1 = getTotalY('nhieuLuaChon') * examConfig.diemMoiCauP1;
        const diemP2 = (getTotalY('dungSai') / 4) * (4 * examConfig.diemMoiYP2);
        const diemP3 = getTotalY('traLoiNgan') * examConfig.diemMoiYP3;
        const diemTN = diemP1 + diemP2 + diemP3;
        const totalPoints = getGrandTotalPoints();
        const diemTL = Math.max(0, totalPoints - diemTN);
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `PHẦN B. TỰ LUẬN (${String(diemTL).replace('.',',')} ĐIỂM)`, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
      } else if (isMinistry) {
        const tlSectionTitle = config.hasTraLoiNgan ? "PHẦN IV. Câu hỏi tự luận" : "PHẦN IV. Câu hỏi tự luận";
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: tlSectionTitle, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
      } else if (hasTuLuanMode) {
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: "PHẦN II. TỰ LUẬN", bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
      } else {
        const sectionTitle = config.hasTraLoiNgan ? "PHẦN IV. Câu hỏi tự luận" : "PHẦN III. Câu hỏi tự luận";
        examParagraphs.push(new Paragraph({ children: [new TextRun({ text: sectionTitle, bold: true, size: 28, font: "Times New Roman" })], spacing: { before: 300, after: 200 } }));
      }
      const tlFlatItems = getFlatItems('tuLuan');
      let currentTlIdx = 0;
      for (let i = 0; i < soCauTL; i++) {
        const displayNum = isContinuous ? globalQuestionIndex++ : (i + 1);
        const slotKey = `phan${phanTL}_cau${i + 1}`;
        const slotData = examSlots[slotKey];
        if (slotData) {
          let numYs = 0;
          if (slotData.yA) numYs++;
          if (slotData.yB) numYs++;
          if (slotData.yC) numYs++;
          if (slotData.yD) numYs++;
          if (numYs === 0) numYs = 1;

          let totalDiem = 0;
          let firstItem = null;
          let qItems = [];
          for (let j = 0; j < numYs; j++) {
             const item = tlFlatItems[currentTlIdx];
             if (!firstItem && item) firstItem = item;
             if (item) totalDiem += item.diem || 1.0;
             qItems.push(item);
             currentTlIdx++;
          }

          const tlDiemStr = String(Math.round(totalDiem * 100) / 100).replace('.', ',');
          let cauTienTo;
          if (isCauTrucCongNghe8_7030) {
            const diemCau = (i === 0) ? "2,0" : "1,0";
            cauTienTo = `Câu ${displayNum} (${diemCau} điểm).`;
          } else if (isCauTrucToan8_5050) {
            cauTienTo = `Câu ${displayNum} (1,0 điểm).`;
          } else if (examConfig.isCauTruc4213) {
            cauTienTo = `Câu ${displayNum} (${tlDiemStr} điểm).`;
          } else {
            cauTienTo = `Câu ${displayNum}.`;
          }

          const hasBothParts = !!(slotData.yA && slotData.yB);
          
          const pushMetadata = (item) => {
             if (examConfig.isCauTruc4213 && (config.showExamRedMetadata !== false) && item && item.dvkt) {
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* Kiến thức: ${item.dvkt}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                if (item.chiBao) {
                  examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `* NLTD/chỉ báo: ${formatChiBaoText(item?.level, item?.chiBao)}`, italics: true, color: "FF0000", size: 22, font: "Times New Roman" })], spacing: { after: 40 } }));
                }
             }
          };

          if (hasBothParts) {
            const cleanNoiDung = slotData.noiDung ? cleanText(slotData.noiDung).replace(/^(?:\*\*|__)?Câu\s*\d+\s*(?:\.|:|\))?(?:\*\*|__)?\s*/i, '').trim() : '';
            const cauHeaderRuns = [
              new TextRun({ text: cauTienTo, bold: true, size: 28, font: "Times New Roman" }),
              ...(cleanNoiDung ? [new TextRun({ text: ' ', size: 28, font: "Times New Roman" }), ...parseMixedTextToRuns(cleanNoiDung, 28, "Times New Roman", mathMode)] : [])
            ];
            examParagraphs.push(new Paragraph({ children: cauHeaderRuns, spacing: { after: 80 } }));
            if (slotData.hinhAnh) {
              const imgData = await fetchGraphImage(slotData.hinhAnh);
              if (imgData) examParagraphs.push(createGraphParagraph(imgData));
            }
            examParagraphs.push(new Paragraph({ children: [new TextRun({ text: 'a) ', bold: true, size: 28, font: "Times New Roman" }), ...parseMixedTextToRuns(slotData.yA, 28, "Times New Roman", mathMode)], indent: { left: 400 }, spacing: { after: 80 } }));
            pushMetadata(qItems[0]);
            examParagraphs.push(new Paragraph({ children: [new TextRun({ text: 'b) ', bold: true, size: 28, font: "Times New Roman" }), ...parseMixedTextToRuns(slotData.yB, 28, "Times New Roman", mathMode)], indent: { left: 400 }, spacing: { after: 80 } }));
            pushMetadata(qItems[1]);
            if (slotData.yC) {
                examParagraphs.push(new Paragraph({ children: [new TextRun({ text: 'c) ', bold: true, size: 28, font: "Times New Roman" }), ...parseMixedTextToRuns(slotData.yC, 28, "Times New Roman", mathMode)], indent: { left: 400 }, spacing: { after: 80 } }));
                pushMetadata(qItems[2]);
            }
            if (!examConfig.isCauTruc4213 && !isCauTrucToan8_5050 && !isCauTrucCongNghe8_7030) examParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
          } else {
            const content = slotData.yA || slotData.noiDung || '';
            const singleRuns = [
              new TextRun({ text: `${cauTienTo} `, bold: true, size: 28, font: "Times New Roman" }),
              ...parseMixedTextToRuns(content, 28, "Times New Roman", mathMode)
            ];
            examParagraphs.push(new Paragraph({ children: singleRuns, spacing: { after: 80 } }));
            pushMetadata(qItems[0]);
            if (slotData.hinhAnh) {
              const imgData = await fetchGraphImage(slotData.hinhAnh);
              if (imgData) examParagraphs.push(createGraphParagraph(imgData));
            }
            if (!examConfig.isCauTruc4213 && !isCauTrucToan8_5050 && !isCauTrucCongNghe8_7030) examParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
          }
        } else {
          if (isCauTrucCongNghe8_7030) {
            const diemCauStr = (i === 0) ? "2,0" : "1,0";
            const diemYStr = (i === 0) ? "1,0" : "0,5";
            const itemA = tlFlatItems[currentTlIdx] || {};
            currentTlIdx++;
            const itemB = tlFlatItems[currentTlIdx] || {};
            currentTlIdx++;
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: `Câu ${displayNum} (${diemCauStr} điểm).`, bold: true, size: 28, font: "Times New Roman" })
              ],
              spacing: { after: 80 }
            }));
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: 'a) ', bold: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: itemA.topic ? `[${itemA.topic} - Mức độ: ${itemA.level}] ` : '', italics: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: `(Ghi nội dung ý a vào đây... ${diemYStr} điểm)`, size: 28, font: "Times New Roman" })
              ],
              indent: { left: 400 },
              spacing: { after: 60 }
            }));
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: 'b) ', bold: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: itemB.topic ? `[${itemB.topic} - Mức độ: ${itemB.level}] ` : '', italics: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: `(Ghi nội dung ý b vào đây... ${diemYStr} điểm)`, size: 28, font: "Times New Roman" })
              ],
              indent: { left: 400 },
              spacing: { after: 140 }
            }));
          } else if (isCauTrucToan8_5050) {
            const itemA = tlFlatItems[currentTlIdx] || {};
            currentTlIdx++;
            const itemB = tlFlatItems[currentTlIdx] || {};
            currentTlIdx++;
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: `Câu ${displayNum} (1,0 điểm).`, bold: true, size: 28, font: "Times New Roman" })
              ],
              spacing: { after: 80 }
            }));
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: 'a) ', bold: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: itemA.topic ? `[${itemA.topic} - Mức độ: ${itemA.level}] ` : '', italics: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: '(Ghi nội dung ý a vào đây...)', size: 28, font: "Times New Roman" })
              ],
              indent: { left: 400 },
              spacing: { after: 60 }
            }));
            examParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: 'b) ', bold: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: itemB.topic ? `[${itemB.topic} - Mức độ: ${itemB.level}] ` : '', italics: true, size: 28, font: "Times New Roman" }),
                new TextRun({ text: '(Ghi nội dung ý b vào đây...)', size: 28, font: "Times New Roman" })
              ],
              indent: { left: 400 },
              spacing: { after: 140 }
            }));
          } else {
            const item = tlFlatItems[currentTlIdx];
            currentTlIdx++;
            const cauTienTo = examConfig.isCauTruc4213 ? `Câu ${displayNum} (${String(item?.diem || 1.0).replace('.', ',')} điểm).` : `Câu ${displayNum}.`;
            examParagraphs.push(new Paragraph({ children: [new TextRun({ text: `${cauTienTo} `, bold: true, size: 28, font: "Times New Roman" }), new TextRun({ text: item ? `[${item.topic} - Mức độ: ${item.level}]` : '', italics: true, size: 28, font: "Times New Roman" })], spacing: { after: 100 } }));
            examParagraphs.push(new Paragraph({ text: "(Ghi nội dung câu hỏi vào đây...)\n", spacing: { after: 200 } }));
          }
        }
      }
    }
  }

  // ======================================================================
  // SECTION MỚI: HƯỚNG DẪN CHẤM VÀ BIỂU ĐIỂM (ĐÃ FIX UI & LỖI MẤT TỰ LUẬN)
  // ======================================================================
  let answerKeyParagraphs = [];
  const hasAnySlotData = Object.keys(examSlots).length > 0;

  if (hasAnySlotData) {
    answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 400 } }));
    // === HEADER ĐÁP ÁN CHUẨN BỘ 2025 ===
    if (isMinistry) {
      // Bảng 2 cột không viền cho đáp án header
      answerKeyParagraphs.push(new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: noBorders,
        rows: [new TableRow({ children: [
          new TableCell({ width: { size: 40, type: WidthType.PERCENTAGE }, borders: noBorders, children: [
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.soGD || "", bold: true, size: 28, font: "Times New Roman" })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.truong || "", bold: true, size: 28, font: "Times New Roman", underline: { type: "single" } })] }),
          ] }),
          new TableCell({ width: { size: 60, type: WidthType.PERCENTAGE }, borders: noBorders, children: [
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `ĐÁP ÁN ĐỀ KIỂM TRA`, bold: true, size: 28, font: "Times New Roman" })] }),
            new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Môn: ${cleanMonHoc}`, bold: true, size: 28, font: "Times New Roman" })] }),
          ] }),
        ] })],
      }));
      answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
    } else {
      answerKeyParagraphs.push(new Paragraph({
        children: [new TextRun({ text: "HƯỚNG DẪN CHẤM VÀ BIỂU ĐIỂM", bold: true, size: 28, font: "Times New Roman" })],
        alignment: AlignmentType.CENTER,
        spacing: { before: 600, after: 400 }
      }));
    }

    // BIẾN ĐẾM TOÀN CỤC CHO ĐÁNH SỐ CÂU HỎI LIÊN TỤC (ĐÁP ÁN)
    let globalAnswerIndex = 1;
    const isContinuousAK = isCauTrucKHTNVao10
      ? false
      : (examConfig.isCauTruc4213
        ? (config.isContinuousNumbering !== false)
        : ((isCauTrucToan8_5050 || isCauTrucToan3223 || isCauTrucCongNghe8_7030) ? true : config.isContinuousNumbering));
    const hasTuLuanModeAK = config.hasTuLuan;

    // PHẦN TRẮC NGHIỆM (nếu có Tự luận) — cho đáp án — BỎ QUA khi mẫu Bộ 2025 hoặc Toán 8 50-50
    if (examConfig.isCauTruc4213 && !isCauTrucKHTNVao10) {
      answerKeyParagraphs.push(new Paragraph({
        children: [new TextRun({ text: "PHẦN A. TRẮC NGHIỆM KHÁCH QUAN", bold: true, size: 28, font: "Times New Roman" })],
        spacing: { before: 200, after: 150 }
      }));
    } else if (hasTuLuanModeAK && !isMinistry && !isCauTrucToan8_5050 && !isCauTrucToan3223 && !isCauTrucCongNghe8_7030) {
      answerKeyParagraphs.push(new Paragraph({
        children: [new TextRun({ text: "PHẦN I. TRẮC NGHIỆM", bold: true, size: 28, font: "Times New Roman" })],
        spacing: { before: 200, after: 150 }
      }));
    }

    // ---------- DẠNG 1 / PHẦN I: BẢNG ĐÁP ÁN TRẮC NGHIỆM ----------
    const totalMCQ = getTotalY('nhieuLuaChon');
    if (totalMCQ > 0) {
      const d1TitleAK = examConfig.isCauTruc4213
        ? `I. Trắc nghiệm nhiều lựa chọn (Mỗi câu trả lời đúng được ${String(examConfig.diemMoiCauP1).replace('.', ',')} điểm)`
        : (isCauTrucToan8_5050 || isCauTrucCongNghe8_7030)
        ? `PHẦN I. Trắc nghiệm nhiều phương án lựa chọn (Mỗi câu trả lời đúng được 0,25 điểm)`
        : (isMinistry
          ? `Phần I.`
          : hasTuLuanModeAK
            ? `DẠNG 1. Trắc nghiệm nhiều phương án lựa chọn (Mỗi câu ${examConfig.diemMoiCauP1} điểm)`
            : `PHẦN I. Trắc nghiệm nhiều phương án lựa chọn (Mỗi câu ${examConfig.diemMoiCauP1} điểm)`);
      answerKeyParagraphs.push(new Paragraph({
        children: [new TextRun({ text: d1TitleAK, bold: true, size: 28, font: "Times New Roman" })],
        spacing: { before: 200, after: 80 }
      }));
      if (isMinistry) {
        const diemP1Str = String(examConfig.diemMoiCauP1).replace('.', ',');
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: `(Mỗi câu trả lời đúng thí sinh được ${diemP1Str} điểm)`, italics: true, size: 28, font: "Times New Roman" })],
          spacing: { after: 150 }
        }));
      }

      const headerCells = [createCell("Câu", true, AlignmentType.CENTER, 1, 1, "E2E8F0")];
      const answerCells = [createCell("Đáp án", true, AlignmentType.CENTER, 1, 1, "E2E8F0")];

      for (let i = 0; i < totalMCQ; i++) {
        const displayNum = isContinuousAK ? globalAnswerIndex++ : (i + 1);
        headerCells.push(createCell(displayNum, true));
        const slotData = examSlots[`phan1_cau${i + 1}`];
        answerCells.push(createCell(String(slotData?.dapAnDung || '...').replace(/\*/g, ''), false));
      }

      answerKeyParagraphs.push(new Table({
        rows: [
          new TableRow({ children: headerCells }),
          new TableRow({ children: answerCells }),
        ],
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: standardBorders // BẬT VIỀN ĐẸP
      }));
      answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));

      // Chèn hình đồ thị vào đáp án trắc nghiệm (nếu câu có hinhAnh)
      for (let i = 0; i < totalMCQ; i++) {
        const slotData = examSlots[`phan1_cau${i + 1}`];
        if (slotData?.hinhAnh) {
          const imgData = await fetchGraphImage(slotData.hinhAnh);
          if (imgData) {
            answerKeyParagraphs.push(new Paragraph({
              children: [new TextRun({ text: `Hình minh họa ${examConfig.isCauTruc4213 ? `I.${i + 1}` : `Câu ${i + 1}`}:`, bold: true, italics: true, size: 20, font: "Times New Roman" })],
              spacing: { before: 80, after: 40 }
            }));
            answerKeyParagraphs.push(createGraphParagraph(imgData));
          }
        }
      }
    }

    // ---------- DẠNG 2 / PHẦN II: ĐÁP ÁN ĐÚNG/SAI ----------
    const totalTF = getTotalY('dungSai');
    const soCauTF = Math.ceil(totalTF / 4);
    if (soCauTF > 0) {
      if (!isContinuousAK) globalAnswerIndex = 1;
      const d2TitleAK = examConfig.isCauTruc4213
        ? `II. Trắc nghiệm đúng sai (Mỗi ý đúng được ${String(examConfig.diemMoiYP2).replace('.', ',')} điểm)`
        : (isCauTrucToan8_5050 || isCauTrucCongNghe8_7030)
        ? `PHẦN II. Trắc nghiệm Đúng/Sai`
        : (isMinistry
          ? `Phần II`
          : hasTuLuanModeAK
            ? `DẠNG 2. Trắc nghiệm Đúng/Sai (Mỗi ý đúng được ${examConfig.diemMoiYP2} điểm)`
            : `PHẦN II. Trắc nghiệm Đúng/Sai (Mỗi ý đúng được ${examConfig.diemMoiYP2} điểm)`);
      
      answerKeyParagraphs.push(new Paragraph({
        children: [new TextRun({ text: d2TitleAK, bold: true, size: 28, font: "Times New Roman" })],
        spacing: { before: 200, after: 80 }
      }));

      if (isMinistry || isCauTrucToan8_5050 || isCauTrucCongNghe8_7030) {
        // Text guide exactly as image
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "Điểm tối đa của 01 câu hỏi là 1 điểm.", size: 28, font: "Times New Roman" })],
          spacing: { after: 60 }
        }));
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "- Thí sinh chỉ lựa chọn chính xác 01 ý trong 1 câu hỏi được 0,1 điểm.", size: 28, font: "Times New Roman" })],
          spacing: { after: 60 }
        }));
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "- Thí sinh chỉ lựa chọn chính xác 02 ý trong 1 câu hỏi được 0,25 điểm.", size: 28, font: "Times New Roman" })],
          spacing: { after: 60 }
        }));
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "- Thí sinh chỉ lựa chọn chính xác 03 ý trong 1 câu hỏi được 0,50 điểm.", size: 28, font: "Times New Roman" })],
          spacing: { after: 60 }
        }));
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "- Thí sinh lựa chọn chính xác cả 04 ý trong 1 câu hỏi được 1 điểm.", size: 28, font: "Times New Roman" })],
          spacing: { after: 150 }
        }));

        const tfHeaderRow = new TableRow({
          children: [
            createCell("Câu", true, AlignmentType.CENTER, 1, 1, null),
            createCell("Lệnh hỏi", true, AlignmentType.CENTER, 1, 1, null),
            createCell("Đáp án (Đ/S)", true, AlignmentType.CENTER, 1, 1, null),
            createCell("Câu", true, AlignmentType.CENTER, 1, 1, null),
            createCell("Lệnh hỏi", true, AlignmentType.CENTER, 1, 1, null),
            createCell("Đáp án (Đ/S)", true, AlignmentType.CENTER, 1, 1, null),
          ]
        });

        const tfDataRows = [];
        for (let i = 0; i < soCauTF; i += 2) {
          const idx1 = i;
          const idx2 = i + 1;
          
          const num1 = isContinuousAK ? globalAnswerIndex++ : (idx1 + 1);
          const slotData1 = examSlots[`phan2_cau${idx1 + 1}`];
          const raw1 = (slotData1?.dapAnDung || '').replace(/\*/g, '');
          const parts1 = raw1.includes('||') ? raw1.split('||').map(s => s.trim()) : raw1.split(',').map(s => s.trim());
          const dapAn1 = [parts1[0] || '...', parts1[1] || '...', parts1[2] || '...', parts1[3] || '...'];

          let num2 = "";
          let dapAn2 = ["", "", "", ""];
          if (idx2 < soCauTF) {
            num2 = isContinuousAK ? globalAnswerIndex++ : (idx2 + 1);
            const slotData2 = examSlots[`phan2_cau${idx2 + 1}`];
            const raw2 = (slotData2?.dapAnDung || '').replace(/\*/g, '');
            const parts2 = raw2.includes('||') ? raw2.split('||').map(s => s.trim()) : raw2.split(',').map(s => s.trim());
            dapAn2 = [parts2[0] || '...', parts2[1] || '...', parts2[2] || '...', parts2[3] || '...'];
          }

          const labels = ['a', 'b', 'c', 'd'];
          for (let r = 0; r < 4; r++) {
            const rowChildren = [];
            
            // Cột 1-3
            if (r === 0) {
              rowChildren.push(createCell(num1, true, AlignmentType.CENTER));
            } else {
              rowChildren.push(createCell("", false, AlignmentType.CENTER));
            }
            rowChildren.push(createCell(labels[r], false, AlignmentType.CENTER));
            rowChildren.push(createCell(dapAn1[r], false, AlignmentType.CENTER));

            // Cột 4-6
            if (idx2 < soCauTF) {
              if (r === 0) {
                rowChildren.push(createCell(num2, true, AlignmentType.CENTER));
              } else {
                rowChildren.push(createCell("", false, AlignmentType.CENTER));
              }
              rowChildren.push(createCell(labels[r], false, AlignmentType.CENTER));
              rowChildren.push(createCell(dapAn2[r], false, AlignmentType.CENTER));
            } else {
              rowChildren.push(createCell("", false, AlignmentType.CENTER));
              rowChildren.push(createCell("", false, AlignmentType.CENTER));
              rowChildren.push(createCell("", false, AlignmentType.CENTER));
            }

            tfDataRows.push(new TableRow({ children: rowChildren }));
          }
        }

        answerKeyParagraphs.push(new Table({
          rows: [tfHeaderRow, ...tfDataRows],
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: standardBorders
        }));
        answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));

      } else {
        // ORIGINAL LOGIC (5 columns)
        const tfHeaderRow = new TableRow({
          children: [
            createCell("Câu", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
            createCell("Ý a", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
            createCell("Ý b", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
            createCell("Ý c", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
            createCell("Ý d", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
          ]
        });
        const tfDataRows = [];
        for (let i = 0; i < soCauTF; i++) {
          const displayNum = isContinuousAK ? globalAnswerIndex++ : (i + 1);
          const slotData = examSlots[`phan2_cau${i + 1}`];
          const raw = (slotData?.dapAnDung || '').replace(/\*/g, '');
          const parts = raw.split(',').map(s => s.trim());
          const yA = parts[0] || '...';
          const yB = parts[1] || '...';
          const yC = parts[2] || '...';
          const yD = parts[3] || '...';
          tfDataRows.push(new TableRow({
            children: [
              createCell(displayNum, true),
              createCell(yA, false),
              createCell(yB, false),
              createCell(yC, false),
              createCell(yD, false),
            ]
          }));
        }
        answerKeyParagraphs.push(new Table({
          rows: [tfHeaderRow, ...tfDataRows],
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: standardBorders
        }));
        answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));

        // Chèn hình đồ thị vào đáp án Đúng/Sai (nếu câu có hinhAnh)
        for (let i = 0; i < soCauTF; i++) {
          const slotData = examSlots[`phan2_cau${i + 1}`];
          if (slotData?.hinhAnh) {
            const imgData = await fetchGraphImage(slotData.hinhAnh);
            if (imgData) {
              answerKeyParagraphs.push(new Paragraph({
                children: [new TextRun({ text: `Hình minh họa ${examConfig.isCauTruc4213 ? `II.${i + 1}` : `Câu ${i + 1}`} (Đúng/Sai):`, bold: true, italics: true, size: 20, font: "Times New Roman" })],
                spacing: { before: 80, after: 40 }
              }));
              answerKeyParagraphs.push(createGraphParagraph(imgData));
            }
          }
        }
      }
    }


    // ---------- DẠNG 3 / PHẦN III: ĐÁP ÁN TRẢ LỜI NGẮN ----------
    if ((config.hasTraLoiNgan || (examConfig.isCauTruc4213 && getTotalY('traLoiNgan') > 0)) && !isCauTrucCongNghe8_7030) {
      const totalSA = getTotalY('traLoiNgan');
      if (totalSA > 0) {
        if (!isContinuousAK) globalAnswerIndex = 1;
        if (isMinistry || isCauTrucToan8_5050) {
          const diemMoiCauP3Str = String(examConfig.diemMoiYP3).replace('.', ',');
          answerKeyParagraphs.push(new Paragraph({
            children: [new TextRun({ text: isCauTrucToan8_5050 ? "PHẦN III. Trắc nghiệm Trả lời ngắn" : "Phần III", bold: true, size: 28, font: "Times New Roman" })],
            spacing: { before: 200, after: 60 }
          }));
          answerKeyParagraphs.push(new Paragraph({
            children: [new TextRun({ text: `(Mỗi câu trả lời đúng thí sinh được ${diemMoiCauP3Str} điểm)`, italics: true, size: 28, font: "Times New Roman" })],
            spacing: { after: 150 }
          }));
          
          const saHeaderRow = new TableRow({
            children: [
              createCell("Câu", true),
              createCell("Đáp án", true),
              createCell("Câu", true),
              createCell("Đáp án", true)
            ]
          });
          
          const saDataRows = [];
          const cellsArray = [];
          for (let i = 0; i < totalSA; i++) {
            const displayNum = isContinuousAK ? globalAnswerIndex++ : (i + 1);
            const slotData = examSlots[`phan3_cau${i + 1}`];
            const dapAn = slotData?.dapAnDung ? String(slotData.dapAnDung).replace(/\*\*/g, '').trim() : '...';
            cellsArray.push(displayNum);
            cellsArray.push(dapAn);
          }
          
          for (let i = 0; i < cellsArray.length; i += 4) {
            const rowChildren = [];
            for(let j=0; j<4; j++){
              if(i+j < cellsArray.length){
                rowChildren.push(createCell(cellsArray[i+j], false, AlignmentType.CENTER, 1, 1, "", mathMode));
              } else {
                rowChildren.push(createCell("", false, AlignmentType.CENTER, 1, 1, "", mathMode));
              }
            }
            saDataRows.push(new TableRow({ children: rowChildren }));
          }
          
          answerKeyParagraphs.push(new Table({
            rows: [saHeaderRow, ...saDataRows],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders // BẬT VIỀN ĐẸP
          }));
          answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));
        } else {
          const d3TitleAK = examConfig.isCauTruc4213
            ? `III. Trắc nghiệm trả lời ngắn (Mỗi câu đúng được ${String(examConfig.diemMoiYP3).replace('.', ',')} điểm)`
            : hasTuLuanModeAK
            ? `DẠNG 3. Trắc nghiệm Trả lời ngắn (Mỗi câu đúng được ${examConfig.diemMoiYP3} điểm)`
            : `PHẦN III. Trắc nghiệm Trả lời ngắn (Mỗi câu đúng được ${examConfig.diemMoiYP3} điểm)`;
          answerKeyParagraphs.push(new Paragraph({
            children: [new TextRun({ text: d3TitleAK, bold: true, size: 28, font: "Times New Roman" })],
            spacing: { before: 200, after: 150 }
          }));

          for (let i = 0; i < totalSA; i++) {
            const displayNum = isContinuousAK ? globalAnswerIndex++ : (i + 1);
            const slotData = examSlots[`phan3_cau${i + 1}`];
            const dapAn = slotData?.dapAnDung || '...';
            answerKeyParagraphs.push(new Paragraph({
              children: [
                new TextRun({ text: `${(examConfig.isCauTruc4213 && !isContinuousAK) ? `III.${displayNum}` : `Câu ${displayNum}`}: `, bold: true, size: 28, font: "Times New Roman" }),
                ...parseMixedTextToRuns(String(dapAn).replace(/\*\*/g, '').trim(), 28, "Times New Roman", mathMode)
              ],
              spacing: { after: 60 }
            }));
            // In giải thích nếu có
            if (slotData?.giaiThich) {
              answerKeyParagraphs.push(new Paragraph({
                children: [
                  new TextRun({ text: `Giải thích: `, bold: true, italics: true, size: 28, font: "Times New Roman" }),
                  ...parseMixedTextToRuns(slotData.giaiThich.replace(/\*\*/g, '').trim(), 28, "Times New Roman", mathMode, false, undefined)
                ],
                spacing: { after: 120 }
              }));
            }
          }
          answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));

          // Chèn hình đồ thị vào đáp án Trả lời ngắn (nếu câu có hinhAnh)
          for (let i = 0; i < totalSA; i++) {
            const slotData2 = examSlots[`phan3_cau${i + 1}`];
            if (slotData2?.hinhAnh) {
              const imgData = await fetchGraphImage(slotData2.hinhAnh);
              if (imgData) {
                answerKeyParagraphs.push(new Paragraph({
                  children: [new TextRun({ text: `Hình minh họa ${examConfig.isCauTruc4213 ? `III.${i + 1}` : `Câu ${i + 1}`} (Trả lời ngắn):`, bold: true, italics: true, size: 20, font: "Times New Roman" })],
                  spacing: { before: 80, after: 40 }
                }));
                answerKeyParagraphs.push(createGraphParagraph(imgData));
              }
            }
          }
        }
      }
    }
    // ---------- PHẦN II TỰ LUẬN / PHẦN IV: ĐÁP ÁN TỰ LUẬN (MỖI Ý = 1 CÂU ĐỘC LẬP) ----------
    const soCauTL = computeTLCauCount();
    if (soCauTL > 0) {
      if (!isContinuousAK) globalAnswerIndex = 1;
      const phanTL = config.hasTraLoiNgan ? 4 : (isCauTrucCongNghe8_7030 ? 4 : 3);
      // Tiêu đề đáp án tự luận — dynamic theo mode
      if (isCauTrucCongNghe8_7030) {
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN IV. TỰ LUẬN (3,0 ĐIỂM)", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 200, after: 150 }
        }));
      } else if (isCauTrucToan8_5050) {
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN IV. TỰ LUẬN (5,0 ĐIỂM)", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 200, after: 150 }
        }));
      } else if (examConfig.isCauTruc4213) {
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN B. TỰ LUẬN", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 200, after: 150 }
        }));
      } else if (hasTuLuanModeAK) {
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: "PHẦN II. TỰ LUẬN", bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 200, after: 150 }
        }));
      } else {
        const sectionTitle = config.hasTraLoiNgan ? "PHẦN IV. Tự luận" : "PHẦN III. Tự luận";
        answerKeyParagraphs.push(new Paragraph({
          children: [new TextRun({ text: sectionTitle, bold: true, size: 28, font: "Times New Roman" })],
          spacing: { before: 200, after: 150 }
        }));
      }

      const tlHeaderRow = new TableRow({
        children: [
          createCell("Câu", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
          createCell("Nội dung đáp án", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
          createCell("Điểm", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
        ]
      });

      const tlDataRows = [];

      for (let i = 0; i < soCauTL; i++) {
        const displayNum = isContinuousAK ? globalAnswerIndex++ : (i + 1);
        const slotData = examSlots[`phan${phanTL}_cau${i + 1}`];
        if (!slotData) {
          if (isCauTrucCongNghe8_7030) {
            const diemCauStr = (i === 0) ? "2,0" : "1,0";
            const diemYStr = (i === 0) ? "1,0" : "0,5";
            tlDataRows.push(new TableRow({
              children: [
                new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" })]
                  })]
                }),
                new TableCell({
                  width: { size: 70, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({ text: "a) ", bold: true, size: 28, font: "Times New Roman" }),
                        new TextRun({ text: `Hướng dẫn giải chi tiết ý a... (${diemYStr} điểm)`, size: 28, font: "Times New Roman" })
                      ],
                      spacing: { after: 40 }
                    }),
                    new Paragraph({
                      children: [
                        new TextRun({ text: "b) ", bold: true, size: 28, font: "Times New Roman" }),
                        new TextRun({ text: `Hướng dẫn giải chi tiết ý b... (${diemYStr} điểm)`, size: 28, font: "Times New Roman" })
                      ],
                      spacing: { after: 40 }
                    })
                  ]
                }),
                new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: diemCauStr, bold: true, size: 28, font: "Times New Roman" })]
                  })]
                })
              ]
            }));
          } else if (isCauTrucToan8_5050) {
            tlDataRows.push(new TableRow({
              children: [
                new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" })]
                  })]
                }),
                new TableCell({
                  width: { size: 70, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      children: [
                        new TextRun({ text: "a) ", bold: true, size: 28, font: "Times New Roman" }),
                        new TextRun({ text: "Hướng dẫn giải chi tiết ý a... (0,5 điểm)", size: 28, font: "Times New Roman" })
                      ],
                      spacing: { after: 40 }
                    }),
                    new Paragraph({
                      children: [
                        new TextRun({ text: "b) ", bold: true, size: 28, font: "Times New Roman" }),
                        new TextRun({ text: "Hướng dẫn giải chi tiết ý b... (0,5 điểm)", size: 28, font: "Times New Roman" })
                      ],
                      spacing: { after: 40 }
                    })
                  ]
                }),
                new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: "1,0", bold: true, size: 28, font: "Times New Roman" })]
                  })]
                })
              ]
            }));
          }
          continue;
        }

        // FORMAT: Ưu tiên phát hiện 2 ý a, b (Toán 8 hoặc multi-part)
        let yParts = [];
        const hasBothPartsAK = Boolean((slotData.yA || slotData.dapAnA) && (slotData.yB || slotData.dapAnB));
        if (hasBothPartsAK) {
          const defaultDiemY = isCauTrucCongNghe8_7030 ? ((i === 0) ? '1,0' : '0,5') : '0,5';
          yParts = [
            { label: 'a', y: slotData.yA || '', da: slotData.dapAnA || '', di: slotData.diemA || defaultDiemY },
            { label: 'b', y: slotData.yB || '', da: slotData.dapAnB || '', di: slotData.diemB || defaultDiemY },
          ].filter(p => (p.y && p.y.trim() !== '') || (p.da && p.da.trim() !== ''));
        } else if (slotData.dapAn && slotData.dapAn.trim() !== '') {
          yParts.push({ label: '', y: '', da: slotData.dapAn, di: slotData.diem || '' });
        } else {
          yParts = [
            { label: '', y: slotData.yA || '', da: slotData.dapAnA || '', di: slotData.diemA || '' },
          ].filter(p => (p.y && p.y.trim() !== '') || (p.da && p.da.trim() !== ''));
        }

        // NẾU CÂU HỎI KHÔNG CHIA Ý A, B, C MÀ VIẾT THẲNG VÀO NỘI DUNG CHÍNH
        if (yParts.length === 0) {
          const generalAnswer = slotData.dapAnDung || slotData.dapAnA || slotData.noiDung;
          if (generalAnswer) {
            yParts.push({ label: '', y: '', da: generalAnswer, di: slotData.diemA || '' });
          } else {
            continue;
          }
        }

        let totalRowsForCau = 0;
        yParts.forEach(p => {
          if (p.y || p.label) totalRowsForCau += 1;
          if (p.da) {
            const dapAnLines = p.da.split('\n').filter(l => l.trim() !== '');
            totalRowsForCau += dapAnLines.length;
          }
        });

        // Nếu câu hỏi không có bất kỳ dòng nội dung/đáp án nào, gán tạm 1 dòng để tránh vỡ bảng
        if (totalRowsForCau === 0) totalRowsForCau = 1;

        let isFirstRowOfCau = true;

        yParts.forEach((p) => {
          // --- In dòng tiêu đề ý (Ví dụ: a) ... ) ---
          if (p.y || p.label) {
            const yTitleCells = [];
            if (isFirstRowOfCau) {
              yTitleCells.push(new TableCell({
                width: { size: 15, type: WidthType.PERCENTAGE },
                verticalAlign: VerticalAlign.CENTER,
                rowSpan: totalRowsForCau,
                children: [new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" })]
                })]
              }));
              isFirstRowOfCau = false;
            }

            const labelStr = p.label ? `${p.label}) ` : '';
            const yTitleRuns = [
              new TextRun({ text: labelStr, bold: true, size: 28, font: "Times New Roman" }),
              ...parseMixedTextToRuns(p.y || '', 28, "Times New Roman", mathMode, true)
            ];
            yTitleCells.push(new TableCell({
              width: { size: 70, type: WidthType.PERCENTAGE },
              children: [new Paragraph({
                children: yTitleRuns,
                spacing: { after: 40 }
              })]
            }));

            yTitleCells.push(new TableCell({
              width: { size: 15, type: WidthType.PERCENTAGE },
              verticalAlign: VerticalAlign.CENTER,
              children: [new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ text: "", size: 28, font: "Times New Roman" })]
              })]
            }));
            tlDataRows.push(new TableRow({ children: yTitleCells }));
          }

          // --- In các dòng đáp án chi tiết và cắt điểm ---
          if (p.da) {
            const dapAnLines = p.da.split('\n').filter(l => l.trim() !== '');
            dapAnLines.forEach(line => {
              let noiDungPart = line.trim();
              let diemPart = '';

              const pipeIdx = noiDungPart.indexOf('||');
              if (pipeIdx !== -1) {
                diemPart = noiDungPart.substring(pipeIdx + 2).trim();
                noiDungPart = noiDungPart.substring(0, pipeIdx).trim();
              } else {
                const parenMatch = noiDungPart.match(/^(.*?)\s*\(([0-9.,]+)\s*(?:điểm|đ)?\)\s*$/);
                if (parenMatch) {
                  noiDungPart = parenMatch[1].trim();
                  diemPart = parenMatch[2].trim();
                }
              }

              const lineCells = [];
              if (isFirstRowOfCau) {
                lineCells.push(new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  verticalAlign: VerticalAlign.CENTER,
                  rowSpan: totalRowsForCau,
                  children: [new Paragraph({
                    alignment: AlignmentType.CENTER,
                    children: [new TextRun({ text: `Câu ${displayNum}`, bold: true, size: 28, font: "Times New Roman" })]
                  })]
                }));
                isFirstRowOfCau = false;
              }

              lineCells.push(new TableCell({
                width: { size: 70, type: WidthType.PERCENTAGE },
                children: [new Paragraph({
                  // Căn lề trái nội dung đáp án giống hệt ảnh mẫu
                  alignment: AlignmentType.LEFT,
                  children: parseMixedTextToRuns(noiDungPart, 28, "Times New Roman", mathMode),
                  spacing: { after: 40 }
                })]
              }));

              lineCells.push(new TableCell({
                width: { size: 15, type: WidthType.PERCENTAGE },
                verticalAlign: VerticalAlign.CENTER,
                children: [new Paragraph({
                  alignment: AlignmentType.CENTER,
                  children: [new TextRun({ text: diemPart, bold: true, size: 28, font: "Times New Roman" })]
                })]
              }));
              tlDataRows.push(new TableRow({ children: lineCells }));
            });
          }
        });

        // Xử lý dòng "Hướng dẫn chấm chung" (gộp cột 2 và 3)
        if (slotData.giaiThich) {
          const gtLines = slotData.giaiThich.split('\n');
          const gtParagraphs = gtLines.filter(l => l.trim() !== '').map(line =>
            new Paragraph({
              children: parseMixedTextToRuns(line.trim(), 20, "Times New Roman", mathMode, false, undefined),
              spacing: { after: 40 }
            })
          );

          if (gtParagraphs.length > 0) {
            tlDataRows.push(new TableRow({
              children: [
                new TableCell({
                  width: { size: 15, type: WidthType.PERCENTAGE },
                  children: [new Paragraph("")]
                }),
                new TableCell({
                  columnSpan: 2,
                  width: { size: 85, type: WidthType.PERCENTAGE },
                  children: [
                    new Paragraph({
                      children: [new TextRun({ text: "Hướng dẫn chấm chung:", bold: true, italics: true, size: 20, font: "Times New Roman" })],
                      spacing: { after: 60 }
                    }),
                    ...gtParagraphs
                  ]
                })
              ]
            }));
          }
        }

      }

      answerKeyParagraphs.push(new Table({
        rows: [tlHeaderRow, ...tlDataRows],
        width: { size: 100, type: WidthType.PERCENTAGE },
        borders: standardBorders // BẬT VIỀN ĐẸP
      }));
      answerKeyParagraphs.push(new Paragraph({ text: "", spacing: { after: 200 } }));

      // Chèn hình đồ thị vào đáp án Tự luận (nếu câu có hinhAnh)
      for (let i = 0; i < soCauTL; i++) {
        const slotData = examSlots[`phan${phanTL}_cau${i + 1}`];
        if (slotData?.hinhAnh) {
          const imgData = await fetchGraphImage(slotData.hinhAnh);
          if (imgData) {
            const cauNum = isCauTrucCongNghe8_7030
              ? (16 + i + 1)
              : isCauTrucToan8_5050
                ? (17 + i + 1)
                : isCauTrucToan3223
                  ? (18 + i + 1)
                  : examConfig.isCauTruc4213
                    ? (isContinuousAK ? (22 + i + 1) : (i + 1))
                    : (i + 1);
            answerKeyParagraphs.push(new Paragraph({
              children: [new TextRun({ text: `Hình minh họa Câu ${cauNum} (Tự luận):`, bold: true, italics: true, size: 20, font: "Times New Roman" })],
              spacing: { before: 80, after: 40 }
            }));
            answerKeyParagraphs.push(createGraphParagraph(imgData));
          }
        }
      }
    }
  }



  // ==================== KHỐI HEADER BÌA ĐỀ TÀNG HÌNH ====================
  // Tính tổng số câu hỏi để hiển thị ở header
  const tongSoCauHeader = (() => {
    let total = getTotalY('nhieuLuaChon');
    total += Math.ceil(getTotalY('dungSai') / 4);
    if (config.hasTraLoiNgan) total += getTotalY('traLoiNgan');
    total += computeTLCauCount();
    return total;
  })();

  const soTrangHeader = Math.max(2, Math.ceil(tongSoCauHeader / 10));

  // === HEADER CHUẨN BỘ 2025 (2 cột: trái = Sở/Bộ + Kỳ thi gạch chân + số trang, phải = tên đề + môn + thời gian) ===
  let headerLeftChildren, headerRightChildren;
  if (isMinistry) {
    headerLeftChildren = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.soGD || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.truong || "", bold: true, size: 28, font: "Times New Roman", underline: { type: "single" } })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 80 }, children: [new TextRun({ text: `(Đề thi gồm ${String(soTrangHeader).padStart(2, '0')} trang)`, size: 28, font: "Times New Roman", italics: true })] }),
    ];
    headerRightChildren = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.kyThi || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Môn: ${cleanMonHoc}`, bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: `Thời gian làm bài: ${cleanThoiGian}, không kể thời gian phát đề`, size: 28, font: "Times New Roman", italics: true })] }),
    ];
  } else {
    headerLeftChildren = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.soGD || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.truong || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 100 }, children: [new TextRun({ text: "Mã đề: 01", bold: true, underline: { type: "single", color: "auto" }, size: 28, font: "Times New Roman" })] }),
    ];
    headerRightChildren = [
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.kyThi || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: examHeader.namHoc || "", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `MÔN: ${cleanMonHoc}`, bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `Thời gian: ${examHeader.thoiGian || ""}`, size: 28, font: "Times New Roman", italics: true })] }),
      new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `(Đề kiểm tra gồm ${tongSoCauHeader} câu, 0${Math.ceil(tongSoCauHeader / 10)} trang)`, size: 28, font: "Times New Roman", italics: true })] }),
    ];
  }

  const headerTable = new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    borders: noBorders,
    rows: [
      new TableRow({
        children: [
          new TableCell({ width: { size: 40, type: WidthType.PERCENTAGE }, borders: noBorders, children: headerLeftChildren }),
          new TableCell({ width: { size: 60, type: WidthType.PERCENTAGE }, borders: noBorders, children: headerRightChildren }),
        ],
      }),
    ],
  });

  // === THÔNG TIN THÍ SINH (chỉ mẫu Bộ 2025) ===
  const studentInfoParagraphs = [];
  if (isMinistry) {
    studentInfoParagraphs.push(
      new Paragraph({ spacing: { before: 200, after: 60 }, children: [new TextRun({ text: "Họ, tên thí sinh: ...........................................................................", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ spacing: { after: 200 }, children: [new TextRun({ text: "Số báo danh: ................................................................................", bold: true, size: 28, font: "Times New Roman" })] })
    );
  }

  // === PHẦN KẾT THÚC ĐỀ (HẾT + quy định) - Chỉ mẫu Bộ 2025 ===
  const examEndParagraphs = [];
  if (isMinistry) {
    examEndParagraphs.push(
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 400, after: 200 }, children: [new TextRun({ text: "------------------------- HẾT -------------------------", bold: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: "- Thí sinh không được sử dụng tài liệu;", italics: true, size: 28, font: "Times New Roman" })] }),
      new Paragraph({ spacing: { after: 60 }, children: [new TextRun({ text: "- Giám thị không giải thích gì thêm.", italics: true, size: 28, font: "Times New Roman" })] })
    );
  }

  // ==================== ĐÓNG GÓI VÀ LƯU FILE ====================
  const doc = new Document({
    sections: [
      {
        // ==================== SECTION 1: MA TRẬN & BẢN ĐẶC TẢ (KHỔ NGANG) ====================
        properties: {
          page: {
            size: { orientation: PageOrientation.LANDSCAPE },
            margin: { top: 720, right: 720, bottom: 720, left: 720 },
          },
        },
        children: [
        headerTable,
        ...studentInfoParagraphs,
        new Paragraph({ text: "", spacing: { after: 400 } }),

        new Paragraph({ children: [new TextRun({ text: "1. MA TRẬN ĐỀ KIỂM TRA", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 300 } }),
        new Table({ 
          rows: matrixRows, width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, 
          columnWidths: config.hasTuLuan 
            ? (isKHTNMon 
                ? [450, 1200, 2200, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 750] 
                : [500, 1100, 2200, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 500, 500, 500, 800])
            : (isKHTNMon
                ? [500, 1400, 2600, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 500, 800]
                : [550, 1300, 2600, 530, 530, 530, 530, 530, 530, 530, 530, 530, 580, 580, 580, 900]) 
        }),

        new Paragraph({ children: [new TextRun({ text: "2. BẢN ĐẶC TẢ ĐỀ KIỂM TRA", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { before: 600, after: 300 } }),
        new Table({ 
          rows: specRows, width: { size: 100, type: WidthType.PERCENTAGE }, layout: TableLayoutType.FIXED, 
          columnWidths: config.hasTuLuan
            ? (isKHTNMon
                ? [450, 1300, 1300, 2200, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400, 400]
                : [500, 1500, 1500, 2400, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450, 450])
            : [550, 1700, 1700, 2800, 530, 530, 530, 530, 530, 530, 530, 530, 530]
        }),

        // ==================== HƯỚNG DẪN MÃ HÓA NĂNG LỰC (KHÔNG ÁP DỤNG CHO KHTN) ====================
        ...(!isKHTNMon ? [
          new Paragraph({ text: "", spacing: { after: 300 } }),
          new Paragraph({ children: [new TextRun({ text: "HƯỚNG DẪN MÃ HÓA NĂNG LỰC", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { before: 300, after: 200 } }),
          new Table({
            rows: [
              new TableRow({
                children: [
                  createCell("Mã", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
                  createCell("Ý nghĩa", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
                  createCell("Mô tả", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
                ]
              }),
              new TableRow({
                children: [
                  createCell("NT", true), createCell("Nhận thức (Nhận biết)", false, AlignmentType.LEFT),
                  createCell("Nhận biết, nhớ lại kiến thức đã học; nhận diện khái niệm, công thức, định nghĩa.", false, AlignmentType.LEFT),
                ]
              }),
              new TableRow({
                children: [
                  createCell("TH", true), createCell("Thông hiểu", false, AlignmentType.LEFT),
                  createCell("Hiểu bản chất, giải thích, so sánh, phân tích; vận dụng kiến thức vào tình huống quen thuộc.", false, AlignmentType.LEFT),
                ]
              }),
              new TableRow({
                children: [
                  createCell("VD", true), createCell("Vận dụng", false, AlignmentType.LEFT),
                  createCell("Vận dụng kiến thức, kĩ năng vào bối cảnh mới, tình huống thực tiễn; giải quyết vấn đề phức hợp, liên môn.", false, AlignmentType.LEFT),
                ]
              }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
        ] : []),

        // ==================== BẢNG CHỈ BÁO NĂNG LỰC KHOA HỌC TỰ NHIÊN (NẾU MÔN KHTN) ====================
        ...(isKHTNMon ? [
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "BẢNG MÃ CHỈ BÁO NĂNG LỰC MÔN KHOA HỌC TỰ NHIÊN (KHTN)", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mã chỉ báo", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Nội dung chỉ báo năng lực (Chuẩn CTGDPT 2018)", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("I. Nhận thức khoa học tự nhiên (Mã NT)", true, AlignmentType.LEFT, 1, 2, "DBEAFE")] }),
              new TableRow({ children: [createCell("NT1", true), createCell("Nhận biết, kể tên, phát biểu, nêu được đối tượng, khái niệm, quy luật, hiện tượng tự nhiên.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT2", true), createCell("Trình bày, mô tả bằng các hình thức ngôn ngữ nói, viết, công thức, sơ đồ, biểu đồ, bảng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT3", true), createCell("So sánh, phân loại, lựa chọn được các đối tượng, khái niệm, hiện tượng theo các tiêu chí khác nhau.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT4", true), createCell("Phân tích được các khía cạnh, đặc điểm của sự vật, hiện tượng theo logic nhất định.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT5", true), createCell("Tìm được từ khóa, sử dụng được thuật ngữ khoa học, kết nối thông tin, lập dàn ý văn bản khoa học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT6", true), createCell("Giải thích, lập luận được mối quan hệ nhân - quả, cấu tạo - chức năng giữa các sự vật, hiện tượng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("NT7", true), createCell("Nhận ra điểm sai, chỉnh sửa, đưa ra nhận định phê phán liên quan đến chủ đề khoa học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("II. Tìm hiểu tự nhiên (Mã TH)", true, AlignmentType.LEFT, 1, 2, "DCFCE7")] }),
              new TableRow({ children: [createCell("TH1", true), createCell("Đề xuất vấn đề: Nhận ra và đặt được câu hỏi liên quan đến vấn đề/hiện tượng tự nhiên.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TH2", true), createCell("Đưa ra phán đoán và xây dựng giả thuyết nghiên cứu khoa học đơn giản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TH3", true), createCell("Lập kế hoạch thực hiện: Thiết kế phương án, lựa chọn dụng cụ, hóa chất thích hợp.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TH4", true), createCell("Thực hiện kế hoạch: Tiến hành thí nghiệm, thu thập, lưu giữ, xử lí dữ liệu và rút ra kết luận.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TH5", true), createCell("Viết, trình bày báo cáo và thảo luận: Vẽ sơ đồ, đồ thị, thiết kế mô hình hoặc dụng cụ.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TH6", true), createCell("Ra quyết định, đề xuất biện pháp xử lí hoặc giải quyết vấn đề thực tiễn.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("III. Vận dụng kiến thức, kĩ năng đã học (Mã VD)", true, AlignmentType.LEFT, 1, 2, "FEF3C7")] }),
              new TableRow({ children: [createCell("VD1", true), createCell("Vận dụng kiến thức, kĩ năng đã học để giải thích hiện tượng thực tế, giải bài tập định lượng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("VD2", true), createCell("Vận dụng kiến thức để đề xuất, giải thích biện pháp và ứng dụng khoa học trong thực tiễn, bảo vệ môi trường.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "ĐỘNG TỪ MÔ TẢ CẤP ĐỘ TƯ DUY TRONG MÔN KHOA HỌC TỰ NHIÊN", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mức độ", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Động từ mô tả", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("1. Biết\n(Nhận biết)", true), createCell("Nhận biết, nhận dạng, gọi tên, nêu được đối tượng/dụng cụ/hóa chất/quy luật. Đọc và viết được ký hiệu, công thức khoa học. Xác định được điều kiện, tính chất cơ bản. Liệt kê được hiện tượng, đặc điểm.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("2. Hiểu\n(Thông hiểu)", true), createCell("Trình bày, giải thích được hiện tượng bằng ngôn ngữ cá nhân. Mô tả quy trình thí nghiệm, so sánh, phân loại đối tượng. Giải thích mối quan hệ cấu tạo - chức năng, nguyên nhân - kết quả. Tính toán đơn giản theo công thức định luật.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("3. Vận dụng &\nVận dụng cao", true), createCell("Vận dụng giải bài tập định lượng phức hợp, phân tích số liệu thực nghiệm. Đề xuất giải pháp bảo vệ môi trường, ứng dụng kỹ thuật vào sản xuất và đời sống. Thiết kế thí nghiệm hoặc mô hình STEM.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
        ] : []),

        // ==================== BẢNG CHỈ BÁO NĂNG LỰC HÓA HỌC (NẾU MÔN HÓA) ====================
        ...(/hóa|hoá/i.test(examHeader?.monHoc || '') ? [
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "BẢNG MÃ CHỈ BÁO NĂNG LỰC MÔN HÓA HỌC", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mã chỉ báo", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Nội dung", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("I. Nhận thức hóa học (Mã HH1)", true, AlignmentType.LEFT, 1, 2, "DBEAFE")] }),
              new TableRow({ children: [createCell("HH1.1", true), createCell("Nhận biết và nêu được tên của các đối tượng, sự kiện, khái niệm hoặc quá trình hóa học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.2", true), createCell("Trình bày được sự kiện, đặc điểm, vai trò của các đối tượng, khái niệm hoặc quá trình hóa học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.3", true), createCell("Mô tả được đối tượng bằng các hình thức nói, viết, công thức, sơ đồ, biểu đồ, bảng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.4", true), createCell("So sánh, phân loại, lựa chọn được các đối tượng, khái niệm hoặc quá trình hóa học theo các tiêu chí khác nhau.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.5", true), createCell("Phân tích được các khía cạnh của các đối tượng, khái niệm hoặc quá trình hóa học theo logic nhất định.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.6", true), createCell("Giải thích và lập luận được về mối quan hệ giữa các đối tượng, khái niệm hoặc quá trình hóa học (cấu tạo-tính chất, nguyên nhân-kết quả,...).", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.7", true), createCell("Tìm được từ khóa, sử dụng được thuật ngữ khoa học, kết nối được thông tin theo logic có ý nghĩa, lập được dàn ý khi đọc và trình bày các văn bản khoa học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH1.8", true), createCell("Thảo luận, đưa ra được những nhận định phê phán có liên quan đến chủ đề.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("II. Tìm hiểu thế giới tự nhiên dưới góc độ hóa học (Mã HH2)", true, AlignmentType.LEFT, 1, 2, "DCFCE7")] }),
              new TableRow({ children: [createCell("HH2.1", true), createCell("Đề xuất vấn đề: nhận ra và đặt được câu hỏi liên quan đến vấn đề; phân tích được bối cảnh để đề xuất vấn đề; biểu đạt được vấn đề.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH2.2", true), createCell("Đưa ra phán đoán và xây dựng giả thuyết: phân tích được vấn đề để nêu được phán đoán; xây dựng và phát biểu được giả thuyết nghiên cứu.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH2.3", true), createCell("Lập kế hoạch thực hiện: xây dựng được khung logic nội dung tìm hiểu; lựa chọn được phương pháp thích hợp; lập được kế hoạch triển khai tìm hiểu.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH2.4", true), createCell("Thực hiện kế hoạch: thu thập được sự kiện và chứng cứ; phân tích được dữ liệu nhằm chứng minh hay bác bỏ giả thuyết; rút ra được kết luận.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH2.5", true), createCell("Viết, trình bày báo cáo và thảo luận: sử dụng được ngôn ngữ, hình vẽ, sơ đồ, biểu bảng để biểu đạt quá trình và kết quả tìm hiểu.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("III. Vận dụng kiến thức, kĩ năng đã học (Mã HH3)", true, AlignmentType.LEFT, 1, 2, "FEF3C7")] }),
              new TableRow({ children: [createCell("HH3.1", true), createCell("Vận dụng được kiến thức hóa học để phát hiện, giải thích được một số hiện tượng tự nhiên, ứng dụng của hóa học trong cuộc sống.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH3.2", true), createCell("Vận dụng được kiến thức hóa học để phản biện, đánh giá ảnh hưởng của một vấn đề thực tiễn.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH3.3", true), createCell("Vận dụng được kiến thức tổng hợp để đánh giá ảnh hưởng của một vấn đề thực tiễn và đề xuất một số phương pháp, biện pháp, mô hình, kế hoạch giải quyết vấn đề.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH3.4", true), createCell("Định hướng được ngành, nghề sẽ chọn sau khi thi tốt nghiệp trung học phổ thông.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("HH3.5", true), createCell("Ứng xử thích hợp trong các tình huống có liên quan đến bản thân, gia đình và cộng đồng phù hợp với yêu cầu phát triển bền vững xã hội và bảo vệ môi trường.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "ĐỘNG TỪ MÔ TẢ CẤP ĐỘ TƯ DUY TRONG MÔN HÓA HỌC", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mức độ", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Động từ mô tả", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("1. Biết\n(Nhận biết)", true), createCell("Gọi được tên, viết được, biểu diễn được, lập được (công thức hóa học, cấu hình electron,...), phát biểu được, phân biệt được, nêu được nội dung định luật/thuyết/khái niệm. Xác định được khối lượng mol, công thức hóa học. Tìm kiếm, tra cứu được thông tin trong bảng tuần hoàn, bảng tính tan, bảng enthalpy,...", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("2. Hiểu\n(Thông hiểu)", true), createCell("Trình bày được tính chất hóa học bằng ngôn ngữ cá nhân. Mô tả, nhận xét được thí nghiệm, giải thích được hiện tượng. Thực hiện được thí nghiệm, quan sát và rút ra kết luận. Phân tích được vấn đề dựa trên lí lẽ, lập luận. Phân loại được các loại chất. So sánh được đặc điểm giống/khác nhau. Dự đoán, giải thích được tính chất dựa vào cấu tạo, viết được phương trình hóa học chứng minh.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("3. Vận dụng", true), createCell("Vận dụng được kiến thức để giải thích, tính toán trong tình huống tương tự và tình huống mới. Đặt câu hỏi, phát hiện được hiện tượng thực tiễn và giải thích bằng kiến thức hóa học. Đề xuất được phương án thí nghiệm giải quyết tình huống thực tiễn. Phân tích được mối liên hệ giữa các đại lượng để giải quyết bài toán thực tiễn. Đề xuất được ý kiến phản biện, viết được báo cáo ngắn. Thuyết trình, thiết kế poster, xây dựng hồ sơ tư liệu, lập kế hoạch dự án học tập hoặc STEM.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
        ] : []),

        // ==================== BẢNG CHỈ BÁO NĂNG LỰC TOÁN HỌC (NẾU MÔN TOÁN) ====================
        ...(/toán|toan/i.test(examHeader?.monHoc || '') ? [
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "BẢNG MÃ CHỈ BÁO NĂNG LỰC MÔN TOÁN", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mã chỉ báo", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Nội dung", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("I. Tư duy và Lập luận Toán học (Mã TD)", true, AlignmentType.LEFT, 1, 2, "DBEAFE")] }),
              new TableRow({ children: [createCell("TD1.1", true), createCell("Nhận biết được đối tượng, khái niệm, công thức Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD1.2", true), createCell("Nêu được định lí, giả thiết, kết luận; chứng minh được mệnh đề Toán học đơn giản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD1.3", true), createCell("Lập luận được, suy diễn được trong quá trình giải Toán.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD2.1", true), createCell("Trình bày và giải thích được các tính chất, khái niệm Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD2.2", true), createCell("Vận dụng khái niệm, công thức để giải quyết vấn đề Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD3.1", true), createCell("Sử dụng công cụ Toán học để khảo sát, phân tích đối tượng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("TD3.2", true), createCell("Lập luận và vận dụng Toán học để giải quyết bài toán phức tạp.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("II. Giải quyết vấn đề Toán học (Mã GQ)", true, AlignmentType.LEFT, 1, 2, "DCFCE7")] }),
              new TableRow({ children: [createCell("GQ1.1", true), createCell("Nhận biết và phát biểu được vấn đề từ tình huống thực tiễn.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ1.2", true), createCell("Đề xuất được cách giải quyết vấn đề trong tình huống quen thuộc.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ2.1", true), createCell("Phân tích tình huống, lựa chọn công cụ Toán học để giải quyết.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ2.2", true), createCell("Vận dụng được Toán học để giải quyết bài toán thực tiễn.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ3.1", true), createCell("Giải quyết được vấn đề trong tình huống tương đối phức tạp.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ3.2", true), createCell("Đánh giá được giải pháp đã đề xuất.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ4.1", true), createCell("Phối hợp nhiều công cụ Toán học để giải quyết vấn đề phức tạp.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ4.2", true), createCell("Đề xuất giải pháp cải tiến sau khi đánh giá.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GQ4.3", true), createCell("Giải quyết vấn đề trong tình huống mới, không quen thuộc.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("III. Mô hình hoá Toán học (Mã MH)", true, AlignmentType.LEFT, 1, 2, "FEF3C7")] }),
              new TableRow({ children: [createCell("MH1.1", true), createCell("Mô hình hoá được tình huống thực tiễn đơn giản bằng Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("MH1.2", true), createCell("Sử dụng mô hình Toán học để giải quyết bài toán đo đạc thực tế.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("MH2.1", true), createCell("Mô hình hoá bài toán đếm, xác suất từ tình huống thực tế.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("MH2.2", true), createCell("Mô hình hoá được bài toán tối ưu bằng công cụ Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("MH3.1", true), createCell("Xây dựng mô hình Toán học (tích phân, phương trình) cho bài toán thực tế.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("MH3.2", true), createCell("Mô hình hoá bài toán tăng trưởng, phân rã bằng hàm số.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("IV. Giao tiếp Toán học (Mã GT)", true, AlignmentType.LEFT, 1, 2, "F3E8FF")] }),
              new TableRow({ children: [createCell("GT1.1", true), createCell("Sử dụng được ngôn ngữ, ký hiệu Toán học để diễn đạt ý tưởng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT1.2", true), createCell("Trình bày được ý nghĩa của đồ thị, bảng số liệu bằng ngôn ngữ nói/viết.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT2.1", true), createCell("Trình bày quá trình giải Toán bằng lập luận rõ ràng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT2.2", true), createCell("Sử dụng biểu đồ, bảng để trình bày kết quả phân tích.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT3.1", true), createCell("Diễn đạt được ý nghĩa hình học, vật lí bằng ngôn ngữ Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT3.2", true), createCell("Trình bày mối liên hệ giữa các đối tượng Toán học.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("GT4", true), createCell("Sử dụng linh hoạt ngôn ngữ Toán học để trình bày, lập luận, bảo vệ ý tưởng.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("V. Công cụ và Phương tiện Toán học (Mã CC)", true, AlignmentType.LEFT, 1, 2, "FFE4E6")] }),
              new TableRow({ children: [createCell("CC1.1", true), createCell("Sử dụng được máy tính cầm tay để tính toán, vẽ đồ thị.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CC1.2", true), createCell("Sử dụng phần mềm Toán học để minh hoạ, khám phá.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CC2.1", true), createCell("Sử dụng công cụ tính toán để hỗ trợ giải bài toán.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CC2.2", true), createCell("Sử dụng bảng tính để xử lý dữ liệu thống kê, xác suất.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CC3.1", true), createCell("Sử dụng thành thạo công cụ Toán học cho bài toán phức tạp.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "ĐỘNG TỪ MÔ TẢ CẤP ĐỘ TƯ DUY TRONG MÔN TOÁN", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mức độ", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Động từ mô tả", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("1. Biết\n(Nhận biết)", true), createCell("Nhận biết, nhận dạng, gọi tên, nêu được khái niệm, định nghĩa, định lí. Đọc và viết được ký hiệu toán học. Xác định được đối tượng, điều kiện. Liệt kê được các phần tử, tính chất. Biểu diễn được tập hợp, số, công thức. Vẽ được hình, đồ thị cơ bản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("2. Hiểu\n(Thông hiểu)", true), createCell("Trình bày, giải thích được khái niệm, định lí, tính chất. Chứng minh được mệnh đề toán học đơn giản. So sánh, phân loại được đối tượng. Mô tả được mối quan hệ, xu hướng biến đổi. Lựa chọn được phương pháp giải phù hợp. Diễn đạt được ý nghĩa, bản chất của vấn đề.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("3. Vận dụng", true), createCell("Vận dụng được kiến thức để giải phương trình, bất phương trình, bài toán thực tiễn. Lập luận, suy diễn trong chứng minh và giải toán. Mô hình hoá tình huống thực tế bằng ngôn ngữ toán học. Giải quyết được vấn đề trong bối cảnh mới. Đánh giá, phản biện được lời giải. Sử dụng công cụ (máy tính, phần mềm) hỗ trợ giải toán và khám phá.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
        ] : []),

        // ==================== BẢNG CHỈ BÁO NĂNG LỰC CÔNG NGHỆ (NẾU MÔN CÔNG NGHỆ) ====================
        ...(/công nghệ|cong nghe/i.test(examHeader?.monHoc || '') || isCauTrucCongNghe8_7030 ? [
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "BẢNG MÃ CHỈ BÁO NĂNG LỰC MÔN CÔNG NGHỆ", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mã chỉ báo", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Nội dung chỉ báo năng lực (Chuẩn CTGDPT 2018)", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("I. Nhận thức công nghệ (Mã CN1)", true, AlignmentType.LEFT, 1, 2, "DBEAFE")] }),
              new TableRow({ children: [createCell("CN1.1", true), createCell("Nhận biết, kể tên, phát biểu các đối tượng, khái niệm, quy trình kĩ thuật, công nghệ cơ bản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CN1.2", true), createCell("Mô tả, giải thích được nguyên lí hoạt động, cấu tạo, thông số kĩ thuật của đối tượng công nghệ.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("II. Giao tiếp công nghệ (Mã CN2)", true, AlignmentType.LEFT, 1, 2, "DCFCE7")] }),
              new TableRow({ children: [createCell("CN2.1", true), createCell("Đọc, hiểu và diễn đạt được các thông tin kĩ thuật qua bản vẽ, sơ đồ kĩ thuật.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CN2.2", true), createCell("Sử dụng được ngôn ngữ, thuật ngữ công nghệ trong thảo luận, trình bày sản phẩm kĩ thuật.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("III. Sử dụng công nghệ (Mã CN3)", true, AlignmentType.LEFT, 1, 2, "FEF3C7")] }),
              new TableRow({ children: [createCell("CN3.1", true), createCell("Sử dụng các sản phẩm công nghệ, thiết bị kĩ thuật đúng quy trình kĩ thuật và an toàn.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("CN3.2", true), createCell("Lắp ráp, cài đặt, bảo dưỡng thiết bị công nghệ đơn giản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("IV. Đánh giá công nghệ (Mã CN4)", true, AlignmentType.LEFT, 1, 2, "F3E8FF")] }),
              new TableRow({ children: [createCell("CN4.1", true), createCell("Đánh giá sản phẩm công nghệ theo tiêu chí kĩ thuật, kinh tế, môi trường và an toàn.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
          new Paragraph({ text: "", spacing: { after: 200 } }),
          new Paragraph({ children: [new TextRun({ text: "ĐỘNG TỪ MÔ TẢ CẤP ĐỘ TƯ DUY TRONG MÔN CÔNG NGHỆ", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
          new Table({
            rows: [
              new TableRow({ children: [createCell("Mức độ", true, AlignmentType.CENTER, 1, 1, "E2E8F0"), createCell("Động từ mô tả", true, AlignmentType.CENTER, 1, 1, "E2E8F0")] }),
              new TableRow({ children: [createCell("1. Biết\n(Nhận biết)", true), createCell("Nhận biết, nhận dạng, gọi tên, nêu được các chi tiết máy, mối ghép, bản vẽ, dụng cụ cơ khí, an toàn điện. Đọc và viết được kí hiệu kĩ thuật. Nêu được khái niệm, công dụng cơ bản.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("2. Hiểu\n(Thông hiểu)", true), createCell("Mô tả, giải thích được cấu tạo, nguyên lí hoạt động của cơ cấu truyền và biến đổi chuyển động, đồ dùng điện. Đọc hiểu bản vẽ kĩ thuật (bản vẽ chi tiết, bản vẽ lắp, bản vẽ nhà). So sánh, phân loại được các vật liệu cơ khí và phương pháp gia công.", false, AlignmentType.LEFT)] }),
              new TableRow({ children: [createCell("3. Vận dụng &\nVận dụng cao", true), createCell("Tính toán tỉ số truyền, vận tốc các cơ cấu truyền động. Đề xuất biện pháp an toàn khi sử dụng điện và xử lí tình huống tai nạn điện. Thiết kế mạch điện đơn giản, lựa chọn vật liệu cơ khí phù hợp cho sản phẩm thực tế.", false, AlignmentType.LEFT)] }),
            ],
            width: { size: 100, type: WidthType.PERCENTAGE },
            borders: standardBorders,
          }),
        ] : []),

        new Paragraph({ text: "", spacing: { after: 200 } }),
        new Paragraph({ children: [new TextRun({ text: "Bảng quy ước mã hóa năng lực theo nhóm môn", bold: true, size: 28, font: "Times New Roman" })], alignment: AlignmentType.CENTER, spacing: { after: 200 } }),
        new Table({
          rows: [
            new TableRow({
              children: [
                createCell("STT", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
                createCell("Nhóm môn", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
                createCell("Mã gợi ý", true, AlignmentType.CENTER, 1, 1, "E2E8F0"),
              ]
            }),
            new TableRow({
              children: [
                createCell("1"), createCell("KHTN (Vật lí, Hóa học, Sinh học)", false, AlignmentType.LEFT),
                createCell("NT – Nhận thức khoa học (trình bày, nhận biết khái niệm/định luật)\nTH – Tìm hiểu tự nhiên (quan sát, làm thí nghiệm, đề xuất giả thuyết)\nVD – Vận dụng kiến thức, kĩ năng (giải quyết vấn đề thực tiễn)", false, AlignmentType.LEFT),
              ]
            }),
            new TableRow({
              children: [
                createCell("2"), createCell("Toán học", false, AlignmentType.LEFT),
                createCell("TD – Tư duy và lập luận toán học\nGQVĐ – Giải quyết vấn đề toán học\nMH – Mô hình hóa toán học\nGT – Giao tiếp toán học\nCC – Sử dụng công cụ, phương tiện học toán", false, AlignmentType.LEFT),
              ]
            }),
            new TableRow({
              children: [
                createCell("3"), createCell("Ngữ văn", false, AlignmentType.LEFT),
                createCell("Đ – Năng lực Đọc (đọc hiểu văn bản)\nV – Năng lực Viết\nN – Năng lực Nói\nNg – Năng lực Nghe", false, AlignmentType.LEFT),
              ]
            }),
            new TableRow({
              children: [
                createCell("4"), createCell("Lịch sử – Địa lí", false, AlignmentType.LEFT),
                createCell("Lịch sử: TK – Tìm hiểu lịch sử; NT – Nhận thức và tư duy lịch sử; VD – Vận dụng\nĐịa lí: NT – Nhận thức khoa học địa lí; TH – Tìm hiểu địa lí; VD – Vận dụng", false, AlignmentType.LEFT),
              ]
            }),
            new TableRow({
              children: [
                createCell("5"), createCell("Tin học – Công nghệ", false, AlignmentType.LEFT),
                createCell("Tin học: NLa, NLb, NLc, NLd, NLe (5 năng lực thành phần)\nCông nghệ: NT – Nhận thức CN; TK – Thiết kế kĩ thuật; SD – Sử dụng CN; ĐG – Đánh giá CN", false, AlignmentType.LEFT),
              ]
            }),
          ],
          width: { size: 100, type: WidthType.PERCENTAGE },
          borders: standardBorders,
        }),
        new Paragraph({ text: "", spacing: { after: 100 } }),
        new Paragraph({ children: [new TextRun({ text: "Lưu ý: ", bold: true, size: 28, font: "Times New Roman" }), new TextRun({ text: "Mã năng lực được ghi kèm theo số lượng câu hỏi/ý trong Bảng Đặc tả nhằm giúp giáo viên dễ dàng đối chiếu yêu cầu cần đạt với mức độ nhận thức tương ứng khi ra đề kiểm tra. Các mã viết tắt cụ thể theo từng môn được quy ước trong bảng trên.", size: 28, font: "Times New Roman", italics: true })], spacing: { after: 300 } }),
      ],
    },
    {
      // ==================== SECTION 2: KHUNG ĐỀ KIỂM TRA, CÂU HỎI & ĐÁP ÁN (KHỔ DỌC) ====================
      properties: {
        page: {
          size: { orientation: PageOrientation.PORTRAIT },
          margin: { top: 1134, right: 1134, bottom: 1134, left: 1417 }, // Chuẩn A4 dọc: lề trái 2.5cm, các lề khác 2cm
        },
      },
      children: [
        ...examParagraphs,
        ...examEndParagraphs,

        ...answerKeyParagraphs
      ],
    }],
  });

  const blob = await Packer.toBlob(doc);
  if (returnBlob) {
    return blob;
  }
  const defaultName = isCauTrucCongNghe8_7030
    ? "Ma_Tran_Dac_Ta_De_Cong_Nghe_8_7030.docx"
    : (isCauTrucToan8_5050
      ? "Ma_Tran_Dac_Ta_De_Toan_8_5050.docx"
      : (isCauTrucKHTNVao10
        ? "Ma_Tran_Dac_Ta_De_KHTN_Vao_10.docx"
        : (isKHTNMon ? "Ma_Tran_Dac_Ta_De_KHTN_4213.docx" : "Ma_Tran_Dac_Ta_De_Kiem_Tra.docx")));
  saveAs(blob, fileName || defaultName);
  return blob;
};

// Export các hàm chuyên dụng theo từng chế độ
export const exportToWordOMML = (options = {}) => {
  const { examConfig, examHeader, config } = useExamStore.getState();
  const { isCauTrucCongNghe8_7030, isCauTrucToan8_5050, isCauTrucKHTNVao10 } = resolveExamStructureFlags(examHeader, examConfig, config);
  const defaultName = isCauTrucCongNghe8_7030
    ? "Ma_Tran_Dac_Ta_De_Cong_Nghe_8_7030_WordEquation.docx"
    : (isCauTrucToan8_5050
      ? "Ma_Tran_Dac_Ta_De_Toan_8_5050_WordEquation.docx"
      : (isCauTrucKHTNVao10
        ? "Ma_Tran_Dac_Ta_De_KHTN_Vao_10_WordEquation.docx"
        : "Ma_Tran_Dac_Ta_De_Kiem_Tra_WordEquation.docx"));
  return exportToWord({ ...options, mathMode: 'omml', fileName: options.fileName || defaultName });
};

export const exportToWordLatexDocx = (options = {}) => {
  const { examConfig, examHeader, config } = useExamStore.getState();
  const { isCauTrucCongNghe8_7030, isCauTrucToan8_5050, isCauTrucKHTNVao10 } = resolveExamStructureFlags(examHeader, examConfig, config);
  const defaultName = isCauTrucCongNghe8_7030
    ? "Ma_Tran_Dac_Ta_De_Cong_Nghe_8_7030_LaTeX.docx"
    : (isCauTrucToan8_5050
      ? "Ma_Tran_Dac_Ta_De_Toan_8_5050_LaTeX.docx"
      : (isCauTrucKHTNVao10
        ? "Ma_Tran_Dac_Ta_De_KHTN_Vao_10_LaTeX.docx"
        : "Ma_Tran_Dac_Ta_De_Kiem_Tra_LaTeX.docx"));
  return exportToWord({ ...options, mathMode: 'raw_latex', fileName: options.fileName || defaultName });
};

export const generateWordDocxBlob = (options = {}) =>
  exportToWord({ ...options, returnBlob: true });