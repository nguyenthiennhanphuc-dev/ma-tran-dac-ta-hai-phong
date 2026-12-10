// Tên file: src/utils/examPromptHelper.js

const toIndCode = (m) => (m ? (typeof m === 'object' ? (m.code || '') : m) : '');

/**
 * Thống kê số lượng & điểm số thực tế theo 2 giai đoạn (Trước GK / Sau GK) từ Ma trận hiện tại.
 */
export function computePhaseBreakdown(matrix = [], examConfig = {}, config = {}, hasManualTLConfig = false, tuLuanConfig = null) {
  const dP1 = Number(examConfig?.diemMoiCauP1) || 0.25;
  const dP2 = Number(examConfig?.diemMoiYP2) || 0.25;
  const dP3 = Number(examConfig?.diemMoiYP3) || 0.25;

  const initBucket = () => ({
    p1: { biet: 0, hieu: 0, vanDung: 0, total: 0, pts: 0 },
    p2: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0, totalY: 0, pts: 0 },
    p3: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0, total: 0, pts: 0 },
    tl: { bietPts: 0, hieuPts: 0, vdPts: 0, vdcPts: 0, pts: 0, cau: 0 },
    totalPts: 0,
  });

  const dau = initBucket();
  const sau = initBucket();

  (matrix || []).forEach((topic) => {
    (topic.donViKienThuc || []).forEach((dv) => {
      const target = dv.isNuaDauKi ? dau : sau;
      const nlc = dv.nhieuLuaChon || {};
      target.p1.biet += Number(nlc.biet) || 0;
      target.p1.hieu += Number(nlc.hieu) || 0;
      target.p1.vanDung += Number(nlc.vanDung) || 0;

      const ds = dv.dungSai || {};
      target.p2.biet += Number(ds.biet) || 0;
      target.p2.hieu += Number(ds.hieu) || 0;
      target.p2.vanDung += Number(ds.vanDung) || 0;
      target.p2.vanDungCao += Number(ds.vanDungCao) || 0;

      if (config.hasTraLoiNgan !== false) {
        const tln = dv.traLoiNgan || {};
        target.p3.biet += Number(tln.biet) || 0;
        target.p3.hieu += Number(tln.hieu) || 0;
        target.p3.vanDung += Number(tln.vanDung) || 0;
        target.p3.vanDungCao += Number(tln.vanDungCao) || 0;
      }

      if (config.hasTuLuan !== false) {
        const tl = dv.tuLuan || {};
        target.tl.bietPts += Number(tl.diemBiet) || 0;
        target.tl.hieuPts += Number(tl.diemHieu) || 0;
        target.tl.vdPts += Number(tl.diemVanDung) || 0;
        target.tl.vdcPts += Number(tl.diemVanDungCao) || 0;
        const subItems = Array.isArray(tl.subItems) ? tl.subItems : [];
        if (subItems.length > 0) {
          target.tl.cau += subItems.length;
        } else {
          target.tl.cau += (Number(tl.biet) || 0) + (Number(tl.hieu) || 0) + (Number(tl.vanDung) || 0) + (Number(tl.vanDungCao) || 0);
        }
      }
    });
  });

  let manualPts = 0;
  if (hasManualTLConfig && Array.isArray(tuLuanConfig?.questions)) {
    // Tổng câu TL thực tế theo cấu hình thủ công (ưu tiên gắn về Sau GK ở mode cuối kì)
    manualPts = Math.round(
      tuLuanConfig.questions.reduce(
        (sum, q) => sum + (q.subItems || []).reduce((s2, sub) => s2 + (Number(sub.diem) || 0), 0),
        0
      ) * 100
    ) / 100;
  }

  [dau, sau].forEach((b) => {
    b.p1.total = b.p1.biet + b.p1.hieu + b.p1.vanDung;
    b.p1.pts = Math.round(b.p1.total * dP1 * 100) / 100;

    b.p2.totalY = b.p2.biet + b.p2.hieu + b.p2.vanDung + b.p2.vanDungCao;
    b.p2.pts = Math.round(b.p2.totalY * dP2 * 100) / 100;

    b.p3.total = b.p3.biet + b.p3.hieu + b.p3.vanDung + b.p3.vanDungCao;
    b.p3.pts = Math.round(b.p3.total * dP3 * 100) / 100;

    b.tl.pts = Math.round((b.tl.bietPts + b.tl.hieuPts + b.tl.vdPts + b.tl.vdcPts) * 100) / 100;
  });

  if (dau.tl.pts === 0 && sau.tl.pts === 0 && manualPts > 0) {
    sau.tl.cau = tuLuanConfig.questions.length;
    sau.tl.pts = manualPts;
  }

  [dau, sau].forEach((b) => {
    b.totalPts = Math.round((b.p1.pts + b.p2.pts + b.p3.pts + b.tl.pts) * 100) / 100;
  });

  return { dau, sau };
}

/**
 * Tạo chuỗi `[KHUNG ĐỀ KIỂM TRA CHI TIẾT]` chuẩn 4-2-1-3 (khớp Câu 1..25 và giai đoạn Trước/Sau GK).
 */
export function buildKhungDe4213Text(matrix = [], config = {}, examConfig = {}, tuLuanConfig = null, localTuLuanGroups = []) {
  const showPhase = Boolean(config?.isCuoiKi);
  const dP1 = Number(examConfig?.diemMoiCauP1) || 0.25;
  const dP3 = Number(examConfig?.diemMoiYP3) || 0.25;
  const levelNameMap = {
    biet: 'Nhận biết',
    hieu: 'Thông hiểu',
    vanDung: 'Vận dụng',
    vanDungCao: 'Vận dụng cao',
  };

  let p1Text = '';
  let qIndexP1 = 1;
  const dsPool = [];
  let p3Text = '';
  let qIndexP3 = 1;

  (matrix || []).forEach((topic, tIdx) => {
    const tenChuDe = topic.tenChuDe || `Chủ đề ${tIdx + 1}`;
    (topic.donViKienThuc || []).forEach((dv) => {
      const tenBai = dv.noiDung || 'Chưa rõ';
      const phaseTag = showPhase ? (dv.isNuaDauKi ? ' [Trước GK]' : ' [Sau GK]') : '';

      ['biet', 'hieu', 'vanDung'].forEach((level) => {
        const count = Number(dv.nhieuLuaChon?.[level]) || 0;
        for (let i = 0; i < count; i++) {
          const indCode = toIndCode(dv.indicatorMap?.[`nhieuLuaChon_${level}_${i}`]);
          const indSuffix = indCode ? `, Mã NL: ${indCode}` : '';
          p1Text += `- Câu ${qIndexP1}${phaseTag}: Mức độ ${levelNameMap[level]} (${String(dP1).replace('.', ',')}đ), Chủ đề: ${tenChuDe} (${tenBai})${indSuffix}\n`;
          qIndexP1++;
        }
      });

      ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach((level) => {
        const count = Number(dv.dungSai?.[level]) || 0;
        for (let i = 0; i < count; i++) {
          const indCode = toIndCode(dv.indicatorMap?.[`dungSai_${level}_${i}`]);
          dsPool.push({
            tenChuDe,
            tenBai,
            phaseTag,
            levelName: levelNameMap[level],
            indCode,
          });
        }
      });

      if (config.hasTraLoiNgan !== false) {
        ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach((level) => {
          const count = Number(dv.traLoiNgan?.[level]) || 0;
          for (let i = 0; i < count; i++) {
            const p3Num = 18 + qIndexP3;
            const indCode = toIndCode(dv.indicatorMap?.[`traLoiNgan_${level}_${i}`]);
            const indSuffix = indCode ? `, Mã NL: ${indCode}` : '';
            p3Text += `- Câu ${p3Num}${phaseTag}: Mức độ ${levelNameMap[level]} (${String(dP3).replace('.', ',')}đ), Chủ đề: ${tenChuDe} (${tenBai})${indSuffix}\n`;
            qIndexP3++;
          }
        });
      }
    });
  });

  let p2Text = '';
  const numTF = Math.ceil(dsPool.length / 4);
  for (let i = 0; i < numTF; i++) {
    const chunk = dsPool.slice(i * 4, (i + 1) * 4);
    const p2Num = 16 + i + 1;
    const chunkPhase = chunk[0]?.phaseTag || '';
    const descParts = chunk.map((it, yIdx) => {
      const lbl = String.fromCharCode(97 + yIdx);
      return `${lbl}) ${it.levelName}${it.indCode ? ` [${it.indCode}]` : ''}`;
    }).join(', ');
    const dvkts = [...new Set(chunk.map((it) => `${it.tenChuDe} (${it.tenBai})`))].join('; ');
    p2Text += `- Câu ${p2Num}${chunkPhase}: 1 đề bài chung + ${chunk.length} ý (${descParts}), thuộc: ${dvkts}\n`;
  }

  let p4Text = '';
  if (config.hasTuLuan !== false) {
    const hasManual = Boolean(tuLuanConfig?.enabled) && Array.isArray(tuLuanConfig?.questions) && tuLuanConfig.questions.length > 0;
    if (hasManual) {
      tuLuanConfig.questions.forEach((q, i) => {
        const p4Num = 22 + i + 1;
        const subs = Array.isArray(q.subItems) ? q.subItems : [];
        const totalDiem = Math.round(subs.reduce((s, si) => s + (Number(si.diem) || 0), 0) * 100) / 100;
        const lvls = subs.map((si) => levelNameMap[si.level] || 'Thông hiểu').join(', ');
        p4Text += `- Câu ${p4Num}${showPhase ? ' [Sau GK]' : ''}: Tự luận (${lvls || 'Thông hiểu'}, ${String(totalDiem || 1).replace('.', ',')} điểm)\n`;
      });
    } else if (Array.isArray(localTuLuanGroups) && localTuLuanGroups.length > 0) {
      localTuLuanGroups.forEach((group, i) => {
        const p4Num = 22 + i + 1;
        const first = group.items?.[0] || {};
        const totalDiem = Math.round((group.items || []).reduce((s, it) => s + (Number(it.diem) || 0), 0) * 100) / 100;
        if ((group.items?.length || 1) === 1) {
          p4Text += `- Câu ${p4Num}${showPhase ? ' [Sau GK]' : ''}: Tự luận 1 ý (${first.levelName || 'Thông hiểu'}, ${String(totalDiem || 1).replace('.', ',')}đ), Chủ đề: ${group.chuDe || first.tenChuDe || ''} (${first.tenBai || ''})\n`;
        } else {
          p4Text += `- Câu ${p4Num}${showPhase ? ' [Sau GK]' : ''}: Tự luận ${group.items.length} ý (tổng ${String(totalDiem).replace('.', ',')}đ), Chủ đề: ${group.chuDe || ''}\n`;
        }
      });
    } else {
      // Thu thập từ matrix theo subItems hoặc level
      let tlIdx = 0;
      (matrix || []).forEach((topic, tIdx) => {
        const tenChuDe = topic.tenChuDe || `Chủ đề ${tIdx + 1}`;
        (topic.donViKienThuc || []).forEach((dv) => {
          const tenBai = dv.noiDung || '';
          const phaseTag = showPhase ? (dv.isNuaDauKi ? ' [Trước GK]' : ' [Sau GK]') : '';
          const subItems = Array.isArray(dv.tuLuan?.subItems) ? dv.tuLuan.subItems : [];
          if (subItems.length > 0) {
            subItems.forEach((sub) => {
              const p4Num = 22 + tlIdx + 1;
              p4Text += `- Câu ${p4Num}${phaseTag}: Tự luận (${levelNameMap[sub.level] || 'Thông hiểu'}, ${String(sub.diem || 1).replace('.', ',')}đ), Chủ đề: ${tenChuDe} (${tenBai})\n`;
              tlIdx++;
            });
          } else {
            ['biet', 'hieu', 'vanDung', 'vanDungCao'].forEach((lvl) => {
              const cnt = Number(dv.tuLuan?.[lvl]) || 0;
              const diemKey = lvl === 'biet' ? 'diemBiet' : lvl === 'hieu' ? 'diemHieu' : lvl === 'vanDung' ? 'diemVanDung' : 'diemVanDungCao';
              const diemTotal = Number(dv.tuLuan?.[diemKey]) || 0;
              for (let k = 0; k < cnt; k++) {
                const p4Num = 22 + tlIdx + 1;
                const d = cnt > 0 && diemTotal > 0 ? Math.round((diemTotal / cnt) * 100) / 100 : 1;
                p4Text += `- Câu ${p4Num}${phaseTag}: Tự luận (${levelNameMap[lvl]}, ${String(d).replace('.', ',')}đ), Chủ đề: ${tenChuDe} (${tenBai})\n`;
                tlIdx++;
              }
            });
          }
        });
      });
    }
  }

  let khung = `[KHUNG ĐỀ KIỂM TRA CHI TIẾT — SOẠN ĐÚNG THỨ TỰ CÂU TỪ 1 ĐẾN HẾT]:\n`;
  if (p1Text) khung += `PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN (${qIndexP1 - 1} câu)\n${p1Text}\n`;
  if (p2Text) khung += `PHẦN II. TRẮC NGHIỆM ĐÚNG/SAI (${numTF} câu, mỗi câu 4 ý a, b, c, d)\n${p2Text}\n`;
  if (p3Text) khung += `PHẦN III. TRẮC NGHIỆM TRẢ LỜI NGẮN (${qIndexP3 - 1} câu)\n${p3Text}\n`;
  if (p4Text) khung += `PHẦN IV. TỰ LUẬN\n${p4Text}\n`;
  return khung;
}

/**
 * Ánh xạ danh sách câu hỏi nháp sang các ô slot trong Khung Đề.
 * Thứ tự ưu tiên:
 * 1. `_originalSlotKey` (khi tạo câu hỏi tương tự)
 * 2. Khớp đúng số thứ tự câu (`Number(q.soCau) === slot.displayNum`) trong cùng `loai`
 * 3. Khớp `maNangLuc` (+ ưu tiên cùng `giaiDoan` Trước/Sau GK nếu có)
 * 4. Khớp `giaiDoan` (Trước/Sau GK)
 * 5. Ô phù hợp đầu tiên còn lại theo thứ tự.
 */
export function assignQuestionsToSlots(questions = [], candidateSlots = []) {
  const pool = [...candidateSlots];
  const assignments = [];
  const unmatched = [];

  for (const q of questions) {
    let idx = -1;

    if (q._fromSimilar && q._originalSlotKey) {
      idx = pool.findIndex((s) => s.key === q._originalSlotKey);
    }

    if (idx === -1 && q.soCau) {
      const qNum = parseInt(q.soCau, 10);
      if (!Number.isNaN(qNum)) {
        idx = pool.findIndex((s) => s.displayNum === qNum);
      }
    }

    if (idx === -1 && q.maNangLuc) {
      if (q.giaiDoan) {
        idx = pool.findIndex((s) => s.giaiDoan === q.giaiDoan && s.inds && s.inds.includes(q.maNangLuc));
      }
      if (idx === -1) {
        idx = pool.findIndex((s) => s.inds && s.inds.includes(q.maNangLuc));
      }
    }

    if (idx === -1 && q.giaiDoan) {
      idx = pool.findIndex((s) => s.giaiDoan === q.giaiDoan);
    }

    if (idx === -1 && pool.length > 0) {
      idx = 0;
    }

    if (idx !== -1) {
      const [slot] = pool.splice(idx, 1);
      assignments.push({ question: q, slot });
    } else {
      unmatched.push(q);
    }
  }

  return { assignments, unmatched };
}

/**
 * Chuẩn hóa các cờ cấu trúc đề theo môn học và nguyên tắc loại trừ lẫn nhau
 * để tránh rò rỉ cờ cũ (vd: `isCauTrucCongNghe8_7030` dính chung với `isCauTruc4213`).
 */
export function resolveExamStructureFlags(examHeader = {}, examConfig = {}, config = {}) {
  const monHoc = String(examHeader?.monHoc || examConfig?.monHoc || '');
  const isMonKHTN = Boolean(
    examConfig?.subject === 'khtn' ||
    /khoa.*h[oọ]c.*t[uự].*nhi[eê]n|khoa\s*hoc\s*tu\s*nhien|khtn/i.test(monHoc)
  );
  const isMonCongNghe = /công\s*nghệ|cong\s*nghe/i.test(monHoc);
  const isMonToan = /toán|toan|đại\s*số|dai\s*so|hình\s*học|hinh\s*hoc|giải\s*tích|giai\s*tich/i.test(monHoc);

  let isCauTrucKHTNVao10 = false;
  let isCauTruc4213 = false;
  let isCauTrucCongNghe8_7030 = false;
  let isCauTrucToan8_5050 = false;
  let isCauTrucToan3223 = false;

  if (isMonKHTN) {
    isCauTrucKHTNVao10 = Boolean(
      examConfig?.isCauTrucKHTNVao10 ||
      (!config?.hasTuLuan && Number(examConfig?.tongDiemP1) === 5.5) ||
      (!config?.hasTuLuan && examHeader?.kyThi && /vào\s*10|tuyển\s*sinh/i.test(examHeader.kyThi))
    );
    const hasExact4213Points =
      Number(examConfig?.tongDiemP1) === 4 &&
      Number(examConfig?.tongDiemP2) === 2 &&
      Number(examConfig?.tongDiemP3) === 1;
    isCauTruc4213 = !isCauTrucKHTNVao10 && (
      Boolean(examConfig?.isCauTruc4213) ||
      hasExact4213Points ||
      examConfig?.isCauTruc4213 !== false
    );
  } else if (isMonCongNghe) {
    isCauTrucCongNghe8_7030 = Boolean(examConfig?.isCauTrucCongNghe8_7030);
  } else if (isMonToan) {
    isCauTrucToan8_5050 = Boolean(examConfig?.isCauTrucToan8_5050);
    isCauTrucToan3223 = !isCauTrucToan8_5050 && Boolean(examConfig?.isCauTrucToan3223);
  } else {
    isCauTrucKHTNVao10 = Boolean(examConfig?.isCauTrucKHTNVao10);
    isCauTruc4213 = !isCauTrucKHTNVao10 && Boolean(examConfig?.isCauTruc4213);
    isCauTrucCongNghe8_7030 = !isCauTrucKHTNVao10 && !isCauTruc4213 && Boolean(examConfig?.isCauTrucCongNghe8_7030);
    isCauTrucToan8_5050 = !isCauTrucKHTNVao10 && !isCauTruc4213 && !isCauTrucCongNghe8_7030 && Boolean(examConfig?.isCauTrucToan8_5050);
    isCauTrucToan3223 = !isCauTrucKHTNVao10 && !isCauTruc4213 && !isCauTrucCongNghe8_7030 && !isCauTrucToan8_5050 && Boolean(examConfig?.isCauTrucToan3223);
  }

  return {
    isKHTNMon: Boolean(isMonKHTN || isCauTruc4213 || isCauTrucKHTNVao10),
    isCongNgheMon: Boolean(isMonCongNghe || isCauTrucCongNghe8_7030),
    isToanMon: Boolean(isMonToan || isCauTrucToan8_5050 || isCauTrucToan3223),
    isCauTrucKHTNVao10,
    isCauTruc4213,
    isCauTrucCongNghe8_7030,
    isCauTrucToan8_5050,
    isCauTrucToan3223,
  };
}

/**
 * Tạo phần mở đầu siêu lệnh sinh đề chuẩn Hải Phòng KHTN 4-2-1-3 (dùng chung Giữa kì & Cuối kì).
 */
export function buildKhtn4213PromptHeader({
  gradeName = '8',
  matrix = [],
  config = {},
  examConfig = {},
  hasManualTLConfig = false,
  tuLuanConfig = null,
}) {
  const isCuoiKi2575 = config?.isCuoiKi === '25-75';
  const hasPhaseSplit = Boolean(config?.isCuoiKi);
  const { dau, sau } = computePhaseBreakdown(matrix, examConfig, config, hasManualTLConfig, tuLuanConfig);
  const fmtPt = (n) => String(Math.round((n || 0) * 100) / 100).replace('.', ',');
  const p1DauNote = hasPhaseSplit ? `\n  (Phân bổ thực tế theo ma trận: Trước GK ${dau.p1.total} câu [${fmtPt(dau.p1.pts)}đ: ${dau.p1.biet} Biết + ${dau.p1.hieu} Hiểu] | Sau GK ${sau.p1.total} câu [${fmtPt(sau.p1.pts)}đ: ${sau.p1.biet} Biết + ${sau.p1.hieu} Hiểu])` : '';
  const p2DauNote = hasPhaseSplit ? `\n  (Phân bổ thực tế: Trước GK ${dau.p2.totalY} ý [${fmtPt(dau.p2.pts)}đ] | Sau GK ${sau.p2.totalY} ý [${fmtPt(sau.p2.pts)}đ])` : '';
  const p3DauNote = hasPhaseSplit ? `\n  (Phân bổ thực tế: Trước GK ${dau.p3.total} câu [${fmtPt(dau.p3.pts)}đ: ${dau.p3.hieu} Hiểu + ${dau.p3.vanDung} VD] | Sau GK ${sau.p3.total} câu [${fmtPt(sau.p3.pts)}đ: ${sau.p3.hieu} Hiểu + ${sau.p3.vanDung} VD])` : '';
  const p4DauNote = hasPhaseSplit ? `\n  (Phân bổ thực tế: Trước GK ${fmtPt(dau.tl.pts)}đ | Sau GK ${fmtPt(sau.tl.pts)}đ)` : '';
  const phaseSummaryLine = hasPhaseSplit
    ? `\n- TỈ LỆ PHÂN BỔ THEO GIAI ĐOẠN (${isCuoiKi2575 ? 'CHUẨN CUỐI KÌ 25% - 75%' : config.isCuoiKi}): Trước giữa kì = ${fmtPt(dau.totalPts)}đ | Sau giữa kì = ${fmtPt(sau.totalPts)}đ.`
    : '';

  return `Bạn là một chuyên gia ra đề thi môn Khoa học tự nhiên cấp THCS xuất sắc, am hiểu sâu sắc Chương trình GDPT 2018. Dựa vào TÀI LIỆU SÁCH GIÁO KHOA/BÀI GIẢNG tôi đính kèm, hãy biên soạn một ĐỀ KIỂM TRA ĐÁNH GIÁ NĂNG LỰC MÔN KHOA HỌC TỰ NHIÊN ${gradeName} (${isCuoiKi2575 ? 'ĐỀ KIỂM TRA CUỐI HỌC KÌ: 25% TRƯỚC GIỮA KÌ - 75% SAU GIỮA KÌ' : hasPhaseSplit ? `ĐỀ KIỂM TRA CUỐI HỌC KÌ (${config.isCuoiKi})` : 'ĐỀ KIỂM TRA ĐỊNH KÌ'} - CHUẨN CÔNG VĂN 4956/BGDĐT - CƠ CẤU 4 - 2 - 1 - 3 - THỜI GIAN LÀM BÀI: 60/90 PHÚT - TỔNG 10,0 ĐIỂM - 25 CÂU HỎI LỚN) BÁM SÁT MA TRẬN BẢN ĐẶC TẢ YÊU CẦU CẦN ĐẠT VÀ KHUNG ĐỀ KIỂM TRA.

📊 CƠ CẤU ĐỀ THI CHUẨN KHTN THCS (CÔNG VĂN 4956 - 4-2-1-3 - 25 CÂU - 10,0 ĐIỂM):
- TỈ LỆ MỨC ĐỘ NHẬN THỨC TOÀN ĐỀ: 40% Nhận biết (4,0 điểm) - 30% Thông hiểu (3,0 điểm) - 20% Vận dụng (2,0 điểm) - 10% Vận dụng cao (1,0 điểm).${phaseSummaryLine}
- PHẦN I (4,0 điểm): 16 câu trắc nghiệm nhiều phương án lựa chọn (Câu 1 đến Câu 16). Mỗi câu 0,25 điểm. Gồm 12 câu mức độ Nhận biết (3,0 điểm) và 4 câu mức độ Thông hiểu (1,0 điểm).${p1DauNote}
- PHẦN II (2,0 điểm): 2 câu trắc nghiệm Đúng/Sai (Câu 17, Câu 18). Mỗi câu gồm 4 ý a, b, c, d (mỗi ý 0,25 điểm = 1,0 điểm/câu, tổng 8 ý = 2,0 điểm). Cơ cấu bắt buộc mỗi câu: 2 ý Nhận biết (ý a, b), 1 ý Thông hiểu (ý c), 1 ý Vận dụng (ý d). Tuyệt đối không có Vận dụng cao ở phần này.${p2DauNote}
- PHẦN III (1,0 điểm): 4 câu trắc nghiệm trả lời ngắn (Câu 19 đến Câu 22). Mỗi câu 0,25 điểm. Gồm 2 câu mức độ Thông hiểu (0,5 điểm) và 2 câu mức độ Vận dụng (0,5 điểm). Mỗi câu độc lập, đáp án là 1 con số cụ thể (tối đa 4 chữ số).${p3DauNote}
- PHẦN IV (3,0 điểm): 3 câu Tự luận (Câu 23 đến Câu 25). Mỗi câu 1,0 điểm:
  + Câu 23 (1,0 điểm): Mức độ Thông hiểu
  + Câu 24 (1,0 điểm): Mức độ Vận dụng
  + Câu 25 (1,0 điểm): Mức độ Vận dụng cao
  Trình bày lời giải chi tiết, chuẩn mực từng bước kèm thang điểm chi tiết cho từng câu.${p4DauNote}

📌 QUY CÁCH TRÌNH BÀY ĐẦU RA BẮT BUỘC (ĐỂ PHẦN MỀM TỰ ĐỘNG BÓC TÁCH CHÍNH XÁC 100%):
- Phân chia rõ ràng 4 tiêu đề phần theo đúng thứ tự:
  PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN
  PHẦN II. TRẮC NGHIỆM ĐÚNG/SAI
  PHẦN III. TRẮC NGHIỆM TRẢ LỜI NGẮN
  PHẦN IV. TỰ LUẬN
- Đánh số câu liên tục từ Câu 1 đến Câu 25. Mỗi câu ghi ngắn gọn nhãn đầu dòng dạng: \`Câu X (Mức độ: ... - Giai đoạn: ... - Mã năng lực: ...): Nội dung...\`, kèm ngay \`Đáp án đúng:\` và \`Giải thích:\` ngay dưới mỗi câu.\n`;
}

/**
 * Sao chép chuỗi văn bản vào Clipboard an toàn trên mọi trình duyệt (hỗ trợ fallback DOM textarea).
 */
export async function copyTextToClipboard(text) {
  if (!text) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (err) {
    // Fallback xuống execCommand bên dưới khi Clipboard API bị chặn hoặc hết user gesture
  }

  if (typeof document === 'undefined') return false;

  const prevFocused = document.activeElement;
  let textarea = null;
  try {
    textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '0';
    textarea.style.width = '2em';
    textarea.style.height = '2em';
    textarea.style.padding = '0';
    textarea.style.border = 'none';
    textarea.style.outline = 'none';
    textarea.style.boxShadow = 'none';
    textarea.style.background = 'transparent';
    textarea.style.opacity = '0.01';
    textarea.style.fontSize = '16px';
    document.body.appendChild(textarea);

    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);

    const success = document.execCommand('copy');
    return Boolean(success);
  } catch (err2) {
    return false;
  } finally {
    if (textarea && textarea.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
    if (prevFocused && typeof prevFocused.focus === 'function') {
      try {
        prevFocused.focus({ preventScroll: true });
      } catch {
        // Bỏ qua nếu không focus lại được phần tử trước đó
      }
    }
  }
}

