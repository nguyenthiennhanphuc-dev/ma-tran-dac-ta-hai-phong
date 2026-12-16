import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  parseExamDraft,
  parseYccdBlocksForTopic,
  enrichKhtnYccdLines,
  cleanYContent,
  mapTL4Draft,
  detectLoaiFromLine,
} from '../utils/examDraftParser.js';
import {
  parseYccdByLevel,
  getDisplayYccdMap,
} from '../utils/specTableHelper.js';
import {
  computePhaseBreakdown,
  buildKhungDe4213Text,
  buildKhtn4213PromptHeader,
  assignQuestionsToSlots,
  resolveExamStructureFlags,
  copyTextToClipboard,
} from '../utils/examPromptHelper.js';

let passed = 0;
function check(cond, msg) {
  assert.ok(cond, msg);
  console.log(`  PASS: ${msg}`);
  passed++;
}

console.log('\n=== TEST 1: detectLoaiFromLine với tiêu đề kèm dãy câu & PHẦN A/B ===');
check(detectLoaiFromLine('PHẦN A. TRẮC NGHIỆM KHÁCH QUAN (7,0 điểm)') === -1, 'Super-header PHẦN A không ép nhầm');
check(detectLoaiFromLine('I. Trắc nghiệm nhiều lựa chọn (Câu 1 đến Câu 16)') === 1, 'Nhận diện I. + (Câu 1 đến Câu 16) -> Loại 1');
check(detectLoaiFromLine('**PHẦN II. TRẮC NGHIỆM ĐÚNG/SAI (Từ câu 17 đến câu 18)**') === 2, 'Nhận diện PHẦN II + (Từ câu 17 đến câu 18) -> Loại 2');
check(detectLoaiFromLine('### III. Trắc nghiệm trả lời ngắn (Câu 19 - Câu 22)') === 3, 'Nhận diện III. + (Câu 19 - Câu 22) -> Loại 3');
check(detectLoaiFromLine('PHẦN B. TỰ LUẬN (Câu 23 đến Câu 25 - 3,0 điểm)') === 4, 'Nhận diện PHẦN B. TỰ LUẬN + (Câu 23 đến Câu 25) -> Loại 4');
check(detectLoaiFromLine('Câu 17 (Mức độ: Sau GK): Quan sát bảng sau...') === -1, 'Dòng bắt đầu bằng Câu 17 không bị nhầm thành header');

console.log('\n=== TEST 2: parseExamDraft toàn bộ đề 4-2-1-3 Cuối kì 25-75 (25 câu) ===');
const sampleExam = `
PHẦN A. TRẮC NGHIỆM KHÁCH QUAN (7,0 điểm)

PHẦN I. TRẮC NGHIỆM NHIỀU LỰA CHỌN (Câu 1 đến Câu 16)
${Array.from({ length: 16 }, (_, idx) => {
  const num = idx + 1;
  const phase = num <= 8 ? 'Trước GK' : 'Sau GK';
  const lvl = num % 4 === 0 ? 'Thông hiểu' : 'Nhận biết';
  const code = num % 4 === 0 ? 'NT3' : 'NT1';
  if (num % 2 === 1) {
    return `**Câu ${num} (Mức độ: ${lvl} - Giai đoạn: ${phase} - Mã năng lực: ${code}):** Nội dung câu hỏi số ${num} có công thức $x = 2$.\nA. Lựa chọn A${num}\nB. Lựa chọn B${num}\nC. Lựa chọn C${num}\nD. Lựa chọn D${num}\n**Đáp án đúng:** A\n**Giải thích:** Giải thích câu ${num}.`;
  }
  return `Câu ${num} (Mức độ: ${lvl} - Giai đoạn: ${phase} - Mã năng lực: ${code}): Nội dung câu inline ${num}.\nA. ${num}   B. ${num + 1}   C. ${num + 2}   D. ${num + 3}\nĐáp án: **B**\nGiải thích: Chọn B.`;
}).join('\n\n')}

PHẦN II. TRẮC NGHIỆM ĐÚNG/SAI (Từ câu 17 đến câu 18)
**Câu 17 (Giai đoạn: Sau GK - Mã năng lực: NT1, NT3, VD1):** Một thí nghiệm đo khối lượng riêng của chất lỏng:
a) Khối lượng riêng kí hiệu là D.
b) Đơn vị chuẩn là kg/m3.
c) Nếu V = 2 m3, m = 1600 kg thì D = 800 kg/m3.
d) Chất lỏng nhẹ hơn nước nên nổi trên nước.
**Đáp án đúng:**
a) Đúng
b) Đúng
c) Đúng
d) Sai
**Giải thích:** Giải thích chi tiết Câu 17.

Câu 18 (Giai đoạn: Sau GK - Mã năng lực: NT1, TH1, VD1): Xét phản ứng hóa học sau:
a) Phản ứng có sự biến đổi chất.
b) Tỏa nhiệt ra môi trường.
c) Tỉ lệ mol các chất là 1:2.
d) Tổng khối lượng sản phẩm bằng chất tham gia.
Đáp án: a-Đ, b-S, c-Đ, d-Đ
Giải thích: Theo định luật bảo toàn khối lượng.

PHẦN III. TRẮC NGHIỆM TRẢ LỜI NGẮN (Câu 19 đến Câu 22)
Câu 19 (Mức độ: Thông hiểu - Giai đoạn: Trước GK - Mã năng lực: NT2): Tính giá trị khối lượng?
**Đáp án đúng:** **12,5**
Giải thích: Tính từ công thức.

Câu 20 (Mức độ: Vận dụng - Giai đoạn: Trước GK - Mã năng lực: VD1): Tính tốc độ trung bình?
Trả lời: 40
Giải thích: v = s/t.

Câu 21 (Mức độ: Thông hiểu - Giai đoạn: Sau GK - Mã năng lực: NT4): Hiệu điện thế bằng bao nhiêu?
Đáp án: 6
Giải thích: Đọc số chỉ vôn kế.

Câu 22 (Mức độ: Vận dụng - Giai đoạn: Sau GK - Mã năng lực: VD1): Công suất tiêu thụ?
Đáp án đúng: 120
Giải thích: P = U.I.

PHẦN B. TỰ LUẬN (Câu 23 đến Câu 25 - 3,0 điểm)
**Câu 23 (Mức độ: Thông hiểu - Giai đoạn: Sau GK - Mã năng lực: NT3):** Trình bày khái niệm áp suất chất lỏng.
Hướng dẫn chấm:
- Nêu đúng định nghĩa || 0,5
- Viết đúng công thức $p = d \\cdot h$ || 0,5
Giải thích: Chuẩn kiến thức bài Áp suất.

Câu 24 (Mức độ: Vận dụng - Giai đoạn: Sau GK - Mã năng lực: VD1): Một vật khối lượng 5 kg đặt trên mặt bàn diện tích 0,02 m2. Tính áp suất.
Đáp án đúng:
- Tính trọng lượng $P = 10 \\cdot 5 = 50$ N || 0,5
- Tính áp suất $p = 50 / 0,02 = 2500$ Pa || 0,5
Giải thích: Vận dụng công thức.

Câu 25 (Mức độ: Vận dụng cao - Giai đoạn: Sau GK - Mã năng lực: VD2): Đề xuất biện pháp giảm áp suất lún trên nền đất yếu khi thi công.
a) Giải thích nguyên nhân lún || 0,5
Đáp án: Do diện tích tiếp xúc nhỏ làm áp suất lớn || 0,5
b) Đề xuất 2 giải pháp kỹ thuật || 0,5
Đáp án: Đặt tấm lót bản rộng để tăng diện tích bị ép || 0,5
`;

const parsed = parseExamDraft(sampleExam);
assert.equal(parsed.length, 25, `Phải bóc được đủ 25 câu (got ${parsed.length})`);
check(parsed.filter(q => q.loaiCauHoi === 1).length === 16, 'Đúng 16 câu Loại 1');
check(parsed.filter(q => q.loaiCauHoi === 2).length === 2, 'Đúng 2 câu Loại 2');
check(parsed.filter(q => q.loaiCauHoi === 3).length === 4, 'Đúng 4 câu Loại 3');
check(parsed.filter(q => q.loaiCauHoi === 4).length === 3, 'Đúng 3 câu Loại 4');

check(parsed[0].maNangLuc === 'NT1' && parsed[0].giaiDoan === 'dau' && !parsed[0].noiDung.includes('Mức độ'), 'Câu 1 giữ mã NL, giaiDoan=dau và lọc sạch metadata khỏi đề bài');
check(parsed[1].dapAnB === '3' && parsed[1].dapAnC === '4' && parsed[1].dapAnDung === 'B', 'Câu 2 inline A..D parse chuẩn xác và bóc bold đáp án B');
check(parsed[16].soCau === '17' && parsed[16].dapAnDung === 'a-Đ, b-Đ, c-Đ, d-S' && parsed[16].giaiDoan === 'sau', 'Câu 17 Đ/S hỗ trợ đáp án xuống dòng a) Đúng..');
check(parsed[18].soCau === '19' && parsed[18].dapAnDung === '12,5' && parsed[18].giaiDoan === 'dau', 'Câu 19 TLN lấy được đáp án 12,5 & giaiDoan dau');
check(parsed[19].dapAnDung === '40', 'Câu 20 TLN hỗ trợ từ khóa Trả lời:');
check(parsed[24].soCau === '25' && parsed[24].yA && parsed[24].yB && parsed[24].diem === '1', 'Câu 25 TL multi-ý tính đúng tổng 1 điểm');

console.log('\n=== TEST 3: computePhaseBreakdown + buildKhungDe4213Text + assignQuestionsToSlots (25-75) ===');
const matrix4213_2575 = [
  {
    tenChuDe: 'Chất và sự biến đổi',
    donViKienThuc: [
      {
        noiDung: 'Bài 1: Tốc độ',
        soTiet: 4,
        isNuaDauKi: true,
        nhieuLuaChon: { biet: 6, hieu: 2, vanDung: 0 },
        dungSai: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0 },
        traLoiNgan: { biet: 0, hieu: 1, vanDung: 1, vanDungCao: 0 },
        tuLuan: { biet: 0, hieu: 0, vanDung: 0, vanDungCao: 0, diemBiet: 0, diemHieu: 0, diemVanDung: 0, diemVanDungCao: 0, subItems: [] },
        indicatorMap: {
          nhieuLuaChon_biet_0: { code: 'NT1', label: '1' },
        },
      },
      {
        noiDung: 'Bài 2: Áp suất',
        soTiet: 8,
        isNuaDauKi: false,
        nhieuLuaChon: { biet: 6, hieu: 2, vanDung: 0 },
        dungSai: { biet: 4, hieu: 2, vanDung: 2, vanDungCao: 0 },
        traLoiNgan: { biet: 0, hieu: 1, vanDung: 1, vanDungCao: 0 },
        tuLuan: {
          biet: 0, hieu: 1, vanDung: 1, vanDungCao: 1,
          diemBiet: 0, diemHieu: 1.0, diemVanDung: 1.0, diemVanDungCao: 1.0,
          subItems: [
            { id: 't1', level: 'hieu', diem: 1.0, label: 'C23' },
            { id: 't2', level: 'vanDung', diem: 1.0, label: 'C24' },
            { id: 't3', level: 'vanDungCao', diem: 1.0, label: 'C25' },
          ],
        },
        indicatorMap: {},
      },
    ],
  },
];
const ec4213 = { isCauTruc4213: true, diemMoiCauP1: 0.25, diemMoiYP2: 0.25, diemMoiYP3: 0.25 };
const cfg2575 = { isCuoiKi: '25-75', hasTraLoiNgan: true, hasTuLuan: true };
const { dau, sau } = computePhaseBreakdown(matrix4213_2575, ec4213, cfg2575, false, null);
check(dau.totalPts === 2.5, `Tổng điểm Trước GK = 2.5đ (got ${dau.totalPts})`);
check(sau.totalPts === 7.5, `Tổng điểm Sau GK = 7.5đ (got ${sau.totalPts})`);

const khungText = buildKhungDe4213Text(matrix4213_2575, cfg2575, ec4213, null, []);
check(khungText.includes('Câu 17 [Sau GK]') && khungText.includes('Câu 18 [Sau GK]') && !khungText.includes('Câu 19 [Sau GK]: 1 đề bài chung'), 'Khung Đề 4213 xuất đúng 2 câu Đ/S (Câu 17, 18), không bị nhân đôi');
check(khungText.includes('Câu 19 [Trước GK]') && khungText.includes('Câu 22 [Sau GK]'), 'Khung Đề 4213 gắn nhãn Trước GK / Sau GK cho TLN Câu 19..22');
check(khungText.includes('Câu 23 [Sau GK]') && khungText.includes('Câu 25 [Sau GK]'), 'Khung Đề 4213 liệt kê đúng Câu 23..25 Tự luận');

const slotsByLoai = {
  1: Array.from({ length: 16 }, (_, i) => ({ key: `phan1_cau${i + 1}`, loai: 1, displayNum: i + 1, giaiDoan: i < 8 ? 'dau' : 'sau', inds: [] })),
  2: Array.from({ length: 2 }, (_, i) => ({ key: `phan2_cau${i + 1}`, loai: 2, displayNum: 17 + i, giaiDoan: 'sau', inds: [] })),
  3: Array.from({ length: 4 }, (_, i) => ({ key: `phan3_cau${i + 1}`, loai: 3, displayNum: 19 + i, giaiDoan: i < 2 ? 'dau' : 'sau', inds: [] })),
  4: Array.from({ length: 3 }, (_, i) => ({ key: `phan4_cau${i + 1}`, loai: 4, displayNum: 23 + i, giaiDoan: 'sau', inds: [] })),
};
[1, 2, 3, 4].forEach((loai) => {
  const qs = parsed.filter(q => q.loaiCauHoi === loai);
  const { assignments, unmatched } = assignQuestionsToSlots(qs, slotsByLoai[loai]);
  check(unmatched.length === 0 && assignments.length === slotsByLoai[loai].length, `Ánh xạ Loại ${loai} vào slot khớp 100% (${assignments.length} câu)`);
});

console.log('\n=== TEST 4: parseYccdBlocksForTopic khi có ĐVKT 0 câu hỏi & lặp nhãn giai đoạn ===');
const dvListSample = [
  { noiDung: 'Bài mở đầu (0 câu hỏi)' },
  { noiDung: 'Bài 2: Tốc độ' },
  { noiDung: 'Bài 3: Áp suất' },
];
const aiYccd = `
### **1. Bài 2: Tốc độ**
- Giai đoạn kiến thức: Trước giữa kì (thuộc 25% đầu kì)
- Nhận biết [NT1]: Nêu được khái niệm tốc độ.

**2. Bài 3: Áp suất (Sau giữa kì)**
- Thông hiểu [NT2]: Giải thích được công thức tính áp suất.
`;
const yccdMap = parseYccdBlocksForTopic(aiYccd, dvListSample);
check(!yccdMap.has(0), 'Không đổ nhầm YCCĐ vào ĐVKT 0 câu hỏi');
check(yccdMap.get(1)?.length === 1 && yccdMap.get(1)[0].includes('tốc độ'), 'Khớp đúng tên Bài 2 dù AI đánh số lại 1.');
check(yccdMap.get(2)?.length === 1 && yccdMap.get(2)[0].includes('áp suất'), 'Khớp đúng tên Bài 3 dù AI thêm chú thích (Sau giữa kì)');

console.log('\n=== TEST 5: resolveExamStructureFlags chống rò rỉ cờ cũ (bug Đúng/Sai 13-14, TLN 19-22, TL 17) ===');
const pollutedKhtn = resolveExamStructureFlags(
  { monHoc: 'KHTN 8' },
  { isCauTruc4213: true, isCauTrucCongNghe8_7030: true, isCauTrucToan8_5050: true, isCauTrucToan3223: true },
  { hasTuLuan: true, hasTraLoiNgan: true }
);
check(
  pollutedKhtn.isCauTruc4213 === true &&
  pollutedKhtn.isCauTrucCongNghe8_7030 === false &&
  pollutedKhtn.isCauTrucToan8_5050 === false &&
  pollutedKhtn.isCauTrucToan3223 === false,
  'KHTN 8 dù dính cờ Công nghệ / Toán cũ vẫn ép chuẩn 4-2-1-3 (không bị 13-14 / 17 / mất Phần III)'
);

const pollutedEmptyHeader = resolveExamStructureFlags(
  { monHoc: '' },
  { isCauTruc4213: true, isCauTrucCongNghe8_7030: true },
  { hasTuLuan: true, hasTraLoiNgan: true }
);
check(
  pollutedEmptyHeader.isCauTruc4213 === true && pollutedEmptyHeader.isCauTrucCongNghe8_7030 === false,
  'Khi monHoc rỗng mà cả isCauTruc4213 và isCauTrucCongNghe8_7030 đều true -> ưu tiên 4-2-1-3, tắt cờ Công nghệ'
);

const validCongNghe8 = resolveExamStructureFlags(
  { monHoc: 'Công nghệ 8' },
  { isCauTruc4213: true, isCauTrucCongNghe8_7030: true },
  { hasTuLuan: true, hasTraLoiNgan: false }
);
check(
  validCongNghe8.isCauTrucCongNghe8_7030 === true && validCongNghe8.isCauTruc4213 === false,
  'Môn Công nghệ 8 bật chuẩn isCauTrucCongNghe8_7030 và tắt cờ 4-2-1-3'
);

const validToan8 = resolveExamStructureFlags(
  { monHoc: 'Toán 8' },
  { isCauTruc4213: true, isCauTrucToan8_5050: true, isCauTrucCongNghe8_7030: true },
  { hasTuLuan: true, hasTraLoiNgan: true }
);
check(
  validToan8.isCauTrucToan8_5050 === true && validToan8.isCauTruc4213 === false && validToan8.isCauTrucCongNghe8_7030 === false,
  'Môn Toán 8 bật chuẩn isCauTrucToan8_5050, loại trừ các cờ môn khác'
);

console.log('\n=== TEST 6: Sinh & Copy câu lệnh Hải Phòng 4-2-1-3 (Giữa kì & Cuối kì) ===');
const giuaKiHeaderPrompt = buildKhtn4213PromptHeader({
  gradeName: '8',
  matrix: matrix4213_2575,
  config: { hasTuLuan: true, hasTraLoiNgan: true, isCuoiKi: false },
  examConfig: ec4213,
});
const giuaKiKhung = buildKhungDe4213Text(matrix4213_2575, { hasTuLuan: true, hasTraLoiNgan: true, isCuoiKi: false }, ec4213, null, []);
check(giuaKiHeaderPrompt.includes('ĐỀ KIỂM TRA ĐỊNH KÌ'), 'Giữa kì 4-2-1-3 hiển thị tiêu đề ĐỀ KIỂM TRA ĐỊNH KÌ');
check(!giuaKiHeaderPrompt.includes('TỈ LỆ PHÂN BỔ THEO GIAI ĐOẠN'), 'Giữa kì 4-2-1-3 không chèn phân bổ Trước/Sau GK');
check(giuaKiKhung.includes('Câu 1:') && giuaKiKhung.includes('Câu 17:') && giuaKiKhung.includes('Câu 19:') && giuaKiKhung.includes('Câu 25:'), 'Khung đề Giữa kì 4-2-1-3 đủ Câu 1..25');

const cuoiKiHeaderPrompt = buildKhtn4213PromptHeader({
  gradeName: '8',
  matrix: matrix4213_2575,
  config: { hasTuLuan: true, hasTraLoiNgan: true, isCuoiKi: '25-75' },
  examConfig: ec4213,
});
const cuoiKiKhung = buildKhungDe4213Text(matrix4213_2575, { hasTuLuan: true, hasTraLoiNgan: true, isCuoiKi: '25-75' }, ec4213, null, []);
check(
  cuoiKiHeaderPrompt.includes('Trước giữa kì = 2,5đ | Sau giữa kì = 7,5đ'),
  'Cuối kì 25-75 tính chuẩn tổng điểm Trước GK = 2,5đ | Sau GK = 7,5đ'
);
check(
  cuoiKiHeaderPrompt.includes('Trước GK 0đ | Sau GK 3đ'),
  'Cuối kì 25-75 hiển thị đúng điểm Tự luận Trước GK 0đ | Sau GK 3đ'
);
check(cuoiKiKhung.includes('[Trước GK]') && cuoiKiKhung.includes('[Sau GK]'), 'Khung đề Cuối kì 25-75 gắn đúng nhãn [Trước GK]/[Sau GK]');

const manualOnlyMatrix = [
  {
    tenChuDe: 'Chủ đề 1',
    donViKienThuc: [
      { noiDung: 'Bài 1', isNuaDauKi: true, nhieuLuaChon: { biet: 10, hieu: 0, vanDung: 0 } },
      { noiDung: 'Bài 2', isNuaDauKi: false, nhieuLuaChon: { biet: 2, hieu: 4, vanDung: 0 }, dungSai: { biet: 4, hieu: 2, vanDung: 2 }, traLoiNgan: { hieu: 2, vanDung: 2 } },
    ],
  },
];
const manualTlCfg = {
  enabled: true,
  questions: [
    { subItems: [{ level: 'hieu', diem: 1 }] },
    { subItems: [{ level: 'vanDung', diem: 1 }] },
    { subItems: [{ level: 'vanDungCao', diem: 1 }] },
  ],
};
const manualBreakdown = computePhaseBreakdown(manualOnlyMatrix, ec4213, { hasTuLuan: true, hasTraLoiNgan: true, isCuoiKi: '25-75' }, true, manualTlCfg);
check(manualBreakdown.sau.tl.pts === 3 && manualBreakdown.sau.totalPts === 7.5, 'computePhaseBreakdown cộng đủ 3đ TL thủ công vào Sau GK');

const step5Source = fs.readFileSync(new URL('../components/Step5_AIGenerator.jsx', import.meta.url), 'utf8');
check(!step5Source.includes('localTuLuanGroups'), 'Step5_AIGenerator.jsx không còn tham chiếu biến chưa khai báo localTuLuanGroups');
check(step5Source.includes('copyTextToClipboard'), 'Step5_AIGenerator.jsx dùng copyTextToClipboard an toàn');

const copyEmpty = await copyTextToClipboard('');
check(copyEmpty === false, 'copyTextToClipboard trả về false khi chuỗi rỗng');

console.log('\n=== TEST 7: Dán YCCĐ (parseYccdBlocksForTopic + parseYccdByLevel + getDisplayYccdMap) ===');
const aiYccdBaiPrefix = `
**Bài 2: Tốc độ**
+ **Nhận biết [NT1]:** Nêu được đơn vị đo tốc độ (2 chữ số thập phân).
2 vật chuyển động đều trong cùng 1 giây.
- **Thông hiểu [NT3]:** Phân biệt được tốc độ và vận tốc.

### **Tốc độ**
`;
const parsedBai = parseYccdBlocksForTopic(aiYccdBaiPrefix, dvListSample);
check(parsedBai.get(1)?.length === 3, 'Nhận diện được "**Bài 2: ...**" và không cắt nhầm dòng bắt đầu bằng số "2 vật..."');

const aiYccdNoHeader = `
+ Nhận biết [NT1]: Nêu được công thức tính áp suất.
- **Thông hiểu [NT3]:** Giải thích được cách tăng giảm áp suất.
- **Vận dụng [VD1]:** Giải bài tập thực tiễn về áp suất chất lỏng.
`;
const singleActiveDvList = [
  { noiDung: 'Bài mở đầu', nhieuLuaChon: { biet: 0, hieu: 0, vanDung: 0 } },
  { noiDung: 'Áp suất', nhieuLuaChon: { biet: 2, hieu: 1, vanDung: 0 } },
];
const parsedNoHeader = parseYccdBlocksForTopic(aiYccdNoHeader, singleActiveDvList);
check(parsedNoHeader.get(1)?.length === 3, 'Khi giáo viên dán YCCĐ không có tiêu đề số bài, tự đổ vào ĐVKT duy nhất có câu hỏi');

const enrichedKhtn = enrichKhtnYccdLines([
  '+ **Nhận biết**: Nêu được khái niệm',
  '- **Vận dụng cao**: Đề xuất giải pháp xanh',
], { noiDung: 'Bài 1' }, () => 'NT1');
check(
  enrichedKhtn[0].includes('[NT1]') && enrichedKhtn[1].includes('[VD2]'),
  'enrichKhtnYccdLines gắn chuẩn mã [NT1]/[VD2] cả khi có dấu + hoặc in đậm **...**'
);

const boldLevelsRaw = enrichedKhtn.join('\n') + '\n+ **Thông hiểu [NT3]:** Phân biệt được các chất.\n- **Vận dụng [VD1]**: Giải thích được hiện tượng.';
const parsedBoldLevels = parseYccdByLevel(boldLevelsRaw);
check(
  parsedBoldLevels.biet.includes('[NT1]') &&
  parsedBoldLevels.hieu.includes('[NT3]') &&
  parsedBoldLevels.vanDung.includes('[VD1]') &&
  parsedBoldLevels.vanDungCao.includes('[VD2]'),
  'parseYccdByLevel bóc đúng cả 4 mức khi có bullet +, in đậm **...** và mã [NT/VD]'
);

const displayHieuOnly = getDisplayYccdMap('- Mô tả được tác dụng của lực đẩy Archimedes.', ['hieu']);
check(
  displayHieuOnly.isFallbackDisplay === true && displayHieuOnly.parsed.hieu.includes('Archimedes'),
  'getDisplayYccdMap vẫn hiển thị YCCĐ ở dòng active Thông hiểu khi văn bản dán không ghi tiêu đề mức độ'
);

console.log('\n=== TEST 8: Đồng bộ toàn trình Hải Phòng 4-2-1-3 (QuickFlow + exportWord + exportWordMath) ===');
const quickFlowSrc = fs.readFileSync(new URL('../components/quick/QuickFlow.jsx', import.meta.url), 'utf8');
check(quickFlowSrc.includes("'tuLuanConfig'") && quickFlowSrc.includes("'khtnConfig'"), 'QuickFlow đồng bộ cả tuLuanConfig và khtnConfig khi xuất Word');

const exportWordSrc = fs.readFileSync(new URL('../utils/exportWord.js', import.meta.url), 'utf8');
check(
  exportWordSrc.includes('getDisplayYccdMap') &&
  exportWordSrc.includes('(isKHTNMon && !isCauTrucKHTNVao10)') &&
  exportWordSrc.includes('d2Desc = ` Thí sinh trả lời từ câu ${startQ} đến câu ${endQ}.'),
  'exportWord.js dùng getDisplayYccdMap, tách đúng KHTN Vào 10 và đánh số Phần II 4-2-1-3 theo startQ-endQ'
);

const exportWordMathSrc = fs.readFileSync(new URL('../utils/exportWordMath.js', import.meta.url), 'utf8');
check(
  exportWordMathSrc.includes('getDisplayYccdMap') &&
  exportWordMathSrc.includes('isKhtnSeparateVdc') &&
  !exportWordMathSrc.includes("config.hasTuLuan ? (isToan8_5050") &&
  (exportWordMathSrc.match(/const getShortLevel\s*=/g) || []).length === 1 &&
  exportWordMathSrc.includes('const is4213 = examConfig.isCauTruc4213 || examConfig.isCauTrucKHTNVao10;'),
  'exportWordMath.js dùng getDisplayYccdMap, tách đúng cột VDC 4-2-1-3, không trùng getShortLevel và hỗ trợ KHTN Vào 10'
);

const storeSrc = fs.readFileSync(new URL('../store/useExamStore.js', import.meta.url), 'utf8');
check(
  storeSrc.includes("isCuoiKi: false") && storeSrc.includes("'ĐỀ KIỂM TRA ĐỊNH KÌ'"),
  'useExamStore.js làm sạch trạng thái isCuoiKi/kyThi khi chuyển đổi giữa Vào 10 và 4-2-1-3'
);

const prompt4213 = buildKhtn4213PromptHeader({
  gradeName: '8',
  matrix: [
    {
      tenChuDe: 'Chủ đề 1',
      donViKienThuc: [
        { noiDung: 'Bài 1', isNuaDauKi: true, nhieuLuaChon: { biet: 10 }, dungSai: {}, traLoiNgan: {}, tuLuan: {} },
        { noiDung: 'Bài 2', isNuaDauKi: false, nhieuLuaChon: { biet: 2, hieu: 4 }, dungSai: { biet: 4, hieu: 2, vanDung: 2 }, traLoiNgan: { hieu: 2, vanDung: 2 }, tuLuan: { hieu: 1, vanDung: 1, vanDungCao: 1, diemHieu: 1, diemVanDung: 1, diemVanDungCao: 1 } },
      ]
    }
  ],
  config: { isCuoiKi: '25-75', hasTraLoiNgan: true, hasTuLuan: true },
  examConfig: { diemMoiCauP1: 0.25, diemMoiYP2: 0.25, diemMoiYP3: 0.25 },
});
check(
  prompt4213.includes('Trước giữa kì = 2,5đ | Sau giữa kì = 7,5đ'),
  'buildKhtn4213PromptHeader xuất chuẩn tổng kết 2,5đ Trước GK và 7,5đ Sau GK'
);

console.log(`\n🎉 TẤT CẢ ${passed} KIỂM THỬ ĐỀU PASS 100%!\n`);
