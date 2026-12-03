import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { applyCtToan2018Helper } from '../utils/ctToan2018Helper';
import { mathIndicators } from '../components/data/mathIndicators';
import { chemistryIndicators } from '../components/data/chemistryIndicators';
import { biologyIndicators } from '../components/data/biologyIndicators';
import { physicsIndicators } from '../components/data/physicsIndicators';
import { geographyIndicators } from '../components/data/geographyIndicators';
import { khtnAllIndicators } from '../components/data/khtnIndicators';
import { suggestKhtnCode, getRowKhtnCode, detectPhanMon } from '../data/khtnCompetencyData';
import { generateKhtnVao10Matrix, KHTN_VAO10_CONFIG, KHTN_VAO10_SAMPLE_TOPICS } from '../data/khtnVao10Data';
import { parseYccdBlocksForTopic } from '../utils/examDraftParser';
import { resolveExamStructureFlags } from '../utils/examPromptHelper';
import {
  isTheoryOrRecognitionOnlyLesson,
  isBasicTheoryNoVanDung,
  detectToanMach,
  getTuLuanSuitabilityTier,
} from '../utils/specTableHelper';

// =============================================================================
// HELPER: Ph├ít hiß╗çn m├┤n hß╗ìc hiß╗çn tß║íi
// =============================================================================
const isMathSubject = (monHoc) => /toán|toan|đại số|dai so|hình học|hinh hoc|giải tích|giai tich/i.test(monHoc || '');
const isChemistrySubject = (monHoc) => /hóa|hoa|hóa học|hoa hoc/i.test(monHoc || '');
const isBiologySubject = (monHoc) => /sinh|sinh học|sinh hoc/i.test(monHoc || '');
const isPhysicsSubject = (monHoc) => /lý|lí|vật lí|vat li|vật lý|vat ly/i.test(monHoc || '');
const isGeographySubject = (monHoc) => /địa|dia|địa lí|dia li|địa lý|dia ly/i.test(monHoc || '');
const isKHTNSubject = (monHoc) => /khoa.*h[oọ]c.*t[uự].*nhi[eê]n|khoa\s*hoc\s*tu\s*nhien|khtn/i.test(monHoc || '');
const isCongNgheSubject = (monHoc) => /công\s*nghệ|cong\s*nghe/i.test(monHoc || '');

// Kiß╗âm tra cß║Ñu tr├║c 4-2-0 (To├ín) v├á c├│ Tß╗▒ luß║¡n ─æß╗â ├íp dß╗Ñng bß║úng ─æß║╖c tß║ú mß║½u mß╗¢i
const isNewMathStructure = (examConfig, config) => {
  const ec = examConfig || {};
  const c = config || {};
  return (Number(ec.tongDiemP1) === 4) && 
         (Number(ec.tongDiemP2) === 2) && 
         (Number(ec.tongDiemP3) === 0) && 
         c.hasTuLuan;
};

// =============================================================================
// Tß║áO ─ÉVKT Mß║╢C ─Éß╗èNH ΓÇö B├éY GIß╗£ CHß╗¿A Cß║ó Sß╗É L╞»ß╗óNG C├éU Hß╗ÄI
// =============================================================================
const createDefaultDonVi = () => ({
  id: crypto.randomUUID(),
  noiDung: '',
  yeuCauCanDat: '', // <--- TH├èM TR╞»ß╗£NG YCC─É Cß║ñP ─ÉVKT
  soTiet: 1,
  isNuaDauKi: false, // <--- DI CHUYß╗éN Tß╗¬ Cß║ñP CHß╗ª ─Éß╗Ç XUß╗ÉNG Cß║ñP ─ÉVKT
  nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
  dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
  traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
  tuLuan: { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] },
  selectedIndicators: [], // M├ú n─âng lß╗▒c chß╗ë b├ío ─æ├ú chß╗ìn
  indicatorMap: {},       // G├ín m├ú cho tß╗½ng c├óu
});

const defaultTopic = {
  id: crypto.randomUUID(),
  tenChuDe: '',
  donViKienThuc: [createDefaultDonVi()],
  yeuCauCanDat: '',
};

// =============================================================================
// THUß║¼T TO├üN LARGEST REMAINDER METHOD (Sß╗æ d╞░ lß╗¢n nhß║Ñt) ΓÇö CHUß║¿N X├üC
// =============================================================================
const distributeLargestRemainder = (totalItems, weights) => {
  const sumWeights = weights.reduce((a, b) => a + b, 0);
  if (sumWeights === 0 || totalItems === 0) return weights.map(() => 0);

  let exact = weights.map(w => (w / sumWeights) * totalItems);
  let intPart = exact.map(Math.floor);
  let remainders = exact.map((e, i) => ({ index: i, rem: e - intPart[i] }));

  let unallocated = totalItems - intPart.reduce((a, b) => a + b, 0);
  remainders.sort((a, b) => b.rem - a.rem);

  for (let i = 0; i < unallocated; i++) {
    intPart[remainders[i].index]++;
  }
  return intPart;
};

// Helper: T├¡nh tß╗òng sß╗æ tiß║┐t cß╗ºa 1 Chß╗º ─æß╗ü tß╗½ c├íc ─ÉVKT b├¬n trong
const getTotalSoTiet = (topic) => {
  if (!topic.donViKienThuc || topic.donViKienThuc.length === 0) {
    return Number(topic.soTiet) || 0;
  }
  return topic.donViKienThuc.reduce((sum, dv) => sum + (Number(dv.soTiet) || 0), 0);
};

// =============================================================================
// HELPER: T├¡nh tß╗òng sß╗æ c├óu hß╗Åi cß╗ºa 1 Chß╗º ─æß╗ü = SUM c├íc ─ÉVKT b├¬n trong
// =============================================================================
const getTopicSum = (topic, type, level) => {
  if (!topic.donViKienThuc) return 0;
  return topic.donViKienThuc.reduce((sum, dv) => {
    const obj = dv[type];
    if (!obj) return sum;
    // Hß╗ù trß╗ú subItems cho tuLuan (cß║Ñu tr├║c mß╗¢i)
    if (type === 'tuLuan' && Array.isArray(obj.subItems) && obj.subItems.length > 0) {
      return sum + obj.subItems.filter(s => s.level === level).length;
    }
    return sum + (Number(obj[level]) || 0);
  }, 0);
};

const getTopicTuLuanDiem = (topic, diemField) => {
  if (!topic.donViKienThuc) return 0;
  return topic.donViKienThuc.reduce((sum, dv) => {
    const tl = dv.tuLuan || {};
    // Nß║┐u c├│ subItems (cß║Ñu tr├║c mß╗¢i), t├¡nh tß╗½ subItems
    if (Array.isArray(tl.subItems) && tl.subItems.length > 0) {
      const levelMap = { diemBiet: 'biet', diemHieu: 'hieu', diemVanDung: 'vanDung', diemVanDungCao: 'vanDungCao' };
      const level = levelMap[diemField];
      if (level) {
        return sum + tl.subItems.filter(s => s.level === level).reduce((s2, sub) => s2 + (sub.diem || 0), 0);
      }
    }
    // Fallback: d├╣ng field c┼⌐
    return sum + (tl[diemField] ? (Number(tl[diemField]) || 0) : 0);
  }, 0);
};

// =============================================================================
// HELPER: Tính số câu Tự luận quy đổi tại mức độ nhận thức (level)
// Gom nhóm subItems theo câu hỏi lớn để không bị đếm nhiều ý thành nhiều câu
// =============================================================================
const getTuLuanCauCount = (matrix, level, tuLuanConfig = null) => {
  if (!matrix || !Array.isArray(matrix)) return 0;

  // 1. Thu thập tất cả các subItem tự luận có trong ma trận
  const allSubs = [];
  matrix.forEach(topic => {
    (topic.donViKienThuc || []).forEach(dv => {
      const tl = dv.tuLuan;
      if (tl && Array.isArray(tl.subItems) && tl.subItems.length > 0) {
        tl.subItems.forEach((sub, idx) => {
          allSubs.push({
            ...sub,
            dvId: dv.id,
            topicId: topic.id,
            uniqueIdx: `${dv.id}_${idx}`
          });
        });
      }
    });
  });

  // Nếu không có subItems (dữ liệu cũ chỉ lưu count số nguyên ở tuLuan[level])
  if (allSubs.length === 0) {
    let rawCount = 0;
    matrix.forEach(topic => {
      (topic.donViKienThuc || []).forEach(dv => {
        rawCount += Number(dv.tuLuan?.[level]) || 0;
      });
    });
    return rawCount;
  }

  // 2. Nhóm subItems theo câu hỏi lớn (Câu 1, Câu 2, ...)
  // Ưu tiên dùng qId, nếu không có thì trích xuất số câu từ label / qLabel
  const qGroups = {};
  allSubs.forEach(sub => {
    let qKey = sub.qId;
    if (!qKey) {
      const str = String(sub.label || sub.qLabel || '');
      const m = str.match(/câu\s*(\d+)/i) || str.match(/TL\.?(\d+)/i) || str.match(/(\d+)/);
      qKey = m ? `tl_q${m[1]}` : (sub.id || sub.uniqueIdx);
    }
    if (!qGroups[qKey]) {
      qGroups[qKey] = [];
    }
    qGroups[qKey].push(sub);
  });

  // 3. Tính đóng góp của mỗi câu hỏi lớn vào mức độ `level`
  let totalCauInLevel = 0;
  Object.values(qGroups).forEach(subs => {
    const totalPts = subs.reduce((s, item) => s + (Number(item.diem) || 0), 0);
    const levelSubs = subs.filter(item => item.level === level);
    const levelPts = levelSubs.reduce((s, item) => s + (Number(item.diem) || 0), 0);

    if (totalPts > 0) {
      totalCauInLevel += (levelPts / totalPts);
    } else if (subs.length > 0) {
      totalCauInLevel += (levelSubs.length / subs.length);
    }
  });

  return Math.round(totalCauInLevel * 100) / 100;
};

export const useExamStore = create(
  persist(
    (set, get) => ({
      examHeader: {
        soGD: 'SỞ GIÁO DỤC VÀ ĐÀO TẠO...',
        truong: 'TRƯỜNG:.............................',
        kyThi: 'ĐỀ KIỂM TRA ĐỊNH KÌ',
        monHoc: '........................',
        thoiGian: 'làm bài: 45 phút',
        namHoc: '202... - 202...'
      },
      updateExamHeader: (field, value) => set((state) => {
        const nextHeader = { ...state.examHeader, [field]: value };
        // Tự động kích hoạt cấu trúc KHTN 4-2-1-3 nếu người dùng nhập môn KHTN (và chưa chọn cấu trúc Vào 10)
        if (field === 'monHoc' && isKHTNSubject(value)) {
          if (state.examConfig?.isCauTrucKHTNVao10) {
            return {
              examHeader: nextHeader,
              examConfig: {
                ...state.examConfig,
                isCauTruc4213: false,
                isCauTrucToan3223: false,
                isCauTrucToan8_5050: false,
                isCauTrucCongNghe8_7030: false,
              }
            };
          }
          return {
            examHeader: nextHeader,
            config: {
              ...state.config,
              hasTuLuan: true,
              hasTraLoiNgan: true,
            },
            examConfig: {
              ...state.examConfig,
              tongDiemP1: 4.0,
              diemMoiCauP1: 0.25,
              tongDiemP2: 2.0,
              diemMoiYP2: 0.25,
              tongDiemP3: 1.0,
              diemMoiYP3: 0.25,
              diemMoiYTuLuan: 1.0,
              isCauTruc4213: true,
              isCauTrucKHTNVao10: false,
              isCauTrucToan3223: false,
              isCauTrucToan8_5050: false,
              isCauTrucCongNghe8_7030: false,
              tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 20, vanDungCao: 10 },
            }
          };
        }
        if (field === 'monHoc') {
          return {
            examHeader: nextHeader,
            examConfig: {
              ...state.examConfig,
              isCauTruc4213: false,
              isCauTrucKHTNVao10: false,
              isCauTrucCongNghe8_7030: isCongNgheSubject(value) ? Boolean(state.examConfig?.isCauTrucCongNghe8_7030) : false,
              isCauTrucToan3223: isMathSubject(value) ? Boolean(state.examConfig?.isCauTrucToan3223) : false,
              isCauTrucToan8_5050: isMathSubject(value) ? Boolean(state.examConfig?.isCauTrucToan8_5050) : false,
            }
          };
        }
        return { examHeader: nextHeader };
      }),

      matrix: [{ ...defaultTopic }],

      // State cho t├¡nh n─âng Sinh ─æß╗ü t╞░╞íng ─æ╞░╞íng
      lockedSlots: [],
      toggleLockSlot: (slotKey) => set((state) => ({
        lockedSlots: state.lockedSlots.includes(slotKey)
          ? state.lockedSlots.filter(k => k !== slotKey)
          : [...state.lockedSlots, slotKey]
      })),
      clearLockedSlots: () => set({ lockedSlots: [] }),

      config: {
        diemNhieuLuaChon: 0.25,
        diemDungSai: 0.25,
        diemTraLoiNgan: 0.25,
        diemTuLuan: 1.0,
        hasTraLoiNgan: true,
        hasTuLuan: true,
        isCuoiKi: false,  // false | '30-70' | '25-75' | '20-80' | '2.25-7.75'
        isContinuousNumbering: true, // true = ─æ├ính sß╗æ c├óu hß╗Åi li├¬n tß╗Ñc tß╗½ 1 ─æß║┐n hß║┐t, false = reset mß╗ùi phß║ºn
        exportTemplate: 'ministry',
        showCompetencySymbol: true, // Toggle k├╜ hiß╗çu n─âng lß╗▒c trong bß║úng ─æß║╖c tß║ú
        showCompetencyCode: true, // Toggle m├ú n─âng lß╗▒c [HH1.1] trong cß╗Öt Y├¬u cß║ºu cß║ºn ─æß║ít
        showExamRedMetadata: true, // Toggle chß╗» m├áu ─æß╗Å (* Kiß║┐n thß╗⌐c, * NLTD/chß╗ë b├ío) khi xuß║Ñt ─æß╗ü
        showExamAnswerUnderline: true, // Toggle gß║ích ch├ón v├á t├┤ ─æß╗Å ─æ├íp ├ín ─æ├║ng khi xuß║Ñt ─æß╗ü
        groupTfByTopic: false, // Gom 4 ├╜ ─É├║ng/Sai tß╗½ c├íc b├ái kh├íc nhau trong c├╣ng chß╗º ─æß╗ü
      },

      // =====================================================================
      // Cß║ñU H├îNH Tß╗░ LUß║¼N CHI TIß║╛T (sß╗æ c├óu, sß╗æ ├╜ mß╗ùi c├óu, ─æiß╗âm mß╗ùi ├╜)
      // =====================================================================
      tuLuanConfig: {
        enabled: false, // true = dùng cấu hình tự do, false = autofill tự tính
        questions: [
          { id: 'tl_q1', label: 'Câu 1', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0 }] },
          { id: 'tl_q2', label: 'Câu 2', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_bai_cung_chu_de',  subItems: [{ diem: 0.5 }, { diem: 0.5 }] },
          { id: 'tl_q3', label: 'Câu 3', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0 }] },
        ],
      },

      // =====================================================================
      // CẤU HÌNH ĐÚNG / SAI CHI TIẾT (Phần II: phân bổ chủ đề, bài học)
      // =====================================================================
      dungSaiConfig: {
        enabled: false, // true = dùng cấu hình chỉ định, false = tự động phân tán thông minh
        mode: 'phan_tan_chu_de', // 'phan_tan_chu_de' | 'cung_chu_de'
        questions: [
          { id: 'ds_q1', label: 'Câu 1', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
          { id: 'ds_q2', label: 'Câu 2', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
        ],
      },

      setDungSaiConfig: (updater) => set((state) => {
        const next = typeof updater === 'function' ? updater(state.dungSaiConfig) : { ...state.dungSaiConfig, ...updater };
        return { dungSaiConfig: next };
      }),

      // =====================================================================
      // CAU HINH RIENG CHO MON KHTN THCS
      // =====================================================================
      khtnConfig: {
        lop: '8',
        tichHopNLS: true,
        tichHopAI: true,
        tichHopSTEM: false,
      },

      updateKhtnConfig: (field, value) => set((state) => ({
        khtnConfig: { ...state.khtnConfig, [field]: value }
      })),

      setTuLuanConfig: (updater) => set((state) => {
        const next = typeof updater === 'function' ? updater(state.tuLuanConfig) : { ...state.tuLuanConfig, ...updater };
        return { tuLuanConfig: next };
      }),

      // =====================================================================
      // Cß║ñU H├îNH ─ÉIß╗éM LINH HOß║áT CHO 3 PHß║ªN TNKQ
      // =====================================================================
      examConfig: {
        tongDiem: 10.0,                        // Tổng điểm toàn bài
        tongDiemP1: 3.0, diemMoiCauP1: 0.25,  // Phần I: TN nhiều lựa chọn
        tongDiemP2: 2.0, diemMoiYP2: 0.25,    // Phần II: Đúng/Sai (điểm 1 ý)
        tongDiemP3: 2.0, diemMoiYP3: 0.25,    // Phần III: Trả lời ngắn (điểm 1 ý)
        diemMoiYTuLuan: 0.5,                  // Điểm mỗi ý Tự luận
        isCauTruc4213: false,
        isCauTrucKHTNVao10: false,
        isCauTrucToan3223: false,
        isCauTrucToan8_5050: false,
        isCauTrucCongNghe8_7030: false,
        tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30 }
      },

      updateExamConfig: (field, value) => set((state) => ({
        examConfig: { ...state.examConfig, [field]: value }
      })),

      toggleTuLuan: (val) => set((state) => {
        const newExamConfig = { ...state.examConfig };
        const p1 = Number(newExamConfig.tongDiemP1) || 3.0;
        if (val) {
          // Bß║¡t Tß╗▒ luß║¡n -> Cß║Ñu h├¼nh P2, P3 theo tongDiemP1 hiß╗çn tß║íi
          if (p1 === 3.5) {
            // Cß║Ñu tr├║c 3.5 - 2.0 - 1.5 (c├│ Tß╗▒ luß║¡n)
            newExamConfig.tongDiemP2 = 2.0;
            newExamConfig.tongDiemP3 = 1.5;
          } else {
            // Mß║╖c ─æß╗ïnh: P1-2-2-TL
            newExamConfig.tongDiemP2 = 2.0;
            newExamConfig.tongDiemP3 = 2.0;
          }
        } else {
          // Tß║»t Tß╗▒ luß║¡n ΓåÆ 100% Trß║»c nghiß╗çm, chia phß║ºn c├▓n lß║íi cho P2+P3
          if (p1 === 3 || p1 === 3.0) {
            // Cß║Ñu tr├║c 3 - 4 - 3
            newExamConfig.tongDiemP2 = 4.0;
            newExamConfig.tongDiemP3 = 3.0;
          } else if (p1 === 3.5) {
            // Cß║Ñu tr├║c 3.5 - 4.0 - 2.5 (100% TN)
            newExamConfig.tongDiemP2 = 4.0;
            newExamConfig.tongDiemP3 = 2.5;
          } else if (p1 === 4.5) {
            // Cß║Ñu tr├║c 4.5 - 4 - 1.5
            newExamConfig.tongDiemP2 = 4.0;
            newExamConfig.tongDiemP3 = 1.5;
          } else if (p1 === 5.5) {
            // Cß║Ñu tr├║c 5.5 - 3 - 1.5
            newExamConfig.tongDiemP2 = 3.0;
            newExamConfig.tongDiemP3 = 1.5;
          } else {
            // Fallback: chia ─æß╗üu phß║ºn c├▓n lß║íi
            const remaining = 10.0 - p1;
            newExamConfig.tongDiemP2 = Math.round(remaining * 0.6 * 100) / 100;
            newExamConfig.tongDiemP3 = Math.round(remaining * 0.4 * 100) / 100;
          }
        }
        return {
          config: { ...state.config, hasTuLuan: val },
          examConfig: newExamConfig
        };
      }),

      // Chuyển đổi cấu trúc đề (khi thay đổi dropdown P1)
      setCauTrucDe: (tongDiemP1) => set((state) => {
        const isKHTN = isKHTNSubject(state.examHeader?.monHoc);
        const isVao10KHTN = String(tongDiemP1) === 'khtn-vao10' || (String(tongDiemP1) === '5.5' && isKHTN);
        const isCauTruc4213 = String(tongDiemP1) === '4.01' || String(tongDiemP1) === 'khtn-thcs';

        // 1. Cấu trúc Tuyển sinh Vào 10 KHTN (QĐ 1038 Hải Phòng - 100% TNKQ)
        if (isVao10KHTN) {
          return {
            config: {
              ...state.config,
              hasTuLuan: false,
              hasTraLoiNgan: true,
            },
            khtnConfig: {
              ...state.khtnConfig,
              lop: '9',
              manualLop: true
            },
            examHeader: {
              ...state.examHeader,
              thoiGian: '60 phút',
              kyThi: state.examHeader.kyThi && /tuyển sinh|vào 10/i.test(state.examHeader.kyThi)
                ? state.examHeader.kyThi
                : 'KỲ THI TUYỂN SINH VÀO LỚP 10 THPT'
            },
            examConfig: {
              ...state.examConfig,
              tongDiem: 10.0,
              tongDiemP1: 5.5,
              diemMoiCauP1: 0.25,
              tongDiemP2: 3.0,
              diemMoiYP2: 0.25,
              tongDiemP3: 1.5,
              diemMoiYP3: 0.25,
              isCauTruc4213: false,
              isCauTrucKHTNVao10: true,
              isCauTrucToan3223: false,
              isCauTrucToan8_5050: false,
              isCauTrucCongNghe8_7030: false,
              tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30, vanDungCao: 0 },
            }
          };
        }

        // 2. Cấu trúc KHTN 4-2-1-3 định kì THCS (CV 4956 - Có Tự luận)
        if (isCauTruc4213) {
          return {
            config: {
              ...state.config,
              hasTuLuan: true,
              hasTraLoiNgan: true,
            },
            examConfig: {
              ...state.examConfig,
              tongDiem: 10.0,
              tongDiemP1: 4.0,
              diemMoiCauP1: 0.25,
              tongDiemP2: 2.0,
              diemMoiYP2: 0.25,
              tongDiemP3: 1.0,
              diemMoiYP3: 0.25,
              diemMoiYTuLuan: 1.0,
              isCauTruc4213: true,
              isCauTrucKHTNVao10: false,
              isCauTrucToan3223: false,
              isCauTrucToan8_5050: false,
              isCauTrucCongNghe8_7030: false,
              tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 20, vanDungCao: 10 },
            }
          };
        }

        // 3. Các cấu trúc khác (Toán, 100% TN khác...)
        const p1 = Number(tongDiemP1) || 3.0;
        const newExamConfig = { ...state.examConfig, tongDiemP1: p1, isCauTruc4213: false, isCauTrucKHTNVao10: false, isCauTrucToan3223: false, isCauTrucToan8_5050: false, isCauTrucCongNghe8_7030: false };
        const hasTLN = state.config.hasTraLoiNgan !== false;
        const hasTL = state.config.hasTuLuan;

        if (hasTL) {
          // === CHẾ ĐỘ CÓ TỰ LUẬN (TL = 3đ) ===
          const tnTotal = 10.0 - 3.0; // TNKQ = 7đ
          if (hasTLN) {
            // Có TLN: P1 + P2 + P3 = 7đ
            if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else {
              // Mặc định: P1=3, P2=2, P3=2
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 2.0;
            }
          } else {
            // Không TLN: P1 + P2 = 7đ, P3=0
            if (p1 === 4.0 || p1 === 4) {
              // Cấu trúc Toán 4-2-0 (P1=4đ, P2=2đ, P3=0, TL=4đ)
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 3.5;
              newExamConfig.tongDiemP3 = 0;
            } else {
              newExamConfig.tongDiemP2 = Math.round((tnTotal - p1) * 100) / 100;
              newExamConfig.tongDiemP3 = 0;
            }
          }
        } else {
          // === CHẾ ĐỘ 100% TRẮC NGHIỆM (TN = 10đ) ===
          if (hasTLN) {
            // Có TLN: P1 + P2 + P3 = 10đ
            if (p1 === 3 || p1 === 3.0) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 3.0;
            } else if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 2.5;
            } else if (p1 === 4.0 || p1 === 4) {
              // Cấu trúc Toán 4-2-0 → Tự luận 4đ
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 4.5) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else if (p1 === 5.5) {
              newExamConfig.tongDiemP2 = 3.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else {
              const remaining = 10.0 - p1;
              newExamConfig.tongDiemP2 = Math.round(remaining * 0.6 * 100) / 100;
              newExamConfig.tongDiemP3 = Math.round(remaining * 0.4 * 100) / 100;
            }
          } else {
            // Không TLN: P1 + P2 = 10đ, P3=0
            if (p1 === 3 || p1 === 3.0) {
              newExamConfig.tongDiemP2 = 7.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 6.5;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 4.0 || p1 === 4) {
              newExamConfig.tongDiemP2 = 6.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 4.5) {
              newExamConfig.tongDiemP2 = 5.5;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 5.5) {
              newExamConfig.tongDiemP2 = 4.5;
              newExamConfig.tongDiemP3 = 0;
            } else {
              newExamConfig.tongDiemP2 = Math.round((10.0 - p1) * 100) / 100;
              newExamConfig.tongDiemP3 = 0;
            }
          }
        }
        return { examConfig: newExamConfig };
      }),

      // Action chuyển nhanh sang Cấu trúc Tuyển sinh Vào 10 KHTN (QĐ 1038 Hải Phòng)
      setCauTrucKHTNVao10: (loadSample = false) => set((state) => {
        const nextState = {
          config: {
            ...state.config,
            hasTuLuan: false,
            hasTraLoiNgan: true,
          },
          khtnConfig: {
            ...state.khtnConfig,
            lop: '9',
            manualLop: true,
          },
          examHeader: {
            ...state.examHeader,
            thoiGian: '60 phút',
            kyThi: state.examHeader.kyThi && /tuyển sinh|vào 10/i.test(state.examHeader.kyThi)
              ? state.examHeader.kyThi
              : 'KỲ THI TUYỂN SINH VÀO LỚP 10 THPT',
            monHoc: state.examHeader.monHoc && isKHTNSubject(state.examHeader.monHoc)
              ? state.examHeader.monHoc
              : 'Khoa học tự nhiên 9'
          },
          examConfig: {
            ...state.examConfig,
            tongDiem: 10.0,
            tongDiemP1: 5.5,
            diemMoiCauP1: 0.25,
            tongDiemP2: 3.0,
            diemMoiYP2: 0.25,
            tongDiemP3: 1.5,
            diemMoiYP3: 0.25,
            isCauTruc4213: false,
            isCauTrucKHTNVao10: true,
            isCauTrucToan3223: false,
            isCauTrucToan8_5050: false,
            isCauTrucCongNghe8_7030: false,
            tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30, vanDungCao: 0 },
          }
        };
        if (loadSample) {
          nextState.matrix = generateKhtnVao10Matrix();
        }
        return nextState;
      }),

      // Action nạp nhanh toàn bộ 13 chủ đề mẫu KHTN 9 chuẩn QĐ 1038 Hải Phòng
      loadKhtnVao10SampleMatrix: () => set((state) => ({
        matrix: generateKhtnVao10Matrix(),
        config: {
          ...state.config,
          hasTuLuan: false,
          hasTraLoiNgan: true,
        },
        khtnConfig: {
          ...state.khtnConfig,
          lop: '9',
          manualLop: true,
        },
        examHeader: {
          ...state.examHeader,
          thoiGian: '60 phút',
          kyThi: 'KỲ THI TUYỂN SINH VÀO LỚP 10 THPT',
          monHoc: state.examHeader.monHoc && isKHTNSubject(state.examHeader.monHoc)
            ? state.examHeader.monHoc
            : 'Khoa học tự nhiên 9'
        },
        examConfig: {
          ...state.examConfig,
          tongDiem: 10.0,
          tongDiemP1: 5.5,
          diemMoiCauP1: 0.25,
          tongDiemP2: 3.0,
          diemMoiYP2: 0.25,
          tongDiemP3: 1.5,
          diemMoiYP3: 0.25,
          isCauTruc4213: false,
          isCauTrucKHTNVao10: true,
          isCauTrucToan3223: false,
          isCauTrucToan8_5050: false,
          isCauTrucCongNghe8_7030: false,
          tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30, vanDungCao: 0 },
        }
      })),

      // Action chuyển nhanh sang Cấu trúc KHTN 4-2-1-3 định kì THCS (CV 4956)
      setCauTruc4213: () => set((state) => ({
        config: {
          ...state.config,
          hasTuLuan: true,
          hasTraLoiNgan: true,
        },
        examConfig: {
          ...state.examConfig,
          tongDiem: 10.0,
          tongDiemP1: 4.0,
          diemMoiCauP1: 0.25,
          tongDiemP2: 2.0,
          diemMoiYP2: 0.25,
          tongDiemP3: 1.0,
          diemMoiYP3: 0.25,
          diemMoiYTuLuan: 1.0,
          isCauTruc4213: true,
          isCauTrucKHTNVao10: false,
          isCauTrucToan3223: false,
          isCauTrucToan8_5050: false,
          isCauTrucCongNghe8_7030: false,
          tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 20, vanDungCao: 10 },
        }
      })),

      // Action chuyển nhanh sang Cấu trúc Toán Khánh Hòa (3-2-2-3 - GDPT 2018)
      // P.I: 12 câu × 0,25đ = 3đ | P.II: 2 câu × 4ý × 0,25đ = 2đ
      // P.III: 4 câu × 0,50đ = 2đ | P.IV: 3 câu × 1đ = 3đ
      // Tỉ lệ nhận thức: 40% Biết – 30% Hiểu – 30% Vận dụng
      setCauTrucToan3223: () => set(() => ({
        config: {
          hasTuLuan: true,
          hasTraLoiNgan: true,
          diemNhieuLuaChon: 0.25,
          diemDungSai: 0.25,
          diemTraLoiNgan: 0.5,
          diemTuLuan: 1.0,
          isCuoiKi: false,
          isContinuousNumbering: true,
          exportTemplate: 'ministry',
          showCompetencySymbol: true,
          showCompetencyCode: true,
          showExamRedMetadata: true,
          showExamAnswerUnderline: true,
          groupTfByTopic: false,
        },
        examConfig: {
          tongDiem: 10.0,
          tongDiemP1: 3.0,   diemMoiCauP1: 0.25,  // P.I:  12 câu × 0,25đ = 3,0đ
          tongDiemP2: 2.0,   diemMoiYP2: 0.25,    // P.II:  8 ý × 0,25đ = 2,0đ
          tongDiemP3: 2.0,   diemMoiYP3: 0.50,    // P.III: 4 câu × 0,50đ = 2,0đ ← KHÁC KHTN
          diemMoiYTuLuan: 1.0,                     // P.IV:  3 câu × 1,0đ = 3,0đ
          isCauTruc4213: false,
          isCauTrucKHTNVao10: false,
          isCauTrucToan3223: true,
          isCauTrucToan8_5050: false,
          isCauTrucCongNghe8_7030: false,
          tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30 },
        },
        tuLuanConfig: {
          enabled: false,
          questions: [
            { id: 'tl_q1', label: 'Câu 19', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 1.0, level: 'hieu' }] },
            { id: 'tl_q2', label: 'Câu 20', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'hieu' }] },
            { id: 'tl_q3', label: 'Câu 21', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 1.0, level: 'vanDung' }] },
            { id: 'tl_q4', label: 'Câu 22', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'vanDung' }] },
          ],
        },
        dungSaiConfig: {
          enabled: false,
          mode: 'phan_tan_chu_de',
          questions: [
            { id: 'ds_q1', label: 'Câu 13', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
            { id: 'ds_q2', label: 'Câu 14', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
          ]
        },
      })),
      setCauTrucToanKhanhHoa: () => get().setCauTrucToan3223(),

      // Action chuyển nhanh sang Cấu trúc Toán 8 (50% Trắc nghiệm - 50% Tự luận)
      // Tổng 10.0đ (22 câu) - Tỉ lệ nhận thức: 30% Biết - 40% Hiểu - 20% Vận dụng - 10% Vận dụng cao
      // P.I  (3,0đ): 12 câu NLC x 0,25đ (10 Biết + 2 Hiểu)
      // P.II (1,0đ): 1 câu Đúng/Sai x 4 ý x 0,25đ (2 Biết + 1 Hiểu + 1 VD)
      // P.III(1,0đ): 4 câu Trả lời ngắn x 0,25đ (3 Hiểu + 1 VD)
      // P.IV (5,0đ): 5 câu Tự luận x 2 phần (a, b) x 0,5đ = 10 phần (5 Hiểu + 3 VD + 2 VDC)
      setCauTrucToan8_5050: () => set(() => ({
        config: {
          hasTuLuan: true,
          hasTraLoiNgan: true,
          diemNhieuLuaChon: 0.25,
          diemDungSai: 0.25,
          diemTraLoiNgan: 0.25,
          diemTuLuan: 0.5,
          isCuoiKi: false,
          isContinuousNumbering: true,
          exportTemplate: 'ministry',
          showCompetencySymbol: true,
          showCompetencyCode: true,
          showExamRedMetadata: true,
          showExamAnswerUnderline: true,
          groupTfByTopic: false,
        },
        examConfig: {
          tongDiem: 10.0,
          tongDiemP1: 3.0,   diemMoiCauP1: 0.25,  // P.I:  12 câu × 0,25đ = 3,0đ
          tongDiemP2: 1.0,   diemMoiYP2: 0.25,    // P.II:  1 câu × 4 ý × 0,25đ = 1,0đ
          tongDiemP3: 1.0,   diemMoiYP3: 0.25,    // P.III: 4 câu × 0,25đ = 1,0đ
          diemMoiYTuLuan: 0.5,                    // P.IV:  5 câu × 2 ý × 0,5đ = 5,0đ
          isCauTruc4213: false,
          isCauTrucKHTNVao10: false,
          isCauTrucToan3223: false,
          isCauTrucToan8_5050: true,
          isCauTrucCongNghe8_7030: false,
          tiLeNhanThuc: { biet: 30, hieu: 40, vanDung: 20, vanDungCao: 10 },
        },
        tuLuanConfig: {
          enabled: false,
          questions: [
            { id: 'tl_q1', label: 'Câu 18', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
            { id: 'tl_q2', label: 'Câu 19', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
            { id: 'tl_q3', label: 'Câu 20', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'vanDung' }] },
            { id: 'tl_q4', label: 'Câu 21', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'vanDung' }, { diem: 0.5, level: 'vanDung' }] },
            { id: 'tl_q5', label: 'Câu 22', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
              subItems: [{ diem: 0.5, level: 'vanDungCao' }, { diem: 0.5, level: 'vanDungCao' }] },
          ],
        },
        dungSaiConfig: {
          enabled: false,
          mode: 'cung_bai',
          questions: [
            { id: 'ds_q1', label: 'Câu 13', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
          ]
        },
      })),

      // Action chuyển nhanh sang Cấu trúc Công nghệ 8 (70% Trắc nghiệm - 30% Tự luận - 45 phút)
      // Tổng 10.0đ (18 câu, 32 lệnh hỏi) - Tỉ lệ nhận thức: 40% Biết - 30% Hiểu - 20% Vận dụng - 10% Vận dụng cao
      // P.I  (3,0đ): 12 câu NLC x 0,25đ (8 Biết [2.0đ] + 4 Hiểu [1.0đ]) - Câu 1 -> 12
      // P.II (4,0đ): 4 câu Đúng/Sai x 4 ý x 0,25đ = 16 ý (Mỗi câu: 2 Biết [0.5đ] + 2 Hiểu [0.5đ]) - Câu 13 -> 16
      // P.III(0,0đ): KHÔNG CÓ (0 câu, 0 điểm - BỎ QUA HOÀN TOÀN)
      // P.IV (3,0đ): 2 câu Tự luận (Câu 17: 2.0đ VD [2 ý x 1.0đ], Câu 18: 1.0đ VDC [2 ý x 0.5đ])
      setCauTrucCongNghe8_7030: () => set((state) => ({
        config: {
          ...state.config,
          hasTuLuan: true,
          hasTraLoiNgan: false,
          diemNhieuLuaChon: 0.25,
          diemDungSai: 0.25,
          diemTraLoiNgan: 0.25,
          diemTuLuan: 1.0,
          isCuoiKi: false,
          isContinuousNumbering: true,
          exportTemplate: 'ministry',
          showCompetencySymbol: true,
          showCompetencyCode: true,
          showExamRedMetadata: true,
          showExamAnswerUnderline: true,
          groupTfByTopic: false,
        },
        examHeader: {
          ...state.examHeader,
          thoiGian: '45 phút',
          monHoc: state.examHeader.monHoc && isCongNgheSubject(state.examHeader.monHoc)
            ? state.examHeader.monHoc
            : 'Công nghệ 8'
        },
        examConfig: {
          ...state.examConfig,
          tongDiem: 10.0,
          tongDiemP1: 3.0,   diemMoiCauP1: 0.25,  // P.I:  12 câu × 0,25đ = 3,0đ
          tongDiemP2: 4.0,   diemMoiYP2: 0.25,    // P.II:  4 câu × 4 ý × 0,25đ = 4,0đ (16 ý)
          tongDiemP3: 0.0,   diemMoiYP3: 0.0,     // P.III: 0 câu = 0đ (KHÔNG CÓ)
          diemMoiYTuLuan: 1.0,                    // P.IV:  2 câu = 3,0đ
          isCauTruc4213: false,
          isCauTrucKHTNVao10: false,
          isCauTrucToan3223: false,
          isCauTrucToan8_5050: false,
          isCauTrucCongNghe8_7030: true,
          tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 20, vanDungCao: 10 },
        },
        tuLuanConfig: {
          enabled: false,
          questions: [
            {
              id: 'tl_q1',
              label: 'Câu 17',
              kienThuc: 'vanDung',
              kieuY: 'doc_lap',
              phamVi: 'cac_chu_de_khac_nhau',
              subItems: [
                { diem: 1.0, level: 'vanDung' },
                { diem: 1.0, level: 'vanDung' }
              ]
            },
            {
              id: 'tl_q2',
              label: 'Câu 18',
              kienThuc: 'vanDungCao',
              kieuY: 'doc_lap',
              phamVi: 'cac_chu_de_khac_nhau',
              subItems: [
                { diem: 0.5, level: 'vanDungCao' },
                { diem: 0.5, level: 'vanDungCao' }
              ]
            },
          ],
        },
        dungSaiConfig: {
          enabled: false,
          mode: 'phan_tan_chu_de',
          questions: [
            {
              id: 'ds_q1',
              label: 'Câu 13',
              topicIndex: null,
              dvktIndex: null,
              phamVi: 'cung_bai',
              subItems: [
                { level: 'biet', diem: 0.25 },
                { level: 'biet', diem: 0.25 },
                { level: 'hieu', diem: 0.25 },
                { level: 'hieu', diem: 0.25 }
              ]
            },
            {
              id: 'ds_q2',
              label: 'Câu 14',
              topicIndex: null,
              dvktIndex: null,
              phamVi: 'cung_bai',
              subItems: [
                { level: 'biet', diem: 0.25 },
                { level: 'biet', diem: 0.25 },
                { level: 'hieu', diem: 0.25 },
                { level: 'hieu', diem: 0.25 }
              ]
            },
            {
              id: 'ds_q3',
              label: 'Câu 15',
              topicIndex: null,
              dvktIndex: null,
              phamVi: 'cung_bai',
              subItems: [
                { level: 'biet', diem: 0.25 },
                { level: 'biet', diem: 0.25 },
                { level: 'hieu', diem: 0.25 },
                { level: 'hieu', diem: 0.25 }
              ]
            },
            {
              id: 'ds_q4',
              label: 'Câu 16',
              topicIndex: null,
              dvktIndex: null,
              phamVi: 'cung_bai',
              subItems: [
                { level: 'biet', diem: 0.25 },
                { level: 'biet', diem: 0.25 },
                { level: 'hieu', diem: 0.25 },
                { level: 'hieu', diem: 0.25 }
              ]
            },
          ]
        },
      })),

      // Toggle Trß║ú lß╗¥i ngß║»n - xß╗¡ l├╜ trong 1 lß║ºn set ─æß╗â tr├ính race condition
      toggleTraLoiNgan: (val) => set((state) => {
        const newExamConfig = { ...state.examConfig };
        const p1 = Number(newExamConfig.tongDiemP1) || 3.0;
        const hasTL = state.config.hasTuLuan;

        if (hasTL) {
          // === C├ô Tß╗░ LUß║¼N (TL = 3─æ, TNKQ = 7─æ) ===
          const tnTotal = 7.0;
          if (val) {
            // Bß║¡t TLN
            if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else {
              newExamConfig.tongDiemP2 = 2.0;
              newExamConfig.tongDiemP3 = 2.0;
            }
          } else if (p1 === 4.0 || p1 === 4) {
            // Cß║Ñu tr├║c To├ín 4-2-0 (TL giß╗» 4─æ)
            newExamConfig.tongDiemP2 = 2.0;
            newExamConfig.tongDiemP3 = 0;
          } else {
            // Tß║»t TLN: P3 ΓåÆ P2, TL giß╗» nguy├¬n 3─æ
            if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 3.5; // 2.0 + 1.5
              newExamConfig.tongDiemP3 = 0;
            } else {
              newExamConfig.tongDiemP2 = Math.round((tnTotal - p1) * 100) / 100;
              newExamConfig.tongDiemP3 = 0;
            }
          }
        } else {
          // === 100% TRß║«C NGHIß╗åM (TN = 10─æ) ===
          if (val) {
            // Bß║¡t TLN
            if (p1 === 3 || p1 === 3.0) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 3.0;
            } else if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 2.5;
            } else if (p1 === 4.0 || p1 === 4) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 2.0;
            } else if (p1 === 4.5) {
              newExamConfig.tongDiemP2 = 4.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else if (p1 === 5.5) {
              newExamConfig.tongDiemP2 = 3.0;
              newExamConfig.tongDiemP3 = 1.5;
            } else {
              const remaining = 10.0 - p1;
              newExamConfig.tongDiemP2 = Math.round(remaining * 0.6 * 100) / 100;
              newExamConfig.tongDiemP3 = Math.round(remaining * 0.4 * 100) / 100;
            }
          } else {
            // Tß║»t TLN: P3 ΓåÆ P2
            if (p1 === 3 || p1 === 3.0) {
              newExamConfig.tongDiemP2 = 7.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 3.5) {
              newExamConfig.tongDiemP2 = 6.5;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 4.0 || p1 === 4) {
              newExamConfig.tongDiemP2 = 6.0;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 4.5) {
              newExamConfig.tongDiemP2 = 5.5;
              newExamConfig.tongDiemP3 = 0;
            } else if (p1 === 5.5) {
              newExamConfig.tongDiemP2 = 4.5;
              newExamConfig.tongDiemP3 = 0;
            } else {
              newExamConfig.tongDiemP2 = Math.round((10.0 - p1) * 100) / 100;
              newExamConfig.tongDiemP3 = 0;
            }
          }
        }

        return {
          config: { ...state.config, hasTraLoiNgan: val },
          examConfig: newExamConfig
        };
      }),

      generatedExam: '',
      setGeneratedExam: (text) => set({ generatedExam: text }),

      draftQuestions: [],
      setDraftQuestions: (questions) => set({ draftQuestions: questions }),

      examSlots: {},

      pushToExamSlot: (slotKey, questionData, originalQuestion) => set((state) => ({
        examSlots: { ...state.examSlots, [slotKey]: questionData },
        draftQuestions: state.draftQuestions.filter(q => q !== (originalQuestion || questionData))
      })),

      clearExamSlot: (slotKey) => set((state) => {
        const newSlots = { ...state.examSlots };
        delete newSlots[slotKey];
        const newLocked = (state.lockedSlots || []).filter(k => k !== slotKey);
        return { examSlots: newSlots, lockedSlots: newLocked };
      }),

      clearMultipleExamSlots: (slotKeys = []) => set((state) => {
        const newSlots = { ...state.examSlots };
        slotKeys.forEach(k => {
          delete newSlots[k];
        });
        const newLocked = (state.lockedSlots || []).filter(k => !slotKeys.includes(k));
        return { examSlots: newSlots, lockedSlots: newLocked };
      }),

      clearAllExamSlots: () => set({ examSlots: {}, lockedSlots: [] }),

      updateExamSlot: (slotKey, subKey, value) => set((state) => {
        const oldSlot = state.examSlots[slotKey] || {};
        return {
          examSlots: {
            ...state.examSlots,
            [slotKey]: { ...oldSlot, [subKey]: value }
          }
        };
      }),

      geminiApiKeys: [],
      currentKeyIndex: 0,
      selectedModel: 'gemini-2.0-flash',

      updateApiSettings: (keysArray, model) => set({
        geminiApiKeys: keysArray,
        selectedModel: model,
        currentKeyIndex: 0
      }),

      getAndRotateKey: () => {
        const state = get();
        if (!state.geminiApiKeys || state.geminiApiKeys.length === 0) return null;
        const keyToUse = state.geminiApiKeys[state.currentKeyIndex];
        const nextIndex = (state.currentKeyIndex + 1) % state.geminiApiKeys.length;
        set({ currentKeyIndex: nextIndex });
        return keyToUse;
      },

      updateConfig: (field, value) => set((state) => ({ config: { ...state.config, [field]: value } })),

      updateDonViPhase: (topicId, dvId, isDau) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: topic.donViKienThuc.map(dv => 
              dv.id === dvId ? { ...dv, isNuaDauKi: isDau } : dv
            )
          };
        })
      })),

      updateTopicPhase: (topicId, isDau) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => ({ ...dv, isNuaDauKi: isDau }))
          };
        })
      })),

      // =======================================================================
      // ACTIONS CHO ─É╞áN Vß╗è KIß║╛N THß╗¿C (─ÉVKT)
      // =======================================================================
      addDonVi: (topicId) => set((state) => ({
        matrix: state.matrix.map(topic =>
          topic.id === topicId
            ? { ...topic, donViKienThuc: [...(topic.donViKienThuc || []), createDefaultDonVi()] }
            : topic
        )
      })),

      removeDonVi: (topicId, dvId) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          const filtered = (topic.donViKienThuc || []).filter(dv => dv.id !== dvId);
          return { ...topic, donViKienThuc: filtered.length > 0 ? filtered : [createDefaultDonVi()] };
        })
      })),

      updateDonVi: (topicId, dvId, field, value) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv =>
              dv.id === dvId ? { ...dv, [field]: field === 'soTiet' ? (Number(value) || 0) : value } : dv
            )
          };
        })
      })),

      // H├ánh ─æß╗Öng cß║¡p nhß║¡t YCC─É cho tß╗½ng ─ÉVKT
      updateDvYccd: (topicId, dvId, text) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv =>
              dv.id === dvId ? { ...dv, yeuCauCanDat: text } : dv
            )
          };
        })
      })),

      // Xóa YCCĐ của 1 ĐVKT
      clearDvYccd: (topicId, dvId) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv =>
              dv.id === dvId ? { ...dv, yeuCauCanDat: '' } : dv
            )
          };
        })
      })),

      // Xóa YCCĐ của tất cả ĐVKT trong 1 chủ đề
      clearTopicYccd: (topicId) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => ({ ...dv, yeuCauCanDat: '' }))
          };
        })
      })),

      // Xóa YCCĐ của nhiều ĐVKT được chọn (danh sách dvId)
      clearBatchYccd: (dvIdList) => set((state) => {
        const setIds = new Set(dvIdList);
        return {
          matrix: state.matrix.map(topic => ({
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv =>
              setIds.has(dv.id) ? { ...dv, yeuCauCanDat: '' } : dv
            )
          }))
        };
      }),

      // Xóa toàn bộ YCCĐ của tất cả các bài trong toàn bộ ma trận
      clearAllYccd: () => set((state) => ({
        matrix: state.matrix.map(topic => ({
          ...topic,
          donViKienThuc: (topic.donViKienThuc || []).map(dv => ({ ...dv, yeuCauCanDat: '' }))
        }))
      })),

      // Cập nhật mã chỉ báo được chọn cho ĐVKT
      updateDvIndicators: (topicId, dvId, indicators) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv =>
              dv.id === dvId ? { ...dv, selectedIndicators: indicators } : dv
            )
          };
        })
      })),

      // Cập nhật mã chỉ báo cho một ô cụ thể trong indicatorMap
      updateCellIndicatorCode: (topicId, dvId, key, code) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              const currentMap = dv.indicatorMap || {};
              const oldVal = currentMap[key] || {};
              return {
                ...dv,
                indicatorMap: {
                  ...currentMap,
                  [key]: typeof oldVal === 'object' ? { ...oldVal, code } : { code, label: '' }
                }
              };
            })
          };
        })
      })),

      // Cập nhật mã chỉ báo cho TOÀN BỘ câu hỏi thuộc một mức độ nhận thức của ĐVKT
      updateLevelIndicatorCode: (topicId, dvId, level, code) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              const currentMap = { ...(dv.indicatorMap || {}) };
              Object.keys(currentMap).forEach(key => {
                const parts = key.split('_');
                if (parts[1] === level) {
                  const oldVal = currentMap[key];
                  currentMap[key] = typeof oldVal === 'object' ? { ...oldVal, code } : { code, label: '' };
                }
              });
              if (level === 'vanDungCao') {
                Object.keys(currentMap).forEach(key => {
                  if (key.includes('vanDungCao')) {
                    const oldVal = currentMap[key];
                    currentMap[key] = typeof oldVal === 'object' ? { ...oldVal, code } : { code, label: '' };
                  }
                });
              }
              currentMap[`_level_${level}`] = { code, label: '' };
              return {
                ...dv,
                indicatorMap: currentMap
              };
            })
          };
        })
      })),

      importYccdFromAIText: (topicId, rawText) => set((state) => {
        const newMatrix = [...state.matrix];
        const topicIndex = newMatrix.findIndex(t => t.id === topicId);
        if (topicIndex === -1) return state;

        // Đổ dữ liệu YCCĐ vào đúng ĐVKT tương ứng (ưu tiên khớp tên bài, fallback theo số thứ tự)
        const dvList = newMatrix[topicIndex].donViKienThuc || [];
        const yccdMap = parseYccdBlocksForTopic(rawText, dvList);
        const isKHTN = isKHTNSubject(state.examHeader?.monHoc);
        dvList.forEach((dv, index) => {
          const parsedLines = yccdMap.get(index);
          if (parsedLines && parsedLines.length > 0) {
            let blockLines = parsedLines;
            if (isKHTN) {
              blockLines = blockLines.map(l => {
                if (/\[(NT[1-7]|TH[1-6]|VD[12])\]/i.test(l)) return l;
                if (/^[-*•]?\s*nhận\s+biết\s*[:\.]?/i.test(l)) {
                  const code = getRowKhtnCode(dv, 'biet', l);
                  return l.replace(/^([-*•]?\s*nhận\s+biết)\s*[:\.]?\s*/i, `$1 [${code}]: `);
                }
                if (/^[-*•]?\s*thông\s+hiểu\s*[:\.]?/i.test(l)) {
                  const code = getRowKhtnCode(dv, 'hieu', l);
                  return l.replace(/^([-*•]?\s*thông\s+hiểu)\s*[:\.]?\s*/i, `$1 [${code}]: `);
                }
                if (/^[-*•]?\s*vận\s+dụng\s+cao\s*[:\.]?/i.test(l)) {
                  return l.replace(/^([-*•]?\s*vận\s+dụng\s+cao)\s*[:\.]?\s*/i, `$1 [VD2]: `);
                }
                if (/^[-*•]?\s*vận\s+dụng\s*[:\.]?/i.test(l)) {
                  const code = getRowKhtnCode(dv, 'vanDung', l);
                  return l.replace(/^([-*•]?\s*vận\s+dụng)\s*[:\.]?\s*/i, `$1 [${code}]: `);
                }
                return l;
              });
            }
            dv.yeuCauCanDat = blockLines.join('\n');
          }
        });

        return { matrix: newMatrix };
      }),

      // ─Éß║áI PHß║¬U: Cß║¡p nhß║¡t sß╗æ c├óu hß╗Åi ß╗ƒ Cß║ñP ─ÉVKT
      updateDvQuestionCount: (topicId, dvId, type, level, value) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              return {
                ...dv,
                [type]: { ...(dv[type] || {}), [level]: Number(value) || 0 }
              };
            })
          };
        })
      })),

      // ─Éß║áI PHß║¬U: Cß║¡p nhß║¡t ─æiß╗âm tß╗▒ luß║¡n ß╗ƒ Cß║ñP ─ÉVKT
      updateDvTuLuanPoint: (topicId, dvId, field, value) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              return {
                ...dv,
                tuLuan: { ...(dv.tuLuan || {}), [field]: Number(value) || 0 }
              };
            })
          };
        })
      })),

      // --- ACTIONS CHO TỰ LUẬN SUB-ITEMS (linh hoạt điểm theo ý) ---
      addTuLuanSubItem: (topicId, dvId, level) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              const subItems = dv.tuLuan?.subItems || [];
              let currentTlCount = 0;
              state.matrix.forEach(t => {
                (t.donViKienThuc || []).forEach(d => {
                  currentTlCount += (d.tuLuan?.subItems || []).length;
                });
              });
              const defaultLabel = state.examConfig?.isCauTruc4213 
                ? `Câu ${currentTlCount + 1}` 
                : `${String.fromCharCode(97 + subItems.length)}.`;
              const defaultDiem = state.examConfig?.isCauTruc4213 ? 1.0 : 0.5;

              const newSub = {
                id: crypto.randomUUID(),
                y: '',
                diem: defaultDiem,
                level: level || 'biet',
                label: defaultLabel,
                qLabel: defaultLabel
              };
              const updated = { ...(dv.tuLuan || {}), subItems: [...subItems, newSub] };
              // Sync old fields
              updated.biet = updated.subItems.filter(s => s.level === 'biet').length;
              updated.hieu = updated.subItems.filter(s => s.level === 'hieu').length;
              updated.vanDung = updated.subItems.filter(s => s.level === 'vanDung').length;
              updated.vanDungCao = updated.subItems.filter(s => s.level === 'vanDungCao').length;
              updated.diemBiet = Math.round(updated.subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemHieu = Math.round(updated.subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemVanDung = Math.round(updated.subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemVanDungCao = Math.round(updated.subItems.filter(s => s.level === 'vanDungCao').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              return { ...dv, tuLuan: updated };
            })
          };
        })
      })),

      removeTuLuanSubItem: (topicId, dvId, subItemId) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              const subItems = (dv.tuLuan?.subItems || []).filter(s => s.id !== subItemId);
              const updated = { ...(dv.tuLuan || {}), subItems };
              // Sync old fields
              updated.biet = updated.subItems.filter(s => s.level === 'biet').length;
              updated.hieu = updated.subItems.filter(s => s.level === 'hieu').length;
              updated.vanDung = updated.subItems.filter(s => s.level === 'vanDung').length;
              updated.vanDungCao = updated.subItems.filter(s => s.level === 'vanDungCao').length;
              updated.diemBiet = Math.round(updated.subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemHieu = Math.round(updated.subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemVanDung = Math.round(updated.subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              updated.diemVanDungCao = Math.round(updated.subItems.filter(s => s.level === 'vanDungCao').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              return { ...dv, tuLuan: updated };
            })
          };
        })
      })),

      updateTuLuanSubItem: (topicId, dvId, subItemId, field, value) => set((state) => ({
        matrix: state.matrix.map(topic => {
          if (topic.id !== topicId) return topic;
          return {
            ...topic,
            donViKienThuc: (topic.donViKienThuc || []).map(dv => {
              if (dv.id !== dvId) return dv;
              const parsedValue = field === 'diem' ? (parseFloat(value) || 0) : value;
              const subItems = (dv.tuLuan?.subItems || []).map(s =>
                s.id === subItemId ? { ...s, [field]: parsedValue } : s
              );
              // Auto-sync old fields for backward compatibility
              const newTuLuan = { ...(dv.tuLuan || {}), subItems };
              newTuLuan.biet = subItems.filter(s => s.level === 'biet').length;
              newTuLuan.hieu = subItems.filter(s => s.level === 'hieu').length;
              newTuLuan.vanDung = subItems.filter(s => s.level === 'vanDung').length;
              newTuLuan.vanDungCao = subItems.filter(s => s.level === 'vanDungCao').length;
              newTuLuan.diemBiet = Math.round(subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              newTuLuan.diemHieu = Math.round(subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              newTuLuan.diemVanDung = Math.round(subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              newTuLuan.diemVanDungCao = Math.round(subItems.filter(s => s.level === 'vanDungCao').reduce((s, sub) => s + (Number(sub.diem) || 0), 0) * 100) / 100;
              return { ...dv, tuLuan: newTuLuan };
            })
          };
        })
      })),

      autoFillMatrix: () => set((state) => {
        const topics = JSON.parse(JSON.stringify(state.matrix));
        topics.forEach(t => {
          t.donViKienThuc.forEach(dv => {
            dv.nhieuLuaChon = { biet: 0, hieu: 0, vanDung: 0 };
            dv.dungSai = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
            dv.traLoiNgan = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
            dv.tuLuan = { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] };
            dv.indicatorMap = {}; // Reset mapping c┼⌐
          });
        });

        const tongSoTietToanBai = topics.reduce((sum, t) =>
          sum + t.donViKienThuc.reduce((s, dv) => s + (Number(dv.soTiet) || 0), 0), 0);

        if (tongSoTietToanBai === 0) {
          alert("Vui l├▓ng nhß║¡p 'Sß╗æ tiß║┐t' lß╗¢n h╞ín 0!");
          return {};
        }

        const isKHTN = isKHTNSubject(state.examHeader?.monHoc);

        // ╔══════════════════════════════════════════════════════════════════════╗
        // ║  🔒 LOCKED — KHTN TUYỂN SINH VÀO 10 (HẢI PHÒNG - QĐ 1038)        ║
        // ║  KHÔNG SỬA LOGIC NÀY nếu chưa chạy test: npm run test:autoFill    ║
        // ╠══════════════════════════════════════════════════════════════════════╣
        // ║  Cấu trúc chuẩn: 100% Trắc nghiệm, 60 phút                        ║
        // ║  Phần I  (22 câu TN): 16 Biết (4.0đ), 6 Hiểu (1.5đ) = 5.5đ       ║
        // ║  Phần II (3 câu Đ/S = 12 ý): 6H (1.5đ) + 6VD (1.5đ) = 3.0đ      ║
        // ║    Mỗi câu: 2 ý Thông hiểu + 2 ý Vận dụng                          ║
        // ║    Phân bổ: 1 câu Vật lí, 1 Hóa học, 1 Sinh học                   ║
        // ║  Phần III (6 câu TLN): 6 Vận dụng (1.5đ)                          ║
        // ║    Phân bổ: 2 Vật lí, 2 Hóa học, 2 Sinh học                       ║
        // ║  Phần IV : Không có tự luận = 0đ                                   ║
        // ║  TỔNG: 4.0đ Biết (40%) + 3.0đ Hiểu (30%) + 3.0đ VD (30%) = 10đ  ║
        // ╚══════════════════════════════════════════════════════════════════════╝
        const isVao10KHTN = Boolean(
          state.examConfig?.isCauTrucKHTNVao10 ||
          (!state.config.hasTuLuan && isKHTN && (state.examConfig?.tongDiemP1 === 5.5 || state.examConfig?.tongDiemP2 === 3.0)) ||
          (state.examHeader?.kyThi && /vào\s*10|tuyển\s*sinh/i.test(state.examHeader.kyThi) && isKHTN && !state.config.hasTuLuan)
        );

        if (isVao10KHTN) {
          const allDvs = [];
          topics.forEach((t, ti) => {
            (t.donViKienThuc || []).forEach((dv, di) => {
              allDvs.push({
                ti,
                di,
                topic: t,
                dv,
                soTiet: Math.max(1, Number(dv.soTiet) || 1)
              });
            });
          });

          if (allDvs.length > 0) {
            const tongSoTiet = allDvs.reduce((s, d) => s + d.soTiet, 0);
            const monHocVao10 = state.examHeader?.monHoc || 'Khoa học tự nhiên';
            const lopVao10 = state.examHeader?.lop || '9';
            const flat = allDvs.map(d => ({
              ...d,
              target: (d.soTiet / tongSoTiet) * 10.0,
              current: 0,
              hasDungSai: false,
              hasTraLoiNgan: false,
              isTheoryOnly: isTheoryOrRecognitionOnlyLesson(d.dv, monHocVao10, lopVao10),
              isNoVanDung: isBasicTheoryNoVanDung(d.dv, monHocVao10, lopVao10),
            }));

            // Tập ứng viên loại trừ bài thuần lý thuyết / chỉ Nhận biết
            const nonTheoryFlat = flat.filter(f => !f.isTheoryOnly);
            const vdCapableFlat = nonTheoryFlat.filter(f => !f.isNoVanDung);
            const baseFlatVD = vdCapableFlat.length > 0 ? vdCapableFlat : (nonTheoryFlat.length > 0 ? nonTheoryFlat : flat);
            const baseFlatHieu = nonTheoryFlat.length > 0 ? nonTheoryFlat : flat;

            // Reset dữ liệu các câu
            allDvs.forEach(d => {
              d.dv.nhieuLuaChon = { biet: 0, hieu: 0, vanDung: 0 };
              d.dv.dungSai = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
              d.dv.dungSaiSubItems = [];
              d.dv.traLoiNgan = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
              d.dv.tuLuan = { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] };
              d.dv.indicatorMap = {};
            });

            // 1. Phân bổ CHÍNH XÁC 3 câu Đúng/Sai (12 ý = 3.0đ).
            // Mỗi câu 4 ý: 2 Hiểu (0.5đ) + 2 Vận dụng (0.5đ).
            // Theo chuẩn QĐ 1038 Hải Phòng: 1 câu Vật lí, 1 câu Hóa học, 1 câu Sinh học.
            // Tuyệt đối tránh các bài mở đầu thuần Nhận biết (isTheoryOnly) và bài không có Vận dụng (isNoVanDung).
            const lopNum = Number(state.examHeader?.lop) || 9;
            const isMatchBranch = (target, actual) => {
              if (!target || !actual) return false;
              const norm = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
              const t = norm(target);
              const a = norm(actual);
              if (t === a) return true;
              if (t.includes('vatli') && a.includes('vatli')) return true;
              if (t.includes('hoahoc') && a.includes('hoahoc')) return true;
              if (t.includes('sinhhoc') && a.includes('sinhhoc')) return true;
              return false;
            };
            const isDvMatchBranch = (f, pmTarget) => (
              isMatchBranch(pmTarget, f.dv.phanMon) ||
              isMatchBranch(pmTarget, detectPhanMon(f.dv.noiDung, lopNum)) ||
              isMatchBranch(pmTarget, detectPhanMon(f.topic?.tenChuDe || '', lopNum))
            );
            const phanMonOrder = ['vatli', 'hoahoc', 'sinhhoc'];

            for (let qNo = 1; qNo <= 3; qNo++) {
              const pmTarget = phanMonOrder[qNo - 1]; // qNo 1: vatli, 2: hoahoc, 3: sinhhoc

              // Ưu tiên 1: Bài hợp lệ (không thuần NB, có VD), chưa có ĐS, khớp đúng phân môn pmTarget
              let candidatePool = baseFlatVD.filter(f => !f.hasDungSai && isDvMatchBranch(f, pmTarget));

              // Ưu tiên 2: Bài không thuần NB, chưa có ĐS, khớp đúng phân môn pmTarget
              if (candidatePool.length === 0) {
                candidatePool = baseFlatHieu.filter(f => !f.hasDungSai && isDvMatchBranch(f, pmTarget));
              }

              // Ưu tiên 3: Nếu không tìm thấy bài đúng phân môn, lấy bài hợp lệ chưa có ĐS
              if (candidatePool.length === 0) {
                candidatePool = baseFlatVD.filter(f => !f.hasDungSai);
              }
              if (candidatePool.length === 0) {
                candidatePool = baseFlatHieu.filter(f => !f.hasDungSai);
              }

              // Ưu tiên 4 (fallback nếu số bài < 3): cho phép chọn lại bài hợp lệ có gap lớn nhất
              if (candidatePool.length === 0) {
                candidatePool = baseFlatVD;
              }

              // Sắp xếp: Ưu tiên số tiết lớn nhất, sau đó đến chênh lệch (target - current)
              const chosen = candidatePool.slice().sort((a, b) => {
                if (b.soTiet !== a.soTiet) return b.soTiet - a.soTiet;
                return (b.target - b.current) - (a.target - a.current);
              })[0];

              if (chosen) {
                chosen.dv.dungSai.hieu += 2;
                chosen.dv.dungSai.vanDung += 2;
                chosen.current += 1.0;
                chosen.hasDungSai = true;
                if (!chosen.dv.dungSaiSubItems) chosen.dv.dungSaiSubItems = [];
                chosen.dv.dungSaiSubItems.push(
                  { qNo, letter: 'a', lvl: 'hieu', label: `II.${qNo}a`, code: 'NT2' },
                  { qNo, letter: 'b', lvl: 'hieu', label: `II.${qNo}b`, code: 'NT3' },
                  { qNo, letter: 'c', lvl: 'vanDung', label: `II.${qNo}c`, code: 'VD1' },
                  { qNo, letter: 'd', lvl: 'vanDung', label: `II.${qNo}d`, code: 'VD1' }
                );
              }
            }

            // 2. Phân bổ 6 câu Trả lời ngắn (6 câu Vận dụng = 1.5đ)
            // Theo chuẩn QĐ 1038 Hải Phòng: 2 câu Vật lí, 2 câu Hóa học, 2 câu Sinh học
            // Tuyệt đối tránh bài thuần Nhận biết (isTheoryOnly) và bài không có Vận dụng (isNoVanDung)
            const pmP3Targets = ['vatli', 'vatli', 'hoahoc', 'hoahoc', 'sinhhoc', 'sinhhoc'];
            for (let i = 0; i < 6; i++) {
              const pmTarget = pmP3Targets[i];
              // Ưu tiên bài thuộc phân môn pmTarget, có khả năng VD, chưa có ĐS và chưa có TLN
              let pool = baseFlatVD.filter(f => !f.hasDungSai && !f.hasTraLoiNgan && isDvMatchBranch(f, pmTarget));
              if (pool.length === 0) {
                pool = baseFlatHieu.filter(f => !f.hasDungSai && !f.hasTraLoiNgan && isDvMatchBranch(f, pmTarget));
              }
              if (pool.length === 0) {
                pool = baseFlatVD.filter(f => !f.hasDungSai && !f.hasTraLoiNgan);
              }
              if (pool.length === 0) {
                pool = baseFlatHieu.filter(f => !f.hasDungSai && !f.hasTraLoiNgan);
              }
              if (pool.length === 0) {
                pool = baseFlatVD.filter(f => !f.hasDungSai);
              }
              if (pool.length === 0) {
                pool = baseFlatVD;
              }
              const chosen = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
              if (chosen) {
                chosen.dv.traLoiNgan.vanDung += 1;
                chosen.current += 0.25;
                chosen.hasTraLoiNgan = true;
              }
            }

            // 3. Phân bổ Phần I: 22 câu TN nhiều lựa chọn (16 Biết + 6 Hiểu = 5.5đ)
            // 3.1. 16 câu Biết: Rải đều theo số tiết (bao gồm cả các bài lý thuyết mở đầu Nhận biết)
            const weights = flat.map(f => f.soTiet);
            const bietCounts = distributeLargestRemainder(16, weights);
            flat.forEach((f, idx) => {
              const cnt = bietCounts[idx] || 0;
              f.dv.nhieuLuaChon.biet += cnt;
              f.current += cnt * 0.25;
            });

            // 3.2. 6 câu Hiểu: Cấp cho các bài không thuần Nhận biết có khoảng cách (target - current) lớn nhất
            for (let i = 0; i < 6; i++) {
              const chosen = baseFlatHieu.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
              if (chosen) {
                chosen.dv.nhieuLuaChon.hieu += 1;
                chosen.current += 0.25;
              }
            }

            // 4. Gán nhãn câu hỏi (Labels) và ánh xạ mã năng lực KHTN chuẩn
            let p1Counter = 1;
            let p3Counter = 1;

            allDvs.forEach(d => {
              const dv = d.dv;
              dv.indicatorMap = dv.indicatorMap || {};

              const bietCode = suggestKhtnCode('biet', null, dv.noiDung, dv.yeuCauCanDat) || 'NT1';
              const hieuCode = suggestKhtnCode('hieu', null, dv.noiDung, dv.yeuCauCanDat) || 'NT3';
              const vdCode = suggestKhtnCode('vanDung', null, dv.noiDung, dv.yeuCauCanDat) || 'VD1';

              // Phần I: I.1 .. I.22
              for (let i = 0; i < (dv.nhieuLuaChon?.biet || 0); i++) {
                dv.indicatorMap[`nhieuLuaChon_biet_${i}`] = { code: bietCode, label: `I.${p1Counter++}` };
              }
              for (let i = 0; i < (dv.nhieuLuaChon?.hieu || 0); i++) {
                dv.indicatorMap[`nhieuLuaChon_hieu_${i}`] = { code: hieuCode, label: `I.${p1Counter++}` };
              }

              // Phần II: II.1a .. II.3d
              if (dv.dungSaiSubItems && dv.dungSaiSubItems.length > 0) {
                let dsHieuIdx = 0, dsVdIdx = 0;
                dv.dungSaiSubItems.forEach(sub => {
                  if (sub.lvl === 'hieu') {
                    dv.indicatorMap[`dungSai_hieu_${dsHieuIdx++}`] = { code: sub.code || hieuCode, label: sub.label || '' };
                  } else if (sub.lvl === 'vanDung') {
                    dv.indicatorMap[`dungSai_vanDung_${dsVdIdx++}`] = { code: sub.code || vdCode, label: sub.label || '' };
                  }
                });
              } else {
                let dsHieuIdx = 0, dsVdIdx = 0;
                for (let i = 0; i < (dv.dungSai?.hieu || 0); i++) {
                  dv.indicatorMap[`dungSai_hieu_${dsHieuIdx++}`] = { code: hieuCode, label: `II` };
                }
                for (let i = 0; i < (dv.dungSai?.vanDung || 0); i++) {
                  dv.indicatorMap[`dungSai_vanDung_${dsVdIdx++}`] = { code: vdCode, label: `II` };
                }
              }

              // Phần III: III.1 .. III.6
              for (let i = 0; i < (dv.traLoiNgan?.vanDung || 0); i++) {
                dv.indicatorMap[`traLoiNgan_vanDung_${i}`] = { code: vdCode, label: `III.${p3Counter++}` };
              }
            });

            return {
              matrix: topics,
              tuLuanConfig: { enabled: false, questions: [] }
            };
          }
        }

        // ╔══════════════════════════════════════════════════════════════════════╗
        // ║  🔒 LOCKED — KHTN THCS ĐỊNH KÌ (CV 4956/SGDĐT - CẤU TRÚC 4-2-1-3) ║
        // ║  KHÔNG SỬA LOGIC NÀY nếu chưa chạy test: npm run test:autoFill    ║
        // ╠══════════════════════════════════════════════════════════════════════╣
        // ║  Phần I  (16 câu TN): 12 Biết (3.0đ), 4 Hiểu (1.0đ) = 4.0đ       ║
        // ║  Phần II (2 câu Đ/S = 8 ý): 4B (1.0đ) + 2H (0.5đ) + 2VD (0.5đ)  ║
        // ║    Mỗi câu: ý a,b Nhận biết; ý c Thông hiểu; ý d Vận dụng         ║
        // ║  Phần III (4 câu TLN): 2 Hiểu (0.5đ) + 2 VD (0.5đ) = 1.0đ        ║
        // ║  Phần IV  (3 câu TL): 1H (1.0đ) + 1VD (1.0đ) + 1VDC (1.0đ) = 3đ ║
        // ║  TỔNG: Biết 4.0đ (40%) + Hiểu 3.0đ (30%) + VD 2.0đ + VDC 1.0đ   ║
        // ╚══════════════════════════════════════════════════════════════════════╝
        if (state.examConfig.isCauTruc4213 || (isKHTN && state.config.hasTuLuan)) {
          const allDvs = [];
          topics.forEach((t, ti) => {
            (t.donViKienThuc || []).forEach((dv, di) => {
              allDvs.push({
                ti,
                di,
                topic: t,
                dv,
                soTiet: Math.max(1, Number(dv.soTiet) || 1)
              });
            });
          });

          if (allDvs.length > 0) {
            const tongSoTiet_KHTN = allDvs.reduce((s, d) => s + d.soTiet, 0);

            // Xác định chế độ Cuối Kì (25-75, 30-70, 20-80, 2.25-7.75)
            const isCuoiKiMode = Boolean(state.config.isCuoiKi);
            let budgetDau = 2.5, budgetSau = 7.5;
            if (state.config.isCuoiKi === '20-80') { budgetDau = 2.0; budgetSau = 8.0; }
            else if (state.config.isCuoiKi === '30-70') { budgetDau = 3.0; budgetSau = 7.0; }
            else if (state.config.isCuoiKi === '2.25-7.75') { budgetDau = 2.25; budgetSau = 7.75; }

            let hasDau = allDvs.some(d => d.dv.isNuaDauKi);
            let hasSau = allDvs.some(d => !d.dv.isNuaDauKi);

            // Tự động phân bổ giai đoạn nếu bật Cuối kì nhưng người dùng chưa kịp đánh dấu thủ công
            if (isCuoiKiMode && !hasDau && allDvs.length >= 2) {
              const halfCount = Math.floor(allDvs.length / 2);
              for (let i = 0; i < halfCount; i++) {
                allDvs[i].dv.isNuaDauKi = true;
              }
              hasDau = true;
              hasSau = true;
            } else if (isCuoiKiMode && !hasSau && allDvs.length >= 2) {
              const halfCount = Math.floor(allDvs.length / 2);
              for (let i = halfCount; i < allDvs.length; i++) {
                allDvs[i].dv.isNuaDauKi = false;
              }
              hasDau = true;
              hasSau = true;
            }

            const hasBothPhases = isCuoiKiMode && hasDau && hasSau;

            const sumTietDau = allDvs.filter(d => d.dv.isNuaDauKi).reduce((s, d) => s + d.soTiet, 0);
            const sumTietSau = allDvs.filter(d => !d.dv.isNuaDauKi).reduce((s, d) => s + d.soTiet, 0);

            const monHocKHTN = state.examHeader?.monHoc || 'Khoa học tự nhiên';
            const lopKHTN = state.examHeader?.lop || '';

            // Xây dựng flatKHTN theo dõi target, current, hasTuLuan và phân loại bài lý thuyết / Nhận biết
            const flatKHTN = allDvs.map(d => {
              let target = (d.soTiet / tongSoTiet_KHTN) * 10.0;
              if (hasBothPhases) {
                if (d.dv.isNuaDauKi && sumTietDau > 0) {
                  target = (d.soTiet / sumTietDau) * budgetDau;
                } else if (!d.dv.isNuaDauKi && sumTietSau > 0) {
                  target = (d.soTiet / sumTietSau) * budgetSau;
                }
              }
              return {
                d,
                dv: d.dv,
                ti: d.ti,
                di: d.di,
                soTiet: d.soTiet,
                target,
                current: 0, // Điểm thực tế tích lũy
                hasTuLuan: false, // Đánh dấu bài đã nhận câu Tự luận
                hasDungSai: false, // Đánh dấu bài đã nhận câu Đúng/Sai
                isTheoryOnly: isTheoryOrRecognitionOnlyLesson(d.dv, monHocKHTN, lopKHTN),
                isNoVanDung: isBasicTheoryNoVanDung(d.dv, monHocKHTN, lopKHTN),
              };
            });

            // Reset tất cả các trường
            allDvs.forEach(d => {
              d.dv.nhieuLuaChon = { biet: 0, hieu: 0, vanDung: 0 };
              d.dv.dungSai = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
              d.dv.dungSaiSubItems = [];
              d.dv.traLoiNgan = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
              d.dv.tuLuan = {
                biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0,
                diemBiet: 0, diemHieu: 0, diemVanDung: 0, diemVanDungCao: 0,
                subItems: []
              };
            });

            // =====================================================================
            // [CƠ CHẾ 1] BƯỚC 1: PHÂN BỔ TỰ LUẬN TRƯỚC (3.0đ) — "TẢNG ĐÁ LỚN NHẤT"
            // - Tuyệt đối tránh các bài chỉ lý thuyết / chỉ ở mức Nhận biết (isTheoryOnly)
            // - Ưu tiên bài có số tiết >= 2, có khả năng ra câu Thông hiểu / Vận dụng / VDC
            // - Mỗi bài nhiều tiết chỉ nhận tối đa 1 câu TL (hoặc 1 cụm ý) để không bị quá tải điểm
            // =====================================================================
            const allTopicsByTotalTiet = topics
              .map((t, ti) => ({
                ti,
                totalTiet: flatKHTN.filter(d => d.ti === ti).reduce((s, d) => s + d.soTiet, 0),
                hasEligibleTL: flatKHTN.some(d => d.ti === ti && !d.isTheoryOnly)
              }))
              .sort((a, b) => b.totalTiet - a.totalTiet);
            const eligibleTopicsByTotalTiet = allTopicsByTotalTiet.filter(t => t.hasEligibleTL);
            const topicsByTotalTiet = eligibleTopicsByTotalTiet.length > 0 ? eligibleTopicsByTotalTiet : allTopicsByTotalTiet;

            // Hàm helper chọn bài tối ưu cho Tự luận trong 1 danh sách ứng viên:
            // 1. Loại bỏ các bài chỉ lý thuyết / chỉ Nhận biết (!isTheoryOnly)
            // 2. Với mức VD / VDC: ưu tiên bài có khả năng Vận dụng (!isNoVanDung)
            // 3. Ưu tiên bài có soTiet >= 2 và CHƯA CÓ TỰ LUẬN (!hasTuLuan)
            // 4. Sắp xếp theo độ phù hợp, số tiết giảm dần, và gap (target - current) lớn hơn
            const findBestDvForTuLuan = (candidates, targetLevel = 'hieu') => {
              if (!candidates || candidates.length === 0) return null;

              let pool = candidates;
              const nonTheory = pool.filter(c => !c.isTheoryOnly);
              if (nonTheory.length > 0) pool = nonTheory;

              if (targetLevel === 'vanDung' || targetLevel === 'vanDungCao') {
                const vdCapable = pool.filter(c => !c.isNoVanDung);
                if (vdCapable.length > 0) pool = vdCapable;
              }

              const multiTiet = pool.filter(c => c.soTiet >= 2);
              if (multiTiet.length > 0) pool = multiTiet;

              const notHasTL = pool.filter(c => !c.hasTuLuan);
              if (notHasTL.length > 0) {
                return notHasTL.slice().sort((a, b) => {
                  if (a.isNoVanDung !== b.isNoVanDung) return a.isNoVanDung ? 1 : -1;
                  const tierA = getTuLuanSuitabilityTier(a.dv, targetLevel, monHocKHTN, lopKHTN, topics[a.ti]?.tenChuDe);
                  const tierB = getTuLuanSuitabilityTier(b.dv, targetLevel, monHocKHTN, lopKHTN, topics[b.ti]?.tenChuDe);
                  if (tierB !== tierA && b.soTiet === a.soTiet) return tierB - tierA;
                  if (b.soTiet !== a.soTiet) return b.soTiet - a.soTiet;
                  return (b.target - b.current) - (a.target - a.current);
                })[0];
              }
              // Fallback: nếu tất cả đều đã có TL thì chọn bài có gap lớn nhất trong pool hợp lệ
              return pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
            };

            // Chọn ứng viên Tự luận từ chủ đề mục tiêu, tự động chuyển sang chủ đề khác nếu chủ đề hiện tại chỉ còn bài lý thuyết Nhận biết
            const pickBestKhtnDvForTuLuan = (dvsInTopic, allCandidatePool, targetLevel = 'hieu') => {
              const eligInTopic = (dvsInTopic || []).filter(d => !d.isTheoryOnly);
              const eligInAll = (allCandidatePool || []).filter(d => !d.isTheoryOnly);

              const filterByLevel = (list) => {
                if (targetLevel === 'vanDung' || targetLevel === 'vanDungCao') {
                  const vdList = list.filter(d => !d.isNoVanDung);
                  if (vdList.length > 0) return vdList;
                }
                return list;
              };

              const lvlInTopic = filterByLevel(eligInTopic);
              const lvlInAll = filterByLevel(eligInAll);

              const unassignedInTopic = lvlInTopic.filter(d => !d.hasTuLuan);
              const unassignedInAll = lvlInAll.filter(d => !d.hasTuLuan);
              const unassignedEligTopic = eligInTopic.filter(d => !d.hasTuLuan);
              const unassignedEligAll = eligInAll.filter(d => !d.hasTuLuan);

              // Nếu trong chủ đề có bài >= 2 tiết chưa có TL thì ưu tiên; nếu chỉ còn bài 1 tiết mà chủ đề khác có bài >= 2 tiết chưa có TL thì ưu tiên bài >= 2 tiết
              const unassignedMultiInTopic = unassignedInTopic.filter(d => d.soTiet >= 2);
              const unassignedMultiInAll = unassignedInAll.filter(d => d.soTiet >= 2);

              let chosenPool = [];
              if (unassignedMultiInTopic.length > 0) chosenPool = unassignedMultiInTopic;
              else if (unassignedMultiInAll.length > 0) chosenPool = unassignedMultiInAll;
              else if (unassignedInTopic.length > 0) chosenPool = unassignedInTopic;
              else if (unassignedInAll.length > 0) chosenPool = unassignedInAll;
              else if (unassignedEligTopic.length > 0) chosenPool = unassignedEligTopic;
              else if (unassignedEligAll.length > 0) chosenPool = unassignedEligAll;
              else if (eligInTopic.length > 0) chosenPool = eligInTopic;
              else if (eligInAll.length > 0) chosenPool = eligInAll;
              else chosenPool = (dvsInTopic && dvsInTopic.length > 0) ? dvsInTopic : allCandidatePool;

              return findBestDvForTuLuan(chosenPool, targetLevel);
            };

            const assignSubItemToKhtnDv = (targetFlat, subItem, lvl, label, qId = '', qLabel = '') => {
              if (hasBothPhases && targetFlat.dv.isNuaDauKi) {
                console.warn('Blocked Tự luận assignment to Nửa đầu kì in Cuối Kì mode:', targetFlat.dv.noiDung);
                return;
              }
              const targetDv = targetFlat.dv;
              if (!targetDv.tuLuan.subItems) targetDv.tuLuan.subItems = [];
              const diemVal = Math.round((Number(subItem.diem) || 1.0) * 100) / 100;
              targetDv.tuLuan.subItems.push({
                id: `tl_${lvl}_${Date.now()}_${Math.random().toString(36).substr(2, 4)}`,
                level: lvl,
                diem: diemVal,
                label: label || '',
                qId: qId || subItem.qId || '',
                qLabel: qLabel || ''
              });
              targetDv.tuLuan.biet = targetDv.tuLuan.subItems.filter(s => s.level === 'biet').length;
              targetDv.tuLuan.hieu = targetDv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
              targetDv.tuLuan.vanDung = targetDv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
              targetDv.tuLuan.vanDungCao = targetDv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').length;
              targetDv.tuLuan.diemBiet = Math.round(targetDv.tuLuan.subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
              targetDv.tuLuan.diemHieu = Math.round(targetDv.tuLuan.subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
              targetDv.tuLuan.diemVanDung = Math.round(targetDv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
              targetDv.tuLuan.diemVanDungCao = Math.round(targetDv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
              targetFlat.current += diemVal;
              targetFlat.hasTuLuan = true;
            };

            const existingTLConfig = state.tuLuanConfig;
            const hasCustomTuLuan = Boolean(existingTLConfig?.enabled) && (existingTLConfig?.questions?.length > 0);

            if (hasCustomTuLuan) {
              // Quota điểm nhận thức cho Tự luận KHTN (Chuẩn CV 4956: Hiểu 1.0đ, VD 1.0đ, VDC 1.0đ)
              const tlLevelQuota = {
                hieu: 1.0,
                vanDung: 1.0,
                vanDungCao: 1.0
              };

              const getKhtnLvl = (subItem) => {
                if (subItem?.level) return subItem.level;
                const pts = Number(subItem.diem) || 0.5;
                if (tlLevelQuota.hieu >= pts - 0.01) {
                  tlLevelQuota.hieu -= pts;
                  return 'hieu';
                }
                if (tlLevelQuota.vanDung >= pts - 0.01) {
                  tlLevelQuota.vanDung -= pts;
                  return 'vanDung';
                }
                tlLevelQuota.vanDungCao -= pts;
                return 'vanDungCao';
              };

              // Trong chế độ Cuối kì: Tuyệt đối chỉ phân bổ Tự luận vào các bài thuộc Nửa sau kì
              const candidateFlatTL = hasBothPhases ? flatKHTN.filter(d => !d.dv.isNuaDauKi) : flatKHTN;
              const allCandidateTopicsTL = topics
                .map((t, ti) => ({
                  ti,
                  totalTiet: candidateFlatTL.filter(d => d.ti === ti).reduce((s, d) => s + d.soTiet, 0),
                  hasEligibleTL: candidateFlatTL.some(d => d.ti === ti && !d.isTheoryOnly)
                }))
                .filter(t => t.totalTiet > 0)
                .sort((a, b) => b.totalTiet - a.totalTiet);
              const eligCandidateTopicsTL = allCandidateTopicsTL.filter(t => t.hasEligibleTL);
              const candidateTopicsTL = eligCandidateTopicsTL.length > 0 ? eligCandidateTopicsTL : allCandidateTopicsTL;
              const topicsForTL = candidateTopicsTL.length > 0 ? candidateTopicsTL : topicsByTotalTiet;

              existingTLConfig.questions.forEach((q, qIdx) => {
                const nY = q.subItems?.length || 1;
                const kieuYQ = q.kieuY || 'chung';
                const phamVi = q.phamVi || (kieuYQ === 'doc_lap' ? 'cung_bai' : 'cung_dvkt');
                const curQLabel = q.label || `Câu ${qIdx + 1}`;
                const qMaxLvl = (q.subItems || []).some(s => s.level === 'vanDungCao')
                  ? 'vanDungCao'
                  : ((q.subItems || []).some(s => s.level === 'vanDung') ? 'vanDung' : 'hieu');

                if (nY === 1 || phamVi === 'cung_dvkt' || phamVi === 'cung_bai') {
                  const topicEntry = topicsForTL[qIdx % topicsForTL.length];
                  const dvsInTopic = candidateFlatTL.filter(d => d.ti === topicEntry.ti);
                  const bestDv = pickBestKhtnDvForTuLuan(dvsInTopic, candidateFlatTL, qMaxLvl);
                  if (bestDv) {
                    q.subItems.forEach((sub, sIdx) => {
                      const lvl = getKhtnLvl(sub);
                      assignSubItemToKhtnDv(bestDv, sub, lvl, `${curQLabel}${nY > 1 ? String.fromCharCode(97 + sIdx) : ''}`, q.id, curQLabel);
                    });
                  }
                } else if (phamVi === 'cac_dvkt_cung_chu_de' || phamVi === 'cac_bai_cung_chu_de') {
                  const topicGapMap = {};
                  candidateFlatTL.forEach(f => {
                    if (f.isTheoryOnly) return;
                    if (topicGapMap[f.ti] === undefined) topicGapMap[f.ti] = 0;
                    topicGapMap[f.ti] += (f.target - f.current);
                  });
                  let bestTi = topicsForTL[0]?.ti ?? 0;
                  let maxTGap = -Infinity;
                  Object.entries(topicGapMap).forEach(([ti, g]) => {
                    if (g > maxTGap) { maxTGap = g; bestTi = Number(ti); }
                  });
                  const dvsInTopic = candidateFlatTL.filter(d => d.ti === bestTi);
                  const usedDvIds = new Set();
                  q.subItems.forEach((sub, sIdx) => {
                    const lvl = getKhtnLvl(sub);
                    const notUsedInTopic = dvsInTopic.filter(d => !usedDvIds.has(d.di));
                    const chosenDv = pickBestKhtnDvForTuLuan(notUsedInTopic, candidateFlatTL, lvl);
                    if (chosenDv) {
                      usedDvIds.add(chosenDv.di);
                      assignSubItemToKhtnDv(chosenDv, sub, lvl, `${curQLabel}${String.fromCharCode(97 + sIdx)}`, q.id, curQLabel);
                    }
                  });
                } else if (phamVi === 'cac_chu_de_khac_nhau') {
                  q.subItems.forEach((sub, sIdx) => {
                    const lvl = getKhtnLvl(sub);
                    const topicEntry = topicsForTL[sIdx % topicsForTL.length];
                    const dvsInTopic = candidateFlatTL.filter(d => d.ti === topicEntry.ti);
                    const chosenDv = pickBestKhtnDvForTuLuan(dvsInTopic, candidateFlatTL, lvl);
                    if (chosenDv) {
                      assignSubItemToKhtnDv(chosenDv, sub, lvl, `${curQLabel}${String.fromCharCode(97 + sIdx)}`, q.id, curQLabel);
                    }
                  });
                }
              });
            } else {
              // Mặc định CV 4956: 3 câu TL (1 Hiểu 1đ, 1 VD 1đ, 1 VDC 1đ)
              if (hasBothPhases) {
                // CHẾ ĐỘ CUỐI KÌ 25-75: Toàn bộ 3 câu Tự luận dồn vào Nửa sau kì (kiến thức trọng tâm mới học)
                const poolSau = flatKHTN.filter(d => !d.dv.isNuaDauKi);
                const allSauTopics = topics
                  .map((t, ti) => ({
                    ti,
                    totalTiet: poolSau.filter(d => d.ti === ti).reduce((s, d) => s + d.soTiet, 0),
                    hasEligibleTL: poolSau.some(d => d.ti === ti && !d.isTheoryOnly)
                  }))
                  .filter(t => t.totalTiet > 0)
                  .sort((a, b) => b.totalTiet - a.totalTiet);
                const eligSauTopics = allSauTopics.filter(t => t.hasEligibleTL);
                const sauTopics = eligSauTopics.length > 0 ? eligSauTopics : allSauTopics;
                const topicsToUse = sauTopics.length > 0 ? sauTopics : topicsByTotalTiet;

                [
                  { level: 'hieu',       label: 'Câu 1' },
                  { level: 'vanDung',    label: 'Câu 2' },
                  { level: 'vanDungCao', label: 'Câu 3' }
                ].forEach(({ level, label }, qIdx) => {
                  const topicEntry = topicsToUse[qIdx % topicsToUse.length];
                  const dvsInTopic = topicEntry ? poolSau.filter(d => d.ti === topicEntry.ti) : [];
                  const bestDv = pickBestKhtnDvForTuLuan(dvsInTopic, poolSau, level);
                  if (bestDv) {
                    assignSubItemToKhtnDv(bestDv, { diem: 1.0 }, level, label, `tl_q${qIdx + 1}`, label);
                  }
                });
              } else {
                [
                  { level: 'hieu',       label: 'Câu 1' },
                  { level: 'vanDung',    label: 'Câu 2' },
                  { level: 'vanDungCao', label: 'Câu 3' }
                ].forEach(({ level, label }, qIdx) => {
                  const topicEntry = topicsByTotalTiet[qIdx % topicsByTotalTiet.length];
                  if (!topicEntry) return;
                  const dvsInTopic = flatKHTN.filter(d => d.ti === topicEntry.ti);
                  const bestDv = pickBestKhtnDvForTuLuan(dvsInTopic, flatKHTN, level);
                  if (bestDv) {
                    assignSubItemToKhtnDv(bestDv, { diem: 1.0 }, level, label, `tl_q${qIdx + 1}`, label);
                  }
                });
              }
            }

            // =====================================================================
            // [CƠ CHẾ 1] BƯỚC 2: PHÂN BỔ ĐÚNG/SAI (2.0đ = 2 CÂU) & TRẢ LỜI NGẮN (1.0đ)
            // - Đảm bảo phân tán chủ đề: Câu 1 và Câu 2 nằm ở 2 Chủ đề KHÁC NHAU (nếu >= 2 CĐ)
            // - Mỗi bài học nhận tối đa 1 câu Đúng/Sai (1.0đ)
            // - Ưu tiên bài có số tiết >= 2, không phải bài thuần Nhận biết (!isTheoryOnly), chưa có Tự luận (!hasTuLuan), chưa có Đúng/Sai (!hasDungSai)
            // - Hỗ trợ cấu hình dungSaiConfig tùy chỉnh nếu người dùng thiết lập
            // =====================================================================
            const existingDSConfig = state.dungSaiConfig;
            const hasCustomDS = existingDSConfig?.enabled && existingDSConfig?.questions?.length > 0;
            const usedTfTopics = new Set();

            const getTopicGapKHTN = (ti) => {
              return flatKHTN.filter(f => f.ti === ti).reduce((s, f) => s + (f.target - f.current), 0);
            };

            for (let q = 0; q < 2; q++) {
              const qNo = q + 1;
              const qCfg = hasCustomDS ? existingDSConfig.questions[q] : null;

              // 1. Xác định Chủ đề mục tiêu cho câu q
              let chosenTopicTi = -1;
              if (qCfg && qCfg.topicIndex !== null && qCfg.topicIndex !== undefined && qCfg.topicIndex >= 0 && qCfg.topicIndex < topics.length) {
                chosenTopicTi = Number(qCfg.topicIndex);
              } else {
                // Tự động phân tán: nếu có >= 2 chủ đề, ưu tiên chọn chủ đề CHƯA DÙNG cho câu kia
                const allTopicIndices = topics.map((_, ti) => ti);
                const phaseCandidateTopics = hasBothPhases
                  ? allTopicIndices.filter(ti => flatKHTN.some(f => f.ti === ti && !f.dv.isNuaDauKi))
                  : allTopicIndices;
                const nonTheoryTopics = phaseCandidateTopics.filter(ti => flatKHTN.some(f => f.ti === ti && !f.isTheoryOnly));
                const poolTopics = nonTheoryTopics.length > 0 ? nonTheoryTopics : (phaseCandidateTopics.length > 0 ? phaseCandidateTopics : allTopicIndices);

                const unusedTopics = poolTopics.filter(ti => !usedTfTopics.has(ti));
                const candidateTopics = (unusedTopics.length > 0 && poolTopics.length >= 2) ? unusedTopics : poolTopics;

                let maxTopicGapVal = -Infinity;
                candidateTopics.forEach(ti => {
                  const g = getTopicGapKHTN(ti);
                  if (g > maxTopicGapVal) {
                    maxTopicGapVal = g;
                    chosenTopicTi = ti;
                  }
                });
                if (chosenTopicTi === -1) chosenTopicTi = candidateTopics[0] ?? 0;
              }
              usedTfTopics.add(chosenTopicTi);

              // 2. Xác định phạm vi kiến thức của câu q
              const phamVi = qCfg?.phamVi || (state.config.groupTfByTopic ? 'cac_bai_cung_chu_de' : 'cung_bai');
              let topicDvsKHTN = flatKHTN.filter(f => f.ti === chosenTopicTi);
              if (hasBothPhases && topicDvsKHTN.some(f => !f.dv.isNuaDauKi)) {
                topicDvsKHTN = topicDvsKHTN.filter(f => !f.dv.isNuaDauKi);
              }

              if (phamVi === 'cung_bai' || phamVi === 'cung_dvkt') {
                // CẢ 4 Ý TRỌN VẸN TRONG 1 BÀI HỌC (Chuẩn ngữ cảnh GDPT 2018)
                let chosenDv = null;
                if (qCfg && qCfg.dvktIndex !== null && qCfg.dvktIndex !== undefined && qCfg.dvktIndex >= 0) {
                  chosenDv = topicDvsKHTN.find(f => f.di === Number(qCfg.dvktIndex)) || topicDvsKHTN[0];
                } else {
                  // Ưu tiên bài: Không phải thuần Nhận biết + Chưa có Tự luận + Chưa có Đúng/Sai + Số tiết >= 2 + Gap lớn nhất
                  const pool0 = topicDvsKHTN.filter(f => !f.isTheoryOnly && !f.hasTuLuan && !f.hasDungSai && f.soTiet >= 2);
                  const pool1 = topicDvsKHTN.filter(f => !f.isTheoryOnly && !f.hasTuLuan && !f.hasDungSai);
                  const pool2 = topicDvsKHTN.filter(f => !f.hasTuLuan && !f.hasDungSai && f.soTiet >= 2);
                  const pool3 = topicDvsKHTN.filter(f => !f.hasTuLuan && !f.hasDungSai);
                  const pool4 = topicDvsKHTN.filter(f => !f.isTheoryOnly && !f.hasDungSai);
                  const pool5 = topicDvsKHTN.filter(f => !f.hasDungSai);
                  const pool = pool0.length > 0 ? pool0 : pool1.length > 0 ? pool1 : pool2.length > 0 ? pool2 : pool3.length > 0 ? pool3 : pool4.length > 0 ? pool4 : pool5.length > 0 ? pool5 : topicDvsKHTN;
                  chosenDv = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                }

                if (chosenDv) {
                  chosenDv.dv.dungSai.biet += 2;
                  chosenDv.dv.dungSai.hieu += 1;
                  chosenDv.dv.dungSai.vanDung += 1;
                  chosenDv.current += 1.0;
                  chosenDv.hasDungSai = true;
                  if (!chosenDv.dv.dungSaiSubItems) chosenDv.dv.dungSaiSubItems = [];
                  chosenDv.dv.dungSaiSubItems.push(
                    { qNo, letter: 'a', lvl: 'biet', label: `II.${qNo}a`, code: 'NT1' },
                    { qNo, letter: 'b', lvl: 'biet', label: `II.${qNo}b`, code: 'NT1' },
                    { qNo, letter: 'c', lvl: 'hieu', label: `II.${qNo}c`, code: 'NT3' },
                    { qNo, letter: 'd', lvl: 'vanDung', label: `II.${qNo}d`, code: 'VD1' }
                  );
                }
              } else {
                // RẢI 4 Ý RA CÁC BÀI KHÁC NHAU TRONG CÙNG CHỦ ĐỀ
                const tfSubDefs = [
                  { lvl: 'biet', letter: 'a', code: 'NT1' },
                  { lvl: 'biet', letter: 'b', code: 'NT1' },
                  { lvl: 'hieu', letter: 'c', code: 'NT3' },
                  { lvl: 'vanDung', letter: 'd', code: 'VD1' }
                ];
                const usedInQuestion = new Set();
                tfSubDefs.forEach(subDef => {
                  const notUsed = topicDvsKHTN.filter(f => !usedInQuestion.has(f.di));
                  const levelFiltered = subDef.lvl === 'biet'
                    ? notUsed
                    : (notUsed.some(f => !f.isTheoryOnly) ? notUsed.filter(f => !f.isTheoryOnly) : notUsed);
                  const p1 = levelFiltered.filter(f => !f.hasTuLuan && !f.hasDungSai);
                  const p2 = levelFiltered.filter(f => !f.hasTuLuan);
                  const p3 = levelFiltered.length > 0 ? levelFiltered : topicDvsKHTN;
                  const pool = p1.length > 0 ? p1 : p2.length > 0 ? p2 : p3;
                  const chosen = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                  if (chosen) {
                    chosen.dv.dungSai[subDef.lvl]++;
                    chosen.current += 0.25;
                    chosen.hasDungSai = true;
                    usedInQuestion.add(chosen.di);
                    if (!chosen.dv.dungSaiSubItems) chosen.dv.dungSaiSubItems = [];
                    chosen.dv.dungSaiSubItems.push({
                      qNo,
                      letter: subDef.letter,
                      lvl: subDef.lvl,
                      label: `II.${qNo}${subDef.letter}`,
                      code: subDef.code
                    });
                  }
                });
              }
            }

            // =====================================================================
            // BƯỚC 3: PHÂN BỔ TRẢ LỜI NGẮN (1.0đ = 4 CÂU: 2 HIỂU, 2 VẬN DỤNG)
            // =====================================================================
            if (hasBothPhases) {
              // CHẾ ĐỘ CUỐI KÌ 25-75: Phân chia đều TLN:
              // Nửa đầu: 1 Hiểu (0.25đ) + 1 VD (0.25đ) = 0.50đ
              // Nửa sau: 1 Hiểu (0.25đ) + 1 VD (0.25đ) = 0.50đ
              const pickTln = (poolList, lvl) => {
                const nonTheory = poolList.filter(f => !f.isTheoryOnly);
                const basePool = nonTheory.length > 0 ? nonTheory : poolList;
                const lvlPool = (lvl === 'vanDung' && basePool.some(f => !f.isNoVanDung))
                  ? basePool.filter(f => !f.isNoVanDung)
                  : basePool;
                const notTL = lvlPool.filter(f => !f.hasTuLuan);
                const p = notTL.length > 0 ? notTL : lvlPool;
                const chosen = p.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (chosen) {
                  chosen.dv.traLoiNgan[lvl]++;
                  chosen.current += 0.25;
                }
              };

              const poolDau = flatKHTN.filter(f => f.dv.isNuaDauKi);
              const poolSau = flatKHTN.filter(f => !f.dv.isNuaDauKi);

              // 1 Hiểu + 1 VD cho Nửa đầu
              pickTln(poolDau.length > 0 ? poolDau : flatKHTN, 'hieu');
              pickTln(poolDau.length > 0 ? poolDau : flatKHTN, 'vanDung');

              // 1 Hiểu + 1 VD cho Nửa sau
              pickTln(poolSau.length > 0 ? poolSau : flatKHTN, 'hieu');
              pickTln(poolSau.length > 0 ? poolSau : flatKHTN, 'vanDung');
            } else {
              // Mặc định: 4 câu Trả lời ngắn (2 Hiểu, 2 VD, mỗi câu 0.25đ)
              ['hieu', 'hieu', 'vanDung', 'vanDung'].forEach(lvl => {
                const nonTheory = flatKHTN.filter(f => !f.isTheoryOnly);
                const basePool = nonTheory.length > 0 ? nonTheory : flatKHTN;
                const lvlPool = (lvl === 'vanDung' && basePool.some(f => !f.isNoVanDung))
                  ? basePool.filter(f => !f.isNoVanDung)
                  : basePool;
                const notTL = lvlPool.filter(f => !f.hasTuLuan);
                const pool = notTL.length > 0 ? notTL : lvlPool;
                const chosen = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (chosen) {
                  chosen.dv.traLoiNgan[lvl]++;
                  chosen.current += 0.25;
                }
              });
            }

            // =====================================================================
            // [CƠ CHẾ 1] BƯỚC 4: PHÂN BỔ NHIỀU LỰA CHỌN (4.0đ = 16 CÂU) ĐỂ "LẤP HỔNG"
            // 1. BẢO ĐẢM ĐỘ PHỦ 100%: Bài nào current === 0 (như Bài 1 - 1 tiết / Bài lý thuyết NB)
            //    BẮT BUỘC NHẬN NGAY 1 CÂU BIẾT (0.25đ)!
            // 2. Số câu Biết và Hiểu còn lại chia cho các bài thiếu điểm theo gap!
            // =====================================================================
            if (hasBothPhases) {
              // CHẾ ĐỘ CUỐI KÌ 25-75: CÂN BẰNG CHÍNH XÁC NỬA ĐẦU = 2.5đ (25%) & NỬA SAU = 7.5đ (75%)
              const curPtsDau = flatKHTN.filter(f => f.dv.isNuaDauKi).reduce((s, f) => s + f.current, 0);
              const remPtsDau = Math.max(0, Math.round((budgetDau - curPtsDau) * 100) / 100);
              const numNlcDau = Math.min(16, Math.max(0, Math.round(remPtsDau / 0.25)));
              const numNlcSau = Math.max(0, 16 - numNlcDau);

              // Chia tỉ lệ Biết và Hiểu giữa 2 giai đoạn (chuẩn toàn bài: 12 Biết, 4 Hiểu)
              let bietDau = Math.min(12, Math.max(0, Math.round(numNlcDau * 0.75)));
              let hieuDau = numNlcDau - bietDau;
              if (hieuDau > 4) { hieuDau = 4; bietDau = numNlcDau - 4; }
              if (bietDau > 12) { bietDau = 12; hieuDau = numNlcDau - 12; }
              let bietSau = 12 - bietDau;
              let hieuSau = 4 - hieuDau;

              const poolDau = flatKHTN.filter(f => f.dv.isNuaDauKi);
              const poolSau = flatKHTN.filter(f => !f.dv.isNuaDauKi);

              // 1. Phân bổ cho Nửa đầu kì:
              // 1a. Bảo đảm độ phủ 100% trong Nửa đầu: bài nào current === 0 nhận 1 câu Biết
              poolDau.forEach(f => {
                if (f.current === 0 && bietDau > 0) {
                  f.dv.nhieuLuaChon.biet++;
                  f.current += 0.25;
                  bietDau--;
                }
              });
              // 1b. Số câu Biết còn lại cho Nửa đầu
              while (bietDau > 0) {
                const notTL = poolDau.filter(f => !f.hasTuLuan);
                const p = notTL.length > 0 ? notTL : poolDau;
                const chosen = p.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (!chosen) break;
                chosen.dv.nhieuLuaChon.biet++;
                chosen.current += 0.25;
                bietDau--;
              }
              // 1c. Số câu Hiểu cho Nửa đầu (tránh bài chỉ Nhận biết isTheoryOnly)
              while (hieuDau > 0) {
                const nonTheoryCandidates = poolDau.filter(f => !f.isTheoryOnly && !f.hasTuLuan && f.soTiet >= 2);
                const fallbackNonTheory = poolDau.filter(f => !f.isTheoryOnly && !f.hasTuLuan);
                const candidates = nonTheoryCandidates.length > 0
                  ? nonTheoryCandidates
                  : (fallbackNonTheory.length > 0 ? fallbackNonTheory : poolDau.filter(f => !f.hasTuLuan && f.soTiet >= 2));
                const p = candidates.length > 0 ? candidates : poolDau;
                const chosen = p.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (!chosen) break;
                chosen.dv.nhieuLuaChon.hieu++;
                chosen.current += 0.25;
                hieuDau--;
              }

              // 2. Phân bổ cho Nửa sau kì:
              // 2a. Bảo đảm độ phủ 100% trong Nửa sau: bài nào current === 0 nhận 1 câu Biết
              poolSau.forEach(f => {
                if (f.current === 0 && bietSau > 0) {
                  f.dv.nhieuLuaChon.biet++;
                  f.current += 0.25;
                  bietSau--;
                }
              });
              // 2b. Số câu Biết còn lại cho Nửa sau
              while (bietSau > 0) {
                const notTL = poolSau.filter(f => !f.hasTuLuan);
                const p = notTL.length > 0 ? notTL : poolSau;
                const chosen = p.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (!chosen) break;
                chosen.dv.nhieuLuaChon.biet++;
                chosen.current += 0.25;
                bietSau--;
              }
              // 2c. Số câu Hiểu cho Nửa sau (tránh bài chỉ Nhận biết isTheoryOnly)
              while (hieuSau > 0) {
                const nonTheoryCandidates = poolSau.filter(f => !f.isTheoryOnly && !f.hasTuLuan && f.soTiet >= 2);
                const fallbackNonTheory = poolSau.filter(f => !f.isTheoryOnly && !f.hasTuLuan);
                const candidates = nonTheoryCandidates.length > 0
                  ? nonTheoryCandidates
                  : (fallbackNonTheory.length > 0 ? fallbackNonTheory : poolSau.filter(f => !f.hasTuLuan && f.soTiet >= 2));
                const p = candidates.length > 0 ? candidates : poolSau;
                const chosen = p.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (!chosen) break;
                chosen.dv.nhieuLuaChon.hieu++;
                chosen.current += 0.25;
                hieuSau--;
              }
            } else {
              let remainingBiet = 12;

              // 1. Quét bảo đảm: Bài nào chưa có điểm nào (current === 0) nhận ngay 1 câu Biết
              flatKHTN.forEach(f => {
                if (f.current === 0 && remainingBiet > 0) {
                  f.dv.nhieuLuaChon.biet = 1;
                  f.current += 0.25;
                  remainingBiet--;
                }
              });

              // 2. Phân phối số câu Biết còn lại cho các bài đang đói điểm nhất (gap > 0)
              while (remainingBiet > 0) {
                // Ưu tiên các bài chưa có Tự luận và đang có gap lớn nhất
                const notTL = flatKHTN.filter(f => !f.hasTuLuan);
                const pool = notTL.length > 0 ? notTL : flatKHTN;
                const chosen = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (!chosen) break;
                chosen.dv.nhieuLuaChon.biet++;
                chosen.current += 0.25;
                remainingBiet--;
              }

              // 3. Phân phối 4 câu Hiểu (1.0đ = 4 × 0.25đ):
              for (let i = 0; i < 4; i++) {
                // Ưu tiên các bài không phải thuần Nhận biết (!isTheoryOnly), có số tiết >= 2, chưa có Tự luận và đang có gap lớn nhất
                const nonTheoryCandidates = flatKHTN.filter(f => !f.isTheoryOnly && !f.hasTuLuan && f.soTiet >= 2);
                const fallbackNonTheory = flatKHTN.filter(f => !f.isTheoryOnly && !f.hasTuLuan);
                const candidates = nonTheoryCandidates.length > 0
                  ? nonTheoryCandidates
                  : (fallbackNonTheory.length > 0 ? fallbackNonTheory : flatKHTN.filter(f => !f.hasTuLuan && f.soTiet >= 2));
                const pool = candidates.length > 0 ? candidates : flatKHTN;
                const chosen = pool.slice().sort((a, b) => (b.target - b.current) - (a.target - a.current))[0];
                if (chosen) {
                  chosen.dv.nhieuLuaChon.hieu++;
                  chosen.current += 0.25;
                }
              }
            }

            // E. Gán nhãn câu hỏi (Labels) và ánh xạ mã năng lực chuẩn
            let p1Counter = 1;
            let p2ItemCounter = 0;
            let p3Counter = 1;
            let tlCounter = 1;

            allDvs.forEach(d => {
              const dv = d.dv;
              dv.indicatorMap = dv.indicatorMap || {};

              // Xác định mã năng lực chuẩn cho từng mức độ của ĐVKT này (DÙNG CHUNG CHO MỌI LOẠI CÂU HỎI CÙNG MỨC ĐỘ)
              const bietCode = suggestKhtnCode('biet', null, dv.noiDung, dv.yeuCauCanDat) || 'NT1';
              const hieuCode = suggestKhtnCode('hieu', null, dv.noiDung, dv.yeuCauCanDat) || 'NT3';
              const vdCode = suggestKhtnCode('vanDung', null, dv.noiDung, dv.yeuCauCanDat) || 'VD1';
              const vdcCode = 'VD2';

              for (let i = 0; i < (dv.nhieuLuaChon?.biet || 0); i++) {
                dv.indicatorMap[`nhieuLuaChon_biet_${i}`] = { code: bietCode, label: `I.${p1Counter++}` };
              }
              for (let i = 0; i < (dv.nhieuLuaChon?.hieu || 0); i++) {
                dv.indicatorMap[`nhieuLuaChon_hieu_${i}`] = { code: hieuCode, label: `I.${p1Counter++}` };
              }

              if (dv.dungSaiSubItems && dv.dungSaiSubItems.length > 0) {
                let dsBietIdx = 0, dsHieuIdx = 0, dsVdIdx = 0;
                dv.dungSaiSubItems.forEach(sub => {
                  if (sub.lvl === 'biet') {
                    dv.indicatorMap[`dungSai_biet_${dsBietIdx++}`] = { code: bietCode, label: sub.label || '' };
                  } else if (sub.lvl === 'hieu') {
                    dv.indicatorMap[`dungSai_hieu_${dsHieuIdx++}`] = { code: hieuCode, label: sub.label || '' };
                  } else if (sub.lvl === 'vanDung') {
                    dv.indicatorMap[`dungSai_vanDung_${dsVdIdx++}`] = { code: sub.code || vdCode, label: sub.label || '' };
                  }
                });
              } else {
                const totalDs = (Number(dv.dungSai?.biet) || 0) + (Number(dv.dungSai?.hieu) || 0) + (Number(dv.dungSai?.vanDung) || 0);
                if (totalDs > 0) {
                  const numCau = Math.max(1, Math.floor(totalDs / 4));
                  for (let c = 0; c < numCau; c++) {
                    const cauNo = Math.floor(p2ItemCounter / 4) + 1;
                    dv.indicatorMap[`dungSai_biet_${c * 2}`] = { code: bietCode, label: `II.${cauNo}a` };
                    dv.indicatorMap[`dungSai_biet_${c * 2 + 1}`] = { code: bietCode, label: `II.${cauNo}b` };
                    dv.indicatorMap[`dungSai_hieu_${c}`] = { code: hieuCode, label: `II.${cauNo}c` };
                    dv.indicatorMap[`dungSai_vanDung_${c}`] = { code: vdCode, label: `II.${cauNo}d` };
                    p2ItemCounter += 4;
                  }
                }
              }

              for (let i = 0; i < (dv.traLoiNgan?.hieu || 0); i++) {
                dv.indicatorMap[`traLoiNgan_hieu_${i}`] = { code: hieuCode, label: `III.${p3Counter++}` };
              }
              for (let i = 0; i < (dv.traLoiNgan?.vanDung || 0); i++) {
                dv.indicatorMap[`traLoiNgan_vanDung_${i}`] = { code: vdCode, label: `III.${p3Counter++}` };
              }

              // Gán indicatorMap cho Tự luận từ subItems (hỗ trợ nhiều ý, nhiều mức độ)
              let hieuIdx = 0, vdIdx = 0, vdcIdx = 0, bietIdx = 0;
              (dv.tuLuan?.subItems || []).forEach(sub => {
                const lvl = sub.level;
                const code = lvl === 'biet' ? bietCode : (lvl === 'hieu' ? hieuCode : (lvl === 'vanDung' ? vdCode : vdcCode));

                let key = '';
                if (lvl === 'biet') key = `tuLuan_biet_${bietIdx++}`;
                else if (lvl === 'hieu') key = `tuLuan_hieu_${hieuIdx++}`;
                else if (lvl === 'vanDung') key = `tuLuan_vanDung_${vdIdx++}`;
                else if (lvl === 'vanDungCao') key = `tuLuan_vanDungCao_${vdcIdx++}`;

                if (key) {
                  dv.indicatorMap[key] = { code, label: sub.label || `TL.${tlCounter++}` };
                }
              });
            });

            const finalTuLuanConfig = hasCustomTuLuan
              ? { ...existingTLConfig, enabled: true }
              : {
                  enabled: false,
                  questions: [
                    { id: 'tl_q1', label: 'Câu 1', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0, level: 'hieu' }] },
                    { id: 'tl_q2', label: 'Câu 2', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0, level: 'vanDung' }] },
                    { id: 'tl_q3', label: 'Câu 3', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0, level: 'vanDungCao' }] },
                  ]
                };

            return { matrix: topics, tuLuanConfig: finalTuLuanConfig };
          }
        }

        // ╔══════════════════════════════════════════════════════════════════════╗
        // ║  🔒 LOCKED — TOÁN KHÁNH HÒA (3-2-2-3 - GDPT 2018)                ║
        // ║  KHÔNG SỬA LOGIC NÀY nếu chưa chạy test: npm run test:autoFill   ║
        // ╠══════════════════════════════════════════════════════════════════════╣
        // ║  Phần I  (12 câu TN × 0.25đ = 3.0đ): 100% Nhận biết              ║
        // ║  Phần II (2 câu Đ/S × 4ý × 0.25đ = 2.0đ):                        ║
        // ║    Mỗi câu: 2B + 1H + 1VD (Tổng: 4B + 2H + 2VD)                  ║
        // ║    Câu 13 + Câu 14 (config qua DungSaiConfigModal)                 ║
        // ║  Phần III (4 câu TLN × 0.50đ = 2.0đ): 2H + 2VD (1.0đ Hiểu + 1.0đ VD)    ║
        // ║  Phần IV  (Tự luận = 3.0đ: 2 câu Hiểu [1.5đ] + 2 câu VD [1.5đ]):        ║
        // ║    Mặc định: Câu 19 (1.0đ H), Câu 20 (0.5đ H), Câu 21 (1.0đ VD), Câu 22 (0.5đ VD) ║
        // ║    Config qua TuLuanConfigModal (tuLuanConfig.questions)           ║
        // ║  TỔNG: 10.0đ (40% Biết - 30% Hiểu - 30% Vận dụng)                  ║
        // ╚══════════════════════════════════════════════════════════════════════╝
        if (state.examConfig.isCauTrucToan3223) {
          console.log('⚡ AutoFill: Cấu trúc Toán Khánh Hòa (3-2-2-3 - GDPT 2018)');
          const monHocToan = state.examHeader?.monHoc || 'Toán';
          const lopToan = state.examHeader?.lop || '';

          const topics = state.matrix.map(t => ({
            ...t,
            donViKienThuc: (t.donViKienThuc || []).map(dv => ({
              ...dv,
              nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
              dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              dungSaiSubItems: [],
              traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              tuLuan: { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] },
              indicatorMap: {},
            })),
          }));

          // Danh sách phẳng tất cả ĐVKT kèm vị trí ti, di và phân loại bài lý thuyết / Nhận biết
          const flatDvs = [];
          topics.forEach((t, ti) => {
            (t.donViKienThuc || []).forEach((dv, di) => {
              flatDvs.push({
                t: topics[ti],
                dv: topics[ti].donViKienThuc[di],
                soTiet: Number(dv.soTiet) || 1,
                ti,
                di,
                isTheoryOnly: isTheoryOrRecognitionOnlyLesson(dv, monHocToan, lopToan),
                isNoVanDung: isBasicTheoryNoVanDung(dv, monHocToan, lopToan),
                mach: detectToanMach(topics[ti]?.tenChuDe || '', dv.noiDung || ''),
              });
            });
          });

          // ─── P.I: 12 câu Biết (Nhiều lựa chọn) ───
          const soCauP1 = 12;
          const p1Counts = distributeLargestRemainder(soCauP1, flatDvs.map(f => f.soTiet));
          p1Counts.forEach((cnt, i) => { flatDvs[i].dv.nhieuLuaChon.biet += cnt; });

          let p1Counter = 1;
          flatDvs.forEach(f => {
            for (let i = 0; i < (f.dv.nhieuLuaChon?.biet || 0); i++) {
              f.dv.indicatorMap[`nhieuLuaChon_biet_${i}`] = { label: `Câu ${p1Counter++}`, code: 'NB' };
            }
          });

          // ─── P.II: 2 câu Đúng/Sai (2.0đ, mỗi câu 4 ý: 2B + 1H + 1VD) ───
          const dsCfg = state.dungSaiConfig;
          const hasCustomDS = Boolean(dsCfg?.enabled) && Array.isArray(dsCfg?.questions) && dsCfg.questions.length > 0;
          const usedDsTopics = new Set();

          for (let q = 0; q < 2; q++) {
            const qNo = 13 + q;
            const qCfg = hasCustomDS ? dsCfg.questions[q] : null;
            const qLabel = qCfg?.label || `Câu ${qNo}`;

            // 1. Xác định Chủ đề cho câu q
            let chosenTi = -1;
            if (qCfg && qCfg.topicIndex !== null && qCfg.topicIndex !== undefined && qCfg.topicIndex >= 0 && qCfg.topicIndex < topics.length) {
              chosenTi = Number(qCfg.topicIndex);
            } else {
              // Ưu tiên chọn chủ đề chưa dùng nếu có >= 2 chủ đề (ưu tiên chủ đề có bài không thuần Nhận biết)
              const allTopicIndices = topics.map((_, ti) => ti);
              const nonTheoryTopics = allTopicIndices.filter(ti => flatDvs.some(f => f.ti === ti && !f.isTheoryOnly));
              const baseTopics = nonTheoryTopics.length > 0 ? nonTheoryTopics : allTopicIndices;
              const unusedTopics = baseTopics.filter(ti => !usedDsTopics.has(ti));
              const candTopics = (unusedTopics.length > 0 && baseTopics.length >= 2) ? unusedTopics : baseTopics;
              let maxTiet = -1;
              candTopics.forEach(ti => {
                const totalT = (topics[ti].donViKienThuc || []).reduce((s, dv) => s + (Number(dv.soTiet) || 1), 0);
                if (totalT > maxTiet) {
                  maxTiet = totalT;
                  chosenTi = ti;
                }
              });
              if (chosenTi === -1) chosenTi = 0;
            }
            usedDsTopics.add(chosenTi);

            // 2. Phân bổ vào ĐVKT theo phamVi
            const phamVi = qCfg?.phamVi || 'cung_bai';
            const topicDvs = topics[chosenTi]?.donViKienThuc || [];

            if (phamVi === 'cung_bai' || topicDvs.length <= 1) {
              let chosenDv = null;
              if (qCfg && qCfg.dvktIndex !== null && qCfg.dvktIndex !== undefined && topicDvs[qCfg.dvktIndex]) {
                chosenDv = topicDvs[qCfg.dvktIndex];
              } else {
                // Ưu tiên bài không thuần Nhận biết, chưa có DS, có số tiết lớn nhất
                const nonTheoryNoDS = topicDvs.filter(dv => !isTheoryOrRecognitionOnlyLesson(dv, monHocToan, lopToan) && (dv.dungSaiSubItems || []).length === 0);
                const poolNoDS = nonTheoryNoDS.length > 0 ? nonTheoryNoDS : topicDvs.filter(dv => (dv.dungSaiSubItems || []).length === 0);
                const pool = poolNoDS.length > 0 ? poolNoDS : topicDvs;
                chosenDv = pool.slice().sort((a, b) => (Number(b.soTiet) || 1) - (Number(a.soTiet) || 1))[0] || topicDvs[0];
              }

              if (chosenDv) {
                const bStart = chosenDv.dungSai.biet;
                const hStart = chosenDv.dungSai.hieu;
                const vdStart = chosenDv.dungSai.vanDung;

                chosenDv.dungSai.biet += 2;
                chosenDv.dungSai.hieu += 1;
                chosenDv.dungSai.vanDung += 1;
                if (!Array.isArray(chosenDv.dungSaiSubItems)) chosenDv.dungSaiSubItems = [];
                chosenDv.dungSaiSubItems.push(
                  { level: 'biet', diem: 0.25, label: `${qLabel}a` },
                  { level: 'biet', diem: 0.25, label: `${qLabel}b` },
                  { level: 'hieu', diem: 0.25, label: `${qLabel}c` },
                  { level: 'vanDung', diem: 0.25, label: `${qLabel}d` }
                );
                chosenDv.indicatorMap[`dungSai_biet_${bStart}`] = { label: `${qLabel}a`, code: 'NB' };
                chosenDv.indicatorMap[`dungSai_biet_${bStart + 1}`] = { label: `${qLabel}b`, code: 'NB' };
                chosenDv.indicatorMap[`dungSai_hieu_${hStart}`] = { label: `${qLabel}c`, code: 'TH' };
                chosenDv.indicatorMap[`dungSai_vanDung_${vdStart}`] = { label: `${qLabel}d`, code: 'VD' };
              }
            } else {
              // Rải các ý trong cùng chủ đề
              const tfSubDefs = [
                { lvl: 'biet', letter: 'a', code: 'NB' },
                { lvl: 'biet', letter: 'b', code: 'NB' },
                { lvl: 'hieu', letter: 'c', code: 'TH' },
                { lvl: 'vanDung', letter: 'd', code: 'VD' }
              ];
              const usedInQ = new Set();
              tfSubDefs.forEach(subDef => {
                const notUsed = topicDvs.filter((_, di) => !usedInQ.has(di));
                const levelFiltered = subDef.lvl === 'biet'
                  ? notUsed
                  : (notUsed.some(dv => !isTheoryOrRecognitionOnlyLesson(dv, monHocToan, lopToan))
                      ? notUsed.filter(dv => !isTheoryOrRecognitionOnlyLesson(dv, monHocToan, lopToan))
                      : notUsed);
                const poolNoDS = levelFiltered.filter(dv => (dv.dungSaiSubItems || []).length === 0);
                const pool = poolNoDS.length > 0 ? poolNoDS : (levelFiltered.length > 0 ? levelFiltered : topicDvs);
                const chosenDv = pool.slice().sort((a, b) => (Number(b.soTiet) || 1) - (Number(a.soTiet) || 1))[0] || topicDvs[0];
                if (chosenDv) {
                  const dIdx = topicDvs.indexOf(chosenDv);
                  if (dIdx >= 0) usedInQ.add(dIdx);
                  const curCount = chosenDv.dungSai[subDef.lvl];
                  chosenDv.dungSai[subDef.lvl] += 1;
                  if (!Array.isArray(chosenDv.dungSaiSubItems)) chosenDv.dungSaiSubItems = [];
                  chosenDv.dungSaiSubItems.push({
                    level: subDef.lvl,
                    diem: 0.25,
                    label: `${qLabel}${subDef.letter}`
                  });
                  chosenDv.indicatorMap[`dungSai_${subDef.lvl}_${curCount}`] = {
                    label: `${qLabel}${subDef.letter}`,
                    code: subDef.code
                  };
                }
              });
            }
          }

          // ─── P.III: 4 câu Trả lời ngắn (2H + 2VD) × 0,50đ = 2,0đ ───
          // 2 câu Thông hiểu (1,0đ) + 2 câu Vận dụng (1,0đ) — Tránh bài chỉ Nhận biết (isTheoryOnly)
          const soCauP3 = 4;
          const nonTheoryP3 = flatDvs.filter(f => !f.isTheoryOnly);
          const basePoolP3 = nonTheoryP3.length > 0 ? nonTheoryP3 : flatDvs;
          const sortedByTiet = [...basePoolP3].sort((a, b) => b.soTiet - a.soTiet);
          let hieuP3Left = 2, vdP3Left = 2;
          sortedByTiet.forEach(f => {
            if (hieuP3Left > 0) { f.dv.traLoiNgan.hieu += 1; hieuP3Left--; }
            else if (vdP3Left > 0 && (!f.isNoVanDung || !sortedByTiet.some(x => !x.isNoVanDung))) {
              f.dv.traLoiNgan.vanDung += 1;
              vdP3Left--;
            }
          });
          if (hieuP3Left > 0 || vdP3Left > 0) {
            sortedByTiet.forEach(f => {
              if (hieuP3Left > 0) { f.dv.traLoiNgan.hieu += 1; hieuP3Left--; }
              else if (vdP3Left > 0) { f.dv.traLoiNgan.vanDung += 1; vdP3Left--; }
            });
          }

          let p3Counter = 15;
          flatDvs.forEach(f => {
            for (let i = 0; i < (f.dv.traLoiNgan?.hieu || 0); i++) {
              f.dv.indicatorMap[`traLoiNgan_hieu_${i}`] = { label: `Câu ${p3Counter++}`, code: 'TH' };
            }
            for (let i = 0; i < (f.dv.traLoiNgan?.vanDung || 0); i++) {
              f.dv.indicatorMap[`traLoiNgan_vanDung_${i}`] = { label: `Câu ${p3Counter++}`, code: 'VD' };
            }
          });

          // ─── P.IV: Tự luận (3.0đ): 2 câu Thông hiểu (1,5đ) + 2 câu Vận dụng (1,5đ) ───
          // Tổng Thông hiểu toàn đề = 0,5đ (P.II) + 1,0đ (P.III) + 1,5đ (P.IV) = 3,0đ (30%)
          // Tổng Vận dụng toàn đề = 0,5đ (P.II) + 1,0đ (P.III) + 1,5đ (P.IV) = 3,0đ (30%)
          const tlCfg = state.tuLuanConfig;
          const hasCustomTL = Boolean(tlCfg?.enabled) && Array.isArray(tlCfg?.questions) && tlCfg.questions.length > 0 && tlCfg.questions.some(q => q.subItems && q.subItems.length > 0);

          let tlQuestionsToAssign = [];
          if (hasCustomTL) {
            tlQuestionsToAssign = tlCfg.questions;
          } else {
            tlQuestionsToAssign = [
              { id: 'tl_q1', label: 'Câu 19', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 1.0, level: 'hieu' }] },
              { id: 'tl_q2', label: 'Câu 20', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'hieu' }] },
              { id: 'tl_q3', label: 'Câu 21', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 1.0, level: 'vanDung' }] },
              { id: 'tl_q4', label: 'Câu 22', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'vanDung' }] },
            ];
          }

          // Xếp hạng chủ đề theo tổng tiết giảm dần (loại trừ chủ đề chỉ toàn bài Nhận biết)
          const allTopicsRankedTL = topics
            .map((t, ti) => ({
              ti,
              t,
              totalTiet: (t.donViKienThuc || []).reduce((s, dv) => s + (Number(dv.soTiet) || 1), 0),
              hasEligibleTL: flatDvs.some(f => f.ti === ti && !f.isTheoryOnly),
            }))
            .sort((a, b) => b.totalTiet - a.totalTiet);
          const eligTopicsRankedTL = allTopicsRankedTL.filter(x => x.hasEligibleTL);
          const topicsRankedTL = eligTopicsRankedTL.length > 0 ? eligTopicsRankedTL : allTopicsRankedTL;

          // Helper chọn ĐVKT tối ưu cho Tự luận Toán (loại bỏ bài lý thuyết chỉ Nhận biết & bài 1 tiết khi có bài >= 2 tiết)
          const pickBestToanDvForTL = (dvsInTopic, allPool, targetLevel = 'hieu', reqKienThuc = '', usedDvKeySet = null) => {
            const filterUsed = (list) => {
              if (!usedDvKeySet) return list;
              const notUsed = list.filter(f => !usedDvKeySet.has(`${f.ti}_${f.di}`));
              return notUsed.length > 0 ? notUsed : list;
            };

            let eligTopic = filterUsed(dvsInTopic || []).filter(f => !f.isTheoryOnly);
            let eligAll = filterUsed(allPool || []).filter(f => !f.isTheoryOnly);

            if (targetLevel === 'vanDung' || targetLevel === 'vanDungCao') {
              if (eligTopic.some(f => !f.isNoVanDung)) {
                eligTopic = eligTopic.filter(f => !f.isNoVanDung);
              } else if (eligAll.some(f => !f.isNoVanDung)) {
                eligTopic = [];
              }
              if (eligAll.some(f => !f.isNoVanDung)) {
                eligAll = eligAll.filter(f => !f.isNoVanDung);
              }
            }

            if (eligAll.some(f => f.soTiet >= 2)) {
              eligTopic = eligTopic.filter(f => f.soTiet >= 2);
              eligAll = eligAll.filter(f => f.soTiet >= 2);
            }

            if (reqKienThuc === 'hinh_hoc' && eligAll.some(f => f.mach === 'hinh_hoc')) {
              eligTopic = eligTopic.filter(f => f.mach === 'hinh_hoc');
              eligAll = eligAll.filter(f => f.mach === 'hinh_hoc');
            } else if (reqKienThuc === 'dai_so' && eligAll.some(f => f.mach === 'dai_so')) {
              eligTopic = eligTopic.filter(f => f.mach === 'dai_so');
              eligAll = eligAll.filter(f => f.mach === 'dai_so');
            } else if (targetLevel === 'vanDungCao' && eligAll.some(f => f.mach !== 'thong_ke')) {
              eligTopic = eligTopic.filter(f => f.mach !== 'thong_ke');
              eligAll = eligAll.filter(f => f.mach !== 'thong_ke');
            }

            const unassignedTopic = eligTopic.filter(f => (f.dv.tuLuan?.subItems || []).length === 0);
            const unassignedAll = eligAll.filter(f => (f.dv.tuLuan?.subItems || []).length === 0);

            const chosenPool = unassignedTopic.length > 0
              ? unassignedTopic
              : (unassignedAll.length > 0
                  ? unassignedAll
                  : (eligTopic.length > 0 ? eligTopic : (eligAll.length > 0 ? eligAll : (dvsInTopic?.length > 0 ? dvsInTopic : allPool))));

            return chosenPool.slice().sort((a, b) => {
              const lenA = (a.dv.tuLuan?.subItems || []).length;
              const lenB = (b.dv.tuLuan?.subItems || []).length;
              if (lenA !== lenB) return lenA - lenB;
              if (a.isNoVanDung !== b.isNoVanDung) return a.isNoVanDung ? 1 : -1;
              const tierA = getTuLuanSuitabilityTier(a.dv, targetLevel, monHocToan, lopToan, a.t?.tenChuDe, reqKienThuc);
              const tierB = getTuLuanSuitabilityTier(b.dv, targetLevel, monHocToan, lopToan, b.t?.tenChuDe, reqKienThuc);
              if (Math.abs(tierB - tierA) >= 40) return tierB - tierA;
              if (b.soTiet !== a.soTiet) return b.soTiet - a.soTiet;
              return tierB - tierA;
            })[0] || allPool[0];
          };

          const assignSubItemToTargetDv = (targetDv, subItem, lvl, label, qId, qLabel) => {
            if (!Array.isArray(targetDv.tuLuan.subItems)) {
              targetDv.tuLuan.subItems = [];
            }
            targetDv.tuLuan.subItems.push({
              id: `tl_${lvl}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
              y: '',
              diem: Math.round((Number(subItem.diem) || 1.0) * 100) / 100,
              level: lvl,
              label,
              qId,
              qLabel
            });
          };

          tlQuestionsToAssign.forEach((q, qIdx) => {
            const nY = q.subItems?.length || 1;
            const curQLabel = q.label || `Câu ${19 + qIdx}`;
            const kieuYQ = q.kieuY || 'doc_lap';
            const phamVi = q.phamVi || (kieuYQ === 'doc_lap' ? 'cac_chu_de_khac_nhau' : 'cung_dvkt');
            const reqKienThuc = q.kienThuc || '';
            const qMaxLvl = (q.subItems || []).some(s => s.level === 'vanDungCao')
              ? 'vanDungCao'
              : ((q.subItems || []).some(s => s.level === 'vanDung') ? 'vanDung' : 'hieu');

            if (nY === 1 || phamVi === 'cung_dvkt' || phamVi === 'cung_bai') {
              // Cả câu nằm trong 1 ĐVKT
              const topicEntry = topicsRankedTL[qIdx % topicsRankedTL.length];
              const dvsInTopic = flatDvs.filter(f => f.ti === topicEntry.ti);
              const bestF = pickBestToanDvForTL(dvsInTopic, flatDvs, qMaxLvl, reqKienThuc);
              const bestDv = bestF?.dv || flatDvs[0].dv;

              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || (sIdx === 0 ? 'hieu' : 'vanDung');
                const label = nY > 1 ? `${curQLabel}${String.fromCharCode(97 + sIdx)}` : curQLabel;
                assignSubItemToTargetDv(bestDv, sub, lvl, label, q.id, curQLabel);
              });
            } else if (phamVi === 'cac_dvkt_cung_chu_de' || phamVi === 'cac_bai_cung_chu_de') {
              // Rải các ý trong cùng 1 chủ đề
              const topicEntry = topicsRankedTL[qIdx % topicsRankedTL.length];
              const dvsInTopic = flatDvs.filter(f => f.ti === topicEntry.ti);
              const usedDvKeys = new Set();

              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || (sIdx === 0 ? 'hieu' : 'vanDung');
                const bestF = pickBestToanDvForTL(dvsInTopic, flatDvs, lvl, reqKienThuc, usedDvKeys);
                if (bestF) {
                  usedDvKeys.add(`${bestF.ti}_${bestF.di}`);
                  const label = `${curQLabel}${String.fromCharCode(97 + sIdx)}`;
                  assignSubItemToTargetDv(bestF.dv, sub, lvl, label, q.id, curQLabel);
                }
              });
            } else {
              // phamVi === 'cac_chu_de_khac_nhau'
              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || (sIdx === 0 ? 'hieu' : 'vanDung');
                const topicEntry = topicsRankedTL[(qIdx + sIdx) % topicsRankedTL.length];
                const dvsInTopic = flatDvs.filter(f => f.ti === topicEntry.ti);
                const bestF = pickBestToanDvForTL(dvsInTopic, flatDvs, lvl, reqKienThuc);
                const bestDv = bestF?.dv || flatDvs[0].dv;

                const label = nY > 1 ? `${curQLabel}${String.fromCharCode(97 + sIdx)}` : curQLabel;
                assignSubItemToTargetDv(bestDv, sub, lvl, label, q.id, curQLabel);
              });
            }
          });

          // Đồng bộ toàn bộ các trường đếm, điểm và indicatorMap của tuLuan cho tất cả ĐVKT
          topics.forEach(t => {
            (t.donViKienThuc || []).forEach(dv => {
              if (Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
                dv.tuLuan.biet = dv.tuLuan.subItems.filter(s => s.level === 'biet').length;
                dv.tuLuan.hieu = dv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
                dv.tuLuan.vanDung = dv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
                dv.tuLuan.vanDungCao = dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').length;
                dv.tuLuan.diemBiet = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'biet').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemHieu = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'hieu').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemVanDung = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemVanDungCao = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;

                const lvlCounters = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
                dv.tuLuan.subItems.forEach(sub => {
                  const lvl = sub.level || 'vanDung';
                  const cIdx = lvlCounters[lvl]++;
                  const code = lvl === 'biet' ? 'NB' : (lvl === 'hieu' ? 'TH' : (lvl === 'vanDungCao' ? 'VDC' : 'VD'));
                  dv.indicatorMap[`tuLuan_${lvl}_${cIdx}`] = {
                    label: sub.label,
                    code
                  };
                });
              }
            });
          });

          // Tạo finalTuLuanConfig chuẩn Toán Khánh Hòa (3-2-2-3): Giữ enabled: true nếu có custom
          const finalTuLuanConfig3223 = hasCustomTL
            ? { ...tlCfg, enabled: true }
            : {
                enabled: false,
                questions: [
                  { id: 'tl_q1', label: 'Câu 19', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 1.0, level: 'hieu' }] },
                  { id: 'tl_q2', label: 'Câu 20', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'hieu' }] },
                  { id: 'tl_q3', label: 'Câu 21', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 1.0, level: 'vanDung' }] },
                  { id: 'tl_q4', label: 'Câu 22', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'vanDung' }] },
                ],
              };

          const finalDungSaiConfig3223 = hasCustomDS
            ? { ...dsCfg, enabled: true }
            : (state.dungSaiConfig || {
                enabled: false,
                mode: 'phan_tan_chu_de',
                questions: [
                  { id: 'ds_q1', label: 'Câu 13', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
                  { id: 'ds_q2', label: 'Câu 14', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
                ]
              });

          console.log(`✅ Toán Khánh Hòa (3-2-2-3): P.I=${soCauP1}B, P.II=2câu DS (custom=${hasCustomDS}), P.III=${soCauP3}câu(2H+2VD), P.IV=TL(2H:1.5đ+2VD:1.5đ, custom=${hasCustomTL})`);
          return { matrix: topics, tuLuanConfig: finalTuLuanConfig3223, dungSaiConfig: finalDungSaiConfig3223 };
        }

        // ╔══════════════════════════════════════════════════════════════════════╗
        // ║  CẤU TRÚC TOÁN 8 (50% TRẮC NGHIỆM — 50% TỰ LUẬN)                     ║
        // ║  Phần I   (NLC = 3.0đ): 12 câu x 0.25đ (10 Biết [2.5đ] + 2 Hiểu [0.5đ])║
        // ║  Phần II  (ĐS  = 1.0đ): 1 câu = 4 ý x 0.25đ (2 Biết + 1 Hiểu + 1 VD)║
        // ║  Phần III (TLN = 1.0đ): 4 câu x 0.25đ (3 Hiểu [0.75đ] + 1 VD [0.25đ])║
        // ║  Phần IV  (TL  = 5.0đ): 5 câu x 2 ý a, b x 0.5đ = 10 ý                ║
        // ║    5 ý Hiểu (2.5đ) + 3 ý VD (1.5đ) + 2 ý VDC (1.0đ)                   ║
        // ║  TỔNG: 10.0đ (30% Biết - 40% Hiểu - 20% Vận dụng - 10% Vận dụng cao) ║
        // ╚══════════════════════════════════════════════════════════════════════╝
        if (state.examConfig.isCauTrucToan8_5050) {
          console.log('⚡ AutoFill: Cấu trúc Toán 8 (50% TN - 50% TL)');
          const monHocToan8 = state.examHeader?.monHoc || 'Toán';
          const lopToan8 = state.examHeader?.lop || 8;

          const topics = state.matrix.map(t => ({
            ...t,
            donViKienThuc: (t.donViKienThuc || []).map(dv => ({
              ...dv,
              nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
              dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              dungSaiSubItems: [],
              traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              tuLuan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, diemVanDungCao: 0, subItems: [] },
              indicatorMap: {},
            })),
          }));

          // Danh sách phẳng tất cả ĐVKT kèm vị trí ti, di và phân loại bài lý thuyết / Nhận biết
          const flatDvs = [];
          topics.forEach((t, ti) => {
            (t.donViKienThuc || []).forEach((dv, di) => {
              flatDvs.push({
                t: topics[ti],
                dv: topics[ti].donViKienThuc[di],
                soTiet: Number(dv.soTiet) || 1,
                ti,
                di,
                isTheoryOnly: isTheoryOrRecognitionOnlyLesson(dv, monHocToan8, lopToan8),
                isNoVanDung: isBasicTheoryNoVanDung(dv, monHocToan8, lopToan8),
                mach: detectToanMach(topics[ti]?.tenChuDe || '', dv.noiDung || ''),
              });
            });
          });

          if (flatDvs.length === 0) return { matrix: topics };

          // ─── P.I: 12 câu Nhiều lựa chọn (10 Biết + 2 Hiểu) = 3,0đ ───
          // 1. Phân bổ 10 câu Biết
          const p1BietCounts = distributeLargestRemainder(10, flatDvs.map(f => f.soTiet));
          p1BietCounts.forEach((cnt, i) => { flatDvs[i].dv.nhieuLuaChon.biet += cnt; });

          // 2. Phân bổ 2 câu Hiểu vào 2 ĐVKT có số tiết lớn nhất (ưu tiên bài không thuần Nhận biết)
          const sortedByTietAll = [...flatDvs].sort((a, b) => b.soTiet - a.soTiet);
          const sortedNonTheory = sortedByTietAll.filter(f => !f.isTheoryOnly);
          const sortedByTiet = sortedNonTheory.length > 0 ? sortedNonTheory : sortedByTietAll;
          let hieuP1Left = 2;
          for (let f of sortedByTiet) {
            if (hieuP1Left <= 0) break;
            f.dv.nhieuLuaChon.hieu += 1;
            hieuP1Left--;
          }
          if (hieuP1Left > 0) {
            for (let f of sortedByTietAll) {
              if (hieuP1Left <= 0) break;
              f.dv.nhieuLuaChon.hieu += 1;
              hieuP1Left--;
            }
          }

          // Gán indicatorMap cho P.I: Câu 1 đến Câu 12
          let p1Counter = 1;
          flatDvs.forEach(f => {
            for (let i = 0; i < (f.dv.nhieuLuaChon?.biet || 0); i++) {
              f.dv.indicatorMap[`nhieuLuaChon_biet_${i}`] = { label: `Câu ${p1Counter++}`, code: 'NB' };
            }
            for (let i = 0; i < (f.dv.nhieuLuaChon?.hieu || 0); i++) {
              f.dv.indicatorMap[`nhieuLuaChon_hieu_${i}`] = { label: `Câu ${p1Counter++}`, code: 'TH' };
            }
          });

          // ─── P.II: 1 câu Đúng/Sai (1.0đ, gồm 4 lệnh hỏi: 2 Biết + 1 Hiểu + 1 Vận dụng) ───
          const dsCfg = state.dungSaiConfig;
          const hasCustomDS = Boolean(dsCfg?.enabled) && Array.isArray(dsCfg?.questions) && dsCfg.questions.length > 0;
          const qCfg = hasCustomDS ? dsCfg.questions[0] : null;
          const qLabel = qCfg?.label || 'Câu 13';

          let chosenDv = null;
          if (qCfg && qCfg.topicIndex !== null && qCfg.topicIndex !== undefined && topics[qCfg.topicIndex]) {
            const topicDvs = topics[Number(qCfg.topicIndex)]?.donViKienThuc || [];
            if (qCfg.dvktIndex !== null && qCfg.dvktIndex !== undefined && topicDvs[qCfg.dvktIndex]) {
              chosenDv = topicDvs[qCfg.dvktIndex];
            } else {
              const nonTheoryInTopic = topicDvs.filter(dv => !isTheoryOrRecognitionOnlyLesson(dv, monHocToan8, lopToan8));
              chosenDv = (nonTheoryInTopic.length > 0 ? nonTheoryInTopic[0] : topicDvs[0]) || flatDvs[0].dv;
            }
          } else {
            const vdCapableSorted = sortedByTiet.filter(f => !f.isNoVanDung);
            chosenDv = (vdCapableSorted.length > 0 ? vdCapableSorted[0]?.dv : sortedByTiet[0]?.dv) || flatDvs[0].dv;
          }

          if (chosenDv) {
            const bStart = chosenDv.dungSai.biet;
            const hStart = chosenDv.dungSai.hieu;
            const vdStart = chosenDv.dungSai.vanDung;

            chosenDv.dungSai.biet += 2;
            chosenDv.dungSai.hieu += 1;
            chosenDv.dungSai.vanDung += 1;
            if (!Array.isArray(chosenDv.dungSaiSubItems)) chosenDv.dungSaiSubItems = [];
            chosenDv.dungSaiSubItems.push(
              { level: 'biet', diem: 0.25, label: `${qLabel}a` },
              { level: 'biet', diem: 0.25, label: `${qLabel}b` },
              { level: 'hieu', diem: 0.25, label: `${qLabel}c` },
              { level: 'vanDung', diem: 0.25, label: `${qLabel}d` }
            );
            chosenDv.indicatorMap[`dungSai_biet_${bStart}`] = { label: `${qLabel}a`, code: 'NB' };
            chosenDv.indicatorMap[`dungSai_biet_${bStart + 1}`] = { label: `${qLabel}b`, code: 'NB' };
            chosenDv.indicatorMap[`dungSai_hieu_${hStart}`] = { label: `${qLabel}c`, code: 'TH' };
            chosenDv.indicatorMap[`dungSai_vanDung_${vdStart}`] = { label: `${qLabel}d`, code: 'VD' };
          }

          // ─── P.III: 4 câu Trả lời ngắn (3 Hiểu + 1 Vận dụng) = 1,0đ ───
          // Mỗi câu 0,25đ. Đánh số: Câu 14, 15, 16, 17.
          let tlnHieuLeft = 3;
          let tlnVdLeft = 1;
          const candidateDvsForTLN = sortedByTiet.filter(f => f.dv !== chosenDv);
          const tlnPool = candidateDvsForTLN.length >= 4 ? candidateDvsForTLN : sortedByTiet;

          tlnPool.forEach(f => {
            if (tlnHieuLeft > 0) {
              f.dv.traLoiNgan.hieu += 1;
              tlnHieuLeft--;
            } else if (tlnVdLeft > 0 && (!f.isNoVanDung || !tlnPool.some(x => !x.isNoVanDung))) {
              f.dv.traLoiNgan.vanDung += 1;
              tlnVdLeft--;
            }
          });
          if (tlnHieuLeft > 0 || tlnVdLeft > 0) {
            sortedByTiet.forEach(f => {
              if (tlnHieuLeft > 0) { f.dv.traLoiNgan.hieu += 1; tlnHieuLeft--; }
              else if (tlnVdLeft > 0) { f.dv.traLoiNgan.vanDung += 1; tlnVdLeft--; }
            });
          }

          let p3Counter = 14;
          flatDvs.forEach(f => {
            for (let i = 0; i < (f.dv.traLoiNgan?.hieu || 0); i++) {
              f.dv.indicatorMap[`traLoiNgan_hieu_${i}`] = { label: `Câu ${p3Counter++}`, code: 'TH' };
            }
            for (let i = 0; i < (f.dv.traLoiNgan?.vanDung || 0); i++) {
              f.dv.indicatorMap[`traLoiNgan_vanDung_${i}`] = { label: `Câu ${p3Counter++}`, code: 'VD' };
            }
          });

          // ─── P.IV: Tự luận (5 câu = 10 ý = 5,0đ: 5 Hiểu [2.5đ] + 3 VD [1.5đ] + 2 VDC [1.0đ]) ───
          // Mỗi câu 2 ý a, b (mỗi ý 0,5đ). Đánh số: Câu 18, 19, 20, 21, 22.
          // Tuyệt đối không gán câu Tự luận vào các bài chỉ lý thuyết / chỉ ở mức Nhận biết!
          const tlCfg = state.tuLuanConfig;
          const hasCustomTL = Boolean(tlCfg?.enabled) && Array.isArray(tlCfg?.questions) && tlCfg.questions.length > 0 && tlCfg.questions.some(q => q.subItems && q.subItems.length > 0);

          let tlQuestionsToAssign = [];
          if (hasCustomTL) {
            tlQuestionsToAssign = tlCfg.questions;
          } else {
            tlQuestionsToAssign = [
              { id: 'tl_q1', label: 'Câu 18', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
              { id: 'tl_q2', label: 'Câu 19', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
              { id: 'tl_q3', label: 'Câu 20', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'vanDung' }] },
              { id: 'tl_q4', label: 'Câu 21', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'vanDung' }, { diem: 0.5, level: 'vanDung' }] },
              { id: 'tl_q5', label: 'Câu 22', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                subItems: [{ diem: 0.5, level: 'vanDungCao' }, { diem: 0.5, level: 'vanDungCao' }] },
            ];
          }

          const allTopicsRankedTL = topics
            .map((t, ti) => ({
              ti,
              t,
              totalTiet: (t.donViKienThuc || []).reduce((s, dv) => s + (Number(dv.soTiet) || 1), 0),
              hasEligibleTL: flatDvs.some(f => f.ti === ti && !f.isTheoryOnly),
            }))
            .sort((a, b) => b.totalTiet - a.totalTiet);
          const eligTopicsRankedTL = allTopicsRankedTL.filter(x => x.hasEligibleTL);
          const topicsRankedTL = eligTopicsRankedTL.length > 0 ? eligTopicsRankedTL : allTopicsRankedTL;

          // Helper chọn ĐVKT tối ưu cho Tự luận Toán 8 (50-50):
          // 1. Loại bỏ các bài chỉ lý thuyết / chỉ Nhận biết (!isTheoryOnly)
          // 2. Với câu có mức VD / VDC: loại bỏ các bài lý thuyết mở đầu không có VD (!isNoVanDung)
          // 3. Ưu tiên bài có soTiet >= 2 và khớp mạch kiến thức Đại số / Hình học (reqKienThuc)
          // 4. Ưu tiên bài chưa có câu Tự luận, điểm phù hợp cao nhất và số tiết lớn nhất
          const pickBestToan8DvForTL = (dvsInTopic, allPool, targetLevel = 'hieu', reqKienThuc = '', usedDvKeySet = null) => {
            const filterUsed = (list) => {
              if (!usedDvKeySet) return list;
              const notUsed = list.filter(f => !usedDvKeySet.has(`${f.ti}_${f.di}`));
              return notUsed.length > 0 ? notUsed : list;
            };

            let eligTopic = filterUsed(dvsInTopic || []).filter(f => !f.isTheoryOnly);
            let eligAll = filterUsed(allPool || []).filter(f => !f.isTheoryOnly);

            if (targetLevel === 'vanDung' || targetLevel === 'vanDungCao') {
              if (eligTopic.some(f => !f.isNoVanDung)) {
                eligTopic = eligTopic.filter(f => !f.isNoVanDung);
              } else if (eligAll.some(f => !f.isNoVanDung)) {
                eligTopic = [];
              }
              if (eligAll.some(f => !f.isNoVanDung)) {
                eligAll = eligAll.filter(f => !f.isNoVanDung);
              }
            }

            if (eligAll.some(f => f.soTiet >= 2)) {
              eligTopic = eligTopic.filter(f => f.soTiet >= 2);
              eligAll = eligAll.filter(f => f.soTiet >= 2);
            }

            if (reqKienThuc === 'hinh_hoc' && eligAll.some(f => f.mach === 'hinh_hoc')) {
              eligTopic = eligTopic.filter(f => f.mach === 'hinh_hoc');
              eligAll = eligAll.filter(f => f.mach === 'hinh_hoc');
            } else if (reqKienThuc === 'dai_so' && eligAll.some(f => f.mach === 'dai_so')) {
              eligTopic = eligTopic.filter(f => f.mach === 'dai_so');
              eligAll = eligAll.filter(f => f.mach === 'dai_so');
            } else if (targetLevel === 'vanDungCao' && eligAll.some(f => f.mach !== 'thong_ke')) {
              eligTopic = eligTopic.filter(f => f.mach !== 'thong_ke');
              eligAll = eligAll.filter(f => f.mach !== 'thong_ke');
            }

            const unassignedTopic = eligTopic.filter(f => (f.dv.tuLuan?.subItems || []).length === 0);
            const unassignedAll = eligAll.filter(f => (f.dv.tuLuan?.subItems || []).length === 0);

            const chosenPool = unassignedTopic.length > 0
              ? unassignedTopic
              : (unassignedAll.length > 0
                  ? unassignedAll
                  : (eligTopic.length > 0 ? eligTopic : (eligAll.length > 0 ? eligAll : (dvsInTopic?.length > 0 ? dvsInTopic : allPool))));

            return chosenPool.slice().sort((a, b) => {
              const lenA = (a.dv.tuLuan?.subItems || []).length;
              const lenB = (b.dv.tuLuan?.subItems || []).length;
              if (lenA !== lenB) return lenA - lenB;
              if (a.isNoVanDung !== b.isNoVanDung) return a.isNoVanDung ? 1 : -1;
              const tierA = getTuLuanSuitabilityTier(a.dv, targetLevel, monHocToan8, lopToan8, a.t?.tenChuDe, reqKienThuc);
              const tierB = getTuLuanSuitabilityTier(b.dv, targetLevel, monHocToan8, lopToan8, b.t?.tenChuDe, reqKienThuc);
              if (Math.abs(tierB - tierA) >= 40) return tierB - tierA;
              if (b.soTiet !== a.soTiet) return b.soTiet - a.soTiet;
              return tierB - tierA;
            })[0] || allPool[0];
          };

          const assignSubItemToTargetDv = (targetDv, subItem, lvl, label, qId, qLabel) => {
            if (!Array.isArray(targetDv.tuLuan.subItems)) {
              targetDv.tuLuan.subItems = [];
            }
            targetDv.tuLuan.subItems.push({
              id: `tl_${lvl}_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
              y: '',
              diem: Math.round((Number(subItem.diem) || 0.5) * 100) / 100,
              level: lvl,
              label,
              qId,
              qLabel
            });
          };

          tlQuestionsToAssign.forEach((q, qIdx) => {
            const nY = q.subItems?.length || 2;
            const curQLabel = q.label || `Câu ${18 + qIdx}`;
            const kieuYQ = q.kieuY || 'doc_lap';
            const phamVi = q.phamVi || (kieuYQ === 'doc_lap' ? 'cac_chu_de_khac_nhau' : 'cung_dvkt');
            const reqKienThuc = q.kienThuc || '';
            const qMaxLvl = (q.subItems || []).some(s => s.level === 'vanDungCao')
              ? 'vanDungCao'
              : ((q.subItems || []).some(s => s.level === 'vanDung') ? 'vanDung' : 'hieu');

            // Chọn danh sách chủ đề ưu tiên theo mạch kiến thức (Đại số / Hình học)
            const domainTopics = reqKienThuc
              ? topicsRankedTL.filter(te => flatDvs.some(f => f.ti === te.ti && !f.isTheoryOnly && f.mach === reqKienThuc))
              : [];
            const activeTopicsForQ = domainTopics.length > 0 ? domainTopics : topicsRankedTL;
            const topicEntry = activeTopicsForQ[qIdx % activeTopicsForQ.length];
            const dvsInTopic = topicEntry ? flatDvs.filter(f => f.ti === topicEntry.ti) : flatDvs;

            if (phamVi === 'cung_dvkt' || phamVi === 'cung_bai') {
              const bestF = pickBestToan8DvForTL(dvsInTopic, flatDvs, qMaxLvl, reqKienThuc);
              const bestDv = bestF?.dv || flatDvs[0].dv;

              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || 'hieu';
                const label = `${curQLabel}${String.fromCharCode(97 + sIdx)}`;
                assignSubItemToTargetDv(bestDv, sub, lvl, label, q.id, curQLabel);
              });
            } else if (phamVi === 'cac_dvkt_cung_chu_de' || phamVi === 'cac_bai_cung_chu_de') {
              const usedDvKeys = new Set();

              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || 'hieu';
                const bestF = pickBestToan8DvForTL(dvsInTopic, flatDvs, lvl, reqKienThuc, usedDvKeys);
                if (bestF) {
                  usedDvKeys.add(`${bestF.ti}_${bestF.di}`);
                  const label = `${curQLabel}${String.fromCharCode(97 + sIdx)}`;
                  assignSubItemToTargetDv(bestF.dv, sub, lvl, label, q.id, curQLabel);
                }
              });
            } else {
              // cac_chu_de_khac_nhau:
              // Giữ các ý của cùng 1 câu tự luận (a, b) vào cùng 1 ĐVKT hợp lệ của chủ đề được chọn
              const bestF = pickBestToan8DvForTL(dvsInTopic, flatDvs, qMaxLvl, reqKienThuc);
              const bestDv = bestF?.dv || flatDvs[0].dv;

              q.subItems.forEach((sub, sIdx) => {
                const lvl = sub.level || 'hieu';
                const label = `${curQLabel}${String.fromCharCode(97 + sIdx)}`;
                assignSubItemToTargetDv(bestDv, sub, lvl, label, q.id, curQLabel);
              });
            }
          });

          // Đồng bộ các trường đếm, điểm và indicatorMap của tuLuan cho tất cả ĐVKT
          topics.forEach(t => {
            (t.donViKienThuc || []).forEach(dv => {
              if (Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
                dv.tuLuan.biet = dv.tuLuan.subItems.filter(s => s.level === 'biet').length;
                dv.tuLuan.hieu = dv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
                dv.tuLuan.vanDung = dv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
                dv.tuLuan.vanDungCao = dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').length;
                dv.tuLuan.diemBiet = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'biet').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemHieu = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'hieu').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemVanDung = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemVanDungCao = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;

                const lvlCounters = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
                dv.tuLuan.subItems.forEach(sub => {
                  const lvl = sub.level || 'hieu';
                  const cIdx = lvlCounters[lvl]++;
                  const code = lvl === 'biet' ? 'NB' : (lvl === 'hieu' ? 'TH' : (lvl === 'vanDungCao' ? 'VDC' : 'VD'));
                  dv.indicatorMap[`tuLuan_${lvl}_${cIdx}`] = {
                    label: sub.label,
                    code
                  };
                });
              }
            });
          });

          const finalTuLuanConfigToan8 = hasCustomTL
            ? { ...tlCfg, enabled: true }
            : {
                enabled: false,
                questions: [
                  { id: 'tl_q1', label: 'Câu 18', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
                  { id: 'tl_q2', label: 'Câu 19', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'hieu' }] },
                  { id: 'tl_q3', label: 'Câu 20', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'hieu' }, { diem: 0.5, level: 'vanDung' }] },
                  { id: 'tl_q4', label: 'Câu 21', kienThuc: 'hinh_hoc', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'vanDung' }, { diem: 0.5, level: 'vanDung' }] },
                  { id: 'tl_q5', label: 'Câu 22', kienThuc: 'dai_so', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [{ diem: 0.5, level: 'vanDungCao' }, { diem: 0.5, level: 'vanDungCao' }] },
                ],
              };

          const finalDungSaiConfigToan8 = hasCustomDS
            ? { ...dsCfg, enabled: true }
            : (state.dungSaiConfig || {
                enabled: false,
                mode: 'cung_bai',
                questions: [
                  { id: 'ds_q1', label: 'Câu 13', topicIndex: null, dvktIndex: null, phamVi: 'cung_bai' },
                ]
              });

          console.log(`✅ Toán 8 (50% TN - 50% TL): P.I=12câu (10B+2H), P.II=1câu DS (4 ý: 2B+1H+1VD), P.III=4câu TLN (3H+1VD), P.IV=5câu TL (10 ý: 5H+3VD+2VDC)`);
          return { matrix: topics, tuLuanConfig: finalTuLuanConfigToan8, dungSaiConfig: finalDungSaiConfigToan8 };
        }

        // ╔══════════════════════════════════════════════════════════════════════╗
        // ║  CHUYÊN BIỆT: CẤU TRÚC CÔNG NGHỆ 8 (70% TRẮC NGHIỆM - 30% TỰ LUẬN)   ║
        // ║  Thời gian: 45 phút | Tổng điểm: 10.0đ (18 câu, 32 lệnh hỏi)         ║
        // ║  Phần I   (NLC = 3.0đ): 12 câu x 0.25đ (8 Biết [2.0đ] + 4 Hiểu [1.0đ])║
        // ║  Phần II  (Đ/S = 4.0đ): 4 câu x 4 ý x 0.25đ = 16 ý                 ║
        // ║    Mỗi câu Đ/S cố định: 2 ý Biết (0.5đ) + 2 ý Hiểu (0.5đ)           ║
        // ║    Tổng P.II: 8 Biết (2.0đ) + 8 Hiểu (2.0đ) = 4.0đ                  ║
        // ║  Phần III (TLN = 0.0đ): KHÔNG CÓ (0 câu, 0 điểm - BỎ QUA HOÀN TOÀN)   ║
        // ║  Phần IV  (TL  = 3.0đ): 2 câu (Câu 17: 2.0đ VD + Câu 18: 1.0đ VDC)  ║
        // ║    Câu 17 (2.0đ VD): 2 ý a, b x 1.0đ (Vận dụng)                     ║
        // ║    Câu 18 (1.0đ VDC): 2 ý a, b x 0.5đ (Vận dụng cao)                ║
        // ║  TỔNG CỘNG: 40% Biết (4.0đ) - 30% Hiểu (3.0đ) - 20% VD - 10% VDC     ║
        // ╚══════════════════════════════════════════════════════════════════════╝
        if (state.examConfig.isCauTrucCongNghe8_7030) {
          console.log('⚡ AutoFill: Cấu trúc Công nghệ 8 (70% TN - 30% TL)');

          const topics = state.matrix.map(t => ({
            ...t,
            donViKienThuc: (t.donViKienThuc || []).map(dv => ({
              ...dv,
              nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
              dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              dungSaiSubItems: [],
              traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
              tuLuan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, diemVanDungCao: 0, subItems: [] },
              indicatorMap: {},
            })),
          }));

          const flatDvs = [];
          topics.forEach((t, ti) => {
            (t.donViKienThuc || []).forEach((dv, di) => {
              flatDvs.push({
                t: topics[ti],
                dv: topics[ti].donViKienThuc[di],
                soTiet: Number(dv.soTiet) || 1,
                ti,
                di,
                current: 0,
                hasTuLuan: false,
                hasDungSai: false,
              });
            });
          });

          if (flatDvs.length === 0) return { matrix: topics };

          const tongSoTiet_CN = flatDvs.reduce((s, d) => s + d.soTiet, 0);
          flatDvs.forEach(f => {
            f.target = (f.soTiet / (tongSoTiet_CN || 1)) * 10.0;
          });
          topics.forEach(t => {
            const tTiet = (t.donViKienThuc || []).reduce((s, dv) => s + (Number(dv.soTiet) || 1), 0);
            t.topicSoTiet = tTiet;
            t.topicTarget = (tTiet / (tongSoTiet_CN || 1)) * 10.0;
            t.topicCurrent = 0;
          });

          // Helper: Hàm tính điểm ưu tiên phân bổ 2 cấp độ (Chủ đề & Bài học)
          // Điểm thiếu hụt cấp chủ đề có trọng số cao (x2.0) để đảm bảo không chủ đề nào bị đói điểm,
          // kết hợp khoảng cách cấp bài học để tỉ lệ % bám sát số tiết từng bài.
          const getHierarchicalScore = (f) => {
            const tGap = (topics[f.ti]?.topicTarget || 0) - (topics[f.ti]?.topicCurrent || 0);
            const lGap = f.target - f.current;
            return tGap * 2.0 + lGap;
          };

          // ─── P.IV: Tự luận (2 câu = 4 ý = 3,0đ: Câu 17 = 2.0đ VD + Câu 18 = 1.0đ VDC) ───
          // "Tảng đá lớn nhất": Phân bổ trước tiên vào bài có số tiết lớn, tránh dồn điểm.
          // Một bài đã nhận Tự luận sẽ KHÔNG nhận câu Đúng/Sai nữa để tỉ lệ % điểm cân bằng với số tiết!
          const tlCfg = state.tuLuanConfig;
          const hasCustomTL = Boolean(tlCfg?.enabled) && Array.isArray(tlCfg?.questions) && tlCfg.questions.length >= 2 && tlCfg.questions.some(q => q.subItems && q.subItems.length > 0);

          let chosenTl1 = null;
          let chosenTl2 = null;

          if (hasCustomTL) {
            // Tôn trọng cấu hình nếu người dùng chỉ định bài cụ thể
            const q1Cfg = tlCfg.questions[0];
            const q2Cfg = tlCfg.questions[1];
            if (q1Cfg && q1Cfg.topicIndex !== null && q1Cfg.topicIndex !== undefined && q1Cfg.dvktIndex !== null && q1Cfg.dvktIndex !== undefined) {
              chosenTl1 = flatDvs.find(f => f.ti === Number(q1Cfg.topicIndex) && f.di === Number(q1Cfg.dvktIndex));
            }
            if (q2Cfg && q2Cfg.topicIndex !== null && q2Cfg.topicIndex !== undefined && q2Cfg.dvktIndex !== null && q2Cfg.dvktIndex !== undefined) {
              chosenTl2 = flatDvs.find(f => f.ti === Number(q2Cfg.topicIndex) && f.di === Number(q2Cfg.dvktIndex));
            }
          }

          const sortedByTietAll = [...flatDvs].sort((a, b) => b.soTiet - a.soTiet);

          // Nếu chưa chọn chosenTl1: chọn bài có số tiết lớn nhất
          if (!chosenTl1) {
            chosenTl1 = sortedByTietAll[0] || flatDvs[0];
          }
          chosenTl1.hasTuLuan = true;
          chosenTl1.current += 2.0;
          topics[chosenTl1.ti].topicCurrent += 2.0;

          // Nếu chưa chọn chosenTl2: chọn bài có số tiết lớn tiếp theo ở chủ đề khác và chưa có TL
          if (!chosenTl2) {
            chosenTl2 = sortedByTietAll.find(f => !f.hasTuLuan && f.ti !== chosenTl1.ti)
              || sortedByTietAll.find(f => !f.hasTuLuan)
              || (sortedByTietAll.length > 1 ? sortedByTietAll[1] : sortedByTietAll[0]);
          }
          chosenTl2.hasTuLuan = true;
          chosenTl2.current += 1.0;
          topics[chosenTl2.ti].topicCurrent += 1.0;

          // Gán subItems Tự luận
          if (!Array.isArray(chosenTl1.dv.tuLuan.subItems)) chosenTl1.dv.tuLuan.subItems = [];
          chosenTl1.dv.tuLuan.subItems.push(
            { id: `tl_vd_1_${Date.now()}`, y: '', diem: 1.0, level: 'vanDung', label: 'Câu 17a', qId: 'tl_q1', qLabel: 'Câu 17' },
            { id: `tl_vd_2_${Date.now()}`, y: '', diem: 1.0, level: 'vanDung', label: 'Câu 17b', qId: 'tl_q1', qLabel: 'Câu 17' }
          );

          if (!Array.isArray(chosenTl2.dv.tuLuan.subItems)) chosenTl2.dv.tuLuan.subItems = [];
          chosenTl2.dv.tuLuan.subItems.push(
            { id: `tl_vdc_1_${Date.now()}`, y: '', diem: 0.5, level: 'vanDungCao', label: 'Câu 18a', qId: 'tl_q2', qLabel: 'Câu 18' },
            { id: `tl_vdc_2_${Date.now()}`, y: '', diem: 0.5, level: 'vanDungCao', label: 'Câu 18b', qId: 'tl_q2', qLabel: 'Câu 18' }
          );

          // ─── P.II: 4 câu Đúng/Sai (Câu 13, 14, 15, 16) = 16 ý = 4,0đ ───
          // Mỗi câu cố định: 2 ý Biết (0.25đ) + 2 ý Hiểu (0.25đ)
          // NGUYÊN TẮC CỐT TỬ: ƯU TIÊN TUYỆT ĐỐI các bài CHƯA CÓ TỰ LUẬN (!hasTuLuan)
          // Phân tán đều các chủ đề, mỗi bài tối đa 1 câu Đúng/Sai (nếu >= 4 bài)
          const dsCfg = state.dungSaiConfig;
          const hasCustomDS = Boolean(dsCfg?.enabled) && Array.isArray(dsCfg?.questions) && dsCfg.questions.length > 0;
          const usedDsDvKeys = new Set();
          const usedDsTopics = new Set();

          for (let q = 0; q < 4; q++) {
            const qCfg = hasCustomDS ? dsCfg.questions[q] : null;
            let chosenDs = null;

            if (qCfg && qCfg.topicIndex !== null && qCfg.topicIndex !== undefined && qCfg.dvktIndex !== null && qCfg.dvktIndex !== undefined) {
              chosenDs = flatDvs.find(f => f.ti === Number(qCfg.topicIndex) && f.di === Number(qCfg.dvktIndex));
            }

            if (!chosenDs) {
              // Ưu tiên 1: Bài CHƯA có TL, CHƯA có ĐS, chủ đề chưa có ĐS và còn room (>= 0.5đ)
              let pool = flatDvs.filter(f => !f.hasTuLuan && !f.hasDungSai && !usedDsTopics.has(f.ti) && (topics[f.ti].topicTarget - topics[f.ti].topicCurrent >= 0.5));
              // Ưu tiên 2: Bài CHƯA có TL, CHƯA có ĐS, chủ đề còn room (>= 0.5đ) bất kể đã có ĐS ở bài khác
              if (pool.length === 0) pool = flatDvs.filter(f => !f.hasTuLuan && !f.hasDungSai && (topics[f.ti].topicTarget - topics[f.ti].topicCurrent >= 0.5));
              // Ưu tiên 3: Bài CHƯA có TL, CHƯA có ĐS, chủ đề chưa có ĐS (fallback nếu không còn chủ đề room >= 0.5)
              if (pool.length === 0) pool = flatDvs.filter(f => !f.hasTuLuan && !f.hasDungSai && !usedDsTopics.has(f.ti));
              // Ưu tiên 4: Bài CHƯA có TL, CHƯA có ĐS
              if (pool.length === 0) pool = flatDvs.filter(f => !f.hasTuLuan && !f.hasDungSai);
              // Ưu tiên 5: Bài CHƯA có ĐS (cho phép bài đã có TL nếu số bài < 4)
              if (pool.length === 0) pool = flatDvs.filter(f => !f.hasDungSai);
              // Fallback: chọn bài có điểm ưu tiên phân cấp cao nhất
              if (pool.length === 0) pool = flatDvs;

              chosenDs = pool.slice().sort((a, b) => getHierarchicalScore(b) - getHierarchicalScore(a))[0] || flatDvs[0];
            }

            const targetDv = chosenDs.dv;
            const bStart = targetDv.dungSai.biet;
            const hStart = targetDv.dungSai.hieu;
            targetDv.dungSai.biet += 2;
            targetDv.dungSai.hieu += 2;
            chosenDs.hasDungSai = true;
            chosenDs.current += 1.0;
            topics[chosenDs.ti].topicCurrent += 1.0;
            usedDsTopics.add(chosenDs.ti);
            usedDsDvKeys.add(`${chosenDs.ti}_${chosenDs.di}`);

            if (!Array.isArray(targetDv.dungSaiSubItems)) targetDv.dungSaiSubItems = [];
            const qLabel = `Câu ${13 + q}`;
            targetDv.dungSaiSubItems.push(
              { label: `${qLabel}a`, level: 'biet', diem: 0.25, code: 'NB' },
              { label: `${qLabel}b`, level: 'biet', diem: 0.25, code: 'NB' },
              { label: `${qLabel}c`, level: 'hieu', diem: 0.25, code: 'TH' },
              { label: `${qLabel}d`, level: 'hieu', diem: 0.25, code: 'TH' }
            );
            targetDv.indicatorMap[`dungSai_biet_${bStart}`] = { label: `${qLabel}a`, code: 'NB' };
            targetDv.indicatorMap[`dungSai_biet_${bStart + 1}`] = { label: `${qLabel}b`, code: 'NB' };
            targetDv.indicatorMap[`dungSai_hieu_${hStart}`] = { label: `${qLabel}c`, code: 'TH' };
            targetDv.indicatorMap[`dungSai_hieu_${hStart + 1}`] = { label: `${qLabel}d`, code: 'TH' };
          }

          // ─── P.I: 12 câu Nhiều lựa chọn (8 Biết + 4 Hiểu) = 3,0đ ───
          // Dùng để "lấp khoảng trống" (GAP FILLING) giúp tỉ lệ % điểm từng bài và từng chủ đề bám sát số tiết
          let remainingBiet = 8;
          let remainingHieu = 4;

          // Bước 1: Bảo đảm độ phủ 100% — Bài nào current === 0 (như bài 1 tiết hoặc bài chưa có ĐS/TL)
          // BẮT BUỘC NHẬN NGAY 1 CÂU BIẾT (0.25đ) để không bài nào bị 0 điểm!
          flatDvs.forEach(f => {
            if (f.current === 0 && remainingBiet > 0) {
              f.dv.nhieuLuaChon.biet += 1;
              f.current += 0.25;
              topics[f.ti].topicCurrent += 0.25;
              remainingBiet--;
            }
          });

          // Bước 2: Phân bổ số câu Biết còn lại theo điểm ưu tiên phân cấp 2 cấp độ (Chủ đề & Bài học)
          while (remainingBiet > 0) {
            const pool = flatDvs.slice().sort((a, b) => getHierarchicalScore(b) - getHierarchicalScore(a));
            const chosen = pool[0];
            if (!chosen) break;
            chosen.dv.nhieuLuaChon.biet += 1;
            chosen.current += 0.25;
            topics[chosen.ti].topicCurrent += 0.25;
            remainingBiet--;
          }

          // Bước 3: Phân bổ 4 câu Hiểu theo điểm ưu tiên phân cấp 2 cấp độ (Chủ đề & Bài học)
          while (remainingHieu > 0) {
            // Ưu tiên các bài có số tiết >= 2 nếu có
            const multiTietPool = flatDvs.filter(f => f.soTiet >= 2);
            const poolCandidates = multiTietPool.length > 0 ? multiTietPool : flatDvs;
            const pool = poolCandidates.slice().sort((a, b) => getHierarchicalScore(b) - getHierarchicalScore(a));
            const chosen = pool[0];
            if (!chosen) break;
            chosen.dv.nhieuLuaChon.hieu += 1;
            chosen.current += 0.25;
            topics[chosen.ti].topicCurrent += 0.25;
            remainingHieu--;
          }

          // Đánh số câu Phần I: Câu 1 đến Câu 12
          let p1Counter = 1;
          flatDvs.forEach(f => {
            for (let i = 0; i < (f.dv.nhieuLuaChon?.biet || 0); i++) {
              f.dv.indicatorMap[`nhieuLuaChon_biet_${i}`] = { label: `Câu ${p1Counter++}`, code: 'NB' };
            }
            for (let i = 0; i < (f.dv.nhieuLuaChon?.hieu || 0); i++) {
              f.dv.indicatorMap[`nhieuLuaChon_hieu_${i}`] = { label: `Câu ${p1Counter++}`, code: 'TH' };
            }
          });

          // Đồng bộ các trường đếm, điểm và indicatorMap của tuLuan cho tất cả ĐVKT
          topics.forEach(t => {
            (t.donViKienThuc || []).forEach(dv => {
              if (Array.isArray(dv.tuLuan?.subItems) && dv.tuLuan.subItems.length > 0) {
                dv.tuLuan.biet = dv.tuLuan.subItems.filter(s => s.level === 'biet').length;
                dv.tuLuan.hieu = dv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
                dv.tuLuan.vanDung = dv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
                dv.tuLuan.vanDungCao = dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').length;
                dv.tuLuan.diemBiet = 0;
                dv.tuLuan.diemHieu = 0;
                dv.tuLuan.diemVanDung = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;
                dv.tuLuan.diemVanDungCao = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').reduce((s, si) => s + (si.diem || 0), 0) * 100) / 100;

                const lvlCounters = { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 };
                dv.tuLuan.subItems.forEach(sub => {
                  const lvl = sub.level || 'vanDung';
                  const cIdx = lvlCounters[lvl]++;
                  const code = lvl === 'vanDungCao' ? 'VDC' : 'VD';
                  dv.indicatorMap[`tuLuan_${lvl}_${cIdx}`] = {
                    label: sub.label,
                    code
                  };
                });
              }
            });
          });

          const finalTuLuanConfigCongNghe8 = hasCustomTL
            ? { ...tlCfg, enabled: true }
            : {
                enabled: false,
                questions: [
                  {
                    id: 'tl_q1',
                    label: 'Câu 17',
                    kienThuc: 'vanDung',
                    kieuY: 'doc_lap',
                    phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [
                      { diem: 1.0, level: 'vanDung' },
                      { diem: 1.0, level: 'vanDung' }
                    ]
                  },
                  {
                    id: 'tl_q2',
                    label: 'Câu 18',
                    kienThuc: 'vanDungCao',
                    kieuY: 'doc_lap',
                    phamVi: 'cac_chu_de_khac_nhau',
                    subItems: [
                      { diem: 0.5, level: 'vanDungCao' },
                      { diem: 0.5, level: 'vanDungCao' }
                    ]
                  },
                ],
              };

          const finalDungSaiConfigCongNghe8 = hasCustomDS
            ? { ...dsCfg, enabled: true }
            : {
                enabled: false,
                mode: 'phan_tan_chu_de',
                questions: [
                  {
                    id: 'ds_q1',
                    label: 'Câu 13',
                    topicIndex: null,
                    dvktIndex: null,
                    phamVi: 'cung_bai',
                    subItems: [
                      { level: 'biet', diem: 0.25 },
                      { level: 'biet', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 }
                    ]
                  },
                  {
                    id: 'ds_q2',
                    label: 'Câu 14',
                    topicIndex: null,
                    dvktIndex: null,
                    phamVi: 'cung_bai',
                    subItems: [
                      { level: 'biet', diem: 0.25 },
                      { level: 'biet', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 }
                    ]
                  },
                  {
                    id: 'ds_q3',
                    label: 'Câu 15',
                    topicIndex: null,
                    dvktIndex: null,
                    phamVi: 'cung_bai',
                    subItems: [
                      { level: 'biet', diem: 0.25 },
                      { level: 'biet', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 }
                    ]
                  },
                  {
                    id: 'ds_q4',
                    label: 'Câu 16',
                    topicIndex: null,
                    dvktIndex: null,
                    phamVi: 'cung_bai',
                    subItems: [
                      { level: 'biet', diem: 0.25 },
                      { level: 'biet', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 },
                      { level: 'hieu', diem: 0.25 }
                    ]
                  },
                ]
              };

          console.log(`✅ Công nghệ 8 (70% TN - 30% TL): P.I=12câu NLC (8B+4H), P.II=4câu DS (16 ý: 8B+8H), P.III=0câu TLN, P.IV=2câu TL (4 ý: 2VD [2đ] + 2VDC [1đ])`);
          return { matrix: topics, tuLuanConfig: finalTuLuanConfigCongNghe8, dungSaiConfig: finalDungSaiConfigCongNghe8 };
        }

        const ec = state.examConfig;
        const dP1 = Number(ec.diemMoiCauP1) || 0.25;
        const dP2 = Number(ec.diemMoiYP2) || 0.25;
        const dP3 = Number(ec.diemMoiYP3) || 0.25;
        const dTL = Number(ec.diemMoiYTuLuan) || 0.5;

        let pool = [];
        let tuLuanPool = []; // Pool ri├¬ng cho tß╗▒ luß║¡n ─æß╗â ╞░u ti├¬n ph├ón bß╗ò
        const addPool = (type, lvl, count, pts) => {
          for (let i = 0; i < count; i++) pool.push({ type, lvl, pts: Math.round(pts * 100) / 100 });
        };
        const addTuLuanPool = (lvl, pts, qLabel = '') => {
          tuLuanPool.push({ type: 'tuLuan', lvl, pts: Math.round(pts * 100) / 100, qLabel });
        };

        const tP1 = Number(ec.tongDiemP1) || 0.0;
        const tP2 = Number(ec.tongDiemP2) || 0.0;
        const tP3 = state.config.hasTraLoiNgan ? (Number(ec.tongDiemP3) || 0.0) : 0;
        const tTL = state.config.hasTuLuan ? (10 - tP1 - tP2 - tP3) : 0;

        // === C├éN ─Éß╗ÉI Tß╗öNG THß╗é THEO Tß╗ê Lß╗å 40-30-30 ===
        const tiLe = state.examConfig.tiLeNhanThuc || { biet: 40, hieu: 30, vanDung: 30 };
        const tongDiemDe = 10.0;
        const tongDiemBiet = Math.round(tongDiemDe * tiLe.biet / 100 * 100) / 100;
        const tongDiemHieu = Math.round(tongDiemDe * tiLe.hieu / 100 * 100) / 100;
        const tongDiemVanDung = Math.round((tongDiemDe - tongDiemBiet - tongDiemHieu) * 100) / 100;

        console.log(`≡ƒÄ» Tß╗ë lß╗ç tß╗òng thß╗â: ${tiLe.biet}% Biß║┐t (${tongDiemBiet}─æ), ${tiLe.hieu}% Hiß╗âu (${tongDiemHieu}─æ), ${tiLe.vanDung}% Vß║¡n dß╗Ñng (${tongDiemVanDung}─æ)`);

        // === B╞»ß╗ÜC 1: CHIA Tß╗¬ LUß║¼N TR╞»ß╗ÜC THEO Tß╗ê Lß╗å Tß╗öNG THß╗é ===
        let tlBiet = 0, tlHieu = 0, tlVanDung = 0;
        if (tTL > 0) {
          tlBiet = Math.round((tTL * tiLe.biet / 100) * 100) / 100;
          tlHieu = Math.round((tTL * tiLe.hieu / 100) * 100) / 100;
          tlVanDung = Math.round((tTL - tlBiet - tlHieu) * 100) / 100;
          console.log(`≡ƒôÿ Tß╗▒ luß║¡n: ${tlBiet}─æ Biß║┐t, ${tlHieu}─æ Hiß╗âu, ${tlVanDung}─æ Vß║¡n dß╗Ñng`);
        }

        // === B╞»ß╗ÜC 2: PH├éN Bß╗ö Tß╗¬ LUß║¼N V├ÇO POOL ===
        if (tTL > 0) {
          const tlCfg = state.tuLuanConfig;
          const hasManualConfig = tlCfg?.enabled && tlCfg?.questions && tlCfg.questions.length > 0 && tlCfg.questions.some(q => q.subItems && q.subItems.length > 0);

          if (hasManualConfig) {
            console.log('≡ƒöº Autofill: Tß╗▒ luß║¡n - chß║┐ ─æß╗Ö cß║Ñu h├¼nh thß╗º c├┤ng');
            // Thu thß║¡p tß║Ñt cß║ú subItems tß╗½ config
            const allSubItems = [];
            tlCfg.questions.forEach((q) => {
              if (q.subItems && q.subItems.length > 0) {
                q.subItems.forEach((sub, subIdx) => {
                  allSubItems.push({
                    pts: Math.round((Number(sub.diem) || 0.5) * 100) / 100,
                    qLabel: q.label || '',
                    subIdx: subIdx
                  });
                });
              }
            });

            const totalItems = allSubItems.length;
            if (totalItems > 0) {
              // Ph├ón bß╗ò sß╗æ l╞░ß╗úng ├╜ theo tß╗ë lß╗ç 40-30-30
              const counts = distributeLargestRemainder(totalItems, [tiLe.biet, tiLe.hieu, tiLe.vanDung]);
              const levels = ['biet', 'hieu', 'vanDung'];

              let assigned = 0;
              for (let li = 0; li < 3; li++) {
                for (let i = 0; i < counts[li]; i++) {
                  const item = allSubItems[assigned++];
                  addTuLuanPool(levels[li], item.pts, item.qLabel);
                }
              }
            }
          } else {
            console.log('≡ƒñû Autofill: Tß╗▒ luß║¡n - chß║┐ ─æß╗Ö tß╗▒ ─æß╗Öng');
            // X├íc ─æß╗ïnh sß╗æ ├╜ sao cho soY ├ù dTL = tTL (╞░u ti├¬n ─æ├║ng tß╗òng ─æiß╗âm)
            const soYTuLuan = Math.max(3, Math.min(10, Math.round(tTL / dTL)));
            // ─Éiß╗âm thß╗▒c mß╗ùi ├╜ = tTL / soY (c├│ thß╗â kh├┤ng tr├▓n 0.25)
            const diemMoiY = Math.round((tTL / soYTuLuan) * 100) / 100;
            // Ph├ón bß╗ò ├╜ theo tß╗ë lß╗ç 40-30-30 (bß║▒ng sß╗æ l╞░ß╗úng)
            const arrTL = distributeLargestRemainder(soYTuLuan, [tiLe.biet, tiLe.hieu, tiLe.vanDung]);
            const levels = ['biet', 'hieu', 'vanDung'];
            let totalAdded = 0;
            let yIdx = 0;
            for (let li = 0; li < 3; li++) {
              for (let i = 0; i < arrTL[li]; i++) {
                yIdx++;
                // ├¥ cuß╗æi c├╣ng (tß╗òng thß╗â): b├╣ sai sß╗æ ─æß╗â tß╗òng = tTL ch├¡nh x├íc
                const pts = (yIdx === soYTuLuan)
                  ? Math.round((tTL - totalAdded) * 100) / 100
                  : diemMoiY;
                addTuLuanPool(levels[li], Math.max(0.25, pts));
                totalAdded += pts;
              }
            }
          }
        }

        // === B╞»ß╗ÜC 3: T├ìNH Sß╗É C├éU ─É├ÜNG/SAI TRß╗░C TIß║╛P ===
        // Mß╗ùi c├óu ─ÉS = 4 ├╜ (1B + 1H + 1VD + 1VDC), cß╗æ ─æß╗ïnh theo quy ─æß╗ïnh Bß╗Ö GD-─ÉT
        // T├¡nh trß╗▒c tiß║┐p tß╗½ tß╗òng ─æiß╗âm P2, kh├┤ng qua pool (tr├ính mß║Ñt ├╜ do rounding)
        const numTfBlocks = Math.round(tP2 / (dP2 * 4));

        // ─Éiß╗âm ─ÉS THß╗░C Tß║╛ per level (VDC gß╗Öp v├áo VD khi t├¡nh tß╗ë lß╗ç nhß║¡n thß╗⌐c)
        const dsActualBiet = Math.round(numTfBlocks * dP2 * 100) / 100;
        const dsActualHieu = Math.round(numTfBlocks * dP2 * 100) / 100;
        const dsActualVD   = Math.round(numTfBlocks * dP2 * 2 * 100) / 100; // VD + VDC

        console.log(`≡ƒôù ─É├║ng/Sai: ${numTfBlocks} c├óu ├ù 4 ├╜ = ${numTfBlocks * 4} ├╜ = ${dsActualBiet + dsActualHieu + dsActualVD}─æ (B=${dsActualBiet}─æ, H=${dsActualHieu}─æ, VD=${dsActualVD}─æ)`);

        // === T├ìNH ─ÉIß╗éM Tß╗░ LUß║¼N THß╗░C Tß║╛ Tß╗¬ POOL (kh├┤ng d├╣ng gi├í trß╗ï l├╜ thuyß║┐t) ===
        const tlActualBiet = Math.round(tuLuanPool.filter(p => p.lvl === 'biet').reduce((s, p) => s + p.pts, 0) * 100) / 100;
        const tlActualHieu = Math.round(tuLuanPool.filter(p => p.lvl === 'hieu').reduce((s, p) => s + p.pts, 0) * 100) / 100;
        const tlActualVanDung = Math.round(tuLuanPool.filter(p => p.lvl === 'vanDung').reduce((s, p) => s + p.pts, 0) * 100) / 100;
        console.log(`≡ƒôÿ TL thß╗▒c tß║┐: ${tlActualBiet}─æ Biß║┐t, ${tlActualHieu}─æ Hiß╗âu, ${tlActualVanDung}─æ VD (tß╗òng=${Math.round((tlActualBiet+tlActualHieu+tlActualVanDung)*100)/100}─æ)`);

        // === B╞»ß╗ÜC 4: T├ìNH TARGET C├ÆN Lß║áI CHO P1+P3 (dß╗▒a tr├¬n ─ÉS + TL THß╗░C Tß║╛) ===
        const conLaiBiet = Math.max(0, Math.round((tongDiemBiet - tlActualBiet - dsActualBiet) * 100) / 100);
        const conLaiHieu = Math.max(0, Math.round((tongDiemHieu - tlActualHieu - dsActualHieu) * 100) / 100);
        const conLaiVanDung = Math.max(0, Math.round((tongDiemVanDung - tlActualVanDung - dsActualVD) * 100) / 100);

        console.log(`≡ƒôè Target c├▓n lß║íi P1+P3: ${conLaiBiet}─æ Biß║┐t, ${conLaiHieu}─æ Hiß╗âu, ${conLaiVanDung}─æ Vß║¡n dß╗Ñng`);

        // === B╞»ß╗ÜC 5: PH├éN Bß╗ö P1 V├Ç P3 ─Éß╗é B├Ö ─Éß║áT 40-30-30 ===
        const tongConLai = conLaiBiet + conLaiHieu + conLaiVanDung;
        if (tongConLai > 0) {
          const soCauP1 = tP1 > 0 ? Math.round(tP1 / dP1) : 0;
          const soCauP3 = tP3 > 0 ? Math.round(tP3 / dP3) : 0;

          let arrP3 = [0, 0, 0];
          let arrP1 = [0, 0, 0];

          // ╞»u ti├¬n ph├ón bß╗ò P3 tr╞░ß╗¢c v├¼ ─æiß╗âm mß╗ùi c├óu P3 th╞░ß╗¥ng lß╗¢n h╞ín (vd 0.5─æ), kh├│ kh├¡t ─æiß╗âm h╞ín P1
          if (soCauP3 > 0) {
            arrP3 = distributeLargestRemainder(soCauP3, [conLaiBiet, conLaiHieu, conLaiVanDung]);
            addPool('traLoiNgan', 'biet', arrP3[0], dP3);
            addPool('traLoiNgan', 'hieu', arrP3[1], dP3);
            addPool('traLoiNgan', 'vanDung', arrP3[2], dP3);
          }

          // T├¡nh lß║íi target ─æiß╗âm C├ÆN Lß║áI THß╗░C Tß║╛ cho P1 sau khi P3 ─æ├ú chiß║┐m
          const p1TargetBiet = Math.max(0, conLaiBiet - arrP3[0] * dP3);
          const p1TargetHieu = Math.max(0, conLaiHieu - arrP3[1] * dP3);
          const p1TargetVanDung = Math.max(0, conLaiVanDung - arrP3[2] * dP3);

          if (soCauP1 > 0) {
            arrP1 = distributeLargestRemainder(soCauP1, [p1TargetBiet, p1TargetHieu, p1TargetVanDung]);
            addPool('nhieuLuaChon', 'biet', arrP1[0], dP1);
            addPool('nhieuLuaChon', 'hieu', arrP1[1], dP1);
            addPool('nhieuLuaChon', 'vanDung', arrP1[2], dP1);
          }
        }

        // Pool giß╗¥ chß╗ë chß╗⌐a NLC + TLN (─ÉS t├¡nh trß╗▒c tiß║┐p, kh├┤ng qua pool)
        pool.sort((a, b) => b.pts - a.pts);
        const otherItems = pool;

        const flatDvList = [];
        if (state.config.isCuoiKi) {
          const mode = state.config.isCuoiKi;
          let dDau = 2.5, dSau = 7.5;
          if (mode === '20-80') { dDau = 2.0; dSau = 8.0; }
          else if (mode === '2.25-7.75') { dDau = 2.25; dSau = 7.75; }
          else if (mode === '30-70') { dDau = 3.0; dSau = 7.0; }
          let sDau = 0, sSau = 0;
          topics.forEach(t => t.donViKienThuc.forEach(dv => {
            if (dv.isNuaDauKi) sDau += (Number(dv.soTiet) || 0);
            else sSau += (Number(dv.soTiet) || 0);
          }));
          topics.forEach((t, ti) => t.donViKienThuc.forEach((dv, di) => {
            const st = Number(dv.soTiet) || 0;
            let w = 0;
            if (dv.isNuaDauKi && sDau > 0) w = (st / sDau) * (dDau / 10);
            else if (!dv.isNuaDauKi && sSau > 0) w = (st / sSau) * (dSau / 10);
            const isTheoryOnly = isTheoryOrRecognitionOnlyLesson(dv, state.examHeader?.monHoc || '', state.examHeader?.lop || '');
            flatDvList.push({ ti, di, target: w * 10, current: 0, isTheoryOnly });
          }));
        } else {
          topics.forEach((t, ti) => t.donViKienThuc.forEach((dv, di) => {
            const st = Number(dv.soTiet) || 0;
            const isTheoryOnly = isTheoryOrRecognitionOnlyLesson(dv, state.examHeader?.monHoc || '', state.examHeader?.lop || '');
            flatDvList.push({ ti, di, target: (st / tongSoTietToanBai) * 10, current: 0, isTheoryOnly });
          }));
        }

        // numTfBlocks đã tính ở bước 3
        const usedStandardTfTopics = new Set();
        if (state.config.groupTfByTopic) {
          // CHẾ ĐỘ GOM THEO CHỦ ĐỀ: Phân bổ 4 ý Đúng/Sai ra các Bài khác nhau trong cùng Chủ đề
          for (let i = 0; i < numTfBlocks; i++) {
            // Tìm chủ đề đang "đói" điểm nhất (ưu tiên chủ đề chưa nhận câu Đúng/Sai)
            let bestTopicIdx = -1, maxTopicGap = -Infinity;
            const availableTopics = topics.map((_, ti) => ti).filter(ti => !usedStandardTfTopics.has(ti));
            const candidateTopics = (availableTopics.length > 0 && topics.length >= 2) ? availableTopics : topics.map((_, ti) => ti);

            candidateTopics.forEach(ti => {
              const topicTarget = flatDvList.filter(f => f.ti === ti).reduce((s, f) => s + f.target, 0);
              const topicCurrent = flatDvList.filter(f => f.ti === ti).reduce((s, f) => s + f.current, 0);
              const gap = topicTarget - topicCurrent;
              if (gap > maxTopicGap) { maxTopicGap = gap; bestTopicIdx = ti; }
            });

            if (bestTopicIdx !== -1) {
              usedStandardTfTopics.add(bestTopicIdx);
              const topicDvs = flatDvList.filter(f => f.ti === bestTopicIdx);
              // Phân bổ 4 ý (B, H, VD, VD) — mỗi ý ưu tiên ĐVKT chưa dùng trong câu này
              const levels = ['biet', 'hieu', 'vanDung', 'vanDung'];
              const usedInThisQuestion = new Set(); // Theo dõi ĐVKT đã dùng trong câu này
              levels.forEach(lvl => {
                // Bước 1: tìm ĐVKT có gap lớn nhất CHƯA dùng trong câu này và chưa có ĐS
                let bestDvIdxInTopic = -1, maxDvGap = -Infinity;
                topicDvs.forEach((dvRef, idx) => {
                  if (usedInThisQuestion.has(idx)) return; // Bỏ qua đã dùng
                  if (dvRef.hasDungSai && topicDvs.some((d, ii) => !usedInThisQuestion.has(ii) && !d.hasDungSai)) return;
                  const gap = dvRef.target - dvRef.current;
                  if (gap > maxDvGap) { maxDvGap = gap; bestDvIdxInTopic = idx; }
                });
                // Bước 2 (fallback): tất cả ĐVKT đã dùng (chủ đề < 4 ĐVKT) → pick gap lớn nhất bất kể
                if (bestDvIdxInTopic === -1) {
                  maxDvGap = -Infinity;
                  topicDvs.forEach((dvRef, idx) => {
                    const gap = dvRef.target - dvRef.current;
                    if (gap > maxDvGap) { maxDvGap = gap; bestDvIdxInTopic = idx; }
                  });
                }

                if (bestDvIdxInTopic !== -1) {
                  usedInThisQuestion.add(bestDvIdxInTopic);
                  const targetRef = topicDvs[bestDvIdxInTopic];
                  const dv = topics[targetRef.ti].donViKienThuc[targetRef.di];
                  dv.dungSai[lvl]++;
                  targetRef.current += dP2;
                  targetRef.hasDungSai = true;
                }
              });
            }
          }
        } else {
          // CHẾ ĐỘ MẶC ĐỊNH: Dồn cả 4 ý vào 1 Bài (ưu tiên các chủ đề khác nhau, mỗi bài tối đa 1 câu)
          for (let i = 0; i < numTfBlocks; i++) {
            let bestIdx = -1, maxGap = -Infinity;
            // Ưu tiên bài thuộc chủ đề chưa nhận Đúng/Sai và bài chưa có Đúng/Sai
            flatDvList.forEach((item, idx) => {
              if (item.target <= 0) return;
              if (item.hasDungSai) return;
              if (usedStandardTfTopics.has(item.ti) && flatDvList.some(f => !usedStandardTfTopics.has(f.ti) && !f.hasDungSai && f.target > 0)) return;
              const gap = item.target - item.current;
              if (gap > maxGap) { maxGap = gap; bestIdx = idx; }
            });
            // Fallback nếu không còn bài chưa có ĐS
            if (bestIdx === -1) {
              flatDvList.forEach((item, idx) => {
                if (item.target <= 0) return;
                const gap = item.target - item.current;
                if (gap > maxGap) { maxGap = gap; bestIdx = idx; }
              });
            }
            if (bestIdx !== -1) {
              const { ti, di } = flatDvList[bestIdx];
              usedStandardTfTopics.add(ti);
              flatDvList[bestIdx].hasDungSai = true;
              const dv = topics[ti].donViKienThuc[di];
              dv.dungSai.biet++; dv.dungSai.hieu++; dv.dungSai.vanDung += 2;
              flatDvList[bestIdx].current += dP2 * 4;
            }
          }
        }

        // === ƯU TIÊN PHÂN BỔ TỰ LUẬN TRƯỚC ===
        console.log('🎯 Autofill: Phân bổ tự luận trước (ưu tiên)');

        const tlCfgAF = state.tuLuanConfig;
        const hasManualTL = tlCfgAF?.enabled && tlCfgAF?.questions?.length > 0 && tlCfgAF.questions.some(q => q.subItems && q.subItems.length > 0);
        const hasNonTheoryGeneric = flatDvList.some(f => !f.isTheoryOnly && f.target > 0);

        // Helper: push subItem vào DVKT và sync tất cả fields
        const assignSubItemToDv = (flatRef, subItem, lvl) => {
          const { ti, di } = flatRef;
          const dv = topics[ti].donViKienThuc[di];
          if (!Array.isArray(dv.tuLuan.subItems)) dv.tuLuan.subItems = [];
          dv.tuLuan.subItems.push({
            id: crypto.randomUUID(),
            y: '',
            diem: Math.round((Number(subItem.diem) || 0.5) * 100) / 100,
            level: lvl
          });
          dv.tuLuan.biet        = dv.tuLuan.subItems.filter(s => s.level === 'biet').length;
          dv.tuLuan.hieu        = dv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
          dv.tuLuan.vanDung     = dv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
          dv.tuLuan.vanDungCao  = dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').length;
          dv.tuLuan.diemBiet       = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
          dv.tuLuan.diemHieu       = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
          dv.tuLuan.diemVanDung    = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
          dv.tuLuan.diemVanDungCao = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDungCao').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
          flatRef.current += Number(subItem.diem) || 0.5;
        };

        // Helper: chọn DVKT nhiều tiết nhất trong chủ đề tiIdx (ưu tiên bài không phải chỉ lý thuyết)
        const findMaxTietDvInTopic = (tiIdx) => {
          const allInTopic = flatDvList.filter(f => f.ti === tiIdx);
          const nonTheoryInTopic = allInTopic.filter(f => !f.isTheoryOnly);
          const dvsInTopic = nonTheoryInTopic.length > 0 ? nonTheoryInTopic : allInTopic;
          if (dvsInTopic.length === 0) return null;
          return dvsInTopic.slice().sort((a, b) => {
            const soA = Number(topics[a.ti].donViKienThuc[a.di].soTiet) || 0;
            const soB = Number(topics[b.ti].donViKienThuc[b.di].soTiet) || 0;
            return soB - soA;
          })[0];
        };

        // Xếp hạng chủ đề theo tổng tiết giảm dần
        const topicsRanked = topics
          .map((t, ti) => ({
            ti,
            totalTiet: flatDvList.filter(f => f.ti === ti).reduce((s, f) => {
              return s + (Number(topics[f.ti].donViKienThuc[f.di].soTiet) || 0);
            }, 0)
          }))
          .sort((a, b) => b.totalTiet - a.totalTiet);

        if (hasManualTL) {
          // Phân bổ theo từng câu với phamVi
          tlCfgAF.questions.forEach((q) => {
            if (!q.subItems || q.subItems.length === 0) return;
            const phamVi = q.phamVi || 'cung_dvkt';
            const kieuYQ = q.kieuY || 'chung';
            const nY = q.subItems.length;

            // Phân bổ mức độ nhận thức: ý đầu Biết/Hiểu, ý sau Hiểu/VD
            const getLvl = (i) => {
              if (nY === 1) return 'hieu';
              if (nY === 2) return i === 0 ? 'hieu' : 'vanDung';
              const lvlMap = ['biet', 'hieu', 'vanDung'];
              return lvlMap[Math.min(i, 2)];
            };

            if (phamVi === 'cung_dvkt' || phamVi === 'cung_bai' || nY === 1) {
              // Tất cả ý → DVKT gap cao nhất (tránh bài chỉ lý thuyết/Nhận biết)
              let bestIdx = -1, maxGap = -Infinity;
              flatDvList.forEach((u, idx) => {
                if (u.target <= 0) return;
                if (hasNonTheoryGeneric && u.isTheoryOnly) return;
                const gap = u.target - u.current;
                if (gap > maxGap) { maxGap = gap; bestIdx = idx; }
              });
              if (bestIdx !== -1) {
                q.subItems.forEach((sub, i) => {
                  assignSubItemToDv(flatDvList[bestIdx], sub, getLvl(i));
                });
              }
            } else if (phamVi === 'cac_dvkt_cung_chu_de' || phamVi === 'cac_bai_cung_chu_de') {
              // Ý → các DVKT khác nhau trong cùng 1 chủ đề có gap cao nhất
              let bestTiGap = -Infinity, bestTi = -1;
              topicsRanked.forEach(({ ti }) => {
                const topicGap = flatDvList
                  .filter(f => f.ti === ti && !f.isTheoryOnly)
                  .reduce((s, f) => s + (f.target - f.current), 0);
                if (topicGap > bestTiGap) { bestTiGap = topicGap; bestTi = ti; }
              });
              if (bestTi === -1) bestTi = topicsRanked[0]?.ti ?? 0;
              const rawTopicDvs = flatDvList.filter(f => f.ti === bestTi);
              const nonTheoryTopicDvs = rawTopicDvs.filter(f => !f.isTheoryOnly);
              const topicDvs = nonTheoryTopicDvs.length > 0 ? nonTheoryTopicDvs : rawTopicDvs;
              const usedInQ = new Set();
              q.subItems.forEach((sub, i) => {
                let bestFlatIdx = -1, maxGap2 = -Infinity;
                topicDvs.forEach((f, idx) => {
                  if (usedInQ.has(idx)) return;
                  const gap = f.target - f.current;
                  if (gap > maxGap2) { maxGap2 = gap; bestFlatIdx = idx; }
                });
                if (bestFlatIdx === -1) {
                  // fallback: dùng lại nếu không đủ DVKT
                  topicDvs.forEach((f, idx) => {
                    const gap = f.target - f.current;
                    if (gap > maxGap2) { maxGap2 = gap; bestFlatIdx = idx; }
                  });
                }
                if (bestFlatIdx !== -1) {
                  usedInQ.add(bestFlatIdx);
                  assignSubItemToDv(topicDvs[bestFlatIdx], sub, getLvl(i));
                }
              });
            } else if (phamVi === 'cac_chu_de_khac_nhau') {
              // Mỗi ý → chủ đề khác nhau, lấy DVKT nhiều tiết nhất trong mỗi chủ đề
              const usedTopics = new Set();
              q.subItems.forEach((sub, i) => {
                let chosenTi = -1;
                for (const { ti } of topicsRanked) {
                  if (!usedTopics.has(ti)) { chosenTi = ti; break; }
                }
                if (chosenTi === -1) chosenTi = topicsRanked[0]?.ti ?? 0; // fallback
                usedTopics.add(chosenTi);
                const dvRef = findMaxTietDvInTopic(chosenTi);
                if (dvRef) assignSubItemToDv(dvRef, sub, getLvl(i));
              });
            }
          });
        } else {
          // Chế độ tự động (không có manual config) → dùng tuLuanPool (tránh bài chỉ lý thuyết/NB)
          tuLuanPool.forEach(item => {
            let bestIdx = -1, maxGap = -Infinity;
            flatDvList.forEach((u, idx) => {
              if (u.target <= 0) return;
              if (hasNonTheoryGeneric && u.isTheoryOnly) return;
              const gap = u.target - u.current;
              if (gap > maxGap) { maxGap = gap; bestIdx = idx; }
            });
            if (bestIdx === -1) return;
            const { ti, di } = flatDvList[bestIdx];
            const dv = topics[ti].donViKienThuc[di];
            if (!Array.isArray(dv.tuLuan.subItems)) dv.tuLuan.subItems = [];
            dv.tuLuan.subItems.push({
              id: crypto.randomUUID(),
              y: '',
              diem: Math.round(item.pts * 100) / 100,
              level: item.lvl
            });
            dv.tuLuan.biet        = dv.tuLuan.subItems.filter(s => s.level === 'biet').length;
            dv.tuLuan.hieu        = dv.tuLuan.subItems.filter(s => s.level === 'hieu').length;
            dv.tuLuan.vanDung     = dv.tuLuan.subItems.filter(s => s.level === 'vanDung').length;
            dv.tuLuan.diemBiet    = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'biet').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
            dv.tuLuan.diemHieu    = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'hieu').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
            dv.tuLuan.diemVanDung = Math.round(dv.tuLuan.subItems.filter(s => s.level === 'vanDung').reduce((s, sub) => s + (sub.diem || 0), 0) * 100) / 100;
            flatDvList[bestIdx].current += item.pts;
          });
        }

        // === SAU ĐÓ MỚI PHÂN BỔ CÁC LOẠI CÂU KHÁC ===
        console.log('📦 Autofill: Phân bổ các loại câu khác');
        otherItems.forEach(item => {
          let bestIdx = -1, maxGap = -Infinity;
          flatDvList.forEach((u, idx) => {
            if (u.target <= 0) return;
            const gap = u.target - u.current;
            if (gap > maxGap) { maxGap = gap; bestIdx = idx; }
          });
          if (bestIdx === -1) return;
          const { ti, di } = flatDvList[bestIdx];
          const dv = topics[ti].donViKienThuc[di];
          // Chß╗ë xß╗¡ l├╜ c├íc loß║íi c├óu kh├┤ng phß║úi tß╗▒ luß║¡n (─æ├ú xß╗¡ l├╜ ri├¬ng ß╗ƒ tr├¬n)
          dv[item.type][item.lvl]++;
          flatDvList[bestIdx].current += item.pts;
        });

        // === G├üN M├â N─éNG Lß╗░C CHß╗ê B├üO V├Ç Sß╗É THß╗¿ Tß╗░ C├éU Hß╗ÄI Tß╗░ ─Éß╗ÿNG ===
        console.log('≡ƒöù Autofill: G├ín m├ú n─âng lß╗▒c v├á nh├ún c├óu hß╗Åi');
        
        const isContinuous = state.config.isContinuousNumbering;
        const numP1 = Math.round(tP1 / dP1);
        const numP2 = Math.round(tP2 / (dP2 * 4));
        const numP3 = Math.round(tP3 / dP3);

        let p1GlobalCounter = 1;
        let p2GlobalCounter = isContinuous ? (p1GlobalCounter + numP1) : 1;
        let p3GlobalCounter = isContinuous ? (p2GlobalCounter + numP2) : 1;
        let tlGlobalCounter = isContinuous ? (p3GlobalCounter + numP3) : 1;

        // Biß║┐n ─æß║┐m sß╗æ ├╜ cho phß║ºn ─É├║ng/Sai (─æß╗â t├¡nh sß╗æ c├óu)
        let p2ItemCounter = 0;

        // Tiß╗ün tß╗æ (Prefix)
        const p1Pre = isContinuous ? 'C' : 'TN';
        const p2Pre = isContinuous ? 'C' : '─ÉS';
        const p3Pre = isContinuous ? 'C' : 'TLN';
        const tlPre = isContinuous ? 'C' : 'TL';

        const globalIndIdx = {
          biet: 0,
          hieu: 0,
          vanDung: 0,
          vanDungCao: 0
        };

        // Ta qu├⌐t theo tß╗½ng loß║íi c├óu hß╗Åi ─æß╗â ─æß║úm bß║úo sß╗æ thß╗⌐ tß╗▒ chß║íy li├¬n tß╗Ñc trong to├án ─æß╗ü
        ['nhieuLuaChon', 'dungSai', 'traLoiNgan', 'tuLuan'].forEach(type => {
          topics.forEach(t => {
            t.donViKienThuc.forEach(dv => {
              if (!dv.indicatorMap) dv.indicatorMap = {};
              const indicators = dv.selectedIndicators || [];
              
              const isMath = isMathSubject(state.examHeader?.monHoc);
              const isChem = isChemistrySubject(state.examHeader?.monHoc);
              const isBio = isBiologySubject(state.examHeader?.monHoc);
              const isPhy = isPhysicsSubject(state.examHeader?.monHoc);
              const isGeo = isGeographySubject(state.examHeader?.monHoc);
              const isKHTN = isKHTNSubject(state.examHeader?.monHoc);
              const allSourceData = isKHTN ? khtnAllIndicators : (isMath ? mathIndicators : (isChem ? chemistryIndicators : (isBio ? biologyIndicators : (isPhy ? physicsIndicators : (isGeo ? geographyIndicators : [])))));

              ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach(level => {
                // T├¡nh to├ín sß╗æ l╞░ß╗úng c├óu thß╗▒c tß║┐ ─æß╗â g├ín nh├ún
                let count = 0;
                if (type === 'tuLuan') {
                  count = dv.tuLuan?.subItems?.filter(s => s.level === level).length || 0;
                } else {
                  count = (dv[type] && dv[type][level]) ? Number(dv[type][level]) : 0;
                }

                if (count <= 0) return;

                const matchedInds = indicators.filter(code => {
                  const info = allSourceData.find(i => i.code === code);
                  const targetLevel = (isMath && level === 'vanDungCao') ? 'vanDung' : level;
                  if (info) {
                    return (info.level || '').toLowerCase() === targetLevel.toLowerCase();
                  } else {
                    // Fallback for custom indicators (like NT, TH, VD)
                    const lowerCode = code.toLowerCase();
                    if (targetLevel === 'biet' && (lowerCode.startsWith('nt') || lowerCode.startsWith('nb'))) return true;
                    if (targetLevel === 'hieu' && lowerCode.startsWith('th')) return true;
                    if (targetLevel === 'vanDungCao' && lowerCode.startsWith('vdc')) return true;
                    if (targetLevel === 'vanDung' && lowerCode.startsWith('vd') && !lowerCode.startsWith('vdc')) return true;
                    return false;
                  }
                });

                for (let i = 0; i < count; i++) {
                  // Key cho indicatorMap
                  const key = `${type}_${level}_${i}`;
                  
                  // G├ín nh├ún c├óu hß╗Åi
                  let label = "";
                  if (type === 'nhieuLuaChon') {
                    label = state.examConfig.isCauTruc4213 ? `I.${p1GlobalCounter++}` : `${p1Pre}${p1GlobalCounter++}`;
                  } else if (type === 'dungSai') {
                    const cauNo = p2GlobalCounter + Math.floor(p2ItemCounter / 4);
                    const yChar = String.fromCharCode(97 + (p2ItemCounter % 4));
                    label = state.examConfig.isCauTruc4213 ? `II.${cauNo}${yChar}` : `${p2Pre}${cauNo}${yChar}`;
                    p2ItemCounter++;
                  } else if (type === 'traLoiNgan') {
                    label = state.examConfig.isCauTruc4213 ? `III.${p3GlobalCounter++}` : `${p3Pre}${p3GlobalCounter++}`;
                  } else if (type === 'tuLuan') {
                    if (state.examConfig.isCauTruc4213) {
                       let currentIndex = tlGlobalCounter - 1;
                       let qIdx = 0;
                       let subIdx = 0;
                       if (state.config.hasTuLuan && state.tuLuanConfig && state.tuLuanConfig.questions) {
                           let tmp = currentIndex;
                           for (let q of state.tuLuanConfig.questions) {
                               const numY = q.subItems?.length || 1;
                               if (tmp < numY) {
                                   subIdx = tmp;
                                   break;
                               }
                               tmp -= numY;
                               qIdx++;
                           }
                       } else {
                           qIdx = currentIndex;
                           subIdx = -1; 
                       }
                       
                       const cauNo = qIdx + 1;
                       const yChar = subIdx >= 0 && state.tuLuanConfig?.questions?.[qIdx]?.subItems?.length > 1 ? String.fromCharCode(97 + subIdx) : '';
                       label = `TL.${cauNo}${yChar}`;
                       tlGlobalCounter++;
                    } else {
                       label = `${tlPre}${tlGlobalCounter++}`;
                    }
                  }

                  // Gán mã năng lực
                  let indCode = null;
                  if (isKHTN) {
                    indCode = getRowKhtnCode(dv, level);
                  } else if (matchedInds.length > 0) {
                    indCode = matchedInds[globalIndIdx[level] % matchedInds.length];
                    globalIndIdx[level]++;
                  } else if (indicators.length > 0) {
                    indCode = indicators[globalIndIdx[level] % indicators.length];
                    globalIndIdx[level]++;
                  }

                  dv.indicatorMap[key] = {
                    code: indCode,
                    label: label
                  };
                  if (isKHTN && indCode) {
                    dv.indicatorMap[`_level_${level}`] = { code: indCode, label: '' };
                  }
                }
              });
            });
          });
        });

        return { matrix: topics };
      }),

      // =========================================================
      // [NEW - CT TOAN 2018] Apply YCCD from CT2018 standard
      // lop: number 6-12, passed explicitly from UI dialog
      // Completely independent - does NOT touch any existing logic
      // =========================================================
      ct2018LastResult: null, // stores result of last applyCtToan2018 call

      applyCtToan2018: (lop) => set((state) => {
        const result = applyCtToan2018Helper(state, lop);
        if (result.error || !result.matrix) return { ct2018LastResult: { error: result.error } };
        return {
          matrix: result.matrix,
          ct2018LastResult: {
            updatedCount: result.updatedCount,
            filled: result.filled,
            skipped: result.skipped,
            warnings: result.warnings,
            lop: result.lop,
          }
        };
      }),

      clearCt2018Result: () => set({ ct2018LastResult: null }),

      smartImportData: (rawText) => set((state) => {
        try {
          let newMatrix = [...state.matrix];
          if (newMatrix.length === 1 && !newMatrix[0].tenChuDe && newMatrix[0].donViKienThuc.length === 1 && !newMatrix[0].donViKienThuc[0].noiDung) {
            newMatrix = [];
          }

          const text = rawText.trim();
          
          // --- Cß║óI TIß║╛N 1: T├îM JSON TRONG V─éN Bß║óN ---
          let jsonData = null;
          const jsonMatch = text.match(/\[\s*\{.*\}\s*\]|\{\s*".*"\s*:\s*.*\}/s);
          if (jsonMatch) {
            try {
              jsonData = JSON.parse(jsonMatch[0]);
            } catch (e) {
              console.warn("T├¼m thß║Ñy block giß╗æng JSON nh╞░ng parse lß╗ùi:", e);
            }
          }

          if (jsonData) {
            const dataArray = Array.isArray(jsonData) ? jsonData : [jsonData];
            dataArray.forEach(topicData => {
              newMatrix.push({
                id: crypto.randomUUID(),
                tenChuDe: topicData.tenChuDe || topicData.topic || "Chß╗º ─æß╗ü mß╗¢i",
                isNuaDauKi: false,
                yeuCauCanDat: '',
                donViKienThuc: (topicData.donViKienThucs || topicData.donViKienThuc || []).map(dv => ({
                  id: crypto.randomUUID(),
                  noiDung: dv.tenDonVi || dv.noiDung || dv.content || "B├ái mß╗¢i",
                  soTiet: Number(dv.soTiet) || 1,
                  isNuaDauKi: false,
                  yeuCauCanDat: dv.yccd || dv.yeuCauCanDat || "",
                  nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
                  dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
                  traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
                  tuLuan: { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] }
                }))
              });
            });
            return { matrix: newMatrix };
          }

          // --- Cß║óI TIß║╛N 2: Xß╗¼ L├¥ Dß╗« LIß╗åU Bß║óNG (EXCEL/WORD/TEXT) ---
          const rows = text.split('\n').map(r => r.trim()).filter(r => r);
          let currentTopicIndex = newMatrix.length > 0 ? newMatrix.length - 1 : -1;

          rows.forEach((row) => {
            const columns = row.split(/\t|\||;/).map(c => c.trim());
            let tenChuDe = "", tenDonVi = "", soTiet = 1, yccd = "";

            if (columns.length === 1) {
              // CHß╗ê C├ô 1 Cß╗ÿT: Kiß╗âm tra gß║»t gao h╞ín ─æß╗â tr├ính nhß║¡n nhß║ºm B├ái hß╗ìc l├á Chß╗º ─æß╗ü
              const isTopic = /^(ch╞░╞íng|chuong|chß╗º ─æß╗ü|chu de|phß║ºn|phan)\s+(\d+|[IVX]+)/i.test(columns[0]);
              if (isTopic) {
                tenChuDe = columns[0];
              } else {
                tenDonVi = columns[0];
                if (currentTopicIndex === -1) tenChuDe = "Ch╞░╞íng/Chß╗º ─æß╗ü 1";
              }
            } else if (columns.length === 2) {
              tenDonVi = columns[0];
              soTiet = columns[1];
              if (currentTopicIndex === -1) tenChuDe = "Ch╞░╞íng/Chß╗º ─æß╗ü 1";
            } else if (columns.length === 3) {
              tenChuDe = columns[0]; tenDonVi = columns[1]; soTiet = columns[2];
            } else {
              tenChuDe = columns[0]; tenDonVi = columns[1]; soTiet = columns[2]; yccd = columns[3];
            }

            if (tenChuDe) {
              // Nß║┐u ─æang c├│ chß╗º ─æß╗ü mß║╖c ─æß╗ïnh trß╗æng, th├¼ d├╣ng lu├┤n n├│ thay v├¼ push mß╗¢i
              if (newMatrix.length === 1 && !newMatrix[0].tenChuDe && newMatrix[0].donViKienThuc.length === 1 && !newMatrix[0].donViKienThuc[0].noiDung) {
                newMatrix[0].tenChuDe = tenChuDe;
                currentTopicIndex = 0;
              } else {
                newMatrix.push({ id: crypto.randomUUID(), tenChuDe, isNuaDauKi: false, yeuCauCanDat: '', donViKienThuc: [] });
                currentTopicIndex = newMatrix.length - 1;
              }
            }

            if (currentTopicIndex >= 0 && tenDonVi) {
              newMatrix[currentTopicIndex].donViKienThuc.push({
                id: crypto.randomUUID(),
                noiDung: tenDonVi,
                soTiet: Number(soTiet) || 1,
                yeuCauCanDat: yccd || '',
                nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 },
                dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
                traLoiNgan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
                tuLuan: { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] }
              });
            }
          });
          return { matrix: newMatrix };
        } catch (error) {
          alert("Lß╗ùi ph├ón t├¡ch dß╗» liß╗çu!");
          return state;
        }
      }),

      // Hàm mới: Chỉ nhập ĐVKT vào một Chủ đề nhất định
      importDonVisToTopic: (topicId, rawText) => set((state) => {
        const text = rawText.trim();
        const rows = text.split('\n').map(r => r.trim()).filter(r => r);
        
        return {
          matrix: state.matrix.map(topic => {
            if (topic.id !== topicId) return topic;
            
            const newDvs = [...topic.donViKienThuc];
            // Nếu ĐVKT duy nhất đang trống, xóa nó đi để thay bằng list mới
            if (newDvs.length === 1 && !newDvs[0].noiDung?.trim()) {
              newDvs.pop();
            }

            rows.forEach(row => {
              const cols = row.split(/\t|\||;/).map(c => c.trim());
              let name = cols[0], count = 1, yccd = "";
              if (!name) return;
              // Bỏ qua dòng tiêu đề nếu người dùng copy cả header
              if (/^(tên bài|nội dung|đơn vị kiến thức|bài học|stt)$/i.test(name)) return;
              if (cols.length >= 2) count = Number(cols[1]) || 1;
              if (cols.length >= 3) yccd = cols[2];
              
              newDvs.push({
                ...createDefaultDonVi(),
                noiDung: name,
                soTiet: count,
                yeuCauCanDat: yccd
              });
            });

            return { ...topic, donViKienThuc: newDvs.length > 0 ? newDvs : [createDefaultDonVi()] };
          })
        };
      }),

      addTopic: () => set((state) => ({ matrix: [...state.matrix, { ...defaultTopic, id: crypto.randomUUID(), donViKienThuc: [createDefaultDonVi()] }] })),
      removeTopic: (id) => set((state) => ({ matrix: state.matrix.filter(topic => topic.id !== id) })),
      updateTopicText: (id, field, value) => set((state) => ({ matrix: state.matrix.map(topic => topic.id === id ? { ...topic, [field]: value } : topic) })),

      // GIß╗« Lß║áI cho backward compatibility ΓÇö nh╞░ng KH├öNG D├ÖNG trong UI mß╗¢i
      updateQuestionCount: (id, type, level, value) => set((state) => ({
        matrix: state.matrix.map(topic => topic.id === id ? { ...topic, [type]: { ...(topic[type] || {}), [level]: Number(value) || 0 } } : topic)
      })),
      updateTuLuanPoint: (id, field, value) => set((state) => ({
        matrix: state.matrix.map(topic => topic.id === id ? { ...topic, tuLuan: { ...(topic.tuLuan || {}), [field]: Number(value) || 0 } } : topic)
      })),
      updateSoTiet: (id, value) => set((state) => ({
        matrix: state.matrix.map(topic => topic.id === id ? { ...topic, soTiet: Number(value) || 0 } : topic)
      })),
      resetAll: () => set({ matrix: [{ ...defaultTopic, id: crypto.randomUUID(), donViKienThuc: [createDefaultDonVi()] }] })
    }),
    {
      name: 'exam-matrix-storage',
      version: 14,
      migrate: (persistedState, version) => {
        // Migration v2 ΓåÆ v3: model API
        if (version < 3) {
          const deprecatedModels = ['gemini-1.5-flash', 'gemini-1.5-pro', 'gemini-pro'];
          if (!persistedState.selectedModel || deprecatedModels.includes(persistedState.selectedModel)) {
            persistedState.selectedModel = 'gemini-2.0-flash';
          }
        }

        // Migration v3 ΓåÆ v4: noiDung + soTiet ΓåÆ donViKienThuc[]
        if (version < 4) {
          if (persistedState.matrix && Array.isArray(persistedState.matrix)) {
            persistedState.matrix = persistedState.matrix.map(topic => {
              if (!topic.donViKienThuc) {
                topic.donViKienThuc = [{
                  id: crypto.randomUUID(),
                  noiDung: topic.noiDung || '',
                  soTiet: Number(topic.soTiet) || 1,
                }];
              }
              return topic;
            });
          }
        }

        // Migration v4 ΓåÆ v5: Chuyß╗ân question counts tß╗½ topic ΓåÆ ─ÉVKT[0]
        if (version < 5) {
          if (persistedState.matrix && Array.isArray(persistedState.matrix)) {
            persistedState.matrix = persistedState.matrix.map(topic => {
              const dvList = topic.donViKienThuc || [];
              if (dvList.length > 0) {
                // Copy topic-level counts v├áo ─ÉVKT ─æß║ºu ti├¬n (nß║┐u ─ÉVKT ch╞░a c├│)
                const firstDv = dvList[0];
                if (!firstDv.nhieuLuaChon && topic.nhieuLuaChon) {
                  firstDv.nhieuLuaChon = { ...topic.nhieuLuaChon };
                }
                if (!firstDv.dungSai && topic.dungSai) {
                  firstDv.dungSai = { ...topic.dungSai };
                }
                if (!firstDv.traLoiNgan && topic.traLoiNgan) {
                  firstDv.traLoiNgan = { ...topic.traLoiNgan };
                }
                if (!firstDv.tuLuan && topic.tuLuan) {
                  firstDv.tuLuan = { ...topic.tuLuan };
                }
                // Nß║┐u ─ÉVKT c├│ phanBo (tß╗½ autoFill c┼⌐), chuyß╗ân phanBo ΓåÆ fields ch├¡nh
                dvList.forEach(dv => {
                  if (dv.phanBo) {
                    if (!dv.nhieuLuaChon) dv.nhieuLuaChon = { ...(dv.phanBo.nhieuLuaChon || { biet: 0, hieu: 0, vanDung: 0 }) };
                    if (!dv.dungSai) dv.dungSai = { ...(dv.phanBo.dungSai || { biet: 0, hieu: 0, vanDung: 0 }) };
                    if (!dv.traLoiNgan) dv.traLoiNgan = { ...(dv.phanBo.traLoiNgan || { biet: 0, hieu: 0, vanDung: 0 }) };
                    if (!dv.tuLuan) dv.tuLuan = { ...(dv.phanBo.tuLuan || { biet: 0, hieu: 0, vanDung: 0 }), diemBiet: 0, diemHieu: 0, diemVanDung: 0 };
                    delete dv.phanBo;
                  }
                  // ─Éß║úm bß║úo mß╗ìi ─ÉVKT ─æß╗üu c├│ fields mß║╖c ─æß╗ïnh
                  if (!dv.nhieuLuaChon) dv.nhieuLuaChon = { biet: 0, hieu: 0, vanDung: 0 };
                  if (!dv.dungSai) dv.dungSai = { biet: 0, hieu: 0, vanDung: 0 };
                  if (!dv.traLoiNgan) dv.traLoiNgan = { biet: 0, hieu: 0, vanDung: 0 };
                  if (!dv.tuLuan) dv.tuLuan = { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0 };
                });
              }
              return topic;
            });
          }
        }

        // Migration v5 ΓåÆ v6: Th├¬m examConfig mß║╖c ─æß╗ïnh nß║┐u ch╞░a c├│
        if (version < 6) {
          if (!persistedState.examConfig) {
            persistedState.examConfig = {
              tongDiem: 10.0,
              tongDiemP1: 3.0, diemMoiCauP1: 0.25,
              tongDiemP2: 2.0, diemMoiYP2: 0.25,
              tongDiemP3: 2.0, diemMoiYP3: 0.25,
              diemMoiYTuLuan: 0.5,
              tiLeNhanThuc: { biet: 40, hieu: 30, vanDung: 30 }
            };
          }
        }

        // Migration v6 ΓåÆ v7: Bß╗ò sung tongDiem, diemMoiYTuLuan nß║┐u thiß║┐u
        if (version < 7) {
          if (persistedState.examConfig) {
            if (persistedState.examConfig.tongDiem === undefined) {
              persistedState.examConfig.tongDiem = 10.0;
            }
            if (persistedState.examConfig.diemMoiYTuLuan === undefined) {
              persistedState.examConfig.diemMoiYTuLuan = 0.5;
            }
          }
        }

        // Migration v8 ΓåÆ v9: Th├¬m tuLuanConfig cho cß║Ñu h├¼nh tß╗▒ luß║¡n chi tiß║┐t
        if (version < 9) {
          if (!persistedState.tuLuanConfig) {
            persistedState.tuLuanConfig = {
              enabled: false,
              questions: [
                { id: 'tl_q1', label: 'C├óu 1', subItems: [
                  { diem: 0.5 },
                  { diem: 0.5 },
                ]},
                { id: 'tl_q2', label: 'C├óu 2', subItems: [
                  { diem: 0.5 },
                  { diem: 1.0 },
                ]},
                { id: 'tl_q3', label: 'C├óu 3', subItems: [
                  { diem: 1.0 },
                ]},
                { id: 'tl_q4', label: 'C├óu 4', subItems: [
                  { diem: 1.0 },
                ]},
              ],
            };
          }
        }

        // Migration v9 ΓåÆ v10: Bß╗Å tr╞░ß╗¥ng yccd khß╗Åi tuLuanConfig subItems (YCC─É chuyß╗ân sang ─æß║╖c tß║ú)
        if (version < 10) {
          if (persistedState.tuLuanConfig && persistedState.tuLuanConfig.questions) {
            persistedState.tuLuanConfig.questions.forEach(q => {
              if (q.subItems) {
                q.subItems = q.subItems.map(sub => {
                  const { yccd, ...rest } = sub;
                  // Bß╗Å level nß║┐u tß╗ôn tß║íi (level sß║╜ ─æ╞░ß╗úc auto-g├ín khi auto-fill)
                  const { level: _level, ...rest2 } = rest;
                  return rest2;
                });
              }
            });
          }
        }

        // Migration v7 ΓåÆ v8: Th├¬m subItems[] cho tß╗▒ luß║¡n linh hoß║ít (giß╗» backward compat)
        if (version < 8) {
          if (persistedState.matrix && Array.isArray(persistedState.matrix)) {
            persistedState.matrix.forEach(topic => {
              (topic.donViKienThuc || []).forEach(dv => {
                if (dv.tuLuan) {
                  if (!Array.isArray(dv.tuLuan.subItems)) {
                    // Nß║┐u c├│ ─æiß╗âm c┼⌐, chuyß╗ân th├ánh subItems mß║╖c ─æß╗ïnh
                    const subs = [];
                    if (dv.tuLuan.biet > 0) {
                      for (let i = 0; i < dv.tuLuan.biet; i++) {
                        subs.push({ y: '', diem: dv.tuLuan.diemBiet / dv.tuLuan.biet || 0.5, level: 'biet' });
                      }
                    }
                    if (dv.tuLuan.hieu > 0) {
                      for (let i = 0; i < dv.tuLuan.hieu; i++) {
                        subs.push({ y: '', diem: dv.tuLuan.diemHieu / dv.tuLuan.hieu || 0.5, level: 'hieu' });
                      }
                    }
                    if (dv.tuLuan.vanDung > 0) {
                      for (let i = 0; i < dv.tuLuan.vanDung; i++) {
                        subs.push({ y: '', diem: dv.tuLuan.diemVanDung / dv.tuLuan.vanDung || 0.5, level: 'vanDung' });
                      }
                    }
                    dv.tuLuan.subItems = subs;
                  }
                } else {
                  dv.tuLuan = { biet: 0, hieu: 0, vanDung: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, subItems: [] };
                }
              });
            });
          }
          if (persistedState.examConfig) {
            // Bß╗ò sung cß║Ñu tr├║c To├ín 4-2-4 nß║┐u m├┤n l├á To├ín
            if (isMathSubject(persistedState.examHeader?.monHoc)) {
              persistedState.examConfig.tongDiemP1 = 4.0;
              persistedState.examConfig.diemMoiCauP1 = 0.25;
              persistedState.examConfig.tongDiemP2 = 2.0;
              persistedState.examConfig.diemMoiYP2 = 0.25;
              persistedState.examConfig.tongDiemP3 = 0;
              persistedState.examConfig.tiLeNhanThuc = { biet: 40, hieu: 30, vanDung: 30 };
            }
          }
        }

        // Migration v10 ΓåÆ v11: Force-fix tiLeNhanThuc = 40-30-30 (fix bug migration v8 set sai cho To├ín)
        if (version < 11) {
          if (persistedState.examConfig && persistedState.examConfig.tiLeNhanThuc) {
            persistedState.examConfig.tiLeNhanThuc = { biet: 40, hieu: 30, vanDung: 30 };
          }
        }


        // Migration v11 -> v12: Them khtnConfig cho mon KHTN THCS
        if (version < 12) {
          if (!persistedState.khtnConfig) {
            persistedState.khtnConfig = {
              lop: '8',
              manualLop: false,
              tichHopNLS: true,
              tichHopAI: true,
              tichHopSTEM: false,
            };
          } else if (persistedState.khtnConfig.manualLop === undefined) {
            // Đảm bảo field manualLop luôn tồn tại trong store đã lưu
            persistedState.khtnConfig.manualLop = false;
          }
        }

        // Migration v12 -> v13: Cập nhật tuLuanConfig mặc định thành 3 câu 3 điểm (Câu 1: 1đ khác CĐ, Câu 2: 2 ý 0.5đ cùng CĐ, Câu 3: 1đ)
        if (version < 13) {
          if (!persistedState.tuLuanConfig?.enabled || (persistedState.tuLuanConfig?.questions?.length === 4 && Math.abs((persistedState.tuLuanConfig.questions.reduce((s, q) => s + (q.subItems || []).reduce((s2, sub) => s2 + (Number(sub.diem) || 0), 0), 0)) - 4.5) < 0.01)) {
            persistedState.tuLuanConfig = {
              enabled: false,
              questions: [
                { id: 'tl_q1', label: 'Câu 1', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0 }] },
                { id: 'tl_q2', label: 'Câu 2', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_bai_cung_chu_de',  subItems: [{ diem: 0.5 }, { diem: 0.5 }] },
                { id: 'tl_q3', label: 'Câu 3', kienThuc: '', kieuY: 'doc_lap', phamVi: 'cac_chu_de_khac_nhau', subItems: [{ diem: 1.0 }] },
              ],
            };
          }
        }

        // Migration v13 -> v14: Sửa triệt để lỗi font / mojibake trong examHeader từ localStorage
        if (version < 14) {
          if (persistedState.examHeader) {
            const isMojibake = (str) => typeof str === 'string' && (/[├┤╖ñ£—ÉÇÈÍ¿»]/.test(str) || /SB╖|TR\s*├|l\s*├ím/i.test(str));
            if (isMojibake(persistedState.examHeader.soGD)) {
              persistedState.examHeader.soGD = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO...';
            }
            if (isMojibake(persistedState.examHeader.truong)) {
              persistedState.examHeader.truong = 'TRƯỜNG:.............................';
            }
            if (isMojibake(persistedState.examHeader.kyThi)) {
              persistedState.examHeader.kyThi = 'ĐỀ KIỂM TRA ĐỊNH KÌ';
            }
            if (isMojibake(persistedState.examHeader.thoiGian)) {
              persistedState.examHeader.thoiGian = 'làm bài: 45 phút';
            }
            if (isMojibake(persistedState.examHeader.namHoc)) {
              persistedState.examHeader.namHoc = '202... - 202...';
            }
            if (isMojibake(persistedState.examHeader.monHoc)) {
              persistedState.examHeader.monHoc = '........................';
            }
          }
        }

        return persistedState;
      },
      onRehydrateStorage: () => (state) => {
        if (state && state.examHeader) {
          const isMojibake = (str) => typeof str === 'string' && (/[├┤╖ñ£—ÉÇÈÍ¿»]/.test(str) || /SB╖|TR\s*├|l\s*├ím/i.test(str));
          let changed = false;
          const h = { ...state.examHeader };
          if (isMojibake(h.soGD)) { h.soGD = 'SỞ GIÁO DỤC VÀ ĐÀO TẠO...'; changed = true; }
          if (isMojibake(h.truong)) { h.truong = 'TRƯỜNG:.............................'; changed = true; }
          if (isMojibake(h.kyThi)) { h.kyThi = 'ĐỀ KIỂM TRA ĐỊNH KÌ'; changed = true; }
          if (isMojibake(h.thoiGian)) { h.thoiGian = 'làm bài: 45 phút'; changed = true; }
          if (isMojibake(h.namHoc)) { h.namHoc = '202... - 202...'; changed = true; }
          if (isMojibake(h.monHoc)) { h.monHoc = '........................'; changed = true; }
          if (changed) {
            state.examHeader = h;
          }
        }
        if (state && state.examConfig) {
          const flags = resolveExamStructureFlags(state.examHeader, state.examConfig, state.config);
          state.examConfig = {
            ...state.examConfig,
            isCauTruc4213: flags.isCauTruc4213,
            isCauTrucKHTNVao10: flags.isCauTrucKHTNVao10,
            isCauTrucCongNghe8_7030: flags.isCauTrucCongNghe8_7030,
            isCauTrucToan8_5050: flags.isCauTrucToan8_5050,
            isCauTrucToan3223: flags.isCauTrucToan3223,
          };
        }
      }
    }
  )
);

// Export helpers cho các component sử dụng
export { getTopicSum, getTopicTuLuanDiem, getTuLuanCauCount, getTotalSoTiet, isNewMathStructure, isKHTNSubject, isMathSubject, isCongNgheSubject };
