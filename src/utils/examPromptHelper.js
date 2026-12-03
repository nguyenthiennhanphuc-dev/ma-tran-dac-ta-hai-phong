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

  if (hasManualTLConfig && Array.isArray(tuLuanConfig?.questions)) {
    // Tổng câu TL thực tế theo cấu hình thủ công (ưu tiên gắn về Sau GK ở mode cuối kì)
    const manualPts = tuLuanConfig.questions.reduce(
      (sum, q) => sum + (q.subItems || []).reduce((s2, sub) => s2 + (Number(sub.diem) || 0), 0),
      0
    );
    if (dau.tl.pts === 0 && sau.tl.pts === 0 && manualPts > 0) {
      sau.tl.cau = tuLuanConfig.questions.length;
    }
  }

  [dau, sau].forEach((b) => {
    b.p1.total = b.p1.biet + b.p1.hieu + b.p1.vanDung;
    b.p1.pts = Math.round(b.p1.total * dP1 * 100) / 100;

    b.p2.totalY = b.p2.biet + b.p2.hieu + b.p2.vanDung + b.p2.vanDungCao;
    b.p2.pts = Math.round(b.p2.totalY * dP2 * 100) / 100;

    b.p3.total = b.p3.biet + b.p3.hieu + b.p3.vanDung + b.p3.vanDungCao;
    b.p3.pts = Math.round(b.p3.total * dP3 * 100) / 100;

    b.tl.pts = Math.round((b.tl.bietPts + b.tl.hieuPts + b.tl.vdPts + b.tl.vdcPts) * 100) / 100;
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

